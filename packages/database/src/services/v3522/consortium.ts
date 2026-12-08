/**
 * M10-S01 — Consorzi (Master §12; Balance 3.5.22.11 `consortium`). Prima tranche: OE-009, OE-034, OE-035.
 *
 * Costituzione e adesione
 * - Una sola adesione per azienda (anche con più sedi): una richiesta pendente conta come adesione in corso.
 * - Consorzio di un distretto e della sua cultivar (il registro dei distretti ne ha una sola); membri operativi
 *   compatibili = aziende non NPC, operative, con un appezzamento o una sede industriale attiva nel distretto (DEC-184).
 * - Costituzione: `creation_eur` a carico del fondatore (costo 5850, non conferito al fondo: DEC-185); quote d'ingresso e
 *   annuali scelte dal fondatore entro `entry_fee_max`/`annual_fee_max`, immutabili; la quota d'ingresso si prenota alla
 *   richiesta, si incassa nel fondo all'ammissione, si libera al rifiuto o al ritiro.
 * - Consorzio attivo con almeno `min_members` membri economici reali (compatibili e operativi); limite dei membri dal
 *   livello (`max_members`).
 * - Uscita solo a obblighi risolti (nessun conferimento vincolante aperto, nessuna quota arretrata) e dopo
 *   `change_cooldown_h` dall'ammissione; nuova adesione dopo `change_cooldown_h` dall'uscita (DEC-187).
 *
 * Governo: consiglio di `board_size` seggi, nessuna votazione ordinaria. Composizione iniziale per ordine di ammissione
 * fino al completamento (DEC-186); i seggi resi vacanti dopo il completamento si coprono solo per votazione straordinaria (3.5.22.12, regole pending: consortium-gov.ts) (mai per
 * anzianità). Solo i consiglieri ammettono i membri e offrono nelle aste. Log trasparente di ammissioni, fondi, offerte
 * e conferimenti.
 *
 * Fondo: separato dalle aziende, mai negativo, nessun debito né acquisto collettivo; quota vincolata dalle garanzie.
 * Entrate di questa tranche: quote d'ingresso, quote annuali (alla chiusura d'annata; se la liquidità propria non basta
 * la quota resta arretrata, senza debito contabile: DEC-189), quota `treasury_share` delle commesse eseguite e
 * donazioni (OE-093, consortium-gov.ts).
 *
 * Commesse: generazione bloccata (P0-12, fattibilità da approvare, P0-09; scadenze P0-24 approvate in 3.5.22.12); il motore d'asta, le garanzie, i conferimenti, la consegna tutto
 * o niente e il fallimento sono completi e operano sulle commesse esistenti (oggi solo righe `test_fixture`).
 */
import pg from 'pg';
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  antiSnipe, bidGuarantee, contractDeadlineAt, type ContractKind, consortiumLeague, consortiumLevel, consortiumMaxMembers, consortiumParams, contractDispatchBlock, contractGenerationBlocks,
  eventSpec, fulfilledXp, minNextDiscount, revenueSplit, validateDiscount, validateFees,
  allocateFeasibility, type FeasibilityLot, type FeasibilitySpec,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { consumeReservation, lockOwnCash, releaseReservation } from '../context';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { loadWorldV3522, type WorldV3522 } from './context';
import { blockedError } from './industry';
import { inspectLot } from './market';
import { awardXp, extCostOf } from './progression';
import { consumeReservedLot, releaseLotReservation, reserveLot } from './reservations';
import { repayFromCollection } from './revolving';
import { deadlineRulesActive, governanceView, registerVacancy, scheduleInactivityCheck } from './consortium-gov';

export const CONSORTIUM_ACCOUNT = '5850';
const RECEIVABLE = '1100'; const REVENUE = '4200'; const COGS = '5000';
const H = 3_600_000;
const money = (d: Decimal | string | number) => toMoneyString(D(d));
type Block = { code: string; reason: string };

interface Cons { id: string; world_id: string; name: string; district_id: string; cultivar: string; founder_company_id: string; status: string; xp: string; level: number; entry_fee_eur: string; annual_fee_eur: string; creation_eur: string; board_initialized: boolean; created_at: Date }
const CCOLS = 'id, world_id, name, district_id, cultivar, founder_company_id, status, xp::text, level, entry_fee_eur::text, annual_fee_eur::text, creation_eur::text, board_initialized, created_at';
interface Member { id: string; consortium_id: string; company_id: string; status: string; board_seat: boolean; is_founder: boolean; entry_fee_eur: string; requested_at: Date; admitted_at: Date | null; left_at: Date | null }
const MCOLS = 'id, consortium_id, company_id, status, board_seat, is_founder, entry_fee_eur::text, requested_at, admitted_at, left_at';
interface Contract {
  id: string; world_id: string; origin: string; cultivar: string; league: number; product: string; kind: string; method: string | null; format_id: string | null; container_format: string | null;
  min_q: string; unit_size: string; unit_label: string; units: number; vbase_eur: string; reserve_discount: string; published_at: Date; auction_ends_at: Date; extended_min: number; deadline_at: Date;
  status: string; best_bid_id: string | null; winner_consortium_id: string | null; winning_discount: string | null; guarantee_eur: string | null; blocked_reason: string | null;
  dispatched_at: Date | null; delivered_at: Date | null; failed_at: Date | null; revenue_eur: string | null; treasury_eur: string | null;
}
const KCOLS = `id, world_id, origin, cultivar, league, product, kind, method, format_id, container_format, min_q::text, unit_size::text, unit_label, units, vbase_eur::text, reserve_discount::text,
  published_at, auction_ends_at, extended_min, deadline_at, status, best_bid_id, winner_consortium_id, winning_discount::text, guarantee_eur::text, blocked_reason, dispatched_at, delivered_at, failed_at,
  revenue_eur::text, treasury_eur::text`;

// ------------------------------------------------------------------------------------------------ primitive
async function getCons(q: Queryable, id: string, lock = false): Promise<Cons | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return maybeOne<Cons>(q, `SELECT ${CCOLS} FROM cons_consortia WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
}
async function myMembership(q: Queryable, companyId: string, lock = false): Promise<Member | null> {
  return maybeOne<Member>(q, `SELECT ${MCOLS} FROM cons_members WHERE company_id = $1 AND status IN ('pending','active') ${lock ? 'FOR UPDATE' : ''}`, [companyId]);
}
async function log(tx: Tx, consortiumId: string, at: Date, kind: string, companyId: string | null, detail: Record<string, unknown> = {}) {
  await tx.query('INSERT INTO cons_log(consortium_id, at, kind, company_id, detail) VALUES ($1,$2,$3,$4,$5)', [consortiumId, at, kind, companyId, JSON.stringify(detail)]);
}
/** Movimento del fondo (idempotente per evento): variazioni di cassa e di quota vincolata; mai negativo (vincoli DB). */
async function fundMove(tx: Tx, m: { consortiumId: string; kind: string; amount: Decimal; dCash: Decimal; dLocked: Decimal; eventId: string; at: Date; companyId?: string | null; ref?: string }) {
  if (m.amount.lte(0)) return false;
  if (await maybeOne(tx, 'SELECT 1 FROM cons_fund_moves WHERE event_id = $1', [m.eventId])) return false;
  const f = await one<{ cash_eur: string; locked_eur: string }>(tx, 'SELECT cash_eur::text, locked_eur::text FROM cons_fund WHERE consortium_id = $1 FOR UPDATE', [m.consortiumId]);
  const cash = D(f.cash_eur).plus(m.dCash); const locked = D(f.locked_eur).plus(m.dLocked);
  if (cash.lt(0) || locked.lt(0) || locked.gt(cash)) throw new DomainError('ACTION_BLOCKED', 'Movimento del fondo non ammesso: il fondo non può diventare negativo né vincolare più della cassa', { reason: 'FUND_LIMIT' });
  await tx.query('UPDATE cons_fund SET cash_eur = $2, locked_eur = $3 WHERE consortium_id = $1', [m.consortiumId, money(cash), money(locked)]);
  await tx.query(`INSERT INTO cons_fund_moves(consortium_id, kind, company_id, amount_eur, cash_after, locked_after, ref, event_id, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [m.consortiumId, m.kind, m.companyId ?? null, money(m.amount), money(cash), money(locked), m.ref ?? null, m.eventId, m.at]);
  return true;
}
async function fundOf(q: Queryable, consortiumId: string) {
  const f = await one<{ cash_eur: string; locked_eur: string }>(q, 'SELECT cash_eur::text, locked_eur::text FROM cons_fund WHERE consortium_id = $1', [consortiumId]);
  return { cashEur: money(f.cash_eur), lockedEur: money(f.locked_eur), freeEur: money(D(f.cash_eur).minus(f.locked_eur)) };
}
/** Presenza operativa nel distretto: appezzamento o sede industriale attiva (DEC-184). */
async function districtPresence(q: Queryable, companyId: string, districtId: string) {
  const r = await one<{ plots: number; sites: number }>(q, `SELECT (SELECT count(*)::int FROM agri_plots WHERE company_id = $1 AND district_id = $2) AS plots,
    (SELECT count(*)::int FROM ind_sites WHERE company_id = $1 AND district_id = $2 AND status = 'active') AS sites`, [companyId, districtId]);
  return { plots: r.plots, sites: r.sites, compatible: r.plots + r.sites > 0 };
}
async function companyRow(q: Queryable, companyId: string) {
  return one<{ id: string; name: string; is_npc: boolean; status: string; world_id: string }>(q, 'SELECT id, name, is_npc, status::text, world_id FROM companies WHERE id = $1', [companyId]);
}
/** Membri economici reali: attivi, non NPC, operativi e ancora compatibili con il distretto. */
async function realMembers(q: Queryable, c: Cons): Promise<number> {
  return (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM cons_members m JOIN companies co ON co.id = m.company_id
    WHERE m.consortium_id = $1 AND m.status = 'active' AND NOT co.is_npc AND co.status = 'operating'
      AND (EXISTS (SELECT 1 FROM agri_plots p WHERE p.company_id = m.company_id AND p.district_id = $2) OR EXISTS (SELECT 1 FROM ind_sites s WHERE s.company_id = m.company_id AND s.district_id = $2 AND s.status = 'active'))`,
  [c.id, c.district_id])).n;
}
async function activeCount(q: Queryable, consortiumId: string): Promise<number> {
  return (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM cons_members WHERE consortium_id = $1 AND status = 'active'`, [consortiumId])).n;
}
async function refreshStatus(tx: Tx, w: WorldV3522, c: Cons, at: Date) {
  const n = await realMembers(tx, c); const min = consortiumParams(w.reg).minMembers;
  const next = n >= min ? 'active' : c.status === 'forming' ? 'forming' : 'inactive';
  if (next !== c.status) { await tx.query('UPDATE cons_consortia SET status = $2, version = version + 1 WHERE id = $1', [c.id, next]); await log(tx, c.id, at, 'status', null, { from: c.status, to: next, realMembers: n, minMembers: min }); c.status = next; }
}
function cooldownLeftH(w: WorldV3522, since: Date | null, now: Date): number {
  if (!since) return 0; const h = consortiumParams(w.reg).cooldownH - (now.getTime() - since.getTime()) / H;
  return h > 0 ? Math.ceil(h * 10) / 10 : 0;
}
async function lastExit(q: Queryable, companyId: string): Promise<Date | null> {
  return (await maybeOne<{ at: Date }>(q, `SELECT max(left_at) AS at FROM cons_members WHERE company_id = $1 AND status = 'left'`, [companyId]))?.at ?? null;
}
function districtsOf(w: WorldV3522) { return w.reg.param<Array<{ district_id: string; localita: string; cultivar: string }>>('land.districts'); }
const npcActorBlock = (co: { is_npc: boolean; status: string }): Block[] => [
  ...(co.is_npc ? [{ code: 'NPC', reason: 'Le aziende NPC non aderiscono ai consorzi' }] : []),
  ...(co.status !== 'operating' ? [{ code: 'COMPANY_STATUS', reason: `Azienda non operativa (${co.status})` }] : []),
];

// ------------------------------------------------------------------------------------------------ costituzione
export async function consortiumCreateQuote(q: Queryable, worldId: string, companyId: string, i: { districtId: string; entryFeeEur: string; annualFeeEur: string; name: string }, now: Date) {
  const w = await loadWorldV3522(q, worldId); const p = consortiumParams(w.reg);
  const co = await companyRow(q, companyId); const blocks: Block[] = npcActorBlock(co);
  const d = districtsOf(w).find((x) => x.district_id === i.districtId);
  if (!d) blocks.push({ code: 'DISTRICT', reason: 'Distretto inesistente' });
  if (await myMembership(q, companyId)) blocks.push({ code: 'ALREADY_MEMBER', reason: 'Una sola adesione per azienda: esci prima dal consorzio attuale o ritira la richiesta' });
  const cd = cooldownLeftH(w, await lastExit(q, companyId), now);
  if (cd > 0) blocks.push({ code: 'COOLDOWN', reason: `Attesa dopo l’uscita: ancora ${cd.toLocaleString('it-IT')} h reali` });
  if (d && !(await districtPresence(q, companyId, d.district_id)).compatible) blocks.push({ code: 'NOT_COMPATIBLE', reason: `Nessun appezzamento o sede industriale attiva nel distretto ${d.localita}` });
  for (const r of validateFees(w.reg, i.entryFeeEur, i.annualFeeEur)) blocks.push({ code: 'FEES', reason: r });
  const nm = i.name.trim();
  if (nm.length < 3 || nm.length > 60) blocks.push({ code: 'NAME', reason: 'Nome di 3–60 caratteri' });
  else if (await maybeOne(q, 'SELECT 1 FROM cons_consortia WHERE world_id = $1 AND lower(name) = lower($2)', [worldId, nm])) blocks.push({ code: 'NAME_TAKEN', reason: 'Nome già usato da un altro consorzio' });
  const free = await lockOwnCashRead(q, companyId);
  if (free.lt(p.creationEur)) blocks.push({ code: 'INSUFFICIENT_FUNDS', reason: `Liquidità propria insufficiente per la costituzione (${money(p.creationEur)} €; il fido non è ammesso)` });
  return { districtId: i.districtId, cultivar: d?.cultivar ?? null, localita: d?.localita ?? null, creationEur: money(p.creationEur), entryFeeEur: money(i.entryFeeEur || 0), annualFeeEur: money(i.annualFeeEur || 0),
    entryFeeMax: money(p.entryFeeMax), annualFeeMax: money(p.annualFeeMax), minMembers: p.minMembers, boardSize: p.boardSize, ok: blocks.length === 0, blocks,
    notes: 'La quota di costituzione è un costo del fondatore e non entra nel fondo. Le quote scelte non sono modificabili. Il consorzio diventa attivo con i membri minimi.' };
}
async function lockOwnCashRead(q: Queryable, companyId: string): Promise<Decimal> {
  const r = await one<{ v: string }>(q, `SELECT (coalesce((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'),0) - coalesce((SELECT sum(amount) FROM cash_reservations WHERE company_id = $1 AND state = 'active'),0))::text AS v`, [companyId]);
  return D(r.v);
}
export async function createConsortium(pool: pg.Pool, i: { worldId: string; companyId: string; name: string; districtId: string; entryFeeEur: string; annualFeeEur: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    await tx.query('SELECT 1 FROM companies WHERE id = $1 FOR UPDATE', [i.companyId]);
    const prev = await maybeOne<{ id: string }>(tx, 'SELECT id FROM cons_consortia WHERE founder_company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, consortiumId: prev.id };
    const qt = await consortiumCreateQuote(tx, i.worldId, i.companyId, i, i.now);
    if (!qt.ok) throw blockedError(qt.blocks[0]!.code, qt.blocks.map((b) => b.reason).join('; '));
    const w = await loadWorldV3522(tx, i.worldId);
    const c = await one<{ id: string }>(tx, `INSERT INTO cons_consortia(world_id, name, district_id, cultivar, founder_company_id, entry_fee_eur, annual_fee_eur, creation_eur, created_at, balance_version_id, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [i.worldId, i.name.trim(), i.districtId, qt.cultivar, i.companyId, qt.entryFeeEur, qt.annualFeeEur, qt.creationEur, i.now, w.balanceVersionId, i.idempotencyKey]);
    await tx.query('INSERT INTO cons_fund(consortium_id) VALUES ($1)', [c.id]);
    const fm = await one<{ id: string }>(tx, `INSERT INTO cons_members(consortium_id, world_id, company_id, status, board_seat, board_since, is_founder, requested_at, admitted_at, idempotency_key) VALUES ($1,$2,$3,'active',true,$4,true,$4,$4,$5) RETURNING id`,
      [c.id, i.worldId, i.companyId, i.now, `founder:${i.idempotencyKey}`]);
    await scheduleInactivityCheck(tx, w, fm.id, i.now);
    await postEntry(tx, { companyId: i.companyId, eventId: `cons-create:${c.id}`, postingKey: 'creation', effectiveAt: i.now, description: `Costituzione del consorzio ${i.name.trim()} (costo, non conferito al fondo)`,
      lines: [{ accountCode: CONSORTIUM_ACCOUNT, debit: qt.creationEur }, { accountCode: '1000', credit: qt.creationEur }] });
    await log(tx, c.id, i.now, 'created', i.companyId, { name: i.name.trim(), districtId: i.districtId, cultivar: qt.cultivar, entryFeeEur: qt.entryFeeEur, annualFeeEur: qt.annualFeeEur });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'CONSORTIUM_CREATED', aggregateType: 'cons_consortium', aggregateId: c.id, payload: { name: i.name.trim(), districtId: i.districtId }, actor: 'engine:3.5.22' });
    return { created: true, consortiumId: c.id };
  });
}

// ------------------------------------------------------------------------------------------------ adesione e uscita
export async function consortiumJoinQuote(q: Queryable, worldId: string, companyId: string, consortiumId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const c = await getCons(q, consortiumId);
  if (!c || c.world_id !== worldId) throw new DomainError('NOT_FOUND', 'Consorzio inesistente');
  const co = await companyRow(q, companyId); const blocks: Block[] = npcActorBlock(co);
  if (await myMembership(q, companyId)) blocks.push({ code: 'ALREADY_MEMBER', reason: 'Una sola adesione per azienda (richieste pendenti comprese)' });
  const cd = cooldownLeftH(w, await lastExit(q, companyId), now);
  if (cd > 0) blocks.push({ code: 'COOLDOWN', reason: `Attesa dopo l’uscita: ancora ${cd.toLocaleString('it-IT')} h reali` });
  const pres = await districtPresence(q, companyId, c.district_id);
  if (!pres.compatible) blocks.push({ code: 'NOT_COMPATIBLE', reason: 'Membro non operativo nel distretto del consorzio (nessun appezzamento né sede industriale attiva)' });
  const max = consortiumMaxMembers(w.reg, c.level); const n = await activeCount(q, c.id);
  if (n >= max) blocks.push({ code: 'FULL', reason: `Limite di ${max} membri al livello ${c.level}` });
  if (!(await maybeOne(q, `SELECT 1 FROM cons_members WHERE consortium_id = $1 AND status = 'active' AND board_seat`, [c.id]))) blocks.push({ code: 'NO_BOARD', reason: 'Nessun consigliere in carica per decidere le ammissioni (seggi vacanti: votazione straordinaria non ancora attivabile)' });
  const free = await lockOwnCashRead(q, companyId);
  if (free.lt(c.entry_fee_eur)) blocks.push({ code: 'INSUFFICIENT_FUNDS', reason: `Liquidità propria insufficiente per la quota d’ingresso (${money(c.entry_fee_eur)} €; il fido non è ammesso)` });
  return { consortiumId: c.id, entryFeeEur: money(c.entry_fee_eur), annualFeeEur: money(c.annual_fee_eur), members: n, maxMembers: max, ok: blocks.length === 0, blocks,
    notes: 'La quota d’ingresso viene prenotata ora e versata nel fondo all’ammissione da parte di un consigliere; è irreversibile. Se la richiesta è respinta o ritirata la prenotazione è liberata.' };
}
export async function requestJoin(pool: pg.Pool, i: { worldId: string; companyId: string; consortiumId: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    await tx.query('SELECT 1 FROM companies WHERE id = $1 FOR UPDATE', [i.companyId]);
    const prev = await maybeOne<{ id: string; consortium_id: string }>(tx, 'SELECT id, consortium_id FROM cons_members WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.consortium_id !== i.consortiumId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, memberId: prev.id }; }
    const c = await getCons(tx, i.consortiumId, true);
    const qt = await consortiumJoinQuote(tx, i.worldId, i.companyId, i.consortiumId, i.now);
    if (!qt.ok) throw blockedError(qt.blocks[0]!.code, qt.blocks.map((b) => b.reason).join('; '));
    const m = await one<{ id: string }>(tx, `INSERT INTO cons_members(consortium_id, world_id, company_id, status, entry_fee_eur, requested_at, idempotency_key) VALUES ($1,$2,$3,'pending',$4,$5,$6) RETURNING id`,
      [c!.id, i.worldId, i.companyId, qt.entryFeeEur, i.now, i.idempotencyKey]);
    if (D(qt.entryFeeEur).gt(0)) await tx.query(`INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'cons_join',$3,$4)`, [i.worldId, i.companyId, m.id, qt.entryFeeEur]);
    await log(tx, c!.id, i.now, 'join_requested', i.companyId, { entryFeeEur: qt.entryFeeEur });
    return { created: true, memberId: m.id };
  });
}
export async function withdrawJoin(pool: pg.Pool, i: { companyId: string; memberId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const m = await maybeOne<Member>(tx, `SELECT ${MCOLS} FROM cons_members WHERE id = $1 AND company_id = $2 FOR UPDATE`, [i.memberId, i.companyId]);
    if (!m) throw new DomainError('NOT_FOUND', 'Richiesta inesistente');
    if (m.status !== 'pending') return { changed: false, status: m.status };
    await releaseReservation(tx, i.companyId, 'cons_join', m.id);
    await tx.query(`UPDATE cons_members SET status = 'withdrawn', left_at = NULL WHERE id = $1`, [m.id]);
    await log(tx, m.consortium_id, i.now, 'join_withdrawn', i.companyId);
    return { changed: true, status: 'withdrawn' };
  });
}
async function assertCouncillor(q: Queryable, consortiumId: string, companyId: string) {
  const r = await maybeOne(q, `SELECT 1 FROM cons_members WHERE consortium_id = $1 AND company_id = $2 AND status = 'active' AND board_seat`, [consortiumId, companyId]);
  if (!r) throw blockedError('NOT_COUNCILLOR', 'Azione riservata ai consiglieri del consorzio');
}
/** Ammissione o rifiuto di una richiesta da parte di un consigliere (mandato ordinario, nessuna votazione). */
export async function decideJoin(pool: pg.Pool, i: { worldId: string; companyId: string; memberId: string; accept: boolean; now: Date }) {
  return withTx(pool, async (tx) => {
    const m0 = await maybeOne<Member>(tx, `SELECT ${MCOLS} FROM cons_members WHERE id = $1`, [i.memberId]);
    if (!m0) throw new DomainError('NOT_FOUND', 'Richiesta inesistente');
    const c = await getCons(tx, m0.consortium_id, true);
    if (!c || c.world_id !== i.worldId) throw new DomainError('NOT_FOUND', 'Consorzio inesistente');
    await assertCouncillor(tx, c.id, i.companyId);
    await lockOwnCash(tx, m0.company_id);
    const m = (await maybeOne<Member>(tx, `SELECT ${MCOLS} FROM cons_members WHERE id = $1 FOR UPDATE`, [i.memberId]))!;
    if (m.status !== 'pending') return { changed: false, status: m.status };
    const w = await loadWorldV3522(tx, i.worldId);
    if (!i.accept) {
      await releaseReservation(tx, m.company_id, 'cons_join', m.id);
      await tx.query(`UPDATE cons_members SET status = 'rejected', decided_by = $2 WHERE id = $1`, [m.id, i.companyId]);
      await log(tx, c.id, i.now, 'join_rejected', m.company_id, { by: i.companyId });
      return { changed: true, status: 'rejected' };
    }
    const max = consortiumMaxMembers(w.reg, c.level);
    if ((await activeCount(tx, c.id)) >= max) throw blockedError('FULL', `Limite di ${max} membri al livello ${c.level}`);
    if (!(await districtPresence(tx, m.company_id, c.district_id)).compatible) throw blockedError('NOT_COMPATIBLE', 'Il richiedente non è più operativo nel distretto');
    const fee = D(m.entry_fee_eur);
    if (fee.gt(0)) {
      await consumeReservation(tx, m.company_id, 'cons_join', m.id, fee);
      await postEntry(tx, { companyId: m.company_id, eventId: `cons-entry:${m.id}`, postingKey: 'entry_fee', effectiveAt: i.now, description: `Quota d’ingresso nel consorzio ${c.name} (irreversibile)`,
        lines: [{ accountCode: CONSORTIUM_ACCOUNT, debit: money(fee) }, { accountCode: '1000', credit: money(fee) }] });
      await fundMove(tx, { consortiumId: c.id, kind: 'entry_fee', amount: fee, dCash: fee, dLocked: D(0), eventId: `cons-entry:${m.id}`, at: i.now, companyId: m.company_id });
    }
    const seats = (await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM cons_members WHERE consortium_id = $1 AND status = 'active' AND board_seat`, [c.id])).n;
    const p = consortiumParams(w.reg);
    const seat = !c.board_initialized && seats < p.boardSize;
    await tx.query(`UPDATE cons_members SET status = 'active', admitted_at = $2, decided_by = $3, board_seat = $4, board_since = CASE WHEN $4 THEN $2::timestamptz ELSE NULL END WHERE id = $1`, [m.id, i.now, i.companyId, seat]);
    if (seat) await scheduleInactivityCheck(tx, w, m.id, i.now);
    if (seat && seats + 1 >= p.boardSize) await tx.query('UPDATE cons_consortia SET board_initialized = true WHERE id = $1', [c.id]);
    await log(tx, c.id, i.now, 'join_admitted', m.company_id, { by: i.companyId, entryFeeEur: money(fee), boardSeat: seat });
    await refreshStatus(tx, w, c, i.now);
    return { changed: true, status: 'active', boardSeat: seat };
  });
}
async function exitBlocks(q: Queryable, w: WorldV3522, m: Member, now: Date): Promise<Block[]> {
  const out: Block[] = [];
  const cd = cooldownLeftH(w, m.admitted_at, now);
  if (cd > 0) out.push({ code: 'COOLDOWN', reason: `Uscita ammessa ${consortiumParams(w.reg).cooldownH} h dopo l’ammissione: ancora ${cd.toLocaleString('it-IT')} h reali` });
  const open = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM cons_contributions WHERE company_id = $1 AND consortium_id = $2 AND status = 'reserved'`, [m.company_id, m.consortium_id])).n;
  if (open) out.push({ code: 'OPEN_OBLIGATIONS', reason: `${open} conferimenti vincolanti su commesse non concluse` });
  const dues = (await one<{ v: string }>(q, `SELECT coalesce(sum(amount_eur),0)::text AS v FROM cons_dues WHERE company_id = $1 AND consortium_id = $2 AND status = 'unpaid'`, [m.company_id, m.consortium_id])).v;
  if (D(dues).gt(0)) out.push({ code: 'UNPAID_DUES', reason: `Quote annuali arretrate da saldare: ${money(dues)} €` });
  return out;
}
export async function leaveConsortium(pool: pg.Pool, i: { worldId: string; companyId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const m0 = await myMembership(tx, i.companyId);
    if (!m0 || m0.status !== 'active') throw new DomainError('NOT_FOUND', 'Nessuna adesione attiva');
    const c = (await getCons(tx, m0.consortium_id, true))!;
    const m = (await maybeOne<Member>(tx, `SELECT ${MCOLS} FROM cons_members WHERE id = $1 FOR UPDATE`, [m0.id]))!;
    const w = await loadWorldV3522(tx, i.worldId);
    const b = await exitBlocks(tx, w, m, i.now);
    if (b.length) throw blockedError(b[0]!.code, b.map((x) => x.reason).join('; '));
    await tx.query(`UPDATE cons_members SET status = 'left', left_at = $2, board_seat = false, board_since = NULL WHERE id = $1`, [m.id, i.now]);
    if (m.board_seat && c.board_initialized) await registerVacancy(tx, w, c.id, i.companyId, 'exit', i.now);
    await log(tx, c.id, i.now, 'left', i.companyId, { boardSeatVacated: m.board_seat });
    await refreshStatus(tx, w, c, i.now);
    return { left: true, boardSeatVacated: m.board_seat };
  });
}
/** Saldo delle quote annuali arretrate dalla liquidità propria (il fido non è ammesso). */
export async function payDues(pool: pg.Pool, i: { worldId: string; companyId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const free = await lockOwnCash(tx, i.companyId);
    const rows = await many<{ id: string; consortium_id: string; amount_eur: string; season_no: number }>(tx, `SELECT id, consortium_id, amount_eur::text, season_no FROM cons_dues WHERE company_id = $1 AND status = 'unpaid' ORDER BY season_no FOR UPDATE`, [i.companyId]);
    const tot = rows.reduce((s, r) => s.plus(r.amount_eur), D(0));
    if (!rows.length) return { paidEur: '0.00' };
    if (free.lt(tot)) throw blockedError('INSUFFICIENT_FUNDS', `Liquidità propria insufficiente: servono ${money(tot)} €`);
    for (const r of rows) await settleDue(tx, r, i.companyId, i.now);
    return { paidEur: money(tot) };
  });
}
async function settleDue(tx: Tx, r: { id: string; consortium_id: string; amount_eur: string; season_no: number }, companyId: string, at: Date) {
  await postEntry(tx, { companyId, eventId: `cons-due:${r.id}`, postingKey: 'annual_fee', effectiveAt: at, description: `Quota annuale del consorzio (annata ${r.season_no})`,
    lines: [{ accountCode: CONSORTIUM_ACCOUNT, debit: money(r.amount_eur) }, { accountCode: '1000', credit: money(r.amount_eur) }] });
  await fundMove(tx, { consortiumId: r.consortium_id, kind: 'annual_fee', amount: D(r.amount_eur), dCash: D(r.amount_eur), dLocked: D(0), eventId: `cons-due:${r.id}`, at, companyId });
  await tx.query(`UPDATE cons_dues SET status = 'paid', paid_at = $2 WHERE id = $1`, [r.id, at]);
}
/** Chiusura d'annata: quota annuale per ogni membro attivo; senza liquidità propria resta arretrata (DEC-189). */
export async function chargeConsortiumDuesForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date) {
  const rows = await many<{ consortium_id: string; company_id: string; fee: string }>(tx, `SELECT m.consortium_id, m.company_id, c.annual_fee_eur::text AS fee FROM cons_members m JOIN cons_consortia c ON c.id = m.consortium_id
    WHERE c.world_id = $1 AND m.status = 'active' AND c.annual_fee_eur > 0 ORDER BY m.consortium_id, m.company_id`, [worldId]);
  for (const r of rows) {
    const d = await maybeOne<{ id: string }>(tx, `INSERT INTO cons_dues(consortium_id, company_id, season_no, amount_eur, status) VALUES ($1,$2,$3,$4,'unpaid') ON CONFLICT DO NOTHING RETURNING id`, [r.consortium_id, r.company_id, seasonNo, r.fee]);
    if (!d) continue;
    const free = await lockOwnCash(tx, r.company_id);
    if (free.gte(r.fee)) await settleDue(tx, { id: d.id, consortium_id: r.consortium_id, amount_eur: r.fee, season_no: seasonNo }, r.company_id, at);
    else await log(tx, r.consortium_id, at, 'due_unpaid', r.company_id, { seasonNo, amountEur: money(r.fee) });
  }
}

// ------------------------------------------------------------------------------------------------ viste OE-009
export async function consortiumView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const p = consortiumParams(w.reg);
  const m = await myMembership(q, companyId);
  const generation = contractGenerationBlocks(w.reg);
  const rules = { minMembers: p.minMembers, creationEur: money(p.creationEur), entryFeeMax: money(p.entryFeeMax), annualFeeMax: money(p.annualFeeMax), boardSize: p.boardSize, cooldownH: p.cooldownH,
    treasuryShare: p.treasuryShare, failureExtraPenalty: p.penalty, discountMinStep: p.step, discountMax: p.discountMax, orderAuctionH: p.orderAuctionH, antiSnipeMin: p.snipeMin, antiSnipeMaxMin: p.snipeMaxMin };
  const presence = await many<{ district_id: string }>(q, `SELECT DISTINCT district_id FROM (SELECT district_id FROM agri_plots WHERE company_id = $1 UNION SELECT district_id FROM ind_sites WHERE company_id = $1 AND status = 'active') x ORDER BY 1`, [companyId]);
  const dmap = new Map(districtsOf(w).map((d) => [d.district_id, d]));
  const compatibleDistricts = presence.map((x) => dmap.get(x.district_id)).filter(Boolean).map((d) => ({ districtId: d!.district_id, localita: d!.localita, cultivar: d!.cultivar }));
  const cooldownH = cooldownLeftH(w, await lastExit(q, companyId), now);
  const base = { asOf: now.toISOString(), rules, generation: { blocked: generation.length > 0, blocks: generation }, compatibleDistricts, cooldownH,
    nonFunctions: 'Nessun deposito consortile, acquisto collettivo, debito del fondo, asta di macchinari o votazione operativa.' };
  if (!m) return { ...base, membership: null, consortium: null };
  const c = (await getCons(q, m.consortium_id))!;
  const members = await many<{ id: string; company_id: string; name: string; status: string; board_seat: boolean; is_founder: boolean; admitted_at: Date | null; requested_at: Date; entry_fee_eur: string }>(q,
    `SELECT m.id, m.company_id, co.name, m.status, m.board_seat, m.is_founder, m.admitted_at, m.requested_at, m.entry_fee_eur::text FROM cons_members m JOIN companies co ON co.id = m.company_id
      WHERE m.consortium_id = $1 AND m.status IN ('active','pending') ORDER BY m.status, m.admitted_at NULLS LAST, m.requested_at, m.id`, [c.id]);
  const rel = await many<{ company_id: string; promised: number; delivered: number; failed: number }>(q,
    `SELECT x.company_id, sum(x.units)::int AS promised, sum(CASE WHEN k.status IN ('dispatched','delivered') THEN x.units ELSE 0 END)::int AS delivered, sum(CASE WHEN k.status = 'failed' THEN x.units ELSE 0 END)::int AS failed
       FROM cons_contributions x JOIN cons_contracts k ON k.id = x.contract_id WHERE x.consortium_id = $1 GROUP BY x.company_id`, [c.id]);
  const lg = consortiumLeague(w.reg, c.level);
  const iAmCouncillor = m.status === 'active' && m.board_seat;
  const logRows = await many<{ at: Date; kind: string; company: string | null; detail: Record<string, unknown> }>(q,
    `SELECT l.at, l.kind, co.name AS company, l.detail FROM cons_log l LEFT JOIN companies co ON co.id = l.company_id WHERE l.consortium_id = $1 ORDER BY l.at DESC, l.id DESC LIMIT 40`, [c.id]);
  const moves = await many<{ kind: string; company: string | null; amount_eur: string; cash_after: string; locked_after: string; ref: string | null; at: Date }>(q,
    `SELECT f.kind, co.name AS company, f.amount_eur::text, f.cash_after::text, f.locked_after::text, f.ref, f.at FROM cons_fund_moves f LEFT JOIN companies co ON co.id = f.company_id WHERE f.consortium_id = $1 ORDER BY f.at DESC, f.id DESC LIMIT 40`, [c.id]);
  const myDues = await many<{ season_no: number; amount_eur: string; status: string }>(q, `SELECT season_no, amount_eur::text, status FROM cons_dues WHERE consortium_id = $1 AND company_id = $2 ORDER BY season_no DESC`, [c.id, companyId]);
  const seats = members.filter((x) => x.board_seat).length;
  const exit = m.status === 'active' ? await exitBlocks(q, w, m, now) : [];
  const real = await realMembers(q, c); const max = consortiumMaxMembers(w.reg, c.level);
  const nextXp = c.level < p.xpThreshold.length ? p.xpThreshold[c.level]! : null;
  return { ...base,
    membership: { memberId: m.id, status: m.status, boardSeat: m.board_seat, isFounder: m.is_founder, admittedAt: m.admitted_at?.toISOString() ?? null, requestedAt: m.requested_at.toISOString(),
      canLeave: m.status === 'active' && exit.length === 0, leaveBlocks: exit, canWithdraw: m.status === 'pending' },
    consortium: { id: c.id, name: c.name, districtId: c.district_id, localita: dmap.get(c.district_id)?.localita ?? null, cultivar: c.cultivar, status: c.status, level: c.level, league: lg.league, leagueName: lg.name,
      xp: Number(c.xp).toFixed(2), nextLevelXp: nextXp, entryFeeEur: money(c.entry_fee_eur), annualFeeEur: money(c.annual_fee_eur), createdAt: c.created_at.toISOString(),
      activeMembers: members.filter((x) => x.status === 'active').length, realMembers: real, maxMembers: max, minMembers: p.minMembers,
      board: { size: p.boardSize, filled: seats, initialized: c.board_initialized, vacancyRule: c.board_initialized && seats < p.boardSize ? 'Seggio vacante: si copre solo con votazione straordinaria entro 48 h, mai per anzianità; regole di voto da approvare, votazione non attivabile' : null },
      fund: await fundOf(q, c.id), iAmCouncillor, xpPerDonationEur: w.reg.param<number>('consortium.xp_per_donation_eur') },
    governance: await governanceView(q, w, c.id, companyId, now),
    members: members.map((x) => { const r = rel.find((y) => y.company_id === x.company_id);
      return { memberId: x.id, companyId: x.company_id, name: x.name, status: x.status, boardSeat: x.board_seat, isFounder: x.is_founder, admittedAt: x.admitted_at?.toISOString() ?? null, requestedAt: x.requested_at.toISOString(),
        entryFeeEur: money(x.entry_fee_eur), reliability: { promisedUnits: r?.promised ?? 0, deliveredUnits: r?.delivered ?? 0, failedUnits: r?.failed ?? 0 }, me: x.company_id === companyId }; }),
    dues: myDues.map((d) => ({ seasonNo: d.season_no, amountEur: money(d.amount_eur), status: d.status })),
    fundMoves: moves.map((f) => ({ kind: f.kind, company: f.company, amountEur: money(f.amount_eur), cashAfter: money(f.cash_after), lockedAfter: money(f.locked_after), ref: f.ref, at: f.at.toISOString() })),
    log: logRows.map((l) => ({ at: l.at.toISOString(), kind: l.kind, company: l.company, detail: l.detail })) };
}
/** Elenco dei consorzi del mondo con requisiti di adesione per l'azienda (consultazione pubblica). */
export async function consortiumList(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const rows = await many<Cons & { n: number }>(q, `SELECT ${CCOLS}, (SELECT count(*)::int FROM cons_members m WHERE m.consortium_id = cons_consortia.id AND m.status = 'active') AS n FROM cons_consortia WHERE world_id = $1 ORDER BY level DESC, created_at, id`, [worldId]);
  const dmap = new Map(districtsOf(w).map((d) => [d.district_id, d]));
  const out = [];
  for (const c of rows) {
    const lg = consortiumLeague(w.reg, c.level);
    const jq = await consortiumJoinQuote(q, worldId, companyId, c.id, now);
    out.push({ id: c.id, name: c.name, districtId: c.district_id, localita: dmap.get(c.district_id)?.localita ?? null, cultivar: c.cultivar, status: c.status, level: c.level, leagueName: lg.name,
      members: c.n, maxMembers: consortiumMaxMembers(w.reg, c.level), entryFeeEur: money(c.entry_fee_eur), annualFeeEur: money(c.annual_fee_eur), canJoin: jq.ok, joinBlocks: jq.blocks });
  }
  return { consortia: out };
}

// ------------------------------------------------------------------------------------------------ commesse e aste (OE-034)
function contractPublic(c: Contract) {
  return { id: c.id, origin: c.origin, cultivar: c.cultivar, league: c.league, product: c.product, kind: c.kind, method: c.method, formatId: c.format_id, containerFormat: c.container_format,
    minQ: Number(c.min_q), unitSize: c.unit_size, unitLabel: c.unit_label, units: c.units, vbaseEur: money(c.vbase_eur), publishedAt: c.published_at.toISOString(), auctionEndsAt: c.auction_ends_at.toISOString(),
    extendedMin: c.extended_min, deadlineAt: c.deadline_at.toISOString(), status: c.status, winnerConsortiumId: c.winner_consortium_id, winningDiscount: c.winning_discount === null ? null : Number(c.winning_discount),
    guaranteeEur: c.guarantee_eur === null ? null : money(c.guarantee_eur), blockedReason: c.blocked_reason, revenueEur: c.revenue_eur, treasuryEur: c.treasury_eur };
}
async function bestBid(q: Queryable, c: Contract) {
  if (!c.best_bid_id) return null;
  return one<{ id: string; consortium_id: string; name: string; discount: string; guarantee_eur: string; placed_at: Date }>(q,
    `SELECT b.id, b.consortium_id, k.name, b.discount::text, b.guarantee_eur::text, b.placed_at FROM cons_bids b JOIN cons_consortia k ON k.id = b.consortium_id WHERE b.id = $1`, [c.best_bid_id]);
}
/** Preventivo d'offerta: sconto minimo, garanzia, fondo libero, motivi di blocco (riserva NPC mai esposta). */
export async function consortiumBidQuote(q: Queryable, worldId: string, companyId: string, contractId: string, discount: number | null, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const c = await maybeOne<Contract>(q, `SELECT ${KCOLS} FROM cons_contracts WHERE id = $1 AND world_id = $2`, [contractId, worldId]);
  if (!c) throw new DomainError('NOT_FOUND', 'Commessa inesistente');
  const blocks: Block[] = [];
  const m = await myMembership(q, companyId);
  const cons = m && m.status === 'active' ? await getCons(q, m.consortium_id) : null;
  if (!cons) blocks.push({ code: 'NOT_MEMBER', reason: 'Solo i consorzi partecipano alle aste delle commesse' });
  else {
    if (!m!.board_seat) blocks.push({ code: 'NOT_COUNCILLOR', reason: 'Solo i consiglieri presentano offerte' });
    const real = await realMembers(q, cons);
    if (cons.status !== 'active' || real < consortiumParams(w.reg).minMembers) blocks.push({ code: 'CONSORTIUM_INACTIVE', reason: `Consorzio non attivo: servono ${consortiumParams(w.reg).minMembers} membri economici reali (ora ${real})` });
    if (cons.cultivar !== c.cultivar) blocks.push({ code: 'CULTIVAR', reason: `Commessa ${c.cultivar}: consorzio specializzato in ${cons.cultivar}` });
    if (consortiumLeague(w.reg, cons.level).league !== c.league) blocks.push({ code: 'LEAGUE', reason: 'Commessa di un’altra lega' });
  }
  if (c.status !== 'auction' || now.getTime() >= c.auction_ends_at.getTime()) blocks.push({ code: 'CLOSED', reason: 'Asta chiusa' });
  const best = await bestBid(q, c);
  if (best && cons && best.consortium_id === cons.id) blocks.push({ code: 'LEADING', reason: 'L’offerta del tuo consorzio è già la migliore' });
  const bestD = best ? Number(best.discount) : null;
  const minD = minNextDiscount(w.reg, bestD);
  const d = discount ?? minD;
  const dv = validateDiscount(w.reg, d, bestD);
  if (dv) blocks.push({ code: 'DISCOUNT', reason: dv });
  const guarantee = bidGuarantee(w.reg, c.vbase_eur, d);
  const fund = cons ? await fundOf(q, cons.id) : null;
  if (fund && D(fund.freeEur).lt(guarantee)) blocks.push({ code: 'FUND', reason: `Fondo libero insufficiente: garanzia ${money(guarantee)} €, libero ${fund.freeEur} €` });
  return { contractId: c.id, discount: d, minDiscount: minD, maxDiscount: consortiumParams(w.reg).discountMax, bestDiscount: bestD, guaranteeEur: money(guarantee),
    netRevenueEur: money(D(c.vbase_eur).times(1 - d).toDecimalPlaces(2, 1)), fund, endsAt: c.auction_ends_at.toISOString(), ok: blocks.length === 0, blocks,
    notes: 'Offerta non revocabile. La garanzia (valore base × (sconto + penale aggiuntiva)) resta vincolata nel fondo finché l’offerta è la migliore e, se vince, fino all’esecuzione.' };
}
export async function placeConsortiumBid(pool: pg.Pool, i: { worldId: string; companyId: string; contractId: string; discount: number; idempotencyKey: string; now: Date; expectedGuaranteeEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; contract_id: string }>(tx, 'SELECT id, contract_id FROM cons_bids WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.contract_id !== i.contractId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, bidId: prev.id }; }
    const c = await maybeOne<Contract>(tx, `SELECT ${KCOLS} FROM cons_contracts WHERE id = $1 AND world_id = $2 FOR UPDATE`, [i.contractId, i.worldId]);
    if (!c) throw new DomainError('NOT_FOUND', 'Commessa inesistente');
    const m = await myMembership(tx, i.companyId);
    if (m) await tx.query('SELECT 1 FROM cons_fund WHERE consortium_id = $1 FOR UPDATE', [m.consortium_id]);
    const qt = await consortiumBidQuote(tx, i.worldId, i.companyId, i.contractId, i.discount, i.now);
    if (!qt.ok) throw blockedError(qt.blocks[0]!.code, qt.blocks.map((b) => b.reason).join('; '));
    if (i.expectedGuaranteeEur && i.expectedGuaranteeEur !== qt.guaranteeEur) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const w = await loadWorldV3522(tx, i.worldId);
    const old = await bestBid(tx, c);
    if (old) {
      await tx.query(`UPDATE cons_bids SET status = 'outbid' WHERE id = $1`, [old.id]);
      await fundMove(tx, { consortiumId: old.consortium_id, kind: 'guarantee_release', amount: D(old.guarantee_eur), dCash: D(0), dLocked: D(old.guarantee_eur).neg(), eventId: `cons-g-release:${old.id}`, at: i.now, ref: `bid:${old.id}` });
      await log(tx, old.consortium_id, i.now, 'bid_outbid', null, { contractId: c.id, discount: Number(old.discount), byConsortium: m!.consortium_id });
    }
    const g = D(qt.guaranteeEur);
    const b = await one<{ id: string }>(tx, `INSERT INTO cons_bids(contract_id, consortium_id, company_id, discount, guarantee_eur, status, placed_at, idempotency_key) VALUES ($1,$2,$3,$4,$5,'leading',$6,$7) RETURNING id`,
      [c.id, m!.consortium_id, i.companyId, i.discount, qt.guaranteeEur, i.now, i.idempotencyKey]);
    await fundMove(tx, { consortiumId: m!.consortium_id, kind: 'guarantee_lock', amount: g, dCash: D(0), dLocked: g, eventId: `cons-g-lock:${b.id}`, at: i.now, companyId: i.companyId, ref: `bid:${b.id}` });
    const sn = antiSnipe(w.reg, { endsAt: c.auction_ends_at, now: i.now, extendedMin: c.extended_min });
    await tx.query('UPDATE cons_contracts SET best_bid_id = $2, auction_ends_at = $3, extended_min = $4, version = version + 1 WHERE id = $1', [c.id, b.id, sn.endsAt, Math.round(sn.extendedMin)]);
    if (sn.endsAt.getTime() !== c.auction_ends_at.getTime())
      await scheduleEvent(tx, { worldId: i.worldId, type: 'CONS_AUCTION_CLOSE', ...eventSpec('CONS_AUCTION_CLOSE'), executeAt: sn.endsAt, payload: { contractId: c.id }, idempotencyKey: `cons-auction:${c.id}:${sn.endsAt.toISOString()}` });
    await log(tx, m!.consortium_id, i.now, 'bid', i.companyId, { contractId: c.id, discount: i.discount, guaranteeEur: qt.guaranteeEur, endsAt: sn.endsAt.toISOString(), antiSnipe: sn.endsAt.getTime() !== c.auction_ends_at.getTime() });
    return { created: true, bidId: b.id, guaranteeEur: qt.guaranteeEur, endsAt: sn.endsAt.toISOString() };
  });
}
/** Chiusura dell'asta (evento, idempotente): aggiudicazione se lo sconto raggiunge la riserva NPC segreta. */
export async function closeConsortiumAuction(tx: Tx, contractId: string, at: Date) {
  const c = await maybeOne<Contract>(tx, `SELECT ${KCOLS} FROM cons_contracts WHERE id = $1 FOR UPDATE`, [contractId]);
  if (!c || c.status !== 'auction') return null;
  if (at.getTime() < c.auction_ends_at.getTime()) return null; // proroga anti-snipe: chiude l'evento successivo
  const best = await bestBid(tx, c);
  if (best && Number(best.discount) >= Number(c.reserve_discount) - 1e-12) {
    await tx.query(`UPDATE cons_bids SET status = 'won' WHERE id = $1`, [best.id]);
    // P0-24 (3.5.22.12): scadenza dall'aggiudicazione (istante di chiusura dell'asta), in ore reali per tipo di prodotto
    const w = await loadWorldV3522(tx, c.world_id);
    if (deadlineRulesActive(w)) c.deadline_at = contractDeadlineAt(w.reg, c.kind as ContractKind, c.auction_ends_at);
    await tx.query(`UPDATE cons_contracts SET status = 'awarded', winner_consortium_id = $2, winning_discount = $3, guarantee_eur = $4, awarded_at = $5, deadline_at = $6, version = version + 1 WHERE id = $1`,
      [c.id, best.consortium_id, best.discount, best.guarantee_eur, c.auction_ends_at, c.deadline_at]);
    await scheduleEvent(tx, { worldId: c.world_id, type: 'CONS_CONTRACT_DEADLINE', ...eventSpec('CONS_CONTRACT_DEADLINE'), executeAt: c.deadline_at, payload: { contractId: c.id }, idempotencyKey: `cons-deadline:${c.id}` });
    await log(tx, best.consortium_id, at, 'awarded', null, { contractId: c.id, discount: Number(best.discount), guaranteeEur: money(best.guarantee_eur), deadlineAt: c.deadline_at.toISOString() });
    return 'awarded';
  }
  if (best) {
    await tx.query(`UPDATE cons_bids SET status = 'lost' WHERE id = $1`, [best.id]);
    await fundMove(tx, { consortiumId: best.consortium_id, kind: 'guarantee_release', amount: D(best.guarantee_eur), dCash: D(0), dLocked: D(best.guarantee_eur).neg(), eventId: `cons-g-release:${best.id}`, at, ref: `bid:${best.id}` });
    await log(tx, best.consortium_id, at, 'auction_unawarded', null, { contractId: c.id, reason: 'Sconto sotto la riserva dell’acquirente' });
  }
  await tx.query(`UPDATE cons_contracts SET status = 'unawarded', version = version + 1 WHERE id = $1`, [c.id]);
  return 'unawarded';
}
export async function consortiumContractsView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const m = await myMembership(q, companyId);
  const cons = m && m.status === 'active' ? await getCons(q, m.consortium_id) : null;
  const rows = await many<Contract>(q, `SELECT ${KCOLS} FROM cons_contracts WHERE world_id = $1 AND (status = 'auction' OR winner_consortium_id = $2) ORDER BY (status = 'auction') DESC, auction_ends_at, id LIMIT 100`, [worldId, cons?.id ?? null]);
  const out = [];
  for (const c of rows) {
    const best = await bestBid(q, c);
    const cov = await coverage(q, c.id);
    out.push({ ...contractPublic(c), bestDiscount: best ? Number(best.discount) : null, bestConsortium: best?.name ?? null, leading: !!(best && cons && best.consortium_id === cons.id),
      eligible: !!cons && cons.cultivar === c.cultivar && consortiumLeague(w.reg, cons.level).league === c.league, coveredUnits: cov.reserved + cov.consumed });
  }
  return { asOf: now.toISOString(), generation: { blocked: contractGenerationBlocks(w.reg).length > 0, blocks: contractGenerationBlocks(w.reg) }, myConsortiumId: cons?.id ?? null,
    iAmCouncillor: !!(m && m.status === 'active' && m.board_seat), contracts: out };
}

// ------------------------------------------------------------------------------------------------ fattibilità (3.5.22.13)
/** Specifica di una commessa da valutare per la generazione (nessuna rotta: la generazione resta bloccata da P0-12/P0-09). */
export interface ContractSpec { key: string; cultivar: string; league: number; product: 'OIL' | 'TABLE_OLIVES' | 'FRESH_OLIVES'; kind: 'fresh' | 'bulk' | 'pack'; method?: string | null; formatId?: string | null;
  containerFormat?: string | null; minQ: number; unitSize: string; unitLabel: string; units: number; deadlineAt: Date }
/** Lotti candidati di un consorzio idoneo: solo scorte esistenti, libere e compatibili dei membri attivi, in siti del distretto, valide alla scadenza. */
async function feasibilityLots(q: Queryable, w: WorldV3522, cons: Cons, c: Contract, now: Date): Promise<FeasibilityLot[]> {
  const out: FeasibilityLot[] = [];
  const rows = await many<{ id: string; company_id: string }>(q, `SELECT l.id, l.company_id FROM inventory_lots l JOIN cons_members m ON m.company_id = l.company_id AND m.consortium_id = $1 AND m.status = 'active'
      JOIN companies co ON co.id = l.company_id AND NOT co.is_npc AND co.status = 'operating'
     WHERE l.status = 'available' AND l.product_code = $2 AND l.cultivar_code = $3 AND l.quantity > l.reserved_quantity ORDER BY l.produced_at, l.id`, [cons.id, c.product, c.cultivar]);
  for (const r of rows) {
    const x = await lotCompatibility(q, w, c, cons, r.company_id, r.id, 1, now);
    if (!x.lot || x.blocks.some((b) => b.code !== 'FREE_QTY')) continue;
    out.push({ lotId: r.id, freeQty: x.lot.free.toString(), wholeContainer: c.kind === 'bulk' });
  }
  return out;
}
/**
 * Fattibilità della generazione (`consortium.contract_feasibility_rule`). Le commesse già aperte consumano per prime le
 * scorte (in asta: prudenzialmente in ogni consorzio idoneo; aggiudicate: le unità mancanti nel consorzio vincitore);
 * poi le nuove specifiche, nell'ordine dato, ciascuna generabile solo se un consorzio idoneo copre tutte le unità con
 * scorte non ancora assegnate. Sola lettura: nessuna riserva, nessuna generazione (P0-12 e P0-09 restano bloccanti).
 */
export async function contractFeasibility(q: Queryable, worldId: string, specs: ContractSpec[], now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const consortia = await many<Cons>(q, `SELECT ${CCOLS} FROM cons_consortia WHERE world_id = $1 AND status = 'active' ORDER BY id`, [worldId]);
  const eligible = (cultivar: string, league: number) => consortia.filter((c) => c.cultivar === cultivar && consortiumLeague(w.reg, c.level).league === league);
  const all: FeasibilitySpec[] = [];
  const open = await many<Contract>(q, `SELECT ${KCOLS} FROM cons_contracts WHERE world_id = $1 AND status IN ('auction','awarded') ORDER BY published_at, id`, [worldId]);
  for (const c of open) {
    if (c.status === 'auction') {
      const cands = []; for (const k of eligible(c.cultivar, c.league)) cands.push({ consortiumId: k.id, lots: await feasibilityLots(q, w, k, c, now) });
      all.push({ key: `open:${c.id}`, units: c.units, unitSize: c.unit_size, mode: 'all', candidates: cands });
    } else if (c.winner_consortium_id) {
      const cov = await coverage(q, c.id); const missing = c.units - cov.reserved - cov.consumed;
      const k = consortia.find((x) => x.id === c.winner_consortium_id);
      if (missing > 0 && k) all.push({ key: `open:${c.id}`, units: missing, unitSize: c.unit_size, mode: 'winner', candidates: [{ consortiumId: k.id, lots: await feasibilityLots(q, w, k, c, now) }] });
    }
  }
  for (const s of specs) {
    const c = { id: s.key, world_id: worldId, origin: 'generated', cultivar: s.cultivar, league: s.league, product: s.product, kind: s.kind, method: s.method ?? null, format_id: s.formatId ?? null,
      container_format: s.containerFormat ?? null, min_q: String(s.minQ), unit_size: s.unitSize, unit_label: s.unitLabel, units: s.units, deadline_at: s.deadlineAt } as Contract;
    const cands = []; for (const k of eligible(s.cultivar, s.league)) cands.push({ consortiumId: k.id, lots: await feasibilityLots(q, w, k, c, now) });
    all.push({ key: `new:${s.key}`, units: s.units, unitSize: s.unitSize, mode: 'first', candidates: cands });
  }
  const res = allocateFeasibility(all);
  return { asOf: now.toISOString(), openContracts: open.length, generationBlocks: contractGenerationBlocks(w.reg),
    specs: res.filter((r) => r.key.startsWith('new:')).map((r) => ({ key: r.key.slice(4), feasible: r.feasible, consortiumId: r.consortiumId, availableUnits: r.availableUnits })) };
}

// ------------------------------------------------------------------------------------------------ conferimenti (OE-035)
async function coverage(q: Queryable, contractId: string) {
  const r = await one<{ reserved: number; consumed: number }>(q, `SELECT coalesce(sum(units) FILTER (WHERE status = 'reserved'),0)::int AS reserved, coalesce(sum(units) FILTER (WHERE status = 'consumed'),0)::int AS consumed FROM cons_contributions WHERE contract_id = $1`, [contractId]);
  return r;
}
/** Compatibilità di un lotto con la commessa: prodotto, cultivar, metodo/formato, qualità, scadenza, sito nel distretto. */
async function lotCompatibility(q: Queryable, w: WorldV3522, c: Contract, cons: Cons, companyId: string, lotId: string, units: number, now: Date, lock = false) {
  const blocks: Block[] = [];
  const l = await inspectLot(q, w, lotId, now, lock);
  if (!l || l.lot.company_id !== companyId) return { blocks: [{ code: 'NOT_FOUND', reason: 'Lotto inesistente o non tuo' }], lot: null, quantity: D(0) };
  if (l.lot.status !== 'available') blocks.push({ code: 'LOT', reason: 'Lotto non disponibile' });
  if (l.product !== c.product) blocks.push({ code: 'PRODUCT', reason: 'Prodotto diverso da quello della commessa' });
  if (l.cultivar !== c.cultivar) blocks.push({ code: 'CULTIVAR', reason: `Cultivar ${l.cultivar ?? 'n.d.'}: la commessa richiede ${c.cultivar} (nessun blend consortile)` });
  if (c.method && l.method !== c.method) blocks.push({ code: 'METHOD', reason: `Metodo ${l.method ?? 'n.d.'}: richiesto ${c.method}` });
  if (l.q < Number(c.min_q)) blocks.push({ code: 'QUALITY', reason: `Q ${l.q.toFixed(1)} sotto il minimo ${Number(c.min_q).toFixed(1)}` });
  for (const b of l.blocked) blocks.push({ code: 'LOT_BLOCKED', reason: b });
  if (l.district !== cons.district_id) blocks.push({ code: 'SITE_DISTRICT', reason: 'La merce resta nel sito del socio: ammessi solo siti nel distretto del consorzio (DEC-190)' });
  let quantity = D(0);
  if (c.kind === 'fresh') blocks.push({ code: 'FRESH_UNIT', reason: 'Unità logistica del fresco per le commesse non definita' });
  else if (c.kind === 'pack') {
    if (!l.unit || l.unit.kind !== 'packaged' || l.formatId !== c.format_id) blocks.push({ code: 'FORMAT', reason: l.unitBlocked ?? `Formato richiesto ${c.format_id}` });
    quantity = D(c.unit_size).times(units);
    if (D(l.unit?.step ?? 0).gt(0) && !D(l.unit!.step).eq(c.unit_size)) blocks.push({ code: 'UNIT', reason: 'Unità logistica del lotto diversa da quella della commessa' });
  } else if (c.kind === 'bulk') {
    if (!l.unit || l.unit.kind !== 'bulk_container' || l.formatId !== c.container_format) blocks.push({ code: 'CONTAINER', reason: l.unitBlocked ?? `Contenitore richiesto ${c.container_format}` });
    if (units !== 1) blocks.push({ code: 'UNIT', reason: 'Un contenitore pieno per conferimento' });
    if (!D(l.lot.quantity).eq(c.unit_size)) blocks.push({ code: 'UNIT', reason: `Contenitore pieno da ${c.unit_size} ${c.unit_label} richiesto (lotto ${D(l.lot.quantity).toString()})` });
    quantity = D(c.unit_size);
  }
  if (quantity.gt(l.free)) blocks.push({ code: 'FREE_QTY', reason: 'Quantità libera del lotto insufficiente (riserve già attive)' });
  // P0-24: nessun conferimento di merce che scade o scende sotto la qualità minima prima della consegna (alla scadenza;
  // il tempo di trasporto si aggiungerà con P0-09)
  const atDeadline = await inspectLot(q, w, lotId, c.deadline_at, false);
  if (atDeadline && (atDeadline.blocked.length || atDeadline.q < Number(c.min_q))) blocks.push({ code: 'PERISH', reason: `Il lotto ${atDeadline.blocked.length ? 'scade' : `scende a Q ${atDeadline.q.toFixed(1)}`} prima della consegna (${c.deadline_at.toISOString().slice(0, 16).replace('T', ' ')} UTC)` });
  return { blocks, lot: l, quantity };
}
export async function consortiumContractDetail(q: Queryable, worldId: string, companyId: string, contractId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const c = await maybeOne<Contract>(q, `SELECT ${KCOLS} FROM cons_contracts WHERE id = $1 AND world_id = $2`, [contractId, worldId]);
  if (!c) throw new DomainError('NOT_FOUND', 'Commessa inesistente');
  const m = await myMembership(q, companyId);
  const cons = m && m.status === 'active' ? await getCons(q, m.consortium_id) : null;
  const mine = !!(cons && c.winner_consortium_id === cons.id);
  if (c.status !== 'auction' && c.status !== 'unawarded' && !mine) throw new DomainError('NOT_FOUND', 'Commessa di un altro consorzio');
  const cov = await coverage(q, c.id);
  const contribs = mine ? await many<{ id: string; name: string; company_id: string; units: number; quantity: string; status: string; revenue_eur: string | null; created_at: Date }>(q,
    `SELECT x.id, co.name, x.company_id, x.units, x.quantity::text, x.status, x.revenue_eur::text, x.created_at FROM cons_contributions x JOIN companies co ON co.id = x.company_id WHERE x.contract_id = $1 ORDER BY x.created_at, x.id`, [c.id]) : [];
  const blocks: Block[] = [];
  if (!mine) blocks.push({ code: 'NOT_WINNER', reason: 'Conferimenti solo per i membri del consorzio aggiudicatario' });
  if (c.status !== 'awarded') blocks.push({ code: 'STATUS', reason: c.status === 'covered' ? 'Commessa interamente coperta' : `Commessa ${c.status}` });
  if (now.getTime() >= c.deadline_at.getTime()) blocks.push({ code: 'DEADLINE', reason: 'Scadenza superata' });
  const lots = [];
  if (mine && c.status === 'awarded') {
    for (const l of await many<{ id: string }>(q, `SELECT id FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND product_code = $2 AND cultivar_code = $3 AND quantity > reserved_quantity ORDER BY produced_at, id LIMIT 50`, [companyId, c.product, c.cultivar])) {
      const r = await lotCompatibility(q, w, c, cons!, companyId, l.id, 1, now);
      if (!r.lot) continue;
      const maxUnits = c.kind === 'pack' ? Math.min(c.units - cov.reserved - cov.consumed, Math.floor(r.lot.free.div(c.unit_size).toNumber())) : (c.kind === 'bulk' ? 1 : 0);
      lots.push({ lotId: l.id, q: Number(r.lot.q.toFixed(1)), formatLabel: r.lot.formatLabel, quantity: r.lot.lot.quantity, free: r.lot.free.toString(), maxUnits: Math.max(0, maxUnits), compatible: r.blocks.length === 0, blocks: r.blocks });
    }
  }
  const failed = c.status === 'failed';
  return { contract: contractPublic(c), mine, coverage: { units: c.units, reservedUnits: cov.reserved, consumedUnits: cov.consumed, missingUnits: Math.max(0, c.units - cov.reserved - cov.consumed) },
    contributions: contribs.map((x) => ({ id: x.id, member: x.name, me: x.company_id === companyId, units: x.units, quantity: x.quantity, status: x.status, revenueEur: x.revenue_eur, createdAt: x.created_at.toISOString() })),
    myLots: lots, canContribute: blocks.length === 0, blocks,
    // OE-094: esito negativo con scomposizione della garanzia, riserve liberate e cronologia della commessa
    outcome: failed ? { failed: true, guaranteeLostEur: c.guarantee_eur, discountPartEur: money(D(c.vbase_eur).times(c.winning_discount!).toDecimalPlaces(2)),
      penaltyPartEur: money(D(c.vbase_eur).times(consortiumParams(w.reg).penalty).toDecimalPlaces(2)), penaltyFraction: consortiumParams(w.reg).penalty, revenueEur: '0.00', xp: 0, failedAt: c.failed_at?.toISOString() ?? null,
      missingUnitsAtDeadline: c.units - contribs.filter((x) => x.status === 'released').reduce((t, x) => t + x.units, 0),
      released: contribs.filter((x) => x.status === 'released').map((x) => ({ member: x.name, me: x.company_id === companyId, units: x.units, quantity: x.quantity })),
      timeline: (await many<{ at: Date; kind: string; company: string | null }>(q, `SELECT l.at, l.kind, co.name AS company FROM cons_log l LEFT JOIN companies co ON co.id = l.company_id WHERE l.consortium_id = $1 AND l.detail->>'contractId' = $2 ORDER BY l.at, l.id`, [c.winner_consortium_id, c.id]))
        .map((l) => ({ at: l.at.toISOString(), kind: l.kind, company: l.company })),
      note: 'Nessuna partenza né consegna parziale; riserve liberate nei magazzini dei soci (la merce può essere venduta altrove e conserva l’invecchiamento); garanzia persa per intero; nessuna penale individuale, nessun deposito consortile.' } : null,
    rules: 'Conferimenti volontari, vincolanti una volta registrati; la merce resta riservata nel sito del socio (nessun deposito consortile). Partenza solo a copertura integrale; ricavo netto valore base × (1 − sconto), quota fondo, resto ai soci per valore conferito.' };
}
export async function contributeToContract(pool: pg.Pool, i: { worldId: string; companyId: string; contractId: string; lotId: string; units: number; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; contract_id: string }>(tx, 'SELECT id, contract_id FROM cons_contributions WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.contract_id !== i.contractId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, contributionId: prev.id }; }
    if (!Number.isInteger(i.units) || i.units <= 0) throw new DomainError('VALIDATION_ERROR', 'Unità intere positive');
    const c = await maybeOne<Contract>(tx, `SELECT ${KCOLS} FROM cons_contracts WHERE id = $1 AND world_id = $2 FOR UPDATE`, [i.contractId, i.worldId]);
    if (!c) throw new DomainError('NOT_FOUND', 'Commessa inesistente');
    const m = await myMembership(tx, i.companyId);
    if (!m || m.status !== 'active' || m.consortium_id !== c.winner_consortium_id) throw blockedError('NOT_WINNER', 'Conferimenti solo per i membri del consorzio aggiudicatario');
    if (c.status !== 'awarded') throw blockedError('STATUS', c.status === 'covered' ? 'Commessa già interamente coperta' : `Commessa ${c.status}: conferimenti chiusi`);
    if (i.now.getTime() >= c.deadline_at.getTime()) throw blockedError('DEADLINE', 'Scadenza superata');
    const cons = (await getCons(tx, c.winner_consortium_id!))!;
    const w = await loadWorldV3522(tx, i.worldId);
    const cov = await coverage(tx, c.id);
    const left = c.units - cov.reserved - cov.consumed;
    if (i.units > left) throw blockedError('OVER', `Mancano ${left} unità: nessun conferimento oltre il fabbisogno`);
    const r = await lotCompatibility(tx, w, c, cons, i.companyId, i.lotId, i.units, i.now, true);
    if (r.blocks.length) throw blockedError(r.blocks[0]!.code, r.blocks.map((b) => b.reason).join('; '));
    const x = await one<{ id: string }>(tx, `INSERT INTO cons_contributions(contract_id, consortium_id, world_id, company_id, lot_id, units, quantity, status, created_at, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,'reserved',$8,$9) RETURNING id`,
      [c.id, cons.id, i.worldId, i.companyId, i.lotId, i.units, r.quantity.toFixed(6), i.now, i.idempotencyKey]);
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: i.lotId, sourceType: 'cons_contract', sourceId: x.id, quantity: r.quantity });
    await log(tx, cons.id, i.now, 'contribution', i.companyId, { contractId: c.id, units: i.units, quantity: r.quantity.toString(), lotId: i.lotId });
    let status = 'awarded';
    if (i.units === left) {
      const blk = contractDispatchBlock(w.reg);
      await tx.query(`UPDATE cons_contracts SET status = 'covered', blocked_reason = $2, version = version + 1 WHERE id = $1`, [c.id, blk]);
      await log(tx, cons.id, i.now, 'covered', null, { contractId: c.id, dispatchBlocked: blk });
      status = 'covered';
      if (!blk) { await dispatchConsortiumContract(tx, c.id, i.now); status = 'dispatched'; }
    }
    return { created: true, contributionId: x.id, contractStatus: status, missingUnits: left - i.units };
  });
}
/**
 * Partenza tutto o niente (punto di registrazione; oggi bloccata da P0-09 in produzione): consumo delle riserve di ogni
 * socio (costo del venduto), riparto del ricavo netto, ricavo e credito verso l'acquirente per la quota del socio.
 * Idempotente per stato. La quota del fondo e la garanzia si regolano alla consegna confermata.
 */
export async function dispatchConsortiumContract(tx: Tx, contractId: string, at: Date) {
  const c = await maybeOne<Contract>(tx, `SELECT ${KCOLS} FROM cons_contracts WHERE id = $1 FOR UPDATE`, [contractId]);
  if (!c) throw new DomainError('NOT_FOUND', 'Commessa inesistente');
  if (c.status === 'dispatched' || c.status === 'delivered') return { dispatched: false };
  if (c.status !== 'covered') throw blockedError('NOT_COVERED', 'Partenza solo a copertura integrale (nessuna consegna parziale)');
  if (at.getTime() >= c.deadline_at.getTime()) throw blockedError('DEADLINE', 'Scadenza superata');
  const w = await loadWorldV3522(tx, c.world_id);
  const parts = await many<{ id: string; company_id: string; lot_id: string; units: number; quantity: string }>(tx, `SELECT id, company_id, lot_id, units, quantity::text FROM cons_contributions WHERE contract_id = $1 AND status = 'reserved' ORDER BY created_at, id FOR UPDATE`, [c.id]);
  if (parts.reduce((s, p) => s + p.units, 0) !== c.units) throw blockedError('NOT_COVERED', 'Copertura non integrale');
  const split = revenueSplit(w.reg, { vbaseEur: c.vbase_eur, discount: Number(c.winning_discount), parts: parts.map((p) => ({ id: p.id, units: p.units })) });
  for (const p of parts) {
    const ev = `cons-dispatch:${p.id}`;
    const ext = await extCostOf(tx, p.lot_id, p.quantity);
    const cogs = D((await consumeReservedLot(tx, { companyId: p.company_id, lotId: p.lot_id, sourceType: 'cons_contract', sourceId: p.id, quantity: p.quantity, eventId: ev, at })).value).toDecimalPlaces(2);
    const share = split.shares.find((s) => s.id === p.id)!.eur;
    if (share.gt(0)) await postEntry(tx, { companyId: p.company_id, eventId: ev, postingKey: 'sale', effectiveAt: at, description: `Commessa consortile: quota del socio (${p.units} ${c.unit_label})`,
      lines: [{ accountCode: RECEIVABLE, debit: money(share) }, { accountCode: REVENUE, credit: money(share) }] });
    if (cogs.gt(0)) await postEntry(tx, { companyId: p.company_id, eventId: ev, postingKey: 'cogs', effectiveAt: at, description: 'Costo del venduto della commessa consortile',
      lines: [{ accountCode: COGS, debit: money(cogs) }, { accountCode: INVENTORY_ACCOUNT, credit: money(cogs) }] });
    await tx.query(`UPDATE cons_contributions SET status = 'consumed', revenue_eur = $2, ext_cost_eur = $3, cogs_eur = $4, closed_at = $5 WHERE id = $1`, [p.id, money(share), ext.toFixed(4), money(cogs), at]);
  }
  await tx.query(`UPDATE cons_contracts SET status = 'dispatched', dispatched_at = $2, revenue_eur = $3, treasury_eur = $4, blocked_reason = NULL, version = version + 1 WHERE id = $1`, [c.id, at, money(split.revenueEur), money(split.treasuryEur)]);
  await log(tx, c.winner_consortium_id!, at, 'dispatched', null, { contractId: c.id, revenueEur: money(split.revenueEur), treasuryEur: money(split.treasuryEur) });
  return { dispatched: true, revenueEur: money(split.revenueEur), treasuryEur: money(split.treasuryEur) };
}
/**
 * Consegna confermata (punto di registrazione dell'arrivo): incasso delle quote dei soci, quota del fondo, garanzia
 * liberata, XP consortili sul ricavo netto e XP aziendale sul solo VA della quota del socio (una volta).
 */
export async function confirmConsortiumDelivery(tx: Tx, contractId: string, at: Date) {
  const c = await maybeOne<Contract>(tx, `SELECT ${KCOLS} FROM cons_contracts WHERE id = $1 FOR UPDATE`, [contractId]);
  if (!c) throw new DomainError('NOT_FOUND', 'Commessa inesistente');
  if (c.status === 'delivered') return { confirmed: false };
  if (c.status !== 'dispatched') throw blockedError('NOT_DISPATCHED', 'Consegna confermabile solo dopo la partenza');
  const w = await loadWorldV3522(tx, c.world_id);
  const cons = (await getCons(tx, c.winner_consortium_id!, true))!;
  for (const p of await many<{ id: string; company_id: string; revenue_eur: string; ext_cost_eur: string }>(tx, `SELECT id, company_id, revenue_eur::text, ext_cost_eur::text FROM cons_contributions WHERE contract_id = $1 AND status = 'consumed' ORDER BY created_at, id`, [c.id])) {
    const ev = `cons-delivery:${p.id}`;
    if (D(p.revenue_eur).gt(0)) {
      await lockOwnCash(tx, p.company_id);
      await postEntry(tx, { companyId: p.company_id, eventId: ev, postingKey: 'collect', effectiveAt: at, description: 'Incasso della quota della commessa consortile',
        lines: [{ accountCode: '1000', debit: money(p.revenue_eur) }, { accountCode: RECEIVABLE, credit: money(p.revenue_eur) }] });
    }
    // 3.5.22.12: anche gli incassi consortili rimborsano automaticamente il fido (minore fra utilizzato, incasso e liquidità libera)
    if (D(p.revenue_eur).gt(0)) await repayFromCollection(tx, { companyId: p.company_id, collectedEur: D(p.revenue_eur), ref: `cons:${p.id}`, at });
    await awardXp(tx, { worldId: c.world_id, companyId: p.company_id, eventId: ev, source: 'consortium', revenueNetEur: D(p.revenue_eur), extCostEur: D(p.ext_cost_eur), at });
  }
  await fundMove(tx, { consortiumId: cons.id, kind: 'contract_share', amount: D(c.treasury_eur!), dCash: D(c.treasury_eur!), dLocked: D(0), eventId: `cons-share:${c.id}`, at, ref: `contract:${c.id}` });
  await fundMove(tx, { consortiumId: cons.id, kind: 'guarantee_release', amount: D(c.guarantee_eur!), dCash: D(0), dLocked: D(c.guarantee_eur!).neg(), eventId: `cons-g-release:${c.best_bid_id}`, at, ref: `contract:${c.id}` });
  const xp = D(cons.xp).plus(fulfilledXp(w.reg, c.revenue_eur!));
  const level = Math.max(cons.level, consortiumLevel(w.reg, xp.toNumber()));
  await tx.query('UPDATE cons_consortia SET xp = $2, level = $3, version = version + 1 WHERE id = $1', [cons.id, xp.toFixed(6), level]);
  await tx.query(`UPDATE cons_contracts SET status = 'delivered', delivered_at = $2, version = version + 1 WHERE id = $1`, [c.id, at]);
  await log(tx, cons.id, at, 'delivered', null, { contractId: c.id, revenueEur: c.revenue_eur, treasuryEur: c.treasury_eur, xp: fulfilledXp(w.reg, c.revenue_eur!), levelAfter: level });
  return { confirmed: true, level };
}
/** Scadenza (evento, idempotente): commessa non partita → fallimento integrale. */
export async function consortiumContractDeadline(tx: Tx, contractId: string, at: Date) {
  const c = await maybeOne<Contract>(tx, `SELECT ${KCOLS} FROM cons_contracts WHERE id = $1 FOR UPDATE`, [contractId]);
  if (!c || (c.status !== 'awarded' && c.status !== 'covered')) return null;
  if (at.getTime() < c.deadline_at.getTime()) return null;
  for (const p of await many<{ id: string; company_id: string; lot_id: string }>(tx, `SELECT id, company_id, lot_id FROM cons_contributions WHERE contract_id = $1 AND status = 'reserved' ORDER BY created_at, id FOR UPDATE`, [c.id])) {
    await releaseLotReservation(tx, p.company_id, p.lot_id, 'cons_contract', p.id);
    await tx.query(`UPDATE cons_contributions SET status = 'released', closed_at = $2 WHERE id = $1`, [p.id, at]);
  }
  const g = D(c.guarantee_eur!);
  await fundMove(tx, { consortiumId: c.winner_consortium_id!, kind: 'guarantee_forfeit', amount: g, dCash: g.neg(), dLocked: g.neg(), eventId: `cons-g-forfeit:${c.id}`, at, ref: `contract:${c.id}` });
  await tx.query(`UPDATE cons_contracts SET status = 'failed', failed_at = $2, version = version + 1 WHERE id = $1`, [c.id, at]);
  await log(tx, c.winner_consortium_id!, at, 'failed', null, { contractId: c.id, guaranteeLostEur: money(g) });
  return 'failed';
}

// ------------------------------------------------------------------------------------------------ commesse di prova
/**
 * Commessa `test_fixture` per test e prove isolate: la generazione ordinaria è bloccata (P0-12, fattibilità, P0-09), quindi
 * valore, quantità e scadenza sono forniti esplicitamente dal chiamante e marcati come prova. Nessuna rotta API.
 */
export async function createFixtureContract(tx: Tx, i: { worldId: string; marker: 'test_fixture'; cultivar: string; league: number; product: 'OIL' | 'TABLE_OLIVES'; kind: 'bulk' | 'pack';
  method?: string | null; formatId?: string | null; containerFormat?: string | null; minQ: number; unitSize: string; unitLabel: string; units: number; vbaseEur: string; reserveDiscount: number; now: Date }) {
  if (i.marker !== 'test_fixture') throw new Error('Solo commesse di prova');
  const w = await loadWorldV3522(tx, i.worldId);
  const ends = new Date(i.now.getTime() + consortiumParams(w.reg).orderAuctionH * H);
  if (!deadlineRulesActive(w)) throw blockedError('P0-24', 'Snapshot del mondo senza scadenze approvate (P0-24)');
  const deadline = contractDeadlineAt(w.reg, i.kind, ends); // provvisoria: ricalcolata all'aggiudicazione
  const r = await one<{ id: string }>(tx, `INSERT INTO cons_contracts(world_id, origin, cultivar, league, product, kind, method, format_id, container_format, min_q, unit_size, unit_label, units, vbase_eur, reserve_discount, published_at, auction_ends_at, deadline_at, balance_version_id)
    VALUES ($1,'test_fixture',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
    [i.worldId, i.cultivar, i.league, i.product, i.kind, i.method ?? null, i.formatId ?? null, i.containerFormat ?? null, i.minQ, i.unitSize, i.unitLabel, i.units, i.vbaseEur, i.reserveDiscount, i.now, ends, deadline, w.balanceVersionId]);
  await scheduleEvent(tx, { worldId: i.worldId, type: 'CONS_AUCTION_CLOSE', ...eventSpec('CONS_AUCTION_CLOSE'), executeAt: ends, payload: { contractId: r.id }, idempotencyKey: `cons-auction:${r.id}:${ends.toISOString()}` });
  return { contractId: r.id, auctionEndsAt: ends };
}
