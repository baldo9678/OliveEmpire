import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { arriveShipment, drainDue, many, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import { palletPrice, palletsOf, regionDistanceKm, commercialMinutes, type VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock, legacyBareLand } from './helpers';

/**
 * v3.5.3 consolidato C3 — logistica (§13) sul database: movimentazione locale a +1 minuto (A41), portale fornitori (A44),
 * merce in transito e riavvio (A45), mezzo proprio e overflow autorizzato (A46). A42/A43 sul mercato secondario: commerce.test e unit.
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let P: { token: string; companyId: string }; let n = 0;
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(P.token, method === 'GET' ? {} : { 'idempotency-key': `c3-${++n}-key` }), payload: payload as object });
async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const after = (ms: number) => advanceTo(new Date(clock.now().getTime() + ms));
const cash = async () => Number((await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [P.companyId])).balance);
interface Lot { id: string; productCode: string; quantityKg: string; bookValue: string; quality: number; locationId: string }
const lots = async () => (await call('GET', '/api/v1/inventory')).json().lots as Lot[];
let warehouseId: string;

/** Olive fresche di prova nel cassone di un appezzamento (registrazione bilanciata). */
async function freshLot(bufferId: string, kg: number, key: string) {
  return withTx(pool, async (tx) => {
    const l = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
        last_quality_at, decay_per_hour, produced_at, attributes) VALUES ($1,$2,$3,'olive_fresh','oil','kg',$4,$5,90,$6,0.01,$6,'{}') RETURNING id`,
      [worldId, P.companyId, bufferId, kg, (kg * 0.5).toFixed(2), clock.now()]);
    await postEntry(tx, { companyId: P.companyId, eventId: `c3-${key}`, postingKey: 'x', effectiveAt: clock.now(), description: 'Test: olive di prova',
      lines: [{ accountCode: '1200', debit: (kg * 0.5).toFixed(2) }, { accountCode: '3000', credit: (kg * 0.5).toFixed(2) }] });
    return l.id;
  });
}
const bufferIn = (region: string) => one<{ id: string }>(pool, `SELECT s.id FROM storage_locations s JOIN land_plots p ON p.id = s.plot_id JOIN regions r ON r.id = p.region_id
  WHERE s.company_id = $1 AND s.type = 'field_buffer' AND r.code = $2 LIMIT 1`, [P.companyId, region]).then((x) => x.id);

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { regions: 'all', starterKit: true, recurring: false }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Logistica');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'c3-company-0001' }), payload: { name: 'Oleificio Logistico', cultivarCode: 'nocellara' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { token: p.token, companyId: c.json().id };
  await withTx(pool, (tx) => postEntry(tx, { companyId: P.companyId, eventId: 'c3-capital', postingKey: 'capital', effectiveAt: clock.now(), description: 'Capitale di prova',
    lines: [{ accountCode: '1000', debit: '200000.00' }, { accountCode: '3000', credit: '200000.00' }] }));
  await after(3 * DAY); // stabilimento della dotazione operativo
  const f = (await call('GET', '/api/v1/facilities')).json().facilities[0];
  expect(f.status).toBe('operational');
  warehouseId = f.warehouse.id;
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.3 consolidato C3 — logistica', () => {
  it('A41: own orchard in the plant zone → arrival at +1 minute, cost 0, quality keeps decaying, delivered offline by the scheduler', async () => {
    const lot = await freshLot(await bufferIn('sicilia'), 1000, 'a41');
    const c0 = await cash();
    const t = await call('POST', '/api/v1/processes', { process: 'transfer', lotIds: [lot], destinationLocationId: warehouseId });
    expect(t.statusCode, t.body).toBe(201);
    expect(t.json().quote).toMatchObject({ estimate: '0.00', transport: { kind: 'internal_local', km: 0, minutes: 1, cost: '0.00', pallets: 0 }, durationSeconds: 60 });
    await after(30_000);
    expect((await lots()).some((l) => l.locationId === warehouseId && l.productCode === 'olive_fresh')).toBe(false); // ancora in movimento
    await after(31_000);
    const inPlant = (await lots()).filter((l) => l.locationId === warehouseId && l.productCode === 'olive_fresh');
    expect(inPlant.reduce((s, l) => s + Number(l.quantityKg), 0)).toBeCloseTo(1000, 3);
    expect(inPlant[0]!.quality).toBeLessThan(90);
    expect(inPlant[0]!.quality).toBeGreaterThan(89.9);
    expect(await cash()).toBeCloseTo(c0, 2);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  let shipmentId: string;
  it('A44: supplier portal — every tier with goods, discount, pallets, transport, delivered and unit cost, ETA; volume discount once', async () => {
    const q = (await call('GET', '/api/v1/suppliers/packaging/quotes?code=pkg_oil_500_standard&units=10000')).json().quotes as Array<Record<string, number | string>>;
    expect(q.map((x) => x.tier).sort()).toEqual(['international', 'local', 'national', 'producer', 'regional']);
    for (let i = 1; i < q.length; i++) expect(Number(q[i]!.delivered)).toBeGreaterThanOrEqual(Number(q[i - 1]!.delivered)); // ordinati per costo consegnato
    const intl = q.find((x) => x.tier === 'international')!;
    expect(intl.discount).toBeCloseTo(0.10, 6); // 10.000 pezzi: −10% (una volta sola)
    expect(Number(intl.goods)).toBeCloseTo(0.85 * 10_000 * 0.85 * 0.90, 2);
    expect(intl.pallets).toBe(palletsOf('pkg_oil_500_standard', 'unit', 10_000));
    expect(Number(intl.transport)).toBeCloseTo(Number(intl.pallets) * palletPrice(Number(intl.km)), 2);
    const c0 = await cash();
    const r = await call('POST', `/api/v1/facilities/${(await call('GET', '/api/v1/facilities')).json().facilities[0].id}/packaging`,
      { code: 'pkg_oil_500_standard', units: 10_000, supplier: 'international' });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ cost: Number(intl.delivered).toFixed(2), etaMinutes: intl.etaMinutes, supplier: 'international' });
    expect(await cash()).toBeCloseTo(c0 - Number(intl.delivered), 2); // merce + trasporto pagati all'ordine
    const s = await one<{ id: string; arrive_at: Date; kind: string }>(pool, `SELECT id, arrive_at, kind FROM shipments WHERE source = 'supplier' AND source_ref = $1`, [r.json().lotId]);
    expect(s.kind).toBe('commercial');
    expect(new Date(s.arrive_at).getTime() - clock.now().getTime()).toBe(Number(intl.etaMinutes) * 60_000);
    shipmentId = s.id;
  });

  it('A45: goods in transit — reserved space, no early use, no double arrival after a restart', async () => {
    const inv = (await call('GET', '/api/v1/inventory')).json();
    const tr = inv.inTransit.find((x: { productCode: string }) => x.productCode === 'pkg_oil_500_standard');
    expect(tr).toMatchObject({ quantity: 10_000, kind: 'commercial' });
    expect(inv.lots.some((l: Lot) => l.productCode === 'pkg_oil_500_standard')).toBe(false);
    // Lo spazio di destinazione è già occupato dalla merce in arrivo.
    const f = (await call('GET', '/api/v1/facilities')).json().facilities[0];
    expect(f.warehouse.usedKg).toBeGreaterThanOrEqual(10_000 * 0.4);
    // Nessuna vendita o lavorazione prima dell'arrivo.
    const sell = await call('POST', '/api/v1/market/secondary/orders', { side: 'sell', lotId: tr.lotId, quantity: 10, limitPrice: '1.00' });
    expect(sell.json().error.code).toBe('NOT_FOUND');
    await advanceTo(new Date(new Date(tr.arriveAt).getTime() - 1000));
    expect((await lots()).some((l) => l.productCode === 'pkg_oil_500_standard')).toBe(false);
    await advanceTo(new Date(tr.arriveAt));
    expect((await lots()).filter((l) => l.productCode === 'pkg_oil_500_standard').map((l) => Number(l.quantityKg))).toEqual([10_000]);
    // Riavvio: l'evento rieseguito (o una seconda consegna) non duplica l'arrivo.
    await withTx(pool, (tx) => arriveShipment(tx, shipmentId, clock.now()));
    await pool.query(`UPDATE scheduled_events SET status = 'pending', attempts = 0 WHERE idempotency_key = $1`, [`shipment:${shipmentId}`]);
    await after(1000);
    expect((await lots()).filter((l) => l.productCode === 'pkg_oil_500_standard').map((l) => Number(l.quantityKg))).toEqual([10_000]);
    const notes = await many(pool, `SELECT 1 FROM notifications WHERE company_id = $1 AND type = 'SHIPMENT_ARRIVED'`, [P.companyId]);
    expect(notes).toHaveLength(1);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('A46: own truck — 50% of the contractor tariff; busy until it returns; overflow to the contractor only if authorized', async () => {
    const tpl = await one<{ id: string }>(pool, `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id JOIN worlds w ON w.balance_version_id = p.balance_version_id AND w.id = $1
      WHERE r.code = 'puglia' AND p.fertility = 'medium' AND p.water_access = 'medium' AND p.slope = 'flat' AND p.land_type = 'empty'`, [worldId]);
    expect((await legacyBareLand(built, pool, P.token, { templateId: tpl.id, hectares: 1 }, clock.now())).statusCode).toBe(201);
    const buffer = await bufferIn('puglia');
    const a = await freshLot(buffer, 960, 'a46a');
    const km = regionDistanceKm('puglia', 'sicilia');
    expect(km).toBeGreaterThan(200); // fresco oltre 200 km: tariffa commerciale
    const noTruck = await call('POST', '/api/v1/processes', { process: 'transfer', lotIds: [a], destinationLocationId: warehouseId, carrier: 'own' });
    expect(noTruck.json().error.code).toBe('RESOURCE_BUSY');
    expect(noTruck.json().error.message).toMatch(/autocarro/);
    expect((await call('POST', '/api/v1/farm/equipment', { code: 'truck', regionCode: 'sicilia' })).statusCode).toBe(201);
    const contractor = palletPrice(km) * 2; // 960 kg di cassoni = 2 pallet
    const own = await call('POST', '/api/v1/processes', { process: 'transfer', lotIds: [a], destinationLocationId: warehouseId, carrier: 'own' });
    expect(own.statusCode, own.body).toBe(201);
    expect(Number(own.json().quote.estimate)).toBeCloseTo(contractor * 0.5, 2);
    expect(own.json().quote.durationSeconds).toBe(commercialMinutes(km) * 60);
    // Il mezzo è in viaggio (andata e ritorno): un secondo trasporto proprio è rifiutato, il conto terzi solo se autorizzato.
    await after(commercialMinutes(km) * 60_000 + 1000); // la merce è arrivata, il mezzo sta rientrando
    const b = await freshLot(buffer, 400, 'a46b');
    const busy = await call('POST', '/api/v1/processes', { process: 'transfer', lotIds: [b], destinationLocationId: warehouseId, carrier: 'own' });
    expect(busy.json().error.code).toBe('RESOURCE_BUSY');
    expect(busy.json().error.message).toMatch(/autorizza il conto terzi/);
    const overflow = await call('POST', '/api/v1/processes', { process: 'transfer', lotIds: [b], destinationLocationId: warehouseId, carrier: 'own', allowOverflow: true });
    expect(overflow.statusCode, overflow.body).toBe(201);
    expect(Number(overflow.json().quote.estimate)).toBeCloseTo(palletPrice(km), 2); // 1 pallet a tariffa piena
    await after(commercialMinutes(km) * 60_000 + 1000);
    const inPlant = (await lots()).filter((l) => l.locationId === warehouseId && l.productCode === 'olive_fresh');
    expect(inPlant.reduce((s, l) => s + Number(l.quantityKg), 0)).toBeCloseTo(1000 + 960 + 400, 3);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });
});
