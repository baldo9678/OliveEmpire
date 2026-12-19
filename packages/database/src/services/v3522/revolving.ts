/**
 * M09-S02 — Fido revolving operativo (Master §13; Balance 3.5.22.11 MIG-DISC-31: usi ammessi ed esclusi).
 *
 * Concessione su richiesta entro `revolvingTerms` (quota del patrimonio prudenziale, quota del fatturato medio o limite
 * startup, margine del cap complessivo, limite DSCR; senza annate chiuse il DSCR usa i soli flussi contrattuali netti).
 * Il fido concesso conta per intero nell'impegnato del cap. Utilizzo automatico solo per gli usi ammessi e solo per la
 * parte che la liquidità libera non copre (Dr 1000 / Cr 2150); usi esclusi e non classificati mai. Ogni incasso rientra
 * automaticamente nella stessa transazione del minore tra utilizzato, incasso e liquidità libera (le prenotazioni non si
 * toccano; scrittura separata, l'incasso non è duplicato nel rendiconto). Interessi semplici solo sull'utilizzato
 * (`utilizzato × tasso × ore / annata`), maturati a ogni movimento e alla chiusura (5750 / 2150), pagati alla chiusura
 * dalla liquidità libera; non pagati restano dovuti e bloccano nuovi utilizzi (nessuna capitalizzazione che crei
 * disponibilità). Revisione annua senza azzeramento: concesso ricalcolato, utilizzo eccedente → aumenti bloccati.
 * Saturazione (3.5.22.12): soglia 80% del concesso, persistenza per revisioni annuali consecutive (2: blocco aumenti; 4: piano).
 * Piano da saturazione (3.5.22.13, `finance.revolving_saturation_plan_terms`): dall'innesco nessun nuovo utilizzo; conversione
 * atomica su scelta della durata dell'azienda (entro `finance.restructure_annate`; chi sceglie e l'esito senza scelta sono
 * pending: `finance.revolving_saturation_plan_duration_choice`) dell'utilizzato effettivo in un piano alla francese al tasso
 * `finance.restructure_rate` (2150 → 2100, nessuna liquidità nuova, esposizione invariata); gli interessi maturati restano
 * dovuti sul fido, non capitalizzati; il rientro automatico dagli incassi continua sull'utilizzato.
 */
import pg from 'pg';
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { eventSpec, restructuringPlan, revolvingTerms, saturationReview } from '@olive/simulation/v3522';
import { scheduleEvent } from '../scheduler';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { loadWorldV3522, type WorldV3522 } from './context';
import { annualDebtService, averageOperatingCashFlow, creditEquityBase, creditRulesActive, creditStateBlocks, currentRating, refreshCreditStatus, startupContractualFlows } from './credit';
import { closings } from './finance';
import { bankExposure, LOAN_ACCOUNT, scheduleInstallments } from './loans';
import { commercialV11C } from './commercial-policy';
import { m09s02Active } from './management';

export const REVOLVING_ACCOUNT = '2150';
export type RevolvingUse = 'olive_oil_purchase' | 'fertilizer_phyto' | 'packaging' | 'water_energy' | 'ordinary_maintenance' | 'transport' | 'industrial_processing' | 'bulk_transfer';
function eligibleUses(w: WorldV3522): string[] {
  const uses = w.reg.param<string[]>('finance.revolving_eligible_uses');
  return commercialV11C(w) ? [...new Set([...uses, 'industrial_processing', 'bulk_transfer'])] : uses;
}
const money = (d: Decimal | string) => toMoneyString(D(d));
interface Rev { id: string; world_id: string; company_id: string; granted_eur: string; used_eur: string; rate: string; interest_due_eur: string; accrued_to: Date; review_at: Date; increase_blocked: boolean; saturation_streak: number; saturation_increase_blocked: boolean; saturation_plan_required: boolean; last_saturation: string | null; saturation_plan_since: Date | null; saturation_plan_loan_id: string | null; saturation_plan_deadline_at: Date | null }
const RCOLS = 'id, world_id, company_id, granted_eur::text, used_eur::text, rate::text, interest_due_eur::text, accrued_to, review_at, increase_blocked, saturation_streak, saturation_increase_blocked, saturation_plan_required, last_saturation::text, saturation_plan_since, saturation_plan_loan_id, saturation_plan_deadline_at';
export async function activeRevolving(q: Queryable, companyId: string, lock = false): Promise<Rev | null> {
  return maybeOne<Rev>(q, `SELECT ${RCOLS} FROM fin_revolving WHERE company_id = $1 AND status = 'active' ${lock ? 'FOR UPDATE' : ''}`, [companyId]);
}
async function closedRevenue(q: Queryable, companyId: string): Promise<Decimal[]> {
  const cl = await closings(q, companyId); const rev = (b: Record<string, string>) => ['4000', '4100', '4200'].reduce((a, k) => a.plus(b[k] ?? 0), D(0));
  return cl.map((c, k) => rev(c.balances).minus(k > 0 ? rev(cl[k - 1]!.balances) : D(0)));
}
/** Termini correnti del fido (massimo concedibile e blocchi), con il fido già concesso escluso dall'impegnato. */
export async function revolvingTermsFor(q: Queryable, w: WorldV3522, companyId: string, at: Date) {
  const dyn = creditRulesActive(w); const s11 = m09s02Active(w);
  const cur = await activeRevolving(q, companyId);
  const revenue = await closedRevenue(q, companyId);
  const early = commercialV11C(w) && revenue.length <= 1 && revenue.every(x => x.lte(0));
  const equity = await creditEquityBase(q, w, companyId);
  const ocf = dyn && !early ? (await averageOperatingCashFlow(q, w, companyId)).averageEur : null;
  const flows = dyn && s11 && ocf === null ? (await startupContractualFlows(q, w, companyId, at)).eur : null;
  const service = dyn ? await annualDebtService(q, w, companyId, at) : D(0);
  const t = revolvingTerms(w.reg, { equityEur: equity, closedAnnateRevenue: early ? [] : revenue, committedEur: (await bankExposure(q, companyId)).committed,
    rating: (await currentRating(q, w, companyId)).cls, dynamic: dyn, averageOperatingCashFlow: ocf, existingServiceEur: service,
    usesApproved: s11, startupContractFlowsEur: flows, grantedEur: cur ? D(cur.granted_eur) : D(0) });
  const states = dyn ? await creditStateBlocks(q, w, companyId, at) : [];
  // Small operating bridge before the first sales; never override a known negative DSCR, risk blocks or the global cap.
  const starter = early && dyn && s11 && t.rate !== null && t.blocks.some(b => b.code === 'DSCR_NO_HISTORY') && service.eq(0);
  const starterLimit = starter ? [D(10000), equity.times('0.10'), D(t.upperBoundEur)].reduce((a,b)=>a.lt(b)?a:b) : D(0);
  const bridge = starter && starterLimit.gt(0);
  return { ...t, upperBoundEur: bridge ? money(starterLimit.toDecimalPlaces(2,1)) : t.upperBoundEur,
    startupBridge: bridge, blocks: [...t.blocks.filter(b => !(bridge && b.code === 'DSCR_NO_HISTORY')), ...states], current: cur };
}
/** Interessi maturati sull'utilizzato dal `accrued_to` a `at` (5750 / 2150 come interesse dovuto). */
async function accrue(tx: Tx, w: WorldV3522, r: Rev, at: Date): Promise<Rev> {
  const h = (at.getTime() - r.accrued_to.getTime()) / 3_600_000;
  if (h <= 0) return r;
  const eur = D(r.used_eur).times(r.rate).times(h).div(w.reg.param<number>('clock.season_real_h')).toDecimalPlaces(2);
  if (eur.gt(0)) {
    const ev = `fido-interest:${r.id}:${at.toISOString()}`;
    await postEntry(tx, { companyId: r.company_id, eventId: ev, postingKey: 'interest_accrual', effectiveAt: at, description: 'Interessi del fido sull’utilizzato',
      lines: [{ accountCode: '5750', debit: money(eur) }, { accountCode: REVOLVING_ACCOUNT, credit: money(eur) }] });
    await tx.query(`INSERT INTO fin_revolving_moves(revolving_id, kind, amount_eur, event_id, at) VALUES ($1,'interest',$2,$3,$4)`, [r.id, money(eur), ev, at]);
  }
  await tx.query('UPDATE fin_revolving SET interest_due_eur = interest_due_eur + $2, accrued_to = $3 WHERE id = $1', [r.id, money(eur), at]);
  return { ...r, interest_due_eur: money(D(r.interest_due_eur).plus(eur)), accrued_to: at };
}

// ------------------------------------------------------------------------------------------------ comandi
/** Concessione (o aumento) del fido entro il massimo concedibile. Idempotente. */
export async function grantRevolving(pool: pg.Pool, i: { worldId: string; companyId: string; amountEur: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    const prev = await maybeOne<{ id: string }>(tx, 'SELECT id FROM fin_revolving WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, revolvingId: prev.id };
    const w = await loadWorldV3522(tx, i.worldId);
    const amount = D(i.amountEur);
    if (!amount.gt(0) || amount.decimalPlaces() > 2) throw new DomainError('VALIDATION_ERROR', 'Importo del fido non valido');
    const t = await revolvingTermsFor(tx, w, i.companyId, i.now);
    if (t.blocks.length) throw new DomainError('ACTION_BLOCKED', t.blocks.map((b) => b.reason).join('; '), { reason: t.blocks[0]!.code });
    const cur = t.current;
    if (cur?.saturation_increase_blocked && amount.gt(cur.granted_eur)) throw new DomainError('ACTION_BLOCKED', `Aumento bloccato: saturazione persistente per ${w.reg.param<number>('finance.saturated_block_increase_annate')} revisioni annuali consecutive`, { reason: 'SATURATION_BLOCK' });
    if (amount.gt(t.upperBoundEur)) throw new DomainError('ACTION_BLOCKED', `Importo oltre il massimo concedibile ${t.upperBoundEur} €`, { reason: 'OVER_LIMIT' });
    if (cur?.increase_blocked) throw new DomainError('ACTION_BLOCKED', 'Aumento bloccato: utilizzo oltre il concesso alla revisione', { reason: 'INCREASE_BLOCKED' });
    if (cur && amount.eq(cur.granted_eur)) return { created: false, revolvingId: cur.id };
    if (cur && amount.lt(cur.granted_eur)) throw new DomainError('ACTION_BLOCKED', 'Riduzione del fido non prevista: si chiede solo un aumento', { reason: 'NOT_INCREASE' });
    const review = new Date(i.now.getTime() + w.reg.param<number>('clock.season_real_h') * 3_600_000);
    if (cur) {
      const r = await accrue(tx, w, (await activeRevolving(tx, i.companyId, true))!, i.now);
      await tx.query('UPDATE fin_revolving SET granted_eur = $2, rate = $3, rating = $4 WHERE id = $1', [r.id, money(amount), t.rate, t.rating]);
      return { created: true, revolvingId: r.id, grantedEur: money(amount) };
    }
    const r = await one<{ id: string }>(tx, `INSERT INTO fin_revolving(world_id, company_id, granted_eur, rate, rating, accrued_to, granted_at, review_at, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8) RETURNING id`,
      [i.worldId, i.companyId, money(amount), t.rate, t.rating, i.now, review, i.idempotencyKey]);
    return { created: true, revolvingId: r.id, grantedEur: money(amount) };
  });
}
/**
 * Copertura di un pagamento per uso ammesso: se la liquidità libera non basta, utilizzo automatico del fido per la sola
 * differenza (entro il disponibile). Usi esclusi o non classificati: mai. Restituisce l'importo utilizzato (0 se nessuno).
 */
export async function coverWithRevolving(tx: Tx, i: { companyId: string; use: RevolvingUse; amountEur: Decimal; ref: string; at: Date }): Promise<Decimal> {
  const free = await lockOwnCash(tx, i.companyId);
  if (free.gte(i.amountEur)) return D(0);
  const r0 = await activeRevolving(tx, i.companyId, true);
  if (!r0) return D(0);
  const w = await loadWorldV3522(tx, r0.world_id);
  if (!m09s02Active(w) || !eligibleUses(w).includes(i.use)) return D(0);
  const short = i.amountEur.minus(free); if (short.lte(0)) return D(0);
  if (await unpaidInterest(tx,w,r0) || r0.increase_blocked) return D(0); // interessi non pagati o utilizzo oltre il concesso: nessun nuovo utilizzo
  if (r0.saturation_plan_required) return D(0); // 3.5.22.13: piano da saturazione dovuto o in corso, nessun nuovo utilizzo
  if ((await creditStateBlocks(tx, w, i.companyId, i.at)).length) return D(0);
  const r = await accrue(tx, w, r0, i.at);
  const avail = D(r.granted_eur).minus(r.used_eur); if (avail.lte(0)) return D(0);
  const draw = (short.lt(avail) ? short : avail).toDecimalPlaces(2, 0);
  const ev = `fido-draw:${r.id}:${i.ref}`;
  if (await maybeOne(tx, 'SELECT 1 FROM fin_revolving_moves WHERE event_id = $1', [ev])) return D(0);
  await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'draw', effectiveAt: i.at, description: `Utilizzo del fido per ${i.use}`,
    lines: [{ accountCode: '1000', debit: money(draw) }, { accountCode: REVOLVING_ACCOUNT, credit: money(draw) }] });
  await tx.query(`INSERT INTO fin_revolving_moves(revolving_id, kind, use_code, amount_eur, event_id, at) VALUES ($1,'draw',$2,$3,$4,$5)`, [r.id, i.use, money(draw), ev, i.at]);
  await tx.query('UPDATE fin_revolving SET used_eur = used_eur + $2 WHERE id = $1', [r.id, money(draw)]);
  return draw;
}
/**
 * Disponibile del fido utilizzabile oggi per un uso ammesso (senza utilizzarlo): 0 se l'uso è escluso, se ci sono
 * interessi non pagati, aumenti bloccati o stati di credito ostativi. Serve ai preventivi automatici (es. budget di
 * irrigazione) per non fermarsi quando la sola cassa non basta.
 */
async function unpaidInterest(q: Queryable,w: WorldV3522,r: Rev): Promise<boolean> {
  if (!D(r.interest_due_eur).gt(0)) return false;
  if (!commercialV11C(w)) return true;
  // Interest accrued during the current season is not past due. Only unpaid interest from a closed season blocks drawing.
  const overdue = await one<{due:string}>(q,`SELECT coalesce(sum(CASE WHEN kind='interest_paid' THEN -amount_eur WHEN kind='interest' AND at <= (SELECT max(closed_at) FROM fin_season_closings WHERE company_id=$2) THEN amount_eur ELSE 0 END),0)::text AS due FROM fin_revolving_moves WHERE revolving_id=$1`,[r.id,r.company_id]);
  return D(overdue.due).gt(0);
}
export async function revolvingDrawable(tx: Queryable, i: { companyId: string; use: RevolvingUse; at: Date }): Promise<Decimal> {
  const r = await activeRevolving(tx, i.companyId);
  if (!r) return D(0);
  const w = await loadWorldV3522(tx, r.world_id);
  if (!m09s02Active(w) || !eligibleUses(w).includes(i.use)) return D(0);
  if (await unpaidInterest(tx,w,r) || r.increase_blocked || r.saturation_plan_required) return D(0);
  if ((await creditStateBlocks(tx, w, i.companyId, i.at)).length) return D(0);
  const a = D(r.granted_eur).minus(r.used_eur);
  return a.gt(0) ? a : D(0);
}
/** Saturazione attiva solo per snapshot ≥ 3.5.22.12 (soglia definita). */
export function saturationActive(w: WorldV3522): boolean {
  if (w.reg.isPending('finance.revolving_saturation_threshold')) return false;
  try { return typeof w.reg.param<unknown>('finance.revolving_saturation_threshold') === 'number'; } catch { return false; }
}
/** Rientro automatico da un incasso: min(utilizzato, incasso, liquidità libera), nella stessa transazione dell'incasso. */
export async function repayFromCollection(tx: Tx, i: { companyId: string; collectedEur: Decimal; ref: string; at: Date }): Promise<Decimal> {
  const free = await lockOwnCash(tx, i.companyId); // M11-S02: stesso ordine dei lock della conversione (cassa, poi fido)
  const r0 = await activeRevolving(tx, i.companyId, true);
  if (!r0 || D(r0.used_eur).lte(0)) return D(0);
  const w = await loadWorldV3522(tx, r0.world_id);
  const r = await accrue(tx, w, r0, i.at);
  const amt = [D(r.used_eur), i.collectedEur, free].reduce((a, b) => (b.lt(a) ? b : a)).toDecimalPlaces(2, 1);
  if (amt.lte(0)) return D(0);
  const ev = `fido-repay:${r.id}:${i.ref}`;
  if (await maybeOne(tx, 'SELECT 1 FROM fin_revolving_moves WHERE event_id = $1', [ev])) return D(0);
  await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'repay', effectiveAt: i.at, description: 'Rientro automatico del fido dall’incasso',
    lines: [{ accountCode: REVOLVING_ACCOUNT, debit: money(amt) }, { accountCode: '1000', credit: money(amt) }] });
  await tx.query(`INSERT INTO fin_revolving_moves(revolving_id, kind, amount_eur, event_id, at) VALUES ($1,'repay',$2,$3,$4)`, [r.id, money(amt), ev, i.at]);
  await tx.query('UPDATE fin_revolving SET used_eur = used_eur - $2 WHERE id = $1', [r.id, money(amt)]);
  return amt;
}
/** Chiusura d'annata: interessi maturati e pagati dalla liquidità libera; revisione annua senza azzeramento forzato. */
export async function reviewRevolvingForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const w = await loadWorldV3522(tx, worldId);
  for (const x of await many<{ id: string; company_id: string }>(tx, `SELECT id, company_id FROM fin_revolving WHERE world_id = $1 AND status = 'active' ORDER BY id`, [worldId])) {
    const free = await lockOwnCash(tx, x.company_id);
    const r = await accrue(tx, w, (await activeRevolving(tx, x.company_id, true))!, at);
    const due = D(r.interest_due_eur);
    const pay = (due.lt(free) ? due : free).toDecimalPlaces(2, 1);
    if (pay.gt(0)) {
      const ev = `fido-interest-paid:${r.id}:${seasonNo}`;
      if (!(await maybeOne(tx, 'SELECT 1 FROM fin_revolving_moves WHERE event_id = $1', [ev]))) {
        await postEntry(tx, { companyId: x.company_id, eventId: ev, postingKey: 'interest_payment', effectiveAt: at, description: `Pagamento interessi del fido, annata ${seasonNo}`,
          lines: [{ accountCode: REVOLVING_ACCOUNT, debit: money(pay) }, { accountCode: '1000', credit: money(pay) }] });
        await tx.query(`INSERT INTO fin_revolving_moves(revolving_id, kind, amount_eur, event_id, at) VALUES ($1,'interest_paid',$2,$3,$4)`, [r.id, money(pay), ev, at]);
        await tx.query('UPDATE fin_revolving SET interest_due_eur = interest_due_eur - $2 WHERE id = $1', [r.id, money(pay)]);
      }
    }
    if (at.getTime() >= r.review_at.getTime()) {
      const t = await revolvingTermsFor(tx, w, x.company_id, at);
      const maxNow = t.blocks.length ? D(0) : D(t.upperBoundEur);
      const granted = D(r.granted_eur); const used = D(r.used_eur);
      const newGranted = granted.lt(maxNow) ? granted : (maxNow.gt(used) ? maxNow : used); // nessun azzeramento forzato
      // 3.5.22.12: saturazione misurata alla revisione sul concesso in vigore nell'annata (prima dell'adeguamento), persistenza per revisioni consecutive
      const sat = saturationActive(w) ? saturationReview(w.reg, { usedEur: used, grantedEur: granted, streak: r.saturation_streak }) : null;
      // 3.5.22.13: con il piano dovuto o in corso i blocchi restano fino alla chiusura del piano (nessun nuovo utilizzo durante il piano)
      const planOpen = r.saturation_plan_required && (!r.saturation_plan_loan_id || !!(await maybeOne(tx, `SELECT 1 FROM fin_loans WHERE id = $1 AND status = 'active'`, [r.saturation_plan_loan_id])));
      const planReq = planOpen || (sat?.planRequired ?? false);
      const planSince = planReq ? (r.saturation_plan_since ?? at) : null;
      await tx.query(`UPDATE fin_revolving SET granted_eur = $2, increase_blocked = $3, review_at = $4, saturation_streak = $5, saturation_increase_blocked = $6, saturation_plan_required = $7, last_saturation = $8,
          saturation_plan_since = $9, saturation_plan_loan_id = CASE WHEN $7 THEN saturation_plan_loan_id ELSE NULL END WHERE id = $1`,
        [r.id, money(newGranted), used.gt(maxNow), new Date(r.review_at.getTime() + w.reg.param<number>('clock.season_real_h') * 3_600_000),
          sat?.streak ?? 0, planOpen || (sat?.blockIncrease ?? false), planReq, sat?.saturation ?? null, planSince]);
      // 3.5.22.14: all'innesco l'azienda ha `choice_window_h` ore reali per scegliere la durata, poi conversione automatica
      if (planReq && !r.saturation_plan_required && !r.saturation_plan_loan_id) {
        const deadline = new Date(at.getTime() + w.reg.param<number>('finance.revolving_saturation_plan_duration_choice.choice_window_h') * 3_600_000);
        await tx.query('UPDATE fin_revolving SET saturation_plan_deadline_at = $2 WHERE id = $1', [r.id, deadline]);
        await scheduleEvent(tx, { worldId, companyId: x.company_id, type: 'FIN_SATURATION_PLAN_DEADLINE', ...eventSpec('FIN_SATURATION_PLAN_DEADLINE'), executeAt: deadline, payload: { revolvingId: r.id }, idempotencyKey: `fido-plan-deadline:${r.id}` });
      }
      if (sat) await tx.query(`INSERT INTO fin_revolving_reviews(revolving_id, season_no, at, granted_eur, used_eur, saturation, saturated, streak, increase_blocked, plan_required, granted_after) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
        [r.id, seasonNo, at, money(granted), money(used), sat.saturation, sat.saturated, sat.streak, sat.blockIncrease, sat.planRequired, money(newGranted)]);
    }
  }
}
/** Vista OE-030/OE-089: termini, stato, movimenti recenti, usi ammessi ed esclusi. */
export async function revolvingStatus(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const t = await revolvingTermsFor(q, w, companyId, now);
  const r = t.current;
  const moves = r ? await many<{ kind: string; use_code: string | null; amount_eur: string; at: Date }>(q, 'SELECT kind, use_code, amount_eur::text, at FROM fin_revolving_moves WHERE revolving_id = $1 ORDER BY id DESC LIMIT 20', [r.id]) : [];
  return { terms: { ...t, current: undefined }, active: m09s02Active(w),
    revolving: r ? { id: r.id, grantedEur: money(r.granted_eur), usedEur: money(r.used_eur), availableEur: money(await revolvingDrawable(q,{companyId,use:'olive_oil_purchase',at:now})), rate: Number(r.rate),
      interestDueEur: money(r.interest_due_eur), reviewAt: r.review_at.toISOString(), increaseBlocked: r.increase_blocked } : null,
    moves: moves.map((m) => ({ kind: m.kind, use: m.use_code, amountEur: m.amount_eur, at: m.at.toISOString() })),
    eligibleUses: eligibleUses(w), excludedUses: w.reg.param<string[]>('finance.revolving_excluded_uses'),
    unclassified: ['lavoro e salari', 'affitti', 'servizi agricoli di terzi', 'commissioni', 'marketing'],
    saturation: !saturationActive(w) ? { active: false, reason: 'Soglia di saturazione non definita nello snapshot del mondo' } : {
      active: true, threshold: w.reg.param<number>('finance.revolving_saturation_threshold'), blockAfterAnnate: w.reg.param<number>('finance.saturated_block_increase_annate'), planAfterAnnate: w.reg.param<number>('finance.saturated_plan_annate'),
      current: r && D(r.granted_eur).gt(0) ? Number(D(r.used_eur).div(r.granted_eur).toFixed(6)) : null, lastReview: r?.last_saturation === null || !r ? null : Number(r.last_saturation),
      streak: r?.saturation_streak ?? 0, increaseBlocked: r?.saturation_increase_blocked ?? false, planRequired: r?.saturation_plan_required ?? false,
      planSince: r?.saturation_plan_since?.toISOString() ?? null, planLoanId: r?.saturation_plan_loan_id ?? null, planDeadlineAt: r?.saturation_plan_deadline_at?.toISOString() ?? null,
      planDefaultAnnate: w.reg.param<number>('finance.revolving_saturation_plan_duration_choice.default_annate'),
      planNote: r?.saturation_plan_loan_id ? 'Piano di rientro da saturazione in corso: nessun nuovo utilizzo del fido fino alla chiusura del piano; interessi del fido ancora dovuti pagati alla chiusura d’annata.'
        : r?.saturation_plan_required ? 'Piano di rientro dovuto: nuovi utilizzi bloccati. Scegli entro la scadenza la durata (4–12 annate) per convertire l’utilizzato in un piano alla francese al tasso fisso del registro; senza scelta la conversione avviene automaticamente in 12 annate sull’utilizzato a quel momento.'
        : null,
      reviews: r ? (await many<{ season_no: number; saturation: string | null; saturated: boolean; streak: number }>(q, 'SELECT season_no, saturation::text, saturated, streak FROM fin_revolving_reviews WHERE revolving_id = $1 ORDER BY season_no DESC LIMIT 8', [r.id]))
        .map((v) => ({ seasonNo: v.season_no, saturation: v.saturation === null ? null : Number(v.saturation), saturated: v.saturated, streak: v.streak })) : [] } };
}

// ------------------------------------------------------------------------------------------------ piano da saturazione (3.5.22.13)
const planTermsActive = (w: WorldV3522) => { if (w.reg.isPending('finance.revolving_saturation_plan_terms')) return false; try { w.reg.param<unknown>('finance.revolving_saturation_plan_terms.amortization'); return true; } catch { return false; } };
/** Anteprima della conversione: capitale = utilizzato effettivo (interessi maturati fino a `at` esclusi), piano alla francese. */
export async function saturationPlanPreview(q: Queryable, worldId: string, companyId: string, annate: number | null, at: Date, auto = false) {
  const w = await loadWorldV3522(q, worldId);
  const r = await activeRevolving(q, companyId);
  const blocks: Array<{ code: string; reason: string }> = [];
  if (!planTermsActive(w)) blocks.push({ code: 'PLAN_TERMS_PENDING', reason: 'Termini del piano da saturazione non presenti nello snapshot del mondo' });
  if (!r) blocks.push({ code: 'NO_REVOLVING', reason: 'Nessun fido attivo' });
  else {
    if (!r.saturation_plan_required) blocks.push({ code: 'NOT_REQUIRED', reason: `Piano non dovuto: richiede ${w.reg.param<number>('finance.saturated_plan_annate')} revisioni consecutive in saturazione` });
    if (r.saturation_plan_loan_id) blocks.push({ code: 'ALREADY_CONVERTED', reason: 'Utilizzato già convertito nel piano di rientro' });
    else if (!auto && r.saturation_plan_deadline_at && at.getTime() >= r.saturation_plan_deadline_at.getTime()) blocks.push({ code: 'CHOICE_EXPIRED', reason: 'Scadenza della scelta superata: conversione automatica in 12 annate' });
    if (!D(r.used_eur).gt(0)) blocks.push({ code: 'NOTHING_USED', reason: 'Nessun utilizzato da convertire' });
  }
  const [lo, hi] = w.reg.param<[number, number]>('finance.restructure_annate');
  if (annate !== null && (!Number.isInteger(annate) || annate < lo || annate > hi)) blocks.push({ code: 'DURATION', reason: `Durata fuori intervallo ${lo}–${hi} annate` });
  const principal = r ? D(r.used_eur) : D(0);
  const p = annate !== null && !blocks.some((b) => b.code === 'DURATION') && principal.gt(0) ? restructuringPlan(w.reg, principal, annate, at) : null;
  // interessi maturati dall'ultimo conteggio (restano dovuti sul fido, non capitalizzati)
  const accruing = r ? principal.times(r.rate).times(Math.max(0, (at.getTime() - r.accrued_to.getTime()) / 3_600_000)).div(w.reg.param<number>('clock.season_real_h')).toDecimalPlaces(2) : D(0);
  return { ok: blocks.length === 0 && !!p, blocks, range: [lo, hi] as [number, number], deadlineAt: r?.saturation_plan_deadline_at?.toISOString() ?? null,
    defaultAnnate: w.reg.param<number>('finance.revolving_saturation_plan_duration_choice.default_annate'), rate: w.reg.param<number>('finance.restructure_rate'), annate, principalEur: money(principal),
    interestDueEur: r ? money(D(r.interest_due_eur).plus(accruing)) : '0.00', installmentEur: p?.installmentEur ?? null, totalInterestEur: p?.totalInterestEur ?? null,
    plan: p?.plan.map((x) => ({ n: x.n, dueAt: new Date(x.dueAt).toISOString(), principalEur: x.principalEur, interestEur: x.interestEur, installmentEur: x.installmentEur })) ?? [],
    durationChoice: 'company_within_window',
    notes: ['Nessuna nuova liquidità: il debito passa dal fido (2150) al piano (2100) per lo stesso importo.', 'Interessi già maturati sul fido restano dovuti e si pagano dalla liquidità libera alla chiusura d’annata, non entrano nel piano.',
      'Nessun nuovo utilizzo del fido durante il piano; il rientro automatico dagli incassi resta sull’utilizzato del fido.'] };
}
/** Conversione atomica e idempotente dell'utilizzato in piano di rientro (un solo piano per fido), su scelta entro la scadenza. */
export async function convertSaturationPlan(pool: pg.Pool, i: { worldId: string; companyId: string; annate: number; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    const r0 = await activeRevolving(tx, i.companyId, true);
    if (r0?.saturation_plan_loan_id) {
      const l = await one<{ purpose: string; annate: number }>(tx, 'SELECT purpose, annate FROM fin_loans WHERE id = $1', [r0.saturation_plan_loan_id]);
      if (l.purpose === `restructuring:revolving-plan:${i.idempotencyKey}` && l.annate === i.annate) return { created: false, loanId: r0.saturation_plan_loan_id };
      throw new DomainError('ACTION_BLOCKED', 'Utilizzato già convertito nel piano di rientro', { reason: 'ALREADY_CONVERTED' });
    }
    if (r0?.saturation_plan_deadline_at && i.now.getTime() >= r0.saturation_plan_deadline_at.getTime())
      throw new DomainError('ACTION_BLOCKED', 'Scadenza della scelta superata: la conversione avviene automaticamente in 12 annate', { reason: 'CHOICE_EXPIRED' });
    return convertPlanTx(tx, i.worldId, i.companyId, i.annate, i.idempotencyKey, i.now, false);
  });
}
async function convertPlanTx(tx: Tx, worldId: string, companyId: string, annate: number, key: string, at: Date, auto: boolean) {
  const r0 = await activeRevolving(tx, companyId, true);
  const w = await loadWorldV3522(tx, worldId);
  const r = r0 ? await accrue(tx, w, r0, at) : null; // interessi maturati fino alla conversione: restano dovuti sul fido
  const pv = await saturationPlanPreview(tx, worldId, companyId, annate, at, auto);
  if (!pv.ok || !r) throw new DomainError('ACTION_BLOCKED', pv.blocks.map((b) => b.reason).join('; ') || 'Conversione non ammessa', { reason: pv.blocks[0]?.code ?? 'NOT_ELIGIBLE' });
  const principal = D(r.used_eur); // utilizzato al momento della conversione: i rimborsi già ricevuti lo hanno ridotto
  const plan = restructuringPlan(w.reg, principal, annate, at);
  const loan = await one<{ id: string }>(tx, `INSERT INTO fin_loans(world_id, company_id, commitment_id, product, purpose, principal_eur, rate, annate, installment_eur, outstanding_eur, disbursed_at, restructured_from)
    VALUES ($1,$2,NULL,'restructuring',$3,$4,$5,$6,$7,$4,$8,NULL) RETURNING id`, [worldId, companyId, `restructuring:revolving-plan:${key}`, money(principal), plan.rate, annate, plan.installmentEur, at]);
  const ev = `fido-plan:${r.id}`;
  await postEntry(tx, { companyId, eventId: ev, postingKey: 'plan_conversion', effectiveAt: at, description: `Conversione ${auto ? 'automatica ' : ''}dell’utilizzato del fido in piano di rientro (${annate} annate)`,
    lines: [{ accountCode: REVOLVING_ACCOUNT, debit: money(principal) }, { accountCode: LOAN_ACCOUNT, credit: money(principal) }] });
  await tx.query(`INSERT INTO fin_revolving_moves(revolving_id, kind, amount_eur, event_id, at) VALUES ($1,'plan_conversion',$2,$3,$4)`, [r.id, money(principal), ev, at]);
  await tx.query('UPDATE fin_revolving SET used_eur = 0, saturation_plan_loan_id = $2, saturation_increase_blocked = true WHERE id = $1', [r.id, loan.id]);
  await scheduleInstallments(tx, worldId, companyId, loan.id, plan.plan);
  await refreshCreditStatus(tx, worldId, companyId, at);
  return { created: true, loanId: loan.id, principalEur: money(principal), installmentEur: plan.installmentEur, annate, auto };
}
/** Scadenza della scelta (evento, idempotente): senza scelta, conversione automatica in `default_annate` sull'utilizzato attuale. */
export async function saturationPlanDeadline(tx: Tx, revolvingId: string, at: Date) {
  const x = await maybeOne<{ company_id: string; world_id: string }>(tx, 'SELECT company_id, world_id FROM fin_revolving WHERE id = $1', [revolvingId]);
  if (!x) return null;
  await lockOwnCash(tx, x.company_id);
  const r = await one<Rev>(tx, `SELECT ${RCOLS} FROM fin_revolving WHERE id = $1 FOR UPDATE`, [revolvingId]);
  if (r.saturation_plan_loan_id || !r.saturation_plan_required) return null; // già convertito dall'azienda
  const w = await loadWorldV3522(tx, x.world_id);
  if (!D(r.used_eur).gt(0)) { // rimborsato per intero durante la finestra: nessun debito da convertire
    await tx.query('UPDATE fin_revolving SET saturation_plan_required = false, saturation_plan_deadline_at = NULL WHERE id = $1', [r.id]);
    return { converted: false, reason: 'nothing_used' };
  }
  return convertPlanTx(tx, x.world_id, x.company_id, w.reg.param<number>('finance.revolving_saturation_plan_duration_choice.default_annate'), `auto:${r.id}`, at, true);
}
