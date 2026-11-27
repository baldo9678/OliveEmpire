import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, reconcile, seasonHandlers, simulationHandlers, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * Milestone 5 parte 2 — mezzi agricoli propri (catalogo v3.0 «Farm Asset», manuale v1.2 §8).
 * Uliveto della dotazione iniziale (10 ha in Sicilia).
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date;
let n = 0;
let A: { token: string; companyId: string };
let orchardId: string;

async function advanceTo(days: number) {
  const target = new Date(epoch.getTime() + days * DAY);
  clock.set(target);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: target, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(A.token, method === 'GET' ? {} : { 'idempotency-key': `fe-${++n}-key` }), payload: payload as object });
const bal = async (code: string) => Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [A.companyId, code])).balance);
const quote = async (body: Record<string, unknown>) => (await call('POST', '/api/v1/farm/tasks/quote', { orchardId, ...body })).json();
const equipment = async () => (await call('GET', '/api/v1/farm/equipment')).json().equipment as Array<{ id: string; code: string; condition: number; workHours: number; busy: unknown }>;

beforeAll(async () => {
  ({ pool, epoch } = await freshDatabase(undefined, { starterKit: true }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Agricoltore');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'fe-company-1' }),
    payload: { name: 'Mezzi Propri Srl', regionCode: 'sicilia' } });
  expect(c.statusCode, c.body).toBe(201);
  A = { token: p.token, companyId: c.json().id };
  orchardId = (await call('GET', '/api/v1/plots')).json().plots[0].orchard.id;
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('mezzi agricoli propri', () => {
  it('own mode needs the implement and, for trailed tools, a tractor; equipment works on every orchard of the company', async () => {
    const none = await quote({ type: 'mulching', mode: 'own' });
    expect(none.blocking.message).toContain('trincia');
    expect(none.params.own).toMatchObject({ possible: false });
    const b = await call('POST', '/api/v1/farm/equipment', { code: 'mulcher', regionCode: 'sicilia' });
    expect(b.statusCode, b.body).toBe(201);
    expect((await quote({ type: 'mulching', mode: 'own' })).blocking.message).toContain('trattore');
    // Decisione del proprietario: i mezzi si usano su tutti gli uliveti, anche se ricoverati in un'altra regione.
    expect((await call('POST', '/api/v1/farm/equipment', { code: 'tractor_used', regionCode: 'andalusia' })).statusCode).toBe(201);
    expect((await quote({ type: 'mulching', mode: 'own' })).params.equipment).toMatchObject({ tractor: 'Trattore usato' });
    expect((await call('POST', '/api/v1/farm/equipment', { code: 'tractor_compact', regionCode: 'sicilia' })).statusCode).toBe(201);
    expect(await bal('1530')).toBe(5000 + 15000 + 35000);
    const usedTractor = (await equipment()).find((e) => e.code === 'tractor_used')!;
    expect(usedTractor.condition).toBe(75); // trattore usato: stato iniziale 75% (I)
  });

  it('with own equipment the machinery share is replaced by the fuel only; capacity is the implement’s', async () => {
    const contractor = await quote({ type: 'mulching' });
    const own = await quote({ type: 'mulching', mode: 'own' });
    expect(own.blocking).toBeNull();
    expect(own.capacityPerHour).toBe(2); // trincia 2 ha/h
    expect(own.params.equipment).toMatchObject({ implement: 'Trincia', tractor: 'Trattore compatto' });
    // Decisione del proprietario: al posto dei €50/ha di mezzi, solo il gasolio del trattore compatto: 7 l/h × €1,10 ÷ 2 ha/h = €3,85/ha.
    expect(Number(own.breakdown.machinery)).toBeCloseTo(10 * 3.85, 2);
    expect(Number(contractor.estimate) - Number(own.estimate)).toBeCloseTo(10 * (50 - 3.85), 2);
  });

  it('one tractor pulls one implement at a time; wear follows the hours worked', async () => {
    const r = await call('POST', '/api/v1/farm/tasks', { orchardId, type: 'mulching', mode: 'own' });
    expect(r.statusCode, r.body).toBe(201);
    expect((await call('POST', '/api/v1/farm/equipment', { code: 'atomizer', regionCode: 'sicilia' })).statusCode).toBe(201);
    // Il trattore compatto è al lavoro con la trincia: l'atomizzatore prende l'altro trattore libero (quello usato).
    const busy = await quote({ type: 'treatment', treatmentCode: 'copper', mode: 'own' });
    expect(busy.params.equipment).toMatchObject({ implement: 'Atomizzatore', tractor: 'Trattore usato' });
    await advanceTo(0.02 + 6 / 24);
    const op = await one<{ status: string }>(pool, 'SELECT status FROM operations WHERE id = $1', [r.json().operationId]);
    expect(op.status).toBe('completed');
    const eq = await equipment();
    const mulcher = eq.find((e) => e.code === 'mulcher')!;
    const tractor = eq.find((e) => e.code === 'tractor_compact')!;
    // 10 ha a 2 ha/h = 5 ore di lavoro; v3.5.3 §9: impianti agricoli 5 punti per annata a uso normale (60 h) → 5/60 per ora.
    expect(mulcher.workHours).toBeCloseTo(5, 3);
    expect(mulcher.condition).toBeCloseTo(100 - 5 * 5 / 60, 1);
    expect(tractor.condition).toBeCloseTo(100 - tractor.workHours * 5 / 60, 1);
    expect(mulcher.busy).toBeNull();
  });

  it('fertilization with the own spreader uses the «mezzi propri» rate; below 20% the tool is stopped', async () => {
    expect((await call('POST', '/api/v1/farm/equipment', { code: 'spreader', regionCode: 'sicilia' })).statusCode).toBe(201);
    const q = await quote({ type: 'fertilization', productCode: 'mineral', mode: 'own' });
    expect(q.blocking).toBeNull();
    expect(q.capacityPerHour).toBe(4);
    // Manodopera della concimazione (manuale §8: €35/ha × indice salari della Sicilia) + gasolio 7 × 1,10 ÷ 4 ha/h.
    const contractorLaborHa = Number((await quote({ type: 'mulching' })).breakdown.labor) / 10 / 35; // indice salari
    expect(Number(q.breakdown.labor)).toBeCloseTo(35 * contractorLaborHa * 10, 1);
    const lph = q.params.equipment.tractor === 'Trattore compatto' ? 7 : 9; // il trattore libero con lo stato migliore
    expect(Number(q.breakdown.machinery)).toBeCloseTo(10 * lph * 1.1 / 4, 2);
    const spreader = (await equipment()).find((e) => e.code === 'spreader')!;
    await pool.query('UPDATE company_assets SET condition = 15 WHERE id = $1', [spreader.id]);
    expect((await quote({ type: 'fertilization', productCode: 'mineral', mode: 'own' })).blocking.message).toContain('20%');
    // v3.5.3 §9: un solo ripristino a C 100, costo proporzionale ai punti mancanti (2% del nuovo per 5 punti).
    const m = await call('POST', `/api/v1/machines/${spreader.id}/maintenance`, { code: 'restore' });
    expect(m.statusCode, m.body).toBe(201);
    expect(m.json().conditionAfter).toBe(100);
    expect(Number(m.json().cost)).toBeCloseTo(4000 * 0.02 * 85 / 5, 2);
  });

  it('harvest with an own beater (no tractor needed); depreciation on the catalogue life; ledger reconciles', async () => {
    expect((await call('POST', '/api/v1/farm/equipment', { code: 'beater', regionCode: 'sicilia' })).statusCode).toBe(201);
    await advanceTo(5.05);
    const q = await quote({ type: 'harvest', method: 'assisted', mode: 'own', destination: 'oil', quantity: 2000 });
    expect(q.blocking).toBeNull();
    expect(q.capacityPerHour).toBe(1050);
    expect(q.params.equipment).toMatchObject({ implement: 'Abbacchiatore', tractor: null });
    const contractor = await quote({ type: 'harvest', method: 'assisted', destination: 'oil', quantity: 2000 });
    // Mezzi del contoterzista €0,04/kg → gasolio dell'abbacchiatore 1 l/h × €1,10 ÷ 1.050 kg/h.
    // Il contoterzista aggiunge il costo fisso di un abbacchiatore (squadra standard da 1, decisione del 27/11/2026).
    expect(Number(contractor.estimate) - Number(q.estimate)).toBeCloseTo(2000 * (0.04 - 1.1 / 1050) + 45, 1);
    // Squadra di 3 abbacchiatori: 3.150 kg/h, tre costi fissi.
    const team = await quote({ type: 'harvest', method: 'assisted', destination: 'oil', quantity: 2000, crewSize: 3 });
    expect(team.capacityPerHour).toBe(3150);
    expect(Number(team.estimate) - Number(contractor.estimate)).toBeCloseTo(90, 1);
    expect(team.durationSeconds).toBeLessThan(contractor.durationSeconds);
    const r = await call('POST', '/api/v1/farm/tasks', { orchardId, type: 'harvest', method: 'assisted', mode: 'own', destination: 'oil', quantity: 2000 });
    expect(r.statusCode, r.body).toBe(201);
    await advanceTo(5.05 + 3 / 24);
    const op = await one<{ status: string; machine_id: string }>(pool, 'SELECT status, machine_id FROM operations WHERE id = $1', [r.json().operationId]);
    expect(op.status).toBe('completed');
    expect((await equipment()).find((e) => e.code === 'beater')!.workHours).toBeGreaterThan(1.8);
    await advanceTo(7.01); // chiusura d'annata: ammortamento dei mezzi sulla vita del catalogo
    const dep = await many<{ amount: string; asset_ref: string }>(pool, `SELECT d.amount, d.asset_ref FROM depreciation_entries d
      JOIN company_assets a ON a.id::text = d.asset_ref::text WHERE a.company_id = $1 AND a.asset_code = 'tractor_compact'`, [A.companyId]);
    expect(Number(dep[0]!.amount)).toBeCloseTo(35000 / 20, 2);
    expect((await reconcile(pool, A.companyId)).ok).toBe(true);
  });
});
