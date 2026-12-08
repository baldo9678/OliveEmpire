/**
 * M11-S01 — Account, profilo, sessioni, vacanza e inattività (Master §17; Balance 3.5.22.13 `account`, `consortium`).
 *
 * Attività valida (`consortium.board_inactivity_activity`, approvata per la decadenza dei consiglieri): soltanto l'accesso
 * effettivo autenticato — login, apertura o navigazione esplicita dell'applicazione (beacon di presenza), comandi
 * dell'utente (richieste non GET). Non contano letture GET (polling, refresh in background), eventi dello scheduler,
 * elaborazioni automatiche né attività economiche automatiche: nessuno di questi percorsi chiama `touchUserActivity`.
 *
 * Vacanza: lettura completa (budget mobile, durata massima, guardie d'attivazione, azioni automatiche, anteprima del
 * rientro con perdita alimentare al costo storico). L'attivazione resta bloccata lato server finché non sono approvati il
 * meccanismo di congelamento per azienda e le regole di riallineamento (decisioni M11 n. 2 e n. 4, proposte M11-S01):
 * un congelamento parziale permetterebbe di aggirare debiti, aste, commesse, deterioramento o insolvenza (vietato).
 *
 * Inattività: contatore dall'ultimo accesso valido, soglia e avvisi da `account.inactive_*`; la vacanza non azzera il
 * conteggio. Nessuna eliminazione: le regole contabili mancanti (decisione M11 n. 5) sono sottoposte al proprietario;
 * `inactivityDeletionImpact` ne inventaria gli effetti in sola lettura. Premium: nessun pagamento, nessun vantaggio.
 */
import pg from 'pg';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { eventSpec, inactivityNoticesDue } from '@olive/simulation/v3522';
import { scheduleEvent } from '../scheduler';
import { V3522_ENGINE_VERSION } from '../../guards';
import { loadWorldV3522, type WorldV3522 } from './context';
import { vacationView } from './vacation';
import { premiumActive } from './premium';

const H = 3_600_000; const DAY = 24 * H;
const money = (d: unknown) => toMoneyString(D(d as string));

// ------------------------------------------------------------------------------------------------ attività valida
/** Accesso effettivo autenticato (al più una scrittura ogni 5 minuti sull'orologio del server). */
export async function touchUserActivity(q: Queryable, userId: string, at: Date) {
  const r = await q.query(`UPDATE users SET last_active_at = $2 WHERE id = $1 AND (last_active_at IS NULL OR last_active_at < $2::timestamptz - interval '5 minutes') RETURNING id`, [userId, at]);
  if (r.rowCount) await scheduleAccountInactivityCheck(q, userId, at); // 3.5.22.14: nuovo periodo d'inattività
}
/**
 * Avvisi d'inattività in app (3.5.22.14, `account.inactivity_rules`): un solo controllo pendente per utente, al primo
 * giorno di avviso del periodo corrente; un nuovo accesso effettivo annulla il precedente e apre un nuovo periodo.
 */
export async function scheduleAccountInactivityCheck(q: Queryable, userId: string, lastAccess: Date) {
  const c = await maybeOne<{ world_id: string; company_id: string }>(q, `SELECT co.world_id, co.id AS company_id FROM company_members m JOIN companies co ON co.id = m.company_id JOIN worlds wd ON wd.id = co.world_id
     WHERE m.user_id = $1 AND wd.engine_version = $2 ORDER BY co.created_at LIMIT 1`, [userId, V3522_ENGINE_VERSION]);
  if (!c) return;
  const w = await loadWorldV3522(q, c.world_id);
  const first = w.reg.param<number[]>('account.inactive_notice_days')[0]!;
  await q.query(`UPDATE scheduled_events SET status = 'cancelled' WHERE world_id = $1 AND type = 'ACCOUNT_INACTIVITY_CHECK' AND status = 'pending' AND payload->>'userId' = $2`, [c.world_id, userId]);
  await scheduleEvent(q, { worldId: c.world_id, companyId: c.company_id, type: 'ACCOUNT_INACTIVITY_CHECK', ...eventSpec('ACCOUNT_INACTIVITY_CHECK'), executeAt: new Date(lastAccess.getTime() + first * DAY),
    payload: { userId, periodStart: lastAccess.toISOString() }, idempotencyKey: `inactivity:${userId}:${lastAccess.getTime()}:${first}` });
}
/** Controllo (evento): avvisi dovuti nel periodo corrente, idempotenti; poi il controllo successivo del periodo. */
export async function inactivityCheck(tx: Tx, worldId: string, userId: string, periodStart: Date, at: Date) {
  const u = await maybeOne<{ last_active_at: Date | null }>(tx, 'SELECT last_active_at FROM users WHERE id = $1 FOR UPDATE', [userId]);
  if (!u?.last_active_at || u.last_active_at.getTime() !== periodStart.getTime()) return { sent: [] as number[] }; // periodo chiuso da un nuovo accesso
  const w = await loadWorldV3522(tx, worldId);
  const d = inactivityNoticesDue(w.reg, periodStart, at);
  const co = await maybeOne<{ company_id: string }>(tx, `SELECT m.company_id FROM company_members m JOIN companies c ON c.id = m.company_id WHERE m.user_id = $1 AND c.world_id = $2 LIMIT 1`, [userId, worldId]);
  const sent: number[] = [];
  for (const day of d.due) {
    const ins = await maybeOne<{ day: number }>(tx, `INSERT INTO acct_inactivity_notices(user_id, period_start, day, notified_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING day`, [userId, periodStart, day, at]);
    if (!ins) continue;
    const left = w.reg.param<number>('account.inactive_days') - day;
    const n = await one<{ id: string }>(tx, `INSERT INTO notifications(world_id, company_id, user_id, type, message, payload, created_at) VALUES ($1,$2,$3,'ACCOUNT_INACTIVITY',$4,$5,$6) RETURNING id`,
      [worldId, co?.company_id ?? null, userId, `Nessun accesso da ${day} giorni: la soglia d’inattività è a ${w.reg.param<number>('account.inactive_days')} giorni (mancano ${left} giorni). Basta un accesso per azzerare il periodo.`,
        JSON.stringify({ day, periodStart: periodStart.toISOString(), thresholdDays: w.reg.param<number>('account.inactive_days') }), at]);
    await tx.query('UPDATE acct_inactivity_notices SET notification_id = $4 WHERE user_id = $1 AND period_start = $2 AND day = $3', [userId, periodStart, day, n.id]);
    sent.push(day);
  }
  if (d.next) {
    const nd = Math.round((d.next.getTime() - periodStart.getTime()) / DAY);
    await scheduleEvent(tx, { worldId, companyId: co?.company_id ?? null, type: 'ACCOUNT_INACTIVITY_CHECK', ...eventSpec('ACCOUNT_INACTIVITY_CHECK'), executeAt: d.next,
      payload: { userId, periodStart: periodStart.toISOString() }, idempotencyKey: `inactivity:${userId}:${periodStart.getTime()}:${nd}` });
  }
  return { sent };
}
/** Metodi che rappresentano un comando esplicito dell'utente (le letture GET/HEAD/OPTIONS non contano mai). */
export function isUserCommand(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

// ------------------------------------------------------------------------------------------------ sessioni
export async function sessionsView(q: Queryable, userId: string, currentTokenHash: string | null, now: Date) {
  const rows = await many<{ id: string; token_hash: string; created_at: Date; expires_at: Date; revoked_at: Date | null; user_agent: string | null; ip: string | null }>(q,
    'SELECT id, token_hash, created_at, expires_at, revoked_at, user_agent, host(ip) AS ip FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20', [userId]);
  return rows.map((s) => ({ id: s.id, createdAt: s.created_at.toISOString(), expiresAt: s.expires_at.toISOString(), revokedAt: s.revoked_at?.toISOString() ?? null,
    active: !s.revoked_at && s.expires_at > now, current: currentTokenHash !== null && s.token_hash.trim() === currentTokenHash,
    device: s.user_agent ? s.user_agent.slice(0, 120) : null, ip: s.ip ? s.ip.replace(/(\d+)\.(\d+)$/, '*.*').replace(/:[0-9a-f]*:[0-9a-f]*$/i, ':*:*') : null }));
}
/** Revoca di una propria sessione (mai di un altro utente). Idempotente. */
export async function revokeSession(q: Queryable, userId: string, sessionId: string, now: Date) {
  const s = await maybeOne<{ user_id: string; revoked_at: Date | null }>(q, 'SELECT user_id, revoked_at FROM sessions WHERE id = $1', [sessionId]);
  if (!s || s.user_id !== userId) throw new DomainError('NOT_FOUND', 'Sessione inesistente');
  if (s.revoked_at) return { revoked: false };
  await q.query('UPDATE sessions SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL', [sessionId, now]);
  return { revoked: true };
}

// ------------------------------------------------------------------------------------------------ inattività
export function inactivityStatus(w: WorldV3522, lastAccess: Date | null, now: Date) {
  const days = w.reg.param<number>('account.inactive_days');
  const notices = w.reg.param<number[]>('account.inactive_notice_days');
  const inactiveDays = lastAccess ? Math.max(0, (now.getTime() - lastAccess.getTime()) / DAY) : null;
  return {
    thresholdDays: days, noticeDays: notices, lastAccessAt: lastAccess?.toISOString() ?? null,
    inactiveDays: inactiveDays === null ? null : Number(inactiveDays.toFixed(2)),
    noticesDue: inactiveDays === null ? [] : notices.filter((n) => inactiveDays >= n),
    nextNoticeAt: lastAccess ? (notices.map((n) => new Date(lastAccess.getTime() + n * DAY)).find((d) => d > now)?.toISOString() ?? null) : null,
    thresholdAt: lastAccess ? new Date(lastAccess.getTime() + days * DAY).toISOString() : null,
    noticeChannel: { active: true, channel: 'in_app', reason: 'Notifiche in app a 30, 60 e 83 giorni, una volta per periodo; nessuna email' },
    deletion: { active: false, reason: 'Eliminazione per inattività non attiva: regole di liquidazione da approvare (account.inactive_liquidation_rules)' },
    rule: 'Conta solo l’accesso effettivo autenticato; la vacanza non azzera il conteggio (Master §17).',
  };
}
/**
 * Inventario in sola lettura degli effetti di un'eventuale eliminazione per inattività: debiti bancari e commerciali,
 * crediti, garanzie, beni impegnati, aste, contratti, consorzi, storia contabile e impatto su altri giocatori.
 */
export async function inactivityDeletionImpact(q: Queryable, companyId: string) {
  const n = async (sql: string) => (await one<{ n: number; v: string | null }>(q, sql, [companyId]));
  const r = {
    bankDebt: await n(`SELECT count(*)::int AS n, coalesce(sum(outstanding_eur),0)::text AS v FROM fin_loans WHERE company_id = $1 AND status = 'active'`),
    revolving: await n(`SELECT count(*)::int AS n, coalesce(sum(used_eur + interest_due_eur),0)::text AS v FROM fin_revolving WHERE company_id = $1 AND status = 'active'`),
    supplierDebt: await n(`SELECT count(*)::int AS n, coalesce(sum(residual_eur),0)::text AS v FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open'`),
    supplierCredit: await n(`SELECT count(*)::int AS n, coalesce(sum(amount_eur),0)::text AS v FROM supplier_credit_commitments WHERE company_id = $1 AND status <> 'settled'`),
    taxDue: await n(`SELECT count(*)::int AS n, coalesce(sum(tax_eur),0)::text AS v FROM fin_tax_assessments WHERE company_id = $1 AND status IN ('due','overdue')`),
    receivables: await n(`SELECT count(*)::int AS n, coalesce(sum(amount_eur),0)::text AS v FROM com_receivables WHERE company_id = $1 AND status = 'open'`),
    guarantees: await n(`SELECT count(*)::int AS n, coalesce(sum(value_eur),0)::text AS v FROM fin_collateral WHERE company_id = $1 AND status = 'active'`),
    committedStock: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM inventory_reservations WHERE company_id = $1 AND state = 'active'`),
    committedCash: await n(`SELECT count(*)::int AS n, coalesce(sum(amount),0)::text AS v FROM cash_reservations WHERE company_id = $1 AND state = 'active'`),
    auctionsAsSeller: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM mkt_auctions WHERE seller_company_id = $1 AND status = 'active'`),
    bidsAsBidder: await n(`SELECT count(*)::int AS n, coalesce(sum(amount_eur),0)::text AS v FROM mkt_auction_bids WHERE bidder_company_id = $1 AND status IN ('leading','won')`),
    marketContracts: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM mkt_contracts WHERE (seller_company_id = $1 OR buyer_company_id = $1) AND status <> 'delivered'`),
    b2bOrders: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM com_b2b_orders WHERE company_id = $1 AND status IN ('accepted','covered','dispatched')`),
    consortiumContributions: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM cons_contributions WHERE company_id = $1 AND status = 'reserved'`),
    consortiumMembership: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM cons_members WHERE company_id = $1 AND status IN ('pending','active')`),
    consortiumSeat: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM cons_members WHERE company_id = $1 AND status = 'active' AND board_seat`),
    consortiumDonations: await n(`SELECT count(*)::int AS n, coalesce(sum(amount_eur),0)::text AS v FROM cons_fund_moves WHERE company_id = $1 AND kind = 'donation'`),
    plots: await n(`SELECT count(*)::int AS n, coalesce(sum(ha),0)::text AS v FROM agri_plots WHERE company_id = $1`),
    sites: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM ind_sites WHERE company_id = $1 AND status = 'active'`),
    journalEntries: await n(`SELECT count(*)::int AS n, NULL::text AS v FROM journal_entries WHERE company_id = $1`),
    counterparties: await n(`SELECT count(DISTINCT x)::int AS n, NULL::text AS v FROM (
        SELECT buyer_company_id AS x FROM mkt_contracts WHERE seller_company_id = $1 AND status <> 'delivered'
        UNION SELECT seller_company_id FROM mkt_contracts WHERE buyer_company_id = $1 AND status <> 'delivered'
        UNION SELECT b.bidder_company_id FROM mkt_auction_bids b JOIN mkt_auctions a ON a.id = b.auction_id WHERE a.seller_company_id = $1 AND a.status = 'active'
        UNION SELECT a.seller_company_id FROM mkt_auction_bids b JOIN mkt_auctions a ON a.id = b.auction_id WHERE b.bidder_company_id = $1 AND a.status = 'active'
        UNION SELECT m.company_id FROM cons_members m WHERE m.status = 'active' AND m.consortium_id IN (SELECT consortium_id FROM cons_members WHERE company_id = $1 AND status = 'active') AND m.company_id <> $1) t`),
  };
  const out: Record<string, { count: number; amountEur: string | null }> = {};
  for (const [k, v] of Object.entries(r)) out[k] = { count: v.n, amountEur: v.v === null ? null : money(v.v) };
  return { companyId, items: out,
    missingRules: ['Chi sopporta la perdita sui debiti chiusi (banca, fornitori, fisco)', 'Destino della liquidità residua', 'Terreni acquistati e concessione starter',
      'Crediti verso clienti già maturati', 'Garanzie e beni gravati', 'Aste e offerte in corso, contratti e conferimenti vincolanti', 'Seggio consortile e voti in corso', 'Conservazione tecnica della storia contabile (privacy)'] };
}

// ------------------------------------------------------------------------------------------------ profilo (OE-038)
export async function accountProfile(q: Queryable, worldId: string, userId: string, companyId: string, currentTokenHash: string | null, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const u = await one<{ display_name: string; email: string; timezone: string; status: string; created_at: Date; last_active_at: Date | null }>(q,
    'SELECT display_name, email, timezone, status::text, created_at, last_active_at FROM users WHERE id = $1', [userId]);
  const co = await one<{ name: string; status: string; created_at: Date }>(q, 'SELECT name, status::text, created_at FROM companies WHERE id = $1 AND world_id = $2', [companyId, worldId]);
  const last = (await one<{ at: Date | null }>(q, `SELECT max(u.last_active_at) AS at FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = $1`, [companyId])).at;
  const sites = await many<{ district: string | null; is_hq: boolean; status: string; tenure: string }>(q, `SELECT d.name AS district, s.is_hq, s.status, s.tenure FROM ind_sites s
      LEFT JOIN districts d ON d.id = s.district_id AND d.balance_version_id = $2 WHERE s.company_id = $1 ORDER BY s.is_hq DESC, s.acquired_at, s.id`, [companyId, w.balanceVersionId]);
  const prem = await premiumActive(q, companyId, now);
  return { asOf: now.toISOString(),
    user: { displayName: u.display_name, email: u.email, timezone: u.timezone, status: u.status, createdAt: u.created_at.toISOString(), lastAccessAt: u.last_active_at?.toISOString() ?? null },
    company: { name: co.name, status: co.status, createdAt: co.created_at.toISOString(), sites: sites.map((s) => ({ district: s.district, hq: s.is_hq, status: s.status, tenure: s.tenure })) },
    plan: { current: prem.active ? 'premium' : 'base', validUntil: prem.validUntil, premium: { purchasable: false, reason: 'Premium attivabile solo dall’amministrazione per test (3.5.22.14): nessun pagamento né attivazione autonoma. Nessun vantaggio economico.' },
      monthEur: w.reg.param<number>('account.premium_month_eur'), yearEur: w.reg.param<number>('account.premium_year_eur'), trialDays: w.reg.param<number>('account.premium_trial_days'),
      premiumScope: `Programmazione di trattamenti e potature delle annate successive entro ${w.reg.param<number>('clock.premium_schedule_days')} giorni (OE-095); nessun bonus di produzione, prezzo, XP, capienza o cultivar (Master §17).` },
    sessions: await sessionsView(q, userId, currentTokenHash, now),
    inactivity: { ...inactivityStatus(w, last, now), noticesSent: u.last_active_at ? (await many<{ day: number; notified_at: Date }>(q, 'SELECT day, notified_at FROM acct_inactivity_notices WHERE user_id = $1 AND period_start = $2 ORDER BY day', [userId, u.last_active_at])).map((n) => ({ day: n.day, at: n.notified_at.toISOString() })) : [] },
    vacation: await vacationView(q, w, companyId, now) };
}
