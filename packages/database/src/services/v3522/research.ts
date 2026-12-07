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
  MANAGER_ROLES, RESEARCH_AREAS, RESEARCH_AREA_LABEL, adminBaseCost, eventSpec, inefficiencyRate, managerTerms, maxManagerLevel, researchAdmissibility,
  researchBenefit, researchCenterLevels, researchCenterSpec, researchLevelSpec, researchLevels, researchSchedule, seasonPosition, type ResearchArea,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522, type WorldV3522 } from './context';
import { closings } from './finance';
import { playerLevel } from './industry';

export const RD_ACCOUNT = '5700';
const H = 3_600_000;
const money = (n: string | number) => toMoneyString(D(n));

interface ProjectRow { id: string; world_id: string; company_id: string; area: ResearchArea; level: number; cost_eur: string; duration_annate: number; step_h: string; status: 'active' | 'paused' | 'completed';
  started_at: Date; paused_at: Date | null; paused_ms: string; resume_count: number; completes_at: Date | null; completed_at: Date | null }
const PROJECT_COLS = 'id, world_id, company_id, area, level, cost_eur::text, duration_annate, step_h::text, status, started_at, paused_at, paused_ms::text, resume_count, completes_at, completed_at';

async function activeCenter(q: Queryable, companyId: string) {
  return maybeOne<{ id: string; level: number; site_id: string }>(q, `SELECT id, level, site_id FROM rd_centers WHERE company_id = $1 AND status = 'active'`, [companyId]);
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
    centerConstruction: { blocked: true, code: 'P0-10', reason: 'Superficie del centro di ricerca non definita (`research.center_area_m2`, P0-10): costruzione non attivabile' },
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
  const spec = researchLevelSpec(w.reg, adm.nextLevel); const sch = researchSchedule(w.reg, now, spec.durationAnnate, 0);
  const cash = await freeCash(q, companyId);
  const blocks = [...adm.blocks, ...(cash.lt(spec.tranchesEur[0]!) ? [{ code: 'INSUFFICIENT_FUNDS', reason: `Liquidità disponibile ${money(cash.toString())} € inferiore alla prima rata ${spec.tranchesEur[0]} €` }] : [])];
  return { area, currentLevel: current, nextLevel: adm.nextLevel, ok: blocks.length === 0, blocks, spec,
    schedule: { completesAt: sch.completesAt.toISOString(), steps: sch.steps.map((d, i) => ({ n: i + 1, startsAt: d.toISOString(), amountEur: spec.tranchesEur[i]! })), ceoReduction: 0 },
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
    const sch = researchSchedule(w.reg, i.now, spec.durationAnnate, 0);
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
/** Opex d'annata dei centri di ricerca attivi (5700), alla chiusura. Idempotente per (centro, annata). */
export async function chargeResearchCentersForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const w = await loadWorldV3522(tx, worldId);
  for (const c of await many<{ id: string; company_id: string; level: number }>(tx, `SELECT id, company_id, level FROM rd_centers WHERE world_id = $1 AND status = 'active' ORDER BY id`, [worldId])) {
    const opex = researchCenterSpec(w.reg, c.level).opexEur;
    await postEntry(tx, { companyId: c.company_id, eventId: `rd-center:${c.id}:season:${seasonNo}`, postingKey: 'opex', effectiveAt: at, description: `Gestione del centro di ricerca, annata ${seasonNo}`,
      lines: [{ accountCode: RD_ACCOUNT, debit: opex }, { accountCode: '1000', credit: opex }] });
  }
}

// ------------------------------------------------------------------------------------------------ management (OE-032)
export async function managementView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const hq = await maybeOne<{ id: string; office_level: number; district_id: string }>(q, `SELECT id, office_level, district_id FROM ind_sites WHERE company_id = $1 AND is_hq AND status = 'active'`, [companyId]);
  const sites = await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM ind_sites WHERE company_id = $1 AND status = 'active'`, [companyId]);
  const countries = await many<{ c: string }>(q, `SELECT DISTINCT split_part(district_id, '-', 1) AS c FROM (SELECT district_id FROM ind_sites WHERE company_id = $1 AND status = 'active' UNION SELECT district_id FROM agri_plots WHERE company_id = $1) x ORDER BY 1`, [companyId]);
  // fatturato esterno medio delle ultime annate chiuse (ricavi 4xxx dalle istantanee)
  const cl = await closings(q, companyId);
  const rev = (b: Record<string, string>) => Object.entries(b).filter(([k]) => k.startsWith('4')).reduce((a, [, v]) => a.plus(v), D(0)); // ricavi 4xxx (saldo positivo)
  const perAnnata = cl.map((c, k) => ({ seasonNo: c.season_no, eur: rev(c.balances).minus(k > 0 ? rev(cl[k - 1]!.balances) : D(0)) }));
  const last = perAnnata.slice(-w.reg.param<number>('management.admin_rolling_annate'));
  const avg = last.length ? last.reduce((a, x) => a.plus(x.eur), D(0)).div(last.length) : D(0);
  const maxLevel = maxManagerLevel(w.reg, hq?.office_level ?? null);
  const pl = await playerLevel(q, companyId);
  return {
    asOf: now.toISOString(),
    hq: hq ? { siteId: hq.id, officeLevel: hq.office_level, districtId: hq.district_id, maxManagerLevel: maxLevel } : null,
    hqUnlock: w.reg.param<number[]>('progression.hq_unlock').map((pl, k) => ({ officeLevel: k + 1, playerLevel: pl })),
    playerLevel: pl,
    roles: MANAGER_ROLES.map((r) => ({ role: r, hired: null, levels: Array.from({ length: 6 }, (_, k) => ({ ...managerTerms(w.reg, r, k + 1), compatible: k + 1 <= maxLevel })) })),
    admin: { ...adminBaseCost(w.reg, { averageRevenueEur: avg, sites: sites.n, extraCountries: Math.max(0, countries.length - 1) }), averageRevenueEur: money(avg.toString()), annateUsed: last.length, sites: sites.n,
      countries: countries.map((c) => c.c), charged: false,
      note: 'Preventivo indicativo del costo amministrativo di base (fisso + sedi + paesi + aliquote marginali per fascia sul fatturato medio): non ancora addebitato; l’addebito, la base idonea delle diseconomie e le mitigazioni dei manager entrano con l’assunzione (M09-S02).' },
    inefficiency: [
      { role: 'CEO', metric: sites.n, metricLabel: 'sedi operative', rate: inefficiencyRate(w.reg, 'CEO', sites.n) },
      ...(['CFO', 'COO', 'CMO', 'CHRO'] as const).map((r) => ({ role: r, metric: null, metricLabel: { CFO: 'flussi economici', COO: 'capex produttivo', CMO: 'clienti ponderati', CHRO: 'costo del lavoro' }[r], rate: null,
        note: 'Metrica e base idonea da definire con la classificazione dei conti (decisione M09-S02)' })),
    ],
    hiring: { blocked: true, code: 'M09-S02', reason: 'Assunzione e uscita dei manager in M09-S02 (OE-091), dopo l’approvazione delle decisioni sul management' },
    season: seasonPosition(w.clock, w.epoch, now).season,
  };
}
