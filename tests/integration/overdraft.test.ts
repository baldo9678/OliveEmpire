import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accountBalances, accrueOverdraftInterest, assertFunds, cashPosition, createInitialCompany, overdraftPosition, postEntry, reconcile, registerUser, withTx, type Pool,
} from '@olive/database';
import { freshDatabase, uniqueEmail } from './helpers';

/**
 * Decisione del proprietario (27/11/2026): fido proporzionale al fatturato, interessi settimanali pesanti
 * pagati solo sull'utilizzo (scoperto effettivo), maturati ogni ora.
 */
let pool: Pool; let worldId: string; let epoch: Date; let company: string;
const bal = async (code: string) => Number((await accountBalances(pool, company)).find((a) => a.code === code)!.balance);

beforeAll(async () => {
  ({ pool, worldId, epoch } = await freshDatabase());
  const now = new Date(epoch.getTime() + 3600_000);
  const u = await registerUser(pool, { email: uniqueEmail(), password: 'password-sicura-123', displayName: 'F', timezone: 'Europe/Rome' }, now);
  company = (await withTx(pool, (tx) => createInitialCompany(tx, { worldId, userId: u.id, name: 'Oleificio Fido', regionCode: 'sicilia', now }))).id;
});
afterAll(async () => pool.end());

describe('fido di cassa', () => {
  it('no revenue → no overdraft: spending is limited to own cash', async () => {
    const p = await cashPosition(pool, company);
    expect(p.overdraftLimit).toBe('0.00');
    await expect(withTx(pool, (tx) => assertFunds(tx, company, 250_000.01))).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
  });

  it('limit = 30% of the higher revenue (last closed or current season); cash may go below zero up to it', async () => {
    await pool.query(`INSERT INTO company_season_revenue(company_id, season_no, revenue, admin_cost) VALUES ($1, 1, 100000, 0)`, [company]);
    expect((await cashPosition(pool, company)).overdraftLimit).toBe('30000.00');
    await withTx(pool, (tx) => assertFunds(tx, company, 279_999.99));
    await expect(withTx(pool, (tx) => assertFunds(tx, company, 280_000.01))).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
    // Una spesa che porta la cassa a −10.000.
    await withTx(pool, (tx) => postEntry(tx, { companyId: company, eventId: 'test-spend', postingKey: 'x', effectiveAt: new Date(epoch.getTime() + 2 * 3600_000),
      description: 'spesa di prova', lines: [{ accountCode: '5100', debit: '260000.00' }, { accountCode: '1000', credit: '260000.00' }] }));
    expect(await bal('1000')).toBe(-10000);
    expect(await overdraftPosition(pool, company)).toMatchObject({ limit: '30000.00', used: '10000.00', available: '20000.00', over: false });
  });

  it('hourly interest only on the used amount (8% per annata / 168 h), idempotent per hour, ledger reconciles', async () => {
    const at = new Date(epoch.getTime() + 3 * 3600_000);
    const i0 = await bal('5700');
    await withTx(pool, (tx) => accrueOverdraftInterest(tx, worldId, at));
    await withTx(pool, (tx) => accrueOverdraftInterest(tx, worldId, at)); // stessa ora: nessun doppio addebito
    const interest = Math.round(10000 * 0.08 / 168 * 100) / 100;
    expect(await bal('5700') - i0).toBeCloseTo(interest, 2);
    expect(await bal('1000')).toBeCloseTo(-10000 - interest, 2);
    // Un'ora dopo, sul nuovo scoperto.
    await withTx(pool, (tx) => accrueOverdraftInterest(tx, worldId, new Date(at.getTime() + 3600_000)));
    expect(await bal('5700') - i0).toBeCloseTo(interest + Math.round((10000 + interest) * 0.08 / 168 * 100) / 100, 2);
    expect((await reconcile(pool, company)).ok).toBe(true);
    // Rientro: con cassa positiva nessun interesse.
    await withTx(pool, (tx) => postEntry(tx, { companyId: company, eventId: 'test-income', postingKey: 'x', effectiveAt: at,
      description: 'incasso di prova', lines: [{ accountCode: '1000', debit: '20000.00' }, { accountCode: '4000', credit: '20000.00' }] }));
    const i1 = await bal('5700');
    await withTx(pool, (tx) => accrueOverdraftInterest(tx, worldId, new Date(at.getTime() + 2 * 3600_000)));
    expect(await bal('5700')).toBe(i1);
  });
});
