import { drumPoolKey, drumSitePoolKey, planWholeDrums, type DrumPick } from './drum-pool';
import { drumReferences, drumProduct } from './industrial-b2b';
import { commercialV11C } from './commercial-policy';
import { lockNpcLiquidationCompany } from './npc-liquidation';
import { DomainError } from '@olive/shared';
import { randomUUID } from 'node:crypto';
import { runIdempotent, requestHash } from '../idempotency';
import { coverWithRevolving, revolvingDrawable } from './revolving';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  ACCOUNT, ageOil, containerCleaningEur, containerUseCharge, eventSpec, palletEquivalents, finishedPlaces, fifoCost, isContainerFormat, nextEmptyReturnAt, oilQuality, packFormat, packReference, packagedOilMode, pkgOrderQuote, pkgPlaces,
  pkgPlacesDelta, recipePath, seasonPosition, tableExpiry, tableQualityNow, transferProcessCost, warehouseNeed, type OilAnalysis,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { DIRECT_COST_ACCOUNT, INVENTORY_ACCOUNT, materialStock } from './agri-assets';
import { blockedError, siteFor } from './industry';
import { closeWarehouseReservation, reserveWarehousePlaces, warehouseState } from './industry-lifecycle';
import { consumeCashReservation, consumeReservedLot, reserveCashV3522, reserveLot } from './reservations';
import { decayedQuality } from './agri-planning';
import { inventoryOutflowCents } from './agri-ops';
import { freightQuote } from './freight';
import { invoiceSupplierCredit, paymentDto, reserveSupplierCredit, SUPPLIER_PAYABLE, supplierPaymentPlan } from './supplier-credit';
import type pg from 'pg';

/**
 * M05 — magazzino unico per sede (OE-004), acquisto packaging (OE-068), scadenze e scarto (OE-071), merce in transito
 * (OE-079), fusti e IBC individuali con ciclo pieno → vuoto sporco → in pulizia → disponibile (OE-080, P0-19) e reso
 * automatico dei vuoti il giovedì alle 20:00 UTC (P0-20), Balance 3.5.22.5. Resta bloccato ciò che richiede la matrice
 * delle distanze (P0-09): spedizioni, trasferimenti tra sedi, resi con trasporto a carico del proprietario.
 */
const H_MS = 3_600_000;
const money = (v: Decimal) => toMoneyString(v);
const PKG_PRODUCT = 'PACKAGING'; const CONTAINER_PRODUCT = 'CONTAINER';
const PKG_RES = 'pkg_order';
export const P0_BLOCKS = {
  shipping: { reason: 'PARAMETER_PENDING', key: 'logistics.distance_matrix_km', message: 'Spedizioni e trasferimenti tra sedi: matrice delle distanze non approvata (P0-09)' },
  returnFreight: { reason: 'PARAMETER_PENDING', key: 'logistics.distance_matrix_km', message: 'Reso con trasporto a carico del proprietario: tratta senza matrice delle distanze (P0-09)' },
} as const;

// ------------------------------------------------------------------------------------------------ ubicazioni e occupazione
export async function siteWarehouseLocation(tx: Tx, siteId: string): Promise<string> {
  await tx.query(`INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, site_ref)
    SELECT world_id, company_id, 'site_warehouse', 'Magazzino ' || id, 1000000000000, 'none', 'unit', id FROM ind_sites WHERE id = $1 ON CONFLICT DO NOTHING`, [siteId]);
  return (await one<{ id: string }>(tx, `SELECT id FROM storage_locations WHERE site_ref = $1 AND type = 'site_warehouse'`, [siteId])).id;
}
async function pkgStock(q: Queryable, siteId: string) {
  return many<{ id: string; sku: string; quantity: string; reserved_quantity: string; book_value: string; produced_at: Date }>(q,
    `SELECT l.id, l.category_code AS sku, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.produced_at FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id
      WHERE s.site_ref = $1 AND s.type = 'site_warehouse' AND l.product_code = $2 AND l.status = 'available' ORDER BY l.produced_at, l.id`, [siteId, PKG_PRODUCT]);
}
const sumBy = <T>(rows: T[], key: (r: T) => string, val: (r: T) => number) => rows.reduce((m, r) => m.set(key(r), (m.get(key(r)) ?? 0) + val(r)), new Map<string, number>());
// Bottiglie e latte conservano la posizione anche dopo il riempimento.
// I pallet di spedizione restano calcolati separatamente.
export function isOilPack(sku: string) { return ['PK05','PK06','PK07'].includes(sku); }

export async function storedOilPacks(q: Queryable, siteId: string, sku: string) {
  if (!isOilPack(sku)) return 0;
  const row = await one<{ units: string }>(q, `SELECT coalesce(sum(l.quantity / greatest((l.attributes->>'netPerUnit')::numeric, 0.000001)),0)::text AS units
    FROM inventory_lots l JOIN storage_locations s ON s.id=l.location_id
    WHERE s.site_ref=$1 AND s.type='site_warehouse' AND l.status='available'
      AND l.product_code='OIL' AND l.attributes->>'formatId'=$2`, [siteId, sku]);
  return Number(row.units);
}
export async function warehouseOccupiedPlaces(q: Queryable, w: WorldV3522, siteId: string): Promise<number> {
  const stock = sumBy(await pkgStock(q, siteId), (r) => r.sku, (r) => Number(r.quantity));
  let n = 0;
  const fin = await many<{ format_id: string; units: string }>(q, `SELECT l.attributes->>'formatId' AS format_id, (l.quantity / greatest((l.attributes->>'netPerUnit')::numeric, 0.000001))::text AS units
    FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE s.site_ref = $1 AND s.type = 'site_warehouse' AND l.product_code <> $2 AND l.status = 'available'`, [siteId, PKG_PRODUCT]);
  for (const f of fin) if (f.format_id) {
    if (isOilPack(f.format_id)) stock.set(f.format_id, (stock.get(f.format_id) ?? 0) + Number(f.units));
    else n += finishedPlaces(w.reg, f.format_id, Number(f.units));
  }
  for (const [sku, units] of stock) n += pkgPlaces(w.reg, sku, units);
  return n;
}

// ------------------------------------------------------------------------------------------------ OE-068 acquisto packaging
export interface PkgOrderRequest { siteId: string; sku: string; units: number; supplierTier: string; useSupplierCredit?: boolean }
async function orderPlan(q: Queryable, w: WorldV3522, companyId: string, r: PkgOrderRequest, lock: boolean) {
  const s = await siteFor(q, w.id, companyId, r.siteId, lock);
  const quote = pkgOrderQuote(w.reg, r.sku, r.units, r.supplierTier);
  const blocked: Array<{ reason: string; message: string }> = [];
  if (s.status !== 'active') blocked.push({ reason: 'SITE', message: 'Sede non attiva' });
  if ('blocked' in quote) return { s, quote: null, places: 0, space: null, blocked: [...blocked, { reason: 'VALIDATION', message: quote.blocked }] };
  const present = sumBy(await pkgStock(q, s.id), (x) => x.sku, (x) => Number(x.quantity)).get(r.sku) ?? 0;
  const incoming = Number((await one<{ u: string }>(q, `SELECT coalesce(sum(units),0)::text AS u FROM pkg_orders WHERE site_id = $1 AND sku = $2 AND status = 'in_transit'`, [s.id, r.sku])).u);
  const places = quote.container ? 0 : pkgPlacesDelta(w.reg, r.sku, present + await storedOilPacks(q, s.id, r.sku), incoming, r.units);
  const space = await warehouseState(q, w, s.id);
  const need = warehouseNeed(space, places, 0);
  if (!need.fits) blocked.push({ reason: 'NO_WAREHOUSE_SPACE', message: `Spazio di magazzino insufficiente: servono ${places} posti pallet, liberi ${space.free} (deficit ${need.deficit})` });
  return { s, quote, places, space, blocked };
}
export async function pkgOrderPreview(q: Queryable, worldId: string, companyId: string, r: PkgOrderRequest) {
  const w = await loadWorldV3522(q, worldId);
  const p = await orderPlan(q, w, companyId, r, false);
  const cash = D((await one<{ a: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id = a.company_id AND x.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId])).a);
  const plan = p.quote ? await supplierPaymentPlan(q, w, companyId, p.quote.totalEur, r.useSupplierCredit !== false) : null;
  const budget = cash.plus(await revolvingDrawable(q,{companyId,use:'packaging',at:new Date()}));
  if (plan && budget.lt(plan.cashEur)) p.blocked.push({ reason: 'INSUFFICIENT_FUNDS', message: `Cassa e fido insufficienti per la parte in liquidità (${money(budget)} €)` });
  const f = packFormat(w.reg, r.sku);
  return {
    sku: r.sku, label: f ? `${f.id} ${f.formato}` : r.sku === 'carton' ? 'Cartoni' : r.sku, container: p.quote?.container ?? false,
    quote: p.quote ? { units: p.quote.units, unitBaseEur: p.quote.unitBaseEur, tierFactor: p.quote.tierFactor, discount: p.quote.discount, unitEur: p.quote.unitEur.toFixed(4), totalEur: money(p.quote.totalEur), deliveryRealH: p.quote.deliveryRealH } : null,
    places: p.places, warehouse: p.space, blocked: p.blocked, payment: plan ? paymentDto(plan) : null,
    notes: ['Sconto per SKU sulla quantità dell’ordine (nodi del registro), mai cumulato tra ordini; fusti e IBC senza sconto.', 'Prezzo della fascia fornitore come costo a destino; nessun costo di tratta inventato (P0-09).',
      'Minimi per SKU (`market.supplier_minimum_by_sku`) non definiti: nessun minimo applicato.', 'Pagamento: la parte in liquidità è prenotata all’ordine e pagata alla consegna; la parte a credito fornitori diventa debito alla consegna e si salda al giorno di saldo (OE-081).'],
  };
}
export async function orderPackaging(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; request: PkgOrderRequest; idempotencyKey: string; now: Date; expectedTotalEur?: string; expectedCreditEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; sku: string; units: number }>(tx, 'SELECT id, sku, units FROM pkg_orders WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.sku !== i.request.sku || prev.units !== i.request.units) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro ordine'); return { created: false, orderId: prev.id }; }
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const p = await orderPlan(tx, w, i.companyId, i.request, true);
    if (p.blocked.length || !p.quote) throw blockedError(p.blocked[0]?.reason ?? 'VALIDATION', p.blocked.map((b) => b.message).join('; '));
    if (i.expectedTotalEur && i.expectedTotalEur !== money(p.quote.totalEur)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const deliverAt = new Date(i.now.getTime() + p.quote.deliveryRealH * H_MS);
    const o = await one<{ id: string }>(tx, `INSERT INTO pkg_orders(world_id, company_id, site_id, sku, units, supplier_tier, total_eur, places, quote, ordered_at, deliver_at, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [i.worldId, i.companyId, p.s.id, i.request.sku, i.request.units, i.request.supplierTier, money(p.quote.totalEur), p.places, JSON.stringify({ ...p.quote, unitEur: p.quote.unitEur.toFixed(6), totalEur: money(p.quote.totalEur) }), i.now, deliverAt, i.idempotencyKey]);
    if (p.places > 0) await reserveWarehousePlaces(tx, { worldId: i.worldId, companyId: i.companyId, siteId: p.s.id, refType: PKG_RES, refId: o.id, places: p.places, at: i.now });
    const pay = await reserveSupplierCredit(tx, w, { companyId: i.companyId, sourceType: PKG_RES, sourceId: o.id, total: p.quote.totalEur, useCredit: i.request.useSupplierCredit !== false, expectedCreditEur: i.expectedCreditEur, at: i.now });
    if (pay.cashEur.gt(0)) await coverWithRevolving(tx, { companyId: i.companyId, use: 'packaging', amountEur: pay.cashEur, ref: `pkg:${o.id}`, at: i.now });
    if (pay.cashEur.gt(0)) await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: PKG_RES, sourceId: o.id, amount: pay.cashEur });
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'PKG_ORDER_DELIVERY', ...eventSpec('PKG_ORDER_DELIVERY'), executeAt: deliverAt, payload: { orderId: o.id }, idempotencyKey: `pkg-order:${o.id}` });
    return { created: true, orderId: o.id, totalEur: money(p.quote.totalEur), cashEur: money(pay.cashEur), creditEur: money(pay.creditEur), places: p.places, deliverAt: deliverAt.toISOString() };
  });
}
/** Consegna (evento, idempotente): pagamento, posti pallet da riservati a occupati, lotto di packaging o contenitori individuali. */
export async function deliverPackaging(tx: Tx, orderId: string, at: Date): Promise<boolean> {
  const o = await maybeOne<{ world_id: string; company_id: string; site_id: string; sku: string; units: number; total_eur: string; places: number; status: string; quote: { unitEur: string } }>(tx,
    'SELECT world_id, company_id, site_id, sku, units, total_eur::text, places, status, quote FROM pkg_orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (!o || o.status === 'delivered') return false;
  const w = await loadWorldV3522(tx, o.world_id);
  await lockOwnCash(tx, o.company_id);
  const credit = await invoiceSupplierCredit(tx, w, o.company_id, PKG_RES, orderId, at); const cashPart = D(o.total_eur).minus(credit);
  if (cashPart.gt(0)) await consumeCashReservation(tx, o.company_id, PKG_RES, orderId, money(cashPart));
  const ev = `pkg-order:${orderId}`;
  await postEntry(tx, { companyId: o.company_id, eventId: ev, postingKey: 'delivery', effectiveAt: at, description: `Consegna packaging ${o.sku} × ${o.units}`,
    lines: [{ accountCode: INVENTORY_ACCOUNT, debit: o.total_eur }, ...(cashPart.gt(0) ? [{ accountCode: ACCOUNT.CASH, credit: money(cashPart) }] : []), ...(credit.gt(0) ? [{ accountCode: SUPPLIER_PAYABLE, credit: money(credit) }] : [])] });
  let lotId: string | null = null;
  if (isContainerFormat(w.reg, o.sku)) {
    const f = packFormat(w.reg, o.sku)!; const unit = f.famiglia === 'olio' ? 'l' : 'kg';
    // valore per contenitore: costo unitario, ultimo contenitore assorbe l'arrotondamento al centesimo dell'ordine
    const each = D(o.total_eur).div(o.units).toDecimalPlaces(4); const last = D(o.total_eur).minus(each.times(o.units - 1));
    for (let k = 0; k < o.units; k++) {
      const v = k === o.units - 1 ? last : each;
      const loc = await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, site_ref) VALUES ($1,$2,'container',$3,$4,'none',$5,$6) RETURNING id`,
        [o.world_id, o.company_id, `${o.sku} ${orderId.slice(0, 8)}-${k + 1}`, f.netto, unit, o.site_id]);
      const c = await one<{ id: string }>(tx, `INSERT INTO pkg_containers(world_id, company_id, site_id, format_id, location_id, home_location_id, purchase_eur, book_value, order_id, acquired_at) VALUES ($1,$2,$3,$4,$5,$5,$6,$6,$7,$8) RETURNING id`,
        [o.world_id, o.company_id, o.site_id, o.sku, loc.id, v.toString(), orderId, at]);
      const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, attributes)
        VALUES ($1,$2,$3,$4,$5,'unit',1,$6,100,$7,0,$7,$8) RETURNING id`, [o.world_id, o.company_id, loc.id, CONTAINER_PRODUCT, o.sku, v.toString(), at, JSON.stringify({ containerId: c.id, orderId })]);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',1,$5,100,$6)`, [o.world_id, o.company_id, ev, lot.id, v.toString(), at]);
      await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, lot_id, detail) VALUES ($1,$2,$3,'purchased',$4,$5)`, [c.id, o.company_id, at, lot.id, JSON.stringify({ orderId, valueEur: v.toFixed(4) })]);
    }
  } else {
    const loc = await siteWarehouseLocation(tx, o.site_id);
    const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, attributes)
      VALUES ($1,$2,$3,$4,$5,'unit',$6,$7,100,$8,0,$8,$9) RETURNING id`, [o.world_id, o.company_id, loc, PKG_PRODUCT, o.sku, o.units, o.total_eur, at, JSON.stringify({ orderId })]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',$5,$6,100,$7)`, [o.world_id, o.company_id, ev, lot.id, o.units, o.total_eur, at]);
    lotId = lot.id;
  }
  if (o.places > 0) await closeWarehouseReservation(tx, { siteId: o.site_id, refType: PKG_RES, refId: orderId, state: 'consumed', at });
  await tx.query(`UPDATE pkg_orders SET status = 'delivered', lot_id = $2 WHERE id = $1`, [orderId, lotId]);
  await writeOutbox(tx, { worldId: o.world_id, companyId: o.company_id, type: 'PKG_ORDER_DELIVERED', aggregateType: 'pkg_order', aggregateId: orderId, payload: { sku: o.sku, units: o.units }, actor: 'engine:3.5.22' });
  return true;
}

// ------------------------------------------------------------------------------------------------ fusti e IBC: riempimento
export interface FillRequest { siteId: string; sourceLotId: string; formatId: 'PK04' | 'PK08'; count?: number }
const MAX_FILL_BATCH = 200;
function fillCount(r: FillRequest): number {
  const n = r.count ?? 1;
  if (!Number.isInteger(n) || n < 1 || n > MAX_FILL_BATCH) throw new DomainError('VALIDATION_ERROR', 'Indica da 1 a 200 contenitori');
  return n;
}
interface SrcLot { origin_region_id: string | null; id: string; location_id: string; product_code: string; category_code: string; unit: string; quantity: string; reserved_quantity: string; book_value: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string | null; harvest_season: number | null; attributes: Record<string, unknown>; status: string; loc_type: string; site_id: string | null }
async function fillPlan(q: Queryable, w: WorldV3522, companyId: string, r: FillRequest, now: Date, lock: boolean, pooled = false) {
  const s = await siteFor(q, w.id, companyId, r.siteId, lock);
  const f = packFormat(w.reg, r.formatId);
  const blocked: string[] = [];
  if (!f || f.unita_pallet !== 0) return { blocked: ['Solo fusti (PK04) e IBC (PK08)'], l: null, f: null, container: null, cost: D(0), qty: 0, s, useEur: D(0) };
  const l = await maybeOne<SrcLot>(q, `SELECT l.id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at, l.decay_per_hour::text, l.produced_at, l.expires_at,
      l.cultivar_code, l.harvest_season, l.origin_region_id, l.attributes, l.status::text AS status, st.type AS loc_type, coalesce(a.site_id, st.site_ref, (SELECT t.site_id FROM ind_silo_tanks t WHERE t.location_id = st.id)) AS site_id FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
     WHERE l.id = $1 AND l.company_id = $2 AND l.world_id = $3 ${lock ? 'FOR UPDATE OF l' : ''}`, [r.sourceLotId, companyId, w.id]);
  if (!l || l.status !== 'available') return { blocked: ['Lotto inesistente o non disponibile'], l: null, f, container: null, cost: D(0), qty: 0, s, useEur: D(0) };
  if (l.site_id !== s.id) blocked.push('Il lotto non è in un serbatoio di questa sede (trasferimenti tra sedi bloccati: P0-09)');
  const qty = f.netto;
  if (r.formatId === 'PK08' && !(l.product_code === 'OIL' && l.loc_type === 'inox_tank')) blocked.push('IBC: solo olio da serbatoio inox');
  if (r.formatId === 'PK04' && !(l.product_code === 'TABLE_OLIVES' && l.loc_type === 'mensa_silo')) blocked.push('Fusto: solo olive trattate da vasca');
  if (l.attributes.wip) blocked.push('Californiana: WIP non commerciabile né confezionabile prima della sterilizzazione');
  if (l.attributes.blocked) blocked.push('Lotto bloccato (sicurezza o autenticità)');
  if (l.loc_type==='mensa_silo' && await maybeOne(q,`SELECT 1 FROM ind_silo_tanks WHERE location_id=$1 AND status='maturing'`,[l.location_id])) blocked.push('Vasca in maturazione: travaso non disponibile');
  if (r.formatId === 'PK04' && (commercialV11C(w) ? !drumReferences(w).some(x => x.cultivar === l.cultivar_code && x.method === l.attributes.method && x.product === drumProduct(l.attributes.product)) : String(l.category_code).includes(':'))) blocked.push('Fusto ammesso soltanto per intere, schiacciate e denocciolate compatibili con il registro; le altre lavorazioni richiedono CF.');
  if (l.expires_at && now.getTime() >= l.expires_at.getTime()) blocked.push('Lotto scaduto: vendita e uso bloccati');
  if (!pooled && D(l.quantity).minus(l.reserved_quantity).lt(qty)) blocked.push(`Quantità libera insufficiente per un ${f.formato} intero (${qty} ${l.unit === 'l' ? 'L' : 'kg'}; niente contenitori parziali)`);
  // P0-19: si riempiono solo contenitori nuovi o puliti (disponibili per il riutilizzo), in ordine d'acquisto (FIFO)
  const container = await maybeOne<{ id: string; location_id: string; book_value: string; purchase_eur: string; pending_cleaning_eur: string; serial: string; status: string; cycle: number }>(q,
    `SELECT id, location_id, book_value::text, purchase_eur::text, pending_cleaning_eur::text, serial::text, status, cycle FROM pkg_containers WHERE site_id = $1 AND format_id = $2 AND company_id = $3
      AND ((status = 'empty' AND uses = 0) OR status = 'clean') AND NOT EXISTS (SELECT 1 FROM ind_jobs sj WHERE sj.company_id=pkg_containers.company_id AND sj.kind='secondary' AND sj.status IN ('queued','running') AND (sj.detail->'secondary'->'destinationContainers') ? pkg_containers.id::text) ORDER BY acquired_at, pkg_containers.serial LIMIT 1 ${lock ? 'FOR UPDATE SKIP LOCKED' : ''}`, [s.id, r.formatId, companyId]);
  if (!container) {
    const dirty = Number((await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM pkg_containers WHERE site_id = $1 AND format_id = $2 AND status IN ('dirty','cleaning')`, [s.id, r.formatId])).n);
    blocked.push(dirty > 0 ? `Nessun ${f.formato} disponibile: ${dirty} da pulire o in pulizia (un contenitore sporco non si riutilizza)` : `Nessun ${f.formato} vuoto in sede: acquistalo (OE-068)`);
  }
  const cost = transferProcessCost(w.reg, r.formatId === 'PK08' ? 'oil' : 'olives', qty);
  const useEur = container ? containerUseCharge(w.reg, { purchaseEur: container.purchase_eur, bookValueEur: container.book_value, pendingCleaningEur: container.pending_cleaning_eur }) : D(0);
  return { blocked, l, f, container, cost, qty, s, useEur };
}
export async function previewFill(q: Queryable, worldId: string, companyId: string, r: FillRequest, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const p = await fillPlan(q, w, companyId, r, now, false);
  const count = fillCount(r);
  const free = p.l ? D(p.l.quantity).minus(p.l.reserved_quantity) : D(0);
  const candidates = await many<{ purchase_eur: string; book_value: string; pending_cleaning_eur: string }>(q,
    `SELECT purchase_eur::text, book_value::text, pending_cleaning_eur::text FROM pkg_containers WHERE site_id = $1 AND format_id = $2 AND company_id = $3 AND ((status = 'empty' AND uses = 0) OR status = 'clean') AND NOT EXISTS (SELECT 1 FROM ind_jobs sj WHERE sj.company_id=pkg_containers.company_id AND sj.kind='secondary' AND sj.status IN ('queued','running') AND (sj.detail->'secondary'->'destinationContainers') ? pkg_containers.id::text) ORDER BY acquired_at, pkg_containers.serial LIMIT $4`, [r.siteId, r.formatId, companyId, MAX_FILL_BATCH]);
  const cash = D((await one<{ a: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id = a.company_id AND x.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId])).a);
  const budget = cash.plus(await revolvingDrawable(q,{companyId,use:'bulk_transfer',at:now}));
  const cashLimit = p.cost.gt(0) ? Math.max(0,budget.div(p.cost).floor().toNumber()) : MAX_FILL_BATCH;
  const maxCount = p.qty > 0 && p.blocked.length === 0 ? Math.max(0, Math.min(MAX_FILL_BATCH, candidates.length, cashLimit, Math.floor(free.div(p.qty).toNumber()))) : 0;
  if (count > maxCount) p.blocked.push(`Puoi riempire al massimo ${maxCount} contenitori interi con le scorte e la liquidità disponibili (limite 200 per operazione)`);
  const quantity = p.qty * count;
  const part = p.l && D(p.l.quantity).gt(0) ? D(p.l.book_value).times(quantity).div(p.l.quantity) : D(0);
  const useEur = candidates.slice(0, count).reduce((sum, c) => sum.plus(containerUseCharge(w.reg, { purchaseEur: c.purchase_eur, bookValueEur: c.book_value, pendingCleaningEur: c.pending_cleaning_eur })), D(0));
  const transferEur = p.cost.times(count);
  return { formatId: r.formatId, count, maxCount, quantity, freeQuantity: free.toNumber(), remainingQuantity: Math.max(0, free.minus(quantity).toNumber()), containerCapacity: p.qty, containerId: p.container?.id ?? null, containerSerial: p.container?.serial ?? null, blocked: p.blocked,
    containerStatus: p.container?.status ?? null,
    cost: { contentEur: money(part), containerEur: money(useEur), transferEur: money(transferEur), totalEur: money(part.plus(useEur).plus(transferEur)) },
    rules: ['Travaso diretto senza IM/CF, 0,01 € per kg o L una sola volta (P0-04).', `Contenitore intero, nuovo o pulito, in ordine d’acquisto (FIFO); nel lotto entra la quota d’uso (costo d’acquisto / ${w.reg.param<number>('packaging.container_reuse_reference_uses')} usi di riferimento) più l’eventuale pulizia del ciclo (P0-19).`,
      'Olio in IBC: conservazione drum_ibc dal riempimento. Qualità, istantanea e scadenza non si rinnovano.'] };
}
export async function fillContainer(pool: pg.Pool, i: { worldId: string; companyId: string; request: FillRequest; idempotencyKey: string; now: Date }) {
  return withTx(pool,async tx=>{const w=await loadWorldV3522(tx,i.worldId);const dispatch=commercialV11C(w);if(dispatch)await lockNpcLiquidationCompany(tx,w.id,i.companyId);const r=await fillContainerTx(tx,i);if(r.created&&i.request.formatId==='PK04'){const {consolidateMatureStockTx}=await import('./industry-pipeline');await consolidateMatureStockTx(tx,i.worldId,i.companyId,i.request.siteId,i.now);}if(dispatch&&r.created){const {onPackagedOutput}=await import('./commercial-s02');await onPackagedOutput(tx,w,i.companyId,i.now);}return r;});
}
export async function fillContainerTx(tx:Tx,i:{worldId:string;companyId:string;request:FillRequest;idempotencyKey:string;now:Date}, pooled?: Array<{l:SrcLot;quantity:string}>, loadedWorld?: WorldV3522) {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pkg-fill:${i.companyId}:${i.idempotencyKey}`]);
    const count = fillCount(i.request);
    const prev = await maybeOne<{ container_id: string; lot_id: string; detail: { sourceLotId?: string; batchCount?: number; siteId?: string; formatId?: string } }>(tx, `SELECT container_id, lot_id, detail FROM pkg_container_events WHERE company_id = $1 AND kind = 'filled' AND detail->>'key' = $2`, [i.companyId, i.idempotencyKey]);
    if (prev) {
      if (prev.detail.sourceLotId !== i.request.sourceLotId || (prev.detail.batchCount ?? 1) !== count || (prev.detail.siteId && prev.detail.siteId !== i.request.siteId) || (prev.detail.formatId && prev.detail.formatId !== i.request.formatId)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro travaso');
      return { created: false, containerId: prev.container_id, lotId: prev.lot_id, count };
    }
    const w = loadedWorld ?? await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const filled: Array<{ containerId: string; lotId: string }> = [];
    let total = D(0); let transfer = D(0);
    for (let index = 0; index < count; index++) {
    const p = await fillPlan(tx, w, i.companyId, i.request, i.now, true, !!pooled);
    if (p.blocked.length || !p.l || !p.container || !p.f) throw blockedError('FILL', p.blocked.join('; '));
    await coverWithRevolving(tx,{companyId:i.companyId,use:'bulk_transfer',amountEur:p.cost,ref:`fill:${p.container.id}:${i.idempotencyKey}`,at:i.now});
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(p.cost)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per il travaso');
    const ev = `pkg-fill:${p.container.id}:${i.idempotencyKey}`; const qty = String(p.qty);
    const fillRef = `${p.container.id}:${i.idempotencyKey}`;
    const picks = pooled ?? [{l:p.l,quantity:qty}];
    if(pooled && (count!==1 || i.request.formatId!=='PK04' || !picks.length || !picks.reduce((n,x)=>n.plus(x.quantity),D(0)).eq(qty)))throw blockedError('FILL','Piano di travaso non valido');
    let contentValue=D(0);
    for(const x of picks){
      if(pooled && (x.l.site_id!==i.request.siteId || drumSitePoolKey(x.l)!==drumSitePoolKey(p.l)))throw blockedError('FILL','Lotti non compatibili');
      await reserveLot(tx, {worldId:i.worldId,companyId:i.companyId,lotId:x.l.id,sourceType:'pkg_fill',sourceId:fillRef,quantity:x.quantity});
      const used=await consumeReservedLot(tx,{companyId:i.companyId,lotId:x.l.id,sourceType:'pkg_fill',sourceId:fillRef,quantity:x.quantity,eventId:ev,at:i.now});
      contentValue=contentValue.plus(used.value);
    }
    // A mixed drum inherits the earliest expiry and weighted quality at the time of filling.
    // The exponential retention law continues from this snapshot, without extending shelf life.
    const mixed=!!pooled && picks.length>1;
    const mixedQ=mixed?picks.reduce((n,x)=>n+Number(x.quantity)*tableQualityNow(w.reg,String(x.l.attributes.method),Number(x.l.attributes.qSnapshot??x.l.quality_score),Math.max(0,i.now.getTime()-new Date(String(x.l.attributes.treatedAt??x.l.last_quality_at.toISOString())).getTime())/H_MS),0)/p.qty:null;
    const expiry=mixed?picks.reduce<Date|null>((d,x)=>x.l.expires_at&&(!d||x.l.expires_at<d)?x.l.expires_at:d,null):p.l.expires_at;
    const producedAt=mixed?picks.reduce((d,x)=>x.l.produced_at<d?x.l.produced_at:d,p.l.produced_at):p.l.produced_at;
    const outScore=mixedQ===null?p.l.quality_score:mixedQ.toFixed(4);
    const material={...p.l.attributes};
    if(mixed){for(const k of ['campaignId','campaignComponents','componentCount','consolidated','secondaryJobId','wasteKg'])delete material[k];Object.assign(material,{qSnapshot:Number(outScore),treatedAt:i.now.toISOString(),mixedDrum:true,sourceTreatmentDates:picks.map(x=>x.l.attributes.treatedAt??x.l.last_quality_at.toISOString())});}
    const cLot = await containerLot(tx, p.container.id, i.now);
    if (p.cost.gt(0)) await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'process', effectiveAt: i.now, description: `Travaso diretto in ${p.f.formato} (capitalizzato)`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: money(p.cost) }, { accountCode: ACCOUNT.CASH, credit: money(p.cost) }] });
    // quota d'uso del contenitore (e pulizia del ciclo): trasferimento di valore dal lotto contenitore al contenuto, quantità invariata
    if (p.useEur.gt(0)) {
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'revalue',0,$5,100,$6)`, [i.worldId, i.companyId, ev, cLot, p.useEur.neg().toString(), i.now]);
      await tx.query('UPDATE inventory_lots SET book_value = book_value - $2 WHERE id = $1', [cLot, p.useEur.toString()]);
    }
    const value = contentValue.plus(p.useEur).plus(p.cost);
    const oilMode = p.l.product_code === 'OIL' && p.l.attributes.analysis ? { analysis: ageOil(w.reg, p.l.attributes.analysis as OilAnalysis, Math.max(0, i.now.getTime() - p.l.last_quality_at.getTime()) / H_MS, String(p.l.attributes.mode ?? 'inox_ordinary')), mode: packagedOilMode(p.f.id) } : null;
    const q = oilMode ? oilQuality(w.reg, oilMode.analysis, p.l.attributes.cls === 'vergine' ? 'vergine' : undefined) : null;
    const out = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes, origin_region_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`, [i.worldId, i.companyId, p.container.location_id, p.l.product_code, p.l.category_code, p.l.unit, qty, value.toDecimalPlaces(4).toString(), q ? q.q.toFixed(4) : outScore, q || mixed ? i.now : p.l.last_quality_at,
      p.l.decay_per_hour, producedAt, expiry, p.l.cultivar_code, p.l.harvest_season, JSON.stringify({ ...material, ...(oilMode ? { analysis: oilMode.analysis, mode: oilMode.mode, cls: q!.cls } : {}), containerId: p.container.id, formatId: p.f.id, packaged: 'direct_transfer', containerUseEur: p.useEur.toFixed(4) }), p.l.origin_region_id]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [i.worldId, i.companyId, ev, out.id, qty, value.toString(), Math.max(0, Math.min(100, Number(q ? q.q : outScore))).toFixed(4), i.now]);
    for(const x of picks)await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [x.l.id, out.id, x.quantity, p.l.unit]);
    await tx.query(`UPDATE pkg_containers SET status = 'full', uses = uses + 1, book_value = book_value - $2, pending_cleaning_eur = 0, version = version + 1 WHERE id = $1`, [p.container.id, p.useEur.toString()]);
    await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, lot_id, detail) VALUES ($1,$2,$3,'filled',$4,$5)`, [p.container.id, i.companyId, i.now, out.id, JSON.stringify({ ...(index === 0 ? { key: i.idempotencyKey } : {}), batchCount: count, batchIndex: index, siteId: i.request.siteId, formatId: i.request.formatId, sourceLotId: p.l.id, sources:picks.map(x=>({lotId:x.l.id,quantity:x.quantity})), quantity: qty, valueEur: value.toFixed(4), useEur: p.useEur.toFixed(4), cycle: p.container.cycle })]);
    filled.push({ containerId: p.container.id, lotId: out.id }); total = total.plus(value); transfer = transfer.plus(p.cost);
    }
    return { created: true, containerId: filled[0]!.containerId, lotId: filled[0]!.lotId, count, filled, totalEur: money(total), transferEur: money(transfer) };
}

/** Destination of a completed secondary job: fill only its newly produced lots, even across silos. */
export async function fillSecondaryOutputTx(tx:Tx,i:{worldId:string;companyId:string;siteId:string;now:Date;idempotencyKey:string;count:number;lotIds:string[]}){
  const w=await loadWorldV3522(tx,i.worldId);
  const lots=await many<SrcLot>(tx,`SELECT l.*,l.unit::text AS unit,l.quantity::text,l.reserved_quantity::text,l.book_value::text,l.quality_score::text,l.decay_per_hour::text,st.type AS loc_type,t.site_id FROM inventory_lots l JOIN ind_silo_tanks t ON t.location_id=l.location_id JOIN storage_locations st ON st.id=l.location_id WHERE l.id=ANY($1::uuid[]) AND l.world_id=$2 AND l.company_id=$3 AND t.site_id=$4 AND l.status='available' AND l.quantity>l.reserved_quantity ORDER BY l.expires_at NULLS LAST,l.produced_at,l.id FOR UPDATE OF l`,[i.lotIds,i.worldId,i.companyId,i.siteId]);
  const plans=planWholeDrums(lots.map(l=>({id:l.id,free:D(l.quantity).minus(l.reserved_quantity).toFixed(6)})),String(packFormat(w.reg,'PK04')!.netto),i.count);
  if(plans.length!==i.count)throw blockedError('FILL','Prodotto appena lavorato insufficiente per i fusti richiesti');
  const byId=new Map(lots.map(l=>[l.id,l]));
  for(const [index,sources] of plans.entries())await fillContainerTx(tx,{...i,request:{siteId:i.siteId,sourceLotId:sources[0]!.lotId,formatId:'PK04',count:1},idempotencyKey:`${i.idempotencyKey}:${index}`},sources.map(x=>({l:byId.get(x.lotId)!,quantity:x.quantity})),w);
}

type FillGroupQuote={count:number;quantity:number;rows:Array<{lotId:string;count:number;quantity:number;totalEur:string;transferEur:string;sources?:Array<DrumPick & {locationId:string;locationName:string}>}>;totalEur:string;transferEur:string;token:string};
class FillGroupRollback extends Error {constructor(readonly quote:FillGroupQuote){super('preview rollback');}}
/** Fill full drums from compatible olive residues across silos of one site; IBC remains single-source and same tank. */
export async function fillGroup(pool:pg.Pool,i:{worldId:string;companyId:string;userId:string;request:FillRequest;idempotencyKey:string;now:Date;preview:boolean;expectedToken?:string}) {
  const r=i.request;const wanted=r.count??MAX_FILL_BATCH;
  if(!Number.isInteger(wanted)||wanted<1||wanted>MAX_FILL_BATCH||(!i.preview&&(r.count===undefined||!i.expectedToken)))throw new DomainError('VALIDATION_ERROR','Indica quantità e preventivo validi');
  try{return await withTx(pool,async tx=>{
    const execute=async()=>{
      const w=await loadWorldV3522(tx,i.worldId);const dispatch=commercialV11C(w);if(dispatch)await lockNpcLiquidationCompany(tx,w.id,i.companyId);await lockOwnCash(tx,i.companyId);
      const anchorPlan=await fillPlan(tx,w,i.companyId,{...r,count:1},i.now,true,r.formatId==='PK04');const anchor=anchorPlan.l;
      if(!anchor||anchor.site_id!==r.siteId||!((r.formatId==='PK08'&&anchor.product_code==='OIL'&&anchor.loc_type==='inox_tank')||(r.formatId==='PK04'&&anchor.product_code==='TABLE_OLIVES'&&anchor.loc_type==='mensa_silo'))||anchor.attributes.wip||anchor.attributes.blocked||anchor.expires_at&&anchor.expires_at<=i.now)throw blockedError('FILL','Lotto iniziale non disponibile nella vasca selezionata');
      const signature=(l:Pick<SrcLot,'product_code'|'category_code'|'unit'|'cultivar_code'|'harvest_season'|'expires_at'|'attributes'>)=>requestHash([l.product_code,l.category_code,l.unit,l.cultivar_code,l.harvest_season,l.expires_at?.toISOString()??null,l.attributes.method??null,l.attributes.product??null,l.attributes.maturity??null,l.attributes.calibre??null,l.attributes.tech??null,l.attributes.cls??null,!!l.attributes.wip,!!l.attributes.blocked]);
      const src=r.formatId==='PK04'?[]:await many<Pick<SrcLot,'id'|'product_code'|'category_code'|'unit'|'cultivar_code'|'harvest_season'|'expires_at'|'attributes'>>(tx,`SELECT id,product_code,category_code,unit::text,cultivar_code,harvest_season,expires_at,attributes FROM inventory_lots WHERE world_id=$1 AND company_id=$2 AND location_id=$3 AND status='available' AND quantity>reserved_quantity ORDER BY CASE WHEN id=$4 THEN 0 ELSE 1 END,expires_at NULLS LAST,produced_at,id`,[i.worldId,i.companyId,anchor.location_id,anchor.id]);
      const rows:FillGroupQuote['rows']=[];const filled:Array<{containerId:string;lotId:string}>=[];let left=wanted,total=D(0),transfer=D(0),quantity=0;
      const prefix=`fill-group:${requestHash([i.userId,i.preview?randomUUID():i.idempotencyKey])}`;
      if(r.formatId==='PK04'){
        if(anchorPlan.blocked.length)throw blockedError('FILL',anchorPlan.blocked.join('; '));
        const pool=await many<SrcLot & {loc_name:string}>(tx,`SELECT l.*,l.unit::text AS unit,l.quantity::text,l.reserved_quantity::text,l.book_value::text,l.quality_score::text,l.decay_per_hour::text,st.type AS loc_type,st.name AS loc_name,t.site_id FROM inventory_lots l
          JOIN ind_silo_tanks t ON t.location_id=l.location_id
          JOIN storage_locations st ON st.id=l.location_id
          WHERE l.world_id=$1 AND l.company_id=$2 AND t.company_id=$2 AND t.site_id=$3 AND st.type='mensa_silo' AND t.status<>'maturing'
            AND l.product_code='TABLE_OLIVES' AND l.status='available' AND l.quantity>l.reserved_quantity
          ORDER BY l.expires_at NULLS LAST,l.produced_at,l.id FOR UPDATE OF l,t`,[i.worldId,i.companyId,r.siteId]);
        const compatible=pool.filter(l=>drumSitePoolKey(l)===drumSitePoolKey(anchor)&&!l.attributes.blocked&&!l.attributes.wip&&(!l.expires_at||l.expires_at>i.now));
        const byId=new Map(compatible.map(l=>[l.id,l]));
        const containers=await one<{n:string}>(tx,`SELECT count(*)::text AS n FROM pkg_containers WHERE site_id=$1 AND company_id=$2 AND format_id='PK04' AND ((status='empty' AND uses=0) OR status='clean') AND NOT EXISTS (SELECT 1 FROM ind_jobs sj WHERE sj.company_id=pkg_containers.company_id AND sj.kind='secondary' AND sj.status IN ('queued','running') AND (sj.detail->'secondary'->'destinationContainers') ? pkg_containers.id::text)`,[r.siteId,i.companyId]);
        const cash=(await lockOwnCash(tx,i.companyId)).plus(await revolvingDrawable(tx,{companyId:i.companyId,use:'bulk_transfer',at:i.now}));
        const limit=Math.min(wanted,Number(containers.n),anchorPlan.cost.gt(0)?Math.max(0,cash.div(anchorPlan.cost).floor().toNumber()):wanted);
        const plans=planWholeDrums(compatible.map(l=>({id:l.id,free:D(l.quantity).minus(l.reserved_quantity).toFixed(6)})),String(anchorPlan.qty),limit);
        for(const sources of plans){
          const first=sources[0]!;
          const result=await fillContainerTx(tx,{...i,request:{...r,sourceLotId:first.lotId,count:1},idempotencyKey:`${prefix}:${rows.length}`},sources.map(x=>({l:byId.get(x.lotId)!,quantity:x.quantity})),w);
          if(!result.filled||result.filled.length!==1||result.totalEur===undefined||result.transferEur===undefined)throw new DomainError('RESOURCE_BUSY','Travaso non completato');
          filled.push(...result.filled);rows.push({lotId:first.lotId,count:1,quantity:anchorPlan.qty,totalEur:result.totalEur,transferEur:result.transferEur,sources:sources.map(x=>({...x,locationId:byId.get(x.lotId)!.location_id,locationName:byId.get(x.lotId)!.loc_name}))});
          left--;quantity+=anchorPlan.qty;total=total.plus(result.totalEur);transfer=transfer.plus(result.transferEur);
        }
      } else for(const l of src){if(left===0)break;if(signature(l)!==signature(anchor)||((l.attributes.blend||anchor.attributes.blend)&&l.id!==anchor.id))continue;
        const request={siteId:r.siteId,sourceLotId:l.id,formatId:r.formatId,count:1};const pv=await previewFill(tx,i.worldId,i.companyId,request,i.now);
        const count=Math.min(left,pv.maxCount);if(count<1)continue;
        const result=await fillContainerTx(tx,{...i,request:{...request,count},idempotencyKey:`${prefix}:${rows.length}`});
        if(!result.filled||result.filled.length!==count||result.totalEur===undefined||result.transferEur===undefined)throw new DomainError('RESOURCE_BUSY','Travaso di gruppo non completato');
        filled.push(...result.filled);rows.push({lotId:l.id,count,quantity:pv.containerCapacity*count,totalEur:result.totalEur,transferEur:result.transferEur});
        left-=count;quantity+=pv.containerCapacity*count;total=total.plus(result.totalEur);transfer=transfer.plus(result.transferEur);
      }
      const count=wanted-left;const quote:FillGroupQuote={count,quantity,rows,totalEur:money(total),transferEur:money(transfer),token:requestHash([r.siteId,r.sourceLotId,r.formatId,rows])};
      if(r.count!==undefined&&left!==0)throw blockedError('FILL',`Disponibili solo ${count} contenitori interi: ricalcola MAX`);
      if(i.preview)throw new FillGroupRollback(quote);
      if(count===0||quote.token!==i.expectedToken)throw new DomainError('QUOTE_EXPIRED','Preventivo di gruppo cambiato: ricalcola');
      if(r.formatId==='PK04'&&count>0){const {consolidateMatureStockTx}=await import('./industry-pipeline');await consolidateMatureStockTx(tx,i.worldId,i.companyId,r.siteId,i.now);}
      if(dispatch){const {onPackagedOutput}=await import('./commercial-s02');await onPackagedOutput(tx,w,i.companyId,i.now);}
      return {statusCode:201,body:{created:true,quote,filled}};
    };
    if(i.preview)return (await execute()).body;
    const result=await runIdempotent(tx,{actorId:i.userId,command:`fill-group:${i.companyId}`,key:i.idempotencyKey,body:{request:r,expectedToken:i.expectedToken}},execute);return {...result.body,created:!result.replayed};
  });}catch(e){if(e instanceof FillGroupRollback)return {created:false,quote:e.quote,filled:[] as Array<{containerId:string;lotId:string}>};throw e;}
}

// ------------------------------------------------------------------------------------------------ OE-004 inventario fisico
export async function siteInventory(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const s = await siteFor(q, worldId, companyId, siteId);
  const lots = await many<SrcLot & { loc_name: string; wip_qty: string; maturing: boolean }>(q, `SELECT l.id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at, l.decay_per_hour::text,
      l.produced_at, l.expires_at, l.cultivar_code, l.harvest_season, l.origin_region_id, l.attributes, l.status::text AS status, st.type AS loc_type, st.name AS loc_name, $2::uuid AS site_id,
      coalesce((SELECT sum(r.quantity) FROM inventory_reservations r JOIN ind_jobs j ON j.id::text = r.source_id WHERE r.lot_id = l.id AND r.state = 'active' AND r.source_type = 'ind_job' AND j.status IN ('queued','running')),0)::text AS wip_qty,
      EXISTS (SELECT 1 FROM ind_silo_tanks t WHERE t.location_id = l.location_id AND t.status = 'maturing') AS maturing
     FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
    WHERE l.company_id = $1 AND l.status = 'available' AND (a.site_id = $2 OR st.site_ref = $2 OR EXISTS (SELECT 1 FROM ind_silo_tanks t WHERE t.location_id = st.id AND t.site_id = $2) OR (st.type = 'intake_queue' AND st.name = 'Coda ' || $2::text))
    ORDER BY l.product_code, l.produced_at, l.id`, [companyId, s.id]);
  const recipes=w.reg.param<Record<string,Record<string,string[]>>>('mensa.recipe_paths');
  const drumsAllowed=drumReferences(w);
  // I pallet già contabilizzati restano nello storico contabile e nei vecchi lavori.
  const rows = lots.filter(l => !(l.product_code === PKG_PRODUCT && ['pallet','carton'].includes(l.category_code))).map((l) => {
    const qty = Number(l.quantity); const res = Number(l.reserved_quantity);
    const qNow = l.product_code === 'FRESH_OLIVES' ? decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, now)
      : l.product_code === 'TABLE_OLIVES' && l.attributes.method && !l.attributes.wip && !l.maturing ? tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), (now.getTime() - new Date(String(l.attributes.treatedAt ?? l.produced_at.toISOString())).getTime()) / H_MS) : Number(l.quality_score);
    const wip = l.maturing || !!l.attributes.wip;const processQty=wip?qty:Math.min(res,Number(l.wip_qty));
    return { id: l.id, location: { id: l.location_id, type: l.loc_type, name: l.loc_name }, product: l.product_code, category: l.category_code, cultivar: l.cultivar_code, unit: l.unit, quantity: qty, harvestSeason: l.harvest_season, maturity: l.attributes.maturity ?? null, method: l.attributes.method ?? null, calibre: l.attributes.calibre ?? null, cls: l.attributes.cls ?? null, blend: !!l.attributes.blend,
      drumEligible:l.loc_type==='mensa_silo'&&l.product_code==='TABLE_OLIVES'&&!wip&&drumsAllowed.some(x=>x.cultivar===l.cultivar_code&&x.method===l.attributes.method&&x.product===drumProduct(l.attributes.product)),
      secondaryOptions:l.loc_type==='mensa_silo'&&l.product_code==='TABLE_OLIVES'&&l.attributes.product==='intere'&&!wip?Object.entries(recipes[String(l.attributes.method)]??{}).filter(([product])=>product!=='intere'&&!!l.cultivar_code&&!('blocked' in recipePath(w.reg,String(l.attributes.method),product,l.cultivar_code))).map(([product,steps])=>({product,steps})):[],
      drumSiteKey: l.loc_type==='mensa_silo' && l.product_code==='TABLE_OLIVES' && !wip ? drumSitePoolKey(l) : null, operationKey: l.loc_type==='mensa_silo' && l.product_code==='TABLE_OLIVES' ? drumPoolKey(l) : null, available: wip || l.attributes.blocked || (l.expires_at && l.expires_at<=now) ? 0 : Math.max(0, qty - res), reserved: Math.max(0,res-processQty), inProcess: processQty, bookValueEur: money(D(l.book_value)), unitCost: qty > 0 ? Number(l.book_value) / qty : 0, q: Number(qNow.toFixed(2)),
      producedAt: l.produced_at.toISOString(), expiresAt: l.expires_at?.toISOString() ?? null, containerId: (l.attributes.containerId as string | undefined) ?? null,
      formatId: (l.attributes.formatId as string | undefined) ?? null, productName: typeof l.attributes.product==='string'?l.attributes.product:null,
      netPerUnit: typeof l.attributes.formatId==='string' ? packFormat(w.reg,l.attributes.formatId)?.netto??null : null,
      packUnits: (l.attributes.units as number | undefined) ?? null, grossKg: (l.attributes.grossKg as number | undefined) ?? null };
  });
  const transit = await many<{ id: string; sku: string; units: number; total_eur: string; deliver_at: Date; places: number }>(q, `SELECT id, sku, units, total_eur::text, deliver_at, places FROM pkg_orders WHERE site_id = $1 AND status = 'in_transit' ORDER BY deliver_at`, [s.id]);
  const containerCounts = await many<{ format_id: string; physical_status: string; n: string }>(q, `SELECT format_id, CASE WHEN EXISTS (SELECT 1 FROM ind_jobs sj WHERE sj.company_id=pkg_containers.company_id AND sj.kind='secondary' AND sj.status IN ('queued','running') AND (sj.detail->'secondary'->'destinationContainers') ? pkg_containers.id::text) THEN 'reserved' ELSE status END AS physical_status, count(*)::text AS n FROM pkg_containers WHERE site_id = $1 AND company_id = $2 AND world_id = $3 GROUP BY format_id,physical_status`, [s.id, companyId, worldId]);
  const packagingCatalog = w.reg.param<Array<{ id: string; formato: string }>>('packaging.formats').map(f => ({ sku: f.id, label: f.formato })).map(f => {
    const quote = pkgOrderQuote(w.reg, f.sku, 1, 'regionale');
    const stock = rows.filter(l => l.product === PKG_PRODUCT && l.category === f.sku);
    return { ...f, baseEur: 'blocked' in quote ? null : quote.unitBaseEur, available: isContainerFormat(w.reg, f.sku) ? null : stock.reduce((n, l) => n + l.available, 0), incoming: transit.filter(t => t.sku === f.sku).reduce((n, t) => n + t.units, 0) };
  });
  return { siteId: s.id, districtId: s.district_id, warehouse: { ...(await warehouseState(q, w, s.id)) }, lots: rows, packagingCatalog, containerCounts: containerCounts.map(c => ({ formatId: c.format_id, status: c.physical_status, count: Number(c.n) })),
    inTransit: transit.map((t) => ({ orderId: t.id, sku: t.sku, units: t.units, valueEur: t.total_eur, eta: t.deliver_at.toISOString(), reservedPlaces: t.places })),
    totals: { available: rows.reduce((a, r) => a + (r.available > 0 ? 1 : 0), 0), inProcess: rows.filter((r) => r.inProcess > 0).length, inTransit: transit.length },
    notes: ['Ordine FIFO per data d’ingresso; il consumo del packaging segue lo stesso ordine.', 'In lavorazione: lotti impegnati da un lavoro in corso, vasche in maturazione e Californiana prima della sterilizzazione.', 'Pallet equivalenti impliciti, senza acquisto o scorte. Fusti e IBC stanno all’esterno implicito.'] };
}
/**
 * M13 P1 — Magazzino centralizzato: sola lettura che riunisce `siteInventory` (tutte le sedi attive) e `materialStock`
 * (depositi agricoli dei distretti). Nessun secondo sistema di inventario né scritture.
 */
export async function centralWarehouse(q: Queryable, worldId: string, companyId: string, now: Date) {
  const sites = await many<{ id: string }>(q, `SELECT id FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY acquired_at, id`, [companyId]);
  const inv = [];
  for (const s of sites) inv.push(await siteInventory(q, worldId, companyId, s.id, now));
  const mat = await materialStock(q, companyId);
  return { sites: inv.map((i) => ({ siteId: i.siteId, districtId: i.districtId, lots: i.lots, warehouse: i.warehouse, inTransit: i.inTransit, packagingCatalog: i.packagingCatalog, containerCounts: i.containerCounts })), materials: mat.stock, materialOrders: mat.orders.filter((o) => o.status !== 'delivered') };
}
/** Costo storico FIFO dei materiali per una distinta (OE-069), senza scaricare: disponibilità reale e mancanze. */
export async function bomHistoricalCost(q: Queryable, siteId: string, needs: Record<string, number>) {
  const stock = await pkgStock(q, siteId);
  const out: Record<string, { units: number; costEur: string; shortUnits: number }> = {}; let total = D(0); let short = false;
  for (const [sku, units] of Object.entries(needs)) {
    if (units <= 0) continue;
    const f = fifoCost(stock.filter((x) => x.sku === sku && D(x.quantity).gt(0)).map((x) => ({ id: x.id, quantity: D(x.quantity).minus(x.reserved_quantity), bookValue: D(x.book_value).times(D(x.quantity).minus(x.reserved_quantity)).div(x.quantity) })), units);
    out[sku] = { units, costEur: money(f.costEur), shortUnits: f.shortUnits.toNumber() }; total = total.plus(f.costEur); if (f.shortUnits.gt(0)) short = true;
  }
  return { bySku: out, totalEur: money(total), complete: !short };
}

// ------------------------------------------------------------------------------------------------ OE-071 scadenze e scarto
/** Residuo tecnico: solo sfuso, ubicazione quasi vuota, nessuna riserva o maturazione.
 * Lo scarto è una scelta esplicita: altri lotti altrove potrebbero essere recuperabili.
 */
async function technicalResidual(q: Queryable, w: WorldV3522, companyId: string, lotId: string, manualOil = false) {
  const l = await maybeOne<{ id: string; location_id: string; product_code: string; cultivar_code: string | null; unit: string; quantity: string; reserved_quantity: string; book_value: string; attributes: Record<string, unknown>; loc_type: string; site_id: string | null; container_id: string | null }>(q,
    `SELECT l.id, l.location_id, l.product_code, l.cultivar_code, l.unit::text, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.attributes, st.type AS loc_type,
      coalesce(a.site_id, st.site_ref, t.site_id) AS site_id, c.id AS container_id
      FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id
      LEFT JOIN ind_assets a ON a.id = st.asset_ref LEFT JOIN ind_silo_tanks t ON t.location_id = st.id
      LEFT JOIN pkg_containers c ON c.location_id = st.id AND c.company_id = l.company_id AND c.world_id = l.world_id AND c.status = 'full'
      WHERE l.id = $1 AND l.company_id = $2 AND l.world_id = $3 AND l.status = 'available'`, [lotId, companyId, w.id]);
  if (!l || !l.site_id || !['inox_tank','mensa_silo','container'].includes(l.loc_type) || !['OIL','TABLE_OLIVES'].includes(l.product_code) || l.attributes.wip || D(l.quantity).lte(0) || D(l.reserved_quantity).gt(0) || (l.loc_type === 'container' && !l.container_id)) return null;
  if (l.product_code === 'OIL' && (l.attributes.pack || l.attributes.consignment)) return null;
  if ((l.product_code === 'OIL' && l.unit !== 'l') || (l.product_code === 'TABLE_OLIVES' && l.unit !== 'kg')) return null;
  const sizes = w.reg.param<Array<{ id: string; netto: number; unita_pallet: number }>>('packaging.formats').filter(f => f.unita_pallet > 0 && f.netto > 0 && !('blocked' in packReference(w.reg, { formatId: f.id, oil: l.product_code === 'OIL', cultivar: l.cultivar_code, method: typeof l.attributes.method === 'string' ? l.attributes.method : null, product: typeof l.attributes.product === 'string' ? l.attributes.product : 'intere' }))).map(f => f.netto);
  if (!sizes.length && !manualOil) return null;
  const threshold = sizes.length ? Math.min(...sizes) : 0;
  const st = await one<{ qty: string; busy: boolean }>(q, `SELECT
    coalesce((SELECT sum(quantity) FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND product_code <> 'CONTAINER'),0)::text AS qty,
    (EXISTS (SELECT 1 FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND reserved_quantity > 0)
     OR EXISTS (SELECT 1 FROM ind_space_reservations WHERE location_id = $1 AND state = 'active')
     OR EXISTS (SELECT 1 FROM ind_silo_tanks WHERE location_id = $1 AND status = 'maturing')
     OR EXISTS (SELECT 1 FROM ind_blend_jobs WHERE target_location_id = $1 AND status = 'running')) AS busy`, [l.location_id]);
  if (st.busy) return null;
  if (manualOil) {
    if (l.product_code !== 'OIL' || l.attributes.pack || l.attributes.consignment || (l.container_id && !D(st.qty).eq(l.quantity))) return null;
  } else if (D(st.qty).gte(threshold)) return null;
  return { ...l, threshold };
}

/** Scarto atomico del solo residuo tecnico; chiamante in transazione, cassa aziendale serializzata. */
export async function scrapTechnicalResidualTx(tx: Tx, w: WorldV3522, companyId: string, lotId: string, at: Date, manualOil = false) {
  await lockOwnCash(tx, companyId);
  await tx.query('SELECT id FROM inventory_lots WHERE id = $1 AND company_id = $2 AND world_id = $3 FOR UPDATE', [lotId, companyId, w.id]);
  const residual = await technicalResidual(tx, w, companyId, lotId, manualOil);
  if (residual) {
      const ev = `${manualOil ? 'manual-oil-scrap' : 'technical-scrap'}:${residual.id}`;
      const before = await inventoryOutflowCents(tx, companyId);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'scrap',$5,$6,0,$7)`, [w.id, companyId, ev, residual.id, D(residual.quantity).neg().toString(), D(residual.book_value).neg().toString(), at]);
      await tx.query(`UPDATE inventory_lots SET quantity = 0, book_value = 0, status = 'scrapped' WHERE id = $1`, [residual.id]);
      const amount = (await inventoryOutflowCents(tx, companyId)).minus(before);
      if (!amount.eq(0)) await postEntry(tx, { companyId: companyId, eventId: ev, postingKey: 'write_off', effectiveAt: at, description: manualOil ? 'Scarto volontario olio sfuso al costo storico' : 'Scarto tecnico residuo sotto il formato minimo', lines: amount.gt(0) ? [{ accountCode: DIRECT_COST_ACCOUNT, debit: money(amount) }, { accountCode: INVENTORY_ACCOUNT, credit: money(amount) }] : [{ accountCode: INVENTORY_ACCOUNT, debit: money(amount.neg()) }, { accountCode: DIRECT_COST_ACCOUNT, credit: money(amount.neg()) }] });
      if (residual.container_id) await containerEmptied(tx, residual.container_id, companyId, at, { reason: manualOil ? 'manual_oil_scrap' : 'technical_scrap', lotId: residual.id });
      await tx.query(`UPDATE ind_silo_tanks t SET status = 'empty', cultivar = NULL, calibre = NULL, maturity = NULL, campaign_id = NULL WHERE t.location_id = $1 AND t.status = 'mature' AND NOT EXISTS (SELECT 1 FROM inventory_lots l WHERE l.location_id = t.location_id AND l.status = 'available' AND l.quantity > 0) AND NOT EXISTS (SELECT 1 FROM ind_space_reservations r WHERE r.location_id = t.location_id AND r.state = 'active')`, [residual.location_id]);
      return { scrapped: true, writeOffEur: money(D(residual.book_value)), technical: !manualOil };
    }
  return null;
}

// RAC03: physical oil vessel, atomic quote and disposal.
export async function emptyOilVessel(pool: pg.Pool, i: {worldId:string; companyId:string; locationId:string; now:Date; expectedToken?:string}) {
  return withTx(pool, async tx => {
    await lockOwnCash(tx,i.companyId);
    const loc=await maybeOne<{type:string}>(tx, `SELECT type FROM storage_locations WHERE id=$1 AND world_id=$2 AND company_id=$3 AND type IN ('inox_tank','container') FOR UPDATE`,[i.locationId,i.worldId,i.companyId]);
    if(!loc) throw new DomainError('NOT_FOUND','Cisterna o IBC non disponibile');
    const rows=await many<{id:string;quantity:string;book_value:string;reserved_quantity:string;product_code:string;unit:string;attributes:Record<string,unknown>}>(tx, `SELECT id,quantity::text,book_value::text,reserved_quantity::text,product_code,unit::text,attributes FROM inventory_lots WHERE location_id=$1 AND world_id=$2 AND company_id=$3 AND status='available' AND quantity>0 AND product_code<>'CONTAINER' ORDER BY id FOR UPDATE`,[i.locationId,i.worldId,i.companyId]);
    const c=loc.type==='container'?await maybeOne<{id:string}>(tx, `SELECT id FROM pkg_containers WHERE location_id=$1 AND world_id=$2 AND company_id=$3 AND status='full' AND format_id='PK08' FOR UPDATE`,[i.locationId,i.worldId,i.companyId]):null;
    if(loc.type==='container'&&!c) throw blockedError('VALIDATION','IBC non pieno o non disponibile');
    if(!rows.length) throw blockedError('VALIDATION','Cisterna già vuota');
    const eligible = rows.filter(l => l.product_code === 'OIL' && l.unit === 'l' && !l.attributes.pack && !l.attributes.consignment && !l.attributes.wip && !l.attributes.blocked);
    const plan = eligible.map(l => {
      const qty = D(l.quantity).minus(l.reserved_quantity);
      return { ...l, qty, cost: D(l.book_value).times(qty).div(l.quantity).toDecimalPlaces(4) };
    }).filter(l => l.qty.gt(0));
    if (!plan.length) throw blockedError('RESERVED','Nessun olio sfuso libero da scartare');
    if (c && (plan.length !== rows.length || plan.some(l=>!l.qty.eq(l.quantity)))) throw blockedError('RESERVED','IBC non svuotabile: parte del contenuto è impegnata');
    const busy=await one<{blend:boolean}>(tx, `SELECT EXISTS(SELECT 1 FROM ind_blend_jobs WHERE target_location_id=$1 AND status='running') AS blend`,[i.locationId]);
    if(busy.blend) throw blockedError('RESERVED','Miscelazione in corso nella cisterna di destinazione');
    const token=JSON.stringify(rows.map(l=>[l.id,l.quantity,l.reserved_quantity,l.book_value,eligible.includes(l)]));
    const litres=plan.reduce((n,l)=>n.plus(l.qty),D(0)).toString();
    const remainingLitres=rows.filter(l=>l.unit==='l').reduce((n,l)=>n.plus(l.quantity),D(0)).minus(litres).toString();
    const value=money(plan.reduce((n,l)=>n.plus(l.cost),D(0)));
    if(i.expectedToken===undefined)return {token,litres,remainingLitres,value,count:plan.length};
    if(token!==i.expectedToken)throw blockedError('QUOTE_CHANGED','Contenuto cambiato: conferma nuovamente');
    const ev=`vessel-scrap:${randomUUID()}`;
    const before=await inventoryOutflowCents(tx,i.companyId);
    for(const l of plan){
      await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES ($1,$2,$3,$4,'scrap',$5,$6,0,$7)`,[i.worldId,i.companyId,ev,l.id,l.qty.neg().toString(),l.cost.neg().toString(),i.now]);
      await tx.query(`UPDATE inventory_lots SET quantity=quantity-$2,book_value=book_value-$3,status=CASE WHEN quantity=$2::numeric THEN 'scrapped'::lot_status ELSE status END WHERE id=$1`,[l.id,l.qty.toString(),l.cost.toString()]);
    }
    const amount=(await inventoryOutflowCents(tx,i.companyId)).minus(before);
    if(!amount.eq(0))await postEntry(tx,{companyId:i.companyId,eventId:ev,postingKey:'write_off',effectiveAt:i.now,description:'Svuotamento volontario cisterna olio',lines:amount.gt(0)?[{accountCode:DIRECT_COST_ACCOUNT,debit:money(amount)},{accountCode:INVENTORY_ACCOUNT,credit:money(amount)}]:[{accountCode:INVENTORY_ACCOUNT,debit:money(amount.neg())},{accountCode:DIRECT_COST_ACCOUNT,credit:money(amount.neg())}]});
    if(c)await containerEmptied(tx,c.id,i.companyId,i.now,{reason:'manual_oil_scrap',lotId:rows[0]!.id});
    return {token,litres,remainingLitres,value,count:plan.length};
  });
}

export async function lotExpiry(q: Queryable, worldId: string, companyId: string, lotId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const l = await maybeOne<SrcLot>(q, `SELECT l.id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at, l.decay_per_hour::text, l.produced_at, l.expires_at,
      l.cultivar_code, l.harvest_season, l.attributes, l.status::text AS status, st.type AS loc_type, NULL::uuid AS site_id FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id WHERE l.id = $1 AND l.company_id = $2`, [lotId, companyId]);
  if (!l) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
  const ageH = (now.getTime() - l.produced_at.getTime()) / H_MS;
  const residual = await technicalResidual(q, w, companyId, lotId);
  const base = { technicalResidual: residual ? { threshold: residual.threshold, writeOffEur: money(D(residual.book_value)) } : null, id: l.id, product: l.product_code, category: l.category_code, cultivar: l.cultivar_code, quantity: Number(l.quantity), unit: l.unit, bookValueEur: l.book_value, status: l.status, ageRealH: ageH, ageMonths: ageH / w.clock.monthRealH.toNumber(), expiresAt: l.expires_at?.toISOString() ?? null };
  if (l.product_code === 'TABLE_OLIVES' && l.attributes.method && !l.attributes.wip) {
    const e = tableExpiry(w.reg, w.clock, String(l.attributes.method), l.produced_at, l.expires_at, now);
    const qNow = tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), ageH);
    return { ...base, kind: 'table', q: qNow, qSnapshot: Number(l.attributes.qSnapshot ?? l.quality_score), class: null, expiry: e, scrap: e.state === 'expired' && l.status === 'available' ? { allowed: true, writeOffEur: l.book_value } : { allowed: false, reason: e.state === 'expired' ? 'Lotto non disponibile' : 'Scarto solo a scadenza raggiunta' },
      notes: ['Sconto per mese oltre la soglia del metodo; la scadenza blocca vendita e uso (FEFO).', 'Nessun rinnovo di scadenza con travaso o confezionamento.'] };
  }
  if (l.product_code === 'OIL') {
    const manual = await technicalResidual(q, w, companyId, lotId, true);
    return { ...base, kind: 'oil', q: Number(l.quality_score), qSnapshot: Number(l.quality_score), class: (l.attributes.cls as string | undefined) ?? null, expiry: { state: l.expires_at ? (now >= l.expires_at ? 'expired' : 'ok') : 'no_expiry', discount: 0 },
      scrap: manual ? { allowed: true, writeOffEur: l.book_value } : { allowed: false, reason: 'Olio non scartabile: verifica ubicazione, riserve e lavorazioni' }, notes: ['Classe e Q dall’analisi del server con la conservazione reale (OE-066).'] };
  }
  return { ...base, kind: 'other', q: Number(l.quality_score), qSnapshot: null, class: null, expiry: { state: l.expires_at ? (now >= l.expires_at ? 'expired' : 'ok') : 'no_expiry', discount: 0 }, scrap: { allowed: false, reason: 'Nessuna scadenza per questo lotto' }, notes: [] };
}
/** Scarto contabile di un lotto mensa scaduto (Master §7 «scadenza blocca vendita e uso … scarto contabile»): una volta, idempotente. */
export async function scrapExpiredLot(pool: pg.Pool, i: { worldId: string; companyId: string; lotId: string; now: Date; technicalOnly?: boolean; expectedQuantity?: number }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const l = await maybeOne<{ id: string; product_code: string; category_code: string; quantity: string; reserved_quantity: string; book_value: string; status: string; produced_at: Date; expires_at: Date | null; attributes: Record<string, unknown> }>(tx,
      `SELECT id, product_code, category_code, quantity::text, reserved_quantity::text, book_value::text, status::text AS status, produced_at, expires_at, attributes FROM inventory_lots WHERE id = $1 AND company_id = $2 FOR UPDATE`, [i.lotId, i.companyId]);
    if (!l) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
    if (l.status !== 'available') return { scrapped: false };
    const residual = await technicalResidual(tx, w, i.companyId, i.lotId);
    if (i.technicalOnly && (!residual || i.expectedQuantity === undefined || !D(l.quantity).eq(i.expectedQuantity))) throw blockedError('QUOTE_CHANGED', 'Il residuo è cambiato: aggiorna la scheda prima di scartare');
    if (residual) { const result = await scrapTechnicalResidualTx(tx, w, i.companyId, l.id, i.now); if (!result) throw blockedError('QUOTE_CHANGED', 'Il residuo non è più scartabile'); return result; }
    if (!i.technicalOnly && l.product_code === 'OIL' && !l.attributes.pack) {
      if (i.expectedQuantity === undefined || !D(l.quantity).eq(i.expectedQuantity)) throw blockedError('QUOTE_CHANGED', 'Quantità cambiata: aggiorna la scheda prima di scartare');
      const result = await scrapTechnicalResidualTx(tx, w, i.companyId, l.id, i.now, true);
      if (!result) throw blockedError('RESERVED', 'Olio non scartabile: verifica ubicazione, riserve e lavorazioni');
      return result;
    }
    // RAC02: tutti gli oli sfusi seguono il percorso controllato sopra.
    if (l.product_code !== 'TABLE_OLIVES' || !l.attributes.method || tableExpiry(w.reg, w.clock, String(l.attributes.method), l.produced_at, l.expires_at, i.now).state !== 'expired') throw blockedError('NOT_EXPIRED', 'Scarto solo per lotti mensa scaduti');
    if (D(l.reserved_quantity).gt(0)) throw blockedError('RESERVED', 'Lotto impegnato: rilascia prima le riserve');
    const ev = `pkg-scrap:${l.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'scrap',$5,$6,0,$7)`, [i.worldId, i.companyId, ev, l.id, D(l.quantity).neg().toString(), D(l.book_value).neg().toString(), i.now]);
    await tx.query(`UPDATE inventory_lots SET quantity = 0, book_value = 0, status = 'scrapped' WHERE id = $1`, [l.id]);
    if (D(l.book_value).gt(0)) await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'write_off', effectiveAt: i.now, description: 'Scarto contabile lotto mensa scaduto', lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: money(D(l.book_value)) }, { accountCode: INVENTORY_ACCOUNT, credit: money(D(l.book_value)) }] });
    return { scrapped: true, writeOffEur: money(D(l.book_value)) };
  });
}

// ------------------------------------------------------------------------------------------------ OE-079 transito, OE-080 contenitori
export async function transitView(q: Queryable, worldId: string, companyId: string) {
  const rows = await many<{ id: string; site_id: string; district_id: string; sku: string; units: number; total_eur: string; ordered_at: Date; deliver_at: Date; places: number; supplier_tier: string }>(q,
    `SELECT o.id, o.site_id, s.district_id, o.sku, o.units, o.total_eur::text, o.ordered_at, o.deliver_at, o.places, o.supplier_tier FROM pkg_orders o JOIN ind_sites s ON s.id = o.site_id WHERE o.company_id = $1 AND o.world_id = $2 AND o.status = 'in_transit' ORDER BY o.deliver_at`, [companyId, worldId]);
  // contratti P2P in viaggio (M06): in ingresso per l'acquirente, in uscita per il venditore
  const ct = await many<{ id: string; buyer: boolean; district_id: string; site_id: string; quantity: string; total_eur: string; goods_eur: string; departed_at: Date; arrive_at: Date; snapshot: { kind: string; lot: { product: string; cultivar: string | null; formatLabel: string | null }; places: number } }>(q,
    `SELECT c.id, c.buyer_company_id = $1 AS buyer, s.district_id, c.dest_site_id AS site_id, c.quantity::text, c.total_eur::text, c.goods_eur::text, c.departed_at, c.arrive_at, c.snapshot
       FROM mkt_contracts c JOIN ind_sites s ON s.id = c.dest_site_id WHERE c.world_id = $2 AND c.status = 'in_transit' AND ($1 IN (c.buyer_company_id, c.seller_company_id)) ORDER BY c.arrive_at`, [companyId, worldId]);
  const goods = (x: (typeof ct)[number]) => `${x.snapshot.lot.product}${x.snapshot.lot.cultivar ? ` ${x.snapshot.lot.cultivar}` : ''}${x.snapshot.lot.formatLabel ? ` · ${x.snapshot.lot.formatLabel}` : ''} · ${Number(x.quantity)}`;
  return { inbound: [...rows.map((r) => ({ id: r.id, kind: 'acquisto packaging', origin: `Fornitore ${r.supplier_tier}`, destination: { siteId: r.site_id, districtId: r.district_id }, goods: `${r.sku} × ${r.units}`, valueEur: r.total_eur, orderedAt: r.ordered_at.toISOString(), eta: r.deliver_at.toISOString(), reservedPlaces: r.places })),
      ...ct.filter((x) => x.buyer).map((x) => ({ id: x.id, kind: 'acquisto P2P', origin: 'Venditore P2P', destination: { siteId: x.site_id, districtId: x.district_id }, goods: goods(x), valueEur: x.total_eur, orderedAt: x.departed_at.toISOString(), eta: x.arrive_at.toISOString(), reservedPlaces: x.snapshot.places }))],
    outbound: ct.filter((x) => !x.buyer).map((x) => ({ id: x.id, kind: 'vendita P2P', destination: { districtId: x.district_id }, goods: goods(x), valueEur: x.goods_eur, departedAt: x.departed_at.toISOString(), eta: x.arrive_at.toISOString() })),
    blocked: [P0_BLOCKS.shipping], notes: ['La merce in transito non è utilizzabile né vendibile; i posti di destinazione sono già riservati.', 'Unica tratta oggi quotabile: olive fresche nello stesso distretto (contratti P2P).'] };
}
const STATUS_LABEL: Record<string, string> = { reserved:'riservato a lavorazione', empty: 'vuoto (nuovo)', full: 'pieno', dirty: 'vuoto sporco', cleaning: 'in pulizia', clean: 'disponibile per il riutilizzo', at_counterparty: 'presso la controparte (reso previsto)', in_transit: 'in transito', returning: 'vuoto sporco in rientro (T1)', ceded: 'ceduto', retired: 'dismesso' };
export async function containersView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const cs = await many<{ id: string; serial: string; site_id: string; district_id: string; format_id: string; status: string; purchase_eur: string; book_value: string; pending_cleaning_eur: string; cycle: number; uses: number; acquired_at: Date; lot_id: string | null; lot_qty: string | null; lot_value: string | null; product: string | null; lot_unit: string | null; cultivar: string | null; category: string | null; harvest_season: number | null; expires_at: Date | null; attributes: Record<string, unknown> | null; reserved: string | null }>(q,
    `SELECT c.id, c.serial::text, c.site_id, s.district_id, c.format_id, CASE WHEN EXISTS (SELECT 1 FROM ind_jobs sj WHERE sj.company_id=c.company_id AND sj.kind='secondary' AND sj.status IN ('queued','running') AND (sj.detail->'secondary'->'destinationContainers') ? c.id::text) THEN 'reserved' ELSE c.status END AS status, c.purchase_eur::text, c.book_value::text, c.pending_cleaning_eur::text, c.cycle, c.uses, c.acquired_at, l.id AS lot_id, l.quantity::text AS lot_qty, l.book_value::text AS lot_value, l.product_code AS product, l.unit AS lot_unit, l.cultivar_code AS cultivar, l.category_code AS category, l.harvest_season, l.expires_at, l.attributes, l.reserved_quantity::text AS reserved
       FROM pkg_containers c JOIN ind_sites s ON s.id = c.site_id LEFT JOIN inventory_lots l ON l.location_id = c.location_id AND l.status = 'available' AND l.product_code <> 'CONTAINER' AND l.company_id = c.company_id
      WHERE c.company_id = $1 AND c.world_id = $2 ORDER BY c.format_id, c.acquired_at, c.serial`, [companyId, worldId]);
  const ev = await many<{ container_id: string; at: Date; kind: string; detail: Record<string, unknown> }>(q, `SELECT container_id, at, kind, detail FROM pkg_container_events WHERE company_id = $1 ORDER BY at, id`, [companyId]);
  const histories = new Map<string, Array<{ at: string; kind: string }>>();
  for (const e of ev) { const rows = histories.get(e.container_id) ?? []; rows.push({ at: e.at.toISOString(), kind: e.kind }); histories.set(e.container_id, rows); }
  const rets = await many<{ id: string; container_id: string; counterparty_kind: string; counterparty_ref: string; counterparty_district: string | null; freight_payer: string; due_at: Date | null; slot_at: Date | null; status: string; blocked_reason: string | null; processed_at: Date | null }>(q,
    `SELECT r.id, r.container_id, r.counterparty_kind, coalesce((SELECT c.name FROM companies c WHERE r.counterparty_kind = 'company' AND c.id::text = r.counterparty_ref), r.counterparty_ref) AS counterparty_ref, r.counterparty_district, r.freight_payer, r.due_at, r.slot_at, r.status, r.blocked_reason, r.processed_at FROM pkg_container_returns r WHERE r.company_id = $1 AND r.world_id = $2 ORDER BY r.slot_at NULLS FIRST, r.id`, [companyId, worldId]);
  const pos = seasonPosition(w.clock, w.epoch, now);
  const cleaningPending = w.reg.isPending('packaging.container_cleaning_eur'); const hourPending = w.reg.isPending('clock.empty_return_utc_hour');
  const cleaning = cleaningPending ? {} : w.reg.param<Record<string, number>>('packaging.container_cleaning_eur');
  return {
    containers: cs.map((c) => ({ id: c.id, serial: c.serial, siteId: c.site_id, districtId: c.district_id, formatId: c.format_id, status: c.status, statusLabel: STATUS_LABEL[c.status] ?? c.status,
      ownership: c.status === 'ceded' ? 'ceduto' : 'proprio', purchaseEur: Number(c.purchase_eur).toFixed(2), residualEur: Number(c.book_value).toFixed(2), pendingCleaningEur: Number(c.pending_cleaning_eur).toFixed(2), uses: c.uses, cycle: c.cycle,
      reusable: (c.status === 'empty' && c.uses === 0) || c.status === 'clean', cleaningEur: c.status === 'dirty' ? ((cleaning as Record<string, number>)[c.format_id] ?? null) : null,
      content: c.lot_id ? { lotId: c.lot_id, product: c.product, cultivar: c.cultivar, category: c.category, harvestSeason: c.harvest_season, quantity: Number(c.lot_qty), unit: c.lot_unit, valueEur: c.lot_value, reserved: Number(c.reserved ?? 0), expiresAt: c.expires_at?.toISOString() ?? null, method: c.attributes?.method ?? null, maturity: c.attributes?.maturity ?? null, calibre: c.attributes?.calibre ?? null, cls: c.attributes?.cls ?? null, blend: !!c.attributes?.blend, wip: !!c.attributes?.wip } : null, acquiredAt: c.acquired_at.toISOString(),
      history: histories.get(c.id) ?? [] })),
    returns: { weekday: w.reg.param<string>('clock.empty_return_weekday'), utcHour: hourPending ? null : w.reg.param<number>('clock.empty_return_utc_hour'), nextSlotAt: hourPending ? null : nextEmptyReturnAt(w.reg, now).toISOString(),
      obligations: rets.map((r) => ({ id: r.id, containerId: r.container_id, counterparty: r.counterparty_kind === 'company' ? `Azienda ${r.counterparty_ref}` : `${r.counterparty_kind} ${r.counterparty_ref}`, district: r.counterparty_district, freightPayer: r.freight_payer, dueAt: r.due_at?.toISOString() ?? null, slotAt: r.slot_at?.toISOString() ?? null, status: r.status, blockedReason: r.blocked_reason, processedAt: r.processed_at?.toISOString() ?? null })),
      blocked: P0_BLOCKS.returnFreight, pending: hourPending ? 'Ora del reso non approvata nello snapshot del mondo (P0-20)' : null },
    reuse: { referenceUses: w.reg.param<number>('packaging.container_reuse_reference_uses'), cleaningEur: cleaning, pending: cleaningPending ? 'Costo di pulizia non approvato nello snapshot del mondo (P0-19)' : null },
    seasonNo: pos.season,
    notes: ['Fusti e IBC: contenitori autonomi interi, all’esterno implicito; acquisto senza sconto packaging.', 'Un contenitore sporco non si riutilizza: la pulizia (una per ciclo) lo rende disponibile; costo capitalizzato nel riempimento successivo con la quota d’uso.',
      'Reso automatico ogni giovedì alle 20:00 UTC (fisso, senza ora legale) per i contenitori presso controparti con obbligo di reso; la proprietà resta all’azienda. I resi con trasporto a carico del proprietario attendono la matrice delle distanze (P0-09).',
      'La cessione con la merce e gli obblighi di reso nascono dai contratti di vendita (M06).'],
  };
}

// ------------------------------------------------------------------------------------------------ ciclo del contenitore (P0-19)
/** Lotto fisico del contenitore (quantità 1, valore residuo). I contenitori riempiti prima della 3.5.22.5 avevano il lotto consumato: lo si ricostituisce a valore zero. */
export async function containerLot(tx: Tx, containerId: string, at: Date): Promise<string> {
  const c = await one<{ world_id: string; company_id: string; location_id: string; format_id: string; book_value: string }>(tx, 'SELECT world_id, company_id, location_id, format_id, book_value::text FROM pkg_containers WHERE id = $1', [containerId]);
  const lot = await maybeOne<{ id: string }>(tx, `SELECT id FROM inventory_lots WHERE location_id = $1 AND product_code = $2 AND status = 'available'`, [c.location_id, CONTAINER_PRODUCT]);
  if (lot) return lot.id;
  const n = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, attributes)
    VALUES ($1,$2,$3,$4,$5,'unit',1,0,100,$6,0,$6,$7) RETURNING id`, [c.world_id, c.company_id, c.location_id, CONTAINER_PRODUCT, c.format_id, at, JSON.stringify({ containerId, relot: 'pre-3.5.22.5' })]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',1,0,100,$5)`, [c.world_id, c.company_id, `pkg-relot:${containerId}`, n.id, at]);
  await tx.query('UPDATE pkg_containers SET book_value = 0 WHERE id = $1', [containerId]);
  return n.id;
}
/**
 * Contenuto esaurito: un contenitore proprio diventa «vuoto sporco» e apre un nuovo ciclo (una pulizia per ciclo); un
 * contenitore a rendere presso la controparte fa scattare l'obbligo di reso al primo giovedì 20:00 UTC (P0-20).
 */
export async function containerEmptied(tx: Tx, containerId: string, _companyId: string, at: Date, detail: Record<string, unknown>): Promise<boolean> {
  const c = await one<{ world_id: string; company_id: string; location_id: string; status: string; cycle: number }>(tx, 'SELECT world_id, company_id, location_id, status, cycle FROM pkg_containers WHERE id = $1 FOR UPDATE', [containerId]);
  const left = await one<{ q: string }>(tx, `SELECT coalesce(sum(quantity),0)::text AS q FROM inventory_lots WHERE location_id = $1 AND product_code <> $2 AND status = 'available'`, [c.location_id, CONTAINER_PRODUCT]);
  if (D(left.q).gt(0)) return false;
  if (c.status === 'at_counterparty') {
    const r = await maybeOne<{ id: string }>(tx, `SELECT id FROM pkg_container_returns WHERE container_id = $1 AND status = 'awaiting_empty' FOR UPDATE`, [containerId]);
    if (!r) return false;
    const w = await loadWorldV3522(tx, c.world_id);
    const slot = nextEmptyReturnAt(w.reg, at);
    await tx.query(`UPDATE pkg_container_returns SET status = 'scheduled', due_at = $2, slot_at = $3 WHERE id = $1`, [r.id, at, slot]);
    await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'emptied',$4)`, [containerId, c.company_id, at, JSON.stringify({ ...detail, atCounterparty: true, returnSlotAt: slot.toISOString() })]);
    await scheduleEvent(tx, { worldId: c.world_id, type: 'CONTAINER_RETURN', ...eventSpec('CONTAINER_RETURN'), executeAt: slot, payload: { slotAt: slot.toISOString() }, idempotencyKey: `container-return:${slot.toISOString()}` });
    return true;
  }
  if (c.status !== 'full') return false;
  await tx.query(`UPDATE pkg_containers SET status = 'dirty', cycle = cycle + 1, version = version + 1 WHERE id = $1`, [containerId]);
  await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'emptied',$4)`, [containerId, c.company_id, at, JSON.stringify({ ...detail, cycle: c.cycle + 1 })]);
  return true;
}
export async function cleaningPreview(q: Queryable, worldId: string, companyId: string, containerId: string) {
  const w = await loadWorldV3522(q, worldId);
  const c = await maybeOne<{ id: string; format_id: string; status: string; cycle: number; serial: string }>(q, 'SELECT id, format_id, status, cycle, serial::text FROM pkg_containers WHERE id = $1 AND company_id = $2 AND world_id = $3', [containerId, companyId, worldId]);
  if (!c) throw new DomainError('NOT_FOUND', 'Contenitore inesistente');
  if (w.reg.isPending('packaging.container_cleaning_eur')) return { containerId: c.id, serial: c.serial, formatId: c.format_id, status: c.status, cycle: c.cycle, costEur: null, blocked: ['Costo di pulizia non approvato nello snapshot del mondo (P0-19)'], rules: [] };
  const cost = containerCleaningEur(w.reg, c.format_id);
  const blocked: string[] = [];
  if (c.status !== 'dirty') blocked.push(c.status === 'cleaning' ? 'Pulizia già in corso per questo ciclo' : 'Solo un contenitore vuoto sporco si pulisce (una volta per ciclo)');
  const cash = D((await one<{ a: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id = a.company_id AND x.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId])).a);
  if (cash.lt(cost)) blocked.push(`Liquidità propria insufficiente (${money(cash)} €)`);
  return { containerId: c.id, serial: c.serial, formatId: c.format_id, status: c.status, cycle: c.cycle, costEur: money(cost), blocked,
    rules: ['Costo per ciclo effettivo di pulizia, applicato una sola volta (3.5.22.5).', 'Nessuna durata di pulizia nel registro: il contenitore è disponibile appena lo scheduler elabora la pulizia.', 'Il costo è capitalizzato nel contenitore ed entra nel lotto del riempimento successivo.'] };
}
/** Autorizza la pulizia (idempotente per contenitore e ciclo): sporco → in pulizia, cassa prenotata, evento immediato. */
interface CleaningInput { worldId: string; companyId: string; containerId: string; now: Date; expectedCycle?: number }
export async function startCleaning(pool: pg.Pool, i: CleaningInput) {
  return withTx(pool, tx => startCleaningTx(tx, i));
}
async function startCleaningTx(tx: Tx, i: CleaningInput) {
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const c = await maybeOne<{ id: string; format_id: string; status: string; cycle: number }>(tx, 'SELECT id, format_id, status, cycle FROM pkg_containers WHERE id = $1 AND company_id = $2 AND world_id = $3 FOR UPDATE', [i.containerId, i.companyId, i.worldId]);
    if (!c) throw new DomainError('NOT_FOUND', 'Contenitore inesistente');
    if (i.expectedCycle !== undefined && c.cycle !== i.expectedCycle) throw blockedError('QUOTE_CHANGED', 'Il ciclo del contenitore è cambiato');
    if (c.status === 'cleaning' || c.status === 'clean') { const e = await maybeOne<{ detail: { cycle: number } }>(tx, `SELECT detail FROM pkg_container_events WHERE container_id = $1 AND kind = 'cleaning' AND detail->>'cycle' = $2`, [c.id, String(c.cycle)]); if (e) return { created: false, status: c.status, cycle: c.cycle }; }
    if (c.status !== 'dirty') throw blockedError('NOT_DIRTY', 'Solo un contenitore vuoto sporco si pulisce (una volta per ciclo)');
    const cost = containerCleaningEur(w.reg, c.format_id);
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(cost)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per la pulizia');
    const ref = `${c.id}:${c.cycle}`;
    if (cost.gt(0)) await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'pkg_clean', sourceId: ref, amount: cost });
    await tx.query(`UPDATE pkg_containers SET status = 'cleaning', version = version + 1 WHERE id = $1`, [c.id]);
    await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'cleaning',$4)`, [c.id, i.companyId, i.now, JSON.stringify({ cycle: c.cycle, costEur: money(cost) })]);
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'PKG_CONTAINER_CLEAN', ...eventSpec('PKG_CONTAINER_CLEAN'), executeAt: i.now, payload: { containerId: c.id, cycle: c.cycle }, idempotencyKey: `pkg-clean:${ref}` });
    return { created: true, status: 'cleaning', cycle: c.cycle, costEur: money(cost) };
}
/** Una sola transazione per la selezione, costi e cicli verificati sul server. */
export async function startCleaningBatch(pool: pg.Pool, i: { worldId: string; companyId: string; now: Date; containers: Array<{ id: string; cycle: number }>; expectedTotalEur: string }) {
  if (!i.containers.length || i.containers.length > 200 || new Set(i.containers.map(c => c.id)).size !== i.containers.length) throw new DomainError('VALIDATION_ERROR', 'Seleziona da 1 a 200 contenitori distinti');
  return withTx(pool, async tx => {
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    let total = D(0);
    const selected = [...i.containers].sort((a,b) => a.id.localeCompare(b.id));
    for (const x of selected) {
      const c = await maybeOne<{ format_id: string; cycle: number }>(tx, 'SELECT format_id, cycle FROM pkg_containers WHERE id = $1 AND company_id = $2 AND world_id = $3 FOR UPDATE', [x.id, i.companyId, i.worldId]);
      if (!c || c.cycle !== x.cycle) throw blockedError('QUOTE_CHANGED', 'Contenitore o ciclo cambiato: aggiorna la selezione');
      total = total.plus(containerCleaningEur(w.reg, c.format_id));
    }
    if (money(total) !== i.expectedTotalEur) throw blockedError('QUOTE_CHANGED', 'Costo pulizia cambiato');
    const results = [];
    for (const x of selected) results.push(await startCleaningTx(tx, { worldId: i.worldId, companyId: i.companyId, now: i.now, containerId: x.id, expectedCycle: x.cycle }));
    return { created: results.some(r => r.created), count: results.filter(r => r.created).length, totalEur: money(total) };
  });
}
/** Fine pulizia (evento, idempotente): pagamento una volta per ciclo, costo capitalizzato nel contenitore, stato «disponibile per il riutilizzo». */
export async function completeCleaning(tx: Tx, containerId: string, cycle: number, at: Date): Promise<boolean> {
  const c = await maybeOne<{ id: string; world_id: string; company_id: string; format_id: string; status: string; cycle: number }>(tx, 'SELECT id, world_id, company_id, format_id, status, cycle FROM pkg_containers WHERE id = $1 FOR UPDATE', [containerId]);
  if (!c || c.status !== 'cleaning' || c.cycle !== cycle) return false;
  const w = await loadWorldV3522(tx, c.world_id);
  const ev = await one<{ detail: { costEur: string } }>(tx, `SELECT detail FROM pkg_container_events WHERE container_id = $1 AND kind = 'cleaning' AND detail->>'cycle' = $2`, [c.id, String(cycle)]);
  const cost = D(ev.detail.costEur ?? containerCleaningEur(w.reg, c.format_id));
  const ref = `${c.id}:${cycle}`; const key = `pkg-clean:${ref}`;
  await lockOwnCash(tx, c.company_id);
  if (cost.gt(0)) {
    await consumeCashReservation(tx, c.company_id, 'pkg_clean', ref, money(cost));
    await postEntry(tx, { companyId: c.company_id, eventId: key, postingKey: 'cleaning', effectiveAt: at, description: `Pulizia ${c.format_id} (ciclo ${cycle}, capitalizzata nel contenitore)`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: money(cost) }, { accountCode: ACCOUNT.CASH, credit: money(cost) }] });
    const lot = await containerLot(tx, c.id, at);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'revalue',0,$5,100,$6)`, [c.world_id, c.company_id, key, lot, cost.toString(), at]);
    await tx.query('UPDATE inventory_lots SET book_value = book_value + $2 WHERE id = $1', [lot, cost.toString()]);
  }
  await tx.query(`UPDATE pkg_containers SET status = 'clean', book_value = book_value + $2, pending_cleaning_eur = pending_cleaning_eur + $2, version = version + 1 WHERE id = $1`, [c.id, cost.toString()]);
  await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'cleaned',$4)`, [c.id, c.company_id, at, JSON.stringify({ cycle, costEur: money(cost) })]);
  return true;
}

// ------------------------------------------------------------------------------------------------ reso automatico (P0-20)
/**
 * Obbligo di reso di un contenitore proprio presso una controparte (contratto di vendita con reso, M06). La proprietà
 * resta all'azienda; lo slot è il primo giovedì alle 20:00 UTC non anteriore alla scadenza. Idempotente su `sourceRef`.
 */
export async function registerContainerReturn(tx: Tx, i: { worldId: string; companyId: string; containerId: string; counterpartyKind: string; counterpartyRef: string; counterpartyDistrict?: string | null; freightPayer: 'counterparty' | 'owner'; dueAt: Date; sourceRef: string; at: Date }) {
  const prev = await maybeOne<{ id: string; container_id: string }>(tx, 'SELECT id, container_id FROM pkg_container_returns WHERE company_id = $1 AND source_ref = $2', [i.companyId, i.sourceRef]);
  if (prev) { if (prev.container_id !== i.containerId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Riferimento di reso già usato per un altro contenitore'); return { created: false, returnId: prev.id }; }
  const w = await loadWorldV3522(tx, i.worldId);
  const c = await maybeOne<{ id: string; site_id: string; status: string; location_id: string }>(tx, 'SELECT id, site_id, status, location_id FROM pkg_containers WHERE id = $1 AND company_id = $2 AND world_id = $3 FOR UPDATE', [i.containerId, i.companyId, i.worldId]);
  if (!c) throw new DomainError('NOT_FOUND', 'Contenitore inesistente o non dell’azienda');
  if (c.status === 'ceded' || c.status === 'retired' || c.status === 'at_counterparty') throw blockedError('CONTAINER_STATE', 'Contenitore già ceduto, dismesso o presso una controparte');
  const slot = nextEmptyReturnAt(w.reg, i.dueAt);
  const r = await one<{ id: string }>(tx, `INSERT INTO pkg_container_returns(world_id, company_id, container_id, origin_site_id, counterparty_kind, counterparty_ref, counterparty_district, freight_payer, due_at, slot_at, source_ref, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [i.worldId, i.companyId, c.id, c.site_id, i.counterpartyKind, i.counterpartyRef, i.counterpartyDistrict ?? null, i.freightPayer, i.dueAt, slot, i.sourceRef, i.at]);
  await tx.query(`UPDATE pkg_containers SET status = 'at_counterparty', version = version + 1 WHERE id = $1`, [c.id]);
  await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'dispatched',$4)`, [c.id, i.companyId, i.at, JSON.stringify({ returnId: r.id, counterparty: `${i.counterpartyKind} ${i.counterpartyRef}`, slotAt: slot.toISOString() })]);
  await scheduleEvent(tx, { worldId: i.worldId, type: 'CONTAINER_RETURN', ...eventSpec('CONTAINER_RETURN'), executeAt: slot, payload: { slotAt: slot.toISOString() }, idempotencyKey: `container-return:${slot.toISOString()}` });
  return { created: true, returnId: r.id, slotAt: slot.toISOString() };
}
/**
 * Slot del giovedì 20:00 UTC (evento CONTAINER_RETURN, clock logico): elabora in ordine gli obblighi scaduti. Trasporto a
 * carico della controparte → il contenitore rientra alla sede d'origine come «vuoto sporco», stessa proprietà. Trasporto a
 * carico del proprietario → bloccato finché manca la matrice delle distanze (P0-09). Idempotente: ogni obbligo una volta.
 */
export async function processContainerReturns(tx: Tx, worldId: string, slotAt: Date): Promise<{ returned: number; blocked: number }> {
  const due = await many<{ id: string; company_id: string; container_id: string; origin_site_id: string; freight_payer: string; counterparty_kind: string; counterparty_ref: string; counterparty_district: string | null }>(tx,
    `SELECT id, company_id, container_id, origin_site_id, freight_payer, counterparty_kind, counterparty_ref, counterparty_district FROM pkg_container_returns WHERE world_id = $1 AND status = 'scheduled' AND slot_at <= $2 ORDER BY slot_at, created_at, id FOR UPDATE`, [worldId, slotAt]);
  const w = due.length ? await loadWorldV3522(tx, worldId) : null;
  let returned = 0; let blocked = 0;
  for (const r of due) {
    const c = await one<{ status: string; company_id: string; site_id: string }>(tx, 'SELECT status, company_id, site_id FROM pkg_containers WHERE id = $1 FOR UPDATE', [r.container_id]);
    if (c.company_id !== r.company_id || c.status !== 'at_counterparty') {
      await tx.query(`UPDATE pkg_container_returns SET status = 'blocked', blocked_reason = $2, processed_at = $3 WHERE id = $1`, [r.id, 'Contenitore non più presso la controparte: nessun rientro duplicato', slotAt]); blocked++; continue;
    }
    // trasporto di ritorno: dalla controparte alla sede d'origine; M12-B06 (N12) con la diagonale P0-09 attiva anche quando paga il
    // proprietario; senza tratta quotabile resta bloccato (nessuna distanza inventata)
    const ct = await one<{ format_id: string }>(tx, 'SELECT format_id FROM pkg_containers WHERE id = $1', [r.container_id]);
    const origin = await one<{ district_id: string }>(tx, 'SELECT district_id FROM ind_sites WHERE id = $1', [r.origin_site_id]);
    let freightEur = D(0); let minutes = 0;
    if (r.counterparty_kind === 'company' || r.freight_payer === 'owner') {
      const fq = freightQuote(w!, { kind: 'containers', fromDistrict: r.counterparty_district ?? '', toDistrict: origin.district_id, palletEq: palletEquivalents(w!.reg, ct.format_id === 'PK08' ? { ibcs: 1 } : { drums: 1 }), purpose: 'return' });
      if (!fq.ok) {
        const reason = r.freight_payer === 'owner' && fq.key === 'logistics.distance_matrix_km' ? P0_BLOCKS.returnFreight.message : fq.reason;
        await tx.query(`UPDATE pkg_container_returns SET status = 'blocked', blocked_reason = $2, processed_at = $3 WHERE id = $1`, [r.id, reason, slotAt]);
        await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'return_blocked',$4)`, [r.container_id, r.company_id, slotAt, JSON.stringify({ returnId: r.id, reason: fq.key })]);
        blocked++; continue;
      }
      const payer = r.freight_payer === 'owner' ? r.company_id : r.counterparty_ref;
      const avail = await lockOwnCash(tx, payer);
      if (avail.lt(fq.eur)) {
        await tx.query(`UPDATE pkg_container_returns SET status = 'blocked', blocked_reason = $2, processed_at = $3 WHERE id = $1`, [r.id, r.freight_payer === 'owner' ? 'Liquidità del proprietario insufficiente per il trasporto di ritorno' : 'Liquidità della controparte insufficiente per il trasporto di ritorno', slotAt]);
        blocked++; continue;
      }
      freightEur = fq.eur; minutes = fq.minutes;
      if (freightEur.gt(0)) await postEntry(tx, { companyId: payer, eventId: `container-return:${r.id}`, postingKey: 'return_freight', effectiveAt: slotAt, description: r.freight_payer === 'owner' ? 'Trasporto di ritorno del contenitore a rendere (a carico del proprietario)' : 'Trasporto di ritorno del contenitore a rendere (a carico dell’acquirente)',
        lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: money(freightEur) }, { accountCode: ACCOUNT.CASH, credit: money(freightEur) }] });
    }
    if (minutes > 0) {
      // M12-B06 (N12): il contenitore viaggia (non utilizzabile) e rientra all'arrivo; nessun teletrasporto
      const arrive = new Date(slotAt.getTime() + Math.ceil(minutes * 60_000));
      await tx.query(`UPDATE pkg_containers SET status = 'in_transit', version = version + 1 WHERE id = $1`, [r.container_id]);
      await tx.query(`UPDATE pkg_container_returns SET status = 'in_transit', processed_at = $2, arrive_at = $3, freight_eur = $4 WHERE id = $1`, [r.id, slotAt, arrive, money(freightEur)]);
      await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'return_departed',$4)`, [r.container_id, r.company_id, slotAt, JSON.stringify({ returnId: r.id, arriveAt: arrive.toISOString(), freightEur: money(freightEur), payer: r.freight_payer })]);
      await scheduleEvent(tx, { worldId, type: 'CONTAINER_RETURN_ARRIVAL', ...eventSpec('CONTAINER_RETURN_ARRIVAL'), executeAt: arrive, payload: { returnId: r.id }, idempotencyKey: `container-return-arrival:${r.id}` });
      returned++; continue;
    }
    await containerReturnArrived(tx, r.id, slotAt, freightEur);
    returned++;
  }
  return { returned, blocked };
}
/** Arrivo del contenitore reso alla sede d'origine (evento, idempotente): «vuoto sporco», stessa proprietà. */
export async function containerReturnArrived(tx: Tx, returnId: string, at: Date, freightEur?: Decimal): Promise<boolean> {
  const r = await maybeOne<{ id: string; world_id: string; company_id: string; container_id: string; origin_site_id: string; status: string; counterparty_kind: string; counterparty_ref: string; freight_eur: string | null }>(tx,
    'SELECT id, world_id, company_id, container_id, origin_site_id, status, counterparty_kind, counterparty_ref, freight_eur::text FROM pkg_container_returns WHERE id = $1 FOR UPDATE', [returnId]);
  if (!r || r.status === 'returned' || r.status === 'blocked') return false;
  const fe = freightEur ?? D(r.freight_eur ?? 0);
  await tx.query(`UPDATE pkg_containers SET status = 'dirty', site_id = $2, location_id = coalesce(home_location_id, location_id), cycle = cycle + 1, version = version + 1 WHERE id = $1`, [r.container_id, r.origin_site_id]);
  await tx.query(`UPDATE pkg_container_returns SET status = 'returned', processed_at = coalesce(processed_at, $2), freight_eur = coalesce(freight_eur, $3) WHERE id = $1`, [r.id, at, money(fe)]);
  await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, detail) VALUES ($1,$2,$3,'returned',$4)`, [r.container_id, r.company_id, at, JSON.stringify({ returnId: r.id, from: `${r.counterparty_kind} ${r.counterparty_ref}`, siteId: r.origin_site_id, freightEur: money(fe) })]);
  await writeOutbox(tx, { worldId: r.world_id, companyId: r.company_id, type: 'CONTAINER_RETURNED', aggregateType: 'pkg_container', aggregateId: r.container_id, payload: { returnId: r.id, arrivedAt: at.toISOString() }, actor: 'engine:3.5.22' });
  return true;
}
