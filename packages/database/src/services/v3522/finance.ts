/**
 * M08-S01 — Finanza aziendale (Master §13; UX OE-007 Finanza, OE-030 Richiesta credito, OE-031 Bilancio).
 *
 * - Solo dati aziendali reali: saldi del ledger, sottoregistri, prenotazioni. Nessun valore precompilato.
 * - Liquidità contabile (1000), prenotata (prenotazioni attive) e disponibile (differenza) distinte.
 * - Credito commerciale (fornitori, P0-13) distinto dal credito bancario (2100): nessun finanziamento o fido attivabile
 *   finché rating dinamico (P0-21), patrimonio prudenziale definitivo e DSCR non sono approvati.
 * - Chiusura d'annata: istantanea immutabile per azienda (`fin_season_closings`) di saldi e flussi di cassa cumulati e
 *   delle quadrature; i prospetti d'annata sono differenze tra istantanee (nessuna scrittura di chiusura nel ledger).
 * - Imposte (finance.tax_*): non calcolate in questa tranche (tab Fiscalità); il conto 5900 è esposto se movimentato.
 */
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  CASH_CATEGORIES, amortizationPlan, balanceSheet, cashCategory, cashFlowStatement, channelCommissionRate, incomeStatement, indicators, loanQuote, revolvingAvailability, revolvingTerms,
  forecastLiquidity, type AccountTypeV3522, type CashCategory, type ForecastFlow,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { reconcile } from '../ledger';
import { inventoryInvariantViolations } from './reservations';
import { reconcilePayables, supplierCreditState } from './supplier-credit';
import { loadWorldV3522, type WorldV3522 } from './context';
import { bankExposure, loansView, loanReconciliation } from './loans';

const money = (d: Decimal) => toMoneyString(d);
type Bal = Record<string, Decimal>;

// ------------------------------------------------------------------------------------------------ dati di base
export async function liveBalances(q: Queryable, companyId: string): Promise<{ bal: Bal; types: Record<string, AccountTypeV3522> }> {
  const rows = await many<{ code: string; type: AccountTypeV3522; balance: string }>(q, 'SELECT code, type::text AS type, balance::text FROM accounts WHERE company_id = $1 ORDER BY code', [companyId]);
  return { bal: Object.fromEntries(rows.map((r) => [r.code, D(r.balance)])), types: Object.fromEntries(rows.map((r) => [r.code, r.type])) };
}
/** Flussi di cassa cumulati per categoria (metodo diretto) sulle registrazioni visibili. */
export async function cumulativeCashFlows(q: Queryable, companyId: string): Promise<Record<CashCategory, Decimal>> {
  const rows = await many<{ delta: string; cp: string[] }>(q,
    `SELECT sum(CASE WHEN a.code = '1000' THEN l.debit - l.credit ELSE 0 END)::text AS delta,
            coalesce(array_agg(DISTINCT a.code) FILTER (WHERE a.code <> '1000'), '{}') AS cp
       FROM journal_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.company_id = $1 AND l.entry_id IN (SELECT l2.entry_id FROM journal_lines l2 JOIN accounts a2 ON a2.id = l2.account_id WHERE l2.company_id = $1 AND a2.code = '1000')
      GROUP BY l.entry_id`, [companyId]);
  const out = Object.fromEntries(CASH_CATEGORIES.map((c) => [c, D(0)])) as Record<CashCategory, Decimal>;
  for (const r of rows) { const c = cashCategory(r.cp); out[c] = out[c].plus(r.delta); }
  return out;
}
interface Closing { season_no: number; closed_at: Date; balances: Record<string, string>; cash_flows: Record<string, string>; checks: unknown; ok: boolean }
export async function closings(q: Queryable, companyId: string): Promise<Closing[]> {
  return many<Closing>(q, 'SELECT season_no, closed_at, balances, cash_flows, checks, ok FROM fin_season_closings WHERE company_id = $1 ORDER BY season_no', [companyId]);
}
export const decMap = (o: Record<string, string>): Bal => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, D(v)]));
const diff = (a: Bal, b: Bal): Bal => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, (a[k] ?? D(0)).minus(b[k] ?? D(0))]));
async function reservedCash(q: Queryable, companyId: string) {
  const rows = await many<{ source_type: string; n: number; amount: string }>(q,
    `SELECT source_type, count(*)::int AS n, sum(amount)::text AS amount FROM cash_reservations WHERE company_id = $1 AND state = 'active' GROUP BY source_type ORDER BY source_type`, [companyId]);
  return { total: rows.reduce((a, r) => a.plus(r.amount), D(0)), bySource: rows.map((r) => ({ source: r.source_type, count: r.n, amountEur: money(D(r.amount)) })) };
}

// ------------------------------------------------------------------------------------------------ riconciliazione
export interface FinanceCheck { key: string; label: string; ok: boolean; detail: string }
/** Riconciliazione del ledger con proiezioni, sottoregistri, cassa e inventario (Master §13). */
export async function financeReconciliation(q: Queryable, companyId: string): Promise<{ ok: boolean; checks: FinanceCheck[] }> {
  const rec = await reconcile(q, companyId);
  const { bal } = await liveBalances(q, companyId);
  const b = (c: string) => bal[c] ?? D(0);
  const cf = await cumulativeCashFlows(q, companyId);
  const cfSum = Object.values(cf).reduce((a, x) => a.plus(x), D(0));
  const rcv = await one<{ s: string }>(q, `SELECT coalesce(sum(amount_eur),0)::text AS s FROM com_receivables WHERE company_id = $1 AND status = 'open'`, [companyId]);
  const cmp = await one<{ s: string }>(q, `SELECT coalesce(sum(commission_eur),0)::text AS s FROM com_receivables WHERE company_id = $1 AND status = 'open' AND commission_accrued_at IS NOT NULL`, [companyId]);
  const rtl = await one<{ s: string }>(q, `SELECT ((SELECT coalesce(sum(revenue_eur),0) FROM com_retail_sales WHERE company_id = $1) - (SELECT coalesce(sum(amount_eur),0) FROM com_retail_collections WHERE company_id = $1))::text AS s`, [companyId]);
  const pay = await reconcilePayables(q, companyId);
  const res = await reservedCash(q, companyId);
  const inv = await one<{ v: string }>(q, `SELECT coalesce(sum(book_value),0)::text AS v FROM inventory_lots WHERE company_id = $1 AND status <> 'depleted'`, [companyId]);
  const invAcc = b('1200').plus(b('1210')).plus(b('1220')).plus(b('1230'));
  const invViolations = await inventoryInvariantViolations(q as Tx, companyId);
  const loansRec = await loanReconciliation(q, companyId);
  const taxRec = await one<{ s: string }>(q, `SELECT coalesce(sum(tax_eur) FILTER (WHERE status IN ('due','overdue')),0)::text AS s FROM fin_tax_assessments WHERE company_id = $1`, [companyId]);
  const eq = (x: Decimal, y: Decimal) => x.toDecimalPlaces(2).eq(y.toDecimalPlaces(2));
  const checks: FinanceCheck[] = [
    { key: 'entries_balanced', label: 'Registrazioni in partita doppia', ok: rec.unbalancedEntries === 0, detail: `${rec.unbalancedEntries} registrazioni non bilanciate` },
    { key: 'projection', label: 'Saldi proiettati = somma dei movimenti', ok: rec.projectionMismatches.length === 0, detail: rec.projectionMismatches.length ? rec.projectionMismatches.map((m) => `${m.code}: ${m.projected} ≠ ${m.computed}`).join('; ') : 'tutti i conti coincidono' },
    { key: 'trial_balance', label: 'Bilancio di verifica (dare = avere)', ok: D(rec.trialBalance.debit).eq(rec.trialBalance.credit), detail: `dare ${rec.trialBalance.debit} · avere ${rec.trialBalance.credit}` },
    { key: 'balance_sheet', label: 'Attivo = passività + patrimonio netto', ok: rec.balanceSheetOk, detail: rec.balanceSheetOk ? 'equazione patrimoniale verificata' : 'equazione patrimoniale non verificata' },
    { key: 'cash_flows', label: 'Cassa = somma dei flussi di cassa', ok: eq(cfSum, b('1000')), detail: `flussi ${money(cfSum)} · cassa ${money(b('1000'))}` },
    { key: 'receivables', label: 'Crediti clienti (1100) = crediti aperti', ok: eq(b('1100'), D(rcv.s)), detail: `conto ${money(b('1100'))} · sottoregistro ${money(D(rcv.s))}` },
    { key: 'commission_payables', label: 'Commissioni da regolare (2300) = commissioni maturate su crediti aperti', ok: eq(b('2300'), D(cmp.s)), detail: `conto ${money(b('2300'))} · sottoregistro ${money(D(cmp.s))}` },
    { key: 'retail', label: 'Incassi retail da riscuotere (1110) = vendite − riscossioni', ok: eq(b('1110'), D(rtl.s)), detail: `conto ${money(b('1110'))} · sottoregistro ${money(D(rtl.s))}` },
    { key: 'payables', label: 'Debiti fornitori (2000) = sottoregistro', ok: D(pay.diffEur).eq(0), detail: `conto ${pay.ledgerEur} · sottoregistro ${pay.subledgerEur}` },
    { key: 'loans', label: 'Debiti finanziari (2100) = capitale residuo; quota propria prenotata = impegni', ok: loansRec.ok, detail: `conto ${loansRec.ledgerEur} · finanziamenti ${loansRec.subledgerEur} · quota propria ${loansRec.reservedOwnShareEur}/${loansRec.commitmentsOwnShareEur}` },
    { key: 'taxes', label: 'Debiti tributari (2200) = imposte dovute non pagate', ok: eq(b('2200'), D(taxRec.s)), detail: `conto ${money(b('2200'))} · accertamenti ${money(D(taxRec.s))}` },
    { key: 'reserved', label: 'Liquidità prenotata entro la cassa contabile', ok: res.total.lte(b('1000')) || res.total.eq(0), detail: `prenotata ${money(res.total)} · contabile ${money(b('1000'))}` },
    { key: 'inventory_value', label: 'Valore dei lotti = conti di magazzino (1200–1230)', ok: eq(D(inv.v), invAcc), detail: `lotti ${money(D(inv.v))} · conti ${money(invAcc)}` },
    { key: 'inventory_qty', label: 'Giacenze, riserve e movimenti coerenti', ok: invViolations.length === 0, detail: invViolations.length ? invViolations.slice(0, 5).join('; ') : 'nessuna violazione' },
  ];
  return { ok: checks.every((c) => c.ok), checks };
}

// ------------------------------------------------------------------------------------------------ chiusura d'annata
/** Istantanea di chiusura dell'azienda (idempotente, immutabile). Le quadrature fallite sono registrate, non nascoste. */
export async function closeCompanyFinanceSeason(tx: Tx, worldId: string, companyId: string, seasonNo: number, at: Date): Promise<boolean> {
  const ex = await maybeOne(tx, 'SELECT 1 FROM fin_season_closings WHERE company_id = $1 AND season_no = $2', [companyId, seasonNo]);
  if (ex) return false;
  const { bal } = await liveBalances(tx, companyId);
  const cf = await cumulativeCashFlows(tx, companyId);
  const r = await financeReconciliation(tx, companyId);
  const ins = await maybeOne(tx, `INSERT INTO fin_season_closings(world_id, company_id, season_no, closed_at, balances, cash_flows, checks, ok) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT DO NOTHING RETURNING 1`, [worldId, companyId, seasonNo, at, JSON.stringify(Object.fromEntries(Object.entries(bal).map(([k, v]) => [k, money(v)]))),
    JSON.stringify(Object.fromEntries(Object.entries(cf).map(([k, v]) => [k, money(v)]))), JSON.stringify(r.checks), r.ok]);
  return !!ins;
}
/** Agganciata a `closeSeasonV3522` dopo gli addebiti d'annata. */
export async function closeFinanceForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  for (const c of await many<{ id: string }>(tx, 'SELECT id FROM companies WHERE world_id = $1 ORDER BY id', [worldId])) {
    await closeCompanyFinanceSeason(tx, worldId, c.id, seasonNo, at);
  }
}

// ------------------------------------------------------------------------------------------------ prospetti
async function seasonInfo(q: Queryable, worldId: string) {
  return many<{ season_no: number; starts_at: Date; ends_at: Date; status: string }>(q, 'SELECT season_no, starts_at, ends_at, status::text FROM seasons WHERE world_id = $1 ORDER BY season_no', [worldId]);
}
/**
 * Prospetti di un'annata chiusa (differenza tra istantanee) o dell'annata corrente (saldi vivi − ultima istantanea).
 * Base mancante: azienda con movimenti anteriori all'annata e nessuna istantanea precedente (annate chiuse prima di
 * M08-S01) → prospetti cumulati dall'avvio, dichiarati come tali.
 */
export async function financialStatements(q: Queryable, w: WorldV3522, companyId: string, seasonNo: number | null, now: Date) {
  const seasons = await seasonInfo(q, w.id);
  const cl = await closings(q, companyId);
  const current = seasons.filter((s) => s.status === 'open').at(-1) ?? seasons.at(-1);
  const target = seasonNo ?? current?.season_no ?? 1;
  const end = cl.find((c) => c.season_no === target);
  if (seasonNo !== null && seasonNo !== current?.season_no && !end) {
    throw new DomainError('NOT_FOUND', `Nessuna chiusura contabile registrata per l'annata ${seasonNo} (chiusa prima di M08-S01 o non ancora chiusa)`);
  }
  const live = await liveBalances(q, companyId);
  const endBal = end ? decMap(end.balances) : live.bal;
  const endCf = end ? decMap(end.cash_flows) as Record<CashCategory, Decimal> : await cumulativeCashFlows(q, companyId);
  const prev = cl.filter((c) => c.season_no < target).at(-1);
  const prevSeasonExpected = target - 1;
  const firstEntry = await maybeOne<{ at: Date }>(q, 'SELECT min(effective_at) AS at FROM journal_entries WHERE company_id = $1', [companyId]);
  const seasonStart = seasons.find((s) => s.season_no === target)?.starts_at ?? null;
  let baseline: 'closing' | 'inception' | 'cumulative_missing_history' = 'inception';
  let openBal: Bal = {}; let openCf = Object.fromEntries(CASH_CATEGORIES.map((c) => [c, D(0)])) as Record<CashCategory, Decimal>;
  if (prev && prev.season_no === prevSeasonExpected) { baseline = 'closing'; openBal = decMap(prev.balances); openCf = decMap(prev.cash_flows) as Record<CashCategory, Decimal>; }
  else if (firstEntry?.at && seasonStart && firstEntry.at.getTime() < seasonStart.getTime()) baseline = 'cumulative_missing_history';
  const types = live.types;
  const bs = balanceSheet(endBal, types);
  const openBs = balanceSheet(openBal, types);
  const is = incomeStatement(diff(endBal, openBal), types);
  const periodCf = Object.fromEntries(CASH_CATEGORIES.map((c) => [c, (endCf[c] ?? D(0)).minus(openCf[c] ?? D(0))])) as Record<CashCategory, Decimal>;
  const cf = cashFlowStatement(periodCf, openBal['1000'] ?? D(0), endBal['1000'] ?? D(0));
  const reserved = end ? null : (await reservedCash(q, companyId)).total;
  const available = (endBal['1000'] ?? D(0)).minus(reserved ?? 0);
  return {
    seasonNo: target, status: end ? 'closed' as const : 'current' as const, asOf: (end?.closed_at ?? now).toISOString(), baseline,
    seasons: seasons.map((s) => ({ seasonNo: s.season_no, status: s.status, startsAt: s.starts_at.toISOString(), endsAt: s.ends_at.toISOString(), closed: cl.some((c) => c.season_no === s.season_no) })),
    balanceSheet: bs, openingBalanceSheet: openBs, incomeStatement: is, cashFlow: cf,
    indicators: indicators(bs, is, available), availableCashBasis: end ? 'contabile alla chiusura (prenotazioni non storicizzate)' : 'contabile − prenotata',
    closingChecks: end ? { ok: end.ok, checks: end.checks } : null,
    taxNote: 'Imposte d’annata per competenza alla chiusura (finance.tax_rate, perdite riportabili, pagamento entro finance.tax_payment_h).',
  };
}

// ------------------------------------------------------------------------------------------------ storico contabile
export async function ledgerHistory(q: Queryable, companyId: string, f: { from?: Date; to?: Date; account?: string; text?: string; limit?: number; offset?: number }) {
  const limit = Math.min(200, Math.max(1, f.limit ?? 50)); const offset = Math.max(0, f.offset ?? 0);
  const where = ['e.company_id = $1']; const args: unknown[] = [companyId];
  if (f.from) { args.push(f.from); where.push(`e.effective_at >= $${args.length}`); }
  if (f.to) { args.push(f.to); where.push(`e.effective_at <= $${args.length}`); }
  if (f.account) { args.push(f.account); where.push(`EXISTS (SELECT 1 FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = e.id AND a.code = $${args.length})`); }
  if (f.text) { args.push(`%${f.text.replace(/[%_\\]/g, (m) => `\\${m}`)}%`); where.push(`e.description ILIKE $${args.length}`); }
  const total = await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM journal_entries e WHERE ${where.join(' AND ')}`, args);
  args.push(limit, offset);
  const entries = await many<{ id: string; event_id: string; posting_key: string; effective_at: Date; description: string; amount: string }>(q,
    `SELECT e.id, e.event_id, e.posting_key, e.effective_at, e.description, (SELECT sum(debit) FROM journal_lines l WHERE l.entry_id = e.id)::text AS amount
       FROM journal_entries e WHERE ${where.join(' AND ')} ORDER BY e.effective_at DESC, e.created_at DESC, e.id LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
  return { total: total.n, limit, offset, entries: entries.map((e) => ({ id: e.id, eventId: e.event_id, postingKey: e.posting_key, effectiveAt: e.effective_at.toISOString(), description: e.description, amountEur: money(D(e.amount ?? 0)) })) };
}
export async function ledgerEntry(q: Queryable, companyId: string, entryId: string) {
  const e = await maybeOne<{ id: string; event_id: string; posting_key: string; effective_at: Date; description: string; reverses_entry_id: string | null }>(q,
    'SELECT id, event_id, posting_key, effective_at, description, reverses_entry_id FROM journal_entries WHERE id = $1 AND company_id = $2', [entryId, companyId]);
  if (!e) throw new DomainError('NOT_FOUND', 'Movimento inesistente');
  const lines = await many<{ code: string; name: string; debit: string; credit: string }>(q,
    'SELECT a.code, a.name, l.debit::text, l.credit::text FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = $1 ORDER BY l.line_no', [entryId]);
  return { id: e.id, eventId: e.event_id, postingKey: e.posting_key, effectiveAt: e.effective_at.toISOString(), description: e.description, reversesEntryId: e.reverses_entry_id,
    lines: lines.map((l) => ({ code: l.code, name: l.name, debitEur: money(D(l.debit)), creditEur: money(D(l.credit)) })) };
}


// ------------------------------------------------------------------------------------------------ patrimonio (tre grandezze)
/**
 * PROPOSTA (non operativa) di patrimonio prudenziale, Master v3.5.21 §16: liquidità nominale + crediti al valore contabile
 * netto + scorte al minore tra costo e valore netto di realizzo quando determinabile + immobilizzazioni al netto contabile
 * (nessuna rivalutazione) + concessione starter a zero − tutte le passività. Il valore di realizzo è determinabile solo
 * per scorte impegnate su un contratto accettato (prezzo contrattuale netto della commissione di canale): mai prezzi
 * ipotetici. Commissioni già rilevate per competenza (2300) non vengono dedotte una seconda volta.
 */
export async function prudentialEquityProposal(q: Queryable, w: WorldV3522, companyId: string, bookEquity: Decimal) {
  const rows = await many<{ order_id: string; channel: string; revenue: string; reserved_value: string }>(q,
    `SELECT split_part(r.source_id, '#', 1) AS order_id, o.channel, (o.units * o.unit_price_eur)::text AS revenue,
            sum(l.book_value * r.quantity / nullif(l.quantity, 0))::text AS reserved_value
       FROM inventory_reservations r JOIN inventory_lots l ON l.id = r.lot_id
       JOIN com_b2b_orders o ON o.id::text = split_part(r.source_id, '#', 1)
      WHERE r.company_id = $1 AND r.source_type = 'b2b_order' AND r.state = 'active'
      GROUP BY 1, 2, 3`, [companyId]);
  let writeDown = D(0);
  for (const r of rows) {
    const nrv = D(r.revenue).times(D(1).minus(channelCommissionRate(w.reg, r.channel)));
    const cost = D(r.reserved_value ?? 0);
    if (cost.gt(nrv)) writeDown = writeDown.plus(cost.minus(nrv));
  }
  return { equityEur: money(bookEquity.minus(writeDown)), nrvWriteDownEur: money(writeDown.toDecimalPlaces(2)), contractsChecked: rows.length, operative: false as const,
    note: 'Proposta Master v3.5.21 §16, in attesa di approvazione: nessuna rivalutazione, concessione starter a zero, scorte al minore tra costo e realizzo solo se impegnate su contratto.' };
}

// ------------------------------------------------------------------------------------------------ panoramica (OE-007)
async function closedAnnateRevenue(q: Queryable, companyId: string): Promise<Decimal[]> {
  const cl = await closings(q, companyId);
  const rev = (b: Record<string, string>) => ['4000', '4100', '4200'].reduce((a, c) => a.plus(b[c] ?? 0), D(0));
  const out: Decimal[] = [];
  for (let i = 0; i < cl.length; i++) {
    const prev = cl[i - 1];
    if (i > 0 && prev!.season_no !== cl[i]!.season_no - 1) continue; // serie interrotta: annata non confrontabile
    out.push(rev(cl[i]!.balances).minus(prev ? rev(prev.balances) : D(0)));
  }
  return out;
}
export async function financeOverview(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const { bal, types } = await liveBalances(q, companyId);
  const b = (c: string) => bal[c] ?? D(0);
  const res = await reservedCash(q, companyId);
  const bs = balanceSheet(bal, types);
  const equity = D(bs.equity.total);
  const sc = await supplierCreditState(q, w, companyId);
  const receivables = await many<{ id: string; channel: string; amount_eur: string; commission_eur: string | null; due_at: Date }>(q,
    `SELECT id, channel, amount_eur::text, commission_eur::text, due_at FROM com_receivables WHERE company_id = $1 AND status = 'open' ORDER BY due_at, id`, [companyId]);
  const payables = await many<{ id: string; origin: string; description: string; residual_eur: string; due_at: Date | null; overdue: boolean }>(q,
    `SELECT id, origin, description, residual_eur::text, due_at, overdue FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open' ORDER BY due_at NULLS LAST, opened_at, id`, [companyId]);
  const exp = await bankExposure(q, companyId);
  const committed = exp.committed; // capitale residuo + fido concesso + impegni approvati non erogati + ristrutturazioni
  const rating = w.reg.param<string>('finance.rating_start');
  const cap = D(Math.max(0, equity.toNumber())).times(w.reg.param<Record<string, number>>('finance.rating_cap')[rating]!);
  const forecastH = w.reg.param<number>('finance.forecast_h');
  const horizon = new Date(now.getTime() + forecastH * 3_600_000);
  const schedule = [
    ...receivables.map((r) => ({ kind: 'receivable' as const, id: r.id, label: `Credito verso cliente (${r.channel})`, dueAt: r.due_at.toISOString(),
      amountEur: money(D(r.amount_eur).minus(r.commission_eur ?? 0)), grossEur: r.amount_eur, direction: 'in' as const, overdue: false, note: r.commission_eur === null ? 'commissione fissata all’incasso' : 'netto di commissione' })),
    ...payables.map((p) => ({ kind: 'payable' as const, id: p.id, label: p.description, dueAt: p.due_at?.toISOString() ?? null, amountEur: p.residual_eur, grossEur: p.residual_eur,
      direction: 'out' as const, overdue: p.overdue, note: p.due_at ? null : 'senza scadenza (saldo su richiesta)' })),
  ].sort((x, y) => (x.dueAt ?? '9999').localeCompare(y.dueAt ?? '9999') || x.id.localeCompare(y.id));
  const inWindow = (d: string | null) => d !== null && Date.parse(d) <= horizon.getTime();
  return {
    asOf: now.toISOString(),
    liquidity: { bookEur: money(b('1000')), reservedEur: money(res.total), availableEur: money(b('1000').minus(res.total)), reservations: res.bySource },
    equity: { bookEur: bs.equity.total, assetsEur: bs.assets.total, liabilitiesEur: bs.liabilities.total,
      note: 'PN contabile = attivo − passività, senza rivalutazione: base provvisoria operativa (credito fornitori, cap; Master §13, 3.5.22.7).',
      prudential: await prudentialEquityProposal(q, w, companyId, equity),
      guarantees: { status: 'pending' as const, reason: 'Garanzie finanziabili non operative: definizione dei beni vincolabili e del collateral da approvare (proposta in docs/M08_S02_Proposte.md). Concessione starter: valore zero.' } },
    receivables: { commercialGrossEur: money(b('1100')), commercialNetExpectedEur: money(receivables.reduce((a, r) => a.plus(r.amount_eur).minus(r.commission_eur ?? 0), D(0))), retailToCollectEur: money(b('1110')), open: receivables.length },
    commercialCredit: sc.status === 'pending' ? { status: 'pending' as const, reason: sc.reason }
      : { status: sc.status, reason: sc.reason, ceilingEur: sc.ceilingEur, exposureEur: sc.exposureEur, availableEur: sc.availableEur, payablesEur: money(b('2000')) },
    bankCredit: {
      financialDebtEur: money(b('2100')), loansOutstandingEur: money(exp.loansOutstanding), commitmentsEur: money(exp.commitments), rating, ratingScore: w.reg.param<number>('finance.rating_score_start'), ratingDynamic: false,
      ratingReason: 'Rating statico di partenza (Master §13): normalizzazione dei sotto-punteggi P0-21 da approvare.',
      globalCapEur: money(cap), committedEur: money(committed), capHeadroomEur: money(cap.minus(committed)),
      revolving: revolvingAvailability(exp.revolvingGranted, exp.revolvingUsed),
      loans: (await loansView(q, companyId)).loans,
      products: [
        { key: 'realestate', label: 'Mutuo immobiliare', status: 'blocked', reason: 'Collateral prudenziale e DSCR da approvare; preventivo disponibile' },
        { key: 'equipment', label: 'Finanziamento strumentale', status: 'blocked', reason: 'Collateral prudenziale e DSCR da approvare; preventivo disponibile' },
        { key: 'revolving', label: 'Fido revolving operativo', status: 'blocked', reason: 'Limite DSCR non calcolabile; termini consultabili' },
      ],
    },
    schedule, forecast: { horizonH: forecastH, horizonAt: horizon.toISOString(),
      inEur: money(schedule.filter((s) => s.direction === 'in' && inWindow(s.dueAt)).reduce((a, s) => a.plus(s.amountEur), D(0))),
      outEur: money(schedule.filter((s) => s.direction === 'out' && inWindow(s.dueAt)).reduce((a, s) => a.plus(s.amountEur), D(0))),
      note: 'Solo flussi contrattuali con scadenza; nessuna merce invenduta fra gli incassi (Master §13). Previsione completa OE-089 nella tranche successiva.' },
  };
}

// ------------------------------------------------------------------------------------------------ OE-030
export async function loanPreview(q: Queryable, worldId: string, companyId: string, body: { purpose: string; assetPriceEur: string; requestedEur: string; durationAnnate: number }, now: Date = new Date()) {
  const w = await loadWorldV3522(q, worldId);
  const { bal, types } = await liveBalances(q, companyId);
  const res = await reservedCash(q, companyId);
  const price = D(body.assetPriceEur); const req = D(body.requestedEur);
  if (!price.gt(0) || req.lt(0)) throw new DomainError('VALIDATION_ERROR', 'Prezzo dell’asset e importo richiesto non validi');
  if (!(body.purpose in w.reg.param<Record<string, number>>('finance.ltv'))) throw new DomainError('VALIDATION_ERROR', 'Finalità non prevista dal registro');
  const quote = loanQuote(w.reg, { purpose: body.purpose, assetPriceEur: price, requestedEur: req, durationAnnate: body.durationAnnate, equityEur: D(balanceSheet(bal, types).equity.total),
    committedEur: (await bankExposure(q, companyId)).committed, availableCashEur: (bal['1000'] ?? D(0)).minus(res.total) });
  // simulazione del piano francese (rata per annata, tasso fisso): solo se tasso e durata sono definiti
  const plan = quote.rate !== null && req.gt(0) && Number.isInteger(body.durationAnnate) && body.durationAnnate >= 1
    ? amortizationPlan(req, quote.rate, body.durationAnnate, now, w.reg.param<number>('clock.season_real_h')) : [];
  const proposal = body.purpose === 'grove_renewal' ? { product: 'equipment', status: 'proposal', note: 'Classificazione proposta come finanziamento strumentale (LTV 60%, 3–8 annate dal registro): garanzia il solo impianto rinnovato su terreno acquistato; nessun nuovo mutuo sul terreno; impianto su concessione starter senza valore di garanzia. Erogazione bloccata fino ad approvazione.' } : null;
  return { ...quote, plan, classificationProposal: proposal };
}
export async function revolvingView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId);
  const { bal, types } = await liveBalances(q, companyId);
  return revolvingTerms(w.reg, { equityEur: D(balanceSheet(bal, types).equity.total), closedAnnateRevenue: await closedAnnateRevenue(q, companyId), committedEur: (await bankExposure(q, companyId)).committed });
}
/** Conferma di finanziamento o fido: bloccata finché le regole mancanti non sono approvate (nessun credito attivato). */
export function creditConfirmationBlocked(): never {
  throw new DomainError('ACTION_BLOCKED', 'Finanziamenti e fido non attivabili: rating dinamico (P0-21), patrimonio prudenziale e DSCR da approvare', { reason: 'CREDIT_RULES_PENDING' });
}

// ------------------------------------------------------------------------------------------------ OE-089 previsione
/**
 * Previsione della liquidità su `finance.forecast_h` (Master §13): cassa disponibile (contabile − prenotata; le uscite
 * prenotate sono già dedotte) + flussi contrattuali con data certa: incassi netti dei crediti verso clienti, debiti a
 * scadenza, rate, imposte, canoni e depositi delle locazioni all'apertura d'annata. Nessuna merce invenduta e nessun
 * incasso retail non ancora riscosso fra gli incassi certi (esposto a parte). Fido disponibile separato (non incasso).
 */
export async function liquidityForecast(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const { bal } = await liveBalances(q, companyId);
  const res = await reservedCash(q, companyId);
  const h = w.reg.param<number>('finance.forecast_h');
  const until = new Date(now.getTime() + h * 3_600_000);
  const flows: ForecastFlow[] = [];
  const iso = (d: Date) => (d.getTime() < now.getTime() ? now : d).toISOString();
  for (const r of await many<{ channel: string; amount_eur: string; commission_eur: string | null; due_at: Date }>(q,
    `SELECT channel, amount_eur::text, commission_eur::text, due_at FROM com_receivables WHERE company_id = $1 AND status = 'open' AND due_at <= $2`, [companyId, until])) {
    flows.push({ at: iso(r.due_at), kind: 'receivable', label: `Incasso credito verso cliente (${r.channel})`, amountEur: money(D(r.amount_eur).minus(r.commission_eur ?? 0)), direction: 'in' });
  }
  for (const p of await many<{ description: string; residual_eur: string; due_at: Date }>(q,
    `SELECT description, residual_eur::text, due_at FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open' AND due_at IS NOT NULL AND due_at <= $2`, [companyId, until])) {
    flows.push({ at: iso(p.due_at), kind: 'payable', label: p.description, amountEur: p.residual_eur, direction: 'out' });
  }
  for (const i of await many<{ n: number; annate: number; due_at: Date; amount: string; status: string }>(q,
    `SELECT i.n, l.annate, i.due_at, (i.principal_eur + i.interest_eur)::text AS amount, i.status FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id
      WHERE l.company_id = $1 AND l.status = 'active' AND i.status IN ('scheduled','overdue') AND i.due_at <= $2`, [companyId, until])) {
    flows.push({ at: iso(i.due_at), kind: 'installment', label: `Rata ${i.n}/${i.annate}${i.status === 'overdue' ? ' (scaduta)' : ''}`, amountEur: money(D(i.amount)), direction: 'out' });
  }
  for (const t of await many<{ season_no: number; tax_eur: string; due_at: Date }>(q,
    `SELECT season_no, tax_eur::text, due_at FROM fin_tax_assessments WHERE company_id = $1 AND status IN ('due','overdue') AND due_at <= $2`, [companyId, until])) {
    flows.push({ at: iso(t.due_at), kind: 'tax', label: `Imposte dell'annata ${t.season_no}`, amountEur: t.tax_eur, direction: 'out' });
  }
  const next = await maybeOne<{ season_no: number; ends_at: Date }>(q, `SELECT season_no, ends_at FROM seasons WHERE world_id = $1 AND status = 'open' ORDER BY season_no DESC LIMIT 1`, [worldId]);
  if (next && next.ends_at.getTime() <= until.getTime()) {
    const ns = next.season_no + 1;
    for (const l of await many<{ rent_eur_season: string; deposit_eur: string; paid_through_season_no: number; end_season_no: number | null }>(q,
      `SELECT rent_eur_season::text, deposit_eur::text, paid_through_season_no, end_season_no FROM ind_leases WHERE company_id = $1 AND status = 'active'`, [companyId])) {
      if (l.end_season_no !== null && ns > l.end_season_no) flows.push({ at: iso(next.ends_at), kind: 'lease_deposit', label: 'Restituzione del deposito di locazione', amountEur: l.deposit_eur, direction: 'in' });
      else if (l.paid_through_season_no < ns) flows.push({ at: iso(next.ends_at), kind: 'lease_rent', label: `Canone di locazione annata ${ns}`, amountEur: l.rent_eur_season, direction: 'out' });
    }
  }
  const exp = await bankExposure(q, companyId);
  const rev = revolvingAvailability(exp.revolvingGranted, exp.revolvingUsed);
  const f = forecastLiquidity((bal['1000'] ?? D(0)).minus(res.total), flows, D(rev.availableEur));
  return { asOf: now.toISOString(), horizonH: h, horizonAt: until.toISOString(), bookEur: money(bal['1000'] ?? D(0)), reservedEur: money(res.total), ...f,
    revolving: { ...rev, status: 'not_granted' as const, reason: 'Fido non concedibile: limite DSCR non calcolabile (definizione del cash flow documentato da approvare).' },
    retailCollectibleEur: money(bal['1110'] ?? D(0)),
    excluded: ['Merci invendute e ricavi ipotetici', 'Incassi retail da riscuotere (su richiesta, esposti a parte)', 'Uscite già prenotate (dedotte dalla cassa disponibile)', 'Costi d’annata non contrattuali (manutenzioni, gestione) addebitati alla chiusura'] };
}

// ------------------------------------------------------------------------------------------------ OE-081 riconciliazione
export async function supplierCreditReconciliation(q: Queryable, companyId: string) {
  const pay = await reconcilePayables(q, companyId);
  const c = await one<{ reserved: string; res_cash: string; overdue: number; open: number }>(q, `SELECT
      (SELECT coalesce(sum(amount_eur) FILTER (WHERE status = 'reserved'),0) FROM supplier_credit_commitments WHERE company_id = $1)::text AS reserved,
      '0'::text AS res_cash,
      (SELECT count(*)::int FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open' AND overdue) AS overdue,
      (SELECT count(*)::int FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open') AS open`, [companyId]);
  return { ledgerEur: pay.ledgerEur, subledgerEur: pay.subledgerEur, diffEur: pay.diffEur, ok: D(pay.diffEur).eq(0), reservedNotInvoicedEur: money(D(c.reserved)), openPayables: c.open, overduePayables: c.overdue,
    note: 'Il conto 2000 coincide con il sottoregistro dei debiti; il credito impegnato non ancora fatturato non è un debito contabile ma occupa il massimale.' };
}
