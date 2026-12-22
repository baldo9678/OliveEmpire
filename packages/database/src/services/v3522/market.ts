import { DomainError } from '@olive/shared';
import { coverWithRevolving, repayFromCollection } from './revolving';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  ACCOUNT, calibreGroup, eventSpec, finishedPlaces, oilQuality, packFormat, p2pGoodsQuote, p2pSellableUnit, palletEquivalents, pkgPlaces, pkgPlacesDelta, seasonPosition, tableExpiry, tableQualityNow,
  type GoodsKind, type OilAnalysis,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { runIdempotent, requestHash } from '../idempotency';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError } from './industry';
import { closeWarehouseReservation, reserveWarehousePlaces, warehouseState } from './industry-lifecycle';
import { enqueueFreshLot } from './industry-pipeline';
import { currentAnalysis } from './industry-oil';
import { decayedQuality } from './agri-planning';
import { consumeCashReservation, consumeReservedLot, releaseCashReservation, releaseLotReservation, reserveCashV3522, reserveLot } from './reservations';
import { freightQuote, type FreightQuote } from './freight';
import { siteWarehouseLocation, storedOilPacks } from './warehouse';
import type pg from 'pg';

/**
 * M06 prima tranche — marketplace P2P (Master §11) e quadro del mercato (§9). Fasi separate: inserzione (riserva fisica
 * della quantità offerta, nessuna scadenza), accettazione (scelta manuale di una specifica offerta e quantità, riserve
 * atomiche di merce, liquidità e spazio di destinazione), partenza automatica (regolamento: ricavo e costo del venduto
 * del venditore, pagamento dell'acquirente e trasporto capitalizzato), trasporto, consegna (stock fisico e genealogia),
 * eventuale reso dei contenitori a rendere. Il trasporto si quota solo dove il registro lo consente: senza matrice delle
 * distanze (P0-09) l'acquisto è bloccato, nessuna distanza stimata. Nessuna offerta NPC finché manca il seed (P0-12).
 */
const H_MS = 3_600_000; const MIN_MS = 60_000;
const money = (v: Decimal) => toMoneyString(v);
const REVENUE: Record<GoodsKind, string> = { fresh: '4000', bulk_container: '4100', packaged: '4200', packaging: '4100' };
const COGS = '5000'; const FEE_EXPENSE = '5450'; // DEC-124: commissioni come costo commerciale separato (aliquota P2P approvata 0%)
export const MARKET_BLOCKS = {
  npcSeed: { reason: 'PARAMETER_PENDING', key: 'market.npc_offer_seed_required', message: 'Offerta NPC finita non calibrata (P0-12): nessuna offerta di fresco, semilavorati o finiti, nessuna disponibilità infinita' },
  antiWash: { reason: 'PARAMETER_PENDING', key: 'progression.p2p_anti_wash', message: 'Soglie anti-wash non calibrate (P0-25): bloccati solo self-trade e aziende con membri comuni; nessun XP P2P' },
  quoteTtl: { reason: 'PARAMETER_PENDING', key: 'market.contract_quote_expiry_h', message: 'Durata del preventivo non definita (P0-22): il server ricalcola e verifica tutto alla conferma' },
} as const;

// ------------------------------------------------------------------------------------------------ lotti vendibili
interface SrcLot {
  id: string; company_id: string; world_id: string; location_id: string; product_code: string; category_code: string; unit: string; quantity: string; reserved_quantity: string; book_value: string; quality_score: string;
  last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string | null; harvest_season: number | null; origin_region_id: string | null; status: string; attributes: Record<string, unknown>;
  loc_type: string; site_id: string | null; district: string | null; container_id: string | null; container_status: string | null; container_format: string | null;
}
const SRC = `l.id, l.company_id, l.world_id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at,
  l.decay_per_hour::text, l.produced_at, l.expires_at, l.cultivar_code, l.harvest_season, l.origin_region_id, l.status::text AS status, l.attributes, st.type AS loc_type, coalesce(a.site_id, st.site_ref) AS site_id,
  coalesce(st.district_code, s.district_id) AS district, c.id AS container_id, c.status AS container_status, c.format_id AS container_format`;
const SRC_FROM = `FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
  LEFT JOIN ind_sites s ON s.id = coalesce(a.site_id, st.site_ref) LEFT JOIN pkg_containers c ON c.location_id = l.location_id AND l.product_code <> 'CONTAINER'`;
async function srcLot(q: Queryable, lotId: string, lock: boolean): Promise<SrcLot | null> {
  if (!/^[0-9a-f-]{36}$/i.test(lotId)) return null;
  return maybeOne<SrcLot>(q, `SELECT ${SRC} ${SRC_FROM} WHERE l.id = $1 ${lock ? 'FOR UPDATE OF l' : ''}`, [lotId]);
}
/** Qualità, classe e scadenza attuali dal lotto (attributi effettivi, mai modificati dal venditore). */
function lotNow(w: WorldV3522, l: SrcLot, now: Date) {
  const blocked: string[] = [];
  let q = Number(l.quality_score); let cls: string | null = null;
  if (l.product_code === 'FRESH_OLIVES') q = decayedQuality(q, Number(l.decay_per_hour), l.last_quality_at, now);
  if (l.product_code === 'OIL' && l.attributes.analysis) {
    const a = currentAnalysis(w, { ...l, asset_ref: '', attributes: l.attributes } as never, now) as OilAnalysis;
    const Q = oilQuality(w.reg, a, l.attributes.cls === 'vergine' ? 'vergine' : undefined); q = Q.q; cls = Q.cls;
  }
  if (l.product_code === 'TABLE_OLIVES' && l.attributes.method && !l.attributes.wip) {
    q = tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), (now.getTime() - new Date(String(l.attributes.treatedAt ?? l.produced_at.toISOString())).getTime()) / H_MS);
    if (tableExpiry(w.reg, w.clock, String(l.attributes.method), l.produced_at, l.expires_at, now).state === 'expired') blocked.push('Lotto scaduto: non commerciabile');
  } else if (l.expires_at && now.getTime() >= l.expires_at.getTime()) blocked.push('Lotto scaduto: non commerciabile');
  if (l.attributes.wip) blocked.push('Californiana prima della sterilizzazione: non commerciabile');
  if (l.attributes.blocked) blocked.push('Lotto bloccato (sicurezza o autenticità)');
  return { q, cls, blocked };
}
function describe(w: WorldV3522, l: SrcLot) {
  const f = typeof l.attributes.formatId === 'string' ? packFormat(w.reg, l.attributes.formatId) : undefined;
  return { product: l.product_code, category: l.category_code, cultivar: l.cultivar_code, harvestSeason: l.harvest_season, unit: l.unit, method: l.product_code === 'TABLE_OLIVES' ? ((l.attributes.method as string | undefined) ?? null) : null,
    productKind: (l.attributes.product as string | undefined) ?? null, formatId: f?.id ?? l.container_format ?? (l.product_code === 'PACKAGING' ? l.category_code : null), formatLabel: f?.formato ?? (l.container_format === 'PK08' ? 'IBC 1000 L' : l.container_format === 'PK04' ? 'Fusto 150 kg' : null),
    district: l.district };
}

/**
 * M10-S01: stato commerciale di un lotto per i conferimenti consortili (stesse regole del marketplace: qualità e
 * scadenza effettive, unità logistica intera), senza modificarlo. `lock` blocca la riga del lotto.
 */
export async function inspectLot(q: Queryable, w: WorldV3522, lotId: string, now: Date, lock = false) {
  const l = await srcLot(q, lotId, lock);
  if (!l) return null;
  const u = p2pSellableUnit(w.reg, { product: l.product_code, locationType: l.loc_type, quantity: l.quantity, unit: l.unit, attributes: l.attributes });
  const st = lotNow(w, l, now);
  return { lot: l, ...describe(w, l), q: st.q, cls: st.cls, blocked: st.blocked, unit: 'blocked' in u ? null : u, unitBlocked: 'blocked' in u ? u.blocked : null,
    free: D(l.quantity).minus(l.reserved_quantity) };
}

// ------------------------------------------------------------------------------------------------ inserzioni
export interface ListingRequest { lotId: string; quantity: number; unitPriceEur: string; containerTerms?: 'ceded' | 'returnable' }
async function listingPlan(q: Queryable, w: WorldV3522, companyId: string, r: ListingRequest, now: Date, lock: boolean) {
  const l = await srcLot(q, r.lotId, lock);
  if (!l || l.company_id !== companyId || l.world_id !== w.id) throw new DomainError('NOT_FOUND', 'Lotto inesistente o di un’altra azienda');
  const blocked: string[] = [];
  if (l.status !== 'available') blocked.push('Lotto non disponibile');
  const u = p2pSellableUnit(w.reg, { product: l.product_code, locationType: l.loc_type, quantity: l.quantity, unit: l.unit, attributes: l.attributes });
  if ('blocked' in u) return { l, u: null, blocked: [...blocked, u.blocked], nowQ: lotNow(w, l, now) };
  const nowQ = lotNow(w, l, now); blocked.push(...nowQ.blocked);
  const qty = D(r.quantity); const free = D(l.quantity).minus(l.reserved_quantity);
  if (qty.lte(0) || !qty.div(u.step).isInteger()) blocked.push(`Quantità: multiplo intero dell’unità vendibile (${u.stepLabel})`);
  if (qty.gt(free) || qty.gt(u.maxQty)) blocked.push(`Quantità oltre il disponibile non riservato (${free.toString()} ${u.unitLabel})`);
  if (!(D(r.unitPriceEur).gt(0))) blocked.push('Prezzo unitario positivo');
  if (u.kind === 'bulk_container') {
    if (!l.container_id || l.container_status !== 'full') blocked.push('Contenitore non disponibile (solo contenitori propri pieni)');
    if (!r.containerTerms) blocked.push('Indica se il contenitore è ceduto con la merce o a rendere');
  } else if (r.containerTerms) blocked.push('Le condizioni del contenitore valgono solo per fusti e IBC');
  return { l, u, blocked, nowQ };
}
export async function listingPreview(q: Queryable, worldId: string, companyId: string, r: ListingRequest, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const p = await listingPlan(q, w, companyId, r, now, false);
  const gq = p.u && !p.blocked.length ? p2pGoodsQuote(w.reg, { unitPriceEur: r.unitPriceEur, quantity: r.quantity, step: p.u.step }) : null;
  return { lot: { id: p.l.id, ...describe(w, p.l), quantity: Number(p.l.quantity), free: Number(p.l.quantity) - Number(p.l.reserved_quantity), q: p.nowQ.q, cls: p.nowQ.cls },
    unit: p.u ? { kind: p.u.kind, step: p.u.step.toNumber(), maxQty: p.u.maxQty.toNumber(), unitLabel: p.u.unitLabel, stepLabel: p.u.stepLabel } : null,
    value: gq && !('blocked' in gq) ? { goodsEur: money(gq.goodsEur), feeRate: gq.feeRate, feeEur: money(gq.feeEur) } : null, blocked: p.blocked,
    rules: ['Prezzo libero, attributi dal lotto. La quantità offerta resta riservata nello stesso deposito, continua a occupare spazio e a invecchiare.', 'Nessuna scadenza: fino a vendita o ritiro; prezzo modificabile e residuo ritirabile.',
      `Commissione merci ${(w.reg.param<number>('market.p2p_fee_goods') * 100).toFixed(1)}% a carico del venditore; trasporto a carico dell’acquirente.`] };
}
export async function createListing(pool: pg.Pool, i: { worldId: string; companyId: string; request: ListingRequest; idempotencyKey: string; now: Date }) {
  return withTx(pool, tx=>createListingTx(tx,i));
}
async function createListingTx(tx:Tx,i:{worldId:string;companyId:string;request:ListingRequest;idempotencyKey:string;now:Date}) {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`mkt-list:${i.companyId}:${i.idempotencyKey}`]);
    const prev = await maybeOne<{ id: string; lot_id: string }>(tx, 'SELECT id, lot_id FROM mkt_listings WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.lot_id !== i.request.lotId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un’altra inserzione'); return { created: false, listingId: prev.id }; }
    const w = await loadWorldV3522(tx, i.worldId);
    const p = await listingPlan(tx, w, i.companyId, i.request, i.now, true);
    if (p.blocked.length || !p.u) throw blockedError('LISTING', p.blocked.join('; '));
    if (await maybeOne(tx, `SELECT 1 FROM mkt_listings WHERE lot_id = $1 AND status = 'active'`, [p.l.id])) throw blockedError('LISTING_EXISTS', 'Il lotto ha già un’inserzione attiva: modifica quella');
    const row = await one<{ id: string }>(tx, `INSERT INTO mkt_listings(world_id, company_id, lot_id, goods_kind, step_qty, offered_qty, remaining_qty, unit_price_eur, container_terms, created_at, updated_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$9,$10) RETURNING id`, [i.worldId, i.companyId, p.l.id, p.u.kind, p.u.step.toString(), String(i.request.quantity), i.request.unitPriceEur, i.request.containerTerms ?? null, i.now, i.idempotencyKey]);
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: p.l.id, sourceType: 'p2p_listing', sourceId: row.id, quantity: String(i.request.quantity) });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'P2P_LISTING_CREATED', aggregateType: 'mkt_listing', aggregateId: row.id, payload: { lotId: p.l.id, quantity: i.request.quantity }, actor: i.companyId });
    return { created: true, listingId: row.id };
}

/** A batch is an atomic authorization of distinct listings, never a new mixed physical lot. */
export async function publishListingBatch(pool:pg.Pool,i:{worldId:string;companyId:string;userId:string;requests:ListingRequest[];idempotencyKey:string;now:Date;preview:boolean;expectedToken?:string}) {
  const requests=[...i.requests].sort((a,b)=>a.lotId.localeCompare(b.lotId));
  if(!requests.length||requests.length>200||new Set(requests.map(r=>r.lotId)).size!==requests.length)throw new DomainError('VALIDATION_ERROR','Seleziona 1–200 lotti distinti');
  return withTx(pool,async tx=>{
    const quote=async()=>{
      const rows=[];let goods=D(0),fee=D(0);
      for(const r of requests){const pv=await listingPreview(tx,i.worldId,i.companyId,r,i.now);if(pv.blocked.length||!pv.value)throw blockedError('LISTING',pv.blocked.join('; ')||'Preventivo non disponibile');
        if(await maybeOne(tx,`SELECT 1 FROM mkt_listings WHERE lot_id=$1 AND status='active'`,[r.lotId]))throw blockedError('LISTING_EXISTS','Un lotto ha già un’inserzione attiva');
        rows.push({lotId:r.lotId,quantity:r.quantity,unit:pv.lot.unit,goodsEur:pv.value.goodsEur,feeEur:pv.value.feeEur});goods=goods.plus(pv.value.goodsEur);fee=fee.plus(pv.value.feeEur);
      }
      return {rows,goodsEur:money(goods),feeEur:money(fee),netEur:money(goods.minus(fee)),token:requestHash([requests,rows])};
    };
    if(i.preview)return {created:false,quote:await quote(),listingIds:[] as string[]};
    const result=await runIdempotent(tx,{actorId:i.userId,command:`p2p-batch:${i.companyId}`,key:i.idempotencyKey,body:{requests,expectedToken:i.expectedToken}},async()=>{
      // Lock in stable order before revalidating the quote. All reservations roll back on any failure.
      await tx.query('SELECT id FROM inventory_lots WHERE company_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[i.companyId,requests.map(r=>r.lotId)]);
      const q=await quote();if(q.token!==i.expectedToken)throw new DomainError('QUOTE_EXPIRED','Preventivo cumulativo cambiato: ricalcola');
      const listingIds:string[]=[];for(const [n,request] of requests.entries()){
        const result=await createListingTx(tx,{...i,request,idempotencyKey:`p2p-batch:${requestHash([i.userId,i.idempotencyKey])}:${n}`});if(!result.created)throw new DomainError('IDEMPOTENCY_KEY_REUSED','Chiave interna già utilizzata');listingIds.push(result.listingId);
      }
      return {statusCode:201,body:{created:true,quote:q,listingIds}};
    });return {...result.body,created:!result.replayed};
  });
}
async function ownListing(tx: Tx, companyId: string, listingId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(listingId)) throw new DomainError('NOT_FOUND', 'Inserzione inesistente');
  const r = await maybeOne<{ id: string; world_id: string; company_id: string; lot_id: string; status: string; remaining_qty: string; unit_price_eur: string; version: number }>(tx,
    'SELECT id, world_id, company_id, lot_id, status, remaining_qty::text, unit_price_eur::text, version FROM mkt_listings WHERE id = $1 FOR UPDATE', [listingId]);
  if (!r || r.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Inserzione inesistente o di un’altra azienda');
  return r;
}
/** Modifica del prezzo (Master §11): solo inserzioni attive; i contratti già accettati restano al prezzo congelato. */
export async function updateListingPrice(pool: pg.Pool, i: { companyId: string; listingId: string; unitPriceEur: string; expectedVersion?: number; now: Date }) {
  return withTx(pool, async (tx) => {
    const r = await ownListing(tx, i.companyId, i.listingId);
    if (r.status !== 'active') throw blockedError('LISTING_CLOSED', 'Inserzione non più attiva');
    if (i.expectedVersion !== undefined && i.expectedVersion !== r.version) throw new DomainError('QUOTE_EXPIRED', 'Inserzione modificata nel frattempo: ricarica');
    if (!D(i.unitPriceEur).gt(0)) throw new DomainError('VALIDATION_ERROR', 'Prezzo unitario positivo');
    await tx.query('UPDATE mkt_listings SET unit_price_eur = $2, updated_at = $3, version = version + 1 WHERE id = $1', [r.id, i.unitPriceEur, i.now]);
    return { listingId: r.id, unitPriceEur: D(i.unitPriceEur).toFixed(4), version: r.version + 1 };
  });
}
/** Ritiro del residuo: rilascia la riserva della quantità non venduta; idempotente. */
export async function withdrawListing(pool: pg.Pool, i: { companyId: string; listingId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const r = await ownListing(tx, i.companyId, i.listingId);
    if (r.status !== 'active') return { listingId: r.id, status: r.status, releasedQty: 0 };
    await releaseLotReservation(tx, i.companyId, r.lot_id, 'p2p_listing', r.id);
    await tx.query(`UPDATE mkt_listings SET status = 'withdrawn', remaining_qty = 0, updated_at = $2, version = version + 1 WHERE id = $1`, [r.id, i.now]);
    return { listingId: r.id, status: 'withdrawn', releasedQty: Number(r.remaining_qty) };
  });
}

interface ListingRow { id: string; company_id: string; company_name: string; lot_id: string; goods_kind: GoodsKind; step_qty: string; offered_qty: string; remaining_qty: string; unit_price_eur: string; container_terms: string | null; status: string; created_at: Date; version: number }
/** OE-023: offerte individuali ordinate per prezzo crescente e, a parità, per timestamp; filtri; nessun matching. */
export async function listingsView(q: Queryable, worldId: string, companyId: string, f: { product?: string; cultivar?: string; kind?: string }, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const rows = await many<ListingRow>(q, `SELECT m.id, m.company_id, c.name AS company_name, m.lot_id, m.goods_kind, m.step_qty::text, m.offered_qty::text, m.remaining_qty::text, m.unit_price_eur::text, m.container_terms, m.status, m.created_at, m.version
    FROM mkt_listings m JOIN companies c ON c.id = m.company_id WHERE m.world_id = $1 AND (m.status = 'active' OR m.company_id = $2) ORDER BY m.unit_price_eur, m.created_at, m.id`, [worldId, companyId]);
  const out = [];
  for (const r of rows) {
    const l = (await srcLot(q, r.lot_id, false))!;
    const d = describe(w, l); const n = lotNow(w, l, now);
    if (f.product && d.product !== f.product) continue;
    if (f.cultivar && d.cultivar !== f.cultivar) continue;
    if (f.kind && r.goods_kind !== f.kind) continue;
    out.push({ id: r.id, own: r.company_id === companyId, seller: r.company_id === companyId ? 'La tua azienda' : r.company_name, kind: r.goods_kind, status: r.status, ...d, q: Number(n.q.toFixed(2)), cls: n.cls,
      commerciable: n.blocked.length === 0, notCommerciableReason: n.blocked.join('; ') || null, stepQty: Number(r.step_qty), offeredQty: Number(r.offered_qty), remainingQty: Number(r.remaining_qty),
      unitPriceEur: D(r.unit_price_eur).toFixed(4), containerTerms: r.container_terms, createdAt: r.created_at.toISOString(), version: r.version });
  }
  return { listings: out.filter((x) => x.status === 'active' && !x.own), mine: out.filter((x) => x.own), blocked: [MARKET_BLOCKS.antiWash, MARKET_BLOCKS.quoteTtl],
    rules: ['Offerte ordinate per prezzo crescente, a parità per data. Scegli tu l’offerta e la quantità: nessun abbinamento automatico, nessun ordine persistente o prezzo limite.',
      'Unità minima: kg per il fresco, fusto o IBC intero per lo sfuso, pallet intero per il confezionato, unità per il packaging.', 'Trasporto a carico dell’acquirente: senza matrice delle distanze (P0-09) è quotabile solo il fresco nello stesso distretto.'] };
}

// ------------------------------------------------------------------------------------------------ acquisto (accettazione)
export interface PurchaseRequest { listingId: string; quantity: number; destSiteId: string }
async function purchasePlan(q: Queryable, w: WorldV3522, buyerId: string, r: PurchaseRequest, now: Date, lock: boolean) {
  if (!/^[0-9a-f-]{36}$/i.test(r.listingId)) throw new DomainError('NOT_FOUND', 'Inserzione inesistente');
  const m = await maybeOne<ListingRow & { world_id: string }>(q, `SELECT m.id, m.world_id, m.company_id, '' AS company_name, m.lot_id, m.goods_kind, m.step_qty::text, m.offered_qty::text, m.remaining_qty::text, m.unit_price_eur::text, m.container_terms, m.status, m.created_at, m.version
    FROM mkt_listings m WHERE m.id = $1 ${lock ? 'FOR UPDATE' : ''}`, [r.listingId]);
  if (!m || m.world_id !== w.id) throw new DomainError('NOT_FOUND', 'Inserzione inesistente');
  const blocked: Array<{ reason: string; message: string }> = [];
  const b = (reason: string, message: string) => blocked.push({ reason, message });
  if (m.status !== 'active') b('LISTING_CLOSED', 'Inserzione non più attiva');
  if (m.company_id === buyerId) b('SELF_TRADE', 'Non puoi acquistare una tua inserzione');
  else if (await maybeOne(q, `SELECT 1 FROM company_members a JOIN company_members b ON a.user_id = b.user_id WHERE a.company_id = $1 AND b.company_id = $2`, [m.company_id, buyerId])) b('SELF_TRADE', 'Aziende con membri in comune: scambio non ammesso (anti-wash)');
  const l = (await srcLot(q, m.lot_id, lock))!;
  const n = lotNow(w, l, now);
  for (const x of n.blocked) b('NOT_COMMERCIABLE', x);
  const qty = D(r.quantity); const step = D(m.step_qty);
  if (qty.lte(0) || !qty.div(step).isInteger()) b('UNIT', `Quantità: multiplo intero dell’unità vendibile (${step.toString()})`);
  if (qty.gt(m.remaining_qty)) b('NO_STOCK', `Quantità oltre il residuo dell’offerta (${Number(m.remaining_qty)})`);
  const gq = p2pGoodsQuote(w.reg, { unitPriceEur: m.unit_price_eur, quantity: qty.gt(0) ? qty : step, step });
  const goods = 'blocked' in gq ? null : gq;
  // destinazione: sede dell'acquirente
  const dest = /^[0-9a-f-]{36}$/i.test(r.destSiteId) ? await maybeOne<{ id: string; world_id: string; company_id: string; district_id: string; tenure: string; status: string; production_level: number; intake_policy: 'table' | 'oil' | 'both'; oil_filter: boolean; cr: string; fr: string }>(q,
    `SELECT s.id, s.world_id, s.company_id, s.district_id, s.tenure, s.status, s.production_level, s.intake_policy, s.oil_filter,
      (SELECT count(*) FROM ind_assets a WHERE a.site_id = s.id AND a.family = 'CR' AND a.status = 'active')::text AS cr, (SELECT count(*) FROM ind_assets a WHERE a.site_id = s.id AND (a.family='FR' AND a.status='active' OR s.intake_policy IN ('oil','both') AND a.kind='inox' AND a.status='active' AND NOT EXISTS(SELECT 1 FROM ind_assets b WHERE b.site_id=s.id AND b.family='FR' AND b.status<>'retired')))::text AS fr
     FROM ind_sites s WHERE s.id = $1 ${lock ? 'FOR UPDATE OF s' : ''}`, [r.destSiteId]) : null;
  if (!dest || dest.company_id !== buyerId || dest.status !== 'active') b('DESTINATION', 'Sede di destinazione inesistente, non tua o non attiva');
  // trasporto: unità logistiche effettive
  let freight: FreightQuote = { ok: false, key: 'logistics', reason: 'Destinazione non valida' };
  let places = 0; let palletEq = 0;
  const kind = m.goods_kind;
  if (dest && dest.company_id === buyerId) {
    if (kind === 'fresh') {
      const table = calibreGroup(l.category_code) !== null;
      const ok = table ? dest.intake_policy !== 'oil' && dest.cr !== '0' : l.category_code === 'oil' && dest.intake_policy !== 'table' && dest.fr !== '0';
      if (!ok) b('DESTINATION', table ? 'Olive da mensa: serve una crivellatrice (CR) attiva e la politica d’ingresso mensa nella sede' : 'Olive da olio: attiva un frantoio oppure scegli Mensa e olio o Solo olio con cisterna inox per il conto terzi');
      freight = freightQuote(w, { kind: 'fresh', fromDistrict: l.district ?? '', toDistrict: dest.district_id, kg: qty, purpose: 'sale' });
    } else if (kind === 'bulk_container') {
      palletEq = palletEquivalents(w.reg, l.container_format === 'PK08' ? { ibcs: 1 } : { drums: 1 });
      freight = freightQuote(w, { kind: 'containers', fromDistrict: l.district ?? '', toDistrict: dest.district_id, palletEq, purpose: 'sale' });
    } else {
      const pallets = kind === 'packaged' ? qty.div(step).toNumber() : pkgPlaces(w.reg, l.category_code, qty);
      palletEq = palletEquivalents(w.reg, { pallets });
      places = kind === 'packaged' ? finishedPlaces(w.reg, String(l.attributes.formatId), qty.div(D(packFormat(w.reg, String(l.attributes.formatId))!.netto))) : await packagingPlacesDelta(q, w, dest.id, l.category_code, qty);
      freight = freightQuote(w, { kind: 'pallets', fromDistrict: l.district ?? '', toDistrict: dest.district_id, palletEq, purpose: 'sale' });
      const sp = await warehouseState(q, w, dest.id);
      if (places > sp.free) b('NO_WAREHOUSE_SPACE', `Spazio di magazzino insufficiente nella destinazione: servono ${places} posti, liberi ${sp.free}`);
    }
  }
  if (!freight.ok) b('FREIGHT', freight.reason);
  const total = goods && freight.ok ? goods.goodsEur.plus(freight.eur) : null;
  return { m, l, n, dest, goods, freight, total, places, palletEq, blocked, kind };
}
async function packagingPlacesDelta(q: Queryable, w: WorldV3522, siteId: string, sku: string, add: Decimal) {
  const present = Number((await one<{ u: string }>(q, `SELECT coalesce(sum(l.quantity),0)::text AS u FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE s.site_ref = $1 AND s.type = 'site_warehouse' AND l.product_code = 'PACKAGING' AND l.category_code = $2 AND l.status = 'available'`, [siteId, sku])).u);
  const incoming = Number((await one<{ u: string }>(q, `SELECT coalesce(sum(units),0)::text AS u FROM pkg_orders WHERE site_id = $1 AND sku = $2 AND status = 'in_transit'`, [siteId, sku])).u);
  return pkgPlacesDelta(w.reg, sku, present + await storedOilPacks(q, siteId, sku), incoming, add);
}
export async function purchasePreview(q: Queryable, worldId: string, buyerId: string, r: PurchaseRequest, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const p = await purchasePlan(q, w, buyerId, r, now, false);
  const cash = D((await one<{ a: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id = a.company_id AND x.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [buyerId])).a);
  if (p.total && cash.lt(p.total)) p.blocked.push({ reason: 'INSUFFICIENT_FUNDS', message: `Liquidità propria insufficiente (${money(cash)} € disponibili)` });
  return { listingId: p.m.id, kind: p.kind, quantity: r.quantity, remainingAfter: Math.max(0, Number(p.m.remaining_qty) - r.quantity), unitPriceEur: D(p.m.unit_price_eur).toFixed(4), lot: { ...describe(w, p.l), q: Number(p.n.q.toFixed(2)), cls: p.n.cls },
    goodsEur: p.goods ? money(p.goods.goodsEur) : null, freight: p.freight.ok ? { available: true, eur: money(p.freight.eur), minutes: p.freight.minutes, basis: p.freight.basis } : { available: false, reason: p.freight.reason, key: p.freight.key },
    totalEur: p.total ? money(p.total) : null, places: p.places, containerTerms: p.m.container_terms, destination: p.dest ? { siteId: p.dest.id, districtId: p.dest.district_id } : null, blocked: p.blocked,
    rules: ['Costo merce, trasporto e totale dal server; se il trasporto non è quotabile la conferma è disabilitata.', 'Alla conferma: merce, liquidità e spazio di destinazione riservati atomicamente; spedizione automatica senza conferma del venditore.', MARKET_BLOCKS.quoteTtl.message] };
}
/** Accettazione (OE-076, API): contratto, riserve atomiche di merce, liquidità e spazio; partenza programmata subito. */
export async function acceptListing(pool: pg.Pool, i: { worldId: string; buyerId: string; userId: string; request: PurchaseRequest; idempotencyKey: string; now: Date; expectedTotalEur?: string }) {
  return withTx(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`mkt-buy:${i.buyerId}:${i.idempotencyKey}`]);
    const prev = await maybeOne<{ id: string; listing_id: string; quantity: string }>(tx, 'SELECT id, listing_id, quantity::text FROM mkt_contracts WHERE buyer_company_id = $1 AND idempotency_key = $2', [i.buyerId, i.idempotencyKey]);
    if (prev) { if (prev.listing_id !== i.request.listingId || Number(prev.quantity) !== i.request.quantity) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro acquisto'); return { created: false, contractId: prev.id }; }
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.buyerId);
    const p = await purchasePlan(tx, w, i.buyerId, i.request, i.now, true);
    if (p.blocked.length || !p.goods || !p.total || !p.freight.ok || !p.dest) throw blockedError(p.blocked[0]?.reason ?? 'VALIDATION', p.blocked.map((x) => x.message).join('; '));
    if (i.expectedTotalEur && i.expectedTotalEur !== money(p.total)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato (prezzo, disponibilità o trasporto): ricalcolato, conferma di nuovo');
    const qty = D(i.request.quantity);
    const c = await one<{ id: string }>(tx, `INSERT INTO mkt_contracts(world_id, listing_id, seller_company_id, buyer_company_id, seller_lot_id, dest_site_id, quantity, unit_price_eur, goods_eur, freight_eur, fee_eur, total_eur, freight, snapshot, container_id, container_terms, accepted_at, balance_version, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
      [i.worldId, p.m.id, p.m.company_id, i.buyerId, p.l.id, p.dest.id, qty.toString(), p.m.unit_price_eur, money(p.goods.goodsEur), money(p.freight.eur), money(p.goods.feeEur), money(p.total),
        JSON.stringify({ minutes: p.freight.minutes, basis: p.freight.basis, palletEq: p.palletEq }), JSON.stringify({ kind: p.kind, lot: describe(w, p.l), q: p.n.q, cls: p.n.cls, step: p.m.step_qty, listingVersion: p.m.version, places: p.places }),
        p.kind === 'bulk_container' ? p.l.container_id : null, p.m.container_terms, i.now, w.reg.version, i.idempotencyKey]);
    // merce: dalla riserva dell'inserzione alla riserva del contratto (nessuna doppia vendita)
    const left = D(p.m.remaining_qty).minus(qty);
    const lr = await one<{ id: string }>(tx, `SELECT id FROM inventory_reservations WHERE lot_id = $1 AND source_type = 'p2p_listing' AND source_id = $2 AND state = 'active' FOR UPDATE`, [p.l.id, p.m.id]);
    await tx.query(left.gt(0) ? 'UPDATE inventory_reservations SET quantity = $2 WHERE id = $1' : `UPDATE inventory_reservations SET state = 'released' WHERE id = $1`, left.gt(0) ? [lr.id, left.toString()] : [lr.id]);
    await reserveLot(tx, { worldId: i.worldId, companyId: p.m.company_id, lotId: p.l.id, sourceType: 'mkt_contract', sourceId: c.id, quantity: qty.toString() });
    await tx.query(`UPDATE mkt_listings SET remaining_qty = $2, status = CASE WHEN $2::numeric = 0 THEN 'sold_out' ELSE status END, updated_at = $3, version = version + 1 WHERE id = $1`, [p.m.id, left.toString(), i.now]);
    // liquidità e spazio dell'acquirente
    await coverWithRevolving(tx, { companyId: i.buyerId, use: p.m.goods_kind === 'packaging' ? 'packaging' : 'olive_oil_purchase', amountEur: D(p.total), ref: `mkt:${c.id}`, at: i.now }); // fido: solo usi ammessi, per la sola parte scoperta
    await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.buyerId, sourceType: 'mkt_contract', sourceId: c.id, amount: p.total });
    if (p.places > 0) await reserveWarehousePlaces(tx, { worldId: i.worldId, companyId: i.buyerId, siteId: p.dest.id, refType: 'mkt_contract', refId: c.id, places: p.places, at: i.now });
    await scheduleEvent(tx, { worldId: i.worldId, type: 'MKT_CONTRACT_DEPART', ...eventSpec('MKT_CONTRACT_DEPART'), executeAt: i.now, payload: { contractId: c.id }, idempotencyKey: `mkt-depart:${c.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.buyerId, type: 'P2P_CONTRACT_ACCEPTED', aggregateType: 'mkt_contract', aggregateId: c.id, payload: { listingId: p.m.id, quantity: i.request.quantity, totalEur: money(p.total) }, actor: i.userId });
    return { created: true, contractId: c.id, totalEur: money(p.total), goodsEur: money(p.goods.goodsEur), freightEur: money(p.freight.eur), remainingQty: left.toNumber() };
  });
}

// ------------------------------------------------------------------------------------------------ esecuzione
interface ContractRow { id: string; world_id: string; listing_id: string; seller_company_id: string; buyer_company_id: string; seller_lot_id: string; buyer_lot_id: string | null; dest_site_id: string; quantity: string; goods_eur: string; freight_eur: string; fee_eur: string; total_eur: string;
  freight: { minutes: number; basis: string }; snapshot: { kind: GoodsKind; places: number }; container_id: string | null; container_terms: string | null; status: string; departed_at: Date | null; arrive_at: Date | null }
const CCOLS = `id, world_id, listing_id, seller_company_id, buyer_company_id, seller_lot_id, buyer_lot_id, dest_site_id, quantity::text, goods_eur::text, freight_eur::text, fee_eur::text, total_eur::text, freight, snapshot, container_id, container_terms, status, departed_at, arrive_at`;
async function transitLocation(tx: Tx, worldId: string, companyId: string): Promise<string> {
  const x = await maybeOne<{ id: string }>(tx, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'transit' AND name = 'In viaggio'`, [companyId]);
  if (x) return x.id;
  return (await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit) VALUES ($1,$2,'transit','In viaggio',1000000000000,'none','unit') RETURNING id`, [worldId, companyId])).id;
}
/**
 * Partenza (evento, clock logico, idempotente): il venditore cede la merce riservata (costo del venduto) e incassa il prezzo
 * meno la commissione (ricavo alla partenza, Master §9/§13); l'acquirente paga merce e trasporto (capitalizzati nel costo
 * storico); la merce è in viaggio e non utilizzabile. Contenitore ceduto: passa all'acquirente; a rendere: resta del venditore.
 */
export async function departContract(tx: Tx, contractId: string, at: Date): Promise<boolean> {
  const c = await maybeOne<ContractRow>(tx, `SELECT ${CCOLS} FROM mkt_contracts WHERE id = $1 FOR UPDATE`, [contractId]);
  if (!c || c.status !== 'accepted') return false;
  const ev = `mkt-depart:${c.id}`; const kind = c.snapshot.kind;
  const src = (await srcLot(tx, c.seller_lot_id, true))!;
  // venditore: merce e (se ceduto) contenitore
  await lockOwnCash(tx, c.seller_company_id);
  const sold = await consumeReservedLot(tx, { companyId: c.seller_company_id, lotId: src.id, sourceType: 'mkt_contract', sourceId: c.id, quantity: c.quantity, eventId: ev, at });
  let cogs = D(sold.value);
  let containerLoc: string | null = null;
  if (kind === 'bulk_container' && c.container_id) {
    const ct = await one<{ id: string; location_id: string; home_location_id: string; format_id: string; uses: number; cycle: number }>(tx, 'SELECT id, location_id, coalesce(home_location_id, location_id) AS home_location_id, format_id, uses, cycle FROM pkg_containers WHERE id = $1 FOR UPDATE', [c.container_id]);
    const f = packFormat((await loadWorldV3522(tx, c.world_id)).reg, ct.format_id)!;
    const loc = await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit) VALUES ($1,$2,'container',$3,$4,'none',$5) RETURNING id`,
      [c.world_id, c.buyer_company_id, `${ct.format_id} acquistato ${c.id.slice(0, 8)}`, f.netto, f.famiglia === 'olio' ? 'l' : 'kg']);
    containerLoc = loc.id;
    if (c.container_terms === 'ceded') {
      const cl = await maybeOne<{ id: string; book_value: string }>(tx, `SELECT id, book_value::text FROM inventory_lots WHERE location_id = $1 AND product_code = 'CONTAINER' AND status = 'available'`, [ct.home_location_id]);
      if (cl) {
        await reserveLot(tx, { worldId: c.world_id, companyId: c.seller_company_id, lotId: cl.id, sourceType: 'mkt_contract', sourceId: c.id, quantity: 1 });
        cogs = cogs.plus((await consumeReservedLot(tx, { companyId: c.seller_company_id, lotId: cl.id, sourceType: 'mkt_contract', sourceId: c.id, quantity: 1, eventId: ev, at })).value);
      }
      const bl = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, attributes) VALUES ($1,$2,$3,'CONTAINER',$4,'unit',1,0,100,$5,0,$5,$6) RETURNING id`,
        [c.world_id, c.buyer_company_id, loc.id, ct.format_id, at, JSON.stringify({ containerId: ct.id, acquiredWith: c.id })]);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',1,0,100,$5)`, [c.world_id, c.buyer_company_id, ev, bl.id, at]);
      await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'ceded',$4)`, [ct.id, c.seller_company_id, at, JSON.stringify({ contractId: c.id, to: c.buyer_company_id })]);
      await tx.query(`UPDATE pkg_containers SET company_id = $2, site_id = $3, location_id = $4, home_location_id = $4, status = 'in_transit', purchase_eur = 0, book_value = 0, pending_cleaning_eur = 0, version = version + 1 WHERE id = $1`, [ct.id, c.buyer_company_id, c.dest_site_id, loc.id]);
      await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'purchased',$4)`, [ct.id, c.buyer_company_id, at, JSON.stringify({ contractId: c.id, from: c.seller_company_id, costInGoods: true })]);
    } else {
      // a rendere: proprietà invariata; il contenitore viaggia in custodia dell'acquirente
      await tx.query(`UPDATE pkg_containers SET location_id = $2, status = 'at_counterparty', version = version + 1 WHERE id = $1`, [ct.id, loc.id]);
      await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'dispatched',$4)`, [ct.id, c.seller_company_id, at, JSON.stringify({ contractId: c.id, to: c.buyer_company_id, terms: 'returnable' })]);
    }
  }
  const goods = D(c.goods_eur); const fee = D(c.fee_eur);
  await postEntry(tx, { companyId: c.seller_company_id, eventId: ev, postingKey: 'sale', effectiveAt: at, description: `Vendita P2P (contratto ${c.id.slice(0, 8)})`,
    lines: [{ accountCode: ACCOUNT.CASH, debit: money(goods.minus(fee)) }, ...(fee.gt(0) ? [{ accountCode: FEE_EXPENSE, debit: money(fee) }] : []), { accountCode: REVENUE[kind], credit: money(goods) }] });
  await repayFromCollection(tx, { companyId: c.seller_company_id, collectedEur: goods.minus(fee), ref: `p2p:${c.id}`, at }); // MIG-DISC-31: incasso della vendita P2P
  const cogsC = cogs.toDecimalPlaces(2);
  if (cogsC.gt(0)) await postEntry(tx, { companyId: c.seller_company_id, eventId: ev, postingKey: 'cogs', effectiveAt: at, description: 'Costo del venduto P2P', lines: [{ accountCode: COGS, debit: money(cogsC) }, { accountCode: INVENTORY_ACCOUNT, credit: money(cogsC) }] });
  // acquirente: pagamento di merce e trasporto, lotto in viaggio
  await lockOwnCash(tx, c.buyer_company_id);
  await consumeCashReservation(tx, c.buyer_company_id, 'mkt_contract', c.id, c.total_eur);
  await postEntry(tx, { companyId: c.buyer_company_id, eventId: ev, postingKey: 'purchase', effectiveAt: at, description: `Acquisto P2P: merce e trasporto capitalizzati (contratto ${c.id.slice(0, 8)})`,
    lines: [{ accountCode: INVENTORY_ACCOUNT, debit: c.total_eur }, { accountCode: ACCOUNT.CASH, credit: c.total_eur }] });
  const loc = containerLoc ?? await transitLocation(tx, c.world_id, c.buyer_company_id);
  const attrs = { ...src.attributes, p2pContractId: c.id, purchasedFrom: c.seller_company_id, freightEur: c.freight_eur, status: 'in_transit' };
  const bl = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes, origin_region_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [c.world_id, c.buyer_company_id, loc, src.product_code, src.category_code, src.unit, c.quantity, c.total_eur, src.quality_score, src.last_quality_at, src.decay_per_hour, src.produced_at, src.expires_at, src.cultivar_code, src.harvest_season, JSON.stringify(attrs),src.origin_region_id]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'trade_in',$5,$6,$7,$8)`,
    [c.world_id, c.buyer_company_id, ev, bl.id, c.quantity, c.total_eur, Math.max(0, Math.min(100, Number(src.quality_score))).toFixed(4), at]);
  await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [src.id, bl.id, c.quantity, src.unit]);
  const arrive = new Date(at.getTime() + Math.ceil(c.freight.minutes * MIN_MS));
  await tx.query(`UPDATE mkt_contracts SET status = 'in_transit', departed_at = $2, arrive_at = $3, buyer_lot_id = $4 WHERE id = $1`, [c.id, at, arrive, bl.id]);
  await scheduleEvent(tx, { worldId: c.world_id, type: 'CONTRACT_DELIVERY', ...eventSpec('CONTRACT_DELIVERY'), executeAt: arrive, payload: { contractId: c.id }, idempotencyKey: `mkt-deliver:${c.id}` });
  await writeOutbox(tx, { worldId: c.world_id, companyId: c.seller_company_id, type: 'P2P_CONTRACT_DEPARTED', aggregateType: 'mkt_contract', aggregateId: c.id, payload: { goodsEur: c.goods_eur }, actor: 'engine:3.5.22' });
  return true;
}
/** Consegna (evento, idempotente): stock fisico nella destinazione; fresco in coda; contenitore a rendere → obbligo di reso. */
export async function deliverContract(tx: Tx, contractId: string, at: Date): Promise<boolean> {
  const c = await maybeOne<ContractRow>(tx, `SELECT ${CCOLS} FROM mkt_contracts WHERE id = $1 FOR UPDATE`, [contractId]);
  if (!c || c.status !== 'in_transit' || !c.buyer_lot_id) return false;
  const w = await loadWorldV3522(tx, c.world_id); const ev = `mkt-deliver:${c.id}`; const kind = c.snapshot.kind;
  const lot = await one<{ id: string; quantity: string; book_value: string; quality_score: string; attributes: Record<string, unknown> }>(tx, 'SELECT id, quantity::text, book_value::text, quality_score::text, attributes FROM inventory_lots WHERE id = $1 FOR UPDATE', [c.buyer_lot_id]);
  const move = async (to: string) => {
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'transfer_out',$5,$6,$7,$8), ($1,$2,$3,$4,'transfer_in',$9,$10,$7,$8)`,
      [c.world_id, c.buyer_company_id, ev, lot.id, D(lot.quantity).neg().toString(), D(lot.book_value).neg().toString(), Math.max(0, Math.min(100, Number(lot.quality_score))).toFixed(4), at, lot.quantity, lot.book_value]);
    await tx.query('UPDATE inventory_lots SET location_id = $2, attributes = attributes || $3::jsonb WHERE id = $1', [lot.id, to, JSON.stringify({ status: 'delivered', deliveredAt: at.toISOString() })]);
  };
  const site = await one<{ id: string; world_id: string; company_id: string; district_id: string; tenure: string; status: string; production_level: number; intake_policy: 'table' | 'oil' | 'both'; oil_filter: boolean }>(tx,
    'SELECT id, world_id, company_id, district_id, tenure, status, production_level, intake_policy, oil_filter FROM ind_sites WHERE id = $1', [c.dest_site_id]);
  if (kind === 'fresh') {
    const loc = await one<{ id: string }>(tx, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'intake_queue' AND name = $2`, [c.buyer_company_id, `Coda ${site.id}`]);
    await move(loc.id);
    await enqueueFreshLot(tx, w, site, lot.id, at);
  } else if (kind === 'bulk_container' && c.container_id) {
    const ct = await one<{ location_id: string; company_id: string; site_id: string }>(tx, 'SELECT location_id, company_id, site_id FROM pkg_containers WHERE id = $1 FOR UPDATE', [c.container_id]);
    await tx.query('UPDATE storage_locations SET site_ref = $2 WHERE id = $1', [ct.location_id, c.dest_site_id]);
    await tx.query('UPDATE inventory_lots SET attributes = attributes || $2::jsonb WHERE id = $1', [lot.id, JSON.stringify({ status: 'delivered', deliveredAt: at.toISOString(), containerId: c.container_id })]);
    if (c.container_terms === 'ceded') {
      await tx.query(`UPDATE pkg_containers SET status = 'full', version = version + 1 WHERE id = $1`, [c.container_id]);
    } else {
      await tx.query(`INSERT INTO pkg_container_returns(world_id, company_id, container_id, origin_site_id, counterparty_kind, counterparty_ref, counterparty_district, freight_payer, status, source_ref, contract_id, created_at)
        VALUES ($1,$2,$3,$4,'company',$5,$6,'counterparty','awaiting_empty',$7,$8,$9) ON CONFLICT (company_id, source_ref) DO NOTHING`,
        [c.world_id, ct.company_id, c.container_id, ct.site_id, c.buyer_company_id, site.district_id, `mkt-contract:${c.id}`, c.id, at]);
    }
  } else {
    await move(await siteWarehouseLocation(tx, c.dest_site_id));
    if (c.snapshot.places > 0) await closeWarehouseReservation(tx, { siteId: c.dest_site_id, refType: 'mkt_contract', refId: c.id, state: 'consumed', at });
  }
  await tx.query(`UPDATE mkt_contracts SET status = 'delivered', delivered_at = $2 WHERE id = $1`, [c.id, at]);
  await writeOutbox(tx, { worldId: c.world_id, companyId: c.buyer_company_id, type: 'P2P_CONTRACT_DELIVERED', aggregateType: 'mkt_contract', aggregateId: c.id, payload: { lotId: lot.id }, actor: 'engine:3.5.22' });
  return true;
}
/** Contratti dell'azienda (acquisti e vendite) con stato, importi e tempi. */
export async function contractsView(q: Queryable, worldId: string, companyId: string) {
  const rows = await many<ContractRow & { accepted_at: Date; delivered_at: Date | null; snapshot: { kind: GoodsKind; lot: { cultivar: string | null; product: string; formatLabel: string | null } } }>(q,
    `SELECT ${CCOLS}, accepted_at, delivered_at FROM mkt_contracts WHERE world_id = $1 AND (buyer_company_id = $2 OR seller_company_id = $2) ORDER BY accepted_at DESC LIMIT 100`, [worldId, companyId]);
  return { contracts: rows.map((c) => ({ id: c.id, role: c.buyer_company_id === companyId ? 'acquisto' : 'vendita', status: c.status, kind: c.snapshot.kind, product: c.snapshot.lot.product, cultivar: c.snapshot.lot.cultivar, format: c.snapshot.lot.formatLabel,
    quantity: Number(c.quantity), goodsEur: c.goods_eur, freightEur: c.freight_eur, feeEur: c.fee_eur, totalEur: c.total_eur, containerTerms: c.container_terms, acceptedAt: c.accepted_at.toISOString(), departedAt: c.departed_at?.toISOString() ?? null,
    arriveAt: c.arrive_at?.toISOString() ?? null, deliveredAt: c.delivered_at?.toISOString() ?? null })) };
}

// ------------------------------------------------------------------------------------------------ OE-005 e OE-024
/** OE-005: categorie del mercato con stato reale; materiali dai fornitori NPC già operativi; ancore di riferimento del registro. */
export async function marketOverview(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const pos = seasonPosition(w.clock, w.epoch, now);
  const open = await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM mkt_listings WHERE world_id = $1 AND status = 'active' AND company_id <> $2`, [worldId, companyId]);
  const mono = w.reg.param<string[]>('oil.mono_cultivars');
  const profile = w.reg.param<Record<string, { seed_bulk_Q90_eur_L?: number }>>('oil.profile');
  return {
    seasonNo: pos.season,
    npc: [
      { category: 'fresco', label: 'Olive fresche', status: 'locked', blocked: MARKET_BLOCKS.npcSeed, note: 'Solo in campagna e nel distretto (Master §9).' },
      { category: 'semilavorati', label: 'Semilavorati in fusti e IBC', status: 'locked', blocked: MARKET_BLOCKS.npcSeed, note: 'Acquistabili anche fuori campagna quando l’offerta finita sarà calibrata.' },
      { category: 'finiti', label: 'Prodotti finiti', status: 'locked', blocked: MARKET_BLOCKS.npcSeed, note: null },
      { category: 'materiali_agricoli', label: 'Materiali agricoli', status: 'available', href: '/uliveti/mezzi', note: 'Fornitori NPC per fascia prezzo/tempo; credito e minimi pending (DEC-061): liquidità propria.' },
      { category: 'packaging', label: 'Packaging, fusti e IBC', status: 'available', href: '/magazzino', note: 'Acquisto dal magazzino della sede (OE-068).' },
    ],
    p2p: { openListings: Number(open.n), href: '/mercato/p2p' },
    auctions: { href: '/mercato/aste' },
    references: mono.filter((c) => profile[c]?.seed_bulk_Q90_eur_L !== undefined).map((c) => ({ cultivar: c, bulkOilQ90EurL: profile[c]!.seed_bulk_Q90_eur_L! })),
    freight: { blocked: { reason: 'PARAMETER_PENDING', key: 'logistics.distance_matrix_km', message: 'Preventivi di trasporto non disponibili senza matrice delle distanze (P0-09); quotabile solo il fresco nello stesso distretto' } },
    notes: ['Ancore di riferimento del registro (olio sfuso Q90 €/L): non sono offerte né prezzi garantiti.', 'Nessuna disponibilità infinita: le offerte NPC compaiono solo con il seed approvato.'],
  };
}

// ------------------------------------------------------------------------------------------------ OE-075: lotti vendibili
/** Lotti dell'azienda con un'unità vendibile P2P e quantità libera (attributi effettivi dal lotto). */
export async function sellableLotsView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const rows = await many<SrcLot>(q, `SELECT ${SRC} ${SRC_FROM} WHERE l.company_id = $1 AND l.world_id = $2 AND l.status = 'available' AND l.quantity > l.reserved_quantity
      AND NOT EXISTS (SELECT 1 FROM mkt_listings m WHERE m.lot_id = l.id AND m.status = 'active') ORDER BY l.product_code, l.produced_at`, [companyId, worldId]);
  const out = [];
  for (const l of rows) {
    const u = p2pSellableUnit(w.reg, { product: l.product_code, locationType: l.loc_type, quantity: l.quantity, unit: l.unit, attributes: l.attributes });
    if ('blocked' in u) continue;
    const nowQ = lotNow(w, l, now);
    if (nowQ.blocked.length) continue;
    if (u.kind === 'bulk_container' && (!l.container_id || l.container_status !== 'full')) continue;
    const maxQty=Math.min(u.maxQty.toNumber(),D(l.quantity).minus(l.reserved_quantity).div(u.step).floor().times(u.step).toNumber());
    if(maxQty<=0)continue;
    out.push({ id: l.id, ...describe(w, l), free: Number(l.quantity) - Number(l.reserved_quantity), q: nowQ.q, cls: nowQ.cls, unitKind: u.kind, step: u.step.toNumber(), maxQty, unitLabel: u.unitLabel, stepLabel: u.stepLabel, bookValueEur: l.book_value });
  }
  return { lots: out };
}
