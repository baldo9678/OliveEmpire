/**
 * M09-S02 — Management (Master §15, Balance 3.5.22.11 `management`; decisione 5 approvata: un manager per ruolo nella
 * sola HQ, uffici locali senza C-Level; decisione 6: sconto CFO solo sui nuovi contratti con pavimento).
 *
 * Contratti: assunzione con bonus pagato alla firma (5300), stipendio per annata addebitato alla chiusura pro rata delle
 * ore in carica, durata e preavviso dal registro, uscita anticipata con indennità `earlyExitIndemnity`, scadenza senza
 * rinnovo automatico. Livello ≤ livello dell'ufficio HQ.
 * Alla chiusura d'annata (mondi 3.5.22.11): costo amministrativo di base A (fisso + sedi + paesi + fasce marginali sul
 * fatturato medio delle annate chiuse), diseconomia per ruolo `extra = A × peso_ruolo × inefficienza(metrica)` e
 * risparmio del manager `extra × mitigazione(livello)`, mai sul costo intero; stipendi. Tutto su 5300, cassa o debito
 * verso fornitori se la liquidità non basta (nessun saldo negativo).
 */
import pg from 'pg';
import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  MANAGER_ROLES, adminBaseCost, earlyExitIndemnity, inefficiencyRate, managerTerms, maxManagerLevel, seasonPosition, type ManagerRole,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { loadWorldV3522, type WorldV3522 } from './context';
import { closings } from './finance';
import { blockedError } from './industry';
import { openPayable, type PayableOrigin } from './supplier-credit';

export const ADMIN_ACCOUNT = '5300';
const H = 3_600_000;
const money = (d: Decimal | string) => toMoneyString(D(d));
/** Regole M09-S02 attive solo per i mondi registrati sulla 3.5.22.11 o successiva (snapshot immutabili). */
export function m09s02Active(w: WorldV3522): boolean { try { w.reg.param('research.center_new_h'); return true; } catch { return false; } }

/** Addebito d'esercizio: cassa se disponibile, altrimenti debito verso fornitori nel sottoregistro (nessun saldo negativo). */
export async function chargeCashOrPayable(tx: Tx, c: { worldId: string; companyId: string; origin: PayableOrigin; sourceRef: string; eventId: string; postingKey: string; at: Date; description: string; debitAccount: string; amount: Decimal }) {
  if (c.amount.lte(0)) return;
  const cash = await lockOwnCash(tx, c.companyId); const amt = money(c.amount);
  await postEntry(tx, { companyId: c.companyId, eventId: c.eventId, postingKey: c.postingKey, effectiveAt: c.at, description: c.description,
    lines: [{ accountCode: c.debitAccount, debit: amt }, { accountCode: cash.gte(c.amount) ? '1000' : '2000', credit: amt }] });
  if (!cash.gte(c.amount)) await openPayable(tx, { worldId: c.worldId, companyId: c.companyId, origin: c.origin, sourceRef: c.sourceRef, description: `${c.description} non pagato per liquidità insufficiente`, amount: amt, at: c.at });
}

interface Contract { id: string; role: ManagerRole; level: number; salary_eur: string; hiring_bonus_eur: string; contract_annate: number; notice_annate: number; hired_at: Date; hired_season_no: number; end_season_no: number; status: string; salary_paid_to: Date }
const CCOLS = 'id, role, level, salary_eur::text, hiring_bonus_eur::text, contract_annate, notice_annate, hired_at, hired_season_no, end_season_no, status, salary_paid_to';
export async function activeContracts(q: Queryable, companyId: string): Promise<Contract[]> {
  return many<Contract>(q, `SELECT ${CCOLS} FROM mgr_contracts WHERE company_id = $1 AND status IN ('active','notice') ORDER BY role`, [companyId]);
}
/** Livello del manager in carica per ruolo (null se vacante). */
export async function managerLevel(q: Queryable, companyId: string, role: ManagerRole): Promise<number | null> {
  return (await maybeOne<{ level: number }>(q, `SELECT level FROM mgr_contracts WHERE company_id = $1 AND role = $2 AND status IN ('active','notice')`, [companyId, role]))?.level ?? null;
}
/** Sconto CFO (punti percentuali) sui nuovi contratti; 0 senza CFO o su snapshot anteriori. */
export async function cfoDiscountPp(q: Queryable, w: WorldV3522, companyId: string): Promise<number> {
  if (!m09s02Active(w)) return 0;
  const L = await managerLevel(q, companyId, 'CFO');
  return L ? w.reg.param<number[]>('management.cfo_rate_discount_pp')[L - 1]! : 0;
}
/** Riduzione CEO della durata delle nuove ricerche (snapshot all'avvio). */
export async function ceoResearchReduction(q: Queryable, w: WorldV3522, companyId: string): Promise<number> {
  if (!m09s02Active(w)) return 0;
  const L = await managerLevel(q, companyId, 'CEO');
  return L ? w.reg.param<number[]>('management.ceo_rd_time')[L - 1]! : 0;
}
async function hq(q: Queryable, companyId: string) {
  return maybeOne<{ id: string; office_level: number; district_id: string }>(q, `SELECT id, office_level, district_id FROM ind_sites WHERE company_id = $1 AND is_hq AND status = 'active'`, [companyId]);
}

// ------------------------------------------------------------------------------------------------ metriche e costo d'annata
/** Metriche di scala per ruolo (DEC-176): CEO sedi attive; CFO flussi economici dell'ultima annata chiusa; COO capex produttivo; CMO clienti ponderati; CHRO non misurato. */
export async function managementMetrics(q: Queryable, w: WorldV3522, companyId: string) {
  const sites = (await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM ind_sites WHERE company_id = $1 AND status = 'active'`, [companyId])).n;
  const countries = await many<{ c: string }>(q, `SELECT DISTINCT split_part(district_id, '-', 1) AS c FROM (SELECT district_id FROM ind_sites WHERE company_id = $1 AND status = 'active' UNION SELECT district_id FROM agri_plots WHERE company_id = $1) x ORDER BY 1`, [companyId]);
  const cl = await closings(q, companyId);
  const sumOf = (b: Record<string, string>, pred: (k: string) => boolean) => Object.entries(b).filter(([k]) => pred(k)).reduce((a, [, v]) => a.plus(v), D(0));
  const rev = (b: Record<string, string>) => sumOf(b, (k) => ['4000', '4100', '4200'].includes(k));
  const flows = (b: Record<string, string>) => sumOf(b, (k) => ['4000', '4100', '4200', '5000', '5100', '5200', '5300', '5450', '5700', '5800'].includes(k));
  const per = cl.map((c, k) => ({ seasonNo: c.season_no, revenue: rev(c.balances).minus(k > 0 ? rev(cl[k - 1]!.balances) : D(0)), flows: flows(c.balances).minus(k > 0 ? flows(cl[k - 1]!.balances) : D(0)) }));
  const last = per.slice(-w.reg.param<number>('management.admin_rolling_annate'));
  const avgRevenue = last.length ? last.reduce((a, x) => a.plus(x.revenue), D(0)).div(last.length) : D(0);
  const capex = D((await one<{ v: string }>(q, `SELECT (coalesce((SELECT sum(capex_eur) FROM ind_assets WHERE company_id = $1 AND status <> 'retired'),0) + coalesce((SELECT sum(building_eur) FROM ind_sites WHERE company_id = $1 AND status = 'active' AND tenure = 'owned'),0))::text AS v`, [companyId])).v);
  const weights = w.reg.param<Record<string, number>>('management.client_weight');
  const clients = await many<{ t: string; n: number }>(q, `SELECT cu.customer_type AS t, count(*)::int AS n FROM com_crm_entries e JOIN com_customers cu ON cu.id = e.customer_id WHERE e.company_id = $1 AND e.stage = 'client' GROUP BY 1`, [companyId]);
  const weighted = clients.reduce((a, c) => a + (weights[c.t] ?? 0) * c.n, 0);
  return { sites, extraCountries: Math.max(0, countries.length - 1), countries: countries.map((c) => c.c), avgRevenue, annateUsed: last.length,
    metric: { CEO: sites, CFO: last.length ? Math.abs(per[per.length - 1]!.flows.toNumber()) : 0, COO: capex.toNumber(), CMO: weighted, CHRO: null as number | null } };
}
/** Costo d'annata (pure + dati): A, diseconomie per ruolo, risparmio dei manager in carica, ripartizione. */
export async function managementCost(q: Queryable, w: WorldV3522, companyId: string, levels: Partial<Record<ManagerRole, number>>) {
  const m = await managementMetrics(q, w, companyId);
  const a = adminBaseCost(w.reg, { averageRevenueEur: m.avgRevenue, sites: m.sites, extraCountries: m.extraCountries });
  const weights = w.reg.param<number[]>('management.admin_role_weights'); const mit = w.reg.param<number[]>('management.mitigation');
  const roles = MANAGER_ROLES.map((r, k) => {
    const metric = m.metric[r]; const rate = metric === null ? 0 : inefficiencyRate(w.reg, r, metric);
    const eligible = D(a.totalEur).times(weights[k]!); const extra = eligible.times(rate).toDecimalPlaces(2);
    const L = levels[r] ?? null; const saving = L ? extra.times(mit[L - 1]!).toDecimalPlaces(2) : D(0);
    return { role: r, metric, rate, eligibleEur: money(eligible.toDecimalPlaces(2)), extraEur: money(extra), managerLevel: L, mitigation: L ? mit[L - 1]! : 0, savingEur: money(saving), netEur: money(extra.minus(saving)),
      note: metric === null ? 'Costo del lavoro non misurato separatamente nel piano dei conti 3.5.22: inefficienza CHRO non calcolata (DEC-176)' : null };
  });
  const extra = roles.reduce((s, r) => s.plus(r.extraEur), D(0)); const saving = roles.reduce((s, r) => s.plus(r.savingEur), D(0));
  return { metrics: m, admin: a, roles, adminEur: a.totalEur, inefficiencyEur: money(extra), mitigationEur: money(saving), netEur: money(D(a.totalEur).plus(extra).minus(saving)) };
}

// ------------------------------------------------------------------------------------------------ comandi
export async function hireQuote(q: Queryable, worldId: string, companyId: string, role: ManagerRole, level: number) {
  const w = await loadWorldV3522(q, worldId);
  if (!MANAGER_ROLES.includes(role)) throw new DomainError('VALIDATION_ERROR', 'Ruolo inesistente');
  if (!Number.isInteger(level) || level < 1 || level > 6) throw new DomainError('VALIDATION_ERROR', 'Livello da 1 a 6');
  const h = await hq(q, companyId); const max = maxManagerLevel(w.reg, h?.office_level ?? null);
  const terms = managerTerms(w.reg, role, level);
  const blocks: Array<{ code: string; reason: string }> = [];
  if (!m09s02Active(w)) blocks.push({ code: 'SNAPSHOT', reason: 'Mondo su snapshot anteriore alla 3.5.22.11: assunzioni non attive' });
  if (!h) blocks.push({ code: 'NO_HQ', reason: 'Serve la sede HQ: i manager lavorano solo nella HQ (uffici locali senza C-Level)' });
  else if (level > max) blocks.push({ code: 'HQ_LEVEL', reason: `L’ufficio HQ di livello ${h.office_level} ammette manager fino al livello ${max}` });
  if (await managerLevel(q, companyId, role)) blocks.push({ code: 'ROLE_FILLED', reason: `${role} già in carica: un solo manager per ruolo` });
  const cash = D((await one<{ f: string }>(q, `SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [companyId])).f);
  if (cash.lt(terms.hiringBonusEur)) blocks.push({ code: 'INSUFFICIENT_FUNDS', reason: `Liquidità disponibile ${money(cash)} € inferiore al bonus d’assunzione ${terms.hiringBonusEur} €` });
  const levels = Object.fromEntries((await activeContracts(q, companyId)).map((c) => [c.role, c.level])) as Partial<Record<ManagerRole, number>>;
  const before = await managementCost(q, w, companyId, levels); const after = await managementCost(q, w, companyId, { ...levels, [role]: level });
  const savingDelta = D(before.netEur).minus(after.netEur);
  return { role, level, terms, hq: h ? { siteId: h.id, officeLevel: h.office_level, maxManagerLevel: max } : null, ok: blocks.length === 0, blocks,
    economics: { annualSalaryEur: terms.salaryEur, hiringBonusEur: terms.hiringBonusEur, inefficiencySavingEur: money(savingDelta), netAnnualEur: money(savingDelta.minus(terms.salaryEur)),
      note: 'Risparmio sulla sola diseconomia del ruolo (mitigazione × extra), non sul costo intero; benefici specifici (es. sconto CFO sui nuovi finanziamenti, riduzione CEO della durata delle nuove ricerche) a parte; nessun effetto sui contratti già conclusi.' } };
}
export async function hireManager(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; role: ManagerRole; level: number; idempotencyKey: string; now: Date; expectedBonusEur?: string }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    const prev = await maybeOne<{ id: string; role: string }>(tx, 'SELECT id, role FROM mgr_contracts WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.role !== i.role) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, contractId: prev.id }; }
    const qt = await hireQuote(tx, i.worldId, i.companyId, i.role, i.level);
    if (!qt.ok) throw blockedError(qt.blocks[0]!.code, qt.blocks.map((b) => b.reason).join('; '));
    if (i.expectedBonusEur && i.expectedBonusEur !== qt.terms.hiringBonusEur) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const w = await loadWorldV3522(tx, i.worldId); const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const c = await one<{ id: string }>(tx, `INSERT INTO mgr_contracts(world_id, company_id, role, level, hq_site_id, salary_eur, hiring_bonus_eur, contract_annate, notice_annate, hired_at, hired_season_no, end_season_no, salary_paid_to, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$10,$13) RETURNING id`,
      [i.worldId, i.companyId, i.role, i.level, qt.hq!.siteId, qt.terms.salaryEur, qt.terms.hiringBonusEur, qt.terms.contractAnnate, qt.terms.noticeAnnate, i.now, season, season + qt.terms.contractAnnate - 1, i.idempotencyKey]);
    await postEntry(tx, { companyId: i.companyId, eventId: `mgr-hire:${c.id}`, postingKey: 'hiring_bonus', effectiveAt: i.now, description: `Bonus d’assunzione ${i.role} livello ${i.level}`,
      lines: [{ accountCode: ADMIN_ACCOUNT, debit: qt.terms.hiringBonusEur }, { accountCode: '1000', credit: qt.terms.hiringBonusEur }] });
    return { created: true, contractId: c.id, endSeasonNo: season + qt.terms.contractAnnate - 1 };
  });
}
/** Preavviso: il contratto termina alla chiusura dell'annata corrente + preavviso − 1 (mai oltre la scadenza). Idempotente per stato. */
export async function giveManagerNotice(pool: pg.Pool, i: { worldId: string; companyId: string; contractId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const c = await maybeOne<Contract>(tx, `SELECT ${CCOLS} FROM mgr_contracts WHERE id = $1 AND company_id = $2 FOR UPDATE`, [i.contractId, i.companyId]);
    if (!c || c.status === 'ended') throw new DomainError('NOT_FOUND', 'Contratto inesistente o concluso');
    if (c.status === 'notice') return { changed: false, endSeasonNo: c.end_season_no };
    const w = await loadWorldV3522(tx, i.worldId); const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const end = Math.min(c.end_season_no, season + c.notice_annate - 1);
    await tx.query(`UPDATE mgr_contracts SET status = 'notice', notice_at = $2, end_season_no = $3 WHERE id = $1`, [c.id, i.now, end]);
    return { changed: true, endSeasonNo: end };
  });
}
/** Uscita anticipata immediata: stipendio pro rata maturato e indennità `earlyExitIndemnity` sulle annate residue. */
export async function earlyExitManager(pool: pg.Pool, i: { worldId: string; companyId: string; contractId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    const c = await maybeOne<Contract>(tx, `SELECT ${CCOLS} FROM mgr_contracts WHERE id = $1 AND company_id = $2 FOR UPDATE`, [i.contractId, i.companyId]);
    if (!c) throw new DomainError('NOT_FOUND', 'Contratto inesistente');
    if (c.status === 'ended') return { ended: false };
    const w = await loadWorldV3522(tx, i.worldId); const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const remaining = Math.max(0, c.end_season_no - season);
    const ind = D(earlyExitIndemnity(w.reg, c.level, remaining));
    await accrueSalary(tx, w, i.companyId, c, i.now);
    await chargeCashOrPayable(tx, { worldId: i.worldId, companyId: i.companyId, origin: 'management', sourceRef: `exit:${c.id}`, eventId: `mgr-exit:${c.id}`, postingKey: 'indemnity', at: i.now,
      description: `Indennità di uscita anticipata ${c.role}`, debitAccount: ADMIN_ACCOUNT, amount: ind });
    await tx.query(`UPDATE mgr_contracts SET status = 'ended', ended_at = $2, exit_kind = 'early', indemnity_eur = $3 WHERE id = $1`, [c.id, i.now, money(ind)]);
    return { ended: true, indemnityEur: money(ind), remainingAnnate: remaining };
  });
}
/** Stipendio maturato da `salary_paid_to` a `to` (pro rata sulle ore dell'annata reale). Idempotente per intervallo. */
async function accrueSalary(tx: Tx, w: WorldV3522, companyId: string, c: Contract, to: Date) {
  const from = c.salary_paid_to; if (to.getTime() <= from.getTime()) return D(0);
  const h = (to.getTime() - from.getTime()) / H; const seasonH = w.reg.param<number>('clock.season_real_h');
  const eur = D(c.salary_eur).times(h).div(seasonH).toDecimalPlaces(2);
  await chargeCashOrPayable(tx, { worldId: w.id, companyId, origin: 'management', sourceRef: `salary:${c.id}:${to.toISOString()}`, eventId: `mgr-salary:${c.id}:${to.toISOString()}`, postingKey: 'salary', at: to,
    description: `Stipendio ${c.role} livello ${c.level}`, debitAccount: ADMIN_ACCOUNT, amount: eur });
  await tx.query('UPDATE mgr_contracts SET salary_paid_to = $2 WHERE id = $1', [c.id, to]);
  return eur;
}
/** Chiusura d'annata: stipendi pro rata, scadenze dei contratti, costo amministrativo e diseconomie nette. Una volta per (azienda, annata). */
export async function chargeManagementForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const w = await loadWorldV3522(tx, worldId);
  if (!m09s02Active(w)) return;
  for (const co of await many<{ id: string }>(tx, `SELECT DISTINCT c.id FROM companies c JOIN accounts a ON a.company_id = c.id AND a.code = $2 WHERE c.world_id = $1 ORDER BY c.id`, [worldId, ADMIN_ACCOUNT])) {
    if (await maybeOne(tx, 'SELECT 1 FROM mgr_season_charges WHERE company_id = $1 AND season_no = $2', [co.id, seasonNo])) continue;
    const contracts = await many<Contract>(tx, `SELECT ${CCOLS} FROM mgr_contracts WHERE company_id = $1 AND status IN ('active','notice') ORDER BY role FOR UPDATE`, [co.id]);
    let salaries = D(0);
    for (const c of contracts) salaries = salaries.plus(await accrueSalary(tx, w, co.id, c, at));
    const levels = Object.fromEntries(contracts.map((c) => [c.role, c.level])) as Partial<Record<ManagerRole, number>>;
    const cost = await managementCost(tx, w, co.id, levels);
    await chargeCashOrPayable(tx, { worldId, companyId: co.id, origin: 'management', sourceRef: `admin:${seasonNo}`, eventId: `mgr-admin:${co.id}:${seasonNo}`, postingKey: 'admin', at,
      description: `Costo amministrativo di base, annata ${seasonNo}`, debitAccount: ADMIN_ACCOUNT, amount: D(cost.adminEur) });
    const net = D(cost.inefficiencyEur).minus(cost.mitigationEur);
    await chargeCashOrPayable(tx, { worldId, companyId: co.id, origin: 'management', sourceRef: `ineff:${seasonNo}`, eventId: `mgr-ineff:${co.id}:${seasonNo}`, postingKey: 'inefficiency', at,
      description: `Diseconomie di scala nette dei ruoli, annata ${seasonNo}`, debitAccount: ADMIN_ACCOUNT, amount: net });
    for (const c of contracts) if (c.end_season_no <= seasonNo) await tx.query(`UPDATE mgr_contracts SET status = 'ended', ended_at = $2, exit_kind = $3 WHERE id = $1`, [c.id, at, c.status === 'notice' ? 'notice' : 'expiry']);
    await tx.query(`INSERT INTO mgr_season_charges(company_id, season_no, admin_eur, inefficiency_eur, mitigation_eur, salaries_eur, detail, charged_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [co.id, seasonNo, cost.adminEur, cost.inefficiencyEur, cost.mitigationEur, money(salaries), JSON.stringify({ roles: cost.roles, admin: cost.admin }), at]);
  }
}
