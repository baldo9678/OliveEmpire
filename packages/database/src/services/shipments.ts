import { farmEquipment, products } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { roundQty, type ShipmentKind } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { currentQuality, type LotRow } from './inventory';
import { notify } from './outbox';
import { scheduleEvent } from './scheduler';

/**
 * v3.5.3 consolidato §13 — spedizioni con arrivo programmato al minuto, indipendente dai tick produttivi.
 * Alla partenza la merce è già nel lotto del destinatario con stato `in_transit`: occupa lo spazio della destinazione
 * (riserva preventiva), si deteriora secondo il tempo, ma non si vende né si lavora. L'arrivo è idempotente: la rende
 * disponibile o la unisce al lotto del silos indicato (miscela compatibile).
 */
export interface DispatchInput {
  worldId: string; companyId: string; kind: ShipmentKind; source: string; sourceRef: string; fromRegion: string; toLocationId: string;
  km: number; pallets: number; ownPallets?: number; vehicleAssetId?: string | null; cost: string; lotIds: string[];
  /** lotto in transito → output_key del lotto a destinazione in cui unirlo all'arrivo (silos). */
  mergeInto?: Record<string, string>;
  at: Date; minutes: number; vehicleFreeAt?: Date | null;
}

export async function dispatchShipment(tx: Tx, i: DispatchInput) {
  const arriveAt = new Date(i.at.getTime() + Math.round(i.minutes * 60_000));
  const s = await one<{ id: string }>(tx, `INSERT INTO shipments(world_id, company_id, kind, source, source_ref, from_region, to_location_id, distance_km,
      pallets, own_pallets, vehicle_asset_id, cost, lot_ids, merge_into, depart_at, arrive_at, vehicle_free_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
  [i.worldId, i.companyId, i.kind, i.source, i.sourceRef, i.fromRegion, i.toLocationId, Math.round(i.km), i.pallets, i.ownPallets ?? 0,
    i.vehicleAssetId ?? null, i.cost, i.lotIds, JSON.stringify(i.mergeInto ?? {}), i.at, arriveAt, i.vehicleFreeAt ?? null]);
  await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'SHIPMENT_ARRIVAL', executeAt: arriveAt,
    payload: { shipmentId: s.id }, idempotencyKey: `shipment:${s.id}` });
  return { shipmentId: s.id, arriveAt };
}

/** Arrivo: idempotente (riavvio, doppia consegna dell'evento) e senza perdita di merce. */
export async function arriveShipment(tx: Tx, shipmentId: string, at: Date) {
  const s = await maybeOne<{ id: string; world_id: string; company_id: string; status: string; lot_ids: string[]; merge_into: Record<string, string>; kind: string; source: string }>(tx,
    'SELECT id, world_id, company_id, status, lot_ids, merge_into, kind, source FROM shipments WHERE id = $1 FOR UPDATE', [shipmentId]);
  if (!s || s.status !== 'in_transit') return;
  for (const id of s.lot_ids) {
    const lot = await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE id = $1 FOR UPDATE`, [id]);
    if (!lot || lot.status !== 'in_transit') continue;
    const key = s.merge_into[id];
    const target = key ? await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE output_key = $1 AND status = 'available' AND id <> $2 FOR UPDATE`, [key, id]) : null;
    if (target) {
      const q0 = currentQuality(target, at); const q1 = currentQuality(lot, at);
      const qty = roundQty(Number(target.quantity) + Number(lot.quantity));
      const q = (q0 * Number(target.quantity) + q1 * Number(lot.quantity)) / qty;
      await tx.query(`UPDATE inventory_lots SET quantity = $2, book_value = book_value + $3, quality_score = $4, last_quality_at = $5 WHERE id = $1`,
        [target.id, qty, lot.book_value, q.toFixed(4), at]);
      await tx.query(`UPDATE inventory_lots SET quantity = 0, book_value = 0, status = 'depleted', output_key = NULL WHERE id = $1`, [lot.id]);
      await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [lot.id, target.id, lot.quantity, lot.unit]);
    } else {
      await tx.query(`UPDATE inventory_lots SET status = 'available', output_key = coalesce($2, output_key) WHERE id = $1`, [lot.id, key ?? null]);
    }
  }
  await tx.query(`UPDATE shipments SET status = 'arrived', arrived_at = $2 WHERE id = $1`, [s.id, at]);
  await notify(tx, { worldId: s.world_id, companyId: s.company_id, type: 'SHIPMENT_ARRIVED', message: 'Merce arrivata a destinazione: ora è utilizzabile.', payload: { shipmentId: s.id } });
}

/** Mezzo proprio (autocarro) libero all'istante: non impegnato da un'altra spedizione fino al rientro. */
export async function freeVehicle(q: Queryable, companyId: string, at: Date): Promise<{ id: string; capacity: number } | null | 'busy'> {
  const trucks = await many<{ id: string; condition: string; state: string; available_at: Date | null }>(q, `SELECT id, condition, state, available_at FROM company_assets
    WHERE company_id = $1 AND kind = 'farm' AND asset_code = 'truck' AND status = 'installed' ORDER BY acquired_at, id`, [companyId]);
  const cap = farmEquipment.find((e) => e.code === 'truck')?.capacity ?? 0;
  if (!trucks.length) return null;
  for (const t of trucks) {
    const busy = await maybeOne(q, `SELECT 1 FROM shipments WHERE vehicle_asset_id = $1 AND coalesce(vehicle_free_at, arrive_at) > $2
      UNION ALL SELECT 1 FROM operations WHERE type = 'transfer' AND payload->>'vehicleAssetId' = $1::text AND (payload->>'vehicleFreeAt')::timestamptz > $2 LIMIT 1`, [t.id, at]);
    if (!busy && t.state !== 'broken' && t.state !== 'maintenance' && (!t.available_at || new Date(t.available_at) <= at)) return { id: t.id, capacity: cap };
  }
  return 'busy';
}

export async function shipmentsOf(q: Queryable, companyId: string) {
  return many<{ id: string; kind: string; source: string; distance_km: number; pallets: number; cost: string; depart_at: Date; arrive_at: Date; status: string }>(q,
    `SELECT id, kind, source, distance_km, pallets, cost, depart_at, arrive_at, status FROM shipments WHERE company_id = $1 ORDER BY depart_at DESC LIMIT 50`, [companyId]);
}

export const assertNotInTransit = (lot: { status: string }) => {
  if (lot.status === 'in_transit') throw new DomainError('RESOURCE_BUSY', 'La merce è ancora in viaggio: sarà utilizzabile all’arrivo');
};

/** Merce in viaggio dell'azienda (visibile ma non utilizzabile), con destinazione e arrivo previsto. */
export async function inTransitLots(q: Queryable, companyId: string) {
  const rows = await many<{ id: string; product_code: string; unit: string; quantity: string; book_value: string; location_name: string; arrive_at: Date; kind: string; distance_km: number; pallets: number; cost: string }>(q,
    `SELECT l.id, l.product_code, l.unit, l.quantity, l.book_value, s.name AS location_name, sh.arrive_at, sh.kind, sh.distance_km, sh.pallets, sh.cost
       FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id
       JOIN shipments sh ON l.id = ANY(sh.lot_ids) AND sh.status = 'in_transit'
      WHERE l.company_id = $1 AND l.status = 'in_transit' ORDER BY sh.arrive_at`, [companyId]);
  return rows.map((r) => ({ lotId: r.id, productCode: r.product_code, productName: products.find((p) => p.code === r.product_code)?.name ?? r.product_code, unit: r.unit, quantity: Number(r.quantity), bookValue: r.book_value, destination: r.location_name,
    arriveAt: new Date(r.arrive_at).toISOString(), kind: r.kind, km: r.distance_km, pallets: r.pallets, transportCost: r.cost }));
}
