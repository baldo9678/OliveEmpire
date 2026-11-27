import { MARKET_SCALE } from '@olive/balance';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TABLE_ELIGIBLE_CALIBRES, freshMarket, harvestMethods, harvestQuality } from '@olive/balance';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import { harvestQualityScore, type VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * v3.5.1 M1a — doppia qualità, penalità di raccolta sulla sola mensa, mercato del fresco a due
 * categorie, crivellatura in stabilimento con sottocrivello all'olio (§5, §6.5, §7; test T01, T03–T06).
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let A: { token: string; companyId: string };
let n = 0; let facilityId: string; let warehouseId: string; let calibrator: string;
interface Quote { quoteId: string; categoryCode: string; price: string }
interface Lot { id: string; productCode: string; categoryCode: string | null; quantityKg: string; quality: number; attributes: Record<string, unknown> }

async function advanceTo(days: number) {
  const target = new Date(epoch.getTime() + days * DAY);
  clock.set(target);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: target, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const post = (url: string, payload: unknown = {}, idem = true) =>
  built.app.inject({ method: 'POST', url, headers: auth(A.token, idem ? { 'idempotency-key': `m1a-${++n}-key` } : {}), payload: payload as object });
const get = (url: string) => built.app.inject({ method: 'GET', url, headers: auth(A.token) });
const quotes = async () => (await get('/api/v1/market/official/prices')).json().quotes as Quote[];
const quote = async (code: string) => (await quotes()).find((q) => q.categoryCode === code)!;
const sell = async (lotId: string, kg: number, categoryCode: string) =>
  post('/api/v1/market/official/trades', { side: 'sell', lotId, quantityKg: kg, categoryCode, quoteId: (await quote(categoryCode)).quoteId });

/** Lotto di olive fresche nel magazzino dello stabilimento, a valore, con le due qualità fissate alla raccolta. */
async function lot(kg: number, i: { category: string | null; table: number; oil: number; shares?: Record<string, number> }) {
  return withTx(pool, async (tx) => {
    const attrs = { tableQuality: i.table, oilQuality: i.oil, ...(i.shares ? { calibreShares: i.shares, destination: 'table' } : { calibrated: true }) };
    const quality = i.category === 'oil' ? i.oil : i.table;
    const l = await one<{ id: string }>(tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
         decay_per_hour, attributes, produced_at, cultivar_code, harvest_season) VALUES ($1,$2,$3,'olive_fresh',$4,'kg',$5,$6,$7,$8,0,$9,$8,'nocellara',1) RETURNING id`,
      [worldId, A.companyId, warehouseId, i.category, kg, kg.toFixed(2), quality, clock.now(), JSON.stringify(attrs)]);
    const eventId = `m1a-lot:${l.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                    VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [worldId, A.companyId, eventId, l.id, kg, kg.toFixed(2), quality, clock.now()]);
    await postEntry(tx, { companyId: A.companyId, eventId, postingKey: 'purchase', effectiveAt: clock.now(), description: 'Olive fresche di prova',
      lines: [{ accountCode: '1200', debit: kg.toFixed(2) }, { accountCode: '1000', credit: kg.toFixed(2) }] });
    return l.id;
  });
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase());
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Crivellatore');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'm1a-company' }),
    payload: { name: 'Calibri di Sicilia', regionCode: 'sicilia' } });
  A = { token: p.token, companyId: c.json().id };
  const f = await post('/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'agri_shed', coveredM2: 120, storageM2: 60 });
  expect(f.statusCode, f.body).toBe(201);
  facilityId = f.json().facilityId;
  const m = await post(`/api/v1/facilities/${facilityId}/machines`, { machineCode: 'calibrator', size: 'M' });
  expect(m.statusCode, m.body).toBe(201);
  calibrator = m.json().assetId;
  await advanceTo(4.05); // venerdì: finestra della mensa aperta, quotazioni pubblicate
  const fac = (await get('/api/v1/facilities')).json().facilities.find((x: { id: string }) => x.id === facilityId);
  warehouseId = fac.warehouse.id;
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.1 M1a — doppia qualità e mercato del fresco a due categorie', () => {
  it('T03: mechanical harvest lowers only the table quality (95/96 → 70/96 with the shaker); no direct oil penalty', () => {
    const shaker = harvestMethods.find((m) => m.code === 'mechanical')!;
    expect(harvestMethods.map((m) => [m.code, m.tableQualityDelta, m.oilQualityDelta]))
      .toEqual([['manual', 0, 0], ['assisted', -10, 0], ['mechanical', -25, 0], ['straddle', -40, 0]]);
    const ideal = { nutrition: 0.85, water: 1, health: 100, vegetative: 0.8, maturity: 0.6 };
    expect(harvestQualityScore({ ...ideal, potential: 95, destination: 'table', methodDelta: shaker.tableQualityDelta })).toBe(70);
    expect(harvestQualityScore({ ...ideal, potential: 96, destination: 'oil', methodDelta: shaker.oilQualityDelta })).toBe(96);
    expect([harvestQuality.tableMinQuality, harvestQuality.oilMinQuality]).toEqual([50, 40]);
  });

  it('two fresh categories only: table €2,25 (8.000 t) and oil €1,30 (12.000 t) per 1.000 active, no per-calibre quotes', async () => {
    expect(freshMarket.categories.map((c) => [c.code, c.basePrice, c.referenceTonsPer1000])).toEqual([['table', '2.25', 8000 * MARKET_SCALE], ['oil', '1.30', 12000 * MARKET_SCALE]]); // ritarati sullo starter kit (27/11/2026)
    const q = await quotes();
    expect(q.map((x) => x.categoryCode)).toEqual(['table', 'oil']);
    const r = await post('/api/v1/market/official/trades', { side: 'sell', lotId: '00000000-0000-4000-8000-000000000000', quantityKg: 1, categoryCode: 'giants', quoteId: q[0]!.quoteId });
    expect(r.statusCode).toBe(404);
  });

  it('T01: Giants and Jumbo sell at the same primary price per kg; an uncalibrated table lot of only table calibres too', async () => {
    const table = Number((await quote('table')).price);
    const giants = await lot(100, { category: 'giants', table: 92, oil: 90 });
    const jumbo = await lot(100, { category: 'jumbo', table: 60, oil: 90 });
    const g = (await sell(giants, 100, 'table')).json();
    const j = (await sell(jumbo, 100, 'table')).json();
    expect(Number(g.price)).toBeCloseTo(table, 4);
    expect(Number(j.price)).toBeCloseTo(table, 4); // nessun moltiplicatore di calibro né di qualità
    expect(g.gross).toBe(j.gross);
    const mixed = await lot(200, { category: null, table: 85, oil: 85, shares: { giants: 0.5, jumbo: 0.5 } });
    const m = (await sell(mixed, 200, 'table')).json();
    expect(m).toMatchObject({ tableKg: 200, oilKg: 0 });
    expect(Number(m.price)).toBeCloseTo(table, 4);
  });

  it('an uncalibrated lot sold as table is classified by the buyer: undersize paid at the oil price', async () => {
    const [table, oil] = [Number((await quote('table')).price), Number((await quote('oil')).price)];
    const id = await lot(1000, { category: null, table: 85, oil: 88, shares: { colossal: 0.6, large: 0.25, medium: 0.1, small: 0.05 } });
    const s = (await sell(id, 1000, 'table')).json();
    expect(s).toMatchObject({ tableKg: 850, oilKg: 150 });
    expect(Number(s.gross)).toBeCloseTo(850 * table + 150 * oil, 2);
  });

  it('T04: a large fruit with insufficient table quality but oil quality 96 is eligible as oil, not table, and not downgraded by size', async () => {
    const id = await lot(500, { category: 'super_colossal', table: 40, oil: 96 });
    const rej = await sell(id, 100, 'table');
    expect(rej.json().error.code).toBe('CONTRACT_INELIGIBLE');
    const ok = await sell(id, 100, 'oil');
    expect(ok.statusCode, ok.body).toBe(201);
    expect(Number(ok.json().price)).toBeCloseTo(Number((await quote('oil')).price), 4);
    const inv = (await get('/api/v1/inventory')).json().lots as Array<Lot & { tableEligible: boolean }>;
    expect(inv.find((l) => l.id === id)!.tableEligible).toBe(false);
  });

  let undersize = '';
  it('T06: crivellatura of 2.400 kg in the plant: output mass = input, undersize to one oil lot, no new macro harvest', async () => {
    const id = await lot(2400, { category: null, table: 90, oil: 94, shares: { giants: 0.35, extra_jumbo: 0.3, large: 0.2, medium: 0.1, small: 0.05 } });
    const prod0 = await one<{ kg: string }>(pool, 'SELECT coalesce(sum(harvested_kg),0)::text AS kg FROM global_crop_production WHERE world_id = $1', [worldId]);
    const start = await post('/api/v1/processes', { process: 'calibration', lotIds: [id], machineId: calibrator });
    expect(start.statusCode, start.body).toBe(201);
    await advanceTo(4.25);
    const out = ((await get('/api/v1/inventory')).json().lots as Lot[]).filter((l) => l.productCode === 'olive_fresh' && (l.attributes.calibrated === true) && l.id !== id
      && ['giants', 'extra_jumbo', 'large', 'oil'].includes(l.categoryCode ?? '') && Number(l.quantityKg) > 0 && l.attributes.tableQuality === 90);
    const byCat = Object.fromEntries(out.map((l) => [l.categoryCode, Number(l.quantityKg)]));
    expect(byCat).toEqual({ giants: 840, extra_jumbo: 720, large: 480, oil: 360 }); // seed C02: 2.400 = 840 + 720 + 480 + 360
    expect((Object.values(byCat) as number[]).reduce((a, b) => a + b, 0)).toBeCloseTo(2400, 6);
    const oilLot = out.find((l) => l.categoryCode === 'oil')!;
    expect(oilLot.attributes).toMatchObject({ undersize: true, destination: 'oil' });
    // Conserva la qualità olearia (94 contro 90 della mensa, stesso decadimento): il calibro non la penalizza.
    const giantsLot = out.find((l) => l.categoryCode === 'giants')!;
    expect(oilLot.quality / giantsLot.quality).toBeCloseTo(94 / 90, 2);
    undersize = oilLot.id;
    const prod1 = await one<{ kg: string }>(pool, 'SELECT coalesce(sum(harvested_kg),0)::text AS kg FROM global_crop_production WHERE world_id = $1', [worldId]);
    expect(prod1.kg).toBe(prod0.kg);
    expect(TABLE_ELIGIBLE_CALIBRES).not.toContain('medium');
  });

  it('T05: healthy Superior/Small goes to oil — sale as oil and milling allowed, never table or table processes', async () => {
    expect((await sell(undersize, 10, 'table')).json().error.code).toBe('CONTRACT_INELIGIBLE');
    const legacy = await lot(300, { category: 'medium', table: 90, oil: 90 }); // lotto legacy crivellato prima della v3.5.1
    expect((await sell(legacy, 10, 'table')).json().error.code).toBe('CONTRACT_INELIGIBLE');
    const load = await post('/api/v1/processes/quote', { process: 'table_load', lotIds: [legacy] }, false);
    expect(JSON.stringify(load.json())).toMatch(/VALIDATION_ERROR|calibr/i);
    const ok = await sell(undersize, 10, 'oil');
    expect(ok.statusCode, ok.body).toBe(201);
    expect(Number(ok.json().price)).toBeCloseTo(Number((await quote('oil')).price), 4);
  });

  it('ledger reconciles after the M1a trades', async () => {
    const r = await reconcile(pool, A.companyId);
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });
});
