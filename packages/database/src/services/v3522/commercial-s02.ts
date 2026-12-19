import { productPool, stockCoverage, type StockDemand, type StockSource } from './order-stock-coverage';
import { linesOf, orderValue, assertBasket, lineNet, lineProduct, basketPallets } from './basket';
import type { BasketLine } from './basket-rules';
import { industrialB2bActive, isContainerRef as isDrumReference, containerLots as drumLots, drumPallets } from './industrial-b2b';
import { lockOwnCash } from '../context';
import { lockNpcLiquidationCompany } from './npc-liquidation';
import { b2bTiming, promisedDeadline, spotLateRate } from './order-timing';
import { setShipDeadline, penaltyRateFor } from './satisfaction';
import { DomainError } from '@olive/shared';
import { agentPlan, agentTypes, allocateB2B, tableQualityNow, b2bPenaltyFraction, officeCrmCapacity, packFormat, retailLevels, seasonPosition } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { writeOutbox } from '../outbox';
import { loadWorldV3522, type WorldV3522 } from './context';
import { COMMERCIAL_BLOCKS } from './commercial';
import { alphaMarketParams } from './alpha-npc';
import { reserveLot } from './reservations';
import { RETAIL_REFERENCE_BLOCK, alphaCrefActive, retailBuildPreview, retailCenterView } from './retail';
import { crefFor } from '@olive/simulation/v3522';
import { receivablesView } from './receivables';
import { consumeDemand } from './customers';
import { b2bAlphaActive, b2bLocalDispatch } from './b2b-pipeline';
import { freightQuote } from './freight';
import { productionGap } from './order-production-math';

/**
 * M07-S02 — CRM e agenti (OE-027), commesse B2B e priorità (OE-028), centro vendita diretta (OE-029). Master §10.
 * Implementato ciò che non dipende dai parametri sospesi:
 * - CRM unico aziendale e deduplicato (vincolo per azienda e cliente), capienza degli uffici di tutte le sedi attive.
 * - Agenti: catalogo, costo, capienza e conversione attesa; l'assunzione resta bloccata finché non esiste la
 *   pipeline di acquisizione dei prospect: nessun costo senza effetti.
 * - Commesse B2B: accettazione (obbligo) e rifiuto senza penale, coda riordinabile con versione, riserva dell'output
 *   all'ordine compatibile di priorità più alta con riallocazione deterministica; spedizione bloccata da P0-09.
 *   L'accettazione impegna il fabbisogno del cliente (P0-15); HoReCa sotto pallet aggregato 24 h (P0-16).
 * - Centro vendita: livelli dal registro; costruzione 12 h senza SAL (MIG-DISC-26 chiuso), anche su sedi in
 *   affitto (P0-17 variante A); vendita al tick bloccata dal riferimento NPC (MIG-DISC-27). Vedi retail.ts.
 */
export const B2B_RES = 'b2b_order';
const DISPATCH_BLOCK = COMMERCIAL_BLOCKS.freight.message.replace('fuori distretto', 'di confezionato (anche nel distretto)');

async function activeSites(q: Queryable, companyId: string) {
  return many<{ id: string; district_id: string; office_level: number; tenure: string; is_hq: boolean }>(q,
    `SELECT id, district_id, office_level, tenure, is_hq FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY is_hq DESC, acquired_at, id`, [companyId]);
}

// ------------------------------------------------------------------------------------------------ OE-027
export async function crmView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId);
  const sites = await activeSites(q, companyId);
  const offices = sites.map((s) => ({ siteId: s.id, district: s.district_id, hq: s.is_hq, officeLevel: s.office_level, ...officeCrmCapacity(w.reg, s.office_level) }));
  const cap = { clients: offices.reduce((a, o) => a + o.clients, 0), prospects: offices.reduce((a, o) => a + o.prospects, 0) };
  const entries = await many<{ id: string; stage: string; first_channel: string; district_id: string; customer_type: string; size_class: string; satisfaction: string | null; seasons_with_purchases: number; last_purchase_season_no: number | null }>(q,
    `SELECT e.id, e.stage, e.first_channel, c.district_id, c.customer_type, c.size_class, e.satisfaction::text, e.seasons_with_purchases, e.last_purchase_season_no
       FROM com_crm_entries e JOIN com_customers c ON c.id = e.customer_id WHERE e.company_id = $1 ORDER BY c.district_id, c.customer_type, e.created_at, e.id`, [companyId]);
  const used = { clients: entries.filter((e) => e.stage === 'client').length, prospects: entries.filter((e) => e.stage === 'prospect' || e.stage === 'lead').length };
  return {
    offices, capacity: cap, used,
    entries: entries.map((e) => ({ id: e.id, stage: e.stage, channel: e.first_channel, district: e.district_id, type: e.customer_type, size: e.size_class, satisfaction: e.satisfaction === null ? null : Number(e.satisfaction), loyal: e.seasons_with_purchases >= 2, lastPurchaseSeason: e.last_purchase_season_no })),
    agents: agentTypes(w.reg).map((a) => ({ type: a.type, fixedEurAnnata: a.fixed_eur_annate, commission: a.commission, prospectsAnnata: a.prospects_annate, conversion: a.conversion })),
    hire: await (async () => {
      // M12-B09: nei mondi b09_v1 l'assunzione è individuale (N11-A) nella sezione «Agenti in servizio»; il piano d'organico resta una stima
      let b09 = false; try { b09 = Number(((await alphaMarketParams(q, worldId)) as unknown as Record<string, unknown>).agents ?? 0) === 1; } catch { b09 = false; }
      return b09 ? { blocked: null, message: 'Piano d’organico indicativo: l’assunzione avviene un agente alla volta nella sezione «Agenti in servizio (N11-A)».' } : { blocked: COMMERCIAL_BLOCKS.agents, message: COMMERCIAL_BLOCKS.agents.message };
    })(),
    rules: ['Un solo CRM aziendale: lo stesso cliente non si duplica tra canali, agenti e campagne.', 'Capienza CRM = somma degli uffici delle sedi attive (HQ coordina); agenti e campagne non la superano.',
      'Le commissioni degli agenti si applicano al valore incassato, senza duplicarsi con la commissione di canale.', 'Cliente fidelizzato se acquista in annate differenti.'],
  };
}

export async function agentsPreview(q: Queryable, worldId: string, companyId: string, staff: Array<{ type: string; count: number }>) {
  const w = await loadWorldV3522(q, worldId);
  const v = await crmView(q, worldId, companyId);
  let plan;
  try { plan = agentPlan(w.reg, staff, { prospectCapacity: v.capacity.prospects, prospectsInCrm: v.used.prospects }); } catch (e) { throw new DomainError('VALIDATION_ERROR', (e as Error).message); }
  const blocked: string[] = [];
  if (!v.offices.length) blocked.push('Nessuna sede attiva con ufficio: capienza CRM nulla');
  if (!plan.withinCapacity) blocked.push(`Prospect per annata (${plan.prospectsAnnata}) oltre la capienza libera del CRM (${plan.prospectCapacityFree})`);
  return { plan, blocked, confirm: { blocked: COMMERCIAL_BLOCKS.agents, message: v.hire.message } };
}

// ------------------------------------------------------------------------------------------------ OE-028
interface OrderRow { basket_lines:BasketLine[]|null; timing_version: number; offer_expires_at: Date | null; ready_from_at: Date | null; ship_deadline_at: Date | null; fail_at: Date | null; aggregation_status: string | null; window_ends_at: Date | null; id: string; world_id: string; company_id: string; customer_id: string; channel: string; reference_key: string; units: number; unit_price_eur: string; q_min: string | null; offered_at: Date; due_at: Date; status: string; priority: number | null; decision_key: string | null; blocked_reason: string | null; version: number }
const ORDER_COLS = 'basket_lines, id, world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur::text, q_min::text, offered_at, due_at, status, priority, decision_key, blocked_reason, version, aggregation_status, window_ends_at, timing_version, offer_expires_at, ready_from_at, ship_deadline_at, fail_at';
const netPerUnit = (w: WorldV3522, key: string): number => {
  const formatId = key.split('|')[4]!;
  const f = packFormat(w.reg, formatId);
  if (!f || !(Number(f.netto) > 0)) throw new DomainError('VALIDATION_ERROR', `Formato ${formatId} non previsto`);
  return Number(f.netto);
};
async function lockQueue(tx: Tx, companyId: string) {
  await tx.query('INSERT INTO com_b2b_queue(company_id) VALUES ($1) ON CONFLICT DO NOTHING', [companyId]);
  return one<{ version: number; alloc_epoch: number }>(tx, 'SELECT version, alloc_epoch FROM com_b2b_queue WHERE company_id = $1 FOR UPDATE', [companyId]);
}

/**
 * Riallocazione deterministica delle riserve B2B dell'azienda: rilascio di tutte le riserve degli ordini non spediti,
 * nuova epoca, allocazione in ordine di priorità (`allocateB2B`) sui lotti confezionati liberi, esclusi quelli del
 * centro vendita salvo HoReCa locale: prima magazzino, poi negozio. Ordine dei lotti: scadenza, produzione, creazione, id.
 * Ordine integralmente coperto → `covered`; la partenza automatica attende la logistica (P0-09).
 */
export async function reallocateB2B(tx: Tx, w: WorldV3522, companyId: string, at?:Date): Promise<{ covered: string[] }> {
  const qrow = await lockQueue(tx, companyId);
  const orders = await many<OrderRow>(tx, `SELECT ${ORDER_COLS} FROM com_b2b_orders WHERE company_id = $1 AND status IN ('accepted','covered') ORDER BY priority FOR UPDATE`, [companyId]);
  // lock dei lotti candidati in ordine di id (nessun deadlock con altre riserve), poi rilascio e nuova allocazione
  await tx.query(`SELECT id FROM inventory_lots WHERE company_id = $1 AND (attributes ? 'reference' OR ($2::boolean AND attributes->>'formatId' IN ('PK04','PK08'))) ORDER BY id FOR UPDATE`, [companyId,industrialB2bActive(w)]);
  await tx.query(`UPDATE inventory_reservations SET state = 'released', updated_at = now() WHERE company_id = $1 AND source_type = $2 AND state = 'active'`, [companyId, B2B_RES]);
  const epoch = qrow.alloc_epoch + 1;
  await tx.query('UPDATE com_b2b_queue SET alloc_epoch = $2 WHERE company_id = $1', [companyId, epoch]);
  if (!orders.length) return { covered: [] };
  const lots = await many<{ id: string; ref: string; free: string; quality: string; expires_at: Date | null; district:string; retail:boolean }>(tx,
    `SELECT l.id, l.attributes->>'reference' AS ref, (l.quantity - l.reserved_quantity)::text AS free, l.quality_score::text AS quality, l.expires_at, coalesce(rc.district_id,si.district_id) AS district, (s.type='retail_center') AS retail
       FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id LEFT JOIN ind_sites si ON si.id=s.site_ref LEFT JOIN com_retail_centers rc ON rc.location_id=s.id AND rc.company_id=l.company_id AND rc.status='active'
      WHERE l.company_id = $1 AND l.status = 'available' AND l.attributes ? 'reference' AND l.quantity > l.reserved_quantity AND ((s.type <> 'retail_center' AND (si.id IS NULL OR si.status='active')) OR rc.id IS NOT NULL) AND coalesce(l.attributes->>'blocked','false')='false' AND coalesce(l.attributes->>'wip','false')='false' AND ($2::timestamptz IS NULL OR l.expires_at IS NULL OR l.expires_at>$2)
      ORDER BY (s.type='retail_center'), l.expires_at NULLS LAST, l.produced_at, l.created_at, l.id`, [companyId,at??null]);
  const drums=await drumLots(tx,w,companyId,at);
  const districts=new Map((await many<{id:string;district_id:string}>(tx,`SELECT DISTINCT c.id,c.district_id FROM com_customers c JOIN com_b2b_orders o ON o.customer_id=c.id WHERE o.company_id=$1 AND o.status IN ('accepted','covered')`,[companyId])).map(x=>[x.id,x.district_id]));
  const allLots=[...lots.filter(l=>!isDrumReference(w,l.ref)).map(l=>({...l,ref:industrialB2bActive(w)?`${l.ref}::${l.district}`:l.ref,retailDistrict:l.retail?l.district:undefined})),...drums.filter(l=>Number(l.free)>=(l.ref.endsWith('|PK08')?1000:150)).map(l=>({...l,ref:`${l.ref}::${l.district}`}))];
  const res = allocateB2B(orders.flatMap(o=>linesOf(o).map((l,i)=>({id:`${o.id}:${i}`,priority:o.priority!,referenceKey:industrialB2bActive(w)?`${l.referenceKey}::${districts.get(o.customer_id)}`:l.referenceKey,units:l.units,retailDistrict:o.channel==='HoReCa'?districts.get(o.customer_id):undefined,netPerUnit:netPerUnit(w,l.referenceKey),qMin:o.q_min===null?null:Number(o.q_min),dueAt:Math.max(at?.getTime()??0,(o.ship_deadline_at??o.due_at).getTime())}))),
    allLots.map((l) => ({ id: l.id, referenceKey: l.ref, free: Number(l.free), quality: Number(l.quality), expiresAt: l.expires_at?.getTime() ?? null, retailDistrict: 'retailDistrict' in l ? l.retailDistrict : undefined })));
  for(const a of res.assignments){const [id,i]=a.orderId.split(':');await reserveLot(tx,{worldId:w.id,companyId,lotId:a.lotId,sourceType:B2B_RES,sourceId:`${id}#${epoch}#${i}`,quantity:a.quantity.toFixed(6)});}
  const covered: string[] = [];
  for (const o of orders) {
    const full=linesOf(o).every((l,i)=>(res.coverage[`${o.id}:${i}`]??0)>=l.units);
    const status = full ? 'covered' : 'accepted';
    if (full) covered.push(o.id);
    await tx.query(`UPDATE com_b2b_orders SET status = $2, blocked_reason = $3, version = version + CASE WHEN status <> $2 THEN 1 ELSE 0 END WHERE id = $1`, [o.id, status, full ? (await b2bAlphaActive(tx,w.id)?'Ordine coperto, in attesa di spedizione':DISPATCH_BLOCK) : null]);
  }
  return { covered };
}

async function coverageOf(q: Queryable, companyId: string): Promise<Map<string, number>> {
  const rows = await many<{ order_id: string; qty: string }>(q, `SELECT split_part(source_id, '#', 1)||':'||coalesce(nullif(split_part(source_id,'#',3),''),'0') AS order_id, sum(quantity)::text AS qty FROM inventory_reservations
     WHERE company_id = $1 AND source_type = $2 AND state = 'active' GROUP BY 1`, [companyId, B2B_RES]);
  return new Map(rows.map((r) => [r.order_id, Number(r.qty)]));
}

/** M13: costo di trasporto a carico del compratore (tariffa minima del pallet equivalente) mostrato già in offerta. */
function freightInfo(w: WorldV3522, o: { reference_key: string; units: number; district_id: string }) {
  if(isDrumReference(w,o.reference_key)) {
    const f=freightQuote(w,{kind:'pallets',fromDistrict:o.district_id,toDistrict:o.district_id,palletEq:o.reference_key.endsWith('|PK08')?o.units:drumPallets(w,o.units),purpose:'sale'});
    return {freightEur:f.ok?f.eur.toFixed(2):null,freightNote:f.ok?'Trasporto a carico cliente; contenitori a rendere.':f.reason};
  }
  const per = packFormat(w.reg, o.reference_key.split('|')[4]!)?.unita_pallet ?? 0;
  if (!per || o.units >= per) return { freightEur: null, freightNote: null as string | null };
  const f = freightQuote(w, { kind: 'pallets', fromDistrict: o.district_id, toDistrict: o.district_id, palletEq: 1, purpose: 'sale' });
  return { freightEur: f.ok ? f.eur.toFixed(2) : null, freightNote: f.ok ? `Trasporto a carico del cliente, tariffa minima di 1 pallet equivalente: ${f.eur.toFixed(2)} €. Nessuna attesa di aggregazione. Nessuna penale per il pallet incompleto.` : f.reason };
}

export async function b2bView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const rows = await many<OrderRow & { customer_type: string; district_id: string }>(q, `SELECT ${ORDER_COLS.split(', ').map((c) => `o.${c}`).join(', ')}, c.customer_type, c.district_id
     FROM com_b2b_orders o JOIN com_customers c ON c.id = o.customer_id WHERE o.company_id = $1 ORDER BY (o.status IN ('accepted','covered')) DESC, o.priority NULLS LAST, o.due_at, o.offered_at, o.id`, [companyId]);
  const cov = await coverageOf(q, companyId);
  const planned = new Map((await many<{order_id:string;units:string}>(q,`SELECT (detail->>'productionOrderId')||':'||coalesce(detail->>'productionOrderLine','0') AS order_id,sum((detail->>'units')::numeric)::text AS units FROM ind_jobs
    WHERE world_id=$1 AND company_id=$2 AND kind='pack' AND status IN ('queued','running') AND detail ? 'productionOrderId' GROUP BY 1`,[worldId,companyId])).map(x=>[x.order_id,Number(x.units)]));
  const queue = await maybeOne<{ version: number }>(q, 'SELECT version FROM com_b2b_queue WHERE company_id = $1', [companyId]);
  const stock = await many<{ ref: string; district: string; free: string; retail:boolean }>(q, `SELECT l.attributes->>'reference' AS ref, coalesce(rc.district_id,s.district_id) AS district, (sl.type='retail_center') AS retail, sum(l.quantity-l.reserved_quantity)::text AS free FROM inventory_lots l JOIN storage_locations sl ON sl.id=l.location_id LEFT JOIN ind_sites s ON s.id=sl.site_ref LEFT JOIN com_retail_centers rc ON rc.location_id=sl.id AND rc.company_id=l.company_id AND rc.status='active' WHERE l.company_id=$1 AND ((sl.type<>'retail_center' AND s.status='active') OR rc.id IS NOT NULL) AND coalesce(l.attributes->>'blocked','false')='false' AND coalesce(l.attributes->>'wip','false')='false' AND l.status='available' AND l.attributes ? 'reference' AND l.quantity>l.reserved_quantity AND (l.expires_at IS NULL OR l.expires_at>$2) GROUP BY 1,2,3`,[companyId,now]);
  const freeStock=(ref:string,district:string,channel:string)=>stock.filter(l=>l.ref===ref&&l.district===district&&(!l.retail||channel==='HoReCa')).reduce((n,l)=>n+Number(l.free),0);
  const drums = await drumLots(q,w,companyId,now);
  // Actual free stock, per physical lot. Restricted to active industrial sites in the customer district.
  const physical=await many<{id:string;district:string;location_type:string;product_code:string;category_code:string;cultivar_code:string|null;reference:string|null;free:string;total:string;quality:string;expires_at:Date|null;last_quality_at:Date;produced_at:Date;attributes:Record<string,unknown>}>(q,`SELECT l.id,coalesce(rc.district_id,si.district_id) AS district,sl.type AS location_type,l.product_code,l.category_code,l.cultivar_code,l.attributes->>'reference' AS reference,(l.quantity-l.reserved_quantity)::text AS free,l.quantity::text AS total,l.quality_score::text AS quality,l.expires_at,l.last_quality_at,l.produced_at,l.attributes
    FROM inventory_lots l JOIN storage_locations sl ON sl.id=l.location_id LEFT JOIN ind_assets a ON a.id=sl.asset_ref LEFT JOIN ind_silo_tanks t ON t.location_id=sl.id LEFT JOIN ind_sites si ON si.id=coalesce(t.site_id,a.site_id,sl.site_ref) LEFT JOIN com_retail_centers rc ON rc.location_id=sl.id AND rc.company_id=l.company_id AND rc.status='active'
    WHERE l.world_id=$1 AND l.company_id=$2 AND ((si.company_id=$2 AND si.status='active') OR rc.id IS NOT NULL) AND l.status='available' AND l.quantity>0 AND (l.expires_at IS NULL OR l.expires_at>$3)
      AND coalesce(l.attributes->>'blocked','false')='false' AND coalesce(l.attributes->>'wip','false')='false'
      AND (((sl.type='site_warehouse' OR (sl.type='retail_center' AND EXISTS (SELECT 1 FROM com_retail_centers c WHERE c.location_id=sl.id AND c.company_id=l.company_id AND c.world_id=l.world_id AND c.status='active'))) AND l.attributes ? 'reference') OR (sl.type='mensa_silo' AND t.status='mature' AND l.product_code='TABLE_OLIVES') OR (sl.type='inox_tank' AND l.product_code='OIL' AND l.category_code<>'lampante'))
    ORDER BY (sl.type='retail_center'),l.expires_at NULLS LAST,l.produced_at,l.id`,[worldId,companyId,now]);
  const sources:StockSource[]=physical.flatMap(l=>{
    if(!l.cultivar_code)return [];
    let ref:string|null=null;let pool:string;
    if(l.location_type==='site_warehouse'||l.location_type==='retail_center'){if(!l.reference||isDrumReference(w,l.reference))return [];ref=l.reference;pool=productPool(ref);}
    else if(l.product_code==='TABLE_OLIVES'){
      if(!l.attributes.method||!l.attributes.product||l.attributes.blend)return [];
      pool=productPool(`${l.cultivar_code}|${String(l.attributes.method)}|${String(l.attributes.product)}`);
    }else if(l.attributes.blend||l.attributes.cls==='lampante')return [];else pool=productPool(`${l.cultivar_code}|IM|olio`);
    const quality=l.product_code==='TABLE_OLIVES'&&['DO','SV','GR','CA','SS'].includes(String(l.attributes.method))?tableQualityNow(w.reg,String(l.attributes.method),Number(l.attributes.qSnapshot??l.quality),(now.getTime()-new Date(String(l.attributes.treatedAt??l.last_quality_at.toISOString())).getTime())/3600000):Number(l.quality);
    return [{id:l.id,district:l.district,pool,reference:ref,net:Number(l.free),totalNet:Number(l.total),retailOnly:l.location_type==='retail_center',quality,expiresAt:l.expires_at?.getTime()??null}];
  });
  sources.push(...drums.map(l=>({id:l.id,district:l.district,pool:productPool(l.ref),reference:l.ref,net:Number(l.free)>=(l.ref.endsWith('|PK08')?1000:150)?netPerUnit(w,l.ref):0,totalNet:netPerUnit(w,l.ref),quality:Number(l.quality),expiresAt:l.expires_at?.getTime()??null})));
  const demands=(o:(typeof rows)[number]):StockDemand[]=>linesOf(o).map((l,i)=>({id:`${o.id}:${i}`,district:o.district_id,pool:productPool(l.referenceKey),reference:l.referenceKey,netPerUnit:netPerUnit(w,l.referenceKey),requiredNet:l.units*netPerUnit(w,l.referenceKey),allowRetail:o.channel==='HoReCa',reservedNet:cov.get(`${o.id}:${i}`)??0,qMin:o.q_min===null?null:Number(o.q_min),deadline:Math.max(now.getTime(),o.status==='offered'?now.getTime():(o.ship_deadline_at??o.due_at).getTime())}));
  const open=rows.filter(o=>['accepted','covered'].includes(o.status)).sort((a,b)=>(a.priority??0)-(b.priority??0));
  const coverage=stockCoverage(sources,open.flatMap(demands),rows.filter(o=>o.status==='offered').map(demands));
  const legacy = w.alpha ?? {};
  const dto = (o: (typeof rows)[number]) => {
    const npu = netPerUnit(w, o.reference_key); const reservedUnits = Math.floor(((cov.get(`${o.id}:0`) ?? 0) + 1e-9) / npu);
    const timing = o.timing_version===1 ? b2bTiming(o.channel) : null;
    const offerExpires = o.offer_expires_at ?? o.due_at;
    const previewShip = o.status==='offered' && Number(legacy.satisfaction??0)===1 ? promisedDeadline(now,timing?o.ready_from_at:null,timing?.shipH??Number(legacy.b2bShipDeadlineH??72)) : null;
    const shipDeadline = o.channel==='HoReCa' && o.ship_deadline_at && o.window_ends_at && o.window_ends_at>o.ship_deadline_at ? o.window_ends_at : o.ship_deadline_at;
    const delayH = (now.getTime() - (shipDeadline??o.due_at).getTime()) / 3_600_000;
    const freeUnits = isDrumReference(w,o.reference_key) ? drums.filter(l=>l.ref===o.reference_key&&l.district===o.district_id&&Number(l.free)>=(l.ref.endsWith('|PK08')?1000:150)&&(o.q_min===null||Number(l.quality)>=Number(o.q_min))).length : Math.floor((freeStock(o.reference_key,o.district_id,o.channel)+1e-9)/npu);
    const otherCommittedUnits=rows.filter(x=>x.id!==o.id&&x.reference_key===o.reference_key&&x.district_id===o.district_id&&['accepted','covered'].includes(x.status)).reduce((sum,x)=>sum+Math.max(0,x.units-Math.floor(((cov.get(`${x.id}:0`)??0)+1e-9)/npu)),0);
    const plannedUnits=planned.get(`${o.id}:0`)??0;const gap=productionGap(o.units,reservedUnits,plannedUnits);
    const lineViews=linesOf(o).map((l,i)=>{const n=netPerUnit(w,l.referenceKey);const reserved=Math.floor(((cov.get(`${o.id}:${i}`)??0)+1e-9)/n);const free=isDrumReference(w,l.referenceKey)?drums.filter(x=>x.ref===l.referenceKey&&x.district===o.district_id&&Number(x.free)>=n).length:Math.floor((freeStock(l.referenceKey,o.district_id,o.channel)+1e-9)/n);return {...l,reservedUnits:reserved,freeUnits:free,plannedUnits:planned.get(`${o.id}:${i}`)??0,netUnit:lineProduct(l.referenceKey)==='oil'?'L':'kg',stock:coverage.get(`${o.id}:${i}`)??null};});
    const multi=lineViews.length>1;
    return { lines:lineViews, id: o.id, status: o.status, priority: o.priority, customerType: o.customer_type, district: o.district_id, channel: o.channel, referenceKey: o.reference_key, units: multi?lineViews.reduce((s,l)=>s+l.units,0):o.units, reservedUnits:multi?lineViews.reduce((s,l)=>s+l.reservedUnits,0):reservedUnits, plannedUnits:multi?lineViews.reduce((s,l)=>s+l.plannedUnits,0):plannedUnits, unplannedUnits:multi?lineViews.reduce((s,l)=>s+Math.max(0,l.units-l.reservedUnits-l.plannedUnits),0):gap.unplanned,
      unitPriceEur: o.unit_price_eur, valueEur: orderValue(o).toFixed(2), qMin: o.q_min === null ? null : Number(o.q_min), offeredAt: o.offered_at.toISOString(), dueAt: (o.status==='offered'?offerExpires:shipDeadline??o.due_at).toISOString(), offerExpiresAt: offerExpires.toISOString(), offerRemainingH: Math.max(0,(offerExpires.getTime()-now.getTime())/3600000), shipDeadlineAt: shipDeadline?.toISOString()??null, previewShipDeadlineAt: previewShip?.toISOString()??null, readyFromAt: o.ready_from_at?.toISOString()??null, shipH: timing?.shipH??Number(legacy.b2bShipDeadlineH??72), graceH: timing?.graceH??Number(legacy.b2bFailureAfterH??48), failAt: o.fail_at?.toISOString()??null, freeUnits:multi?lineViews.reduce((s,l)=>s+l.freeUnits,0):freeUnits, otherCommittedUnits:multi?0:otherCommittedUnits, timingVersion:o.timing_version,
      penaltyFractionNow: ['accepted', 'covered'].includes(o.status) ? (timing ? spotLateRate(delayH) : o.ship_deadline_at ? penaltyRateFor(w.reg, delayH) : b2bPenaltyFraction(w.reg,delayH)) : 0, blockedReason: o.blocked_reason==='In attesa di aggregazione pallet'?'Ordine coperto, verifica spedizione':o.blocked_reason, version: o.version, aggregationStatus: null, windowEndsAt: null, ...(multi?{freightEur:null,freightNote:`Ordine multiprodotto · ${basketPallets(w,linesOf(o))} pallet equivalenti (trasporto a carico cliente)`}:freightInfo(w,o)) };
  };
  return {
    offers: rows.filter((o) => o.status === 'offered' && o.due_at>now).map(dto),
    queue: rows.filter((o) => o.status === 'accepted' || o.status === 'covered').map(dto),
    closed: rows.filter((o) => !['offered', 'accepted', 'covered'].includes(o.status) || (o.status==='offered'&&o.due_at<=now)).map(o=>dto(o.status==='offered'?{...o,status:'cancelled',blocked_reason:'Offerta scaduta senza decisione (nessuna penale)'}:o)),
    queueVersion: queue?.version ?? 1,
    penalties: { tiers: w.reg.param<Array<{ after_h: number; fraction: number }>>('commercial.b2b_penalty'), failure: w.reg.param<number>('commercial.b2b_failure_penalty'), spotTiers: [{after_h:6,fraction:.02},{after_h:12,fraction:.05}], orderTimingEnabled: rows.some(o=>o.timing_version===1) },
    blocks: await (async () => { const alpha = await b2bAlphaActive(q, worldId); return { offers: alpha ? [] : [COMMERCIAL_BLOCKS.orders], dispatch: alpha ? { ...COMMERCIAL_BLOCKS.freight, message: 'Partenza automatica solo verso clienti dello stesso distretto della merce (sperimentale alpha); arrivo non calcolabile senza P0-09' } : { ...COMMERCIAL_BLOCKS.freight, message: DISPATCH_BLOCK } }; })(),
    aggregation: { windowH: w.reg.param<number>('commercial.b2b_aggregation_min_window_h') },
    receivables: await receivablesView(q, companyId),
    rules: [...(industrialB2bActive(w)?['IBC olio da 1.000 L singoli. Minimo olive sfuse: 50 fusti interi da 150 kg; HoReCa: 250 € di merce.']:[]), 'Accettazione o rifiuto manuali; il rifiuto non ha penalità. L’accettazione crea un obbligo.', 'Il sistema riserva l’output all’ordine compatibile di priorità più alta; gli incompatibili si saltano; il riordino rialloca le riserve non spedite.',
      'HoReCa: se il magazzino non basta, le confezioni libere del negozio attivo nello stesso distretto coprono la commessa.','Partenza automatica solo a ordine integralmente coperto. Produzione autorizzabile manualmente per HoReCa e distribuzione confezionata abilitata; per i fusti usa il travaso. I lavori in coda non sono merce riservata.', 'Per nuove offerte Alpha: la disponibilità programmata dal catalogo resta fissata; il termine di spedizione è la data più tarda fra accettazione e disponibilità, più il tempo del canale.', 'Ritardi: scaglione più alto raggiunto, non sommato; il fallimento sostituisce gli scaglioni.'],
  };
}

async function decide(pool: pg.Pool, i: { worldId: string; companyId: string; orderId: string; decision: 'accept' | 'reject'; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    if(industrialB2bActive(w)) await lockNpcLiquidationCompany(tx,w.id,i.companyId);
    await lockOwnCash(tx,i.companyId);
    const qrow = await lockQueue(tx, i.companyId);
    const o = await maybeOne<OrderRow>(tx, `SELECT ${ORDER_COLS} FROM com_b2b_orders WHERE id = $1 AND world_id = $2 FOR UPDATE`, [i.orderId, i.worldId]);
    if (!o || o.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Offerta inesistente');
    const target = i.decision === 'accept' ? ['accepted', 'covered','dispatched','delivered'] : ['rejected'];
    if (o.decision_key === i.idempotencyKey) {
      if (!target.includes(o.status)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un’altra decisione');
      return { created: false, orderId: o.id, status: o.status };
    }
    if (o.status !== 'offered') throw new DomainError('VALIDATION_ERROR', 'Offerta già decisa');
    if (i.decision === 'accept') {
      if (o.due_at.getTime() <= i.now.getTime()) throw new DomainError('ACTION_BLOCKED', 'Tempo per accettare scaduto: offerta non accettabile', { reason: 'OFFER_EXPIRED' });
      const lines=linesOf(o);
      if(industrialB2bActive(w))assertBasket(w,o.channel,lines);
      else for(const l of lines){const allowed=w.reg.param<Record<string,string[]>>('packaging.allowed_channels_by_reference')[l.referenceKey];if(!allowed?.includes(o.channel==='grossista'?'distributore':o.channel))throw new DomainError('ACTION_BLOCKED','Canale non ammesso per la referenza');}
      // A single atomic consumption per product family; multiple references cannot multiply demand.
      for(const product of ['oil','table'] as const){const qty=lines.filter(l=>lineProduct(l.referenceKey)===product).reduce((sum,l)=>sum+l.units*lineNet(w,l.referenceKey),0);if(qty>0)await consumeDemand(tx,w,{customerId:o.customer_id,companyId:i.companyId,product,quantity:qty.toFixed(3),sourceType:'b2b_order',sourceId:o.id,at:i.now,exact:true});}
      const next = await one<{ p: number }>(tx, `SELECT coalesce(max(priority), 0) + 1 AS p FROM com_b2b_orders WHERE company_id = $1 AND status IN ('accepted','covered')`, [i.companyId]);
      await tx.query(`UPDATE com_b2b_orders SET status = 'accepted', priority = $2, decided_at = $3, decision_key = $4, version = version + 1 WHERE id = $1`, [o.id, next.p, i.now, i.idempotencyKey]);
      await tx.query('UPDATE com_b2b_queue SET version = $2 WHERE company_id = $1', [i.companyId, qrow.version + 1]);
      await setShipDeadline(tx, w, o.id, i.now); // M12-B07-B N10: scadenza di spedizione HoReCa (accettazione + 72 h)
      await reallocateB2B(tx, w, i.companyId,i.now);
      await b2bLocalDispatch(tx, w, i.companyId, i.now); // M12-B04 sperimentale (alpha): partenza nel distretto
    } else {
      await tx.query(`UPDATE com_b2b_orders SET status = 'rejected', decided_at = $2, decision_key = $3, version = version + 1 WHERE id = $1`, [o.id, i.now, i.idempotencyKey]);
    }
    const st = await one<{ status: string }>(tx, 'SELECT status FROM com_b2b_orders WHERE id = $1', [o.id]);
    await writeOutbox(tx, { worldId: w.id, companyId: i.companyId, type: i.decision === 'accept' ? 'B2B_ORDER_ACCEPTED' : 'B2B_OFFER_REJECTED', aggregateType: 'com_b2b_order', aggregateId: o.id, payload: { status: st.status }, actor: 'engine:3.5.22' });
    return { created: true, orderId: o.id, status: st.status };
  });
}
export const acceptB2BOffer = (pool: pg.Pool, i: { worldId: string; companyId: string; orderId: string; idempotencyKey: string; now: Date }) => decide(pool, { ...i, decision: 'accept' });
export const rejectB2BOffer = (pool: pg.Pool, i: { worldId: string; companyId: string; orderId: string; idempotencyKey: string; now: Date }) => decide(pool, { ...i, decision: 'reject' });

/** Riordino della coda (lista completa degli ordini aperti, versione ottimistica) e riallocazione delle riserve non spedite. */
export async function reorderB2BQueue(pool: pg.Pool, i: { worldId: string; companyId: string; orderIds: string[]; expectedVersion: number }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const qrow = await lockQueue(tx, i.companyId);
    if (qrow.version !== i.expectedVersion) throw new DomainError('QUOTE_EXPIRED', 'Coda modificata nel frattempo: ricarica e riordina di nuovo', { version: qrow.version });
    const open = await many<{ id: string }>(tx, `SELECT id FROM com_b2b_orders WHERE company_id = $1 AND status IN ('accepted','covered') ORDER BY priority FOR UPDATE`, [i.companyId]);
    const ids = new Set(open.map((o) => o.id));
    if (i.orderIds.length !== ids.size || new Set(i.orderIds).size !== ids.size || i.orderIds.some((x) => !ids.has(x))) throw new DomainError('VALIDATION_ERROR', 'Indicare tutti e soli gli ordini aperti della coda, una volta ciascuno');
    // priorità temporanee negative per non violare l'unicità durante l'aggiornamento
    await tx.query(`UPDATE com_b2b_orders SET priority = -priority WHERE company_id = $1 AND status IN ('accepted','covered')`, [i.companyId]);
    for (const [k, id] of i.orderIds.entries()) await tx.query('UPDATE com_b2b_orders SET priority = $2, version = version + 1 WHERE id = $1', [id, k + 1]);
    await tx.query('UPDATE com_b2b_queue SET version = $2 WHERE company_id = $1', [i.companyId, qrow.version + 1]);
    const r = await reallocateB2B(tx, w, i.companyId);
    return { version: qrow.version + 1, covered: r.covered };
  });
}

/** Aggancio: nuovo output confezionato → riserva alle commesse aperte (anche offline, dentro l'evento di produzione). */
export async function onPackagedOutput(tx: Tx, w: WorldV3522, companyId: string, at?: Date): Promise<void> {
  if (await maybeOne(tx, `SELECT 1 FROM com_b2b_orders WHERE company_id = $1 AND status IN ('accepted','covered')`, [companyId])) {
    await reallocateB2B(tx, w, companyId,at);
    if (at) await b2bLocalDispatch(tx, w, companyId, at); // M12-B04 sperimentale (alpha)
  }
}

// ------------------------------------------------------------------------------------------------ OE-029
export async function retailView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const sites = await activeSites(q, companyId);
  const out = [];
  for (const s of sites) {
    const levels = [];
    for (const lv of retailLevels(w.reg)) {
      const p = await retailBuildPreview(q, w, companyId, s.id, lv.level, now);
      levels.push({ level: lv.level, capexEur: p.capexEur, buildRealH: p.buildRealH, lifeAnnate: p.lifeAnnate, depreciationEurAnnata: p.depreciationEurAnnata, opexEurAnnata: p.opexEurAnnata, blocked: p.blocked });
    }
    out.push({ siteId: s.id, district: s.district_id, hq: s.is_hq, tenure: s.tenure, build: levels });
  }
  const centers = await retailCenterView(q, w, companyId, now);
  return {
    season: seasonPosition(w.clock, w.epoch, now).season,
    levels: retailLevels(w.reg),
    elasticities: { discount: w.reg.param<number>('commercial.retail.discount_elasticity'), premium: w.reg.param<number>('commercial.retail.premium_elasticity'), maxDemandMultiplier: w.reg.param<number>('commercial.retail.max_demand_multiplier') },
    buildRealH: w.reg.param<number>('commercial.retail.build_real_h'),
    sites: out,
    centers,
    sales: await retailSalesState(q, w, worldId, centers),
    rules: ['Negozio indipendente dallo stabilimento, condiviso fisico/e-commerce; stock e throughput dal registro.', `Costruzione in ${w.reg.param<number>('commercial.retail.build_real_h')} ore reali senza SAL: liquidità prenotata all’avvio, pagamento unico e attivazione al completamento.`,
      'Proprietà del negozio indipendente dalla locazione dello stabilimento; il distretto rimane quello originario. Ampliamento separato per differenza di investimento.',
      'Trasferimento manuale da magazzini attivi del distretto; nessun rifornimento automatico. HoReCa può usare lo stock libero del negozio.',
      'Vendita al tick: ricavo e costo del venduto al tick, incasso immediato su 1110; il click trasferisce in liquidità senza secondo ricavo.'],
  };
}

/**
 * M12-B03: stato della vendita al tick. Registro ufficiale: bloccata (MIG-DISC-27). Alpha sandbox: riferimento al consumo
 * sperimentale (DEC-251, approvata) con scomposizione di C_ref per ogni referenza in stock o a listino (tutte le famiglie, `consumerAllFamilies`).
 */
async function retailSalesState(q: Queryable, w: Awaited<ReturnType<typeof loadWorldV3522>>, worldId: string, centers: Awaited<ReturnType<typeof retailCenterView>>) {
  if (!(await alphaCrefActive(q, worldId))) return { blocked: RETAIL_REFERENCE_BLOCK, message: RETAIL_REFERENCE_BLOCK.message, experimental: false, references: [] };
  const keys = [...new Set(centers.flatMap((c) => [...c.stock.map((x) => x.referenceKey), ...c.prices.map((x) => x.referenceKey)]))].sort();
  return { blocked: null, experimental: true,
    message: 'SPERIMENTALE (solo sandbox, DEC-251 approvata in M12-B05-A): riferimento al consumo = C_ref/(1 − margine di riferimento diretta), C_ref = contenuto all’ancora Q90 + imballi + lavorazione di riferimento; margini del blend applicati anche a olio monocultivar, mensa e patè.',
    references: keys.map((k) => { const r = crefFor(w.reg, k, { consumerAllFamilies: true }); return 'blocked' in r ? { key: k, blocked: r.blocked } : { key: k, contentEur: r.contentEur, bomEur: r.bomEur, processEur: r.processEur, crefEur: r.cref.diretta, consumerEur: r.consumer.diretta, blocked: r.consumer.diretta === null ? r.consumer.basis : null }; }) };
}
