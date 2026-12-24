import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  ACCOUNT, eventSpec, supplierBalanceDue, supplierCreditAvailable, supplierCreditCeiling, supplierCreditTerms, supplierPaymentSplit, supplierScoreInitial,
} from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522, type WorldV3522 } from './context';
import { commercialV11C } from './commercial-policy';
import { creditEquityBase, creditRulesActive, refreshCreditStatus } from './credit';

/**
 * Credito fornitori (P0-13 approvato, Balance/Master 3.5.22.6).
 *
 * - Base: patrimonio prudenziale definitivo (3.5.22.10, DEC-148; `credit.ts`): PN contabile − svalutazione prudenziale
 *   delle scorte impegnate su contratti accettati; per i mondi su snapshot anteriori resta il PN contabile.
 * - Esposizione aperta = credito prenotato sugli ordini non ancora fatturati + debiti verso fornitori (conto 2000) non saldati.
 * - Disponibile = max(0, 0,20 × max(patrimonio, 0) − esposizione). Massimale unico per azienda, condiviso tra i fornitori.
 * - Prenotazione atomica: sotto lo stesso lock della cassa dell'azienda (riga del conto 1000), quindi due ordini
 *   concorrenti non superano il massimale. Alla consegna il credito diventa debito (2000); il saldo (automatico alla
 *   scadenza o anticipato) riduce l'esposizione e ripristina la disponibilità.
 * - Patrimonio ≤ 0 o sotto l'esposizione esistente: nessun nuovo utilizzo; nessuna richiesta di rimborso anticipato.
 * - Separato dal fido bancario (M08): nessuna somma con il fido, nessun interesse.
 */
export const SUPPLIER_PAYABLE = '2000';
export type CreditSource = 'pkg_order' | 'agri_material';
const CAP_KEY = 'market.supplier_credit_cap';
const money = (d: Decimal) => toMoneyString(d);

/** PN contabile (Master §13) dai saldi proiettati dei conti: attivi − fondi ammortamento − passività. */
export async function bookEquity(q: Queryable, companyId: string): Promise<Decimal> {
  const r = await one<{ pn: string }>(q, `SELECT (coalesce(sum(CASE WHEN type = 'asset' THEN balance WHEN type IN ('contra_asset','liability') THEN -balance ELSE 0 END),0))::text AS pn
    FROM accounts WHERE company_id = $1`, [companyId]);
  return D(r.pn);
}
/** Base del massimale P0-13: patrimonio prudenziale (3.5.22.10) o PN contabile per gli snapshot anteriori. */
export async function prudentialEquity(q: Queryable, w: WorldV3522, companyId: string): Promise<Decimal> {
  return creditRulesActive(w) ? creditEquityBase(q, w, companyId) : bookEquity(q, companyId);
}

/** Esposizione aperta verso i fornitori: credito prenotato non fatturato + saldo del conto debiti fornitori. */
export async function supplierExposure(q: Queryable, companyId: string): Promise<{ reserved: Decimal; payables: Decimal; tradePayables: Decimal; otherPayables: Decimal; total: Decimal; overdue: number }> {
  const r = await one<{ reserved: string; overdue: string }>(q, `SELECT coalesce(sum(amount_eur) FILTER (WHERE status = 'reserved'),0)::text AS reserved,
    count(*) FILTER (WHERE overdue)::text AS overdue FROM supplier_credit_commitments WHERE company_id = $1 AND status <> 'settled'`, [companyId]);
  // sottoregistro (riconciliato con il conto 2000): credito commerciale utilizzato vs altri debiti operativi
  const p = await one<{ trade: string; other: string }>(q, `SELECT coalesce(sum(residual_eur) FILTER (WHERE origin = 'trade_credit'),0)::text AS trade,
    coalesce(sum(residual_eur) FILTER (WHERE origin <> 'trade_credit'),0)::text AS other FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open'`, [companyId]);
  const reserved = D(r.reserved); const trade = D(p.trade); const other = D(p.other); const payables = trade.plus(other);
  return { reserved, payables, tradePayables: trade, otherPayables: other, total: reserved.plus(payables), overdue: Number(r.overdue) };
}

// ------------------------------------------------------------------------------------------------ sottoregistro debiti
export type PayableOrigin = 'trade_credit' | 'agri_maintenance' | 'industry_maintenance' | 'lease_rent' | 'retail_opex' | 'management' | 'research_center';
/**
 * Apre un'obbligazione nel sottoregistro, nella stessa transazione della scrittura in avere del conto 2000.
 * Idempotente per (azienda, origine, riferimento). La scadenza esiste solo per il credito commerciale.
 */
export async function openPayable(tx: Tx, o: { worldId: string; companyId: string; origin: PayableOrigin; sourceRef: string; description: string; amount: string; at: Date; dueAt?: Date | null }): Promise<string> {
  const r = await maybeOne<{ id: string }>(tx, `INSERT INTO v3522_supplier_payables(world_id, company_id, origin, source_ref, description, initial_eur, residual_eur, opened_at, due_at)
    VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8) ON CONFLICT (company_id, origin, source_ref) DO NOTHING RETURNING id`, [o.worldId, o.companyId, o.origin, o.sourceRef, o.description, o.amount, o.at, o.dueAt ?? null]);
  if (r) return r.id;
  return (await one<{ id: string }>(tx, 'SELECT id FROM v3522_supplier_payables WHERE company_id = $1 AND origin = $2 AND source_ref = $3', [o.companyId, o.origin, o.sourceRef])).id;
}
/** Pagamento integrale del residuo (dare 2000, avere 1000) con riga di pagamento; niente interessi né penalità. */
async function payResidual(tx: Tx, payableId: string, at: Date, how: 'due' | 'early' | 'manual', posting?: { eventId: string; postingKey: string; description: string }) {
  const p = await one<{ id: string; world_id: string; company_id: string; origin: string; source_ref: string; residual_eur: string; status: string }>(tx,
    'SELECT id, world_id, company_id, origin, source_ref, residual_eur::text, status FROM v3522_supplier_payables WHERE id = $1 FOR UPDATE', [payableId]);
  if (p.status === 'settled') return false;
  const n = (await one<{ n: string }>(tx, 'SELECT count(*)::text AS n FROM v3522_supplier_payable_payments WHERE payable_id = $1', [p.id])).n;
  const ev = posting ?? { eventId: `supplier-payable:${p.id}`, postingKey: `payment:${Number(n) + 1}`, description: 'Pagamento debito verso fornitore' };
  await postEntry(tx, { companyId: p.company_id, eventId: ev.eventId, postingKey: ev.postingKey, effectiveAt: at, description: ev.description,
    lines: [{ accountCode: SUPPLIER_PAYABLE, debit: p.residual_eur }, { accountCode: ACCOUNT.CASH, credit: p.residual_eur }] });
  await tx.query(`INSERT INTO v3522_supplier_payable_payments(payable_id, amount_eur, paid_at, how, posting_ref) VALUES ($1,$2,$3,$4,$5)`, [p.id, p.residual_eur, at, how, `${ev.eventId}#${ev.postingKey}`]);
  await tx.query(`UPDATE v3522_supplier_payables SET residual_eur = 0, status = 'settled', overdue = false WHERE id = $1`, [p.id]);
  if (p.origin === 'lease_rent') await tx.query('UPDATE ind_leases SET unpaid_eur = greatest(unpaid_eur - $2, 0) WHERE id = $1', [p.source_ref.split(':')[0], p.residual_eur]);
  return true;
}
/** Saldo su richiesta di un'obbligazione (qualsiasi origine). Credito commerciale → saldo anticipato dell'impegno. */
export async function payPayable(pool: pg.Pool, i: { companyId: string; payableId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    if (!/^[0-9a-f-]{36}$/i.test(i.payableId)) throw new DomainError('NOT_FOUND', 'Debito inesistente');
    const p = await maybeOne<{ company_id: string; origin: string; source_ref: string; residual_eur: string; status: string }>(tx, 'SELECT company_id, origin, source_ref, residual_eur::text, status FROM v3522_supplier_payables WHERE id = $1', [i.payableId]);
    if (!p || p.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Debito inesistente');
    if (p.status === 'settled') return { payableId: i.payableId, settled: true, created: false };
    if (p.origin === 'trade_credit' && /^[0-9a-f-]{36}$/i.test(p.source_ref)) {
      const r = await settleSupplierPayable(tx, p.source_ref, i.now, 'early');
      return { payableId: i.payableId, settled: true, created: r === 'settled' };
    }
    const free = await lockOwnCash(tx, i.companyId);
    if (free.lt(p.residual_eur)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità libera insufficiente per il saldo', { required: p.residual_eur, available: money(free) });
    const done = await payResidual(tx, i.payableId, i.now, 'manual');
    return { payableId: i.payableId, settled: true, created: done };
  });
}
/** Riconciliazione sottoregistro ↔ conto 2000 (deve essere zero). */
export async function reconcilePayables(q: Queryable, companyId: string) {
  const r = await one<{ ledger: string; sub: string }>(q, `SELECT coalesce((SELECT balance FROM accounts WHERE company_id = $1 AND code = $2),0)::text AS ledger,
    coalesce((SELECT sum(residual_eur) FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open'),0)::text AS sub`, [companyId, SUPPLIER_PAYABLE]);
  return { ledgerEur: r.ledger, subledgerEur: r.sub, diffEur: money(D(r.ledger).minus(r.sub)) };
}

export type CreditState =
  | { status: 'pending'; reason: string; key: string }
  | { status: 'ok' | 'blocked'; reason: string | null; score: number; advance: string; balanceDay: string; equityEur: string; ceilingEur: string;
    exposureEur: string; reservedEur: string; payablesEur: string; tradePayablesEur: string; otherPayablesEur: string; availableEur: string; overdue: number };

/** Stato del credito fornitori dell'azienda. `blocked`: nessun nuovo utilizzo (patrimonio insufficiente o debiti scaduti). */
export async function supplierCreditState(q: Queryable, w: WorldV3522, companyId: string): Promise<CreditState> {
  if (w.reg.isPending(CAP_KEY)) return { status: 'pending', key: CAP_KEY, reason: 'Massimale del credito fornitori non presente nello snapshot del mondo: pagamento con liquidità propria' };
  const score = supplierScoreInitial(w.reg); const t = supplierCreditTerms(w.reg, score);
  const equity = await prudentialEquity(q, w, companyId); const ex = await supplierExposure(q, companyId);
  const ceiling = supplierCreditCeiling(w.reg, equity); const available = supplierCreditAvailable(w.reg, equity, ex.total);
  let reason: string | null = null;
  if (equity.lte(0)) reason = 'Patrimonio prudenziale nullo o negativo: nessun nuovo credito';
  else if (ex.overdue > 0) reason = 'Debiti verso fornitori scaduti e non saldati: nessun nuovo credito fino al saldo';
  else if (available.lte(0)) reason = 'Massimale raggiunto: l’esposizione aperta copre il 20% del patrimonio prudenziale';
  else if (t.advance.gte(1)) reason = 'Anticipo del 100% per il punteggio attuale: nessun credito';
  return { status: reason ? 'blocked' : 'ok', reason, score, advance: t.advance.toString(), balanceDay: t.balanceDay, equityEur: money(equity), ceilingEur: money(ceiling),
    exposureEur: money(ex.total), reservedEur: money(ex.reserved), payablesEur: money(ex.payables), tradePayablesEur: money(ex.tradePayables), otherPayablesEur: money(ex.otherPayables), availableEur: reason ? '0.00' : money(available), overdue: ex.overdue };
}

/** Ripartizione liquidità/credito per un ordine (preventivo). `useCredit=false` → tutto in liquidità. */
export async function supplierPaymentPlan(q: Queryable, w: WorldV3522, companyId: string, total: Decimal, useCredit = true) {
  const st = await supplierCreditState(q, w, companyId);
  // Decisione del proprietario (24/12/2026): niente più pagamenti dilazionati sui nuovi ordini. I debiti già aperti e gli impegni
  // già prenotati si saldano come prima (`settleSupplierPayable`, `INVOICE_DUE`); qui si decide solo il nuovo utilizzo.
  if (supplierTradeCreditDisabled(w)) return { state: st, creditEur: D(0), cashEur: total, dueAt: null as Date | null, disabled: true };
  if (!useCredit || st.status !== 'ok') return { state: st, creditEur: D(0), cashEur: total, dueAt: null as Date | null, disabled: false };
  const s = supplierPaymentSplit(total, st.advance, st.availableEur);
  return { state: st, creditEur: s.creditEur, cashEur: s.cashEur, dueAt: null as Date | null, disabled: false };
}
/** Nuovo credito fornitori disattivato (stesso snapshot/scenario delle patch commerciali 11C: partite sandbox in corso). */
export const supplierTradeCreditDisabled = (w: WorldV3522): boolean => commercialV11C(w);

/** Ripartizione per i preventivi (OE-068, OE-052): liquidità prenotata all'ordine e pagata alla consegna, credito saldato al giorno di saldo. */
export function paymentDto(plan: Awaited<ReturnType<typeof supplierPaymentPlan>>) {
  const st = plan.state;
  return {
    cashEur: money(plan.cashEur), creditEur: money(plan.creditEur),
    creditStatus: plan.disabled ? 'disabled' as const : st.status, creditReason: plan.disabled ? null : st.reason,
    advance: plan.disabled || st.status === 'pending' ? null : st.advance, balanceDay: plan.disabled || st.status === 'pending' ? null : st.balanceDay,
    creditAvailableEur: plan.disabled || st.status === 'pending' ? null : st.availableEur,
  };
}

/**
 * Prenota il credito dell'ordine (stessa transazione dell'ordine). Va chiamata dopo `lockOwnCash` sull'azienda:
 * il lock serializza ordini concorrenti, il disponibile è ricalcolato sotto lock. Idempotente sulla fonte.
 * Restituisce la parte da pagare in liquidità (da prenotare con reserveCashV3522) e quella a credito.
 */
export async function reserveSupplierCredit(tx: Tx, w: WorldV3522, r: { companyId: string; sourceType: CreditSource; sourceId: string; total: Decimal; useCredit: boolean; expectedCreditEur?: string; at: Date }) {
  await lockOwnCash(tx, r.companyId);
  const prev = await maybeOne<{ amount_eur: string }>(tx, 'SELECT amount_eur::text FROM supplier_credit_commitments WHERE company_id = $1 AND source_type = $2 AND source_id = $3', [r.companyId, r.sourceType, r.sourceId]);
  if (prev) return { creditEur: D(prev.amount_eur), cashEur: r.total.minus(prev.amount_eur) };
  const plan = await supplierPaymentPlan(tx, w, r.companyId, r.total, r.useCredit);
  if (r.expectedCreditEur !== undefined && r.expectedCreditEur !== money(plan.creditEur))
    throw new DomainError('QUOTE_EXPIRED', 'Credito fornitori cambiato: preventivo ricalcolato, conferma di nuovo', { creditEur: money(plan.creditEur) });
  if (plan.creditEur.gt(0)) {
    const st = plan.state as Exclude<CreditState, { status: 'pending' }>;
    await tx.query(`INSERT INTO supplier_credit_commitments(world_id, company_id, source_type, source_id, amount_eur, terms, reserved_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [w.id, r.companyId, r.sourceType, r.sourceId, money(plan.creditEur), JSON.stringify({ score: st.score, advance: st.advance, balanceDay: st.balanceDay, equityEur: st.equityEur, ceilingEur: st.ceilingEur, availableBeforeEur: st.availableEur }), r.at]);
  }
  return { creditEur: plan.creditEur, cashEur: plan.cashEur };
}

/** Parte a credito dell'ordine (0 se pagato tutto in liquidità). */
export async function orderCreditEur(q: Queryable, companyId: string, sourceType: CreditSource, sourceId: string): Promise<Decimal> {
  const c = await maybeOne<{ a: string }>(q, 'SELECT amount_eur::text AS a FROM supplier_credit_commitments WHERE company_id = $1 AND source_type = $2 AND source_id = $3', [companyId, sourceType, sourceId]);
  return D(c?.a ?? 0);
}

/**
 * Fatturazione alla consegna: l'impegno diventa debito verso fornitori con scadenza al giorno di saldo della fascia
 * e si programma INVOICE_DUE. La scrittura contabile (avere 2000) è nella stessa registrazione della consegna.
 */
export async function invoiceSupplierCredit(tx: Tx, w: WorldV3522, companyId: string, sourceType: CreditSource, sourceId: string, at: Date): Promise<Decimal> {
  const c = await maybeOne<{ id: string; amount_eur: string; status: string; terms: { balanceDay: string } }>(tx,
    'SELECT id, amount_eur::text, status, terms FROM supplier_credit_commitments WHERE company_id = $1 AND source_type = $2 AND source_id = $3 FOR UPDATE', [companyId, sourceType, sourceId]);
  if (!c) return D(0);
  if (c.status !== 'reserved') return D(c.amount_eur);
  const due = supplierBalanceDue(w.epoch, at, c.terms.balanceDay);
  const pid = await openPayable(tx, { worldId: w.id, companyId, origin: 'trade_credit', sourceRef: c.id, description: `Credito commerciale (${sourceType === 'pkg_order' ? 'packaging' : 'concimi e fitofarmaci'})`, amount: c.amount_eur, at, dueAt: due });
  await tx.query(`UPDATE supplier_credit_commitments SET status = 'payable', invoiced_at = $2, due_at = $3, payable_id = $4 WHERE id = $1`, [c.id, at, due, pid]);
  await scheduleEvent(tx, { worldId: w.id, companyId, type: 'INVOICE_DUE', ...eventSpec('INVOICE_DUE'), executeAt: due, payload: { commitmentId: c.id }, idempotencyKey: `supplier-due:${c.id}:${due.toISOString()}` });
  return D(c.amount_eur);
}

/**
 * Saldo del debito (idempotente). `due`: automatico alla scadenza; se la liquidità libera non basta il debito resta aperto,
 * segnato scaduto (blocca nuovi utilizzi) e si riprova al giorno di saldo successivo; nessun interesse né penale.
 * `early`: pagamento anticipato su richiesta; liquidità insufficiente → errore, nulla cambia.
 */
export async function settleSupplierPayable(tx: Tx, commitmentId: string, at: Date, how: 'due' | 'early'): Promise<'settled' | 'already' | 'overdue'> {
  const c = await maybeOne<{ id: string; world_id: string; company_id: string; amount_eur: string; status: string; terms: { balanceDay: string } }>(tx,
    'SELECT id, world_id, company_id, amount_eur::text, status, terms FROM supplier_credit_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
  if (!c) throw new DomainError('NOT_FOUND', 'Debito verso fornitore inesistente');
  if (c.status === 'settled') return 'already';
  if (c.status !== 'payable') throw new DomainError('VALIDATION_ERROR', 'Il debito nasce alla consegna: ordine non ancora consegnato');
  const free = await lockOwnCash(tx, c.company_id);
  if (free.lt(c.amount_eur)) {
    if (how === 'early') throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità libera insufficiente per il saldo', { required: c.amount_eur, available: money(free) });
    const w = await loadWorldV3522(tx, c.world_id);
    const next = supplierBalanceDue(w.epoch, at, c.terms.balanceDay);
    await tx.query('UPDATE supplier_credit_commitments SET overdue = true WHERE id = $1', [c.id]);
    await tx.query(`UPDATE v3522_supplier_payables SET overdue = true WHERE origin = 'trade_credit' AND source_ref = $1 AND company_id = $2`, [c.id, c.company_id]);
    await scheduleEvent(tx, { worldId: c.world_id, companyId: c.company_id, type: 'INVOICE_DUE', ...eventSpec('INVOICE_DUE'), executeAt: next, payload: { commitmentId: c.id }, idempotencyKey: `supplier-due:${c.id}:${next.toISOString()}` });
    await refreshCreditStatus(tx, c.world_id, c.company_id, at);
    await writeOutbox(tx, { worldId: c.world_id, companyId: c.company_id, type: 'SUPPLIER_PAYABLE_OVERDUE', aggregateType: 'supplier_credit', aggregateId: c.id, payload: { amountEur: c.amount_eur, retryAt: next.toISOString() }, actor: 'engine:3.5.22' });
    return 'overdue';
  }
  const pid = await openPayable(tx, { worldId: c.world_id, companyId: c.company_id, origin: 'trade_credit', sourceRef: c.id, description: 'Credito commerciale', amount: c.amount_eur, at });
  await payResidual(tx, pid, at, how, { eventId: `supplier-credit:${c.id}`, postingKey: 'settle', description: `Saldo debito verso fornitore (${how === 'due' ? 'scadenza' : 'anticipato'})` });
  await tx.query(`UPDATE supplier_credit_commitments SET status = 'settled', settled_at = $2, settled_how = $3, overdue = false WHERE id = $1`, [c.id, at, how]);
  await refreshCreditStatus(tx, c.world_id, c.company_id, at);
  await writeOutbox(tx, { worldId: c.world_id, companyId: c.company_id, type: 'SUPPLIER_PAYABLE_SETTLED', aggregateType: 'supplier_credit', aggregateId: c.id, payload: { amountEur: c.amount_eur, how }, actor: 'engine:3.5.22' });
  return 'settled';
}

/** Pagamento anticipato richiesto dall'azienda (idempotente: un debito già saldato restituisce lo stesso esito). */
export async function payPayableEarly(pool: pg.Pool, i: { companyId: string; commitmentId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const c = await maybeOne<{ company_id: string }>(tx, 'SELECT company_id FROM supplier_credit_commitments WHERE id = $1', [i.commitmentId]);
    if (!c || c.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Debito verso fornitore inesistente');
    const r = await settleSupplierPayable(tx, i.commitmentId, i.now, 'early');
    return { commitmentId: i.commitmentId, settled: true, created: r === 'settled' };
  });
}

/** OE-081: stato del credito, impegni e debiti con scadenza server. */
export async function supplierCreditView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId);
  const state = await supplierCreditState(q, w, companyId);
  const rows = await many<{ id: string; source_type: string; source_id: string; amount_eur: string; status: string; reserved_at: Date; invoiced_at: Date | null; due_at: Date | null; overdue: boolean; settled_at: Date | null; settled_how: string | null; label: string | null }>(q,
    `SELECT c.id, c.source_type, c.source_id, c.amount_eur::text, c.status, c.reserved_at, c.invoiced_at, c.due_at, c.overdue, c.settled_at, c.settled_how,
       coalesce((SELECT 'Packaging ' || p.sku || ' × ' || p.units FROM pkg_orders p WHERE c.source_type = 'pkg_order' AND p.id = c.source_id),
                (SELECT m.sku || ' ' || trim(to_char(m.qty_kg, 'FM999G999G990D##')) || ' kg' FROM agri_material_orders m WHERE c.source_type = 'agri_material' AND m.id = c.source_id)) AS label
     FROM supplier_credit_commitments c WHERE c.company_id = $1 ORDER BY (c.status = 'settled'), coalesce(c.due_at, c.reserved_at), c.reserved_at`, [companyId]);
  const ex = await supplierExposure(q, companyId);
  const payables = await many<{ id: string; origin: string; description: string; initial_eur: string; residual_eur: string; opened_at: Date; due_at: Date | null; status: string; overdue: boolean; paid: string }>(q,
    `SELECT p.id, p.origin, p.description, p.initial_eur::text, p.residual_eur::text, p.opened_at, p.due_at, p.status, p.overdue,
       coalesce((SELECT sum(amount_eur) FROM v3522_supplier_payable_payments x WHERE x.payable_id = p.id),0)::text AS paid
     FROM v3522_supplier_payables p WHERE p.company_id = $1 ORDER BY (p.status = 'settled'), p.due_at NULLS LAST, p.opened_at`, [companyId]);
  return {
    state,
    commitments: rows.map((r) => ({ id: r.id, sourceType: r.source_type, sourceId: r.source_id, label: r.label ?? r.source_type, amountEur: r.amount_eur, status: r.status,
      reservedAt: r.reserved_at.toISOString(), invoicedAt: r.invoiced_at?.toISOString() ?? null, dueAt: r.due_at?.toISOString() ?? null, overdue: r.overdue,
      settledAt: r.settled_at?.toISOString() ?? null, settledHow: r.settled_how })),
    // debiti verso fornitori nati fuori dagli ordini a credito (es. manutenzioni non pagate per liquidità insufficiente): contano nell'esposizione
    otherPayablesEur: money(ex.otherPayables),
    payables: payables.map((p) => ({ id: p.id, origin: p.origin, description: p.description, initialEur: p.initial_eur, residualEur: p.residual_eur, paidEur: money(D(p.paid)),
      openedAt: p.opened_at.toISOString(), dueAt: p.due_at?.toISOString() ?? null, status: p.status, overdue: p.overdue })),
    reconciliation: await reconcilePayables(q, companyId),
    rules: [
      'Massimale unico per azienda, condiviso tra tutti i fornitori: 20% del patrimonio prudenziale positivo meno l’esposizione aperta (Balance 3.5.22.6).',
      creditRulesActive(w) ? 'Base del massimale: patrimonio prudenziale (3.5.22.10) = PN contabile − svalutazione prudenziale delle scorte impegnate su contratti con realizzo inferiore al costo; nessuna rivalutazione, concessione starter a zero, passività integralmente dedotte. Se il patrimonio diminuisce si bloccano i nuovi utilizzi oltre il massimale, senza rimborso anticipato dei debiti esistenti.'
        : 'Base del massimale per lo snapshot del mondo: PN contabile = attività − fondi ammortamento − passività a valori di libro (Master §13).',
      'Esposizione aperta = credito prenotato sugli ordini non ancora consegnati + debiti verso fornitori non saldati (credito commerciale e altri debiti operativi, dal sottoregistro riconciliato con il conto 2000).',
      'I debiti operativi (manutenzioni, canoni non pagati) non hanno scadenza né interessi: si saldano su richiesta.',
      'Anticipo minimo e giorno di saldo dal punteggio di affidabilità commerciale; saldo automatico all’inizio del giorno di saldo (calendario del mondo, UTC).',
      'Se la liquidità libera non basta alla scadenza il debito resta aperto e scaduto (nessun interesse); i nuovi utilizzi sono bloccati fino al saldo.',
      'Separato dal fido bancario (Finanza, M08).',
    ],
  };
}
