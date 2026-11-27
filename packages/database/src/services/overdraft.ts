import { overdraft } from '@olive/balance';
import { D, roundCent, seasonAt, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { grantedFido } from './credit';
import { postEntry } from './ledger';

/**
 * v3.5.3 §5 — fido (circolante) della banca NPC: limite = fido accordato alla revisione annuale (minore fra formula
 * di prodotto × rating e tetto aggregato). Il conto Liquidità può scendere sotto zero fino al limite; gli interessi
 * sono semplici, sul solo utilizzato, al tasso del rating, maturati ogni ora a debito (D5700 / A2300).
 */
export async function overdraftPosition(q: Queryable, companyId: string) {
  const { limit, rate } = await grantedFido(q, companyId);
  const acc = await one<{ balance: string }>(q, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId]);
  const used = D(acc.balance).lt(0) ? D(acc.balance).neg() : D(0);
  return { limit: toMoneyString(limit), used: toMoneyString(used), available: toMoneyString(limit.minus(used).lt(0) ? D(0) : limit.minus(used)), weeklyRate: String(rate),
    over: used.gt(limit) };
}

/** Ogni ora, per mondo: interessi sullo scoperto delle aziende con cassa negativa (idempotente per ora). */
export async function accrueOverdraftInterest(tx: Tx, worldId: string, at: Date) {
  const hourKey = Math.floor(at.getTime() / 3_600_000);
  // v3.5.3 §5.2: interesse semplice sul solo capitale utilizzato (saldo × tasso × secondi / 604.800), maturato a debito
  // (D5700 / A2300) e non sulla cassa: niente interessi sugli interessi. Tasso del circolante per rating (revisione annuale).
  const rows = await many<{ company_id: string; balance: string; fido_rate: string | null }>(tx, `SELECT a.company_id, a.balance, c.fido_rate FROM accounts a JOIN companies c ON c.id = a.company_id
    WHERE c.world_id = $1 AND a.code = '1000' AND a.balance < 0`, [worldId]);
  const w = await maybeOne<{ epoch_at: Date }>(tx, 'SELECT epoch_at FROM worlds WHERE id = $1', [worldId]);
  for (const r of rows) {
    const rate = r.fido_rate != null && Number(r.fido_rate) > 0 ? r.fido_rate : overdraft.weeklyRate;
    const interest = roundCent(D(r.balance).neg().times(rate).times(3600).div(604800));
    if (interest.lte(0)) continue;
    await postEntry(tx, { companyId: r.company_id, eventId: `overdraft:${hourKey}`, postingKey: 'overdraft_interest', effectiveAt: at,
      description: `Interessi sul fido (annata ${w ? seasonAt(new Date(w.epoch_at), at).seasonNo : ''}, ${(Number(rate) * 100).toLocaleString('it-IT')}% per annata sul solo utilizzato)`,
      lines: [{ accountCode: '5700', debit: toMoneyString(interest) }, { accountCode: '2300', credit: toMoneyString(interest) }] });
  }
  return rows.length;
}
