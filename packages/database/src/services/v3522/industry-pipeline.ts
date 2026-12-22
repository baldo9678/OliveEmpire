import { coverWithRevolving, revolvingDrawable } from './revolving';
import { drumPoolKey, drumSitePoolKey } from './drum-pool';
import { campaignConsolidationKey, operationalGroups } from './operational-groups';
import { DomainError } from '@olive/shared';
import { D, Decimal, toMoneyString } from '@olive/simulation';
import {
  machineEffectiveInLevel, machineInBenefit, classifyHarvest, ripartisciClassificazioneConferente, alphaPbase, localFreshFreight, preparaOffertaConBalance,
  ACCOUNT, TABLE_METHODS, levelCostPerInput, ageOil, calibreGroup, campaignBlock, campaignQuote, conditionLoss, constructionQuote, crCost, eventSpec, frCost, generateOilLot,
  machineRatePerRealH, machineSpec, machineNominal, machineUsageDepreciation, methodCfg, packFormat, packReference, packagingQuote, oilQuality, oilYield, recipePath, secondaryChain, seasonPosition, stabilityIndex, stQuote, structuralCapacityFactor,
  tableQualityNow, transferProcessCost, unlockedLevels, workHForRealH, jobFitsResidualLife, residualWorkH, type Levels, type OilAnalysis, type TableMaturity,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { consumeCashReservation, consumeReservedLot, reserveCashV3522, reserveLot, releaseCashReservation } from './reservations';
import { BUILDING_ACCOUNT, LAND_ACCOUNT, blockedError, createIntakeLocation, playerLevel } from './industry';
import { OIL_PRODUCT, lotGenealogy } from './industry-oil';
import { decayedQuality, registerFreshDestination } from './agri-planning';
import { checkMachineEndOfLife, markEndOfLife, reserveWarehousePlaces, closeWarehouseReservation } from './industry-lifecycle';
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
type SiteRow = { id: string; world_id: string; company_id: string; district_id: string; tenure: string; status: string; production_level: number; site_kind?: string; intake_policy: 'table' | 'oil' | 'both'; oil_filter: boolean };
async function site(q: Queryable, worldId: string, companyId: string, siteId: string, lock = false): Promise<SiteRow> {
  if (!/^[0-9a-f-]{36}$/i.test(siteId)) throw new DomainError('NOT_FOUND', 'Sede inesistente');
  const s = await maybeOne<SiteRow>(q, `SELECT id, world_id, company_id, district_id, tenure, status, production_level, site_kind, intake_policy, oil_filter FROM ind_sites WHERE id = $1 AND company_id = $2 AND world_id = $3 ${lock ? 'FOR UPDATE' : ''}`, [siteId, companyId, worldId]);
  if (!s || s.status === 'closed') throw new DomainError('NOT_FOUND', 'Sede inesistente o non dell’azienda');
  return s;
}
const activeSite = (s: SiteRow) => { if (s.status !== 'active') throw blockedError('SITE_NOT_ACTIVE', s.status === 'under_construction' ? 'Sede in costruzione' : 'Cantiere in attesa del saldo (avviato col vecchio SAL)'); };

// ------------------------------------------------------------------------------------------------ macchine di famiglia
export interface Mach { id: string; family: string; level: number; condition: string; structural_used_h: string; technical_eur: string; in_level: number; rd_in?: number }
export async function machines(q: Queryable, siteId: string, family: string): Promise<Mach[]> {
  const owned=await many<Mach>(q, `SELECT id, family, level, condition::text, structural_used_h::text, technical_eur::text, in_level, coalesce((SELECT r.level FROM rd_levels r WHERE r.company_id = ind_assets.company_id AND r.area = 'IN'), 0) AS rd_in FROM ind_assets WHERE site_id = $1 AND kind = 'machine' AND family = $2 AND status = 'active' ORDER BY level DESC, acquired_at, id`, [siteId, family]);
  // An integrated site can also send oil olives to an external mill.
  if(family==='FR' && !owned.length && await maybeOne(q,`SELECT 1 FROM ind_sites s
    WHERE s.id=$1 AND s.status='active' AND s.intake_policy IN ('oil','both')
      AND EXISTS(SELECT 1 FROM ind_assets a WHERE a.site_id=s.id AND a.kind='inox' AND a.status='active')
      AND NOT EXISTS(SELECT 1 FROM ind_assets a WHERE a.site_id=s.id AND a.family='FR' AND a.status<>'retired')`,[siteId])){
    return [{id:'external',family,level:1,condition:'100',structural_used_h:'0',technical_eur:'0',in_level:0}];
  }
  return owned;
}
function millMode(m:Mach){
  if(m.family!=='FR')return null;
  if(m.id==='external')return {scale:0.3,cost:0.25};
  if(m.level===1 && Number(m.technical_eur)===30000)return {scale:0.5,cost:0.18};
  return null;
}
const usedFraction = (w: WorldV3522, m: Mach) => Number(m.structural_used_h) / machineSpec(w.reg, m.family).life_work_h;
/** M09-S02: +capacità IN della sola macchina retrofittata (livello installato, non cumulato). */
const machRate = (w: WorldV3522, m: Mach) => machineRatePerRealH(w.reg, w.clock, m.family, m.level, Number(m.condition), usedFraction(w, m)).times(millMode(m)?.scale??1).times(1 + machineInBenefit(w.reg, machineEffectiveInLevel(w.reg, m.family, m.in_level ?? 0, m.rd_in ?? 0)).capacity);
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
  const eurPerKg = rate.gt(0) ? ms.reduce((s, m) => s.plus(inDirect(w, m, D(millMode(m)?.cost??levelCostPerInput(w.reg, family, m.level)).times(machRate(w, m).div(rate)))), D(0)) : D(0);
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
/** Technical loss: only when the entire mature olive silo contains strictly less than 1 kg.
 * Never remove an individual fractional lot from an otherwise usable tank or touch reserved stock.
 */
async function smallOliveSiloCandidates(q:Queryable,worldId:string,companyId:string|null,siteId:string|null) {
  return many<{location_id:string;company_id:string;site_id:string}>(q,`SELECT t.location_id,t.company_id,t.site_id FROM ind_silo_tanks t
    JOIN ind_sites s ON s.id=t.site_id JOIN ind_assets a ON a.id=t.block_asset_id
    JOIN inventory_lots l ON l.location_id=t.location_id AND l.status='available' AND l.quantity>0
    WHERE s.world_id=$1 AND s.status='active' AND a.status='active' AND t.status='mature'
      AND ($2::uuid IS NULL OR t.company_id=$2) AND ($3::uuid IS NULL OR t.site_id=$3)
    GROUP BY t.location_id,t.company_id,t.site_id
    HAVING sum(l.quantity)<1 AND bool_and(l.product_code='TABLE_OLIVES' AND l.unit='kg' AND l.reserved_quantity=0)
    ORDER BY t.company_id,t.site_id,t.location_id`,[worldId,companyId,siteId]);
}
async function scrapUnusableOliveSilosTx(tx:Tx,worldId:string,companyId:string,siteId:string,at:Date,keepLocations:ReadonlySet<string>) {
  const candidates=await smallOliveSiloCandidates(tx,worldId,companyId,siteId);
  let scrapped=D(0),writeOff=D(0),freed=0;
  if(!candidates.length)return {freed:0,scrappedKg:0,writeOffEur:'0.00'};
  await lockOwnCash(tx,companyId);
  const {inventoryOutflowCents}=await import('./agri-ops');
  for(const candidate of candidates){
    const loc=candidate.location_id;
    if(keepLocations.has(loc))continue;
    const tank=await maybeOne<{status:string}>(tx,`SELECT t.status FROM ind_silo_tanks t JOIN ind_sites s ON s.id=t.site_id JOIN ind_assets a ON a.id=t.block_asset_id
      WHERE t.location_id=$1 AND t.company_id=$2 AND t.site_id=$3 AND s.world_id=$4 AND s.status='active' AND a.status='active' FOR UPDATE OF t`,[loc,companyId,siteId,worldId]);
    if(tank?.status!=='mature')continue;
    const lots=await many<{id:string;quantity:string;reserved_quantity:string;book_value:string;product_code:string;unit:string;company_id:string;world_id:string;attributes:Record<string,unknown>;produced_at:Date}>(tx,
      `SELECT id,quantity::text,reserved_quantity::text,book_value::text,product_code,unit::text,company_id,world_id,attributes,produced_at FROM inventory_lots
        WHERE location_id=$1 AND status='available' AND quantity>0 ORDER BY id FOR UPDATE`,[loc]);
    const qty=lots.reduce((sum,l)=>sum.plus(l.quantity),D(0));
    if(qty.lte(0)||qty.gte(1)||lots.some(l=>l.company_id!==companyId||l.world_id!==worldId||l.product_code!==TABLE_PRODUCT||l.unit!=='kg'||D(l.reserved_quantity).gt(0)||l.produced_at>at||(l.attributes.wip&&l.attributes.method!=='CA')))continue;
    if(await maybeOne(tx,`SELECT 1 WHERE EXISTS (SELECT 1 FROM ind_space_reservations WHERE location_id=$1 AND state='active') OR EXISTS (SELECT 1 FROM inventory_reservations WHERE lot_id=ANY($2::uuid[]) AND state='active')`,[loc,lots.map(l=>l.id)]))continue;
    const before=await inventoryOutflowCents(tx,companyId);
    for(const l of lots){
      await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'scrap',$5,$6,0,$7)`,[worldId,companyId,'small-silo-scrap:'+l.id,l.id,D(l.quantity).neg().toString(),D(l.book_value).neg().toString(),at]);
      await tx.query(`UPDATE inventory_lots SET quantity=0,book_value=0,status='scrapped' WHERE id=$1`,[l.id]);
    }
    const amount=(await inventoryOutflowCents(tx,companyId)).minus(before);
    if(!amount.eq(0))await postEntry(tx,{companyId,eventId:'small-silo-scrap:'+lots[0]!.id,postingKey:'write_off',effectiveAt:at,description:'Scarto automatico residuo vasca sotto 1 kg',lines:amount.gt(0)?[{accountCode:'5100',debit:money(amount)},{accountCode:INVENTORY_ACCOUNT,credit:money(amount)}]:[{accountCode:INVENTORY_ACCOUNT,debit:money(amount.neg())},{accountCode:'5100',credit:money(amount.neg())}]});
    await tx.query(`UPDATE ind_silo_tanks SET status='empty',cultivar=NULL,calibre=NULL,maturity=NULL,campaign_id=NULL WHERE location_id=$1`,[loc]);
    await writeOutbox(tx,{worldId,companyId,type:'SILO_RESIDUAL_SCRAPPED',aggregateType:'inventory_lot',aggregateId:lots[0]!.id,payload:{locationId:loc,kg:qty.toNumber(),writeOffEur:money(amount)},actor:'engine:stock'});
    freed++;scrapped=scrapped.plus(qty);writeOff=writeOff.plus(amount);
  }
  return {freed,scrappedKg:scrapped.toNumber(),writeOffEur:money(writeOff)};
}
/** All cleanup entry points attempt recovery before writing off any fractional remainder. */
export async function scrapSmallOliveSilosTx(tx:Tx,worldId:string,companyId:string,siteId:string,at:Date) {
  if(!(await smallOliveSiloCandidates(tx,worldId,companyId,siteId)).length)return {freed:0,scrappedKg:0,writeOffEur:'0.00'};
  const {freed,scrappedKg,writeOffEur}=await consolidateMatureStockTx(tx,worldId,companyId,siteId,at);
  return {freed,scrappedKg,writeOffEur};
}
/** Reconciles also old saves, even if the player starts no new packaging or transport. */
export async function scrapSmallOliveSilosWorldTx(tx:Tx,worldId:string,at:Date){
  const candidates=await smallOliveSiloCandidates(tx,worldId,null,null);
  const sites=new Map(candidates.map(c=>[c.site_id,c]));
  for(const c of sites.values())await scrapSmallOliveSilosTx(tx,worldId,c.company_id,c.site_id,at);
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
  if (kind === 'cr') { await scrapSmallOliveSilosTx(tx,w.id,s.company_id,s.id,at); await assignTanks(tx, s.id, job.id, D(l.quantity), { cultivar: l.cultivar_code, calibre: calibreGroup(l.category_code)!, maturity: l.attributes.maturity.table, harvestSeason: l.harvest_season, tech: l.attributes.tech }, season); }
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
  const avail = (await lockOwnCash(tx, p.companyId)).plus(await revolvingDrawable(tx,{companyId:p.companyId,use:'industrial_processing',at}));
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
  if (family === 'CR') cost = ms.reduce((s, m) => { const c = crCost(w.reg, m.level, kg.times(share(m))); return s.plus(inDirect(w, m, c.crEur)); }, D(0));
  else {
    const l = await one<FreshLot>(tx, `SELECT ${FRESH_COLS} FROM inventory_lots WHERE id = $1`, [j.input_lot_id]);
    const liters = oilYield(w.reg, l.cultivar_code, l.attributes.maturity!.oil, kg).liters;
    const s = await one<{ oil_filter: boolean }>(tx, 'SELECT oil_filter FROM ind_sites WHERE id = $1', [siteId]);
    cost = ms.reduce((acc, m) => { const c = frCost(w.reg, m.level, kg.times(share(m)), liters.times(share(m)), s.oil_filter); return acc.plus(inDirect(w, m, millMode(m)?kg.times(share(m)).times(millMode(m)!.cost):c.frEur)).plus(c.filterEur); }, D(0));
  }
  cost = cost.toDecimalPlaces(2);
  const own = await lockOwnCash(tx, j.company_id);
  const avail = own.plus(await revolvingDrawable(tx,{companyId:j.company_id,use:'industrial_processing',at}));
  if (avail.lt(cost)) {
    const reason = `Liquidità insufficiente per il costo di processo (${money(cost)} €)`;
    const prev = await one<{ r: string | null }>(tx, 'SELECT blocked_reason AS r FROM ind_jobs WHERE id = $1', [j.id]);
    await tx.query('UPDATE ind_jobs SET blocked_reason = $2 WHERE id = $1', [j.id, reason]);
    if (prev.r !== reason) await notifyJobBlock(tx, w, { companyId: j.company_id, siteId, jobId: j.id, family, costEur: money(cost), availEur: money(avail), at });
    return;
  }
  if(cost.gt(own)) await coverWithRevolving(tx,{companyId:j.company_id,use:'industrial_processing',amountEur:cost,ref:`process:${j.id}`,at});
  const res = cost.gt(0) ? await reserveCashV3522(tx, { worldId: j.world_id, companyId: j.company_id, sourceType: 'ind_job', sourceId: j.id, amount: money(cost) }) : null;
  const realH = kg.div(rate); const end = new Date(at.getTime() + Math.ceil(realH.toNumber() * H_MS));
  await tx.query(`UPDATE ind_jobs SET status = 'running', start_at = $2, end_at = $3, cost_eur = $4, cash_reservation_id = $5, blocked_reason = NULL, detail = detail || $6::jsonb WHERE id = $1`,
    [j.id, at, end, money(cost), res, JSON.stringify({ machines: ms.filter(m=>m.id!=='external').map((m) => m.id), outsourced:ms.some(m=>m.id==='external'), ratePerRealH: rate.toNumber(), realH: realH.toNumber() })]);
  await scheduleEvent(tx, { worldId: j.world_id, companyId: j.company_id, type: 'IND_JOB_COMPLETE', ...eventSpec('IND_JOB_COMPLETE'), executeAt: end, payload: { jobId: j.id }, idempotencyKey: `ind-job:${j.id}` });
}
/** Completamento CR/FR: consumo dell'input riservato, output nelle capienze prenotate, costi capitalizzati, genealogia, usura. */
export async function completeIndustryJob(tx: Tx, jobId: string, at: Date): Promise<boolean> {
  const j = await maybeOne<{ id: string; world_id: string; company_id: string; site_id: string; kind: string; family: string; input_lot_id: string; quantity: string; status: string; start_at: Date; end_at: Date; cost_eur: string; detail: { machines?: string[]; realH?: number; contract?: MillDeal; secondary?: SecondaryDetail; sortingContract?: {consignmentId:string} } }>(tx,
    `SELECT id, world_id, company_id, site_id, kind, family, input_lot_id, quantity::text, status, start_at, end_at, cost_eur::text, detail FROM ind_jobs WHERE id = $1 FOR UPDATE`, [jobId]);
  if (j?.kind === 'secondary' && j.status === 'queued') {
    if (at < j.start_at) return false;
    const ids=j.detail.secondary?.steps.flatMap(st=>st.machineIds)??[];
    if (await maybeOne(tx,`SELECT 1 FROM ind_jobs j WHERE j.site_id=$1 AND j.id<>$2 AND j.kind='secondary' AND j.status='running' AND EXISTS (SELECT 1 FROM jsonb_array_elements(j.detail->'secondary'->'steps') st WHERE st->'machineIds' ?| $3::text[])`,[j.site_id,j.id,ids])) throw new Error('Secondaria precedente non ancora completata');
    await tx.query("UPDATE ind_jobs SET status='running' WHERE id=$1",[j.id]);
    await scheduleEvent(tx,{worldId:j.world_id,companyId:j.company_id,type:'IND_JOB_COMPLETE',...eventSpec('IND_JOB_COMPLETE'),executeAt:j.end_at,payload:{jobId:j.id},idempotencyKey:`ind-job:${j.id}`});
    return true;
  }
  if (!j || j.status !== 'running' || j.kind === 'pack') return false; // i confezionamenti hanno il proprio completamento (packaging.ts)
  if (j.kind === 'secondary') return completeSecondary(tx, j as never, at);
  const w = await loadWorldV3522(tx, j.world_id);
  const ms = (await many<Mach>(tx, `SELECT id, family, level, condition::text, structural_used_h::text, technical_eur::text, in_level, coalesce((SELECT r.level FROM rd_levels r WHERE r.company_id = ind_assets.company_id AND r.area = 'IN'), 0) AS rd_in FROM ind_assets WHERE id = ANY($1::uuid[])`, [j.detail.machines ?? []]));
  const millCondition = ms.length ? ms.reduce((s, m) => s + (Number(m.condition) / 100) * structuralCapacityFactor(w.reg, usedFraction(w, m)).toNumber(), 0) / ms.length : 1;
  const workH = await chargeWork(tx, w, ms, D(j.detail.realH ?? 0), at);
  if(j.detail.contract)return settleMill(tx,w,j,j.detail.contract,workH,at);
  if(j.detail.sortingContract)return settleConferenteSorting(tx,w,j,j.detail.sortingContract.consignmentId,workH,at);
  const l = await one<FreshLot>(tx, `SELECT ${FRESH_COLS} FROM inventory_lots WHERE id = $1`, [j.input_lot_id]);
  const ev = `ind-job:${j.id}`;
  await lockOwnCash(tx, j.company_id);
  if (D(j.cost_eur).gt(0)) {
    await consumeCashReservation(tx, j.company_id, 'ind_job', j.id, j.cost_eur);
    await postEntry(tx, { companyId: j.company_id, eventId: ev, postingKey: 'process', effectiveAt: at, description: j.kind === 'cr' ? 'Crivellatura e selezione (capitalizzati)' : 'Molitura (capitalizzata nel lotto d’olio)',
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
    if (s.site_kind === 'oil_depot' && i.policy !== 'oil') throw blockedError('SITE_KIND','Deposito olio: solo destinazione olio');
    await tx.query('UPDATE ind_sites SET intake_policy = $2, oil_filter = coalesce($3, oil_filter), version = version + 1 WHERE id = $1', [s.id, i.policy, i.oilFilter ?? null]);
    return { policy: i.policy };
  });
}
export async function queueView(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  const s = await site(q, worldId, companyId, siteId); const w = await loadWorldV3522(q, worldId);
  const fam = async (f: string) => { const ms = await machines(q, s.id, f); return { family: f, machines: ms.filter(m=>m.id!=='external').length, outsourced:ms.some(m=>m.id==='external'), ratePerRealH: familyRate(w, ms).toNumber() }; };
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
    siteId: s.id, siteKind: s.site_kind, districtId: s.district_id, intakePolicy: s.intake_policy, oilFilter: s.oil_filter,
    families: families.map((f) => ({ ...f, backlogKg: backlog(f.family), backlogRealH: f.ratePerRealH > 0 ? backlog(f.family) / f.ratePerRealH : null })),
    activeGroups,
    jobs: jobs.map((j) => ({ id: j.id, kind: j.kind, family: j.family, kg: Number(j.quantity), status: j.status, queuedAt: j.queued_at.toISOString(), startAt: j.start_at?.toISOString() ?? null, endAt: j.end_at?.toISOString() ?? null,
      contract:j.detail.contract??null,costEur: j.cost_eur, harvestSeason: j.harvest_season, maturity: j.attributes?.maturity ?? null, blockedReason: j.blocked_reason, cultivar: j.detail.cultivar ?? null, category: j.detail.category ?? null, outputs: j.detail.outputs ?? null })),
    notes: ['Le olive conferite entrano in coda automaticamente secondo la politica della sede: mensa → crivellatrice e vasche, olio → frantoio e inox.', 'La capienza d’uscita è prenotata all’ingresso: nessun deposito fresco implicito.'],
  };
}

/** Destinazione «stabilimento proprio» per il conferimento M03: sede attiva nello stesso distretto con la linea adatta. */
registerFreshDestination({ key: 'own_facility', label: 'Sede integrata o frantoio proprio', module: 'M04',
  availability: async (q, companyId, districtId, lot) => {
    const sites = await many<SiteRow & { cr: string; fr: string }>(q, `SELECT s.id, s.world_id, s.company_id, s.district_id, s.tenure, s.status, s.production_level, s.intake_policy, s.oil_filter,
        (SELECT count(*) FROM ind_assets a WHERE a.site_id = s.id AND a.family = 'CR' AND a.status <> 'retired')::text AS cr, (SELECT count(*) FROM ind_assets a WHERE a.site_id = s.id AND (a.family='FR' AND a.status<>'retired' OR s.intake_policy IN ('oil','both') AND a.kind='inox' AND a.status='active'))::text AS fr
      FROM ind_sites s WHERE s.company_id = $1 AND s.status = 'active' ORDER BY s.is_hq DESC, s.acquired_at, s.id`, [companyId]);
    if (!sites.length) return { status: 'unavailable', reason: 'Nessuno stabilimento attivo: acquista, affitta o costruisci una sede (OE-016)' };
    const local = sites.filter((s) => s.district_id === districtId);
    if (!local.length) return { status: 'unavailable', reason: 'Stabilimento in un altro distretto: trasporto non quotabile senza matrice delle distanze (logistics.distance_matrix_km)' };
    const cat = lot?.category;
    const eligible = local.filter((s) => !lot?.excludeSiteIds?.includes(s.id) && (!lot?.preferredSiteId || lot.preferredSiteId===s.id) && (cat ? routeOf(s, cat) === 'cr' ? s.cr !== '0' : routeOf(s, cat) === 'fr' ? s.fr !== '0' : false : s.cr !== '0' || s.fr !== '0'));
    for (const fit of eligible) {const locationId=await intakeLocation(q,fit);if(locationId)return {status:'available',reason:null,locationId,siteId:fit.id};}
    return { status: 'unavailable', reason: cat && calibreGroup(cat) ? 'Serve una crivellatrice (CR) nella sede e la politica d’ingresso mensa' : 'Attiva un frantoio oppure scegli Mensa e olio o Solo olio con cisterna inox per il conto terzi' };
  },
  onDelivered: async (tx, lotId, at, av) => {
    const s = await one<SiteRow>(tx, 'SELECT id, world_id, company_id, district_id, tenure, status, production_level, site_kind, intake_policy, oil_filter FROM ind_sites WHERE id = $1', [av.siteId]);
    await enqueueFreshLot(tx, await loadWorldV3522(tx, s.world_id), s, lotId, at);
  } });

// ------------------------------------------------------------------------------------------------ OE-062 / OE-063 vasche e campagne
async function tankLots(q: Queryable, loc: string) {
  return many<FreshLot & { product_code: string; expires_at: Date | null; unit:string; origin_region_id:string|null }>(q, `SELECT ${FRESH_COLS}, product_code, expires_at, unit::text AS unit, origin_region_id FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0 ORDER BY produced_at, id`, [loc]);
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
    const groups = operationalGroups(lots.map(l => ({ id: l.id, key: l.product_code===TABLE_PRODUCT?drumPoolKey(l):[t.location_id, l.product_code, l.category_code, l.cultivar_code, l.harvest_season ?? l.id, l.attributes.calibre ?? t.calibre, l.attributes.maturity ?? l.id, l.attributes.tech ?? l.id, l.attributes.districtId ?? null, l.attributes.origin ?? null, l.decay_per_hour], quantity: l.quantity,
      available: t.status === 'maturing' || l.attributes.wip || l.attributes.blocked || (l.expires_at && l.expires_at <= now) ? '0' : D(l.quantity).minus(l.reserved_quantity).toFixed(6), value: l.book_value, quality: quality(l) })));
    out.push({ groups, locationId: t.location_id, ord: t.ord, cultivar: t.cultivar, calibre: t.calibre, maturity: t.maturity, status: t.status, state, capacityKg: Number(t.capacity), kg, availableKg, compatibleMethods, pendingKg: Number(pending.r), campaignSeason: t.campaign_season,
      lots: lots.map((l) => ({ id: l.id, product: l.product_code, category: l.category_code, kg: Number(l.quantity), availableKg: t.status === 'maturing' || l.attributes.wip || l.attributes.blocked || (l.expires_at && l.expires_at <= now) ? 0 : Math.max(0, Number(l.quantity) - Number(l.reserved_quantity)), bookValueEur: D(l.book_value).toFixed(2), q: l.product_code === TABLE_PRODUCT ? tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), (now.getTime() - l.last_quality_at.getTime()) / H_MS) : decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, now),
        method: l.product_code === TABLE_PRODUCT ? (l.attributes.method ?? null) : null, product_name: l.attributes.product ?? null, wip: !!l.attributes.wip, expiresAt: l.expires_at?.toISOString() ?? null, harvestSeason: l.harvest_season })) });
  }
  const secondaryJobs=await many<{id:string;status:string;start_at:Date;end_at:Date;family:string;qty:string;detail:SecondaryDetail;cultivar:string|null;ord:number|null;blocked_reason:string|null}>(q,`SELECT j.id,j.status,j.start_at,j.end_at,j.family,j.quantity::text AS qty,j.detail->'secondary' AS detail,l.cultivar_code AS cultivar,t.ord,j.blocked_reason FROM ind_jobs j LEFT JOIN inventory_lots l ON l.id=j.input_lot_id LEFT JOIN ind_silo_tanks t ON t.location_id::text=j.detail->'secondary'->>'tankLocationId' WHERE j.site_id=$1 AND j.company_id=$2 AND j.kind='secondary' AND (j.status IN ('queued','running','blocked') OR j.id IN (SELECT id FROM ind_jobs WHERE site_id=$1 AND company_id=$2 AND kind='secondary' AND status='completed' ORDER BY end_at DESC,seq DESC LIMIT 10)) ORDER BY CASE j.status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END, CASE WHEN j.status='completed' THEN -extract(epoch from j.end_at) ELSE extract(epoch from j.start_at) END, j.seq`,[s.id,companyId]);
  return { siteId: s.id, seasonNo: season, tanks: out, secondaryJobs:secondaryJobs.map(j=>({id:j.id,status:j.status,family:j.family,cultivar:j.cultivar,ord:j.ord,method:j.detail.method,product:j.detail.product,inKg:Number(j.qty),outKg:j.detail.outKg,formats:j.detail.formats??[],startAt:j.start_at?.toISOString()??null,endAt:j.end_at?.toISOString()??null,blockedReason:j.blocked_reason})), methods: TABLE_METHODS.map((m) => ({ method: m, ...methodCfg(w.reg, m) })), recipePaths: w.reg.param<Record<string, Record<string, string[]>>>('mensa.recipe_paths') };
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
  return { season, chosen, available: ready.length, maturity, blocked, quote: kg.gt(0) ? campaignQuote(w.reg, r.method, kg, chosen.map(x=>x.kg)) : null };
}
export async function previewCampaign(q: Queryable, worldId: string, companyId: string, r: CampaignRequest, now: Date) {
  const s = await site(q, worldId, companyId, r.siteId); const w = await loadWorldV3522(q, worldId);
  const p = await campaignPlan(q, w, s, r, now);
  return { tanks: p.chosen.map((c) => ({ locationId: c.t.location_id, ord: c.t.ord, kg: c.kg.toNumber() })), availableTanks: p.available, maturity: p.maturity, blocked: p.blocked,
    quote: p.quote ? { kg: p.quote.kg.toNumber(), outputKg: p.quote.outputKg.toNumber(), wasteKg: p.quote.wasteKg.toNumber(), costEur: money(p.quote.costEur), durationH: p.quote.durationH, readyAt: new Date(now.getTime() + p.quote.durationH * H_MS).toISOString(), expiryMonth: p.quote.expiryMonth } : null,
    notes: ['Il costo del trattamento comprende gli eventuali lavaggi previsti dal metodo.', ...(r.method === 'CA' ? ['Californiana: prodotto WIP non commerciabile prima di CF→ST (OE-065).'] : [])] };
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
    await coverWithRevolving(tx,{companyId:i.companyId,use:'industrial_processing',amountEur:p.quote.costEur,ref:`campaign:${c.id}`,at:i.now});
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
  const c = await maybeOne<{ id: string; world_id: string; company_id: string; site_id: string; method: string; tank_ids: string[]; kg: string; output_kg:string; cost_eur: string; status: string; started_at: Date }>(tx,
    `SELECT id, world_id, company_id, site_id, method, tank_ids, kg::text, output_kg::text, cost_eur::text, status, started_at FROM ind_campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
  if (!c || c.status !== 'maturing') return false;
  const w = await loadWorldV3522(tx, c.world_id); const cfg = methodCfg(w.reg, c.method); const ev = `ind-campaign:${c.id}`;
  await lockOwnCash(tx, c.company_id);
  const {inventoryOutflowCents}=await import('./agri-ops');
  const balanceBefore=await inventoryOutflowCents(tx,c.company_id);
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
  const tankTotals=new Map<string,Decimal>();
  for(const l of inputs)tankTotals.set(l.location_id,(tankTotals.get(l.location_id)??D(0)).plus(l.quantity));
  const targets=new Map([...tankTotals].map(([id,total])=>[id,total.times(cfg.yield).floor()]));
  const rounded=[...targets.values()].reduce((sum,kg)=>sum.plus(kg),D(0));
  // Existing authorized campaigns keep the previously quoted quantity.
  const whole=rounded.eq(c.output_kg);
  const tankProgress=new Map<string,{input:Decimal;output:Decimal}>();
  let allocated = D(0); let cumulativeKg = D(0); let allocatedOutput = D(0);let discardedValue=D(0);
  for (const [index,l] of inputs.entries()) {
    const r = await consumeReservedLot(tx, { companyId: c.company_id, lotId: l.id, sourceType: 'ind_campaign', sourceId: c.id, quantity: l.quantity, eventId: ev, at });
    // Ripartizione cumulativa: anche migliaia di lotti non generano differenze di arrotondamento.
    cumulativeKg = cumulativeKg.plus(l.quantity);
    const cumulative = index === inputs.length - 1 ? D(c.cost_eur) : D(c.cost_eur).times(cumulativeKg).div(c.kg).toDecimalPlaces(4);
    const value = D(r.value).plus(cumulative.minus(allocated)); allocated = cumulative;
    let kg:Decimal;
    if(whole){
      const progress=tankProgress.get(l.location_id)??{input:D(0),output:D(0)};
      const input=progress.input.plus(l.quantity);
      const output=targets.get(l.location_id)!.times(input).div(tankTotals.get(l.location_id)!).toDecimalPlaces(6);
      kg=output.minus(progress.output);tankProgress.set(l.location_id,{input,output});
    }else{
      const cumulativeOutput = cumulativeKg.times(cfg.yield).toDecimalPlaces(6);
      kg = cumulativeOutput.minus(allocatedOutput); allocatedOutput = cumulativeOutput;
    }
    const q0 = decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, c.started_at);
    if (kg.lt(0)) throw new Error('Campagna: output negativo');
    // Accorpamento fisico limitato alle nuove produzioni realmente equivalenti. Per merci esterne o metadati incompleti resta il percorso precedente.
    const key = campaignConsolidationKey({lotId:l.id,locationId:l.location_id,cultivar:l.cultivar_code,harvestSeason:l.harvest_season,category:l.category_code,originRegionId:l.origin_region_id,method:c.method,qSnapshot:q0,extCost:l.ext_cost_eur,extUnitCost:l.ext_unit_eur,attributes:l.attributes});
    const members = groups.get(key) ?? []; members.push({l,kg,value,q0,waste:D(l.quantity).minus(kg)}); groups.set(key,members);
  }
  for (const members of groups.values()) {
    const first = members[0]!; const l=first.l; const kg=members.reduce((sum,m)=>sum.plus(m.kg),D(0)); const value=members.reduce((sum,m)=>sum.plus(m.value),D(0));
    const waste=members.reduce((sum,m)=>sum.plus(m.waste),D(0));
    if(kg.eq(0)){discardedValue=discardedValue.plus(value);continue;}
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
      for (const m of members) if(m.kg.gt(0))await tx.query(`INSERT INTO lot_lineage(parent_lot_id,child_lot_id,consumed_quantity,unit) VALUES ($1,$2,$3,'kg')`,[m.l.id,lot.id,m.kg.toFixed(6)]);
    }
  }
  if(discardedValue.gt(0)){
    const amount=(await inventoryOutflowCents(tx,c.company_id)).minus(balanceBefore);
    if(!amount.eq(0))await postEntry(tx,{companyId:c.company_id,eventId:ev,postingKey:'rounding_loss',effectiveAt:at,description:'Scarto tecnico arrotondamento campagna',lines:amount.gt(0)?[{accountCode:'5100',debit:money(amount)},{accountCode:INVENTORY_ACCOUNT,credit:money(amount)}]:[{accountCode:INVENTORY_ACCOUNT,debit:money(amount.neg())},{accountCode:'5100',credit:money(amount.neg())}]});
  }
  for (const loc of c.tank_ids) await tx.query(`UPDATE ind_silo_tanks SET status = 'mature' WHERE location_id = $1`, [loc]);
  await releaseEmptiedSiloTanks(tx,c.site_id);
  await tx.query(`UPDATE ind_campaigns SET status = 'completed' WHERE id = $1`, [c.id]);
  await scrapSmallOliveSilosTx(tx,c.world_id,c.company_id,c.site_id,at);
  return true;
}

// ------------------------------------------------------------------------------------------------ OE-064 trasformazioni secondarie
type SecondaryFormat = {formatId:string;units:number};
type SecondaryOutput = { locationId:string; inputKg:string; outputKg:string };
interface SecondaryDetail { destinations?:SecondaryOutput[]; formats?:SecondaryFormat[]; destinationContainers?:string[]; inputs?:Array<{lotId:string;kg:string}>; method: string; product: string; tankLocationId: string; lotId: string; inKg: number; outKg: number; steps: Array<{ family: string; level: number; realH: number; inKg: number; outKg: number; wasteKg: number; machineIds: string[] }>;
  oil: Array<{ lotId: string; liters: number }>; ingredientEur: string; processEur: string; wasteKg: number }
export interface SecondaryRequest { siteId: string; lotId: string; product: string; kg?: number; formats?:SecondaryFormat[] }
/** Internal relocation of intact lots: no blend, no expiry/quality/value change, no reserved stock moved. */
export async function consolidateMatureStockTx(tx:Tx,worldId:string,companyId:string,siteId:string,at:Date) {
  await lockOwnCash(tx,companyId);
  const tanks=await siloTanks(tx,siteId,true);
  const mature=tanks.filter(t=>t.status==='mature'&&t.asset_status==='active');
  const vacant=tanks.filter(t=>t.status==='empty'&&t.asset_status==='active');
  const locations=[...mature,...vacant].map(t=>t.location_id);
  if(!locations.length)return {movedKg:0,freed:0,scrappedKg:0,writeOffEur:'0.00'};
  const rows=await many<FreshLot & {product_code:string;unit:string;origin_region_id:string|null;expires_at:Date|null}>(tx,
    `SELECT ${FRESH_COLS},product_code,unit::text,origin_region_id,expires_at FROM inventory_lots WHERE world_id=$1 AND company_id=$2 AND location_id=ANY($3::uuid[]) AND status='available' AND quantity>0 ORDER BY id FOR UPDATE`,[worldId,companyId,locations]);
  const groups=new Map<string,typeof rows>();
  const byTank=new Map(locations.map(id=>[id,rows.filter(l=>l.location_id===id)]));
  const key=(l:typeof rows[number])=>drumSitePoolKey({...l,site_id:siteId});
  const matureIds=new Set(mature.map(t=>t.location_id));
  const eligible=(l:typeof rows[number])=>matureIds.has(l.location_id)&&l.product_code===TABLE_PRODUCT&&!l.attributes.blend&&!l.attributes.wip&&!l.attributes.blocked&&(!l.expires_at||l.expires_at>at);
  for(const l of rows)if(eligible(l)){const k=key(l);const a=groups.get(k)??[];a.push(l);groups.set(k,a);}
  const busy=new Set((await many<{location_id:string}>(tx,`SELECT DISTINCT location_id FROM ind_space_reservations WHERE location_id=ANY($1::uuid[]) AND state='active'`,[locations])).map(x=>x.location_id));
  // Do not move into or out of a silo with active lot reservations: a pending job may rely on that physical location.
  for(const l of rows)if(D(l.reserved_quantity).gt(0))busy.add(l.location_id);
  let moved=D(0);
  for(const [k,lots] of groups){
    const qty=(id:string)=> (byTank.get(id)??[]).reduce((n,l)=>n.plus(l.quantity),D(0));
    const dests=mature.filter(t=>!busy.has(t.location_id)&&(byTank.get(t.location_id)??[]).length>0&&(byTank.get(t.location_id)??[]).every(l=>eligible(l)&&key(l)===k)).sort((a,b)=>qty(b.location_id).cmp(qty(a.location_id))||a.location_id.localeCompare(b.location_id));
    // If the residue is spread over mixed tanks, use one genuinely empty tank, provided the whole group fits.
    const distinct=new Set(lots.map(l=>l.location_id));
    const total=lots.reduce((n,l)=>n.plus(l.quantity),D(0));
    const empty=!dests.length&&distinct.size>1&&lots.every(l=>!busy.has(l.location_id))?vacant.find(t=>!busy.has(t.location_id)&&!byTank.get(t.location_id)?.length&&D(t.capacity).gte(total)):undefined;
    if(!dests.length&&!empty)continue;
    if(empty){
      const from=mature.find(t=>t.location_id===lots[0]!.location_id)!;
      const season=Math.max(0,...mature.filter(t=>distinct.has(t.location_id)).map(t=>t.campaign_season??0));
      await tx.query(`UPDATE ind_silo_tanks SET status='mature',cultivar=$2,calibre=$3,maturity=$4,campaign_season=greatest(coalesce(campaign_season,0),$5),campaign_id=NULL WHERE location_id=$1`,[empty.location_id,from.cultivar,from.calibre,from.maturity,season]);
      matureIds.add(empty.location_id);
    }
    const destinations=empty?[empty]:dests;
    const rank=new Map(destinations.map((t,i)=>[t.location_id,i]));
    for(const l of [...lots].sort((a,b)=>qty(a.location_id).cmp(qty(b.location_id))||a.id.localeCompare(b.id))){
      if(busy.has(l.location_id)||D(l.reserved_quantity).gt(0))continue;
      const from=l.location_id;
      const dest=destinations.find(t=>t.location_id!==from&&(rank.get(t.location_id)??Infinity)<(rank.get(from)??Infinity)&&qty(t.location_id).plus(l.quantity).lte(t.capacity));
      if(!dest)continue;
      await tx.query('UPDATE inventory_lots SET location_id=$2 WHERE id=$1',[l.id,dest.location_id]);
      await writeOutbox(tx,{worldId,companyId,type:'SILO_RESIDUAL_CONSOLIDATED',aggregateType:'inventory_lot',aggregateId:l.id,payload:{from,to:dest.location_id,kg:l.quantity,at:at.toISOString()},actor:'engine:stock'});
      byTank.set(from,byTank.get(from)!.filter(x=>x.id!==l.id));l.location_id=dest.location_id;byTank.get(dest.location_id)!.push(l);moved=moved.plus(l.quantity);
    }
  }
  await releaseEmptiedSiloTanks(tx,siteId);
  // A full or reserved receiver may prevent relocation today. Never scrap recoverable stock merely for that reason.
  const keepLocations=new Set<string>();
  for(const lots of groups.values())if(lots.reduce((n,l)=>n.plus(l.quantity),D(0)).gte(1)){
    for(const l of lots)keepLocations.add(l.location_id);
  }
  const after=await scrapUnusableOliveSilosTx(tx,worldId,companyId,siteId,at,keepLocations);
  return {movedKg:moved.toNumber(),freed:after.freed+mature.filter(t=>!byTank.get(t.location_id)?.length&&!busy.has(t.location_id)).length,scrappedKg:after.scrappedKg,writeOffEur:after.writeOffEur};
}
export async function consolidateMatureStock(pool:pg.Pool,worldId:string,companyId:string,siteId:string,at:Date){
  return withTx(pool,async tx=>{await site(tx,worldId,companyId,siteId,true);return consolidateMatureStockTx(tx,worldId,companyId,siteId,at);});
}
async function secondaryPlan(q: Queryable, w: WorldV3522, s: SiteRow, r: SecondaryRequest, now: Date) {
  const l = await maybeOne<FreshLot & { product_code: string; expires_at: Date | null; unit:string; origin_region_id:string|null }>(q, `SELECT ${FRESH_COLS}, product_code, expires_at,unit::text AS unit,origin_region_id FROM inventory_lots WHERE id = $1 AND company_id = $2 AND world_id=$3`, [r.lotId, s.company_id,w.id]);
  if (!l || l.product_code !== TABLE_PRODUCT || l.status !== 'available') throw new DomainError('NOT_FOUND', 'Lotto di olive trattate inesistente');
  const tank = await maybeOne<{ site_id: string; capacity: string;status:string }>(q, `SELECT t.site_id, t.status, st.capacity::text FROM ind_silo_tanks t JOIN storage_locations st ON st.id = t.location_id WHERE t.location_id = $1`, [l.location_id]);
  if (!tank || tank.site_id !== s.id) throw new DomainError('NOT_FOUND', 'Lotto non in una vasca di questa sede');
  const method = String(l.attributes.method); const blocked: string[] = [];
  if (l.attributes.product !== 'intere') blocked.push('Trasformazione secondaria solo su olive intere trattate: niente catene ripetute');
  if (l.expires_at && l.expires_at.getTime() <= now.getTime()) blocked.push('Lotto scaduto');
  if(tank.status!=='mature'||l.attributes.blocked)blocked.push('Vasca non matura o lotto bloccato');
  const path = recipePath(w.reg, method, r.product, l.cultivar_code);
  if ('blocked' in path) return { l, blocked: [path.blocked], plan: null, oil: [], inputs:[] as Array<{lotId:string;kg:string}>, availableKg:0,formats:[],plannedKg:0,finalCashEur:"0.00" };
  // SC/DN on a mature silo may process the aggregate mass of homogeneous source lots in ONE job.
  const pooled=r.kg!==undefined && method!=='CA' && !l.attributes.wip && !l.attributes.blend;
  const siteLots=pooled?await many<typeof l>(q,`SELECT ${FRESH_COLS},product_code,expires_at,unit::text AS unit,origin_region_id FROM inventory_lots WHERE world_id=$1 AND company_id=$2 AND location_id IN (SELECT location_id FROM ind_silo_tanks WHERE site_id=$3 AND status='mature') AND status='available' AND quantity>reserved_quantity ORDER BY expires_at NULLS LAST,produced_at,id`,[w.id,s.company_id,s.id]):[l];
  const candidates=siteLots.filter(x=>!pooled||drumSitePoolKey({...x,site_id:s.id})===drumSitePoolKey({...l,site_id:s.id})&&!x.attributes.wip&&!x.attributes.blocked&&(!x.expires_at||x.expires_at>now));
  const free=candidates.reduce((n,x)=>n.plus(D(x.quantity).minus(x.reserved_quantity)),D(0));
  const kg=r.kg!==undefined?D(r.kg).toDecimalPlaces(6):free;
  if (kg.lte(0) || kg.gt(free)) blocked.push(`Quantità fuori disponibilità (${free.toFixed(1)} kg liberi)`);
  const inputs:Array<{lotId:string;kg:string}>=[];let remaining=kg;
  for(const x of candidates){if(remaining.lte(0))break;const avail=D(x.quantity).minus(x.reserved_quantity);if(avail.lte(0))continue;const take=avail.lt(remaining)?avail:remaining;inputs.push({lotId:x.id,kg:take.toFixed(6)});remaining=remaining.minus(take);}
  if(remaining.gt(0))blocked.push('Scorta compatibile insufficiente');
  // The entire chain reserves its machines; separate machine families can run in parallel.
  const scheduled=await many<{end_at:Date;steps:SecondaryDetail['steps']}>(q,`SELECT end_at,detail->'secondary'->'steps' AS steps FROM ind_jobs WHERE site_id=$1 AND kind='secondary' AND status IN ('queued','running')`,[s.id]);
  const machineBookings=new Map<string,{freeAt:number;work:Decimal}>();
  for(const j of scheduled)for(const step of j.steps??[])for(const id of step.machineIds){
    const b=machineBookings.get(id)??{freeAt:now.getTime(),work:D(0)};
    b.freeAt=Math.max(b.freeAt,now.getTime()+1,(j.end_at?.getTime()??now.getTime())+1);
    b.work=b.work.plus(workHForRealH(w.reg,w.clock,step.family,step.level,step.realH));
    machineBookings.set(id,b);
  }
  let plannedStart=now.getTime();
  const levels: Array<{ family: string; level: number; ids: string[] }> = [];
  const mstate: Array<Mach | undefined> = [];
  for (const f of path.steps) {
    const ms = await machines(q, s.id, f);
    if (!ms.length) blocked.push(`Manca la macchina ${f} nella sede`);
    const selected=ms.sort((a,b)=>(machineBookings.get(a.id)?.freeAt??now.getTime())-(machineBookings.get(b.id)?.freeAt??now.getTime()))[0];
    mstate.push(selected);
    if(selected)plannedStart=Math.max(plannedStart,machineBookings.get(selected.id)?.freeAt??now.getTime());
    levels.push({ family: f, level: selected?.level ?? 1, ids: selected?[selected.id]:[] });
  }
  const chain = secondaryChain(w.reg, w.clock, levels.map((x) => ({ family: x.family, level: x.level })), kg);
  const startAt=new Date(plannedStart);
  const endAt=new Date(plannedStart+Math.ceil(chain.realH.toNumber()*H_MS));
  if(candidates.some(x=>inputs.some(i=>i.lotId===x.id)&&x.expires_at&&x.expires_at<=endAt))blocked.push('Le olive scadrebbero prima della fine della lavorazione in coda');
  if(chain.outKg.lt(1))blocked.push('La resa netta è inferiore a 1 kg');
  for (const [k, st] of chain.steps.entries()) {
    const m = mstate[k];
    if (m && !jobFitsResidualLife(w.reg, w.clock, { family: m.family, level: m.level, usedH: D(m.structural_used_h).plus(machineBookings.get(m.id)?.work??0) }, st.realH)) blocked.push(`Vita strutturale residua di ${m.family} insufficiente per concludere la catena`);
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
  const formats=await secondaryFormatOptions(q,w,s,l.cultivar_code,method,r.product);
  const chosen=r.formats??[];
  if(method==='CA'&&chosen.length)blocked.push('Californiana: usa la pipeline dedicata CF/ST');
  let plannedKg=D(0),finalCash=D(0);
  const cf=chosen.some(f=>f.formatId!=='PK04')?(await machines(q,s.id,'CF'))[0]:undefined;
  if(new Set(chosen.map(f=>f.formatId)).size!==chosen.length||chosen.length>5)blocked.push('Formati duplicati');
  for(const f of chosen){
    const opt=formats.find(x=>x.formatId===f.formatId);
    if(!opt||!Number.isSafeInteger(f.units)||f.units<1||f.units>10000000||(f.formatId==='PK04'&&f.units>200)){blocked.push('Formato o quantità non valida');continue;}
    const net=D(opt.netKg).times(f.units);
    plannedKg=plannedKg.plus(net);
    if(f.formatId==='PK04')finalCash=finalCash.plus(transferProcessCost(w.reg,'olives',net));
    else if(!cf)blocked.push('Manca la confezionatrice CF');
    else{const qq=packagingQuote(w.reg,w.clock,{formatId:f.formatId,netQty:net,family:'CF',level:cf.level,condition:Number(cf.condition),usedFraction:usedFraction(w,cf)});if(qq.blocked)blocked.push(qq.blocked);else finalCash=finalCash.plus(qq.process.totalEur);}

    if(f.units>opt.available)blocked.push(`${opt.label}: richiesti ${f.units}, liberi in sede ${opt.available}, mancanti ${f.units-opt.available} pz`);
  }
  if(plannedKg.gt(chain.outKg.toDecimalPlaces(6)))blocked.push('Confezioni richieste oltre i kg netti in uscita');
  // Every physical silo receives only its share of output; no fictitious extra capacity.
  const inputByLocation=new Map<string,Decimal>();
  for(const x of inputs){const loc=candidates.find(c=>c.id===x.lotId)!.location_id;inputByLocation.set(loc,(inputByLocation.get(loc)??D(0)).plus(x.kg));}
  const destinations:SecondaryOutput[]=[];
  let cum=D(0),allocatedOut=D(0);
  for(const [locationId,input] of inputByLocation){
    cum=cum.plus(input);
    const cumulativeOut=kg.gt(0)?chain.outKg.times(cum).div(kg).floor():D(0);
    const output=cumulativeOut.minus(allocatedOut);allocatedOut=cumulativeOut;
    destinations.push({locationId,inputKg:input.toFixed(6),outputKg:output.toFixed(6)});
    if(output.minus(input).gt(0)&&output.minus(input).gt(await freeCapacity(q,locationId)))blocked.push('Capienza insufficiente per la resa nella vasca sorgente');
  }
  return { l, blocked, plan: { method, product: r.product, kg, chain, levels,startAt,endAt,destinations }, oil,inputs,availableKg:free.toNumber(), formats, plannedKg:plannedKg.toNumber(),finalCashEur:money(finalCash) };
}
async function secondaryFormatOptions(q:Queryable,w:WorldV3522,s:SiteRow,cultivar:string|null,method:string,product:string){
  const stock=await many<{sku:string;n:string}>(q,`SELECT l.category_code AS sku,sum(l.quantity-l.reserved_quantity)::text AS n FROM inventory_lots l JOIN storage_locations st ON st.id=l.location_id WHERE l.company_id=$1 AND st.site_ref=$2 AND st.type='site_warehouse' AND l.product_code='PACKAGING' AND l.status='available' GROUP BY l.category_code`,[s.company_id,s.id]);
  const count=await one<{n:string}>(q,`SELECT count(*)::text AS n FROM pkg_containers WHERE company_id=$1 AND site_id=$2 AND format_id='PK04' AND ((status='empty' AND uses=0) OR status='clean') AND NOT EXISTS (SELECT 1 FROM ind_jobs sj WHERE sj.company_id=pkg_containers.company_id AND sj.kind='secondary' AND sj.status IN ('queued','running') AND (sj.detail->'secondary'->'destinationContainers') ? pkg_containers.id::text)`,[s.company_id,s.id]);
  const {drumReferences}=await import('./industrial-b2b');
  return ['PK01','PK02','PK03','PK04','PK09','PK10'].flatMap(formatId=>{
    const f=packFormat(w.reg,formatId); if(!f)return [];
    const allowed=formatId==='PK04'?drumReferences(w).some(x=>x.cultivar===cultivar&&x.method===method&&x.product===product):!('blocked' in packReference(w.reg,{formatId,oil:false,cultivar,method,product}));
    return allowed?[{formatId,label:f.formato,netKg:f.netto,available:Math.floor(Number(formatId==='PK04'?count.n:stock.find(x=>x.sku===formatId)?.n??0))}]:[];
  });
}
export async function previewSecondary(q: Queryable, worldId: string, companyId: string, r: SecondaryRequest, now: Date) {
  const s = await site(q, worldId, companyId, r.siteId); const w = await loadWorldV3522(q, worldId);
  const p = await secondaryPlan(q, w, s, r, now); // istante logico del mondo, non l'orologio reale
  const c = p.plan?.chain;
  const oilEur = p.oil.reduce((a, o) => a + o.liters * o.unitCost, 0);
  return { blocked: p.blocked, startAt:p.plan?.startAt.toISOString()??null,endAt:p.plan?.endAt.toISOString()??null,queued:!!p.plan&&p.plan.startAt>now, method: p.plan?.method ?? null, product: r.product, availableKg:p.availableKg, sourceLots:p.inputs.length, formats:p.formats, plannedKg:p.plannedKg, finalCashEur:p.finalCashEur,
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
    await tx.query(`SELECT id FROM inventory_lots WHERE company_id=$1 AND world_id=$2 AND location_id IN (SELECT location_id FROM ind_silo_tanks WHERE site_id=$3) ORDER BY id FOR UPDATE`,[i.companyId,i.worldId,s.id]);
    const p = await secondaryPlan(tx, w, s, i.request, i.now);
    if (p.blocked.length || !p.plan) throw blockedError('SECONDARY', p.blocked.join('; '));
    const c = p.plan.chain; const cash = c.processEur.plus(c.ingredientEur);
    if (i.expectedCashEur && i.expectedCashEur !== money(cash)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const start=p.plan.startAt;const end=p.plan.endAt;const queued=start>i.now;
    const detail: SecondaryDetail = { destinations:p.plan.destinations, formats:i.request.formats??[], inputs:p.inputs, method: p.plan.method, product: p.plan.product, tankLocationId: p.l.location_id, lotId: p.l.id, inKg: p.plan.kg.toNumber(), outKg: c.outKg.toNumber(),
      steps: c.steps.map((x, k) => ({ family: x.family, level: x.level, realH: x.realH.toNumber(), inKg: x.inKg.toNumber(), outKg: x.outKg.toNumber(), wasteKg: x.wasteKg.toNumber(), machineIds: p.plan!.levels[k]!.ids })),
      oil: p.oil.map((o) => ({ lotId: o.lotId, liters: o.liters })), ingredientEur: money(c.ingredientEur), processEur: money(c.processEur), wasteKg: c.wasteKg.toNumber() };
    const j = await one<{ id: string }>(tx, `INSERT INTO ind_jobs(world_id, company_id, site_id, kind, family, input_lot_id, quantity, status, queued_at, start_at, end_at, cost_eur, detail, idempotency_key)
      VALUES ($1,$2,$3,'secondary',$4,$5,$6,$12,$7,$13,$8,$9,$10,$11) RETURNING id`,
      [i.worldId, i.companyId, s.id, p.plan.levels.map((x) => x.family).join('>'), p.l.id, p.plan.kg.toFixed(6), i.now, end, money(cash), JSON.stringify({ secondary: detail }), i.idempotencyKey,queued?'queued':'running',start]);
    for(const x of p.inputs)await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId:x.lotId, sourceType: 'ind_job', sourceId:j.id, quantity:x.kg });
    for (const o of p.oil) await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: o.lotId, sourceType: 'ind_job', sourceId: j.id, quantity: o.liters.toFixed(6) });
    if (cash.gt(0)) { await coverWithRevolving(tx,{companyId:i.companyId,use:'industrial_processing',amountEur:cash,ref:`secondary:${j.id}`,at:i.now}); const res = await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'ind_job', sourceId: j.id, amount: money(cash) }); await tx.query('UPDATE ind_jobs SET cash_reservation_id = $2 WHERE id = $1', [j.id, res]); }
    for(const dest of p.plan.destinations){const growth=D(dest.outputKg).minus(dest.inputKg);if(growth.gt(0))await tx.query(`INSERT INTO ind_space_reservations(location_id, job_id, quantity) VALUES ($1,$2,$3)`,[dest.locationId,j.id,growth.toFixed(6)]);}
    if(detail.formats?.length){
      await tx.query('SAVEPOINT secondary_destination_check');
      let picks:Array<{lot_id:string;qty:string}>=[];let containers:string[]=[];let finalCash=D(0),places=0;
      try{
        await completeSecondary(tx,{id:j.id,world_id:i.worldId,company_id:i.companyId,site_id:s.id,quantity:p.plan.kg.toFixed(6),cost_eur:money(cash),detail:{secondary:detail}},end,true);
        const jobs=await many<{id:string;cost_eur:string;detail:{places:number;picks:Array<{lotId:string;units:number}>}}>(tx,`SELECT id,cost_eur::text,detail FROM ind_jobs WHERE company_id=$1 AND idempotency_key LIKE $2 AND kind='pack'`,[i.companyId,`secondary-destination:${j.id}:%`]);
        const amounts=new Map<string,Decimal>();
        for(const pack of jobs){finalCash=finalCash.plus(pack.cost_eur);places+=pack.detail.places;for(const x of pack.detail.picks)amounts.set(x.lotId,(amounts.get(x.lotId)??D(0)).plus(x.units));}
        picks=[...amounts].map(([lot_id,qty])=>({lot_id,qty:qty.toFixed(6)}));
        containers=(await many<{container_id:string}>(tx,`SELECT container_id FROM pkg_container_events WHERE company_id=$1 AND kind='filled' AND detail->>'sourceLotId' IN (SELECT x->>'lotId' FROM ind_jobs j2 CROSS JOIN LATERAL jsonb_array_elements(j2.detail->'outputs') x WHERE j2.id=$2)`,[i.companyId,j.id])).map(x=>x.container_id);
        finalCash=finalCash.plus(transferProcessCost(w.reg,'olives',150).times(containers.length));
      }
      finally{await tx.query('ROLLBACK TO SAVEPOINT secondary_destination_check');await tx.query('RELEASE SAVEPOINT secondary_destination_check');}
      // Reserve real packaging, clean drums, cash and net pallet places until the intermediate product is ready.
      for(const x of picks)await reserveLot(tx,{worldId:i.worldId,companyId:i.companyId,lotId:x.lot_id,sourceType:'secondary_final',sourceId:j.id,quantity:x.qty});
      if(containers.length)await tx.query('SELECT id FROM pkg_containers WHERE id=ANY($1::uuid[]) FOR UPDATE',[containers]);
      detail.destinationContainers=containers;
      await tx.query('UPDATE ind_jobs SET detail=$2 WHERE id=$1',[j.id,JSON.stringify({secondary:detail})]);
      if(finalCash.gt(0)){await coverWithRevolving(tx,{companyId:i.companyId,use:'industrial_processing',amountEur:finalCash,ref:`secondary-final:${j.id}`,at:i.now});await reserveCashV3522(tx,{worldId:i.worldId,companyId:i.companyId,sourceType:'secondary_final',sourceId:j.id,amount:money(finalCash)});}
      if(places>0)await reserveWarehousePlaces(tx,{worldId:i.worldId,companyId:i.companyId,siteId:s.id,refType:'secondary_final',refId:j.id,places,at:i.now});
    }
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_JOB_COMPLETE', ...eventSpec('IND_JOB_COMPLETE'), executeAt: queued?start:end, payload: { jobId: j.id }, idempotencyKey: queued?`ind-job-start:${j.id}`:`ind-job:${j.id}` });
    return { created: true, jobId: j.id, status:queued?'queued':'running',startAt:start.toISOString(),endAt: end.toISOString(), cashEur: money(cash) };
  });
}
async function completeSecondary(tx: Tx, j: { id: string; world_id: string; company_id: string; site_id:string; quantity: string; cost_eur: string; detail: { secondary: SecondaryDetail } }, at: Date, preflight=false): Promise<boolean> {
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
  const inputs=d.inputs??[{lotId:d.lotId,kg:j.quantity}];
  const sources=await many<FreshLot & {expires_at:Date|null;origin_region_id:string|null}>(tx,`SELECT ${FRESH_COLS}, expires_at,origin_region_id FROM inventory_lots WHERE id=ANY($1::uuid[]) AND company_id=$2 ORDER BY id FOR UPDATE`,[inputs.map(x=>x.lotId),j.company_id]);
  const byId=new Map(sources.map(x=>[x.id,x]));
  const src=byId.get(inputs[0]!.lotId)!;
  let value=D(j.cost_eur);
  for(const x of inputs){const r=await consumeReservedLot(tx,{companyId:j.company_id,lotId:x.lotId,sourceType:'ind_job',sourceId:j.id,quantity:x.kg,eventId:ev,at});value=value.plus(r.value);}
  for (const o of d.oil) value = value.plus((await consumeReservedLot(tx, { companyId: j.company_id, lotId: o.lotId, sourceType: 'ind_job', sourceId: j.id, quantity: o.liters.toFixed(6), eventId: ev, at })).value);
  value = value.toDecimalPlaces(4);
  const mixed=inputs.length>1;
  const expiry=sources.reduce<Date|null>((min,x)=>x.expires_at&&(!min||min>x.expires_at)?x.expires_at:min,null);
  const oldest=sources.reduce((min,x)=>x.produced_at<min?x.produced_at:min,src.produced_at);
  const outputQ=mixed?inputs.reduce((n,x)=>{const a=byId.get(x.lotId)!;return n+Number(x.kg)*tableQualityNow(w.reg,d.method,Number(a.attributes.qSnapshot??a.quality_score),Math.max(0,at.getTime()-new Date(String(a.attributes.treatedAt??a.last_quality_at.toISOString())).getTime())/H_MS);},0)/Number(j.quantity):Number(src.quality_score);
  const material={...src.attributes};
  if(mixed){for(const k of ['campaignId','campaignComponents','componentCount','consolidated','secondaryJobId','wasteKg'])delete material[k];Object.assign(material,{qSnapshot:Number(outputQ.toFixed(4)),treatedAt:at.toISOString(),mixedSecondary:true});}
  const destinations=(d.destinations??[{locationId:d.tankLocationId,inputKg:j.quantity,outputKg:D(d.outKg).toFixed(6)}]).filter(x=>D(x.outputKg).gt(0));
  if(!destinations.length || !destinations.reduce((n,x)=>n.plus(x.outputKg),D(0)).eq(d.outKg))throw new Error('Secondaria: ripartizione output non valida');
  const outputs:Array<{lotId:string;qty:number}>=[];
  const lineage=[...inputs.map(x=>({lotId:x.lotId,qty:D(x.kg),unit:'kg'})),...d.oil.map(x=>({lotId:x.lotId,qty:D(x.liters.toFixed(6)),unit:'l'}))];
  const assigned=new Map<string,Decimal>();let cumOut=D(0),assignedValue=D(0);
  for(const dest of destinations){
    cumOut=cumOut.plus(dest.outputKg);const ratio=cumOut.div(d.outKg);
    const cumulativeValue=value.times(ratio).toDecimalPlaces(4);const outValue=cumulativeValue.minus(assignedValue);assignedValue=cumulativeValue;
    const lot=await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes,origin_region_id)
      VALUES ($1,$2,$3,'${TABLE_PRODUCT}',$4,'kg',$5,$6,$7,$8,0,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [j.world_id,j.company_id,dest.locationId,`${d.method}:${d.product}`,dest.outputKg,outValue.toFixed(4),outputQ.toFixed(4),mixed?at:src.last_quality_at,mixed?oldest:at,expiry,src.cultivar_code,src.harvest_season,
      JSON.stringify({...material,...(src.attributes.origin==='npc_purchase'?{origin:'npc_transformed'}:{}),product:d.product,steps:d.steps.map(s=>s.family),wasteKg:D(d.wasteKg??0).times(D(dest.outputKg).div(d.outKg)).toNumber(),oilL:d.oil.reduce((a,o)=>a+o.liters,0),secondaryJobId:j.id}),src.origin_region_id]);
    await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'produce',$5,$6,$7,$8)`,[j.world_id,j.company_id,ev,lot.id,dest.outputKg,outValue.toFixed(4),outputQ.toFixed(4),at]);
    for(const x of lineage){const cum=x.qty.times(ratio).toDecimalPlaces(6);const delta=cum.minus(assigned.get(x.lotId)??D(0));assigned.set(x.lotId,cum);if(delta.gt(0))await tx.query(`INSERT INTO lot_lineage(parent_lot_id,child_lot_id,consumed_quantity,unit) VALUES($1,$2,$3,$4)`,[x.lotId,lot.id,delta.toFixed(6),x.unit]);}
    outputs.push({lotId:lot.id,qty:Number(dest.outputKg)});
  }
  await tx.query(`UPDATE ind_space_reservations SET state = 'consumed' WHERE job_id = $1 AND state = 'active'`, [j.id]);
  await tx.query(`UPDATE ind_jobs SET status = 'completed', detail = detail || $2::jsonb WHERE id = $1`, [j.id, JSON.stringify({ outputs })]);
  if(d.formats?.length){
    if(!preflight){
      await tx.query(`UPDATE inventory_reservations SET state='released' WHERE company_id=$1 AND source_type='secondary_final' AND source_id=$2 AND state='active'`,[j.company_id,j.id]);
      await releaseCashReservation(tx,j.company_id,'secondary_final',j.id);
      await closeWarehouseReservation(tx,{siteId:j.site_id,refType:'secondary_final',refId:j.id,state:'released',at});
    }
    await tx.query('SAVEPOINT secondary_destinations');
    try{
      const {startPackTx}=await import('./packaging');
      const {fillSecondaryOutputTx}=await import('./warehouse');
      for(const f of d.formats){
        const idempotencyKey=`secondary-destination:${j.id}:${f.formatId}`;
        if(f.formatId==='PK04')await fillSecondaryOutputTx(tx,{worldId:j.world_id,companyId:j.company_id,siteId:j.site_id,now:at,idempotencyKey,count:f.units,lotIds:outputs.map(x=>x.lotId)});
        else {
          const anchor=await one<{id:string}>(tx,`SELECT id FROM inventory_lots WHERE id=ANY($1::uuid[]) AND status='available' AND quantity>reserved_quantity ORDER BY id LIMIT 1`,[outputs.map(x=>x.lotId)]);
          await startPackTx(tx,{worldId:j.world_id,companyId:j.company_id,userId:'engine:secondary',now:at,idempotencyKey,request:{siteId:j.site_id,lotId:anchor.id,formatId:f.formatId,units:f.units}},outputs.map(x=>x.lotId));
        }
      }
      await tx.query('RELEASE SAVEPOINT secondary_destinations');
    }catch(e){
      await tx.query('ROLLBACK TO SAVEPOINT secondary_destinations');await tx.query('RELEASE SAVEPOINT secondary_destinations');
      if(preflight||!(e instanceof DomainError))throw e;
      const reason='Destinazioni finali non avviate: '+e.message+'. Prodotto conservato in vasca.';
      await tx.query('UPDATE ind_jobs SET blocked_reason=$2 WHERE id=$1',[j.id,reason]);
      for(const m of await many<{user_id:string}>(tx,'SELECT user_id FROM company_members WHERE company_id=$1',[j.company_id]))await tx.query(`INSERT INTO notifications(world_id,company_id,user_id,type,message,payload,created_at) VALUES($1,$2,$3,'SECONDARY_DESTINATION_BLOCKED',$4,$5,$6)`,[j.world_id,j.company_id,m.user_id,reason,JSON.stringify({jobId:j.id}),at]);
    }
    if(!preflight&&d.formats.some(f=>f.formatId==='PK04')){
      const {onPackagedOutput}=await import('./commercial-s02');await onPackagedOutput(tx,w,j.company_id,at);
    }
  }
  if(!preflight)await consolidateMatureStockTx(tx,j.world_id,j.company_id,j.site_id,at);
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
    await coverWithRevolving(tx,{companyId:i.companyId,use:'bulk_transfer',amountEur:p.cost,ref:`transfer:${i.idempotencyKey}`,at:i.now});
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
    const full = await one<{ category_code: string; unit: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string; harvest_season: number; origin_region_id:string|null; attributes: Record<string, unknown>; product_code: string }>(tx,
      'SELECT category_code, unit, quality_score::text, last_quality_at, decay_per_hour::text, produced_at, expires_at, cultivar_code, harvest_season, origin_region_id, attributes, product_code FROM inventory_lots WHERE id = $1', [p.l.id]);
    const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes, origin_region_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
      [i.worldId, i.companyId, i.request.targetLocationId, full.product_code, full.category_code, full.unit, qty, value.toDecimalPlaces(4).toString(), full.quality_score, full.last_quality_at, full.decay_per_hour, full.produced_at, full.expires_at, full.cultivar_code, full.harvest_season,
        JSON.stringify({ ...full.attributes, transferJobId: j.id }),full.origin_region_id]);
    await produced(tx, { world_id: i.worldId, company_id: i.companyId }, lot.id, qty, value, Number(full.quality_score), ev, i.now, p.l.id, full.unit);
    if (p.dstType === 'mensa_silo') {
      const t = await one<{ cultivar: string | null; calibre: string | null; maturity: string | null; campaign_season: number | null }>(tx, 'SELECT cultivar, calibre, maturity, campaign_season FROM ind_silo_tanks WHERE location_id = $1', [p.l.location_id]);
      await tx.query(`UPDATE ind_silo_tanks SET status = 'mature', cultivar = $2, calibre = $3, maturity = $4, campaign_season = greatest(coalesce(campaign_season,0), coalesce($5,0)) WHERE location_id = $1`, [i.request.targetLocationId, t.cultivar, t.calibre, t.maturity, t.campaign_season]);
      await consolidateMatureStockTx(tx,i.worldId,i.companyId,s.id,i.now);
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

// OIL03. Le olive dei conferenti non sono scorte dell'azienda.
// La chiave offerta è condivisa dalle sedi dello stesso distretto.
import { bulkOilPrice, cultivarHarvestWindows, harvestMaturity } from '@olive/simulation/v3522';
import { createHash as millHash } from 'node:crypto';
// MOL01: contratto di servizio (non un costo di acquisto olive).
// 17 €/q lordi; costo-obiettivo 8,5 €/q INCLUSO l'ammortamento già rilevato a fine annata.
// I costi correnti (energia, personale, acqua, consumabili) non scendono sotto 6 €/q.
const MILL_SERVICE_TARIFF_CENTS=17;
const MILL_SERVICE_TARGET_COST=D('0.085');
const MILL_SERVICE_MIN_OPEX=D('0.06');
const MILL_SERVICE_ENTRY_DEMAND=125_000;
const MILL_SERVICE_ENTRY_NOMINAL=500;
function millDemandCapacity(nominal:number){
 const units=Math.max(0,nominal/MILL_SERVICE_ENTRY_NOMINAL);
 // Microfrantoio: metà della domanda base; oltre L1 crescita a rendimenti decrescenti.
 return Math.floor(MILL_SERVICE_ENTRY_DEMAND*(units<=1?units:Math.sqrt(units))/100)*100;
}
type MillAssetTerms={id:string;capex_eur:string;work_h:string;depreciated_eur:string};
function millDepreciation(w:WorldV3522,ms:Mach[],assetTerms:MillAssetTerms[],realH:Decimal){
 return ms.reduce((total,m)=>{
  const a=assetTerms.find(x=>x.id===m.id);
  if(!a)throw new Error('Dati contabili frantoio mancanti');
  const wh=D(workHForRealH(w.reg,w.clock,m.family,m.level,realH).toFixed(4));
  const capex=D(a.capex_eur),bookDep=D(a.depreciated_eur);
  const before=Decimal.min(capex,Decimal.max(bookDep,machineUsageDepreciation(w.reg,m.family,capex,a.work_h)));
  const after=Decimal.min(capex,Decimal.max(before,machineUsageDepreciation(w.reg,m.family,capex,D(a.work_h).plus(wh))));
  return total.plus(after.minus(before));
 },D(0));
}
type MillChoice={payment:'cash'|'oil'|'half';buy:number};
type MillCall={worldId:string;companyId:string;siteId:string;now:Date}&MillChoice;
async function millBoard(q:Queryable,i:MillCall){
 const s=await site(q,i.worldId,i.companyId,i.siteId);
 const w=await loadWorldV3522(q,i.worldId);
 const sp=seasonPosition(w.clock,w.epoch,i.now);
 const cultivar=w.reg.param<Array<{district_id:string;cultivar:string}>>('land.districts').find(x=>x.district_id===s.district_id)!.cultivar;
 const [start,end]=cultivarHarvestWindows(w.reg,cultivar).oil;
 const h=sp.elapsedH.toNumber(),slot=Math.floor((h-start)/6);
 const date=(n:number)=>new Date(sp.startsAt.getTime()+n*H_MS).toISOString();
 const ms=(await machines(q,s.id,'FR')).filter(m=>m.id!=='external');
 const rate=familyRate(w,ms);
 // Un bacino per azienda e distretto: cambiare sede o riaprire la schermata non ripristina la domanda.
 const districtMills=await many<{level:number;technical_eur:string}>(q,`SELECT a.level,a.technical_eur::text
  FROM ind_assets a JOIN ind_sites d ON d.id=a.site_id
  WHERE a.world_id=$1 AND a.company_id=$2 AND d.district_id=$3 AND d.status='active'
    AND a.kind='machine' AND a.family='FR' AND a.status='active'`,[w.id,i.companyId,s.district_id]);
 const nominal=districtMills.reduce((n,m)=>n+machineNominal(w.reg,'FR',m.level)*(m.level===1&&Number(m.technical_eur)===30000?.5:1),0);
 const quotaKg=millDemandCapacity(nominal);
 const usage=await one<{accepted:string;completed:string}>(q,`SELECT
  coalesce(sum(j.quantity),0)::text AS accepted,
  coalesce(sum(j.quantity) FILTER (WHERE j.status='completed'),0)::text AS completed
  FROM ind_jobs j JOIN ind_sites d ON d.id=j.site_id
  WHERE j.world_id=$1 AND j.company_id=$2 AND d.district_id=$3 AND j.kind='fr' AND j.family='FR'
    AND j.detail ? 'contract' AND j.queued_at >= $4`,[w.id,i.companyId,s.district_id,sp.startsAt]);
 const acceptedKg=Number(usage.accepted),completedKg=Number(usage.completed);
 const remainingKg=Math.max(0,Math.floor(quotaKg-acceptedKg));
 const assetTerms=ms.length?await many<MillAssetTerms>(q,'SELECT id,capex_eur::text,work_h::text,depreciated_eur::text FROM ind_assets WHERE id=ANY($1::uuid[])',[ms.map(m=>m.id)]):[];

 const busy=await maybeOne(q,"SELECT 1 FROM ind_jobs WHERE site_id=$1 AND family='FR' AND status IN ('queued','running')",[s.id]);
 const jobs=await many<{status:string;end_at:Date;c:MillDeal}>(q,`SELECT status,end_at,detail->'contract' c FROM ind_jobs WHERE site_id=$1 AND company_id=$2 AND detail ? 'contract' AND queued_at >= $3 ORDER BY seq DESC`,[s.id,i.companyId,sp.startsAt]);
 const used=await many<{k:string}>(q,"SELECT detail->'contract'->>'key' k FROM ind_jobs WHERE company_id=$1 AND detail ? 'contract' AND queued_at >= $2",[i.companyId,sp.startsAt]);
 const blocked=s.status!=='active'?'Sede non attiva':!rate.gt(0)?'Serve un frantoio proprio operativo':h<start||h>=end?'Fuori dalla raccolta locale':busy?'Linea occupata. Riprendi dopo la coda in corso.':remainingKg<=0?'Domanda conto terzi esaurita per questa annata.':'';
 const offers=[];
 if(!blocked)for(const n of [0,1,2]){
  const key=[s.district_id,sp.season,slot,n].join(':');
  if(used.some(x=>x.k===key))continue;
  const seed=millHash('sha256').update(w.id+key).digest();
  const kg=Math.min(remainingKg,Math.max(100,Math.round(Math.min(60000,rate.toNumber()*[.35,1,2.4][n]!)*(.8+seed[0]!/640)/100)*100));
  const duration=D(kg).div(rate);
  if(!ms.every(m=>jobFitsResidualLife(w.reg,w.clock,{family:'FR',level:m.level,usedH:m.structural_used_h},duration)))continue;
  const gen={lotKey:key+':'+w.id,cultivar,health:.82+seed[1]!/1500,freshDecayPerH:w.reg.param<number>('agriculture.harvest.fresh_decay_real_h'),damageMultiplier:1,waitingH:seed[2]!/120,millCondition:ms.reduce((a,m)=>a+Number(m.condition)/100*structuralCapacityFactor(w.reg,usedFraction(w,m)).toNumber(),0)/ms.length,maturity:harvestMaturity(w.reg,start+slot*6,cultivar).oil};
  const analysis=generateOilLot(w.reg,gen),quality=oilQuality(w.reg,analysis);
  const y=oilYield(w.reg,cultivar,gen.maturity,kg),liters=y.liters.toDecimalPlaces(6);
  const price=bulkOilPrice(w.reg,cultivar,quality.q)?.pBaseEurL.toDecimalPlaces(2);
  if((!price||price.lte(0)||quality.cls==='lampante')&&(i.payment!=='cash'||i.buy))continue;
  const tariff=MILL_SERVICE_TARIFF_CENTS,fee=D(kg).times(tariff).div(100).toDecimalPlaces(2);
  const depreciation=millDepreciation(w,ms,assetTerms,duration);
  // Solo OPEX in cassa. L'ammortamento stimato non e' una seconda uscita monetaria.
  const cost=D(kg).times(MILL_SERVICE_TARGET_COST).toDecimalPlaces(2);

  const barter=fee.times(i.payment==='cash'?0:i.payment==='half'?.5:1).toDecimalPlaces(2);
  const shareL=barter.gt(0)?barter.div(price!).toDecimalPlaces(6):D(0);
  if(shareL.gt(liters))continue;
  const buyL=liters.minus(shareL).times(i.buy).div(100).toDecimalPlaces(6);
  const purchase=buyL.times(price??0).toDecimalPlaces(2);
  const keep=shareL.plus(buyL),cash=fee.minus(barter),reserve=Decimal.max(0,purchase.plus(cost).minus(cash));
  const deal={economicsVersion:1,key,kg,cultivar,season:sp.season,tariff,fee:money(fee),payment:i.payment,buy:i.buy,cash:money(cash),barter:money(barter),shareL:shareL.toNumber(),buyL:buyL.toNumber(),price:price?.toNumber()??0,purchase:money(purchase),keep:keep.toNumber(),returned:liters.minus(keep).toNumber(),liters:liters.toNumber(),yieldPct:y.massFraction*100,cls:quality.cls,q:quality.q,cost:money(cost),depreciation:money(depreciation),margin:money(fee.minus(cost)),cashDelta:money(cash.minus(purchase).minus(cost)),reserve:money(reserve),hours:duration.toNumber(),gen,analysis,machines:ms.map(m=>m.id)};
  offers.push({...deal,quote:millHash('sha256').update(JSON.stringify(deal)).digest('hex')});
 }
 return {blocked,cultivar,start:date(start),end:date(end),until:date(Math.min(end,start+6*(slot+1))),offers,jobs,demand:{quotaKg,acceptedKg,completedKg,remainingKg,tariffEurQ:MILL_SERVICE_TARIFF_CENTS}};
}
type MillDeal={economicsVersion?:number;depreciation?:string;key:string;kg:number;cultivar:string;season:number;fee:string;cash:string;barter:string;purchase:string;keep:number;cost:string;reserve:string;q:number;cls:string;analysis:OilAnalysis;gen:unknown;liters:number;returned:number;cashDelta:string;margin:string};
function serviceTerms(c:MillDeal){
 return {...c,cost:'0.00',margin:c.fee,cashDelta:money(D(c.cash).minus(c.purchase)),reserve:money(Decimal.max(0,D(c.purchase).minus(c.cash)))};
}

// Solo addebiti storici riconciliati con entrambe le righe contabili e il contratto.
async function millDebits(q:Queryable,company:string,siteId:string){
 return many<{id:string;event_id:string;amount:string;c:MillDeal}>(q,`
 SELECT j.id,e.event_id,j.cost_eur::text amount,j.detail->'contract' c
 FROM ind_jobs j JOIN journal_entries e ON e.company_id=j.company_id AND e.event_id='ind-job:'||j.id::text AND e.posting_key='mill-cost'
 WHERE j.company_id=$1 AND j.site_id=$2 AND j.family='FR' AND j.kind='fr' AND j.status='completed'
 AND j.detail ? 'contract' AND coalesce(j.detail->'contract'->>'economicsVersion','0')<>'1' AND j.cost_eur>0 AND j.cost_eur=(j.detail->'contract'->>'cost')::numeric
 AND EXISTS(SELECT 1 FROM journal_entries f WHERE f.company_id=j.company_id AND f.event_id=e.event_id AND f.posting_key='mill-fee')
 AND NOT EXISTS(SELECT 1 FROM journal_entries r WHERE r.company_id=j.company_id AND (r.reverses_entry_id=e.id OR (r.event_id=e.event_id AND r.posting_key='mill-cost-refund')))
 AND (SELECT count(*)=2 AND count(*) FILTER(WHERE a.code='5100' AND l.debit=j.cost_eur)=1
      AND count(*) FILTER(WHERE a.code='1000' AND l.credit=j.cost_eur)=1
      FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.entry_id=e.id)
 ORDER BY j.id`,[company,siteId]);
}
export async function millView(q:Queryable,i:MillCall){
 const board=await millBoard(q,i);
 const rows=await millDebits(q,i.companyId,i.siteId);
 return {...board,refund:money(rows.reduce((t,r)=>t.plus(r.amount),D(0)))};
}
export async function millRefund(pool:pg.Pool,i:{worldId:string;companyId:string;siteId:string;now:Date}){
 return withTx(pool,async tx=>{
  await site(tx,i.worldId,i.companyId,i.siteId,true);
  await lockOwnCash(tx,i.companyId);
  let total=D(0);
  for(const r of await millDebits(tx,i.companyId,i.siteId)){
   const result=await postEntry(tx,{companyId:i.companyId,eventId:r.event_id,postingKey:'mill-cost-refund',effectiveAt:i.now,
    description:'Storno costo molitura per terzi · '+r.c.kg+' kg',lines:[{accountCode:'1000',debit:r.amount},{accountCode:'5100',credit:r.amount}]});
   if(result.created)total=total.plus(r.amount);
   await tx.query("UPDATE ind_jobs SET cost_eur=0,detail=detail||$2::jsonb WHERE id=$1",[r.id,{contract:serviceTerms(r.c),refundedCost:r.amount}]);
  }
  return {refunded:money(total)};
 });
}
export async function millStart(pool:pg.Pool,i:MillCall&{quote:string;idem:string}){
 return withTx(pool,async tx=>{
  await site(tx,i.worldId,i.companyId,i.siteId,true);
  const available=await lockOwnCash(tx,i.companyId);
  const old=await maybeOne<{id:string;quote:string}>(tx,"SELECT id,detail->'contract'->>'quote' quote FROM ind_jobs WHERE company_id=$1 AND idempotency_key=$2",[i.companyId,'mill:'+i.idem]);
  if(old){if(old.quote!==i.quote)throw new DomainError('QUOTE_EXPIRED','Richiesta già utilizzata');return {created:false,jobId:old.id}}
  const board=await millBoard(tx,i);
  const c=board.offers.find(x=>x.quote===i.quote);
  if(!c)throw new DomainError('QUOTE_EXPIRED',board.blocked||'Offerta cambiata o già lavorata. Aggiorna.');
  if(Number(c.reserve)>0 && available.lt(c.reserve))throw new DomainError('INSUFFICIENT_FUNDS','Cassa libera richiesta per costi operativi e acquisto: '+c.reserve+' €. Riduci il ritiro o scegli pagamento in denaro.');
  const end=new Date(i.now.getTime()+Math.ceil(c.hours*H_MS));
  const {id}=await one<{id:string}>(tx,`INSERT INTO ind_jobs(world_id,company_id,site_id,kind,family,quantity,status,queued_at,start_at,end_at,cost_eur,detail,idempotency_key)
    VALUES($1,$2,$3,'fr','FR',$4,'running',$5,$5,$6,$7,$8,$9) RETURNING id`,[i.worldId,i.companyId,i.siteId,c.kg,i.now,end,c.cost,{contract:c,machines:c.machines,realH:c.hours,cultivar:c.cultivar,category:'Conto terzi'},'mill:'+i.idem]);
  if(c.keep>0)await assignInox(tx,i.siteId,id,D(c.keep),c.cultivar,c.season);
  if(Number(c.reserve)>0){
  const res=await reserveCashV3522(tx,{worldId:i.worldId,companyId:i.companyId,sourceType:'ind_job',sourceId:id,amount:c.reserve});
  await tx.query('UPDATE ind_jobs SET cash_reservation_id=$2 WHERE id=$1',[id,res]);
  }
  await scheduleEvent(tx,{worldId:i.worldId,companyId:i.companyId,type:'IND_JOB_COMPLETE',...eventSpec('IND_JOB_COMPLETE'),executeAt:end,payload:{jobId:id},idempotencyKey:'ind-job:'+id});
  return {created:true,jobId:id,end};
 });
}
async function settleMill(tx:Tx,w:WorldV3522,j:{id:string;world_id:string;company_id:string;site_id:string},c:MillDeal,work:Decimal,at:Date){
 const eventId='ind-job:'+j.id,companyId=j.company_id;
 await lockOwnCash(tx,companyId);
 // Le commesse precedenti a MOL01 mantengono le condizioni gia' accettate.
 const modern=c.economicsVersion===1;
 const operating=modern?D(c.cost):D(0);
 const net=Decimal.max(0,D(c.purchase).plus(operating).minus(c.cash));
 if(net.gt(0))await consumeCashReservation(tx,companyId,'ind_job',j.id,net);
 await releaseCashReservation(tx,companyId,'ind_job',j.id);
 const entry={companyId,eventId,effectiveAt:at};
 await postEntry(tx,{...entry,postingKey:'mill-fee',description:'Macinatina · '+c.kg+' kg',lines:[{accountCode:'4100',credit:c.fee},...(Number(c.cash)?[{accountCode:'1000',debit:c.cash}]:[]),...(Number(c.barter)?[{accountCode:'1200',debit:c.barter}]:[])]});
 if(operating.gt(0))await postEntry(tx,{...entry,postingKey:'mill-opex-v1',description:'Costi esercizio molitura conto terzi (energia, personale, acqua e consumabili)',lines:[{accountCode:'5100',debit:money(operating)},{accountCode:'1000',credit:money(operating)}]});
 if(Number(c.purchase))await postEntry(tx,{...entry,postingKey:'mill-buy' ,description:'Ritiro olio del conferente',lines:[{accountCode:'1200',debit:c.purchase},{accountCode:'1000',credit:c.purchase}]});
 const outputs=[];
 const spaces=await many<{location_id:string;quantity:string}>(tx,"SELECT location_id,quantity::text FROM ind_space_reservations WHERE job_id=$1 AND state='active' ORDER BY id FOR UPDATE",[j.id]);
 const value=D(c.barter).plus(c.purchase);
 let used=D(0),allocated=D(0);
 for(const r of spaces){
  used=used.plus(r.quantity);
  const v=value.times(used).div(c.keep).toDecimalPlaces(4).minus(allocated);allocated=allocated.plus(v);
  const lot=await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,cultivar_code,harvest_season,attributes)
    VALUES($1,$2,$3,'OIL',$4,'l',$5,$6,$7,$8,0,$8,$9,$10,$11) RETURNING id`,[j.world_id,companyId,r.location_id,c.cls,r.quantity,v.toString(),c.q.toFixed(4),at,c.cultivar,c.season,{analysis:c.analysis,cls:c.cls,mode:'inox_ordinary',generation:c.gen,origin:{contract:c.key},jobId:j.id}]);
  await tx.query("INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'produce',$5,$6,$7,$8)",[j.world_id,companyId,eventId,lot.id,r.quantity,v.toString(),c.q.toFixed(4),at]);
  outputs.push({lotId:lot.id,qty:Number(r.quantity)});
 }
 if(!used.eq(c.keep)||!allocated.eq(value))throw new Error('Quadratura del ritiro olio fallita');
 await tx.query("UPDATE ind_space_reservations SET state='consumed' WHERE job_id=$1 AND state='active'",[j.id]);
 await tx.query("UPDATE ind_jobs SET status='completed',cost_eur=$4,work_h=$2,detail=detail||$3::jsonb WHERE id=$1",[j.id,work.toFixed(4),{outputs,contract:modern?c:serviceTerms(c)},money(operating)]);
 await pumpQueue(tx,w,j.site_id,'FR',at);
 return true;
}

/**
 * Crivellatura di olive non ancora acquistate: la riga di custodia non è inventario aziendale.
 * Solo per offerte già registrate dal servizio; nessuna rotta pubblica può fornire direttamente i dati di origine.
 */
type SourceSorting={weightG:number;health:number;water:number;methodPenaltyQ:number};
type ConsignmentSorting={id:string;world_id:string;company_id:string;site_id:string;district_id:string;season_no:number;cultivar:string;input_grams:string;status:string;decision_deadline_at:Date;source_info:SourceSorting;processing_job_id:string|null};
function sortingResult(w:WorldV3522,c:ConsignmentSorting){
 const g=Number(c.input_grams),x=c.source_info;
 if(!Number.isSafeInteger(g)||g<=0||!x||!Number.isFinite(x.weightG)||x.weightG<=0||![x.health,x.water].every(v=>Number.isFinite(v)&&v>=0&&v<=1)||!Number.isFinite(x.methodPenaltyQ)||x.methodPenaltyQ<0)throw new DomainError('VALIDATION_ERROR','Dati conferimento non validi');
 const split=classifyHarvest(w.reg,{kg:g/1000,cultivar:c.cultivar,weightG:x.weightG,h:x.health,ws:x.water,methodPenaltyQ:x.methodPenaltyQ,destination:'table'});
 return ripartisciClassificazioneConferente(g,split);
}
type SortingStartInput={worldId:string;companyId:string;siteId:string;consignmentId:string;now:Date};
export async function startConferenteSorting(pool:pg.Pool,i:SortingStartInput){
 return withTx(pool,tx=>startConferenteSortingTx(tx,i));
}
async function startConferenteSortingTx(tx:Tx,i:SortingStartInput){
  const s=await site(tx,i.worldId,i.companyId,i.siteId,true);activeSite(s);
  if(s.intake_policy==='oil')throw blockedError('POLICY','La sede non accetta olive da mensa');
  const c=await maybeOne<ConsignmentSorting>(tx,`SELECT id,world_id,company_id,site_id,district_id,season_no,cultivar,input_grams::text,status,decision_deadline_at,source_info,processing_job_id FROM npc_fresh_consignments WHERE id=$1 AND site_id=$2 AND company_id=$3 AND world_id=$4 FOR UPDATE`,[i.consignmentId,i.siteId,i.companyId,i.worldId]);
  if(!c)throw new DomainError('NOT_FOUND','Conferimento inesistente');
  if(c.status==='processing'&&c.processing_job_id)return {created:false,jobId:c.processing_job_id};
  if(c.status!=='offered'||c.decision_deadline_at<=i.now)throw blockedError('EXPIRED','Offerta non disponibile');
  if(c.district_id!==s.district_id)throw blockedError('DISTRICT','Conferimento non locale');
  const w=await loadWorldV3522(tx,i.worldId);
  if(seasonPosition(w.clock,w.epoch,i.now).season!==c.season_no)throw blockedError('SEASON','Annata del conferimento non valida');
  sortingResult(w,c); // valida prima di prenotare cassa o occupare la macchina
  const active=await maybeOne(tx,`SELECT 1 FROM ind_jobs WHERE site_id=$1 AND family='CR' AND status IN ('queued','running')`,[s.id]);
  if(active)throw blockedError('BUSY','Crivellatrice occupata: attendi la coda');
  const ms=await machines(tx,s.id,'CR'),rate=familyRate(w,ms),kg=D(c.input_grams).div(1000);
  if(rate.lte(0))throw blockedError('NO_MACHINE','Serve una crivellatrice propria attiva');
  const realH=kg.div(rate);
  if(!ms.every(m=>jobFitsResidualLife(w.reg,w.clock,{family:'CR',level:m.level,usedH:m.structural_used_h},realH)))throw blockedError('END_OF_LIFE','Vita residua della crivellatrice insufficiente');
  const end=new Date(i.now.getTime()+Math.ceil(realH.toNumber()*H_MS));
  if(end>=c.decision_deadline_at)throw blockedError('EXPIRED','Tempo insufficiente per concludere prima della scadenza');
  const cost=ms.reduce((total,m)=>{const x=crCost(w.reg,m.level,kg.times(machRate(w,m).div(rate)));return total.plus(inDirect(w,m,x.crEur))},D(0)).toDecimalPlaces(2);
  const available=await lockOwnCash(tx,i.companyId);
  if(available.lt(cost))throw new DomainError('INSUFFICIENT_FUNDS',`Liquidità insufficiente per la crivellatura (${money(cost)} €)`);
  const j=await one<{id:string}>(tx,`INSERT INTO ind_jobs(world_id,company_id,site_id,kind,family,quantity,status,queued_at,start_at,end_at,cost_eur,detail,idempotency_key)
   VALUES($1,$2,$3,'cr','CR',$4,'running',$5,$5,$6,$7,$8,$9) RETURNING id`,[i.worldId,i.companyId,s.id,kg.toString(),i.now,end,money(cost),{sortingContract:{consignmentId:c.id},machines:ms.map(m=>m.id),realH:realH.toNumber(),cultivar:c.cultivar,category:'Conferente esterno'},'npc-sort:'+c.id]);
  if(cost.gt(0)){const res=await reserveCashV3522(tx,{worldId:i.worldId,companyId:i.companyId,sourceType:'ind_job',sourceId:j.id,amount:money(cost)});await tx.query('UPDATE ind_jobs SET cash_reservation_id=$2 WHERE id=$1',[j.id,res]);}
  await tx.query(`UPDATE npc_fresh_consignments SET status='processing',processing_job_id=$2,version=version+1 WHERE id=$1`,[c.id,j.id]);
  await scheduleEvent(tx,{worldId:i.worldId,companyId:i.companyId,type:'IND_JOB_COMPLETE',...eventSpec('IND_JOB_COMPLETE'),executeAt:end,payload:{jobId:j.id},idempotencyKey:'ind-job:'+j.id});
  return {created:true,jobId:j.id,end,costEur:money(cost)};
}
async function settleConferenteSorting(tx:Tx,w:WorldV3522,j:{id:string;world_id:string;company_id:string;site_id:string;cost_eur:string},consignmentId:string,work:Decimal,at:Date){
 const c=await maybeOne<ConsignmentSorting>(tx,`SELECT id,world_id,company_id,site_id,district_id,season_no,cultivar,input_grams::text,status,decision_deadline_at,source_info,processing_job_id FROM npc_fresh_consignments WHERE id=$1 AND company_id=$2 AND world_id=$3 AND site_id=$4 FOR UPDATE`,[consignmentId,j.company_id,j.world_id,j.site_id]);
 if(!c||c.status!=='processing'||c.processing_job_id!==j.id)throw new Error('Custodia non coerente con la crivellatura');
 const split=sortingResult(w,c);
 await lockOwnCash(tx,j.company_id);
 if(D(j.cost_eur).gt(0)){
  await consumeCashReservation(tx,j.company_id,'ind_job',j.id,j.cost_eur);
  await postEntry(tx,{companyId:j.company_id,eventId:'ind-job:'+j.id,postingKey:'npc-sorting-cost',effectiveAt:at,description:'Crivellatura olive del conferente',lines:[{accountCode:'5100',debit:j.cost_eur},{accountCode:'1000',credit:j.cost_eur}]});
 }
 for(const [category,grams] of Object.entries(split))await tx.query(`INSERT INTO npc_fresh_consignment_fractions(consignment_id,category,sorted_grams) VALUES($1,$2,$3)`,[c.id,category,grams]);
 await tx.query(`UPDATE npc_fresh_consignments SET status='sorted',version=version+1 WHERE id=$1`,[c.id]);
 await tx.query(`UPDATE ind_jobs SET status='completed',work_h=$2,detail=detail||$3::jsonb WHERE id=$1`,[j.id,work.toFixed(4),{sortingResult:split}]);
 await pumpQueue(tx,w,j.site_id,'CR',at);
 return true;
}

import { alphaMarketParams, compatibleCapacityKg, kgEqOfTrade, npcPotentialKg } from './alpha-npc';
import { supplyState, supplyPrice, consumeSupply } from './alpha-npc-supply';

type SortingSelection={table_large:number;table_medium:number;table_small:number;oil:number};
type PurchaseConsignment=ConsignmentSorting&{maturity:TableMaturity;tech:string|null;created_at:Date;purchase_key:string|null;purchase_result:Record<string,unknown>|null};
class ConferenteQuote extends Error {constructor(readonly quote:{totalEur:string;goodsTableEur:string;goodsOilEur:string;freightEur:string}){super('quote')}}
/** Acquisto atomico dopo CR. Le frazioni non selezionate restano al conferente. */
export async function buyConferenteFractions(pool:pg.Pool,i:{worldId:string;companyId:string;siteId:string;consignmentId:string;now:Date;selection:SortingSelection;idem:string;expectedTotalEur:string;preview?:boolean}){
 const cats=['table_large','table_medium','table_small','oil'] as const;
 if(!i.idem||i.idem.length>120||!/^\d+\.\d{2}$/.test(i.expectedTotalEur)||cats.some(k=>!Number.isSafeInteger(i.selection[k])||i.selection[k]<0))throw new DomainError('VALIDATION_ERROR','Scelta o preventivo non validi');
 const tableG=cats.slice(0,3).reduce((a,k)=>a+BigInt(i.selection[k]),0n),oilG=BigInt(i.selection.oil),totalG=tableG+oilG;
 if(totalG===0n||totalG>BigInt(Number.MAX_SAFE_INTEGER))throw new DomainError('VALIDATION_ERROR','Seleziona una quantità valida');
 try{return await withTx(pool,async tx=>{
  const s=await site(tx,i.worldId,i.companyId,i.siteId,true);activeSite(s);
  const c=await maybeOne<PurchaseConsignment>(tx,`SELECT id,world_id,company_id,site_id,district_id,season_no,cultivar,maturity,tech,created_at,input_grams::text,status,decision_deadline_at,source_info,processing_job_id,purchase_key,purchase_result FROM npc_fresh_consignments WHERE id=$1 AND site_id=$2 AND company_id=$3 AND world_id=$4 FOR UPDATE`,[i.consignmentId,s.id,i.companyId,i.worldId]);
  if(!c)throw new DomainError('NOT_FOUND','Conferimento inesistente');
  if(c.status==='closed'&&c.purchase_key===i.idem){
   const previous=c.purchase_result?.selection as SortingSelection|undefined;
   if(!previous||cats.some(k=>previous[k]!==i.selection[k]))throw new DomainError('IDEMPOTENCY_KEY_REUSED','Richiesta già usata con quantità diverse');
   return {created:false,...c.purchase_result};
  }
  if(c.status!=='sorted'||c.decision_deadline_at<=i.now)throw blockedError('EXPIRED','Conferimento non acquistabile');
  if(tableG>0n&&s.intake_policy==='oil'||oilG>0n&&s.intake_policy==='table')throw blockedError('POLICY','Politica di ingresso incompatibile con la selezione');
  const fractions=await many<{category:string;sorted_grams:string;bought_grams:string;returned_grams:string}>(tx,`SELECT category,sorted_grams::text,bought_grams::text,returned_grams::text FROM npc_fresh_consignment_fractions WHERE consignment_id=$1 FOR UPDATE`,[c.id]);
  if(fractions.length!==5||cats.some(k=>{const f=fractions.find(x=>x.category===k);return !f||BigInt(i.selection[k])>BigInt(f.sorted_grams)-BigInt(f.bought_grams)-BigInt(f.returned_grams)}))throw blockedError('NO_STOCK','Quantità non disponibile');
  const w=await loadWorldV3522(tx,i.worldId),params=await alphaMarketParams(tx,i.worldId),season=seasonPosition(w.clock,w.epoch,i.now).season;
  if(season!==c.season_no||s.district_id!==c.district_id)throw blockedError('SEASON','Annata o distretto non validi');
  const kgT=Number(tableG)/1000,kgO=Number(oilG)/1000,key={companyId:i.companyId,districtId:c.district_id,season};
  const opts={k:Number(params.k),kgEq:1,capKg:()=>npcPotentialKg(tx,w,params,c.district_id,season),kgEqOf:kgEqOfTrade(w),lock:true};
  const st=await supplyState(tx,w,{...key,product:'fresh_table'},{...opts,capacityUnits:(await compatibleCapacityKg(tx,w,i.companyId,c.district_id,'fresh_table')).toNumber()});
  const so=await supplyState(tx,w,{...key,product:'fresh_oil'},{...opts,capacityUnits:(await compatibleCapacityKg(tx,w,i.companyId,c.district_id,'fresh_oil')).toNumber()});
  if(kgT>st.individualLeft+1e-9||kgO>so.individualLeft+1e-9||kgT+kgO>Math.min(st.districtLeft,so.districtLeft)+1e-9)throw blockedError('NPC_OFFER_EXHAUSTED','Bacino NPC insufficiente per le frazioni selezionate');
  const q=w.reg.param<number>('market.fresh_reference_Q');const pT=kgT>0?alphaPbase(w.reg,'fresh_table',c.cultivar,q):null;const pO=kgO>0?alphaPbase(w.reg,'fresh_oil',c.cultivar,q):null;
  if(kgT>0&&!pT||kgO>0&&!pO)throw blockedError('NO_REFERENCE_PRICE','Prezzo di riferimento non disponibile');
  const goodsT=pT?supplyPrice(w.reg,'fresh_table',pT,st,kgT).toDecimalPlaces(2):D(0),goodsO=pO?supplyPrice(w.reg,'fresh_oil',pO,so,kgO).toDecimalPlaces(2):D(0);
  const freight=localFreshFreight(w.reg,Number(totalG)/1000).eur.toDecimalPlaces(2),total=goodsT.plus(goodsO).plus(freight).toDecimalPlaces(2);
  if(i.preview)throw new ConferenteQuote({totalEur:money(total),goodsTableEur:money(goodsT),goodsOilEur:money(goodsO),freightEur:money(freight)});
  if(money(total)!==i.expectedTotalEur)throw blockedError('QUOTE_CHANGED',`Preventivo cambiato: ${money(total)} €`);
  await coverWithRevolving(tx,{companyId:i.companyId,use:'olive_oil_purchase',amountEur:total,ref:'npc-consignment:'+c.id,at:i.now});
  if((await lockOwnCash(tx,i.companyId)).lt(total))throw new DomainError('INSUFFICIENT_FUNDS',`Servono ${money(total)} €`);
  const ev='npc-consignment-buy:'+c.id;
  await postEntry(tx,{companyId:i.companyId,eventId:ev,postingKey:'purchase',effectiveAt:i.now,description:'Acquisto olive crivellate dal conferente',lines:[{accountCode:INVENTORY_ACCOUNT,debit:money(total)},{accountCode:'1000',credit:money(total)}]});
  const maturity=harvestMaturity(w.reg,seasonPosition(w.clock,w.epoch,c.created_at).elapsedH.toNumber(),c.cultivar),x=c.source_info;
  const classification=classifyHarvest(w.reg,{kg:Number(c.input_grams)/1000,cultivar:c.cultivar,weightG:x.weightG,h:x.health,ws:x.water,methodPenaltyQ:x.methodPenaltyQ,destination:'table'});
  const decay=w.reg.param<number>('agriculture.harvest.fresh_decay_real_h'),outputs:string[]=[];
  let tableAllocated=D(0),freightAllocated=D(0),doneT=0n,doneAll=0n;
  for(const category of cats){
   const grams=BigInt(i.selection[category]);if(grams===0n)continue;const kg=D(grams.toString()).div(1000),isOil=category==='oil';
   doneAll+=grams;const nextFreight=freight.times(doneAll.toString()).div(totalG.toString()).toDecimalPlaces(2);const freightPart=nextFreight.minus(freightAllocated);freightAllocated=nextFreight;
   let goods:Decimal;if(isOil)goods=goodsO;else {doneT+=grams;const next=goodsT.times(doneT.toString()).div(tableG.toString()).toDecimalPlaces(2);goods=next.minus(tableAllocated);tableAllocated=next;}
   const val=goods.plus(freightPart),qual=isOil?classification.qOil:classification.qTable;
   if(qual===null)throw blockedError('NO_QUALITY','La cultivar non produce olive da mensa');
   const attributes={origin:'npc_purchase',alphaNpc:true,health:x.health,tech:c.tech,maturity:{table:c.maturity,oil:maturity.oil},status:'delivered',consignmentId:c.id};
   let firstLot='';
   if(isOil){
    const loc=await one<{id:string}>(tx,`SELECT id FROM storage_locations WHERE company_id=$1 AND type='intake_queue' AND name=$2`,[i.companyId,`Coda ${s.id}`]);
    const lot=await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,cultivar_code,harvest_season,attributes) VALUES($1,$2,$3,'FRESH_OLIVES',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,[i.worldId,i.companyId,loc.id,category,kg.toString(),val.toFixed(4),qual.toFixed(4),c.created_at,decay,c.created_at,c.cultivar,season,attributes]);
    firstLot=lot.id;
    await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`,[i.worldId,i.companyId,ev,lot.id,kg.toString(),val.toFixed(4),qual.toFixed(4),i.now]);
    await enqueueFreshLot(tx,w,s,lot.id,i.now);
   }else{
    const job=await one<{id:string}>(tx,`INSERT INTO ind_jobs(world_id,company_id,site_id,kind,family,quantity,status,queued_at,start_at,end_at,cost_eur,detail,idempotency_key) VALUES($1,$2,$3,'cr','CR',$4,'completed',$5,$5,$5,0,$6,$7) RETURNING id`,[i.worldId,i.companyId,s.id,kg.toString(),i.now,{cultivar:c.cultivar,category,alreadySorted:true,consignmentId:c.id},`npc-sorted:${c.id}:${category}`]);
    await scrapSmallOliveSilosTx(tx,w.id,i.companyId,s.id,i.now);
    const plan=await assignTanks(tx,s.id,job.id,kg,{cultivar:c.cultivar,calibre:calibreGroup(category)!,maturity:c.maturity,harvestSeason:season,tech:c.tech??undefined},season);
    let assigned=D(0);
    for(let n=0;n<plan.length;n++){
     const part=plan[n]!,v=n===plan.length-1?val.minus(assigned):val.times(part.kg).div(kg).toDecimalPlaces(4);assigned=assigned.plus(v);
     const lot=await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,cultivar_code,harvest_season,attributes) VALUES($1,$2,$3,'FRESH_OLIVES',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,[i.worldId,i.companyId,part.loc,category,part.kg.toString(),v.toFixed(4),qual.toFixed(4),c.created_at,decay,c.created_at,c.cultivar,season,{...attributes,status:'in_silo',calibre:calibreGroup(category),sortedAt:i.now.toISOString()}]);
     firstLot ||= lot.id;outputs.push(lot.id);
     await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`,[i.worldId,i.companyId,ev,lot.id,part.kg.toString(),v.toFixed(4),qual.toFixed(4),i.now]);
    }
    await tx.query(`UPDATE ind_space_reservations SET state='consumed' WHERE job_id=$1 AND state='active'`,[job.id]);
   }
   if(isOil)outputs.push(firstLot);
   const price=isOil?pO!:pT!;
   await tx.query(`INSERT INTO alpha_npc_trades(world_id,company_id,side,product,district_id,season_no,cultivar,lot_id,quantity,unit,pbase_eur,goods_eur,freight_eur,idempotency_key,created_at) VALUES($1,$2,'buy',$3,$4,$5,$6,$7,$8,'kg',$9,$10,$11,$12,$13)`,[i.worldId,i.companyId,isOil?'fresh_oil':'fresh_table',c.district_id,season,c.cultivar,firstLot,kg.toFixed(3),price.toFixed(6),money(goods),money(freightPart),`consignment:${c.id}:${category}`,i.now]);
   await tx.query(`UPDATE npc_fresh_consignment_fractions SET bought_grams=$3,returned_grams=sorted_grams-$3 WHERE consignment_id=$1 AND category=$2`,[c.id,category,grams.toString()]);
  }
  await tx.query(`UPDATE npc_fresh_consignment_fractions SET returned_grams=sorted_grams WHERE consignment_id=$1 AND bought_grams=0`,[c.id]);
  if(kgT>0)await consumeSupply(tx,w,{...key,product:'fresh_table'},st,kgT,c.cultivar,i.now);
  if(kgO>0)await consumeSupply(tx,w,{...key,product:'fresh_oil'},so,kgO,c.cultivar,i.now);
  const result={selection:i.selection,totalEur:money(total),outputs};
  await tx.query(`UPDATE npc_fresh_consignments SET status='closed',closed_at=$2,version=version+1,purchase_key=$3,purchase_result=$4 WHERE id=$1`,[c.id,i.now,i.idem,result]);
  return {created:true,...result};
 });}catch(e){if(e instanceof ConferenteQuote)return {created:false,quote:e.quote};throw e;}
}

import { leggiCapienzaConferenti } from './conferenti-capienza-lettura';

type SortingBoardInput={worldId:string;companyId:string;siteId:string;now:Date};
class SortingBoardPreview extends Error {constructor(readonly value:Awaited<ReturnType<typeof sortingBoardTx>>){super('preview')}}
async function sortingBoardTx(tx:Tx,i:SortingBoardInput){
 const s=await site(tx,i.worldId,i.companyId,i.siteId);activeSite(s);
 const w=await loadWorldV3522(tx,i.worldId),params=await alphaMarketParams(tx,i.worldId),sp=seasonPosition(w.clock,w.epoch,i.now);
 const district=w.reg.param<Array<{district_id:string;cultivar:string}>>('land.districts').find(x=>x.district_id===s.district_id);
 if(!district)throw new DomainError('NOT_FOUND','Distretto inesistente');
 const cultivar=district.cultivar,win=cultivarHarvestWindows(w.reg,cultivar).table,h=sp.elapsedH.toNumber();
 const jobs=await many<{id:string;status:string;input_grams:string;decision_deadline_at:Date;processing_job_id:string|null;fractions:Array<{category:string;grams:string}>}>(tx,`SELECT c.id,c.status,c.input_grams::text,c.decision_deadline_at,c.processing_job_id,
  coalesce((SELECT json_agg(json_build_object('category',f.category,'grams',f.sorted_grams::text) ORDER BY f.category) FROM npc_fresh_consignment_fractions f WHERE f.consignment_id=c.id),'[]'::json) fractions
  FROM npc_fresh_consignments c WHERE c.world_id=$1 AND c.company_id=$2 AND c.site_id=$3 AND c.status IN ('processing','sorted') ORDER BY c.created_at DESC`,[i.worldId,i.companyId,s.id]);
 const ms=await machines(tx,s.id,'CR'),rate=familyRate(w,ms);
 const busy=await maybeOne(tx,`SELECT 1 FROM ind_jobs WHERE site_id=$1 AND family='CR' AND status IN ('queued','running')`,[s.id]);
 const blocked=s.intake_policy==='oil'?'La sede non accetta olive da mensa':!rate.gt(0)?'Serve una crivellatrice propria attiva':!win?'Questa cultivar non è da mensa':h<win[0]||h>=win[1]?'Offerte disponibili durante la raccolta locale':jobs.some(j=>j.status==='sorted'&&j.decision_deadline_at>i.now)?'Decidi prima cosa acquistare dal conferimento già crivellato':busy?'Crivellatrice occupata':'';
 const offers:Array<{key:string;kg:number;estimatedCostEur:string;until:string;source:SourceSorting;maturity:TableMaturity;deadline:Date}>=[];
 if(!blocked&&win){
  const slot=Math.floor((h-win[0])/6), until=new Date(sp.startsAt.getTime()+Math.min(win[1],win[0]+(slot+1)*6)*H_MS);
  const deadline=new Date(sp.startsAt.getTime()+w.reg.param<number>('clock.season_real_h')*H_MS);
  const maturity=harvestMaturity(w.reg,h,cultivar).table;
  const capacity=await leggiCapienzaConferenti(tx,{worldId:i.worldId,companyId:i.companyId,siteId:s.id,cultivar,maturity,season:sp.season,tech:'T'});
  const opts={k:Number(params.k),kgEq:1,capKg:()=>npcPotentialKg(tx,w,params,s.district_id,sp.season),kgEqOf:kgEqOfTrade(w),lock:false};
  const quota=await supplyState(tx,w,{companyId:i.companyId,districtId:s.district_id,season:sp.season,product:'fresh_table'},{...opts,capacityUnits:(await compatibleCapacityKg(tx,w,i.companyId,s.district_id,'fresh_table')).toNumber()});
  const grams=(n:number)=>Math.max(0,Math.floor(Math.min(Number.MAX_SAFE_INTEGER,n*1000)));
  const used=await many<{offer_key:string}>(tx,`SELECT offer_key FROM npc_fresh_consignments WHERE world_id=$1 AND company_id=$2 AND district_id=$3 AND season_no=$4`,[i.worldId,i.companyId,s.district_id,sp.season]);
  for(const [idx,factor] of [0.35,1,2.4].entries()){
   const key=`${s.district_id}:${sp.season}:${slot}:${idx}`;if(used.some(x=>x.offer_key===key))continue;
   const seed=millHash('sha256').update(w.id+key).digest();
   const source:SourceSorting={weightG:w.reg.param<number>(`cultivars.${cultivar}.fruit_ref_g`),health:0.82+seed[1]!/1500,water:1,methodPenaltyQ:0};
   const input=Math.max(1,Math.floor(Math.min(60000,rate.toNumber()*factor)*1000));
   const q=preparaOffertaConBalance(w.reg,{key,cultivar,oraH:h,lottoGrammi:input,weightG:source.weightG,health:source.health,water:source.water,methodPenaltyQ:source.methodPenaltyQ,
    capienza:{scelte:{table_large:true,table_medium:true,table_small:true,oil:false},vasche:capacity.vasche,inoxLiberiMicrolitri:capacity.inoxLiberiMicrolitri,resaMicrolitriPerKg:0},
    quota:{mensaGrammi:grams(quota.individualLeft),olioGrammi:0,distrettoGrammi:grams(quota.districtLeft)}});
   if(!q.disponibile||q.totaleGrammi<1000)continue;
   const kg=D(q.totaleGrammi).div(1000),realH=kg.div(rate);
   if(!ms.every(m=>jobFitsResidualLife(w.reg,w.clock,{family:'CR',level:m.level,usedH:m.structural_used_h},realH)))continue;
   if(i.now.getTime()+Math.ceil(realH.toNumber()*H_MS)>=deadline.getTime())continue;
   const cost=ms.reduce((total,m)=>{const a=crCost(w.reg,m.level,kg.times(machRate(w,m).div(rate)));return total.plus(inDirect(w,m,a.crEur))},D(0));
   offers.push({key,kg:kg.toNumber(),estimatedCostEur:money(cost),until:until.toISOString(),source,maturity,deadline});
  }
 }
 return {siteId:s.id,cultivar,blocked,offers,jobs};
}
export async function conferenteBoard(pool:pg.Pool,i:SortingBoardInput){
 try{return await withTx(pool,async tx=>{throw new SortingBoardPreview(await sortingBoardTx(tx,i))},{retries:0});}
 catch(e){if(e instanceof SortingBoardPreview){const b=e.value;return {...b,offers:b.offers.map(({key,kg,estimatedCostEur,until})=>({key,kg,estimatedCostEur,until}))}}throw e;}
}
export async function acceptConferenteOffer(pool:pg.Pool,i:SortingBoardInput&{key:string;expectedGrams:number;expectedCostEur:string}){
 return withTx(pool,async tx=>{
  await site(tx,i.worldId,i.companyId,i.siteId,true);
  const existing=await maybeOne<{id:string;status:string;processing_job_id:string|null;input_grams:string;cost:string|null}>(tx,`SELECT c.id,c.status,c.processing_job_id,c.input_grams::text,(SELECT cost_eur::text FROM ind_jobs WHERE id=c.processing_job_id) cost FROM npc_fresh_consignments c WHERE c.company_id=$1 AND c.site_id=$2 AND c.world_id=$3 AND c.offer_key=$4 FOR UPDATE OF c`,[i.companyId,i.siteId,i.worldId,i.key]);
  if(existing){if(Number(existing.input_grams)!==i.expectedGrams||existing.cost!==i.expectedCostEur)throw blockedError('QUOTE_CHANGED','Offerta già avviata con condizioni diverse');if(existing.status==='processing'&&existing.processing_job_id)return {created:false,jobId:existing.processing_job_id};throw blockedError('ALREADY_USED','Offerta già utilizzata');}
  const b=await sortingBoardTx(tx,i),offer=b.offers.find(x=>x.key===i.key);
  if(!offer)throw blockedError('QUOTE_CHANGED',b.blocked||'Offerta non più disponibile: aggiorna');
  if(Math.round(offer.kg*1000)!==i.expectedGrams||offer.estimatedCostEur!==i.expectedCostEur)throw blockedError('QUOTE_CHANGED','Quantità o costo cambiati: aggiorna e conferma la nuova offerta');
  const sp=seasonPosition((await loadWorldV3522(tx,i.worldId)).clock,(await loadWorldV3522(tx,i.worldId)).epoch,i.now);
  const s=await site(tx,i.worldId,i.companyId,i.siteId);
  const c=await one<{id:string}>(tx,`INSERT INTO npc_fresh_consignments(world_id,company_id,site_id,district_id,season_no,offer_key,cultivar,maturity,tech,source_info,input_grams,status,created_at,decision_deadline_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,'T',$9,$10,'offered',$11,$12) RETURNING id`,[i.worldId,i.companyId,i.siteId,s.district_id,sp.season,offer.key,b.cultivar,offer.maturity,offer.source,Math.round(offer.kg*1000),i.now,offer.deadline]);
  return startConferenteSortingTx(tx,{...i,consignmentId:c.id});
 });
}

/** Restituisce tutte le frazioni non acquistate senza modificare le scorte aziendali. */
export async function declineConferenteFractions(pool:pg.Pool,i:{worldId:string;companyId:string;siteId:string;consignmentId:string;now:Date}){
 return withTx(pool,async tx=>{
  await site(tx,i.worldId,i.companyId,i.siteId,true);
  const c=await maybeOne<{status:string;purchase_key:string|null}>(tx,`SELECT status,purchase_key FROM npc_fresh_consignments WHERE id=$1 AND site_id=$2 AND company_id=$3 AND world_id=$4 FOR UPDATE`,[i.consignmentId,i.siteId,i.companyId,i.worldId]);
  if(!c)throw new DomainError('NOT_FOUND','Conferimento inesistente');
  if(c.status==='closed'&&c.purchase_key==='declined')return {created:false};
  if(c.status!=='sorted')throw blockedError('NOT_READY','Nessuna frazione da restituire');
  await tx.query(`UPDATE npc_fresh_consignment_fractions SET returned_grams=sorted_grams-bought_grams WHERE consignment_id=$1`,[i.consignmentId]);
  await tx.query(`UPDATE npc_fresh_consignments SET status='closed',closed_at=$2,version=version+1,purchase_key='declined' WHERE id=$1`,[i.consignmentId,i.now]);
  return {created:true};
 });
}
