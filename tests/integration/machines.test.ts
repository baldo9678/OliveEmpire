import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import {
  assertUsable, assetSelect, drainDue, many, one, reconcile, type AssetRow, seasonHandlers, simulationHandlers, wearMachines, withTx, type Pool,
} from '@olive/database';
import { rollBreakdown, type VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/** Catalogo v3.0 §5 / manuale v1.2 §8 — installazione, manutenzione, usura e guasti delle macchine. */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let n = 0;
let P: { token: string; companyId: string };
let facilityId: string; let assetId: string;

async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(P.token, method === 'GET' ? {} : { 'idempotency-key': `mach-${++n}-key` }), payload: payload as object });
const bal = async (code: string) =>
  Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [P.companyId, code])).balance);
const machine = async () => (await call('GET', '/api/v1/facilities')).json().facilities[0].machines[0];

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Macchine');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'co-macchine-01' }),
    payload: { name: 'Officina Macchine', regionCode: 'sicilia' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { token: p.token, companyId: c.json().id };
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('installazione (catalogo v3.0 §5)', () => {
  it('costs 5% for a simple machine, capitalized; the machine works only after the installation hours', async () => {
    const f = await call('POST', '/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'agri_shed', coveredM2: 60, storageM2: 0 });
    expect(f.statusCode, f.body).toBe(201);
    facilityId = f.json().facilityId;
    const cash = await bal('1000');
    const r = await call('POST', `/api/v1/facilities/${facilityId}/machines`, { machineCode: 'calibrator', size: 'M' });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ price: '20000.00', installationCost: '1000.00', cost: '21000.00', installationHours: 1.67 });
    assetId = r.json().assetId;
    expect(await bal('1000')).toBeCloseTo(cash - 21000, 2);
    expect(await bal('1530')).toBe(21000);
    expect(await machine()).toMatchObject({ state: 'installing', condition: 100 });
    // In installazione non si fa manutenzione.
    expect((await call('POST', `/api/v1/machines/${assetId}/maintenance`, { code: 'light' })).json().error.code).toBe('RESOURCE_BUSY');
    await advanceTo(new Date(clock.now().getTime() + 1.7 * HOUR));
    expect(await machine()).toMatchObject({ state: 'ready', availableAt: null });
  });
});

describe('manutenzione (v2.1: leggera 1%/+10 … rigenerazione 20%)', () => {
  it('restores condition up to the structural limit, is paid at once and stops the machine for its hours', async () => {
    await pool.query('UPDATE company_assets SET condition = 50 WHERE id = $1', [assetId]);
    const o = (await call('GET', `/api/v1/machines/${assetId}/maintenance`)).json();
    expect(o).toMatchObject({ condition: 50, ageSeasons: 0, structuralLimit: 100 });
    expect(o.options.map((x: { code: string; cost: string; conditionAfter: number }) => [x.code, x.cost, x.conditionAfter])).toEqual([
      ['light', '200.00', 60], ['ordinary', '600.00', 80], ['extraordinary', '1600.00', 100], ['regeneration', '4000.00', 100],
    ]);
    const cash = await bal('1000');
    const r = await call('POST', `/api/v1/machines/${assetId}/maintenance`, { code: 'ordinary' });
    expect(r.statusCode, r.body).toBe(201);
    expect(await bal('1000')).toBeCloseTo(cash - 600, 2);
    expect(await bal('5500')).toBe(600);
    expect(await machine()).toMatchObject({ state: 'maintenance', condition: 80 });
    expect((await call('POST', `/api/v1/machines/${assetId}/maintenance`, { code: 'light' })).json().error.code).toBe('RESOURCE_BUSY');
    await advanceTo(new Date(clock.now().getTime() + 3 * HOUR + 60_000));
    expect(await machine()).toMatchObject({ state: 'ready', condition: 80, capacityFactor: 0.92 });
  });
});

describe('usura e guasti (manuale v1.2 §8, RNG persistente)', () => {
  it('a breakdown stops the machine, accrues the repair as a service, is recorded once and resumes the operation', async () => {
    const at = clock.now();
    // Chiave persistente che produce un guasto con stato 30% e 2 ore di lavoro (stesso esito su ogni worker).
    let k = 0;
    while (!rollBreakdown(`probe-${k}:${assetId}`, 30, 0, 2)) k++;
    const expected = rollBreakdown(`probe-${k}:${assetId}`, 30, 0, 2)!;
    await pool.query('UPDATE company_assets SET condition = 30 WHERE id = $1', [assetId]);
    const op = await one<{ id: string }>(pool,
      `INSERT INTO operations(world_id, company_id, type, season_no, unit, authorized_quantity, capacity_per_hour, setup_seconds, unit_cost, cost_estimate,
         status, blocked_reason, anchor_at, work_from, started_at, expected_end_at, facility_id, machine_id)
       VALUES ($1,$2,'calibration',1,'kg',1000,1000,0,0,0,'blocked','MACHINE_BREAKDOWN',$3,$3,$3,$4,$5,$6) RETURNING id`,
      [worldId, P.companyId, at, new Date(at.getTime() + HOUR), facilityId, assetId]);
    const b = await withTx(pool, (tx) => wearMachines(tx, { assetIds: [assetId], operationId: op.id, hours: 2, at, tickKey: `probe-${k}`, failures: true }));
    expect(b).not.toBeNull();
    const cond = 30 - 0.25 * 2 - expected.conditionLoss;
    const m = await machine();
    expect(m.state).toBe('broken');
    expect(m.condition).toBeCloseTo(Math.max(0, cond), 2);
    expect(await bal('2300')).toBeCloseTo(Number(b!.cost), 2); // riparazione da pagare a fine annata
    expect(Number(b!.cost)).toBeCloseTo(20000 * expected.costPct, 1);
    // Retry della stessa chiave: nessun secondo guasto.
    expect(await withTx(pool, (tx) => wearMachines(tx, { assetIds: [assetId], operationId: op.id, hours: 2, at, tickKey: `probe-${k}`, failures: true }))).toBeNull();
    expect(await many(pool, `SELECT 1 FROM machine_events WHERE asset_id = $1 AND kind = 'breakdown'`, [assetId])).toHaveLength(1);
    await advanceTo(new Date(b!.until.getTime() + 60_000));
    expect((await machine()).state).toBe('ready');
    const after = await one<{ status: string }>(pool, 'SELECT status FROM operations WHERE id = $1', [op.id]);
    expect(after.status).toBe('running');
    await pool.query(`UPDATE operations SET status = 'cancelled', ended_at = $2 WHERE id = $1`, [op.id, clock.now()]);
  });

  it('below 20% the machine is stopped until maintained; maintenance brings it back', async () => {
    await pool.query('UPDATE company_assets SET condition = 15 WHERE id = $1', [assetId]);
    const a = await one<AssetRow>(pool, `${assetSelect} WHERE id = $1`, [assetId]);
    expect(() => assertUsable(a, clock.now(), 'Calibratrice')).toThrow(/sotto il 20%/);
    const o = (await call('GET', `/api/v1/machines/${assetId}/maintenance`)).json();
    expect(o.options.find((x: { code: string }) => x.code === 'light').conditionAfter).toBe(25);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });
});
