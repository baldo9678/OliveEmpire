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
import { many, maybeOne, one, type Queryable } from '../../db';
import { loadWorldV3522, type WorldV3522 } from './context';
import { creditStatusView } from './credit';
import { blockedError } from './industry';

const H = 3_600_000; const DAY = 24 * H;
const money = (d: unknown) => toMoneyString(D(d as string));
/** Prodotti alimentari azzerati al rientro (Master §17): fresco, olio in ogni contenitore, olive da mensa e semilavorati. */
export const FOOD_PRODUCTS = ['FRESH_OLIVES', 'OIL', 'TABLE_OLIVES'] as const;

// ------------------------------------------------------------------------------------------------ attività valida
/** Accesso effettivo autenticato (al più una scrittura ogni 5 minuti sull'orologio del server). */
export async function touchUserActivity(q: Queryable, userId: string, at: Date) {
  await q.query(`UPDATE users SET last_active_at = $2 WHERE id = $1 AND (last_active_at IS NULL OR last_active_at < $2::timestamptz - interval '5 minutes')`, [userId, at]);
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
    noticeChannel: { active: false, reason: 'Canale degli avvisi (notifiche in app, email) da approvare: decisione M11 n. 7' },
    deletion: { active: false, reason: 'Eliminazione per inattività non attiva: regole contabili e verso le controparti da approvare (decisione M11 n. 5)' },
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
    g('CONTAINER_RETURNS', 'Nessuna restituzione di contenitori pendente', await c(`SELECT count(*)::int AS n FROM pkg_container_returns WHERE company_id = $1 AND status IN ('awaiting_empty','scheduled')`), 'Contenitori di terzi da restituire'),
  ];
}
/** Budget della vacanza su finestra mobile (`account.vacation_budget_*`): nessuna vacanza registrata finché l'attivazione resta bloccata. */
function vacationBudget(w: WorldV3522) {
  const budget = w.reg.param<number>('account.vacation_budget_rolling_days');
  return { maxDays: w.reg.param<number>('account.vacation_max_days'), budgetDays: budget, periodDays: w.reg.param<number>('account.vacation_budget_period_days'), usedDays: 0, remainingDays: budget };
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
const FREEZE_SCOPE = ['biologia', 'età', 'salute', 'riserve', 'crescita', 'lavori agricoli', 'irrigazione', 'produzione', 'usura', 'ammortamenti', 'rate', 'interessi', 'fornitori', 'imposte', 'salari', 'affitti', 'R&D', 'campagne', 'vendite', 'XP', 'liquidità'];
export const VACATION_PENDING = { code: 'VACATION_FREEZE_PENDING', reason: 'Attivazione non disponibile: meccanismo di congelamento per azienda, scadenze ammissibili, chiusure d’annata durante la vacanza, riallineamento fenologico e conteggio del budget da approvare (decisioni M11 n. 2 e n. 4; proposte M11-S01)' };
export async function vacationView(q: Queryable, w: WorldV3522, companyId: string, now: Date) {
  const guards = await vacationGuards(q, w, companyId, now);
  const listings = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM mkt_listings WHERE company_id = $1 AND status = 'active'`, [companyId])).n;
  const nonContractual = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM ind_warehouse_reservations WHERE company_id = $1 AND state = 'active'`, [companyId])).n;
  const seat = await maybeOne<{ board_seat: boolean }>(q, `SELECT board_seat FROM cons_members WHERE company_id = $1 AND status = 'active'`, [companyId]);
  const blocks = guards.filter((g) => !g.ok).map((g) => ({ code: g.code, reason: `${g.label}: ${g.detail ?? ''} (${g.count})` }));
  return { status: 'inactive' as const, budget: vacationBudget(w), guards, eligible: blocks.length === 0,
    activation: { allowed: false, blocks: [...blocks, VACATION_PENDING] },
    automaticActions: { ordinaryListingsToWithdraw: listings, nonContractualReservationsToRelease: nonContractual },
    freeze: { scope: FREEZE_SCOPE, rules: ['Non produce né spende; debiti non cancellati; timer propri e scadenze ammissibili posticipati della durata effettiva.', 'Il server e le altre aziende continuano; nessun diritto retroattivo a raccolti, premi o opportunità.', 'Rientro anticipato consentito, ripresa automatica alla scadenza.'] },
    councillor: seat?.board_seat ? 'Sei consigliere: la vacanza non sospende il conteggio delle 168 h di inattività (proposta M11-S01, nessuna eccezione).' : null,
    returnPreview: await vacationReturnPreview(q, companyId) };
}
/** Attivazione (comando): guardie verificate lato server, poi blocco esplicito finché il congelamento non è approvato. */
export async function activateVacation(pool: pg.Pool, i: { worldId: string; companyId: string; days: number; now: Date }) {
  const w = await loadWorldV3522(pool, i.worldId);
  const max = w.reg.param<number>('account.vacation_max_days');
  if (!Number.isInteger(i.days) || i.days < 1 || i.days > max) throw new DomainError('VALIDATION_ERROR', `Durata da 1 a ${max} giorni`);
  const blocks = (await vacationGuards(pool, w, i.companyId, i.now)).filter((g) => !g.ok);
  if (blocks.length) throw blockedError(blocks[0]!.code, blocks.map((b) => `${b.label} (${b.count})`).join('; '));
  throw blockedError(VACATION_PENDING.code, VACATION_PENDING.reason);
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
  const sub = await maybeOne<{ plan: string; valid_until: Date | null }>(q, `SELECT plan::text, valid_until FROM subscriptions WHERE user_id = $1 AND valid_from <= $2 AND (valid_until IS NULL OR valid_until > $2) ORDER BY valid_from DESC LIMIT 1`, [userId, now]);
  return { asOf: now.toISOString(),
    user: { displayName: u.display_name, email: u.email, timezone: u.timezone, status: u.status, createdAt: u.created_at.toISOString(), lastAccessAt: u.last_active_at?.toISOString() ?? null },
    company: { name: co.name, status: co.status, createdAt: co.created_at.toISOString(), sites: sites.map((s) => ({ district: s.district, hq: s.is_hq, status: s.status, tenure: s.tenure })) },
    plan: { current: sub?.plan === 'premium' ? 'premium' : 'base', premium: { purchasable: false, reason: 'Nessun sistema di pagamento: Premium non acquistabile (decisione M11 n. 6). Nessun vantaggio economico in ogni caso.' },
      monthEur: w.reg.param<number>('account.premium_month_eur'), yearEur: w.reg.param<number>('account.premium_year_eur'), trialDays: w.reg.param<number>('account.premium_trial_days'),
      premiumScope: 'Pianificazione avanzata su orizzonte configurato e strumenti di analisi; nessun bonus di produzione, prezzo, XP, capienza o cultivar (Master §17).' },
    sessions: await sessionsView(q, userId, currentTokenHash, now),
    inactivity: inactivityStatus(w, last, now),
    vacation: await vacationView(q, w, companyId, now) };
}
