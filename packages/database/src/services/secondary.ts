import { credit, decayPerHour, logistics, products, secondaryMarket, transportClass, transportTariffs, OIL_ORIGINS } from '@olive/balance';
import { DomainError } from '@olive/shared';
import {
  D, baseSpec, fundamentalPrice, marketFee, roundCent, roundQty, splitSpec, specKeyOf, toMoneyString, tradable, type Decimal,
  splitOilSpec, commercialMinutes, palletPrice, palletsOf, regionDistanceKm,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds, reserveCash, consumeReservation, releaseReservation } from './context';
import { currentQuality, locationUsageKg, type LotRow } from './inventory';
import { releaseContainerWithGoods } from './containers';
import { recordRevenue } from './finance';
import { postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';
import { scheduleEvent } from './scheduler';
import { dispatchShipment } from './shipments';

/**
 * Mercato secondario multiplayer (§13): order book per specifica fungibile, priorità prezzo-tempo,
 * esecuzione al prezzo dell'ordine già presente, esecuzioni parziali, commissione 0,5% per
 * controparte, prenotazione di merce (ordini di vendita) e di cassa (ordini di acquisto).
 * Solo semilavorati e prodotti finiti conformi: niente olive fresche, terreni o macchine.
 */

export interface OrderRow {
  id: string; seq: string; world_id: string; company_id: string; side: 'buy' | 'sell'; product_code: string; spec_key: string; unit: string;
  limit_price: string; original_quantity: string; remaining_quantity: string; min_quality: string; lot_id: string | null;
  destination_location_id: string | null; status: string; created_at: Date; expires_at: Date;
}

const productOf = (code: string) => {
  const p = products.find((x) => x.code === code);
  if (!p) throw new Error(`Prodotto sconosciuto ${code}`);
  return p;
};
/** Massa trasportata in kg: litri × densità, unità × peso unitario. */
const massKg = (productCode: string, qty: number) => (productOf(productCode).unit === 'l' ? qty * 0.915 : qty * productOf(productCode).kgPerUnit);

export async function locationRegion(q: Queryable, id: string) {
  return one<{ id: string; type: string; company_id: string; capacity: string; unit: string; facility_id: string | null; region_id: string; region_code: string; status: string | null }>(q,
    `SELECT s.id, s.type, s.company_id, s.capacity, s.unit, s.facility_id, coalesce(f.region_id, p.region_id, s.region_id) AS region_id, r.code AS region_code,
            f.status::text AS status
       FROM storage_locations s LEFT JOIN facilities f ON f.id = s.facility_id LEFT JOIN land_plots p ON p.id = s.plot_id
       LEFT JOIN regions r ON r.id = coalesce(f.region_id, p.region_id, s.region_id) WHERE s.id = $1`, [id]);
}

/**
 * v3.5.3 §13 — trasporto commerciale a carico di chi compra: pallet interi del formato × prezzo per pallet alla distanza di gioco
 * fra le zone, tempo reale della fascia. Sostituisce le classi locale/nazionale/europeo/Mediterraneo del catalogo v3.0.
 */
export function commercialTransport(productCode: string, qty: number, fromRegionCode: string, toRegionCode: string) {
  const km = regionDistanceKm(fromRegionCode, toRegionCode);
  const pallets = palletsOf(productCode, productOf(productCode).unit as 'kg' | 'l' | 'unit', qty);
  return { km, pallets, cost: roundCent(D(palletPrice(km)).times(pallets)), minutes: commercialMinutes(km) };
}
/** Compatibilità: costo del trasporto commerciale (a pallet) di una quantità fra due zone. */
export function transportCost(fromRegionCode: string, toRegionCode: string, _grossKg: number, productCode = 'oil_bulk', qty = _grossKg): Decimal {
  return commercialTransport(productCode, qty, fromRegionCode, toRegionCode).cost;
}
/** Costo massimo possibile (riserve di cassa degli ordini di acquisto): tariffa continentale per pallet. */
export const worstTransportCost = (productCode: string, qty: number) => {
  const nodes = logistics.palletPriceNodes;
  return roundCent(D(nodes[nodes.length - 1]![1]).times(palletsOf(productCode, productOf(productCode).unit as 'kg' | 'l' | 'unit', qty)));
};
export const grossKgOf = (productCode: string, qty: number) => massKg(productCode, qty);

/** Il ricevente deve essere un'ubicazione adatta al prodotto (silos per l'olio sfuso). */
async function assertDestination(q: Queryable, companyId: string, productCode: string, locationId: string) {
  const loc = await locationRegion(q, locationId);
  if (loc.company_id !== companyId) throw new DomainError('VALIDATION_ERROR', 'Destinazione non valida');
  if (loc.status !== null && loc.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Lo stabilimento di destinazione è in costruzione');
  const need = tradable(productCode)!.destination;
  if (loc.type !== need && loc.type !== 'npc_depot') {
    throw new DomainError('VALIDATION_ERROR', need === 'silo' ? 'L’olio sfuso si riceve in un silos' : 'La merce si riceve nel magazzino di uno stabilimento');
  }
  return loc;
}

export interface PlaceOrderInput {
  worldId: string; companyId: string; side: 'buy' | 'sell'; quantity: number; limitPrice: string;
  lotId?: string; specKey?: string; minQuality?: number; destinationLocationId?: string; expiresInHours?: number; at: Date; actor: string;
}

/** Riserva massima di cassa per un ordine di acquisto: prezzo limite + commissione + trasporto più caro. */
export function buyReservation(specKey: string, qty: number, limitPrice: string): Decimal {
  const gross = D(limitPrice).times(qty);
  const transport = worstTransportCost(splitSpec(specKey).product, qty);
  return roundCent(gross.plus(marketFee(roundCent(gross))).plus(transport)).plus('0.01');
}

export async function placeOrder(tx: Tx, i: PlaceOrderInput): Promise<{ orderId: string; status: string; trades: TradeResult[] }> {
  if (!(i.quantity > 0)) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
  if (!(D(i.limitPrice).gt(0))) throw new DomainError('VALIDATION_ERROR', 'Il prezzo deve essere positivo');
  const hours = Math.min(secondaryMarket.maxOrderHours, Math.max(1, i.expiresInHours ?? secondaryMarket.defaultOrderHours));
  const expiresAt = new Date(i.at.getTime() + hours * 3600_000);
  let specKey: string; let unit: string; let lotId: string | null = null; let dest: string | null = null;
  const qty = roundQty(i.quantity);

  if (i.side === 'sell') {
    if (!i.lotId) throw new DomainError('VALIDATION_ERROR', 'Seleziona il lotto da vendere');
    const lot = await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE id = $1 AND company_id = $2 AND status = 'available' FOR UPDATE`, [i.lotId, i.companyId]);
    if (!lot) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
    if (lot.product_code === 'olive_fresh') throw new DomainError('CONTRACT_INELIGIBLE', 'Le olive fresche si vendono solo al mercato ufficiale');
    const key = specKeyOf(lot, currentQuality(lot, i.at));
    if (!key) throw new DomainError('CONTRACT_INELIGIBLE', 'Prodotto non negoziabile sul mercato secondario (non conforme o non ammesso)');
    if (productOf(lot.product_code).unit === 'unit' && !Number.isInteger(qty)) throw new DomainError('VALIDATION_ERROR', 'Le confezioni si vendono a unità intere');
    const free = Number(lot.quantity) - Number(lot.reserved_quantity);
    if (qty > free + 1e-9) throw new DomainError('NO_STOCK', 'Quantità non disponibile nel lotto', { available: roundQty(free) });
    // Anti-svuotamento (§17): un'azienda in crisi non vende sotto l'80% del prezzo di riferimento.
    const st = await one<{ status: string }>(tx, 'SELECT status FROM companies WHERE id = $1', [i.companyId]);
    if (['distress', 'restructuring', 'liquidation'].includes(st.status)) {
      const ref = await maybeOne<{ price: string }>(tx, `SELECT price FROM npc_reference_prices WHERE world_id = $1 AND spec_key = $2 ORDER BY quote_time DESC LIMIT 1`, [i.worldId, key]);
      const floor = D(ref?.price ?? fundamentalPrice(key)).times(credit.distressMinPriceShare);
      if (D(i.limitPrice).lt(floor)) throw new DomainError('CONTRACT_INELIGIBLE', `Azienda in crisi: prezzo minimo € ${floor.toFixed(2)} (80% del riferimento)`);
    }
    await tx.query('UPDATE inventory_lots SET reserved_quantity = reserved_quantity + $2 WHERE id = $1', [lot.id, qty]);
    specKey = key; unit = lot.unit; lotId = lot.id;
  } else {
    if (!i.specKey) throw new DomainError('VALIDATION_ERROR', 'Specifica il prodotto da acquistare');
    const { product, spec } = splitSpec(i.specKey);
    const p = tradable(product);
    const sp = splitOilSpec(baseSpec(spec).spec);
    // Olio: grado più origine; un'origine non premium non ha i gradi premium/eccezionale (decisione del 27/11/2026).
    const validOil = p?.specBy !== 'oilClass' || (sp.origin !== null && (OIL_ORIGINS[sp.origin].premium || !['evo_premium', 'evo_exceptional'].includes(sp.grade)));
    if (!p || !(p.specs as readonly string[]).includes(sp.grade) || !validOil) throw new DomainError('CONTRACT_INELIGIBLE', 'Prodotto non negoziabile sul mercato secondario');
    if (!i.destinationLocationId) throw new DomainError('VALIDATION_ERROR', 'Scegli dove ricevere la merce');
    const loc = await assertDestination(tx, i.companyId, product, i.destinationLocationId);
    if (loc.type === 'silo') {
      // Un silos contiene un solo lotto: si può acquistare olio della stessa classe da aggiungere al lotto presente (miscela compatibile, §11).
      const content = await many<LotRow>(tx, `SELECT * FROM inventory_lots WHERE location_id = $1 AND status IN ('available','in_transit')`, [loc.id]);
      if (content.some((l) => specKeyOf(l, currentQuality(l, i.at)) !== i.specKey)) throw new DomainError('RESOURCE_BUSY', 'Il silos contiene olio di un’altra classe: scegline uno vuoto o della stessa classe');
    }
    if (productOf(product).unit === 'unit' && !Number.isInteger(qty)) throw new DomainError('VALIDATION_ERROR', 'Le confezioni si acquistano a unità intere');
    specKey = i.specKey; unit = productOf(product).unit; dest = loc.id;
  }

  const order = await one<{ id: string }>(tx,
    `INSERT INTO market_orders(world_id, company_id, side, product_code, spec_key, unit, limit_price, original_quantity, remaining_quantity, min_quality,
       lot_id, destination_location_id, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [i.worldId, i.companyId, i.side, splitSpec(specKey).product, specKey, unit, D(i.limitPrice).toFixed(6), qty, Math.max(0, Math.min(100, i.minQuality ?? 0)),
     lotId, dest, i.at, expiresAt]);
  if (i.side === 'buy') {
    await reserveCash(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'market_order', sourceId: order.id, amount: buyReservation(specKey, qty, i.limitPrice) });
  }
  await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'SECONDARY_MATCH', executeAt: expiresAt,
    payload: { orderId: order.id, action: 'expire' }, idempotencyKey: `order-expire:${order.id}` });
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'MARKET_ORDER_PLACED', aggregateType: 'market_order', aggregateId: order.id,
    payload: { side: i.side, specKey, quantity: qty, limitPrice: i.limitPrice }, actor: i.actor });
  const trades = await matchOrder(tx, order.id, i.at);
  const final = await one<{ status: string }>(tx, 'SELECT status FROM market_orders WHERE id = $1', [order.id]);
  return { orderId: order.id, status: final.status, trades };
}

export interface TradeResult { arriveAt?: string; pallets?: number; tradeId: string; quantity: number; price: string; gross: string; buyerFee: string; sellerFee: string; transport: string }

const isLive = (o: OrderRow, at: Date) => (o.status === 'open' || o.status === 'partially_filled') && new Date(o.expires_at).getTime() > at.getTime() && Number(o.remaining_quantity) > 1e-9;

/**
 * Abbina un ordine con il lato opposto del book (prezzo migliore, poi più vecchio). Le esecuzioni
 * della stessa specifica sono serializzate con un lock consultivo per mondo e specifica.
 */
export async function matchOrder(tx: Tx, orderId: string, at: Date): Promise<TradeResult[]> {
  const head = await one<{ world_id: string; spec_key: string }>(tx, 'SELECT world_id, spec_key FROM market_orders WHERE id = $1', [orderId]);
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`book:${head.world_id}:${head.spec_key}`]);
  const trades: TradeResult[] = [];
  for (let guard = 0; guard < 200; guard++) {
    const o = await one<OrderRow>(tx, 'SELECT * FROM market_orders WHERE id = $1 FOR UPDATE', [orderId]);
    if (!isLive(o, at)) break;
    const counters = await many<OrderRow>(tx,
      o.side === 'buy'
        ? `SELECT * FROM market_orders WHERE world_id = $1 AND spec_key = $2 AND side = 'sell' AND status IN ('open','partially_filled')
             AND limit_price <= $3 AND company_id <> $4 AND expires_at > $5 ORDER BY limit_price ASC, seq ASC LIMIT 50`
        : `SELECT * FROM market_orders WHERE world_id = $1 AND spec_key = $2 AND side = 'buy' AND status IN ('open','partially_filled')
             AND limit_price >= $3 AND company_id <> $4 AND expires_at > $5 ORDER BY limit_price DESC, seq ASC LIMIT 50`,
      [o.world_id, o.spec_key, o.limit_price, o.company_id, at]);
    let traded = false;
    for (const c of counters) {
      const buy = o.side === 'buy' ? o : c;
      const sell = o.side === 'sell' ? o : c;
      const t = await tryTrade(tx, buy.id, sell.id, D(c.limit_price), at);
      if (t) { trades.push(t); traded = true; break; }
    }
    if (!traded) break;
  }
  return trades;
}

/**
 * Esegue (se compatibile) uno scambio tra un ordine di acquisto e uno di vendita: qualità minima,
 * spazio a destinazione, stessa proprietà economica esclusa. Restituisce null se incompatibili.
 */
async function tryTrade(tx: Tx, buyId: string, sellId: string, price: Decimal, at: Date): Promise<TradeResult | null> {
  const [first, second] = [buyId, sellId].sort();
  const rows = await many<OrderRow>(tx, 'SELECT * FROM market_orders WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[first, second]]);
  const buy = rows.find((r) => r.id === buyId)!;
  const sell = rows.find((r) => r.id === sellId)!;
  if (!isLive(buy, at) || !isLive(sell, at) || buy.company_id === sell.company_id) return null;
  const lot = await one<LotRow>(tx, 'SELECT * FROM inventory_lots WHERE id = $1 FOR UPDATE', [sell.lot_id]);
  const quality = currentQuality(lot, at);
  if (lot.status !== 'available' || quality + 1e-9 < Number(buy.min_quality) || specKeyOf(lot, quality) !== buy.spec_key) return null;
  const dest = await locationRegion(tx, buy.destination_location_id!);
  await tx.query('SELECT id FROM storage_locations WHERE id = $1 FOR UPDATE', [dest.id]);
  let receivingKey = `trade:${buy.id}`;
  if (dest.type === 'silo') {
    // Un silos contiene un solo lotto: anche l'olio in arrivo conta (stessa classe), e gli arrivi si uniscono al lotto presente.
    const present = await many<LotRow>(tx, `SELECT * FROM inventory_lots WHERE location_id = $1 AND status = 'available'`, [dest.id]);
    const inbound = await many<LotRow>(tx, `SELECT * FROM inventory_lots WHERE location_id = $1 AND status = 'in_transit'`, [dest.id]);
    if (present.length > 1 || [...present, ...inbound].some((x) => specKeyOf(x, currentQuality(x, at)) !== buy.spec_key)) return null;
    receivingKey = `silo:${dest.id}:inbound`;
    if (present[0]) {
      if (!present[0].output_key) await tx.query('UPDATE inventory_lots SET output_key = $2 WHERE id = $1', [present[0].id, `silo:${dest.id}:${present[0].id}`]);
      receivingKey = present[0].output_key ?? `silo:${dest.id}:${present[0].id}`;
    }
  }
  const unit = productOf(sell.product_code).unit;
  const perUnitSpace = unit === 'l' ? 1 : unit === 'unit' ? productOf(sell.product_code).kgPerUnit : 1;
  const freeSpace = Math.max(0, Number(dest.capacity) - (await locationUsageKg(tx, dest.id)));
  let qty = Math.min(Number(buy.remaining_quantity), Number(sell.remaining_quantity), Number(lot.reserved_quantity), freeSpace / perUnitSpace);
  qty = unit === 'unit' ? Math.floor(qty + 1e-9) : roundQty(qty);
  if (qty <= 0) return null;

  const from = await locationRegion(tx, lot.location_id);
  const gross = roundCent(price.times(qty));
  const buyerFee = marketFee(gross);
  const sellerFee = marketFee(gross);
  const ship = commercialTransport(sell.product_code, qty, from.region_code, dest.region_code);
  const transport = ship.cost;
  const buyerCost = gross.plus(buyerFee).plus(transport);
  const eventId = `trade:${buy.id}:${sell.id}:${at.getTime()}:${Number(buy.remaining_quantity)}`;

  // Merce: uscita dal lotto del venditore (prenotato dall'ordine), entrata nel lotto del compratore.
  const total = Number(lot.quantity);
  const remaining = roundQty(total - qty);
  const value = remaining <= 1e-9 ? D(lot.book_value) : D(lot.book_value).times(qty).div(total).toDecimalPlaces(2);
  await tx.query(
    `UPDATE inventory_lots SET quantity = $2::numeric, reserved_quantity = GREATEST(0, reserved_quantity - $3::numeric), book_value = book_value - $4::numeric,
       quality_score = $5, last_quality_at = $6, status = CASE WHEN round($2::numeric, 6) <= 0 THEN 'depleted'::lot_status ELSE status END WHERE id = $1`,
    [lot.id, Math.max(0, remaining), qty, value.toFixed(4), quality.toFixed(4), at]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                  VALUES ($1,$2,$3,$4,'trade_out',$5,$6,$7,$8)`, [lot.world_id, lot.company_id, eventId, lot.id, -qty, value.negated().toFixed(4), quality.toFixed(4), at]);
  await releaseContainerWithGoods(tx, { lotId: lot.id, companyId: lot.company_id, at, eventId });

  // v3.5.3 §13: la merce parte subito (proprietà e costo al compratore) e arriva dopo il tempo della fascia: fino ad allora è
  // in transito nel lotto del compratore, occupa lo spazio di destinazione e non si vende né si lavora; all'arrivo si unisce al silos.
  const p = productOf(sell.product_code);
  const r = await one<{ id: string }>(tx,
    `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
       decay_per_hour, attributes, origin_region_id, cultivar_code, harvest_season, produced_at, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'in_transit') RETURNING id`,
    [buy.world_id, buy.company_id, dest.id, lot.product_code, lot.category_code, lot.unit, qty, buyerCost.toFixed(4), quality.toFixed(4), at,
     p.decay ? decayPerHour[p.decay as keyof typeof decayPerHour] : '0', JSON.stringify({ ...lot.attributes, purchasedOn: 'mercato_secondario' }),
     lot.origin_region_id, lot.cultivar_code, lot.harvest_season, lot.produced_at]);
  const buyerLotId = r.id;
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                  VALUES ($1,$2,$3,$4,'trade_in',$5,$6,$7,$8)`, [buy.world_id, buy.company_id, eventId, buyerLotId, qty, buyerCost.toFixed(4), quality.toFixed(4), at]);
  await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [lot.id, buyerLotId, qty, lot.unit]);

  // Contabilità: venditore (ricavo, commissione, costo del venduto) e compratore (rimanenze al costo pieno).
  const invAcc = p.account;
  const revAcc = tradable(sell.product_code)!.revenueAccount;
  const label = `${p.name} ${qty.toLocaleString('it-IT')} ${unit === 'l' ? 'l' : unit === 'unit' ? 'pz' : 'kg'} a € ${price.toFixed(2)}`;
  await postEntry(tx, { companyId: sell.company_id, eventId, postingKey: 'sale', effectiveAt: at, description: `Vendita sul mercato secondario: ${label}`,
    lines: [{ accountCode: '1000', debit: gross.minus(sellerFee).toFixed(2) }, ...(sellerFee.gt(0) ? [{ accountCode: '5450', debit: sellerFee.toFixed(2) }] : []),
      { accountCode: revAcc, credit: gross.toFixed(2) }] });
  await recordRevenue(tx, { companyId: sell.company_id, worldId: sell.world_id, amount: gross, at, eventId });
  if (value.gt(0)) {
    await postEntry(tx, { companyId: sell.company_id, eventId, postingKey: 'cogs', effectiveAt: at, description: `Costo del venduto: ${label}`,
      lines: [{ accountCode: '5000', debit: value.toFixed(2) }, { accountCode: invAcc, credit: value.toFixed(2) }] });
  }
  await postEntry(tx, { companyId: buy.company_id, eventId, postingKey: 'purchase', effectiveAt: at,
    description: `Acquisto sul mercato secondario: ${label} (commissione e trasporto inclusi)`,
    lines: [{ accountCode: invAcc, debit: buyerCost.toFixed(2) }, { accountCode: '1000', credit: buyerCost.toFixed(2) }] });
  await consumeReservation(tx, buy.company_id, 'market_order', buy.id, buyerCost);

  // Ordini.
  for (const o of [buy, sell]) {
    const left = roundQty(Number(o.remaining_quantity) - qty);
    const status = left <= 1e-9 ? 'filled' : 'partially_filled';
    await tx.query(`UPDATE market_orders SET remaining_quantity = $2, status = $3::order_status, closed_at = CASE WHEN $3 = 'filled' THEN $4::timestamptz ELSE NULL END WHERE id = $1`,
      [o.id, Math.max(0, left), status, at]);
    if (status === 'filled') await closeOrderReservations(tx, { ...o, remaining_quantity: '0' }, at);
  }
  const trade = await one<{ id: string }>(tx,
    `INSERT INTO market_trades(world_id, buy_order_id, sell_order_id, buyer_company_id, seller_company_id, product_code, spec_key, seller_lot_id, buyer_lot_id,
       quantity, unit, price, gross, buyer_fee, seller_fee, transport_cost, quality, executed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
    [buy.world_id, buy.id, sell.id, buy.company_id, sell.company_id, sell.product_code, sell.spec_key, lot.id, buyerLotId, qty, unit, price.toFixed(6),
     gross.toFixed(2), buyerFee.toFixed(2), sellerFee.toFixed(2), transport.toFixed(2), quality.toFixed(4), at]);
  await dispatchShipment(tx, { worldId: buy.world_id, companyId: buy.company_id, kind: 'commercial', source: 'trade', sourceRef: trade.id,
    fromRegion: from.region_code, toLocationId: dest.id, km: ship.km, pallets: ship.pallets, cost: transport.toFixed(2), lotIds: [buyerLotId],
    mergeInto: { [buyerLotId]: receivingKey }, at, minutes: ship.minutes });
  for (const [cid, role] of [[buy.company_id, 'acquisto'], [sell.company_id, 'vendita']] as const) {
    await writeOutbox(tx, { worldId: buy.world_id, companyId: cid, type: 'MARKET_TRADE', aggregateType: 'market_trade', aggregateId: trade.id,
      payload: { specKey: sell.spec_key, quantity: qty, price: price.toFixed(2), role }, actor: 'system:market' });
    await notify(tx, { worldId: buy.world_id, companyId: cid, type: 'MARKET_TRADE',
      message: `Mercato secondario, ${role} eseguita: ${label}.`, payload: { tradeId: trade.id } });
  }
  return { arriveAt: new Date(at.getTime() + ship.minutes * 60_000).toISOString(), pallets: ship.pallets, tradeId: trade.id, quantity: qty, price: price.toFixed(2), gross: gross.toFixed(2), buyerFee: buyerFee.toFixed(2), sellerFee: sellerFee.toFixed(2), transport: transport.toFixed(2) };
}

/** Rilascia merce o cassa non più impegnate da un ordine chiuso (eseguito, cancellato o scaduto). */
async function closeOrderReservations(tx: Tx, o: OrderRow, _at: Date) {
  if (o.side === 'sell') {
    const left = Number(o.remaining_quantity);
    if (left > 0) await tx.query('UPDATE inventory_lots SET reserved_quantity = GREATEST(0, reserved_quantity - $2) WHERE id = $1', [o.lot_id, left]);
  } else {
    await releaseReservation(tx, o.company_id, 'market_order', o.id);
  }
}

export async function cancelOrder(tx: Tx, i: { companyId: string; orderId: string; at: Date; reason?: 'cancelled' | 'expired' }) {
  const o = await maybeOne<OrderRow>(tx, 'SELECT * FROM market_orders WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.orderId, i.companyId]);
  if (!o) throw new DomainError('NOT_FOUND', 'Ordine inesistente');
  if (o.status !== 'open' && o.status !== 'partially_filled') return { status: o.status };
  const status = i.reason ?? 'cancelled';
  await tx.query(`UPDATE market_orders SET status = $2::order_status, closed_at = $3 WHERE id = $1`, [o.id, status, i.at]);
  await closeOrderReservations(tx, o, i.at);
  // Ritiro prima della scadenza: l'evento di scadenza non serve più.
  if (status === 'cancelled') {
    await tx.query(`UPDATE scheduled_events SET status = 'cancelled', completed_at = $3 WHERE world_id = $1 AND idempotency_key = $2 AND status = 'pending'`,
      [o.world_id, `order-expire:${o.id}`, i.at]);
  }
  await writeOutbox(tx, { worldId: o.world_id, companyId: o.company_id, type: status === 'expired' ? 'MARKET_ORDER_EXPIRED' : 'MARKET_ORDER_CANCELLED',
    aggregateType: 'market_order', aggregateId: o.id, payload: { remaining: o.remaining_quantity }, actor: status === 'expired' ? 'system:market' : `company:${o.company_id}` });
  return { status };
}

/**
 * Aggiorna in place un ordine aperto: prezzo, quantità residua e scadenza. Stessa semantica di un
 * ritiro seguito da un nuovo ordine (perde la priorità temporale, si riabbina subito), ma senza
 * creare un nuovo ordine, un nuovo evento di scadenza e nuove prenotazioni a ogni finestra.
 * Usato dagli NPC (I: ottimizzazione di NPC_DECISION).
 */
export async function amendOrder(
  tx: Tx, i: { companyId: string; orderId: string; quantity: number; limitPrice: string; expiresInHours: number; at: Date; actor: string },
): Promise<{ orderId: string; status: string; trades: TradeResult[] } | null> {
  const o = await maybeOne<OrderRow>(tx, 'SELECT * FROM market_orders WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.orderId, i.companyId]);
  if (!o || !isLive(o, i.at)) return null;
  if (!(D(i.limitPrice).gt(0))) throw new DomainError('VALIDATION_ERROR', 'Il prezzo deve essere positivo');
  let qty = roundQty(i.quantity);
  const remaining = Number(o.remaining_quantity);
  if (o.side === 'sell') {
    const lot = await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE id = $1 AND status = 'available' FOR UPDATE`, [o.lot_id]);
    if (!lot) return null;
    // Il lotto deve restare della stessa specifica (la qualità decade): altrimenti si ritira e si reinserisce.
    if (specKeyOf(lot, currentQuality(lot, i.at)) !== o.spec_key) return null;
    const free = Number(lot.quantity) - Number(lot.reserved_quantity);
    qty = Math.min(qty, roundQty(remaining + free));
    if (o.unit === 'unit') qty = Math.floor(qty + 1e-9);
    if (qty <= 0) return null;
    const delta = roundQty(qty - remaining);
    if (delta !== 0) await tx.query('UPDATE inventory_lots SET reserved_quantity = GREATEST(0, reserved_quantity + $2) WHERE id = $1', [lot.id, delta]);
  } else {
    if (o.unit === 'unit') qty = Math.floor(qty + 1e-9);
    if (qty <= 0) return null;
    const need = buyReservation(o.spec_key, qty, i.limitPrice);
    const res = await maybeOne<{ id: string; amount: string }>(tx,
      `SELECT id, amount FROM cash_reservations WHERE company_id = $1 AND source_type = 'market_order' AND source_id = $2 AND state = 'active' FOR UPDATE`, [o.company_id, o.id]);
    const have = D(res?.amount ?? 0);
    if (need.gt(have)) await assertFunds(tx, o.company_id, need.minus(have));
    if (res) await tx.query('UPDATE cash_reservations SET amount = $2 WHERE id = $1', [res.id, toMoneyString(need)]);
    else await reserveCash(tx, { worldId: o.world_id, companyId: o.company_id, sourceType: 'market_order', sourceId: o.id, amount: need });
  }
  const hours = Math.min(secondaryMarket.maxOrderHours, Math.max(1, i.expiresInHours));
  const expiresAt = new Date(i.at.getTime() + hours * 3600_000);
  const filled = Number(o.original_quantity) - remaining;
  await tx.query(
    `UPDATE market_orders SET limit_price = $2, remaining_quantity = $3, original_quantity = $4, expires_at = $5,
       seq = nextval(pg_get_serial_sequence('market_orders', 'seq')) WHERE id = $1`,
    [o.id, D(i.limitPrice).toFixed(6), qty, roundQty(filled + qty), expiresAt]);
  await tx.query(`UPDATE scheduled_events SET execute_at = $3 WHERE world_id = $1 AND idempotency_key = $2 AND status = 'pending'`,
    [o.world_id, `order-expire:${o.id}`, expiresAt]);
  await writeOutbox(tx, { worldId: o.world_id, companyId: o.company_id, type: 'MARKET_ORDER_AMENDED', aggregateType: 'market_order', aggregateId: o.id,
    payload: { quantity: qty, limitPrice: i.limitPrice }, actor: i.actor });
  const trades = await matchOrder(tx, o.id, i.at);
  const final = await one<{ status: string }>(tx, 'SELECT status FROM market_orders WHERE id = $1', [o.id]);
  return { orderId: o.id, status: final.status, trades };
}

/** Handler SECONDARY_MATCH: scadenza di un ordine (rilascio di merce e cassa). */
export async function expireOrder(tx: Tx, orderId: string, at: Date) {
  const o = await maybeOne<OrderRow>(tx, 'SELECT * FROM market_orders WHERE id = $1', [orderId]);
  if (!o) return;
  await cancelOrder(tx, { companyId: o.company_id, orderId, at, reason: 'expired' });
}

// ---------------------------------------------------------------- letture

/** Book pubblico aggregato per specifica: offerte con qualità, origine e regione di partenza. */
export async function orderBook(q: Queryable, worldId: string, at: Date, specKey?: string) {
  const orders = await many<OrderRow & { company_name: string; is_npc: boolean; quality_score: string | null; last_quality_at: Date | null; decay_per_hour: string | null;
    attributes: Record<string, unknown> | null; region_code: string | null }>(q,
    `SELECT o.*, c.name AS company_name, c.is_npc, l.quality_score, l.last_quality_at, l.decay_per_hour, l.attributes,
            rg.code AS region_code
       FROM market_orders o JOIN companies c ON c.id = o.company_id
       LEFT JOIN inventory_lots l ON l.id = o.lot_id
       LEFT JOIN storage_locations s ON s.id = coalesce(l.location_id, o.destination_location_id)
       LEFT JOIN facilities f ON f.id = s.facility_id LEFT JOIN land_plots p ON p.id = s.plot_id
       LEFT JOIN regions rg ON rg.id = coalesce(f.region_id, p.region_id, s.region_id)
      WHERE o.world_id = $1 AND o.status IN ('open','partially_filled') AND o.expires_at > $2 ${specKey ? 'AND o.spec_key = $3' : ''}
      ORDER BY o.spec_key, o.side, CASE WHEN o.side = 'sell' THEN o.limit_price END ASC, CASE WHEN o.side = 'buy' THEN o.limit_price END DESC, o.seq`,
    specKey ? [worldId, at, specKey] : [worldId, at]);
  return orders.map((o) => ({
    id: o.id, side: o.side, specKey: o.spec_key, productCode: o.product_code, unit: o.unit, price: D(o.limit_price).toFixed(2), remaining: Number(o.remaining_quantity),
    minQuality: Number(o.min_quality), companyName: o.company_name, isNpc: o.is_npc, region: o.region_code, expiresAt: new Date(o.expires_at).toISOString(),
    quality: o.quality_score !== null ? Math.round(currentQuality({ quality_score: o.quality_score, last_quality_at: o.last_quality_at!, decay_per_hour: o.decay_per_hour! }, at) * 10) / 10 : null,
    origin: o.attributes ? { cultivars: o.attributes.cultivars ?? null, brand: o.attributes.brandName ?? null, packaging: o.attributes.packaging ?? null, acidityPct: o.attributes.acidityPct ?? null } : null,
  }));
}

export async function companyOrders(q: Queryable, companyId: string) {
  const rows = await many<OrderRow>(q, `SELECT * FROM market_orders WHERE company_id = $1 ORDER BY created_at DESC LIMIT 100`, [companyId]);
  return rows.map((o) => ({ id: o.id, side: o.side, specKey: o.spec_key, unit: o.unit, price: D(o.limit_price).toFixed(2), quantity: Number(o.original_quantity),
    remaining: Number(o.remaining_quantity), status: o.status, minQuality: Number(o.min_quality), createdAt: new Date(o.created_at).toISOString(), expiresAt: new Date(o.expires_at).toISOString() }));
}

export async function recentTrades(q: Queryable, worldId: string, companyId: string | null, limit = 50) {
  const rows = await many<{ id: string; spec_key: string; quantity: string; unit: string; price: string; gross: string; quality: string; executed_at: Date;
    buyer_company_id: string; seller_company_id: string; buyer_fee: string; seller_fee: string; transport_cost: string }>(q,
    `SELECT * FROM market_trades WHERE world_id = $1 ${companyId ? 'AND (buyer_company_id = $3 OR seller_company_id = $3)' : ''} ORDER BY executed_at DESC LIMIT $2`,
    companyId ? [worldId, limit, companyId] : [worldId, limit]);
  return rows.map((t) => ({ id: t.id, specKey: t.spec_key, quantity: Number(t.quantity), unit: t.unit, price: D(t.price).toFixed(2), gross: t.gross,
    quality: Number(t.quality), executedAt: new Date(t.executed_at).toISOString(),
    ...(companyId ? { role: t.buyer_company_id === companyId ? 'buy' : 'sell', fee: t.buyer_company_id === companyId ? t.buyer_fee : t.seller_fee,
      transport: t.buyer_company_id === companyId ? t.transport_cost : '0.00' } : {}) }));
}

export { toMoneyString };
