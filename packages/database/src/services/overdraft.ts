import { overdraft } from '@olive/balance';
import { D, roundCent, seasonAt, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { overdraftLimit } from './context';
import { postEntry } from './ledger';

/**
 * Decisione del proprietario (27/11/2026) — fido proporzionale al fatturato. Limite = quota × fatturato esterno
 * più alto fra l'ultima annata chiusa e quella in corso; senza fatturato niente fido. Il conto Liquidità può
 * andare sotto zero fino al limite (le spese controllano cassa disponibile + fido residuo); gli interessi si
 * pagano solo sullo scoperto effettivo, al tasso per annata, maturati ogni ora (D5700 / A1000).
 */
export async function overdraftPosition(q: Queryable, companyId: string) {
  const limit = await overdraftLimit(q, companyId);
  const acc = await one<{ balance: string }>(q, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId]);
  const used = D(acc.balance).lt(0) ? D(acc.balance).neg() : D(0);
  return { limit: toMoneyString(limit), used: toMoneyString(used), available: toMoneyString(limit.minus(used).lt(0) ? D(0) : limit.minus(used)), weeklyRate: overdraft.weeklyRate,
    over: used.gt(limit) };
}

/** Ogni ora, per mondo: interessi sullo scoperto delle aziende con cassa negativa (idempotente per ora). */
export async function accrueOverdraftInterest(tx: Tx, worldId: string, at: Date) {
  const hourKey = Math.floor(at.getTime() / 3_600_000);
  const rows = await many<{ company_id: string; balance: string }>(tx, `SELECT a.company_id, a.balance FROM accounts a JOIN companies c ON c.id = a.company_id
    WHERE c.world_id = $1 AND a.code = '1000' AND a.balance < 0`, [worldId]);
  const w = await maybeOne<{ epoch_at: Date }>(tx, 'SELECT epoch_at FROM worlds WHERE id = $1', [worldId]);
  for (const r of rows) {
    const interest = roundCent(D(r.balance).neg().times(overdraft.weeklyRate).div(168));
    if (interest.lte(0)) continue;
    await postEntry(tx, { companyId: r.company_id, eventId: `overdraft:${hourKey}`, postingKey: 'overdraft_interest', effectiveAt: at,
      description: `Interessi sul fido (annata ${w ? seasonAt(new Date(w.epoch_at), at).seasonNo : ''}, ${(Number(overdraft.weeklyRate) * 100).toLocaleString('it-IT')}% per annata sullo scoperto)`,
      lines: [{ accountCode: '5700', debit: toMoneyString(interest) }, { accountCode: '1000', credit: toMoneyString(interest) }] });
  }
  return rows.length;
}
