import { wholesaleContactSlot, wholesaleDrumLimit } from './commercial-calibration';
import { followupSlot, followupProbability, followupStage } from './followup-rules';
import { commercialV11C, hasNationalAgent } from './commercial-policy';
import { industrialB2bActive, INDUSTRIAL_TYPES } from './industrial-b2b';
import { DomainError } from '@olive/shared';
import { D, toMoneyString, uniform } from '@olive/simulation';
import {
  agentProspectAt, agentRow, agentSegment, districtCountry, eventSpec, fairSegment, fairConversion, fairHeld, fairProspects, leadDraw, leadOrder,
  repConversion, seasonPosition, segmentBaseConversion, type FairRow,
} from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { writeOutbox } from '../outbox';
import { loadWorldV3522, type WorldV3522 } from './context';
import { alphaMarketParams, b10Flags } from './alpha-npc';
import { b2bAlphaActive, crmCapacity, MARKETING_ACCOUNT, scheduleOrderWindow } from './b2b-pipeline';
import { ensureDistrictPool,refreshAudience } from './customers';
import { companyReputation } from './satisfaction';
import { gdoParams, openTender } from './gdo-contracts';

/**
 * M12-B09 — N11-A agenti e N11-F fiere (approvate; calendario F1 sperimentale). Solo sandbox `b09_v1`.
 * Costi, commissioni, prospect e conversioni dal registro (`commercial.agents`, `commercial.fairs`, `stand_*`).
 * Acquisizione sullo stesso CRM delle campagne: un cliente non entra due volte per la stessa azienda (vincolo unico);
 * l'estrazione di conversione è unica per (azienda, cliente), quindi canali diversi non la ripetono.
 */
const H = 3_600_000;
const money = (n: number | string) => toMoneyString(D(n));
const blocked = (reason: string, message: string, extra: Record<string, unknown> = {}) => new DomainError('ACTION_BLOCKED', message, { reason, ...extra });

async function flags(q: Queryable, worldId: string) {
  try { const p = await alphaMarketParams(q, worldId) as unknown as Record<string, unknown>; return { agents: Number(p.agents ?? 0) === 1, fairs: Number(p.fairs ?? 0) === 1, windows: (p.fairWindows ?? null) as Record<string, [number, number]> | null, leadLostFrees: Number(p.leadLostFrees ?? 0) === 1 }; }
  catch { return { agents: false, fairs: false, windows: null, leadLostFrees: false }; }
}
async function worldSeed(q: Queryable, worldId: string) { return (await one<{ seed: string }>(q, 'SELECT seed FROM worlds WHERE id = $1', [worldId])).seed; }
async function activeDistricts(q: Queryable, companyId: string): Promise<string[]> {
  return (await many<{ d: string }>(q, `SELECT DISTINCT district_id AS d FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY 1`, [companyId])).map((r) => r.d);
}
/** Regione amministrativa del distretto dallo snapshot del Balance del mondo (3.5.22.16, M12-B10); null se assente. */
function regionOf(w: WorldV3522, district: string): string | null {
  try { return w.reg.param<Array<{ district_id: string; regione?: string }>>('land.districts').find((d) => d.district_id === district)?.regione ?? null; } catch { return null; }
}
/**
 * A2: distretti effettivamente coperti (solo con sede attiva). Mondi b09_v1: Locale = distretto, gli altri = stesso paese.
 * Mondi b10_v1 (gerarchia approvata in M12-B10): Locale e Key Account GDO = distretto; Regionale = regione amministrativa;
 * Nazionale e Direttore grandi clienti = paese; Export manager = altri paesi disponibili; International Key Account = più paesi.
 * Nessun distretto, bacino o mercato nuovo: solo i distretti del gioco con sede attiva dell'azienda.
 */
async function coverage(q: Queryable, w: WorldV3522, companyId: string, type: string, home: string) {
  const seg = agentSegment(type, commercialV11C(w)); const act = await activeDistricts(q, companyId);
  const fl = await b10Flags(q, w.id);
  if (!fl.regions) {
    const districts = seg.scope === 'district' ? act.filter((d) => d === home) : act.filter((d) => districtCountry(d) === districtCountry(home));
    return { districts, level: seg.scope === 'district' ? 'distretto' : 'paese', missing: null as string | null, note: seg.scope === 'district' ? 'Distretto di riferimento con sede attiva.'
      : `Copertura effettiva: ${districts.length} distrett${districts.length === 1 ? 'o' : 'i'} con sede attiva (${districtCountry(home)}). Il Balance non definisce regioni e mancano le distanze (P0-09): nessuna copertura oltre i distretti con sede.` };
  }
  const country = districtCountry(home); const region = regionOf(w, home);
  const lvl: Record<string, string> = { Locale: 'distretto', 'Key Account GDO': 'distretto', Regionale: 'regione', Nazionale: 'paese', 'Direttore grandi clienti': 'paese', 'Export manager': 'altri paesi', 'International Key Account': 'più paesi' };
  const level = lvl[type] ?? 'distretto'; let missing: string | null = null; let districts: string[];
  if (level === 'distretto') districts = act.filter((d) => d === home);
  else if (level === 'regione') { if (region === null) { missing = 'Regioni assenti nello snapshot del Balance di questo mondo'; districts = []; } else districts = act.filter((d) => regionOf(w, d) === region); }
  else if (level === 'paese') districts = act.filter((d) => districtCountry(d) === country);
  else if (level === 'altri paesi') districts = act.filter((d) => districtCountry(d) !== country);
  else districts = act;
  const where = level === 'regione' ? (region ?? '—') : level === 'distretto' ? home : level === 'paese' ? country : [...new Set(districts.map(districtCountry))].join(', ') || '—';
  return { districts, level, missing, note: `Livello ${level} (${where}): ${districts.length} distrett${districts.length === 1 ? 'o' : 'i'} con sede attiva. Fuori dai distretti con sede non c’è copertura (sedi, bacini e logistica esistenti).` };
}

/** Acquisizione di un prospect per un'azienda (agente o fiera): voce CRM con provenienza, estrazione unica, eventuale gara GDO/PL. */
async function acquire(tx: Tx, w: WorldV3522, i: { companyId: string; customerId: string; p: number; source: 'agent' | 'fair'; agentId?: string; registrationId?: string; category: 'oil' | 'table' | null; seed: string; season: number; freeClients: number; at: Date; leadLostFrees: boolean }) {
  const u = leadDraw(i.seed, i.companyId, i.customerId);
  const convert = u < i.p && i.freeClients > 0;
  const stage = convert ? 'client' : !commercialV11C(w) && i.leadLostFrees && u >= i.p ? 'lost' : 'lead';
  const expires = i.season + w.reg.param<number>('commercial.lead_duration_annate') - 1;
  await tx.query(`INSERT INTO com_crm_entries(world_id, company_id, customer_id, stage, first_channel, first_season_no, lead_expires_season_no, conversion_draw, created_at, agent_id, fair_registration_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [w.id, i.companyId, i.customerId, stage, i.source, i.season, stage === 'lead' && !commercialV11C(w) ? expires : null, u.toFixed(16), i.at, i.agentId ?? null, i.registrationId ?? null]);
  if (convert) {
    const c = await one<{ customer_type: string; size_class: string; district_id: string }>(tx, 'SELECT customer_type, size_class, district_id FROM com_customers WHERE id = $1', [i.customerId]);
    if ((c.customer_type === 'GDO' || c.customer_type === 'Private label') && i.category) {
      const gp = await gdoParams(tx, w.id);
      const busy = await maybeOne(tx, `SELECT 1 FROM com_gdo_tenders WHERE customer_id = $1 AND status = 'open' UNION ALL SELECT 1 FROM com_gdo_contracts WHERE customer_id = $1 AND status = 'active'`, [i.customerId]);
      if (gp && !busy) await openTender(tx, w, gp, { customerId: i.customerId, size: c.size_class, district: c.district_id, channel: c.customer_type === 'GDO' ? 'GDO' : 'private_label', category: i.category, origin: i.source, companyId: i.companyId, at: i.at });
    } else if (await b2bAlphaActive(tx, w.id)) await scheduleOrderWindow(tx, w, i.companyId, new Date(i.at.getTime() + w.reg.param<number>('commercial.b2b_aggregation_min_window_h') * H));
  }
  return { stage, u };
}

// ================================================================================================== N11-A agenti
export async function agentsView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const f = await flags(q, worldId);
  const rep = await companyReputation(q, w, companyId); const act = await activeDistricts(q, companyId);
  const season = seasonPosition(w.clock, w.epoch, now).season; const cap = await crmCapacity(q, w, companyId, season);
  const agents = await many<{ id: string; agent_type: string; home_district: string; category: string | null; status: string; fixed_eur: string; commission: string; prospects_annata: number; followup_pct: number; conversion: string; period_no: number; period_started_at: Date; period_ends_at: Date; hired_at: Date; ended_at: Date | null; end_reason: string | null }>(q,
    `SELECT id, agent_type, home_district, category, status, fixed_eur::text, commission::text, prospects_annata, followup_pct, conversion::text, period_no, period_started_at, period_ends_at, hired_at, ended_at, end_reason FROM com_agents WHERE company_id = $1 ORDER BY hired_at DESC LIMIT 50`, [companyId]);
  const stats = await many<{ agent_id: string; outcome: string; n: string }>(q, `SELECT p.agent_id, p.outcome, count(*)::text n FROM com_agent_prospects p JOIN com_agents a ON a.id = p.agent_id WHERE a.company_id = $1 GROUP BY 1, 2`, [companyId]);
  const comm = await many<{ agent_id: string; s: string }>(q, `SELECT agent_id, coalesce(sum(agent_commission_eur),0)::text s FROM com_receivables WHERE company_id = $1 AND agent_id IS NOT NULL GROUP BY 1`, [companyId]);
  const out = [];
  for (const a of agents) {
    const cov = await coverage(q, w, companyId, a.agent_type, a.home_district);
    const st = Object.fromEntries(stats.filter((x) => x.agent_id === a.id).map((x) => [x.outcome, Number(x.n)]));
    out.push({ id: a.id, type: a.agent_type, homeDistrict: a.home_district, category: a.category, status: a.status, fixedEur: a.fixed_eur, commission: Number(a.commission), prospectsAnnata: a.prospects_annata, conversion: Number(a.conversion),
      periodNo: a.period_no, periodStartedAt: a.period_started_at.toISOString(), periodEndsAt: a.period_ends_at.toISOString(), hiredAt: a.hired_at.toISOString(), endedAt: a.ended_at?.toISOString() ?? null, endReason: a.end_reason,
      followupPct: a.followup_pct, maxDrums:industrialB2bActive(w)&&(['Locale','Regionale'].includes(a.agent_type)||a.agent_type==='Nazionale'&&a.category==='table')?wholesaleDrumLimit(a.agent_type):null, coverage: cov, prospects: st, commissionsEur: comm.find((x) => x.agent_id === a.id)?.s ?? '0' });
  }
  return { active: f.agents, industrialActive:industrialB2bActive(w), reputation: rep, activeDistricts: act, crm: cap,
    types: w.reg.param<Array<{ type: string; fixed_eur_annate: number; commission: number; prospects_annate: number; conversion: number }>>('commercial.agents').map((t) => {
      const seg = agentSegment(t.type, commercialV11C(w));
      return { ...t, segment: seg.kind, customerTypes: industrialB2bActive(w)&&(seg.kind==='horeca_dist'||t.type==='Nazionale')?[...new Set([...seg.customerTypes,...INDUSTRIAL_TYPES])]:seg.customerTypes, maxDrums:industrialB2bActive(w)&&(['Locale','Regionale','Nazionale'].includes(t.type))?wholesaleDrumLimit(t.type):null, scope: seg.scope, expectedConversion: repConversion(w.reg, t.conversion, rep),
        blocked: commercialV11C(w) && t.type === 'Key Account GDO' ? 'Ruolo sostituito dall’agente nazionale' : !f.agents ? 'Agenti attivi solo nelle sandbox b09_v1 e b10_v1 (N11-A)' : seg.kind === 'foreign' ? 'Export e International Key Account: segmento clienti non normato, mercati esteri non definiti (bloccato)' : null };
    }),
    agents: out,
    rules: [commercialV11C(w) ? 'Locale e Regionale: B2B. Nazionale mensa: anche grossisti/distributori, oltre a GDO/PL. Direttore: GDO/PL. Export e International bloccati fino ai mercati esteri.' : 'Specializzazione (A1): Locale, Regionale e Nazionale → HoReCa e distributori; Key Account GDO e Direttore grandi clienti → GDO e private label; Export e International → esteri, bloccati.',
      (await b10Flags(q, worldId)).regions ? 'Copertura (M12-B10): Locale e Key Account GDO il distretto, Regionale la regione amministrativa, Nazionale e Direttore il paese, Export gli altri paesi, International più paesi; sempre e solo nei distretti con sede attiva.'
        : 'Operatività (A2) solo nei distretti con sede attiva; il Balance non definisce regioni: Regionale e Nazionale coprono i distretti con sede dello stesso paese.',
      'Nella sandbox industriale i distributori richiedono quattro slot commerciali per contatto. HoReCa mantiene la frequenza ordinaria.',
      'Prospect (A3) distribuiti uniformemente nelle 168 h del periodo; nessuna generazione anticipata; oltre la capienza CRM non si generano né si accodano (A7).',
      'Fisso (A4) addebitato all’inizio di ogni periodo, senza rimborso; rinnovo automatico (A6) solo con liquidità propria sufficiente; recesso efficace alla fine del periodo.',
      (await b10Flags(q, worldId)).commissionMax ? 'Commissione (M12-B10) sul valore incassato: totale = max(commissione di canale, commissione dell’agente); all’agente va solo l’eccedenza sul canale, una sola volta.'
        : 'Commissione (A5) sul valore incassato dai clienti acquisiti dall’agente durante il servizio, una sola volta; per l’HoReCa sostituisce la commissione d’agente di canale (nessuna doppia fee).',
      industrialB2bActive(w) ? 'Grossisti e distributori: 50–75 fusti con agente locale, 50–150 regionale, 50–300 nazionale mensa; senza agente 50. Il limite è complessivo per commessa e si riferisce all’agente che ha acquisito il cliente.' : 'Distributori: acquisibili come clienti, ma il flusso d’ordine dei distributori non è ancora normato (nessun ordine).', 'Nessun cliente o ricavo garantito.'] };
}

export async function hireAgent(pool: pg.Pool, i: { worldId: string; companyId: string; type: string; homeDistrict: string; category?: 'oil' | 'table' | null; idempotencyKey: string; now: Date; commit: boolean }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId); const f = await flags(tx, i.worldId);
    const prev = i.commit ? await maybeOne<{ id: string }>(tx, 'SELECT id FROM com_agents WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]) : null;
    if (prev) return { created: false, agentId: prev.id };
    let row; try { row = agentRow(w.reg, i.type); } catch (e) { throw new DomainError('VALIDATION_ERROR', (e as Error).message); }
    const seg = agentSegment(i.type, commercialV11C(w)); const reasons: string[] = [];
    if (commercialV11C(w) && i.type === 'Key Account GDO') reasons.push('Ruolo sostituito dall’agente nazionale');
    if (!f.agents) reasons.push('Agenti attivi solo nelle sandbox b09_v1 e b10_v1 (N11-A)');
    if (seg.kind === 'foreign') reasons.push('Export e International Key Account: segmento clienti non normato (mercati esteri non definiti); copertura calcolata ma assunzione bloccata');
    const cov = await coverage(tx, w, i.companyId, i.type, i.homeDistrict);
    if (cov.missing) reasons.push(cov.missing);
    if (!(await activeDistricts(tx, i.companyId)).includes(i.homeDistrict)) reasons.push('Il distretto di riferimento deve avere una sede attiva');
    if (seg.kind === 'gdo_pl') { if (!(await gdoParams(tx, i.worldId))) reasons.push('Gare GDO/PL non attive in questo mondo'); if (!i.category) reasons.push('Indicare la categoria delle gare (olio o mensa)'); }
    const notice = await maybeOne(tx, `SELECT 1 FROM com_agents WHERE company_id = $1 AND agent_type = $2 AND home_district = $3 AND status = 'notice'`, [i.companyId, i.type, i.homeDistrict]);
    if (notice) reasons.push('Un agente dello stesso tipo e distretto è in preavviso: nuova assunzione dopo la fine del suo periodo (nessun azzeramento dei contatori)');
    const rep = await companyReputation(tx, w, i.companyId);
    const preview = { type: i.type, fixedEur: money(row.fixed_eur_annate), commission: row.commission, prospectsAnnata: row.prospects_annate, intervalH: w.reg.param<number>('clock.season_real_h') / row.prospects_annate,
      conversionBase: row.conversion, conversion: repConversion(w.reg, row.conversion, rep), reputation: rep, segment: seg.kind, customerTypes: industrialB2bActive(w)&&seg.kind==='horeca_dist'?(i.category==='table'?[...INDUSTRIAL_TYPES]:[...new Set([...seg.customerTypes,...INDUSTRIAL_TYPES])]):industrialB2bActive(w)&&i.type==='Nazionale'&&i.category==='table'?[...seg.customerTypes,...INDUSTRIAL_TYPES]:seg.customerTypes, maxDrums:industrialB2bActive(w)&&(seg.kind==='horeca_dist'||i.type==='Nazionale'&&i.category==='table')?wholesaleDrumLimit(i.type):null, coverage: cov, blocked: reasons };
    if (!i.commit) return { preview };
    if (reasons.length) throw blocked('AGENT_BLOCKED', reasons.join('; '));
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(row.fixed_eur_annate)) throw new DomainError('INSUFFICIENT_FUNDS', `Liquidità propria insufficiente per il fisso: servono ${money(row.fixed_eur_annate)} €`);
    const seasonH = w.reg.param<number>('clock.season_real_h'); const end = new Date(i.now.getTime() + seasonH * H);
    const a = await one<{ id: string }>(tx, `INSERT INTO com_agents(world_id, company_id, agent_type, home_district, category, fixed_eur, commission, prospects_annata, conversion, period_started_at, period_ends_at, hired_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$10,$12) RETURNING id`, [w.id, i.companyId, i.type, i.homeDistrict, seg.kind === 'gdo_pl' || (industrialB2bActive(w)&&seg.kind==='horeca_dist'&&i.category==='table') ? i.category : null, money(row.fixed_eur_annate), row.commission, row.prospects_annate, row.conversion, i.now, end, i.idempotencyKey]);
    await startPeriod(tx, w, a.id, i.companyId, 1, i.now, end, row.fixed_eur_annate, row.prospects_annate, i.type);
    for (const d of cov.districts) await ensureDistrictPool(tx, w, d, i.now);
    await writeOutbox(tx, { worldId: w.id, companyId: i.companyId, type: 'AGENT_HIRED', aggregateType: 'com_agent', aggregateId: a.id, payload: { type: i.type }, actor: 'engine:3.5.22' });
    return { created: true, agentId: a.id, preview };
  });
}

async function startPeriod(tx: Tx, w: WorldV3522, agentId: string, companyId: string, periodNo: number, start: Date, end: Date, fixed: number, n: number, type: string) {
  await tx.query('INSERT INTO com_agent_periods(agent_id, period_no, started_at, ends_at, fixed_eur) VALUES ($1,$2,$3,$4,$5)', [agentId, periodNo, start, end, money(fixed)]);
  await postEntry(tx, { companyId, eventId: `agent:${agentId}:${periodNo}`, postingKey: 'agent_fixed', effectiveAt: start, description: `Agente ${type}: fisso anticipato del periodo ${periodNo} (168 h)`,
    lines: [{ accountCode: MARKETING_ACCOUNT, debit: money(fixed) }, { accountCode: '1000', credit: money(fixed) }] });
  const seasonH = w.reg.param<number>('clock.season_real_h');
  await scheduleEvent(tx, { worldId: w.id, type: 'AGENT_PROSPECT', ...eventSpec('AGENT_PROSPECT'), executeAt: new Date(agentProspectAt(start.getTime(), seasonH, n, 0)), payload: { agentId, periodNo, idx: 0 }, idempotencyKey: `agent-prospect:${agentId}:${periodNo}:0` });
  await scheduleEvent(tx, { worldId: w.id, type: 'AGENT_PERIOD_END', ...eventSpec('AGENT_PERIOD_END'), executeAt: end, payload: { agentId, periodNo }, idempotencyKey: `agent-period-end:${agentId}:${periodNo}` });
}

/** Evento: prospect idx del periodo (idempotente per chiave primaria). Il successivo è programmato solo dopo questo. */
export async function agentProspect(tx: Tx, p: { agentId: string; periodNo: number; idx: number }, at: Date) {
  const a = await maybeOne<{ id: string; world_id: string; company_id: string; agent_type: string; home_district: string; category: 'oil' | 'table' | null; status: string; prospects_annata: number; followup_pct: number; conversion: string; period_no: number; period_started_at: Date; period_ends_at: Date }>(tx,
    'SELECT id, world_id, company_id, agent_type, home_district, category, status, prospects_annata, followup_pct, conversion::text, period_no, period_started_at, period_ends_at FROM com_agents WHERE id = $1 FOR UPDATE', [p.agentId]);
  if (!a || a.status === 'ended' || a.period_no !== p.periodNo) return;
  if (await maybeOne(tx, 'SELECT 1 FROM com_agent_prospects WHERE agent_id = $1 AND period_no = $2 AND idx = $3', [a.id, p.periodNo, p.idx])) return;
  const w = await loadWorldV3522(tx, a.world_id); const f = await flags(tx, a.world_id);
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`crm-followup:${a.company_id}`]);
  await tx.query('SELECT id FROM com_crm_entries WHERE company_id = $1 FOR UPDATE', [a.company_id]);
  const season = seasonPosition(w.clock, w.epoch, at).season; const cap = await crmCapacity(tx, w, a.company_id, season);
  const seg = agentSegment(a.agent_type, commercialV11C(w)); const cov = await coverage(tx, w, a.company_id, a.agent_type, a.home_district);
  const rec = (outcome: string, customerId: string | null = null, pr: number | null = null, u: number | null = null) =>
    tx.query('INSERT INTO com_agent_prospects(agent_id, period_no, idx, at, customer_id, outcome, probability, draw) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [a.id, p.periodNo, p.idx, at, customerId, outcome, pr?.toFixed(8) ?? null, u?.toFixed(16) ?? null]);
  let targetTypes=industrialB2bActive(w)&&seg.kind==='horeca_dist'?(a.category==='table'?[...INDUSTRIAL_TYPES]:[...new Set([...seg.customerTypes,...INDUSTRIAL_TYPES])]):[...seg.customerTypes];
  // Un catalogo esclusivamente oleario non può servire bar privi di fabbisogno.
  if(industrialB2bActive(w)&&seg.kind==='horeca_dist'&&a.category!=='table'){
    const focus=await one<{oil:boolean;table_food:boolean;bulk:boolean;only_oil:boolean}>(tx,`SELECT
      bool_or(split_part(reference_key,'|',4)='IM' AND 'HoReCa'=ANY(channels)) oil,
      bool_or(split_part(reference_key,'|',4)<>'IM' AND 'HoReCa'=ANY(channels)) table_food,
      bool_or('distributore'=ANY(channels)) bulk, bool_and(split_part(reference_key,'|',4)='IM') only_oil FROM com_catalog_items WHERE company_id=$1 AND status='active'`,[a.company_id]);
    if(focus.only_oil&&focus.bulk&&!focus.oil)targetTypes=[...INDUSTRIAL_TYPES];
    if(focus.oil&&!focus.table_food){
      targetTypes=focus.bulk&&wholesaleContactSlot(p.idx)?[...INDUSTRIAL_TYPES]:['Ristorante','Hotel'];
    }
  }
  // A wholesale relationship consumes four times as much prospecting effort as HoReCa.
  // Existing queued agent events retain their schedule; unused dedicated slots are not banked.
  if(industrialB2bActive(w)&&commercialV11C(w)&&seg.kind==='horeca_dist'&&!wholesaleContactSlot(p.idx)){
    targetTypes=targetTypes.filter(t=>!(INDUSTRIAL_TYPES as readonly string[]).includes(t));
  }
  // A national table-olive agent spends one quarter of their existing slots on distributors.
  // The other three remain GDO/private-label, with no change to tender permissions.
  if(industrialB2bActive(w)&&commercialV11C(w)&&a.agent_type==='Nazionale'&&a.category==='table'&&wholesaleContactSlot(p.idx)){
    targetTypes=[...INDUSTRIAL_TYPES];
  }
  let followed=false;
  if(commercialV11C(w) && cap.freeClients>0 && a.followup_pct>0 && (followupSlot(p.idx,a.followup_pct)||cap.freeProspects<=0)) {
    const lead=await maybeOne<{id:string;customer_id:string;followup_count:number;customer_type:string;size_class:string;district_id:string}>(tx,`SELECT e.id,e.customer_id,e.followup_count,c.customer_type,c.size_class,c.district_id FROM com_crm_entries e JOIN com_customers c ON c.id=e.customer_id WHERE e.company_id=$1 AND e.stage='lead' AND e.followup_count<2 AND coalesce(e.last_contact_at,e.created_at)<=$2 AND c.district_id=ANY($3::text[]) AND c.customer_type=ANY($4::text[]) ORDER BY coalesce(e.last_contact_at,e.created_at),e.id LIMIT 1 FOR UPDATE OF e`,[a.company_id,new Date(at.getTime()-24*H),cov.districts,targetTypes]);
    if(lead){
      const attempt=lead.followup_count+1;
      const pr=followupProbability(repConversion(w.reg,Number(a.conversion),await companyReputation(tx,w,a.company_id)),attempt);
      const u=uniform(`${await worldSeed(tx,w.id)}:followup:${a.company_id}:${lead.customer_id}:${attempt}`);
      const stage=followupStage(u<pr,attempt);
      await tx.query(`UPDATE com_crm_entries SET stage=$2,followup_count=$3,last_contact_at=$4,lead_expires_season_no=NULL,agent_id=CASE WHEN $2='client' THEN $5 ELSE agent_id END WHERE id=$1`,[lead.id,stage,attempt,at,a.id]);
      if(stage==='client'){
        if(['GDO','Private label'].includes(lead.customer_type)){
          const gp=await gdoParams(tx,w.id);const busy=await maybeOne(tx,`SELECT 1 FROM com_gdo_tenders WHERE customer_id=$1 AND status='open' UNION ALL SELECT 1 FROM com_gdo_contracts WHERE customer_id=$1 AND status='active'`,[lead.customer_id]);
          if(gp&&!busy)await openTender(tx,w,gp,{customerId:lead.customer_id,size:lead.size_class,district:lead.district_id,channel:lead.customer_type==='GDO'?'GDO':'private_label',category:a.category??(p.idx%2===0?'oil':'table'),origin:'agent',companyId:a.company_id,at});
        }else if(await b2bAlphaActive(tx,w.id))await scheduleOrderWindow(tx,w,a.company_id,new Date(at.getTime()+w.reg.param<number>('commercial.b2b_aggregation_min_window_h')*H));
      }
      await rec(stage,lead.customer_id,pr,u);followed=true;
    }
  }
  if (followed) { /* one activity consumed */ }
  else if (cap.freeProspects <= 0) await rec('skipped_crm');
  else {
    if(commercialV11C(w)&&targetTypes.length)await refreshAudience(tx,w,a.company_id,cov.districts,targetTypes,at);
    const ids = (await many<{ id: string }>(tx, `SELECT c.id FROM com_customers c WHERE c.world_id = $1 AND c.district_id = ANY($2::text[]) AND c.customer_type = ANY($3::text[]) AND c.origin = 'world_seed'
        AND NOT EXISTS (SELECT 1 FROM com_crm_entries e WHERE e.company_id = $4 AND e.customer_id = c.id) ORDER BY c.id`, [w.id, cov.districts, targetTypes, a.company_id])).map((r) => r.id);
    if (!ids.length) await rec('skipped_audience');
    else {
      const seed = await worldSeed(tx, w.id);
      const cid = leadOrder(seed, a.company_id, `agent:${a.id}:${p.periodNo}:${p.idx}`, ids)[0]!;
      const pr = repConversion(w.reg, Number(a.conversion), await companyReputation(tx, w, a.company_id));
      const r = await acquire(tx, w, { companyId: a.company_id, customerId: cid, p: pr, source: 'agent', agentId: a.id, category: a.category ?? (commercialV11C(w) && seg.kind === 'gdo_pl' ? (p.idx % 2 === 0 ? 'oil' : 'table') : null), seed, season, freeClients: cap.freeClients, at, leadLostFrees: f.leadLostFrees });
      await rec(r.stage, cid, pr, r.u);
    }
  }
  if (p.idx + 1 < a.prospects_annata) {
    const next = new Date(agentProspectAt(a.period_started_at.getTime(), w.reg.param<number>('clock.season_real_h'), a.prospects_annata, p.idx + 1));
    if (next.getTime() < a.period_ends_at.getTime())
      await scheduleEvent(tx, { worldId: w.id, type: 'AGENT_PROSPECT', ...eventSpec('AGENT_PROSPECT'), executeAt: next, payload: { agentId: a.id, periodNo: p.periodNo, idx: p.idx + 1 }, idempotencyKey: `agent-prospect:${a.id}:${p.periodNo}:${p.idx + 1}` });
  }
}

/** Evento: fine periodo → cessazione (preavviso) o rinnovo con verifica finanziaria. */
export async function agentPeriodEnd(tx: Tx, p: { agentId: string; periodNo: number }, at: Date) {
  const a = await maybeOne<{ id: string; world_id: string; company_id: string; agent_type: string; status: string; fixed_eur: string; prospects_annata: number; period_no: number; period_ends_at: Date }>(tx,
    'SELECT id, world_id, company_id, agent_type, status, fixed_eur::text, prospects_annata, period_no, period_ends_at FROM com_agents WHERE id = $1 FOR UPDATE', [p.agentId]);
  if (!a || a.status === 'ended' || a.period_no !== p.periodNo) return;
  const end = async (reason: string) => tx.query(`UPDATE com_agents SET status = 'ended', ended_at = $2, end_reason = $3 WHERE id = $1`, [a.id, at, reason]);
  if (a.status === 'notice') { await end('Recesso dell’azienda, efficace a fine periodo'); return; }
  const w = await loadWorldV3522(tx, a.world_id);
  if (commercialV11C(w) && a.agent_type === 'Key Account GDO') { await end('Ruolo sostituito dall’agente nazionale; periodo pagato concluso'); return; }
  const avail = await lockOwnCash(tx, a.company_id);
  if (avail.lt(a.fixed_eur)) { await end(`Rinnovo non eseguito: liquidità propria insufficiente per il fisso di ${a.fixed_eur} €`); return; }
  const next = new Date(at.getTime() + w.reg.param<number>('clock.season_real_h') * H);
  await tx.query('UPDATE com_agents SET period_no = period_no + 1, period_started_at = $2, period_ends_at = $3 WHERE id = $1', [a.id, at, next]);
  await startPeriod(tx, w, a.id, a.company_id, a.period_no + 1, at, next, Number(a.fixed_eur), a.prospects_annata, a.agent_type);
}

export async function dismissAgent(pool: pg.Pool, i: { worldId: string; companyId: string; agentId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const a = await maybeOne<{ status: string; company_id: string; period_ends_at: Date }>(tx, 'SELECT status, company_id, period_ends_at FROM com_agents WHERE id = $1 FOR UPDATE', [i.agentId]);
    if (!a || a.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Agente inesistente');
    if (a.status === 'ended') throw blocked('AGENT_ENDED', 'Rapporto già concluso');
    if (a.status === 'active') await tx.query(`UPDATE com_agents SET status = 'notice', notice_at = $2 WHERE id = $1`, [i.agentId, i.now]);
    return { status: 'notice', effectiveAt: a.period_ends_at.toISOString(), note: 'Il recesso è efficace alla fine del periodo già pagato: nessun rimborso, i prospect del periodo proseguono.' };
  });
}

/** Riattiva lo stesso rapporto, senza duplicare CRM, storico o commissioni. */
export async function renewAgent(pool: pg.Pool, i: { worldId: string; companyId: string; agentId: string; expectedPeriodNo: number; now: Date }) {
  return withTx(pool, async tx => {
    const a = await maybeOne<{ id:string; agent_type:string; home_district:string; status:string; fixed_eur:string; prospects_annata:number; period_no:number; period_ends_at:Date }>(tx,
      'SELECT id,agent_type,home_district,status,fixed_eur::text,prospects_annata,period_no,period_ends_at FROM com_agents WHERE id=$1 AND world_id=$2 AND company_id=$3 FOR UPDATE',[i.agentId,i.worldId,i.companyId]);
    if (!a) throw new DomainError('NOT_FOUND','Agente inesistente');
    if (a.period_no !== i.expectedPeriodNo) throw blocked('QUOTE_CHANGED','Periodo cambiato: aggiorna la scheda');
    const w=await loadWorldV3522(tx,i.worldId);
    if (!(await flags(tx,i.worldId)).agents || (commercialV11C(w) && a.agent_type==='Key Account GDO') || agentSegment(a.agent_type,commercialV11C(w)).kind==='foreign') throw blocked('AGENT_BLOCKED','Ruolo non disponibile in questo mondo');
    if (!(await activeDistricts(tx,i.companyId)).includes(a.home_district)) throw blocked('AGENT_BLOCKED','Serve una sede attiva nel distretto');
    if(a.status==='active') return {agentId:a.id,status:'active',periodNo:a.period_no};
    if(a.status==='notice') {
      if(i.now>=a.period_ends_at) throw blocked('QUOTE_CHANGED','Periodo in chiusura: riprova dopo la conclusione');
      await tx.query("UPDATE com_agents SET status='active',notice_at=NULL,end_reason=NULL WHERE id=$1",[a.id]);
      return {agentId:a.id,status:'active',periodNo:a.period_no};
    }
    if(i.now<a.period_ends_at) throw blocked('AGENT_BLOCKED','Periodo precedente non ancora concluso');
    const avail=await lockOwnCash(tx,i.companyId);
    if(avail.lt(a.fixed_eur)) throw new DomainError('INSUFFICIENT_FUNDS',`Liquidità propria insufficiente per il fisso: servono ${a.fixed_eur} €`);
    const next=new Date(i.now.getTime()+w.reg.param<number>('clock.season_real_h')*H);
    await tx.query("UPDATE com_agents SET status='active',period_no=period_no+1,period_started_at=$2,period_ends_at=$3,notice_at=NULL,ended_at=NULL,end_reason=NULL WHERE id=$1",[a.id,i.now,next]);
    await startPeriod(tx,w,a.id,i.companyId,a.period_no+1,i.now,next,Number(a.fixed_eur),a.prospects_annata,a.agent_type);
    return {agentId:a.id,status:'active',periodNo:a.period_no+1};
  });
}

/** A5: agente attribuito al cliente e in servizio all'istante dato (stato attivo o preavviso, oppure cessato dopo l'istante). */
export async function agentInService(q: Queryable, companyId: string, customerId: string, at: Date): Promise<{ id: string; commission: number } | null> {
  const r = await maybeOne<{ id: string; commission: string; status: string; ended_at: Date | null }>(q, `SELECT a.id, a.commission::text, a.status, a.ended_at FROM com_crm_entries e JOIN com_agents a ON a.id = e.agent_id WHERE e.company_id = $1 AND e.customer_id = $2`, [companyId, customerId]);
  if (!r) return null;
  if (r.status === 'ended' && (!r.ended_at || r.ended_at.getTime() <= at.getTime())) return null;
  if (await maybeOne(q, 'SELECT 1 FROM com_agent_periods WHERE agent_id=$1 LIMIT 1', [r.id]) && !await maybeOne(q, 'SELECT 1 FROM com_agent_periods WHERE agent_id=$1 AND started_at <= $2 AND ends_at > $2', [r.id, at])) return null;
  return { id: r.id, commission: Number(r.commission) };
}

// ================================================================================================== N11-F fiere
function fairRows(w: WorldV3522) { return w.reg.param<FairRow[]>('commercial.fairs'); }
function edition(w: WorldV3522, windows: Record<string, [number, number]>, fair: FairRow, now: Date) {
  const win = windows[fair.name]; if (!win) return null;
  const pos = seasonPosition(w.clock, w.epoch, now);
  const seasonMs = pos.endsAt.getTime() - pos.startsAt.getTime();
  for (let s = pos.season; s < pos.season + fair.period_annate + 1; s++) {
    if (!fairHeld(fair.period_annate, s)) continue;
    const start = pos.startsAt.getTime() + (s - pos.season) * seasonMs;
    const opens = new Date(start + win[0] * H); const closes = new Date(start + win[1] * H);
    if (opens.getTime() > now.getTime()) return { season: s, opens, closes };
  }
  return null;
}

export async function fairsB09View(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const f = await flags(q, worldId); const rep = await companyReputation(q, w, companyId);
  const regs = await many<{ id: string; fair_name: string; season_no: number; stand: number; stand_eur: string; opens_at: Date; closes_at: Date; prospects_planned: number; prospects_given: number; clients: number; status: string; category: string | null }>(q,
    'SELECT id, fair_name, season_no, stand, stand_eur::text, opens_at, closes_at, prospects_planned, prospects_given, clients, status, category FROM com_fair_registrations WHERE company_id = $1 ORDER BY opens_at DESC LIMIT 50', [companyId]);
  const factor = w.reg.param<number[]>('commercial.stand_prospect_factor'); const bonus = w.reg.param<number[]>('commercial.stand_conversion_relative');
  const nationalReady=!commercialV11C(w)||await hasNationalAgent(q,companyId,now);
  return { active: f.fairs, reputation: rep,
    fairs: fairRows(w).map((fr) => {
      const seg = fairSegment(fr.name, commercialV11C(w)); const ed = f.windows ? edition(w, f.windows, fr, now) : null;
      const reason = !f.fairs ? 'Fiere attive solo nelle sandbox b09_v1 e b10_v1 (N11-F)' : !seg || seg.base === 'foreign' ? 'Clienti esteri: mercato estero e relativi parametri non disponibili' : seg.base==='gdo'&&!nationalReady ? 'Serve un agente nazionale in servizio' : !fr.prospect_range ? 'Intervallo di prospect non definito dal registro' : null;
      return { name: fr.name, periodAnnate: fr.period_annate, window: f.windows?.[fr.name] ?? null, next: ed ? { season: ed.season, opensAt: ed.opens.toISOString(), closesAt: ed.closes.toISOString() } : null,
        customerTypes: seg?.customerTypes ?? [], segmentNote: seg?.note ?? null, blocked: reason,
        stands: fr.stand_eur.map((eur, k) => ({ stand: k + 1, eur, prospects: fr.prospect_range ? fairProspects(fr.prospect_range, factor[k]!) : null,
          conversion: seg && seg.base !== 'foreign' ? fairConversion(w.reg, segmentBaseConversion(w.reg, seg.base), bonus[k]!, rep) : null })) };
    }),
    registrations: regs.map((r) => ({ id: r.id, fair: r.fair_name, season: r.season_no, stand: r.stand, standEur: r.stand_eur, opensAt: r.opens_at.toISOString(), closesAt: r.closes_at.toISOString(), planned: r.prospects_planned, given: r.prospects_given, clients: r.clients, status: r.status, category: r.category })),
    rules: ['Calendario sperimentale (F1): edizione nelle annate multiple della periodicità, finestra in ore dall’inizio dell’annata; iscrizione e pagamento prima dell’apertura.',
      'Fiera virtuale (F2): prospect dai distretti con sede attiva dell’espositore.', 'Prospect per stand (F4): min + (max − min) × (fattore − 1)/6, interi; mai oltre la capienza CRM libera all’apertura.',
      'Bacino unico (F5): all’apertura i prospect sono assegnati a turni, in ordine estratto a ogni turno (non per ordine d’iscrizione né per spesa), senza duplicati nella stessa edizione.',
      'Conversione (F6): base del segmento × (1 + bonus dello stand) × fattore reputazionale; estrazione unica per azienda e cliente.', 'Internazionale ed Expo globale bloccate: mercato estero non disponibile.'] };
}

export async function registerFair(pool: pg.Pool, i: { worldId: string; companyId: string; fair: string; stand: number; category?: 'oil' | 'table' | null; idempotencyKey: string; now: Date; commit: boolean }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId); const f = await flags(tx, i.worldId);
    const prev = i.commit ? await maybeOne<{ id: string }>(tx, 'SELECT id FROM com_fair_registrations WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]) : null;
    if (prev) return { created: false, registrationId: prev.id };
    const fr = fairRows(w).find((x) => x.name === i.fair); if (!fr) throw new DomainError('VALIDATION_ERROR', 'Fiera inesistente');
    if (!Number.isInteger(i.stand) || i.stand < 1 || i.stand > fr.stand_eur.length) throw new DomainError('VALIDATION_ERROR', 'Stand fuori da 1…4');
    const seg = fairSegment(fr.name, commercialV11C(w)); const reasons: string[] = [];
    if (!f.fairs || !f.windows) reasons.push('Fiere attive solo nelle sandbox b09_v1 e b10_v1 (N11-F)');
    if (!seg || seg.base === 'foreign') reasons.push('Clienti esteri: mercato estero e relativi parametri non disponibili');
    if (!fr.prospect_range) reasons.push('Intervallo di prospect non definito dal registro');
    if (commercialV11C(w) && seg?.base === 'gdo' && !(await hasNationalAgent(tx, i.companyId, i.now))) reasons.push('Serve un agente nazionale in servizio');
    if (seg?.base === 'gdo' && !i.category) reasons.push('Indicare la categoria delle gare (olio o mensa)');
    if (seg?.base === 'gdo' && !(await gdoParams(tx, i.worldId))) reasons.push('Gare GDO/PL non attive in questo mondo');
    const districts = await activeDistricts(tx, i.companyId); if (!districts.length) reasons.push('Serve almeno una sede attiva (bacino accessibile)');
    const ed = f.windows ? edition(w, f.windows, fr, i.now) : null; if (!ed && !reasons.length) reasons.push('Nessuna edizione aperta all’iscrizione');
    const factor = w.reg.param<number[]>('commercial.stand_prospect_factor'); const bonus = w.reg.param<number[]>('commercial.stand_conversion_relative');
    const planned = fr.prospect_range ? fairProspects(fr.prospect_range, factor[i.stand - 1]!) : 0;
    if (ed && await maybeOne(tx, 'SELECT 1 FROM com_fair_registrations WHERE company_id = $1 AND fair_name = $2 AND season_no = $3', [i.companyId, fr.name, ed.season])) reasons.push('Già iscritta a questa edizione');
    const rep = await companyReputation(tx, w, i.companyId);
    const preview = { fair: fr.name, stand: i.stand, standEur: money(fr.stand_eur[i.stand - 1]!), plannedProspects: planned, conversion: seg && seg.base !== 'foreign' ? fairConversion(w.reg, segmentBaseConversion(w.reg, seg.base), bonus[i.stand - 1]!, rep) : null,
      edition: ed ? { season: ed.season, opensAt: ed.opens.toISOString(), closesAt: ed.closes.toISOString() } : null, districts, blocked: reasons };
    if (!i.commit) return { preview };
    if (reasons.length) throw blocked('FAIR_BLOCKED', reasons.join('; '));
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(fr.stand_eur[i.stand - 1]!)) throw new DomainError('INSUFFICIENT_FUNDS', `Liquidità propria insufficiente per lo stand: servono ${preview.standEur} €`);
    const r = await one<{ id: string }>(tx, `INSERT INTO com_fair_registrations(world_id, company_id, fair_name, season_no, stand, stand_eur, category, opens_at, closes_at, prospects_planned, registered_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [w.id, i.companyId, fr.name, ed!.season, i.stand, preview.standEur, seg!.base === 'gdo' ? i.category : null, ed!.opens, ed!.closes, planned, i.now, i.idempotencyKey]);
    await postEntry(tx, { companyId: i.companyId, eventId: `fair:${r.id}`, postingKey: 'stand', effectiveAt: i.now, description: `Fiera ${fr.name} (annata ${ed!.season}): stand ${i.stand}`, lines: [{ accountCode: MARKETING_ACCOUNT, debit: preview.standEur }, { accountCode: '1000', credit: preview.standEur }] });
    await scheduleEvent(tx, { worldId: w.id, type: 'FAIR_OPEN', ...eventSpec('FAIR_OPEN'), executeAt: ed!.opens, payload: { fair: fr.name, season: ed!.season }, idempotencyKey: `fair-open:${w.id}:${fr.name}:${ed!.season}` });
    return { created: true, registrationId: r.id, preview };
  });
}

/** Evento d'apertura: assegnazione a turni dal bacino unico, nessun duplicato, ordine estratto a ogni turno. */
export async function fairOpen(tx: Tx, worldId: string, p: { fair: string; season: number }, at: Date) {
  const regs = await many<{ id: string; company_id: string; stand: number; prospects_planned: number; category: 'oil' | 'table' | null }>(tx,
    `SELECT id, company_id, stand, prospects_planned, category FROM com_fair_registrations WHERE world_id = $1 AND fair_name = $2 AND season_no = $3 AND status = 'registered' ORDER BY id FOR UPDATE`, [worldId, p.fair, p.season]);
  if (!regs.length) return;
  const w = await loadWorldV3522(tx, worldId); const f = await flags(tx, worldId); const seed = await worldSeed(tx, worldId);
  const seg = fairSegment(p.fair, commercialV11C(w))!; const bonus = w.reg.param<number[]>('commercial.stand_conversion_relative');
  const season = seasonPosition(w.clock, w.epoch, at).season;
  const taken = new Set((await many<{ customer_id: string }>(tx, 'SELECT customer_id FROM com_fair_prospects WHERE world_id = $1 AND fair_name = $2 AND season_no = $3 AND customer_id IS NOT NULL', [worldId, p.fair, p.season])).map((r) => r.customer_id));
  const st = new Map<string, { left: number; queue: string[]; pos: number; given: number; clients: number; free: number; freeClients: number; conv: number; skipped: number }>();
  for (const r of regs) {
    await tx.query('SELECT id FROM com_crm_entries WHERE company_id = $1 FOR UPDATE', [r.company_id]);
    const cap = await crmCapacity(tx, w, r.company_id, season);
    const districts = await activeDistricts(tx, r.company_id);
    for (const d of districts) await ensureDistrictPool(tx, w, d, at);
    const ids = (await many<{ id: string }>(tx, `SELECT c.id FROM com_customers c WHERE c.world_id = $1 AND c.district_id = ANY($2::text[]) AND c.customer_type = ANY($3::text[]) AND c.origin = 'world_seed'
        AND ($5::boolean = false OR coalesce(c.oil_l_annata,0) > 0) AND NOT EXISTS (SELECT 1 FROM com_crm_entries e WHERE e.company_id = $4 AND e.customer_id = c.id) ORDER BY c.id`, [w.id, districts, [...seg.customerTypes], r.company_id, commercialV11C(w) && p.fair === 'Salone EVO'])).map((x) => x.id);
    const planned = Math.min(r.prospects_planned, cap.freeProspects);
    const conv = fairConversion(w.reg, segmentBaseConversion(w.reg, seg.base as 'horeca' | 'gdo'), bonus[r.stand - 1]!, await companyReputation(tx, w, r.company_id));
    st.set(r.id, { left: planned, queue: leadOrder(seed, r.company_id, `fair:${p.fair}:${p.season}`, ids), pos: 0, given: 0, clients: 0, free: cap.freeProspects, freeClients: cap.freeClients, conv, skipped: r.prospects_planned - planned });
  }
  for (let round = 0; ; round++) {
    const live = regs.filter((r) => st.get(r.id)!.left > 0);
    if (!live.length) break;
    const order = [...live].sort((a, b) => uniform(`${seed}:fair:${p.fair}:${p.season}:${round}:${a.id}`) - uniform(`${seed}:fair:${p.fair}:${p.season}:${round}:${b.id}`));
    let progressed = false;
    for (const r of order) {
      const s = st.get(r.id)!;
      while (s.pos < s.queue.length && taken.has(s.queue[s.pos]!)) s.pos++;
      if (s.pos >= s.queue.length) { s.left = 0; continue; }
      const cid = s.queue[s.pos++]!; taken.add(cid); s.left--; progressed = true;
      const res = await acquire(tx, w, { companyId: r.company_id, customerId: cid, p: s.conv, source: 'fair', registrationId: r.id, category: r.category, seed, season, freeClients: s.freeClients - s.clients, at, leadLostFrees: f.leadLostFrees });
      if (res.stage === 'client') s.clients++;
      s.given++;
      await tx.query('INSERT INTO com_fair_prospects(registration_id, world_id, fair_name, season_no, round, customer_id, outcome, probability, draw) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [r.id, worldId, p.fair, p.season, round, cid, res.stage, s.conv.toFixed(8), res.u.toFixed(16)]);
    }
    if (!progressed) break;
  }
  for (const r of regs) {
    const s = st.get(r.id)!;
    if (s.skipped > 0) await tx.query(`INSERT INTO com_fair_prospects(registration_id, world_id, fair_name, season_no, round, customer_id, outcome) VALUES ($1,$2,$3,$4,-1,NULL,'skipped_crm')`, [r.id, worldId, p.fair, p.season]);
    await tx.query(`UPDATE com_fair_registrations SET status = 'held', prospects_given = $2, clients = $3 WHERE id = $1`, [r.id, s.given, s.clients]);
    await writeOutbox(tx, { worldId, companyId: r.company_id, type: 'FAIR_HELD', aggregateType: 'com_fair_registration', aggregateId: r.id, payload: { fair: p.fair, prospects: s.given, clients: s.clients }, actor: 'engine:3.5.22' });
  }
}

export async function setAgentFollowup(pool:pg.Pool,i:{worldId:string;companyId:string;agentId:string;pct:number}) {
  if(!Number.isInteger(i.pct)||i.pct<0||i.pct>100)throw new DomainError('VALIDATION_ERROR','Percentuale non valida');
  return withTx(pool,async tx=>{const w=await loadWorldV3522(tx,i.worldId);if(!commercialV11C(w))throw new DomainError('ACTION_BLOCKED','Follow-up non attivo');const a=await maybeOne(tx,`UPDATE com_agents SET followup_pct=$4 WHERE id=$1 AND company_id=$2 AND world_id=$3 AND status<>'ended' RETURNING id`,[i.agentId,i.companyId,i.worldId,i.pct]);if(!a)throw new DomainError('NOT_FOUND','Agente non disponibile');return {followupPct:i.pct};});
}
export async function markLeadKo(pool:pg.Pool,i:{worldId:string;companyId:string;entryId:string}) {
 return withTx(pool,async tx=>{const w=await loadWorldV3522(tx,i.worldId);if(!commercialV11C(w))throw new DomainError('ACTION_BLOCKED','KO non attivo');const e=await maybeOne(tx,`UPDATE com_crm_entries SET stage='lost',lead_expires_season_no=NULL WHERE id=$1 AND company_id=$2 AND world_id=$3 AND stage IN ('lead','prospect') RETURNING id`,[i.entryId,i.companyId,i.worldId]);if(!e)throw new DomainError('ACTION_BLOCKED','Lead non disponibile');return {stage:'lost'};});
}
