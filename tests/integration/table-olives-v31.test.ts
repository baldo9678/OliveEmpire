import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * Aggiornamento v3.1 — produzione artigianale e industriale delle olive da mensa (§9, test 1–9).
 * Silos in vetroresina e fusti riutilizzabili come contenitori multifunzione; schiacciatura e
 * denocciolatura a fine ciclo; banco manuale a ore per fusti e secchielli; retail solo industriale.
 */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let n = 0;
type Player = { token: string; companyId: string; userId: string };
let P: Player; let B: Player;
interface Container { id: string; kind: string; variant: string; seq: number; name: string; state: string; usefulKg: number; liquidL: number; locationId: string;
  content: { lotId: string; productCode: string; kg: number } | null }
interface Facility { id: string; warehouse: { id: string; usedKg: number; capacityKg: number }; machines: Array<{ id: string; code: string; size: string }>;
  containers: { tanks: Container[]; drums: Container[]; drumGroups: Array<{ variant: string; state: string; count: number; kg: number; ids: string[] }> } }
interface Lot { id: string; productCode: string; categoryCode: string | null; quantityKg: string; reservedKg: string; bookValue: string; locationId: string; locationType: string; attributes: Record<string, unknown> }

async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const advance = (hours: number) => advanceTo(new Date(clock.now().getTime() + hours * HOUR));
const call = (who: Player, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(who.token, method === 'GET' ? {} : { 'idempotency-key': `v31-${++n}-key` }), payload: payload as object });
const lots = async (who = P) => (await call(who, 'GET', '/api/v1/inventory')).json().lots as Lot[];
const facility = async (who = P) => ((await call(who, 'GET', '/api/v1/facilities')).json().facilities as Facility[])[0]!;
const machine = async (code: string, size?: string) => (await facility()).machines.find((m) => m.code === code && (!size || m.size === size))!.id;
const tank = async (size: string) => (await facility()).containers.tanks.find((t) => t.variant === size)!;
const drumsIn = async (state: string, variant = '200') => (await facility()).containers.drums.filter((d) => d.state === state && d.variant === variant);
const opStatus = async (id: string) => (await one<{ status: string }>(pool, 'SELECT status FROM operations WHERE id = $1', [id])).status;

async function start(body: Record<string, unknown>, who = P) {
  const r = await call(who, 'POST', '/api/v1/processes', body);
  expect(r.statusCode, r.body).toBe(201);
  return r.json() as { operationId: string; quote: { quantity: number; estimate: string; durationSeconds: number } };
}
async function run(body: Record<string, unknown>, hours: number, who = P) {
  const r = await start(body, who);
  await advance(hours);
  expect(await opStatus(r.operationId)).toBe('completed');
  return r;
}

/** Olive fresche da mensa già calibrate, acquistate a valore (con scrittura in partita doppia) nel magazzino. */
async function freshLot(kg: number, category = 'giants', quality = 85) {
  const f = await facility();
  return withTx(pool, async (tx) => {
    const lot = await one<{ id: string }>(tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
         decay_per_hour, attributes, produced_at, cultivar_code) VALUES ($1,$2,$3,'olive_fresh',$4,'kg',$5,$6,$7,$8,0,$9,$8,'nocellara') RETURNING id`,
      [worldId, P.companyId, f.warehouse.id, category, kg, (kg * 1.5).toFixed(2), quality, clock.now(), JSON.stringify({ calibrated: true, tableQuality: quality, oilQuality: 70 })]);
    const eventId = `test-fresh:${lot.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                    VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [worldId, P.companyId, eventId, lot.id, kg, (kg * 1.5).toFixed(2), quality, clock.now()]);
    await postEntry(tx, { companyId: P.companyId, eventId, postingKey: 'purchase', effectiveAt: clock.now(), description: 'Olive fresche di prova',
      lines: [{ accountCode: '1200', debit: (kg * 1.5).toFixed(2) }, { accountCode: '1000', credit: (kg * 1.5).toFixed(2) }] });
    return lot.id;
  });
}
async function player(name: string, company: string): Promise<Player> {
  const p = await registerAndLogin(built.app, name);
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': `v31-co-${name}` }),
    payload: { name: company, regionCode: 'sicilia' } });
  expect(c.statusCode, c.body).toBe(201);
  const who = { token: p.token, companyId: c.json().id as string, userId: p.userId };
  await withTx(pool, (tx) => postEntry(tx, { companyId: who.companyId, eventId: `test-capital-${name}`, postingKey: 'capital', effectiveAt: clock.now(),
    description: 'Aumento di capitale di prova', lines: [{ accountCode: '1000', debit: '200000.00' }, { accountCode: '3000', credit: '200000.00' }] }));
  return who;
}
const ledgerBalance = async (companyId: string, code: string) => Number((await one<{ b: string }>(pool,
  `SELECT coalesce(sum(l.debit - l.credit),0)::text AS b FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE a.company_id = $1 AND a.code = $2`, [companyId, code])).b);

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  P = await player('Artigiano', 'Olive del Belice');
  B = await player('Grossista', 'Ingrosso Palermo');
  const f = await call(P, 'POST', '/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 500, storageM2: 300, name: 'Conservificio' });
  expect(f.statusCode, f.body).toBe(201);
  const fid = f.json().facilityId as string;
  // Linea artigianale (silos, banco manuale) e industriale (schiacciatrice, denocciolatrice, vaschette). Nessuna confezionatrice di secchielli o fusti.
  for (const [code, size] of [['fiberglass_tank', 'M'], ['fiberglass_tank', 'S'], ['manual_bulk_station', 'M'], ['crusher', 'M'], ['pitter', 'M'], ['retail_tray_sealer', 'S']] as const) {
    const r = await call(P, 'POST', `/api/v1/facilities/${fid}/machines`, { machineCode: code, size });
    expect(r.statusCode, `${code}: ${r.body}`).toBe(201);
  }
  const fb = await call(B, 'POST', '/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'warehouse', coveredM2: 100, storageM2: 80, name: 'Deposito' });
  expect(fb.statusCode, fb.body).toBe(201);
  await advanceTo(new Date(epoch.getTime() + 2.1 * DAY));
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.1 — catalogo dei contenitori e della produzione artigianale', () => {
  it('fiberglass tanks S/M/L/XL, reusable drums, manual station and retail tray sealer are in the catalogue; old specialised tanks are gone', async () => {
    const cat = (await call(P, 'GET', '/api/v1/catalog/industry')).json();
    const spec = (code: string) => cat.machines.find((m: { code: string }) => m.code === code);
    expect(spec('treatment_tank')).toBeUndefined();
    expect(spec('fermentation_tank')).toBeUndefined();
    expect(spec('fiberglass_tank').variants.map((v: { capacity: number; price: string }) => [v.capacity, v.price]))
      .toEqual([[2000, '1500'], [10000, '5000'], [40000, '16000'], [100000, '35000']]);
    expect(spec('fiberglass_tank').variants.find((v: { size: string }) => v.size === 'M').footprintM2).toBe(8);
    expect(spec('manual_bulk_station').variants[0]).toMatchObject({ price: '750', footprintM2: 6 });
    expect(spec('retail_tray_sealer').variants.map((v: { capacity: number; footprintM2: number }) => [v.capacity, v.footprintM2]))
      .toEqual([[500, 6], [2000, 12], [6000, 25], [15000, 50]]);
    expect(cat.containers.drums.map((d: { nominal: number; price: string; usefulKg: number }) => [d.nominal, d.price, d.usefulKg]))
      .toEqual([[50, '12', 35], [100, '19', 70], [150, '26', 105], [200, '32', 140], [250, '38', 175]]);
    expect(cat.processes.debittering.machine).toBeNull();
    const f = await facility();
    expect(f.containers.tanks.map((t) => [t.variant, t.usefulKg, t.state])).toEqual([['M', 10000, 'EMPTY_CLEAN'], ['S', 2000, 'EMPTY_CLEAN']]);
  });

  it('drums are bought in quantity: one container each, valued once at 1230, occupying warehouse space with their tare', async () => {
    const before = (await facility()).warehouse.usedKg;
    const r = await call(P, 'POST', `/api/v1/facilities/${(await facility()).id}/drums`, { nominal: 200, count: 12 });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ count: 12, cost: '384.00', usefulKgEach: 140 });
    const f = await facility();
    expect(f.containers.drums.length).toBe(12);
    expect(f.containers.drumGroups).toEqual([expect.objectContaining({ variant: '200', state: 'EMPTY_CLEAN', count: 12 })]);
    expect(f.warehouse.usedKg).toBeCloseTo(before + 12 * 11, 3);
    expect(await ledgerBalance(P.companyId, '1230')).toBe(384);
  });
});

let tankLot = '';
describe('v3.1 §9 — test di accettazione', () => {
  it('2) a 10 t M tank treats and ferments its content in place; at maturity the goods are available but keep the tank occupied', async () => {
    const lot = await freshLot(10000);
    const M = await tank('M');
    const q = (await call(P, 'POST', '/api/v1/processes/quote', { process: 'table_load', lotIds: [lot], containerIds: [M.id], operators: 5 })).json();
    expect(q.quantity).toBe(10000);
    expect(q.capacityPerHour).toBe(3000);
    // Lavaggio/selezione €0,030 + carico manuale €20/600 kg × fattore M 1,00.
    expect(Number(q.unitCost)).toBeCloseTo(0.030 + 20 / 600, 4);
    await run({ process: 'table_load', lotIds: [lot], containerIds: [M.id], operators: 5 }, 3.5);
    let t = await tank('M');
    expect(t).toMatchObject({ state: 'RAW_STORED', content: expect.objectContaining({ productCode: 'olive_fresh', kg: 10000 }) });
    // Nessun secondo lotto nella capacità già impegnata.
    const other = await freshLot(500);
    const busy = await call(P, 'POST', '/api/v1/processes/quote', { process: 'table_load', lotIds: [other], containerIds: [M.id] });
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error.message).toMatch(/vuoto e pulito/);

    const deb = await run({ process: 'debittering', containerIds: [M.id] }, 2.1);
    expect(deb.quote.estimate).toBe('550.00'); // €55/t × 10 t, variante M, indice 100: nessun avviamento, nessuna BOM aggiunta
    t = await tank('M');
    expect(t).toMatchObject({ state: 'DEBITTERED', content: expect.objectContaining({ productCode: 'olive_debittered', kg: 9500 }) });
    expect(t.liquidL).toBe(3800);
    const fer = await run({ process: 'fermentation', containerIds: [M.id] }, 24.1);
    expect(fer.quote.estimate).toBe('600.00'); // €60/t sul peso fresco iniziale (10 t), non sui 9.500 kg deamarizzati
    t = await tank('M');
    expect(t).toMatchObject({ state: 'CURED_STORED', content: expect.objectContaining({ productCode: 'olive_sivigliana', kg: 8500 }) });
    tankLot = t.content!.lotId;
    const again = await call(P, 'POST', '/api/v1/processes/quote', { process: 'table_load', lotIds: [other], containerIds: [M.id] });
    expect(again.statusCode).toBe(409);
    // La merce maturata è disponibile nel magazzino aggregato (nessuna copia nel magazzino generico).
    const siv = (await lots()).filter((l) => l.productCode === 'olive_sivigliana');
    expect(siv).toHaveLength(1);
    expect(siv[0]!.locationId).toBe(t.locationId);
  });

  it('3) a calibrated lot is not re-calibrated or charged twice; the analytic split never adds consumables on top of the historic full budgets', async () => {
    const moves = await many<{ posting_key: string; amount: string }>(pool, `SELECT e.posting_key, sum(l.debit)::text AS amount FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
      WHERE e.company_id = $1 AND e.posting_key IN ('debittering','fermentation') GROUP BY 1`, [P.companyId]);
    // Deamarizzazione: 9.500 kg × … → valore che passa da 1200 a 1210 più €550 di costo; maturazione: €600 di costo.
    const ferment = await one<{ cost: string; breakdown: { consumables: string; labor: string; energy: string; items: Array<{ item: string; quantity: number; cost: string }> } }>(pool,
      `SELECT j.cost, j.cost_breakdown AS breakdown FROM container_jobs j WHERE j.phase = 'fermentation' ORDER BY started_at LIMIT 1`);
    expect(ferment.cost).toBe('600.00');
    expect(Number(ferment.breakdown.consumables) + Number(ferment.breakdown.labor) + Number(ferment.breakdown.energy)).toBeCloseTo(600, 6);
    expect(ferment.breakdown.consumables).toBe('390.00'); // 65% consumabili (sale e acqua)
    expect(ferment.breakdown.items.find((x) => x.item === 'salt')!.quantity).toBeCloseTo(1092, 3); // €273 / €0,25 al kg
    const deb = await one<{ breakdown: { consumables: string; laborHours: number } }>(pool, `SELECT cost_breakdown AS breakdown FROM container_jobs WHERE phase = 'debittering' LIMIT 1`);
    expect(deb.breakdown.consumables).toBe('330.00'); // 60% di €550
    expect(deb.breakdown.laborHours).toBeCloseTo(8.25, 4); // lavoro attivo equivalente, non 2 h × operatori
    expect(moves.length).toBe(2);
    // Le olive del silo sono calibrate e lavate una sola volta: non si crivellano di nuovo e il carico successivo non ripaga il lavaggio.
    const fresh = (await lots()).find((l) => l.productCode === 'olive_fresh' && Number(l.quantityKg) === 500)!;
    const cal = await call(P, 'POST', '/api/v1/processes/quote', { process: 'calibration', lotIds: [fresh.id] });
    expect(cal.statusCode).toBe(422);
    const washes = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM operations WHERE company_id = $1 AND type = 'table_load'`, [P.companyId]);
    expect(washes.n).toBe('1');
  });

  it('4) 1.000 kg fresh → 850 kg whole; final crushing at 98% → 833 kg; pitting as the alternative branch → 697 kg; crushing or pitting fresh olives is rejected', async () => {
    const fresh = await freshLot(1000);
    for (const process of ['crushing', 'pitting'] as const) {
      const bad = await call(P, 'POST', '/api/v1/processes/quote', { process, lotIds: [fresh], machineId: await machine(process === 'crushing' ? 'crusher' : 'pitter') });
      expect(bad.statusCode, bad.body).toBe(422);
      expect(bad.json().error.message).toMatch(/intere già trattate e maturate/);
    }
    // Ramo A: silo S → 850 → schiacciatura finale.
    const S = await tank('S');
    await run({ process: 'table_load', lotIds: [fresh], containerIds: [S.id], operators: 2 }, 1);
    await run({ process: 'debittering', containerIds: [S.id] }, 2.1);
    const deb = (await tank('S')).content!;
    const badDeb = await call(P, 'POST', '/api/v1/processes/quote', { process: 'crushing', lotIds: [deb.lotId], machineId: await machine('crusher') });
    expect(badDeb.statusCode).toBe(422); // le deamarizzate non si schiacciano più prima della maturazione
    await run({ process: 'fermentation', containerIds: [S.id] }, 24.1);
    const whole = (await tank('S')).content!;
    expect(whole.kg).toBe(850);
    const cr = await run({ process: 'crushing', lotIds: [whole.lotId], machineId: await machine('crusher') }, 1.2);
    expect(Number(cr.quote.estimate)).toBeCloseTo(850 * 0.040 + 15, 2); // €34 di costo base meccanico + avviamento della schiacciatrice M
    const crushed = (await lots()).filter((l) => l.productCode === 'olive_schiacciate');
    expect(crushed).toHaveLength(1);
    expect(Number(crushed[0]!.quantityKg)).toBe(833);
    expect(crushed[0]!.locationType).toBe('facility_warehouse');
    expect((await lots()).some((l) => l.productCode === 'olive_crushed_treated')).toBe(false);
    expect((await tank('S')).state).toBe('EMPTY_DIRTY'); // svuotato dal prelievo: da pulire

    // Ramo B: 8 fusti da 200 kg (140 kg utili) → 850 → denocciolatura.
    const fresh2 = await freshLot(1000);
    const drums = (await drumsIn('EMPTY_CLEAN')).slice(0, 8);
    const load = await run({ process: 'table_load', lotIds: [fresh2], containerIds: drums.map((d) => d.id) }, 2);
    expect(load.quote.quantity).toBe(1000);
    const filled = (await facility()).containers.drums.filter((d) => d.state === 'RAW_STORED');
    expect(filled.map((d) => d.content!.kg)).toEqual([140, 140, 140, 140, 140, 140, 140, 20]);
    await run({ process: 'debittering', containerIds: filled.map((d) => d.id) }, 2.1);
    await run({ process: 'fermentation', containerIds: filled.map((d) => d.id) }, 24.1);
    const cured = (await facility()).containers.drums.filter((d) => d.state === 'CURED_STORED');
    expect(cured.reduce((s, d) => s + d.content!.kg, 0)).toBeCloseTo(850, 3);
    // Fusti: fattore operativo 1,30 sulla sola quota lavoro/energia della fase.
    const drumFer = await one<{ total: string }>(pool, `SELECT sum(cost)::text AS total FROM container_jobs WHERE phase = 'fermentation' AND container_id = ANY($1::uuid[])`, [filled.map((d) => d.id)]);
    expect(Number(drumFer.total)).toBeCloseTo(39 + 21 * 1.3, 1);
    await run({ process: 'pitting', lotIds: cured.map((d) => d.content!.lotId), machineId: await machine('pitter') }, 1);
    const pitted = (await lots()).filter((l) => l.productCode === 'olive_pitted');
    expect(pitted.reduce((s, l) => s + Number(l.quantityKg), 0)).toBeCloseTo(697, 3);
    // Bilancio di massa: nessun output duplicato, nessuna massa creata.
    const mass = await one<{ produced: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS produced FROM inventory_lots WHERE company_id = $1 AND product_code IN ('olive_schiacciate','olive_pitted')`, [P.companyId]);
    expect(Number(mass.produced)).toBeCloseTo(833 + 697, 3);
  });

  it('5) a drum sold with its content leaves the stock as a container; an emptied and cleaned drum is reused with no new purchase cost', async () => {
    // Pulizia dei fusti svuotati dalla denocciolatura e del silo S: lavoro attivo, detergente e acqua; tornano puliti.
    const dirty = (await facility()).containers.drums.filter((d) => d.state === 'EMPTY_DIRTY');
    expect(dirty).toHaveLength(8);
    const cl = await run({ process: 'container_cleaning', containerIds: dirty.map((d) => d.id) }, 1);
    expect(Number(cl.quote.estimate)).toBeCloseTo(8 * (0.1 * 20 + 0.05 * 2.5 + 0.02 * 1.8), 2);
    await run({ process: 'container_cleaning', containerIds: [(await tank('S')).id] }, 1);
    expect((await tank('S')).state).toBe('EMPTY_CLEAN');
    expect(await drumsIn('EMPTY_CLEAN')).toHaveLength(12);
    const drumPurchases = async () => Number((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM journal_entries WHERE company_id = $1 AND event_id LIKE 'drums-buy:%'`, [P.companyId])).n);
    expect(await drumPurchases()).toBe(1);
    // Riuso: 280 kg in due fusti già usati e puliti, nessun nuovo acquisto.
    const fresh = await freshLot(280);
    const two = (await drumsIn('EMPTY_CLEAN')).slice(0, 2);
    await run({ process: 'table_load', lotIds: [fresh], containerIds: two.map((d) => d.id) }, 1);
    await run({ process: 'debittering', containerIds: two.map((d) => d.id) }, 2.1);
    await run({ process: 'fermentation', containerIds: two.map((d) => d.id) }, 24.1);
    expect(await drumPurchases()).toBe(1);
    const sold = (await facility()).containers.drums.find((d) => d.id === two[0]!.id)!;
    expect(sold.content!.kg).toBe(119);
    // Il grossista compra l'intero fusto sul mercato secondario: il fusto parte con la merce.
    const dest = (await facility(B)).warehouse.id;
    const s = await call(P, 'POST', '/api/v1/market/secondary/orders', { side: 'sell', lotId: sold.content!.lotId, quantity: 119, limitPrice: '2.50' });
    expect(s.statusCode, s.body).toBe(201);
    const b = await call(B, 'POST', '/api/v1/market/secondary/orders', { side: 'buy', specKey: 'olive_sivigliana:giants', quantity: 119, limitPrice: '2.60', destinationLocationId: dest });
    expect(b.statusCode, b.body).toBe(201);
    await advance(0.4);
    const row = await one<{ status: string }>(pool, 'SELECT status FROM container_instances WHERE id = $1', [sold.id]);
    expect(row.status).toBe('sold');
    expect((await facility()).containers.drums).toHaveLength(11);
    expect(await ledgerBalance(P.companyId, '1230')).toBe(384 - 32);
    const cogsDrum = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM journal_entries WHERE company_id = $1 AND posting_key = 'drum_sold'`, [P.companyId]);
    expect(cogsDrum.n).toBe('1');
    // Il secondo fusto, prelevato in parte, resta occupato dal suo lotto.
    const kept = (await facility()).containers.drums.find((d) => d.id === two[1]!.id)!;
    expect(kept.state).toBe('CURED_STORED');
  });

  it('6) 20 buckets of 15 kg on one manual station at €20/h take 20/35 h and €11.43 of labour, one charge for the phase with packaging apart; passive fermentation pays no 24 h of operator', async () => {
    const f = await facility();
    const pk = await call(P, 'POST', `/api/v1/facilities/${f.id}/packaging`, { code: 'pkg_olive_bucket_15_economy', units: 20 });
    expect(pk.statusCode, pk.body).toBe(201);
    expect(pk.json().cost).toBe('64.00');
    const station = await machine('manual_bulk_station');
    const body = { process: 'bucketing', lotIds: [tankLot], machineId: station, mode: 'manual', format: 'sivigliana_bucket_15', quantity: 20, segment: 'standard' };
    const q = (await call(P, 'POST', '/api/v1/processes/quote', body)).json();
    expect(q.capacityPerHour).toBe(35);
    expect(q.durationSeconds).toBe(Math.ceil((20 / 35) * 3600)); // 34,29 minuti
    expect(q.estimate).toBe('11.43');
    const r = await run(body, 1);
    const op = await one<{ cost_accrued: string }>(pool, 'SELECT cost_accrued FROM operations WHERE id = $1', [r.operationId]);
    expect(op.cost_accrued).toBe('11.43');
    const buckets = (await lots()).find((l) => l.productCode === 'sivigliana_bucket_15')!;
    expect(Number(buckets.quantityKg)).toBe(20);
    const entries = await many<{ posting_key: string }>(pool, `SELECT DISTINCT e.posting_key FROM journal_entries e WHERE e.company_id = $1 AND e.event_id LIKE $2`, [P.companyId, `tick:${r.operationId}:%`]);
    expect(entries.length).toBeGreaterThan(0);
    // Valore del lotto = olive + packaging €64 + lavoro €11,43 (nessun costo industriale €0,35 né avviamento).
    const olivesValue = await one<{ v: string }>(pool, `SELECT sum(-value)::text AS v FROM stock_movements WHERE event_id LIKE $1 AND lot_id = $2`, [`tick:${r.operationId}:%`, tankLot]);
    expect(Number(buckets.bookValue)).toBeCloseTo(Number(olivesValue.v) + 64 + 11.43, 2);
    // Prelievo parziale: il silo resta occupato con la massa residua.
    expect((await tank('M')).content!.kg).toBe(8200);
    // Maturazione passiva: lavoro attivo equivalente €15,75/t, non 24 h × €20.
    const fer = await one<{ breakdown: { labor: string } }>(pool, `SELECT cost_breakdown AS breakdown FROM container_jobs WHERE phase = 'fermentation' ORDER BY started_at LIMIT 1`);
    expect(Number(fer.breakdown.labor)).toBeCloseTo(157.5, 2);
    expect(Number(fer.breakdown.labor)).toBeLessThan(24 * 20 * 10);
  });

  it('1) without industrial packing machines a producer sells whole olives in drums and buckets via the manual station; manual retail is rejected by the backend', async () => {
    const station = await machine('manual_bulk_station');
    // Fusti di vendita: il travaso dal silo riempie fusti riutilizzabili puliti (nessun imballaggio a perdere).
    const before = (await drumsIn('EMPTY_CLEAN')).length;
    const q = (await call(P, 'POST', '/api/v1/processes/quote', { process: 'olive_drumming', lotIds: [tankLot], machineId: station, mode: 'manual', format: 'sivigliana_drum_200', quantity: 3 })).json();
    expect(q.capacityPerHour).toBe(5);
    expect(q.estimate).toBe('12.00'); // 3 fusti da 200 kg a 5/h × €20
    await run({ process: 'olive_drumming', lotIds: [tankLot], machineId: station, mode: 'manual', format: 'sivigliana_drum_200', quantity: 3 }, 1);
    expect((await drumsIn('EMPTY_CLEAN')).length).toBe(before - 3);
    const packedDrums = (await lots()).find((l) => l.productCode === 'sivigliana_drum_200')!;
    expect(Number(packedDrums.quantityKg)).toBe(3);
    expect((await tank('M')).content!.kg).toBe(8200 - 420);
    // Retail a mano: rifiutato (vasetti e vaschette solo su macchine idonee, proprie o conto terzi).
    for (const [process, format] of [['jarring', 'sivigliana_jar_300'], ['traying', 'sivigliana_tray_250'], ['bucketing', 'sivigliana_jar_300']] as const) {
      const r = await call(P, 'POST', '/api/v1/processes/quote', { process, lotIds: [tankLot], machineId: station, mode: 'manual', format });
      expect(r.statusCode, `${process}: ${r.body}`).toBe(422);
      expect(r.json().error.message).toMatch(/retail richiede macchine idonee|Formato|non previsto|vanno olive/);
    }
    // Il banco non diventa una linea retail rinominando il formato.
    const asSecchiello = await call(P, 'POST', '/api/v1/processes/quote', { process: 'olive_drumming', lotIds: [tankLot], machineId: station, mode: 'manual', format: 'sivigliana_jar_300' });
    expect(asSecchiello.statusCode).toBe(422);
  });

  it('7) trays need a suitable tray sealer or a contractor, never a jar capper; retail formats share the family demand', async () => {
    const f = await facility();
    for (const code of ['pkg_olive_tray_250_standard', 'pkg_carton_m']) {
      const r = await call(P, 'POST', `/api/v1/facilities/${f.id}/packaging`, { code, units: code === 'pkg_carton_m' ? 20 : 600 });
      expect(r.statusCode, r.body).toBe(201);
    }
    const none = await call(P, 'POST', '/api/v1/processes/quote', { process: 'traying', lotIds: [tankLot], format: 'sivigliana_tray_250' });
    expect(none.statusCode).toBe(422);
    const own = (await call(P, 'POST', '/api/v1/processes/quote', { process: 'traying', lotIds: [tankLot], machineId: await machine('retail_tray_sealer'), format: 'sivigliana_tray_250', quantity: 320 })).json();
    expect(own.capacityPerHour).toBeLessThanOrEqual(500);
    // €0,09/unità + incartonamento a mano €0,35/32 + avviamento taglia S €5 (nessuna tappatrice vasetti richiesta).
    expect(Number(own.unitCost)).toBeCloseTo(0.09 * 1.25 + 0.35 / 32 + 5 / 320, 4);
    const contract = (await call(P, 'POST', '/api/v1/processes/quote', { process: 'traying', lotIds: [tankLot], mode: 'contractor', format: 'sivigliana_tray_250', quantity: 320 })).json();
    expect(Number(contract.unitCost)).toBeCloseTo(0.20 + 0.35 / 32, 4);
    expect(contract.byContractor).toBe(true);
    await run({ process: 'traying', lotIds: [tankLot], mode: 'contractor', format: 'sivigliana_tray_250', quantity: 320 }, 2);
    expect(Number((await lots()).find((l) => l.productCode === 'sivigliana_tray_250')!.quantityKg)).toBe(320);
    const cat = (await call(P, 'GET', '/api/v1/catalog/industry')).json();
    const trays = Object.entries(cat.packingFormats as Record<string, { process: string; family: string; channel: string }>).filter(([, x]) => x.process === 'traying' && x.family === 'sivigliana');
    expect(trays.map(([k]) => k).sort()).toEqual(['sivigliana_tray_150', 'sivigliana_tray_250', 'sivigliana_tray_500']);
    expect(trays.every(([, x]) => x.channel === 'retail')).toBe(true);
  });

  it('8) Base players start every phase themselves; Premium may schedule; no throughput or cost advantage; later purchases never join an active lot', async () => {
    const S = await tank('S');
    const fresh = await freshLot(1500);
    const load = await start({ process: 'table_load', lotIds: [fresh], containerIds: [S.id] });
    expect(load.quote.quantity).toBe(1500);
    await freshLot(400); // acquisto successivo: resta in magazzino
    await advance(3);
    expect(await opStatus(load.operationId)).toBe('completed');
    expect((await tank('S')).content!.kg).toBe(1500);
    expect((await tank('S')).state).toBe('RAW_STORED'); // nessuna fase parte da sola
    // Base: la programmazione è rifiutata.
    const at = new Date(clock.now().getTime() + HOUR).toISOString();
    const base = await call(P, 'POST', '/api/v1/calendar/operations', { kind: 'process', startAt: at, request: { process: 'debittering', containerIds: [S.id] } });
    expect(base.statusCode).toBe(403);
    // Premium: programma la deamarizzazione; costo e durata identici a un avvio manuale.
    await pool.query(`INSERT INTO subscriptions(user_id, plan, valid_from, provider_ref) VALUES ($1, 'premium', $2, 'test')`, [P.userId, new Date(clock.now().getTime() - 1000)]);
    const manualQuote = (await call(P, 'POST', '/api/v1/processes/quote', { process: 'debittering', containerIds: [S.id] })).json();
    const sch = await call(P, 'POST', '/api/v1/calendar/operations', { kind: 'process', startAt: at, request: { process: 'debittering', containerIds: [S.id] } });
    expect(sch.statusCode, sch.body).toBe(201);
    await advance(1.1);
    const op = await one<{ id: string; cost_estimate: string; expected_end_at: Date; started_at: Date }>(pool,
      `SELECT id, cost_estimate, expected_end_at, started_at FROM operations WHERE company_id = $1 AND type = 'debittering' ORDER BY started_at DESC LIMIT 1`, [P.companyId]);
    expect(op.cost_estimate).toBe(manualQuote.estimate);
    expect((new Date(op.expected_end_at).getTime() - new Date(op.started_at).getTime()) / 1000).toBe(manualQuote.durationSeconds);
    expect(manualQuote.estimate).toBe(((1500 * 0.055 * 0.6) + 1500 * 0.055 * 0.4 * 1.1).toFixed(2)); // silo S: fattore 1,10 sul lavoro/energia
    await advance(2);
    expect((await tank('S')).state).toBe('DEBITTERED');
    await pool.query(`UPDATE subscriptions SET valid_until = $2 WHERE user_id = $1`, [P.userId, clock.now()]);
  });

  it('9) restart safety, saturation, partial transfers and breakdowns: no duplicated events, tanks under maintenance are not loadable, ledger reconciles', async () => {
    const S = await tank('S');
    const fer = await start({ process: 'fermentation', containerIds: [S.id] });
    // Due worker sullo stesso istante di fine ciclo: un solo lotto in uscita.
    const end = new Date(clock.now().getTime() + 24.1 * HOUR);
    clock.set(end);
    const [a, b] = await Promise.all([
      drainDue(pool, handlers, { workerId: 'w1', now: end, leaseSeconds: 300, maxEvents: 100_000 }),
      drainDue(pool, handlers, { workerId: 'w2', now: end, leaseSeconds: 300, maxEvents: 100_000 }),
    ]);
    expect(a.results.dead + b.results.dead).toBe(0);
    expect(await opStatus(fer.operationId)).toBe('completed');
    const out = await many(pool, `SELECT id FROM inventory_lots WHERE source_operation_id = $1`, [fer.operationId]);
    expect(out).toHaveLength(1);
    const ticks = await many(pool, `SELECT interval_index FROM production_ticks WHERE operation_id = $1 GROUP BY 1 HAVING count(*) > 1`, [fer.operationId]);
    expect(ticks).toHaveLength(0);
    // Saturazione: un carico non supera la capacità utile dei contenitori scelti.
    const big = await freshLot(5000);
    const drums = (await drumsIn('EMPTY_CLEAN')).slice(0, 3);
    const q = (await call(P, 'POST', '/api/v1/processes/quote', { process: 'table_load', lotIds: [big], containerIds: drums.map((d) => d.id) })).json();
    expect(q.maxQuantity).toBe(420);
    expect(q.warnings.join(' ')).toMatch(/resto del lotto resta in magazzino/);
    // Guasti e manutenzioni: un silo fermo non si carica.
    const M = await tank('M');
    const asset = await one<{ asset_id: string }>(pool, 'SELECT asset_id FROM container_instances WHERE id = $1', [M.id]);
    await pool.query(`UPDATE company_assets SET state = 'maintenance', available_at = $2 WHERE id = $1`, [asset.asset_id, new Date(clock.now().getTime() + HOUR)]);
    const stopped = await call(P, 'POST', '/api/v1/processes/quote', { process: 'debittering', containerIds: [M.id] });
    expect(stopped.statusCode).toBe(409);
    await pool.query(`UPDATE company_assets SET state = 'ready', available_at = NULL WHERE id = $1`, [asset.asset_id]);
    // Invarianti: contabilità riconciliata per tutte le aziende, nessuna giacenza negativa, contenitori coerenti.
    for (const who of [P, B]) expect((await reconcile(pool, who.companyId)).ok).toBe(true);
    const neg = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM inventory_lots WHERE quantity < 0 OR reserved_quantity < 0 OR reserved_quantity > quantity + 1e-6`);
    expect(neg.n).toBe('0');
    const incoherent = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM container_instances c WHERE c.status = 'active' AND (
        (c.state IN ('EMPTY_CLEAN','EMPTY_DIRTY') AND EXISTS (SELECT 1 FROM inventory_lots l WHERE l.location_id = c.location_id AND l.status = 'available' AND l.quantity > 0))
     OR (c.state IN ('RAW_STORED','DEBITTERED','CURED_STORED') AND NOT EXISTS (SELECT 1 FROM inventory_lots l WHERE l.location_id = c.location_id AND l.status = 'available' AND l.quantity > 0)))`);
    expect(incoherent.n).toBe('0');
    const dead = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM scheduled_events WHERE status = 'dead'`);
    expect(dead.n).toBe('0');
  });
});
