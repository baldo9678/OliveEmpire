import { linesOf, orderValue } from './basket';
import type { BasketLine } from './basket-rules';
import { b2bTiming, promisedDeadline, spotLateRate } from './order-timing';
import { createHash } from 'node:crypto';
import { D, toMoneyString } from '@olive/simulation';
import { eventSpec } from '@olive/simulation/v3522';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { writeOutbox } from '../outbox';
import { loadWorldV3522, type WorldV3522 } from './context';
import { alphaMarketParams } from './alpha-npc';
import { releaseLotReservation } from './reservations';

/**
 * M12-B07-B — N1 (alternativa A), N1-bis (sperimentale) e N10 approvate. Solo mondi alpha con `satisfaction = 1`.
 *
 * Soddisfazione per ordine (0–100), pesi `commercial.satisfaction_weights` nell'ordine approvato:
 *   0,30 puntualità    = 100 × (1 − penale applicata / b2b_failure_penalty)  (in tempo 100; >6 h 80; >24 h 50; fallito 0)
 *   0,25 conformità    = 100 se consegnato (la conformità è verificata al carico), 0 se fallito
 *   0,25 completezza   = quantità consegnata / ordinata × 100
 *   0,15 prezzo        = 100 × min(1, WTP mediana / prezzo)
 *   0,05 affidabilità  = % ordini dell'azienda verso il cliente nell'annata non falliti per responsabilità del venditore
 * Esiti: «consegnato», «fallito per responsabilità del venditore» (valutati); «annullato senza responsabilità» (non valutato).
 * Retention a fine annata: scaglioni DISCRETI `commercial.retention` (Master §10 «a scaglioni»: il valore dello scaglione più
 * alto con soglia ≤ S medio, nessuna interpolazione); estrazione deterministica; clienti senza ordini valutati: nessuna
 * valutazione (né positiva né negativa).
 * Reputazione d'annata (N1-bis), pesi `commercial.rep_weights`: 0,40 soddisfazione media, 0,25 qualità media venduta (Q 0–100; esclusa con rinormalizzazione se nell'annata non c'è merce consegnata),
 * 0,20 puntualità media, 0,10 completezza media, 0,05 affidabilità media; reputazione = media delle ultime
 * `rep_rolling_annate` annate con ordini valutati, altrimenti `rep_initial`; limiti 0–100. Contano solo ordini reali di
 * clienti del mondo (`origin = 'crm'`/contratti, clienti `world_seed`): nessun ordine fittizio, annullato o P2P.
 * Penali (N10): ritardo di partenza oltre la scadenza (HoReCa: accettazione + 72 h; sotto pallet al più la chiusura della
 * finestra d'aggregazione) > 6 h 2%, > 24 h 5% (non cumulabili) sul valore dell'ordine, trattenute dal cliente sul credito
 * (5460 ← 1100); fallimento HoReCa 48 h dopo la scadenza senza partenza: 10% (5460 ← 1000) e annullamento. Scorte, cassa o
 * capacità insufficienti non esentano; esente solo il blocco geografico P0-09 (fuori distretto, non imputabile).
 */
export const PENALTY_ACCOUNT = '5460';
const H = 3_600_000;
export async function satisfactionActive(q: Queryable, worldId: string): Promise<boolean> {
  try { return Number((await alphaMarketParams(q, worldId)).satisfaction ?? 0) === 1; } catch { return false; }
}
export function penaltyRateFor(reg: WorldV3522['reg'], lateH: number): number {
  const steps = reg.param<Array<{ after_h: number; fraction: number }>>('commercial.b2b_penalty');
  let r = 0; for (const s of steps) if (lateH > s.after_h) r = Math.max(r, s.fraction); return r; // non cumulative: si applica lo scaglione più alto
}
export function retentionStep(reg: WorldV3522['reg'], s: number): number {
  const t = reg.param<Array<[number, number]>>('commercial.retention'); let p = t[0]![1];
  for (const [th, v] of t) if (s >= th) p = v; return p;
}
const clamp = (x: number) => Math.max(0, Math.min(100, x));
export function satisfactionScore(reg: WorldV3522['reg'], f: { punctuality: number; conformity: number; completeness: number; price: number; reliability: number }): number {
  const w = reg.param<number[]>('commercial.satisfaction_weights');
  return clamp(w[0]! * clamp(f.punctuality) + w[1]! * clamp(f.conformity) + w[2]! * clamp(f.completeness) + w[3]! * clamp(f.price) + w[4]! * clamp(f.reliability));
}
const uDraw = (...parts: string[]) => parseInt(createHash('sha256').update(parts.join(':')).digest('hex').slice(0, 13), 16) / 2 ** 52;

/** Scadenza di spedizione HoReCa all'accettazione (idempotente) ed evento di verifica del fallimento. */
export async function setShipDeadline(tx: Tx, w: WorldV3522, orderId: string, acceptedAt: Date) {
  if (!(await satisfactionActive(tx, w.id))) return;
  const p = await alphaMarketParams(tx, w.id);
  const o = await one<{ ship_deadline_at: Date | null; contract_delivery_id: string | null; channel: string; ready_from_at: Date | null; timing_version: number }>(tx, 'SELECT ship_deadline_at, contract_delivery_id, channel, ready_from_at, timing_version FROM com_b2b_orders WHERE id = $1', [orderId]);
  if (o.ship_deadline_at || o.contract_delivery_id) return;
  const timing = o.timing_version === 1 ? b2bTiming(o.channel) : null;
  const dl = timing?.shipH ?? Number(p.b2bShipDeadlineH ?? 72);
  const fail = timing?.graceH ?? Number(p.b2bFailureAfterH ?? 48);
  const deadline = promisedDeadline(acceptedAt, timing ? o.ready_from_at : null, dl);
  await tx.query('UPDATE com_b2b_orders SET ship_deadline_at = $2, fail_at = $3, due_at = CASE WHEN timing_version=1 THEN $2 ELSE due_at END WHERE id = $1', [orderId, deadline, new Date(deadline.getTime() + fail * H)]);
  await scheduleEvent(tx, { worldId: w.id, type: 'B2B_SHIP_CHECK', ...eventSpec('B2B_SHIP_CHECK'), executeAt: new Date(deadline.getTime() + fail * H), payload: { orderId }, idempotencyKey: `b2b-ship-check:${orderId}` });
}
/** Scadenza effettiva: per i sotto pallet al più la chiusura della finestra d'aggregazione normata (DEC-261 c). */
async function effectiveDeadline(q: Queryable, orderId: string): Promise<Date | null> {
  const o = await one<{ ship_deadline_at: Date | null; sub_pallet: boolean; window_ends_at: Date | null }>(q, 'SELECT ship_deadline_at, sub_pallet, window_ends_at FROM com_b2b_orders WHERE id = $1', [orderId]);
  if (!o.ship_deadline_at) return null;
  return o.sub_pallet && o.window_ends_at && o.window_ends_at > o.ship_deadline_at ? o.window_ends_at : o.ship_deadline_at;
}

/** Alla partenza: penale di ritardo trattenuta dal cliente sul credito (una sola volta). */
export async function applyDispatchPenalty(tx: Tx, w: WorldV3522, orderId: string, at: Date) {
  if (!(await satisfactionActive(tx, w.id))) return;
  const dl = await effectiveDeadline(tx, orderId); if (!dl) return;
  const o = await one<{ company_id: string; units: number; unit_price_eur: string; penalty_eur: string | null; timing_version: number; reference_key:string; basket_lines:BasketLine[]|null }>(tx, 'SELECT company_id, units, unit_price_eur::text, penalty_eur::text, timing_version,reference_key,basket_lines FROM com_b2b_orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (o.penalty_eur !== null) return;
  const lateH = Math.max(0, (at.getTime() - dl.getTime()) / H); const rate = o.timing_version===1 ? spotLateRate(lateH) : penaltyRateFor(w.reg, lateH);
  const value = orderValue(o); const pen = value.times(rate).toDecimalPlaces(2);
  await tx.query('UPDATE com_b2b_orders SET penalty_rate = $2, penalty_eur = $3, late_h = $4 WHERE id = $1', [orderId, rate, toMoneyString(pen), lateH.toFixed(3)]);
  if (pen.gt(0)) {
    await postEntry(tx, { companyId: o.company_id, eventId: `b2b-penalty:${orderId}`, postingKey: 'late_penalty', effectiveAt: at, description: `Penale di ritardo ${(rate * 100).toFixed(0)}% (partenza ${lateH.toFixed(1)} h oltre la scadenza)`, lines: [{ accountCode: PENALTY_ACCOUNT, debit: toMoneyString(pen) }, { accountCode: '1100', credit: toMoneyString(pen) }] });
    await tx.query('UPDATE com_receivables SET amount_eur = amount_eur - $2 WHERE order_id = $1', [orderId, toMoneyString(pen)]);
  }
}

/** Verifica di fallimento (evento): ordine accettato non partito entro scadenza + 48 h → 10%, annullato, riserve liberate. */
export async function b2bShipCheck(tx: Tx, orderId: string, at: Date): Promise<boolean> {
  const o = await maybeOne<{ world_id: string; company_id: string; status: string; units: number; unit_price_eur: string; customer_district: string; company_has_site: boolean; timing_version: number; fail_at: Date | null; reference_key:string;basket_lines:BasketLine[]|null }>(tx,
    `SELECT o.world_id, o.company_id, o.status, o.units, o.unit_price_eur::text, o.timing_version, o.fail_at,o.reference_key,o.basket_lines, c.district_id AS customer_district,
       EXISTS (SELECT 1 FROM ind_sites s WHERE s.company_id = o.company_id AND s.district_id = c.district_id AND s.status = 'active') AS company_has_site
       FROM com_b2b_orders o JOIN com_customers c ON c.id = o.customer_id WHERE o.id = $1 FOR UPDATE OF o`, [orderId]);
  if (!o || !['accepted', 'covered'].includes(o.status) || (o.timing_version===1 && o.fail_at && at<o.fail_at)) return false;
  const w = await loadWorldV3522(tx, o.world_id);
  if (!o.company_has_site) { // blocco geografico non imputabile (P0-09): annullamento senza penale né valutazione
    await cancelOrder(tx, orderId, at, 'cancelled_no_fault', 'Annullato senza penale: consegna fuori distretto non eseguibile (P0-09)'); return true;
  }
  const rate = w.reg.param<number>('commercial.b2b_failure_penalty');
  const pen = orderValue(o).times(rate).toDecimalPlaces(2);
  const isContract = (await one<{ c: string | null }>(tx, 'SELECT contract_delivery_id::text AS c FROM com_b2b_orders WHERE id = $1', [orderId])).c !== null;
  await cancelOrder(tx, orderId, at, 'failed_seller', isContract ? `Consegna contrattuale fallita: nessuna partenza entro il periodo successivo (penale ${(rate * 100).toFixed(0)}%)` : `Fallito: nessuna partenza entro ${o.timing_version===1?24:48} h dalla scadenza (penale ${(rate * 100).toFixed(0)}%)`);
  await tx.query('UPDATE com_b2b_orders SET penalty_rate = $2, penalty_eur = $3 WHERE id = $1', [orderId, rate, toMoneyString(pen)]);
  if (pen.gt(0)) await postEntry(tx, { companyId: o.company_id, eventId: `b2b-failure:${orderId}`, postingKey: 'failure_penalty', effectiveAt: at, description: `Penale di fallimento ${(rate * 100).toFixed(0)}% (ordine non spedito)`, lines: [{ accountCode: PENALTY_ACCOUNT, debit: toMoneyString(pen) }, { accountCode: '1000', credit: toMoneyString(pen) }] });
  await evaluateOrder(tx, w, orderId, at);
  if (isContract) { const { gdoDeliveryFailed } = await import('./gdo-contracts'); await gdoDeliveryFailed(tx, orderId, at); }
  return true;
}
/** Annullamento senza colpa del venditore (consegna contrattuale non più dovuta). */
export async function cancelOrderNoFault(tx: Tx, orderId: string, at: Date, reason: string) { await cancelOrder(tx, orderId, at, 'cancelled_no_fault', reason); }
async function cancelOrder(tx: Tx, orderId: string, at: Date, outcome: string, reason: string) {
  const o = await one<{ company_id: string }>(tx, 'SELECT company_id FROM com_b2b_orders WHERE id = $1', [orderId]);
  for (const r of await many<{ lot_id: string; source_id: string }>(tx, `SELECT lot_id, source_id FROM inventory_reservations WHERE company_id = $1 AND source_type = 'b2b_order' AND state = 'active' AND split_part(source_id, '#', 1) = $2`, [o.company_id, orderId]))
    await releaseLotReservation(tx, o.company_id, r.lot_id, 'b2b_order', r.source_id);
  // il fabbisogno impegnato e non servito torna al bacino condiviso (nessuna perdita né duplicazione della domanda)
  await tx.query(`WITH d AS (DELETE FROM com_demand_consumptions WHERE source_type='b2b_order' AND source_id=$1 RETURNING customer_id,season_no,product,quantity), x AS (SELECT customer_id,season_no,sum(CASE WHEN product='oil' THEN quantity ELSE 0 END) AS oil,sum(CASE WHEN product='table' THEN quantity ELSE 0 END) AS tab FROM d GROUP BY 1,2) UPDATE com_customer_season s SET oil_l_remaining=s.oil_l_remaining+x.oil,table_kg_remaining=s.table_kg_remaining+x.tab FROM x WHERE s.customer_id=x.customer_id AND s.season_no=x.season_no`,[orderId]);
  await tx.query(`UPDATE com_b2b_orders SET status = $3, priority = NULL, outcome = $4, blocked_reason = $5, decided_at = coalesce(decided_at, $2), version = version + 1 WHERE id = $1 AND status IN ('accepted','covered')`, [orderId, at, outcome === 'failed_seller' ? 'failed' : 'cancelled', outcome, reason]);
}

/** Valutazione dell'ordine (consegnato o fallito): fattori, soddisfazione, qualità consegnata. Idempotente. */
export async function evaluateOrder(tx: Tx, w: WorldV3522, orderId: string, at: Date, opts: { completeness?: number } = {}) {
  if (!(await satisfactionActive(tx, w.id))) return null;
  const o = await one<{ company_id: string; customer_id: string; status: string; units: number; unit_price_eur: string; penalty_rate: string | null; satisfaction: string | null; offered_at: Date; origin: string; contract_delivery_id: string | null; reference_key:string;basket_lines:BasketLine[]|null }>(tx,
    'SELECT company_id, customer_id, status, units, unit_price_eur::text, penalty_rate::text, satisfaction::text, offered_at, origin, contract_delivery_id,reference_key,basket_lines FROM com_b2b_orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (o.satisfaction !== null || !['delivered', 'failed'].includes(o.status)) return null;
  const cust = await one<{ origin: string }>(tx, 'SELECT origin FROM com_customers WHERE id = $1', [o.customer_id]);
  const failRate = w.reg.param<number>('commercial.b2b_failure_penalty');
  const delivered = o.status === 'delivered';
  const pen = Number(o.penalty_rate ?? 0);
  const wtp = await maybeOne<{ w: string | null }>(tx, 'SELECT wtp_median_eur::text AS w FROM com_b2b_order_draws WHERE order_id = $1', [orderId]);
  const price=o.basket_lines?orderValue(o).toNumber():Number(o.unit_price_eur);const wtpEur=o.basket_lines?linesOf(o).reduce((s,l)=>s+(l.wtpEur??Number(l.unitPriceEur))*l.units,0):wtp?.w?Number(wtp.w):null;
  const q = await maybeOne<{ q: string | null }>(tx, `SELECT (sum(l.quality_score * r.quantity) / NULLIF(sum(r.quantity),0))::text AS q FROM inventory_reservations r JOIN inventory_lots l ON l.id = r.lot_id
     WHERE r.source_type = 'b2b_order' AND split_part(r.source_id, '#', 1) = $1 AND r.state = 'consumed'`, [orderId]);
  const pos = await one<{ s: number }>(tx, `SELECT season_no AS s FROM seasons WHERE world_id = (SELECT world_id FROM com_b2b_orders WHERE id = $1) AND starts_at <= $2 AND ends_at > $2`, [orderId, at]);
  const hist = await one<{ n: string; f: string }>(tx, `SELECT count(*)::text AS n, count(*) FILTER (WHERE outcome = 'failed_seller')::text AS f FROM com_b2b_orders
     WHERE company_id = $1 AND customer_id = $2 AND eval_season = $3 AND id <> $4`, [o.company_id, o.customer_id, pos.s, orderId]);
  const n = Number(hist.n) + 1; const fails = Number(hist.f) + (delivered ? 0 : 1);
  const factors = {
    punctuality: delivered ? 100 * (1 - pen / failRate) : 0,
    conformity: delivered ? 100 : 0,
    completeness: delivered ? (opts.completeness ?? 100) : 0,
    price: wtpEur === null ? 100 : 100 * Math.min(1, wtpEur / price),
    reliability: 100 * (n - fails) / n,
  };
  const s = satisfactionScore(w.reg, factors);
  const counts = o.origin !== 'test_fixture' && cust.origin === 'world_seed'; // nessun ordine fittizio
  await tx.query(`UPDATE com_b2b_orders SET satisfaction = $2, sat_factors = $3, quality_delivered = $4, outcome = coalesce(outcome, $5), eval_season = $6, reputation_eligible = $7 WHERE id = $1`,
    [orderId, s.toFixed(4), JSON.stringify(factors), q?.q ?? null, delivered ? 'delivered' : 'failed_seller', pos.s, counts]);
  await writeOutbox(tx, { worldId: w.id, companyId: o.company_id, type: 'B2B_ORDER_EVALUATED', aggregateType: 'com_b2b_order', aggregateId: orderId, payload: { satisfaction: Math.round(s * 100) / 100, factors }, actor: 'engine:3.5.22' });
  return { satisfaction: s, factors };
}

/** Fine annata (alpha): retention dei clienti con ordini valutati e reputazione d'annata. */
export async function seasonCommercialClose(tx: Tx, worldId: string, seasonNo: number, at: Date) {
  if (!(await satisfactionActive(tx, worldId))) return;
  const w = await loadWorldV3522(tx, worldId);
  const seed = (await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [worldId])).seed;
  const rows = await many<{ company_id: string; customer_id: string; s: string; n: string }>(tx, `SELECT company_id, customer_id, avg(satisfaction)::text AS s, count(*)::text AS n FROM com_b2b_orders
     WHERE world_id = $1 AND eval_season = $2 AND satisfaction IS NOT NULL GROUP BY 1, 2`, [worldId, seasonNo]);
  for (const r of rows) {
    const done = await maybeOne(tx, 'SELECT 1 FROM com_retention_events WHERE company_id = $1 AND customer_id = $2 AND season_no = $3', [r.company_id, r.customer_id, seasonNo]); if (done) continue;
    const s = Number(r.s); const p = retentionStep(w.reg, s); const u = uDraw(seed, 'retention', r.company_id, r.customer_id, String(seasonNo)); const kept = u < p;
    await tx.query(`INSERT INTO com_retention_events(world_id, company_id, customer_id, season_no, orders, satisfaction_avg, probability, draw, kept, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [worldId, r.company_id, r.customer_id, seasonNo, Number(r.n), s.toFixed(4), p, u.toFixed(16), kept, at]);
    if (!kept) await tx.query(`UPDATE com_crm_entries SET stage = 'lost' WHERE company_id = $1 AND customer_id = $2 AND stage = 'client'`, [r.company_id, r.customer_id]);
  }
  const reps = await many<{ company_id: string; n: string; sat: string; q: string | null; p: string; c: string; a: string }>(tx, `SELECT company_id, count(*)::text AS n, avg(satisfaction)::text AS sat, avg(quality_delivered)::text AS q,
       avg((sat_factors->>'punctuality')::numeric)::text AS p, avg((sat_factors->>'completeness')::numeric)::text AS c, avg((sat_factors->>'reliability')::numeric)::text AS a
     FROM com_b2b_orders WHERE world_id = $1 AND eval_season = $2 AND satisfaction IS NOT NULL AND reputation_eligible GROUP BY 1`, [worldId, seasonNo]);
  const wt = w.reg.param<number[]>('commercial.rep_weights');
  for (const r of reps) {
    // M12-B08 (approvazione del proprietario): senza vendite consegnate la qualità non è misurabile → fattore escluso e pesi residui
    // rinormalizzati (0,40/0,75 · 0,20/0,75 · 0,10/0,75 · 0,05/0,75); la soddisfazione non sostituisce la qualità.
    const ind = { satisfaction: Number(r.sat), quality: r.q === null ? null : Number(r.q), punctuality: Number(r.p), completeness: Number(r.c), reliability: Number(r.a), qualityExcluded: r.q === null };
    const rest = wt[0]! * clamp(ind.satisfaction) + wt[2]! * clamp(ind.punctuality) + wt[3]! * clamp(ind.completeness) + wt[4]! * clamp(ind.reliability);
    const rep = clamp(ind.quality === null ? rest / (wt[0]! + wt[2]! + wt[3]! + wt[4]!) : rest + wt[1]! * clamp(ind.quality));
    await tx.query(`INSERT INTO com_reputation_seasons(world_id, company_id, season_no, orders, indicators, reputation, at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (company_id, season_no) DO NOTHING`,
      [worldId, r.company_id, seasonNo, Number(r.n), JSON.stringify(ind), rep.toFixed(4), at]);
  }
}

/** Reputazione corrente: media delle ultime `rep_rolling_annate` annate valutate, altrimenti `rep_initial`. */
export async function companyReputation(q: Queryable, w: WorldV3522, companyId: string): Promise<number> {
  if (!(await satisfactionActive(q, w.id))) return w.reg.param<number>('commercial.rep_initial');
  const n = w.reg.param<number>('commercial.rep_rolling_annate');
  const r = await one<{ r: string | null }>(q, `SELECT avg(reputation)::text AS r FROM (SELECT reputation FROM com_reputation_seasons WHERE company_id = $1 ORDER BY season_no DESC LIMIT $2) x`, [companyId, n]);
  return r.r === null ? w.reg.param<number>('commercial.rep_initial') : clamp(Number(r.r));
}

/** Vista per il giocatore: reputazione, indicatori per annata, ordini valutati recenti, retention. */
export async function satisfactionView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId); const active = await satisfactionActive(q, worldId);
  const seasons = await many<{ season_no: number; orders: number; indicators: Record<string, number>; reputation: string }>(q, 'SELECT season_no, orders, indicators, reputation::text FROM com_reputation_seasons WHERE company_id = $1 ORDER BY season_no DESC LIMIT 8', [companyId]);
  const orders = await many<{ id: string; reference_key: string; units: number; status: string; outcome: string | null; satisfaction: string | null; sat_factors: Record<string, number> | null; penalty_eur: string | null; late_h: string | null; ship_deadline_at: Date | null; dispatched_at: Date | null; channel: string }>(q,
    `SELECT id, reference_key, units, status, outcome, satisfaction::text, sat_factors, penalty_eur::text, late_h::text, ship_deadline_at, dispatched_at, channel FROM com_b2b_orders WHERE company_id = $1 AND (ship_deadline_at IS NOT NULL OR satisfaction IS NOT NULL) ORDER BY offered_at DESC LIMIT 50`, [companyId]);
  const ret = await many<{ customer_id: string; season_no: number; satisfaction_avg: string; probability: string; kept: boolean }>(q, 'SELECT customer_id, season_no, satisfaction_avg::text, probability::text, kept FROM com_retention_events WHERE company_id = $1 ORDER BY season_no DESC LIMIT 50', [companyId]);
  return { active, reputation: await companyReputation(q, w, companyId), reputationInitial: w.reg.param<number>('commercial.rep_initial'), rollingAnnate: w.reg.param<number>('commercial.rep_rolling_annate'),
    weights: { satisfaction: w.reg.param<number[]>('commercial.satisfaction_weights'), reputation: w.reg.param<number[]>('commercial.rep_weights') },
    seasons: seasons.map((s) => ({ season: s.season_no, orders: s.orders, indicators: s.indicators, reputation: Number(s.reputation) })),
    orders: orders.map((o) => ({ id: o.id, channel: o.channel, referenceKey: o.reference_key, units: o.units, status: o.status, outcome: o.outcome, satisfaction: o.satisfaction === null ? null : Number(o.satisfaction), factors: o.sat_factors,
      penaltyEur: o.penalty_eur, lateH: o.late_h === null ? null : Number(o.late_h), shipDeadlineAt: o.ship_deadline_at?.toISOString() ?? null, dispatchedAt: o.dispatched_at?.toISOString() ?? null })),
    retention: ret.map((r) => ({ customerId: r.customer_id, season: r.season_no, satisfactionAvg: Number(r.satisfaction_avg), probability: Number(r.probability), kept: r.kept })),
    rules: ['Soddisfazione = 0,30 puntualità + 0,25 conformità + 0,25 completezza + 0,15 prezzo + 0,05 affidabilità (0–100).', 'Retention a scaglioni discreti dalla soddisfazione media dell’annata; clienti senza ordini non valutati.', 'Reputazione = 0,40 soddisfazione + 0,25 qualità venduta + 0,20 puntualità + 0,10 completezza + 0,05 affidabilità, media delle ultime 4 annate (iniziale 50).', 'HoReCa: partenza entro 72 h dall’accettazione; ritardo > 6 h 2%, > 24 h 5%; fallimento dopo altre 48 h 10% e annullamento.'] };
}
