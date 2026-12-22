import { drumPoolKey, drumSitePoolKey } from './drum-pool';
import { commercialV11C } from './commercial-policy';
import { b2bTiming, promisedDeadline } from './order-timing';
import { createHash, randomUUID } from 'node:crypto';
import { DomainError } from '@olive/shared';
import { verifiedQuantity } from './verified-quantity';
import { productionGap, productionFinish } from './order-production-math';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  ACCOUNT, caPipelineRealH, eventSpec, fifoCost, finishedPlaces, grossWeight, jobFitsResidualLife, machineSpec, oilQuality, packFormat, packReference, packagedOilMode, packagedTableExpiry,
  packagingQuote, pkgPlaces, stQuote, tableQualityNow, warehouseNeed, type OilAnalysis,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { coverWithRevolving, revolvingDrawable } from './revolving';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { onPackagedOutput } from './commercial-s02';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError, siteFor } from './industry';
import { closeWarehouseReservation, reserveWarehousePlaces, warehouseState } from './industry-lifecycle';
import { chargeWork, machines, releaseEmptiedSiloTanks, type Mach } from './industry-pipeline';
import { currentAnalysis } from './industry-oil';
import { consumeCashReservation, consumeReservedLot, reserveCashV3522, reserveLot } from './reservations';
import { isOilPack, containerEmptied, scrapTechnicalResidualTx, siteWarehouseLocation } from './warehouse';
import type pg from 'pg';

/**
 * M05 — confezionamento definitivo su linea IM (olio) o CF (olive e patè; Californiana CF→ST), sbloccato dalle tare
 * approvate (P0-18, Balance 3.5.22.5). Un lavoro autorizzato prenota input, packaging reale in FIFO, posti pallet netti
 * dell'output e cassa del processo; al completamento (evento, idempotente) consuma tutto in una transazione e crea il
 * lotto confezionato nel magazzino della sede con costo storico, genealogia, peso lordo e scadenza non rinnovata.
 */
const H_MS = 3_600_000;
const money = (v: Decimal) => toMoneyString(v);
const PKG_PRODUCT = 'PACKAGING';
const RES = 'ind_job';
const WH_REF = 'pack_job';

export interface PackRequest { siteId: string; lotId?: string; formatId: string; units?: number; netQty?: number }
interface SrcLot {
  id: string; location_id: string; product_code: string; category_code: string; unit: string; quantity: string; reserved_quantity: string; book_value: string; quality_score: string;
  last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string | null; harvest_season: number | null; origin_region_id:string|null; status: string;
  attributes: Record<string, unknown> & { analysis?: OilAnalysis; mode?: string; cls?: string; method?: string; product?: string; wip?: boolean; blocked?: boolean; formatId?: string };
  loc_type: string; site_id: string | null; maturing: boolean; container_id: string | null; asset_ref: string;
}
const SRC_COLS = `l.id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text,
  l.last_quality_at, l.decay_per_hour::text, l.produced_at, l.expires_at, l.cultivar_code, l.harvest_season, l.origin_region_id, l.status::text AS status, l.attributes, st.type AS loc_type, st.asset_ref,
  coalesce(a.site_id, st.site_ref, (SELECT t.site_id FROM ind_silo_tanks t WHERE t.location_id = st.id)) AS site_id, EXISTS (SELECT 1 FROM ind_silo_tanks t WHERE t.location_id = l.location_id AND t.status = 'maturing') AS maturing,
  (SELECT c.id FROM pkg_containers c WHERE c.location_id = l.location_id) AS container_id`;
async function sourceLot(q: Queryable, companyId: string, lotId: string, lock: boolean) {
  if (!/^[0-9a-f-]{36}$/i.test(lotId)) return null;
  return maybeOne<SrcLot>(q, `SELECT ${SRC_COLS} FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
    WHERE l.id = $1 AND l.company_id = $2 ${lock ? 'FOR UPDATE OF l' : ''}`, [lotId, companyId]);
}
async function pkgLots(q: Queryable, siteId: string) {
  return many<{ id: string; sku: string; quantity: string; reserved_quantity: string; book_value: string }>(q,
    `SELECT l.id, l.category_code AS sku, l.quantity::text, l.reserved_quantity::text, l.book_value::text FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id
      WHERE s.site_ref = $1 AND s.type = 'site_warehouse' AND l.product_code = $2 AND l.status = 'available' ORDER BY l.produced_at, l.id`, [siteId, PKG_PRODUCT]);
}
const usedFraction = (w: WorldV3522, m: Mach) => Number(m.structural_used_h) / machineSpec(w.reg, m.family).life_work_h;
const best = (ms: Mach[]) => ms[0];
type PQ = Exclude<ReturnType<typeof packagingQuote>, { blocked: string }>; // `machines()` ordina per livello decrescente, poi anzianità

type SourcePick={lot:SrcLot;qty:Decimal};
const poolablePack=(l:SrcLot)=>l.product_code==='TABLE_OLIVES'&&l.loc_type==='mensa_silo'&&!l.maturing&&!l.attributes.wip&&!l.attributes.blend&&!l.attributes.blocked;
function packPoolKey(l:SrcLot,siteWide=true){return poolablePack(l)?(siteWide?drumSitePoolKey(l):drumPoolKey(l)):l.id;}
async function compatiblePackLots(q:Queryable,companyId:string,l:SrcLot,now:Date,lock:boolean,siteWide=false,allowedIds?:string[]){
  if(!poolablePack(l))return [l];
  const rows=await many<SrcLot>(q,`SELECT ${SRC_COLS} FROM inventory_lots l JOIN storage_locations st ON st.id=l.location_id LEFT JOIN ind_assets a ON a.id=st.asset_ref WHERE l.company_id=$1 AND (${siteWide?"l.location_id IN (SELECT location_id FROM ind_silo_tanks WHERE site_id=$2 AND status='mature')":'l.location_id=$2'}) AND l.status='available' AND l.quantity>l.reserved_quantity ORDER BY l.id ${lock?'FOR UPDATE OF l':''}`,[companyId,siteWide?l.site_id:l.location_id]);
  return rows.filter(x=>poolablePack(x)&&(!allowedIds||allowedIds.includes(x.id))&&packPoolKey(x,siteWide)===packPoolKey(l,siteWide)&&(!x.expires_at||x.expires_at>now)).sort((a,b)=>a.id===l.id?-1:b.id===l.id?1:(a.expires_at?.getTime()??Infinity)-(b.expires_at?.getTime()??Infinity)||a.produced_at.getTime()-b.produced_at.getTime()||a.id.localeCompare(b.id));
}
interface Plan { sourcePicks:SourcePick[];sourceFree:Decimal;
  blocked: Array<{ reason: string; message: string }>;
  s: { id: string; world_id: string; company_id: string; district_id: string };
  l: SrcLot | null; family: 'IM' | 'CF'; line: Mach | null; st: Mach | null; isCA: boolean; units: number; netQty: Decimal;
  quote: PQ | null; stq: ReturnType<typeof stQuote> | null; durationRealH: Decimal | null; cfRealH: Decimal | null;
  needs: Record<string, number>; picks: Array<{ lotId: string; sku: string; units: Decimal; costEur: Decimal }>; bomEur: Decimal; shortages: Record<string, number>;
  outPlaces: number; freedPlaces: number; space: Awaited<ReturnType<typeof warehouseState>>; need: ReturnType<typeof warehouseNeed>;
  processEur: Decimal; refKey: string | null; expiresAt: Date | null; expiryNote: string | null; queuedBehind: { jobId: string; endAt: string } | null;
}
async function packPlan(q: Queryable, w: WorldV3522, companyId: string, r: PackRequest, now: Date, lock: boolean,siteWide=false,allowedIds?:string[]): Promise<Plan> {
  const s = await siteFor(q, w.id, companyId, r.siteId, lock);
  const f = packFormat(w.reg, r.formatId);
  if (!f) throw new DomainError('NOT_FOUND', 'Formato inesistente');
  const blocked: Plan['blocked'] = [];
  // mondi su uno snapshot precedente alla 3.5.22.5: tare ancora pending → confezionamento bloccato, nessun valore sostitutivo
  if (w.reg.isPending('packaging.tare_kg_by_format')) blocked.push({ reason: 'PARAMETER_PENDING', message: 'Tare dei formati non approvate nello snapshot del mondo (P0-18)' });
  const units = r.units ?? (r.netQty ? Math.ceil(r.netQty / f.netto - 1e-9) : 0);
  if (!Number.isInteger(units) || units <= 0) blocked.push({ reason: 'VALIDATION', message: 'Unità: numero intero positivo di confezioni' });
  const netQty = D(Math.max(0, units)).times(f.netto);
  const l = r.lotId ? await sourceLot(q, companyId, r.lotId, lock) : null;
  if (!r.lotId) blocked.push({ reason: 'NO_SOURCE', message: 'Scegli il lotto da confezionare' });
  else if (!l || l.status !== 'available') blocked.push({ reason: 'NO_SOURCE', message: 'Lotto inesistente o non disponibile' });
  const oil = l ? l.product_code === 'OIL' : f.famiglia === 'olio';
  const isCA = !!l && l.attributes.method === 'CA';
  const family: 'IM' | 'CF' = oil ? 'IM' : 'CF';
  let refKey: string | null = null;const sourcePicks:SourcePick[]=[];let sourceFree=D(0);
  if (l) {
    const allowedLoc = oil ? ['inox_tank', 'container'] : ['mensa_silo', 'container'];
    if (l.site_id !== s.id) blocked.push({ reason: 'SOURCE_SITE', message: 'Il lotto non è in questa sede (trasferimenti tra sedi bloccati: P0-09)' });
    if (!['OIL', 'TABLE_OLIVES'].includes(l.product_code) || !allowedLoc.includes(l.loc_type)) blocked.push({ reason: 'SOURCE_KIND', message: 'Confezionabili solo olio in inox o in IBC e olive trattate in vasca o in fusto' });
    if (oil && (l.category_code === 'lampante' || l.attributes.cls === 'lampante')) blocked.push({ reason: 'CLASS', message: 'Olio lampante non confezionabile per il consumo' });
    if (l.attributes.blocked) blocked.push({ reason: 'CLASS', message: 'Lotto bloccato (sicurezza o autenticità)' });
    if (!oil && l.maturing) blocked.push({ reason: 'WIP', message: 'Vasca in maturazione: il lotto non è ancora maturo' });
    if (!oil && l.attributes.wip && !isCA) blocked.push({ reason: 'WIP', message: 'Lotto in lavorazione' });
    if (l.expires_at && now.getTime() >= l.expires_at.getTime()) blocked.push({ reason: 'EXPIRED', message: 'Lotto scaduto: vendita e uso bloccati' });
    const ref = packReference(w.reg, { formatId: f.id, oil, cultivar: l.cultivar_code, method: (l.attributes.method as string | undefined) ?? null, product: (l.attributes.product as string | undefined) ?? 'intere' });
    if ('blocked' in ref) blocked.push({ reason: 'FORMAT', message: ref.blocked }); else refKey = ref.key;
    const lots=await compatiblePackLots(q,companyId,l,now,lock,siteWide,allowedIds);
    sourceFree=lots.reduce((n,x)=>n.plus(D(x.quantity).minus(x.reserved_quantity)),D(0));
    let remain=netQty;
    for(const x of lots){const free=D(x.quantity).minus(x.reserved_quantity);const qty=(free.lt(remain)?free:remain);if(qty.gt(0)){sourcePicks.push({lot:x,qty});remain=remain.minus(qty);}if(remain.lte(0))break;}
    if (remain.gt(0)) blocked.push({ reason: 'NO_STOCK', message: `Quantità oltre il disponibile compatibile (${sourceFree.toFixed(3)} ${l.unit === 'l' ? 'L' : 'kg'} liberi)` });
  } else {
    const ref = packReference(w.reg, { formatId: f.id, oil, cultivar: null, method: null, product: null });
    if ('blocked' in ref && oil) blocked.push({ reason: 'FORMAT', message: ref.blocked });
  }
  if (f.unita_pallet === 0) blocked.push({ reason: 'FORMAT', message: `${f.id} è un contenitore autonomo: usa il travaso diretto (OE-067)` });
  const ms = await machines(q, s.id, family); const line = best(ms) ?? null;
  const sts = isCA ? await machines(q, s.id, 'ST') : []; const st = isCA ? (best(sts) ?? null) : null;
  if (!line) blocked.push({ reason: 'NO_LINE', message: `Nessuna linea ${family} attiva nella sede: acquistala dal layout (OE-018)` });
  if (isCA && !st) blocked.push({ reason: 'NO_LINE', message: 'Californiana: manca lo sterilizzatore ST' });
  const quote = line && f.unita_pallet > 0 && netQty.gt(0) ? packagingQuote(w.reg, w.clock, { formatId: f.id, netQty, family, level: line.level, condition: Number(line.condition), usedFraction: usedFraction(w, line) }) : null;
  if (quote && quote.blocked) blocked.push({ reason: 'FORMAT', message: quote.blocked });
  const qq: PQ | null = quote && !quote.blocked ? (quote as PQ) : null;
  const stq = st && netQty.gt(0) ? stQuote(w.reg, w.clock, st.level, netQty) : null;
  const cfRealH = qq ? qq.durationRealH : null;
  const durationRealH = qq ? (stq ? caPipelineRealH(qq.ratePerRealH, netQty, stq) : qq.durationRealH) : null;
  const queuedWork = await many<{ detail: { machines?: string[]; stMachines?: string[]; cfRealH?: number; stRealH?: number } }>(q, `SELECT detail FROM ind_jobs WHERE site_id = $1 AND kind = 'pack' AND status IN ('queued','running')`, [s.id]);
  const prior = (id: string) => queuedWork.reduce((sum, j) => sum + (j.detail.machines?.includes(id) ? Number(j.detail.cfRealH ?? 0) : 0) + (j.detail.stMachines?.includes(id) ? Number(j.detail.stRealH ?? 0) : 0), 0);
  if (qq && line && !jobFitsResidualLife(w.reg, w.clock, { family, level: line.level, usedH: line.structural_used_h }, qq.durationRealH.plus(prior(line.id)))) blocked.push({ reason: 'END_OF_LIFE', message: `Vita strutturale residua della linea ${family} insufficiente per i lavori già impegnati e questo lavoro` });
  if (stq && st && !jobFitsResidualLife(w.reg, w.clock, { family: 'ST', level: st.level, usedH: st.structural_used_h }, D(stq.realH).plus(prior(st.id)))) blocked.push({ reason: 'END_OF_LIFE', message: 'Vita strutturale residua di ST insufficiente per la coda' });
  // distinta reale: confezioni e cartoni effettivamente in scorta, in FIFO; mancanze bloccano
  // distinta dal formato (indipendente dalla linea): confezioni e cartoni consumati una volta; pallet impliciti
  const needs: Record<string, number> = {};
  if (f.unita_pallet > 0 && units > 0) needs[f.id] = units;
  const stock = await pkgLots(q, s.id);
  const picks: Plan['picks'] = []; const shortages: Record<string, number> = {}; let bomEur = D(0); let freed = 0;
  for (const [sku, n] of Object.entries(needs)) {
    const lots = stock.filter((x) => x.sku === sku && D(x.quantity).gt(0));
    const fc = fifoCost(lots.map((x) => ({ id: x.id, quantity: D(x.quantity).minus(x.reserved_quantity), bookValue: D(x.book_value).times(D(x.quantity).minus(x.reserved_quantity)).div(x.quantity) })), n);
    for (const p of fc.picks) picks.push({ lotId: p.id, sku, units: p.units, costEur: p.costEur });
    bomEur = bomEur.plus(fc.costEur);
    if (fc.shortUnits.gt(0)) shortages[sku] = fc.shortUnits.toNumber();
    const present = lots.reduce((a, x) => a.plus(x.quantity), D(0)); const reservedOthers = lots.reduce((a, x) => a.plus(x.reserved_quantity), D(0));
    const base = present.minus(reservedOthers); const take = D(n).minus(fc.shortUnits);
    freed += pkgPlaces(w.reg, sku, base) - pkgPlaces(w.reg, sku, base.minus(take));
  }
  if (Object.keys(shortages).length) blocked.push({ reason: 'NO_PACKAGING', message: `Packaging insufficiente in magazzino: ${Object.entries(shortages).map(([k, v]) => `${k}: richiesti ${needs[k]}, liberi ${needs[k]!-v}, mancanti ${v}, già riservati ${stock.filter(x=>x.sku===k).reduce((a,x)=>a+Number(x.reserved_quantity),0)}`).join(', ')} nella sede selezionata (gli arrivi non sono ancora utilizzabili)` });
  const outPlaces = f.unita_pallet > 0 && units > 0 ? (isOilPack(f.id) ? pkgPlaces(w.reg, f.id, units) : finishedPlaces(w.reg, f.id, units)) : 0;
  // Ogni vuoto prenotato viene sostituito nello stesso posto, anche per lotti parziali.
  if (isOilPack(f.id) && !Object.keys(shortages).length) freed = outPlaces;
  const space = await warehouseState(q, w, s.id);
  const need = warehouseNeed(space, outPlaces, freed);
  if (!need.fits) blocked.push({ reason: 'NO_WAREHOUSE_SPACE', message: `Spazio di magazzino insufficiente: servono ${need.netPlaces} posti pallet netti, liberi ${space.free} (deficit ${need.deficit}); riduci il lotto o amplia il magazzino (OE-059)` });
  const processEur = (qq ? qq.process.totalEur : D(0)).plus(stq ? stq.costEur : D(0));
  let expiresAt: Date | null = sourcePicks.reduce<Date|null>((earliest,x)=>x.lot.expires_at&&(!earliest||x.lot.expires_at<earliest)?x.lot.expires_at:earliest,l?.expires_at??null); let expiryNote: string | null = null;
  if (l && !oil) {
    const e = packagedTableExpiry(w.reg, w.clock, { method: String(l.attributes.method), product: String(l.attributes.product ?? 'intere'), formatId: f.id, lotExpiresAt: expiresAt, packagedAt: now });
    expiresAt = e.expiresAt; expiryNote = e.formatKey ? `Limite del formato ${e.formatKey} (${e.formatMonths} mesi dal confezionamento) e del metodo: vale il più breve` : 'Scadenza del metodo (nessun limite di formato nel registro per questa referenza)';
  } else if (l) expiryNote = 'Olio: nessuna scadenza di confezione nel registro; prevalgono classe e analisi';
  // Il confezionamento può avere una vita più breve, ma non può rinnovare la scadenza dello sfuso.
  if (l && expiresAt && expiresAt.getTime() <= now.getTime() && !(l.expires_at && l.expires_at.getTime() <= now.getTime()))
    blocked.push({ reason: 'FORMAT_EXPIRY', message: `Il lotto non ha vita residua sufficiente per il formato ${f.id}` });
  const running = await maybeOne<{ id: string; end_at: Date }>(q, `SELECT id, end_at FROM ind_jobs WHERE site_id = $1 AND family = $2 AND kind = 'pack' AND status IN ('running','queued') ORDER BY (status = 'running') DESC, end_at DESC NULLS LAST LIMIT 1`, [s.id, family]);
  return { blocked, s, l, sourcePicks,sourceFree,family, line, st, isCA, units, netQty, quote: qq, stq, durationRealH, cfRealH, needs, picks, bomEur, shortages, outPlaces, freedPlaces: freed, space, need, processEur, refKey, expiresAt, expiryNote,
    queuedBehind: running ? { jobId: running.id, endAt: running.end_at?.toISOString() ?? '' } : null };
}

export async function packPreview(q: Queryable, worldId: string, companyId: string, r: PackRequest, now: Date,siteWide=false) {
  const w = await loadWorldV3522(q, worldId);
  const p = await packPlan(q, w, companyId, r, now, false,siteWide);
  const f = packFormat(w.reg, r.formatId)!;
  const cash = D((await one<{ a: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id = a.company_id AND x.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId])).a);
  const budget = cash.plus(await revolvingDrawable(q,{companyId,use:'industrial_processing',at:now}));
  if (p.processEur.gt(budget)) p.blocked.push({ reason: 'INSUFFICIENT_FUNDS', message: `Cassa e fido disponibile insufficienti per il processo (${money(budget)} € disponibili)` });
  const gross = p.quote && !w.reg.isPending('packaging.tare_kg_by_format') ? grossWeight(w.reg, f.id, { units: p.quote.units, cartons: p.quote.cartons, pallets: p.quote.pallets }) : null;
  const contentEur = p.sourcePicks.reduce((n,x)=>n.plus(D(x.lot.book_value).times(x.qty).div(x.lot.quantity)),D(0));
  return {
    format: f, family: p.family, line: p.line ? { level: p.line.level } : null, st: p.stq && p.st ? { level: p.st.level, batches: p.stq.batches, batchKg: p.stq.batchKg, realH: p.stq.realH.toNumber(), costEur: money(p.stq.costEur) } : null,
    source: p.l ? { id: p.l.id, product: p.l.product_code, category: p.l.category_code, cultivar: p.l.cultivar_code, unit: p.l.unit, free:p.sourceFree.toNumber(), location: p.l.loc_type, containerId: p.l.container_id, method: p.l.attributes.method ?? null, product_: p.l.attributes.product ?? null } : null,
    reference: p.refKey, units: p.units, netQty: p.netQty.toNumber(),
    quote: p.quote ? { units: p.quote.units.toNumber(), cartons: p.quote.cartons.toNumber(), pallets: p.quote.pallets.toNumber(), fullPallets: p.quote.fullPallets.toNumber(), partialUnits: p.quote.partialUnits.toNumber(),
      materials: { packEur: money(p.quote.materials.packEur), cartonEur: money(p.quote.materials.cartonEur), palletEur: money(p.quote.materials.palletEur), totalEur: money(p.quote.materials.totalEur) },
      process: { cLevelPerNet: p.quote.process.cLevelPerNet.toNumber(), perNet: p.quote.process.perNet.toNumber(), totalEur: money(p.quote.process.totalEur), timeShare: w.reg.param<number>('industry.pack_process_time_share'), speed: p.quote.speed },
      ratePerRealH: p.quote.ratePerRealH.toNumber(), durationRealH: (p.durationRealH ?? D(0)).toNumber() } : null,
    bom: { needs: p.needs, picks: p.picks.map((x) => ({ lotId: x.lotId, sku: x.sku, units: x.units.toNumber(), costEur: money(x.costEur) })), historicalEur: money(p.bomEur), shortages: p.shortages, complete: !Object.keys(p.shortages).length },
    weight: gross ? { contentKg: gross.contentKg.toNumber(), tareKg: gross.tareKg.toNumber(), grossKg: gross.grossKg.toNumber(), unitTareKg: gross.unitTareKg.toNumber(), cartonTareKg: gross.cartonTareKg.toNumber(), palletTareKg: gross.palletTareKg.toNumber() } : null,
    cost: { contentEur: money(contentEur), packagingEur: money(p.bomEur), processEur: money(p.processEur), totalEur: money(contentEur.plus(p.bomEur).plus(p.processEur)), cashEur: money(p.processEur),
      perUnitEur: p.units > 0 ? contentEur.plus(p.bomEur).plus(p.processEur).div(p.units).toFixed(4) : null },
    warehouse: p.space, need: p.need, expiresAt: p.expiresAt?.toISOString() ?? null, expiryNote: p.expiryNote,
    queue: p.queuedBehind, authorize: { blocked: p.blocked },
    notes: ['Packaging dalle scorte reali della sede, in ordine d’ingresso (FIFO), al costo storico; nessun materiale gratuito.', 'Peso lordo: contenuto + tare approvate (P0-18); liquido di governo e limiti di carico non definiti dal registro.',
      'Qualità, istantanea e scadenza non si rinnovano con il confezionamento.', ...(p.isCA ? ['Californiana: CF e ST in parallelo per tranche; l’output esiste solo a sterilizzazione completa.'] : [])],
  };
}

/** Quantità suggerita dal server: prova il tetto delle scorte, poi ricerca una quantità effettivamente autorizzabile. */
export async function packMaxPreview(q: Queryable, worldId: string, companyId: string, r: PackRequest, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  await siteFor(q, worldId, companyId, r.siteId);
  const f = packFormat(w.reg, r.formatId);
  const l = r.lotId ? await sourceLot(q, companyId, r.lotId, false) : null;
  if (!f || !l || f.unita_pallet <= 0 || f.netto <= 0) throw new DomainError('VALIDATION_ERROR', 'Scegli lotto e formato confezionabile');
  const stock = await pkgLots(q, r.siteId);
  const available = (sku: string) => stock.filter(x => x.sku === sku).reduce((a,x) => a.plus(D(x.quantity).minus(x.reserved_quantity)), D(0)).floor().toNumber();
  const free=(await compatiblePackLots(q,companyId,l,now,false)).reduce((n,x)=>n.plus(D(x.quantity).minus(x.reserved_quantity)),D(0));
  const upper = Math.max(0, Math.min(10_000_000, free.div(f.netto).floor().toNumber(), available(f.id)));
  if (upper < 1) return { maxUnits: 0, stockLimit: upper, preview: null, reason: available(f.id)<1 ? `Nessuna confezione ${f.id} libera nella sede selezionata` : 'Prodotto libero insufficiente per una confezione' };
  const check = (units: number) => packPreview(q, worldId, companyId, { ...r, units }, now);
  const top = await check(upper);
  if (!top.authorize.blocked.length) return { maxUnits: upper, stockLimit: upper, preview: top };
  let lo = 1, hi = upper - 1; let best: Awaited<ReturnType<typeof packPreview>> | null = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2); const pv = await check(mid);
    if (!pv.authorize.blocked.length) { best = pv; lo = mid + 1; } else hi = mid - 1;
  }
  return { maxUnits: best?.units ?? 0, stockLimit: upper, preview: best, reason: top.authorize.blocked.map(b=>b.message).join(' · ') };
}

type PackInput = { worldId: string; companyId: string; userId: string; request: PackRequest; idempotencyKey: string; now: Date; expectedCashEur?: string };
export async function startPack(pool: pg.Pool, i: PackInput) { return withTx(pool, tx => startPackTx(tx,i)); }
export async function startPackTx(tx: Tx, i: PackInput, allowedIds?:string[],siteWide=false) {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pack:${i.companyId}:${i.idempotencyKey}`]);
    const prev = await maybeOne<{ id: string; status: string; input_lot_id: string; site_id: string; detail: { formatId?: string; units?: number } }>(tx, `SELECT id, status, input_lot_id, site_id, detail FROM ind_jobs WHERE company_id = $1 AND idempotency_key = $2`, [i.companyId, i.idempotencyKey]);
    if (prev) {
      if (prev.input_lot_id !== i.request.lotId || prev.site_id !== i.request.siteId || prev.detail.formatId !== i.request.formatId || (i.request.units !== undefined && prev.detail.units !== i.request.units)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro confezionamento');
      return { created: false, jobId: prev.id, status: prev.status };
    }
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const p = await packPlan(tx, w, i.companyId, i.request, i.now, true,siteWide||!!allowedIds,allowedIds);
    const avail = (await lockOwnCash(tx, i.companyId)).plus(await revolvingDrawable(tx,{companyId:i.companyId,use:'industrial_processing',at:i.now}));
    if (p.processEur.gt(avail)) p.blocked.push({ reason: 'INSUFFICIENT_FUNDS', message: 'Liquidità propria insufficiente per il processo' });
    if (p.blocked.length || !p.l || !p.quote || !p.durationRealH || !p.line) throw blockedError(p.blocked[0]?.reason ?? 'VALIDATION', p.blocked.map((b) => b.message).join('; '));
    if (i.expectedCashEur && i.expectedCashEur !== money(p.processEur)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const f = packFormat(w.reg, i.request.formatId)!;
    const gross = grossWeight(w.reg, f.id, { units: p.quote.units, cartons: p.quote.cartons, pallets: p.quote.pallets });
    const detail = {
      pack: true, inputs:p.sourcePicks.map(x=>({lotId:x.lot.id,qty:x.qty.toFixed(6)})),formatId: f.id, units: p.units, netPerUnit: f.netto, cartons: p.quote.cartons.toNumber(), pallets: p.quote.pallets.toNumber(), reference: p.refKey, isCA: p.isCA,
      machines: [p.line.id], stMachines: p.st ? [p.st.id] : [], cfRealH: p.cfRealH!.toNumber(), stRealH: p.stq ? p.stq.realH.toNumber() : 0, realH: p.durationRealH.toNumber(),
      picks: p.picks.map((x) => ({ lotId: x.lotId, sku: x.sku, units: x.units.toNumber() })), places: p.need.netPlaces, outPlaces: p.outPlaces, freedPlaces: p.freedPlaces,
      expiresAt: p.expiresAt?.toISOString() ?? null, grossKg: gross.grossKg.toNumber(), tareKg: gross.tareKg.toNumber(), contentKg: gross.contentKg.toNumber(), processEur: money(p.processEur),
    };
    const running = await maybeOne(tx, `SELECT 1 FROM ind_jobs WHERE site_id = $1 AND family = $2 AND kind = 'pack' AND status IN ('running','queued') FOR UPDATE`, [p.s.id, p.family]);
    const j = await one<{ id: string }>(tx, `INSERT INTO ind_jobs(world_id, company_id, site_id, kind, family, input_lot_id, quantity, status, queued_at, cost_eur, detail, idempotency_key)
      VALUES ($1,$2,$3,'pack',$4,$5,$6,'queued',$7,$8,$9,$10) RETURNING id`, [i.worldId, i.companyId, p.s.id, p.family, p.l.id, p.netQty.toFixed(6), i.now, money(p.processEur), JSON.stringify(detail), i.idempotencyKey]);
    for(const x of p.sourcePicks)await reserveLot(tx,{worldId:i.worldId,companyId:i.companyId,lotId:x.lot.id,sourceType:RES,sourceId:j.id,quantity:x.qty.toFixed(6)});
    for (const x of p.picks) await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: x.lotId, sourceType: RES, sourceId: j.id, quantity: x.units.toString() });
    if (p.need.netPlaces > 0) await reserveWarehousePlaces(tx, { worldId: i.worldId, companyId: i.companyId, siteId: p.s.id, refType: WH_REF, refId: j.id, places: p.need.netPlaces, at: i.now });
    if (p.processEur.gt(0)) { await coverWithRevolving(tx,{companyId:i.companyId,use:'industrial_processing',amountEur:p.processEur,ref:`pack:${j.id}`,at:i.now}); const res = await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: RES, sourceId: j.id, amount: money(p.processEur) }); await tx.query('UPDATE ind_jobs SET cash_reservation_id = $2 WHERE id = $1', [j.id, res]); }
    if (!running) await pumpPack(tx, w, p.s.id, p.family, i.now);
    const row = await one<{ status: string; end_at: Date | null }>(tx, 'SELECT status, end_at FROM ind_jobs WHERE id = $1', [j.id]);
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'PACK_JOB_AUTHORIZED', aggregateType: 'ind_job', aggregateId: j.id, payload: { formatId: f.id, units: p.units }, actor: i.userId });
    return { created: true, jobId: j.id, status: row.status, endAt: row.end_at?.toISOString() ?? null, processEur: money(p.processEur), places: p.need.netPlaces };
 }

const packDigest = (v:unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
interface BatchPackQuote { rows: Array<{lotId:string;formatId:string;units:number;netQty:number;cashEur:string;totalEur:string;expiresAt:string|null;durationH:number}>; cashEur:string; totalEur:string; token:string; units:number }
class PackPreviewRollback extends Error { constructor(readonly quote:BatchPackQuote) { super('preview rollback'); } }
/** Una autorizzazione, lavori distinti per lotto, nessuna miscelazione implicita. */

// A site-wide oil group schedules distinct jobs: it never blends oil from different tanks.
function batchOil(l:SrcLot) { return l.product_code === 'OIL' && l.loc_type === 'inox_tank' && !l.attributes.blend && !l.attributes.blocked && !l.attributes.wip; }
function oilBatchKey(l:SrcLot) { return JSON.stringify([l.site_id,l.product_code,l.category_code,l.unit,l.cultivar_code,l.harvest_season,l.attributes.cls??null]); }
function batchCompatible(l:SrcLot,anchor:SrcLot,siteId:string,now:Date,selected:string[]|null,crossTank=false) { return l.site_id===siteId && (selected ? l.loc_type==='container' && !!l.container_id && selected.includes(l.id) && l.attributes.formatId===anchor.attributes.formatId && l.expires_at?.getTime()===anchor.expires_at?.getTime() && !l.attributes.blend && !l.attributes.wip : poolablePack(anchor)?poolablePack(l)&&packPoolKey(l)===packPoolKey(anchor):crossTank&&batchOil(anchor)?batchOil(l)&&oilBatchKey(l)===oilBatchKey(anchor):l.location_id===anchor.location_id) && l.product_code===anchor.product_code && l.category_code===anchor.category_code && JSON.stringify(l.attributes.maturity)===JSON.stringify(anchor.attributes.maturity) && l.attributes.calibre===anchor.attributes.calibre && l.unit===anchor.unit && l.cultivar_code===anchor.cultivar_code && l.harvest_season===anchor.harvest_season && l.attributes.method===anchor.attributes.method && l.attributes.product===anchor.attributes.product && l.attributes.cls===anchor.attributes.cls && !!l.attributes.wip===!!anchor.attributes.wip && (!anchor.attributes.blend&&!l.attributes.blend||l.id===anchor.id) && ['inox_tank','mensa_silo','container'].includes(l.loc_type) && !l.maturing && !l.attributes.blocked && (!l.expires_at||l.expires_at>now); }

export async function packBatch(pool:pg.Pool,i:PackInput,commit:boolean,expectedToken?:string, formats?:Array<{formatId:string;units:number}>, containerLotIds?:string[],crossTank=false) {
 try { return await withTx(pool,async tx=>{
  const r=i.request; const plan=formats ?? [{formatId:r.formatId,units:r.units??0}]; const units=plan.reduce((a,x)=>a+x.units,0);
  if(!r.lotId || !plan.length || plan.length>10 || new Set(plan.map(x=>x.formatId)).size!==plan.length || plan.some(x=>!Number.isInteger(x.units)||x.units<1) || !Number.isInteger(units)||units<1||units>10_000_000) throw new DomainError('VALIDATION_ERROR','Indica lotto e numero intero di confezioni');
  const selected=containerLotIds ? [...new Set(containerLotIds)].sort() : null;
  if(selected && (!selected.includes(r.lotId) || selected.length!==containerLotIds!.length || selected.length>200)) throw new DomainError('VALIDATION_ERROR','Seleziona fino a 200 lotti distinti, compreso il lotto iniziale');
  const signature=packDigest(crossTank?[r.siteId,r.lotId,plan,selected,'crossTank']:selected?[r.siteId,r.lotId,plan,selected]:[r.siteId,r.lotId,plan]);
  const prefix=`pack-batch:${packDigest(commit?i.idempotencyKey:randomUUID())}`;
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${i.companyId}:${prefix}`]);
  const prev=await maybeOne<{detail:{batchSignature?:string;batchQuote?:BatchPackQuote;batchJobIds?:string[]}}>(tx,'SELECT detail FROM ind_jobs WHERE company_id=$1 AND idempotency_key=$2',[i.companyId,`${prefix}:0`]);
  if(prev) {if((prev.detail.batchSignature!==signature && (selected!==null || formats!==undefined || prev.detail.batchSignature!==packDigest([r.siteId,r.lotId,r.formatId,units]))) || !prev.detail.batchQuote) throw new DomainError('IDEMPOTENCY_KEY_REUSED','Chiave già usata');return {created:false,quote:prev.detail.batchQuote,jobIds:prev.detail.batchJobIds??[]};}
  const w=await loadWorldV3522(tx,i.worldId); await lockOwnCash(tx,i.companyId); await siteFor(tx,i.worldId,i.companyId,r.siteId,true);
  const anchor=await sourceLot(tx,i.companyId,r.lotId,true);
  if(!anchor||anchor.site_id!==r.siteId||anchor.status!=='available') throw new DomainError('VALIDATION_ERROR','Lotto o formato non valido');

  if(selected && (anchor.loc_type!=='container'||!anchor.container_id||anchor.attributes.blend))throw new DomainError('VALIDATION_ERROR','Gruppo ammesso solo per contenitori autonomi non blend');
  const compatible=(l:SrcLot)=>batchCompatible(l,anchor,r.siteId,i.now,selected,crossTank)&&(!poolablePack(anchor)||packPoolKey(l)===packPoolKey(anchor));
  if(selected) {
    // Strict allowlist: validate every selected lot even if the request consumes only a subset.
    for(const id of selected) {
      const l=await sourceLot(tx,i.companyId,id,true);
      if(!l || l.status!=='available' || !compatible(l) || D(l.quantity).lte(l.reserved_quantity))throw blockedError('NO_SOURCE','Contenitore selezionato non compatibile o non disponibile');
      const c=await maybeOne<{id:string}>(tx,`SELECT id FROM pkg_containers WHERE id=$1 AND company_id=$2 AND world_id=$3 AND site_id=$4 AND status='full' FOR UPDATE`,[l.container_id,i.companyId,i.worldId,r.siteId]);
      if(!c)throw blockedError('NO_SOURCE','Contenitore non pieno o non disponibile nella sede');
    }
  }
  const rows:BatchPackQuote['rows']=[];const jobIds:string[]=[];let cash=D(0),total=D(0);
  for(const item of plan) {
   const f=packFormat(w.reg,item.formatId); if(!f||f.netto<=0||f.unita_pallet<=0)throw new DomainError('VALIDATION_ERROR','Formato non confezionabile: '+item.formatId);
   let left=item.units;
   // Re-read remaining free stock after each format, including reservations from previous formats.
   const fresh=await many<SrcLot>(tx,`SELECT ${SRC_COLS} FROM inventory_lots l JOIN storage_locations st ON st.id=l.location_id LEFT JOIN ind_assets a ON a.id=st.asset_ref WHERE l.company_id=$1 AND (${selected?'l.id=ANY($2::uuid[])':poolablePack(anchor)?"l.location_id IN (SELECT location_id FROM ind_silo_tanks WHERE site_id=$2 AND status='mature')":crossTank&&batchOil(anchor)?"st.type='inox_tank' AND a.site_id=$2":'l.location_id=$2' }) AND l.status='available' AND l.quantity>l.reserved_quantity ORDER BY l.expires_at NULLS LAST,l.produced_at,l.id`,[i.companyId,selected??(poolablePack(anchor)||crossTank&&batchOil(anchor)?anchor.site_id:anchor.location_id)]);
   for(const l of fresh.filter(compatible).sort((a,b)=>a.id===anchor.id?-1:b.id===anchor.id?1:0)) {
   if(left===0)break;
   const free=poolablePack(l)?(await compatiblePackLots(tx,i.companyId,l,i.now,false,true)).reduce((a,x)=>a.plus(D(x.quantity).minus(x.reserved_quantity)),D(0)):D(l.quantity).minus(l.reserved_quantity);
   const n=Math.min(left,free.div(f.netto).floor().toNumber());if(n<=0)continue;
   if(rows.length>=200)throw blockedError('BATCH_LIMIT','Massimo 200 lavori per autorizzazione');
   const request={siteId:r.siteId,lotId:l.id,formatId:item.formatId,units:n};
   const pv=await packPreview(tx,i.worldId,i.companyId,request,i.now,true);
   if(pv.authorize.blocked.length)throw blockedError(pv.authorize.blocked[0]!.reason,pv.authorize.blocked.map(b=>b.message).join('; '));
   const job=await startPackTx(tx,{...i,request,idempotencyKey:`${prefix}:${rows.length}`,expectedCashEur:pv.cost.processEur},undefined,true);
   jobIds.push(job.jobId);rows.push({lotId:l.id,formatId:item.formatId,units:n,netQty:pv.netQty,cashEur:pv.cost.cashEur,totalEur:pv.cost.totalEur,expiresAt:pv.expiresAt,durationH:pv.quote?.durationRealH??0});cash=cash.plus(pv.cost.cashEur);total=total.plus(pv.cost.totalEur);left-=n;
  }
  if(left>0)throw blockedError('NO_STOCK',`Mancano ${left} confezioni ${item.formatId} da lotti compatibili nella selezione`);
  }
  const quote:BatchPackQuote={rows,cashEur:money(cash),totalEur:money(total),units,token:packDigest([signature,rows])};
  if(!commit)throw new PackPreviewRollback(quote);
  if(expectedToken!==quote.token)throw new DomainError('QUOTE_EXPIRED','Preventivo multilotto cambiato: ricalcola');
  await tx.query('UPDATE ind_jobs SET detail=detail || $2::jsonb WHERE id=$1',[jobIds[0],JSON.stringify({batchSignature:signature,batchQuote:quote,batchJobIds:jobIds})]);
  return {created:true,quote,jobIds};
 }); } catch(e) {if(e instanceof PackPreviewRollback)return {created:false,quote:e.quote,jobIds:[] as string[]};throw e;}
}

/** MAX verificato per un formato, senza pooling di residui e con gli stessi vincoli del commit. */
export async function packBatchMax(pool:pg.Pool,i:PackInput,containerLotIds?:string[],crossTank=false) {
  const r=i.request; const w=await loadWorldV3522(pool,i.worldId);
  await siteFor(pool,i.worldId,i.companyId,r.siteId);
  const anchor=r.lotId?await sourceLot(pool,i.companyId,r.lotId,false):null;
  const f=packFormat(w.reg,r.formatId);
  if(!anchor||anchor.site_id!==r.siteId||!f||f.netto<=0||f.unita_pallet<=0)throw new DomainError('VALIDATION_ERROR','Lotto o formato non valido');
  const selected=containerLotIds??null;
  if(selected&&(!selected.includes(anchor.id)||new Set(selected).size!==selected.length||selected.length>200))throw new DomainError('VALIDATION_ERROR','Selezione contenitori non valida');
  const lots=await many<SrcLot>(pool,`SELECT ${SRC_COLS} FROM inventory_lots l JOIN storage_locations st ON st.id=l.location_id LEFT JOIN ind_assets a ON a.id=st.asset_ref WHERE l.company_id=$1 AND (${selected?'l.id=ANY($2::uuid[])':poolablePack(anchor)?"l.location_id IN (SELECT location_id FROM ind_silo_tanks WHERE site_id=$2 AND status='mature')":crossTank&&batchOil(anchor)?"st.type='inox_tank' AND a.site_id=$2":'l.location_id=$2' }) AND l.status='available' AND l.quantity>l.reserved_quantity ORDER BY l.expires_at NULLS LAST,l.produced_at,l.id`,[i.companyId,selected??(poolablePack(anchor)||crossTank&&batchOil(anchor)?anchor.site_id:anchor.location_id)]);
  const valid=lots.filter(l=>batchCompatible(l,anchor,r.siteId,i.now,selected,crossTank)&&(!poolablePack(anchor)||packPoolKey(l)===packPoolKey(anchor)));
  const stockLimit=Math.min(10_000_000,poolablePack(anchor)?valid.reduce((n,l)=>n.plus(D(l.quantity).minus(l.reserved_quantity)),D(0)).div(f.netto).floor().toNumber():valid.reduce((n,l)=>n+D(l.quantity).minus(l.reserved_quantity).div(f.netto).floor().toNumber(),0));
  const stock=await pkgLots(pool,r.siteId);
  const available=(sku:string)=>stock.filter(x=>x.sku===sku).reduce((a,x)=>a.plus(D(x.quantity).minus(x.reserved_quantity)),D(0)).floor().toNumber();
  const upper=Math.max(0,Math.min(stockLimit,available(f.id)));
  let reason:string|null=upper<stockLimit?`${f.id}: ${available(f.id)} confezioni libere nella sede, contro ${stockLimit} confezionabili da prodotto`:null;
  const best=await verifiedQuantity(upper,async n=>{
    try{return await packBatch(pool,{...i,request:{...r,units:n}},false,undefined,[{formatId:r.formatId,units:n}],containerLotIds,crossTank);}
    catch(e){if(!(e instanceof DomainError)||e.code!=='ACTION_BLOCKED')throw e;reason=e.message;return null;}
  });
  return {maxUnits:best.quantity,stockLimit,preview:best.value,reason};
}

/** Avvia il prossimo confezionamento in coda sulla linea (risorse già prenotate all'autorizzazione). */
export async function pumpPack(tx: Tx, w: WorldV3522, siteId: string, family: string, at: Date): Promise<void> {
  if (await maybeOne(tx, `SELECT 1 FROM ind_jobs WHERE site_id = $1 AND family = $2 AND kind = 'pack' AND status = 'running'`, [siteId, family])) return;
  const j = await maybeOne<{ id: string; world_id: string; company_id: string; detail: { realH: number; machines: string[] } }>(tx,
    `SELECT id, world_id, company_id, detail FROM ind_jobs WHERE site_id = $1 AND family = $2 AND kind = 'pack' AND status = 'queued' ORDER BY seq LIMIT 1 FOR UPDATE`, [siteId, family]);
  if (!j) return;
  const ok = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM ind_assets WHERE id = ANY($1::uuid[]) AND status = 'active'`, [j.detail.machines]);
  if (Number(ok.n) !== j.detail.machines.length) { await tx.query('UPDATE ind_jobs SET blocked_reason = $2 WHERE id = $1', [j.id, `Linea ${family} non operativa: il lavoro riparte quando torna attiva`]); return; }
  const end = new Date(at.getTime() + Math.ceil(j.detail.realH * H_MS));
  await tx.query(`UPDATE ind_jobs SET status = 'running', start_at = $2, end_at = $3, blocked_reason = NULL WHERE id = $1`, [j.id, at, end]);
  await scheduleEvent(tx, { worldId: j.world_id, companyId: j.company_id, type: 'IND_JOB_COMPLETE', ...eventSpec('IND_JOB_COMPLETE'), executeAt: end, payload: { jobId: j.id }, idempotencyKey: `ind-job:${j.id}` });
}

interface PackDetail { inputs?:Array<{lotId:string;qty:string}>;formatId: string; units: number; netPerUnit: number; cartons: number; pallets: number; reference: string | null; isCA: boolean; machines: string[]; stMachines: string[]; cfRealH: number; stRealH: number;
  picks: Array<{ lotId: string; sku: string; units: number }>; places: number; expiresAt: string | null; grossKg: number; tareKg: number; contentKg: number }
/** Completamento (evento IND_JOB_COMPLETE, idempotente): consumi, pagamento del processo, lotto confezionato e genealogia. */
export async function completePack(tx: Tx, jobId: string, at: Date): Promise<boolean> {
  const j = await maybeOne<{ id: string; world_id: string; company_id: string; site_id: string; family: string; input_lot_id: string; quantity: string; status: string; cost_eur: string; detail: PackDetail }>(tx,
    `SELECT id, world_id, company_id, site_id, family, input_lot_id, quantity::text, status, cost_eur::text, detail FROM ind_jobs WHERE id = $1 AND kind = 'pack' FOR UPDATE`, [jobId]);
  if (!j || j.status !== 'running') return false;
  const w = await loadWorldV3522(tx, j.world_id); const d = j.detail; const ev = `ind-job:${j.id}`;
  const loadM = (ids: string[]) => many<Mach>(tx, `SELECT id, family, level, condition::text, structural_used_h::text, technical_eur::text, in_level, coalesce((SELECT r.level FROM rd_levels r WHERE r.company_id = ind_assets.company_id AND r.area = 'IN'), 0) AS rd_in FROM ind_assets WHERE id = ANY($1::uuid[])`, [ids]);
  const workH = (await chargeWork(tx, w, await loadM(d.machines), D(d.cfRealH), at)).plus(d.stMachines.length ? await chargeWork(tx, w, await loadM(d.stMachines), D(d.stRealH), at) : D(0));
  await lockOwnCash(tx, j.company_id);
  if (D(j.cost_eur).gt(0)) {
    await consumeCashReservation(tx, j.company_id, RES, j.id, j.cost_eur);
    await postEntry(tx, { companyId: j.company_id, eventId: ev, postingKey: 'process', effectiveAt: at, description: `Confezionamento ${d.formatId} × ${d.units} (processo capitalizzato)`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: j.cost_eur }, { accountCode: ACCOUNT.CASH, credit: j.cost_eur }] });
  }
  const src = (await sourceLot(tx, j.company_id, j.input_lot_id, true))!;
  const oilNow = src.product_code === 'OIL' && src.attributes.analysis ? currentAnalysis(w, { ...src, attributes: src.attributes } as never, at) : null;
  const inputs=d.inputs??[{lotId:src.id,qty:j.quantity}];
  const sources:SrcLot[]=[];let value=D(j.cost_eur);
  for(const x of inputs){const l=(await sourceLot(tx,j.company_id,x.lotId,true))!;sources.push(l);const c=await consumeReservedLot(tx,{companyId:j.company_id,lotId:x.lotId,sourceType:RES,sourceId:j.id,quantity:x.qty,eventId:ev,at});value=value.plus(c.value);}
  let packEur = D(0);
  for (const x of d.picks) { const r = await consumeReservedLot(tx, { companyId: j.company_id, lotId: x.lotId, sourceType: RES, sourceId: j.id, quantity: x.units, eventId: ev, at }); value = value.plus(r.value); packEur = packEur.plus(r.value); }
  value = value.toDecimalPlaces(4);
  const loc = await siteWarehouseLocation(tx, j.site_id);
  const common = { formatId: d.formatId, netPerUnit: d.netPerUnit, units: d.units, cartons: d.cartons, pallets: d.pallets, reference: d.reference, packJobId: j.id, line: d.isCA ? 'CF>ST' : j.family,
    grossKg: d.grossKg, tareKg: d.tareKg, contentKg: d.contentKg, packagingEur: packEur.toFixed(4), processEur: j.cost_eur, packedAt: at.toISOString(), sourceLotId: src.id };
  let attrs: Record<string, unknown>; let quality: string; let lastQ: Date;
  let producedAt=src.produced_at;
  if (oilNow) {
    const Q = oilQuality(w.reg, oilNow, src.attributes.cls === 'vergine' ? 'vergine' : undefined);
    attrs = { ...src.attributes, analysis: oilNow, cls: Q.cls, mode: packagedOilMode(d.formatId), ...common }; quality = Q.q.toFixed(4); lastQ = at;
  } else {
    attrs = { ...src.attributes, wip: false, sterilized: d.isCA ? true : undefined, ...common }; quality = src.quality_score; lastQ = src.last_quality_at;
    if(sources.length>1){
      // Conservative quality: the lowest actual source quality, never a renewal by mixing.
      const q=Math.min(...sources.map(l=>tableQualityNow(w.reg,String(l.attributes.method),Number(l.attributes.qSnapshot??l.quality_score),Math.max(0,at.getTime()-new Date(String(l.attributes.treatedAt??l.last_quality_at.toISOString())).getTime())/H_MS)));
      quality=q.toFixed(4);lastQ=at;producedAt=sources.reduce((min,l)=>l.produced_at<min?l.produced_at:min,src.produced_at);
      for(const k of ['p2pContractId','purchasedFrom','freightEur','deliveredAt','campaignId','campaignComponents','componentCount','secondaryJobId','sourceLotId'])delete attrs[k];
      Object.assign(attrs,{qSnapshot:q,treatedAt:at.toISOString(),mixedPack:true,sourceLotIds:inputs.map(x=>x.lotId)});
    }
  }
  const out = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes,origin_region_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [j.world_id, j.company_id, loc, src.product_code, src.category_code, src.unit, j.quantity, value.toString(), quality, lastQ, src.decay_per_hour, producedAt, d.expiresAt ? new Date(d.expiresAt) : src.expires_at, src.cultivar_code, src.harvest_season, JSON.stringify(attrs),src.origin_region_id]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`,
    [j.world_id, j.company_id, ev, out.id, j.quantity, value.toString(), Math.max(0, Math.min(100, Number(quality))).toFixed(4), at]);
  for(const x of inputs)await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [x.lotId, out.id, x.qty, src.unit]);
  for (const x of d.picks) await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,'unit')`, [x.lotId, out.id, x.units]);
  if (d.places > 0) await closeWarehouseReservation(tx, { siteId: j.site_id, refType: WH_REF, refId: j.id, state: 'consumed', at });
  // Scarto tecnico solo dopo aver creato e contabilizzato l'output. Non tocca le altre ubicazioni.
  if(src.loc_type!=='mensa_silo')await scrapTechnicalResidualTx(tx, w, j.company_id, src.id, at);
  if (src.container_id) await containerEmptied(tx, src.container_id, j.company_id, at, { jobId: j.id });
  await releaseEmptiedSiloTanks(tx,j.site_id);
  const {consolidateMatureStockTx}=await import("./industry-pipeline"); await consolidateMatureStockTx(tx,j.world_id,j.company_id,j.site_id,at);
  await tx.query(`UPDATE ind_jobs SET status = 'completed', work_h = $2, detail = detail || $3::jsonb WHERE id = $1`, [j.id, workH.toFixed(4), JSON.stringify({ outputs: [{ lotId: out.id, qty: Number(j.quantity) }], valueEur: value.toFixed(4) })]);
  await writeOutbox(tx, { worldId: j.world_id, companyId: j.company_id, type: 'PACK_JOB_COMPLETED', aggregateType: 'ind_job', aggregateId: j.id, payload: { lotId: out.id, formatId: d.formatId, units: d.units }, actor: 'engine:3.5.22' });
  // M07-S02: l'output confezionato con referenza è riservato subito alle commesse B2B aperte (priorità, compatibilità)
  if (d.reference) await onPackagedOutput(tx, w, j.company_id, at);
  await pumpPack(tx, w, j.site_id, j.family, at);
  return true;
}

/** Lavori di confezionamento della sede (OE-022): in corso, in coda, ultimi completati. */
export async function packJobs(q: Queryable, worldId: string, companyId: string, siteId: string) {
  const w = await loadWorldV3522(q, worldId); await siteFor(q, worldId, companyId, siteId);
  const rows = await many<{ id: string; family: string; status: string; quantity: string; queued_at: Date; start_at: Date | null; end_at: Date | null; cost_eur: string; blocked_reason: string | null; detail: PackDetail & { outputs?: Array<{ lotId: string }>; valueEur?: string; productionOrderId?:string } }>(q,
    `SELECT id, family, status, quantity::text, queued_at, start_at, end_at, cost_eur::text, blocked_reason, detail FROM ind_jobs WHERE site_id = $1 AND company_id = $2 AND kind = 'pack' ORDER BY (status = 'completed'), seq DESC LIMIT 40`, [siteId, companyId]);
  return { jobs: rows.map((r) => ({ id: r.id, family: r.family, status: r.status, formatId: r.detail.formatId, label: packFormat(w.reg, r.detail.formatId)?.formato ?? r.detail.formatId, units: r.detail.units, netQty: Number(r.quantity),
    queuedAt: r.queued_at.toISOString(), startAt: r.start_at?.toISOString() ?? null, endAt: r.end_at?.toISOString() ?? null, processEur: r.cost_eur, grossKg: r.detail.grossKg, blockedReason: r.blocked_reason,
    outputLotId: r.detail.outputs?.[0]?.lotId ?? null, valueEur: r.detail.valueEur ?? null, productionOrderId:r.detail.productionOrderId??null })) };
}

/** Lotti confezionabili della sede: olio in inox o IBC, olive trattate in vasca o in fusto (disponibile = giacenza − riservato). */
export async function packSources(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  await siteFor(q, worldId, companyId, siteId);
  const rows = await many<SrcLot>(q, `SELECT ${SRC_COLS} FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
    WHERE l.company_id = $1 AND l.status = 'available' AND l.product_code IN ('OIL','TABLE_OLIVES') AND st.type IN ('inox_tank','mensa_silo','container') AND coalesce(a.site_id, st.site_ref, (SELECT t.site_id FROM ind_silo_tanks t WHERE t.location_id = st.id)) = $2 AND l.quantity > l.reserved_quantity
    ORDER BY l.product_code, l.produced_at, l.id`, [companyId, siteId]);
  return { lots: rows.filter(l=>!l.attributes.blocked).map((l) => ({ poolKey:(!l.expires_at||l.expires_at>now)?(poolablePack(l)?packPoolKey(l):batchOil(l)?oilBatchKey(l):null):null,id: l.id, product: l.product_code, category: l.category_code, cultivar: l.cultivar_code, unit: l.unit, free: Number(l.quantity) - Number(l.reserved_quantity), location: l.loc_type, locationId:l.location_id, expiresAt:l.expires_at?.toISOString()??null, containerFormat:l.attributes.formatId??null, harvestSeason:l.harvest_season, containerId: l.container_id, blend: !!l.attributes.blend, maturity:l.attributes.maturity??null, calibre:l.attributes.calibre??null,
    method: (l.attributes.method as string | undefined) ?? null, productKind: (l.attributes.product as string | undefined) ?? (l.product_code === 'OIL' ? 'olio' : 'intere'), maturing: l.maturing, wip: !!l.attributes.wip,
    expired: !!l.expires_at && now.getTime() >= l.expires_at.getTime(), cls: (l.attributes.cls as string | undefined) ?? null })) };
}

// Patch 7 D: autorizzazione esplicita di confezionamento per una commessa HoReCa.
// Il job è tracciato sulla commessa, ma l'output continua ad essere assegnato dalla coda B2B ordinaria.
interface OrderProductionRow { timing_version: number; ready_from_at: Date | null;
  id:string; status:string; channel:string; reference_key:string; units:number; unit_price_eur:string;
  q_min:string|null; due_at:Date; ship_deadline_at:Date|null; sub_pallet:boolean; window_ends_at:Date|null;
  district_id:string; version:number; priority:number|null;
}
interface OrderProductionJob { id:string; site_id:string; status:string; units:string; end_at:Date|null; blocked_reason:string|null }
interface OrderProductionInput { worldId:string; companyId:string; userId:string; orderId:string; lineNo?:number; siteId:string; units:number; now:Date; idempotencyKey:string }
interface OrderProductionLine { lotId:string; units:number; netQty:number; contentEur:string; packagingEur:string; processEur:string; totalEur:string; durationH:number; queueH:number; needs:Record<string,number>; expiresAt:string|null; estimatedQ:number }
interface OrderProductionQuote { orderId:string; siteId:string; referenceKey:string; formatId:string; units:number; reservedUnits:number; plannedUnits:number; unplannedUnits:number; rows:OrderProductionLine[]; materials:Record<string,number>; contentEur:string; packagingEur:string; cashEur:string; totalEur:string; grossOrderValueEur:string; contributionBeforeCommercialEur:string; estimatedReadyAt:string; deadlineAt:string; token:string; notes:string[] }
class OrderProductionRollback extends Error { constructor(readonly quote:OrderProductionQuote) { super('order production preview rollback'); } }
const PRODUCTION_NOTES = [
  'Lavori autorizzati per la commessa: non sono merce finita né copertura garantita. I confezionamenti ordinari non collegati non riducono il fabbisogno pianificato.',
  'L’output reale resta assegnato secondo la priorità B2B vigente, senza scavalcare altri clienti.',
  'La stima di fine include la coda completa della sede per la famiglia; non garantisce partenza, aggregazione, consegna o assenza di guasti.',
  'Il margine indicato riguarda solo le confezioni previste: prima di commissioni commerciali, trasporto, penali e altri costi; nessun ricavo registrato.',
  'Solo confezionamento da sfuso già pronto (incluso CF/ST previsto dal motore); non acquista materie prime né crea campagne di trasformazione.'
];
function orderDeadline(o:OrderProductionRow) {
  return o.ship_deadline_at ? (o.sub_pallet && o.window_ends_at && o.window_ends_at>o.ship_deadline_at ? o.window_ends_at : o.ship_deadline_at) : o.due_at;
}
async function orderProductionState(q:Queryable,worldId:string,companyId:string,orderId:string,now:Date,lock=false,lineNo=0) {
  const w=await loadWorldV3522(q,worldId);
  const o=await maybeOne<OrderProductionRow>(q,`SELECT o.id,o.status,o.channel,l.reference_key,l.units,l.unit_price_eur::text,o.q_min::text,o.due_at,o.timing_version,o.ready_from_at,o.ship_deadline_at,o.sub_pallet,o.window_ends_at,o.version,o.priority,c.district_id
    FROM com_b2b_orders o JOIN com_b2b_order_lines_v l ON l.order_id=o.id AND l.line_no=$4 JOIN com_customers c ON c.id=o.customer_id WHERE o.id=$1 AND o.world_id=$2 AND o.company_id=$3 ${lock?'FOR UPDATE OF o':''}`,[orderId,worldId,companyId,lineNo]);
  if(!o)throw new DomainError('NOT_FOUND','Commessa inesistente');
  const channel=o.channel==='HoReCa'?'HoReCa':commercialV11C(w)&&['grossista','distributore'].includes(o.channel)?'distributore':null;
  if(!channel)throw blockedError('CHANNEL_NOT_ALLOWED','Produzione su commessa disponibile per HoReCa e distribuzione confezionata');
  const formatId=o.reference_key.split('|')[4]??'';const f=packFormat(w.reg,formatId);
  if(!f||formatId==='PK04'||formatId==='PK08'||f.netto<=0||f.unita_pallet<=0||!w.reg.param<Record<string,string[]>>('packaging.allowed_channels_by_reference')[o.reference_key]?.includes(channel))throw blockedError('REFERENCE_NOT_ALLOWED','Referenza non producibile con la linea packaging: per i fusti usa il travaso dal magazzino');
  const reserved=await one<{qty:string}>(q,`SELECT coalesce(sum(quantity),0)::text AS qty FROM inventory_reservations WHERE company_id=$1 AND source_type='b2b_order' AND state='active' AND split_part(source_id,'#',1)=$2 AND coalesce(nullif(split_part(source_id,'#',3),''),'0')=$3::text`,[companyId,orderId,lineNo]);
  const jobs=await many<OrderProductionJob>(q,`SELECT id,site_id,status,detail->>'units' AS units,end_at,blocked_reason FROM ind_jobs WHERE world_id=$1 AND company_id=$2 AND kind='pack' AND status IN ('queued','running') AND detail->>'productionOrderId'=$3 AND coalesce(detail->>'productionOrderLine','0')=$4::text ORDER BY seq`,[worldId,companyId,orderId,lineNo]);
  const reservedUnits=D(reserved.qty).div(f.netto).floor().toNumber();
  const plannedUnits=jobs.reduce((a,j)=>a+Number(j.units),0);
  const gap=productionGap(o.units,reservedUnits,plannedUnits);
  // Il cliente in testa può assorbire l'output appena prodotto: informazione, non una nuova regola di allocazione.
  const prior=await one<{n:string}>(q,`SELECT coalesce(sum(greatest(0,l.units-floor(coalesce(r.qty,0)/$4::numeric))),0)::text AS n
    FROM com_b2b_orders o JOIN com_b2b_order_lines_v l ON l.order_id=o.id LEFT JOIN LATERAL (SELECT sum(quantity) AS qty FROM inventory_reservations WHERE company_id=$2 AND source_type='b2b_order' AND state='active' AND split_part(source_id,'#',1)=o.id::text AND coalesce(nullif(split_part(source_id,'#',3),''),'0')=l.line_no::text) r ON true
    WHERE o.world_id=$1 AND o.company_id=$2 AND l.reference_key=$3 AND o.status IN ('accepted','covered') AND ($5::integer IS NULL OR o.priority<$5::integer)`,[worldId,companyId,o.reference_key,f.netto,o.priority]);
  const higherPriorityUncovered=Number(prior.n);
  const notes=[...PRODUCTION_NOTES,...(higherPriorityUncovered>0?[`Attenzione: ordini di priorità superiore della stessa referenza hanno ancora ${higherPriorityUncovered} confezioni non riservate. Potrebbero assorbire l’output.`]:[])];
  return {w,o,f,formatId,reservedUnits,plannedUnits,gap,jobs,deadline:o.status==='offered'&&o.timing_version===1?promisedDeadline(now,o.ready_from_at,b2bTiming(o.channel).shipH):orderDeadline(o),higherPriorityUncovered,notes};
}
function productionQuality(w:WorldV3522,l:SrcLot,at:Date):number|null {
  if(l.product_code==='OIL') {
    if(!l.attributes.analysis)return null;
    const q=oilQuality(w.reg,currentAnalysis(w,l as never,at),l.attributes.cls==='vergine'?'vergine':undefined);
    return q.cls==='lampante'?null:q.q;
  }
  const q=Number(l.quality_score);
  if(l.attributes.method&&!l.attributes.wip){
    const ageH=(at.getTime()-new Date(String(l.attributes.treatedAt??l.produced_at.toISOString())).getTime())/H_MS;
    if(!Number.isFinite(ageH)||ageH<0)return null;
    const actual=tableQualityNow(w.reg,l.attributes.method,Number(l.attributes.qSnapshot??q),ageH);
    return Number.isFinite(actual)?actual:null;
  }
  return Number.isFinite(q)?q:null;
}
function eligibleProductionSource(w:WorldV3522,o:OrderProductionRow,formatId:string,l:SrcLot,at:Date) {
  const oil=l.product_code==='OIL';
  if(!['OIL','TABLE_OLIVES'].includes(l.product_code)||l.unit!==(oil?'l':'kg')||l.status!=='available'||l.attributes.blocked||l.attributes.blend||l.maturing||(!oil&&l.attributes.wip&&l.attributes.method!=='CA')||(!oil&&l.loc_type==='inox_tank')||(oil&&l.loc_type==='mensa_silo')||(oil&&(l.category_code==='lampante'||l.attributes.cls==='lampante'))||(l.expires_at&&l.expires_at<=at))return false;
  const ref=packReference(w.reg,{formatId,oil,cultivar:l.cultivar_code,method:l.attributes.method??null,product:l.attributes.product??'intere'});
  if('blocked' in ref||ref.key!==o.reference_key)return false;
  // Esclude i lotti incompatibili con la vita utile
  // del formato richiesto prima della selezione FEFO.
  if (!oil) {
    const expiry = packagedTableExpiry(w.reg, w.clock, {
      method: String(l.attributes.method),
      product: String(l.attributes.product ?? 'intere'),
      formatId,
      lotExpiresAt: l.expires_at,
      packagedAt: at
    });

    if (expiry.expiresAt &&
        expiry.expiresAt.getTime() <= at.getTime()) {
      return false;
    }
  }

  const quality=productionQuality(w,l,at);return quality!==null&&(o.q_min===null||quality>=Number(o.q_min));
}
async function productionSources(q:Queryable,worldId:string,companyId:string,siteId:string) {
  return many<SrcLot>(q,`SELECT ${SRC_COLS} FROM inventory_lots l JOIN storage_locations st ON st.id=l.location_id LEFT JOIN ind_assets a ON a.id=st.asset_ref
    WHERE l.world_id=$1 AND l.company_id=$2 AND l.status='available' AND l.product_code IN ('OIL','TABLE_OLIVES') AND st.type IN ('inox_tank','mensa_silo','container')
    AND coalesce(a.site_id,st.site_ref,(SELECT t.site_id FROM ind_silo_tanks t WHERE t.location_id=st.id))=$3 AND l.quantity>l.reserved_quantity ORDER BY l.expires_at NULLS LAST,l.produced_at,l.id`,[worldId,companyId,siteId]);
}
export async function orderProductionView(q:Queryable,worldId:string,companyId:string,orderId:string,now:Date,lineNo=0) {
  const s=await orderProductionState(q,worldId,companyId,orderId,now,false,lineNo);
  const sites=await many<{id:string;district_id:string;is_hq:boolean}>(q,`SELECT id,district_id,is_hq FROM ind_sites WHERE world_id=$1 AND company_id=$2 AND district_id=$3 AND status='active' ORDER BY is_hq DESC,acquired_at,id`,[worldId,companyId,s.o.district_id]);
  const candidates=[];
  for(const site of sites) {
    const lots=(await productionSources(q,worldId,companyId,site.id)).filter(l=>eligibleProductionSource(s.w,s.o,s.formatId,l,now));
    const stockUnits=lots.reduce((a,l)=>a+D(l.quantity).minus(l.reserved_quantity).div(s.f.netto).floor().toNumber(),0);
    candidates.push({siteId:site.id,district:site.district_id,hq:site.is_hq,stockUnits,lotCount:lots.length});
  }
  return {orderId,status:s.o.status,referenceKey:s.o.reference_key,formatId:s.formatId,unit:s.f.famiglia==='olio'?'L':'kg',netPerUnit:s.f.netto,requiredUnits:s.o.units,reservedUnits:s.reservedUnits,plannedUnits:s.plannedUnits,uncoveredUnits:s.gap.uncovered,unplannedUnits:s.gap.unplanned,requiredNet:D(s.gap.unplanned).times(s.f.netto).toNumber(),deadlineAt:s.deadline.toISOString(),candidates,
    jobs:s.jobs.map(j=>({id:j.id,siteId:j.site_id,status:j.status,units:Number(j.units),endAt:j.end_at?.toISOString()??null,blockedReason:j.blocked_reason})),
    previewable:['offered','accepted'].includes(s.o.status)&&s.gap.unplanned>0&&s.deadline>now&&(s.o.status!=='offered'||s.o.due_at>now),authorizable:s.o.status==='accepted'&&s.gap.unplanned>0&&s.deadline>now,higherPriorityUncovered:s.higherPriorityUncovered,notes:s.notes};
}
/** Preventivo transazionale (rollback) e commit atomico, con verifica di disponibilità e token.
 * Non forza l'assegnazione delle scorte né crea ordini commerciali. Tutti i prelievi passano da startPackTx.
 */
export async function orderProduction(pool:pg.Pool,i:OrderProductionInput,commit:boolean,expectedToken?:string) {
  if(!Number.isSafeInteger(i.units)||i.units<1||i.units>10_000_000)throw new DomainError('VALIDATION_ERROR','Indica un numero intero di confezioni');
  const signature=packDigest([i.worldId,i.orderId,i.siteId,i.units,...(i.lineNo?[i.lineNo]:[])]);
  const prefix=`order-pack:${packDigest(commit?i.idempotencyKey:randomUUID())}`;
  try {return await withTx(pool,async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${i.companyId}:${prefix}`]);
    if(commit) {
      const prev=await maybeOne<{detail:{productionSignature?:string;productionQuote?:OrderProductionQuote;productionJobIds?:string[]}}>(tx,`SELECT detail FROM ind_jobs WHERE world_id=$1 AND company_id=$2 AND idempotency_key=$3`,[i.worldId,i.companyId,`${prefix}:0`]);
      if(prev) {
        if(prev.detail.productionSignature!==signature||!prev.detail.productionQuote||!prev.detail.productionJobIds)throw new DomainError('IDEMPOTENCY_KEY_REUSED','Chiave già usata per un’altra produzione');
        return {created:false,quote:prev.detail.productionQuote,jobIds:prev.detail.productionJobIds};
      }
    }
    // Stesso ordine di lock del confezionamento (cassa, sede, merce). La riga commessa serializza le richieste concorrenti;
    // withTx gestisce rollback e retry per deadlock con il worker di riallocazione.
    await lockOwnCash(tx,i.companyId);
    const s=await orderProductionState(tx,i.worldId,i.companyId,i.orderId,i.now,true,i.lineNo??0);
    if(s.o.status!=='accepted'&&(commit||s.o.status!=='offered'))throw blockedError('ORDER_NOT_OPEN','Accetta prima la commessa; solo ordini ancora da coprire sono producibili');
    if(s.deadline<=i.now||(s.o.status==='offered'&&s.o.due_at<=i.now))throw blockedError('ORDER_EXPIRED','Scadenza della commessa già raggiunta');
    if(i.units>s.gap.unplanned)throw blockedError('ORDER_QUANTITY','Quantità oltre il fabbisogno non ancora pianificato; ricarica la commessa');
    const site=await siteFor(tx,i.worldId,i.companyId,i.siteId,true);
    if(site.district_id!==s.o.district_id)throw blockedError('SOURCE_SITE','Sede fuori dal distretto del cliente: trasporto non definito (P0-09)');
    const sources=await productionSources(tx,i.worldId,i.companyId,i.siteId);
    const rows:OrderProductionLine[]=[];const jobIds:string[]=[];const materials:Record<string,number>={};
    let left=i.units;let content=D(0),packaging=D(0),cash=D(0),total=D(0);let finish=i.now.getTime();
    for(const candidate of sources) {
      if(left===0)break;
      const l=await sourceLot(tx,i.companyId,candidate.id,true);
      if(!l||l.site_id!==site.id||!eligibleProductionSource(s.w,s.o,s.formatId,l,i.now))continue;
      const units=Math.min(left,D(l.quantity).minus(l.reserved_quantity).div(s.f.netto).floor().toNumber());
      if(units<=0)continue;
      if(rows.length>=200)throw blockedError('BATCH_LIMIT','Massimo 200 lavori per autorizzazione');
      const request={siteId:site.id,lotId:l.id,formatId:s.formatId,units};
      const pv=await packPreview(tx,i.worldId,i.companyId,request,i.now);
      if(pv.reference!==s.o.reference_key)throw blockedError('REFERENCE_NOT_ALLOWED','Lotto non coerente con la referenza ordinata');
      if(pv.authorize.blocked.length||!pv.quote)throw blockedError(pv.authorize.blocked[0]?.reason??'VALIDATION',pv.authorize.blocked.map(b=>b.message).join('; ')||'Preventivo industriale non disponibile');
      const queue=await one<{hours:string}>(tx,`SELECT coalesce(sum((detail->>'realH')::numeric),0)::text AS hours FROM ind_jobs WHERE site_id=$1 AND family=$2 AND kind='pack' AND status IN ('queued','running')`,[site.id,pv.family]);
      const queueH=Number(queue.hours);const durationH=pv.quote.durationRealH;
      const ready=new Date(productionFinish(i.now.getTime(),queueH,durationH));
      if(ready>s.deadline)throw blockedError('ORDER_DEADLINE','La coda e il lavoro previsti superano la scadenza della commessa; riduci la quantità o scegli un’altra sede');
      if((l.expires_at&&l.expires_at<=ready)||(pv.expiresAt&&new Date(pv.expiresAt)<=new Date(Math.max(ready.getTime(),s.o.due_at.getTime()))))throw blockedError('EXPIRED','La merce risulterebbe scaduta al completamento stimato');
      const q=productionQuality(s.w,l,ready);
      if(q===null||(s.o.q_min!==null&&q<Number(s.o.q_min)))throw blockedError('QUALITY','Qualità prevista insufficiente al completamento');
      const job=await startPackTx(tx,{...i,request,idempotencyKey:`${prefix}:${rows.length}`,expectedCashEur:pv.cost.processEur});
      await tx.query(`UPDATE ind_jobs SET detail=detail || $2::jsonb WHERE id=$1`,[job.jobId,JSON.stringify({productionOrderId:i.orderId,productionOrderLine:i.lineNo??0})]);
      jobIds.push(job.jobId);
      const line={lotId:l.id,units,netQty:pv.netQty,contentEur:pv.cost.contentEur,packagingEur:pv.cost.packagingEur,processEur:pv.cost.processEur,totalEur:pv.cost.totalEur,durationH,queueH,needs:pv.bom.needs,expiresAt:pv.expiresAt,estimatedQ:q};
      rows.push(line);for(const [sku,n] of Object.entries(line.needs))materials[sku]=(materials[sku]??0)+n;
      content=content.plus(line.contentEur);packaging=packaging.plus(line.packagingEur);cash=cash.plus(line.processEur);total=total.plus(line.totalEur);
      finish=Math.max(finish,ready.getTime());left-=units;
    }
    if(left>0)throw blockedError('NO_STOCK',`Mancano ${left} confezioni da sfuso compatibile già disponibile nella sede; la trasformazione a monte non è automatica`);
    const gross=D(i.units).times(s.o.unit_price_eur);
    // La qualità e la data stimata dipendono dal tempo logico: ricontrollate sempre alla conferma ma non incluse nel token
    // (altrimenti qualunque secondo trascorso invaliderebbe un preventivo). Le quantità, i costi e la coda sono vincolanti.
    const token=packDigest([signature,s.o.version,s.o.reference_key,s.o.unit_price_eur,s.o.q_min,s.reservedUnits,s.plannedUnits,s.higherPriorityUncovered,s.deadline.toISOString(),rows.map(({estimatedQ,...r})=>r)]);
    const quote:OrderProductionQuote={orderId:i.orderId,siteId:site.id,referenceKey:s.o.reference_key,formatId:s.formatId,units:i.units,reservedUnits:s.reservedUnits,plannedUnits:s.plannedUnits,unplannedUnits:s.gap.unplanned,rows,materials,contentEur:money(content),packagingEur:money(packaging),cashEur:money(cash),totalEur:money(total),grossOrderValueEur:money(gross),contributionBeforeCommercialEur:money(gross.minus(total)),estimatedReadyAt:new Date(finish).toISOString(),deadlineAt:s.deadline.toISOString(),token,notes:[...s.notes,...(i.units<s.gap.unplanned?['Preventivo parziale: non dimostra la fattibilità dell’intera commessa.']:[])]};
    if(!commit)throw new OrderProductionRollback(quote);
    if(expectedToken!==token)throw new DomainError('QUOTE_EXPIRED','Preventivo di produzione cambiato: ricalcola');
    await tx.query('UPDATE ind_jobs SET detail=detail || $2::jsonb WHERE id=$1',[jobIds[0],JSON.stringify({productionSignature:signature,productionQuote:quote,productionJobIds:jobIds})]);
    return {created:true,quote,jobIds};
  });}catch(e){if(e instanceof OrderProductionRollback)return {created:false,quote:e.quote,jobIds:[] as string[]};throw e;}
}
