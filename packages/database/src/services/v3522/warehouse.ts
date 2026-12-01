import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  ACCOUNT, eventSpec, finishedPlaces, fifoCost, isContainerFormat, packFormat, pkgOrderQuote, pkgPlaces, pkgPlacesDelta, seasonPosition, tableExpiry, tableQualityNow, transferProcessCost, warehouseNeed,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { DIRECT_COST_ACCOUNT, INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError, siteFor } from './industry';
import { closeWarehouseReservation, reserveWarehousePlaces, warehouseState } from './industry-lifecycle';
import { consumeCashReservation, consumeReservedLot, reserveCashV3522, reserveLot } from './reservations';
import { decayedQuality } from './agri-planning';
import type pg from 'pg';

/**
 * M05-S01/S02 — magazzino unico per sede (OE-004), acquisto packaging (OE-068), scadenze e scarto (OE-071), merce in
 * transito (OE-079), fusti e IBC individuali (OE-080). Bloccati finché i parametri non sono approvati: spedizioni e
 * trasferimenti (P0-09 distanze), autorizzazione del confezionamento e peso lordo (P0-18 tare), riuso dei contenitori
 * (P0-19 pulizia), reso automatico dei vuoti (P0-20 orario).
 */
const H_MS = 3_600_000;
const money = (v: Decimal) => toMoneyString(v);
const PKG_PRODUCT = 'PACKAGING'; const CONTAINER_PRODUCT = 'CONTAINER';
const PKG_RES = 'pkg_order';
export const P0_BLOCKS = {
  shipping: { reason: 'PARAMETER_PENDING', key: 'logistics.distance_matrix_km', message: 'Spedizioni e trasferimenti tra sedi: matrice delle distanze non approvata (P0-09)' },
  tare: { reason: 'PARAMETER_PENDING', key: 'packaging.tare_kg_by_format', message: 'Peso lordo e autorizzazione del confezionamento: tare dei formati non approvate (P0-18)' },
  cleaning: { reason: 'PARAMETER_PENDING', key: 'packaging.container_cleaning_eur', message: 'Riuso di fusti e IBC: costo di pulizia non approvato (P0-19)' },
  returns: { reason: 'PARAMETER_PENDING', key: 'clock.empty_return_utc_hour', message: 'Reso automatico dei vuoti il giovedì: orario non approvato (P0-20)' },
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
/**
 * Posti pallet occupati (Master §7): per SKU di packaging `ceil(unità / unità per posto)`; finiti confezionati per
 * capacità pallet del formato (nessuno finché il confezionamento è bloccato da P0-18); fusti e IBC all'esterno implicito.
 */
export async function warehouseOccupiedPlaces(q: Queryable, w: WorldV3522, siteId: string): Promise<number> {
  const stock = sumBy(await pkgStock(q, siteId), (r) => r.sku, (r) => Number(r.quantity));
  let n = 0; for (const [sku, units] of stock) n += pkgPlaces(w.reg, sku, units);
  const fin = await many<{ format_id: string; units: string }>(q, `SELECT l.attributes->>'formatId' AS format_id, sum(l.quantity / greatest((l.attributes->>'netPerUnit')::numeric, 0.000001))::text AS units
    FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE s.site_ref = $1 AND s.type = 'site_warehouse' AND l.product_code <> $2 AND l.status = 'available' GROUP BY 1`, [siteId, PKG_PRODUCT]);
  for (const f of fin) if (f.format_id) n += finishedPlaces(w.reg, f.format_id, Number(f.units));
  return n;
}

// ------------------------------------------------------------------------------------------------ OE-068 acquisto packaging
export interface PkgOrderRequest { siteId: string; sku: string; units: number; supplierTier: string }
async function orderPlan(q: Queryable, w: WorldV3522, companyId: string, r: PkgOrderRequest, lock: boolean) {
  const s = await siteFor(q, w.id, companyId, r.siteId, lock);
  const quote = pkgOrderQuote(w.reg, r.sku, r.units, r.supplierTier);
  const blocked: Array<{ reason: string; message: string }> = [];
  if (s.status !== 'active') blocked.push({ reason: 'SITE', message: 'Sede non attiva' });
  if ('blocked' in quote) return { s, quote: null, places: 0, space: null, blocked: [...blocked, { reason: 'VALIDATION', message: quote.blocked }] };
  const present = sumBy(await pkgStock(q, s.id), (x) => x.sku, (x) => Number(x.quantity)).get(r.sku) ?? 0;
  const incoming = Number((await one<{ u: string }>(q, `SELECT coalesce(sum(units),0)::text AS u FROM pkg_orders WHERE site_id = $1 AND sku = $2 AND status = 'in_transit'`, [s.id, r.sku])).u);
  const places = quote.container ? 0 : pkgPlacesDelta(w.reg, r.sku, present, incoming, r.units);
  const space = await warehouseState(q, w, s.id);
  const need = warehouseNeed(space, places, 0);
  if (!need.fits) blocked.push({ reason: 'NO_WAREHOUSE_SPACE', message: `Spazio di magazzino insufficiente: servono ${places} posti pallet, liberi ${space.free} (deficit ${need.deficit})` });
  return { s, quote, places, space, blocked };
}
export async function pkgOrderPreview(q: Queryable, worldId: string, companyId: string, r: PkgOrderRequest) {
  const w = await loadWorldV3522(q, worldId);
  const p = await orderPlan(q, w, companyId, r, false);
  const cash = D((await one<{ a: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id = a.company_id AND x.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId])).a);
  if (p.quote && cash.lt(p.quote.totalEur)) p.blocked.push({ reason: 'INSUFFICIENT_FUNDS', message: `Liquidità propria insufficiente (${money(cash)} €)` });
  const f = packFormat(w.reg, r.sku);
  return {
    sku: r.sku, label: f ? `${f.id} ${f.formato}` : r.sku === 'carton' ? 'Cartoni' : 'Pallet', container: p.quote?.container ?? false,
    quote: p.quote ? { units: p.quote.units, unitBaseEur: p.quote.unitBaseEur, tierFactor: p.quote.tierFactor, discount: p.quote.discount, unitEur: p.quote.unitEur.toFixed(4), totalEur: money(p.quote.totalEur), deliveryRealH: p.quote.deliveryRealH } : null,
    places: p.places, warehouse: p.space, blocked: p.blocked,
    notes: ['Sconto per SKU sulla quantità dell’ordine (nodi del registro), mai cumulato tra ordini; fusti e IBC senza sconto.', 'Prezzo della fascia fornitore come costo a destino; nessun costo di tratta inventato (P0-09).',
      'Minimi per SKU (`market.supplier_minimum_by_sku`) non definiti: nessun minimo applicato.', 'Credito fornitore (`market.supplier_credit_cap`) non definito: liquidità propria prenotata all’ordine, pagamento alla consegna.'],
  };
}
export async function orderPackaging(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; request: PkgOrderRequest; idempotencyKey: string; now: Date; expectedTotalEur?: string }) {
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
    await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: PKG_RES, sourceId: o.id, amount: p.quote.totalEur });
    await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'PKG_ORDER_DELIVERY', ...eventSpec('PKG_ORDER_DELIVERY'), executeAt: deliverAt, payload: { orderId: o.id }, idempotencyKey: `pkg-order:${o.id}` });
    return { created: true, orderId: o.id, totalEur: money(p.quote.totalEur), places: p.places, deliverAt: deliverAt.toISOString() };
  });
}
/** Consegna (evento, idempotente): pagamento, posti pallet da riservati a occupati, lotto di packaging o contenitori individuali. */
export async function deliverPackaging(tx: Tx, orderId: string, at: Date): Promise<boolean> {
  const o = await maybeOne<{ world_id: string; company_id: string; site_id: string; sku: string; units: number; total_eur: string; places: number; status: string; quote: { unitEur: string } }>(tx,
    'SELECT world_id, company_id, site_id, sku, units, total_eur::text, places, status, quote FROM pkg_orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (!o || o.status === 'delivered') return false;
  const w = await loadWorldV3522(tx, o.world_id);
  await lockOwnCash(tx, o.company_id);
  await consumeCashReservation(tx, o.company_id, PKG_RES, orderId, o.total_eur);
  const ev = `pkg-order:${orderId}`;
  await postEntry(tx, { companyId: o.company_id, eventId: ev, postingKey: 'delivery', effectiveAt: at, description: `Consegna packaging ${o.sku} × ${o.units}`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: o.total_eur }, { accountCode: ACCOUNT.CASH, credit: o.total_eur }] });
  let lotId: string | null = null;
  if (isContainerFormat(w.reg, o.sku)) {
    const f = packFormat(w.reg, o.sku)!; const unit = f.famiglia === 'olio' ? 'l' : 'kg';
    // valore per contenitore: costo unitario, ultimo contenitore assorbe l'arrotondamento al centesimo dell'ordine
    const each = D(o.total_eur).div(o.units).toDecimalPlaces(4); const last = D(o.total_eur).minus(each.times(o.units - 1));
    for (let k = 0; k < o.units; k++) {
      const v = k === o.units - 1 ? last : each;
      const loc = await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, site_ref) VALUES ($1,$2,'container',$3,$4,'none',$5,$6) RETURNING id`,
        [o.world_id, o.company_id, `${o.sku} ${orderId.slice(0, 8)}-${k + 1}`, f.netto, unit, o.site_id]);
      const c = await one<{ id: string }>(tx, `INSERT INTO pkg_containers(world_id, company_id, site_id, format_id, location_id, purchase_eur, book_value, order_id, acquired_at) VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8) RETURNING id`,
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
export interface FillRequest { siteId: string; sourceLotId: string; formatId: 'PK04' | 'PK08' }
interface SrcLot { id: string; location_id: string; product_code: string; category_code: string; unit: string; quantity: string; reserved_quantity: string; book_value: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string | null; harvest_season: number | null; attributes: Record<string, unknown>; status: string; loc_type: string; site_id: string | null }
async function fillPlan(q: Queryable, w: WorldV3522, companyId: string, r: FillRequest, now: Date, lock: boolean) {
  const s = await siteFor(q, w.id, companyId, r.siteId, lock);
  const f = packFormat(w.reg, r.formatId);
  const blocked: string[] = [];
  if (!f || f.unita_pallet !== 0) return { blocked: ['Solo fusti (PK04) e IBC (PK08)'], l: null, f: null, container: null, cost: D(0), qty: 0, s };
  const l = await maybeOne<SrcLot>(q, `SELECT l.id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at, l.decay_per_hour::text, l.produced_at, l.expires_at,
      l.cultivar_code, l.harvest_season, l.attributes, l.status::text AS status, st.type AS loc_type, a.site_id FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
     WHERE l.id = $1 AND l.company_id = $2 ${lock ? 'FOR UPDATE OF l' : ''}`, [r.sourceLotId, companyId]);
  if (!l || l.status !== 'available') return { blocked: ['Lotto inesistente o non disponibile'], l: null, f, container: null, cost: D(0), qty: 0, s };
  if (l.site_id !== s.id) blocked.push('Il lotto non è in un serbatoio di questa sede (trasferimenti tra sedi bloccati: P0-09)');
  const qty = f.netto;
  if (r.formatId === 'PK08' && !(l.product_code === 'OIL' && l.loc_type === 'inox_tank')) blocked.push('IBC: solo olio da serbatoio inox');
  if (r.formatId === 'PK04' && !(l.product_code === 'TABLE_OLIVES' && l.loc_type === 'mensa_silo')) blocked.push('Fusto: solo olive trattate da vasca');
  if (l.attributes.wip) blocked.push('Californiana: WIP non commerciabile né confezionabile prima della sterilizzazione');
  if (String(l.category_code).includes(':')) blocked.push('Prodotti delle secondarie: confezionamento con M05/IM-CF (P0-18)');
  if (l.expires_at && now.getTime() >= l.expires_at.getTime()) blocked.push('Lotto scaduto: vendita e uso bloccati');
  if (D(l.quantity).minus(l.reserved_quantity).lt(qty)) blocked.push(`Quantità libera insufficiente per un ${f.formato} intero (${qty} ${l.unit === 'l' ? 'L' : 'kg'}; niente contenitori parziali)`);
  const container = await maybeOne<{ id: string; location_id: string; book_value: string; serial: string }>(q, `SELECT id, location_id, book_value::text, serial::text FROM pkg_containers WHERE site_id = $1 AND format_id = $2 AND status = 'empty' AND uses = 0 ORDER BY acquired_at, pkg_containers.serial LIMIT 1 ${lock ? 'FOR UPDATE SKIP LOCKED' : ''}`, [s.id, r.formatId]);
  if (!container) blocked.push(`Nessun ${f.formato} vuoto nuovo in sede: acquistalo (OE-068); il riuso dei contenitori richiede la pulizia (P0-19)`);
  const cost = transferProcessCost(w.reg, r.formatId === 'PK08' ? 'oil' : 'olives', qty);
  return { blocked, l, f, container, cost, qty, s };
}
export async function previewFill(q: Queryable, worldId: string, companyId: string, r: FillRequest, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const p = await fillPlan(q, w, companyId, r, now, false);
  const part = p.l ? D(p.l.book_value).times(p.qty).div(p.l.quantity) : D(0);
  return { formatId: r.formatId, quantity: p.qty, containerId: p.container?.id ?? null, containerSerial: p.container?.serial ?? null, blocked: p.blocked,
    cost: { contentEur: money(part), containerEur: money(D(p.container?.book_value ?? 0)), transferEur: money(p.cost), totalEur: money(part.plus(p.container?.book_value ?? 0).plus(p.cost)) },
    rules: ['Travaso diretto senza IM/CF, 0,01 € per kg o L una sola volta (P0-04).', 'Contenitore intero, preso in ordine d’acquisto (FIFO); il suo costo entra nel costo storico del lotto.', 'Qualità, istantanea e scadenza del contenuto non si rinnovano.'] };
}
export async function fillContainer(pool: pg.Pool, i: { worldId: string; companyId: string; request: FillRequest; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pkg-fill:${i.companyId}:${i.idempotencyKey}`]);
    const prev = await maybeOne<{ container_id: string; lot_id: string }>(tx, `SELECT container_id, lot_id FROM pkg_container_events WHERE company_id = $1 AND kind = 'filled' AND detail->>'key' = $2`, [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, containerId: prev.container_id, lotId: prev.lot_id };
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    const p = await fillPlan(tx, w, i.companyId, i.request, i.now, true);
    if (p.blocked.length || !p.l || !p.container || !p.f) throw blockedError('FILL', p.blocked.join('; '));
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(p.cost)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per il travaso');
    const ev = `pkg-fill:${p.container.id}:${i.idempotencyKey}`; const qty = String(p.qty);
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: p.l.id, sourceType: 'pkg_fill', sourceId: p.container.id, quantity: qty });
    const r = await consumeReservedLot(tx, { companyId: i.companyId, lotId: p.l.id, sourceType: 'pkg_fill', sourceId: p.container.id, quantity: qty, eventId: ev, at: i.now });
    const cLot = await one<{ id: string }>(tx, `SELECT id FROM inventory_lots WHERE location_id = $1 AND product_code = $2 AND status = 'available'`, [p.container.location_id, CONTAINER_PRODUCT]);
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: cLot.id, sourceType: 'pkg_fill', sourceId: p.container.id, quantity: 1 });
    const rc = await consumeReservedLot(tx, { companyId: i.companyId, lotId: cLot.id, sourceType: 'pkg_fill', sourceId: p.container.id, quantity: 1, eventId: ev, at: i.now });
    if (p.cost.gt(0)) await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'process', effectiveAt: i.now, description: `Travaso diretto in ${p.f.formato} (capitalizzato)`, lines: [{ accountCode: INVENTORY_ACCOUNT, debit: money(p.cost) }, { accountCode: ACCOUNT.CASH, credit: money(p.cost) }] });
    const value = D(r.value).plus(rc.value).plus(p.cost);
    const out = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`, [i.worldId, i.companyId, p.container.location_id, p.l.product_code, p.l.category_code, p.l.unit, qty, value.toDecimalPlaces(4).toString(), p.l.quality_score, p.l.last_quality_at,
      p.l.decay_per_hour, p.l.produced_at, p.l.expires_at, p.l.cultivar_code, p.l.harvest_season, JSON.stringify({ ...p.l.attributes, containerId: p.container.id, formatId: p.f.id, packaged: 'direct_transfer' })]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [i.worldId, i.companyId, ev, out.id, qty, value.toString(), Math.max(0, Math.min(100, Number(p.l.quality_score))).toFixed(4), i.now]);
    await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$3,$4,$5), ($2,$3,1,'unit')`, [p.l.id, cLot.id, out.id, qty, p.l.unit]);
    await tx.query(`UPDATE pkg_containers SET status = 'full', uses = uses + 1, book_value = 0, version = version + 1 WHERE id = $1`, [p.container.id]);
    await tx.query(`INSERT INTO pkg_container_events(container_id, company_id, at, kind, lot_id, detail) VALUES ($1,$2,$3,'filled',$4,$5)`, [p.container.id, i.companyId, i.now, out.id, JSON.stringify({ key: i.idempotencyKey, sourceLotId: p.l.id, quantity: qty, valueEur: value.toFixed(4) })]);
    return { created: true, containerId: p.container.id, lotId: out.id, totalEur: money(value), transferEur: money(p.cost) };
  });
}

// ------------------------------------------------------------------------------------------------ OE-004 inventario fisico
export async function siteInventory(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const s = await siteFor(q, worldId, companyId, siteId);
  const lots = await many<SrcLot & { loc_name: string; wip_job: boolean; maturing: boolean }>(q, `SELECT l.id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at, l.decay_per_hour::text,
      l.produced_at, l.expires_at, l.cultivar_code, l.harvest_season, l.attributes, l.status::text AS status, st.type AS loc_type, st.name AS loc_name, $2::uuid AS site_id,
      EXISTS (SELECT 1 FROM inventory_reservations r JOIN ind_jobs j ON j.id::text = r.source_id WHERE r.lot_id = l.id AND r.state = 'active' AND r.source_type = 'ind_job' AND j.status = 'running') AS wip_job,
      EXISTS (SELECT 1 FROM ind_silo_tanks t WHERE t.location_id = l.location_id AND t.status = 'maturing') AS maturing
     FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id LEFT JOIN ind_assets a ON a.id = st.asset_ref
    WHERE l.company_id = $1 AND l.status = 'available' AND (a.site_id = $2 OR st.site_ref = $2 OR (st.type = 'intake_queue' AND st.name = 'Coda ' || $2::text))
    ORDER BY l.product_code, l.produced_at, l.id`, [companyId, s.id]);
  const rows = lots.map((l) => {
    const qty = Number(l.quantity); const res = Number(l.reserved_quantity);
    const qNow = l.product_code === 'FRESH_OLIVES' ? decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, now)
      : l.product_code === 'TABLE_OLIVES' && l.attributes.method && !l.attributes.wip && !l.maturing ? tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), (now.getTime() - l.produced_at.getTime()) / H_MS) : Number(l.quality_score);
    const wip = l.wip_job || l.maturing || !!l.attributes.wip;
    return { id: l.id, location: { id: l.location_id, type: l.loc_type, name: l.loc_name }, product: l.product_code, category: l.category_code, cultivar: l.cultivar_code, unit: l.unit, quantity: qty,
      available: wip ? 0 : Math.max(0, qty - res), reserved: wip ? 0 : res, inProcess: wip ? qty : 0, bookValueEur: money(D(l.book_value)), unitCost: qty > 0 ? Number(l.book_value) / qty : 0, q: Number(qNow.toFixed(2)),
      producedAt: l.produced_at.toISOString(), expiresAt: l.expires_at?.toISOString() ?? null, containerId: (l.attributes.containerId as string | undefined) ?? null };
  });
  const transit = await many<{ id: string; sku: string; units: number; total_eur: string; deliver_at: Date; places: number }>(q, `SELECT id, sku, units, total_eur::text, deliver_at, places FROM pkg_orders WHERE site_id = $1 AND status = 'in_transit' ORDER BY deliver_at`, [s.id]);
  return { siteId: s.id, districtId: s.district_id, warehouse: { ...(await warehouseState(q, w, s.id)) }, lots: rows,
    inTransit: transit.map((t) => ({ orderId: t.id, sku: t.sku, units: t.units, valueEur: t.total_eur, eta: t.deliver_at.toISOString(), reservedPlaces: t.places })),
    totals: { available: rows.reduce((a, r) => a + (r.available > 0 ? 1 : 0), 0), inProcess: rows.filter((r) => r.inProcess > 0).length, inTransit: transit.length },
    notes: ['Ordine FIFO per data d’ingresso; il consumo del packaging segue lo stesso ordine.', 'In lavorazione: lotti impegnati da un lavoro in corso, vasche in maturazione e Californiana prima della sterilizzazione.', 'Fusti e IBC stanno all’esterno implicito: nessun posto pallet.'] };
}
/** Costo storico FIFO dei materiali per una distinta (OE-069), senza scaricare: disponibilità reale e mancanze. */
export async function bomHistoricalCost(q: Queryable, siteId: string, needs: Record<string, number>) {
  const stock = await pkgStock(q, siteId);
  const out: Record<string, { units: number; costEur: string; shortUnits: number }> = {}; let total = D(0); let short = false;
  for (const [sku, units] of Object.entries(needs)) {
    if (units <= 0) continue;
    const f = fifoCost(stock.filter((x) => x.sku === sku).map((x) => ({ id: x.id, quantity: D(x.quantity).minus(x.reserved_quantity), bookValue: D(x.book_value).times(D(x.quantity).minus(x.reserved_quantity)).div(x.quantity) })), units);
    out[sku] = { units, costEur: money(f.costEur), shortUnits: f.shortUnits.toNumber() }; total = total.plus(f.costEur); if (f.shortUnits.gt(0)) short = true;
  }
  return { bySku: out, totalEur: money(total), complete: !short };
}

// ------------------------------------------------------------------------------------------------ OE-071 scadenze e scarto
export async function lotExpiry(q: Queryable, worldId: string, companyId: string, lotId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const l = await maybeOne<SrcLot>(q, `SELECT l.id, l.location_id, l.product_code, l.category_code, l.unit::text AS unit, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.quality_score::text, l.last_quality_at, l.decay_per_hour::text, l.produced_at, l.expires_at,
      l.cultivar_code, l.harvest_season, l.attributes, l.status::text AS status, st.type AS loc_type, NULL::uuid AS site_id FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id WHERE l.id = $1 AND l.company_id = $2`, [lotId, companyId]);
  if (!l) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
  const ageH = (now.getTime() - l.produced_at.getTime()) / H_MS;
  const base = { id: l.id, product: l.product_code, category: l.category_code, cultivar: l.cultivar_code, quantity: Number(l.quantity), unit: l.unit, bookValueEur: l.book_value, status: l.status, ageRealH: ageH, ageMonths: ageH / w.clock.monthRealH.toNumber(), expiresAt: l.expires_at?.toISOString() ?? null };
  if (l.product_code === 'TABLE_OLIVES' && l.attributes.method && !l.attributes.wip) {
    const e = tableExpiry(w.reg, w.clock, String(l.attributes.method), l.produced_at, l.expires_at, now);
    const qNow = tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), ageH);
    return { ...base, kind: 'table', q: qNow, qSnapshot: Number(l.attributes.qSnapshot ?? l.quality_score), class: null, expiry: e, scrap: e.state === 'expired' && l.status === 'available' ? { allowed: true, writeOffEur: l.book_value } : { allowed: false, reason: e.state === 'expired' ? 'Lotto non disponibile' : 'Scarto solo a scadenza raggiunta' },
      notes: ['Sconto per mese oltre la soglia del metodo; la scadenza blocca vendita e uso (FEFO).', 'Nessun rinnovo di scadenza con travaso o confezionamento.'] };
  }
  if (l.product_code === 'OIL') {
    return { ...base, kind: 'oil', q: Number(l.quality_score), qSnapshot: Number(l.quality_score), class: (l.attributes.cls as string | undefined) ?? null, expiry: { state: l.expires_at ? (now >= l.expires_at ? 'expired' : 'ok') : 'no_expiry', discount: 0 },
      scrap: { allowed: false, reason: 'Olio sfuso: declassamento automatico per analisi (OE-066); scadenza di confezione dal registro con il confezionamento' }, notes: ['Classe e Q dall’analisi del server con la conservazione reale (OE-066).'] };
  }
  return { ...base, kind: 'other', q: Number(l.quality_score), qSnapshot: null, class: null, expiry: { state: l.expires_at ? (now >= l.expires_at ? 'expired' : 'ok') : 'no_expiry', discount: 0 }, scrap: { allowed: false, reason: 'Nessuna scadenza per questo lotto' }, notes: [] };
}
/** Scarto contabile di un lotto mensa scaduto (Master §7 «scadenza blocca vendita e uso … scarto contabile»): una volta, idempotente. */
export async function scrapExpiredLot(pool: pg.Pool, i: { worldId: string; companyId: string; lotId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const l = await maybeOne<{ id: string; product_code: string; quantity: string; reserved_quantity: string; book_value: string; status: string; produced_at: Date; expires_at: Date | null; attributes: Record<string, unknown> }>(tx,
      `SELECT id, product_code, quantity::text, reserved_quantity::text, book_value::text, status::text AS status, produced_at, expires_at, attributes FROM inventory_lots WHERE id = $1 AND company_id = $2 FOR UPDATE`, [i.lotId, i.companyId]);
    if (!l) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
    if (l.status !== 'available') return { scrapped: false };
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
  return { inbound: rows.map((r) => ({ id: r.id, kind: 'acquisto packaging', origin: `Fornitore ${r.supplier_tier}`, destination: { siteId: r.site_id, districtId: r.district_id }, goods: `${r.sku} × ${r.units}`, valueEur: r.total_eur, orderedAt: r.ordered_at.toISOString(), eta: r.deliver_at.toISOString(), reservedPlaces: r.places })),
    outbound: [], blocked: [P0_BLOCKS.shipping, P0_BLOCKS.tare], notes: ['La merce in transito non è utilizzabile né vendibile; i posti di destinazione sono già riservati.'] };
}
export async function containersView(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId);
  const cs = await many<{ id: string; serial: string; site_id: string; district_id: string; format_id: string; status: string; purchase_eur: string; uses: number; acquired_at: Date; lot_id: string | null; lot_qty: string | null; lot_value: string | null; product: string | null; lot_unit: string | null }>(q,
    `SELECT c.id, c.serial::text, c.site_id, s.district_id, c.format_id, c.status, c.purchase_eur::text, c.uses, c.acquired_at, l.id AS lot_id, l.quantity::text AS lot_qty, l.book_value::text AS lot_value, l.product_code AS product, l.unit AS lot_unit
       FROM pkg_containers c JOIN ind_sites s ON s.id = c.site_id LEFT JOIN inventory_lots l ON l.location_id = c.location_id AND l.status = 'available' AND l.product_code <> 'CONTAINER'
      WHERE c.company_id = $1 AND c.world_id = $2 ORDER BY c.format_id, c.acquired_at, c.serial`, [companyId, worldId]);
  const ev = await many<{ container_id: string; at: Date; kind: string; detail: Record<string, unknown> }>(q, `SELECT container_id, at, kind, detail FROM pkg_container_events WHERE company_id = $1 ORDER BY at, id`, [companyId]);
  const pos = seasonPosition(w.clock, w.epoch, new Date());
  return {
    containers: cs.map((c) => ({ id: c.id, serial: c.serial, siteId: c.site_id, districtId: c.district_id, formatId: c.format_id, status: c.status, ownership: 'proprio', purchaseEur: Number(c.purchase_eur).toFixed(2), uses: c.uses,
      content: c.lot_id ? { lotId: c.lot_id, product: c.product, quantity: Number(c.lot_qty), unit: c.lot_unit, valueEur: c.lot_value } : null, acquiredAt: c.acquired_at.toISOString(),
      history: ev.filter((e) => e.container_id === c.id).map((e) => ({ at: e.at.toISOString(), kind: e.kind })) })),
    returns: { weekday: w.reg.param<string>('clock.empty_return_weekday'), blocked: P0_BLOCKS.returns, contracts: [] },
    reuse: { referenceUses: w.reg.param<number>('packaging.container_reuse_reference_uses'), blocked: P0_BLOCKS.cleaning },
    seasonNo: pos.season,
    notes: ['Fusti e IBC: contenitori autonomi interi, all’esterno implicito; acquisto senza sconto packaging.', 'Il contenitore ceduto con la merce trasferisce il suo costo intero al lotto una sola volta; la cessione avviene con la vendita (M06).'],
  };
}
