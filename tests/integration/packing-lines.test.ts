import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * Richiesta del proprietario (26/11/2026, catalogo 2.6.0): macchine di confezionamento e imballaggio delle
 * olive da mensa e dell'olio. Vaschette con termosigillatrice e incartonatrice, secchielli (riempitrice +
 * chiuditrice), fusti di olive, taniche, fusti e IBC di olio (v2.9 §2.3, costi operativi v2.9 §1.8).
 */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let n = 0;
let P: { token: string; companyId: string };
let facility: { id: string; warehouse: { id: string }; silos: Array<{ id: string }>; machines: Array<{ id: string; code: string }> };
const machine = (code: string) => facility.machines.find((m) => m.code === code)!.id;

async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(P.token, method === 'GET' ? {} : { 'idempotency-key': `pk-${++n}-key` }), payload: payload as object });
interface Lot { id: string; productCode: string; categoryCode: string | null; quantityKg: string; bookValue: string; attributes: Record<string, unknown> }
const lots = async () => (await call('GET', '/api/v1/inventory')).json().lots as Lot[];
const stockOf = async (code: string) => (await lots()).filter((l) => l.productCode === code).reduce((s, l) => s + Number(l.quantityKg), 0);

/** Lotto di prova acquistato a valore (con scrittura in partita doppia), nel magazzino o nel silos. */
async function stockLot(o: { product: string; category: string | null; qty: number; unit: 'kg' | 'l'; value: string; quality: number; silo?: boolean; attributes?: Record<string, unknown> }) {
  return withTx(pool, async (tx) => {
    const lot = await one<{ id: string }>(tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
         decay_per_hour, attributes, produced_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,$11,$10) RETURNING id`,
      [worldId, P.companyId, o.silo ? facility.silos[0]!.id : facility.warehouse.id, o.product, o.category, o.unit, o.qty, o.value, o.quality, clock.now(),
        JSON.stringify({ conforming: true, ...(o.attributes ?? {}) })]);
    const eventId = `test-stock:${lot.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                    VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [worldId, P.companyId, eventId, lot.id, o.qty, o.value, o.quality, clock.now()]);
    await postEntry(tx, { companyId: P.companyId, eventId, postingKey: 'purchase', effectiveAt: clock.now(), description: 'Acquisto di prova',
      lines: [{ accountCode: '1210', debit: o.value }, { accountCode: '1000', credit: o.value }] });
    return lot.id;
  });
}
async function buy(code: string, units: number) {
  const r = await call('POST', `/api/v1/facilities/${facility.id}/packaging`, { code, units });
  expect(r.statusCode, r.body).toBe(201);
  // v3.5.3 §13: il fornitore regionale consegna in 5 minuti (merce in viaggio fino all'arrivo).
  await advanceTo(new Date(clock.now().getTime() + 6 * 60_000));
  return r.json();
}
async function run(body: Record<string, unknown>, hours: number) {
  const r = await call('POST', '/api/v1/processes', body);
  expect(r.statusCode, r.body).toBe(201);
  await advanceTo(new Date(clock.now().getTime() + hours * HOUR));
  const op = await one<{ status: string }>(pool, 'SELECT status FROM operations WHERE id = $1', [r.json().operationId]);
  expect(op.status).toBe('completed');
  return r.json();
}

let siv: string; let oil: string;
beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Confezionatore');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'pk-company-01' }),
    payload: { name: 'Confezioni del Belice', regionCode: 'sicilia' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { token: p.token, companyId: c.json().id };
  await withTx(pool, (tx) => postEntry(tx, { companyId: P.companyId, eventId: 'test-capital', postingKey: 'capital', effectiveAt: clock.now(),
    description: 'Aumento di capitale di prova', lines: [{ accountCode: '1000', debit: '100000.00' }, { accountCode: '3000', credit: '100000.00' }] }));
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('confezionamento e imballaggio (catalogo 2.6.0)', () => {
  it('the packaging machines are in the catalogue with the v2.9 §2.3 prices, and install in a food plant', async () => {
    const cat = (await call('GET', '/api/v1/catalog/industry')).json();
    const spec = (code: string) => cat.machines.find((m: { code: string }) => m.code === code);
    expect(spec('bucket_filler').sizes.M).toMatchObject({ capacity: 3000, price: '12000' });
    expect(spec('bucket_closer').sizes.S).toMatchObject({ capacity: 250, price: '2000' });
    expect(spec('olive_drum_filler').sizes.L).toMatchObject({ capacity: 25000, price: '22000' });
    expect(spec('oil_drum_filler').sizes.XL).toMatchObject({ capacity: 60000, price: '45000' });
    expect(spec('ibc_filler').sizes.M).toMatchObject({ capacity: 15000, price: '6000' });
    expect(spec('cartoner').sizes.M).toMatchObject({ capacity: 500, price: '10000' });
    expect(spec('retail_tray_sealer').sizes.M.capacity).toBe(2000); // v3.1 §5.1: RETAIL_TRAY_SEALER
    const f = await call('POST', '/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 220, storageM2: 60, name: 'Confezionamento' });
    expect(f.statusCode, f.body).toBe(201);
    for (const m of ['retail_tray_sealer', 'cartoner', 'bucket_filler', 'bucket_closer', 'olive_drum_filler', 'oil_drum_filler', 'ibc_filler', 'oil_silo']) {
      const r = await call('POST', `/api/v1/facilities/${f.json().facilityId}/machines`, { machineCode: m });
      expect(r.statusCode, `${m}: ${r.body}`).toBe(201);
    }
    await advanceTo(new Date(epoch.getTime() + 2.2 * DAY));
    facility = (await call('GET', '/api/v1/facilities')).json().facilities[0];
    siv = await stockLot({ product: 'olive_sivigliana', category: 'giants', qty: 2000, unit: 'kg', value: '4000.00', quality: 80 });
    oil = await stockLot({ product: 'oil_bulk', category: 'evo', qty: 3000, unit: 'l', value: '15000.00', quality: 80, silo: true, attributes: { oilClass: 'evo' } });
  });

  it('250 g trays (v3.1): retail tray sealer + cartoner, one M carton (32 pieces) every 32 trays, cartons valued into the lot', async () => {
    await buy('pkg_olive_tray_250_standard', 1000);
    // Merce a listino più un pallet dal fornitore regionale (€ 22): il costo storico comprende il trasporto.
    expect((await buy('pkg_carton_m', 50))).toMatchObject({ goods: '25.00', transport: '22.00', cost: '47.00' });
    expect((await buy('pkg_carton_l', 5)).cost).toBe('25.00');
    // Il cartone S non c'è in magazzino: chiederlo blocca la lavorazione; senza scelta si usa il primo disponibile (M).
    const noS = await call('POST', '/api/v1/processes/quote', { process: 'traying', lotIds: [siv], machineId: machine('retail_tray_sealer'), format: 'sivigliana_tray_250', cartonSize: 'S' });
    expect(noS.json().error.code).toBe('NO_STOCK');
    const q = (await call('POST', '/api/v1/processes/quote', { process: 'traying', lotIds: [siv], machineId: machine('retail_tray_sealer'), format: 'sivigliana_tray_250' })).json();
    // Termosigillatrice retail M 2.000 vaschette/h; incartonatrice M 500 cartoni × 32 = 16.000/h.
    expect(q.capacityPerHour).toBe(2000);
    expect(q.maxQuantity).toBe(1000);
    expect(q.warnings.join(' ')).not.toContain('a mano');
    const before = Number((await lots()).find((l) => l.id === siv)!.bookValue);
    await run({ process: 'traying', lotIds: [siv], machineId: machine('retail_tray_sealer'), format: 'sivigliana_tray_250' }, 0.8);
    const trays = (await lots()).find((l) => l.productCode === 'sivigliana_tray_250')!;
    expect(Number(trays.quantityKg)).toBe(1000);
    expect(trays.categoryCode).toBe('giants');
    expect(trays.attributes).toMatchObject({ format: 'vaschetta 250 g', packaging: 'standard' });
    expect(await stockOf('pkg_carton_m')).toBe(50 - 32);
    expect(await stockOf('pkg_carton_l')).toBe(5);
    expect(await stockOf('pkg_olive_tray_250_standard')).toBe(0);
    // 250 kg di olive + 1.000 vaschette (€ 450 + € 22 di trasporto) + 32 cartoni di 50 (€ 47) + (€0,09 + 0,12 ÷ 32) × 1.000 + avvio € 15 × 2.
    expect(Number(trays.bookValue)).toBeCloseTo(before * 250 / 2000 + 472 + 47 * 32 / 50 + 93.75 + 30, 1);
  });

  it('10 kg buckets: filler (kg/h) and closer (units/h), no carton, €0,35 a secchiello', async () => {
    await buy('pkg_olive_bucket_10_standard', 50);
    const q = (await call('POST', '/api/v1/processes/quote', { process: 'bucketing', lotIds: [siv], machineId: machine('bucket_filler'), format: 'sivigliana_bucket_10' })).json();
    expect(q.capacityPerHour).toBe(300); // 3.000 kg/h ÷ 10 kg; chiuditrice 750/h
    await run({ process: 'bucketing', lotIds: [siv], machineId: machine('bucket_filler'), format: 'sivigliana_bucket_10' }, 0.5);
    const buckets = (await lots()).find((l) => l.productCode === 'sivigliana_bucket_10')!;
    expect(Number(buckets.quantityKg)).toBe(50);
    expect(await stockOf('olive_sivigliana')).toBeCloseTo(2000 - 250 - 500, 6);
  });

  it('200 kg olive drums hold 140 kg drained (70%) and weigh 211 kg gross; the drum filler fills clean reusable drums (v3.1)', async () => {
    const d = await call('POST', `/api/v1/facilities/${facility.id}/drums`, { nominal: 200, count: 3 });
    expect(d.statusCode, d.body).toBe(201);
    expect(d.json().cost).toBe('96.00');
    const q = (await call('POST', '/api/v1/processes/quote', { process: 'olive_drumming', lotIds: [siv], machineId: machine('olive_drum_filler'), format: 'sivigliana_drum_200' })).json();
    expect(q.capacityPerHour).toBeCloseTo(10000 / 140, 6);
    await run({ process: 'olive_drumming', lotIds: [siv], machineId: machine('olive_drum_filler'), format: 'sivigliana_drum_200' }, 0.5);
    expect(await stockOf('sivigliana_drum_200')).toBe(3);
    expect(await stockOf('olive_sivigliana')).toBeCloseTo(1250 - 420, 6);
    expect(await one(pool, `SELECT count(*)::int AS n FROM container_instances WHERE status = 'packed'`)).toEqual({ n: 3 });
    const cat = (await call('GET', '/api/v1/catalog/industry')).json();
    expect(cat.packingFormats.sivigliana_drum_200).toMatchObject({ perUnit: '140', grossKg: 211, channel: 'industrial' });
  });

  it('oil: 25 l jerrycans and 200 l drums on the drum filler, 1.000 l IBC on its own filler', async () => {
    await buy('pkg_oil_tank_25_economy', 20);
    await buy('pkg_oil_drum_200_economy', 2);
    await buy('pkg_oil_ibc_1000_economy', 1);
    const tank = (await call('POST', '/api/v1/processes/quote', { process: 'oil_drumming', lotIds: [oil], machineId: machine('oil_drum_filler'), format: 'oil_tank_25000' })).json();
    expect(tank.capacityPerHour).toBe(300); // 7.500 l/h ÷ 25 l
    expect(Number(tank.estimate)).toBeCloseTo(20 * 0.35 + 15, 2); // tanica come il secchiello (€0,35) + avvio
    await run({ process: 'oil_drumming', lotIds: [oil], machineId: machine('oil_drum_filler'), format: 'oil_tank_25000' }, 0.5);
    const drum = (await call('POST', '/api/v1/processes/quote', { process: 'oil_drumming', lotIds: [oil], machineId: machine('oil_drum_filler'), format: 'oil_drum_200000' })).json();
    expect(Number(drum.estimate)).toBeCloseTo(2 * 1.5 + 15, 2); // fusto €1,50
    await run({ process: 'oil_drumming', lotIds: [oil], machineId: machine('oil_drum_filler'), format: 'oil_drum_200000' }, 0.5);
    await run({ process: 'ibc_filling', lotIds: [oil], machineId: machine('ibc_filler') }, 0.5);
    expect(await stockOf('oil_tank_25000')).toBe(20);
    expect(await stockOf('oil_drum_200000')).toBe(2);
    expect(await stockOf('oil_ibc_1000000')).toBe(1);
    expect(await stockOf('oil_bulk')).toBeCloseTo(3000 - 500 - 400 - 1000, 6);
    const ibc = (await lots()).find((l) => l.productCode === 'oil_ibc_1000000')!;
    expect(ibc.attributes).toMatchObject({ oilClass: 'evo', format: 'IBC 1.000 l' });
  });

  it('a lampante oil cannot go into an IBC; olives cannot go on the oil drum filler', async () => {
    const lamp = await stockLot({ product: 'oil_bulk', category: 'lampante', qty: 100, unit: 'l', value: '200.00', quality: 30, silo: true, attributes: { oilClass: 'lampante' } });
    const r = await call('POST', '/api/v1/processes/quote', { process: 'ibc_filling', lotIds: [lamp], machineId: machine('ibc_filler') });
    expect(r.json().error.code).toBe('CONTRACT_INELIGIBLE');
    const w = await call('POST', '/api/v1/processes/quote', { process: 'oil_drumming', lotIds: [siv], machineId: machine('oil_drum_filler') });
    expect(w.statusCode).toBe(422);
  });

  it('ledger reconciles and lot values equal the inventory accounts', async () => {
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
    expect(await many(pool, 'SELECT 1 FROM inventory_lots WHERE quantity < 0 OR reserved_quantity > quantity + 0.000001')).toEqual([]);
  });
});
