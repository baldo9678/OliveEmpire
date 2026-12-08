/**
 * M11-S02 — Modalità vacanza (Master §17; Balance 3.5.22.14 `account.vacation_rules`).
 *
 * - Attivazione: guardie lato server (insolvenza maturata, obblighi vincolanti verso terzi, merci in transito,
 *   lavorazioni agricole in esecuzione e lavorazioni industriali in corso o in coda, non sospendibili senza produrre fuori
 *   finestra o distruggere semilavorati), budget in ore reali effettive su finestra mobile UTC (336 h consecutive, 672 h
 *   ogni 365 giorni, nessun arrotondamento), ritiro delle inserzioni ordinarie; gli eventi interni pendenti dell'azienda
 *   sono sospesi (`scheduled_events.held_by`) e quelli nuovi nascono sospesi.
 * - Durante: l'orologio del mondo continua; pagamenti, incassi, rate, imposte, quote consortili, controlli di credito e
 *   decadenze proseguono alle scadenze originali; le elaborazioni del mondo saltano le sole attività interne
 *   (`vacationCompanyIds`). I comandi dell'azienda sono rifiutati tranne il rientro.
 * - Rientro (anticipato o automatico all'istante previsto, anche offline): eventi interni e timer slittati della durata
 *   effettiva; passaggi agricoli che uscirebbero dalla finestra biologica falliscono senza esecuzione; bilancio idrico
 *   riallineato allo slot corrente senza crescita retroattiva; scorte alimentari azzerate al costo storico (5800/1200),
 *   contenitori svuotati senza duplicazioni; materiali non alimentari conservati.
 */
import pg from 'pg';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { eventSpec, seasonBounds, seasonPosition, slotRealH, vacationLimits, vacationRequestCheck, VACATION_SUSPENDED_EVENTS, type VacationSpan } from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError } from './industry';
import { releaseLotReservation } from './reservations';
import { shiftPassesAfterVacation } from './agri-ops';
import { containerEmptied } from './warehouse';
import { creditStatusView } from './credit';

const H = 3_600_000;
/** Prodotti alimentari azzerati al rientro (Master §17): fresco, olio in ogni contenitore, olive da mensa e semilavorati. */
export const FOOD_PRODUCTS = ['FRESH_OLIVES', 'OIL', 'TABLE_OLIVES'] as const;
const money = (d: unknown) => toMoneyString(D(d as string));
export const VACATION_LOSS_ACCOUNT = '5800';
/** Comandi ammessi a un'azienda in vacanza (oltre alle letture): rientro, presenza, sessioni, notifiche, uscita. */
export const VACATION_ALLOWED_COMMANDS = [/^\/api\/v1\/account\/vacation\/return$/, /^\/api\/v1\/presence$/, /^\/api\/v1\/account\/sessions\//, /^\/api\/v1\/notifications/, /^\/api\/v1\/auth\//, /^\/api\/v1\/account\/vacation\/ack$/];

interface VacRow { id: string; world_id: string; company_id: string; user_id: string; started_at: Date; requested_h: string; planned_end_at: Date; ended_at: Date | null; end_kind: string | null; used_h: string | null; status: string; outcome: Record<string, unknown> | null; acknowledged_at: Date | null }
const VCOLS = 'id, world_id, company_id, user_id, started_at, requested_h::text, planned_end_at, ended_at, end_kind, used_h::text, status, outcome, acknowledged_at';

export async function activeVacation(q: Queryable, companyId: string): Promise<VacRow | null> {
  return maybeOne<VacRow>(q, `SELECT ${VCOLS} FROM acct_vacations WHERE company_id = $1 AND status = 'active'`, [companyId]);
}
async function spans(q: Queryable, companyId: string, at: Date): Promise<VacationSpan[]> {
  return (await many<{ s: Date; e: Date | null }>(q, `SELECT started_at AS s, ended_at AS e FROM acct_vacations WHERE company_id = $1 AND started_at <= $2`, [companyId, at]))
    .map((r) => ({ start: r.s, end: r.e && r.e < at ? r.e : at }));
}
export async function vacationBudgetView(q: Queryable, w: WorldV3522, companyId: string, at: Date, hours: number | null = null) {
  const lim = vacationLimits(w.reg);
  const c = vacationRequestCheck(lim, await spans(q, companyId, at), at, hours ?? 1);
  return { maxConsecutiveH: lim.maxH, budgetH: lim.budgetH, periodDays: lim.periodH / 24, usedH: c.usedH, remainingH: c.remainingH, maxNowH: c.maxNowH, blocks: hours === null ? [] : c.blocks };
}

// ------------------------------------------------------------------------------------------------ attivazione
export async function activateVacation(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; hours: number; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId); // lock d'azienda: serializza attivazioni e comandi concorrenti
    const prev = await maybeOne<VacRow>(tx, `SELECT ${VCOLS} FROM acct_vacations WHERE company_id = $1 AND idempotency_key = $2`, [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, vacationId: prev.id, plannedEndAt: prev.planned_end_at.toISOString() };
    if (await activeVacation(tx, i.companyId)) throw blockedError('VACATION_ACTIVE', 'Vacanza già in corso');
    const w = await loadWorldV3522(tx, i.worldId);
    const hours = Number(i.hours);
    const b = await vacationBudgetView(tx, w, i.companyId, i.now, hours);
    if (b.blocks.length) throw blockedError(b.blocks[0]!.code, b.blocks.map((x) => x.reason).join('; '));
    const g = (await vacationGuards(tx, w, i.companyId, i.now)).filter((x) => !x.ok);
    if (g.length) throw blockedError(g[0]!.code, g.map((x) => `${x.label} (${x.count})`).join('; '));
    const end = new Date(i.now.getTime() + Math.round(hours * H));
    const v = await one<{ id: string }>(tx, `INSERT INTO acct_vacations(world_id, company_id, user_id, started_at, requested_h, planned_end_at, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [i.worldId, i.companyId, i.userId, i.now, hours.toFixed(4), end, i.idempotencyKey]);
    // eventi interni pendenti sospesi (anche quelli senza azienda esplicita: centri retail, aggregazioni B2B)
    const held = await tx.query(`UPDATE scheduled_events e SET held_by = $3 WHERE e.world_id = $1 AND e.status = 'pending' AND e.held_by IS NULL AND e.type = ANY($4::text[])
        AND (e.company_id = $2 OR e.payload->>'companyId' = $2::text OR (e.type IN ('RETAIL_TICK','RETAIL_BUILD_COMPLETE') AND e.payload->>'centerId' IN (SELECT id::text FROM com_retail_centers WHERE company_id = $2)))`,
      [i.worldId, i.companyId, v.id, suspendedTypes()]);
    // inserzioni ordinarie ritirate, riserve rilasciate
    let withdrawn = 0;
    for (const l of await many<{ id: string; lot_id: string }>(tx, `SELECT id, lot_id FROM mkt_listings WHERE company_id = $1 AND status = 'active' FOR UPDATE`, [i.companyId])) {
      await releaseLotReservation(tx, i.companyId, l.lot_id, 'p2p_listing', l.id);
      await tx.query(`UPDATE mkt_listings SET status = 'withdrawn', remaining_qty = 0, updated_at = $2, version = version + 1 WHERE id = $1`, [l.id, i.now]);
      withdrawn++;
    }
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'VACATION_END', ...eventSpec('VACATION_END'), executeAt: end, payload: { vacationId: v.id }, idempotencyKey: `vacation-end:${v.id}` });
    await tx.query('UPDATE acct_vacations SET outcome = $2 WHERE id = $1', [v.id, JSON.stringify({ suspendedEvents: held.rowCount ?? 0, withdrawnListings: withdrawn })]);
    await notifyCompany(tx, i.worldId, i.companyId, 'VACATION_STARTED', `Modalità vacanza attiva fino a ${end.toISOString()}`, { vacationId: v.id }, i.now);
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'VACATION_STARTED', aggregateType: 'vacation', aggregateId: v.id, payload: { hours, plannedEndAt: end.toISOString(), suspendedEvents: held.rowCount ?? 0, withdrawnListings: withdrawn }, actor: `user:${i.userId}` });
    return { created: true, vacationId: v.id, plannedEndAt: end.toISOString(), suspendedEvents: held.rowCount ?? 0, withdrawnListings: withdrawn };
  });
}
function suspendedTypes(): string[] { return [...VACATION_SUSPENDED_EVENTS]; }

async function notifyCompany(tx: Tx, worldId: string, companyId: string, type: string, message: string, payload: Record<string, unknown>, at: Date) {
  for (const m of await many<{ user_id: string }>(tx, 'SELECT user_id FROM company_members WHERE company_id = $1', [companyId]))
    await tx.query(`INSERT INTO notifications(world_id, company_id, user_id, type, message, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [worldId, companyId, m.user_id, type, message, JSON.stringify(payload), at]);
}

// ------------------------------------------------------------------------------------------------ rientro
const TIMERS: Array<[string, string]> = [
  ['agri_irrigation', 'ready_at'], ['agri_renewals', 'ready_at'], ['com_retail_centers', 'ready_at'], ['ind_assets', 'ready_at'], ['ind_blend_jobs', 'ready_at'],
  ['ind_campaigns', 'ready_at'], ['ind_constructions', 'ready_at'], ['ind_expansions', 'ready_at'], ['ind_retrofits', 'ready_at'], ['ind_upgrades', 'ready_at'],
  ['rd_center_works', 'ready_at'], ['rd_projects', 'completes_at'], ['commercial_networks', 'ready_at'],
];
/** Rientro idempotente all'istante logico `at` (anticipato su comando, automatico all'istante previsto). */
export async function returnFromVacation(tx: Tx, vacationId: string, at: Date, kind: 'early' | 'auto') {
  const v = await one<VacRow>(tx, `SELECT ${VCOLS} FROM acct_vacations WHERE id = $1 FOR UPDATE`, [vacationId]);
  if (v.status !== 'active') return null;
  await lockOwnCash(tx, v.company_id);
  const end = new Date(Math.min(at.getTime(), v.planned_end_at.getTime()));
  const dur = end.getTime() - v.started_at.getTime();
  const w = await loadWorldV3522(tx, v.world_id);
  // 1) passaggi agricoli: slittamento o fallimento per finestra chiusa (prima di liberare gli eventi)
  const passes = await shiftPassesAfterVacation(tx, v.company_id, dur, end);
  // 2) eventi interni sospesi: slittano della durata effettiva e tornano eseguibili
  const ev = await tx.query(`UPDATE scheduled_events SET execute_at = execute_at + $2 * interval '1 millisecond', held_by = NULL WHERE held_by = $1 AND status = 'pending'`, [v.id, dur]);
  await tx.query(`UPDATE scheduled_events SET held_by = NULL WHERE held_by = $1`, [v.id]);
  // 3) timer delle attività interne in corso alla partenza
  for (const [t, c] of TIMERS) await tx.query(`UPDATE ${t} SET ${c} = ${c} + $3 * interval '1 millisecond' WHERE company_id = $1 AND ${c} > $2`, [v.company_id, v.started_at, dur]);
  // 4) bilancio idrico riallineato allo slot corrente, senza crescita retroattiva
  const pos = seasonPosition(w.clock, w.epoch, end);
  const sb = seasonBounds(w.clock, w.epoch, pos.season);
  const slotDone = Math.floor((end.getTime() - sb.startsAt.getTime()) / (slotRealH(w.reg) * H)) - 1;
  const realigned = await tx.query(`UPDATE agri_plot_seasons s SET slot_done = $3 FROM agri_plots p WHERE p.id = s.plot_id AND p.company_id = $1 AND s.season_no = $2 AND s.slot_done < $3 AND NOT s.closed`, [v.company_id, pos.season, slotDone]);
  // 5) scorte alimentari azzerate al costo storico; contenitori svuotati senza duplicazioni
  const preview = await vacationReturnPreview(tx, v.company_id);
  const lots = await many<{ id: string; quantity: string; book_value: string; location_id: string; product_code: string }>(tx,
    `SELECT id, quantity::text, book_value::text, location_id, product_code FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND quantity > 0 AND product_code = ANY($2::text[]) ORDER BY id FOR UPDATE`, [v.company_id, [...FOOD_PRODUCTS]]);
  let loss = D(0); const locs = new Set<string>();
  for (const l of lots) {
    await tx.query(`UPDATE inventory_reservations SET state = 'released' WHERE lot_id = $1 AND state = 'active'`, [l.id]); // solo riserve interne: le vincolanti bloccano l'attivazione
    const evId = `vacation-writeoff:${v.id}:${l.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'scrap',$5,$6,0,$7)`,
      [v.world_id, v.company_id, evId, l.id, D(l.quantity).neg().toString(), D(l.book_value).neg().toString(), end]);
    await tx.query(`UPDATE inventory_lots SET quantity = 0, reserved_quantity = 0, book_value = 0, status = 'scrapped' WHERE id = $1`, [l.id]);
    if (D(l.book_value).gt(0)) {
      await postEntry(tx, { companyId: v.company_id, eventId: evId, postingKey: 'write_off', effectiveAt: end, description: 'Perdita delle scorte alimentari al rientro dalla vacanza (costo storico)',
        lines: [{ accountCode: VACATION_LOSS_ACCOUNT, debit: money(l.book_value) }, { accountCode: INVENTORY_ACCOUNT, credit: money(l.book_value) }] });
      loss = loss.plus(l.book_value);
    }
    if (l.location_id) locs.add(l.location_id);
  }
  let emptied = 0;
  for (const c of await many<{ id: string }>(tx, `SELECT id FROM pkg_containers WHERE company_id = $1 AND location_id = ANY($2::uuid[]) AND status = 'full' ORDER BY id`, [v.company_id, [...locs]]))
    if (await containerEmptied(tx, c.id, v.company_id, end, { reason: 'vacation_return', vacationId: v.id })) emptied++;
  // 6) chiusura
  await tx.query(`UPDATE scheduled_events SET status = 'cancelled' WHERE idempotency_key = $1 AND status = 'pending'`, [`vacation-end:${v.id}`]);
  const outcome = { ...(v.outcome ?? {}), endKind: kind, usedH: Number((dur / H).toFixed(4)), resumedEvents: ev.rowCount ?? 0, shiftedPasses: passes.shifted, failedPasses: passes.failed.length,
    realignedPlotSeasons: realigned.rowCount ?? 0, foodLots: lots.length, foodWriteOffEur: money(loss), emptiedContainers: emptied, retained: preview.retained };
  await tx.query(`UPDATE acct_vacations SET status = 'ended', ended_at = $2, end_kind = $3, used_h = $4, outcome = $5 WHERE id = $1`, [v.id, end, kind, (dur / H).toFixed(4), JSON.stringify(outcome)]);
  await notifyCompany(tx, v.world_id, v.company_id, 'VACATION_ENDED', `Rientro dalla vacanza: perdita alimentare ${money(loss)} € al costo storico`, { vacationId: v.id, ...outcome }, end);
  await writeOutbox(tx, { worldId: v.world_id, companyId: v.company_id, type: 'VACATION_ENDED', aggregateType: 'vacation', aggregateId: v.id, payload: outcome, actor: kind === 'auto' ? 'engine:3.5.22' : `user:${v.user_id}` });
  return outcome;
}
export async function returnEarly(pool: pg.Pool, i: { companyId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const v = await activeVacation(tx, i.companyId);
    if (!v) {
      const last = await maybeOne<VacRow>(tx, `SELECT ${VCOLS} FROM acct_vacations WHERE company_id = $1 ORDER BY started_at DESC LIMIT 1`, [i.companyId]);
      if (last?.status === 'ended') return { returned: false, vacationId: last.id, outcome: last.outcome };
      throw blockedError('NO_VACATION', 'Nessuna vacanza in corso');
    }
    const o = await returnFromVacation(tx, v.id, i.now, 'early');
    return { returned: true, vacationId: v.id, outcome: o };
  });
}
/** Presa visione dell'esito (OE-096 «torna al gioco»). */
export async function acknowledgeReturn(pool: pg.Pool, i: { companyId: string; now: Date }) {
  const r = await pool.query(`UPDATE acct_vacations SET acknowledged_at = $2 WHERE company_id = $1 AND status = 'ended' AND acknowledged_at IS NULL`, [i.companyId, i.now]);
  return { acknowledged: (r.rowCount ?? 0) > 0 };
}
export async function vacationState(q: Queryable, companyId: string) {
  const a = await activeVacation(q, companyId);
  const last = await maybeOne<VacRow>(q, `SELECT ${VCOLS} FROM acct_vacations WHERE company_id = $1 AND status = 'ended' ORDER BY ended_at DESC LIMIT 1`, [companyId]);
  return {
    active: a ? { id: a.id, startedAt: a.started_at.toISOString(), plannedEndAt: a.planned_end_at.toISOString(), requestedH: Number(a.requested_h), suspendedEvents: Number((a.outcome as { suspendedEvents?: number } | null)?.suspendedEvents ?? 0) } : null,
    lastReturn: last ? { id: last.id, startedAt: last.started_at.toISOString(), endedAt: last.ended_at!.toISOString(), endKind: last.end_kind, usedH: Number(last.used_h), outcome: last.outcome, acknowledged: !!last.acknowledged_at } : null,
  };
}
/** Comando di un'azienda in vacanza: ammesso solo per il rientro e le funzioni d'account. */
export async function assertNotOnVacation(q: Queryable, companyId: string, method: string, url: string) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return;
  const path = url.split('?')[0]!;
  if (VACATION_ALLOWED_COMMANDS.some((r) => r.test(path))) return;
  if (await activeVacation(q, companyId)) throw new DomainError('ACTION_BLOCKED', 'Azienda in modalità vacanza: le attività sono sospese fino al rientro', { reason: 'VACATION_ACTIVE' });
}

// ------------------------------------------------------------------------------------------------ vacanza
interface Guard { code: string; label: string; ok: boolean; count: number; detail: string | null }
/** Guardie d'attivazione (Master §17): ciascuna obbligazione esterna incompatibile blocca. */
export async function vacationGuards(q: Queryable, w: WorldV3522, companyId: string, now: Date): Promise<Guard[]> {
  const c = async (sql: string) => (await one<{ n: number }>(q, sql, [companyId])).n;
  const credit = await creditStatusView(q, w, companyId, now);
  const insolvent = credit.state === 'insolvente' || credit.severe;
  const g = (code: string, label: string, count: number, detail: string | null = null): Guard => ({ code, label, ok: count === 0, count, detail: count ? detail : null });
  return [
    g('INSOLVENCY', 'Nessuna insolvenza già maturata', insolvent ? 1 : 0, `Stato del credito: ${credit.state}${credit.severe ? ' (insolvenza grave)' : ''}`),
    g('CONSORTIUM_CONTRIBUTIONS', 'Nessun conferimento consortile vincolante', await c(`SELECT count(*)::int AS n FROM cons_contributions WHERE company_id = $1 AND status = 'reserved'`), 'Conferimenti riservati su commesse in corso'),
    g('B2B_ORDERS', 'Nessuna commessa B2B accettata o coperta', await c(`SELECT count(*)::int AS n FROM com_b2b_orders WHERE company_id = $1 AND status IN ('accepted','covered')`), 'Ordini accettati da evadere'),
    g('MARKET_CONTRACTS', 'Nessun contratto di mercato da eseguire', await c(`SELECT count(*)::int AS n FROM mkt_contracts WHERE (seller_company_id = $1 OR buyer_company_id = $1) AND status = 'accepted'`), 'Contratti accettati non ancora partiti'),
    g('AUCTION_BIDS', 'Nessuna offerta vincolante in asta', await c(`SELECT count(*)::int AS n FROM mkt_auction_bids b JOIN mkt_auctions a ON a.id = b.auction_id WHERE b.bidder_company_id = $1 AND b.status = 'leading' AND a.status = 'active'`), 'Offerte in testa su aste attive'),
    g('AUCTIONS', 'Nessuna asta propria con offerte', await c(`SELECT count(*)::int AS n FROM mkt_auctions WHERE seller_company_id = $1 AND status = 'active' AND bids_count > 0`), 'Aste attive con offerte: vincolanti verso gli offerenti'),
    g('GOODS_IN_TRANSIT', 'Nessuna merce in transito', await c(`SELECT ((SELECT count(*) FROM mkt_contracts WHERE (seller_company_id = $1 OR buyer_company_id = $1) AND status = 'in_transit')
        + (SELECT count(*) FROM com_b2b_orders WHERE company_id = $1 AND status = 'dispatched') + (SELECT count(*) FROM shipments WHERE company_id = $1 AND status = 'in_transit')
        + (SELECT count(*) FROM cons_contracts k JOIN cons_contributions x ON x.contract_id = k.id WHERE x.company_id = $1 AND k.status = 'dispatched'))::int AS n`), 'Spedizioni partite e non consegnate'),
    g('INBOUND_DELIVERIES', 'Nessuna fornitura in consegna', await c(`SELECT ((SELECT count(*) FROM agri_material_orders WHERE company_id = $1 AND status = 'ordered') + (SELECT count(*) FROM pkg_orders WHERE company_id = $1 AND status = 'in_transit'))::int AS n`),
      'Ordini a fornitori in consegna: obbligazione esterna incompatibile con la sospensione'),
    g('AGRI_RUNNING', 'Nessuna lavorazione agricola in esecuzione', await c(`SELECT count(*)::int AS n FROM agri_passes WHERE company_id = $1 AND status = 'running'`),
      'Passaggi in campo già avviati: non sospendibili senza lavorare o raccogliere fuori finestra'),
    g('IND_JOBS', 'Nessuna lavorazione industriale in corso o in coda', await c(`SELECT ((SELECT count(*) FROM ind_jobs WHERE company_id = $1 AND status IN ('queued','running')) + (SELECT count(*) FROM ind_blend_jobs WHERE company_id = $1 AND status IN ('queued','running')))::int AS n`),
      'Lavorazioni con semilavorati alimentari: da completare prima della sospensione'),
    g('CONTAINER_RETURNS', 'Nessuna restituzione di contenitori pendente', await c(`SELECT count(*)::int AS n FROM pkg_container_returns WHERE company_id = $1 AND status IN ('awaiting_empty','scheduled')`), 'Contenitori di terzi da restituire'),
  ];
}
/** Anteprima del rientro (OE-096): scorte alimentari che sarebbero azzerate al costo storico; materiali conservati. */
export async function vacationReturnPreview(q: Queryable, companyId: string) {
  const food = await many<{ product: string; loc: string; lots: number; qty: string; unit: string; book: string }>(q, `SELECT l.product_code AS product, coalesce(s.type::text, 'n.d.') AS loc, count(*)::int AS lots, sum(l.quantity)::text AS qty, min(l.unit::text) AS unit, coalesce(sum(l.book_value),0)::text AS book
      FROM inventory_lots l LEFT JOIN storage_locations s ON s.id = l.location_id WHERE l.company_id = $1 AND l.status = 'available' AND l.quantity > 0 AND l.product_code = ANY($2::text[]) GROUP BY 1, 2 ORDER BY 1, 2`, [companyId, [...FOOD_PRODUCTS]]);
  const kept = await many<{ product: string; lots: number; book: string }>(q, `SELECT product_code AS product, count(*)::int AS lots, coalesce(sum(book_value),0)::text AS book FROM inventory_lots
      WHERE company_id = $1 AND status = 'available' AND quantity > 0 AND NOT (product_code = ANY($2::text[])) GROUP BY 1 ORDER BY 1`, [companyId, [...FOOD_PRODUCTS]]);
  const jobs = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM ind_jobs WHERE company_id = $1 AND status IN ('queued','running')`, [companyId])).n;
  const total = food.reduce((a, f) => a.plus(f.book), D(0));
  return { foodWriteOff: food.map((f) => ({ product: f.product, location: f.loc, lots: f.lots, quantity: f.qty, unit: f.unit, historicalCostEur: money(f.book) })), foodWriteOffEur: money(total),
    retained: kept.map((k) => ({ product: k.product, lots: k.lots, bookValueEur: money(k.book) })), processingJobs: jobs,
    notes: ['Azzeramento di ogni scorta alimentare al costo storico: fresco, semilavorati, olive nei silos, olio anche in inox e IBC, confezionati e retail (regola ludica).',
      'Restano packaging non utilizzato, concimi, fitofarmaci e contenitori vuoti; i contenitori svuotati dalla perdita non sono duplicati.',
      'Asset, salute, età e fertilità preservati; nessun raccolto o ricavo retroattivo; fenologia riallineata al calendario corrente.',
      jobs ? `${jobs} lavorazioni industriali in corso: il loro semilavorato rientrerebbe nella perdita al costo storico.` : 'Nessuna lavorazione industriale in corso.'] };
}

/** Vista della vacanza (OE-038/OE-096): stato, budget, guardie, azioni automatiche, anteprima ed esito dell'ultimo rientro. */
export async function vacationView(q: Queryable, w: WorldV3522, companyId: string, now: Date) {
  const st = await vacationState(q, companyId);
  const guards = await vacationGuards(q, w, companyId, now);
  const budget = await vacationBudgetView(q, w, companyId, now);
  const listings = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM mkt_listings WHERE company_id = $1 AND status = 'active'`, [companyId])).n;
  const seat = await maybeOne<{ board_seat: boolean }>(q, `SELECT board_seat FROM cons_members WHERE company_id = $1 AND status = 'active'`, [companyId]);
  const blocks = st.active ? [{ code: 'VACATION_ACTIVE', reason: 'Vacanza già in corso' }] : guards.filter((g) => !g.ok).map((g) => ({ code: g.code, reason: `${g.label}: ${g.detail ?? ''} (${g.count})` }));
  if (!st.active && budget.maxNowH <= 0) blocks.push({ code: 'BUDGET', reason: 'Budget della finestra mobile esaurito' });
  return { status: st.active ? 'active' as const : 'inactive' as const, active: st.active, lastReturn: st.lastReturn, budget, guards, eligible: blocks.length === 0,
    activation: { allowed: blocks.length === 0, blocks },
    automaticActions: { ordinaryListingsToWithdraw: listings },
    rules: ['Si sospendono solo le attività interne (biologia, produzione, lavori, R&D, campagne, vendite retail, ammortamenti e usura); l’orologio del mondo continua.',
      'Pagamenti, incassi, rate, imposte, fornitori e quote consortili restano alle scadenze originali e sono contabilizzati durante la vacanza.',
      'Nessuna produzione o raccolta fuori dalle finestre biologiche: i lavori che al rientro non rientrano più nella finestra non si eseguono.',
      'Nessuna crescita, produzione, XP o beneficio per attività non svolte. Al rientro le scorte alimentari sono azzerate al costo storico.'],
    councillor: seat?.board_seat ? 'Sei consigliere: la vacanza non sospende le 168 h di inattività; alla decadenza si apre la votazione straordinaria e gli obblighi consortili restano.' : null,
    returnPreview: await vacationReturnPreview(q, companyId) };
}
