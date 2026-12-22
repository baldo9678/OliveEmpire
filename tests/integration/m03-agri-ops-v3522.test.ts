import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, maybeOne, one, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import {
  agriMachines, ctTariffEurHa, cultivarOperationWindows, passWorkHours, recommendedKgPerPlant, selectivePruningOwn, workHPerRealH,
} from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M03-S03/S04/S05 su PostgreSQL isolato: mezzi, materiali, trattamenti cumulativi con EDF, fallimento e dipendenze,
 * potatura, irrigazione automatica e bilancio idrico, raccolta classificata, chiusura d'annata, ammortamenti,
 * prosecuzione offline. Il mondo usa il clima SINTETICO DI TEST (provenienza esplicita, solo orologio virtuale).
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z');
const H = 3_600_000;
let pool: Pool;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
let worldId: string;
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
const DISTRICT = 'IT-NOCELLARA-01';
let seq = 0;
const key = () => `m03o-${Date.now()}-${++seq}-abcdef`;
const drain = (now: Date) => drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m03o', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });
const at = (h: number) => new Date(epoch.getTime() + h * H);
async function drainTo(h: number) { for (let i = 0; i < 50; i++) { const r = await drain(at(h)); if (!r || (typeof r === 'object' && 'processed' in r && (r as { processed: number }).processed === 0)) break; } }

interface P { token: string; companyId: string; plotId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m03o'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Azienda ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: DISTRICT, cultivar: 'Nocellara', tech: 'T' } });
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
  const plotId = (await one<{ id: string }>(pool, 'SELECT id FROM agri_plots WHERE company_id = $1', [companyId])).id;
  return { token: b.token, companyId, plotId };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const cash = async (c: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [c])).b);
const balanced = async (c: string) => (await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d;
const buyMachine = async (p: P, machineId: string) => {
  const r = await post(p, '/api/v1/agronomy/machines/purchase', { districtId: DISTRICT, machineId });
  expect(r.statusCode, r.body).toBe(201);
  return (r.json() as { asset: { id: string } }).asset.id;
};
const order = async (p: P, sku: string, qtyKg: number) => {
  const r = await post(p, '/api/v1/agronomy/materials/orders', { districtId: DISTRICT, sku, qtyKg, supplierTier: 'regionale' });
  expect(r.statusCode, r.body).toBe(201);
};

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 agricoltura', epochAt: epoch, seed: 'm03o', clockMode: 'virtual', climateMode: 'synthetic_test' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  const config = { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 agricoltura', sessionTtlHours: 24 * 60 };
  ({ app } = await buildApp({ pool, clock, config, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Clima e isolamento', () => {
  it('clima sintetico ammesso solo con orologio virtuale; realizzazione unica e immutabile per annata e distretto', async () => {
    await expect(v3522.createWorldV3522(pool, { name: 'Mondo reale sintetico', epochAt: epoch, seed: 'x', clockMode: 'real', climateMode: 'synthetic_test' })).rejects.toThrow();
    const n = await one<{ n: string; src: string }>(pool, `SELECT count(*)::text AS n, min(source) AS src FROM world_climate WHERE world_id = $1 AND season_no = 1`, [worldId]);
    expect(n).toEqual({ n: '48', src: 'SYNTHETIC_TEST' });
    await expect(pool.query(`UPDATE world_climate SET heat = 0 WHERE world_id = $1`, [worldId])).rejects.toThrow(/immutabile/);
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM scheduled_events WHERE world_id = $1 AND type = 'AGRI_SLOT_UPDATE'`, [worldId])).n).toBe('48');
  });
});

describe('M03-S03/S05 — mezzi, materiali, trattamenti cumulativi, potatura, irrigazione, raccolta, chiusura annata', () => {
  let a: P; let tractor: string; let spreader: string; let sprayer: string;
  it('acquisto mezzi: cespite 1530, liquidità, idempotenza; nessun null del catalogo blocca l’acquisto', async () => {
    a = await player('Agri');
    const view = (await app.inject({ method: 'GET', url: '/api/v1/agronomy/machines', headers: auth(a.token) })).json() as { view: { catalog: Array<{ id: string; purchasable: boolean; nullFields: Array<{ status: string }> }> } };
    expect(view.view.catalog.every((m) => m.purchasable && m.nullFields.every((f) => f.status === 'not_applicable'))).toBe(true);
    const before = await cash(a.companyId);
    const k = key();
    const r1 = await post(a, '/api/v1/agronomy/machines/purchase', { districtId: DISTRICT, machineId: 'AG-ABBACCHIATORE-STD' }, k);
    const r2 = await post(a, '/api/v1/agronomy/machines/purchase', { districtId: DISTRICT, machineId: 'AG-ABBACCHIATORE-STD' }, k);
    expect([r1.statusCode, r2.statusCode]).toEqual([201, 200]);
    tractor = await buyMachine(a, 'AG-TRATTORE-COMPATTO-M');
    spreader = await buyMachine(a, 'AG-CONCIME-M');
    sprayer = await buyMachine(a, 'AG-FITO-M');
    expect(await cash(a.companyId)).toBe(before - 1500 - 35000 - 4000 - 9000);
    expect(await balanced(a.companyId)).toBe('0.00');
    expect((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1530'`, [a.companyId])).b).toBe('49500.00');
  });

  it('materiali: preventivo con sconto concimi, consegna al tempo del fornitore nel deposito del distretto, lotto M01 e 1200/1000', async () => {
    const q = (await post(a, '/api/v1/agronomy/materials/quote', { districtId: DISTRICT, sku: 'CO01', qtyKg: 3000, supplierTier: 'regionale' }, null)).json() as { quote: { totalEur: string; discount: number; deliveryRealH: number } };
    expect(q.quote.discount).toBeCloseTo(0.05 + (0.1 - 0.05) * (2000 / 4000), 9);
    const c0 = await cash(a.companyId);
    await order(a, 'CO01', 3000); await order(a, 'CO02', 1300); await order(a, 'FT01', 20);
    expect(await cash(a.companyId)).toBe(c0); // cassa prenotata, non addebitata
    await drainTo(1 + q.quote.deliveryRealH);
    const st = (await app.inject({ method: 'GET', url: `/api/v1/agronomy/materials?districtId=${DISTRICT}`, headers: auth(a.token) })).json() as { stock: Array<{ sku: string; availableKg: number }> };
    expect(Object.fromEntries(st.stock.map((s) => [s.sku, s.availableKg]))).toEqual({ CO01: 3000, CO02: 1300, FT01: 20 });
    expect(await balanced(a.companyId)).toBe('0.00');
    expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, a.companyId))).toEqual([]);
  });

  let opId: string;
  it('trattamento cumulativo con mezzi propri: preventivo EDF coerente con il dominio, autorizzazione atomica, idempotente e concorrente', async () => {
    clock.set(at(2));
    const request = { districtId: DISTRICT, plotIds: [a.plotId], mode: 'own', fleet: { concime: [{ tractorId: tractor, attachmentId: spreader }], fito: [{ tractorId: tractor, attachmentId: sprayer }] },
      passes: [{ passId: 'CO01' }, { passId: 'CO02_A' }, { passId: 'FT_1', sku: 'FT01' }] };
    const qr = (await post(a, '/api/v1/agronomy/operations/quote', { kind: 'treatment', request }, null)).json() as { quote: { passes: Array<{ passId: string; status: string; workH: number; costEur: string; materialKg: number; segments: Array<{ from: string; to: string }> }>; blocked: unknown; quoteToken: string; totalCostEur: string } };
    expect(qr.quote.blocked).toBeNull();
    const co01 = qr.quote.passes.find((p) => p.passId === 'CO01')!;
    const att = agriMachines(reg).find((m) => m.id === 'AG-CONCIME-M')!;
    const h = passWorkHours(reg, att, [{ plotId: 'x', ha: 10, tech: 'T' }], 1, 1500 * recommendedKgPerPlant(reg, 'Nocellara', 'T', 'CO01'));
    expect(co01.workH).toBeCloseTo(h.totalH, 9);
    expect(Number(co01.costEur)).toBeCloseTo(h.totalH * (28 + 3), 2);
    expect(co01.materialKg).toBe(3000);
    // segmenti dentro le finestre, mai sovrapposti (stessa flotta e stesso appezzamento)
    const segs = qr.quote.passes.flatMap((p) => p.segments.map((s) => [Date.parse(s.from), Date.parse(s.to)] as const)).sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < segs.length; i++) expect(segs[i]![0]).toBeGreaterThanOrEqual(segs[i - 1]![1]);
    const k = key();
    const rs = await Promise.all([post(a, '/api/v1/agronomy/operations', { kind: 'treatment', request, quoteToken: qr.quote.quoteToken }, k), post(a, '/api/v1/agronomy/operations', { kind: 'treatment', request, quoteToken: qr.quote.quoteToken }, k)]);
    expect(rs.map((r) => r.statusCode).sort(), rs.map((r) => r.body).join(' | ')).toEqual([200, 201]);
    opId = (rs[0]!.json() as { operation: { id: string } }).operation.id;
    // chiave diversa, stessa richiesta: i passaggi sono già vivi → nessun secondo lock né riserva
    const dup = await post(a, '/api/v1/agronomy/operations', { kind: 'treatment', request });
    expect(dup.statusCode).toBe(422);
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM agri_passes WHERE operation_id = $1`, [opId])).n).toBe('3');
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM inventory_reservations WHERE company_id = $1 AND state = 'active'`, [a.companyId])).n).toBe('3');
    expect(Number((await one<{ a: string }>(pool, `SELECT amount::text AS a FROM cash_reservations WHERE source_id = $1 AND state = 'active'`, [opId])).a)).toBeCloseTo(Number(qr.quote.totalCostEur), 2);
    // lock dell'appezzamento: le prenotazioni non si sovrappongono (vincolo DB)
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM resource_bookings WHERE company_id = $1 AND resource_key = $2 AND state = 'active'`, [a.companyId, `plot:${a.plotId}`])).n).not.toBe('0');
  });

  it('potatura CT su T: tariffa per intensità, cooldown biennale; la potatura propria segue squadra + rimorchio', async () => {
    const request = { districtId: DISTRICT, plotIds: [a.plotId], intensity: 'ordinary', mode: 'ct' };
    const q = (await post(a, '/api/v1/agronomy/operations/quote', { kind: 'pruning', request }, null)).json() as { quote: { passes: Array<{ costEur: string; status: string; reason: string | null }> } };
    expect(q.quote.passes[0]).toMatchObject({ costEur: '7000.00', status: 'planned' });
    expect((await post(a, '/api/v1/agronomy/operations', { kind: 'pruning', request, acceptPartial: false })).statusCode).toBe(201);
    const own = selectivePruningOwn(reg, 10, 'ordinary', agriMachines(reg).find((m) => m.id === 'AG-TRATTORE-COMPATTO-M')!, agriMachines(reg).find((m) => m.id === 'AG-RIMORCHIO-M')!);
    expect(own.teamEur).toBe(10 / 0.1 * 52);
  });

  it('esecuzione offline: arretrati elaborati in ordine col clock logico; materiali al costo storico, nutrienti con timing, lock rilasciati', async () => {
    await drainTo(40);
    const passes = await many<{ pass_id: string; status: string }>(pool, `SELECT pass_id, status FROM agri_passes WHERE company_id = $1 ORDER BY pass_id`, [a.companyId]);
    expect(passes.every((p) => p.status === 'completed')).toBe(true);
    const apps = await many<{ sku: string; kg: string; timing: string }>(pool, 'SELECT sku, kg::text, timing::text FROM agri_nutrient_applications WHERE plot_id = $1 ORDER BY sku', [a.plotId]);
    expect(apps.map((x) => [x.sku, Number(x.kg)])).toEqual([['CO01', 3000], ['CO02', 1260]]);
    expect(apps.every((x) => Number(x.timing) > 0 && Number(x.timing) <= 1)).toBe(true);
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_protections WHERE plot_id = $1', [a.plotId])).n).toBe('1');
    expect((await one<{ last_pruning_season: number; last_pruning_type: string }>(pool, 'SELECT last_pruning_season, last_pruning_type FROM agri_plot_state WHERE plot_id = $1', [a.plotId]))).toEqual({ last_pruning_season: 1, last_pruning_type: 'ordinary' });
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM resource_bookings WHERE company_id = $1 AND state = 'active'`, [a.companyId])).n).toBe('0');
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [a.companyId])).n).toBe('0');
    expect((await one<{ status: string }>(pool, 'SELECT status FROM agri_operations WHERE id = $1', [opId])).status).toBe('completed');
    expect(await balanced(a.companyId)).toBe('0.00');
    expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, a.companyId))).toEqual([]);
    // un secondo intervento di potatura nell'annata è escluso dal cooldown
    const q = (await post(a, '/api/v1/agronomy/operations/quote', { kind: 'pruning', request: { districtId: DISTRICT, plotIds: [a.plotId], intensity: 'ordinary', mode: 'ct' } }, null)).json() as { quote: { passes: Array<{ status: string; reason: string }> } };
    expect(q.quote.passes[0]!.status).toBe('excluded');
  });

  it('bilancio idrico per sottointervallo: conservazione dell’acqua; irrigazione solo con impianto, politica e budget; costo dell’acqua a ledger', async () => {
    clock.set(at(40));
    expect((await post(a, `/api/v1/agronomy/plots/${a.plotId}/irrigation`, {})).statusCode).toBe(201);
    await drainTo(47);
    const pol = await app.inject({ method: 'PUT', url: `/api/v1/agronomy/plots/${a.plotId}/irrigation/policy`, headers: auth(a.token), payload: { policy: 'quality', budgetEurSeason: '20000' } });
    expect(pol.statusCode, pol.body).toBe(200);
    const view=await app.inject({method:'GET',url:`/api/v1/agronomy/plots/${a.plotId}/irrigation/policy`,headers:auth(a.token)});
    expect(view.statusCode).toBe(200);
    const water=view.json() as {ha:string;waterEurM3:number;operationEurM3:number;eurPerMmHa:number;irrigationMonths:number[]};
    expect(Number(water.ha)).toBe(10); expect(water.irrigationMonths).toEqual(reg.param<number[]>('agriculture.climate.irrigation_months'));
    expect(water.eurPerMmHa).toBeCloseTo(10*(water.waterEurM3+water.operationEurM3),8);
    await drainTo(95);
    const s = await one<{ rain_mm: string; irrigation_mm: string; overflow_mm: string; et_mm: string; soil_water_mm: string; water_cost_eur: string; slot_done: number; quota_mm: string }>(pool,
      'SELECT rain_mm::text, irrigation_mm::text, overflow_mm::text, et_mm::text, soil_water_mm::text, water_cost_eur::text, slot_done, quota_mm::text FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [a.plotId]);
    const start = reg.param<number>('agriculture.climate.soil_start_mm');
    const resid = start + 0.85 * Number(s.rain_mm) + 0.9 * Number(s.irrigation_mm) - Number(s.overflow_mm) - Number(s.et_mm) - Number(s.soil_water_mm);
    expect(Math.abs(resid)).toBeLessThan(0.01);
    expect(s.slot_done).toBe(Math.floor(95 / 3.5) - 1);
    expect(Number(s.irrigation_mm)).toBeGreaterThan(0);
    expect(Number(s.irrigation_mm)).toBeLessThanOrEqual(Number(s.quota_mm) + 1e-6);
    expect(Number(s.water_cost_eur)).toBeCloseTo(Number(s.irrigation_mm) * 10 * 10 * 0.28, 0);
    const other = await player('Senza impianto');
    const pol2 = await app.inject({ method: 'PUT', url: `/api/v1/agronomy/plots/${other.plotId}/irrigation/policy`, headers: auth(other.token), payload: { policy: 'quality', budgetEurSeason: '100' } });
    expect(pol2.json()).toMatchObject({ error: { code: 'IRRIGATION_NOT_INSTALLED' } });
    expect(await balanced(a.companyId)).toBe('0.00');
  });

  it('raccolta manuale per mensa: tranche progressive classificate con conservazione della massa, lotti FRESH_OLIVES capitalizzati, mai oltre il raccoglibile', async () => {
    clock.set(at(97));
    const f = (await app.inject({ method: 'GET', url: `/api/v1/agronomy/plots/${a.plotId}`, headers: auth(a.token) })).json() as { sections: { forecast: { status: string; value: { harvestableKg: string } } } };
    expect(f.sections.forecast.status).toBe('available');
    const request = { districtId: DISTRICT, plotIds: [a.plotId], method: 'manual', destination: 'table', mode: 'own', workers: 40 };
    const q = (await post(a, '/api/v1/agronomy/operations/quote', { kind: 'harvest', request }, null)).json() as { quote: { passes: Array<{ status: string; reason: string | null; costEur: string; detail: { kgTarget: number; days: number; kgDay: number } }>; blocked: unknown; quoteToken: string; warnings: string[] } };
    expect(q.quote.blocked).toBeNull();
    const p = q.quote.passes[0]!;
    expect(p.status, p.reason ?? '').toBe('planned');
    expect(Number(p.costEur)).toBe(p.detail.days * 40 * 90);
    expect(q.quote.warnings.join(' ')).toMatch(/SINTETICA DI TEST/);
    expect((await post(a, '/api/v1/agronomy/operations', { kind: 'harvest', request, quoteToken: q.quote.quoteToken })).statusCode).toBe(201);
    await drainTo(140);
    const t = await one<{ kg: string; tl: string; tm: string; ts: string; oil: string; rej: string; n: string }>(pool,
      `SELECT sum(kg)::text AS kg, sum(table_large)::text AS tl, sum(table_medium)::text AS tm, sum(table_small)::text AS ts, sum(oil)::text AS oil, sum(reject)::text AS rej, count(*)::text AS n FROM agri_harvest_tranches WHERE plot_id = $1`, [a.plotId]);
    expect(Number(t.n)).toBeGreaterThan(1);
    expect(Math.abs(Number(t.tl) + Number(t.tm) + Number(t.ts) + Number(t.oil) + Number(t.rej) - Number(t.kg))).toBeLessThan(0.01);
    const harvested = Number((await one<{ h: string }>(pool, 'SELECT harvested_kg::text AS h FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [a.plotId])).h);
    expect(harvested).toBeCloseTo(Number(t.kg), 3);
    expect(harvested).toBeLessThanOrEqual(p.detail.kgTarget + 1e-6);
    const lots = await one<{ q: string; v: string }>(pool, `SELECT sum(quantity)::text AS q, sum(book_value)::text AS v FROM inventory_lots WHERE company_id = $1 AND product_code = 'FRESH_OLIVES'`, [a.companyId]);
    expect(Number(lots.q)).toBeCloseTo(Number(t.kg) - Number(t.rej), 2);
    expect(Number(lots.v)).toBeGreaterThan(0);
    const reclass=await one<{stock:string;expense:string;cash:string}>(pool,`SELECT coalesce(sum(CASE WHEN a.code='1200' THEN l.debit-l.credit ELSE 0 END),0)::text AS stock,coalesce(sum(CASE WHEN a.code='5100' THEN l.credit-l.debit ELSE 0 END),0)::text AS expense,coalesce(sum(CASE WHEN a.code='1000' THEN l.debit-l.credit ELSE 0 END),0)::text AS cash FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id JOIN accounts a ON a.id=l.account_id WHERE e.company_id=$1 AND e.posting_key='cultivation'`,[a.companyId]);
    expect(Number(reclass.stock)).toBeGreaterThan(0);expect(reclass.stock).toBe(reclass.expense);expect(Number(reclass.cash)).toBe(0);
    const harvest=await one<{v:string}>(pool,`SELECT coalesce(sum(l.debit-l.credit),0)::text AS v FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id JOIN accounts a ON a.id=l.account_id WHERE e.company_id=$1 AND a.code='1200' AND e.event_id LIKE 'agri-harvest:%' AND e.posting_key='harvest'`,[a.companyId]);
    expect(Number(lots.v)).toBeCloseTo(Number(harvest.v)+Number(reclass.stock),2);
    expect(Number(t.tl) + Number(t.tm) + Number(t.ts)).toBeGreaterThan(0);
    expect(await balanced(a.companyId)).toBe('0.00');
    expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, a.companyId))).toEqual([]);
  });

  it('fallimento di un passaggio: bloccati solo i dipendenti (stesso appezzamento e prodotto); l’indipendente prosegue', async () => {
    clock.set(at(140));
    const b = await player('Dipendenze');
    const t2 = await buyMachine(b, 'AG-TRATTORE-COMPATTO-M'); const s2 = await buyMachine(b, 'AG-CONCIME-M');
    const extra = await post(b, '/api/v1/land/purchases', { districtId: DISTRICT, sku: 'NOCELLARA-T-5-5' });
    expect(extra.statusCode).toBe(201);
    const plotB2 = (extra.json() as { plotId: string }).plotId;
    await order(b, 'CO04', 3000);
    await drainTo(142);
    // annata 2 non ancora aperta: si usano le finestre CO04 dell'annata corrente se aperte; altrimenti si passa all'annata 2
    clock.set(at(168 + 60));
    await drainTo(168 + 60);
    const request = { districtId: DISTRICT, plotIds: [b.plotId, plotB2], mode: 'own', fleet: { concime: [{ tractorId: t2, attachmentId: s2 }] }, passes: [{ passId: 'CO04_A' }, { passId: 'CO04_B' }] };
    const r = await post(b, '/api/v1/agronomy/operations', { kind: 'treatment', request });
    expect(r.statusCode, r.body).toBe(201);
    const op = (r.json() as { operation: { id: string } }).operation.id;
    // l'appezzamento starter passa a un'altra azienda prima dell'avvio (M06 P2P ammesso): il passaggio fallisce
    await pool.query('UPDATE agri_plots SET company_id = $1 WHERE id = $2', [a.companyId, plotB2]);
    await drainTo(168 + 100);
    const rows = await many<{ plot_id: string; pass_id: string; status: string; block_reason: string | null }>(pool, 'SELECT plot_id, pass_id, status, block_reason FROM agri_passes WHERE operation_id = $1 ORDER BY plot_id, pass_id', [op]);
    const mine = (pl: string, id: string) => rows.find((x) => x.plot_id === pl && x.pass_id === id)!;
    expect(mine(plotB2, 'CO04_A').status).toBe('failed');
    expect(mine(plotB2, 'CO04_B')).toMatchObject({ status: 'blocked' });
    expect(mine(plotB2, 'CO04_B').block_reason).toMatch(/Dipende dal passaggio CO04_A/);
    expect([mine(b.plotId, 'CO04_A').status, mine(b.plotId, 'CO04_B').status]).toEqual(['completed', 'completed']);
    // causa «appezzamento»: anche i passaggi di altre autorizzazioni sullo stesso appezzamento sono dipendenti; i passaggi
    // che condividono solo trattore e attrezzo con quello fallito restano indipendenti (completati)
    expect((await one<{ status: string }>(pool, 'SELECT status FROM agri_operations WHERE id = $1', [op])).status).toBe('partially_blocked');
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM inventory_reservations WHERE company_id = $1 AND state = 'active'`, [b.companyId])).n).toBe('0');
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [b.companyId])).n).toBe('0');
    expect(await balanced(b.companyId)).toBe('0.00');
    await pool.query('UPDATE agri_plots SET company_id = $1 WHERE id = $2', [b.companyId, plotB2]);
  });

  it('chiusura annata: salute/fertilità/riserve dalle formule, raccolto non raccolto perso, ammortamento e manutenzione una sola volta', async () => {
    const s = await one<{ closed: boolean; crop_yield_kg: string; harvested_kg: string; lost_kg: string; closing: { health: number[]; disease: number } }>(pool,
      'SELECT closed, crop_yield_kg::text, harvested_kg::text, lost_kg::text, closing FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [a.plotId]);
    expect(s.closed).toBe(true);
    expect(Number(s.lost_kg)).toBeCloseTo(Math.max(0, Number(s.crop_yield_kg) - Number(s.harvested_kg)), 3);
    expect(s.closing.disease).toBeGreaterThanOrEqual(0);
    expect(s.closing.disease).toBeLessThan(1);
    const st = await one<{ state_season_no: number; health: string }>(pool, 'SELECT state_season_no, health::text FROM agri_plot_state WHERE plot_id = $1', [a.plotId]);
    expect(st.state_season_no).toBe(2);
    expect(Number(st.health)).toBeCloseTo(s.closing.health[1]!, 4);
    const ch = await many<{ asset_type: string; depreciation_eur: string; maintenance_eur: string }>(pool, 'SELECT asset_type, depreciation_eur::text, maintenance_eur::text FROM agri_asset_season_charges WHERE company_id = $1 AND season_no = 1 ORDER BY asset_type, depreciation_eur', [a.companyId]);
    expect(ch.find((c) => c.asset_type === 'irrigation')).toMatchObject({ depreciation_eur: (35000 / 15).toFixed(2), maintenance_eur: '350.00' });
    expect(ch.filter((c) => c.asset_type === 'machine').map((c) => c.depreciation_eur).sort()).toEqual([(1500 / 6).toFixed(2), (35000 / 20).toFixed(2), (4000 / 12).toFixed(2), (9000 / 12).toFixed(2)].sort());
    // ripetere la chiusura non duplica nulla
    await withTx(pool, (tx) => v3522.chargeAgriAssetsForSeason(tx, worldId, 1, at(168)));
    expect((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM agri_asset_season_charges WHERE company_id = $1 AND season_no = 1', [a.companyId])).n).toBe('5');
    expect(await balanced(a.companyId)).toBe('0.00');
    // annata 2: nuova realizzazione climatica, stato persistente non resettato
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM world_climate WHERE world_id = $1 AND season_no = 2`, [worldId])).n).toBe('48');
  });

  it('il tutto è quadrato e i lotti sono coerenti per ogni azienda del mondo', async () => {
    const rows = await many<{ company_id: string; diff: string }>(pool, `SELECT e.company_id, (sum(l.debit) - sum(l.credit))::text AS diff FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.world_id = $1 GROUP BY e.company_id`, [worldId]);
    expect(rows.every((r) => r.diff === '0.00')).toBe(true);
    for (const r of rows) expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, r.company_id))).toEqual([]);
    void maybeOne; void ctTariffEurHa; void cultivarOperationWindows; void workHPerRealH;
  });
});
