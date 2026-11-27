import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TABLE_ELIGIBLE_CALIBRES } from '@olive/balance';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, legacyConferFromGrowers, many, one, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * Conferimento dai produttori della zona (decisione del 26/11/2026), ritirato in v3.5.1 (§6.1, §12): nessuna nuova
 * consegna per calibro. I lotti già in conferimento restano legacy: si crivellano (pagati per calibro) o si restituiscono.
 * Le consegne legacy dei test sono create con la funzione interna, come i salvataggi preesistenti.
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let A: { token: string; companyId: string };
let n = 0; let facilityId: string; let calibrator: string;

async function advanceTo(days: number) {
  const target = new Date(epoch.getTime() + days * DAY);
  clock.set(target);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: target, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const post = (url: string, payload: unknown = {}, idem = true) =>
  built.app.inject({ method: 'POST', url, headers: auth(A.token, idem ? { 'idempotency-key': `grw-${++n}-key` } : {}), payload: payload as object });
const get = (url: string) => built.app.inject({ method: 'GET', url, headers: auth(A.token) });
const balance = async (code: string) => Number((await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = $2`, [A.companyId, code])).balance);
const reserved = async () => Number((await one<{ r: string }>(pool,
  `SELECT coalesce(sum(amount),0)::text AS r FROM cash_reservations WHERE company_id = $1 AND source_type = 'consignment' AND state = 'active'`, [A.companyId])).r);
interface Lot { id: string; productCode: string; categoryCode: string | null; quantityKg: string; bookValue: string; attributes: Record<string, unknown> }
const lots = async () => (await get('/api/v1/inventory')).json().lots as Lot[];
const legacyDelivery = (quantityKg: number) =>
  withTx(pool, (tx) => legacyConferFromGrowers(tx, { worldId, companyId: A.companyId, facilityId, quantityKg, at: clock.now() }));

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase());
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Trasformatore');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'grw-company-1' }),
    payload: { name: 'Conserviera Senza Campi', regionCode: 'sicilia' } });
  A = { token: p.token, companyId: c.json().id };
  const f = await post('/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'agri_shed', coveredM2: 80, storageM2: 30 });
  expect(f.statusCode, f.body).toBe(201);
  facilityId = f.json().facilityId;
  const m = await post(`/api/v1/facilities/${facilityId}/machines`, { machineCode: 'calibrator', size: 'M' });
  expect(m.statusCode, m.body).toBe(201);
  calibrator = m.json().assetId;
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('conferimento dai produttori della zona (legacy)', () => {
  it('v3.5.1: retired — the public offer is closed and new per-calibre deliveries are refused (410), even in the table window', async () => {
    await advanceTo(2);
    await expect(legacyDelivery(1000)).rejects.toMatchObject({ code: 'INVALID_SEASON' });
    await advanceTo(4.05);
    const o = (await get('/api/v1/growers/offer')).json();
    expect(o.open).toBe(false);
    expect(o.reason).toMatch(/Ritirato/);
    const r = await post('/api/v1/growers/deliveries', { facilityId, quantityKg: 1000 });
    expect(r.statusCode).toBe(410);
    expect(r.json().error.code).toBe('RULE_RETIRED');
    // Prezzi storici dell'offerta legacy: due categorie (v3.5.1 §6.1).
    expect(o.quality).toBe(85);
    expect(o.qualityFactor).toBeUndefined();
    expect(o.calibres.reduce((s: number, c: { share: number }) => s + c.share, 0)).toBeCloseTo(1, 9);
    const quotes = (await get('/api/v1/market/official/prices')).json().quotes as Array<{ categoryCode: string; price: string }>;
    const price = (code: string) => Number(quotes.find((q) => q.categoryCode === code)!.price);
    for (const c of o.calibres) expect(Number(c.price)).toBeCloseTo(price(TABLE_ELIGIBLE_CALIBRES.includes(c.code) ? 'table' : 'oil'), 4);
    expect(o.calibres.length).toBeGreaterThan(5); // tutte le pezzature
  });

  let consigned: Lot;
  it('growers deliver uncalibrated olives to the warehouse: nothing paid yet, cash reserved, not sellable or millable', async () => {
    const cash0 = await balance('1000');
    const d = await legacyDelivery(2000) as { lotId: string; estimate: string; shares: Record<string, number> }; const r = { json: () => d } as const;
    expect(await balance('1000')).toBe(cash0);
    expect(await reserved()).toBeCloseTo(Number(r.json().estimate) + 0.01 * Object.keys(r.json().shares).length, 2);
    consigned = (await lots()).find((l) => l.id === r.json().lotId)!;
    expect(consigned).toMatchObject({ productCode: 'olive_fresh', categoryCode: null });
    expect(Number(consigned.bookValue)).toBe(0);
    const quotes = (await get('/api/v1/market/official/prices')).json().quotes as Array<{ quoteId: string; categoryCode: string }>;
    const oil = quotes.find((q) => q.categoryCode === 'oil')!;
    const sale = await post('/api/v1/market/official/trades', { side: 'sell', lotId: consigned.id, quantityKg: 10, categoryCode: 'oil', quoteId: oil.quoteId });
    expect(sale.json().error.message).toMatch(/conferimento/);
  });

  it('own calibrator: each calibre lot is paid to the grower at the delivery price, reservation closed', async () => {
    const before1200 = await balance('1200');
    const start = await post('/api/v1/processes', { process: 'calibration', lotIds: [consigned.id], machineId: calibrator });
    expect(start.statusCode, start.body).toBe(201);
    await advanceTo(4.2);
    const calibre = (await lots()).filter((l) => l.categoryCode && l.productCode === 'olive_fresh');
    expect(calibre.reduce((s, l) => s + Number(l.quantityKg), 0)).toBeCloseTo(2000, 2);
    const prices = consigned.attributes.priceList as Record<string, string>;
    let paid = 0;
    for (const l of calibre) {
      expect(l.attributes.consignment).toBeUndefined();
      expect(l.attributes.origin).toBe('conferimento');
      // Il sottocrivello (lotto da olio) è pagato al prezzo olio fissato alla consegna.
      const code = l.categoryCode === 'oil' ? Object.keys(prices).find((c) => !TABLE_ELIGIBLE_CALIBRES.includes(c))! : l.categoryCode!;
      paid += Number(l.quantityKg) * Number(prices[code]);
    }
    const cost = (await one<{ cost_accrued: string }>(pool, `SELECT cost_accrued FROM operations WHERE id = $1`, [start.json().operationId])).cost_accrued;
    expect(await balance('1200') - before1200).toBeCloseTo(paid + Number(cost), 0);
    expect(await reserved()).toBe(0);
  });

  it('olives not wanted can be returned: no payment, reservation released', async () => {
    const cash0 = await balance('1000');
    const d = await legacyDelivery(500) as { lotId: string }; const r = { json: () => d } as const;
    expect(await reserved()).toBeGreaterThan(0);
    const back = await post(`/api/v1/growers/deliveries/${r.json().lotId}/return`);
    expect(back.statusCode, back.body).toBe(201);
    expect(await reserved()).toBe(0);
    expect(await balance('1000')).toBe(cash0);
    expect(await many(pool, `SELECT 1 FROM inventory_lots WHERE id = $1 AND status = 'available'`, [r.json().lotId])).toHaveLength(0);
    expect((await reconcile(pool, A.companyId)).ok).toBe(true);
  });
});
