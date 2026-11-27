import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accountBalances, cashPosition, createInitialCompany, one, postEntry, reconcile, registerUser, withTx, type Pool,
} from '@olive/database';
import { DomainError } from '@olive/shared';
import { freshDatabase, uniqueEmail } from './helpers';

let pool: Pool;
let worldId: string;
let epoch: Date;
let companyA: string;
let companyB: string;

const balanceOf = async (companyId: string, code: string) =>
  (await accountBalances(pool, companyId)).find((a) => a.code === code)!.balance;

beforeAll(async () => {
  ({ pool, worldId, epoch } = await freshDatabase());
  const now = new Date(epoch.getTime() + 3600_000);
  const ua = await registerUser(pool, { email: uniqueEmail(), password: 'password-sicura-123', displayName: 'A', timezone: 'Europe/Rome' }, now);
  const ub = await registerUser(pool, { email: uniqueEmail(), password: 'password-sicura-123', displayName: 'B', timezone: 'Europe/Rome' }, now);
  companyA = (await withTx(pool, (tx) => createInitialCompany(tx, { worldId, userId: ua.id, name: 'Oleificio Alfa', regionCode: 'sicilia', now }))).id;
  companyB = (await withTx(pool, (tx) => createInitialCompany(tx, { worldId, userId: ub.id, name: 'Frantoio Beta', regionCode: 'andalusia', now }))).id;
});

afterAll(async () => pool.end());

describe('ledger — database-level invariants (§17, §20)', () => {
  it('initial capital: Dare Liquidità 250.000 / Avere Capitale 250.000', async () => {
    expect(await balanceOf(companyA, '1000')).toBe('250000.00');
    expect(await balanceOf(companyA, '3000')).toBe('250000.00');
    expect((await reconcile(pool, companyA)).ok).toBe(true);
  });

  it('PostgreSQL rejects an unbalanced entry at commit even bypassing the service', async () => {
    await expect(
      withTx(pool, async (tx) => {
        const e = await one<{ id: string }>(tx,
          `INSERT INTO journal_entries(world_id, company_id, event_id, posting_key, effective_at, description)
           VALUES ($1,$2,'raw-test','k',now(),'raw') RETURNING id`, [worldId, companyA]);
        const acc = await one<{ id: string }>(tx, `SELECT id FROM accounts WHERE company_id=$1 AND code='1000'`, [companyA]);
        const cap = await one<{ id: string }>(tx, `SELECT id FROM accounts WHERE company_id=$1 AND code='3000'`, [companyA]);
        await tx.query(`INSERT INTO journal_lines(entry_id, company_id, account_id, line_no, debit, credit) VALUES ($1,$2,$3,1,100,0)`, [e.id, companyA, acc.id]);
        await tx.query(`INSERT INTO journal_lines(entry_id, company_id, account_id, line_no, debit, credit) VALUES ($1,$2,$3,2,0,99.99)`, [e.id, companyA, cap.id]);
      }),
    ).rejects.toThrow(/non bilanciata/);
    expect(await balanceOf(companyA, '1000')).toBe('250000.00');
  });

  it('PostgreSQL rejects an entry with no lines', async () => {
    await expect(
      withTx(pool, (tx) => tx.query(
        `INSERT INTO journal_entries(world_id, company_id, event_id, posting_key, effective_at, description)
         VALUES ($1,$2,'empty-entry','k',now(),'vuota')`, [worldId, companyA])),
    ).rejects.toThrow(/non bilanciata/);
  });

  it('journal is immutable: UPDATE and DELETE are refused', async () => {
    await expect(pool.query(`UPDATE journal_lines SET debit = debit + 1 WHERE company_id = $1`, [companyA])).rejects.toThrow(/immutabile/);
    await expect(pool.query(`DELETE FROM journal_entries WHERE company_id = $1`, [companyA])).rejects.toThrow(/immutabile/);
  });

  it('a line cannot reference another company’s account (composite FK)', async () => {
    await expect(
      withTx(pool, async (tx) => {
        const e = await one<{ id: string }>(tx,
          `INSERT INTO journal_entries(world_id, company_id, event_id, posting_key, effective_at, description)
           VALUES ($1,$2,'cross','k',now(),'cross') RETURNING id`, [worldId, companyA]);
        const foreign = await one<{ id: string }>(tx, `SELECT id FROM accounts WHERE company_id=$1 AND code='1000'`, [companyB]);
        await tx.query(`INSERT INTO journal_lines(entry_id, company_id, account_id, line_no, debit, credit) VALUES ($1,$2,$3,1,1,0)`, [e.id, companyA, foreign.id]);
      }),
    ).rejects.toThrow(/foreign key/);
  });

  it('postEntry is idempotent on (company,event,posting_key) and refuses divergent replays', async () => {
    const draft = {
      companyId: companyB, eventId: 'idem-1', postingKey: 'p', effectiveAt: new Date(), description: 'test',
      lines: [{ accountCode: '1500', debit: '10.00' }, { accountCode: '1000', credit: '10.00' }],
    };
    const first = await withTx(pool, (tx) => postEntry(tx, draft));
    const second = await withTx(pool, (tx) => postEntry(tx, draft));
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.entryId).toBe(first.entryId);
    expect(await balanceOf(companyB, '1000')).toBe('249990.00');
    await expect(
      withTx(pool, (tx) => postEntry(tx, { ...draft, lines: [{ accountCode: '1500', debit: '11' }, { accountCode: '1000', credit: '11' }] })),
    ).rejects.toBeInstanceOf(DomainError);
    expect((await reconcile(pool, companyB)).ok).toBe(true);
  });

  it('cash reservations reduce available cash but not ledger cash', async () => {
    await pool.query(
      `INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'test','r1',1234.56)`,
      [worldId, companyA],
    );
    // v3.5.3 §5: fido accordato alla costituzione = 0,10 × E 250.000 × fattore BBB 0,80 (A12) = 20.000; non entra nella cassa contabile.
    expect(await cashPosition(pool, companyA)).toEqual({ ledger: '250000.00', reserved: '1234.56', available: '248765.44', overdraftLimit: '20000.00', overdraftUsed: '0.00' });
    await pool.query(`UPDATE cash_reservations SET state='released' WHERE company_id=$1 AND source_id='r1'`, [companyA]);
    expect((await cashPosition(pool, companyA)).available).toBe('250000.00');
  });

  it('mandatory §17 example: olives 20k + processing 3k + packaging 5k = stock 28k; sell 75% for 40k', async () => {
    const t = new Date(epoch.getTime() + 7200_000);
    const post = (key: string, lines: Array<{ accountCode: string; debit?: string; credit?: string }>) =>
      withTx(pool, (tx) => postEntry(tx, { companyId: companyA, eventId: 'example-17', postingKey: key, effectiveAt: t, description: key, lines }));

    const cash0 = await balanceOf(companyA, '1000');
    await post('buy_olives', [{ accountCode: '1200', debit: '20000' }, { accountCode: '1000', credit: '20000' }]);
    await post('consume_olives', [{ accountCode: '1210', debit: '20000' }, { accountCode: '1200', credit: '20000' }]);
    await post('processing', [{ accountCode: '1210', debit: '3000' }, { accountCode: '1000', credit: '3000' }]);
    await post('buy_packaging', [{ accountCode: '1230', debit: '5000' }, { accountCode: '1000', credit: '5000' }]);
    await post('consume_packaging', [{ accountCode: '1210', debit: '5000' }, { accountCode: '1230', credit: '5000' }]);
    await post('output', [{ accountCode: '1220', debit: '28000' }, { accountCode: '1210', credit: '28000' }]);
    expect(await balanceOf(companyA, '1220')).toBe('28000.00');
    expect(Number(await balanceOf(companyA, '1000')) - Number(cash0)).toBe(-28000);

    await post('sale', [{ accountCode: '1100', debit: '40000' }, { accountCode: '4200', credit: '40000' }]);
    await post('cogs', [{ accountCode: '5000', debit: '21000' }, { accountCode: '1220', credit: '21000' }]);
    // Prima dell'incasso la cassa netta è ancora −28k.
    expect(Number(await balanceOf(companyA, '1000')) - Number(cash0)).toBe(-28000);
    await post('collection', [{ accountCode: '1000', debit: '40000' }, { accountCode: '1100', credit: '40000' }]);

    const revenue = Number(await balanceOf(companyA, '4200'));
    const cogs = Number(await balanceOf(companyA, '5000'));
    expect(revenue - cogs).toBe(19000); // margine lordo
    expect(await balanceOf(companyA, '1220')).toBe('7000.00'); // stock residuo
    expect(Number(await balanceOf(companyA, '1000')) - Number(cash0)).toBe(12000); // cassa netta
    const rec = await reconcile(pool, companyA);
    expect(rec).toMatchObject({ ok: true, balanceSheetOk: true, unbalancedEntries: 0, projectionMismatches: [] });
  });
});
