import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { cultivarHarvestWindows, plantsPerHa, recommendedKgPerPlant, type Tech } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * Simulazione integrata di 5 annate consecutive con clima SINTETICO DI TEST dichiarato (P0-01 aperto) per quattro
 * starter: Nocellara T, Coratina I, Arbequina S, Koroneiki S. Stesso programma colturale per tutti (contoterzista
 * ordinario, dosi raccomandate, FT01, potatura biennale CT ordinaria, impianto irriguo con politica «quality»),
 * raccolta con la tecnica compatibile. Nessun ricavo: vendita e trasformazione arrivano con M04/M06/M09.
 * Produce docs/M03_Simulazione_5_Annate.md e .json. Obiettivo: stabilità del motore e squilibri tra starter.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z');
const H = 3_600_000; const SEASON = 168; const SEASONS = 5;
let pool: Pool;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
let worldId: string;
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
let seq = 0;
const key = () => `sim5-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drainTo = async (h: number) => { for (let i = 0; i < 50; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-sim5', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };

interface Co { name: string; cultivar: string; tech: Tech; district: string; method: 'manual' | 'shaker' | 'overrow'; destination: 'table' | 'oil'; token: string; userId: string; companyId: string; plotId: string; ha: number }
const STARTERS: Array<Omit<Co, 'token' | 'userId' | 'companyId' | 'plotId' | 'ha'>> = [
  { name: 'Nocellara T', cultivar: 'Nocellara', tech: 'T', district: 'IT-NOCELLARA-01', method: 'manual', destination: 'table' },
  { name: 'Coratina I', cultivar: 'Coratina', tech: 'I', district: 'IT-CORATINA-01', method: 'shaker', destination: 'oil' },
  { name: 'Arbequina S', cultivar: 'Arbequina', tech: 'S', district: 'ES-ARBEQUINA-01', method: 'overrow', destination: 'oil' },
  { name: 'Koroneiki S', cultivar: 'Koroneiki', tech: 'S', district: 'GR-KORONEIKI-01', method: 'overrow', destination: 'oil' },
];
const cos: Co[] = [];
const flags: Record<string, string[]> = {};
let lastError = '';
const flag = (c: Co, s: number, msg: string) => { (flags[`${c.name}|${s}`] ??= []).push(msg); };
/** Solo i rifiuti per liquidità o materiali insufficienti sono ammessi (e registrati): rivelano lo squilibrio, non un errore del motore. */
const expectOk = (c: Co, s: number, what: string, code: number) => {
  if (code === 201) return;
  expect(['INSUFFICIENT_FUNDS', 'NO_STOCK']).toContain(lastError);
  flag(c, s, `${what} rifiutata: ${lastError === 'NO_STOCK' ? 'materiali insufficienti' : 'liquidità insufficiente'}`);
};
const rows: Array<Record<string, number | string>> = [];

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 simulazione', epochAt: epoch, seed: 'sim5', clockMode: 'virtual', climateMode: 'synthetic_test' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 simulazione', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  for (const s of STARTERS) {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('sim'), password: 'password-sicura-123', displayName: s.name, timezone: 'Europe/Rome' } });
    const b = r.json() as { token: string; user: { id: string } };
    await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Sim ${s.name} ${Math.random().toString(36).slice(2, 6)}` } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: s.district, cultivar: s.cultivar, tech: s.tech } })).statusCode).toBe(201);
    const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
    const plot = await one<{ id: string; ha: string }>(pool, 'SELECT id, ha::text FROM agri_plots WHERE company_id = $1', [companyId]);
    cos.push({ ...s, token: b.token, userId: b.user.id, companyId, plotId: plot.id, ha: Number(plot.ha) });
  }
}, 600_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

const auth2 = (c: Co, k?: string) => auth(c.token, k ? { 'idempotency-key': k } : {});
async function authorize(c: Co, kind: string, request: unknown) {
  const r = await app.inject({ method: 'POST', url: '/api/v1/agronomy/operations', headers: auth2(c, key()), payload: { kind, request, acceptPartial: true } as Record<string, unknown> });
  if (r.statusCode >= 400) lastError = (r.json() as { error: { code: string } }).error.code;
  return r.statusCode;
}
const cashNow = async (c: Co) => (await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [c.companyId])).b;
const sumLedger = async (c: Co, code: string, from: Date, to: Date) => Number((await one<{ s: string }>(pool,
  `SELECT coalesce(sum(l.debit - l.credit),0)::text AS s FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
    WHERE e.company_id = $1 AND a.code = $2 AND e.effective_at >= $3 AND e.effective_at < $4`, [c.companyId, code, from, to])).s);

describe('Simulazione integrata di 5 annate (clima sintetico di test)', () => {
  it('quattro starter, stesso programma colturale: motore stabile, massa e ledger conservati', async () => {
    for (let s = 1; s <= SEASONS; s++) {
      const S = (s - 1) * SEASON;
      clock.set(at(S + 0.25));
      for (const c of cos) {
        const plants = Math.round(c.ha * plantsPerHa(reg, c.tech));
        for (const sku of ['CO01', 'CO02', 'CO03', 'CO04']) {
          const qty = Math.ceil(plants * recommendedKgPerPlant(reg, c.cultivar, c.tech, sku));
          const o = await app.inject({ method: 'POST', url: '/api/v1/agronomy/materials/orders', headers: auth2(c, key()), payload: { districtId: c.district, sku, qtyKg: qty, supplierTier: 'locale' } });
          if (o.statusCode !== 201) { expect(o.json()).toMatchObject({ error: { code: 'INSUFFICIENT_FUNDS' } }); flag(c, s, `ordine ${sku} rifiutato: liquidità insufficiente`); }
        }
        const ft = await app.inject({ method: 'POST', url: '/api/v1/agronomy/materials/orders', headers: auth2(c, key()), payload: { districtId: c.district, sku: 'FT01', qtyKg: c.ha * 2, supplierTier: 'locale' } });
        if (ft.statusCode !== 201) flag(c, s, 'ordine FT01 rifiutato: liquidità insufficiente');
      }
      await drainTo(S + 0.75); clock.set(at(S + 1));
      for (const c of cos) {
        expectOk(c, s, 'trattamenti', await authorize(c, 'treatment', { districtId: c.district, plotIds: [c.plotId], mode: 'ct', ctTier: 'M',
          passes: ['CO01', 'CO02_A', 'CO02_B', 'CO03', 'CO04_A', 'CO04_B'].map((passId) => ({ passId })).concat([{ passId: 'FT_1', sku: 'FT01' } as never]) }));
        const pr = await authorize(c, 'pruning', { districtId: c.district, plotIds: [c.plotId], intensity: 'ordinary', mode: 'ct' });
        if (pr === 409) expectOk(c, s, 'potatura', pr); else expect([201, 422]).toContain(pr); // 422 = nessun passaggio pianificabile (cooldown biennale)
        if (s === 1) { const ir = await app.inject({ method: 'POST', url: `/api/v1/agronomy/plots/${c.plotId}/irrigation`, headers: auth2(c, key()), payload: {} }); if (ir.statusCode !== 201) console.log('[sim] irr', ir.body); expect(ir.statusCode).toBe(201); }
      }
      if (s === 1) {
        await drainTo(S + 8); clock.set(at(S + 8));
        for (const c of cos) expect((await app.inject({ method: 'PUT', url: `/api/v1/agronomy/plots/${c.plotId}/irrigation/policy`, headers: auth(c.token), payload: { policy: 'quality', budgetEurSeason: '60000' } })).statusCode).toBe(200);
      }
      await drainTo(S + 110); clock.set(at(S + 110));
      for (const c of cos) {
        const w = cultivarHarvestWindows(reg, c.cultivar);
        expect(w.oil[1]).toBeGreaterThan(110);
        const req = { districtId: c.district, plotIds: [c.plotId], method: c.method, destination: c.destination, mode: c.method === 'manual' ? 'own' : 'ct', ...(c.method === 'manual' ? { workers: 40 } : {}) };
        expectOk(c, s, 'raccolta', await authorize(c, 'harvest', req));
      }
      await drainTo(S + SEASON + 0.01);
      for (const c of cos) {
        const from = at(S); const to = at(S + SEASON + 0.02);
        const ps = await one<{ harvested_kg: string; lost_kg: string; crop_yield_kg: string; irrigation_mm: string; water_cost_eur: string; closing: { health: number[]; fertility: number[]; reserves: number[]; ws: number; potentialKg: number } }>(pool,
          'SELECT harvested_kg::text, lost_kg::text, crop_yield_kg::text, irrigation_mm::text, water_cost_eur::text, closing FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2', [c.plotId, s]);
        const harvestCost = Number((await one<{ s: string }>(pool, `SELECT coalesce(sum(a.cost_eur),0)::text AS s FROM agri_passes a WHERE a.plot_id = $1 AND a.season_no = $2 AND a.kind = 'harvest' AND a.status = 'completed'`, [c.plotId, s])).s);
        const workCost = Number((await one<{ s: string }>(pool, `SELECT coalesce(sum(a.cost_eur),0)::text AS s FROM agri_passes a WHERE a.plot_id = $1 AND a.season_no = $2 AND a.kind <> 'harvest' AND a.status = 'completed'`, [c.plotId, s])).s);
        const matCost = Number((await one<{ s: string }>(pool, `SELECT coalesce(sum((a.detail->>'materialsEur')::numeric),0)::text AS s FROM agri_passes a WHERE a.plot_id = $1 AND a.season_no = $2 AND a.status = 'completed'`, [c.plotId, s])).s);
        const ch = await one<{ dep: string; maint: string }>(pool, `SELECT coalesce(sum(depreciation_eur),0)::text AS dep, coalesce(sum(maintenance_eur),0)::text AS maint FROM agri_asset_season_charges WHERE company_id = $1 AND season_no = $2`, [c.companyId, s]);
        const cash = Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [c.companyId])).b);
        const stock = await one<{ fresh: string; mat: string; kg: string }>(pool, `SELECT coalesce(sum(book_value) FILTER (WHERE product_code = 'FRESH_OLIVES'),0)::text AS fresh, coalesce(sum(book_value) FILTER (WHERE product_code <> 'FRESH_OLIVES'),0)::text AS mat,
          coalesce(sum(quantity) FILTER (WHERE product_code = 'FRESH_OLIVES'),0)::text AS kg FROM inventory_lots WHERE company_id = $1 AND status = 'available'`, [c.companyId]);
        const cls = await one<{ tl: string; tm: string; ts: string; oil: string; rej: string }>(pool, `SELECT coalesce(sum(table_large),0)::text AS tl, coalesce(sum(table_medium),0)::text AS tm, coalesce(sum(table_small),0)::text AS ts, coalesce(sum(oil),0)::text AS oil, coalesce(sum(reject),0)::text AS rej FROM agri_harvest_tranches WHERE plot_id = $1 AND season_no = $2`, [c.plotId, s]);
        rows.push({ starter: c.name, season: s, cropKg: Math.round(Number(ps.crop_yield_kg)), potentialKg: Math.round(ps.closing.potentialKg), harvestedKg: Math.round(Number(ps.harvested_kg)), lostKg: Math.round(Number(ps.lost_kg)),
          tableKg: Math.round(Number(cls.tl) + Number(cls.tm) + Number(cls.ts)), oilKg: Math.round(Number(cls.oil)), rejectKg: Math.round(Number(cls.rej)),
          workEur: Math.round(workCost), materialsEur: Math.round(matCost), harvestEur: Math.round(harvestCost), waterEur: Math.round(Number(ps.water_cost_eur)), waterM3: Math.round(Number(ps.irrigation_mm) * 10 * c.ha),
          depreciationEur: Math.round(Number(ch.dep)), maintenanceEur: Math.round(Number(ch.maint)),
          health: Number(ps.closing.health[1]!.toFixed(3)), fertility: Number(ps.closing.fertility[1]!.toFixed(3)), reserves: Number(ps.closing.reserves[1]!.toFixed(1)), summerCoverage: Number(ps.closing.ws.toFixed(3)),
          note: (flags[`${c.name}|${s}`] ?? []).join('; ') || '—', cashEur: Math.round(cash), freshStockKg: Math.round(Number(stock.kg)), freshStockEur: Math.round(Number(stock.fresh)), materialsStockEur: Math.round(Number(stock.mat)) });
        void to; void from; void sumLedger;
        // stabilità: valori finiti, salute/fertilità nei limiti, massa del raccolto conservata
        expect(Number.isFinite(Number(ps.crop_yield_kg))).toBe(true);
        expect(ps.closing.health[1]).toBeGreaterThanOrEqual(reg.param<number>('agriculture.biology.health_floor'));
        expect(ps.closing.health[1]).toBeLessThanOrEqual(1);
        expect(Math.abs(Number(cls.tl) + Number(cls.tm) + Number(cls.ts) + Number(cls.oil) + Number(cls.rej) - Number(ps.harvested_kg))).toBeLessThan(0.01);
        expect(Number(ps.harvested_kg)).toBeLessThanOrEqual(Number(ps.crop_yield_kg) + 1e-6);
        expect(Number(ps.harvested_kg) + Number(ps.lost_kg)).toBeCloseTo(Number(ps.crop_yield_kg), 2);
      }
    }
    if (process.env.SIM5_DUMP) {
      const noc = cos[0]!;
      const led = await many<{ at: string; d: string; amt: string; ev: string }>(pool, `SELECT e.effective_at::text AS at, e.description AS d, (l.debit - l.credit)::text AS amt, e.event_id AS ev FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
        WHERE e.company_id = $1 AND a.code = '1000' ORDER BY e.effective_at, e.created_at, e.id`, [noc.companyId]);
      const evs = await many(pool, `SELECT type, execute_at::text, priority, status, payload::text FROM scheduled_events WHERE world_id = $1 ORDER BY execute_at, priority, id`, [worldId]);
      // impronta per il confronto tra esecuzioni (riproducibilità): saldi di tutti i conti, lotti con quantità e qualità
      const fp = [];
      for (const c of cos) {
        const acc = await many<{ code: string; b: string }>(pool, 'SELECT code, balance::text AS b FROM accounts WHERE company_id = $1 AND balance <> 0 ORDER BY code', [c.companyId]);
        const lots = await many<{ p: string; st: string; q: string; qs: string | null; bv: string }>(pool, `SELECT product_code AS p, status AS st, quantity::text AS q, quality_score::text AS qs, book_value::text AS bv FROM inventory_lots WHERE company_id = $1 ORDER BY product_code, status, quantity, quality_score, book_value`, [c.companyId]);
        const je = await one<{ n: string; d: string }>(pool, 'SELECT count(DISTINCT e.id)::text AS n, coalesce(sum(l.debit),0)::text AS d FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.company_id = $1', [c.companyId]);
        fp.push({ starter: c.name, accounts: acc, lots, journal: je });
      }
      writeFileSync(process.env.SIM5_DUMP, JSON.stringify({ fp, led: led.map((x) => ({ at: x.at, d: x.d, amt: x.amt })), evs: evs.map((e) => ({ ...(e as object), payload: undefined })) }, null, 1));
    }
    for (const c of cos) {
      expect((await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c.companyId])).d).toBe('0.00');
      expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, c.companyId))).toEqual([]);
    }
    expect((await many(pool, `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND status = 'dead'`, [worldId])).length).toBe(0);
    // report
    writeFileSync('docs/M03_Simulazione_5_Annate.json', JSON.stringify({ climate: 'SYNTHETIC_TEST (seed sim5) — non osservato', balance: reg.version, rows }, null, 1));
    const cols = Object.keys(rows[0]!);
    const tot = (name: string, k: string) => rows.filter((r) => r.starter === name).reduce((a, r) => a + Number(r[k]), 0);
    const md = [
      '# M03 — Simulazione integrata di 5 annate (clima sintetico di test)', '',
      `Generato da \`tests/integration/m03-simulation-5-annate.test.ts\` sul Balance ${reg.version}, mondo con orologio virtuale e clima **SINTETICO DI TEST** (seed \`sim5\`): non è una climatologia osservata (P0-01 aperto). Nessun ricavo: vendita, trasformazione e conferimento arrivano con M04/M06/M09; il raccolto resta in campo e la sua qualità decade.`, '',
      'Programma identico per tutti: contoterzista ordinario (M) per CO01–CO04 a dose raccomandata e FT01 al primo passaggio, potatura CT ordinaria biennale, impianto irriguo nell’annata 1 con politica «quality» e budget 60.000 €/annata; raccolta Nocellara manuale (40 operai, mensa), Coratina scuotitore CT, Arbequina e Koroneiki scavallante CT (olio). Patologie non attive (MIG-DISC-14).', '',
      '## Dati per annata', '',
      `| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${cols.map((k) => r[k]).join(' | ')} |`), '',
      '## Totali sulle 5 annate', '',
      '| Starter | Raccolto kg | Perso kg | Mensa kg | Lavorazioni € | Materiali € | Raccolta € | Acqua € | Ammortamenti € | Manutenzione € | Costo €/kg raccolto | Liquidità finale € |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      ...cos.map((c) => { const h = tot(c.name, 'harvestedKg'); const cost = ['workEur', 'materialsEur', 'harvestEur', 'waterEur', 'depreciationEur', 'maintenanceEur'].reduce((a, k) => a + tot(c.name, k), 0);
        return `| ${c.name} | ${h} | ${tot(c.name, 'lostKg')} | ${tot(c.name, 'tableKg')} | ${tot(c.name, 'workEur')} | ${tot(c.name, 'materialsEur')} | ${tot(c.name, 'harvestEur')} | ${tot(c.name, 'waterEur')} | ${tot(c.name, 'depreciationEur')} | ${tot(c.name, 'maintenanceEur')} | ${h ? (cost / h).toFixed(3) : 'n.d.'} | ${rows.filter((r) => r.starter === c.name).at(-1)!.cashEur} |`; }), '',
    ].join('\n');
    writeFileSync('docs/M03_Simulazione_5_Annate.md', md);
  }, 1_800_000);
});
