import { overdraft } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, seasonAt, toMoneyString, type Decimal, type DecimalLike, type SeasonPosition } from '@olive/simulation';
import { maybeOne, one, type Queryable, type Tx } from '../db';

export interface WorldCtx {
  id: string;
  epoch: Date;
  seed: string;
  balanceVersionId: string;
  balanceVersion: string;
}

export async function loadWorldCtx(q: Queryable, worldId: string): Promise<WorldCtx> {
  const w = await one<{ id: string; epoch_at: Date; seed: string; balance_version_id: string; version: string }>(
    q,
    `SELECT w.id, w.epoch_at, w.seed, w.balance_version_id, b.version
       FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.id = $1`,
    [worldId],
  );
  return { id: w.id, epoch: new Date(w.epoch_at), seed: w.seed, balanceVersionId: w.balance_version_id, balanceVersion: w.version };
}

export const seasonOf = (ctx: WorldCtx, at: Date): SeasonPosition => seasonAt(ctx.epoch, at);

/**
 * Blocca il conto Liquidità dell'azienda (serializza le spese concorrenti) e restituisce
 * la cassa spendibile = ledger − prenotazioni attive (§17) + fido (decisione del 27/11/2026: limite
 * proporzionale al fatturato; il conto può andare sotto zero fino al limite, con interessi sull'utilizzo).
 */
export async function lockAvailableCash(tx: Tx, companyId: string): Promise<Decimal> {
  return (await lockOwnCash(tx, companyId)).plus(await overdraftLimit(tx, companyId));
}

/** Fido: quota del fatturato esterno più alto fra l'ultima annata chiusa e quella in corso. */
export async function overdraftLimit(q: Queryable, companyId: string): Promise<Decimal> {
  const r = await one<{ rev: string }>(q, `SELECT coalesce(max(r.revenue), 0)::text AS rev FROM company_season_revenue r
    WHERE r.company_id = $1 AND r.season_no >= (SELECT coalesce(max(s.season_no), 1) FROM seasons s JOIN companies c ON c.world_id = s.world_id WHERE c.id = $1) - 1`, [companyId]);
  return D(r.rev).times(overdraft.revenueShare).toDecimalPlaces(2);
}

/** Solo cassa propria (senza fido): ledger − prenotazioni, con il blocco del conto. */
export async function lockOwnCash(tx: Tx, companyId: string): Promise<Decimal> {
  const acc = await maybeOne<{ balance: string }>(tx, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000' FOR UPDATE`, [companyId]);
  if (!acc) throw new DomainError('NOT_FOUND', 'Azienda senza piano dei conti');
  const r = await one<{ reserved: string }>(
    tx,
    `SELECT coalesce(sum(amount),0)::text AS reserved FROM cash_reservations WHERE company_id = $1 AND state = 'active'`,
    [companyId],
  );
  return D(acc.balance).minus(r.reserved);
}

export async function assertFunds(tx: Tx, companyId: string, amount: DecimalLike): Promise<void> {
  const available = await lockAvailableCash(tx, companyId);
  if (available.lt(amount)) {
    throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità disponibile insufficiente (cassa e fido)', {
      required: toMoneyString(amount),
      available: toMoneyString(available),
    });
  }
}

export async function reserveCash(
  tx: Tx,
  r: { worldId: string; companyId: string; sourceType: string; sourceId: string; amount: DecimalLike },
): Promise<string | null> {
  if (D(r.amount).lte(0)) return null;
  await assertFunds(tx, r.companyId, r.amount);
  const row = await one<{ id: string }>(
    tx,
    `INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [r.worldId, r.companyId, r.sourceType, r.sourceId, toMoneyString(r.amount)],
  );
  return row.id;
}

/** Consuma parte di una prenotazione (la cassa viene addebitata in contabilità nello stesso momento). */
export async function consumeReservation(tx: Tx, companyId: string, sourceType: string, sourceId: string, amount: DecimalLike): Promise<void> {
  if (D(amount).lte(0)) return;
  const res = await maybeOne<{ id: string; amount: string }>(
    tx,
    `SELECT id, amount FROM cash_reservations WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active' FOR UPDATE`,
    [companyId, sourceType, sourceId],
  );
  if (!res) return;
  const left = D(res.amount).minus(amount);
  if (left.gt(0)) {
    await tx.query('UPDATE cash_reservations SET amount = $2 WHERE id = $1', [res.id, toMoneyString(left)]);
  } else {
    await tx.query(`UPDATE cash_reservations SET state = 'consumed' WHERE id = $1`, [res.id]);
  }
}

export async function releaseReservation(tx: Tx, companyId: string, sourceType: string, sourceId: string): Promise<void> {
  await tx.query(
    `UPDATE cash_reservations SET state = 'released' WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`,
    [companyId, sourceType, sourceId],
  );
}
