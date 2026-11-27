import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import {
  drainDue, listOpportunities, many, maybeOne, one, postEntry, reconcile, revokeForTreatment, seasonHandlers, simulationHandlers, withTx, type Pool,
} from '@olive/database';
import { npcActors, npcDemand } from '@olive/balance';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock, legacyBareLand } from './helpers';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let n = 0;
interface Player { token: string; userId: string; companyId: string }
let P: Player;

const t = (days: number) => new Date(epoch.getTime() + days * DAY);
async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const call = (p: Player, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(p.token, method === 'GET' ? {} : { 'idempotency-key': `br-${++n}-key` }), payload: payload as object });
const bal = async (companyId: string, code: string) =>
  Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [companyId, code])).balance);
interface Lot { id: string; productCode: string; categoryCode: string | null; quantityKg: string; reservedKg: string; bookValue: string; quality: number; attributes: Record<string, unknown>; locationId: string }
const lots = async (p: Player) => (await call(p, 'GET', '/api/v1/inventory')).json().lots as Lot[];
let facility: { id: string; warehouse: { id: string }; machines: Array<{ id: string; code: string }> };
const machine = (code: string) => facility.machines.find((m) => m.code === code)!.id;

/** Olio EVO sfuso di prova nel silos dello stabilimento (ingrediente di patè e condite). */
async function stockOil(litres: number, value: string, quality: number) {
  return withTx(pool, async (tx) => {
    const silo = await one<{ id: string }>(tx, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'silo' ORDER BY id LIMIT 1`, [P.companyId]);
    const lot = await one<{ id: string }>(tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
         decay_per_hour, attributes, produced_at) VALUES ($1,$2,$3,'oil_bulk','evo','l',$4,$5,$6,$7,0,$8,$7) RETURNING id`,
      [worldId, P.companyId, silo.id, litres, value, quality, clock.now(), JSON.stringify({ conforming: true, oilClass: 'evo' })]);
    const eventId = `test-oil:${lot.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                    VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [worldId, P.companyId, eventId, lot.id, litres, value, quality, clock.now()]);
    await postEntry(tx, { companyId: P.companyId, eventId, postingKey: 'purchase', effectiveAt: clock.now(), description: 'Acquisto di prova (olio)',
      lines: [{ accountCode: '1210', debit: value }, { accountCode: '1000', credit: value }] });
    return lot.id;
  });
}
/** Lotto acquistato (valore a bilancio, D rimanenze / A cassa) direttamente nel magazzino dello stabilimento. */
async function stockLot(o: { product: string; category: string | null; kg: number; value: string; quality: number; attributes?: Record<string, unknown> }) {
  return withTx(pool, async (tx) => {
    const account = o.product === 'olive_fresh' ? '1200' : '1210';
    const lot = await one<{ id: string }>(tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
         decay_per_hour, attributes, produced_at) VALUES ($1,$2,$3,$4,$5,'kg',$6,$7,$8,$9,0,$10,$9) RETURNING id`,
      [worldId, P.companyId, facility.warehouse.id, o.product, o.category, o.kg, o.value, o.quality, clock.now(), JSON.stringify({ conforming: true, ...(o.attributes ?? {}) })]);
    const eventId = `test-stock:${lot.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                    VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [worldId, P.companyId, eventId, lot.id, o.kg, o.value, o.quality, clock.now()]);
    await postEntry(tx, { companyId: P.companyId, eventId, postingKey: 'purchase', effectiveAt: clock.now(), description: 'Acquisto di prova',
      lines: [{ accountCode: account, debit: o.value }, { accountCode: '1000', credit: o.value }] });
    return lot.id;
  });
}
async function runProcess(body: Record<string, unknown>, hours: number) {
  const r = await call(P, 'POST', '/api/v1/processes', body);
  expect(r.statusCode, r.body).toBe(201);
  await advanceTo(new Date(clock.now().getTime() + hours * HOUR));
  const op = await one<{ status: string }>(pool, 'SELECT status FROM operations WHERE id = $1', [r.json().operationId]);
  expect(op.status).toBe('completed');
  return r.json();
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false, regions: 'all' }));
  clock = testClock(t(0.02));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Conserviera');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'co-conserviera-01' }),
    payload: { name: 'Conserviera Delta', regionCode: 'puglia' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { ...p, companyId: c.json().id };
  // Catalogo v3.0: lo stabilimento completo per mensa e patè supera i 250k iniziali; conferimento di capitale di prova.
  await withTx(pool, (tx) => postEntry(tx, { companyId: P.companyId, eventId: 'test-capital', postingKey: 'capital', effectiveAt: clock.now(),
    description: 'Aumento di capitale di prova', lines: [{ accountCode: '1000', debit: '150000.00' }, { accountCode: '3000', credit: '150000.00' }] }));
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('Beta — nove regioni aperte e dodici cultivar (v3.5.3 consolidato)', () => {
  it('every region and cultivar is open; NPC volumes and demand are shared out so world totals stay as calibrated', async () => {
    const world = (await built.app.inject({ method: 'GET', url: '/api/v1/world/state' })).json();
    expect(world.regions.filter((r: { alphaEnabled: boolean }) => r.alphaEnabled)).toHaveLength(9);
    expect(world.regions.find((r: { code: string }) => r.code === 'tunisia')?.alphaEnabled).toBe(false); // legacy
    const farm = (await call(P, 'GET', '/api/v1/catalog/farm')).json();
    expect(farm.cultivars).toHaveLength(12);
    expect(farm.cultivars.find((x: { code: string }) => x.code === 'arbequina').allowedSystems).toContain('superintensive');
    // v3.5.3 consolidato §8: superintensivo per Arbequina e Koroneiki; Chemlali, Biancolilla e Lecciana legacy fuori catalogo.
    expect(farm.cultivars.filter((x: { allowedSystems: string[] }) => x.allowedSystems.includes('superintensive')).map((x: { code: string }) => x.code).sort()).toEqual(['arbequina', 'koroneiki']);
    for (const l of ['chemlali', 'biancolilla', 'lecciana']) expect(farm.cultivars.map((x: { code: string }) => x.code)).not.toContain(l);
    expect(farm.cultivars.find((x: { code: string }) => x.code === 'nocellara').allowedSystems).toEqual(['traditional']);

    const npcs = await many<{ role: string; company_id: string }>(pool, 'SELECT role, company_id FROM npc_profiles WHERE world_id = $1', [worldId]);
    expect(npcs).toHaveLength(18);
    const nEff = Number((await one<{ n: string }>(pool, 'SELECT n_effective AS n FROM season_activity WHERE world_id = $1 AND season_no = 1', [worldId])).n);
    const evo = await one<{ planned: string }>(pool, `SELECT sum(v.planned)::text AS planned FROM npc_season_volumes v JOIN npc_profiles p ON p.company_id = v.company_id
      WHERE p.world_id = $1 AND p.role = 'supplier' AND v.spec_key LIKE 'oil_bulk:evo@%' AND v.season_no = 1`, [worldId]); // un'origine per regione
    const base = npcActors.find((a) => a.role === 'supplier')!.volumes['oil_bulk:evo'];
    // Totale mondo = 2 regioni tarate × volume; ripartito su 9 regioni (arrotondato per regione).
    expect(Number(evo.planned)).toBeCloseTo(9 * Math.round(base * nEff / 100 * 2 / 9), 0);
    const budget = await one<{ b: string; regions: number }>(pool, `SELECT sum(budget)::text AS b, count(*)::int AS regions FROM npc_demand_budgets
      WHERE world_id = $1 AND season_no = 1 AND product_code = 'pate:standard'`, [worldId]);
    expect(budget.regions).toBe(9);
    // Catalogo v3.0: domanda per 1.000 giocatori attivi × N_effective / 1.000, ripartita sulle regioni abilitate.
    expect(Number(budget.b)).toBeCloseTo(9 * Math.round(npcDemand.per1000.pate.standard! * nEff / 1000 / 9), 0);
    for (const x of npcs) expect((await reconcile(pool, x.company_id)).ok).toBe(true);
  });
});

describe('Famiglie mensa complete (§10): schiacciate, denocciolate, patè, vasetti', () => {
  it('builds a table-olive plant with the full catalogue of machines', async () => {
    const f = await call(P, 'POST', '/api/v1/facilities', { regionCode: 'puglia', buildingCode: 'food_plant', coveredM2: 230, storageM2: 40 });
    expect(f.statusCode, f.body).toBe(201);
    for (const m of ['crusher', 'fiberglass_tank', 'pitter', 'grinder', 'mixer', 'jar_filler', 'jar_capper', 'oil_silo']) {
      const r = await call(P, 'POST', `/api/v1/facilities/${f.json().facilityId}/machines`, { machineCode: m });
      expect(r.statusCode, `${m}: ${r.body}`).toBe(201);
    }
    await advanceTo(t(2.1));
    facility = (await call(P, 'GET', '/api/v1/facilities')).json().facilities[0];
    expect(facility.machines.map((m) => m.code).sort()).toEqual(['crusher', 'fiberglass_tank', 'grinder', 'jar_capper', 'jar_filler', 'mixer', 'oil_silo', 'pitter']);
  });

  it('v3.5.1: colossal → dolcificata in red drums (one start, 90%); crushing only at the end on the DO base → schiacciate at 88,2% of the fresh olives', async () => {
    const fresh = await stockLot({ product: 'olive_fresh', category: 'colossal', kg: 1000, value: '1700.00', quality: 82 });
    // v3.1 §1: la schiacciatrice lavora solo olive intere già trattate e maturate, mai fresche né solo deamarizzate.
    const early = await call(P, 'POST', '/api/v1/processes/quote', { process: 'crushing', lotIds: [fresh], machineId: machine('crusher') });
    expect(early.statusCode).toBe(422);
    expect(early.json().error.message).toContain('dolcificate');
    const fac = (await call(P, 'GET', '/api/v1/facilities')).json().facilities[0];
    const tankId = fac.containers.tanks[0].id as string;
    // Decisione del proprietario: un calibro grande in sivigliana è consentito, con resa ridotta e avviso.
    await runProcess({ process: 'table_load', lotIds: [fresh], containerIds: [tankId], operators: 2, quantity: 100 }, 1);
    const sv = await call(P, 'POST', '/api/v1/processes/quote', { process: 'treatment_sv', containerIds: [tankId] });
    expect(sv.statusCode, sv.body).toBe(200);
    expect(sv.json().warnings.join(' ')).toMatch(/non consigliato per la sivigliana.*resa 0,799/);
    const buy = await call(P, 'POST', `/api/v1/facilities/${fac.id}/drums`, { nominal: 220, count: 6 });
    expect(buy.statusCode, buy.body).toBe(201);
    const red = ((await call(P, 'GET', '/api/v1/facilities')).json().facilities[0].containers.drums as Array<{ id: string; variant: string }>).filter((d) => d.variant === '220');
    await runProcess({ process: 'table_load', lotIds: [fresh], containerIds: red.map((d) => d.id), operators: 2 }, 1);
    await runProcess({ process: 'treatment_do', containerIds: red.map((d) => d.id) }, 21.4);
    const doLots = (await lots(P)).filter((l) => l.productCode === 'olive_dolcificata' && l.categoryCode === 'colossal');
    expect(doLots.reduce((a, l) => a + Number(l.quantityKg), 0)).toBeCloseTo(810, 3); // 900 kg nei fusti × 0,90
    const doIds = doLots.map((l) => l.id);
    const doValue = doLots.reduce((a, l) => a + Number(l.bookValue), 0);
    const cashBefore = await bal(P.companyId, '1000');
    const crush = await call(P, 'POST', '/api/v1/processes/quote', { process: 'crushing', lotIds: doIds, machineId: machine('crusher') });
    expect(crush.statusCode, crush.body).toBe(200);
    // 810 kg × (0,025 × salari Puglia 95% + 0,015) + avvio schiacciatrice M € 15.
    const crushCost = 31.39 + 15;
    expect(crush.json().estimate).toBe(crushCost.toFixed(2));
    await runProcess({ process: 'crushing', lotIds: doIds, machineId: machine('crusher') }, 2);
    const sch = (await lots(P)).find((l) => l.productCode === 'olive_schiacciate')!;
    expect(Number(sch.quantityKg)).toBeCloseTo(793.8, 3); // 810 × 0,98
    expect(sch.categoryCode).toBe('colossal');
    expect(sch.attributes.conforming).toBe(true);
    expect(Number(sch.bookValue)).toBeCloseTo(doValue + crushCost, 2);
    expect(await bal(P.companyId, '1000')).toBeCloseTo(cashBefore - crushCost, 2);
    // Olive da olio non si caricano per la mensa.
    const oil = await stockLot({ product: 'olive_fresh', category: 'oil', kg: 100, value: '90.00', quality: 70 });
    const bad = await call(P, 'POST', '/api/v1/processes/quote', { process: 'table_load', lotIds: [oil], containerIds: [tankId] });
    expect(bad.statusCode).toBe(422);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('pitting (from sivigliana only) gives 82%, no by-products; the patè base is 96% of the pitted olives plus the EVO ingredient', async () => {
    const deb = await stockLot({ product: 'olive_debittered', category: 'giants', kg: 100, value: '160.00', quality: 80 });
    expect((await call(P, 'POST', '/api/v1/processes/quote', { process: 'pitting', lotIds: [deb], machineId: machine('pitter') })).statusCode).toBe(422);
    const siv = await stockLot({ product: 'olive_sivigliana', category: 'giants', kg: 1000, value: '1600.00', quality: 80 });
    await runProcess({ process: 'pitting', lotIds: [siv], machineId: machine('pitter') }, 1);
    const pitted = (await lots(P)).find((l) => l.productCode === 'olive_pitted')!;
    expect(Number(pitted.quantityKg)).toBe(820);
    expect(pitted.attributes.base).toBe('olive_sivigliana');
    expect(await many(pool, `SELECT 1 FROM byproduct_disposals`)).toEqual([]); // v2.1 §11: nessun sottoprodotto

    const noOil = await call(P, 'POST', '/api/v1/processes/quote', { process: 'pate', lotIds: [pitted.id], machineId: machine('grinder'), quantity: 500 });
    expect(noOil.statusCode).toBe(422);
    const oilLot = await stockOil(100, '620.00', 80);
    const pate = await call(P, 'POST', '/api/v1/processes/quote', { process: 'pate', lotIds: [pitted.id], machineId: machine('grinder'), quantity: 500, oilLotId: oilLot });
    expect(pate.statusCode, pate.body).toBe(200);
    expect(pate.json().capacityPerHour).toBe(1500); // trituratore M 1.500 kg/h, miscelatore M 2.500 kg/h
    await runProcess({ process: 'pate', lotIds: [pitted.id], machineId: machine('grinder'), quantity: 500, oilLotId: oilLot }, 1);
    const base = (await lots(P)).find((l) => l.productCode === 'pate_base')!;
    // 500 × 0,96 = 480 kg di olive + 50 l di EVO × 0,915 = 45,75 kg.
    expect(Number(base.quantityKg)).toBeCloseTo(525.75, 3);
    expect(Number((await lots(P)).find((l) => l.id === oilLot)!.quantityKg)).toBeCloseTo(50, 6);
    expect(base.categoryCode).toBeNull();
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('jars: the patè line needs the pasteurizer; packaging is consumed one per unit; mass and value add up', async () => {
    const base = (await lots(P)).find((l) => l.productCode === 'pate_base')!;
    const buy = await call(P, 'POST', `/api/v1/facilities/${facility.id}/packaging`, { code: 'pkg_pate_180_standard', units: 1000 });
    expect(buy.statusCode, buy.body).toBe(201);
    // v3.5.3 §13: merce + 1 pallet dal fornitore regionale (€ 22), arrivo in 5 minuti (qui coperto dall'installazione).
    expect(buy.json()).toMatchObject({ goods: '500.00', cost: '522.00' });
    // Cartoni M da 32 pezzi (€0,50): senza incartonatrice si incartona a mano.
    expect((await call(P, 'POST', `/api/v1/facilities/${facility.id}/packaging`, { code: 'pkg_carton_m', units: 40 })).json()).toMatchObject({ goods: '20.00', cost: '42.00' });
    const noPast = await call(P, 'POST', '/api/v1/processes/quote', { process: 'jarring', lotIds: [base.id], machineId: machine('jar_filler') });
    expect(noPast.statusCode).toBe(422);
    expect(noPast.json().error.message).toContain('Pastorizzatore');
    expect((await call(P, 'POST', `/api/v1/facilities/${facility.id}/machines`, { machineCode: 'pasteurizer' })).statusCode).toBe(201);
    // Catalogo v3.0 §5: macchina complessa M, installazione 3–8 h → 4 h 40′; fino ad allora la linea è ferma.
    const installing = await call(P, 'POST', '/api/v1/processes/quote', { process: 'jarring', lotIds: [base.id], machineId: machine('jar_filler') });
    expect(installing.json().error.message).toContain('in installazione');
    await advanceTo(new Date(clock.now().getTime() + 5 * 3600_000));

    const q = await call(P, 'POST', '/api/v1/processes/quote', { process: 'jarring', lotIds: [base.id], machineId: machine('jar_filler') });
    expect(q.statusCode, q.body).toBe(200);
    expect(q.json().maxQuantity).toBe(1000); // 525,75 kg / 0,18 = 2.920, limitato dai 1.000 vasetti
    // Dosatrice 4.000, tappatrice 5.000, pastorizzatore 3.000 (taglia M); incartonamento a mano 60 cartoni/h × 32 = 1.920.
    expect(q.json().capacityPerHour).toBe(1920);
    const valueBefore = Number(base.bookValue);
    await runProcess({ process: 'jarring', lotIds: [base.id], machineId: machine('jar_filler') }, 1);
    const all = await lots(P);
    const jars = all.find((l) => l.productCode === 'pate_jar_180')!;
    expect(Number(jars.quantityKg)).toBe(1000);
    expect(jars.attributes.format).toBe('180 g');
    expect(jars.attributes.design).toBe(45);
    expect(Number(all.find((l) => l.id === base.id)!.quantityKg)).toBeCloseTo(345.75, 6);
    // Valore = 180 kg di base + 1.000 vasetti consegnati (€ 522) + 32 cartoni M di 40 (€ 42) + confezionamento (0,04 × 0,95 + 0,03 + pastorizzazione 0,025
    // = 0,093 €/unità) + incartonamento a mano (0,35 × 0,95 ÷ 32 a vasetto) + avvio 3 macchine M.
    expect(Number(jars.bookValue)).toBeCloseTo(valueBefore * 180 / 525.75 + 522 + 42 * 32 / 40 + 93 + 10.39 + 45, 1);
    expect(Number(all.find((l) => l.productCode === 'pkg_carton_m')!.quantityKg)).toBe(40 - 32);
    expect(all.some((l) => l.productCode === 'pkg_pate_180_standard')).toBe(false);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('schiacciate go into 300 g jars; a bottle SKU cannot be used on a jar line', async () => {
    const sch = (await lots(P)).find((l) => l.productCode === 'olive_schiacciate')!;
    expect((await call(P, 'POST', `/api/v1/facilities/${facility.id}/packaging`, { code: 'pkg_olive_300_premium', units: 500 })).statusCode).toBe(201);
    expect((await call(P, 'POST', `/api/v1/facilities/${facility.id}/packaging`, { code: 'pkg_carton_l', units: 12 })).json()).toMatchObject({ goods: '7.20', cost: '29.20' });
    await advanceTo(new Date(clock.now().getTime() + 6 * 60_000));
    const brand = await call(P, 'POST', '/api/v1/brands', { name: 'Murgia Viva' });
    expect(brand.statusCode, brand.body).toBe(201);
    const bottleSku = await call(P, 'POST', '/api/v1/skus', { brandId: brand.json().brandId, name: 'Olio 500', packagingCode: 'pkg_oil_500_standard', minQuality: 0 });
    expect(bottleSku.statusCode, bottleSku.body).toBe(201);
    const wrongFamily = await call(P, 'POST', '/api/v1/skus', { brandId: brand.json().brandId, name: 'Errato', productCode: 'pate_jar_180', packagingCode: 'pkg_olive_300_standard', minQuality: 0 });
    expect(wrongFamily.statusCode).toBe(422);
    const jarSku = await call(P, 'POST', '/api/v1/skus', { brandId: brand.json().brandId, name: 'Schiacciate della Murgia', productCode: 'schiacciate_jar_300',
      packagingCode: 'pkg_olive_300_premium', minQuality: 70 });
    expect(jarSku.statusCode, jarSku.body).toBe(201);
    const bad = await call(P, 'POST', '/api/v1/processes/quote', { process: 'jarring', lotIds: [sch.id], machineId: machine('jar_filler'), skuId: bottleSku.json().skuId });
    expect(bad.statusCode).toBe(422);
    await runProcess({ process: 'jarring', lotIds: [sch.id], machineId: machine('jar_filler'), skuId: jarSku.json().skuId, cartonSize: 'L' }, 1.5);
    const jars = (await lots(P)).find((l) => l.productCode === 'schiacciate_jar_300')!;
    expect(Number(jars.quantityKg)).toBe(500);
    expect(jars.categoryCode).toBe('colossal');
    expect(jars.attributes.brandName).toBe('Murgia Viva');
    expect(jars.attributes.design).toBe(75);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('jars trade on the secondary market under their own spec', async () => {
    const ref = (await call(P, 'GET', '/api/v1/market/secondary/reference')).json();
    expect(ref.specs).toContain('pate_jar_180:base');
    expect(ref.specs).toContain('pate_jar_180:base_bio');
    const jars = (await lots(P)).find((l) => l.productCode === 'pate_jar_180')!;
    const r = await call(P, 'POST', '/api/v1/market/secondary/orders', { side: 'sell', lotId: jars.id, quantity: 100, limitPrice: '9.00' });
    expect(r.statusCode, r.body).toBe(201);
    const order = await one<{ spec_key: string }>(pool, 'SELECT spec_key FROM market_orders WHERE id = $1', [r.json().orderId]);
    expect(order.spec_key).toBe('pate_jar_180:base');
  });
});

describe('Certificazione BIO (§14)', () => {
  let certId: string;
  it('a facility applies: audit paid now (5350), conversion until the next season, nothing is BIO yet', async () => {
    const q = await call(P, 'POST', '/api/v1/certifications/quote', { scope: 'facility', targetId: facility.id });
    expect(q.json()).toMatchObject({ application: '2500.00', maintenance: '900.00', conversionSeasons: 1 });
    const before = await bal(P.companyId, '5350');
    const r = await call(P, 'POST', '/api/v1/certifications', { scope: 'facility', targetId: facility.id });
    expect(r.statusCode, r.body).toBe(201);
    certId = r.json().certificationId;
    expect(r.json().certifiedFromSeason).toBe(2);
    expect(await bal(P.companyId, '5350')).toBeCloseTo(before + 2500, 2);
    expect((await call(P, 'POST', '/api/v1/certifications', { scope: 'facility', targetId: facility.id })).statusCode).toBe(409);

    const bioDeb = await stockLot({ product: 'olive_sivigliana', category: 'giants', kg: 400, value: '700.00', quality: 80, attributes: { bio: true } });
    await runProcess({ process: 'pitting', lotIds: [bioDeb], machineId: machine('pitter') }, 1);
    const out = (await lots(P)).filter((l) => l.productCode === 'olive_pitted');
    expect(out.every((l) => l.attributes.bio === false)).toBe(true); // stabilimento ancora in conversione
  });

  it('at the next season the facility is certified after paying maintenance; BIO input stays BIO, mixed input does not', async () => {
    const before = await bal(P.companyId, '5350');
    await advanceTo(t(7.05));
    const c = await one<{ status: string; last_renewed_season: number }>(pool, 'SELECT status, last_renewed_season FROM certifications WHERE id = $1', [certId]);
    expect(c).toEqual({ status: 'certified', last_renewed_season: 2 });
    // Le spese della nuova annata partono da zero dopo la chiusura: il mantenimento è la sola voce.
    expect(await bal(P.companyId, '5350')).toBeCloseTo(900, 2);
    expect(before).toBeGreaterThan(0);

    const bio = await stockLot({ product: 'olive_sivigliana', category: 'colossal', kg: 300, value: '540.00', quality: 81, attributes: { bio: true } });
    await runProcess({ process: 'pitting', lotIds: [bio], machineId: machine('pitter') }, 1);
    const conv = await stockLot({ product: 'olive_sivigliana', category: 'super_colossal', kg: 200, value: '400.00', quality: 81 });
    const bio2 = await stockLot({ product: 'olive_sivigliana', category: 'super_colossal', kg: 200, value: '400.00', quality: 81, attributes: { bio: true } });
    await runProcess({ process: 'pitting', lotIds: [bio2, conv], machineId: machine('pitter') }, 1);
    const pitted = (await lots(P)).filter((l) => l.productCode === 'olive_pitted');
    expect(pitted.find((l) => l.categoryCode === 'colossal')!.attributes.bio).toBe(true);
    expect(pitted.find((l) => l.categoryCode === 'super_colossal')!.attributes.bio).toBe(false);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('a BIO commission accepts only BIO lots', async () => {
    const pitted = (await lots(P)).filter((l) => l.productCode === 'olive_pitted');
    const bioQty = pitted.filter((l) => l.attributes.bio === true && ['colossal', 'giants'].includes(String(l.categoryCode)))
      .reduce((s, l) => s + Number(l.quantityKg) - Number(l.reservedKg), 0);
    expect(bioQty).toBeGreaterThan(0);
    const id = await one<{ id: string }>(pool,
      `INSERT INTO npc_purchase_orders(world_id, region_id, season_no, rng_key, client_name, channel, segment, product_code, unit, oil_classes, categories, min_quality,
         min_design, min_awareness, min_network, quantity, unit_price, payment_hours, delivery_hours, penalty_rate, accept_until, created_at, certification)
       SELECT $1, r.id, 2, 'test-bio-1', 'Gastronomia di prova', 'horeca', 'standard', 'olive_pitted', 'kg', '{}', '{colossal,giants}', 70, 0, 0, 1, 200, 5.10, 24, 48, 0.10, $2, $3, 'bio'
         FROM regions r WHERE r.code = 'puglia' AND r.balance_version_id = (SELECT balance_version_id FROM worlds WHERE id = $1) RETURNING id`,
      [worldId, new Date(clock.now().getTime() + 10 * HOUR), clock.now()]);
    const o = (await listOpportunities(pool, P.companyId, clock.now())).opportunities.find((x) => x.id === id.id)!;
    expect(o.certification).toBe('bio');
    expect(o.eligibleStock).toBeCloseTo(bioQty, 6);
  });

  it('a plot in conversion is revoked by a treatment not allowed in organic farming', async () => {
    const tpl = await one<{ id: string }>(pool,
      `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id WHERE r.code = 'puglia' AND p.land_type = 'empty' ORDER BY p.id LIMIT 1`);
    const land = await legacyBareLand(built, pool, P.token, { templateId: tpl.id, hectares: 2 }, clock.now());
    expect(land.statusCode, land.body).toBe(201);
    const plotId = land.json().plotId as string;
    const q = await call(P, 'POST', '/api/v1/certifications/quote', { scope: 'plot', targetId: plotId });
    expect(q.json()).toMatchObject({ application: '1660.00', maintenance: '550.00', conversionSeasons: 3 }); // 1.500 + 80/ha; 500 + 25/ha
    const r = await call(P, 'POST', '/api/v1/certifications', { scope: 'plot', targetId: plotId });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().certifiedFromSeason).toBe(5);
    expect(await withTx(pool, (tx) => revokeForTreatment(tx, { plotId, treatmentCode: 'copper', at: clock.now() }))).toBe(false);
    expect(await withTx(pool, (tx) => revokeForTreatment(tx, { plotId, treatmentCode: 'systemic_fungicide', at: clock.now() }))).toBe(true);
    const c = await maybeOne<{ status: string; reason: string }>(pool, 'SELECT status, reason FROM certifications WHERE plot_id = $1', [plotId]);
    expect(c!.status).toBe('revoked');
    const list = (await call(P, 'GET', '/api/v1/certifications')).json().certifications;
    expect(list.find((x: { targetId: string }) => x.targetId === plotId).status).toBe('revoked');
  });

  it('invariants: the company and every NPC reconcile', async () => {
    const all = await many<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1', [worldId]);
    for (const c of all) expect((await reconcile(pool, c.id)).ok, c.id).toBe(true);
    const neg = await many(pool, 'SELECT 1 FROM inventory_lots WHERE quantity < 0 OR reserved_quantity < 0 OR reserved_quantity > quantity + 0.000001');
    expect(neg).toEqual([]);
  });
});
