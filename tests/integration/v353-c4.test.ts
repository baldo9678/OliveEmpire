import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * v3.5.3 consolidato C4 (confermato da v3.5.5 §6.6) sul database — blend di oli dei propri silos (§3, A08/A09), vendita di una
 * macchina con ritiro NPC e rivendita come usato che conserva seriale, C, W e storico (§9, A31).
 */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let P: { token: string; companyId: string }; let n = 0;
let facilityId: string;
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(P.token, method === 'GET' ? {} : { 'idempotency-key': `c4-${++n}-key` }), payload: payload as object });
async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const after = (ms: number) => advanceTo(new Date(clock.now().getTime() + ms));
const facility = async () => (await call('GET', '/api/v1/facilities')).json().facilities.find((f: { id: string }) => f.id === facilityId);

/** Olio sfuso di prova in un silos (registrazione bilanciata su rimanenze/capitale). */
async function oilLot(siloId: string, litres: number, q: number, cultivar: string, season: number, valuePerL: number, key: string, extra: Record<string, unknown> = {}) {
  return withTx(pool, async (tx) => {
    const v = (litres * valuePerL).toFixed(2);
    const l = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
        last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes, output_key)
      VALUES ($1,$2,$3,'oil_bulk',NULL,'l',$4,$5,$6,$7,0,$7,$8,$9,$10,$11) RETURNING id`,
    [worldId, P.companyId, siloId, litres, v, q, clock.now(), cultivar, season,
      JSON.stringify({ oilClass: 'evo', cultivars: [cultivar], ...extra }), `silo:${siloId}:test-${key}`]);
    await postEntry(tx, { companyId: P.companyId, eventId: `c4-${key}`, postingKey: 'x', effectiveAt: clock.now(), description: 'Test: olio di prova',
      lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    return l.id;
  });
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Blend');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'c4-company-0001' }),
    payload: { name: 'Oleificio Blend', regionCode: 'sicilia' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { token: p.token, companyId: c.json().id };
  await withTx(pool, (tx) => postEntry(tx, { companyId: P.companyId, eventId: 'c4-capital', postingKey: 'capital', effectiveAt: clock.now(), description: 'Capitale di prova',
    lines: [{ accountCode: '1000', debit: '300000.00' }, { accountCode: '3000', credit: '300000.00' }] }));
  const f = await call('POST', '/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 300, storageM2: 40 });
  expect(f.statusCode, f.body).toBe(201);
  facilityId = f.json().facilityId;
  for (let k = 0; k < 3; k++) {
    const s = await call('POST', `/api/v1/facilities/${facilityId}/machines`, { machineCode: 'oil_silo', size: 'S' });
    expect(s.statusCode, s.body).toBe(201);
  }
  const b = await call('POST', `/api/v1/facilities/${facilityId}/machines`, { machineCode: 'calibrator', size: 'M' });
  expect(b.statusCode, b.body).toBe(201);
  await after(2 * DAY);
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.3 consolidato C4 — blend', () => {
  let silos: Array<{ id: string }>; let a: string; let b: string;
  it('A08: Q and composition are volume-weighted, cost is the sum of the values, no bonus; preview changes nothing', async () => {
    silos = (await facility()).silos;
    expect(silos.length).toBe(3);
    a = await oilLot(silos[0]!.id, 600, 90, 'nocellara', 1, 6, 'a');
    b = await oilLot(silos[1]!.id, 400, 80, 'biancolilla', 2, 5, 'b');
    const body = { lots: [{ lotId: a }, { lotId: b }], destinationSiloId: silos[2]!.id };
    const pv = await call('POST', '/api/v1/blends/preview', body);
    expect(pv.statusCode, pv.body).toBe(200);
    expect(pv.json()).toMatchObject({ litres: 1000, quality: 86, cost: '5600.00', lotId: null });
    expect(pv.json().composition).toEqual({ nocellara: 0.6, biancolilla: 0.4 });
    expect((await many(pool, `SELECT 1 FROM inventory_lots WHERE location_id = $1`, [silos[2]!.id]))).toHaveLength(0);
    const r = await call('POST', '/api/v1/blends', body);
    expect(r.statusCode, r.body).toBe(201);
    const lot = await one<{ quantity: string; book_value: string; quality_score: string; attributes: Record<string, unknown>; harvest_season: number }>(pool,
      'SELECT quantity, book_value, quality_score, attributes, harvest_season FROM inventory_lots WHERE id = $1', [r.json().lotId]);
    expect(Number(lot.quantity)).toBe(1000);
    expect(Number(lot.book_value)).toBeCloseTo(5600, 2);
    expect(Number(lot.quality_score)).toBeCloseTo(86, 4); // ≤ miglior input, nessun bonus né perdita
    expect(lot.attributes).toMatchObject({ blend: true, monovarietal: false, composition: { nocellara: 0.6, biancolilla: 0.4 }, vintages: { 1: 0.6, 2: 0.4 } });
    expect(lot.harvest_season).toBe(1);
    const parents = await many<{ parent_lot_id: string }>(pool, 'SELECT parent_lot_id FROM lot_lineage WHERE child_lot_id = $1', [r.json().lotId]);
    expect(parents.map((x) => x.parent_lot_id).sort()).toEqual([a, b].sort());
    const src = await many<{ status: string }>(pool, 'SELECT status FROM inventory_lots WHERE id = ANY($1::uuid[])', [[a, b]]);
    expect(src.every((x) => x.status === 'depleted')).toBe(true);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });

  it('A09: only oils of the same class; destination must be empty or hold only whole blend inputs', async () => {
    const x = await oilLot(silos[0]!.id, 100, 70, 'nocellara', 1, 4, 'x', { oilClass: 'virgin' });
    const y = await oilLot(silos[1]!.id, 100, 90, 'nocellara', 1, 6, 'y');
    const mixed = await call('POST', '/api/v1/blends/preview', { lots: [{ lotId: x }, { lotId: y }], destinationSiloId: silos[0]!.id });
    expect(mixed.json().error.code).toBe('CONTRACT_INELIGIBLE');
    const busy = await call('POST', '/api/v1/blends/preview', { lots: [{ lotId: y }, { lotId: (await one<{ id: string }>(pool,
      `SELECT id FROM inventory_lots WHERE location_id = $1 AND status = 'available'`, [silos[2]!.id])).id, litres: 10 }], destinationSiloId: silos[2]!.id });
    expect(busy.json().error.code).toBe('RESOURCE_BUSY');
  });
});

describe('v3.5.3 consolidato C4 — vendita e usato', () => {
  it('A31: NPC buys at 80% of the used value, gain/loss on book value; the offer keeps serial, C, W and history', async () => {
    const m = (await facility()).machines.find((x: { code: string }) => x.code === 'calibrator');
    await pool.query('UPDATE company_assets SET condition = 70, w_share = 0.2, work_hours = 2000 WHERE id = $1', [m.id]);
    const q = (await call('GET', `/api/v1/machines/${m.id}/sale-quote`)).json();
    expect(Number(q.resale)).toBeGreaterThan(Number(q.offer));
    expect(Number(q.offer)).toBeCloseTo(Number(q.resale) * 0.8, 1);
    const cash0 = Number((await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [P.companyId])).balance);
    const s = await call('POST', `/api/v1/machines/${m.id}/sell`, {});
    expect(s.statusCode, s.body).toBe(201);
    expect(s.json().serial).toBe(q.serial);
    const cash1 = Number((await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [P.companyId])).balance);
    expect(cash1 - cash0).toBeCloseTo(Number(q.offer), 2);
    expect((await facility()).machines.some((x: { id: string }) => x.id === m.id)).toBe(false);
    const offers = (await call('GET', '/api/v1/used-machines')).json().offers as Array<Record<string, unknown> & { id: string }>;
    const o = offers.find((x) => x.serial === q.serial)!;
    expect(o).toMatchObject({ code: 'calibrator', condition: 70, wShare: 0.2, workHours: 2000 });
    // Ricomprare dal rivenditore costa il valore pieno: vendere e ricomprare non genera profitto.
    const buy = await call('POST', `/api/v1/used-machines/${o.id}/buy`, { facilityId });
    expect(buy.statusCode, buy.body).toBe(201);
    const back = await one<{ serial: string; condition: string; w_share: string; work_hours: string }>(pool,
      `SELECT serial, condition, w_share, work_hours FROM company_assets WHERE company_id = $1 AND asset_code = 'calibrator' AND status <> 'removed'`, [P.companyId]);
    expect(back).toMatchObject({ serial: q.serial });
    expect(Number(back.condition)).toBe(70);
    expect(Number(back.w_share)).toBeCloseTo(0.2, 6);
    expect(Number(back.work_hours)).toBe(2000);
    const cash2 = Number((await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [P.companyId])).balance);
    expect(cash2).toBeLessThan(cash0); // il giro vendi-ricompra costa sempre qualcosa
    expect((await call('GET', '/api/v1/used-machines')).json().offers.some((x: { serial: string }) => x.serial === q.serial)).toBe(false);
    await after(HOUR);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });
});
