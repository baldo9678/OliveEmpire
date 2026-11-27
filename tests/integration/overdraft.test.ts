import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accountBalances, accrueOverdraftInterest, assertFunds, cashPosition, createInitialCompany, creditLine, loanQuote, overdraftPosition, postEntry, reconcile,
  registerUser, reviewCreditLine, withTx, type Pool,
} from '@olive/database';
import { freshDatabase, uniqueEmail } from './helpers';

/**
 * v3.5.3 §5 — banca NPC: fido accordato = minore fra formula di prodotto v3.5.2 × rating e tetto aggregato
 * (BBB 50% del patrimonio); interessi semplici sul solo utilizzato al tasso del circolante per rating, a debito
 * (nessun anatocismo); nessun rinnovo automatico di un fido ancora utilizzato. Test A12, A13, A17, A18 sul database.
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

describe('v3.5.3 — fido e tetto aggregato', () => {
  it('A12: startup BBB con E 250k e nessun cespite → fido 20k (0,10 × E × 0,80); tetto aggregato 125k', async () => {
    const l = await creditLine(pool, company, new Date(epoch.getTime() + 3600_000));
    expect(l.rating).toBe('BBB');
    expect(l.cap).toBe(125000);
    expect(l.fido).toBe(20000);
    expect(l.headroom).toBe(105000); // il fido accordato occupa il tetto per intero
    expect((await cashPosition(pool, company)).overdraftLimit).toBe('20000.00');
    await withTx(pool, (tx) => assertFunds(tx, company, 269_999.99));
    await expect(withTx(pool, (tx) => assertFunds(tx, company, 270_000.01))).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
  });

  it('A12/A17: un nuovo finanziamento oltre l’headroom aggregato è bloccato', async () => {
    const at = new Date(epoch.getTime() + 3600_000);
    const q = await loanQuote(pool, worldId, company, { product: 'working', amount: 120000, seasons: 1 }, at);
    expect(q.blocking.join(' ')).toMatch(/tetto di indebitamento aggregato/);
    expect(q.aggregateHeadroom).toBe(105000);
  });

  it('A13/A18: interessi semplici sul solo utilizzato (7% BBB per 168 h), a debito, idempotenti, niente interessi sugli interessi', async () => {
    await withTx(pool, (tx) => postEntry(tx, { companyId: company, eventId: 'test-spend', postingKey: 'x', effectiveAt: new Date(epoch.getTime() + 2 * 3600_000),
      description: 'spesa di prova', lines: [{ accountCode: '5100', debit: '260000.00' }, { accountCode: '1000', credit: '260000.00' }] }));
    expect(await overdraftPosition(pool, company)).toMatchObject({ limit: '20000.00', used: '10000.00', available: '10000.00', over: false });
    const at = new Date(epoch.getTime() + 3 * 3600_000);
    const i0 = await bal('5700');
    await withTx(pool, (tx) => accrueOverdraftInterest(tx, worldId, at));
    await withTx(pool, (tx) => accrueOverdraftInterest(tx, worldId, at)); // stessa ora: nessun doppio addebito
    const hourly = Math.round(10000 * 0.07 * 3600 / 604800 * 100) / 100;
    expect(await bal('5700') - i0).toBeCloseTo(hourly, 2);
    expect(await bal('1000')).toBe(-10000); // l'interesse matura a debito, non aumenta lo scoperto
    await withTx(pool, (tx) => accrueOverdraftInterest(tx, worldId, new Date(at.getTime() + 3600_000)));
    expect(await bal('5700') - i0).toBeCloseTo(2 * hourly, 2); // stessa base: nessun anatocismo
    expect((await reconcile(pool, company)).ok).toBe(true);
  });

  it('§5.2: alla revisione un fido ancora utilizzato non si rinnova; dopo il rientro torna disponibile', async () => {
    const at = new Date(epoch.getTime() + 5 * 3600_000);
    await withTx(pool, (tx) => reviewCreditLine(tx, company, at));
    expect((await cashPosition(pool, company)).overdraftLimit).toBe('0.00');
    await withTx(pool, (tx) => postEntry(tx, { companyId: company, eventId: 'test-income', postingKey: 'x', effectiveAt: at,
      description: 'incasso di prova', lines: [{ accountCode: '1000', debit: '20000.00' }, { accountCode: '4000', credit: '20000.00' }] }));
    await withTx(pool, (tx) => reviewCreditLine(tx, company, at));
    expect(Number((await cashPosition(pool, company)).overdraftLimit)).toBeGreaterThan(0);
    const i1 = await bal('5700');
    await withTx(pool, (tx) => accrueOverdraftInterest(tx, worldId, new Date(at.getTime() + 2 * 3600_000)));
    expect(await bal('5700')).toBe(i1); // cassa positiva: nessun interesse
  });
});
