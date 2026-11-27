import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { accountBalances, awardAchievements, drainDue, financialStatements, many, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * v3.5.3 M4 — coda di molitura per tutti (A07 due linee e tre lotti, A33 avvio offline del successivo, utente Base)
 * e traguardi una tantum separati dai ricavi operativi (A32).
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let A: { token: string; companyId: string }; let facilityId: string; let warehouseId: string;
let n = 0;
const post = (url: string, payload: unknown = {}) =>
  built.app.inject({ method: 'POST', url, headers: auth(A.token, { 'idempotency-key': `v353m4-${++n}` }), payload: payload as object });
const get = (url: string) => built.app.inject({ method: 'GET', url, headers: auth(A.token) });
async function advanceTo(days: number) {
  const target = new Date(epoch.getTime() + days * DAY);
  clock.set(target);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: target, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
async function freshLot(kg: number, q: number) {
  return withTx(pool, async (tx) => {
    const l = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
        last_quality_at, decay_per_hour, attributes, produced_at, cultivar_code, harvest_season) VALUES ($1,$2,$3,'olive_fresh','oil','kg',$4,$5,$6,$7,0.010,$8,$7,'nocellara',1) RETURNING id`,
      [worldId, A.companyId, warehouseId, kg, kg.toFixed(2), q, clock.now(), JSON.stringify({ method: 'manual', oilQuality: q, tableQuality: q, expectedOilYield: 0.16 })]);
    const eventId = `m4-lot:${l.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`,
      [worldId, A.companyId, eventId, l.id, kg, kg.toFixed(2), q, clock.now()]);
    await postEntry(tx, { companyId: A.companyId, eventId, postingKey: 'purchase', effectiveAt: clock.now(), description: 'Olive di prova',
      lines: [{ accountCode: '1200', debit: kg.toFixed(2) }, { accountCode: '1000', credit: kg.toFixed(2) }] });
    return l.id;
  });
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase());
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Frantoiano');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'm4-company' }), payload: { name: 'Frantoio in coda', regionCode: 'sicilia' } });
  A = { token: p.token, companyId: c.json().id };
  const f = await post('/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 250, storageM2: 40 });
  expect(f.statusCode, f.body).toBe(201);
  facilityId = f.json().facilityId;
  for (const code of ['micro_mill', 'micro_mill', 'oil_silo', 'oil_silo', 'oil_silo']) {
    const r = await post(`/api/v1/facilities/${facilityId}/machines`, { machineCode: code });
    expect(r.statusCode, `${code}: ${r.body}`).toBe(201);
  }
  await advanceTo(2.1); // stabilimento e macchine pronti
  const fac = (await get('/api/v1/facilities')).json().facilities.find((x: { id: string }) => x.id === facilityId);
  warehouseId = fac.warehouse.id;
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.3 M4 — coda di molitura e traguardi', () => {
  it('A07: due linee e tre lotti → due molisce in parallelo, il terzo resta in coda; nessun lotto prenotato due volte', async () => {
    const lots = [await freshLot(1000, 90), await freshLot(1000, 88), await freshLot(1000, 86)];
    const r = await post(`/api/v1/facilities/${facilityId}/milling-queue`, { lotIds: lots });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().started).toBe(2);
    const q = (await get('/api/v1/milling-queue')).json().queue as Array<{ lotId: string; status: string }>;
    expect(q.filter((x) => x.status === 'started').map((x) => x.lotId).sort()).toEqual([lots[0], lots[1]].sort());
    expect(q.find((x) => x.lotId === lots[2])!.status).toBe('queued');
    const running = await many<{ machine_id: string }>(pool, `SELECT machine_id FROM operations WHERE company_id = $1 AND type = 'milling' AND status = 'running'`, [A.companyId]);
    expect(new Set(running.map((x) => x.machine_id)).size).toBe(2);
    const again = await post(`/api/v1/facilities/${facilityId}/milling-queue`, { lotIds: [lots[2]] });
    expect(again.json().error.code).toBe('RESOURCE_BUSY'); // già in coda
  });

  it('A33: a linea libera il lotto in coda parte da solo (nessun login, utente Base, nessun ordine implicito)', async () => {
    const before = await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM operations WHERE company_id = $1 AND type = 'milling'`, [A.companyId]);
    await advanceTo(2.1 + 3 / 24); // le prime due moliture finiscono (1.000 kg a 1.250 kg/h)
    const q = (await get('/api/v1/milling-queue')).json().queue as Array<{ status: string }>;
    expect(q.filter((x) => x.status === 'queued')).toHaveLength(0);
    const after = await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM operations WHERE company_id = $1 AND type = 'milling'`, [A.companyId]);
    expect(after.n).toBe(before.n + 1); // solo il lotto autorizzato, niente altro
    const premium = await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM subscriptions WHERE user_id IN (SELECT user_id FROM company_members WHERE company_id = $1)`, [A.companyId]);
    expect(premium.n).toBe(0);
    expect((await reconcile(pool, A.companyId)).ok).toBe(true);
  });

  it('A32: premio raggiunto e job ripetuto → un solo pagamento, fuori dai ricavi operativi', async () => {
    await pool.query(`INSERT INTO company_season_revenue(company_id, season_no, revenue, admin_cost) VALUES ($1, 1, 600000, 0) ON CONFLICT (company_id, season_no) DO UPDATE SET revenue = 600000`, [A.companyId]);
    const at = clock.now();
    const first = await withTx(pool, (tx) => awardAchievements(tx, worldId, at));
    const second = await withTx(pool, (tx) => awardAchievements(tx, worldId, at));
    expect(second).toBe(0);
    expect(first).toBeGreaterThanOrEqual(2);
    const prize = Number((await accountBalances(pool, A.companyId)).find((a) => a.code === '4900')!.balance);
    expect(Math.abs(prize)).toBeGreaterThanOrEqual(2500 + 7500);
    const st = await financialStatements(pool, A.companyId, at);
    expect(Number(st.income.season.otherIncome)).toBeGreaterThanOrEqual(10000);
    expect(st.income.season.revenues.map((r: { code: string }) => r.code)).not.toContain('4900');
    const list = (await get('/api/v1/achievements')).json().achievements as Array<{ achievement: string; threshold: number }>;
    expect(list.filter((x) => x.achievement === 'revenue').map((x) => x.threshold)).toEqual([100000, 500000]);
    expect((await reconcile(pool, A.companyId)).ok).toBe(true);
  });
});
