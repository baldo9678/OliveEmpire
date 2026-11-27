import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { officialOliveCategories } from '@olive/balance';
import { auth, freshDatabase, registerAndLogin, testApp, testClock, legacyRootedOrchard } from './helpers';

const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool;
let built: BuiltApp;
let clock: VirtualClock;
let epoch: Date;
let A: { token: string; companyId: string };
let n = 0;

async function advanceTo(days: number) {
  const target = new Date(epoch.getTime() + days * DAY);
  clock.set(target);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: target, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const post = (url: string, payload: unknown = {}, idem = true) =>
  built.app.inject({ method: 'POST', url, headers: auth(A.token, idem ? { 'idempotency-key': `ind-${++n}-key` } : {}), payload: payload as object });
const get = (url: string) => built.app.inject({ method: 'GET', url, headers: auth(A.token) });
const balance = async (code: string) => Number((await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = $2`, [A.companyId, code])).balance);

interface Lot { id: string; productCode: string; categoryCode: string | null; quantityKg: string; quality: number; locationType: string; locationId: string; attributes: Record<string, unknown>; bookValue: string }
const lots = async () => (await get('/api/v1/inventory')).json().lots as Lot[];
const fruitsOrder = (code: string) => officialOliveCategories.findIndex((c) => c.code === code);

beforeAll(async () => {
  ({ pool, epoch } = await freshDatabase());
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Industriale');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'ind-company-1' }),
    payload: { name: 'Oleificio Industriale', regionCode: 'sicilia' } });
  A = { token: p.token, companyId: c.json().id };
  // Catalogo v3.0 §5: l'installazione delle macchine costa il 3–10% in più; conferimento di prova per il secondo capannone.
  await withTx(pool, (tx) => postEntry(tx, { companyId: A.companyId, eventId: 'test-capital', postingKey: 'capital', effectiveAt: clock.now(),
    description: 'Aumento di capitale di prova', lines: [{ accountCode: '1000', debit: '20000.00' }, { accountCode: '3000', credit: '20000.00' }] }));
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('M3 — filiera industriale', () => {
  let facilityId: string;
  let orchardId: string;
  const machine = (code: string, f: { machines: Array<{ id: string; code: string }> }) => f.machines.find((m) => m.code === code)!.id;
  const facility = async () => (await get('/api/v1/facilities')).json().facilities.find((f: { id: string }) => f.id === facilityId);

  it('rooted orchard and a food plant sized in m² (§9), under construction for 48 h', async () => {
    const tpl = await one<{ id: string }>(pool, `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id
      WHERE r.code = 'sicilia' AND p.fertility = 'medium' AND p.water_access = 'medium' AND p.slope = 'moderate'`);
    const o = await legacyRootedOrchard(built, pool, A.token, { templateId: tpl.id, hectares: 1, cultivarCode: 'nocellara', systemCode: 'traditional', age: 30 }, clock.now());
    expect(o.statusCode, o.body).toBe(201);
    orchardId = o.json().orchardId;

    const q = (await post('/api/v1/facilities/quote', { regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 180, storageM2: 30 }, false)).json();
    expect(q).toMatchObject({ landM2: 270, buildingCost: '81000.00', landCost: '6750.00', total: '87750.00', powerKw: 90, storageCapacityKg: 9000 });
    const b = await post('/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 180, storageM2: 30, name: 'Frantoio Belice' });
    expect(b.statusCode, b.body).toBe(201);
    facilityId = b.json().facilityId;
    expect(await balance('1520')).toBe(81000);
    expect(b.json().readyAt).toBe(new Date(epoch.getTime() + 0.02 * DAY + 48 * 3600_000).toISOString());
  });

  it('machines are installed only if area and power fit; a non-food building cannot host food machines', async () => {
    for (const code of ['micro_mill', 'oil_silo', 'oil_silo', 'fiberglass_tank', 'bottler', 'capper_labeler']) {
      const r = await post(`/api/v1/facilities/${facilityId}/machines`, { machineCode: code });
      expect(r.statusCode, `${code}: ${r.body}`).toBe(201);
    }
    // v3.1: un solo silo in vetroresina M (8 m²) al posto delle due vasche. 86 m² di macchine × 1,35 + 20 tecnici + 30 magazzino = 167 m² su 180:
    // con la calibratrice (15 m²) servirebbero 187 m².
    const extra = await post(`/api/v1/facilities/${facilityId}/machines`, { machineCode: 'calibrator' });
    expect(extra.json().error.code).toBe('NO_CAPACITY');
    expect(extra.json().error.details.requiredM2).toBe(187);
    const f = await facility();
    expect(f).toMatchObject({ usedM2: 167, coveredM2: 180, status: 'under_construction' });
    // Catalogo v3.0 §5: in installazione; i silos diventano ubicazioni a installazione finita.
    expect(f.silos).toHaveLength(0);
    expect(f.machines.every((m: { state: string }) => m.state === 'installing')).toBe(true);
    expect(f.machines.find((m: { code: string }) => m.code === 'micro_mill').availableAt)
      .toBe(new Date(epoch.getTime() + 0.02 * DAY + (6 + 18 / 3) * 3600_000).toISOString()); // linea integrata M: 6–24 h → 12 h
    // Prezzi + installazione capitalizzata: linea 10%, silos/vasche 3%, imbottigliatrice 8%, tappatrice 5%.
    expect(await balance('1530')).toBe(40000 * 1.10 + 2 * 7000 * 1.03 + 5000 * 1.03 + 24000 * 1.08 + 16000 * 1.05);
    const shed = await post('/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'agri_shed', coveredM2: 50, storageM2: 0 });
    expect(shed.statusCode, shed.body).toBe(201);
    const mill2 = await post(`/api/v1/facilities/${shed.json().facilityId}/machines`, { machineCode: 'micro_mill' });
    expect(mill2.json().error.message).toMatch(/stabilimento alimentare/);
  });

  it('construction completes at ready_at; packaging is delivered to the warehouse', async () => {
    const early = await post(`/api/v1/facilities/${facilityId}/packaging`, { code: 'pkg_oil_500_standard', units: 400 });
    expect(early.json().error.code).toBe('RESOURCE_BUSY');
    await advanceTo(2.1);
    const f = await facility();
    expect(f.status).toBe('operational');
    expect(f.silos).toHaveLength(2);
    expect(f.machines.every((m: { state: string; condition: number }) => m.state === 'ready' && m.condition === 100)).toBe(true);
    const pk = await post(`/api/v1/facilities/${facilityId}/packaging`, { code: 'pkg_oil_500_standard', units: 400 });
    // v3.5.3 §13: portale fornitori, regionale (listino) a 120 km: 1 pallet a € 22, arrivo in 5 minuti; costo storico merce + trasporto.
    expect(pk.json()).toMatchObject({ units: 400, goods: '340.00', transport: '22.00', cost: '362.00', pallets: 1, etaMinutes: 5, supplier: 'regional' });
    expect(await balance('1230')).toBe(362);
    expect((await lots()).some((l) => l.productCode === 'pkg_oil_500_standard')).toBe(false); // in viaggio: non utilizzabile
  });

  let calibreLots: Lot[] = [];
  it('harvest for table → crivellatura → per-calibre lots, transported to the plant', async () => {
    await advanceTo(4 + 1 / 1440);
    // v3.5.1 §5.2: lo scuotitore toglie 25 punti alla sola mensa; per la mensa si raccoglie con l'abbacchiatore (−10).
    const h = await post('/api/v1/farm/tasks', { orchardId, type: 'harvest', method: 'assisted', destination: 'table', quantity: 1400 });
    expect(h.statusCode, h.body).toBe(201);
    await advanceTo(4 + 1.75 / 24); // 15 min di setup + 1.400 kg a 1.050 kg/h
    const raw = (await lots()).find((l) => l.productCode === 'olive_fresh' && l.categoryCode === null)!;
    expect(Number(raw.quantityKg)).toBeCloseTo(1400, 3);
    const cal = await post('/api/v1/processes', { process: 'calibration', lotIds: [raw.id] });
    expect(cal.statusCode, cal.body).toBe(201);
    await advanceTo(4 + 2.6 / 24);
    calibreLots = (await lots()).filter((l) => l.productCode === 'olive_fresh' && l.categoryCode);
    expect(calibreLots.reduce((s, l) => s + Number(l.quantityKg), 0)).toBeCloseTo(1400, 2);
    expect(calibreLots.length).toBeGreaterThanOrEqual(3);

    const wh = (await facility()).warehouse.id;
    const t = await post('/api/v1/processes', { process: 'transfer', lotIds: calibreLots.map((l) => l.id), destinationLocationId: wh });
    expect(t.statusCode, t.body).toBe(201);
    // v3.5.3 §13 (A41): terreno proprio nella zona dello stabilimento → movimentazione locale gratuita, arrivo a +1 minuto.
    expect(t.json().quote.estimate).toBe('0.00');
    expect(t.json().quote.transport).toMatchObject({ kind: 'internal_local', km: 0, minutes: 1, cost: '0.00' });
    expect(t.json().quote.durationSeconds).toBe(60);
    await advanceTo(4 + 3.8 / 24);
    const inPlant = (await lots()).filter((l) => l.productCode === 'olive_fresh' && l.locationType === 'facility_warehouse');
    expect(inPlant.reduce((s, l) => s + Number(l.quantityKg), 0)).toBeCloseTo(1400, 2);
    calibreLots = inPlant.sort((a, b) => fruitsOrder(a.categoryCode!) - fruitsOrder(b.categoryCode!));
  });

  let oilLot: Lot;
  it('the player mills the two smallest calibres together (§10: yield by lot, mass balance, oil class)', async () => {
    const small = calibreLots.slice(-2);
    const f = await facility();
    const silo = f.silos[0].id;
    const kgIn = small.reduce((s, l) => s + Number(l.quantityKg), 0);
    const expectedOil = small.reduce((s, l) => s + Number(l.quantityKg) * Number(l.attributes.expectedOilYield), 0);
    const r = await post('/api/v1/processes', { process: 'milling', lotIds: small.map((l) => l.id), machineId: machine('micro_mill', f), outputLocationId: silo });
    expect(r.statusCode, r.body).toBe(201);
    // Il frantoio è occupato: una seconda molitura sulla stessa macchina viene rifiutata.
    const busy = await post('/api/v1/processes', { process: 'milling', lotIds: [calibreLots[0]!.id], machineId: machine('micro_mill', f), outputLocationId: f.silos[1].id });
    expect(busy.json().error.code).toBe('RESOURCE_BUSY');
    await advanceTo(4 + 3.8 / 24 + (kgIn / 1250 + 0.5) / 24); // microfrantoio M 1.250 kg/h
    oilLot = (await lots()).find((l) => l.productCode === 'oil_bulk')!;
    expect(Number(oilLot.quantityKg)).toBeCloseTo(expectedOil / 0.915, 2); // litri
    expect(['evo', 'virgin']).toContain(oilLot.attributes.oilClass);
    // v2.1 §11: nessun sottoprodotto; il resto della massa è perdita di resa interna.
    expect(await many(pool, `SELECT 1 FROM byproduct_disposals`)).toEqual([]);
    expect(expectedOil).toBeLessThan(kgIn);
    expect(await balance('1210')).toBeCloseTo(Number(oilLot.bookValue), 2);
    const lineage = await many(pool, `SELECT 1 FROM lot_lineage WHERE child_lot_id = $1`, [oilLot.id]);
    expect(lineage.length).toBeGreaterThanOrEqual(2);
  });

  it('the largest medium calibre goes to the sivigliana base in one fiberglass tank: load, then one treatment and maturation start (49 h) in place → 85%', async () => {
    // v3.5.1 §7–§8: la sivigliana tratta i calibri da Extra Jumbo a Large nel silo PRFV, in un solo avvio.
    const SV = ['extra_jumbo', 'jumbo', 'extra_large', 'large'];
    const big = calibreLots.filter((l) => SV.includes(l.categoryCode!)).sort((a, b) => Number(b.quantityKg) - Number(a.quantityKg))[0]!;
    const f = await facility();
    const tankId = f.containers.tanks[0].id as string;
    const kg = Math.min(2000, Math.floor(Number(big.quantityKg))); // l'API mostra 3 decimali, il lotto ne ha di più
    const load = await post('/api/v1/processes', { process: 'table_load', lotIds: [big.id], containerIds: [tankId], quantity: kg, operators: 4 });
    expect(load.statusCode, load.body).toBe(201);
    let t0 = clock.now().getTime() / DAY - epoch.getTime() / DAY;
    await advanceTo(t0 + 1 / 24);
    const d = await post('/api/v1/processes', { process: 'treatment_sv', containerIds: [tankId] });
    expect(d.statusCode, d.body).toBe(201);
    const opId = d.json().operationId;
    const stop = await post(`/api/v1/operations/${opId}/stop`);
    expect(stop.json().error.code).toBe('RESOURCE_BUSY'); // un ciclo in contenitore non si interrompe
    t0 = clock.now().getTime() / DAY - epoch.getTime() / DAY;
    await advanceTo(t0 + 1.5 / 24);
    expect((await lots()).some((l) => l.productCode === 'olive_sivigliana')).toBe(false); // nessun output prima della fine
    const progress = await many(pool, `SELECT 1 FROM production_ticks WHERE operation_id = $1`, [opId]);
    expect(progress.length).toBeGreaterThanOrEqual(4);
    await advanceTo(t0 + 49.2 / 24);
    const siv = (await lots()).find((l) => l.productCode === 'olive_sivigliana')!;
    expect(Number(siv.quantityKg)).toBeCloseTo(kg * 0.85, 2);
    expect(siv.categoryCode).toBe(big.categoryCode); // il calibro resta tracciato
    expect(siv.attributes).toMatchObject({ method: 'sv', sourceCaliber: big.categoryCode });
    expect(siv.locationId).toBe(f.containers.tanks[0].locationId); // stesso contenitore, nessuna copia nel magazzino generico
  });

  it('bottling: oil + empty bottles → 500 ml bottles, residual oil stays in the silo (§10)', async () => {
    const f = await facility();
    const oil = (await lots()).find((l) => l.productCode === 'oil_bulk')!;
    const litres = Number(oil.quantityKg);
    const units = Math.min(400, Math.floor(litres / 0.5));
    // Cartoni M da 32 pezzi (€0,50, decisione del proprietario): senza incartonatrice si incartona a mano.
    expect((await post(`/api/v1/facilities/${facilityId}/packaging`, { code: 'pkg_carton_m', units: 20 })).json()).toMatchObject({ units: 20, goods: '10.00', cost: '32.00' });
    await advanceTo(clock.now().getTime() / DAY - epoch.getTime() / DAY + 6 / 1440); // consegna del fornitore regionale in 5 minuti
    const b = await post('/api/v1/processes', { process: 'bottling', lotIds: [oil.id], machineId: machine('bottler', f), format: 'oil_bottle_500' });
    expect(b.statusCode, b.body).toBe(201);
    expect(b.json().quote.quantity).toBe(units);
    expect(b.json().quote.warnings.join(' ')).toContain('Incartonamento a mano');
    const day = clock.now().getTime() / DAY - epoch.getTime() / DAY;
    await advanceTo(day + (units / 500 + 0.3) / 24);
    const after = await lots();
    const bottles = after.find((l) => l.productCode === 'oil_bottle_500')!;
    expect(Number(bottles.quantityKg)).toBe(units);
    const rest = after.find((l) => l.productCode === 'oil_bulk');
    expect(Number(rest?.quantityKg ?? 0)).toBeCloseTo(litres - units * 0.5, 3);
    const pack = after.find((l) => l.productCode === 'pkg_oil_500_standard');
    expect(Number(pack?.quantityKg ?? 0)).toBe(400 - units);
    const cartons = after.find((l) => l.productCode === 'pkg_carton_m');
    expect(Number(cartons?.quantityKg ?? 0)).toBe(20 - Math.ceil(units / 32));
    expect(await balance('1220')).toBeCloseTo(Number(bottles.bookValue), 2);
  });

  it('invariants: ledger reconciles, no negative stock or reservation, lot values equal inventory accounts', async () => {
    const r = await reconcile(pool, A.companyId);
    expect(r).toMatchObject({ ok: true, balanceSheetOk: true, projectionMismatches: [] });
    expect(await many(pool, 'SELECT 1 FROM inventory_lots WHERE quantity < 0 OR reserved_quantity > quantity + 0.000001')).toEqual([]);
    const byAccount = await many<{ code: string; v: string }>(pool, `SELECT CASE product_code
        WHEN 'olive_fresh' THEN '1200' WHEN 'pkg_oil_500_standard' THEN '1230' WHEN 'pkg_carton_m' THEN '1230' WHEN 'oil_bottle_500' THEN '1220' ELSE '1210' END AS code,
        sum(book_value)::text AS v FROM inventory_lots WHERE company_id = $1 AND status = 'available' GROUP BY 1`, [A.companyId]);
    for (const row of byAccount) expect(await balance(row.code), row.code).toBeCloseTo(Number(row.v), 1);
    expect(await many(pool, `SELECT 1 FROM scheduled_events WHERE status = 'dead'`)).toEqual([]);
  });
});
