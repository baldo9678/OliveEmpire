import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, plotDop, reconcile, recordRevenue, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * Catalogo v3.0 — amministrazione progressiva (§6), costi strutturali (§5) e certificazione DOP.
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let n = 0;
let P: { token: string; companyId: string };
let plotId: string;

const t = (days: number) => new Date(epoch.getTime() + days * DAY);
async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(P.token, method === 'GET' ? {} : { 'idempotency-key': `v3-${++n}-key` }), payload: payload as object });
const bal = async (code: string) =>
  Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [P.companyId, code])).balance);

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false }));
  clock = testClock(t(0.02));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Catalogo');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'co-catalogo-01' }),
    payload: { name: 'Azienda Catalogo', regionCode: 'sicilia' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { token: p.token, companyId: c.json().id };
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('amministrazione progressiva (v3.0 §6)', () => {
  it('accrues A(R_new) − A(R_prev) at each external sale, continuous at the thresholds', async () => {
    const at = clock.now();
    // 3 vendite: 90k (sotto soglia), 160k (attraversa 100k e 250k), 750k (fino a 1M).
    const d1 = await withTx(pool, (tx) => recordRevenue(tx, { companyId: P.companyId, worldId, amount: '90000', at, eventId: 'rev-1' }));
    const d2 = await withTx(pool, (tx) => recordRevenue(tx, { companyId: P.companyId, worldId, amount: '160000', at, eventId: 'rev-2' }));
    const d3 = await withTx(pool, (tx) => recordRevenue(tx, { companyId: P.companyId, worldId, amount: '750000', at, eventId: 'rev-3' }));
    expect(d1.toFixed(2)).toBe('0.00');
    expect(d2.toFixed(2)).toBe('1500.00'); // 150k × 1% (100k→250k)
    expect(d3.toFixed(2)).toBe('20000.00'); // 250k × 2% + 500k × 3%
    expect(await bal('5150')).toBe(21500); // = A(1M), esempio del catalogo
    expect(await bal('2300')).toBe(21500); // maturati, da pagare a fine annata
    // Idempotente sulla stessa vendita.
    expect((await withTx(pool, (tx) => recordRevenue(tx, { companyId: P.companyId, worldId, amount: '750000', at, eventId: 'rev-3' }))).toFixed(2)).toBe('0.00');
    const row = await one<{ revenue: string; admin_cost: string }>(pool, 'SELECT revenue, admin_cost FROM company_season_revenue WHERE company_id = $1 AND season_no = 1', [P.companyId]);
    expect(row).toEqual({ revenue: '1000000.00', admin_cost: '21500.00' });
  });
});

describe('certificazione DOP (catalogo v3.0)', () => {
  it('only plots with a cultivar of the regional disciplinare; facilities are not DOP-certified', async () => {
    const tpl = await one<{ id: string }>(pool, `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id
      WHERE r.code = 'sicilia' AND p.fertility = 'medium' AND p.water_access = 'medium' AND p.slope = 'moderate'`);
    const o = await call('POST', '/api/v1/orchards/purchase', { templateId: tpl.id, hectares: 2, cultivarCode: 'nocellara', systemCode: 'traditional', age: 30 });
    expect(o.statusCode, o.body).toBe(201);
    plotId = (await one<{ plot_id: string }>(pool, 'SELECT plot_id FROM orchards WHERE id = $1', [o.json().orchardId])).plot_id;
    const q = await call('POST', '/api/v1/certifications/quote', { scope: 'plot', targetId: plotId, scheme: 'dop' });
    expect(q.json()).toMatchObject({ scheme: 'dop', application: '1800.00', maintenance: '600.00', conversionSeasons: 1 });
    const cash = await bal('1000');
    const r = await call('POST', '/api/v1/certifications', { scope: 'plot', targetId: plotId, scheme: 'dop' });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().certifiedFromSeason).toBe(2);
    expect(await bal('1000')).toBeCloseTo(cash - 1800, 2);
    // BIO e DOP sono indipendenti sullo stesso appezzamento.
    expect((await call('POST', '/api/v1/certifications', { scope: 'plot', targetId: plotId, scheme: 'bio' })).statusCode).toBe(201);
    expect((await call('POST', '/api/v1/certifications', { scope: 'plot', targetId: plotId, scheme: 'dop' })).statusCode).toBe(409);
    expect(await withTx(pool, (tx) => plotDop(tx, plotId, 'nocellara'))).toBe(false); // ancora in conversione
  });
});

describe('chiusura d\'annata: costi strutturali (v3.0 §5) e regolazione dei servizi maturati', () => {
  it('charges land 25 €/ha once, settles 2300 with cash, resets the admin counter; DOP becomes active with the new season', async () => {
    const ha = Number((await one<{ ha: string }>(pool, 'SELECT sum(area_ha)::text AS ha FROM land_plots WHERE company_id = $1', [P.companyId])).ha);
    await advanceTo(t(7.05));
    const st = await many<{ amount: string }>(pool, `SELECT l.debit AS amount FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE e.company_id = $1 AND e.posting_key = 'structural' AND a.code = '5550'`, [P.companyId]);
    expect(st).toHaveLength(1);
    expect(Number(st[0]!.amount)).toBeCloseTo(ha * 25, 2);
    expect(await bal('2300')).toBe(0); // amministrazione + strutturali pagati alla chiusura
    // Nuova annata: contatore del fatturato da zero (la prima vendita sotto 100k non costa nulla).
    const d = await withTx(pool, (tx) => recordRevenue(tx, { companyId: P.companyId, worldId, amount: '50000', at: clock.now(), eventId: 'rev-s2' }));
    expect(d.toFixed(2)).toBe('0.00');
    expect(await withTx(pool, (tx) => plotDop(tx, plotId, 'nocellara'))).toBe(true);
    expect(await withTx(pool, (tx) => plotDop(tx, plotId, 'manzanilla'))).toBe(false); // fuori disciplinare siciliano
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });
});
