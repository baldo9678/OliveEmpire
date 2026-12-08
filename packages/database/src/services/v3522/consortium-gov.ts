/**
 * M10-S02 — Governo del consorzio, donazioni al fondo, licenze e specialisti (Master §12, Balance 3.5.22.12).
 *
 * Consiglio (P0-24 approvato 2026-12-08)
 * - Mandato a durata indeterminata. Decadenza del consigliere senza attività autenticata (richieste API di un utente
 *   dell'azienda) per `board_inactivity_h` = 168 h reali: evento offline per seggio, ripianificato sull'ultima attività.
 * - Attività valida (3.5.22.13, `consortium.board_inactivity_activity`): soltanto l'accesso effettivo autenticato di un
 *   utente dell'azienda (login, apertura o navigazione esplicita dell'applicazione, comandi dell'utente). Non contano
 *   eventi dello scheduler, elaborazioni automatiche, refresh dei token, polling in background né attività economiche
 *   automatiche (registrazione in `account.ts`, mai dalle letture GET).
 * - Seggio vacante (uscita a consiglio completo o decadenza) coperto solo da votazione straordinaria entro
 *   `succession_vote_h` = 48 h; mai per anzianità. Regole approvate (DEC-203, 3.5.22.13): candidature 24 h, voto 24 h,
 *   un voto segreto e immutabile per azienda, quorum 50%, maggioranza relativa, parità per anzianità di adesione e poi
 *   ordine di candidatura. Il voto è segreto anche nel database: registro dei votanti e conteggio per candidato separati.
 * - Un cambio di consiglio non tocca offerte, garanzie, commesse o conferimenti: sono del consorzio e dei soci.
 *
 * Donazioni (OE-093): irreversibili, dalla sola liquidità propria libera (mai fido né risorse prenotate), costo del
 * socio su 5850 con causale separata, XP consortili `xp_per_donation_eur` senza tetto, nessun XP aziendale né prelievo.
 *
 * Licenze e specialisti (OE-036): consultazione di slot, moltiplicatori, basi e durate dal registro; aste non attive
 * (decisione M10 n. 7 non approvata; le licenze dipendono anche dal prezzo NPC, P0-12).
 */
import pg from 'pg';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { consortiumLeague, consortiumLevel, councillorInactive, eventSpec, successionRules, tallySuccession, type SuccessionRules } from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522, type WorldV3522 } from './context';
import { blockedError } from './industry';

const H = 3_600_000;
const money = (d: unknown) => toMoneyString(D(d as string));
const has = (w: WorldV3522, key: string) => { if (w.reg.isPending(key)) return false; try { w.reg.param<unknown>(key); return true; } catch { return false; } };
/** Snapshot ≥ 3.5.22.12: scadenze approvate. */
export const deadlineRulesActive = (w: WorldV3522) => has(w, 'consortium.contract_deadline_rules.pack_h');
/** Snapshot ≥ 3.5.22.12: decadenza per inattività attiva. */
export const governanceActive = (w: WorldV3522) => has(w, 'consortium.board_inactivity_h');

async function log(tx: Tx, consortiumId: string, at: Date, kind: string, companyId: string | null, detail: Record<string, unknown> = {}) {
  await tx.query('INSERT INTO cons_log(consortium_id, at, kind, company_id, detail) VALUES ($1,$2,$3,$4,$5)', [consortiumId, at, kind, companyId, JSON.stringify(detail)]);
}

// ------------------------------------------------------------------------------------------------ attività e decadenza
export async function companyLastActivity(q: Queryable, companyId: string): Promise<Date | null> {
  return (await one<{ at: Date | null }>(q, `SELECT max(u.last_active_at) AS at FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = $1`, [companyId])).at;
}
export async function scheduleInactivityCheck(tx: Tx, w: WorldV3522, memberId: string, from: Date) {
  if (!governanceActive(w)) return;
  const at = new Date(from.getTime() + w.reg.param<number>('consortium.board_inactivity_h') * H);
  await scheduleEvent(tx, { worldId: w.id, type: 'CONS_BOARD_INACTIVITY', ...eventSpec('CONS_BOARD_INACTIVITY'), executeAt: at, payload: { memberId }, idempotencyKey: `cons-inact:${memberId}:${at.toISOString()}` });
}
/** Evento: decadenza se l'ultima attività (o l'inizio del seggio) dista almeno 168 h; altrimenti nuovo controllo. Idempotente. */
export async function councillorActivityCheck(tx: Tx, memberId: string, at: Date) {
  const m = await maybeOne<{ id: string; consortium_id: string; company_id: string; status: string; board_seat: boolean; board_since: Date | null; world_id: string }>(tx,
    'SELECT id, consortium_id, company_id, status, board_seat, board_since, world_id FROM cons_members WHERE id = $1 FOR UPDATE', [memberId]);
  if (!m || m.status !== 'active' || !m.board_seat || !m.board_since) return null;
  const w = await loadWorldV3522(tx, m.world_id);
  if (!governanceActive(w)) return null;
  const act = await companyLastActivity(tx, m.company_id);
  const last = act && act.getTime() > m.board_since.getTime() ? act : m.board_since;
  if (!councillorInactive(w.reg, last, at)) { await scheduleInactivityCheck(tx, w, m.id, last); return 'active'; }
  await tx.query('SELECT 1 FROM cons_consortia WHERE id = $1 FOR UPDATE', [m.consortium_id]);
  await tx.query('UPDATE cons_members SET board_seat = false, board_since = NULL WHERE id = $1', [m.id]);
  await log(tx, m.consortium_id, at, 'board_inactivity', m.company_id, { lastActivity: last.toISOString(), inactivityH: w.reg.param<number>('consortium.board_inactivity_h') });
  await registerVacancy(tx, w, m.consortium_id, m.company_id, 'inactivity', at);
  return 'vacated';
}

// ------------------------------------------------------------------------------------------------ seggi vacanti e votazioni
export async function registerVacancy(tx: Tx, w: WorldV3522, consortiumId: string, companyId: string, reason: 'exit' | 'inactivity', at: Date) {
  const ev = `cons-vacancy:${consortiumId}:${companyId}:${reason}:${at.toISOString()}`;
  const v = await maybeOne<{ id: string }>(tx, `INSERT INTO cons_vacancies(consortium_id, vacated_company_id, reason, at, event_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (event_id) DO NOTHING RETURNING id`, [consortiumId, companyId, reason, at, ev]);
  if (!v) return null;
  await log(tx, consortiumId, at, 'board_vacancy', companyId, { reason });
  const rules = successionRules(w.reg);
  if (!rules) { await log(tx, consortiumId, at, 'vote_not_available', null, { reason: 'Regole della votazione straordinaria da approvare (consortium.succession_vote_rules): seggio vacante' }); return v.id; }
  await openElection(tx, w, v.id, at, rules);
  return v.id;
}
/**
 * Apertura della votazione straordinaria di un seggio vacante con le regole date (in produzione quelle del registro;
 * nei test le regole proposte passate esplicitamente). Elettorato = membri attivi all'apertura.
 */
export async function openElection(tx: Tx, w: WorldV3522, vacancyId: string, at: Date, rules: SuccessionRules) {
  const v = await one<{ id: string; consortium_id: string; status: string }>(tx, 'SELECT id, consortium_id, status FROM cons_vacancies WHERE id = $1 FOR UPDATE', [vacancyId]);
  if (v.status !== 'open') throw blockedError('VACANCY_FILLED', 'Seggio già coperto');
  if (await maybeOne(tx, `SELECT 1 FROM cons_elections WHERE vacancy_id = $1 AND status = 'open'`, [vacancyId])) throw blockedError('ELECTION_OPEN', 'Votazione già aperta per questo seggio');
  const voteH = w.reg.param<number>('consortium.succession_vote_h');
  if (rules.candidacy_h <= 0 || rules.voting_h <= 0 || rules.candidacy_h + rules.voting_h !== voteH) throw new DomainError('VALIDATION_ERROR', 'Candidature e voto devono coprire esattamente la durata della votazione');
  const voters = await many<{ company_id: string }>(tx, `SELECT company_id FROM cons_members WHERE consortium_id = $1 AND status = 'active' ORDER BY company_id`, [v.consortium_id]);
  const e = await one<{ id: string }>(tx, `INSERT INTO cons_elections(consortium_id, vacancy_id, rules, electorate, opened_at, candidacy_until, closes_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [v.consortium_id, vacancyId, JSON.stringify(rules), voters.length, at, new Date(at.getTime() + rules.candidacy_h * H), new Date(at.getTime() + voteH * H)]);
  for (const x of voters) await tx.query('INSERT INTO cons_electorate(election_id, company_id) VALUES ($1,$2)', [e.id, x.company_id]);
  await scheduleEvent(tx, { worldId: w.id, type: 'CONS_ELECTION_CLOSE', ...eventSpec('CONS_ELECTION_CLOSE'), executeAt: new Date(at.getTime() + voteH * H), payload: { electionId: e.id }, idempotencyKey: `cons-election:${e.id}` });
  await log(tx, v.consortium_id, at, 'election_opened', null, { electionId: e.id, electorate: voters.length, closesAt: new Date(at.getTime() + voteH * H).toISOString() });
  return e.id;
}
interface Election { id: string; consortium_id: string; vacancy_id: string; rules: SuccessionRules; electorate: number; opened_at: Date; candidacy_until: Date; closes_at: Date; status: string }
const ECOLS = 'id, consortium_id, vacancy_id, rules, electorate, opened_at, candidacy_until, closes_at, status';
/** Candidatura: membro attivo nell'elettorato, non consigliere, entro la finestra di candidatura. */
export async function standCandidate(pool: pg.Pool, i: { companyId: string; electionId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const e = await maybeOne<Election>(tx, `SELECT ${ECOLS} FROM cons_elections WHERE id = $1 FOR UPDATE`, [i.electionId]);
    if (!e) throw new DomainError('NOT_FOUND', 'Votazione inesistente');
    if (await maybeOne(tx, 'SELECT 1 FROM cons_candidates WHERE election_id = $1 AND company_id = $2', [e.id, i.companyId])) return { created: false };
    if (e.status !== 'open' || i.now.getTime() >= e.candidacy_until.getTime()) throw blockedError('CANDIDACY_CLOSED', 'Finestra di candidatura chiusa');
    const m = await maybeOne<{ board_seat: boolean }>(tx, `SELECT m.board_seat FROM cons_members m JOIN cons_electorate x ON x.company_id = m.company_id AND x.election_id = $2 WHERE m.consortium_id = $1 AND m.company_id = $3 AND m.status = 'active'`, [e.consortium_id, e.id, i.companyId]);
    if (!m) throw blockedError('NOT_ELIGIBLE', 'Candidabili solo i membri attivi dell’elettorato');
    if (m.board_seat) throw blockedError('ALREADY_COUNCILLOR', 'Un consigliere in carica non si candida');
    await tx.query('INSERT INTO cons_candidates(election_id, company_id, at) VALUES ($1,$2,$3)', [e.id, i.companyId, i.now]);
    await log(tx, e.consortium_id, i.now, 'candidacy', i.companyId, { electionId: e.id });
    return { created: true };
  });
}
/**
 * Voto unico, segreto e non modificabile per elettore, dopo la chiusura delle candidature e prima della chiusura del voto.
 * Il registro dei votanti (unicità) e il conteggio per candidato sono separati: nessuna riga lega l'elettore alla scelta.
 * Lock condiviso sulla votazione: lo spoglio (lock esclusivo) non può interlacciarsi con un voto in corso.
 */
export async function castBallot(pool: pg.Pool, i: { companyId: string; electionId: string; candidateCompanyId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const e = await maybeOne<Election>(tx, `SELECT ${ECOLS} FROM cons_elections WHERE id = $1 FOR SHARE`, [i.electionId]);
    if (!e) throw new DomainError('NOT_FOUND', 'Votazione inesistente');
    if (await maybeOne(tx, 'SELECT 1 FROM cons_ballots WHERE election_id = $1 AND voter_company_id = $2', [e.id, i.companyId])) throw blockedError('ALREADY_VOTED', 'Voto già espresso: segreto e non modificabile');
    if (e.status !== 'open' || i.now.getTime() >= e.closes_at.getTime()) throw blockedError('VOTE_CLOSED', 'Votazione chiusa');
    if (i.now.getTime() < e.candidacy_until.getTime()) throw blockedError('CANDIDACY_OPEN', 'Il voto si apre alla chiusura delle candidature');
    if (!(await maybeOne(tx, `SELECT 1 FROM cons_electorate x JOIN cons_members m ON m.company_id = x.company_id AND m.consortium_id = $3 AND m.status = 'active' WHERE x.election_id = $1 AND x.company_id = $2`, [e.id, i.companyId, e.consortium_id])))
      throw blockedError('NOT_ELECTOR', 'Vota solo chi era membro attivo all’apertura e lo è ancora');
    if (!(await maybeOne(tx, 'SELECT 1 FROM cons_candidates WHERE election_id = $1 AND company_id = $2', [e.id, i.candidateCompanyId]))) throw blockedError('NOT_CANDIDATE', 'Candidato inesistente');
    const r = await tx.query(`INSERT INTO cons_ballots(election_id, voter_company_id, at) VALUES ($1,$2,date_trunc('minute', $3::timestamptz)) ON CONFLICT DO NOTHING`, [e.id, i.companyId, i.now]);
    if (r.rowCount === 0) throw blockedError('ALREADY_VOTED', 'Voto già espresso: segreto e non modificabile');
    await tx.query(`INSERT INTO cons_ballot_tally(election_id, candidate_company_id, votes) VALUES ($1,$2,1) ON CONFLICT (election_id, candidate_company_id) DO UPDATE SET votes = cons_ballot_tally.votes + 1`, [e.id, i.candidateCompanyId]);
    await log(tx, e.consortium_id, i.now, 'ballot', i.companyId, { electionId: e.id }); // il log registra la partecipazione, mai il candidato
    return { created: true };
  });
}
/** Chiusura (evento, idempotente): spoglio con le regole fissate all'apertura; mandato dalla chiusura. */
export async function closeElection(tx: Tx, electionId: string, at: Date) {
  const e = await maybeOne<Election>(tx, `SELECT ${ECOLS} FROM cons_elections WHERE id = $1 FOR UPDATE`, [electionId]);
  if (!e || e.status !== 'open' || at.getTime() < e.closes_at.getTime()) return null;
  await tx.query('SELECT 1 FROM cons_consortia WHERE id = $1 FOR UPDATE', [e.consortium_id]);
  // candidati ancora ammissibili alla chiusura (membri attivi non consiglieri: un eletto altrove non occupa due seggi)
  const cands = await many<{ company_id: string; at: Date; admitted_at: Date }>(tx, `SELECT c.company_id, c.at, m.admitted_at FROM cons_candidates c JOIN cons_members m ON m.company_id = c.company_id AND m.consortium_id = $2 AND m.status = 'active' AND NOT m.board_seat
    WHERE c.election_id = $1 ORDER BY c.at, c.company_id`, [e.id, e.consortium_id]);
  const voters = (await one<{ n: number }>(tx, 'SELECT count(*)::int AS n FROM cons_ballots WHERE election_id = $1', [e.id])).n;
  const votes = Object.fromEntries((await many<{ c: string; v: number }>(tx, 'SELECT candidate_company_id AS c, votes AS v FROM cons_ballot_tally WHERE election_id = $1', [e.id])).map((x) => [x.c, x.v]));
  const t = tallySuccession(e.rules, { electorate: e.electorate, voters, candidates: cands.map((c) => ({ companyId: c.company_id, at: c.at, admittedAt: c.admitted_at })), votes });
  await tx.query('UPDATE cons_elections SET status = $2, winner_company_id = $3, closed_at = $4 WHERE id = $1', [e.id, t.outcome, t.winner, at]);
  if (t.winner) {
    const m = await one<{ id: string; world_id: string }>(tx, `SELECT id, world_id FROM cons_members WHERE consortium_id = $1 AND company_id = $2 AND status = 'active' FOR UPDATE`, [e.consortium_id, t.winner]);
    await tx.query('UPDATE cons_members SET board_seat = true, board_since = $2 WHERE id = $1', [m.id, at]);
    await tx.query(`UPDATE cons_vacancies SET status = 'filled' WHERE id = $1`, [e.vacancy_id]);
    await scheduleInactivityCheck(tx, await loadWorldV3522(tx, m.world_id), m.id, at);
  }
  await log(tx, e.consortium_id, at, 'election_closed', t.winner, { electionId: e.id, outcome: t.outcome, voters: t.voters, quorum: t.quorum, tie: 'tie' in t ? t.tie : false, tieBreak: 'tieBreak' in t ? t.tieBreak : null });
  return t.outcome;
}
/** Nuova votazione su un seggio rimasto vacante (dopo un esito senza eletto), su richiesta di un membro attivo. */
export async function requestElection(pool: pg.Pool, i: { worldId: string; companyId: string; vacancyId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const rules = successionRules(w.reg);
    if (!rules) throw blockedError('VOTE_RULES_PENDING', 'Regole della votazione straordinaria da approvare (consortium.succession_vote_rules): votazione non attivabile');
    const v = await maybeOne<{ consortium_id: string }>(tx, `SELECT consortium_id FROM cons_vacancies WHERE id = $1 AND status = 'open'`, [i.vacancyId]);
    if (!v) throw new DomainError('NOT_FOUND', 'Seggio vacante inesistente');
    if (!(await maybeOne(tx, `SELECT 1 FROM cons_members WHERE consortium_id = $1 AND company_id = $2 AND status = 'active'`, [v.consortium_id, i.companyId]))) throw blockedError('NOT_MEMBER', 'Solo i membri attivi');
    return { electionId: await openElection(tx, w, i.vacancyId, i.now, rules) };
  });
}
export async function governanceView(q: Queryable, w: WorldV3522, consortiumId: string, companyId: string, now: Date) {
  const rules = successionRules(w.reg);
  const vac = await many<{ id: string; reason: string; at: Date; company: string | null }>(q, `SELECT v.id, v.reason, v.at, co.name AS company FROM cons_vacancies v LEFT JOIN companies co ON co.id = v.vacated_company_id WHERE v.consortium_id = $1 AND v.status = 'open' ORDER BY v.at`, [consortiumId]);
  const els = await many<Election & { winner: string | null }>(q, `SELECT ${ECOLS.split(', ').map((c) => `e.${c}`).join(', ')}, co.name AS winner FROM cons_elections e LEFT JOIN companies co ON co.id = e.winner_company_id WHERE e.consortium_id = $1 ORDER BY e.opened_at DESC LIMIT 10`, [consortiumId]);
  const out = [];
  for (const e of els) {
    const cands = await many<{ company_id: string; name: string; at: Date }>(q, 'SELECT c.company_id, co.name, c.at FROM cons_candidates c JOIN companies co ON co.id = c.company_id WHERE c.election_id = $1 ORDER BY c.at', [e.id]);
    const voted = await maybeOne(q, 'SELECT 1 FROM cons_ballots WHERE election_id = $1 AND voter_company_id = $2', [e.id, companyId]);
    const elector = await maybeOne(q, 'SELECT 1 FROM cons_electorate WHERE election_id = $1 AND company_id = $2', [e.id, companyId]);
    const ballots = (await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM cons_ballots WHERE election_id = $1', [e.id])).n;
    out.push({ id: e.id, status: e.status, openedAt: e.opened_at.toISOString(), candidacyUntil: e.candidacy_until.toISOString(), closesAt: e.closes_at.toISOString(), electorate: e.electorate, ballots,
      candidates: cands.map((c) => ({ companyId: c.company_id, name: c.name, at: c.at.toISOString(), me: c.company_id === companyId })), winner: e.winner, iVoted: !!voted, iAmElector: !!elector,
      phase: e.status !== 'open' ? 'closed' : now < e.candidacy_until ? 'candidacy' : now < e.closes_at ? 'voting' : 'closing' });
  }
  const seats = await many<{ company_id: string; name: string; board_since: Date | null }>(q, `SELECT m.company_id, co.name, m.board_since FROM cons_members m JOIN companies co ON co.id = m.company_id WHERE m.consortium_id = $1 AND m.status = 'active' AND m.board_seat ORDER BY m.board_since, m.company_id`, [consortiumId]);
  const inactH = governanceActive(w) ? w.reg.param<number>('consortium.board_inactivity_h') : null;
  const councillors = [];
  for (const s of seats) {
    const act = await companyLastActivity(q, s.company_id);
    const last = act && s.board_since && act > s.board_since ? act : s.board_since;
    councillors.push({ companyId: s.company_id, name: s.name, since: s.board_since?.toISOString() ?? null, lastActivity: last?.toISOString() ?? null,
      decayAt: inactH && last ? new Date(last.getTime() + inactH * H).toISOString() : null });
  }
  return { mandate: governanceActive(w) ? 'Durata indeterminata' : null, inactivityH: inactH, voteH: has(w, 'consortium.succession_vote_h') ? w.reg.param<number>('consortium.succession_vote_h') : null,
    voteRulesActive: !!rules, voteRulesReason: rules ? null : 'Regole della votazione straordinaria (elettorato, candidature, quorum, maggioranza, parità) da approvare: votazione non attivabile, seggio vacante',
    councillors, vacancies: vac.map((v) => ({ id: v.id, reason: v.reason, at: v.at.toISOString(), company: v.company })), elections: out };
}

// ------------------------------------------------------------------------------------------------ donazioni (OE-093)
export async function donationQuote(q: Queryable, worldId: string, companyId: string, amountEur: string | null) {
  const w = await loadWorldV3522(q, worldId);
  const m = await maybeOne<{ consortium_id: string; status: string }>(q, `SELECT consortium_id, status FROM cons_members WHERE company_id = $1 AND status IN ('pending','active')`, [companyId]);
  const blocks: Array<{ code: string; reason: string }> = [];
  if (!m || m.status !== 'active') blocks.push({ code: 'NOT_MEMBER', reason: 'Donazioni solo dei membri attivi' });
  const free = D((await one<{ v: string }>(q, `SELECT (coalesce((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'),0) - coalesce((SELECT sum(amount) FROM cash_reservations WHERE company_id = $1 AND state = 'active'),0))::text AS v`, [companyId])).v);
  const amt = amountEur === null ? null : D(amountEur);
  if (amt && (!amt.gt(0) || amt.decimalPlaces() > 2)) blocks.push({ code: 'AMOUNT', reason: 'Importo positivo, al centesimo' });
  if (amt && amt.gt(free)) blocks.push({ code: 'INSUFFICIENT_FUNDS', reason: `Liquidità propria libera insufficiente (${money(free)} €; fido e somme prenotate non utilizzabili)` });
  const c = m ? await one<{ xp: string; level: number }>(q, 'SELECT xp::text, level FROM cons_consortia WHERE id = $1', [m.consortium_id]) : null;
  const f = m ? await one<{ cash: string; locked: string }>(q, 'SELECT cash_eur::text AS cash, locked_eur::text AS locked FROM cons_fund WHERE consortium_id = $1', [m.consortium_id]) : null;
  const xpRate = w.reg.param<number>('consortium.xp_per_donation_eur');
  const xpGain = amt && amt.gt(0) ? amt.times(xpRate).toNumber() : 0;
  const xpAfter = c ? Number(c.xp) + xpGain : null;
  const levelAfter = c ? Math.max(c.level, consortiumLevel(w.reg, xpAfter!)) : null;
  const th = w.reg.param<number[]>('consortium.xp_threshold');
  return { ok: blocks.length === 0 && !!amt, blocks, freeCashEur: money(free), amountEur: amt ? money(amt) : null, xpPerEur: xpRate, xpGain,
    fund: f ? { cashEur: money(f.cash), lockedEur: money(f.locked), freeEur: money(D(f.cash).minus(f.locked)), cashAfterEur: money(D(f.cash).plus(amt ?? 0)), freeAfterEur: money(D(f.cash).minus(f.locked).plus(amt ?? 0)) } : null,
    xp: c ? { before: Number(c.xp), after: xpAfter, levelBefore: c.level, levelAfter, nextThreshold: levelAfter! < th.length ? th[levelAfter!] : null, leagueAfter: consortiumLeague(w.reg, levelAfter!).name } : null,
    notes: 'Donazione irreversibile: nessun prelievo, nessuna restituzione all’uscita, nessun XP aziendale. Registrata come costo con causale separata.' };
}
export async function donate(pool: pg.Pool, i: { worldId: string; companyId: string; amountEur: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const ev = `cons-donation:${i.companyId}:${i.idempotencyKey}`;
    const prev = await maybeOne<{ consortium_id: string; amount_eur: string }>(tx, 'SELECT consortium_id, amount_eur::text FROM cons_fund_moves WHERE event_id = $1', [ev]);
    if (prev) { if (!D(prev.amount_eur).eq(i.amountEur)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false }; }
    await lockOwnCash(tx, i.companyId);
    const m = await maybeOne<{ consortium_id: string }>(tx, `SELECT consortium_id FROM cons_members WHERE company_id = $1 AND status = 'active'`, [i.companyId]);
    if (m) await tx.query('SELECT 1 FROM cons_consortia WHERE id = $1 FOR UPDATE', [m.consortium_id]);
    const qt = await donationQuote(tx, i.worldId, i.companyId, i.amountEur);
    if (!qt.ok) throw blockedError(qt.blocks[0]?.code ?? 'AMOUNT', qt.blocks.map((b) => b.reason).join('; ') || 'Importo mancante');
    const amt = D(qt.amountEur!);
    await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'donation', effectiveAt: i.now, description: 'Donazione al fondo consortile (irreversibile, causale separata)',
      lines: [{ accountCode: '5850', debit: money(amt) }, { accountCode: '1000', credit: money(amt) }] });
    const f = await one<{ cash: string; locked: string }>(tx, 'SELECT cash_eur::text AS cash, locked_eur::text AS locked FROM cons_fund WHERE consortium_id = $1 FOR UPDATE', [m!.consortium_id]);
    const cash = D(f.cash).plus(amt);
    await tx.query('UPDATE cons_fund SET cash_eur = $2 WHERE consortium_id = $1', [m!.consortium_id, money(cash)]);
    await tx.query(`INSERT INTO cons_fund_moves(consortium_id, kind, company_id, amount_eur, cash_after, locked_after, ref, event_id, at) VALUES ($1,'donation',$2,$3,$4,$5,NULL,$6,$7)`,
      [m!.consortium_id, i.companyId, money(amt), money(cash), money(f.locked), ev, i.now]);
    await tx.query('UPDATE cons_consortia SET xp = xp + $2, level = $3, version = version + 1 WHERE id = $1', [m!.consortium_id, qt.xpGain.toFixed(6), qt.xp!.levelAfter]);
    await log(tx, m!.consortium_id, i.now, 'donation', i.companyId, { amountEur: money(amt), xp: qt.xpGain, levelAfter: qt.xp!.levelAfter });
    return { created: true, amountEur: money(amt), xpGain: qt.xpGain, levelAfter: qt.xp!.levelAfter };
  });
}

// ------------------------------------------------------------------------------------------------ licenze e specialisti (OE-036)
export async function licensesView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId);
  const m = await maybeOne<{ consortium_id: string }>(q, `SELECT consortium_id FROM cons_members WHERE company_id = $1 AND status = 'active'`, [companyId]);
  const c = m ? await one<{ level: number; name: string }>(q, 'SELECT level, name FROM cons_consortia WHERE id = $1', [m.consortium_id]) : null;
  const slots = w.reg.param<number[]>('consortium.slots'); const mult = w.reg.param<number[]>('consortium.bonus_multiplier');
  const lg = c ? consortiumLeague(w.reg, c.level) : null;
  const k = lg ? lg.league - 1 : null;
  return { consortium: c ? { name: c.name, level: c.level, league: lg!.name } : null,
    slots: c ? { license: slots[c.level - 1], specialist: slots[c.level - 1] } : null, multiplier: k === null ? null : mult[k],
    licenses: Object.entries(w.reg.param<Record<string, number>>('consortium.license_base_eur_net')).map(([code, base]) => ({ code, baseEurPerUnit: base, bonusEurPerUnit: k === null ? null : Number((base * mult[k]!).toFixed(6)) })),
    specialists: Object.entries(w.reg.param<Record<string, number>>('consortium.specialist_base')).map(([code, base]) => ({ code, baseFraction: base, bonusFraction: k === null ? null : Number((base * mult[k]!).toFixed(6)) })),
    durations: { licenseAuctionH: w.reg.param<number>('consortium.license_auction_h'), licenseDurationH: w.reg.param<number>('consortium.license_duration_h'), specialistAuctionH: w.reg.param<number>('consortium.specialist_auction_h'), specialistDurationH: w.reg.param<number>('consortium.specialist_duration_h') },
    startRange: k === null ? null : { license: w.reg.param<number[][]>('consortium.license_start_eur_range')[k], specialist: w.reg.param<number[][]>('consortium.specialist_start_eur_range')[k] },
    auctions: [], active: [],
    blocks: [
      { code: 'M10-D7', reason: 'Componente eleggibile di ciascun bonus, interazione con R&D e management e perimetro di sito e cultivar da approvare (decisione M10 n. 7): aste di licenze e specialisti non attive' },
      ...(w.reg.isPending('market.npc_offer_seed_required') ? [{ code: 'P0-12', reason: 'Le licenze aumentano il prezzo NPC dei prodotti compatibili: offerte NPC non calibrate (P0-12)' }] : []),
    ],
    rules: 'Fondo paga una tantum, nessuno stipendio; slot distinti per tipo, nessuna categoria duplicata; bonus = base × moltiplicatore di lega; niente bonus su P2P, retail a prezzo libero, commesse consortili o ordini già accettati; non sono certificazioni BIO/DOP.' };
}
