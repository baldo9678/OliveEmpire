/**
 * M08-S02 — Finanziamenti (Master §13; UX OE-088). Mutuo immobiliare e finanziamento strumentale:
 *
 * - Approvazione di un acquisto finanziato → impegno bancario (conta nel cap come «impegno approvato non erogato»)
 *   + prenotazione della quota propria sulla cassa propria (mai sul fido).
 * - Erogazione diretta al fornitore in unica soluzione al completamento dell'acquisto: asset (costo) / 1000 quota propria
 *   + 2100 capitale. Nessuna liquidità libera, nessun SAL.
 * - Tasso fisso contrattuale, piano francese con rata per annata (`LOAN_PAYMENT` a ogni scadenza, recupero offline).
 * - Rata non pagabile: rata scaduta, un solo nuovo tentativo alla fine della grace `finance.grace_h`; poi resta scaduta
 *   per la gestione dell'insolvenza (M08-S03). Nessuna mora, penalità o nuova scadenza.
 * - Rimborso anticipato: residuo + rate scadute + interessi maturati pro rata + `finance.early_repayment_fee` (0).
 *
 * L'approvazione richiede regole non ancora approvate (rating dinamico P0-21, collateral prudenziale, DSCR):
 * `creditRulesApproval()` non rilascia approvazioni e le rotte di conferma restano bloccate. Le approvazioni di tipo
 * `test_fixture` esistono solo per le prove automatiche e non sono raggiungibili dalle API.
 */
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { LOAN_PURPOSE_PRODUCT, amortizationPlan, capCommitted, earlyRepaymentQuote, eventSpec, loanQuote } from '@olive/simulation/v3522';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522 } from './context';
import { consumeCashReservation, releaseCashReservation, reserveCashV3522 } from './reservations';

const money = (d: Decimal) => toMoneyString(d);
export const LOAN_ACCOUNT = '2100'; export const INTEREST_ACCOUNT = '5750';
const OWN_SHARE_SOURCE = 'loan_own_share';

export interface CreditApproval { kind: 'rules' | 'test_fixture'; dscrOk: boolean; collateralOk: boolean; note: string }
/** Approvazione da regole: non disponibile finché P0-21, collateral prudenziale e DSCR non sono approvati. */
export function creditRulesApproval(): CreditApproval | null { return null; }

/** Esposizione bancaria corrente per il cap (capitale residuo + impegni approvati; fido concesso 0, nessuna ristrutturazione). */
export async function bankExposure(q: Queryable, companyId: string) {
  const r = await one<{ loans: string; commitments: string; own: string }>(q, `SELECT
      (SELECT coalesce(sum(outstanding_eur),0) FROM fin_loans WHERE company_id = $1 AND status = 'active')::text AS loans,
      (SELECT coalesce(sum(principal_eur),0) FROM fin_loan_commitments WHERE company_id = $1 AND status = 'approved')::text AS commitments,
      (SELECT coalesce(sum(own_share_eur),0) FROM fin_loan_commitments WHERE company_id = $1 AND status = 'approved')::text AS own`, [companyId]);
  const loans = D(r.loans); const commitments = D(r.commitments);
  return { loansOutstanding: loans, commitments, ownShareReserved: D(r.own), revolvingGranted: D(0), revolvingUsed: D(0), restructured: D(0),
    committed: capCommitted({ loansOutstanding: loans, revolvingGranted: D(0), revolvingUsed: D(0), commitments, restructured: D(0) }) };
}

async function equityOf(q: Queryable, companyId: string): Promise<Decimal> {
  const r = await one<{ pn: string }>(q, `SELECT coalesce(sum(CASE WHEN type IN ('asset') THEN balance WHEN type = 'contra_asset' THEN -balance WHEN type = 'liability' THEN -balance ELSE 0 END),0)::text AS pn FROM accounts WHERE company_id = $1`, [companyId]);
  return D(r.pn);
}

export interface FinancedPurchase { purpose: string; assetAccount: '1500' | '1510' | '1520' | '1530'; sourceType: string; sourceRef: string; assetPriceEur: string; principalEur: string; annate: number; assetLifeAnnate: number | null }
/**
 * Approvazione di un acquisto finanziato: verifiche LTV, durata (anche entro la vita utile dell'asset), cap complessivo,
 * quota propria dalla liquidità propria; DSCR e collateral dall'approvazione. Idempotente per (azienda, acquisto).
 */
export async function approveFinancedPurchase(tx: Tx, worldId: string, companyId: string, p: FinancedPurchase, approval: CreditApproval | null, at: Date): Promise<string> {
  if (!approval) throw new DomainError('ACTION_BLOCKED', 'Finanziamenti non attivabili: rating dinamico (P0-21), patrimonio prudenziale e DSCR da approvare', { reason: 'CREDIT_RULES_PENDING' });
  const free = await lockOwnCash(tx, companyId); // serializza approvazioni e uscite dell'azienda prima del controllo d'idempotenza
  const prev = await maybeOne<{ id: string }>(tx, 'SELECT id FROM fin_loan_commitments WHERE company_id = $1 AND source_type = $2 AND source_ref = $3', [companyId, p.sourceType, p.sourceRef]);
  if (prev) return prev.id;
  const product = LOAN_PURPOSE_PRODUCT[p.purpose];
  if (!product) throw new DomainError('ACTION_BLOCKED', `Nessun prodotto di credito approvato per la finalità ${p.purpose}`, { reason: 'PRODUCT_UNDEFINED' });
  if (!approval.dscrOk || !approval.collateralOk) throw new DomainError('ACTION_BLOCKED', 'DSCR o collateral non verificati', { reason: 'CREDIT_TEST_FAILED' });
  const w = await loadWorldV3522(tx, worldId);
  const exp = await bankExposure(tx, companyId);
  const q = loanQuote(w.reg, { purpose: p.purpose, assetPriceEur: D(p.assetPriceEur), requestedEur: D(p.principalEur), durationAnnate: p.annate, equityEur: await equityOf(tx, companyId), committedEur: exp.committed, availableCashEur: free });
  const failed = q.checks.filter((c) => c.ok === false);
  if (p.assetLifeAnnate !== null && p.annate > p.assetLifeAnnate) failed.push({ key: 'useful_life', label: 'Durata entro la vita utile dell’asset', ok: false, detail: `${p.annate} > ${p.assetLifeAnnate} annate` });
  if (failed.length) throw new DomainError('ACTION_BLOCKED', `Finanziamento non concedibile: ${failed.map((c) => c.label).join(', ')}`, { reason: 'CREDIT_TEST_FAILED', checks: failed });
  if (q.rate === null) throw new DomainError('ACTION_BLOCKED', 'Tasso non definito per il rating', { reason: 'RATE_UNDEFINED' });
  const c = await one<{ id: string }>(tx, `INSERT INTO fin_loan_commitments(world_id, company_id, product, purpose, asset_account, source_type, source_ref, asset_price_eur, principal_eur, own_share_eur, rate, annate, rating, approval, approved_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [worldId, companyId, product, p.purpose, p.assetAccount, p.sourceType, p.sourceRef, p.assetPriceEur, p.principalEur, q.ownShareEur, q.rate, p.annate, q.rating, JSON.stringify({ ...approval, checks: q.checks }), at]);
  if (D(q.ownShareEur).gt(0)) await reserveCashV3522(tx, { worldId, companyId, sourceType: OWN_SHARE_SOURCE, sourceId: c.id, amount: q.ownShareEur });
  return c.id;
}

/** Annullamento dell'acquisto prima dell'erogazione: impegno cancellato, quota propria liberata. */
export async function cancelCommitment(tx: Tx, commitmentId: string): Promise<boolean> {
  const c = await maybeOne<{ company_id: string; status: string; own_share_eur: string }>(tx, 'SELECT company_id, status, own_share_eur::text FROM fin_loan_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
  if (!c || c.status !== 'approved') return false;
  if (D(c.own_share_eur).gt(0)) await releaseCashReservation(tx, c.company_id, OWN_SHARE_SOURCE, commitmentId);
  await tx.query(`UPDATE fin_loan_commitments SET status = 'cancelled' WHERE id = $1`, [commitmentId]);
  return true;
}

/** Erogazione al completamento dell'acquisto: pagamento diretto al fornitore, piano francese, rate schedulate. Idempotente. */
export async function disburseToSupplier(tx: Tx, commitmentId: string, at: Date): Promise<string> {
  const c = await maybeOne<{ id: string; world_id: string; company_id: string; product: string; purpose: string; asset_account: string; asset_price_eur: string; principal_eur: string; own_share_eur: string; rate: string; annate: number; status: string }>(tx,
    'SELECT id, world_id, company_id, product, purpose, asset_account, asset_price_eur::text, principal_eur::text, own_share_eur::text, rate::text, annate, status FROM fin_loan_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
  if (!c) throw new DomainError('NOT_FOUND', 'Impegno inesistente');
  if (c.status === 'disbursed') return (await one<{ id: string }>(tx, 'SELECT id FROM fin_loans WHERE commitment_id = $1', [commitmentId])).id;
  if (c.status !== 'approved') throw new DomainError('CONFLICT', 'Impegno annullato');
  const w = await loadWorldV3522(tx, c.world_id);
  await lockOwnCash(tx, c.company_id);
  if (D(c.own_share_eur).gt(0)) await consumeCashReservation(tx, c.company_id, OWN_SHARE_SOURCE, c.id, c.own_share_eur);
  await postEntry(tx, { companyId: c.company_id, eventId: `loan:${c.id}`, postingKey: 'disburse', effectiveAt: at, description: `Acquisto finanziato (${c.purpose}): pagamento diretto al fornitore`,
    lines: [{ accountCode: c.asset_account, debit: c.asset_price_eur }, ...(D(c.own_share_eur).gt(0) ? [{ accountCode: '1000', credit: c.own_share_eur }] : []), { accountCode: LOAN_ACCOUNT, credit: c.principal_eur }] });
  const seasonH = w.reg.param<number>('clock.season_real_h');
  const plan = amortizationPlan(D(c.principal_eur), Number(c.rate), c.annate, at, seasonH);
  const loan = await one<{ id: string }>(tx, `INSERT INTO fin_loans(world_id, company_id, commitment_id, product, purpose, principal_eur, rate, annate, installment_eur, outstanding_eur, disbursed_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$6,$10) RETURNING id`, [c.world_id, c.company_id, c.id, c.product, c.purpose, c.principal_eur, c.rate, c.annate, plan[0]!.installmentEur, at]);
  for (const r of plan) {
    await tx.query('INSERT INTO fin_loan_installments(loan_id, n, due_at, principal_eur, interest_eur) VALUES ($1,$2,$3,$4,$5)', [loan.id, r.n, r.dueAt, r.principalEur, r.interestEur]);
    await scheduleEvent(tx, { worldId: c.world_id, companyId: c.company_id, type: 'LOAN_PAYMENT', ...eventSpec('LOAN_PAYMENT'), executeAt: new Date(r.dueAt), payload: { loanId: loan.id, n: r.n }, idempotencyKey: `loan:${loan.id}:${r.n}` });
  }
  await tx.query(`UPDATE fin_loan_commitments SET status = 'disbursed', disbursed_at = $2 WHERE id = $1`, [c.id, at]);
  return loan.id;
}

/** Rata alla scadenza (evento LOAN_PAYMENT, idempotente). Liquidità propria insufficiente → rata scaduta, un tentativo a fine grace. */
export async function payInstallment(tx: Tx, loanId: string, n: number, at: Date, mode: 'event' | 'manual' = 'event'): Promise<'paid' | 'overdue' | 'noop'> {
  const loan = await maybeOne<{ id: string; world_id: string; company_id: string; status: string; annate: number }>(tx, 'SELECT id, world_id, company_id, status, annate FROM fin_loans WHERE id = $1 FOR UPDATE', [loanId]);
  if (!loan || loan.status !== 'active') return 'noop';
  const i = await one<{ due_at: Date; principal_eur: string; interest_eur: string; status: string }>(tx, 'SELECT due_at, principal_eur::text, interest_eur::text, status FROM fin_loan_installments WHERE loan_id = $1 AND n = $2', [loanId, n]);
  if (i.status === 'paid' || i.status === 'cancelled') return 'noop';
  if (at.getTime() < i.due_at.getTime() && mode === 'event') return 'noop';
  const amount = D(i.principal_eur).plus(i.interest_eur);
  const free = await lockOwnCash(tx, loan.company_id);
  if (free.lt(amount)) {
    if (mode === 'manual') throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per la rata', { required: money(amount), available: money(free) });
    if (i.status === 'scheduled') {
      await tx.query(`UPDATE fin_loan_installments SET status = 'overdue' WHERE loan_id = $1 AND n = $2`, [loanId, n]);
      const w = await loadWorldV3522(tx, loan.world_id);
      const retry = new Date(i.due_at.getTime() + w.reg.param<number>('finance.grace_h') * 3_600_000);
      await scheduleEvent(tx, { worldId: loan.world_id, companyId: loan.company_id, type: 'LOAN_PAYMENT', ...eventSpec('LOAN_PAYMENT'), executeAt: retry, payload: { loanId, n }, idempotencyKey: `loan:${loanId}:${n}:grace` });
    }
    return 'overdue';
  }
  await postEntry(tx, { companyId: loan.company_id, eventId: `loan:${loanId}:${n}`, postingKey: 'installment', effectiveAt: at, description: `Rata ${n}/${loan.annate} del finanziamento`,
    lines: [{ accountCode: LOAN_ACCOUNT, debit: i.principal_eur }, ...(D(i.interest_eur).gt(0) ? [{ accountCode: INTEREST_ACCOUNT, debit: i.interest_eur }] : []), { accountCode: '1000', credit: money(amount) }] });
  await tx.query(`UPDATE fin_loan_installments SET status = 'paid', paid_at = $3 WHERE loan_id = $1 AND n = $2`, [loanId, n, at]);
  const left = await one<{ out: string; open: number }>(tx, `UPDATE fin_loans SET outstanding_eur = outstanding_eur - $2 WHERE id = $1 RETURNING outstanding_eur::text AS out,
    (SELECT count(*)::int FROM fin_loan_installments WHERE loan_id = $1 AND status IN ('scheduled','overdue')) AS open`, [loanId, i.principal_eur]);
  if (left.open === 0) { if (!D(left.out).eq(0)) throw new Error('Residuo non nullo a piano concluso'); await tx.query(`UPDATE fin_loans SET status = 'repaid', closed_at = $2 WHERE id = $1`, [loanId, at]); }
  return 'paid';
}

async function earlyQuoteRow(q: Queryable, loanId: string, at: Date) {
  const l = await maybeOne<{ id: string; world_id: string; company_id: string; status: string; rate: string; outstanding_eur: string; disbursed_at: Date }>(q,
    'SELECT id, world_id, company_id, status, rate::text, outstanding_eur::text, disbursed_at FROM fin_loans WHERE id = $1', [loanId]);
  if (!l) throw new DomainError('NOT_FOUND', 'Finanziamento inesistente');
  const w = await loadWorldV3522(q, l.world_id);
  const last = await one<{ last: Date | null; overdue_int: string }>(q, `SELECT max(due_at) FILTER (WHERE due_at <= $2) AS last,
    coalesce(sum(interest_eur) FILTER (WHERE status = 'overdue'),0)::text AS overdue_int FROM fin_loan_installments WHERE loan_id = $1`, [loanId, at]);
  const quote = earlyRepaymentQuote({ outstanding: D(l.outstanding_eur), rate: Number(l.rate), lastDueOrStart: last.last ?? l.disbursed_at, at, seasonRealH: w.reg.param<number>('clock.season_real_h'),
    overdue: D(last.overdue_int), feeRate: w.reg.param<number>('finance.early_repayment_fee') });
  return { l, quote };
}
export async function earlyRepaymentPreview(q: Queryable, companyId: string, loanId: string, at: Date) {
  const { l, quote } = await earlyQuoteRow(q, loanId, at);
  if (l.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Finanziamento inesistente');
  if (l.status !== 'active') throw new DomainError('CONFLICT', 'Finanziamento già estinto');
  return { loanId, ...quote, note: 'Rimborso anticipato senza penale (finance.early_repayment_fee); interessi maturati pro rata dall’ultima scadenza.' };
}
/** Rimborso anticipato integrale (estinzione del gravame). Idempotente: un finanziamento estinto non si rimborsa due volte. */
export async function earlyRepay(tx: Tx, companyId: string, loanId: string, at: Date) {
  const lk = await maybeOne<{ company_id: string; status: string }>(tx, 'SELECT company_id, status FROM fin_loans WHERE id = $1 FOR UPDATE', [loanId]);
  if (!lk || lk.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Finanziamento inesistente');
  if (lk.status !== 'active') return { loanId, repaid: true, created: false };
  const { quote } = await earlyQuoteRow(tx, loanId, at);
  const free = await lockOwnCash(tx, companyId);
  if (free.lt(quote.totalEur)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per il rimborso anticipato', { required: quote.totalEur, available: money(free) });
  const charges = D(quote.accruedInterestEur).plus(quote.overdueEur).plus(quote.feeEur);
  await postEntry(tx, { companyId, eventId: `loan:${loanId}:early`, postingKey: 'early_repayment', effectiveAt: at, description: 'Rimborso anticipato del finanziamento',
    lines: [{ accountCode: LOAN_ACCOUNT, debit: quote.outstandingEur }, ...(charges.gt(0) ? [{ accountCode: INTEREST_ACCOUNT, debit: money(charges) }] : []), { accountCode: '1000', credit: quote.totalEur }] });
  await tx.query(`UPDATE fin_loan_installments SET status = CASE WHEN status = 'overdue' THEN 'paid' ELSE 'cancelled' END, paid_at = CASE WHEN status = 'overdue' THEN $2::timestamptz ELSE NULL END
    WHERE loan_id = $1 AND status IN ('scheduled','overdue')`, [loanId, at]);
  await tx.query(`UPDATE fin_loans SET outstanding_eur = 0, status = 'early_repaid', closed_at = $2 WHERE id = $1`, [loanId, at]);
  return { loanId, repaid: true, created: true, paidEur: quote.totalEur };
}

// ------------------------------------------------------------------------------------------------ viste
export async function loansView(q: Queryable, companyId: string) {
  const loans = await many<{ id: string; product: string; purpose: string; principal_eur: string; rate: string; annate: number; installment_eur: string; outstanding_eur: string; disbursed_at: Date; status: string; next_due: Date | null; overdue: number }>(q,
    `SELECT l.id, l.product, l.purpose, l.principal_eur::text, l.rate::text, l.annate, l.installment_eur::text, l.outstanding_eur::text, l.disbursed_at, l.status,
            (SELECT min(due_at) FROM fin_loan_installments i WHERE i.loan_id = l.id AND i.status = 'scheduled') AS next_due,
            (SELECT count(*)::int FROM fin_loan_installments i WHERE i.loan_id = l.id AND i.status = 'overdue') AS overdue
       FROM fin_loans l WHERE l.company_id = $1 ORDER BY l.disbursed_at DESC, l.id`, [companyId]);
  const commitments = await many<{ id: string; purpose: string; principal_eur: string; own_share_eur: string; approved_at: Date }>(q,
    `SELECT id, purpose, principal_eur::text, own_share_eur::text, approved_at FROM fin_loan_commitments WHERE company_id = $1 AND status = 'approved' ORDER BY approved_at`, [companyId]);
  return { loans: loans.map((l) => ({ id: l.id, product: l.product, purpose: l.purpose, principalEur: l.principal_eur, rate: Number(l.rate), annate: l.annate, installmentEur: l.installment_eur, outstandingEur: l.outstanding_eur,
      disbursedAt: l.disbursed_at.toISOString(), status: l.status, nextDueAt: l.next_due?.toISOString() ?? null, overdueInstallments: l.overdue })),
    commitments: commitments.map((c) => ({ id: c.id, purpose: c.purpose, principalEur: c.principal_eur, ownShareEur: c.own_share_eur, approvedAt: c.approved_at.toISOString() })) };
}
export async function loanDetail(q: Queryable, companyId: string, loanId: string, at: Date) {
  const l = await maybeOne<{ id: string; company_id: string; product: string; purpose: string; principal_eur: string; rate: string; annate: number; installment_eur: string; outstanding_eur: string; disbursed_at: Date; status: string; closed_at: Date | null }>(q,
    'SELECT id, company_id, product, purpose, principal_eur::text, rate::text, annate, installment_eur::text, outstanding_eur::text, disbursed_at, status, closed_at FROM fin_loans WHERE id = $1', [loanId]);
  if (!l || l.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Finanziamento inesistente');
  const inst = await many<{ n: number; due_at: Date; principal_eur: string; interest_eur: string; status: string; paid_at: Date | null }>(q,
    'SELECT n, due_at, principal_eur::text, interest_eur::text, status, paid_at FROM fin_loan_installments WHERE loan_id = $1 ORDER BY n', [loanId]);
  let out = D(l.principal_eur);
  return { id: l.id, product: l.product, purpose: l.purpose, principalEur: l.principal_eur, rate: Number(l.rate), annate: l.annate, installmentEur: l.installment_eur, outstandingEur: l.outstanding_eur,
    disbursedAt: l.disbursed_at.toISOString(), status: l.status, closedAt: l.closed_at?.toISOString() ?? null,
    installments: inst.map((i) => { out = out.minus(i.principal_eur); return { n: i.n, dueAt: i.due_at.toISOString(), principalEur: i.principal_eur, interestEur: i.interest_eur, installmentEur: money(D(i.principal_eur).plus(i.interest_eur)), plannedOutstandingEur: money(out), status: i.status, paidAt: i.paid_at?.toISOString() ?? null }; }),
    early: l.status === 'active' ? await earlyRepaymentPreview(q, companyId, loanId, at) : null };
}
/** Riconciliazione: 2100 = capitale residuo dei finanziamenti attivi; quota propria prenotata = impegni approvati. */
export async function loanReconciliation(q: Queryable, companyId: string) {
  const r = await one<{ acc: string; out: string; res: string; own: string }>(q, `SELECT
    coalesce((SELECT balance FROM accounts WHERE company_id = $1 AND code = '2100'),0)::text AS acc,
    (SELECT coalesce(sum(outstanding_eur),0) FROM fin_loans WHERE company_id = $1 AND status = 'active')::text AS out,
    (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND source_type = 'loan_own_share' AND state = 'active')::text AS res,
    (SELECT coalesce(sum(own_share_eur),0) FROM fin_loan_commitments WHERE company_id = $1 AND status = 'approved')::text AS own`, [companyId]);
  return { ledgerEur: money(D(r.acc)), subledgerEur: money(D(r.out)), ok: D(r.acc).eq(r.out) && D(r.res).eq(r.own), reservedOwnShareEur: money(D(r.res)), commitmentsOwnShareEur: money(D(r.own)) };
}
