import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, maybeOne, one, v3522, V3522_ENGINE_VERSION, type Pool } from '@olive/database';
import { starterGrantOptions, irrigationInstallPlan } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * Decisioni approvate DEC-012, MIG-DISC-07 e P0-02 (Balance 3.5.22.1) su PostgreSQL isolato:
 * concessione starter per tutte le combinazioni cultivar/tecnologia ammesse, contabilizzazione, idempotenza,
 * assenza di duplicazione, installazione irrigua (6 h reali ogni 10 ha, nessuna ulteriore compressione).
 * I fixture SQL sono solo di test e dichiarati nel punto d'uso.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z');
let pool: Pool;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
let worldId: string;
const clock = new VirtualClock(new Date('2026-12-01T10:00:00.000Z'), { allowVirtual: true });
let seq = 0;
const key = () => `m03s-key-${Date.now()}-${++seq}-abcdef`;
const drain = (now: Date) => drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m03s', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });

interface Company { token: string; userId: string; companyId: string }
async function company(name: string): Promise<Company> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m03s'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  const c = await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Azienda ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect([200, 201]).toContain(c.statusCode);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
  return { token: b.token, userId: b.user.id, companyId };
}
const choose = (c: Company, districtId: string, cultivar: string, tech: string) =>
  app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(c.token), payload: { districtId, cultivar, tech } });
const cashOf = async (companyId: string) => (await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId])).b;
const lineCount = async (companyId: string) => Number((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [companyId])).n);
const plotsOf = (companyId: string) => many<{ id: string; sku: string | null; origin: string; ha: string; purchase_age: number; purchase_id: string | null; cultivar: string; tech: string }>(pool,
  'SELECT id, sku, origin, ha::text, purchase_age, purchase_id, cultivar, tech FROM agri_plots WHERE company_id = $1', [companyId]);
const ledgerHa = async (districtId: string) => Number((await maybeOne<{ c: string }>(pool, 'SELECT controlled_ha::text AS c FROM district_land_ledger WHERE world_id = $1 AND district_id = $2', [worldId, districtId]))?.c ?? 0);

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 starter', epochAt: epoch, seed: 'm03s', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  const config = { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 starter', sessionTtlHours: 24 };
  ({ app } = await buildApp({ pool, clock, config, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

// una sola riga per coppia cultivar/tecnologia (il primo distretto della cultivar)
const combos = (() => {
  const m = new Map<string, ReturnType<typeof starterGrantOptions>[number]>();
  for (const o of starterGrantOptions(reg)) if (!m.has(`${o.cultivar}/${o.tech}`)) m.set(`${o.cultivar}/${o.tech}`, o);
  return [...m.values()];
})();

describe('DEC-012 / MIG-DISC-07 — combinazioni ammesse dal Balance 3.5.22.1', () => {
  it('16 combinazioni: 9 T, 5 I, 2 S; Arbequina I e Koroneiki T (legacy) escluse; catalogo commerciale invariato a 100 SKU', () => {
    expect(reg.version).toBe('3.5.22.10');
    expect(combos).toHaveLength(16);
    const by = (t: string) => combos.filter((c) => c.tech === t).length;
    expect([by('T'), by('I'), by('S')]).toEqual([9, 5, 2]);
    expect(combos.find((c) => c.cultivar === 'Arbequina' && c.tech === 'I')).toBeUndefined();
    expect(combos.find((c) => c.cultivar === 'Koroneiki' && c.tech === 'T')).toBeUndefined();
    expect(combos.filter((c) => c.kind === 'registry_grant').map((c) => `${c.cultivar}/${c.tech}`).sort()).toEqual(['Arbequina/S', 'Koroneiki/S']);
    expect(combos.every((c) => c.ha === 10 && c.initialAge === ({ T: 15, I: 5, S: 5 } as Record<string, number>)[c.tech])).toBe(true);
    expect(reg.document.land.catalog).toHaveLength(100);
    // gli SKU usati sono SKU esistenti del catalogo; le concessioni dal registro non ne hanno
    for (const c of combos.filter((x) => x.kind === 'catalog_sku')) expect(reg.document.land.catalog.some((s) => s.sku === c.sku), c.sku ?? '').toBe(true);
  });

  for (const o of combos) {
    it(`onboarding ${o.cultivar} ${o.tech} (${o.kind}): 10 ha, età ${o.initialAge}, saturazione, nessun addebito, nessun contatore`, async () => {
      const c = await company(`${o.cultivar}${o.tech}`);
      const haBefore = await ledgerHa(o.districtId);
      const linesBefore = await lineCount(c.companyId);
      const r = await choose(c, o.districtId, o.cultivar, o.tech);
      expect(r.statusCode).toBe(201);
      const plots = await plotsOf(c.companyId);
      expect(plots).toHaveLength(1);
      expect(plots[0]).toMatchObject({ origin: 'starter_grant', ha: '10.0000', purchase_age: o.initialAge, purchase_id: null, cultivar: o.cultivar, tech: o.tech, sku: o.sku });
      const st = await one<{ health: string; fertility: string; reserves: string }>(pool, 'SELECT health::text, fertility::text, reserves::text FROM agri_plot_state WHERE plot_id = $1', [plots[0]!.id]);
      expect(Number(st.health)).toBe(reg.param<number>('agriculture.biology.initial_health'));
      expect(Number(st.fertility)).toBe(reg.param<number>('agriculture.biology.initial_fertility'));
      expect(Number(st.reserves)).toBe(reg.param<number>('agriculture.biology.initial_reserves'));
      // superficie aziendale e saturazione distrettuale
      expect(await ledgerHa(o.districtId)).toBe(haBefore + 10);
      // nessun contatore di acquisti NPC, nessun acquisto, nessun nuovo SKU
      expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM land_sku_counters WHERE company_id = $1', [c.companyId])).n).toBe('0');
      expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM land_purchases WHERE company_id = $1', [c.companyId])).n).toBe('0');
      // liquidità invariata e nessuna scrittura contabile (concessione gratuita: costo storico nullo)
      expect(await cashOf(c.companyId)).toBe('250000.00');
      expect(await lineCount(c.companyId)).toBe(linesBefore);
      expect((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1500'`, [c.companyId])).b).toBe('0.00');
      // lettura API: valore contabile nullo, riferimento solo informativo
      const land = (await app.inject({ method: 'GET', url: '/api/v1/land/plots', headers: auth(c.token) })).json() as { starterLand: { status: string; grant: { bookValueEur: string; referenceValueEur: string | null; kind: string; initialAge: number } | null } };
      expect(land.starterLand.status).toBe('assigned');
      expect(land.starterLand.grant).toMatchObject({ bookValueEur: '0.00', kind: o.kind, initialAge: o.initialAge, referenceValueEur: o.referenceValueEur });
      // replay identico: nessun secondo terreno, nessun secondo incremento
      const again = await choose(c, o.districtId, o.cultivar, o.tech);
      expect(again.statusCode).toBe(200);
      expect(await plotsOf(c.companyId)).toHaveLength(1);
      expect(await ledgerHa(o.districtId)).toBe(haBefore + 10);
      // un acquisto successivo dello stesso SKU parte da contatore 0 (la concessione non è un acquisto NPC)
      if (o.sku) {
        const q = (await app.inject({ method: 'POST', url: '/api/v1/land/quote', headers: auth(c.token), payload: { districtId: o.districtId, sku: o.sku } })).json() as { quote?: { countBefore: number } };
        if (q.quote) expect(q.quote.countBefore).toBe(0);
      }
    });
  }
});

describe('Concessione starter — idempotenza, concorrenza e prevenzione della duplicazione', () => {
  const o = combos.find((x) => x.cultivar === 'Nocellara' && x.tech === 'T')!;

  it('chiamate parallele identiche: un solo terreno, un solo incremento del distretto', async () => {
    const c = await company('Parallelo');
    const haBefore = await ledgerHa(o.districtId);
    const rs = await Promise.all(Array.from({ length: 6 }, () => choose(c, o.districtId, o.cultivar, o.tech)));
    expect(rs.every((r) => [200, 201].includes(r.statusCode))).toBe(true);
    expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(await plotsOf(c.companyId)).toHaveLength(1);
    expect(await ledgerHa(o.districtId)).toBe(haBefore + 10);
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM starter_grants WHERE company_id = $1', [c.companyId])).n).toBe('1');
  });

  it('una scelta diversa dopo l’assegnazione è rifiutata: nessun secondo terreno', async () => {
    const c = await company('Seconda');
    expect((await choose(c, o.districtId, o.cultivar, o.tech)).statusCode).toBe(201);
    const other = combos.find((x) => x.cultivar === 'Arbequina' && x.tech === 'S')!;
    const r = await choose(c, other.districtId, other.cultivar, other.tech);
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(await plotsOf(c.companyId)).toHaveLength(1);
  });

  it('combinazioni legacy non ammesse (Arbequina I, Koroneiki T) e distretto di altra cultivar: rifiutate senza effetti', async () => {
    const arb = starterGrantOptions(reg).find((x) => x.cultivar === 'Arbequina')!;
    const kor = starterGrantOptions(reg).find((x) => x.cultivar === 'Koroneiki')!;
    const c = await company('Legacy');
    const linesBefore = await lineCount(c.companyId);
    for (const [d, cv, t] of [[arb.districtId, 'Arbequina', 'I'], [kor.districtId, 'Koroneiki', 'T'], [o.districtId, 'Arbequina', 'S']] as const) {
      const r = await choose(c, d, cv, t);
      expect(r.statusCode, `${cv} ${t}`).toBeGreaterThanOrEqual(400);
    }
    expect(await plotsOf(c.companyId)).toHaveLength(0);
    expect(await lineCount(c.companyId)).toBe(linesBefore);
  });

  it('il database impedisce un secondo terreno starter, la modifica e la cancellazione della concessione', async () => {
    const c = await company('Vincoli');
    expect((await choose(c, o.districtId, o.cultivar, o.tech)).statusCode).toBe(201);
    const [plot] = await plotsOf(c.companyId);
    await expect(pool.query(`INSERT INTO agri_plots(world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin)
      SELECT world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin FROM agri_plots WHERE id = $1`, [plot!.id])).rejects.toThrow();
    await expect(pool.query(`UPDATE starter_grants SET plot_id = plot_id WHERE company_id = $1`, [c.companyId])).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM starter_grants WHERE company_id = $1`, [c.companyId])).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM agri_plots WHERE id = $1', [plot!.id])).rejects.toThrow(/non si cancellano/);
    // un terreno “starter” non può avere un acquisto collegato, né mancare di SKU se non è una concessione
    await expect(pool.query(`INSERT INTO agri_plots(world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin)
      VALUES ($1,$2,$3,NULL,'Nocellara','T',5,1,1,now(),'npc_purchase')`, [worldId, c.companyId, o.districtId])).rejects.toThrow();
  });
});

describe('P0-02 — installazione irrigua: 0,6 ore reali per ettaro', () => {
  it('formula ha × 0,6: 5 ha → 3 h, 10 ha → 6 h, 25 ha → 15 h, 50 ha → 30 h; capex ha × capex_eur_ha; nessuna compressione', () => {
    const capexHa = reg.param<number>('agriculture.irrigation.capex_eur_ha');
    for (const [ha, h] of [[5, 3], [10, 6], [25, 15], [50, 30]] as const) {
      const p = irrigationInstallPlan(reg, String(ha));
      expect(Number(p.durationRealH), `${ha} ha`).toBeCloseTo(h, 9);
      expect(p.durationMs).toBe(h * 3_600_000);
      expect(Number(p.capexEur)).toBeCloseTo(ha * capexHa, 2);
    }
    expect(reg.param<number>('agriculture.irrigation.installation_real_h_per_ha')).toBe(0.6);
  });

  it('flusso completo: preventivo, prenotazione, completamento esatto a +6 h, partita doppia 1510/1000, idempotenza e unicità', async () => {
    const o = combos.find((x) => x.cultivar === 'Nocellara' && x.tech === 'T')!;
    const c = await company('Irrigua');
    expect((await choose(c, o.districtId, o.cultivar, o.tech)).statusCode).toBe(201);
    const plotId = (await plotsOf(c.companyId))[0]!.id;
    const q = (await app.inject({ method: 'GET', url: `/api/v1/agronomy/plots/${plotId}/irrigation/quote`, headers: auth(c.token) })).json() as { quote: { durationRealH: string; capexEur: string; readyAtIfStartedNow: string; blocked: unknown; quoteToken: string } };
    const plan = irrigationInstallPlan(reg, '10');
    expect(q.quote.blocked).toBeNull();
    expect(Number(q.quote.durationRealH)).toBe(6);
    expect(q.quote.capexEur).toBe(plan.capexEur);
    const startedAt = clock.now();
    expect(q.quote.readyAtIfStartedNow).toBe(new Date(startedAt.getTime() + 6 * 3_600_000).toISOString());

    // preventivo obsoleto: nessun effetto
    const stale = await app.inject({ method: 'POST', url: `/api/v1/agronomy/plots/${plotId}/irrigation`, headers: auth(c.token, { 'idempotency-key': key() }), payload: { quoteToken: 'token-non-valido' } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: 'QUOTE_EXPIRED' } });
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_irrigation WHERE plot_id = $1', [plotId])).n).toBe('0');

    const k = key();
    const post = () => app.inject({ method: 'POST', url: `/api/v1/agronomy/plots/${plotId}/irrigation`, headers: auth(c.token, { 'idempotency-key': k }), payload: { quoteToken: q.quote.quoteToken, expectedCapexEur: q.quote.capexEur } });
    const rs = await Promise.all(Array.from({ length: 4 }, post));
    expect(rs.every((r) => [200, 201].includes(r.statusCode))).toBe(true);
    expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(1);
    // avvio: liquidità contabile invariata (prenotata), nessuna scrittura, evento programmato esattamente a +6 h
    expect(await cashOf(c.companyId)).toBe('250000.00');
    const ev = await one<{ execute_at: Date; n: string }>(pool, `SELECT execute_at, count(*) OVER ()::text AS n FROM scheduled_events WHERE world_id = $1 AND idempotency_key = $2`, [worldId, `irrigation-install:${plotId}`]);
    expect(ev.execute_at.toISOString()).toBe(new Date(startedAt.getTime() + 6 * 3_600_000).toISOString());
    expect(ev.n).toBe('1');
    // seconda installazione, con altra chiave: rifiutata
    const dup = await app.inject({ method: 'POST', url: `/api/v1/agronomy/plots/${plotId}/irrigation`, headers: auth(c.token, { 'idempotency-key': key() }), payload: {} });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ error: { code: 'IRRIGATION_ALREADY_INSTALLED' } });

    // un secondo prima: ancora in corso; alla scadenza: completato una sola volta
    await drain(new Date(startedAt.getTime() + 6 * 3_600_000 - 1000));
    expect((await one<{ status: string }>(pool, 'SELECT status FROM agri_irrigation WHERE plot_id = $1', [plotId])).status).toBe('installing');
    await drain(new Date(startedAt.getTime() + 6 * 3_600_000));
    await drain(new Date(startedAt.getTime() + 7 * 3_600_000));
    expect((await one<{ status: string }>(pool, 'SELECT status FROM agri_irrigation WHERE plot_id = $1', [plotId])).status).toBe('installed');
    const lines = await many<{ code: string; debit: string; credit: string }>(pool,
      `SELECT a.code, l.debit::text, l.credit::text FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1 AND e.event_id = $2 ORDER BY a.code`, [c.companyId, `irrigation-install:${plotId}`]);
    expect(lines).toEqual([{ code: '1000', debit: '0.00', credit: plan.capexEur }, { code: '1510', debit: plan.capexEur, credit: '0.00' }]);
    expect(await cashOf(c.companyId)).toBe((250000 - Number(plan.capexEur)).toFixed(2));
    expect((await one<{ n: string }>(pool, `SELECT (sum(debit) - sum(credit))::text AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1`, [c.companyId])).n).toBe('0.00');
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [c.companyId])).n).toBe('0');
    // dopo il completamento la richiesta resta idempotente e non duplica nulla
    const replay = await post();
    expect(replay.statusCode).toBe(200);
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM journal_entries WHERE company_id = $1 AND event_id = $2`, [c.companyId, `irrigation-install:${plotId}`])).n).toBe('1');
  });

  it('terreno altrui o inesistente: 404; liquidità insufficiente: rifiutata senza prenotazioni', async () => {
    const o = combos.find((x) => x.cultivar === 'Nocellara' && x.tech === 'T')!;
    const a = await company('IrrA');
    const b = await company('IrrB');
    await choose(a, o.districtId, o.cultivar, o.tech);
    await choose(b, o.districtId, o.cultivar, o.tech);
    const plotA = (await plotsOf(a.companyId))[0]!.id;
    const foreign = await app.inject({ method: 'POST', url: `/api/v1/agronomy/plots/${plotA}/irrigation`, headers: auth(b.token, { 'idempotency-key': key() }), payload: {} });
    expect(foreign.statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/agronomy/plots/${plotA}/irrigation/quote`, headers: auth(b.token) })).statusCode).toBe(404);
    // fixture di test: cassa azzerata per simulare l'insufficienza (l'azienda non viene poi riconciliata)
    await pool.query(`UPDATE accounts SET balance = 0 WHERE company_id = $1 AND code = '1000'`, [b.companyId]);
    const plotB = (await plotsOf(b.companyId))[0]!.id;
    const ko = await app.inject({ method: 'POST', url: `/api/v1/agronomy/plots/${plotB}/irrigation`, headers: auth(b.token, { 'idempotency-key': key() }), payload: {} });
    expect(ko.statusCode).toBeGreaterThanOrEqual(400);
    expect(ko.json()).toMatchObject({ error: { code: 'INSUFFICIENT_FUNDS' } });
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_irrigation WHERE plot_id = $1', [plotB])).n).toBe('0');
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM cash_reservations WHERE company_id = $1`, [b.companyId])).n).toBe('0');
  });

  it('il tutto è quadrato: riconciliazione del ledger di ogni azienda con liquidità non alterata da fixture', async () => {
    const rows = await many<{ company_id: string; diff: string }>(pool, `SELECT e.company_id, (sum(l.debit) - sum(l.credit))::text AS diff FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.world_id = $1 GROUP BY e.company_id`, [worldId]);
    expect(rows.every((r) => r.diff === '0.00')).toBe(true);
  });
});
