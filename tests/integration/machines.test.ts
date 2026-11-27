import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import {
  assertUsable, assetSelect, drainDue, many, one, reconcile, type AssetRow, seasonHandlers, simulationHandlers, wearMachines, withTx, type Pool,
} from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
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
    expect((await call('POST', `/api/v1/machines/${assetId}/maintenance`, { code: 'restore' })).json().error.code).toBe('RESOURCE_BUSY');
    await advanceTo(new Date(clock.now().getTime() + 1.7 * HOUR));
    expect(await machine()).toMatchObject({ state: 'ready', availableAt: null });
  });
});

describe('manutenzione (v3.5.3 §9 / v3.5.5 §6.6: un solo ripristino a C 100)', () => {
  it('restore costs the missing points at the category rate, is paid at once and stops the machine for its hours', async () => {
    await pool.query('UPDATE company_assets SET condition = 50 WHERE id = $1', [assetId]);
    const o = (await call('GET', `/api/v1/machines/${assetId}/maintenance`)).json();
    expect(o).toMatchObject({ condition: 50, ageSeasons: 0, structuralLimit: 100, category: 'table' });
    // Linea olive da mensa: 1,5% del nuovo per 4 punti → 20000 × 0,015 × 50 ÷ 4 = 3750.
    expect(o.options.map((x: { code: string; cost: string; conditionAfter: number }) => [x.code, x.cost, x.conditionAfter])).toEqual([
      ['restore', '3750.00', 100],
    ]);
    const cash = await bal('1000');
    const r = await call('POST', `/api/v1/machines/${assetId}/maintenance`, { code: 'restore' });
    expect(r.statusCode, r.body).toBe(201);
    expect(await bal('1000')).toBeCloseTo(cash - 3750, 2);
    expect(await bal('5500')).toBe(3750);
    expect(await machine()).toMatchObject({ state: 'maintenance', condition: 100 });
    expect((await call('POST', `/api/v1/machines/${assetId}/maintenance`, { code: 'restore' })).json().error.code).toBe('RESOURCE_BUSY');
    await advanceTo(new Date(clock.now().getTime() + 2 * HOUR + 60_000));
    expect(await machine()).toMatchObject({ state: 'ready', condition: 100, capacityFactor: 1 });
  });
});

describe('usura (v3.5.3 §9: niente guasti casuali, usura per ora di lavoro)', () => {
  it('work wears C by the category rate per hour and accrues W; no random breakdown is rolled', async () => {
    const at = clock.now();
    await pool.query('UPDATE company_assets SET condition = 30 WHERE id = $1', [assetId]);
    const before = await one<{ w_share: string }>(pool, 'SELECT w_share FROM company_assets WHERE id = $1', [assetId]);
    const b = await withTx(pool, (tx) => wearMachines(tx, { assetIds: [assetId], operationId: '00000000-0000-0000-0000-000000000000', hours: 2, at, tickKey: 'probe-1', failures: true }));
    expect(b).toBeNull();
    const m = await machine();
    expect(m.state).toBe('ready');
    expect(m.condition).toBeCloseTo(30 - 2 * 4 / 60, 2); // linea mensa: 4 punti per annata (60 h)
    const after = await one<{ w_share: string }>(pool, 'SELECT w_share FROM company_assets WHERE id = $1', [assetId]);
    expect(Number(after.w_share) - Number(before.w_share)).toBeCloseTo(2 / 10000, 6); // vita nominale 10.000 h
    expect(await many(pool, `SELECT 1 FROM machine_events WHERE asset_id = $1 AND kind = 'breakdown'`, [assetId])).toHaveLength(0);
  });

  it('below 20% the machine is stopped until restored; the restore brings it back to 100', async () => {
    await pool.query('UPDATE company_assets SET condition = 15 WHERE id = $1', [assetId]);
    const a = await one<AssetRow>(pool, `${assetSelect} WHERE id = $1`, [assetId]);
    expect(() => assertUsable(a, clock.now(), 'Calibratrice')).toThrow(/20%/);
    const o = (await call('GET', `/api/v1/machines/${assetId}/maintenance`)).json();
    expect(o.options[0]).toMatchObject({ code: 'restore', conditionAfter: 100 });
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });
});
