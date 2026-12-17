import { campaignConsolidationKey, operationalGroups } from './operational-groups';
import { DomainError } from '@olive/shared';
import { D, Decimal, toMoneyString } from '@olive/simulation';
import {
  machineEffectiveInLevel, machineInBenefit,
  ACCOUNT, TABLE_METHODS, levelCostPerInput, ageOil, calibreGroup, campaignBlock, campaignQuote, conditionLoss, constructionQuote, crCost, eventSpec, frCost, generateOilLot,
  machineRatePerRealH, machineSpec, methodCfg, oilQuality, oilYield, recipePath, secondaryChain, seasonPosition, stabilityIndex, stQuote, structuralCapacityFactor,
  tableQualityNow, transferProcessCost, unlockedLevels, workHForRealH, jobFitsResidualLife, residualWorkH, type Levels, type OilAnalysis, type TableMaturity,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { consumeCashReservation, consumeReservedLot, reserveCashV3522, reserveLot } from './reservations';
import { BUILDING_ACCOUNT, LAND_ACCOUNT, blockedError, createIntakeLocation, playerLevel } from './industry';
import { OIL_PRODUCT, lotGenealogy } from './industry-oil';
import { decayedQuality, registerFreshDestination } from './agri-planning';
import { checkMachineEndOfLife, markEndOfLife } from './industry-lifecycle';
import type pg from 'pg';

/**
 * M04-S04/S05/S06 — Costruzione senza SAL (OE-060, 3.5.22.4; legacy `sal_legacy` solo per i cantieri esistenti), coda automatica delle olive fresche (OE-061), crivellatura e
 * smistamento nelle vasche (OE-062), campagne di maturazione (OE-063), trasformazioni secondarie (OE-064),
 * Californiana/ST (OE-065, autorizzazione bloccata da M05), molitura e analisi (OE-066), travaso diretto (OE-067).
 * Ogni lavoro è persistente: prenota input, output (capienza) e cassa; consuma e produce in una sola transazione al
 * completamento, con genealogia e costo storico. Formule pure in `@olive/simulation/v3522/pipeline`.
 */
const H_MS = 3_600_000;
const INVENTORY_ACCOUNT = '1200';
export const TABLE_PRODUCT = 'TABLE_OLIVES';
const money = (v: Decimal) => toMoneyString(v);
type SiteRow = { id: string; world_id: string; company_id: string; district_id: string; tenure: string; status: string; production_level: number; intake_policy: 'table' | 'oil' | 'both'; oil_filter: boolean };
async function site(q: Queryable, worldId: string, companyId: string, siteId: string, lock = false): Promise<SiteRow> {
  if (!/^[0-9a-f-]{36}$/i.test(siteId)) throw new DomainError('NOT_FOUND', 'Sede inesistente');
  const s = await maybeOne<SiteRow>(q, `SELECT id, world_id, company_id, district_id, tenure, status, production_level, intake_policy, oil_filter FROM ind_sites WHERE id = $1 AND company_id = $2 AND world_id = $3 ${lock ? 'FOR UPDATE' : ''}`, [siteId, companyId, worldId]);
  if (!s || s.status === 'closed') throw new DomainError('NOT_FOUND', 'Sede inesistente o non dell’azienda');
  return s;
}
const activeSite = (s: SiteRow) => { if (s.status !== 'active') throw blockedError('SITE_NOT_ACTIVE', s.status === 'under_construction' ? 'Sede in costruzione' : 'Cantiere in attesa del saldo (avviato col vecchio SAL)'); };

// ------------------------------------------------------------------------------------------------ macchine di famiglia
export interface Mach { id: string; family: string; level: number; condition: string; structural_used_h: string; technical_eur: string; in_level: number; rd_in?: number }
export async function machines(q: Queryable, siteId: string, family: string): Promise<Mach[]> {
  return many<Mach>(q, `SELECT id, family, level, condition::text, structural_used_h::text, technical_eur::text, in_level, coalesce((SELECT r.level FROM rd_levels r WHERE r.company_id = ind_assets.company_id AND r.area = 'IN'), 0) AS rd_in FROM ind_assets WHERE site_id = $1 AND kind = 'machine' AND family = $2 AND status = 'active' ORDER BY level DESC, acquired_at, id`, [siteId, family]);
}
const usedFraction = (w: WorldV3522, m: Mach) => Number(m.structural_used_h) / machineSpec(w.reg, m.family).life_work_h;
/** M09-S02: +capacità IN della sola macchina retrofittata (livello installato, non cumulato). */
const machRate = (w: WorldV3522, m: Mach) => machineRatePerRealH(w.reg, w.clock, m.family, m.level, Number(m.condition), usedFraction(w, m)).times(1 + machineInBenefit(w.reg, machineEffectiveInLevel(w.reg, m.family, m.in_level ?? 0, m.rd_in ?? 0)).capacity);
/** M09-S02: riduzione IN dei costi diretti di lavorazione della macchina retrofittata (la sola componente macchina). */
const inDirect = (w: WorldV3522, m: Mach, eur: Decimal) => eur.times(1 - machineInBenefit(w.reg, machineEffectiveInLevel(w.reg, m.family, m.in_level ?? 0, m.rd_in ?? 0)).directCost).toDecimalPlaces(2);
const familyRate = (w: WorldV3522, ms: Mach[]) => ms.reduce((s, m) => s.plus(machRate(w, m)), D(0));
/** Capacità effettiva (kg d'input per ora reale) delle macchine attive di una famiglia nella sede. */
export async function siteFamilyRatePerRealH(q: Queryable, w: WorldV3522, siteId: string, family: 'FR' | 'CR'): Promise<Decimal> { return familyRate(w, await machines(q, siteId, family)); }
/**
 * M12-B02: stima informativa per il preventivo d'acquisto (nessun effetto): capacità, coda in attesa, costo di processo
 * per kg d'input con le macchine attive (ripartizione per capacità, riduzione IN; senza filtro né sottoprodotti).
 */
export async function siteProcessEstimate(q: Queryable, w: WorldV3522, siteId: string, family: 'FR' | 'CR') {
  const ms = await machines(q, siteId, family); const rate = familyRate(w, ms);
  const eurPerKg = rate.gt(0) ? ms.reduce((s, m) => s.plus(inDirect(w, m, D(levelCostPerInput(w.reg, family, m.level)).times(machRate(w, m).div(rate)))), D(0)).plus(family === 'CR' ? w.reg.param<number>('mensa.wash_selection_eur_kg') : 0) : D(0);
  const queue = await one<{ kg: string; blocked: string; reasons: string[] | null }>(q, `SELECT coalesce(sum(quantity),0)::text AS kg, count(*) FILTER (WHERE blocked_reason IS NOT NULL)::text AS blocked, array_agg(DISTINCT blocked_reason) FILTER (WHERE blocked_reason IS NOT NULL) AS reasons
    FROM ind_jobs WHERE site_id = $1 AND family = $2 AND status IN ('queued','running','blocked')`, [siteId, family]);
  return { ratePerRealH: rate, eurPerKg, queueKg: D(queue.kg), blockedJobs: Number(queue.blocked), blockedReasons: queue.reasons ?? [] };
}
/** Ore operative, usura strutturale e perdita di condizione (DEC-037 provvisoria) per ogni macchina che ha lavorato `realH`. */
export async function chargeWork(tx: Tx, w: WorldV3522, ms: Mach[], realH: Decimal, at: Date): Promise<Decimal> {
  let total = D(0);
  for (const m of ms) {
    const wh = workHForRealH(w.reg, w.clock, m.family, m.level, realH); total = total.plus(wh);
    // M09-S02: riduzione IN dell'usura sul solo incremento (strutturale e condizione); le ore di lavoro restano quelle effettive.
    const wear = D(1).minus(machineInBenefit(w.reg, machineEffectiveInLevel(w.reg, m.family, m.in_level ?? 0, m.rd_in ?? 0)).wear); const wearH = wh.times(wear);
    const loss = conditionLoss(w.reg, w.clock, m.family, m.level, wh).times(wear);
    // Ore strutturali mai oltre la vita (`life_work_h`): al limite arresto obbligatorio (Master §16).
    await tx.query(`UPDATE ind_assets SET work_h = work_h + $2, structural_used_h = least($4::numeric, structural_used_h + $5), condition = greatest(0, condition - $3), version = version + 1 WHERE id = $1`,
      [m.id, wh.toFixed(4), loss.toFixed(3), String(machineSpec(w.reg, m.family).life_work_h), wearH.toFixed(4)]);
  }
  await checkMachineEndOfLife(tx, w, ms.map((m) => m.id), at);
  return total;
}

// ------------------------------------------------------------------------------------------------ capienza
export async function freeCapacity(q: Queryable, locationId: string): Promise<Decimal> {
  const r = await one<{ c: string; u: string; r: string }>(q, `SELECT s.capacity::text AS c,
      coalesce((SELECT sum(quantity) FROM inventory_lots WHERE location_id = s.id AND status = 'available'),0)::text AS u,
      coalesce((SELECT sum(quantity) FROM ind_space_reservations WHERE location_id = s.id AND state = 'active'),0)::text AS r FROM storage_locations s WHERE s.id = $1`, [locationId]);
  return D(r.c).minus(r.u).minus(r.r);
}
interface Tank { asset_status: string; location_id: string; ord: number; cultivar: string | null; calibre: string | null; maturity: string | null; campaign_season: number | null; status: string; capacity: string }
async function siloTanks(q: Queryable, siteId: string, lock = false): Promise<Tank[]> {
  return many<Tank>(q, `SELECT a.status AS asset_status, t.location_id, t.ord, t.cultivar, t.calibre, t.maturity, t.campaign_season, t.status, s.capacity::text FROM ind_silo_tanks t JOIN storage_locations s ON s.id = t.location_id
    JOIN ind_assets a ON a.id = t.block_asset_id WHERE t.site_id = $1 AND a.status IN ('active','end_of_life') ORDER BY t.ord ${lock ? 'FOR UPDATE OF t' : ''}`, [siteId]);
}
/**
 * Assegnazione automatica (Master §6): blocchi e vasche in ordine; prima le vasche parzialmente piene compatibili
 * (cultivar, gruppo di calibro, maturazione, nessuna campagna nell'annata), poi le vuote; nessuna quota minima per calibro.
 */
/**
 * M12-B02: una vasca matura svuotata (prodotto venduto, travasato o confezionato) torna vuota e riutilizzabile; prima
 * restava «matura» per sempre e la filiera mensa si fermava dopo la prima campagna. La regola di una campagna per vasca e
 * per annata resta (`campaign_season`).
 */
export async function releaseEmptiedSiloTanks(tx: Tx, siteId: string) {
  await tx.query(`UPDATE ind_silo_tanks t SET status = 'empty', cultivar = NULL, calibre = NULL, maturity = NULL, campaign_id = NULL
    WHERE t.site_id = $1 AND t.status = 'mature'
      AND NOT EXISTS (SELECT 1 FROM inventory_lots l WHERE l.location_id = t.location_id AND l.status = 'available' AND l.quantity > 0)
      AND NOT EXISTS (SELECT 1 FROM ind_space_reservations r WHERE r.location_id = t.location_id AND r.state = 'active')`, [siteId]);
}
async function assignTanks(tx: Tx, siteId: string, jobId: string, need: Decimal, key: { cultivar: string; calibre: string; maturity: string; harvestSeason: number; tech?: string }, seasonNo: number) {
  await releaseEmptiedSiloTanks(tx, siteId);
  const tanks = await siloTanks(tx, siteId, true);
  const ok = (t: Tank) => t.asset_status === 'active' && t.status === 'filling' && t.cultivar === key.cultivar && t.calibre === key.calibre && t.maturity === key.maturity && (t.campaign_season ?? 0) < seasonNo;
  const plan: Array<{ loc: string; kg: Decimal }> = []; let rest = need;
  for (const pass of [ok, (t: Tank) => t.asset_status === 'active' && t.status === 'empty']) {
    for (const t of tanks) {
      if (rest.lte(0) || !pass(t)) continue;
      // Anche le prenotazioni ancora in coda devono rispettare annata e tecnologia.
      const incompatible = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM (
        SELECT l.harvest_season, l.attributes FROM inventory_lots l WHERE l.location_id=$1 AND l.status='available' AND l.quantity>0
        UNION ALL
        SELECT src.harvest_season, src.attributes FROM ind_space_reservations r LEFT JOIN ind_jobs j ON j.id=r.job_id LEFT JOIN inventory_lots src ON src.id=j.input_lot_id WHERE r.location_id=$1 AND r.state='active'
      ) x WHERE x.harvest_season IS DISTINCT FROM $2::integer OR (x.attributes->>'tech') IS DISTINCT FROM $3::text`, [t.location_id, key.harvestSeason, key.tech ?? null]);
      if (Number(incompatible.n) > 0) continue;
      const free = await freeCapacity(tx, t.location_id);
      if (free.lte(1e-6)) continue;
      const kg = free.lt(rest) ? free : rest;
      plan.push({ loc: t.location_id, kg }); rest = rest.minus(kg);
      if (t.status === 'empty') { t.status = 'filling'; t.cultivar = key.cultivar; t.calibre = key.calibre; t.maturity = key.maturity; }
    }
  }
  if (rest.gt(1e-6)) throw blockedError('NO_SILO_SPACE', `Vasche compatibili insufficienti: mancano ${rest.toFixed(0)} kg (${key.cultivar}, calibro ${key.calibre})`);
  for (const p of plan) {
    await tx.query(`UPDATE ind_silo_tanks SET status = 'filling', cultivar = $2, calibre = $3, maturity = $4 WHERE location_id = $1`, [p.loc, key.cultivar, key.calibre, key.maturity]);
    await tx.query(`INSERT INTO ind_space_reservations(location_id, job_id, quantity) VALUES ($1,$2,$3)`, [p.loc, jobId, p.kg.toFixed(6)]);
  }
  return plan;
}
interface InoxRow { location_id: string; capacity: string }
/** Riempimento automatico compatibile degli inox: serbatoi vuoti o con soli lotti della stessa cultivar e annata (non blend). */
async function assignInox(tx: Tx, siteId: string, jobId: string, liters: Decimal, cultivar: string, seasonNo: number) {
  const tanks = await many<InoxRow & { foreign: string; same: string; busy: string }>(tx, `SELECT s.id AS location_id, s.capacity::text,
      (SELECT count(*) FROM inventory_lots l WHERE l.location_id = s.id AND l.status = 'available' AND l.quantity > 0 AND (l.cultivar_code IS DISTINCT FROM $2 OR l.harvest_season IS DISTINCT FROM $3 OR coalesce((l.attributes->>'blend')::boolean, false)))::text AS foreign,
      (SELECT count(*) FROM inventory_lots l WHERE l.location_id = s.id AND l.status = 'available' AND l.quantity > 0)::text AS same,
      ((SELECT count(*) FROM ind_blend_jobs b WHERE b.target_location_id = s.id AND b.status = 'running') + (SELECT count(*) FROM ind_space_reservations res JOIN ind_jobs j ON j.id=res.job_id LEFT JOIN inventory_lots src ON src.id=j.input_lot_id WHERE res.location_id=s.id AND res.state='active' AND (src.id IS NULL OR src.cultivar_code IS DISTINCT FROM $2 OR src.harvest_season IS DISTINCT FROM $3 OR j.kind <> 'fr')))::text AS busy
    FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE a.site_id = $1 AND s.type = 'inox_tank' AND a.status = 'active' ORDER BY a.acquired_at, a.id FOR UPDATE OF s`, [siteId, cultivar, seasonNo]);
  const plan: Array<{ loc: string; l: Decimal }> = []; let rest = liters;
  for (const pass of [(t: typeof tanks[number]) => t.same !== '0', (t: typeof tanks[number]) => t.same === '0']) {
    for (const t of tanks) {
      if (rest.lte(0) || t.foreign !== '0' || t.busy !== '0' || !pass(t) || plan.some((p) => p.loc === t.location_id)) continue;
      const free = await freeCapacity(tx, t.location_id); if (free.lte(1e-6)) continue;
      const l = free.lt(rest) ? free : rest; plan.push({ loc: t.location_id, l }); rest = rest.minus(l);
    }
  }
  if (rest.gt(1e-6)) throw blockedError('NO_INOX_SPACE', `Capienza inox compatibile insufficiente: mancano ${rest.toFixed(0)} L di ${cultivar}`);
  for (const p of plan) await tx.query(`INSERT INTO ind_space_reservations(location_id, job_id, quantity) VALUES ($1,$2,$3)`, [p.loc, jobId, p.l.toFixed(6)]);
  return plan;
}

// ------------------------------------------------------------------------------------------------ OE-061 coda automatica
interface FreshLot { id: string; world_id: string; company_id: string; location_id: string; quantity: string; reserved_quantity: string; book_value: string; quality_score: string; last_quality_at: Date; decay_per_hour: string;
  category_code: string; cultivar_code: string; harvest_season: number; produced_at: Date; status: string; attributes: { health?: number; maturity?: { table: TableMaturity; oil: 'early' | 'optimal' | 'late' }; tech?: string; calibre?: string; [k: string]: unknown } }
const FRESH_COLS = `id, world_id, company_id, location_id, quantity::text, reserved_quantity::text, book_value::text, quality_score::text, last_quality_at, decay_per_hour::text, category_code, cultivar_code, harvest_season, produced_at, status, attributes`;
async function intakeLocation(q: Queryable, s: { id: string; company_id: string }): Promise<string | undefined> {
  return (await maybeOne<{ id: string }>(q, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'intake_queue' AND name = $2`, [s.company_id, `Coda ${s.id}`]))?.id;
}
function routeOf(s: SiteRow, category: string): 'cr' | 'fr' | null {
  const table = calibreGroup(category) !== null;
  if (table) return s.intake_policy === 'oil' ? null : 'cr';
  return category === 'oil' && s.intake_policy !== 'table' ? 'fr' : null;
}
/** Ingresso in coda (dentro la transazione di conferimento): lotto riservato, capienza d'output prenotata, nessun deposito infinito. */
export async function enqueueFreshLot(tx: Tx, w: WorldV3522, s: SiteRow, lotId: string, at: Date): Promise<string> {
  const l = await one<FreshLot>(tx, `SELECT ${FRESH_COLS} FROM inventory_lots WHERE id = $1 FOR UPDATE`, [lotId]);
  const kind = routeOf(s, l.category_code);
  if (!kind) throw blockedError('POLICY', `Categoria ${l.category_code} non accettata dalla politica d’ingresso (${s.intake_policy})`);
  if (!l.attributes.maturity || l.attributes.health === undefined) throw blockedError('LOT_DATA', 'Lotto raccolto prima della 3.5.22.3: mancano salute e maturazione alla raccolta');
  const season = seasonPosition(w.clock, w.epoch, at).season;
  const job = await one<{ id: string }>(tx, `INSERT INTO ind_jobs(world_id, company_id, site_id, kind, family, input_lot_id, quantity, queued_at, detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [s.world_id, s.company_id, s.id, kind, kind.toUpperCase(), l.id, l.quantity, at, JSON.stringify({ cultivar: l.cultivar_code, category: l.category_code })]);
  if (kind === 'cr') await assignTanks(tx, s.id, job.id, D(l.quantity), { cultivar: l.cultivar_code, calibre: calibreGroup(l.category_code)!, maturity: l.attributes.maturity.table, harvestSeason: l.harvest_season, tech: l.attributes.tech }, season);
  else await assignInox(tx, s.id, job.id, oilYield(w.reg, l.cultivar_code, l.attributes.maturity.oil, l.quantity).liters, l.cultivar_code, l.harvest_season);
  await reserveLot(tx, { worldId: s.world_id, companyId: s.company_id, lotId: l.id, sourceType: 'ind_job', sourceId: job.id, quantity: l.quantity });
  await pumpQueue(tx, w, s.id, kind.toUpperCase(), at);
  return job.id;
}
/**
 * Divide un lavoro in coda: `fitKg` restano nel lavoro, il resto diventa un nuovo lavoro in coda con la sua quota di riserva
 * del lotto e delle capienze d'uscita (stesse ubicazioni, quote proporzionali). Le somme restano invariate.
 */
async function splitJob(tx: Tx, jobId: string, kg: Decimal, fitKg: Decimal): Promise<string> {
  const rest = kg.minus(fitKg); const f = rest.div(kg);
  const j = await one<{ world_id: string; company_id: string; site_id: string; kind: string; family: string; input_lot_id: string; queued_at: Date; detail: Record<string, unknown> }>(tx,
    'SELECT world_id, company_id, site_id, kind, family, input_lot_id, queued_at, detail FROM ind_jobs WHERE id = $1 FOR UPDATE', [jobId]);
  const n = await one<{ id: string }>(tx, `INSERT INTO ind_jobs(world_id, company_id, site_id, kind, family, input_lot_id, quantity, queued_at, detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [j.world_id, j.company_id, j.site_id, j.kind, j.family, j.input_lot_id, rest.toFixed(6), j.queued_at, JSON.stringify({ cultivar: j.detail.cultivar, category: j.detail.category, splitFrom: jobId, splitReason: 'vita strutturale residua' })]);
  await tx.query('UPDATE ind_jobs SET quantity = $2, detail = detail || $3::jsonb WHERE id = $1', [jobId, fitKg.toFixed(6), JSON.stringify({ splitInto: n.id })]);
  await tx.query(`UPDATE inventory_reservations SET quantity = $3 WHERE lot_id = $1 AND source_type = 'ind_job' AND source_id = $2 AND state = 'active'`, [j.input_lot_id, jobId, fitKg.toFixed(6)]);
  await tx.query(`INSERT INTO inventory_reservations(world_id, company_id, lot_id, source_type, source_id, quantity) VALUES ($1,$2,$3,'ind_job',$4,$5)`, [j.world_id, j.company_id, j.input_lot_id, n.id, rest.toFixed(6)]);
  for (const r of await many<{ id: string; location_id: string; quantity: string }>(tx, `SELECT id, location_id, quantity::text FROM ind_space_reservations WHERE job_id = $1 AND state = 'active' ORDER BY id FOR UPDATE`, [jobId])) {
    const part = D(r.quantity).times(f).toDecimalPlaces(6);
    await tx.query('UPDATE ind_space_reservations SET quantity = quantity - $2 WHERE id = $1', [r.id, part.toFixed(6)]);
    await tx.query('INSERT INTO ind_space_reservations(location_id, job_id, quantity) VALUES ($1,$2,$3)', [r.location_id, n.id, part.toFixed(6)]);
  }
  return n.id;
}
/**
 * M12-B03 (UX dei lavori fermi): al primo blocco per liquidità notifica i membri dell'azienda con costo e liquidità e
 * programma una verifica periodica (`clock.market_update_h`). Quando la liquidità propria copre il costo, notifica che il
 * blocco è risolvibile e smette di verificare; il riavvio resta un'azione del giocatore («Riavvia coda»).
 */
async function notifyJobBlock(tx: Tx, w: WorldV3522, i: { companyId: string; siteId: string; jobId: string; family: string; costEur: string; availEur: string; at: Date }) {
  await notifyMembers(tx, w.id, i.companyId, 'IND_JOB_BLOCKED', `Lavorazione ${i.family} ferma: servono ${i.costEur} € di liquidità propria, disponibili ${i.availEur} €`, { siteId: i.siteId, jobId: i.jobId }, i.at);
  const next = new Date(i.at.getTime() + w.reg.param<number>('clock.market_update_h') * H_MS);
  await scheduleEvent(tx, { worldId: w.id, companyId: i.companyId, type: 'IND_QUEUE_RECHECK', ...eventSpec('IND_QUEUE_RECHECK'), executeAt: next, payload: { siteId: i.siteId, jobId: i.jobId, companyId: i.companyId }, idempotencyKey: `ind-recheck:${i.jobId}:${next.toISOString()}` });
}
async function notifyMembers(tx: Tx, worldId: string, companyId: string, type: string, message: string, payload: Record<string, unknown>, at: Date) {
  for (const m of await many<{ user_id: string }>(tx, 'SELECT user_id FROM company_members WHERE company_id = $1', [companyId]))
    await tx.query(`INSERT INTO notifications(world_id, company_id, user_id, type, message, payload, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [worldId, companyId, m.user_id, type, message, JSON.stringify(payload), at]);
}
export async function queueRecheck(tx: Tx, w: WorldV3522, p: { siteId: string; jobId: string; companyId: string }, at: Date): Promise<void> {
  const j = await maybeOne<{ status: string; blocked_reason: string | null; family: string }>(tx, 'SELECT status, blocked_reason, family FROM ind_jobs WHERE id = $1', [p.jobId]);
  if (!j || j.status !== 'queued' || !j.blocked_reason?.startsWith('Liquidità insufficiente')) return; // già ripartito o bloccato per altro
  const cost = D(/\(([\d.]+) €\)/.exec(j.blocked_reason)?.[1] ?? '0');
  const avail = await lockOwnCash(tx, p.companyId);
  if (avail.gte(cost)) { await notifyMembers(tx, w.id, p.companyId, 'IND_JOB_RESOLVABLE', `Lavorazione ${j.family} risolvibile: liquidità ${money(avail)} € ≥ costo ${money(cost)} €. Riavvia la coda della sede.`, { siteId: p.siteId, jobId: p.jobId }, at); return; }
  const next = new Date(at.getTime() + w.reg.param<number>('clock.market_update_h') * H_MS);
  await scheduleEvent(tx, { worldId: w.id, companyId: p.companyId, type: 'IND_QUEUE_RECHECK', ...eventSpec('IND_QUEUE_RECHECK'), executeAt: next, payload: p, idempotencyKey: `ind-recheck:${p.jobId}:${next.toISOString()}` });
}
/** Avvia il prossimo lavoro della famiglia se le macchine sono libere: capacità combinata, cassa prenotata, evento di fine. */
export async function pumpQueue(tx: Tx, w: WorldV3522, siteId: string, family: string, at: Date): Promise<void> {
  if (await maybeOne(tx, `SELECT 1 FROM ind_jobs WHERE site_id = $1 AND family = $2 AND status = 'running' AND kind IN ('cr','fr')`, [siteId, family])) return;
  const j = await maybeOne<{ id: string; company_id: string; world_id: string; quantity: string; input_lot_id: string }>(tx,
    `SELECT id, company_id, world_id, quantity::text, input_lot_id FROM ind_jobs WHERE site_id = $1 AND family = $2 AND status = 'queued' ORDER BY seq LIMIT 1 FOR UPDATE`, [siteId, family]);
  if (!j) return;
  const all = await machines(tx, siteId, family);
  if (familyRate(w, all).lte(0)) { await tx.query('UPDATE ind_jobs SET blocked_reason = $2 WHERE id = $1', [j.id, `Nessuna macchina ${family} operativa nella sede`]); return; }
  const kg = D(j.quantity);
  // Master §16: nessun lavoro che non possa concludersi entro la vita strutturale residua. Si escludono le macchine che non
  // finirebbero; se nessuna può finire, il lavoro è diviso (sicurezza del WIP): la macchina con più capacità residua lavora
  // la parte che conclude entro la propria vita, il resto torna in coda come nuovo lavoro (input e capienze ripartiti).
  const fitsAll = (set: Mach[]) => { const r = familyRate(w, set); return r.gt(0) && set.every((m) => jobFitsResidualLife(w.reg, w.clock, { family: m.family, level: m.level, usedH: m.structural_used_h }, kg.div(r))); };
  let ms = all;
  while (ms.length && !fitsAll(ms)) {
    const r = familyRate(w, ms);
    const next = ms.filter((m) => jobFitsResidualLife(w.reg, w.clock, { family: m.family, level: m.level, usedH: m.structural_used_h }, kg.div(r)));
    ms = next.length === ms.length ? [] : next;
  }
  if (!ms.length) {
    const capKg = (m: Mach) => machRate(w, m).times(residualWorkH(w.reg, m.family, m.structural_used_h).div(workHForRealH(w.reg, w.clock, m.family, m.level, 1)));
    const best = all.reduce((x, y) => (capKg(y).gt(capKg(x)) ? y : x));
    const fitKg = capKg(best).toDecimalPlaces(3, Decimal.ROUND_DOWN);
    if (fitKg.lt(1)) { await markEndOfLife(tx, best.id, at, 'Vita strutturale residua inferiore a 1 kg di lavorazione'); return pumpQueue(tx, w, siteId, family, at); }
    await splitJob(tx, j.id, kg, fitKg);
    return pumpQueue(tx, w, siteId, family, at);
  }
  const rate = familyRate(w, ms);
  const share = (m: Mach) => machRate(w, m).div(rate);
  let cost: Decimal;
  if (family === 'CR') cost = ms.reduce((s, m) => { const c = crCost(w.reg, m.level, kg.times(share(m))); return s.plus(inDirect(w, m, c.crEur)).plus(c.washEur); }, D(0));
  else {
    const l = await one<FreshLot>(tx, `SELECT ${FRESH_COLS} FROM inventory_lots WHERE id = $1`, [j.input_lot_id]);
    const liters = oilYield(w.reg, l.cultivar_code, l.attributes.maturity!.oil, kg).liters;
    const s = await one<{ oil_filter: boolean }>(tx, 'SELECT oil_filter FROM ind_sites WHERE id = $1', [siteId]);
    cost = ms.reduce((acc, m) => { const c = frCost(w.reg, m.level, kg.times(share(m)), liters.times(share(m)), s.oil_filter); return acc.plus(inDirect(w, m, c.frEur)).plus(c.filterEur); }, D(0));
  }
  cost = cost.toDecimalPlaces(2);
  const avail = await lockOwnCash(tx, j.company_id);
  if (avail.lt(cost)) {
    const reason = `Liquidità insufficiente per il costo di processo (${money(cost)} €)`;
    const prev = await one<{ r: string | null }>(tx, 'SELECT blocked_reason AS r FROM ind_jobs WHERE id = $1', [j.id]);
    await tx.query('UPDATE ind_jobs SET blocked_reason = $2 WHERE id = $1', [j.id, reason]);
    if (prev.r !== reason) await notifyJobBlock(tx, w, { companyId: j.company_id, siteId, jobId: j.id, family, costEur: money(cost), availEur: money(avail), at });
    return;
  }
  const res = cost.gt(0) ? await reserveCashV3522(tx, { worldId: j.world_id, companyId: j.company_id, sourceType: 'ind_job', sourceId: j.id, amount: money(cost) }) : null;
  const realH = kg.div(rate); const end = new Date(at.getTime() + Math.ceil(realH.toNumber() * H_MS));
  await tx.query(`UPDATE ind_jobs SET status = 'running', start_at = $2, end_at = $3, cost_eur = $4, cash_reservation_id = $5, blocked_reason = NULL, detail = detail || $6::jsonb WHERE id = $1`,
    [j.id, at, end, money(cost), res, JSON.stringify({ machines: ms.map((m) => m.id), ratePerRealH: rate.toNumber(), realH: realH.toNumber() })]);
  await scheduleEvent(tx, { worldId: j.world_id, companyId: j.company_id, type: 'IND_JOB_COMPLETE', ...eventSpec('IND_JOB_COMPLETE'), executeAt: end, payload: { jobId: j.id }, idempotencyKey: `ind-job:${j.id}` });
}
/** Completamento CR/FR: consumo dell'input riservato, output nelle capienze prenotate, costi capitalizzati, genealogia, usura. */
export async function completeIndustryJob(tx: Tx, jobId: string, at: Date): Promise<boolean> {
  const j = await maybeOne<{ id: string; world_id: string; company_id: string; site_id: string; kind: string; family: string; input_lot_id: string; quantity: string; status: string; start_at: Date; cost_eur: string; detail: { machines?: string[]; realH?: number; secondary?: SecondaryDetail } }>(tx,
    `SELECT id, world_id, company_id, site_id, kind, family, input_lot_id, quantity::text, status, start_at, cost_eur::text, detail FROM ind_jobs WHERE id = $1 FOR UPDATE`, [jobId]);
  if (!j || j.status !== 'running' || j.kind === 'pack') return false; // i confezionamenti hanno il proprio completamento (packaging.ts)
  if (j.kind === 'secondary') return completeSecondary(tx, j as never, at);
  const w = await loadWorldV3522(tx, j.world_id);
  const ms = (await many<Mach>(tx, `SELECT id, family, level, condition::text, structural_used_h::text, technical_eur::text, in_level, coalesce((SELECT r.level FROM rd_levels r WHERE r.company_id = ind_assets.company_id AND r.area = 'IN'), 0) AS rd_in FROM ind_assets WHERE id = ANY($1::uuid[])`, [j.detail.machines ?? []]));
  const millCondition = ms.length ? ms.reduce((s, m) => s + (Number(m.condition) / 100) * structuralCapacityFactor(w.reg, usedFraction(w, m)).toNumber(), 0) / ms.length : 1;
  const workH = await chargeWork(tx, w, ms, D(j.detail.realH ?? 0), at);
  const l = await one<FreshLot>(tx, `SELECT ${FRESH_COLS} FROM inventory_lots WHERE id = $1`, [j.input_lot_id]);
  const ev = `ind-job:${j.id}`;
  await lockOwnCash(tx, j.company_id);
  if (D(j.cost_eur).gt(0)) {
    await consumeCashReservation(tx, j.company_id, 'ind_job', j.id, j.cost_eur);
    await postEntry(tx, { companyId: j.company_id, eventId: ev, postingKey: 'process', effectiveAt: at, description: j.kind === 'cr' ? 'Crivellatura, lavaggio e selezione (capitalizzati)' : 'Molitura (capitalizzata nel lotto d’olio)',
      lines: [{ accountCode: INVENTORY_ACCOUNT, debit: j.cost_eur }, { accountCode: ACCOUNT.CASH, credit: j.cost_eur }] });
  }
  const consumed = await consumeReservedLot(tx, { companyId: j.company_id, lotId: l.id, sourceType: 'ind_job', sourceId: j.id, quantity: j.quantity, eventId: ev, at });
  const value = D(consumed.value).plus(j.cost_eur);
  const resv = await many<{ id: string; location_id: string; quantity: string }>(tx, `SELECT id, location_id, quantity::text FROM ind_space_reservations WHERE job_id = $1 AND state = 'active' ORDER BY id`, [j.id]);
  const q = decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, at);
  const outputs: Array<{ lotId: string; qty: number }> = [];
  if (j.kind === 'cr') {
    const total = resv.reduce((s, r) => s.plus(r.quantity), D(0));
    for (const r of resv) {
      const v = value.times(r.quantity).div(total).toDecimalPlaces(4);
      const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'FRESH_OLIVES',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [j.world_id, j.company_id, r.location_id, l.category_code, r.quantity, v.toString(), q.toFixed(4), at, l.decay_per_hour, l.produced_at, l.cultivar_code, l.harvest_season,
          JSON.stringify({ ...l.attributes, status: 'in_silo', calibre: calibreGroup(l.category_code), sortedAt: at.toISOString(), jobId: j.id })]);
      await produced(tx, j, lot.id, r.quantity, v, q, ev, at, l.id, 'kg');
      outputs.push({ lotId: lot.id, qty: Number(r.quantity) });
    }
  } else {
    const waitingH = Math.max(0, j.start_at.getTime() - l.produced_at.getTime()) / H_MS;
    const dmg = Number(l.decay_per_hour) / w.reg.param<number>('agriculture.harvest.fresh_decay_real_h');
    // Riproducibilità (M07-S02): rumore analitico dal seed del mondo e dall'ordinale della molitura nel mondo, non
    // dall'UUID casuale del lavoro → stesso seed e stesse decisioni, stessa analisi; seed diversi, analisi diverse.
    const ord = await one<{ seed: string; n: string }>(tx, `SELECT w.seed, (SELECT count(*) FROM ind_jobs x WHERE x.world_id = w.id AND x.kind = 'fr' AND x.seq <= (SELECT seq FROM ind_jobs WHERE id = $1))::text AS n FROM worlds w WHERE w.id = $2`, [j.id, j.world_id]);
    const gen = { lotKey: `${ord.seed}:mill:${ord.n}`, cultivar: l.cultivar_code, health: Number(l.attributes.health), freshDecayPerH: w.reg.param<number>('agriculture.harvest.fresh_decay_real_h'), damageMultiplier: dmg, waitingH, millCondition, maturity: l.attributes.maturity!.oil };
    const a = generateOilLot(w.reg, gen); const Q = oilQuality(w.reg, a);
    const y = oilYield(w.reg, l.cultivar_code, l.attributes.maturity!.oil, j.quantity);
    const total = resv.reduce((s, r) => s.plus(r.quantity), D(0));
    for (const r of resv) {
      const liters = y.liters.times(r.quantity).div(total); const v = value.times(r.quantity).div(total).toDecimalPlaces(4);
      const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'${OIL_PRODUCT}',$4,'l',$5,$6,$7,$8,0,$8,$9,$10,$11) RETURNING id`,
        [j.world_id, j.company_id, r.location_id, Q.cls, liters.toFixed(6), v.toString(), Q.q.toFixed(4), at, l.cultivar_code, l.harvest_season,
          JSON.stringify({ analysis: a, cls: Q.cls, mode: 'inox_ordinary', generation: { ...gen, massFraction: y.massFraction, residueKg: y.residueKg.toNumber() }, origin: { freshLotId: l.id, plotId: l.attributes.plotId ?? null }, jobId: j.id })]);
      await produced(tx, j, lot.id, liters.toFixed(6), v, Q.q, ev, at, l.id, 'kg');
      outputs.push({ lotId: lot.id, qty: liters.toNumber() });
    }
  }
  await tx.query(`UPDATE ind_space_reservations SET state = 'consumed' WHERE job_id = $1 AND state = 'active'`, [j.id]);
  await tx.query(`UPDATE ind_jobs SET status = 'completed', work_h = $2, detail = detail || $3::jsonb WHERE id = $1`, [j.id, workH.toFixed(4), JSON.stringify({ outputs, inputValueEur: consumed.value, qualityAtStart: q })]);
  await pumpQueue(tx, w, j.site_id, j.family, at);
  return true;
}
async function produced(tx: Tx, j: { world_id: string; company_id: string }, lotId: string, qty: string, value: Decimal, q: number, ev: string, at: Date, parent: string, parentUnit: string) {
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`,
    [j.world_id, j.company_id, ev, lotId, qty, value.toString(), Math.max(0, Math.min(100, q)).toFixed(4), at]);
  await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [parent, lotId, qty, parentUnit]);
}
/** Riprova i lavori fermi (macchine tornate operative, cassa disponibile). */
export async function resumeQueue(pool: pg.Pool, i: { worldId: string; companyId: string; siteId: string; now: Date }) {
  return withTx(pool, async (tx) => { const s = await site(tx, i.worldId, i.companyId, i.siteId, true); const w = await loadWorldV3522(tx, i.worldId); for (const f of ['CR', 'FR']) await pumpQueue(tx, w, s.id, f, i.now); return { ok: true }; });
}
export async function setIntakePolicy(pool: pg.Pool, i: { worldId: string; companyId: string; siteId: string; policy: 'table' | 'oil' | 'both'; oilFilter?: boolean }) {
  return withTx(pool, async (tx) => {
    const s = await site(tx, i.worldId, i.companyId, i.siteId, true);
    await tx.query('UPDATE ind_sites SET intake_policy = $2, oil_filter = coalesce($3, oil_filter), version = version + 1 WHERE id = $1', [s.id, i.policy, i.oilFilter ?? null]);
    return { policy: i.policy };
  });
}
export async function queueView(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  const s = await site(q, worldId, companyId, siteId); const w = await loadWorldV3522(q, worldId);
  const fam = async (f: string) => { const ms = await machines(q, s.id, f); return { family: f, machines: ms.length, ratePerRealH: familyRate(w, ms).toNumber() }; };
  const families = [await fam('CR'), await fam('FR')];
  const jobs = await many<{ id: string; kind: string; family: string; quantity: string; status: string; queued_at: Date; start_at: Date | null; end_at: Date | null; cost_eur: string; blocked_reason: string | null; detail: Record<string, unknown>; harvest_season: number | null; origin_region_id: string | null; expires_at: Date | null; attributes: { maturity?: unknown; tech?: string; method?: string; origin?: unknown; districtId?: string } | null }>(q,
    `SELECT j.id, j.kind, j.family, j.quantity::text, j.status, j.queued_at, j.start_at, j.end_at, j.cost_eur::text, j.blocked_reason, j.detail, l.harvest_season, l.origin_region_id, l.expires_at, l.attributes
       FROM ind_jobs j LEFT JOIN inventory_lots l ON l.id=j.input_lot_id
       WHERE j.site_id=$1 AND j.kind IN ('cr','fr') AND (j.status <> 'completed' OR j.id IN (
         SELECT x.id FROM ind_jobs x WHERE x.site_id=$1 AND x.kind IN ('cr','fr') AND x.status='completed' AND x.end_at > $2::timestamptz - interval '48 hours' ORDER BY x.seq DESC LIMIT 100
       )) ORDER BY j.seq DESC`, [s.id, now]);
  const activeGroups = operationalGroups(jobs.filter(j => j.status !== 'completed').map(j => ({ id: j.id,
    key: [j.family, j.status, j.blocked_reason, j.detail.cultivar, j.detail.category, j.harvest_season ?? j.id, j.attributes?.maturity ?? j.id, j.attributes?.tech ?? j.id, j.attributes?.method ?? null, j.origin_region_id, j.expires_at, j.attributes?.origin ?? null, j.attributes?.districtId ?? null], quantity: j.quantity, available: '0', value: j.cost_eur })));
  const backlog = (f: string) => jobs.filter((j) => j.family === f && j.status !== 'completed').reduce((a, j) => a + Number(j.quantity), 0);
  return {
    siteId: s.id, districtId: s.district_id, intakePolicy: s.intake_policy, oilFilter: s.oil_filter,
    families: families.map((f) => ({ ...f, backlogKg: backlog(f.family), backlogRealH: f.ratePerRealH > 0 ? backlog(f.family) / f.ratePerRealH : null })),
    activeGroups,
    jobs: jobs.map((j) => ({ id: j.id, kind: j.kind, family: j.family, kg: Number(j.quantity), status: j.status, queuedAt: j.queued_at.toISOString(), startAt: j.start_at?.toISOString() ?? null, endAt: j.end_at?.toISOString() ?? null,
      costEur: j.cost_eur, harvestSeason: j.harvest_season, maturity: j.attributes?.maturity ?? null, blockedReason: j.blocked_reason, cultivar: j.detail.cultivar ?? null, category: j.detail.category ?? null, outputs: j.detail.outputs ?? null })),
    notes: ['Le olive conferite entrano in coda automaticamente secondo la politica della sede: mensa → crivellatrice e vasche, olio → frantoio e inox.', 'La capienza d’uscita è prenotata all’ingresso: nessun deposito fresco implicito.'],
  };
}

/** Destinazione «stabilimento proprio» per il conferimento M03: sede attiva nello stesso distretto con la linea adatta. */
registerFreshDestination({ key: 'own_facility', label: 'Sede integrata o frantoio proprio', module: 'M04',
  availability: async (q, companyId, districtId, lot) => {
    const sites = await many<SiteRow & { cr: string; fr: string }>(q, `SELECT s.id, s.world_id, s.company_id, s.district_id, s.tenure, s.status, s.production_level, s.intake_policy, s.oil_filter,
        (SELECT count(*) FROM ind_assets a WHERE a.site_id = s.id AND a.family = 'CR' AND a.status <> 'retired')::text AS cr, (SELECT count(*) FROM ind_assets a WHERE a.site_id = s.id AND a.family = 'FR' AND a.status <> 'retired')::text AS fr
      FROM ind_sites s WHERE s.company_id = $1 AND s.status = 'active' ORDER BY s.is_hq DESC, s.acquired_at, s.id`, [companyId]);
    if (!sites.length) return { status: 'unavailable', reason: 'Nessuno stabilimento attivo: acquista, affitta o costruisci una sede (OE-016)' };
    const local = sites.filter((s) => s.district_id === districtId);
    if (!local.length) return { status: 'unavailable', reason: 'Stabilimento in un altro distretto: trasporto non quotabile senza matrice delle distanze (logistics.distance_matrix_km)' };
    const cat = lot?.category;
    const eligible = local.filter((s) => !lot?.excludeSiteIds?.includes(s.id) && (!lot?.preferredSiteId || lot.preferredSiteId===s.id) && (cat ? routeOf(s, cat) === 'cr' ? s.cr !== '0' : routeOf(s, cat) === 'fr' ? s.fr !== '0' : false : s.cr !== '0' || s.fr !== '0'));
    for (const fit of eligible) {const locationId=await intakeLocation(q,fit);if(locationId)return {status:'available',reason:null,locationId,siteId:fit.id};}
    return { status: 'unavailable', reason: cat && calibreGroup(cat) ? 'Serve una crivellatrice (CR) nella sede e la politica d’ingresso mensa' : 'Serve un frantoio (FR) nella sede e la politica d’ingresso olio' };
  },
  onDelivered: async (tx, lotId, at, av) => {
    const s = await one<SiteRow>(tx, 'SELECT id, world_id, company_id, district_id, tenure, status, production_level, intake_policy, oil_filter FROM ind_sites WHERE id = $1', [av.siteId]);
    await enqueueFreshLot(tx, await loadWorldV3522(tx, s.world_id), s, lotId, at);
  } });

// ------------------------------------------------------------------------------------------------ OE-062 / OE-063 vasche e campagne
async function tankLots(q: Queryable, loc: string) {
  return many<FreshLot & { product_code: string; expires_at: Date | null }>(q, `SELECT ${FRESH_COLS}, product_code, expires_at FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0 ORDER BY produced_at, id`, [loc]);
}
// A campaign may only select tanks whose entire contents are compatible and unreserved.
function tankCampaignMethods(w: WorldV3522, t: Tank, lots: Awaited<ReturnType<typeof tankLots>>, season: number, pendingKg: number) {
  if (t.asset_status !== 'active' || t.status !== 'filling' || !t.cultivar || !t.maturity || pendingKg > 0 || (t.campaign_season ?? 0) >= season || !lots.length) return [];
  if (lots.some(l => l.product_code !== 'FRESH_OLIVES' || D(l.reserved_quantity).gt(0))) return [];
  return TABLE_METHODS.filter(method => lots.every(l => campaignBlock(w.reg, { method, cultivar: t.cultivar!, maturity: t.maturity as TableMaturity, tech: l.attributes.tech }) === null));
}
export async function siloMatrix(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  const s = await site(q, worldId, companyId, siteId); const w = await loadWorldV3522(q, worldId);
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const tanks = (await siloTanks(q, s.id)).map((t) => ({ ...t }));
  for (const t of tanks) if (t.status === 'mature') { // vasca matura svuotata: mostrata vuota (rilasciata al prossimo riempimento)
    const has = await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0`, [t.location_id]);
    if (Number(has.n) === 0) { t.status = 'empty'; t.cultivar = null as never; t.calibre = null as never; t.maturity = null as never; }
  }
  const out = [];
  for (const t of tanks) {
    const lots = await tankLots(q, t.location_id);
    const pending = await one<{ r: string }>(q, `SELECT coalesce(sum(quantity),0)::text AS r FROM ind_space_reservations WHERE location_id = $1 AND state = 'active'`, [t.location_id]);
    const kg = lots.reduce((a, l) => a + Number(l.quantity), 0);
    const availableKg = t.status === 'maturing' ? 0 : lots.reduce((a, l) => a + (l.attributes.wip || (l.expires_at && l.expires_at <= now) ? 0 : Math.max(0, Number(l.quantity) - Number(l.reserved_quantity))), 0);
    const compatibleMethods = tankCampaignMethods(w, t, lots, season, Number(pending.r));
    const state = t.asset_status === 'end_of_life' ? 'fine vita (solo travaso)' : t.status === 'empty' ? 'vuoto' : t.status === 'maturing' ? 'in maturazione' : t.status === 'mature' ? 'maturo' : Number(pending.r) > 0 ? 'in riempimento · fresche, decadimento attivo' : (t.campaign_season ?? 0) >= season ? 'campagna già svolta' : 'crivellate in attesa · decadimento attivo fino all’avvio';
    const quality = (l: typeof lots[number]) => l.product_code === TABLE_PRODUCT ? tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), (now.getTime() - l.last_quality_at.getTime()) / H_MS) : decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, now);
    const groups = operationalGroups(lots.map(l => ({ id: l.id, key: [t.location_id, l.product_code, l.category_code, l.cultivar_code, l.harvest_season ?? l.id, l.attributes.calibre ?? t.calibre, l.attributes.maturity ?? l.id, l.attributes.tech ?? l.id, l.attributes.method ?? null, l.attributes.product ?? null, l.attributes.districtId ?? null, l.attributes.treatedAt ?? null, l.attributes.origin ?? null, l.decay_per_hour, !!l.attributes.wip, l.expires_at, D(l.reserved_quantity).gt(0)], quantity: l.quantity,
      available: t.status === 'maturing' || l.attributes.wip || (l.expires_at && l.expires_at <= now) ? '0' : D(l.quantity).minus(l.reserved_quantity).toFixed(6), value: l.book_value, quality: quality(l) })));
    out.push({ groups, locationId: t.location_id, ord: t.ord, cultivar: t.cultivar, calibre: t.calibre, maturity: t.maturity, status: t.status, state, capacityKg: Number(t.capacity), kg, availableKg, compatibleMethods, pendingKg: Number(pending.r), campaignSeason: t.campaign_season,
      lots: lots.map((l) => ({ id: l.id, product: l.product_code, category: l.category_code, kg: Number(l.quantity), availableKg: t.status === 'maturing' || l.attributes.wip || (l.expires_at && l.expires_at <= now) ? 0 : Math.max(0, Number(l.quantity) - Number(l.reserved_quantity)), bookValueEur: D(l.book_value).toFixed(2), q: l.product_code === TABLE_PRODUCT ? tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), (now.getTime() - l.last_quality_at.getTime()) / H_MS) : decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, now),
        method: l.product_code === TABLE_PRODUCT ? (l.attributes.method ?? null) : null, product_name: l.attributes.product ?? null, wip: !!l.attributes.wip, expiresAt: l.expires_at?.toISOString() ?? null, harvestSeason: l.harvest_season })) });
  }
  return { siteId: s.id, seasonNo: season, tanks: out, methods: TABLE_METHODS.map((m) => ({ method: m, ...methodCfg(w.reg, m) })), recipePaths: w.reg.param<Record<string, Record<string, string[]>>>('mensa.recipe_paths') };
}
export interface CampaignRequest { siteId: string; method: string; cultivar: string; calibre: string; tankCount: number }
async function campaignPlan(q: Queryable, w: WorldV3522, s: SiteRow, r: CampaignRequest, now: Date, lock = false) {
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const tanks = (await siloTanks(q, s.id, lock)).filter((t) => t.asset_status === 'active' && t.status === 'filling' && t.cultivar === r.cultivar && t.calibre === r.calibre && (t.campaign_season ?? 0) < season);
  const ready = [];
  const incompatibleReasons = new Set<string>();
  for (const t of tanks) {
    const pend = await one<{ r: string }>(q, `SELECT coalesce(sum(quantity),0)::text AS r FROM ind_space_reservations WHERE location_id = $1 AND state = 'active'`, [t.location_id]);
    if (Number(pend.r) > 0) continue; // ancora in riempimento: coda CR non esaurita per questa vasca
    const lots = await tankLots(q, t.location_id);
    const kg = lots.reduce((a, l) => a.plus(l.quantity), D(0));
    if (!kg.gt(0)) continue;
    if (tankCampaignMethods(w, t, lots, season, Number(pend.r)).some(m => m === r.method)) {
      ready.push({ t, lots, kg });
    } else if (t.cultivar && t.maturity && lots.every(l => l.product_code === 'FRESH_OLIVES' && D(l.reserved_quantity).eq(0))) {
      // Vasca pronta, ma metodo incompatibile: mostra il motivo del motore, senza allentare alcuna guardia.
      for (const l of lots) {
        const reason = campaignBlock(w.reg, { method: r.method, cultivar: t.cultivar, maturity: t.maturity as TableMaturity, tech: l.attributes.tech });
        if (reason) incompatibleReasons.add(reason);
      }
    }
  }
  const chosen = ready.slice(0, Math.max(0, Math.floor(r.tankCount)));
  const maturity = (chosen[0]?.t.maturity ?? tanks[0]?.maturity ?? 'green') as TableMaturity;
  const blocked = chosen.length === 0 ? ([...incompatibleReasons].join('; ') || 'Nessuna vasca pronta e compatibile con il metodo scelto (maturazione, cultivar, tecnologia e riserve)') : chosen.length < r.tankCount ? `Solo ${chosen.length} vasche compatibili pronte` : null;
  const kg = chosen.reduce((a, c) => a.plus(c.kg), D(0));
  return { season, chosen, available: ready.length, maturity, blocked, quote: kg.gt(0) ? campaignQuote(w.reg, r.method, kg) : null };
}
export async function previewCampaign(q: Queryable, worldId: string, companyId: string, r: CampaignRequest, now: Date) {
  const s = await site(q, worldId, companyId, r.siteId); const w = await loadWorldV3522(q, worldId);
  const p = await campaignPlan(q, w, s, r, now);
  return { tanks: p.chosen.map((c) => ({ locationId: c.t.location_id, ord: c.t.ord, kg: c.kg.toNumber() })), availableTanks: p.available, maturity: p.maturity, blocked: p.blocked,
    quote: p.quote ? { kg: p.quote.kg.toNumber(), outputKg: p.quote.outputKg.toNumber(), wasteKg: p.quote.wasteKg.toNumber(), costEur: money(p.quote.costEur), durationH: p.quote.durationH, readyAt: new Date(now.getTime() + p.quote.durationH * H_MS).toISOString(), expiryMonth: p.quote.expiryMonth } : null,
    notes: r.method === 'CA' ? ['Californiana: prodotto WIP non commerciabile prima di CF→ST (OE-065).'] : [] };
}
/** Un'unica autorizzazione per N vasche compatibili: lotti riservati, cassa prenotata, flag di campagna dell'annata. */
export async function startCampaign(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; request: CampaignRequest; idempotencyKey: string; now: Date; expectedCostEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; site_id: string }>(tx, 'SELECT id, site_id FROM ind_campaigns WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.site_id !== i.request.siteId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, campaignId: prev.id }; }
    const s = await site(tx, i.worldId, i.companyId, i.request.siteId, true); activeSite(s);
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const p = await campaignPlan(tx, w, s, i.request, i.now, true);
    if (p.blocked || !p.quote) throw blockedError('CAMPAIGN', p.blocked ?? 'Nessuna vasca');
    if (i.expectedCostEur && i.expectedCostEur !== money(p.quote.costEur)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const readyAt = new Date(i.now.getTime() + p.quote.durationH * H_MS);
    const c = await one<{ id: string }>(tx, `INSERT INTO ind_campaigns(world_id, company_id, site_id, season_no, method, cultivar, calibre, tank_ids, kg, output_kg, cost_eur, started_at, ready_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [i.worldId, i.companyId, s.id, p.season, i.request.method, i.request.cultivar, i.request.calibre, p.chosen.map((x) => x.t.location_id), p.quote.kg.toFixed(6), p.quote.outputKg.toFixed(6), money(p.quote.costEur), i.now, readyAt, i.idempotencyKey]);
    const res = await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'ind_campaign', sourceId: c.id, amount: money(p.quote.costEur) });
    await tx.query('UPDATE ind_campaigns SET cash_reservation_id = $2 WHERE id = $1', [c.id, res]);
    for (const x of p.chosen) {
      for (const l of x.lots) await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: l.id, sourceType: 'ind_campaign', sourceId: c.id, quantity: l.quantity });
      await tx.query(`UPDATE ind_silo_tanks SET status = 'maturing', campaign_season = $2, campaign_id = $3 WHERE location_id = $1`, [x.t.location_id, p.season, c.id]);
    }
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_CAMPAIGN_COMPLETE', ...eventSpec('IND_CAMPAIGN_COMPLETE'), executeAt: readyAt, payload: { campaignId: c.id }, idempotencyKey: `ind-campaign:${c.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_CAMPAIGN_STARTED', aggregateType: 'ind_campaign', aggregateId: c.id, payload: { method: i.request.method, kg: p.quote.kg.toNumber() }, actor: `user:${i.userId}` });
    return { created: true, campaignId: c.id, readyAt: readyAt.toISOString(), costEur: money(p.quote.costEur) };
  });
}
/** Fine campagna: olive trattate nella stessa vasca (resa e scarto), costo capitalizzato, scadenza dal trattamento originale. */
export async function completeCampaign(tx: Tx, campaignId: string, at: Date): Promise<boolean> {
  const c = await maybeOne<{ id: string; world_id: string; company_id: string; method: string; tank_ids: string[]; kg: string; cost_eur: string; status: string; started_at: Date }>(tx,
    `SELECT id, world_id, company_id, method, tank_ids, kg::text, cost_eur::text, status, started_at FROM ind_campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
  if (!c || c.status !== 'maturing') return false;
  const w = await loadWorldV3522(tx, c.world_id); const cfg = methodCfg(w.reg, c.method); const ev = `ind-campaign:${c.id}`;
  await lockOwnCash(tx, c.company_id);
  await consumeCashReservation(tx, c.company_id, 'ind_campaign', c.id, c.cost_eur);
  await postEntry(tx, { companyId: c.company_id, eventId: ev, postingKey: 'process', effectiveAt: at, description: `Campagna di maturazione ${c.method} (capitalizzata)`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: c.cost_eur }, { accountCode: ACCOUNT.CASH, credit: c.cost_eur }] });
  const expires = new Date(at.getTime() + cfg.expiry_month * w.clock.monthRealH.toNumber() * H_MS);
  // Prepare all inputs before changing stock, and distribute the cost exactly to 4 decimal places.
  const inputs = await many<FreshLot & { origin_region_id: string | null; ext_cost_eur: string; ext_unit_eur: string }>(tx,
    `SELECT ${FRESH_COLS}, origin_region_id, ext_cost_eur::text, ext_unit_eur::text FROM inventory_lots l
     WHERE location_id = ANY($1::uuid[]) AND company_id = $2 AND status = 'available' AND quantity > 0
       AND EXISTS (SELECT 1 FROM inventory_reservations r WHERE r.lot_id = l.id AND r.source_id = $3 AND r.state = 'active')
     ORDER BY location_id,id FOR UPDATE OF l`, [c.tank_ids, c.company_id, c.id]);
  if (!inputs.length || !inputs.reduce((sum,l)=>sum.plus(l.quantity),D(0)).eq(c.kg)) throw new Error('Campagna: riserve non quadrate');
  type Component = { l: typeof inputs[number]; kg: Decimal; value: Decimal; q0: number; waste: Decimal };
  const groups = new Map<string, Component[]>();
  let allocated = D(0); let cumulativeKg = D(0); let allocatedOutput = D(0);
  for (const [index,l] of inputs.entries()) {
    const r = await consumeReservedLot(tx, { companyId: c.company_id, lotId: l.id, sourceType: 'ind_campaign', sourceId: c.id, quantity: l.quantity, eventId: ev, at });
    // Ripartizione cumulativa: anche migliaia di lotti non generano differenze di arrotondamento.
    cumulativeKg = cumulativeKg.plus(l.quantity);
    const cumulative = index === inputs.length - 1 ? D(c.cost_eur) : D(c.cost_eur).times(cumulativeKg).div(c.kg).toDecimalPlaces(4);
    const value = D(r.value).plus(cumulative.minus(allocated)); allocated = cumulative;
    const cumulativeOutput = cumulativeKg.times(cfg.yield).toDecimalPlaces(6);
    const kg = cumulativeOutput.minus(allocatedOutput); allocatedOutput = cumulativeOutput;
    const q0 = decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, c.started_at);
    if (kg.lte(0)) throw new Error('Campagna: output inferiore alla precisione del magazzino');
    // Accorpamento fisico limitato alle nuove produzioni realmente equivalenti. Per merci esterne o metadati incompleti resta il percorso precedente.
    const key = campaignConsolidationKey({lotId:l.id,locationId:l.location_id,cultivar:l.cultivar_code,harvestSeason:l.harvest_season,category:l.category_code,originRegionId:l.origin_region_id,method:c.method,qSnapshot:q0,extCost:l.ext_cost_eur,extUnitCost:l.ext_unit_eur,attributes:l.attributes});
    const members = groups.get(key) ?? []; members.push({l,kg,value,q0,waste:D(l.quantity).minus(kg)}); groups.set(key,members);
  }
  for (const members of groups.values()) {
    const first = members[0]!; const l=first.l; const kg=members.reduce((sum,m)=>sum.plus(m.kg),D(0)); const value=members.reduce((sum,m)=>sum.plus(m.value),D(0));
    const waste=members.reduce((sum,m)=>sum.plus(m.waste),D(0));
    const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes, origin_region_id)
      VALUES ($1,$2,$3,'${TABLE_PRODUCT}',$4,'kg',$5,$6,$7,$8,0,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [c.world_id,c.company_id,l.location_id,c.method,kg.toFixed(6),value.toFixed(4),first.q0.toFixed(4),at,expires,l.cultivar_code,l.harvest_season,
        JSON.stringify({method:c.method, product:'intere',calibre:l.attributes.calibre,maturity:l.attributes.maturity,tech:l.attributes.tech,districtId:l.attributes.districtId,qSnapshot:first.q0,treatedAt:at.toISOString(),wip:c.method==='CA',campaignId:c.id,wasteKg:waste.toNumber(),...(members.length>1 ? {consolidated:true,componentCount:members.length,campaignComponents:members.map(m=>({lotId:m.l.id,inputKg:m.l.quantity,outputKg:m.kg.toFixed(6),bookValueEur:m.value.toFixed(4)}))} : {})}),l.origin_region_id]);
    if (members.length === 1) {
      await produced(tx,c,lot.id,kg.toFixed(6),value,first.q0,ev,at,l.id,'kg');
    } else {
      // Una sola produzione contabile. Conserva la convenzione di lineage delle trasformazioni: quota di output per genitore; la massa di input effettiva è nei componenti.
      await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at)
        VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`,[c.world_id,c.company_id,ev,lot.id,kg.toFixed(6),value.toFixed(4),first.q0.toFixed(4),at]);
      for (const m of members) await tx.query(`INSERT INTO lot_lineage(parent_lot_id,child_lot_id,consumed_quantity,unit) VALUES ($1,$2,$3,'kg')`,[m.l.id,lot.id,m.kg.toFixed(6)]);
    }
  }
  for (const loc of c.tank_ids) await tx.query(`UPDATE ind_silo_tanks SET status = 'mature' WHERE location_id = $1`, [loc]);
  await tx.query(`UPDATE ind_campaigns SET status = 'completed' WHERE id = $1`, [c.id]);
  return true;
}

// ------------------------------------------------------------------------------------------------ OE-064 trasformazioni secondarie
interface SecondaryDetail { method: string; product: string; tankLocationId: string; lotId: string; inKg: number; outKg: number; steps: Array<{ family: string; level: number; realH: number; inKg: number; outKg: number; wasteKg: number; machineIds: string[] }>;
  oil: Array<{ lotId: string; liters: number }>; ingredientEur: string; processEur: string; wasteKg: number }
export interface SecondaryRequest { siteId: string; lotId: string; product: string; kg?: number }
async function secondaryPlan(q: Queryable, w: WorldV3522, s: SiteRow, r: SecondaryRequest, now: Date) {
  const l = await maybeOne<FreshLot & { product_code: string; expires_at: Date | null }>(q, `SELECT ${FRESH_COLS}, product_code, expires_at FROM inventory_lots WHERE id = $1 AND company_id = $2`, [r.lotId, s.company_id]);
  if (!l || l.product_code !== TABLE_PRODUCT || l.status !== 'available') throw new DomainError('NOT_FOUND', 'Lotto di olive trattate inesistente');
  const tank = await maybeOne<{ site_id: string; capacity: string }>(q, `SELECT t.site_id, st.capacity::text FROM ind_silo_tanks t JOIN storage_locations st ON st.id = t.location_id WHERE t.location_id = $1`, [l.location_id]);
  if (!tank || tank.site_id !== s.id) throw new DomainError('NOT_FOUND', 'Lotto non in una vasca di questa sede');
  const method = String(l.attributes.method); const blocked: string[] = [];
  if (l.attributes.product !== 'intere') blocked.push('Trasformazione secondaria solo su olive intere trattate: niente catene ripetute');
  if (l.expires_at && l.expires_at.getTime() <= now.getTime()) blocked.push('Lotto scaduto');
  const path = recipePath(w.reg, method, r.product, l.cultivar_code);
  if ('blocked' in path) return { l, blocked: [path.blocked], plan: null, oil: [] };
  const free = D(l.quantity).minus(l.reserved_quantity); const kg = r.kg ? D(r.kg) : free;
  if (kg.lte(0) || kg.gt(free)) blocked.push(`Quantità fuori disponibilità (${free.toFixed(1)} kg liberi)`);
  const levels: Array<{ family: string; level: number; ids: string[] }> = [];
  const mstate: Array<Mach | undefined> = [];
  for (const f of path.steps) {
    const ms = await machines(q, s.id, f);
    if (!ms.length) blocked.push(`Manca la macchina ${f} nella sede`);
    mstate.push(ms[0]);
    levels.push({ family: f, level: ms[0]?.level ?? 1, ids: ms.slice(0, 1).map((m) => m.id) });
  }
  const chain = secondaryChain(w.reg, w.clock, levels.map((x) => ({ family: x.family, level: x.level })), kg);
  for (const [k, st] of chain.steps.entries()) {
    const m = mstate[k];
    if (m && !jobFitsResidualLife(w.reg, w.clock, { family: m.family, level: m.level, usedH: m.structural_used_h }, st.realH)) blocked.push(`Vita strutturale residua di ${m.family} insufficiente per concludere la catena`);
  }
  const oil: Array<{ lotId: string; liters: number; unitCost: number }> = [];
  if (chain.oilL.gt(0)) {
    let need = chain.oilL.toNumber();
    const lots = await many<{ id: string; quantity: string; reserved_quantity: string; book_value: string; category_code: string }>(q,
      `SELECT l.id, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.category_code FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id JOIN ind_assets a ON a.id = st.asset_ref
        WHERE a.site_id = $1 AND l.product_code = '${OIL_PRODUCT}' AND l.status = 'available' AND l.category_code <> 'lampante' AND l.quantity > l.reserved_quantity ORDER BY l.produced_at, l.id`, [s.id]);
    for (const o of lots) { if (need <= 1e-9) break; const f = Number(o.quantity) - Number(o.reserved_quantity); const t = Math.min(f, need); oil.push({ lotId: o.id, liters: t, unitCost: Number(o.book_value) / Number(o.quantity) }); need -= t; }
    if (need > 1e-6) blocked.push(`Olio insufficiente negli inox della sede: mancano ${need.toFixed(1)} L (nessuna creazione gratuita di olio)`);
  }
  if (chain.outKg.minus(kg).gt(await freeCapacity(q, l.location_id))) blocked.push('Capienza della vasca insufficiente per l’aumento di massa (ingredienti)');
  return { l, blocked, plan: { method, product: r.product, kg, chain, levels }, oil };
}
export async function previewSecondary(q: Queryable, worldId: string, companyId: string, r: SecondaryRequest, now: Date) {
  const s = await site(q, worldId, companyId, r.siteId); const w = await loadWorldV3522(q, worldId);
  const p = await secondaryPlan(q, w, s, r, now); // istante logico del mondo, non l'orologio reale
  const c = p.plan?.chain;
  const oilEur = p.oil.reduce((a, o) => a + o.liters * o.unitCost, 0);
  return { blocked: p.blocked, method: p.plan?.method ?? null, product: r.product,
    chain: c ? { steps: c.steps.map((x) => ({ family: x.family, level: x.level, inKg: x.inKg.toNumber(), outKg: x.outKg.toNumber(), wasteKg: x.wasteKg.toNumber(), processEur: money(x.processEur), ingredientKg: x.ingredientKg.toNumber(), ingredientEur: money(x.ingredientEur), oilL: x.oilL.toNumber(), realH: x.realH.toNumber() })),
      inKg: p.plan!.kg.toNumber(), outKg: c.outKg.toNumber(), wasteKg: c.wasteKg.toNumber(), processEur: money(c.processEur), ingredientEur: money(c.ingredientEur), oilL: c.oilL.toNumber(), oilBookEur: oilEur.toFixed(2), realH: c.realH.toNumber(),
      cashEur: money(c.processEur.plus(c.ingredientEur)) } : null,
    oil: p.oil.map((o) => ({ lotId: o.lotId, liters: o.liters })), paths: w.reg.param<Record<string, Record<string, string[]>>>('mensa.recipe_paths') };
}
export async function startSecondary(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; request: SecondaryRequest; idempotencyKey: string; now: Date; expectedCashEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string }>(tx, 'SELECT id FROM ind_jobs WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, jobId: prev.id };
    const s = await site(tx, i.worldId, i.companyId, i.request.siteId, true); activeSite(s);
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    await tx.query('SELECT 1 FROM inventory_lots WHERE id = $1 FOR UPDATE', [i.request.lotId]);
    const p = await secondaryPlan(tx, w, s, i.request, i.now);
    if (p.blocked.length || !p.plan) throw blockedError('SECONDARY', p.blocked.join('; '));
    const c = p.plan.chain; const cash = c.processEur.plus(c.ingredientEur);
    if (i.expectedCashEur && i.expectedCashEur !== money(cash)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const end = new Date(i.now.getTime() + Math.ceil(c.realH.toNumber() * H_MS));
    const detail: SecondaryDetail = { method: p.plan.method, product: p.plan.product, tankLocationId: p.l.location_id, lotId: p.l.id, inKg: p.plan.kg.toNumber(), outKg: c.outKg.toNumber(),
      steps: c.steps.map((x, k) => ({ family: x.family, level: x.level, realH: x.realH.toNumber(), inKg: x.inKg.toNumber(), outKg: x.outKg.toNumber(), wasteKg: x.wasteKg.toNumber(), machineIds: p.plan!.levels[k]!.ids })),
      oil: p.oil.map((o) => ({ lotId: o.lotId, liters: o.liters })), ingredientEur: money(c.ingredientEur), processEur: money(c.processEur), wasteKg: c.wasteKg.toNumber() };
    const j = await one<{ id: string }>(tx, `INSERT INTO ind_jobs(world_id, company_id, site_id, kind, family, input_lot_id, quantity, status, queued_at, start_at, end_at, cost_eur, detail, idempotency_key)
      VALUES ($1,$2,$3,'secondary',$4,$5,$6,'running',$7,$7,$8,$9,$10,$11) RETURNING id`,
      [i.worldId, i.companyId, s.id, p.plan.levels.map((x) => x.family).join('>'), p.l.id, p.plan.kg.toFixed(6), i.now, end, money(cash), JSON.stringify({ secondary: detail }), i.idempotencyKey]);
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: p.l.id, sourceType: 'ind_job', sourceId: j.id, quantity: p.plan.kg.toFixed(6) });
    for (const o of p.oil) await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: o.lotId, sourceType: 'ind_job', sourceId: j.id, quantity: o.liters.toFixed(6) });
    if (cash.gt(0)) { const res = await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'ind_job', sourceId: j.id, amount: money(cash) }); await tx.query('UPDATE ind_jobs SET cash_reservation_id = $2 WHERE id = $1', [j.id, res]); }
    const growth = c.outKg.minus(p.plan.kg); if (growth.gt(0)) await tx.query(`INSERT INTO ind_space_reservations(location_id, job_id, quantity) VALUES ($1,$2,$3)`, [p.l.location_id, j.id, growth.toFixed(6)]);
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_JOB_COMPLETE', ...eventSpec('IND_JOB_COMPLETE'), executeAt: end, payload: { jobId: j.id }, idempotencyKey: `ind-job:${j.id}` });
    return { created: true, jobId: j.id, endAt: end.toISOString(), cashEur: money(cash) };
  });
}
async function completeSecondary(tx: Tx, j: { id: string; world_id: string; company_id: string; quantity: string; cost_eur: string; detail: { secondary: SecondaryDetail } }, at: Date): Promise<boolean> {
  const d = j.detail.secondary; const w = await loadWorldV3522(tx, j.world_id); const ev = `ind-job:${j.id}`;
  for (const st of d.steps) {
    const ms = await many<Mach>(tx, `SELECT id, family, level, condition::text, structural_used_h::text, technical_eur::text, in_level, coalesce((SELECT r.level FROM rd_levels r WHERE r.company_id = ind_assets.company_id AND r.area = 'IN'), 0) AS rd_in FROM ind_assets WHERE id = ANY($1::uuid[])`, [st.machineIds]);
    await chargeWork(tx, w, ms, D(st.realH), at);
  }
  await lockOwnCash(tx, j.company_id);
  if (D(j.cost_eur).gt(0)) {
    await consumeCashReservation(tx, j.company_id, 'ind_job', j.id, j.cost_eur);
    await postEntry(tx, { companyId: j.company_id, eventId: ev, postingKey: 'process', effectiveAt: at, description: `Trasformazione ${d.method} ${d.product} (processo e ingredienti capitalizzati)`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: j.cost_eur }, { accountCode: ACCOUNT.CASH, credit: j.cost_eur }] });
  }
  const src = await one<FreshLot & { expires_at: Date | null }>(tx, `SELECT ${FRESH_COLS}, expires_at FROM inventory_lots WHERE id = $1`, [d.lotId]);
  const r = await consumeReservedLot(tx, { companyId: j.company_id, lotId: d.lotId, sourceType: 'ind_job', sourceId: j.id, quantity: j.quantity, eventId: ev, at });
  let value = D(r.value).plus(j.cost_eur);
  for (const o of d.oil) value = value.plus((await consumeReservedLot(tx, { companyId: j.company_id, lotId: o.lotId, sourceType: 'ind_job', sourceId: j.id, quantity: o.liters.toFixed(6), eventId: ev, at })).value);
  value = value.toDecimalPlaces(4);
  const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
    VALUES ($1,$2,$3,'${TABLE_PRODUCT}',$4,'kg',$5,$6,$7,$8,0,$9,$10,$11,$12,$13) RETURNING id`,
    [j.world_id, j.company_id, d.tankLocationId, `${d.method}:${d.product}`, d.outKg.toFixed(6), value.toString(), src.quality_score, src.last_quality_at, at, src.expires_at, src.cultivar_code, src.harvest_season,
      JSON.stringify({ ...src.attributes, ...(src.attributes.origin === 'npc_purchase' ? { origin: 'npc_transformed' } : {}), product: d.product, steps: d.steps.map((s) => s.family), wasteKg: d.wasteKg, oilL: d.oil.reduce((a, o) => a + o.liters, 0), secondaryJobId: j.id })]);
  await produced(tx, j, lot.id, d.outKg.toFixed(6), value, Number(src.quality_score), ev, at, d.lotId, 'kg');
  for (const o of d.oil) await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,'l')`, [o.lotId, lot.id, o.liters]);
  await tx.query(`UPDATE ind_space_reservations SET state = 'consumed' WHERE job_id = $1 AND state = 'active'`, [j.id]);
  await tx.query(`UPDATE ind_jobs SET status = 'completed', detail = detail || $2::jsonb WHERE id = $1`, [j.id, JSON.stringify({ outputs: [{ lotId: lot.id, qty: d.outKg }] })]);
  return true;
}

// ------------------------------------------------------------------------------------------------ OE-065 Californiana e ST
export async function previewCaliforniaSt(q: Queryable, worldId: string, companyId: string, i: { siteId: string; lotId: string; formatId: string }) {
  const s = await site(q, worldId, companyId, i.siteId); const w = await loadWorldV3522(q, worldId);
  const l = await maybeOne<{ quantity: string; reserved_quantity: string; attributes: Record<string, unknown>; product_code: string; location_id: string }>(q, `SELECT quantity::text, reserved_quantity::text, attributes, product_code, location_id FROM inventory_lots WHERE id = $1 AND company_id = $2`, [i.lotId, companyId]);
  if (!l || l.product_code !== TABLE_PRODUCT || l.attributes.method !== 'CA') throw new DomainError('NOT_FOUND', 'Lotto Californiana inesistente');
  const blockers: Array<{ reason: string; message: string }> = [];
  if (!['PK01', 'PK02'].includes(i.formatId)) blockers.push({ reason: 'FORMAT', message: 'Californiana solo in confezioni PK01/PK02 (CA prevale sulle righe incompatibili)' });
  const st = await machines(q, s.id, 'ST'); const cf = await machines(q, s.id, 'CF');
  if (!cf.length) blockers.push({ reason: 'NO_LINE', message: 'Manca la confezionatrice CF' });
  if (!st.length) blockers.push({ reason: 'NO_LINE', message: 'Manca lo sterilizzatore ST' });
  const kg = Number(l.quantity) - Number(l.reserved_quantity);
  const stq = st.length ? stQuote(w.reg, w.clock, st[0]!.level, kg) : null;
  // M05 (P0-18): la pipeline CF→ST si autorizza dal confezionamento (OE-022) scegliendo questo lotto; il WIP resta non commerciabile fino a ST completa
  return { kg, wip: true, authorizeVia: 'OE-022', st: stq ? { level: st[0]!.level, batches: stq.batches, batchKg: stq.batchKg, workH: stq.workH.toNumber(), realH: stq.realH.toNumber(), costEur: money(stq.costEur) } : null, authorize: { blocked: blockers },
    rules: ['Obbligo CF→ST anche dopo secondarie compatibili; output finale solo dopo batch ST completo; nessuna doppia sterilizzazione.'] };
}

// ------------------------------------------------------------------------------------------------ OE-066 analisi
export async function oilLotAnalysis(q: Queryable, worldId: string, companyId: string, lotId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  if (!/^[0-9a-f-]{36}$/i.test(lotId)) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
  const l = await maybeOne<{ id: string; quantity: string; book_value: string; last_quality_at: Date; cultivar_code: string; harvest_season: number; expires_at: Date | null; attributes: { analysis?: OilAnalysis; cls?: string; mode?: string; blend?: boolean; generation?: Record<string, unknown>; origin?: Record<string, unknown> }; product_code: string }>(q,
    `SELECT id, quantity::text, book_value::text, last_quality_at, cultivar_code, harvest_season, expires_at, attributes, product_code FROM inventory_lots WHERE id = $1 AND company_id = $2`, [lotId, companyId]);
  if (!l || l.product_code !== OIL_PRODUCT || !l.attributes.analysis) throw new DomainError('NOT_FOUND', 'Lotto d’olio inesistente');
  const elapsed = Math.max(0, now.getTime() - l.last_quality_at.getTime()) / H_MS; const mode = l.attributes.mode ?? 'inox_ordinary';
  const a = ageOil(w.reg, l.attributes.analysis, elapsed, mode); const limit = l.attributes.cls === 'vergine' ? 'vergine' as const : undefined;
  const q0 = oilQuality(w.reg, l.attributes.analysis, limit); const qn = oilQuality(w.reg, a, limit);
  const season = w.reg.param<number>('clock.season_real_h');
  const proj = [0.5, 1, 2].map((k) => { const x = ageOil(w.reg, l.attributes.analysis!, elapsed + k * season, mode); const r = oilQuality(w.reg, x, limit); return { afterAnnate: k, q: r.q, cls: r.cls, phenols: x.phenols, acidity: x.acidity }; });
  return { lotId: l.id, cultivar: l.cultivar_code, harvestSeason: l.harvest_season, liters: Number(l.quantity), bookValueEur: D(l.book_value).toFixed(2), unitCostEurL: Number(l.book_value) / Number(l.quantity),
    blend: !!l.attributes.blend, mode, snapshotAt: l.last_quality_at.toISOString(), atSnapshot: { analysis: l.attributes.analysis, q: q0.q, cls: q0.cls }, now: { analysis: a, q: qn.q, cls: qn.cls, scores: qn.scores, stability: stabilityIndex(w.reg, a) },
    projection: proj, generation: l.attributes.generation ?? null, origin: l.attributes.origin ?? null, genealogy: await lotGenealogy(q, companyId, l.id),
    notes: ['Analisi calcolata dal server (mai dal client); la conservazione è deterministica per segmento dall’istantanea d’ingresso.'] };
}

// ------------------------------------------------------------------------------------------------ OE-067 travaso diretto
export interface TransferRequest { siteId: string; lotId: string; quantity: number; targetLocationId: string }
async function transferPlan(q: Queryable, w: WorldV3522, s: SiteRow, r: TransferRequest) {
  const l = await maybeOne<{ id: string; location_id: string; quantity: string; reserved_quantity: string; book_value: string; product_code: string; cultivar_code: string; harvest_season: number; attributes: Record<string, unknown>; status: string }>(q,
    `SELECT id, location_id, quantity::text, reserved_quantity::text, book_value::text, product_code, cultivar_code, harvest_season, attributes, status FROM inventory_lots WHERE id = $1 AND company_id = $2`, [r.lotId, s.company_id]);
  if (!l || l.status !== 'available') throw new DomainError('NOT_FOUND', 'Lotto inesistente');
  const src = await maybeOne<{ type: string; site_id: string }>(q, `SELECT st.type, a.site_id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE st.id = $1`, [l.location_id]);
  const dst = await maybeOne<{ type: string; site_id: string; status: string }>(q, `SELECT st.type, a.site_id, a.status FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE st.id = $1`, [r.targetLocationId]);
  const blocked: string[] = [];
  if (!src || src.site_id !== s.id) blocked.push('Lotto non in un serbatoio di questa sede');
  if (!dst || dst.site_id !== s.id) blocked.push('Destinazione non in questa sede (fusti/IBC e trasferimenti tra sedi: contenitori M05 e matrice distanze)');
  if (src && dst && src.type !== dst.type) blocked.push('Travaso solo tra serbatoi dello stesso tipo (olio inox → inox, olive vasca → vasca)');
  if (l.location_id === r.targetLocationId) blocked.push('Destinazione uguale all’origine');
  if (dst && dst.status !== 'active') blocked.push(dst.status === 'end_of_life' ? 'Destinazione a fine vita: accetta solo uscite' : 'Destinazione non operativa');
  if (src?.type === 'mensa_silo' && l.product_code !== TABLE_PRODUCT) blocked.push('Olive fresche in vasca: si spostano solo trattate (non riavvia la maturazione)');
  const free = D(l.quantity).minus(l.reserved_quantity);
  if (r.quantity <= 0 || D(r.quantity).gt(free)) blocked.push(`Quantità fuori disponibilità (${free.toFixed(1)} liberi)`);
  if (dst) {
    const others = await many<{ cultivar_code: string; harvest_season: number; product_code: string; category_code: string; attributes: Record<string, unknown> }>(q, `SELECT cultivar_code, harvest_season, product_code, category_code, attributes FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0`, [r.targetLocationId]);
    if (others.some((o) => o.product_code !== l.product_code || o.cultivar_code !== l.cultivar_code || o.harvest_season !== l.harvest_season || !!o.attributes.blend !== !!l.attributes.blend || (l.product_code === TABLE_PRODUCT && o.category_code !== (l as unknown as { category_code: string }).category_code)))
      blocked.push('Destinazione con lotti non compatibili: serve un serbatoio vuoto o con lo stesso prodotto, cultivar e annata');
    if (D(r.quantity).gt(await freeCapacity(q, r.targetLocationId))) blocked.push('Capienza della destinazione insufficiente');
  }
  const cost = transferProcessCost(w.reg, l.product_code === OIL_PRODUCT ? 'oil' : 'olives', r.quantity);
  return { l, blocked, cost, dstType: dst?.type ?? null };
}
export async function previewTransfer(q: Queryable, worldId: string, companyId: string, r: TransferRequest) {
  const s = await site(q, worldId, companyId, r.siteId); const w = await loadWorldV3522(q, worldId);
  const p = await transferPlan(q, w, s, r);
  return { blocked: p.blocked, costEur: money(p.cost), unit: p.l.product_code === OIL_PRODUCT ? 'L' : 'kg', containers: { blocked: { reason: 'MODULE', message: 'Travaso in fusti (PK04) e IBC (PK08): contenitori, depositi e resi con M05' } },
    rules: ['Costo 0,01 €/kg o €/L una sola volta sulla quantità trasferita; esclusi logistica e contenitori.', 'Il travaso non rinnova la scadenza né l’invecchiamento.'] };
}
/** Travaso immediato: consumo dall'origine e nuovo lotto a destinazione con stessa analisi/istantanea, costo capitalizzato. */
export async function transferBulk(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; request: TransferRequest; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string }>(tx, 'SELECT id FROM ind_jobs WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, jobId: prev.id };
    const s = await site(tx, i.worldId, i.companyId, i.request.siteId, true); activeSite(s);
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    await tx.query('SELECT 1 FROM inventory_lots WHERE id = $1 FOR UPDATE', [i.request.lotId]);
    await tx.query('SELECT 1 FROM storage_locations WHERE id = $1 FOR UPDATE', [i.request.targetLocationId]);
    const p = await transferPlan(tx, w, s, i.request);
    if (p.blocked.length) throw blockedError('TRANSFER', p.blocked.join('; '));
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(p.cost)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente');
    const qty = D(i.request.quantity).toFixed(6);
    const j = await one<{ id: string }>(tx, `INSERT INTO ind_jobs(world_id, company_id, site_id, kind, family, input_lot_id, quantity, status, queued_at, start_at, end_at, cost_eur, idempotency_key, detail) VALUES ($1,$2,$3,'transfer',NULL,$4,$5,'completed',$6,$6,$6,$7,$8,$9) RETURNING id`,
      [i.worldId, i.companyId, s.id, p.l.id, qty, i.now, money(p.cost), i.idempotencyKey, JSON.stringify({ to: i.request.targetLocationId })]);
    const ev = `ind-transfer:${j.id}`;
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: p.l.id, sourceType: 'ind_job', sourceId: j.id, quantity: qty });
    const r = await consumeReservedLot(tx, { companyId: i.companyId, lotId: p.l.id, sourceType: 'ind_job', sourceId: j.id, quantity: qty, eventId: ev, at: i.now });
    if (p.cost.gt(0)) await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'process', effectiveAt: i.now, description: 'Travaso diretto sfuso (capitalizzato)', lines: [{ accountCode: INVENTORY_ACCOUNT, debit: money(p.cost) }, { accountCode: ACCOUNT.CASH, credit: money(p.cost) }] });
    const value = D(r.value).plus(p.cost);
    const full = await one<{ category_code: string; unit: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string; harvest_season: number; attributes: Record<string, unknown>; product_code: string }>(tx,
      'SELECT category_code, unit, quality_score::text, last_quality_at, decay_per_hour::text, produced_at, expires_at, cultivar_code, harvest_season, attributes, product_code FROM inventory_lots WHERE id = $1', [p.l.id]);
    const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [i.worldId, i.companyId, i.request.targetLocationId, full.product_code, full.category_code, full.unit, qty, value.toDecimalPlaces(4).toString(), full.quality_score, full.last_quality_at, full.decay_per_hour, full.produced_at, full.expires_at, full.cultivar_code, full.harvest_season,
        JSON.stringify({ ...full.attributes, transferJobId: j.id })]);
    await produced(tx, { world_id: i.worldId, company_id: i.companyId }, lot.id, qty, value, Number(full.quality_score), ev, i.now, p.l.id, full.unit);
    if (p.dstType === 'mensa_silo') {
      const t = await one<{ cultivar: string | null; calibre: string | null; maturity: string | null; campaign_season: number | null }>(tx, 'SELECT cultivar, calibre, maturity, campaign_season FROM ind_silo_tanks WHERE location_id = $1', [p.l.location_id]);
      await tx.query(`UPDATE ind_silo_tanks SET status = 'mature', cultivar = $2, calibre = $3, maturity = $4, campaign_season = greatest(coalesce(campaign_season,0), coalesce($5,0)) WHERE location_id = $1`, [i.request.targetLocationId, t.cultivar, t.calibre, t.maturity, t.campaign_season]);
    }
    return { created: true, jobId: j.id, costEur: money(p.cost), lotId: lot.id };
  });
}

// ------------------------------------------------------------------------------------------------ OE-060 costruzione (3.5.22.4: 100% prenotato, pagamento al completamento)
function constructionGate(w: WorldV3522, l: Levels, pl: number): string | null {
  const u = unlockedLevels(w.reg, pl); const IT = { production: 'produzione', warehouse: 'magazzino', office: 'ufficio' } as const;
  for (const k of ['production', 'warehouse', 'office'] as const) {
    const max = w.reg.param<number[]>(`property.${k}_area_m2`).length;
    if (!Number.isInteger(l[k]) || l[k] < 1 || l[k] > max) return `Livello ${IT[k]} fuori da 1…${max}`;
    if (l[k] > u[k]) return `Livello ${IT[k]} ${l[k]} non sbloccato al livello giocatore ${pl}`;
  }
  if (Math.max(l.production, l.warehouse, l.office) <= w.reg.param<number>('property.ready_purchase_max_level')) return `Fino al livello ${w.reg.param<number>('property.ready_purchase_max_level')} si acquista un complesso pronto (OE-016)`;
  return null;
}
export async function constructionPreview(q: Queryable, worldId: string, companyId: string, l: Levels) {
  const w = await loadWorldV3522(q, worldId); const pl = await playerLevel(q, companyId);
  const c = constructionQuote(w.reg, l);
  return { levels: l, totalEur: money(c.totalEur), landEur: money(c.landEur), depreciableEur: money(c.depreciableEur), durationH: c.durationH, reservedAtStartEur: money(c.totalEur),
    blocked: constructionGate(w, l, pl), financing: { blocked: 'Finanziamento finalizzato con la banca (M08): solo liquidità propria' },
    rules: ['Il 100% del costo viene prenotato all’avvio: nessun pagamento intermedio.', 'Pagamento integrale e iscrizione dell’immobilizzazione al completamento; la sede si attiva solo allora.',
      'L’avanzamento mostrato è solo temporale e non genera pagamenti.', 'La sede in costruzione conta nel limite delle sedi.'] };
}
const CONSTRUCTION_RES = 'ind_construction';
export async function startConstruction(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; districtId: string; levels: Levels; idempotencyKey: string; now: Date; expectedTotalEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ site_id: string }>(tx, 'SELECT site_id FROM ind_constructions WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, siteId: prev.site_id };
    const w = await loadWorldV3522(tx, i.worldId);
    const avail = await lockOwnCash(tx, i.companyId);
    const pl = await playerLevel(tx, i.companyId); const g = constructionGate(w, i.levels, pl); if (g) throw blockedError('LEVEL_LOCKED', g);
    const { maxSites } = await import('@olive/simulation/v3522');
    const n = await one<{ n: string; hq: string | null }>(tx, `SELECT count(*)::text AS n, (SELECT office_level::text FROM ind_sites WHERE company_id = $1 AND is_hq AND status <> 'closed' LIMIT 1) AS hq FROM ind_sites WHERE company_id = $1 AND status <> 'closed'`, [i.companyId]);
    const max = maxSites(w.reg, pl, Number(n.hq ?? 1)); if (Number(n.n) >= max) throw blockedError('SITE_LIMIT', `Limite sedi raggiunto (${n.n}/${max}, anche sedi in costruzione)`);
    const c = constructionQuote(w.reg, i.levels);
    if (i.expectedTotalEur && i.expectedTotalEur !== money(c.totalEur)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    if (avail.lt(c.totalEur)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per prenotare l’intero costo della costruzione', { required: money(c.totalEur), available: money(avail) });
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const s = await one<{ id: string }>(tx, `INSERT INTO ind_sites(world_id, company_id, district_id, tenure, is_hq, production_level, warehouse_level, office_level, status, acquired_at, acquired_season_no, balance_version_id, idempotency_key)
      VALUES ($1,$2,$3,'owned',$4,$5,$6,$7,'under_construction',$8,$9,$10,$11) RETURNING id`, [i.worldId, i.companyId, i.districtId, n.n === '0', i.levels.production, i.levels.warehouse, i.levels.office, i.now, season, w.balanceVersionId, i.idempotencyKey]);
    const readyAt = new Date(i.now.getTime() + c.durationH * H_MS);
    const cid = (await one<{ id: string }>(tx, `INSERT INTO ind_constructions(world_id, company_id, site_id, total_eur, land_eur, depreciable_eur, tranches, duration_h, resumed_at, ready_at, idempotency_key, payment_scheme)
      VALUES ($1,$2,$3,$4,$5,$6,NULL,$7,$8,$9,$10,'full_at_completion') RETURNING id`, [i.worldId, i.companyId, s.id, money(c.totalEur), money(c.landEur), money(c.depreciableEur), c.durationH, i.now, readyAt, i.idempotencyKey])).id;
    await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: CONSTRUCTION_RES, sourceId: cid, amount: c.totalEur });
    if (c.durationH > 0) await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_CONSTRUCTION_STEP', ...eventSpec('IND_CONSTRUCTION_STEP'), executeAt: readyAt, payload: { siteId: s.id }, idempotencyKey: `ind-construction-complete:${cid}` });
    else await constructionStep(tx, s.id, i.now); // durata zero: pagamento e attivazione nella stessa transazione
    return { created: true, siteId: s.id, totalEur: money(c.totalEur), reservedEur: money(c.totalEur), durationH: c.durationH, readyAt: readyAt.toISOString() };
  });
}
interface ConstructionRow { id: string; world_id: string; company_id: string; total_eur: string; land_eur: string; paid_eur: string; duration_h: string; progress_h: string; status: string; resumed_at: Date; payment_scheme: string }
/**
 * Completamento del cantiere (3.5.22.4): al termine della durata consuma la prenotazione, paga in un'unica scrittura terreno ed
 * edifici e attiva la sede. Idempotente (stato sotto lock + `event_id` unico): un riavvio del worker non paga due volte.
 * Cantieri `sal_legacy` (avviati prima della 3.5.22.4): nessuna nuova tranche; il saldo residuo è prenotato alla prima
 * occasione e pagato al completamento; se la liquidità non basta il cantiere resta in attesa del saldo.
 */
export async function constructionStep(tx: Tx, siteId: string, at: Date): Promise<void> {
  const c = await maybeOne<ConstructionRow>(tx, `SELECT id, world_id, company_id, total_eur::text, land_eur::text, paid_eur::text, duration_h::text, progress_h::text, status, resumed_at, payment_scheme FROM ind_constructions WHERE site_id = $1 FOR UPDATE`, [siteId]);
  if (!c || c.status !== 'running') return;
  const dur = Number(c.duration_h);
  const progress = Math.min(dur, Number(c.progress_h) + Math.max(0, at.getTime() - c.resumed_at.getTime()) / H_MS);
  const due = D(c.total_eur).minus(c.paid_eur);
  if (c.payment_scheme === 'sal_legacy' && due.gt(0) && !(await maybeOne(tx, `SELECT 1 FROM cash_reservations WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`, [c.company_id, CONSTRUCTION_RES, c.id]))) {
    if ((await lockOwnCash(tx, c.company_id)).lt(due)) {
      await tx.query(`UPDATE ind_constructions SET status = 'suspended', progress_h = $2, suspended_reason = $3, ready_at = NULL WHERE id = $1`, [c.id, progress, `Cantiere avviato col vecchio SAL: saldo di ${money(due)} € non prenotabile, in attesa di liquidità`]);
      await tx.query(`UPDATE ind_sites SET status = 'suspended' WHERE id = $1`, [siteId]);
      return;
    }
    await reserveCashV3522(tx, { worldId: c.world_id, companyId: c.company_id, sourceType: CONSTRUCTION_RES, sourceId: c.id, amount: due });
  }
  if (progress < dur - 1e-9) {
    const readyAt = new Date(at.getTime() + (dur - progress) * H_MS);
    await tx.query(`UPDATE ind_constructions SET progress_h = $2, resumed_at = $3, ready_at = $4 WHERE id = $1`, [c.id, progress, at, readyAt]);
    await scheduleEvent(tx, { worldId: c.world_id, companyId: c.company_id, type: 'IND_CONSTRUCTION_STEP', ...eventSpec('IND_CONSTRUCTION_STEP'), executeAt: readyAt, payload: { siteId }, idempotencyKey: `ind-construction-complete:${c.id}:${readyAt.toISOString()}` });
    return;
  }
  if (due.gt(0)) {
    await consumeCashReservation(tx, c.company_id, CONSTRUCTION_RES, c.id, due);
    const landDue = c.payment_scheme === 'sal_legacy' ? D(0) : D(c.land_eur); // nel vecchio SAL il terreno era nella prima tranche
    await postEntry(tx, { companyId: c.company_id, eventId: `ind-construction:${c.id}`, postingKey: 'capex', effectiveAt: at, description: c.payment_scheme === 'sal_legacy' ? 'Costruzione sede completata: saldo del cantiere avviato col vecchio SAL' : 'Costruzione sede completata: pagamento integrale e iscrizione dell’immobilizzazione',
      lines: [...(landDue.gt(0) ? [{ accountCode: LAND_ACCOUNT, debit: money(landDue) }] : []), { accountCode: BUILDING_ACCOUNT, debit: money(due.minus(landDue)) }, { accountCode: ACCOUNT.CASH, credit: money(due) }] });
  }
  await tx.query(`UPDATE ind_constructions SET status = 'completed', progress_h = $2, paid_eur = total_eur, paid_at = $3 WHERE id = $1`, [c.id, dur, at]);
  await createIntakeLocation(tx, siteId);
  await tx.query(`UPDATE ind_sites SET status = 'active', land_eur = $2, building_eur = $3, acquired_at = $4, version = version + 1 WHERE id = $1`, [siteId, c.land_eur, D(c.total_eur).minus(c.land_eur).toFixed(2), at]);
}
/** Solo cantieri avviati col vecchio SAL rimasti in attesa del saldo: riprende se ora il saldo è prenotabile. */
export async function resumeConstruction(pool: pg.Pool, i: { worldId: string; companyId: string; siteId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const c = await maybeOne<{ id: string; status: string }>(tx, `SELECT c.id, c.status FROM ind_constructions c JOIN ind_sites s ON s.id = c.site_id WHERE c.site_id = $1 AND s.company_id = $2 AND s.world_id = $3 FOR UPDATE OF c`, [i.siteId, i.companyId, i.worldId]);
    if (!c) throw new DomainError('NOT_FOUND', 'Cantiere inesistente');
    if (c.status !== 'suspended') return { status: c.status };
    await tx.query(`UPDATE ind_constructions SET status = 'running', resumed_at = $2, suspended_reason = NULL WHERE id = $1`, [c.id, i.now]);
    await tx.query(`UPDATE ind_sites SET status = 'under_construction' WHERE id = $1`, [i.siteId]);
    await constructionStep(tx, i.siteId, i.now);
    const s = await one<{ status: string }>(tx, 'SELECT status FROM ind_constructions WHERE id = $1', [c.id]);
    return { status: s.status };
  });
}
export async function constructionsView(q: Queryable, companyId: string, now: Date) {
  return (await many<{ id: string; site_id: string; district_id: string; production_level: number; warehouse_level: number; office_level: number; total_eur: string; paid_eur: string; status: string; duration_h: string; progress_h: string; resumed_at: Date; ready_at: Date | null; suspended_reason: string | null; payment_scheme: string; reserved: string | null }>(q,
    `SELECT c.id, c.site_id, s.district_id, s.production_level, s.warehouse_level, s.office_level, c.total_eur::text, c.paid_eur::text, c.status, c.duration_h::text, c.progress_h::text, c.resumed_at, c.ready_at, c.suspended_reason, c.payment_scheme,
       (SELECT amount::text FROM cash_reservations r WHERE r.company_id = c.company_id AND r.source_type = 'ind_construction' AND r.source_id = c.id::text AND r.state = 'active') AS reserved
     FROM ind_constructions c JOIN ind_sites s ON s.id = c.site_id WHERE c.company_id = $1 ORDER BY c.resumed_at DESC`, [companyId]))
    .map((c) => {
      const dur = Number(c.duration_h);
      const prog = c.status === 'running' ? Math.min(dur, Number(c.progress_h) + Math.max(0, now.getTime() - c.resumed_at.getTime()) / H_MS) : c.status === 'completed' ? dur : Number(c.progress_h);
      return { siteId: c.site_id, districtId: c.district_id, levels: { production: c.production_level, warehouse: c.warehouse_level, office: c.office_level }, totalEur: c.total_eur, reservedEur: c.reserved ?? '0.00', paidEur: c.paid_eur,
        status: c.status, durationH: dur, progressPct: dur > 0 ? (100 * prog) / dur : 100, remainingH: Math.max(0, dur - prog), readyAt: c.ready_at?.toISOString() ?? null, suspendedReason: c.suspended_reason, legacySal: c.payment_scheme === 'sal_legacy' };
    });
}

/**
 * Lotto di olive fresche di prova (SOLO test di integrazione, marcato `fixture`): stessa forma dei lotti di raccolta M03,
 * con contropartita contabile 1200/1000. La simulazione integrata usa invece la raccolta reale.
 */
export async function insertFreshLotForTest(tx: Tx, i: { worldId: string; companyId: string; districtId: string; cultivar: string; category: string; kg: number; bookValueEur: string; quality: number; health: number; maturity: { table: TableMaturity; oil: 'early' | 'optimal' | 'late' }; at: Date; season?: number }) {
  const w = await loadWorldV3522(tx, i.worldId);
  let loc = await maybeOne<{ id: string }>(tx, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'field_buffer' AND district_code = $2`, [i.companyId, i.districtId]);
  loc ??= await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, district_code) VALUES ($1,$2,'field_buffer',$3,1000000000000,'fresh','kg',$4) RETURNING id`, [i.worldId, i.companyId, `Campo ${i.districtId}`, i.districtId]);
  const decay = w.reg.param<number>('agriculture.harvest.fresh_decay_real_h');
  const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
    VALUES ($1,$2,$3,'FRESH_OLIVES',$4,'kg',$5,$6,$7,$8,$9,$8,$10,$11,$12) RETURNING id`,
    [i.worldId, i.companyId, loc.id, i.category, String(i.kg), i.bookValueEur, i.quality.toFixed(4), i.at, decay, i.cultivar, i.season ?? 1, JSON.stringify({ fixture: 'test', health: i.health, maturity: i.maturity, tech: 'T', method: 'manual', status: 'awaiting_delivery' })]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [i.worldId, i.companyId, `test-fixture:${lot.id}`, lot.id, String(i.kg), i.bookValueEur, i.quality.toFixed(4), i.at]);
  await postEntry(tx, { companyId: i.companyId, eventId: `test-fixture:${lot.id}`, postingKey: 'fixture', effectiveAt: i.at, description: 'FIXTURE DI TEST: olive fresche (solo test)', lines: [{ accountCode: INVENTORY_ACCOUNT, debit: i.bookValueEur }, { accountCode: ACCOUNT.CASH, credit: i.bookValueEur }] });
  return lot.id;
}
