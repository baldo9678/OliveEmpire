/**
 * M08-S03 — Sistema bancario (Master §13, Balance 3.5.22.10; approvazioni del proprietario 2026-12-07).
 *
 * - Patrimonio prudenziale (DEC-148): PN contabile − svalutazione prudenziale delle scorte impegnate su contratti
 *   accettati il cui valore netto di realizzo è inferiore al costo. Nessuna scrittura contabile (distinta dalle
 *   svalutazioni effettive), nessuna rivalutazione, concessione starter a zero (costo storico nullo, DEC-024),
 *   passività integralmente dedotte, commissioni per competenza già nel PN (non sottratte di nuovo), nessun haircut.
 *   Attivo prudenziale = attivo contabile − la stessa svalutazione. Base di rating, cap bancario e credito fornitori.
 * - Rating dinamico (P0-21) alla chiusura d'annata; startup BBB 65; ±1 classe per annata; CCC straordinario per
 *   insolvenza grave o patrimonio negativo. Solo nuovi contratti.
 * - Stato del credito (regolare / tensione / insolvente / ristrutturazione), timer dell'insolvenza grave.
 *
 * Nei mondi registrati su snapshot anteriori alla 3.5.22.10 il rating resta statico e il credito non è attivabile.
 */
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  CASH_CATEGORIES, balanceSheet, channelCommissionRate, creditState, eventSpec, equityScore, punctualityScore, ratingNormalization, ratingUpdate,
  seasonPosition, serviceCapacityScore, type CreditBlock, type Obligation, type OverdueItem, type RatingReason,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { scheduleEvent } from '../scheduler';
import { closings, liveBalances } from './finance';
import { loadWorldV3522, type WorldV3522 } from './context';
import { commissionChannel } from './commercial-policy';

const money = (d: Decimal) => toMoneyString(d);
const H = 3_600_000;
/** Granularità tecnica del controllo del timer d'insolvenza grave (non è un parametro di gioco). */
export const CREDIT_CHECK_STEP_H = 1;

export function creditRulesActive(w: WorldV3522): boolean { return ratingNormalization(w.reg) !== null; }

// ------------------------------------------------------------------------------------------------ patrimonio prudenziale
export interface PrudentialPosition { bookEquityEur: string; bookAssetsEur: string; nrvWriteDownEur: string; equityEur: string; assetsEur: string; contractsChecked: number; operative: boolean }
/** Svalutazione prudenziale: scorte impegnate su contratti B2B accettati con NRV (prezzo netto di commissione) < costo. */
async function nrvWriteDown(q: Queryable, w: WorldV3522, companyId: string): Promise<{ eur: Decimal; n: number }> {
  const rows = await many<{ channel: string; revenue: string; reserved_value: string | null }>(q,
    `SELECT o.channel, v.value_eur::text AS revenue, sum(l.book_value * r.quantity / nullif(l.quantity, 0))::text AS reserved_value
       FROM inventory_reservations r JOIN inventory_lots l ON l.id = r.lot_id
       JOIN com_b2b_orders o ON o.id::text = split_part(r.source_id, '#', 1) JOIN com_b2b_order_values_v v ON v.order_id=o.id
      WHERE r.company_id = $1 AND r.source_type = 'b2b_order' AND r.state = 'active'
      GROUP BY o.id,o.channel,v.value_eur ORDER BY o.id`, [companyId]);
  let wd = D(0);
  for (const r of rows) {
    const nrv = D(r.revenue).times(D(1).minus(channelCommissionRate(w.reg, commissionChannel(w,r.channel))));
    const cost = D(r.reserved_value ?? 0);
    if (cost.gt(nrv)) wd = wd.plus(cost.minus(nrv));
  }
  return { eur: wd.toDecimalPlaces(2), n: rows.length };
}
export async function prudentialPosition(q: Queryable, w: WorldV3522, companyId: string): Promise<PrudentialPosition> {
  const { bal, types } = await liveBalances(q, companyId);
  const bs = balanceSheet(bal, types);
  const wd = await nrvWriteDown(q, w, companyId);
  const eq = D(bs.equity.total).minus(wd.eur); const as = D(bs.assets.total).minus(wd.eur);
  return { bookEquityEur: bs.equity.total, bookAssetsEur: bs.assets.total, nrvWriteDownEur: money(wd.eur), equityEur: money(eq), assetsEur: money(as), contractsChecked: wd.n, operative: creditRulesActive(w) };
}
/** Base operativa del credito: patrimonio prudenziale (3.5.22.10) o PN contabile per gli snapshot anteriori. */
export async function creditEquityBase(q: Queryable, w: WorldV3522, companyId: string): Promise<Decimal> {
  const p = await prudentialPosition(q, w, companyId);
  return D(p.operative ? p.equityEur : p.bookEquityEur);
}

// ------------------------------------------------------------------------------------------------ flussi e servizio del debito
/** Flusso di cassa operativo delle annate chiuse consecutive (vendite, acquisti, imposte, altro; interessi esclusi: finanziamento). */
export async function closedOperatingCashFlows(q: Queryable, companyId: string): Promise<Array<{ seasonNo: number; eur: Decimal }>> {
  const cl = await closings(q, companyId);
  const op = (f: Record<string, string>) => CASH_CATEGORIES.filter((c) => c.startsWith('op_')).reduce((a, c) => a.plus(f[c] ?? 0), D(0));
  const out: Array<{ seasonNo: number; eur: Decimal }> = [];
  for (let i = 0; i < cl.length; i++) {
    const prev = cl[i - 1];
    if (i > 0 && prev!.season_no !== cl[i]!.season_no - 1) continue;
    out.push({ seasonNo: cl[i]!.season_no, eur: op(cl[i]!.cash_flows).minus(prev ? op(prev.cash_flows) : D(0)) });
  }
  return out;
}
export async function averageOperatingCashFlow(q: Queryable, w: WorldV3522, companyId: string): Promise<{ averageEur: Decimal | null; annate: Array<{ seasonNo: number; eur: string }> }> {
  const all = await closedOperatingCashFlows(q, companyId);
  const last = all.slice(-w.reg.param<number>('finance.rolling_annate'));
  return { averageEur: last.length ? last.reduce((a, x) => a.plus(x.eur), D(0)).div(last.length).toDecimalPlaces(2) : null, annate: last.map((x) => ({ seasonNo: x.seasonNo, eur: money(x.eur) })) };
}
/** Servizio del debito dell'annata: rate (capitale + interessi) dei contratti in essere in scadenza nell'annata successiva a `at`. */
export async function annualDebtService(q: Queryable, w: WorldV3522, companyId: string, at: Date): Promise<Decimal> {
  const to = new Date(at.getTime() + w.reg.param<number>('clock.season_real_h') * H);
  const r = await one<{ s: string }>(q, `SELECT coalesce(sum(i.principal_eur + i.interest_eur),0)::text AS s FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id
     WHERE l.company_id = $1 AND l.status = 'active' AND i.status IN ('scheduled','overdue') AND i.due_at > $2 AND i.due_at <= $3`, [companyId, at, to]);
  return D(r.s);
}

// ------------------------------------------------------------------------------------------------ puntualità
async function obligationsSince(q: Queryable, companyId: string, from: Date): Promise<Obligation[]> {
  const inst = await many<{ amount: string; due_at: Date; paid_at: Date | null }>(q, `SELECT (i.principal_eur + i.interest_eur)::text AS amount, i.due_at, i.paid_at
     FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND i.status <> 'cancelled' AND i.due_at >= $2`, [companyId, from]);
  const tax = await many<{ amount: string; due_at: Date; paid_at: Date | null }>(q, `SELECT tax_eur::text AS amount, due_at, paid_at FROM fin_tax_assessments
     WHERE company_id = $1 AND tax_eur > 0 AND due_at IS NOT NULL AND due_at >= $2`, [companyId, from]);
  const sup = await many<{ amount: string; due_at: Date; paid_at: Date | null }>(q, `SELECT p.initial_eur::text AS amount, p.due_at,
       CASE WHEN p.status = 'settled' THEN (SELECT max(paid_at) FROM v3522_supplier_payable_payments x WHERE x.payable_id = p.id) END AS paid_at
     FROM v3522_supplier_payables p WHERE p.company_id = $1 AND p.origin = 'trade_credit' AND p.due_at IS NOT NULL AND p.due_at >= $2`, [companyId, from]);
  return [...inst, ...tax, ...sup].map((o) => ({ amount: Number(o.amount), dueAt: o.due_at.getTime(), paidAt: o.paid_at ? o.paid_at.getTime() : null }));
}
/** Inizio della finestra d'osservazione: inizio dell'annata (corrente − `finance.rolling_annate`), limitato alla prima. */
async function windowStart(q: Queryable, w: WorldV3522, at: Date): Promise<Date> {
  const cur = seasonPosition(w.clock, w.epoch, at).season;
  const s = await maybeOne<{ starts_at: Date }>(q, 'SELECT starts_at FROM seasons WHERE world_id = $1 AND season_no = $2', [w.id, Math.max(1, cur - w.reg.param<number>('finance.rolling_annate'))]);
  return s?.starts_at ?? new Date(0);
}

// ------------------------------------------------------------------------------------------------ rating
export interface RatingView {
  cls: string; score: number; dynamic: boolean; reason: RatingReason; computedAt: string | null; seasonNo: number | null;
  punctuality: number | null; serviceCapacity: number | null; equity: number | null; dscr: number | null; history: Array<{ seasonNo: number | null; kind: string; cls: string; score: number; reason: string; computedAt: string }>;
}
export async function currentRating(q: Queryable, w: WorldV3522, companyId: string): Promise<RatingView> {
  const rows = await many<{ season_no: number | null; kind: string; class: string; score: string; reason: RatingReason; punctuality: string; service_capacity: string; equity_score: string; dscr: string | null; computed_at: Date }>(q,
    `SELECT season_no, kind, class, score::text, reason, punctuality::text, service_capacity::text, equity_score::text, dscr::text, computed_at FROM fin_ratings WHERE company_id = $1 ORDER BY computed_at DESC, id DESC LIMIT 12`, [companyId]);
  const history = rows.map((r) => ({ seasonNo: r.season_no, kind: r.kind, cls: r.class, score: Number(r.score), reason: r.reason, computedAt: r.computed_at.toISOString() }));
  const last = rows[0];
  if (!last) return { cls: w.reg.param<string>('finance.rating_start'), score: w.reg.param<number>('finance.rating_score_start'), dynamic: creditRulesActive(w), reason: creditRulesActive(w) ? 'startup' : 'static', computedAt: null, seasonNo: null,
    punctuality: null, serviceCapacity: null, equity: null, dscr: null, history };
  return { cls: last.class, score: Number(last.score), dynamic: true, reason: last.reason, computedAt: last.computed_at.toISOString(), seasonNo: last.season_no,
    punctuality: Number(last.punctuality), serviceCapacity: Number(last.service_capacity), equity: Number(last.equity_score), dscr: last.dscr === null ? null : Number(last.dscr), history };
}
/** Sotto-punteggi correnti (P, S, E) e DSCR storico, calcolati senza scrivere: usati dalla chiusura e dalla consultazione. */
export async function ratingInputs(q: Queryable, w: WorldV3522, companyId: string, at: Date) {
  const n = ratingNormalization(w.reg);
  if (!n) return null;
  const obl = await obligationsSince(q, companyId, await windowStart(q, w, at));
  const P = punctualityScore(obl, at.getTime(), n);
  const ocf = await averageOperatingCashFlow(q, w, companyId);
  const service = await annualDebtService(q, w, companyId, at);
  const S = serviceCapacityScore(ocf.averageEur === null ? null : ocf.averageEur.toNumber(), service.toNumber(), n);
  const pp = await prudentialPosition(q, w, companyId);
  const E = equityScore(Number(pp.equityEur), Number(pp.assetsEur), n);
  return { n, P, S, E, ocf, serviceEur: money(service), prudential: pp };
}
async function writeRating(tx: Tx, w: WorldV3522, companyId: string, i: { seasonNo: number | null; kind: 'annual' | 'extraordinary'; at: Date; severe: boolean }) {
  const inp = (await ratingInputs(tx, w, companyId, i.at))!;
  const prev = await currentRating(tx, w, companyId);
  const closed = (await closings(tx, companyId)).length;
  const r = ratingUpdate(w.reg, inp.n, { closedAnnate: closed, punctuality: inp.P.score, serviceCapacity: inp.S.score, equity: inp.E.score,
    previousClass: prev.computedAt ? prev.cls : null, severeInsolvency: i.severe, negativeEquity: D(inp.prudential.bookEquityEur).lt(0) }); // P0-21: «Patrimonio netto negativo» = PN contabile
  const details = { obligationsDueEur: inp.P.dueEur, operatingCashFlow: inp.ocf, debtServiceEur: inp.serviceEur, prudential: inp.prudential, equityRatio: inp.E.ratio, weights: w.reg.param<number[]>('finance.rating_weights') };
  const ins = await maybeOne<{ id: string }>(tx, `INSERT INTO fin_ratings(world_id, company_id, season_no, kind, score, raw_class, class, previous_class, reason, punctuality, service_capacity, equity_score, dscr, details, computed_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT (company_id, season_no) WHERE kind = 'annual' DO NOTHING RETURNING id`,
    [w.id, companyId, i.seasonNo, i.kind, r.score, r.rawClass, r.cls, prev.cls, r.reason, inp.P.score.toFixed(4), inp.S.score.toFixed(4), inp.E.score.toFixed(4), inp.S.dscr, JSON.stringify(details), i.at]);
  return ins ? r : null;
}
/** Aggiornamento ordinario alla chiusura d'annata (dopo imposte e istantanea). Idempotente per (azienda, annata). */
export async function rateCompaniesForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const w = await loadWorldV3522(tx, worldId);
  if (!creditRulesActive(w)) return;
  for (const c of await many<{ id: string }>(tx, 'SELECT company_id AS id FROM fin_season_closings WHERE world_id = $1 AND season_no = $2 ORDER BY company_id', [worldId, seasonNo])) {
    const st = await maybeOne<{ severe_since: Date | null }>(tx, 'SELECT severe_since FROM fin_credit_status WHERE company_id = $1', [c.id]);
    await writeRating(tx, w, c.id, { seasonNo, kind: 'annual', at, severe: !!st?.severe_since });
  }
}

// ------------------------------------------------------------------------------------------------ stato del credito
async function overdueItems(q: Queryable, companyId: string): Promise<OverdueItem[]> {
  const rows = await many<{ kind: OverdueItem['kind']; amount: string; due_at: Date }>(q, `
    SELECT 'installment' AS kind, (i.principal_eur + i.interest_eur)::text AS amount, i.due_at FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND i.status = 'overdue'
    UNION ALL SELECT 'tax', tax_eur::text, due_at FROM fin_tax_assessments WHERE company_id = $1 AND status = 'overdue'
    UNION ALL SELECT 'supplier', residual_eur::text, due_at FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open' AND overdue AND due_at IS NOT NULL`, [companyId]);
  return rows.map((r) => ({ kind: r.kind, amount: D(r.amount), dueAt: r.due_at.getTime(), restructurable: r.kind === 'installment' }));
}
export async function creditStatusView(q: Queryable, w: WorldV3522, companyId: string, at: Date) {
  const items = await overdueItems(q, companyId);
  const plan = await maybeOne<{ n: number }>(q, `SELECT count(*)::int AS n FROM fin_loans WHERE company_id = $1 AND product = 'restructuring' AND status = 'active'`, [companyId]);
  const eq = D((await prudentialPosition(q, w, companyId)).bookEquityEur); // Master §13: «frazione PN positivo», «PN negativo è condizione distinta» (PN contabile)
  const s = creditState({ overdue: items, planActive: (plan?.n ?? 0) > 0, at: at.getTime(), graceH: w.reg.param<number>('finance.grace_h'), equityEur: eq, severeFraction: w.reg.param<number>('finance.severe_overdue_equity_fraction') });
  const t = await maybeOne<{ over_threshold_since: Date | null; severe_since: Date | null }>(q, 'SELECT over_threshold_since, severe_since FROM fin_credit_status WHERE company_id = $1', [companyId]);
  const durH = w.reg.param<number>('finance.severe_duration_h');
  const byKind = (k: OverdueItem['kind']) => money(items.filter((i) => i.kind === k).reduce((a, i) => a.plus(i.amount), D(0)));
  return { ...s, equityBaseEur: money(eq), byKind: { installments: byKind('installment'), taxes: byKind('tax'), suppliers: byKind('supplier') },
    graceH: w.reg.param<number>('finance.grace_h'), severeDurationH: durH, overThresholdSince: t?.over_threshold_since?.toISOString() ?? null,
    severeAt: t?.over_threshold_since && !t.severe_since ? new Date(t.over_threshold_since.getTime() + durH * H).toISOString() : null,
    severe: !!t?.severe_since, severeSince: t?.severe_since?.toISOString() ?? null };
}
/** Blocchi del nuovo credito dallo stato (Master §13: in insolvenza e ristrutturazione niente nuovo credito). */
export async function creditStateBlocks(q: Queryable, w: WorldV3522, companyId: string, at: Date): Promise<CreditBlock[]> {
  const s = await creditStatusView(q, w, companyId, at);
  const out: CreditBlock[] = [];
  if (s.state === 'insolvente') out.push({ code: 'STATE_INSOLVENT', reason: 'Obbligazioni scadute oltre la grace: nessun nuovo credito' });
  if (s.state === 'ristrutturazione') out.push({ code: 'STATE_RESTRUCTURING', reason: 'Piano di rientro attivo: nessun nuovo credito' });
  if (s.severe) out.push({ code: 'SEVERE_INSOLVENCY', reason: 'Insolvenza grave: nessun nuovo credito' });
  return out;
}
/**
 * Aggiorna il timer dell'insolvenza grave: arretrato oltre `finance.severe_overdue_equity_fraction` × PN contabile
 * positivo (Master §13) ininterrottamente per `finance.severe_duration_h` → insolvenza grave (rating CCC straordinario).
 * Il timer si azzera quando l'arretrato rientra sotto la soglia. Idempotente; ricontrollo programmato finché esistono arretrati.
 */
export async function refreshCreditStatus(tx: Tx, worldId: string, companyId: string, at: Date): Promise<void> {
  const w = await loadWorldV3522(tx, worldId);
  if (!creditRulesActive(w)) return;
  await tx.query(`INSERT INTO fin_credit_status(company_id, world_id, updated_at) VALUES ($1,$2,$3) ON CONFLICT (company_id) DO NOTHING`, [companyId, worldId, at]);
  const cur = await one<{ over_threshold_since: Date | null; severe_since: Date | null }>(tx, 'SELECT over_threshold_since, severe_since FROM fin_credit_status WHERE company_id = $1 FOR UPDATE', [companyId]);
  const s = await creditStatusView(tx, w, companyId, at);
  const durMs = w.reg.param<number>('finance.severe_duration_h') * H;
  let since = cur.over_threshold_since; let severe = cur.severe_since;
  const over = s.overThreshold;
  if (!over) { since = null; severe = null; }
  else if (!since) since = at;
  if (over && since && !severe && at.getTime() - since.getTime() >= durMs) {
    severe = at;
    const r = await currentRating(tx, w, companyId);
    if (r.cls !== 'CCC') await writeRating(tx, w, companyId, { seasonNo: null, kind: 'extraordinary', at, severe: true });
  }
  await tx.query('UPDATE fin_credit_status SET over_threshold_since = $2, severe_since = $3, updated_at = $4 WHERE company_id = $1', [companyId, since, severe, at]);
  if (Number(s.arrearsEur) > 0) {
    const next = new Date(Math.floor(at.getTime() / (CREDIT_CHECK_STEP_H * H)) * CREDIT_CHECK_STEP_H * H + CREDIT_CHECK_STEP_H * H);
    await scheduleEvent(tx, { worldId, companyId, type: 'CREDIT_STATUS_CHECK', ...eventSpec('CREDIT_STATUS_CHECK'), executeAt: next, payload: { companyId }, idempotencyKey: `credit-check:${companyId}:${next.toISOString()}` });
  }
}

// ------------------------------------------------------------------------------------------------ 3.5.22.11: startup e vita finanziabile
/**
 * MIG-DISC-34 — Flussi contrattuali netti documentati dell'annata successiva (procedura startup): crediti verso clienti
 * aperti con scadenza entro l'orizzonte e ordini B2B accettati non ancora spediti (mai entrambi per lo stesso ordine),
 * al netto delle commissioni di canale; meno debiti verso fornitori a scadenza (o già esigibili), imposte dovute e canoni
 * di locazione dell'annata. Il servizio del debito resta al denominatore (non sottratto qui). Nessuna vendita ipotetica.
 */
export async function startupContractualFlows(q: Queryable, w: WorldV3522, companyId: string, at: Date) {
  const horizon = new Date(at.getTime() + w.reg.param<number>('clock.season_real_h') * 3_600_000);
  const rec = await many<{ amount: string; channel: string }>(q, `SELECT amount_eur::text AS amount, channel FROM com_receivables WHERE company_id = $1 AND status = 'open' AND due_at <= $2`, [companyId, horizon]);
  const ord = await many<{ amount: string; channel: string }>(q, `SELECT v.value_eur::text AS amount, o.channel FROM com_b2b_orders o JOIN com_b2b_order_values_v v ON v.order_id=o.id WHERE o.company_id = $1 AND status IN ('accepted','covered') AND due_at <= $2
    AND NOT EXISTS (SELECT 1 FROM com_receivables r WHERE r.order_id = o.id)`, [companyId, horizon]);
  const net = (rows: Array<{ amount: string; channel: string }>) => rows.reduce((a, r) => a.plus(D(r.amount).times(1 - channelCommissionRate(w.reg, commissionChannel(w,r.channel)))), D(0));
  const inflow = net(rec).plus(net(ord));
  const payables = D((await one<{ v: string }>(q, `SELECT coalesce(sum(residual_eur),0)::text AS v FROM v3522_supplier_payables WHERE company_id = $1 AND residual_eur > 0 AND (due_at IS NULL OR due_at <= $2)`, [companyId, horizon])).v);
  const taxes = D((await one<{ v: string }>(q, `SELECT coalesce((SELECT balance FROM accounts WHERE company_id = $1 AND code = '2200'),0)::text AS v`, [companyId])).v);
  const rents = D((await one<{ v: string }>(q, `SELECT coalesce(sum(rent_eur_season),0)::text AS v FROM ind_leases WHERE company_id = $1 AND status = 'active'`, [companyId])).v);
  const eur = inflow.minus(payables).minus(taxes).minus(rents).toDecimalPlaces(2);
  return { eur, detail: `crediti ${rec.length} e ordini B2B ${ord.length} netti di commissioni ${toMoneyString(inflow.toDecimalPlaces(2))} € − debiti ${toMoneyString(payables)} € − imposte ${toMoneyString(taxes)} € − canoni ${toMoneyString(rents)} €` };
}
/** Ore di lavoro cumulate di ogni macchina dell'azienda alla chiusura (storico per MIG-DISC-35). Idempotente. */
export async function snapshotMachineHours(tx: Tx, worldId: string, seasonNo: number): Promise<void> {
  await tx.query(`INSERT INTO ind_machine_season_hours(company_id, asset_id, family, season_no, work_h_cum)
    SELECT company_id, id, family, $2, work_h FROM ind_assets WHERE world_id = $1 AND kind = 'machine' AND status <> 'retired' ON CONFLICT DO NOTHING`, [worldId, seasonNo]);
}
/**
 * MIG-DISC-35 — Vita finanziabile di una macchina a ore: ⌊ore residue / massimo utilizzo annuo della stessa famiglia
 * nell'azienda (ultime `finance.rolling_annate` annate chiuse, una macchina per annata)⌋. Senza storico o con utilizzo
 * nullo: null (vale la sola durata del prodotto). Le ore residue sono quelle effettive dell'asset (cessione e riacquisto
 * non le azzerano).
 */
export async function machineFinanceableLife(q: Queryable, w: WorldV3522, companyId: string, family: string, usedH: Decimal | string) {
  const life = w.reg.param<number>(`industry.machines.${family}.life_work_h`); const residual = Math.max(0, life - Number(usedH));
  const n = w.reg.param<number>('finance.rolling_annate');
  const rows = await many<{ use: string; season_no: number }>(q, `SELECT (h.work_h_cum - p.work_h_cum)::text AS use, h.season_no FROM ind_machine_season_hours h
    JOIN ind_machine_season_hours p ON p.company_id = h.company_id AND p.asset_id = h.asset_id AND p.season_no = h.season_no - 1
    WHERE h.company_id = $1 AND h.family = $2 AND h.season_no > (SELECT coalesce(max(season_no),0) FROM ind_machine_season_hours WHERE company_id = $1) - $3`, [companyId, family, n]);
  const maxUse = rows.reduce((m, r) => Math.max(m, Number(r.use)), 0);
  if (!rows.length || maxUse <= 0) return { annate: null as number | null, residualH: residual, maxUseH: maxUse, note: `ore residue ${residual.toFixed(0)} h; ${rows.length ? 'utilizzo storico nullo' : 'nessuno storico annuo della famiglia'}: vale la sola durata normativa del prodotto` };
  const annate = Math.floor(residual / maxUse);
  return { annate, residualH: residual, maxUseH: maxUse, note: `vita finanziabile ${annate} annate = ⌊${residual.toFixed(0)} h residue / ${maxUse.toFixed(0)} h (massimo utilizzo annuo ${family} nelle ultime ${n} annate chiuse)⌋` };
}
