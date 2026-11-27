/**
 * Server di QA visiva ISOLATO (database dedicato, clock virtuale). Mai su mondi pubblici:
 * richiede ALLOW_VIRTUAL_CLOCK=true e NODE_ENV diverso da production (§3).
 * Prepara uno scenario reale tramite le stesse API del gioco e lo porta in fase di raccolta.
 */
import { buildApp, configFromEnv } from '@olive/api';
import { createPool, drainDue, ensureWorld, migrate, resetSchema, seasonHandlers, simulationHandlers } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { officialOliveCategories } from '@olive/balance';

if (process.env.ALLOW_VIRTUAL_CLOCK !== 'true' || process.env.NODE_ENV === 'production') throw new Error('Solo ambiente QA isolato');
const DB = process.env.QA_DATABASE_URL ?? 'postgres://postgres@localhost:5432/olive_qa';
const DAY = 86_400_000;
const epoch = new Date('2026-11-23T00:00:00Z');
const pool = createPool(DB, 5);
await resetSchema(pool);
await migrate(pool, () => undefined);
await ensureWorld(pool, { name: 'QA Mediterraneo', epochAt: epoch, seed: 'qa-seed', now: epoch, clockMode: 'virtual' });
const clock = new VirtualClock(new Date(epoch.getTime() + 0.02 * DAY), { allowVirtual: true });
const { app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'development' }), defaultWorldName: 'QA Mediterraneo', sessionTtlHours: 9999 }, disableOutboxPolling: false });
const handlers = { ...seasonHandlers, ...simulationHandlers };
const advance = async (days: number) => { clock.set(new Date(epoch.getTime() + days * DAY)); await drainDue(pool, handlers, { workerId: 'qa', now: clock.now(), leaseSeconds: 300, maxEvents: 100000 }); };
let n = 0;
const call = async (method: 'GET' | 'POST', url: string, token?: string, payload?: unknown) => {
  const r = await app.inject({ method, url, payload: payload as object, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(method === 'POST' ? { 'idempotency-key': `qa-${++n}-key` } : {}) } });
  if (r.statusCode >= 400) throw new Error(`${url}: ${r.body}`);
  return r.json();
};
const reg = await call('POST', '/api/v1/auth/register', undefined, { email: 'qa@example.test', password: 'password-sicura-123', displayName: 'Baldassare', timezone: 'Europe/Rome' });
const t = reg.token as string;
await call('POST', '/api/v1/companies', t, { name: 'Oleificio Valle del Belice', regionCode: 'sicilia' });
const land = await call('GET', '/api/v1/catalog/land?regionCode=sicilia&hectares=5', t);
const empty = land.quotes.find((q: { fertility: string; water: string; slope: string }) => q.fertility === 'high' && q.water === 'high' && q.slope === 'flat');
// v3.5.5: niente terra nuda né vivaio; un uliveto radicato al posto dell'impianto da vivaio.
const plot = await call('POST', '/api/v1/orchards/purchase', t, { templateId: empty.templateId, hectares: 5, cultivarCode: 'nocellara', systemCode: 'traditional', age: 10, name: 'Contrada Giacalone' });
await call('POST', `/api/v1/plots/${plot.plotId}/irrigation`, t);
const med = land.quotes.find((q: { fertility: string; water: string; slope: string }) => q.fertility === 'medium' && q.water === 'medium' && q.slope === 'moderate');
const rooted = await call('POST', '/api/v1/orchards/purchase', t, { templateId: med.templateId, hectares: 3, cultivarCode: 'nocellara', systemCode: 'traditional', age: 30, name: 'Uliveto Sant’Anna' });
// Secondo account (filiera M3): 1 ha di uliveto adulto + stabilimento alimentare, cantiere di 48 h (§9).
const reg2 = await call('POST', '/api/v1/auth/register', undefined, { email: 'frantoio@example.test', password: 'password-sicura-123', displayName: 'Baldassare', timezone: 'Europe/Rome' });
const t2 = reg2.token as string;
await call('POST', '/api/v1/companies', t2, { name: 'Frantoio Belice', regionCode: 'sicilia' });
const r2 = await call('POST', '/api/v1/orchards/purchase', t2, { templateId: med.templateId, hectares: 1, cultivarCode: 'nocellara', systemCode: 'traditional', age: 30, name: 'Uliveto Belice' });
const plant = await call('POST', '/api/v1/facilities', t2, { regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 180, storageM2: 30, name: 'Frantoio Belice' });
for (const machineCode of ['micro_mill', 'oil_silo', 'oil_silo', 'treatment_tank', 'fermentation_tank', 'bottler', 'capper_labeler']) {
  await call('POST', `/api/v1/facilities/${plant.facilityId}/machines`, t2, { machineCode });
}
// Terzo account (M5 ampiezza): conserviera in Puglia con la linea mensa completa e domanda BIO.
const reg3 = await call('POST', '/api/v1/auth/register', undefined, { email: 'conserviera@example.test', password: 'password-sicura-123', displayName: 'Baldassare', timezone: 'Europe/Rome' });
const t3 = reg3.token as string;
await call('POST', '/api/v1/companies', t3, { name: 'Conserviera della Murgia', regionCode: 'puglia' });
const plant3 = await call('POST', '/api/v1/facilities', t3, { regionCode: 'puglia', buildingCode: 'food_plant', coveredM2: 190, storageM2: 40, name: 'Conserviera Murgia' });
for (const machineCode of ['crusher', 'treatment_tank', 'pitter', 'grinder', 'mixer', 'jar_filler', 'jar_capper', 'pasteurizer']) {
  await call('POST', `/api/v1/facilities/${plant3.facilityId}/machines`, t3, { machineCode });
}
await call('POST', '/api/v1/certifications', t3, { scope: 'facility', targetId: plant3.facilityId });
const orchard2 = (await call('GET', '/api/v1/plots', t2)).plots.find((p: { id: string }) => p.id === r2.plotId).orchard.id;
const plots = await call('GET', '/api/v1/plots', t);
const orchardId = plots.plots.find((p: { id: string }) => p.id === rooted.plotId).orchard.id;
await call('POST', '/api/v1/farm/tasks', t, { orchardId, type: 'pruning', pruningType: 'ordinary' });
await advance(1.2);
await call('POST', '/api/v1/farm/tasks', t, { orchardId, type: 'monitoring' });
const nurseryOrchard = plots.plots.find((p: { id: string }) => p.id === plot.plotId).orchard.id;
await advance(2.0);
await call('POST', '/api/v1/farm/tasks', t, { orchardId: nurseryOrchard, type: 'irrigation', m3PerHa: 1000 });
await advance(3.2);
const sic = await call('GET', '/api/v1/catalog/land?regionCode=andalusia&hectares=1', t);
const tpl = sic.quotes.find((q: { fertility: string; water: string; slope: string }) => q.fertility === 'low' && q.water === 'none' && q.slope === 'steep');
await call('POST', '/api/v1/orchards/purchase', t, { templateId: tpl.templateId, hectares: 1, cultivarCode: 'arbequina', systemCode: 'traditional', age: 10, name: 'Uliveto del giovedì' });
await advance(4.04);
// Raccolta per mensa → crivellatura del contoterzista → trasporto allo stabilimento → scelta per calibro.
await call('POST', `/api/v1/facilities/${plant.facilityId}/packaging`, t2, { code: 'pkg_oil_500_standard', units: 400 });
await call('POST', '/api/v1/farm/tasks', t2, { orchardId: orchard2, type: 'harvest', method: 'mechanical', destination: 'table', quantity: 1500 });
let at = 4.04 + 60 / 1440;
await advance(at);
type QaLot = { id: string; productCode: string; categoryCode: string | null; quantityKg: string; locationType: string };
const inv = async () => (await call('GET', '/api/v1/inventory', t2)).lots as QaLot[];
const raw = (await inv()).find((l) => l.productCode === 'olive_fresh' && l.categoryCode === null)!;
await call('POST', '/api/v1/processes', t2, { process: 'calibration', lotIds: [raw.id] });
await advance(at += 70 / 1440);
const fac = (await call('GET', '/api/v1/facilities', t2)).facilities[0];
const calibrated = (await inv()).filter((l) => l.productCode === 'olive_fresh' && l.categoryCode && l.locationType === 'field_buffer');
await call('POST', '/api/v1/processes', t2, { process: 'transfer', lotIds: calibrated.map((l) => l.id), destinationLocationId: fac.warehouse.id });
await advance(at += 60 / 1440);
const order = officialOliveCategories.map((c) => c.code); // dal più grosso al più piccolo (v2.1)
const inPlant = (await inv()).filter((l) => l.productCode === 'olive_fresh' && l.locationType === 'facility_warehouse')
  .sort((a, b) => order.indexOf(a.categoryCode!) - order.indexOf(b.categoryCode!));
const mill = fac.machines.find((m: { code: string }) => m.code === 'micro_mill').id;
const tank = fac.machines.find((m: { code: string }) => m.code === 'treatment_tank').id;
await call('POST', '/api/v1/processes', t2, { process: 'milling', lotIds: inPlant.slice(-2).map((l) => l.id), machineId: mill, outputLocationId: fac.silos[0].id });
const big = inPlant.slice(0, -2).sort((a, b) => Number(b.quantityKg) - Number(a.quantityKg))[0]!;
await call('POST', '/api/v1/processes', t2, { process: 'debittering', lotIds: [big.id], machineId: tank });
await call('POST', '/api/v1/farm/tasks', t2, { orchardId: orchard2, type: 'harvest', method: 'assisted', destination: 'table', quantity: 800 });
await call('POST', '/api/v1/farm/tasks', t, { orchardId, type: 'harvest', method: 'assisted', destination: 'table', quantity: 4000 });
await advance(at += 40 / 1440);
// M4: premium, marchio e referenza, olio dal fornitore NPC, imbottigliamento con marchio, campagna, commessa, calendario.
await pool.query(`INSERT INTO subscriptions(user_id, plan, valid_from) VALUES ($1, 'premium', $2)`, [reg2.user.id, epoch]);
const brand = await call('POST', '/api/v1/brands', t2, { name: 'Valle del Belice' });
const sku = await call('POST', '/api/v1/skus', t2, { brandId: brand.brandId, name: 'Extravergine Riserva 500 ml', packagingCode: 'pkg_oil_500_premium', minQuality: 75 });
await call('POST', `/api/v1/facilities/${plant.facilityId}/packaging`, t2, { code: 'pkg_oil_500_premium', units: 200 });
const ref = (await call('GET', '/api/v1/market/secondary/reference', t2)).reference.find((r: { specKey: string }) => r.specKey === 'oil_bulk:evo');
const fac2 = (await call('GET', '/api/v1/facilities', t2)).facilities[0];
await call('POST', '/api/v1/market/secondary/orders', t2, { side: 'buy', specKey: 'oil_bulk:evo', quantity: 300, limitPrice: (Number(ref.price) * 1.1).toFixed(2),
  destinationLocationId: fac2.silos[1].id, minQuality: 70 });
const evoLot = (await inv()).find((l) => l.productCode === 'oil_bulk' && (l as unknown as { locationId: string }).locationId === fac2.silos[1].id)!;
const bottler = fac2.machines.find((m: { code: string }) => m.code === 'bottler').id;
await call('POST', '/api/v1/campaigns', t2, { brandId: brand.brandId, type: 'social', budget: 2000 });
await advance(at += 5 / 1440);
await call('POST', '/api/v1/processes', t2, { process: 'bottling', lotIds: [evoLot.id], machineId: bottler, quantity: 150, skuId: sku.skuId });
await advance(at += 30 / 1440);
const opp = (await call('GET', '/api/v1/contracts/opportunities', t2)).opportunities as Array<{ id: string; locked: string[]; productCode: string; eligibleStock: number; quantity: number }>;
const pick = opp.find((o) => o.locked.length === 0 && o.productCode === 'oil_bottle_500' && o.eligibleStock > 0);
if (pick) {
  await call('POST', `/api/v1/contracts/${pick.id}/accept`, t2);
  const bottles = (await inv()).find((l) => l.productCode === 'oil_bottle_500');
  if (bottles) await call('POST', `/api/v1/contracts/${pick.id}/deliver`, t2, { lots: [{ lotId: bottles.id, quantity: Math.min(60, Math.floor(pick.quantity / 2)) }] }).catch(() => undefined);
}
await call('POST', '/api/v1/calendar/operations', t2, { kind: 'process', startAt: new Date(clock.now().getTime() + 3 * 3600_000).toISOString(),
  request: { process: 'bottling', lotSelector: { locationId: fac2.silos[1].id, productCode: 'oil_bulk' }, machineId: bottler, quantity: 40, skuId: sku.skuId } });
// M5: un finanziamento industriale per l'account del frantoio (rating provvisorio, garanzie con haircut).
await call('POST', '/api/v1/loans/apply', t2, { product: 'industrial', amount: 20000, seasons: 5 });
// Conserviera: sivigliana dal fornitore NPC pugliese → denocciolatura in corso; vasetti in magazzino.
const fac3 = (await call('GET', '/api/v1/facilities', t3)).facilities[0];
const sivRef = (await call('GET', '/api/v1/market/secondary/reference', t3)).reference.find((r: { specKey: string }) => r.specKey === 'olive_sivigliana:giants');
await call('POST', '/api/v1/market/secondary/orders', t3, { side: 'buy', specKey: 'olive_sivigliana:giants', quantity: 600, limitPrice: (Number(sivRef.price) * 1.1).toFixed(2),
  destinationLocationId: fac3.warehouse.id, minQuality: 60 });
await call('POST', `/api/v1/facilities/${plant3.facilityId}/packaging`, t3, { code: 'pkg_olive_300_standard', units: 800 });
await call('POST', `/api/v1/facilities/${plant3.facilityId}/packaging`, t3, { code: 'pkg_pate_180_standard', units: 600 });
const siv3 = ((await call('GET', '/api/v1/inventory', t3)).lots as QaLot[]).find((l) => l.productCode === 'olive_sivigliana');
if (siv3) await call('POST', '/api/v1/processes', t3, { process: 'pitting', lotIds: [siv3.id], machineId: fac3.machines.find((m: { code: string }) => m.code === 'pitter').id });
const brand3 = await call('POST', '/api/v1/brands', t3, { name: 'Murgia Viva' });
await call('POST', '/api/v1/skus', t3, { brandId: brand3.brandId, name: 'Denocciolate 300 g', productCode: 'denocciolate_jar_300', packagingCode: 'pkg_olive_300_standard', minQuality: 70 });
await advance(at += 30 / 1440);
await app.listen({ host: '0.0.0.0', port: Number(process.env.API_PORT ?? 4000) });
console.log(`[qa] pronto: qa@example.test, frantoio@example.test e conserviera@example.test / password-sicura-123, ora virtuale ${clock.now().toISOString()}`);
