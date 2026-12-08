/**
 * M09-S01 — Ricerca e sviluppo e management (Master §15; UX OE-008, OE-033, OE-032).
 *
 * Ricerca: livelli per area (`rd_levels`), progetti (`rd_projects`) con una rata per annata di ricerca pagata all'inizio
 * di ogni step (Dr 5700 / Cr 1000, costo d'esercizio dell'annata di pagamento, mai capitalizzato né finanziabile).
 * Rata non pagabile → pausa senza pagamento, avanzamento conservato; ripresa su richiesta con il pagamento della rata e
 * lo slittamento delle scadenze. Completamento solo con tutte le rate pagate e il tempo trascorso → livello raggiunto
 * (una sola volta). Benefici: vale la riga del livello corrente; l'applicazione ai motori operativi non è in questa
 * tranche (componenti di costo da classificare, retrofit P0-11).
 * Centro: slot e livello massimo dal centro attivo; costruzione senza percorso applicativo (P0-10). Opex d'annata del
 * centro attivo alla chiusura (5700).
 * Management: consultazione (ruoli, livelli, contratti, livello massimo dalla HQ, costo amministrativo di base,
 * inefficienza del CEO per sedi). Assunzione non attiva (OE-091, M09-S02).
 */
import pg from 'pg';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import {
  MANAGER_ROLES, RESEARCH_AREAS, RESEARCH_AREA_LABEL, earlyExitIndemnity, researchCenterWorkQuote, type ManagerRole, eventSpec, inefficiencyRate, managerTerms, maxManagerLevel, researchAdmissibility,
  researchBenefit, researchCenterLevels, researchCenterSpec, researchLevelSpec, researchLevels, researchSchedule, seasonPosition, type ResearchArea,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { vacationCompanyIds } from './vacation-state';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522, type WorldV3522 } from './context';
import { closings } from './finance';
import { BUILDING_ACCOUNT, LAND_ACCOUNT, blockedError, playerLevel } from './industry';
import { ACCUMULATED_DEPRECIATION_ACCOUNT, DEPRECIATION_ACCOUNT } from './agri-assets';
import { consumeCashReservation, reserveCashV3522 } from './reservations';
import { writeOutbox } from '../outbox';
import { ceoResearchReduction, chargeCashOrPayable, m09s02Active, managementCost } from './management';

export const RD_ACCOUNT = '5700';
const H = 3_600_000;
const money = (n: string | number) => toMoneyString(D(n));

interface ProjectRow { id: string; world_id: string; company_id: string; area: ResearchArea; level: number; cost_eur: string; duration_annate: number; step_h: string; status: 'active' | 'paused' | 'completed';
  started_at: Date; paused_at: Date | null; paused_ms: string; resume_count: number; completes_at: Date | null; completed_at: Date | null }
const PROJECT_COLS = 'id, world_id, company_id, area, level, cost_eur::text, duration_annate, step_h::text, status, started_at, paused_at, paused_ms::text, resume_count, completes_at, completed_at';

async function activeCenter(q: Queryable, companyId: string) {
  return maybeOne<{ id: string; level: number; site_id: string }>(q, `SELECT id, level, site_id FROM rd_centers WHERE company_id = $1 AND status = 'active'`, [companyId]);
}
const CENTER_SRC = 'rd_center_work';
/** Sedi ammesse per il centro: di proprietà e attive (componente dedicata con terreno proprio, nessuna area sottratta a macchine o magazzino). */
async function centerWorkView(q: Queryable, w: WorldV3522, companyId: string, c: { id: string; level: number; site_id: string } | null) {
  const running = await maybeOne<{ id: string; site_id: string; to_level: number; ready_at: Date; capex_eur: string; land_eur: string }>(q,
    `SELECT id, site_id, to_level, ready_at, capex_eur::text, land_eur::text FROM rd_center_works WHERE company_id = $1 AND status = 'running'`, [companyId]);
  const sites = await many<{ id: string; district_id: string; tenure: string; is_hq: boolean }>(q, `SELECT id, district_id, tenure, is_hq FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY is_hq DESC, acquired_at`, [companyId]);
  const from = c?.level ?? 0; const max = researchCenterLevels(w.reg);
  const quote = from < max ? researchCenterWorkQuote(w.reg, from, from + 1) : null;
  const blocks: Array<{ code: string; reason: string }> = [];
  if (!quote) blocks.push({ code: 'MAX_LEVEL', reason: `Centro al livello massimo ${max}` });
  if (running) blocks.push({ code: 'RUNNING', reason: 'Lavori del centro già in corso' });
  const eligible = c ? sites.filter((x) => x.id === c.site_id) : sites.filter((x) => x.tenure === 'owned');
  if (!eligible.length) blocks.push({ code: 'NO_OWNED_SITE', reason: 'Serve una sede di proprietà attiva (il centro occupa terreno della sede)' });
  return { blocked: blocks.length > 0, blocks, quote, sites: eligible.map((x) => ({ siteId: x.id, districtId: x.district_id, isHq: x.is_hq })),
    running: running ? { id: running.id, siteId: running.site_id, toLevel: running.to_level, readyAt: running.ready_at.toISOString(), totalEur: money(D(running.capex_eur).plus(running.land_eur).toString()) } : null,
    rules: 'Costruzione e ampliamento senza SAL: liquidità prenotata per intero all’avvio, pagamento, capitalizzazione e attivazione al completamento. Il centro occupa terreno proprio della sede; non sottrae superficie a macchine o magazzino. Non finanziabile con il credito.' };
}
async function levelsOf(q: Queryable, companyId: string): Promise<Record<ResearchArea, number>> {
  const rows = await many<{ area: ResearchArea; level: number }>(q, 'SELECT area, level FROM rd_levels WHERE company_id = $1', [companyId]);
  const out = Object.fromEntries(RESEARCH_AREAS.map((a) => [a, 0])) as Record<ResearchArea, number>;
  for (const r of rows) out[r.area] = r.level;
  return out;
}
async function openProjects(q: Queryable, companyId: string) {
  return many<ProjectRow>(q, `SELECT ${PROJECT_COLS} FROM rd_projects WHERE company_id = $1 AND status <> 'completed' ORDER BY started_at, id`, [companyId]);
}
async function stepsOf(q: Queryable, projectId: string) {
  return many<{ n: number; amount_eur: string; starts_at: Date; status: string; paid_at: Date | null }>(q,
    'SELECT n, amount_eur::text, starts_at, status, paid_at FROM rd_project_steps WHERE project_id = $1 ORDER BY n', [projectId]);
}
async function freeCash(q: Queryable, companyId: string) {
  return D((await one<{ f: string }>(q, `SELECT ((SELECT coalesce(balance,0) FROM accounts WHERE company_id = $1 AND code = '1000')
    - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [companyId])).f);
}

// ------------------------------------------------------------------------------------------------ letture (OE-008, OE-033)
async function admissibilityFor(q: Queryable, w: WorldV3522, companyId: string, area: ResearchArea) {
  const lv = await levelsOf(q, companyId); const open = await openProjects(q, companyId); const c = await activeCenter(q, companyId);
  return { current: lv[area], adm: researchAdmissibility(w.reg, { area, currentLevel: lv[area], projectActiveInArea: open.some((p) => p.area === area), center: c, slotsUsed: open.length }) };
}
export async function researchView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const lv = await levelsOf(q, companyId); const open = await openProjects(q, companyId); const c = await activeCenter(q, companyId);
  const centerSpec = c ? researchCenterSpec(w.reg, c.level) : null;
  const projects = [];
  for (const p of open) {
    const st = await stepsOf(q, p.id);
    projects.push({ id: p.id, area: p.area, areaLabel: RESEARCH_AREA_LABEL[p.area], level: p.level, costEur: p.cost_eur, durationAnnate: p.duration_annate, status: p.status,
      startedAt: p.started_at.toISOString(), pausedAt: p.paused_at?.toISOString() ?? null, completesAt: p.completes_at?.toISOString() ?? null,
      paidEur: money(st.filter((s) => s.status === 'paid').reduce((a, s) => a.plus(s.amount_eur), D(0)).toString()),
      steps: st.map((s) => ({ n: s.n, amountEur: s.amount_eur, startsAt: s.starts_at.toISOString(), status: s.status, paidAt: s.paid_at?.toISOString() ?? null })) });
  }
  const areas = RESEARCH_AREAS.map((a) => {
    const adm = researchAdmissibility(w.reg, { area: a, currentLevel: lv[a], projectActiveInArea: open.some((p) => p.area === a), center: c, slotsUsed: open.length });
    return { area: a, label: RESEARCH_AREA_LABEL[a], level: lv[a], benefit: researchBenefit(w.reg, a, lv[a]), next: adm.nextLevel ? researchLevelSpec(w.reg, adm.nextLevel) : null, admissible: adm.ok, blocks: adm.blocks };
  });
  return {
    asOf: now.toISOString(),
    center: c && centerSpec ? { id: c.id, siteId: c.site_id, ...centerSpec, slotsUsed: open.length } : null,
    centerCatalog: Array.from({ length: researchCenterLevels(w.reg) }, (_, i) => researchCenterSpec(w.reg, i + 1)),
    centerConstruction: await centerWorkView(q, w, companyId, c),
    areas, projects,
    rules: 'Livelli sequenziali per area, un progetto per area, progetti paralleli entro gli slot del centro. Una rata per annata di ricerca a inizio step; senza liquidità la ricerca va in pausa e riprende su richiesta. Benefici solo al completamento, livello corrente (non cumulati). La ricerca non si finanzia con il credito ed è un costo dell’annata di pagamento.',
  };
}
export async function researchTree(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId);
  const lv = await levelsOf(q, companyId); const open = await openProjects(q, companyId); const c = await activeCenter(q, companyId);
  const maxCenter = c ? researchCenterSpec(w.reg, c.level).maxResearchLevel : 0;
  return {
    centerMaxLevel: maxCenter, centerLevel: c?.level ?? null,
    rows: RESEARCH_AREAS.map((a) => {
      const active = open.find((p) => p.area === a);
      const adm = researchAdmissibility(w.reg, { area: a, currentLevel: lv[a], projectActiveInArea: !!active, center: c, slotsUsed: open.length });
      return { area: a, label: RESEARCH_AREA_LABEL[a], level: lv[a],
        nodes: Array.from({ length: researchLevels(w.reg) }, (_, k) => {
          const L = k + 1; const spec = researchLevelSpec(w.reg, L); const b = researchBenefit(w.reg, a, L);
          const state = L <= lv[a] ? 'completed' : active?.level === L ? (active.status === 'paused' ? 'paused' : 'active') : L === adm.nextLevel ? (adm.ok ? 'available' : 'blocked') : 'locked';
          return { level: L, technology: String(b?.Tecnologia ?? ''), costEur: spec.costEur, durationAnnate: spec.durationAnnate, perAnnataEur: spec.tranchesEur[0]!, state,
            benefit: L === lv[a] ? b : null, // solo il livello completato corrente: benefici non cumulati
            blocks: L === adm.nextLevel ? adm.blocks : L > lv[a] + 1 ? [{ code: 'PREREQUISITE', reason: `Richiede il livello ${L - 1} completato` }] : [] };
        }) };
    }),
  };
}
/** Preventivo d'avvio: prossimo livello, rate per annata e calendario, blocchi; nessuna scrittura. */
export async function researchQuote(q: Queryable, worldId: string, companyId: string, area: ResearchArea, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const { current, adm } = await admissibilityFor(q, w, companyId, area);
  if (!adm.nextLevel) return { area, currentLevel: current, nextLevel: null, ok: false, blocks: adm.blocks, spec: null, schedule: null };
  const spec = researchLevelSpec(w.reg, adm.nextLevel); const sch = researchSchedule(w.reg, now, spec.durationAnnate, await ceoResearchReduction(q, w, companyId));
  const cash = await freeCash(q, companyId);
  const blocks = [...adm.blocks, ...(cash.lt(spec.tranchesEur[0]!) ? [{ code: 'INSUFFICIENT_FUNDS', reason: `Liquidità disponibile ${money(cash.toString())} € inferiore alla prima rata ${spec.tranchesEur[0]} €` }] : [])];
  return { area, currentLevel: current, nextLevel: adm.nextLevel, ok: blocks.length === 0, blocks, spec,
    schedule: { completesAt: sch.completesAt.toISOString(), steps: sch.steps.map((d, i) => ({ n: i + 1, startsAt: d.toISOString(), amountEur: spec.tranchesEur[i]! })), ceoReduction: sch.reduction },
    benefitOnCompletion: researchBenefit(w.reg, area, adm.nextLevel) };
}

// ------------------------------------------------------------------------------------------------ comandi
async function payStep(tx: Tx, p: ProjectRow, n: number, amount: string, at: Date) {
  await postEntry(tx, { companyId: p.company_id, eventId: `rd:${p.id}:${n}`, postingKey: 'step', effectiveAt: at,
    description: `Ricerca ${p.area}${p.level}: rata ${n}/${p.duration_annate}`, lines: [{ accountCode: RD_ACCOUNT, debit: amount }, { accountCode: '1000', credit: amount }] });
  await tx.query(`UPDATE rd_project_steps SET status = 'paid', paid_at = $3 WHERE project_id = $1 AND n = $2`, [p.id, n, at]);
}
async function scheduleRemaining(tx: Tx, p: ProjectRow, fromN: number, completesAt: Date, tag: string) {
  for (const s of await stepsOf(tx, p.id)) if (s.n >= fromN && s.status === 'scheduled')
    await scheduleEvent(tx, { worldId: p.world_id, companyId: p.company_id, type: 'RD_STEP', ...eventSpec('RD_STEP'), executeAt: s.starts_at, payload: { projectId: p.id, n: s.n }, idempotencyKey: `rd:${p.id}:${s.n}:${tag}` });
  await scheduleEvent(tx, { worldId: p.world_id, companyId: p.company_id, type: 'RD_COMPLETE', ...eventSpec('RD_COMPLETE'), executeAt: completesAt, payload: { projectId: p.id }, idempotencyKey: `rd:${p.id}:complete:${tag}` });
}
/** Avvio (OE-092 in M09-S02; servizio in M09-S01): ammissibilità, prima rata pagata all'avvio, calendario degli step. Idempotente. */
export async function startResearch(pool: pg.Pool, i: { worldId: string; companyId: string; area: ResearchArea; idempotencyKey: string; now: Date }) {
  if (!RESEARCH_AREAS.includes(i.area)) throw new DomainError('VALIDATION_ERROR', 'Area di ricerca inesistente');
  return withTx(pool, async (tx) => {
    const free = await lockOwnCash(tx, i.companyId); // serializza le operazioni economiche prima del controllo d'idempotenza
    const prev = await maybeOne<{ id: string; area: string }>(tx, 'SELECT id, area FROM rd_projects WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.area !== i.area) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un’altra ricerca'); return { created: false, projectId: prev.id }; }
    const w = await loadWorldV3522(tx, i.worldId);
    const { adm } = await admissibilityFor(tx, w, i.companyId, i.area);
    if (!adm.ok || !adm.nextLevel) throw new DomainError('ACTION_BLOCKED', adm.blocks.map((b) => b.reason).join('; '), { reason: adm.blocks[0]?.code ?? 'BLOCKED', blocks: adm.blocks });
    const spec = researchLevelSpec(w.reg, adm.nextLevel);
    if (free.lt(spec.tranchesEur[0]!)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità disponibile insufficiente per la prima rata di ricerca', { required: spec.tranchesEur[0], available: money(free.toString()) });
    const sch = researchSchedule(w.reg, i.now, spec.durationAnnate, await ceoResearchReduction(tx, w, i.companyId)); // snapshot all'avvio
    const c = await activeCenter(tx, i.companyId);
    const p = await one<ProjectRow>(tx, `INSERT INTO rd_projects(world_id, company_id, area, level, cost_eur, duration_annate, ceo_reduction, step_h, status, started_at, completes_at, center_id, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,$10,$11,$12) RETURNING ${PROJECT_COLS}`,
      [i.worldId, i.companyId, i.area, spec.level, spec.costEur, spec.durationAnnate, sch.reduction, sch.stepH, i.now, sch.completesAt, c?.id ?? null, i.idempotencyKey]);
    for (const [k, d] of sch.steps.entries()) await tx.query('INSERT INTO rd_project_steps(project_id, n, amount_eur, starts_at, status) VALUES ($1,$2,$3,$4,\'scheduled\')', [p.id, k + 1, spec.tranchesEur[k], d]);
    await payStep(tx, p, 1, spec.tranchesEur[0]!, i.now);
    await scheduleRemaining(tx, p, 2, sch.completesAt, 'r0');
    return { created: true, projectId: p.id, level: spec.level, completesAt: sch.completesAt.toISOString() };
  });
}
/** Step a scadenza (evento RD_STEP): paga la rata o mette in pausa la ricerca. Idempotente; ignora eventi superati. */
export async function researchStepDue(tx: Tx, projectId: string, n: number, at: Date): Promise<'paid' | 'paused' | 'noop'> {
  const p = await maybeOne<ProjectRow>(tx, `SELECT ${PROJECT_COLS} FROM rd_projects WHERE id = $1 FOR UPDATE`, [projectId]);
  if (!p || p.status !== 'active') return 'noop';
  const s = await one<{ amount_eur: string; starts_at: Date; status: string }>(tx, 'SELECT amount_eur::text, starts_at, status FROM rd_project_steps WHERE project_id = $1 AND n = $2', [projectId, n]);
  if (s.status === 'paid' || at.getTime() < s.starts_at.getTime()) return 'noop'; // evento di un calendario superato dalla ripresa
  const free = await lockOwnCash(tx, p.company_id);
  if (free.lt(s.amount_eur)) {
    await tx.query(`UPDATE rd_projects SET status = 'paused', paused_at = $2, completes_at = NULL WHERE id = $1`, [projectId, s.starts_at]);
    return 'paused';
  }
  await payStep(tx, p, n, s.amount_eur, at);
  return 'paid';
}
/** Ripresa di una ricerca in pausa: paga la rata scoperta, sposta le scadenze del tempo di pausa. Idempotente per stato. */
export async function resumeResearch(pool: pg.Pool, i: { companyId: string; projectId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const free = await lockOwnCash(tx, i.companyId);
    const p = await maybeOne<ProjectRow>(tx, `SELECT ${PROJECT_COLS} FROM rd_projects WHERE id = $1 FOR UPDATE`, [i.projectId]);
    if (!p || p.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Ricerca inesistente');
    if (p.status !== 'paused') return { resumed: false, status: p.status };
    const first = (await stepsOf(tx, p.id)).find((s) => s.status === 'scheduled')!;
    if (free.lt(first.amount_eur)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità disponibile insufficiente per la rata della ricerca', { required: first.amount_eur, available: money(free.toString()) });
    const shift = i.now.getTime() - p.paused_at!.getTime();
    await tx.query(`UPDATE rd_project_steps SET starts_at = starts_at + ($3::bigint * interval '1 millisecond') WHERE project_id = $1 AND n >= $2`, [p.id, first.n, shift]);
    const pausedMs = Number(p.paused_ms) + shift;
    const completesAt = new Date(p.started_at.getTime() + p.duration_annate * Number(p.step_h) * H + pausedMs);
    const r = await one<ProjectRow>(tx, `UPDATE rd_projects SET status = 'active', paused_at = NULL, paused_ms = $2, resume_count = resume_count + 1, completes_at = $3 WHERE id = $1 RETURNING ${PROJECT_COLS}`, [p.id, pausedMs, completesAt]);
    await payStep(tx, r, first.n, first.amount_eur, i.now);
    await scheduleRemaining(tx, r, first.n + 1, completesAt, `r${r.resume_count}`);
    return { resumed: true, status: 'active', completesAt: completesAt.toISOString() };
  });
}
/** Completamento (evento RD_COMPLETE): tutte le rate pagate e tempo trascorso → livello raggiunto, una sola volta. */
export async function completeResearch(tx: Tx, projectId: string, at: Date): Promise<boolean> {
  const p = await maybeOne<ProjectRow>(tx, `SELECT ${PROJECT_COLS} FROM rd_projects WHERE id = $1 FOR UPDATE`, [projectId]);
  if (!p || p.status !== 'active' || !p.completes_at || at.getTime() < p.completes_at.getTime()) return false;
  const unpaid = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM rd_project_steps WHERE project_id = $1 AND status <> 'paid'`, [projectId]);
  if (unpaid.n > 0) return false; // nessun beneficio prima di tutte le rate
  await tx.query(`UPDATE rd_projects SET status = 'completed', completed_at = $2 WHERE id = $1`, [projectId, at]);
  await tx.query(`INSERT INTO rd_levels(company_id, area, level, completed_at, project_id) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (company_id, area) DO UPDATE SET level = EXCLUDED.level, completed_at = EXCLUDED.completed_at, project_id = EXCLUDED.project_id WHERE rd_levels.level < EXCLUDED.level`,
    [p.company_id, p.area, p.level, at, p.id]);
  return true;
}
/** Alla chiusura: opex d'annata (5700) e ammortamento del centro (vita degli edifici, 5600/1590). Idempotente per (centro, annata). */
export async function chargeResearchCentersForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const w = await loadWorldV3522(tx, worldId); const life = w.reg.param<number>('property.life_building_annate');
  const vac = await vacationCompanyIds(tx, worldId, at);
  for (const c of await many<{ id: string; company_id: string; level: number; capex_eur: string; depreciated_eur: string }>(tx,
    `SELECT id, company_id, level, capex_eur::text, depreciated_eur::text FROM rd_centers WHERE world_id = $1 AND status = 'active' ORDER BY id`, [worldId])) {
    if (vac.has(c.company_id)) continue; // M11-S02: centro di ricerca sospeso in vacanza
    const opex = researchCenterSpec(w.reg, c.level).opexEur;
    const residual = D(c.capex_eur).minus(c.depreciated_eur);
    const dep = D(c.capex_eur).div(life).toDecimalPlaces(2); const depEur = dep.gt(residual) ? residual : dep;
    const ins = await maybeOne(tx, `INSERT INTO rd_center_season_charges(center_id, season_no, depreciation_eur, opex_eur) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING center_id`, [c.id, seasonNo, money(depEur.toString()), opex]);
    if (!ins) continue;
    await chargeCashOrPayable(tx, { worldId, companyId: c.company_id, origin: 'research_center', sourceRef: `${c.id}:${seasonNo}`, eventId: `rd-center:${c.id}:season:${seasonNo}`, postingKey: 'opex', at,
      description: `Gestione del centro di ricerca, annata ${seasonNo}`, debitAccount: RD_ACCOUNT, amount: D(opex) });
    if (depEur.gt(0)) {
      await postEntry(tx, { companyId: c.company_id, eventId: `rd-center-dep:${c.id}:season:${seasonNo}`, postingKey: 'depreciation', effectiveAt: at, description: `Ammortamento del centro di ricerca, annata ${seasonNo}`,
        lines: [{ accountCode: DEPRECIATION_ACCOUNT, debit: money(depEur.toString()) }, { accountCode: ACCUMULATED_DEPRECIATION_ACCOUNT, credit: money(depEur.toString()) }] });
      await tx.query('UPDATE rd_centers SET depreciated_eur = depreciated_eur + $2 WHERE id = $1', [c.id, money(depEur.toString())]);
    }
  }
}
// ------------------------------------------------------------------------------------------------ centro: costruzione e ampliamento (P0-10, 3.5.22.11)
/** Avvio dei lavori del centro (costruzione del livello 1 o ampliamento di un livello): prenotazione integrale, completamento a scadenza. Idempotente. */
export async function startCenterWork(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; siteId: string; idempotencyKey: string; now: Date; expectedTotalEur?: string }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    const prev = await maybeOne<{ id: string; site_id: string }>(tx, 'SELECT id, site_id FROM rd_center_works WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.site_id !== i.siteId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro cantiere'); return { created: false, workId: prev.id }; }
    const w = await loadWorldV3522(tx, i.worldId);
    const c = await maybeOne<{ id: string; level: number; site_id: string }>(tx, `SELECT id, level, site_id FROM rd_centers WHERE company_id = $1 AND status = 'active' FOR UPDATE`, [i.companyId]);
    const v = await centerWorkView(tx, w, i.companyId, c);
    if (v.blocked || !v.quote) throw blockedError(v.blocks[0]?.code ?? 'BLOCKED', v.blocks.map((b) => b.reason).join('; '));
    if (!v.sites.some((x) => x.siteId === i.siteId)) throw blockedError('SITE', c ? 'Il centro si amplia nella sede in cui si trova' : 'Sede non ammessa: serve una sede di proprietà attiva');
    const q = v.quote;
    if (i.expectedTotalEur && i.expectedTotalEur !== q.totalEur) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const readyAt = new Date(i.now.getTime() + q.durationH * H);
    const wk = await one<{ id: string }>(tx, `INSERT INTO rd_center_works(world_id, company_id, site_id, center_id, from_level, to_level, capex_eur, land_eur, land_m2, started_at, ready_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [i.worldId, i.companyId, i.siteId, c?.id ?? null, q.fromLevel, q.toLevel, q.capexEur, q.landEur, q.landM2, i.now, readyAt, i.idempotencyKey]);
    await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: CENTER_SRC, sourceId: wk.id, amount: q.totalEur }); // INSUFFICIENT_FUNDS se manca
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'RD_CENTER_WORK_STARTED', aggregateType: 'rd_center', aggregateId: wk.id, payload: { toLevel: q.toLevel, totalEur: q.totalEur }, actor: `user:${i.userId}` });
    if (q.durationH === 0) await completeCenterWork(tx, wk.id, i.now);
    else await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'RD_CENTER_COMPLETE', ...eventSpec('RD_CENTER_COMPLETE'), executeAt: readyAt, payload: { workId: wk.id }, idempotencyKey: `rd-center-work:${wk.id}` });
    return { created: true, workId: wk.id, toLevel: q.toLevel, readyAt: readyAt.toISOString(), totalEur: q.totalEur };
  });
}
/** Completamento: pagamento dalla prenotazione, terreno (1500) e centro (1520) capitalizzati, centro attivo al nuovo livello. Una sola volta. */
export async function completeCenterWork(tx: Tx, workId: string, at: Date): Promise<boolean> {
  const k = await maybeOne<{ world_id: string; company_id: string; site_id: string; center_id: string | null; to_level: number; capex_eur: string; land_eur: string; land_m2: string; status: string }>(tx,
    'SELECT world_id, company_id, site_id, center_id, to_level, capex_eur::text, land_eur::text, land_m2::text, status FROM rd_center_works WHERE id = $1 FOR UPDATE', [workId]);
  if (!k || k.status === 'completed') return false;
  await lockOwnCash(tx, k.company_id);
  const w = await loadWorldV3522(tx, k.world_id); const spec = researchCenterSpec(w.reg, k.to_level);
  const total = money(D(k.capex_eur).plus(k.land_eur).toString());
  await consumeCashReservation(tx, k.company_id, CENTER_SRC, workId, total);
  await postEntry(tx, { companyId: k.company_id, eventId: `rd-center-work:${workId}`, postingKey: 'capex', effectiveAt: at, description: `Centro di ricerca: ${k.to_level === 1 ? 'costruzione' : 'ampliamento'} al livello ${k.to_level}`,
    lines: [...(D(k.land_eur).gt(0) ? [{ accountCode: LAND_ACCOUNT, debit: k.land_eur }] : []), { accountCode: BUILDING_ACCOUNT, debit: k.capex_eur }, { accountCode: '1000', credit: total }] });
  await tx.query('UPDATE ind_sites SET land_eur = land_eur + $2, version = version + 1 WHERE id = $1', [k.site_id, k.land_eur]);
  let centerId = k.center_id;
  if (centerId) await tx.query(`UPDATE rd_centers SET level = $2, area_m2 = $3, land_m2 = land_m2 + $4, capex_eur = capex_eur + $5 WHERE id = $1`, [centerId, k.to_level, spec.areaM2, k.land_m2, k.capex_eur]);
  else centerId = (await one<{ id: string }>(tx, `INSERT INTO rd_centers(world_id, company_id, site_id, level, status, built_at, area_m2, land_m2, capex_eur) VALUES ($1,$2,$3,$4,'active',$5,$6,$7,$8) RETURNING id`,
    [k.world_id, k.company_id, k.site_id, k.to_level, at, spec.areaM2, k.land_m2, k.capex_eur])).id;
  await tx.query(`UPDATE rd_center_works SET status = 'completed', completed_at = $2, center_id = $3 WHERE id = $1`, [workId, at, centerId]);
  return true;
}

// ------------------------------------------------------------------------------------------------ management (OE-032)
export async function managementView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const hq = await maybeOne<{ id: string; office_level: number; district_id: string }>(q, `SELECT id, office_level, district_id FROM ind_sites WHERE company_id = $1 AND is_hq AND status = 'active'`, [companyId]);
  const maxLevel = maxManagerLevel(w.reg, hq?.office_level ?? null);
  const pl = await playerLevel(q, companyId);
  const contracts = await many<{ id: string; role: string; level: number; salary_eur: string; hired_at: Date; hired_season_no: number; end_season_no: number; status: string; notice_annate: number }>(q,
    `SELECT id, role, level, salary_eur::text, hired_at, hired_season_no, end_season_no, status, notice_annate FROM mgr_contracts WHERE company_id = $1 AND status IN ('active','notice') ORDER BY role`, [companyId]);
  const levels = Object.fromEntries(contracts.map((c) => [c.role, c.level])) as Partial<Record<ManagerRole, number>>;
  const cost = await managementCost(q, w, companyId, levels);
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const history = await many<{ season_no: number; admin_eur: string; inefficiency_eur: string; mitigation_eur: string; salaries_eur: string }>(q,
    'SELECT season_no, admin_eur::text, inefficiency_eur::text, mitigation_eur::text, salaries_eur::text FROM mgr_season_charges WHERE company_id = $1 ORDER BY season_no DESC LIMIT 8', [companyId]);
  return {
    asOf: now.toISOString(), active: m09s02Active(w),
    hq: hq ? { siteId: hq.id, officeLevel: hq.office_level, districtId: hq.district_id, maxManagerLevel: maxLevel } : null,
    hqUnlock: w.reg.param<number[]>('progression.hq_unlock').map((x, k) => ({ officeLevel: k + 1, playerLevel: x })),
    playerLevel: pl,
    roles: MANAGER_ROLES.map((r) => {
      const c = contracts.find((x) => x.role === r);
      return { role: r, hired: c ? { contractId: c.id, level: c.level, salaryEur: c.salary_eur, hiredAt: c.hired_at.toISOString(), endSeasonNo: c.end_season_no, status: c.status,
        remainingAnnate: Math.max(0, c.end_season_no - season), noticeAnnate: c.notice_annate, earlyExitIndemnityEur: earlyExitIndemnity(w.reg, c.level, Math.max(0, c.end_season_no - season)) } : null,
        levels: Array.from({ length: 6 }, (_, k) => ({ ...managerTerms(w.reg, r, k + 1), compatible: k + 1 <= maxLevel })) };
    }),
    admin: { ...cost.admin, averageRevenueEur: money(cost.metrics.avgRevenue.toString()), annateUsed: cost.metrics.annateUsed, sites: cost.metrics.sites, countries: cost.metrics.countries, charged: m09s02Active(w),
      note: 'Addebitato a ogni chiusura d’annata (5300) insieme alle diseconomie nette e agli stipendi; fasce marginali, mai l’aliquota dell’ultima fascia su tutto.' },
    inefficiency: cost.roles.map((x) => ({ role: x.role, metric: x.metric, metricLabel: { CEO: 'sedi operative', CFO: 'flussi economici dell’ultima annata', COO: 'capex produttivo', CMO: 'clienti ponderati', CHRO: 'costo del lavoro' }[x.role],
      rate: x.metric === null ? null : x.rate, eligibleEur: x.eligibleEur, extraEur: x.extraEur, savingEur: x.savingEur, netEur: x.netEur, managerLevel: x.managerLevel, note: x.note })),
    annualEstimate: { adminEur: cost.adminEur, inefficiencyEur: cost.inefficiencyEur, mitigationEur: cost.mitigationEur, salariesEur: money(contracts.reduce((a, c) => a.plus(c.salary_eur), D(0)).toString()) },
    history: history.map((h) => ({ seasonNo: h.season_no, adminEur: h.admin_eur, inefficiencyEur: h.inefficiency_eur, mitigationEur: h.mitigation_eur, salariesEur: h.salaries_eur })),
    hiring: m09s02Active(w) ? { blocked: false, code: null, reason: null } : { blocked: true, code: 'SNAPSHOT', reason: 'Mondo su snapshot anteriore alla 3.5.22.11: assunzioni non attive' },
    season,
  };
}
