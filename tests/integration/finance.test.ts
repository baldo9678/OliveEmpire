import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { drainDue, many, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let n = 0;
interface Player { token: string; companyId: string }
let A: Player; let B: Player; let C: Player;
const t = (d: number) => new Date(epoch.getTime() + d * DAY);
async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const call = (p: Player, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(p.token, method === 'GET' ? {} : { 'idempotency-key': `fin-${++n}-key` }), payload: payload as object });
const bal = async (p: Player, code: string) => Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [p.companyId, code])).balance);
async function newPlayer(name: string, region = 'sicilia'): Promise<Player> {
  const p = await registerAndLogin(built.app, name);
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': `co-${name}-0001` }), payload: { name, regionCode: region } });
  return { token: p.token, companyId: c.json().id };
}
/** Scrittura di prova bilanciata (ricavi o costi esterni) per costruire scenari d'imposta. */
async function testPosting(p: Player, key: string, at: Date, lines: Array<{ accountCode: string; debit?: string; credit?: string }>) {
  await withTx(pool, (tx) => postEntry(tx, { companyId: p.companyId, eventId: `test:${key}`, postingKey: 'test', effectiveAt: at, description: `Test ${key}`, lines }));
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false }));
  clock = testClock(t(0.02));
  built = await testApp(pool, clock);
  A = await newPlayer('Utile Alfa');
  B = await newPlayer('Perdita Beta');
  C = await newPlayer('Crisi Gamma');
  for (const p of [A, C]) {
    const f = await call(p, 'POST', '/api/v1/facilities', { regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 100, storageM2: 20 });
    expect(f.statusCode, f.body).toBe(201);
    expect((await call(p, 'POST', `/api/v1/facilities/${f.json().facilityId}/machines`, { machineCode: 'micro_mill' })).statusCode).toBe(201);
  }
  await advanceTo(t(1));
  await testPosting(A, 'sale-a', t(1), [{ accountCode: '1000', debit: '50000.00' }, { accountCode: '4100', credit: '50000.00' }]);
  await testPosting(B, 'cost-b', t(1), [{ accountCode: '5100', debit: '8000.00' }, { accountCode: '1000', credit: '8000.00' }]);
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('M5 — chiusura d’annata e imposte al 20% (§17)', () => {
  it('season close: straight-line depreciation, 20% tax on profit, loss carried forward, P&L closed to retained earnings', async () => {
    await advanceTo(t(7));
    const ca = await one<{ revenue: string; depreciation: string; pretax: string; tax_rate: string; tax: string; net_income: string }>(pool,
      'SELECT * FROM season_closings WHERE company_id = $1 AND season_no = 1', [A.companyId]);
    // Fabbricato €45.000 / 30 annate = €1.500; microfrantoio €40.000 + installazione 10% (v3.0 §5) = €44.000 / 12 = €3.666,67.
    expect(Number(ca.depreciation)).toBeCloseTo(1500 + 3666.67, 2);
    expect(Number(ca.revenue)).toBe(50000);
    expect(ca.tax_rate).toBe('0.200000');
    expect(Number(ca.tax)).toBeCloseTo(Number(ca.pretax) * 0.2, 2);
    expect(Number(ca.net_income)).toBeCloseTo(Number(ca.pretax) - Number(ca.tax), 2);
    expect(await bal(A, '1590')).toBeCloseTo(5166.67, 2);
    expect(await bal(A, '2200')).toBeCloseTo(Number(ca.tax), 2);
    // I conti economici sono chiusi a utili portati a nuovo.
    for (const code of ['4100', '5600', '5800']) expect(await bal(A, code)).toBe(0);
    expect(await bal(A, '3100')).toBeCloseTo(Number(ca.net_income), 2);
    const cb = await one<{ pretax: string; tax: string }>(pool, 'SELECT pretax, tax FROM season_closings WHERE company_id = $1 AND season_no = 1', [B.companyId]);
    expect(Number(cb.pretax)).toBe(-8000);
    expect(Number(cb.tax)).toBe(0);
    expect(await one(pool, 'SELECT amount, remaining, expiry_season FROM tax_loss_carryforwards WHERE company_id = $1', [B.companyId]))
      .toMatchObject({ amount: '8000.00', remaining: '8000.00', expiry_season: 6 });
    // Report immutabile.
    await expect(pool.query('UPDATE season_closings SET tax = 0 WHERE company_id = $1', [A.companyId])).rejects.toThrow();
    for (const p of [A, B, C]) expect((await reconcile(pool, p.companyId)).ok).toBe(true);
  });

  it('statements keep cumulative P&L visible after closing and the balance sheet still balances', async () => {
    const s = (await call(A, 'GET', '/api/v1/finance/statements')).json();
    expect(Number(s.income.total.revenue)).toBe(50000);
    expect(Number(s.income.season.revenue)).toBe(0); // nuova annata
    expect(s.balanceSheet.balanced).toBe(true);
  });

  it('tax is paid automatically within 24 h of the new season', async () => {
    const tax = await bal(A, '2200');
    const cash = await bal(A, '1000');
    await advanceTo(t(8.01));
    expect(await bal(A, '2200')).toBe(0);
    expect(await bal(A, '1000')).toBeCloseTo(cash - tax, 2);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM companies WHERE id = $1', [A.companyId])).status).toBe('operating');
  });

  it('season 2: the carried-forward loss offsets profit before any tax', async () => {
    await testPosting(B, 'sale-b2', t(9), [{ accountCode: '1000', debit: '5000.00' }, { accountCode: '4100', credit: '5000.00' }]);
    await advanceTo(t(14));
    const cb = await one<{ pretax: string; loss_used: string; tax: string }>(pool, 'SELECT pretax, loss_used, tax FROM season_closings WHERE company_id = $1 AND season_no = 2', [B.companyId]);
    expect(cb).toMatchObject({ pretax: '5000.00', loss_used: '5000.00', tax: '0.00' });
    expect((await one<{ remaining: string }>(pool, 'SELECT remaining FROM tax_loss_carryforwards WHERE company_id = $1 AND origin_season = 1', [B.companyId])).remaining).toBe('3000.00');
  });

  it('macro rolls once per season with the Taylor rule: base rate within ±1 pp and in bounds', async () => {
    const m = await many<{ season_no: number; base_rate: string; source: string }>(pool, 'SELECT season_no, base_rate, source FROM macro_states WHERE world_id = $1 ORDER BY season_no', [worldId]);
    expect(m.map((x) => x.season_no)).toEqual([1, 2, 3]);
    expect(m[1]!.source).toBe('taylor:1.5.0');
    for (let i = 1; i < m.length; i++) {
      expect(Math.abs(Number(m[i]!.base_rate) - Number(m[i - 1]!.base_rate))).toBeLessThanOrEqual(0.01 + 1e-9);
      expect(Number(m[i]!.base_rate)).toBeGreaterThanOrEqual(0.005);
    }
  });
});

describe('M5 — credito, rating e crisi (§17)', () => {
  let loanId: string;
  it('loan quote: rating, base + spread, French installment, collateral limit; over-limit refused', async () => {
    const q = (await call(A, 'POST', '/api/v1/loans/quote', { product: 'industrial', amount: 30000, seasons: 5 })).json();
    expect(q.provisional).toBe(false);
    expect(q.blocking).toEqual([]);
    expect(Number(q.rate)).toBeCloseTo(Number(q.baseRate) + Number(q.spread), 6);
    expect(q.limit).toBe(Math.floor((45000 + 44000) * 0.8)); // macchinario a valore con l'installazione capitalizzata
    const big = await call(A, 'POST', '/api/v1/loans/apply', { product: 'industrial', amount: 90000, seasons: 5 });
    expect(big.json().error.code).toBe('CONTRACT_INELIGIBLE');
    const r = await call(A, 'POST', '/api/v1/loans/apply', { product: 'industrial', amount: 30000, seasons: 5 });
    expect(r.statusCode, r.body).toBe(201);
    loanId = r.json().loanId;
    expect(await bal(A, '2100')).toBe(30000);
  });

  it('installment one season later: interest at the variable rate of that season, principal by annuity', async () => {
    const cash = await bal(A, '1000');
    const issued = clock.now().getTime();
    await advanceTo(new Date(issued + 7 * DAY + 1000));
    const i = await one<{ principal_due: string; interest_due: string; rate: string; status: string }>(pool, 'SELECT * FROM loan_installments WHERE loan_id = $1 AND n = 1', [loanId]);
    expect(i.status).toBe('paid');
    expect(Number(i.interest_due)).toBeCloseTo(30000 * Number(i.rate), 2);
    expect(await bal(A, '2100')).toBeCloseTo(30000 - Number(i.principal_due), 2);
    expect(await bal(A, '1000')).toBeLessThan(cash);
    const o = (await call(A, 'GET', '/api/v1/finance/overview')).json();
    expect(o.loans[0]).toMatchObject({ installmentsLeft: 4 });
    expect(o.taxRate).toBe('0.2000');
  });

  it('missed installment → distress; restructuring suspends payments; paying again restores operations', async () => {
    const q = await call(C, 'POST', '/api/v1/loans/apply', { product: 'industrial', amount: 20000, seasons: 4 });
    expect(q.statusCode, q.body).toBe(201);
    const id = q.json().loanId;
    // La cassa di C viene spesa altrove (costo esterno di prova): alla scadenza non c'è liquidità.
    const cash = await bal(C, '1000');
    await testPosting(C, 'drain', clock.now(), [{ accountCode: '5900', debit: (cash - 100).toFixed(2) }, { accountCode: '1000', credit: (cash - 100).toFixed(2) }]);
    const issued = clock.now().getTime();
    await advanceTo(new Date(issued + 7 * DAY + 1000));
    expect((await one<{ status: string }>(pool, 'SELECT status FROM loan_installments WHERE loan_id = $1 AND n = 1', [id])).status).toBe('missed');
    expect((await one<{ status: string }>(pool, 'SELECT status FROM companies WHERE id = $1', [C.companyId])).status).toBe('distress');
    // Credito ordinario bloccato in crisi.
    expect((await call(C, 'POST', '/api/v1/loans/apply', { product: 'industrial', amount: 1000, seasons: 2 })).json().error.code).toBe('CONTRACT_INELIGIBLE');
    const rs = await call(C, 'POST', '/api/v1/finance/restructure');
    expect(rs.statusCode, rs.body).toBe(201);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM companies WHERE id = $1', [C.companyId])).status).toBe('restructuring');
    const loan = await one<{ status: string; installments_left: number; outstanding: string }>(pool, 'SELECT status, installments_left, outstanding FROM loans WHERE id = $1', [id]);
    expect(loan).toMatchObject({ status: 'restructured', installments_left: 6, outstanding: '20000.00' }); // nessun debito cancellato
    // Durante la sospensione nessuna rata; dopo, con nuova cassa (aumento di capitale), si paga e si torna operativi.
    await advanceTo(new Date(clock.now().getTime() + 2 * DAY));
    expect(await many(pool, `SELECT 1 FROM loan_installments WHERE loan_id = $1 AND status = 'missed'`, [id])).toEqual([]);
    await testPosting(C, 'capital', clock.now(), [{ accountCode: '1000', debit: '30000.00' }, { accountCode: '3000', credit: '30000.00' }]);
    await advanceTo(new Date(issued + 7 * DAY + 1000 + 7 * DAY + 2000));
    const paid = await many(pool, `SELECT 1 FROM loan_installments WHERE loan_id = $1 AND status = 'paid'`, [id]);
    expect(paid.length).toBeGreaterThanOrEqual(1);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM companies WHERE id = $1', [C.companyId])).status).toMatch(/operating|observation/);
  });

  it('invariants after several seasons: every company reconciles, no dead events', async () => {
    const companies = await many<{ id: string }>(pool, 'SELECT id FROM companies');
    for (const c of companies) expect((await reconcile(pool, c.id)).ok, c.id).toBe(true);
    expect(await many(pool, `SELECT 1 FROM scheduled_events WHERE status = 'dead'`)).toEqual([]);
    const closings = await one<{ n: number }>(pool, 'SELECT count(*)::int AS n FROM season_closings WHERE season_no = 1');
    expect(closings.n).toBe(companies.length);
  });
});
