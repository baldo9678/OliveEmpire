/**
 * M08-S02/S03 — Finanziamenti (Master §13; UX OE-030, OE-088, OE-090). Mutuo immobiliare e finanziamento strumentale:
 *
 * - Richiesta integrata nell'acquisto: preventivo → verifica con le regole approvate (3.5.22.10: rating corrente,
 *   cap sul patrimonio prudenziale, LTV, durata e vita utile, garanzia sul bene finanziato, DSCR prospettico, stato del
 *   credito) → approvazione o rifiuto motivato. Nessuna approvazione di prova: esiste un solo percorso, quello delle regole.
 * - Approvazione → impegno bancario (nel cap come «impegno approvato non erogato»), garanzia riservata, quota propria
 *   prenotata sulla cassa propria (mai sul fido).
 * - Erogazione diretta al fornitore in unica soluzione al completamento dell'acquisto, con nuova verifica della
 *   garanzia: l'acquisto registra il bene; la contropartita è 1000 quota propria + 2100 capitale. Nessun SAL.
 * - Tasso fisso contrattuale, piano francese con rata per annata (`LOAN_PAYMENT`, recupero offline).
 * - Rata non pagabile: scaduta, interessi rilevati per competenza (5750 / 2100), un nuovo tentativo a fine grace.
 * - Rimborso anticipato: residuo + interessi scaduti + interessi maturati pro rata + `finance.early_repayment_fee`.
 * - Piano di rientro dopo la grace (`finance.restructure_annate`, `finance.restructure_rate`): nuove rate in luogo
 *   delle rate scadute, nessuna liquidità nuova, nessun nuovo credito durante il piano.
 * - Estinzione → garanzia liberata. Un bene gravato non si cede finché il finanziamento non è estinto.
 */
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  amortizationPlan, capCommitted, defaultFinancingDuration, earlyRepaymentQuote, eventSpec, loanQuote, maxFinanceablePrincipal, purposeProduct, quoteApprovable, restructuringPlan,
  type CollateralInput, type CollateralKind, type CreditContext, type LoanQuote,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522, type WorldV3522 } from './context';
import { annualDebtService, averageOperatingCashFlow, creditEquityBase, creditRulesActive, creditStateBlocks, currentRating, refreshCreditStatus, startupContractualFlows } from './credit';
import { commercialV11C } from './commercial-policy';
import { cfoDiscountPp, m09s02Active } from './management';
import { consumeCashReservation, releaseCashReservation, reserveCashV3522 } from './reservations';

const money = (d: Decimal) => toMoneyString(d);
export const LOAN_ACCOUNT = '2100'; export const INTEREST_ACCOUNT = '5750';
const OWN_SHARE_SOURCE = 'loan_own_share';
type Line = { accountCode: string; debit?: string; credit?: string };

/** Esposizione bancaria per il cap: capitale residuo + fido concesso (una volta) + impegni approvati + ristrutturazioni. */
export async function bankExposure(q: Queryable, companyId: string) {
  const r = await one<{ loans: string; restr: string; commitments: string; own: string; rg: string; ru: string }>(q, `SELECT
      (SELECT coalesce(sum(outstanding_eur),0) FROM fin_loans WHERE company_id = $1 AND status = 'active' AND product <> 'restructuring')::text AS loans,
      (SELECT coalesce(sum(outstanding_eur),0) FROM fin_loans WHERE company_id = $1 AND status = 'active' AND product = 'restructuring')::text AS restr,
      (SELECT coalesce(sum(principal_eur),0) FROM fin_loan_commitments WHERE company_id = $1 AND status = 'approved')::text AS commitments,
      (SELECT coalesce(sum(own_share_eur),0) FROM fin_loan_commitments WHERE company_id = $1 AND status = 'approved')::text AS own,
      (SELECT coalesce(sum(granted_eur),0) FROM fin_revolving WHERE company_id = $1 AND status = 'active')::text AS rg,
      (SELECT coalesce(sum(used_eur),0) FROM fin_revolving WHERE company_id = $1 AND status = 'active')::text AS ru`, [companyId]);
  const loans = D(r.loans); const commitments = D(r.commitments); const restructured = D(r.restr);
  const rg = D(r.rg); const ru = D(r.ru); const rgCap = ru.gt(rg) ? ru : rg; // fido concesso intero (l'utilizzo oltre il concesso alla revisione resta impegnato)
  return { loansOutstanding: loans, commitments, ownShareReserved: D(r.own), revolvingGranted: rg, revolvingUsed: ru, restructured,
    committed: capCommitted({ loansOutstanding: loans, revolvingGranted: rgCap, revolvingUsed: ru, commitments, restructured }) };
}

// ------------------------------------------------------------------------------------------------ verifica del credito
export interface FinancingRequest { principalEur: string; annate: number }
export interface FinancedPurchase {
  purpose: string; assetAccount: '1500' | '1510' | '1520' | '1530'; sourceType: string; sourceRef: string; assetPriceEur: string; assetLifeAnnate: number | null; assetLifeNote?: string | null;
  collateral: Omit<CollateralInput, 'alreadyEncumbered' | 'priceEur'> & { assetRef: string; componentRef: string };
}
async function encumbered(q: Queryable, kind: CollateralKind, componentRef: string): Promise<boolean> {
  return !!(await maybeOne(q, `SELECT 1 FROM fin_collateral WHERE kind = $1 AND component_ref = $2 AND status <> 'released'`, [kind, componentRef]));
}
/** Contesto del credito per l'azienda: rating corrente, patrimonio prudenziale, impegnato, DSCR, garanzia, blocchi di stato. */
export async function creditContext(q: Queryable, w: WorldV3522, companyId: string, at: Date, availableCash: Decimal, p: { collateral: CollateralInput | null; assetLifeAnnate: number | null; assetLifeNote?: string | null }): Promise<CreditContext> {
  const active = creditRulesActive(w);
  const rating = await currentRating(q, w, companyId);
  const ocf = active ? await averageOperatingCashFlow(q, w, companyId) : { averageEur: null };
  const s11 = m09s02Active(w);
  const startup = active && s11 && ocf.averageEur === null ? await startupContractualFlows(q, w, companyId, at) : null;
  return { rating: rating.cls, ratingDynamic: active, prudentialEquityEur: await creditEquityBase(q, w, companyId), committedEur: (await bankExposure(q, companyId)).committed,
    availableCashEur: availableCash, averageOperatingCashFlow: ocf.averageEur, existingServiceEur: active ? await annualDebtService(q, w, companyId, at) : D(0),
    collateral: p.collateral, assetLifeAnnate: p.assetLifeAnnate, stateBlocks: active ? await creditStateBlocks(q, w, companyId, at) : [],
    cfoDiscountPp: await cfoDiscountPp(q, w, companyId), startup: startup ? { contractualNetFlowsEur: startup.eur, detail: startup.detail } : null, assetLifeNote: p.assetLifeNote ?? null,
    startupDscrWaiver: commercialV11C(w) };
}
async function contextFor(q: Queryable, w: WorldV3522, companyId: string, p: FinancedPurchase, at: Date, availableCash: Decimal) {
  const price = D(p.assetPriceEur);
  // escutibilità (M09-S01): il bene (o il terreno del rinnovo) non deve essere in vendita all'asta
  const onSale = !!(await maybeOne(q, `SELECT 1 FROM mkt_auctions WHERE asset_id::text = $1 AND status = 'active'`, [p.collateral.assetRef]));
  const col: CollateralInput = { ...p.collateral, priceEur: price, alreadyEncumbered: await encumbered(q, p.collateral.kind, p.collateral.componentRef), onSale };
  return creditContext(q, w, companyId, at, availableCash, { collateral: col, assetLifeAnnate: p.assetLifeAnnate, assetLifeNote: p.assetLifeNote ?? null });
}
async function quoteFor(q: Queryable, w: WorldV3522, companyId: string, p: FinancedPurchase, f: FinancingRequest, at: Date, availableCash: Decimal): Promise<LoanQuote> {
  return loanQuote(w.reg, { purpose: p.purpose, assetPriceEur: D(p.assetPriceEur), requestedEur: D(f.principalEur), durationAnnate: f.annate }, await contextFor(q, w, companyId, p, at, availableCash));
}
/**
 * Offerta predefinita all'acquisto (decisione del proprietario, 24/12/2026): durata più lunga ammessa e importo massimo
 * finanziabile secondo le regole del credito. Con `f` assente il preventivo parte da qui; il giocatore può ridurre o togliere.
 */
export async function financingDefaults(q: Queryable, w: WorldV3522, companyId: string, p: FinancedPurchase, at: Date, availableCash: Decimal, annate?: number): Promise<{ principalEur: string; annate: number }> {
  const n = annate ?? defaultFinancingDuration(w.reg, p.purpose, p.assetLifeAnnate);
  const max = maxFinanceablePrincipal(w.reg, { purpose: p.purpose, assetPriceEur: D(p.assetPriceEur), durationAnnate: n }, await contextFor(q, w, companyId, p, at, availableCash));
  return { principalEur: toMoneyString(max), annate: n };
}
/** Preventivo del finanziamento di un acquisto (nessuna scrittura). */
export async function financingQuote(q: Queryable, w: WorldV3522, companyId: string, p: FinancedPurchase, req: Partial<FinancingRequest>, at: Date, availableCash: Decimal) {
  const def = await financingDefaults(q, w, companyId, p, at, availableCash, req.annate);
  const f: FinancingRequest = { principalEur: req.principalEur ?? def.principalEur, annate: req.annate ?? def.annate };
  const quote = await quoteFor(q, w, companyId, p, f, at, availableCash);
  return { ...quote, maxFinanceableEur: def.principalEur, defaultAnnate: defaultFinancingDuration(w.reg, p.purpose, p.assetLifeAnnate), approvable: quoteApprovable(quote), plan: quote.rate !== null && quoteApprovable(quote) ? amortizationPlan(D(f.principalEur), quote.rate, f.annate, at, w.reg.param<number>('clock.season_real_h')) : null };
}
function refusal(quote: LoanQuote): DomainError {
  const reasons = [...quote.blocks.map((b) => b.reason), ...quote.checks.filter((c) => c.ok !== true).map((c) => `${c.label}: ${c.detail}`)];
  return new DomainError('ACTION_BLOCKED', `Finanziamento rifiutato: ${reasons.join('; ')}`, { reason: 'CREDIT_REFUSED', blocks: quote.blocks, checks: quote.checks.filter((c) => c.ok !== true) });
}
/**
 * Approvazione del finanziamento di un acquisto (nella transazione dell'acquisto, dopo i controlli del dominio):
 * impegno, garanzia riservata e prenotazione della quota propria. Idempotente per (azienda, acquisto). Rifiuto motivato.
 */
export async function commitFinancing(tx: Tx, worldId: string, companyId: string, p: FinancedPurchase, f: FinancingRequest, at: Date): Promise<{ commitmentId: string; ownShareEur: string; principalEur: string; quote: LoanQuote }> {
  const free = await lockOwnCash(tx, companyId); // serializza approvazioni e uscite dell'azienda prima del controllo d'idempotenza
  const prev = await maybeOne<{ id: string; own_share_eur: string; principal_eur: string; approval: { quote: LoanQuote } }>(tx,
    'SELECT id, own_share_eur::text, principal_eur::text, approval FROM fin_loan_commitments WHERE company_id = $1 AND source_type = $2 AND source_ref = $3', [companyId, p.sourceType, p.sourceRef]);
  if (prev) return { commitmentId: prev.id, ownShareEur: prev.own_share_eur, principalEur: prev.principal_eur, quote: prev.approval.quote };
  const w = await loadWorldV3522(tx, worldId);
  const quote = await quoteFor(tx, w, companyId, p, f, at, free);
  if (!quoteApprovable(quote)) throw refusal(quote);
  const c = await one<{ id: string }>(tx, `INSERT INTO fin_loan_commitments(world_id, company_id, product, purpose, asset_account, source_type, source_ref, asset_price_eur, principal_eur, own_share_eur, rate, annate, rating, approval, approved_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [worldId, companyId, quote.product, p.purpose, p.assetAccount, p.sourceType, p.sourceRef, quote.assetPriceEur, quote.requestedEur, quote.ownShareEur, quote.rate, f.annate, quote.rating,
      JSON.stringify({ kind: 'rules', quote }), at]);
  await tx.query(`INSERT INTO fin_collateral(world_id, company_id, commitment_id, kind, asset_ref, component_ref, value_eur, ltv, financeable_eur, status, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'reserved',$10)`, [worldId, companyId, c.id, p.collateral.kind, p.collateral.assetRef, p.collateral.componentRef, quote.collateralValueEur, quote.ltvMax, quote.collateralFinanceableEur, at]);
  if (D(quote.ownShareEur).gt(0)) await reserveCashV3522(tx, { worldId, companyId, sourceType: OWN_SHARE_SOURCE, sourceId: c.id, amount: quote.ownShareEur });
  return { commitmentId: c.id, ownShareEur: quote.ownShareEur, principalEur: quote.requestedEur, quote };
}
/** Annullamento dell'acquisto prima dell'erogazione: impegno annullato, garanzia liberata, quota propria liberata. */
export async function cancelCommitment(tx: Tx, commitmentId: string, at: Date): Promise<boolean> {
  const c = await maybeOne<{ company_id: string; status: string; own_share_eur: string }>(tx, 'SELECT company_id, status, own_share_eur::text FROM fin_loan_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
  if (!c || c.status !== 'approved') return false;
  if (D(c.own_share_eur).gt(0)) await releaseCashReservation(tx, c.company_id, OWN_SHARE_SOURCE, commitmentId);
  await tx.query(`UPDATE fin_loan_commitments SET status = 'cancelled' WHERE id = $1`, [commitmentId]);
  await tx.query(`UPDATE fin_collateral SET status = 'released', released_at = $2 WHERE commitment_id = $1`, [commitmentId, at]);
  return true;
}
export async function scheduleInstallments(tx: Tx, worldId: string, companyId: string, loanId: string, plan: ReturnType<typeof amortizationPlan>) {
  for (const r of plan) {
    await tx.query('INSERT INTO fin_loan_installments(loan_id, n, due_at, principal_eur, interest_eur) VALUES ($1,$2,$3,$4,$5)', [loanId, r.n, r.dueAt, r.principalEur, r.interestEur]);
    await scheduleEvent(tx, { worldId, companyId, type: 'LOAN_PAYMENT', ...eventSpec('LOAN_PAYMENT'), executeAt: new Date(r.dueAt), payload: { loanId, n: r.n }, idempotencyKey: `loan:${loanId}:${r.n}` });
  }
}
/**
 * Regolamento di un acquisto al completamento. Con impegno approvato: nuova verifica della garanzia (bene di proprietà,
 * non già gravato, valore finanziabile), consumo della quota propria, erogazione diretta al fornitore, piano e rate;
 * restituisce le righe d'avere (1000 quota propria + 2100 capitale). Senza impegno: pagamento in contanti dalla
 * prenotazione dell'acquisto (`cash`) o dalla liquidità libera. Idempotente per (azienda, acquisto).
 */
export async function settlePurchase(tx: Tx, i: { companyId: string; sourceType: string; sourceRef: string; totalEur: string; at: Date; cash: { sourceType: string; sourceId: string } | null; verify: { owned: boolean } }): Promise<{ lines: Line[]; loanId: string | null }> {
  const c = await maybeOne<{ id: string; world_id: string; company_id: string; product: string; purpose: string; asset_price_eur: string; principal_eur: string; own_share_eur: string; rate: string; annate: number; status: string }>(tx,
    `SELECT id, world_id, company_id, product, purpose, asset_price_eur::text, principal_eur::text, own_share_eur::text, rate::text, annate, status FROM fin_loan_commitments
      WHERE company_id = $1 AND source_type = $2 AND source_ref = $3 FOR UPDATE`, [i.companyId, i.sourceType, i.sourceRef]);
  if (!c || c.status === 'cancelled') {
    if (i.cash) await consumeCashReservation(tx, i.companyId, i.cash.sourceType, i.cash.sourceId, i.totalEur);
    return { lines: [{ accountCode: '1000', credit: i.totalEur }], loanId: null };
  }
  if (c.status === 'disbursed') throw new DomainError('ACTION_BLOCKED', 'Acquisto già regolato con il finanziamento');
  if (!D(c.asset_price_eur).eq(i.totalEur)) throw new DomainError('ACTION_BLOCKED', 'Prezzo del bene diverso da quello approvato: nessuna erogazione', { reason: 'COLLATERAL_MISMATCH' });
  const col = await one<{ id: string; kind: string; value_eur: string; financeable_eur: string; status: string; component_ref: string }>(tx,
    'SELECT id, kind, value_eur::text, financeable_eur::text, status, component_ref FROM fin_collateral WHERE commitment_id = $1 FOR UPDATE', [c.id]);
  // seconda verifica della garanzia prima dell'erogazione
  const dup = await maybeOne(tx, `SELECT 1 FROM fin_collateral WHERE kind = $1 AND component_ref = $2 AND status <> 'released' AND id <> $3`, [col.kind, col.component_ref, col.id]);
  const assetRef = (await one<{ a: string }>(tx, 'SELECT asset_ref AS a FROM fin_collateral WHERE id = $1', [col.id])).a;
  const onSale = !!(await maybeOne(tx, `SELECT 1 FROM mkt_auctions WHERE asset_id::text = $1 AND status = 'active'`, [assetRef]));
  if (!i.verify.owned || dup || onSale || col.status !== 'reserved' || D(c.principal_eur).gt(col.financeable_eur))
    throw new DomainError('ACTION_BLOCKED', 'Garanzia non più verificata all’erogazione: finanziamento non erogabile', { reason: 'COLLATERAL_RECHECK_FAILED' });
  const w = await loadWorldV3522(tx, c.world_id);
  if (D(c.own_share_eur).gt(0)) await consumeCashReservation(tx, c.company_id, OWN_SHARE_SOURCE, c.id, c.own_share_eur);
  const plan = amortizationPlan(D(c.principal_eur), Number(c.rate), c.annate, i.at, w.reg.param<number>('clock.season_real_h'));
  const loan = await one<{ id: string }>(tx, `INSERT INTO fin_loans(world_id, company_id, commitment_id, product, purpose, principal_eur, rate, annate, installment_eur, outstanding_eur, disbursed_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$6,$10) RETURNING id`, [c.world_id, c.company_id, c.id, c.product, c.purpose, c.principal_eur, c.rate, c.annate, plan[0]!.installmentEur, i.at]);
  await scheduleInstallments(tx, c.world_id, c.company_id, loan.id, plan);
  await tx.query(`UPDATE fin_loan_commitments SET status = 'disbursed', disbursed_at = $2 WHERE id = $1`, [c.id, i.at]);
  await tx.query(`UPDATE fin_collateral SET status = 'active', loan_id = $2 WHERE id = $1`, [col.id, loan.id]);
  return { lines: [...(D(c.own_share_eur).gt(0) ? [{ accountCode: '1000', credit: c.own_share_eur }] : []), { accountCode: LOAN_ACCOUNT, credit: c.principal_eur }], loanId: loan.id };
}
/**
 * MIG-DISC-36 (3.5.22.11): importo esatto di estinzione dei finanziamenti garantiti da un bene (capitale residuo
 * comprese le quote delle rate scadute contate una sola volta, interessi scaduti, pro rata, penale da parametro).
 */
export async function payoffForAsset(q: Queryable, assetRef: string, at: Date) {
  const loans = await many<{ loan_id: string }>(q, `SELECT DISTINCT c.loan_id FROM fin_collateral c JOIN fin_loans l ON l.id = c.loan_id WHERE c.asset_ref = $1 AND c.status = 'active' AND l.status = 'active' ORDER BY c.loan_id`, [assetRef]);
  const pending = await maybeOne(q, `SELECT 1 FROM fin_collateral WHERE asset_ref = $1 AND status = 'reserved'`, [assetRef]);
  let total = D(0); const items: Array<{ loanId: string; totalEur: string }> = [];
  for (const l of loans) { const { quote } = await earlyQuoteRow(q, l.loan_id, at); total = total.plus(quote.totalEur); items.push({ loanId: l.loan_id, totalEur: quote.totalEur }); }
  return { totalEur: total, items, pendingCommitment: !!pending };
}
/** Un bene gravato da garanzia non si cede: estinguere prima il finanziamento (Master §13: estinzione del gravame). */
export async function encumbranceBlocker(q: Queryable, assetRef: string): Promise<string | null> {
  const r = await maybeOne<{ n: number }>(q, `SELECT count(*)::int AS n FROM fin_collateral WHERE asset_ref = $1 AND status <> 'released'`, [assetRef]);
  return r && r.n > 0 ? 'Bene gravato da garanzia bancaria: estinguere prima il finanziamento (rimborso anticipato)' : null;
}
async function closeLoan(tx: Tx, loanId: string, status: 'repaid' | 'early_repaid', at: Date) {
  await tx.query(`UPDATE fin_loans SET status = $2, outstanding_eur = 0, closed_at = $3 WHERE id = $1`, [loanId, status, at]);
  await tx.query(`UPDATE fin_collateral SET status = 'released', released_at = $2 WHERE loan_id = $1 AND status <> 'released'`, [loanId, at]);
}

// ------------------------------------------------------------------------------------------------ rate
/** Rata alla scadenza (evento LOAN_PAYMENT, idempotente). Senza liquidità: scaduta, interessi per competenza, un tentativo a fine grace. */
export async function payInstallment(tx: Tx, loanId: string, n: number, at: Date, mode: 'event' | 'manual' = 'event'): Promise<'paid' | 'overdue' | 'noop'> {
  const loan = await maybeOne<{ id: string; world_id: string; company_id: string; status: string; annate: number }>(tx, 'SELECT id, world_id, company_id, status, annate FROM fin_loans WHERE id = $1 FOR UPDATE', [loanId]);
  if (!loan || loan.status !== 'active') return 'noop';
  const i = await one<{ due_at: Date; principal_eur: string; interest_eur: string; status: string; interest_accrued_at: Date | null }>(tx,
    'SELECT due_at, principal_eur::text, interest_eur::text, status, interest_accrued_at FROM fin_loan_installments WHERE loan_id = $1 AND n = $2 FOR UPDATE', [loanId, n]);
  if (i.status !== 'scheduled' && i.status !== 'overdue') return 'noop';
  if (at.getTime() < i.due_at.getTime() && mode === 'event') return 'noop';
  const amount = D(i.principal_eur).plus(i.interest_eur);
  const free = await lockOwnCash(tx, loan.company_id);
  if (free.lt(amount)) {
    if (mode === 'manual') throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per la rata', { required: money(amount), available: money(free) });
    if (i.status === 'scheduled') {
      await tx.query(`UPDATE fin_loan_installments SET status = 'overdue', interest_accrued_at = CASE WHEN interest_eur > 0 THEN $3::timestamptz END WHERE loan_id = $1 AND n = $2`, [loanId, n, i.due_at]);
      if (D(i.interest_eur).gt(0)) await postEntry(tx, { companyId: loan.company_id, eventId: `loan:${loanId}:${n}`, postingKey: 'interest_accrual', effectiveAt: i.due_at,
        description: `Interessi scaduti della rata ${n}/${loan.annate} (competenza)`, lines: [{ accountCode: INTEREST_ACCOUNT, debit: i.interest_eur }, { accountCode: LOAN_ACCOUNT, credit: i.interest_eur }] });
      const w = await loadWorldV3522(tx, loan.world_id);
      const retry = new Date(i.due_at.getTime() + w.reg.param<number>('finance.grace_h') * 3_600_000);
      await scheduleEvent(tx, { worldId: loan.world_id, companyId: loan.company_id, type: 'LOAN_PAYMENT', ...eventSpec('LOAN_PAYMENT'), executeAt: retry, payload: { loanId, n }, idempotencyKey: `loan:${loanId}:${n}:grace` });
    }
    await refreshCreditStatus(tx, loan.world_id, loan.company_id, at);
    return 'overdue';
  }
  const accrued = i.interest_accrued_at !== null;
  await postEntry(tx, { companyId: loan.company_id, eventId: `loan:${loanId}:${n}`, postingKey: 'installment', effectiveAt: at, description: `Rata ${n}/${loan.annate} del finanziamento`,
    lines: accrued ? [{ accountCode: LOAN_ACCOUNT, debit: money(amount) }, { accountCode: '1000', credit: money(amount) }]
      : [{ accountCode: LOAN_ACCOUNT, debit: i.principal_eur }, ...(D(i.interest_eur).gt(0) ? [{ accountCode: INTEREST_ACCOUNT, debit: i.interest_eur }] : []), { accountCode: '1000', credit: money(amount) }] });
  await tx.query(`UPDATE fin_loan_installments SET status = 'paid', paid_at = $3 WHERE loan_id = $1 AND n = $2`, [loanId, n, at]);
  const left = await one<{ out: string; open: number }>(tx, `UPDATE fin_loans SET outstanding_eur = outstanding_eur - $2 WHERE id = $1 RETURNING outstanding_eur::text AS out,
    (SELECT count(*)::int FROM fin_loan_installments WHERE loan_id = $1 AND status IN ('scheduled','overdue')) AS open`, [loanId, i.principal_eur]);
  if (left.open === 0) { if (!D(left.out).eq(0)) throw new Error('Residuo non nullo a piano concluso'); await closeLoan(tx, loanId, 'repaid', at); }
  if (i.status === 'overdue') await refreshCreditStatus(tx, loan.world_id, loan.company_id, at);
  return 'paid';
}

// ------------------------------------------------------------------------------------------------ rimborso anticipato
async function earlyQuoteRow(q: Queryable, loanId: string, at: Date) {
  const l = await maybeOne<{ id: string; world_id: string; company_id: string; status: string; rate: string; outstanding_eur: string; disbursed_at: Date }>(q,
    'SELECT id, world_id, company_id, status, rate::text, outstanding_eur::text, disbursed_at FROM fin_loans WHERE id = $1', [loanId]);
  if (!l) throw new DomainError('NOT_FOUND', 'Finanziamento inesistente');
  const w = await loadWorldV3522(q, l.world_id);
  const last = await one<{ last: Date | null; int_accr: string; int_open: string }>(q, `SELECT max(due_at) FILTER (WHERE due_at <= $2 AND status <> 'cancelled') AS last,
    coalesce(sum(interest_eur) FILTER (WHERE status = 'overdue' AND interest_accrued_at IS NOT NULL),0)::text AS int_accr,
    coalesce(sum(interest_eur) FILTER (WHERE status = 'overdue' AND interest_accrued_at IS NULL),0)::text AS int_open FROM fin_loan_installments WHERE loan_id = $1`, [loanId, at]);
  const quote = earlyRepaymentQuote({ outstanding: D(l.outstanding_eur), rate: Number(l.rate), lastDueOrStart: last.last ?? l.disbursed_at, at, seasonRealH: w.reg.param<number>('clock.season_real_h'),
    overdue: D(last.int_accr).plus(last.int_open), feeRate: w.reg.param<number>('finance.early_repayment_fee') });
  return { l, quote, overdueInterestAccrued: D(last.int_accr) };
}
export async function earlyRepaymentPreview(q: Queryable, companyId: string, loanId: string, at: Date) {
  const { l, quote } = await earlyQuoteRow(q, loanId, at);
  if (l.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Finanziamento inesistente');
  if (l.status !== 'active') throw new DomainError('ACTION_BLOCKED', 'Finanziamento già estinto');
  return { loanId, ...quote, note: 'Capitale residuo (comprese le quote capitale delle rate scadute, contate una sola volta) + interessi scaduti + interessi maturati pro rata dall’ultima scadenza; nessuna penale (finance.early_repayment_fee).' };
}
/** Rimborso anticipato integrale (estinzione del gravame). Idempotente: un finanziamento estinto non si rimborsa due volte. */
export async function earlyRepay(tx: Tx, companyId: string, loanId: string, at: Date) {
  const lk = await maybeOne<{ company_id: string; status: string; world_id: string }>(tx, 'SELECT company_id, status, world_id FROM fin_loans WHERE id = $1 FOR UPDATE', [loanId]);
  if (!lk || lk.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Finanziamento inesistente');
  if (lk.status !== 'active') return { loanId, repaid: true, created: false };
  const { quote, overdueInterestAccrued } = await earlyQuoteRow(tx, loanId, at);
  const free = await lockOwnCash(tx, companyId);
  if (free.lt(quote.totalEur)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per il rimborso anticipato', { required: quote.totalEur, available: money(free) });
  const toDebt = D(quote.outstandingEur).plus(overdueInterestAccrued);              // già in 2100 (capitale + interessi scaduti rilevati)
  const charges = D(quote.totalEur).minus(toDebt);                                  // pro rata + interessi scaduti non rilevati + penale
  await postEntry(tx, { companyId, eventId: `loan:${loanId}:early`, postingKey: 'early_repayment', effectiveAt: at, description: 'Rimborso anticipato del finanziamento',
    lines: [{ accountCode: LOAN_ACCOUNT, debit: money(toDebt) }, ...(charges.gt(0) ? [{ accountCode: INTEREST_ACCOUNT, debit: money(charges) }] : []), { accountCode: '1000', credit: quote.totalEur }] });
  await tx.query(`UPDATE fin_loan_installments SET status = CASE WHEN status = 'overdue' THEN 'paid' ELSE 'cancelled' END, paid_at = CASE WHEN status = 'overdue' THEN $2::timestamptz ELSE NULL END
    WHERE loan_id = $1 AND status IN ('scheduled','overdue')`, [loanId, at]);
  await closeLoan(tx, loanId, 'early_repaid', at);
  await refreshCreditStatus(tx, lk.world_id, companyId, at);
  return { loanId, repaid: true, created: true, paidEur: quote.totalEur };
}

// ------------------------------------------------------------------------------------------------ piano di rientro (OE-090)
async function restructurableInstallments(q: Queryable, w: WorldV3522, companyId: string, at: Date) {
  const cut = new Date(at.getTime() - w.reg.param<number>('finance.grace_h') * 3_600_000);
  return many<{ loan_id: string; n: number; principal_eur: string; interest_eur: string; due_at: Date; interest_accrued_at: Date | null }>(q,
    `SELECT i.loan_id, i.n, i.principal_eur::text, i.interest_eur::text, i.due_at, i.interest_accrued_at FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id
      WHERE l.company_id = $1 AND l.status = 'active' AND i.status = 'overdue' AND i.due_at <= $2 ORDER BY i.due_at, i.loan_id, i.n`, [companyId, cut]);
}
/** Preventivo del piano di rientro: rate bancarie scadute oltre la grace (capitale + interessi), durata nell'intervallo, tasso configurato. */
export async function restructuringPreview(q: Queryable, worldId: string, companyId: string, annate: number, at: Date) {
  const w = await loadWorldV3522(q, worldId);
  if (!creditRulesActive(w)) throw new DomainError('ACTION_BLOCKED', 'Snapshot del mondo anteriore alla 3.5.22.10: piano di rientro non attivabile', { reason: 'P0-21' });
  const items = await restructurableInstallments(q, w, companyId, at);
  const amount = items.reduce((a, x) => a.plus(x.principal_eur).plus(x.interest_eur), D(0));
  const [lo, hi] = w.reg.param<[number, number]>('finance.restructure_annate');
  if (!Number.isInteger(annate) || annate < lo || annate > hi) throw new DomainError('VALIDATION_ERROR', `Durata del piano fuori intervallo ${lo}–${hi} annate`);
  if (amount.lte(0)) return { eligible: false as const, reason: 'Nessuna rata bancaria scaduta oltre la grace', amountEur: '0.00', range: [lo, hi] as [number, number], rate: w.reg.param<number>('finance.restructure_rate'), items: [], plan: null };
  const p = restructuringPlan(w.reg, amount, annate, at);
  return { eligible: true as const, reason: null, amountEur: money(amount), range: p.range, rate: p.rate, annate, installmentEur: p.installmentEur, totalInterestEur: p.totalInterestEur,
    items: items.map((x) => ({ loanId: x.loan_id, n: x.n, dueAt: x.due_at.toISOString(), principalEur: x.principal_eur, interestEur: x.interest_eur })), plan: p.plan,
    note: 'Le rate scadute sono sostituite dal piano: nessuna liquidità nuova, nessun nuovo credito fino alla chiusura del piano. Debiti verso fornitori e imposte restano esigibili (nessuna regola di rientro approvata).' };
}
/** Attivazione del piano di rientro (idempotente per chiave). Nessuna scrittura contabile: il debito resta su 2100. */
export async function restructure(tx: Tx, worldId: string, companyId: string, annate: number, idempotencyKey: string, at: Date) {
  await lockOwnCash(tx, companyId);
  const prev = await maybeOne<{ id: string }>(tx, `SELECT id FROM fin_loans WHERE company_id = $1 AND product = 'restructuring' AND purpose = $2`, [companyId, `restructuring:${idempotencyKey}`]);
  if (prev) return { loanId: prev.id, created: false };
  const w = await loadWorldV3522(tx, worldId);
  const pv = await restructuringPreview(tx, worldId, companyId, annate, at);
  if (!pv.eligible) throw new DomainError('ACTION_BLOCKED', pv.reason, { reason: 'NOT_ELIGIBLE' });
  const plan = pv.plan!;
  const origins = [...new Set(pv.items.map((x) => x.loanId))];
  const loan = await one<{ id: string }>(tx, `INSERT INTO fin_loans(world_id, company_id, commitment_id, product, purpose, principal_eur, rate, annate, installment_eur, outstanding_eur, disbursed_at, restructured_from)
    VALUES ($1,$2,NULL,'restructuring',$3,$4,$5,$6,$7,$4,$8,$9) RETURNING id`, [worldId, companyId, `restructuring:${idempotencyKey}`, pv.amountEur, pv.rate, annate, plan[0]!.installmentEur, at, origins]);
  for (const x of await restructurableInstallments(tx, w, companyId, at)) {
    // interessi non ancora rilevati per competenza (rate scadute prima della 3.5.22.10): rilevati ora, entrano nel piano
    if (x.interest_accrued_at === null && D(x.interest_eur).gt(0)) await postEntry(tx, { companyId, eventId: `loan:${x.loan_id}:${x.n}`, postingKey: 'interest_accrual', effectiveAt: at,
      description: `Interessi scaduti della rata ${x.n} (competenza)`, lines: [{ accountCode: INTEREST_ACCOUNT, debit: x.interest_eur }, { accountCode: LOAN_ACCOUNT, credit: x.interest_eur }] });
    await tx.query(`UPDATE fin_loan_installments SET status = 'restructured', restructuring_id = $3, interest_accrued_at = coalesce(interest_accrued_at, $4) WHERE loan_id = $1 AND n = $2`, [x.loan_id, x.n, loan.id, at]);
    const left = await one<{ out: string; open: number }>(tx, `UPDATE fin_loans SET outstanding_eur = outstanding_eur - $2 WHERE id = $1 RETURNING outstanding_eur::text AS out,
      (SELECT count(*)::int FROM fin_loan_installments WHERE loan_id = $1 AND status IN ('scheduled','overdue')) AS open`, [x.loan_id, x.principal_eur]);
    if (left.open === 0 && D(left.out).eq(0)) { // tutte le rate residue nel piano: la garanzia passa al piano di rientro
      await tx.query(`UPDATE fin_loans SET status = 'repaid', closed_at = $2 WHERE id = $1`, [x.loan_id, at]);
      await tx.query(`UPDATE fin_collateral SET loan_id = $2 WHERE loan_id = $1 AND status = 'active'`, [x.loan_id, loan.id]);
    }
  }
  await scheduleInstallments(tx, worldId, companyId, loan.id, plan);
  await refreshCreditStatus(tx, worldId, companyId, at);
  return { loanId: loan.id, created: true };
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
  const collateral = await many<{ loan_id: string | null; commitment_id: string; kind: string; asset_ref: string; value_eur: string; ltv: string; financeable_eur: string; status: string }>(q,
    `SELECT loan_id, commitment_id, kind, asset_ref, value_eur::text, ltv::text, financeable_eur::text, status FROM fin_collateral WHERE company_id = $1 AND status <> 'released' ORDER BY created_at`, [companyId]);
  return { loans: loans.map((l) => ({ id: l.id, product: l.product, purpose: l.purpose.startsWith('restructuring:') ? 'restructuring' : l.purpose, principalEur: l.principal_eur, rate: Number(l.rate), annate: l.annate, installmentEur: l.installment_eur, outstandingEur: l.outstanding_eur,
      disbursedAt: l.disbursed_at.toISOString(), status: l.status, nextDueAt: l.next_due?.toISOString() ?? null, overdueInstallments: l.overdue })),
    commitments: commitments.map((c) => ({ id: c.id, purpose: c.purpose, principalEur: c.principal_eur, ownShareEur: c.own_share_eur, approvedAt: c.approved_at.toISOString() })),
    collateral: collateral.map((c) => ({ loanId: c.loan_id, commitmentId: c.commitment_id, kind: c.kind, assetRef: c.asset_ref, valueEur: c.value_eur, ltv: Number(c.ltv), financeableEur: c.financeable_eur, status: c.status })) };
}
export async function loanDetail(q: Queryable, companyId: string, loanId: string, at: Date) {
  const l = await maybeOne<{ id: string; company_id: string; product: string; purpose: string; principal_eur: string; rate: string; annate: number; installment_eur: string; outstanding_eur: string; disbursed_at: Date; status: string; closed_at: Date | null }>(q,
    'SELECT id, company_id, product, purpose, principal_eur::text, rate::text, annate, installment_eur::text, outstanding_eur::text, disbursed_at, status, closed_at FROM fin_loans WHERE id = $1', [loanId]);
  if (!l || l.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Finanziamento inesistente');
  const inst = await many<{ n: number; due_at: Date; principal_eur: string; interest_eur: string; status: string; paid_at: Date | null }>(q,
    'SELECT n, due_at, principal_eur::text, interest_eur::text, status, paid_at FROM fin_loan_installments WHERE loan_id = $1 ORDER BY n', [loanId]);
  const col = await maybeOne<{ kind: string; asset_ref: string; value_eur: string; ltv: string; financeable_eur: string; status: string }>(q,
    `SELECT kind, asset_ref, value_eur::text, ltv::text, financeable_eur::text, status FROM fin_collateral WHERE loan_id = $1`, [loanId]);
  let out = D(l.principal_eur);
  return { id: l.id, product: l.product, purpose: l.purpose.startsWith('restructuring:') ? 'restructuring' : l.purpose, principalEur: l.principal_eur, rate: Number(l.rate), annate: l.annate, installmentEur: l.installment_eur, outstandingEur: l.outstanding_eur,
    disbursedAt: l.disbursed_at.toISOString(), status: l.status, closedAt: l.closed_at?.toISOString() ?? null,
    collateral: col ? { kind: col.kind, assetRef: col.asset_ref, valueEur: col.value_eur, ltv: Number(col.ltv), financeableEur: col.financeable_eur, status: col.status } : null,
    installments: inst.map((i) => { out = out.minus(i.principal_eur); return { n: i.n, dueAt: i.due_at.toISOString(), principalEur: i.principal_eur, interestEur: i.interest_eur, installmentEur: money(D(i.principal_eur).plus(i.interest_eur)), plannedOutstandingEur: money(out), status: i.status, paidAt: i.paid_at?.toISOString() ?? null }; }),
    early: l.status === 'active' ? await earlyRepaymentPreview(q, companyId, loanId, at) : null };
}
/** Riconciliazione: 2100 = capitale residuo dei finanziamenti attivi + interessi scaduti rilevati; quota propria prenotata = impegni; garanzie coerenti. */
export async function loanReconciliation(q: Queryable, companyId: string) {
  const r = await one<{ acc: string; out: string; accr: string; res: string; own: string; col_bad: number }>(q, `SELECT
    coalesce((SELECT balance FROM accounts WHERE company_id = $1 AND code = '2100'),0)::text AS acc,
    (SELECT coalesce(sum(outstanding_eur),0) FROM fin_loans WHERE company_id = $1 AND status = 'active')::text AS out,
    (SELECT coalesce(sum(i.interest_eur),0) FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND l.status = 'active' AND i.status = 'overdue' AND i.interest_accrued_at IS NOT NULL)::text AS accr,
    (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND source_type = 'loan_own_share' AND state = 'active')::text AS res,
    (SELECT coalesce(sum(own_share_eur),0) FROM fin_loan_commitments WHERE company_id = $1 AND status = 'approved')::text AS own,
    (SELECT count(*)::int FROM fin_collateral c LEFT JOIN fin_loans l ON l.id = c.loan_id LEFT JOIN fin_loan_commitments m ON m.id = c.commitment_id WHERE c.company_id = $1 AND (
       (c.status = 'active' AND (l.status IS DISTINCT FROM 'active')) OR (c.status = 'reserved' AND m.status <> 'approved'))) AS col_bad`, [companyId]);
  const sub = D(r.out).plus(r.accr);
  return { ledgerEur: money(D(r.acc)), subledgerEur: money(sub), overdueInterestEur: money(D(r.accr)), ok: D(r.acc).eq(sub) && D(r.res).eq(r.own) && r.col_bad === 0, reservedOwnShareEur: money(D(r.res)), commitmentsOwnShareEur: money(D(r.own)), collateralInconsistent: r.col_bad };
}
export { purposeProduct };
