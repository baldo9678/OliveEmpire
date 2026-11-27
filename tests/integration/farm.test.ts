import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import {
  drainDue, executeOutputTick, many, maybeOne, one, reconcile, seasonHandlers, simulationHandlers, withTx,
  type Pool, type ScheduledEventRow,
} from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { TABLE_ELIGIBLE_CALIBRES } from '@olive/balance';
import { auth, freshDatabase, registerAndLogin, testApp, testClock, legacyBareLand, legacyRootedOrchard, legacyNursery } from './helpers';

const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };

let pool: Pool;
let built: BuiltApp;
let clock: VirtualClock;
let epoch: Date;
let A: { token: string; userId: string; companyId: string };
let B: { token: string; userId: string; companyId: string };
let keyN = 0;
const key = () => `test-key-${++keyN}-${Date.now()}`;

/** Porta il mondo all'istante (giorni dall'epoch) elaborando in ordine tutti gli eventi dovuti. */
async function advanceTo(days: number) {
  const target = new Date(epoch.getTime() + days * DAY);
  clock.set(target);
  const r = await drainDue(pool, handlers, { workerId: 'test-worker', now: target, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead, 'nessun evento in dead-letter').toBe(0);
  return r;
}

const post = (token: string, url: string, payload: unknown = {}, idem = true) =>
  built.app.inject({ method: 'POST', url, headers: auth(token, idem ? { 'idempotency-key': key() } : {}), payload: payload as object });
const get = (token: string, url: string) => built.app.inject({ method: 'GET', url, headers: auth(token) });

async function newPlayer(name: string, region: string) {
  const p = await registerAndLogin(built.app, name);
  const c = await post(p.token, '/api/v1/companies', { name: `${name} Agricola`, regionCode: region });
  expect(c.statusCode).toBe(201);
  return { ...p, companyId: c.json().id as string };
}

const balance = async (companyId: string, code: string) =>
  (await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = $2`, [companyId, code])).balance;
const cash = async (token: string) => (await get(token, '/api/v1/me')).json().company.cash;

async function templateId(region: string, fertility: string, water: string, slope: string) {
  const r = await one<{ id: string }>(pool,
    `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id JOIN worlds w ON w.balance_version_id = p.balance_version_id
      WHERE r.code = $1 AND p.fertility = $2 AND p.water_access = $3 AND p.slope = $4 AND p.land_type = 'empty'`, [region, fertility, water, slope]);
  return r.id;
}

beforeAll(async () => {
  ({ pool, epoch } = await freshDatabase('2026-11-23T00:00:00.000Z'));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY)); // lunedì 00:28, riposo vegetativo
  built = await testApp(pool, clock);
  A = await newPlayer('Alfa', 'sicilia');
  B = await newPlayer('Beta', 'andalusia');
});

afterAll(async () => {
  await built.app.close();
  await pool.end();
});

describe('M2 — vertical slice agricola', () => {
  let plotA: string;
  let orchardA: string; // uliveto radicato di A (Nocellara, 3 ha, 30 anni)
  let nurseryOrchard: string;

  it('standard land: same template, same price for two players, both can buy (§5, §23)', async () => {
    const t = await templateId('sicilia', 'high', 'high', 'flat');
    const ra = await legacyBareLand(built, pool, A.token, { templateId: t, hectares: 5 }, clock.now());
    const rb = await legacyBareLand(built, pool, B.token, { templateId: t, hectares: 5 }, clock.now());
    expect(ra.statusCode).toBe(201);
    expect(rb.statusCode).toBe(201);
    expect(ra.json()).toMatchObject({ landValue: '61875.00', acquisitionFee: '1237.50', total: '63112.50' });
    expect(rb.json().total).toBe('63112.50');
    plotA = ra.json().plotId;
    expect(await balance(A.companyId, '1500')).toBe('63112.50');
    expect((await cash(A.token)).available).toBe('186887.50');
  });

  it('nursery planting on an owned empty plot (§6) with all validations', async () => {
    const plant = (body: { plotId: string; cultivarCode: string; systemCode: string; age: number }, token = A.token) => legacyNursery(built, pool, token, body, clock.now());
    expect((await plant({ plotId: plotA, cultivarCode: 'nocellara', systemCode: 'traditional', age: 11 })).statusCode).toBe(422);
    expect((await plant({ plotId: plotA, cultivarCode: 'coratina', systemCode: 'superintensive', age: 3 })).statusCode).toBe(422);
    expect((await plant({ plotId: plotA, cultivarCode: 'nocellara', systemCode: 'traditional', age: 3 }, B.token)).json().error.code).toBe('NOT_FOUND');
    const r = await plant({ plotId: plotA, cultivarCode: 'nocellara', systemCode: 'traditional', age: 3 });
    expect(r.statusCode).toBe(201);
    // v3.5.3: 5 ha × 150 = 750 piante × €8 × 1,15 = €6.900 + preparazione €10.000.
    expect(r.json()).toMatchObject({ trees: 750, treesCost: '6900.00', setupCost: '10000.00', total: '16900.00', cropThisSeason: false, firstCropSeason: 2 });
    nurseryOrchard = r.json().orchardId;
    const again = await plant({ plotId: plotA, cultivarCode: 'coratina', systemCode: 'traditional', age: 2 });
    expect(again.json().error.code).toBe('RESOURCE_BUSY');
    expect(await balance(A.companyId, '1510')).toBe('16900.00');
  });

  it('irrigation cannot be installed without water access; installs with water (§5, §6)', async () => {
    const dry = await legacyBareLand(built, pool, B.token, { templateId: await templateId('andalusia', 'low', 'none', 'steep'), hectares: 1 }, clock.now());
    const res = await post(B.token, `/api/v1/plots/${dry.json().plotId}/irrigation`);
    expect(res.statusCode).toBe(422);
    const ok = await post(A.token, `/api/v1/plots/${plotA}/irrigation`);
    expect(ok.json().cost).toBe('17500.00');
  });

  it('rooted orchard bought before flowering includes tree value and has a crop this season', async () => {
    const r = await legacyRootedOrchard(built, pool, A.token, {
      templateId: await templateId('sicilia', 'medium', 'medium', 'moderate'), hectares: 3, cultivarCode: 'nocellara', systemCode: 'traditional', age: 30,
    }, clock.now());
    expect(r.statusCode).toBe(201);
    // v3.5.3: terreno 3 × 7.500 × 0,95 = 21.375; piante 450 × 150 = 67.500; oneri 2% = 1.777,50.
    expect(r.json()).toMatchObject({ trees: 450, total: '90652.50', cropThisSeason: true });
    orchardA = r.json().orchardId;
    // Nessun doppio acquisto delle piante: 1500 terreno + 1510 piante = totale.
    const land = Number(await balance(A.companyId, '1500'));
    const trees = Number(await balance(A.companyId, '1510'));
    expect(land + trees).toBeCloseTo(63112.5 + 16900 + 17500 + 90652.5, 2);
    expect((await cash(A.token)).available).toBe('61835.00');
  });

  it('insufficient funds: rejected with INSUFFICIENT_FUNDS and no debit', async () => {
    const before = await cash(A.token);
    const r = await legacyRootedOrchard(built, pool, A.token, {
      templateId: await templateId('sicilia', 'high', 'high', 'flat'), hectares: 30, cultivarCode: 'coratina', systemCode: 'traditional', age: 80,
    }, clock.now());
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('INSUFFICIENT_FUNDS');
    expect(await cash(A.token)).toEqual(before);
  });

  it('pruning: quote, manual start, 20-minute ticks, cost charged once, cooldown (R §7)', async () => {
    const quote = (await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: orchardA, type: 'pruning', pruningType: 'ordinary' }, false)).json();
    expect(quote.blocking).toBeNull();
    // Manodopera × indice regionale Sicilia 100: €350/ha × 3 ha.
    expect(quote).toMatchObject({ unit: 'ha', quantity: 3, estimate: '1050.00', capacityPerHour: 0.5 });
    const start = await post(A.token, '/api/v1/farm/tasks', { orchardId: orchardA, type: 'pruning', pruningType: 'ordinary' });
    expect(start.statusCode).toBe(201);
    const opId = start.json().operationId;
    expect((await cash(A.token)).reserved).toBe('1050.00');

    const busy = await post(A.token, '/api/v1/farm/tasks', { orchardId: orchardA, type: 'mulching' });
    expect(busy.json().error.code).toBe('RESOURCE_BUSY');

    await advanceTo(0.02 + 40 / 1440); // +40 min: due tick, 25 min di lavoro effettivo dopo il setup
    const ticks = await many<{ processed_quantity: string }>(pool, 'SELECT processed_quantity FROM production_ticks WHERE operation_id = $1 ORDER BY interval_index', [opId]);
    expect(ticks.map((t) => Number(t.processed_quantity))).toEqual([0.041666, 0.166666]);

    await advanceTo(0.6); // ben oltre le 6 h + setup
    const op = await one<{ status: string; processed_quantity: string; cost_accrued: string }>(pool, 'SELECT status, processed_quantity, cost_accrued FROM operations WHERE id = $1', [opId]);
    expect(op).toMatchObject({ status: 'completed', processed_quantity: '3.000000', cost_accrued: '1050.00' });
    expect((await cash(A.token)).reserved).toBe('0.00');
    const pool1240 = await one<{ capitalized: string }>(pool, 'SELECT capitalized FROM crop_cost_pools WHERE orchard_id = $1 AND season_no = 1', [orchardA]);
    expect(pool1240.capitalized).toBe('1050.00');
    const o = await one<{ last_pruning_season: number }>(pool, 'SELECT last_pruning_season FROM orchards WHERE id = $1', [orchardA]);
    expect(o.last_pruning_season).toBe(1);
    const again = await post(A.token, '/api/v1/farm/tasks', { orchardId: orchardA, type: 'pruning', pruningType: 'light' });
    expect(again.json().error.code).toBe('PRUNING_COOLDOWN');
  });

  it('seasonal windows are enforced server-side (INVALID_SEASON)', async () => {
    await advanceTo(3.2); // giovedì
    // v3.0 §7: ogni concime ha la sua finestra; fuori finestra l'effetto è ridotto (avviso), non bloccato.
    const r = await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: orchardA, type: 'fertilization', productCode: 'organic' }, false);
    expect(r.json().blocking).toBeNull();
    expect(r.json().warnings.join(' ')).toContain('fuori dalla sua finestra');
    const harvestEarly = await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: orchardA, type: 'harvest' }, false);
    expect(harvestEarly.json().blocking.code).toBe('INVALID_SEASON');
  });

  let orchardB: string;
  it('mid-season purchase pays the standard care already done and fruits this season (owner decision)', async () => {
    const cash0 = Number(await balance(B.companyId, '1000'));
    const r = await legacyRootedOrchard(built, pool, B.token, {
      // v3.5.5: Arbequina non è più tradizionale (18 combinazioni); stessa prova con la Manzanilla tradizionale andalusa.
      templateId: await templateId('andalusia', 'medium', 'high', 'flat'), hectares: 1, cultivarCode: 'manzanilla', systemCode: 'traditional', age: 20,
    }, clock.now());
    expect(r.statusCode, r.body).toBe(201);
    const body = r.json();
    // Giovedì: concimazione (lun), trinciatura (mar), rameico (mar) già eseguiti; antimosca (gio 14:24) non ancora.
    // v3.0 §7: concime 1,5 kg × 150 × 0,80 + 70 = 250 (tariffa nazionale); trinciatura 86,50 (indice 90); rameico 0,012 × 150 × 22 + 65 = 104,60 → 441,10 €/ha.
    expect(body.careOps.map((o: { code: string }) => o.code)).toEqual(['fertilization', 'mulching', 'treatment']);
    expect(body.careCost).toBe('441.10');
    expect(body.cropThisSeason).toBe(true);
    expect(Number(body.total)).toBeCloseTo(Number(body.landAndTrees) + 441.1, 2);
    expect(cash0 - Number(await balance(B.companyId, '1000'))).toBeCloseTo(Number(body.total), 2);
    expect(await balance(B.companyId, '1240')).toBe('441.10'); // colture in corso, passeranno al raccolto
    orchardB = body.orchardId;
    const st = await one<{ crop_available: boolean; rain_mm: string; nutrition: string }>(pool,
      'SELECT crop_available, rain_mm, nutrition FROM crop_states WHERE orchard_id = $1 AND season_no = 1', [orchardB]);
    expect(st.crop_available).toBe(true);
    expect(Number(st.rain_mm)).toBeGreaterThan(0); // la pioggia già caduta nell'annata è contata
    expect(Number(st.nutrition)).toBeGreaterThan(40); // concimata dal sistema, non lasciata all'iniziale
  });

  it('water: requirement per hectare, rain counts, the player irrigates the gap and the forecast rises', async () => {
    const nurseryPlot = () => get(A.token, '/api/v1/plots').then((r) => r.json().plots.find((p: { orchard: { id: string } | null }) => p.orchard?.id === nurseryOrchard).orchard);
    const before = await nurseryPlot();
    expect(before.state.water.requirementM3PerHa).toBe(5500);
    expect(before.state.water.rainMm).toBeGreaterThan(0);
    expect(before.state.water.irrigationNeededM3PerHa).toBeGreaterThan(0);
    // Pioggia caduta + attesa + fabbisogno mancante = fabbisogno.
    expect(before.state.water.rainMm + before.state.water.expectedRainMm + before.state.water.irrigationNeededMm).toBeCloseTo(550, 3);

    const quote = (await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: nurseryOrchard, type: 'irrigation' }, false)).json();
    expect(quote.blocking).toBeNull();
    const gap = before.state.water.irrigationNeededM3PerHa;
    const m3 = Math.ceil(gap / 50) * 50;
    // Costo: acqua €0,15/m³ + manodopera e mezzi per ettaro, su 5 ha.
    expect(quote.estimate).toBe(((m3 * 0.15 + 10 + 15) * 5).toFixed(2));
    const over = (await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: nurseryOrchard, type: 'irrigation', m3PerHa: m3 + 1000 }, false)).json();
    expect(over.warnings.join(' ')).toMatch(/eccesso non aumenta la resa/);
    const rooted = (await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: orchardA, type: 'irrigation' }, false)).json();
    expect(rooted.blocking.message).toMatch(/impianto irriguo/);

    const start = await post(A.token, '/api/v1/farm/tasks', { orchardId: nurseryOrchard, type: 'irrigation' });
    expect(start.statusCode, start.body).toBe(201);
    await advanceTo(3.2 + 4 / 24); // 5 ha a 2 ha/h: completata in 2,5 h + setup, poi aggiornamento orario
    const after = await nurseryPlot();
    expect(after.state.water.irrigationMm).toBeCloseTo(m3 / 10, 3);
    expect(after.state.water.ratio).toBe(1);
    expect(after.state.water.irrigationNeededM3PerHa).toBe(0);
    expect(after.state.factors.water).toBe(1);
    expect(after.state.factors.water).toBeGreaterThan(before.state.factors.water); // nessun frutto quest'annata, ma la gestione migliora
  });

  it('agricultural engine produced a real forecast and official quotes exist, identical for every player', async () => {
    const plots = (await get(A.token, '/api/v1/plots')).json().plots;
    const rooted = plots.find((p: { orchard: { id: string } | null }) => p.orchard?.id === orchardA).orchard;
    expect(rooted.state.potentialKg).toBe(21000);
    expect(rooted.state.expectedKg).toBeGreaterThan(5000);
    expect(rooted.state.forecastLowKg).toBeLessThan(rooted.state.expectedKg);
    const nursery = plots.find((p: { orchard: { id: string } | null }) => p.orchard?.id === nurseryOrchard).orchard;
    // 3 anni tradizionale = 5% del potenziale; messa a dimora nell'annata → nessun frutto (decisione del proprietario).
    expect(nursery.state.potentialKg).toBe(Math.round(5 * 7000 * 0.05));
    expect(nursery.state.cropAvailable).toBe(false);
    expect(nursery.state.expectedKg).toBe(0);
    const hq = (await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: nurseryOrchard, type: 'harvest' }, false)).json();
    expect(hq.blocking.code).toMatch(/INVALID_SEASON|NO_STOCK/);
    const pa = (await get(A.token, '/api/v1/market/official/prices')).json().quotes;
    const pb = (await get(B.token, '/api/v1/market/official/prices')).json().quotes;
    expect(pa.map((q: { categoryCode: string }) => q.categoryCode)).toEqual(['table', 'oil']); // v3.5.1 §6.5: due categorie
    expect(pa).toEqual(pb);
    // A inizio annata la previsione evita il prezzo al tetto 2,50× (§23).
    for (const q of pa) expect(Number(q.price)).toBeLessThan(Number(q.basePrice) * 2.0);
  });

  let harvestOp: string;
  it('harvest: output available every 20 minutes, classified once by calibre, counted once in world production', async () => {
    await advanceTo(4 + 1 / 1440); // venerdì 00:01, finestra mensa aperta
    const q = (await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: orchardA, type: 'harvest', method: 'mechanical', destination: 'table' }, false)).json();
    expect(q.blocking).toBeNull();
    // Scenario «cassoni pieni»: capacità del buffer fissata a 4.500 kg (dal catalogo 2.4.0 sarebbero 2.000 kg/ha × 3 ha).
    await pool.query(`UPDATE storage_locations SET capacity = 4500 WHERE plot_id = (SELECT plot_id FROM orchards WHERE id = $1) AND type = 'field_buffer'`, [orchardA]);
    const start = await post(A.token, '/api/v1/farm/tasks', { orchardId: orchardA, type: 'harvest', method: 'mechanical', destination: 'table', quantity: 6000 });
    expect(start.statusCode, start.body).toBe(201);
    harvestOp = start.json().operationId;

    await advanceTo(4 + 21 / 1440); // primo tick: 5 min di lavoro dopo 15 min di setup a 7.500 kg/h = 625 kg
    const lots = (await get(A.token, '/api/v1/inventory')).json().lots;
    const total = lots.reduce((s: number, l: { quantityKg: string }) => s + Number(l.quantityKg), 0);
    expect(total).toBeCloseTo(625, 2); // somma di quantità per lotto mostrate a 3 decimali
    expect(lots.every((l: { categoryCode: string }) => l.categoryCode !== 'oil')).toBe(true);
    const prod = await one<{ kg: string }>(pool, `SELECT sum(harvested_kg)::text AS kg FROM global_crop_production WHERE company_id = $1`, [A.companyId]);
    expect(Number(prod.kg)).toBeCloseTo(625, 3);
    const harvested = await one<{ harvested_kg: string }>(pool, 'SELECT harvested_kg FROM crop_states WHERE orchard_id = $1 AND season_no = 1', [orchardA]);
    expect(Number(harvested.harvested_kg)).toBeCloseTo(625, 3);
    // Il valore del lotto include il costo di raccolta e la quota dei costi colturali capitalizzati.
    const value = lots.reduce((s: number, l: { bookValue: string }) => s + Number(l.bookValue), 0);
    expect(value).toBeGreaterThan(625 * 0.08);
  });

  it('worker retry of the same tick creates no duplicate output or debit', async () => {
    const ev = await one<ScheduledEventRow>(pool,
      `SELECT * FROM scheduled_events WHERE type = 'OPERATION_OUTPUT_TICK' AND payload->>'operationId' = $1 AND status = 'completed' ORDER BY execute_at LIMIT 1`, [harvestOp]);
    const before = await one<{ processed_quantity: string; cost_accrued: string }>(pool, 'SELECT processed_quantity, cost_accrued FROM operations WHERE id = $1', [harvestOp]);
    await withTx(pool, (tx) => executeOutputTick(tx, ev, new Date(ev.execute_at)));
    const after = await one<{ processed_quantity: string; cost_accrued: string }>(pool, 'SELECT processed_quantity, cost_accrued FROM operations WHERE id = $1', [harvestOp]);
    expect(after).toEqual(before);
  });

  it('full field buffer blocks the harvest without consuming crop; resume after selling', async () => {
    await advanceTo(4 + 4 / 24); // 7.500 kg/h: i 4.500 kg di cassoni si riempiono in ~36 min dopo il setup
    const op = await one<{ status: string; blocked_reason: string; processed_quantity: string }>(pool, 'SELECT status, blocked_reason, processed_quantity FROM operations WHERE id = $1', [harvestOp]);
    expect(op.status).toBe('blocked');
    expect(op.blocked_reason).toBe('NO_CAPACITY');
    expect(Number(op.processed_quantity)).toBeCloseTo(4500, 3);
    const harvested = await one<{ harvested_kg: string }>(pool, 'SELECT harvested_kg FROM crop_states WHERE orchard_id = $1 AND season_no = 1', [orchardA]);
    expect(Number(harvested.harvested_kg)).toBeCloseTo(4500, 3);
    await advanceTo(4 + 5 / 24);
    expect((await one<{ processed_quantity: string }>(pool, 'SELECT processed_quantity FROM operations WHERE id = $1', [harvestOp])).processed_quantity)
      .toBe(op.processed_quantity); // nessuna capacità accumulata durante il blocco
    const resume = await post(A.token, `/api/v1/operations/${harvestOp}/resume`);
    expect(resume.json().error.code).toBe('NO_CAPACITY');
  });

  it('crivellatura after harvest: the uncalibrated lot splits into calibre lots by the shares fixed at harvest', async () => {
    const lots0 = (await get(A.token, '/api/v1/inventory')).json().lots as Array<{ id: string; categoryCode: string | null; quantityKg: string; attributes: Record<string, unknown> }>;
    expect(lots0).toHaveLength(1);
    const raw = lots0[0]!;
    expect(raw.categoryCode).toBeNull();
    const shares = raw.attributes.calibreShares as Record<string, number>;
    expect(Object.values(shares).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    // v3.5.1 §6.1: nessuna quotazione per singolo calibro.
    const quotes = (await get(A.token, '/api/v1/market/official/prices')).json().quotes as Array<{ quoteId: string; categoryCode: string }>;
    const tq = quotes.find((q) => q.categoryCode === 'table')!;
    const rej = await post(A.token, '/api/v1/market/official/trades', { side: 'sell', lotId: raw.id, quantityKg: 10, categoryCode: 'colossal', quoteId: tq.quoteId });
    expect(rej.json().error.code).toBe('VALIDATION_ERROR');
    // Crivellatura contoterzi nei cassoni (catalogo v3.0): 10.000 kg/h, € 0,08/kg.
    const quote = (await post(A.token, '/api/v1/processes/quote', { process: 'calibration', lotIds: [raw.id] }, false)).json();
    expect(quote).toMatchObject({ byContractor: true, quantity: 4500, estimate: '360.00' });
    const start = await post(A.token, '/api/v1/processes', { process: 'calibration', lotIds: [raw.id] });
    expect(start.statusCode, start.body).toBe(201);
    await advanceTo(4 + 7.5 / 24);
    const lots = (await get(A.token, '/api/v1/inventory')).json().lots as Array<{ categoryCode: string | null; quantityKg: string; bookValue: string; quality: number; attributes: Record<string, unknown> }>;
    expect(lots.every((l) => l.categoryCode)).toBe(true);
    const total = lots.reduce((s, l) => s + Number(l.quantityKg), 0);
    expect(total).toBeCloseTo(4500, 2); // T06: massa conservata, nessun nuovo raccolto
    // v3.5.1 §7: Superior e Small confluiscono in un lotto fresco da olio con la qualità olearia.
    const undersize = Object.entries(shares).filter(([c]) => !TABLE_ELIGIBLE_CALIBRES.includes(c)).reduce((a, [, v]) => a + v, 0);
    for (const l of lots) {
      if (l.categoryCode === 'oil') {
        expect(Number(l.quantityKg) / 4500).toBeCloseTo(undersize, 3);
        expect(l.attributes.undersize).toBe(true);
      } else {
        expect(TABLE_ELIGIBLE_CALIBRES).toContain(l.categoryCode);
        expect(Number(l.quantityKg) / 4500).toBeCloseTo(shares[l.categoryCode!]!, 3);
      }
    }
  });

  it('official sale: server quote, eligibility, atomic inventory + ledger, stale quote rejected', async () => {
    const quotes = (await get(A.token, '/api/v1/market/official/prices')).json().quotes as Array<{ quoteId: string; categoryCode: string; price: string }>;
    const all = (await get(A.token, '/api/v1/inventory')).json().lots as Array<{ id: string; categoryCode: string; quantityKg: string; bookValue: string; quality: number }>;
    const lots = all.filter((l) => l.categoryCode !== 'oil').sort((a, b) => Number(b.quantityKg) - Number(a.quantityKg));
    const lot = lots[0]!;
    // Raccolta meccanica (scuotitore −25 sulla sola mensa): la qualità da mensa resta vicina alla soglia 50
    // secondo l'annata; sotto soglia la mensa è rifiutata e il lotto si vende come olive da olio.
    const cat = lot.quality >= 50 ? 'table' : 'oil';
    const quote = quotes.find((q) => q.categoryCode === cat)!;
    const tableQuote = quotes.find((q) => q.categoryCode === 'table')!;
    if (cat === 'oil') {
      const rej = await post(A.token, '/api/v1/market/official/trades', { side: 'sell', lotId: lot.id, quantityKg: 10, categoryCode: 'table', quoteId: tableQuote.quoteId });
      expect(rej.json().error.code).toBe('CONTRACT_INELIGIBLE');
    }
    // T05: il sottocrivello (Superior/Small) non si vende come mensa.
    const under = all.find((l) => l.categoryCode === 'oil')!;
    const bad = await post(A.token, '/api/v1/market/official/trades', { side: 'sell', lotId: under.id, quantityKg: 10, categoryCode: 'table', quoteId: tableQuote.quoteId });
    expect(bad.json().error.code).toBe('CONTRACT_INELIGIBLE');

    const cash0 = Number(await balance(A.companyId, '1000'));
    const kg = Math.floor(Number(lot.quantityKg));
    const sale = await post(A.token, '/api/v1/market/official/trades', { side: 'sell', lotId: lot.id, quantityKg: kg, categoryCode: cat, quoteId: quote.quoteId });
    expect(sale.statusCode).toBe(201);
    const s = sale.json();
    // T01 (v3.5.1 §6.1): prezzo = quotazione della categoria, nessun moltiplicatore di calibro o di qualità.
    expect(s.quotation).toBe(Number(quote.price).toFixed(2));
    expect(Number(s.price)).toBeCloseTo(Number(quote.price), 4);
    expect(s.gross).toBe((Math.round(kg * Number(s.price) * 100) / 100).toFixed(2));
    expect(s.transportFee).toBe((kg * 0.02).toFixed(2));
    expect(Number(await balance(A.companyId, '1000')) - cash0).toBeCloseTo(Number(s.gross) - Number(s.transportFee), 2);
    expect(await balance(A.companyId, '4000')).toBe(s.gross);
    expect(Number(await balance(A.companyId, '5000'))).toBeCloseTo(Number(s.cogs), 2);

    // Nuova quotazione dopo 3 h: la vecchia non è più accettata.
    await advanceTo(4 + 9.1 / 24); // le quotazioni si rinnovano ogni 3 h (06:00 → 09:00)
    const stale = await post(A.token, '/api/v1/market/official/trades', { side: 'sell', lotId: lots[1]!.id, quantityKg: 1, categoryCode: cat, quoteId: quote.quoteId });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('QUOTE_EXPIRED');
    expect(stale.json().error.details.quoteId).toBeTruthy();
  });

  it('resume after freeing space: harvest continues from the resume instant', async () => {
    const r = await post(A.token, `/api/v1/operations/${harvestOp}/resume`);
    expect(r.statusCode).toBe(201);
    const processed0 = Number((await one<{ processed_quantity: string }>(pool, 'SELECT processed_quantity FROM operations WHERE id = $1', [harvestOp])).processed_quantity);
    await advanceTo(4 + 9.1 / 24 + 21 / 1440); // primo tick dopo 20 min dalla ripresa (margine per l'aritmetica dei giorni)
    const processed1 = Number((await one<{ processed_quantity: string }>(pool, 'SELECT processed_quantity FROM operations WHERE id = $1', [harvestOp])).processed_quantity);
    expect(processed1 - processed0).toBeGreaterThan(0);
    expect(processed1 - processed0).toBeLessThanOrEqual(7500 / 3 + 0.001);
  });

  it('fresh olives deteriorate (v3.5.3: k 0,010/h × metodo): after ~18 h a manual table lot keeps decaying slowly and is sellable as oil', async () => {
    await advanceTo(4.8);
    const lots = (await get(A.token, '/api/v1/inventory')).json().lots as Array<{ id: string; categoryCode: string; quantityKg: string; quality: number; decayPerHour: string; attributes: Record<string, number> }>;
    const old = lots.find((l) => !!l.categoryCode && TABLE_ELIGIBLE_CALIBRES.includes(l.categoryCode) && Number(l.quantityKg) >= 10)!;
    expect(old).toBeTruthy();
    expect(Number(old.decayPerHour)).toBeCloseTo(0.010, 6); // raccolta manuale: moltiplicatore 1
    expect(old.quality).toBeLessThan(old.attributes.tableQuality!);
    const quotes = (await get(A.token, '/api/v1/market/official/prices')).json().quotes as Array<{ quoteId: string; categoryCode: string }>;
    const oil = quotes.find((q) => q.categoryCode === 'oil')!;
    const ok = await post(A.token, '/api/v1/market/official/trades', { side: 'sell', lotId: old.id, quantityKg: 10, categoryCode: 'oil', quoteId: oil.quoteId });
    expect(ok.statusCode, ok.body).toBe(201);
    await advanceTo(5.4);
  });

  it('the orchard bought on Thursday is harvestable on Saturday like every other (owner decision)', async () => {
    const q = (await post(B.token, '/api/v1/farm/tasks/quote', { orchardId: orchardB, type: 'harvest', method: 'manual' }, false)).json();
    expect(q.blocking).toBeNull();
    expect(q.maxQuantity).toBeGreaterThan(0);
    const plots = (await get(B.token, '/api/v1/plots')).json().plots;
    const o = plots.find((p: { orchard: { id: string } | null }) => p.orchard?.id === orchardB).orchard;
    expect(o.state.expectedKg).toBeGreaterThan(0);
    expect(o.state.water.requirementM3PerHa).toBe(5500);
  });

  it('buying from the official market: finite system stock, delivered to own buffer, after harvest start', async () => {
    const plots = (await get(B.token, '/api/v1/plots')).json().plots as Array<{ id: string }>;
    const quotes = (await get(B.token, '/api/v1/market/official/prices')).json().quotes as Array<{ quoteId: string; categoryCode: string; price: string }>;
    const oil = quotes.find((q) => q.categoryCode === 'oil')!;
    const r = await post(B.token, '/api/v1/market/official/trades', { side: 'buy', plotId: plots[0]!.id, quantityKg: 500, categoryCode: 'oil', quoteId: oil.quoteId });
    expect(r.statusCode).toBe(201);
    expect(r.json().total).toBe((Math.round(500 * Number(oil.price) * 100) / 100 + 10).toFixed(2));
    const tooMuch = await post(B.token, '/api/v1/market/official/trades', { side: 'buy', plotId: plots[0]!.id, quantityKg: 1e9, categoryCode: 'oil', quoteId: oil.quoteId });
    expect(['NO_STOCK', 'NO_CAPACITY']).toContain(tooMuch.json().error.code);
  });

  it('stopping an operation keeps accrued output and costs, releases the rest of the reservation', async () => {
    const harvest = await one<{ status: string }>(pool, 'SELECT status FROM operations WHERE id = $1', [harvestOp]);
    // La raccolta ripresa si è conclusa o si è fermata di nuovo a cassoni pieni; nessuna fase successiva parte da sola.
    expect(['completed', 'blocked']).toContain(harvest.status);
    if (harvest.status === 'blocked') expect((await post(A.token, `/api/v1/operations/${harvestOp}/stop`)).statusCode).toBe(201);
    const start = await post(A.token, '/api/v1/farm/tasks', { orchardId: nurseryOrchard, type: 'irrigation', m3PerHa: 500 });
    expect(start.statusCode, start.body).toBe(201);
    // Fabbisogno già coperto: l'avvio è consentito ma il preventivo avverte che l'eccesso non serve.
    expect(start.json().quote.warnings.join(' ')).toMatch(/non aumenta la resa/);
    const opId = start.json().operationId;
    await advanceTo(5.4 + 26 / 1440);
    const water0 = await one<{ irrigation_mm: string }>(pool, 'SELECT irrigation_mm FROM crop_states WHERE orchard_id = $1 AND season_no = 1', [nurseryOrchard]);
    const r = await post(A.token, `/api/v1/operations/${opId}/stop`);
    expect(r.statusCode).toBe(201);
    const op = await one<{ status: string; cost_accrued: string; processed_quantity: string; cost_estimate: string }>(pool,
      'SELECT status, cost_accrued, processed_quantity, cost_estimate FROM operations WHERE id = $1', [opId]);
    expect(op.status).toBe('cancelled');
    expect(Number(op.processed_quantity)).toBeGreaterThan(0);
    expect(Number(op.cost_accrued)).toBeGreaterThan(0);
    expect(Number(op.cost_accrued)).toBeLessThan(Number(op.cost_estimate));
    expect((await cash(A.token)).reserved).toBe('0.00');
    expect(Number(water0.irrigation_mm)).toBeGreaterThan(0);
    const again = await post(A.token, `/api/v1/operations/${opId}/stop`);
    expect(again.json().error.code).toBe('RESOURCE_BUSY');
  });

  it('season close: unharvested crop lost, capitalized costs written off, reserves and ages roll over', async () => {
    await advanceTo(7 + 0.02);
    const closed = await one<{ closed: boolean; lost_kg: string; crop_load_kg: string; harvested_kg: string }>(pool,
      'SELECT closed, lost_kg, crop_load_kg, harvested_kg FROM crop_states WHERE orchard_id = $1 AND season_no = 1', [orchardA]);
    expect(closed.closed).toBe(true);
    expect(Number(closed.lost_kg)).toBeCloseTo(Number(closed.crop_load_kg) - Number(closed.harvested_kg), 3);
    const pool1 = await one<{ capitalized: string; transferred: string; written_off: string }>(pool, 'SELECT * FROM crop_cost_pools WHERE orchard_id = $1 AND season_no = 1', [orchardA]);
    expect(Number(pool1.transferred) + Number(pool1.written_off)).toBeCloseTo(Number(pool1.capitalized), 2);
    expect(await balance(A.companyId, '1240')).toBe('0.00');
    const s2 = await maybeOne<{ energy_reserves: string }>(pool, 'SELECT energy_reserves FROM crop_states WHERE orchard_id = $1 AND season_no = 2', [orchardA]);
    expect(s2).not.toBeNull();
    const plots = (await get(A.token, '/api/v1/plots')).json().plots;
    expect(plots.find((p: { orchard: { id: string } | null }) => p.orchard?.id === orchardA).orchard.age).toBe(31);
    // Cooldown: annata 2 ancora vietata, annata 3 consentita.
    const q2 = (await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: orchardA, type: 'pruning' }, false)).json();
    expect(q2.blocking.code).toBe('PRUNING_COOLDOWN');
    await advanceTo(14 + 0.02);
    const r3 = await post(A.token, '/api/v1/farm/tasks/quote', { orchardId: orchardA, type: 'pruning' }, false);
    expect(r3.json().blocking, r3.body).toBeNull();
  }, 120_000); // una settimana simulata di NPC, commesse e mercato (catalogo v3.0: più specifiche e segmenti)

  it('invariants: every company reconciles, no negative stock, mass conserved between harvest and movements', async () => {
    for (const c of [A.companyId, B.companyId]) {
      const r = await reconcile(pool, c);
      expect(r, c).toMatchObject({ ok: true, balanceSheetOk: true, unbalancedEntries: 0, projectionMismatches: [] });
    }
    const neg = await many(pool, 'SELECT 1 FROM inventory_lots WHERE quantity < 0 OR reserved_quantity > quantity');
    expect(neg).toEqual([]);
    const mass = await one<{ lots: string; moves: string }>(pool,
      `SELECT (SELECT coalesce(sum(quantity),0) FROM inventory_lots)::text AS lots,
              (SELECT coalesce(sum(quantity),0) FROM stock_movements)::text AS moves`);
    expect(Number(mass.lots)).toBeCloseTo(Number(mass.moves), 4);
    const harvestMoves = await one<{ kg: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS kg FROM stock_movements WHERE movement_type = 'harvest'`);
    const prod = await one<{ kg: string }>(pool, 'SELECT coalesce(sum(harvested_kg),0)::text AS kg FROM global_crop_production');
    expect(Number(harvestMoves.kg)).toBeCloseTo(Number(prod.kg), 4);
    const dead = await many(pool, `SELECT 1 FROM scheduled_events WHERE status = 'dead'`);
    expect(dead).toEqual([]);
  });
});
