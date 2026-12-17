import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { constructionQuote, oilYield } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M04-S04/S05/S06 su PostgreSQL isolato. Fixture dichiarate: capitale di test, livello giocatore via SQL (M09 assente),
 * lotti di olive fresche `insertFreshLotForTest` (marcati `fixture`) per isolare le pipeline dalla biologia M03.
 * La filiera completa con raccolta reale è in `m04-simulation-filiera.test.ts`.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m04b-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let now = 1;
const goTo = async (h: number) => { for (let i = 0; i < 60; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m04b', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); now = h; };
interface P { token: string; companyId: string }
async function player(name: string, district = 'IT-NOCELLARA-01', cultivar = 'Nocellara'): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m04b'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: district, cultivar, tech: cultivar === 'Coratina' ? 'I' : 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c, code])).b);
const balanced = async (c: string) => Number((await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d).toFixed(2);
const capital = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-capital:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const level = (c: string, l: number) => pool.query('UPDATE companies SET player_level = $2 WHERE id = $1', [c, l]);
const err = (r: { json: () => unknown }) => r.json() as { error: { code: string; message: string; details?: { reason?: string } } };
const fresh = (p: P, district: string, cultivar: string, category: string, kg: number, maturity: { table: 'green' | 'turning' | 'black'; oil: 'early' | 'optimal' | 'late' } = { table: 'turning', oil: 'optimal' }) =>
  withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: p.companyId, districtId: district, cultivar, category, kg, bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity, at: clock.now() }));
const deliver = (p: P, lotIds: string[]) => post(p, '/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds }, null);
const invariants = async (c: string) => expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, c))).toEqual([]);

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M04b', epochAt: epoch, seed: 'm04b', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M04b', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M04-S04 — magazzino (OE-059), costruzione senza SAL (OE-060, 3.5.22.4)', () => {
  it('ampliamento indipendente del magazzino: differenza pagata, posti pallet nuovi dopo il completamento', async () => {
    const p = await player('Magazzino'); await capital(p.companyId, '500000.00'); await level(p.companyId, 12);
    const s = ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
    const r = await post(p, `/api/v1/industry/sites/${s}/expansions`, { building: 'warehouse' });
    expect(r.statusCode).toBe(201);
    expect((r.json() as { totalEur: string }).totalEur).toBe('29800.00');
    await goTo(now + 12.01);
    const ov = (await get(p, '/api/v1/industry/sites')).json() as { sites: Array<{ buildings: Array<{ kind: string; level: number; palletPlaces?: number }> }> };
    expect(ov.sites[0]!.buildings.find((b) => b.kind === 'warehouse')).toMatchObject({ level: 2 });
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('costruzione (3.5.22.4, senza SAL): 100% prenotato all’avvio, liquidità prenotata non spendibile, nessun pagamento intermedio, pagamento unico al completamento, nessun doppio pagamento al riavvio del worker', async () => {
    const p = await player('Cantiere'); await level(p.companyId, 50);
    const l = { production: 5, warehouse: 5, office: 5 };
    const q = constructionQuote(reg, l);
    const pv = (await post(p, '/api/v1/industry/construction/preview', l, null)).json() as { blocked: string | null; totalEur: string; reservedAtStartEur: string; durationH: number; tranches?: unknown };
    expect([pv.blocked, pv.durationH, pv.reservedAtStartEur, pv.tranches]).toEqual([null, q.durationH, q.totalEur.toFixed(2), undefined]);
    // liquidità insufficiente per l'intero costo → rifiuto, nessuna sede creata
    const short = await post(p, '/api/v1/industry/construction', { districtId: 'IT-NOCELLARA-03', levels: l, expectedTotalEur: pv.totalEur });
    expect(err(short).error.code).toBe('INSUFFICIENT_FUNDS');
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM ind_sites WHERE company_id = $1`, [p.companyId])).n).toBe('0');
    await capital(p.companyId, q.totalEur.toFixed(2)); // FIXTURE: cassa = 250.000 + costo totale
    const cash0 = await acct(p.companyId, '1000');
    const t0 = now;
    const r = await post(p, '/api/v1/industry/construction', { districtId: 'IT-NOCELLARA-03', levels: l, expectedTotalEur: pv.totalEur });
    expect(r.statusCode).toBe(201);
    const siteId = (r.json() as { siteId: string }).siteId;
    const cid = (await one<{ id: string }>(pool, 'SELECT id FROM ind_constructions WHERE site_id = $1', [siteId])).id;
    expect((await one<{ amount: string; state: string }>(pool, `SELECT amount::text, state FROM cash_reservations WHERE source_type = 'ind_construction' AND source_id = $1`, [cid]))).toEqual({ amount: q.totalEur.toFixed(2), state: 'active' });
    expect(await acct(p.companyId, '1000')).toBe(cash0); // nessun pagamento all'avvio
    expect(await acct(p.companyId, '1500')).toBe(0);
    // la liquidità prenotata non è spendibile
    await expect(withTx(pool, (tx) => v3522.reserveCashV3522(tx, { worldId, companyId: p.companyId, sourceType: 'test', sourceId: 'spend-reserved', amount: '250001.00' }))).rejects.toThrow(/insufficiente/);
    expect(err(await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).error.details?.reason).toBe('SITE_LIMIT');
    // a metà lavori: avanzamento solo temporale, nessuna scrittura
    await goTo(t0 + q.durationH * 0.5);
    let c = (await get(p, '/api/v1/industry/construction')).json() as { constructions: Array<{ status: string; progressPct: number; remainingH: number; reservedEur: string; paidEur: string }> };
    expect(c.constructions[0]).toMatchObject({ status: 'running', reservedEur: q.totalEur.toFixed(2), paidEur: '0.00' });
    expect(c.constructions[0]!.progressPct).toBeCloseTo(50, 1);
    expect(c.constructions[0]!.remainingH).toBeCloseTo(q.durationH * 0.5, 2);
    expect((await many(pool, `SELECT 1 FROM journal_entries WHERE company_id = $1 AND (event_id LIKE 'ind-sal:%' OR event_id LIKE 'ind-construction:%')`, [p.companyId]))).toEqual([]);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_sites WHERE id = $1', [siteId])).status).toBe('under_construction');
    await goTo(t0 + q.durationH + 0.01);
    c = (await get(p, '/api/v1/industry/construction')).json() as typeof c;
    expect(c.constructions[0]).toMatchObject({ status: 'completed', paidEur: q.totalEur.toFixed(2), reservedEur: '0.00' });
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_sites WHERE id = $1', [siteId])).status).toBe('active');
    const entries = await many<{ event_id: string }>(pool, `SELECT event_id FROM journal_entries WHERE company_id = $1 AND (event_id LIKE 'ind-sal:%' OR event_id LIKE 'ind-construction:%')`, [p.companyId]);
    expect(entries).toEqual([{ event_id: `ind-construction:${cid}` }]);
    expect(await acct(p.companyId, '1500')).toBeCloseTo(q.landEur.toNumber(), 2);
    expect(await acct(p.companyId, '1520')).toBeCloseTo(q.totalEur.minus(q.landEur).toNumber(), 2);
    expect(await acct(p.companyId, '1000')).toBeCloseTo(cash0 - q.totalEur.toNumber(), 2); // stesso totale del vecchio SAL, cambia solo il momento
    // riavvio del worker / evento riconsegnato: nessun secondo pagamento
    await withTx(pool, (tx) => v3522.constructionStep(tx, siteId, at(now + 1)));
    await goTo(now + 2);
    expect(await acct(p.companyId, '1000')).toBeCloseTo(cash0 - q.totalEur.toNumber(), 2);
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM storage_locations WHERE company_id = $1 AND type = 'intake_queue'`, [p.companyId])).n).toBe('1');
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('durata zero: pagamento e attivazione nella stessa transazione; cantiere avviato col vecchio SAL completato senza doppio pagamento del terreno', async () => {
    const p = await player('CantiereZero');
    const l = { production: 5, warehouse: 5, office: 5 };
    const q = constructionQuote(reg, l);
    await capital(p.companyId, q.totalEur.times(2).toFixed(2));
    // FIXTURE: nessuna combinazione ammessa del Balance 3.5.22.4 ha durata zero (oltre il livello 4 i *_new_h sono > 0):
    // il ramo è verificato su un cantiere di prova con durata 0 inserito via SQL.
    const mk = async (scheme: string, durationH: number, paid: string) => withTx(pool, async (tx) => {
      const s = await one<{ id: string }>(tx, `INSERT INTO ind_sites(world_id, company_id, district_id, tenure, is_hq, production_level, warehouse_level, office_level, status, acquired_at, acquired_season_no, balance_version_id, idempotency_key)
        SELECT $1, $2, 'IT-NOCELLARA-02', 'owned', false, 5, 5, 5, 'under_construction', $3, 1, balance_version_id, $4 FROM worlds WHERE id = $1 RETURNING id`, [worldId, p.companyId, clock.now(), `fixture-${scheme}-${durationH}`]);
      const c = await one<{ id: string }>(tx, `INSERT INTO ind_constructions(world_id, company_id, site_id, total_eur, land_eur, depreciable_eur, tranches, paid_eur, next_tranche, duration_h, resumed_at, ready_at, idempotency_key, payment_scheme)
        VALUES ($1,$2,$3,$4,$5,$6,NULL,$7,2,$8,$9,$9,$10,$11) RETURNING id`, [worldId, p.companyId, s.id, q.totalEur.toFixed(2), q.landEur.toFixed(2), q.depreciableEur.toFixed(2), paid, durationH, clock.now(), `fixture-${scheme}-${durationH}`, scheme]);
      return { siteId: s.id, cid: c.id };
    });
    const z = await mk('full_at_completion', 0, '0.00');
    await withTx(pool, async (tx) => {
      await v3522.reserveCashV3522(tx, { worldId, companyId: p.companyId, sourceType: 'ind_construction', sourceId: z.cid, amount: q.totalEur.toFixed(2) });
      await v3522.constructionStep(tx, z.siteId, clock.now());
    });
    expect((await one<{ status: string; paid_eur: string }>(pool, 'SELECT status, paid_eur::text FROM ind_constructions WHERE id = $1', [z.cid]))).toEqual({ status: 'completed', paid_eur: q.totalEur.toFixed(2) });
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_sites WHERE id = $1', [z.siteId])).status).toBe('active');
    // vecchio SAL: 30% già pagato con il terreno; il saldo viene prenotato e pagato al completamento solo come edifici
    const first = q.totalEur.times(0.3).toDecimalPlaces(2);
    const lg = await mk('sal_legacy', 10, first.toFixed(2));
    await withTx(pool, (tx) => postEntry(tx, { companyId: p.companyId, eventId: `ind-sal:${lg.cid}:1`, postingKey: 'capex', effectiveAt: clock.now(), description: 'FIXTURE: prima tranche del vecchio SAL',
      lines: [{ accountCode: '1500', debit: q.landEur.toFixed(2) }, { accountCode: '1520', debit: first.minus(q.landEur).toFixed(2) }, { accountCode: '1000', credit: first.toFixed(2) }] }));
    const b1500 = await acct(p.companyId, '1500'); const b1520 = await acct(p.companyId, '1520');
    await withTx(pool, (tx) => v3522.constructionStep(tx, lg.siteId, clock.now()));
    expect((await one<{ amount: string }>(pool, `SELECT amount::text FROM cash_reservations WHERE source_type = 'ind_construction' AND source_id = $1 AND state = 'active'`, [lg.cid])).amount).toBe(q.totalEur.minus(first).toFixed(2));
    await goTo(now + 10.01);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_constructions WHERE id = $1', [lg.cid])).status).toBe('completed');
    expect(await acct(p.companyId, '1500')).toBeCloseTo(b1500, 2);
    expect(await acct(p.companyId, '1520')).toBeCloseTo(b1520 + q.totalEur.minus(first).toNumber(), 2);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('M04-S04/S05 — coda automatica, crivellatura, vasche, campagne, secondarie, Californiana', () => {
  let p: P; let siteId: string;
  it('conferimento → coda CR con capienza delle vasche prenotata; rifiuto atomico se lo spazio non basta; massa e costo conservati', async () => {
    p = await player('Mensa'); await capital(p.companyId, '300000.00');
    siteId = ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
    const lot0 = await fresh(p, 'IT-NOCELLARA-01', 'Nocellara', 'table_large', 5000);
    const r0 = await deliver(p, [lot0]);
    expect(r0.statusCode).toBe(409); // nessuna CR nella sede
    expect(err(r0).error.message).toMatch(/crivellatrice/);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, { family: 'CR', level: 1 })).statusCode).toBe(201);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'silo_block', level: 1 })).statusCode).toBe(201);
    const big = await fresh(p, 'IT-NOCELLARA-01', 'Nocellara', 'table_large', 20000);
    const rb = await deliver(p, [big]);
    expect(err(rb).error.details?.reason).toBe('NO_SILO_SPACE');
    expect((await one<{ status: string; location_id: string }>(pool, 'SELECT status, location_id FROM inventory_lots WHERE id = $1', [big])).status).toBe('available'); // rollback
    const r = await deliver(p, [lot0]);
    expect(r.statusCode).toBe(200);
    const q = (await get(p, `/api/v1/industry/sites/${siteId}/queue`)).json() as { families: Array<{ family: string; ratePerRealH: number; backlogKg: number }>; jobs: Array<{ status: string; endAt: string; costEur: string }> };
    const cr = q.families.find((f) => f.family === 'CR')!;
    expect(q.jobs[0]).toMatchObject({ status: 'running', costEur: '425.00' });
    expect(cr.backlogKg).toBe(5000);
    const t0 = now; await goTo(t0 + 5000 / cr.ratePerRealH + 0.05);
    const m = (await get(p, `/api/v1/industry/sites/${siteId}/silos`)).json() as { tanks: Array<{ kg: number; cultivar: string | null; calibre: string | null; state: string }> };
    const filled = m.tanks.filter((t) => t.kg > 0);
    expect(filled.map((t) => t.kg)).toEqual([3000, 2000]);
    expect(filled.every((t) => t.cultivar === 'Nocellara' && t.calibre === 'large' && t.state.startsWith('crivellate in attesa'))).toBe(true);
    const crm = await one<{ work_h: string; condition: string }>(pool, `SELECT work_h::text, condition::text FROM ind_assets WHERE site_id = $1 AND family = 'CR'`, [siteId]);
    expect(Number(crm.work_h)).toBeGreaterThan(0);
    expect(Number(crm.condition)).toBeLessThan(100);
    const book = await one<{ v: string; kg: string }>(pool, `SELECT sum(book_value)::text AS v, sum(quantity)::text AS kg FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE s.type = 'mensa_silo' AND l.company_id = $1 AND l.status = 'available'`, [p.companyId]);
    expect([Number(book.kg), Number(book.v)]).toEqual([5000, 2500 + 425]);
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });

  it('campagna GR su 2 vasche: un’unica autorizzazione, resa 0,90, flag annuale, Q e scadenza dal trattamento', async () => {
    const body = { method: 'GR', cultivar: 'Nocellara', calibre: 'large', tankCount: 2 };
    const pv = (await post(p, `/api/v1/industry/sites/${siteId}/campaigns/preview`, body, null)).json() as { blocked: string | null; quote: { kg: number; outputKg: number; costEur: string; durationH: number } };
    expect(pv.blocked).toBeNull();
    expect(pv.quote).toMatchObject({ kg: 5000, outputKg: 4500, costEur: '1150.00', durationH: 70 });
    const ca = (await post(p, `/api/v1/industry/sites/${siteId}/campaigns/preview`, { ...body, method: 'CA' }, null)).json() as { blocked: string; quote: unknown };
    expect(ca.blocked).toMatch(/non ammesso/);
    expect(ca.quote).toBeNull();
    const rejected = await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, { ...body, method: 'CA' });
    expect(rejected.statusCode).toBe(409);
    expect((await many(pool, 'SELECT id FROM ind_campaigns WHERE site_id = $1', [siteId]))).toHaveLength(0);
    const k = key();
    expect((await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, { ...body, expectedCostEur: '1150.00' }, k)).statusCode).toBe(201);
    expect(((await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, body, k)).json() as { created: boolean }).created).toBe(false);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, body)).statusCode).toBe(409);
    await goTo(now + 70.01);
    const m = (await get(p, `/api/v1/industry/sites/${siteId}/silos`)).json() as { tanks: Array<{ kg: number; state: string; lots: Array<{ product: string; category: string; kg: number }> }> };
    const mature = m.tanks.filter((t) => t.state === 'maturo');
    expect(mature.flatMap((t) => t.lots).reduce((s, l) => s + l.kg, 0)).toBeCloseTo(4500, 6);
    expect(mature.flatMap((t) => t.lots).every((l) => l.product === 'TABLE_OLIVES' && l.category === 'GR')).toBe(true);
    // nuova consegna: le vasche con campagna dell'annata non ricevono più, va nelle vuote
    const lot = await fresh(p, 'IT-NOCELLARA-01', 'Nocellara', 'table_large', 1000);
    expect((await deliver(p, [lot])).statusCode).toBe(200);
    const res = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM ind_space_reservations r JOIN ind_silo_tanks t ON t.location_id = r.location_id WHERE t.site_id = $1 AND r.state = 'active' AND t.campaign_season IS NOT NULL`, [siteId]);
    expect(res.n).toBe('0');
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });

  it('secondarie: DN mancante bloccata; GR denocciolate con DN (noccioli 18%); marinate senza olio bloccate (niente olio gratuito)', async () => {
    const lot = (await one<{ id: string }>(pool, `SELECT l.id FROM inventory_lots l WHERE l.company_id = $1 AND l.product_code = 'TABLE_OLIVES' AND l.status = 'available' ORDER BY l.quantity DESC LIMIT 1`, [p.companyId])).id;
    let pv = (await post(p, `/api/v1/industry/sites/${siteId}/secondary/preview`, { lotId: lot, product: 'denocciolate', kg: 1000 }, null)).json() as { blocked: string[]; chain: { outKg: number; wasteKg: number; processEur: string; realH: number } | null };
    expect(pv.blocked.join(' ')).toMatch(/Manca la macchina DN/);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, { family: 'DN', level: 1 })).statusCode).toBe(201);
    pv = (await post(p, `/api/v1/industry/sites/${siteId}/secondary/preview`, { lotId: lot, product: 'denocciolate', kg: 1000 }, null)).json() as typeof pv;
    expect(pv.blocked).toEqual([]);
    expect(pv.chain).toMatchObject({ outKg: 820, wasteKg: 180, processEur: '150.00' });
    const mar = (await post(p, `/api/v1/industry/sites/${siteId}/secondary/preview`, { lotId: lot, product: 'marinate', kg: 1000 }, null)).json() as typeof pv;
    expect(mar.blocked.join(' ')).toMatch(/Manca la macchina CO|Olio insufficiente/);
    const r = await post(p, `/api/v1/industry/sites/${siteId}/secondary`, { lotId: lot, product: 'denocciolate', kg: 1000, expectedCashEur: '150.00' });
    expect(r.statusCode).toBe(201);
    await goTo(now + pv.chain!.realH + 0.05);
    const out = await one<{ id: string; quantity: string; category_code: string }>(pool, `SELECT id, quantity::text, category_code FROM inventory_lots WHERE company_id = $1 AND category_code = 'GR:denocciolate'`, [p.companyId]);
    expect([Number(out.quantity), out.category_code]).toEqual([820, 'GR:denocciolate']);
    const lin = await one<{ q: string }>(pool, 'SELECT sum(consumed_quantity)::text AS q FROM lot_lineage WHERE child_lot_id = $1', [out.id]);
    expect(Number(lin.q)).toBe(820); // registrato come quantità prodotta dal genitore (massa d'uscita)
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });

  it('Californiana: campagna CA (Cerignola) WIP non commerciabile; CF→ST autorizzata dal confezionamento (M05, 3.5.22.5), output solo dopo ST', async () => {
    await pool.query(`UPDATE ind_sites SET intake_policy = 'both' WHERE id = $1`, [siteId]);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'silo_block', level: 1 })).statusCode).toBe(201);
    const lot = await fresh(p, 'IT-NOCELLARA-01', 'Cerignola', 'table_medium', 1500, { table: 'green', oil: 'early' });
    expect((await deliver(p, [lot])).statusCode).toBe(200);
    await goTo(now + 6);
    const c = await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, { method: 'CA', cultivar: 'Cerignola', calibre: 'medium', tankCount: 1 });
    expect(c.statusCode).toBe(201);
    await goTo(now + 28.05);
    const ca = await one<{ id: string; attributes: { wip: boolean } }>(pool, `SELECT id, attributes FROM inventory_lots WHERE company_id = $1 AND category_code = 'CA' AND status = 'available'`, [p.companyId]);
    expect(ca.attributes.wip).toBe(true);
    const st = (await post(p, `/api/v1/industry/sites/${siteId}/california/preview`, { lotId: ca.id, formatId: 'PK05' }, null)).json() as { authorize: { blocked: Array<{ reason: string }> }; st: unknown };
    expect(st.authorize.blocked.map((b) => b.reason)).toEqual(expect.arrayContaining(['FORMAT', 'NO_LINE']));
    expect(st.st).toBeNull();
    // M05 (P0-18, 3.5.22.5): pipeline CF→ST autorizzabile dal confezionamento; output solo a sterilizzazione completa
    expect(((await post(p, `/api/v1/warehouse/sites/${siteId}/fill/preview`, { sourceLotId: ca.id, formatId: 'PK04' }, null)).json() as { blocked: string[] }).blocked.join(' ')).toMatch(/Californiana/); // WIP mai in fusto
    for (const f of ['CF', 'ST']) expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, { family: f, level: 1 })).statusCode).toBe(201);
    for (const [sku, n] of [['PK01', 400], ['carton', 34], ['pallet', 1]] as const) expect((await post(p, `/api/v1/warehouse/sites/${siteId}/packaging`, { sku, units: n, supplierTier: 'regionale' })).statusCode).toBe(201);
    await goTo(now + 1.01);
    const wrong = (await post(p, `/api/v1/industry/sites/${siteId}/packaging/preview`, { formatId: 'PK03', units: 10, lotId: ca.id }, null)).json() as { authorize: { blocked: Array<{ reason: string }> } };
    expect(wrong.authorize.blocked.map((b) => b.reason)).toContain('FORMAT'); // CA solo PK01/PK02
    const pk = (await post(p, `/api/v1/industry/sites/${siteId}/packaging/preview`, { formatId: 'PK01', units: 400, lotId: ca.id }, null)).json() as { authorize: { blocked: unknown[] }; st: { batches: number; realH: number } | null; quote: { durationRealH: number }; cost: { processEur: string } };
    expect(pk.authorize.blocked).toEqual([]);
    expect(pk.st).not.toBeNull();
    expect(pk.quote.durationRealH).toBeGreaterThanOrEqual(pk.st!.realH); // CF e ST in parallelo per tranche: almeno la durata di ST
    const job = (await post(p, `/api/v1/industry/sites/${siteId}/packaging`, { formatId: 'PK01', units: 400, lotId: ca.id, expectedCashEur: pk.cost.processEur })).json() as { jobId: string; endAt: string };
    expect((await many(pool, `SELECT 1 FROM inventory_lots WHERE company_id = $1 AND attributes->>'packJobId' = $2`, [p.companyId, job.jobId]))).toEqual([]); // nessun output prima della fine
    await goTo((new Date(job.endAt).getTime() - epoch.getTime()) / H + 0.01);
    const outCa = await one<{ quantity: string; attributes: { wip: boolean; sterilized: boolean; line: string; formatId: string } }>(pool, `SELECT quantity::text, attributes FROM inventory_lots WHERE company_id = $1 AND attributes->>'packJobId' = $2`, [p.companyId, job.jobId]);
    expect([Number(outCa.quantity), outCa.attributes.wip, outCa.attributes.sterilized, outCa.attributes.line, outCa.attributes.formatId]).toEqual([200, false, true, 'CF>ST', 'PK01']);
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });
});

describe('M04-S06 — molitura, analisi, travaso, collegamento al blend', () => {
  it('olio: coda FR → lotto in inox con analisi del server; resa e residuo; travaso 0,01 €/L senza rinnovare l’istantanea', async () => {
    const p = await player('Frantoio', 'IT-CORATINA-01', 'Coratina'); await capital(p.companyId, '300000.00');
    const siteId = ((await post(p, '/api/v1/industry/sites/rent', { districtId: 'IT-CORATINA-01', level: 1 })).json() as { siteId: string }).siteId;
    expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, { family: 'FR', level: 1 })).statusCode).toBe(201);
    for (let i = 0; i < 2; i++) expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'inox', level: 1 })).statusCode).toBe(201);
    const lot = await fresh(p, 'IT-CORATINA-01', 'Coratina', 'oil', 10000);
    expect((await deliver(p, [lot])).statusCode).toBe(200);
    const q = (await get(p, `/api/v1/industry/sites/${siteId}/queue`)).json() as { families: Array<{ family: string; ratePerRealH: number }> };
    await goTo(now + 10000 / q.families.find((f) => f.family === 'FR')!.ratePerRealH + 0.05);
    const y = oilYield(reg, 'Coratina', 'optimal', 10000);
    const oil = await one<{ id: string; quantity: string; book_value: string; location_id: string; last_quality_at: Date }>(pool, `SELECT id, quantity::text, book_value::text, location_id, last_quality_at FROM inventory_lots WHERE company_id = $1 AND product_code = 'OIL'`, [p.companyId]);
    expect(Number(oil.quantity)).toBeCloseTo(y.liters.toNumber(), 4);
    expect(Number(oil.book_value)).toBeCloseTo(5000 + 1400, 2);
    const an = (await get(p, `/api/v1/industry/lots/${oil.id}/analysis`)).json() as { now: { cls: string; q: number }; generation: { waitingH: number; massFraction: number }; genealogy: { parents: Array<{ lotId: string }> }; projection: unknown[] };
    expect(['EVO', 'vergine']).toContain(an.now.cls);
    expect(an.generation.massFraction).toBeCloseTo(y.massFraction, 9);
    expect(an.genealogy.parents).toHaveLength(1);
    expect(an.projection).toHaveLength(3);
    const tanks = (await many<{ id: string }>(pool, `SELECT s.id FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE a.site_id = $1 AND s.type = 'inox_tank' ORDER BY a.acquired_at`, [siteId])).map((x) => x.id);
    const target = tanks.find((t) => t !== oil.location_id)!;
    const tp = (await post(p, `/api/v1/industry/sites/${siteId}/transfer/preview`, { lotId: oil.id, quantity: 1000, targetLocationId: target }, null)).json() as { blocked: string[]; costEur: string };
    expect(tp).toMatchObject({ blocked: [], costEur: '10.00' });
    const tr = await post(p, `/api/v1/industry/sites/${siteId}/transfer`, { lotId: oil.id, quantity: 1000, targetLocationId: target });
    expect(tr.statusCode).toBe(201);
    const moved = await one<{ quantity: string; last_quality_at: Date; book_value: string }>(pool, 'SELECT quantity::text, last_quality_at, book_value::text FROM inventory_lots WHERE id = $1', [(tr.json() as { lotId: string }).lotId]);
    expect(Number(moved.quantity)).toBe(1000);
    expect(moved.last_quality_at.getTime()).toBe(oil.last_quality_at.getTime());
    expect(Number(moved.book_value)).toBeCloseTo(6400 * 1000 / y.liters.toNumber() + 10, 2);
    // il blend vede l'olio prodotto (servono due cultivar: con una sola il laboratorio rifiuta)
    const bp = (await post(p, `/api/v1/industry/sites/${siteId}/blend/preview`, { recipe: [{ cultivar: 'Coratina', sharePct: 100 }], lotIds: [oil.id] }, null)).json() as { ok: boolean; errors: string[] };
    expect(bp.ok).toBe(false);
    expect(bp.errors.join(' ')).toMatch(/Da 2 a 3/);
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });
  it('chiusura d’annata: manutenzione automatica delle macchine che hanno lavorato (condizione ripristinata, costo per punti)', async () => {
    await goTo(168 * 2 + 1);
    const ch = await many<{ maintenance_eur: string }>(pool, `SELECT c.maintenance_eur::text FROM ind_season_charges c JOIN ind_assets a ON a.id = c.asset_id WHERE c.asset_type = 'machine' AND a.family IN ('CR','FR') AND c.season_no = 1`);
    expect(ch.length).toBeGreaterThan(0);
    expect(ch.every((c) => Number(c.maintenance_eur) > 0)).toBe(true);
    const cond = await many<{ condition: string }>(pool, `SELECT condition::text FROM ind_assets WHERE family IN ('CR','FR')`);
    expect(cond.every((c) => Number(c.condition) === 100)).toBe(true);
  });
});


describe('Patch 6 — conferimenti parziali, MAX e riserve', () => {
  it('anteprima senza effetti; due trasferimenti dallo stesso lotto, replay, capienza e rollback', async () => {
    const p = await player('Parziale P6'); await capital(p.companyId, '300000.00');
    const site = (await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string };
    expect(site.siteId).toBeTruthy();
    const s = site.siteId;
    expect((await post(p, `/api/v1/industry/sites/${s}/machines`, { family: 'CR', level: 1 })).statusCode).toBe(201);
    expect((await post(p, `/api/v1/industry/sites/${s}/tanks`, { kind: 'silo_block', level: 1 })).statusCode).toBe(201);
    const cap = Number((await one<{ c: string }>(pool, `SELECT sum(st.capacity)::text AS c FROM ind_silo_tanks t JOIN storage_locations st ON st.id = t.location_id WHERE t.site_id = $1`, [s])).c);
    expect(cap).toBeGreaterThan(2000);
    const lot = await fresh(p, 'IT-NOCELLARA-01', 'Nocellara', 'table_large', cap + 2000);
    const path = '/api/v1/agronomy/harvest/deliveries/group';
    const body = { lotIds: [lot] };
    const snapshot = () => one<{ kg: string; value: string; status: string; transfers: string; jobs: string; reserved: string; movements: string; entries: string }>(pool, `SELECT l.quantity::text AS kg, l.book_value::text AS value, l.status,
      (SELECT count(*) FROM agri_fresh_transfers WHERE from_lot_id = l.id)::text AS transfers,
      (SELECT count(*) FROM ind_jobs WHERE site_id = $2)::text AS jobs,
      (SELECT coalesce(sum(r.quantity), 0) FROM ind_space_reservations r JOIN ind_silo_tanks t ON t.location_id = r.location_id WHERE t.site_id = $2 AND r.state = 'active')::text AS reserved,
      (SELECT count(*) FROM stock_movements WHERE company_id = l.company_id)::text AS movements,
      (SELECT count(*) FROM journal_entries WHERE company_id = l.company_id)::text AS entries
      FROM inventory_lots l WHERE l.id = $1`, [lot, s]);
    const before = await snapshot();
    const preview = await post(p, path + '/preview', body, null);
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json()).toMatchObject({ kg: cap });
    expect(await snapshot()).toEqual(before);
    const k = key();
    const first = await post(p, path, { ...body, kg: 1000 }, k);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toMatchObject({ kg: 1000 });
    const afterFirst = await snapshot();
    expect([Number(afterFirst.kg), Number(afterFirst.value), afterFirst.transfers]).toEqual([cap + 1000, (cap + 1000) * 0.5, '1']);
    const replay = await post(p, path, { ...body, kg: 1000 }, k);
    expect(replay.statusCode).toBe(200); expect(replay.json()).toEqual(first.json());
    expect((await post(p, path, { ...body, kg: 1001 }, k)).statusCode).toBe(409);
    expect(await snapshot()).toEqual(afterFirst);
    const second = await post(p, path, { ...body, kg: 1000 });
    expect(second.statusCode, second.body).toBe(200);
    const afterSecond = await snapshot();
    expect([Number(afterSecond.kg), Number(afterSecond.value), afterSecond.transfers, Number(afterSecond.reserved)]).toEqual([cap, cap * 0.5, '2', 2000]);
    const pv2 = await post(p, path + '/preview', body, null);
    expect(pv2.statusCode, pv2.body).toBe(200);
    expect(pv2.json()).toMatchObject({ kg: cap - 2000 });
    expect(await snapshot()).toEqual(afterSecond);
    const over = await post(p, path, { ...body, kg: cap - 1999 });
    expect(over.statusCode, over.body).toBe(409);
    expect(await snapshot()).toEqual(afterSecond);
    const lineage = await one<{ kg: string; v: string; n: string }>(pool, `SELECT sum(t.kg)::text AS kg, sum(t.book_value)::text AS v, count(*)::text AS n FROM agri_fresh_transfers t JOIN lot_lineage l ON l.parent_lot_id = t.from_lot_id AND l.child_lot_id = t.to_lot_id WHERE t.from_lot_id = $1 AND l.consumed_quantity = t.kg`, [lot]);
    expect([Number(lineage.kg), Number(lineage.v), Number(lineage.n)]).toEqual([2000, 1000, 2]);
    await invariants(p.companyId); expect(await balanced(p.companyId)).toBe('0.00');
  });
});


describe('Patch 7 A — gruppi operativi e consolidamento di campagne omogenee', () => {
  it('letture senza effetti, tre lotti CR, due output equivalenti consolidati e terzo separato; massa, costo e genealogia', async () => {
    const p = await player('Patch7A'); await capital(p.companyId, '300000.00');
    const siteId = ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as {siteId:string}).siteId;
    expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, {family:'CR',level:1})).statusCode).toBe(201);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, {kind:'silo_block',level:1})).statusCode).toBe(201);
    const ids:string[]=[];
    for(let i=0;i<3;i++) ids.push(await fresh(p,'IT-NOCELLARA-01','Nocellara','table_large',1000));
    // Fixture esplicita: aggiunge i metadati che la raccolta reale produce; non modifica stock o libro contabile.
    const attrs={districtId:'IT-NOCELLARA-01',plotId:'fixture-plot',passId:'fixture-pass'};
    await pool.query(`UPDATE inventory_lots SET attributes=attributes || $2::jsonb WHERE id=ANY($1::uuid[])`,[ids,JSON.stringify(attrs)]);
    const before = await many(pool, `SELECT id,quantity::text,book_value::text,reserved_quantity::text FROM inventory_lots WHERE company_id=$1 ORDER BY id`,[p.companyId]);
    const field = (await get(p,'/api/v1/agronomy/harvest/fresh')).json() as {groups:Array<{count:number;quantity:string}>};
    expect(field.groups).toHaveLength(1); expect(field.groups[0]).toMatchObject({count:3,quantity:'3000.000000'});
    expect(await many(pool, `SELECT id,quantity::text,book_value::text,reserved_quantity::text FROM inventory_lots WHERE company_id=$1 ORDER BY id`,[p.companyId])).toEqual(before);
    expect((await deliver(p,ids)).statusCode).toBe(200);
    const q = (await get(p,`/api/v1/industry/sites/${siteId}/queue`)).json() as {families:Array<{family:string;ratePerRealH:number;backlogKg:number}>;activeGroups:Array<{count:number;quantity:string}>};
    expect(q.activeGroups.reduce((sum,g)=>sum+g.count,0)).toBe(3);
    expect(q.activeGroups.reduce((sum,g)=>sum+Number(g.quantity),0)).toBe(3000);
    await goTo(now+3000/q.families.find(x=>x.family==='CR')!.ratePerRealH+0.1);
    const source=await many<{id:string;quantity:string;book_value:string}>(pool,`SELECT l.id,l.quantity::text,l.book_value::text FROM inventory_lots l JOIN storage_locations s ON s.id=l.location_id WHERE l.company_id=$1 AND s.type='mensa_silo' AND l.status='available' ORDER BY l.id`,[p.companyId]);
    expect(source).toHaveLength(3);
    const provenance = await many<{job_id:string;lineage:string}>(pool, `SELECT attributes->>'jobId' AS job_id, attributes->>'lineage' AS lineage FROM inventory_lots WHERE id=ANY($1::uuid[])`, [source.map(l=>l.id)]);
    expect(new Set(provenance.map(l=>l.job_id)).size).toBe(3);
    expect(new Set(provenance.map(l=>l.lineage)).size).toBe(3);
    // Fixture controllata: due snapshot identici, un terzo diverso. Simula materia propria (ext=0) per il ramo conservativo.
    for(const [index,l] of source.entries()) await pool.query(`UPDATE inventory_lots SET attributes=(attributes-'fixture') || $2::jsonb,quality_score=$3,last_quality_at=$4,decay_per_hour=0,ext_cost_eur=0,ext_unit_eur=0 WHERE id=$1`,[l.id,JSON.stringify(attrs),index===2?85:90,clock.now()]);
    const body={method:'GR',cultivar:'Nocellara',calibre:'large',tankCount:1};
    const pv=(await post(p,`/api/v1/industry/sites/${siteId}/campaigns/preview`,body,null)).json() as {blocked:string|null;quote:{costEur:string;durationH:number}};
    expect(pv.blocked).toBeNull();
    expect((await post(p,`/api/v1/industry/sites/${siteId}/campaigns`,{...body,expectedCostEur:pv.quote.costEur})).statusCode).toBe(201);
    await goTo(now+pv.quote.durationH+0.01);
    const out=await many<{id:string;quantity:string;book_value:string;attributes:{consolidated?:boolean;componentCount?:number;campaignComponents?:Array<{lotId:string;inputKg:string;outputKg:string}>}}>(pool,`SELECT id,quantity::text,book_value::text,attributes FROM inventory_lots WHERE company_id=$1 AND product_code='TABLE_OLIVES' AND status='available' ORDER BY inventory_lots.quantity DESC, inventory_lots.id`,[p.companyId]);
    expect(out.map(x=>Number(x.quantity))).toEqual([1800,900]);
    expect(out[0]!.attributes).toMatchObject({consolidated:true,componentCount:2});
    expect(out[0]!.attributes.campaignComponents?.map(x=>Number(x.inputKg))).toEqual([1000,1000]);
    expect(await many(pool,`SELECT parent_lot_id FROM lot_lineage WHERE child_lot_id=$1`,[out[0]!.id])).toHaveLength(2);
    expect(out.reduce((sum,x)=>sum+Number(x.book_value),0)).toBeCloseTo(source.reduce((sum,x)=>sum+Number(x.book_value),0)+Number(pv.quote.costEur),4);
    await invariants(p.companyId); expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('Patch 7 A — capacità e code attive', () => {
  it('non nasconde 150 lavori attivi e non perde il backlog quando esistono più di 100 righe', async () => {
    const p=await player('Patch7Queue'); await capital(p.companyId,'300000.00');
    const siteId=((await post(p,'/api/v1/industry/sites/purchase',{districtId:'IT-NOCELLARA-01',level:1})).json() as {siteId:string}).siteId;
    const input=await fresh(p,'IT-NOCELLARA-01','Nocellara','table_large',150);
    // Fixture di sola lettura, nessun job programmato: non è una simulazione di 150 lavorazioni.
    await pool.query(`INSERT INTO ind_jobs(world_id,company_id,site_id,kind,family,input_lot_id,quantity,queued_at,detail)
      SELECT $1,$2,$3,'cr','CR',$4,1,$5,'{"cultivar":"Nocellara","category":"table_large"}'::jsonb FROM generate_series(1,150)`,[worldId,p.companyId,siteId,input,clock.now()]);
    try {
      const response=await get(p,`/api/v1/industry/sites/${siteId}/queue`);
      expect(response.statusCode).toBe(200);
      const q=response.json() as {jobs:Array<{id:string}>;families:Array<{family:string;backlogKg:number}>;activeGroups:Array<{count:number;quantity:string;lotIds:string[]}>};
      expect(q.jobs).toHaveLength(150); expect(q.activeGroups).toHaveLength(1);
      expect(q.activeGroups[0]).toMatchObject({count:150,quantity:'150.000000'});
      expect(new Set(q.activeGroups[0]!.lotIds).size).toBe(150);
      expect(q.families.find(x=>x.family==='CR')!.backlogKg).toBe(150);
    } finally { await pool.query('DELETE FROM ind_jobs WHERE site_id=$1',[siteId]); }
  });
  it('annate e tecnologie diverse non condividono capienza in attesa di crivellatura', async () => {
    const p=await player('Patch7Tank'); await capital(p.companyId,'300000.00');
    const siteId=((await post(p,'/api/v1/industry/sites/purchase',{districtId:'IT-NOCELLARA-01',level:1})).json() as {siteId:string}).siteId;
    expect((await post(p,`/api/v1/industry/sites/${siteId}/machines`,{family:'CR',level:1})).statusCode).toBe(201);
    expect((await post(p,`/api/v1/industry/sites/${siteId}/tanks`,{kind:'silo_block',level:1})).statusCode).toBe(201);
    const a=await fresh(p,'IT-NOCELLARA-01','Nocellara','table_large',1000);
    const b=await fresh(p,'IT-NOCELLARA-01','Nocellara','table_large',1000);
    const c=await fresh(p,'IT-NOCELLARA-01','Nocellara','table_large',1000);
    // Fixture incompatibili volutamente: non cambia le regole agronomiche del Balance.
    await pool.query('UPDATE inventory_lots SET harvest_season=2 WHERE id=$1',[b]);
    await pool.query(`UPDATE inventory_lots SET attributes=attributes || '{"tech":"I"}'::jsonb WHERE id=$1`,[c]);
    expect((await deliver(p,[a,b,c])).statusCode).toBe(200);
    const r=await many<{location_id:string}>(pool,`SELECT r.location_id FROM ind_space_reservations r JOIN ind_jobs j ON j.id=r.job_id WHERE j.site_id=$1 AND r.state='active'`,[siteId]);
    expect(r).toHaveLength(3); expect(new Set(r.map(x=>x.location_id)).size).toBe(3);
    await invariants(p.companyId);
  });
});


describe('Patch 7 C — MAX conferimento su più sedi',()=>{
 it('un lotto supera la capacità della prima sede: due destinazioni, nessuna perdita di massa o valore',async()=>{
   const p=await player('MAX multisede');await capital(p.companyId,'500000.00');await level(p.companyId,20);
   const first=await post(p,'/api/v1/industry/sites/purchase',{districtId:'IT-NOCELLARA-01',level:1});expect(first.statusCode,first.body).toBe(201);
   const s1=(first.json() as {siteId:string}).siteId;
   await pool.query('UPDATE ind_sites SET office_level=3 WHERE id=$1',[s1]); // fixture dichiarata: sede di proprietà, ufficio 3 per abilitare la seconda sede; nessun vincolo SQL modificato
   const second=await post(p,'/api/v1/industry/sites/rent',{districtId:'IT-NOCELLARA-01',level:1});expect(second.statusCode,second.body).toBe(201);
   const s2=(second.json() as {siteId:string}).siteId;
   for(const s of [s1,s2]){expect((await post(p,`/api/v1/industry/sites/${s}/machines`,{family:'CR',level:1})).statusCode).toBe(201);expect((await post(p,`/api/v1/industry/sites/${s}/tanks`,{kind:'silo_block',level:1})).statusCode).toBe(201);}
   const cap=Number((await one<{c:string}>(pool,`SELECT sum(st.capacity)::text AS c FROM ind_silo_tanks t JOIN storage_locations st ON st.id=t.location_id WHERE t.site_id=$1`,[s1])).c);
   const kg=cap+1000;const lot=await fresh(p,'IT-NOCELLARA-01','Nocellara','table_large',kg);
   const path='/api/v1/agronomy/harvest/deliveries/group';const pv=await post(p,path+'/preview',{lotIds:[lot]},null);expect(pv.statusCode,pv.body).toBe(200);expect(pv.json()).toMatchObject({kg,transfers:2});
   expect(Number((await one<{q:string}>(pool,'SELECT quantity::text AS q FROM inventory_lots WHERE id=$1',[lot])).q)).toBe(kg);
   const commit=await post(p,path,{lotIds:[lot],kg});expect(commit.statusCode,commit.body).toBe(200);
   const totals=await one<{q:string;v:string;n:string}>(pool,`SELECT sum(kg)::text q,sum(book_value)::text v,count(*)::text n FROM agri_fresh_transfers WHERE from_lot_id=$1`,[lot]);expect([Number(totals.q),Number(totals.v),Number(totals.n)]).toEqual([kg,kg*.5,2]);
   const destinations=await many<{site_id:string}>(pool,'SELECT DISTINCT site_id FROM ind_jobs WHERE site_id=ANY($1::uuid[])',[[s1,s2]]);expect(destinations).toHaveLength(2);await invariants(p.companyId);expect(await balanced(p.companyId)).toBe('0.00');
 });
});
