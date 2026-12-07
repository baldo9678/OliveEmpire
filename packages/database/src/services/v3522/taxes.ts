/**
 * M08-S02 — Imposte d'annata (Master §13 Ledger; `finance.tax_rate` 25%, `finance.tax_loss_carry_annate` 5,
 * `finance.tax_payment_h` 24 h reali; nessuna IVA).
 *
 * - Alla chiusura dell'annata (prima dell'istantanea contabile): risultato ante imposte dell'annata = variazione dei
 *   conti economici (escluso 5900) rispetto all'istantanea di chiusura precedente; riporto FIFO delle perdite fiscali
 *   delle ultime 5 annate; imposta = 25% dell'imponibile positivo → 5900 / 2200.
 * - Pagamento automatico alla scadenza (`TAX_PAYMENT`, 24 h dopo la chiusura, nella nuova annata) dalla liquidità
 *   propria; se insufficiente il debito tributario resta scaduto (insolvenza in M08-S03; nessuna mora).
 * - Regime per mondo (`fin_tax_regime`): nessuna annata chiusa prima dell'attivazione viene tassata o riscritta.
 * - Base mancante (movimenti anteriori all'annata e nessuna istantanea precedente): imposta non determinata, dichiarata.
 */
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { eventSpec, taxAssessment } from '@olive/simulation/v3522';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522 } from './context';
import { refreshCreditStatus } from './credit';
import { closings, decMap, liveBalances } from './finance';

const money = (d: Decimal) => toMoneyString(d);
const TAX_EXPENSE = '5900'; const TAX_PAYABLE = '2200';

function preTaxOf(bal: Record<string, Decimal>, types: Record<string, string>): Decimal {
  let r = D(0);
  for (const [code, v] of Object.entries(bal)) {
    if (code === TAX_EXPENSE) continue;
    if (types[code] === 'revenue') r = r.plus(v); else if (types[code] === 'expense') r = r.minus(v);
  }
  return r;
}

export async function assessCompanyTax(tx: Tx, worldId: string, companyId: string, seasonNo: number, at: Date): Promise<'none' | 'due' | 'baseline_missing' | 'exists'> {
  if (await maybeOne(tx, 'SELECT 1 FROM fin_tax_assessments WHERE company_id = $1 AND season_no = $2', [companyId, seasonNo])) return 'exists';
  const w = await loadWorldV3522(tx, worldId);
  const live = await liveBalances(tx, companyId);
  const prev = (await closings(tx, companyId)).find((c) => c.season_no === seasonNo - 1);
  const season = await one<{ starts_at: Date }>(tx, 'SELECT starts_at FROM seasons WHERE world_id = $1 AND season_no = $2', [worldId, seasonNo]);
  const before = await maybeOne(tx, 'SELECT 1 FROM journal_entries WHERE company_id = $1 AND effective_at < $2 LIMIT 1', [companyId, season.starts_at]);
  if (!prev && before) {
    await tx.query(`INSERT INTO fin_tax_assessments(world_id, company_id, season_no, pre_tax_eur, losses_used_eur, taxable_eur, tax_eur, loss_eur, assessed_at, status)
      VALUES ($1,$2,$3,0,0,0,0,0,$4,'baseline_missing')`, [worldId, companyId, seasonNo, at]);
    return 'baseline_missing';
  }
  const pre = preTaxOf(live.bal, live.types).minus(prev ? preTaxOf(decMap(prev.balances), live.types) : D(0));
  const carry = w.reg.param<number>('finance.tax_loss_carry_annate');
  const losses = await many<{ season_no: number; rem: string }>(tx, `SELECT season_no, (loss_eur - loss_used_eur)::text AS rem FROM fin_tax_assessments
    WHERE company_id = $1 AND loss_eur > loss_used_eur AND season_no >= $2 AND season_no < $3 ORDER BY season_no FOR UPDATE`, [companyId, seasonNo - carry, seasonNo]);
  const a = taxAssessment({ seasonNo, preTax: pre, rate: w.reg.param<number>('finance.tax_rate'), carryAnnate: carry, priorLosses: losses.map((l) => ({ seasonNo: l.season_no, remaining: D(l.rem) })) });
  for (const u of a.lossesUsed) await tx.query('UPDATE fin_tax_assessments SET loss_used_eur = loss_used_eur + $3 WHERE company_id = $1 AND season_no = $2', [companyId, u.seasonNo, u.amountEur]);
  const tax = D(a.taxEur);
  const due = tax.gt(0) ? new Date(at.getTime() + w.reg.param<number>('finance.tax_payment_h') * 3_600_000) : null;
  await tx.query(`INSERT INTO fin_tax_assessments(world_id, company_id, season_no, pre_tax_eur, losses_used_eur, taxable_eur, tax_eur, loss_eur, assessed_at, due_at, status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [worldId, companyId, seasonNo, money(pre), a.lossesUsedEur, a.taxableEur, a.taxEur, a.lossEur, at, due, tax.gt(0) ? 'due' : 'none']);
  if (tax.gt(0)) {
    await postEntry(tx, { companyId, eventId: `tax:${companyId}:${seasonNo}`, postingKey: 'assessment', effectiveAt: at, description: `Imposte dell'annata ${seasonNo}`,
      lines: [{ accountCode: TAX_EXPENSE, debit: a.taxEur }, { accountCode: TAX_PAYABLE, credit: a.taxEur }] });
    await scheduleEvent(tx, { worldId, companyId, type: 'TAX_PAYMENT', ...eventSpec('TAX_PAYMENT'), executeAt: due!, payload: { companyId, seasonNo }, idempotencyKey: `tax:${companyId}:${seasonNo}` });
  }
  return tax.gt(0) ? 'due' : 'none';
}

/** Agganciata a `closeSeasonV3522`, prima dell'istantanea contabile; solo annate del regime fiscale attivo. */
export async function assessTaxesForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const reg = await maybeOne<{ first_season: number }>(tx, 'SELECT first_season FROM fin_tax_regime WHERE world_id = $1', [worldId]);
  if (!reg || seasonNo < reg.first_season) return;
  for (const c of await many<{ id: string }>(tx, 'SELECT id FROM companies WHERE world_id = $1 ORDER BY id', [worldId])) await assessCompanyTax(tx, worldId, c.id, seasonNo, at);
}

/** Pagamento alla scadenza (evento) o su richiesta. Liquidità propria insufficiente → debito tributario scaduto. */
export async function payTax(tx: Tx, companyId: string, seasonNo: number, at: Date, mode: 'event' | 'manual' = 'event'): Promise<'paid' | 'overdue' | 'noop'> {
  const t = await maybeOne<{ tax_eur: string; status: string }>(tx, 'SELECT tax_eur::text, status FROM fin_tax_assessments WHERE company_id = $1 AND season_no = $2 FOR UPDATE', [companyId, seasonNo]);
  if (!t || (t.status !== 'due' && t.status !== 'overdue')) return 'noop';
  const free = await lockOwnCash(tx, companyId);
  if (free.lt(t.tax_eur)) {
    if (mode === 'manual') throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per le imposte', { required: t.tax_eur, available: money(free) });
    await tx.query(`UPDATE fin_tax_assessments SET status = 'overdue' WHERE company_id = $1 AND season_no = $2`, [companyId, seasonNo]);
    await refreshCreditStatus(tx, await worldOf(tx, companyId), companyId, at);
    return 'overdue';
  }
  await postEntry(tx, { companyId, eventId: `tax:${companyId}:${seasonNo}`, postingKey: 'payment', effectiveAt: at, description: `Pagamento imposte dell'annata ${seasonNo}`,
    lines: [{ accountCode: TAX_PAYABLE, debit: t.tax_eur }, { accountCode: '1000', credit: t.tax_eur }] });
  await tx.query(`UPDATE fin_tax_assessments SET status = 'paid', paid_at = $3 WHERE company_id = $1 AND season_no = $2`, [companyId, seasonNo, at]);
  if (t.status === 'overdue') await refreshCreditStatus(tx, await worldOf(tx, companyId), companyId, at);
  return 'paid';
}

async function worldOf(q: Queryable, companyId: string): Promise<string> { return (await one<{ w: string }>(q, 'SELECT world_id AS w FROM companies WHERE id = $1', [companyId])).w; }

export async function taxView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId);
  const regime = await maybeOne<{ first_season: number; activated_at: Date }>(q, 'SELECT first_season, activated_at FROM fin_tax_regime WHERE world_id = $1', [worldId]);
  const rows = await many<{ season_no: number; pre_tax_eur: string; losses_used_eur: string; taxable_eur: string; tax_eur: string; loss_eur: string; loss_used_eur: string; due_at: Date | null; status: string; paid_at: Date | null }>(q,
    `SELECT season_no, pre_tax_eur::text, losses_used_eur::text, taxable_eur::text, tax_eur::text, loss_eur::text, loss_used_eur::text, due_at, status, paid_at FROM fin_tax_assessments WHERE company_id = $1 ORDER BY season_no`, [companyId]);
  const carry = w.reg.param<number>('finance.tax_loss_carry_annate');
  const last = rows.at(-1)?.season_no ?? 0;
  return { rate: w.reg.param<number>('finance.tax_rate'), lossCarryAnnate: carry, paymentH: w.reg.param<number>('finance.tax_payment_h'), vat: false,
    regime: regime ? { firstSeason: regime.first_season, activatedAt: regime.activated_at.toISOString() } : null,
    carryForwardEur: money(rows.filter((r) => r.season_no > last - carry).reduce((a, r) => a.plus(r.loss_eur).minus(r.loss_used_eur), D(0))),
    assessments: rows.map((r) => ({ seasonNo: r.season_no, preTaxEur: r.pre_tax_eur, accountingProfitEur: r.pre_tax_eur, netProfitEur: money(D(r.pre_tax_eur).minus(r.tax_eur)), accruedTaxEur: r.tax_eur, paidTaxEur: r.status === 'paid' ? r.tax_eur : '0.00', lossesUsedEur: r.losses_used_eur, taxableEur: r.taxable_eur, taxEur: r.tax_eur, lossEur: r.loss_eur,
      lossRemainingEur: money(D(r.loss_eur).minus(r.loss_used_eur)), dueAt: r.due_at?.toISOString() ?? null, status: r.status, paidAt: r.paid_at?.toISOString() ?? null })) };
}
