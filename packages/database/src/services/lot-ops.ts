import { decayPerHour, products } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { classifyOil, D, roundQty, type Decimal } from '@olive/simulation';
import { maybeOne, one, type Tx } from '../db';
import { facilityBio } from './certifications';
import { currentQuality, type LotRow } from './inventory';

/** Primitive di lotto condivise dai processi industriali e dai contenitori (v3.1). */
export const productOf = (code: string) => {
  const p = products.find((x) => x.code === code);
  if (!p) throw new Error(`Prodotto sconosciuto ${code}`);
  return p;
};

/** Consuma quantità prenotata da un lotto: quantità e prenotazione scendono insieme, valore proporzionale. */
export async function consumeReserved(tx: Tx, lot: LotRow, qty: number, at: Date, eventId: string): Promise<{ value: Decimal; quality: number }> {
  const fresh = await one<LotRow>(tx, 'SELECT * FROM inventory_lots WHERE id = $1 FOR UPDATE', [lot.id]);
  const total = Number(fresh.quantity);
  const remaining = roundQty(total - qty);
  if (remaining < -1e-6 || qty > Number(fresh.reserved_quantity) + 1e-6) throw new DomainError('NO_STOCK', 'Quantità prenotata insufficiente');
  const value = remaining <= 1e-9 ? D(fresh.book_value) : D(fresh.book_value).times(qty).div(total).toDecimalPlaces(2);
  const quality = currentQuality(fresh, at);
  await tx.query(
    `UPDATE inventory_lots SET quantity = $2::numeric, reserved_quantity = GREATEST(0, reserved_quantity - $3::numeric), book_value = book_value - $4::numeric,
       quality_score = $5, last_quality_at = $6, status = CASE WHEN round($2::numeric, 6) <= 0 THEN 'depleted'::lot_status ELSE status END WHERE id = $1`,
    [lot.id, Math.max(0, remaining), qty, value.toFixed(4), quality.toFixed(4), at],
  );
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                  VALUES ($1,$2,$3,$4,'consume',$5,$6,$7,$8)`, [fresh.world_id, fresh.company_id, eventId, lot.id, -qty, value.negated().toFixed(4), quality.toFixed(4), at]);
  return { value, quality };
}

/** Crea o incrementa il lotto di uscita (chiave = operazione + uscita), con qualità ponderata per quantità. */
export async function addOutput(
  tx: Tx,
  o: { worldId: string; companyId: string; locationId: string; operationId: string; key: string; eventId: string; productCode: string; categoryCode: string | null;
    quantity: number; value: Decimal; quality: number; at: Date; attributes: Record<string, unknown>; parents: Array<{ lotId: string; quantity: number; unit: string }>;
    origin: { regionId: string | null; cultivarCode: string | null; season: number | null } },
): Promise<string> {
  const p = productOf(o.productCode);
  const outputKey = `${o.operationId}:${o.key}`;
  const ex = await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE output_key = $1 AND status = 'available' FOR UPDATE`, [outputKey]);
  let lotId: string;
  if (ex) {
    const q0 = currentQuality(ex, o.at);
    const qty = roundQty(Number(ex.quantity) + o.quantity);
    const quality = (q0 * Number(ex.quantity) + o.quality * o.quantity) / qty;
    const attributes = { ...ex.attributes, ...o.attributes };
    if (o.productCode === 'oil_bulk') Object.assign(attributes, classifyOil(quality));
    await tx.query(`UPDATE inventory_lots SET quantity = $2, book_value = book_value + $3, quality_score = $4, last_quality_at = $5, attributes = $6 WHERE id = $1`,
      [ex.id, qty, o.value.toFixed(4), quality.toFixed(4), o.at, JSON.stringify(attributes)]);
    lotId = ex.id;
  } else {
    const attributes = { ...o.attributes, ...(o.productCode === 'oil_bulk' ? classifyOil(o.quality) : {}) };
    const lot = await one<{ id: string }>(tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
         decay_per_hour, attributes, origin_region_id, cultivar_code, harvest_season, source_operation_id, produced_at, output_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$10,$17) RETURNING id`,
      [o.worldId, o.companyId, o.locationId, o.productCode, o.categoryCode, p.unit, roundQty(o.quantity), o.value.toFixed(4), o.quality.toFixed(4), o.at,
       p.decay ? decayPerHour[p.decay as keyof typeof decayPerHour] : '0', JSON.stringify(attributes), o.origin.regionId, o.origin.cultivarCode, o.origin.season,
       o.operationId, outputKey]);
    lotId = lot.id;
  }
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                  VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [o.worldId, o.companyId, `${o.eventId}:${o.key}`, lotId, roundQty(o.quantity), o.value.toFixed(4), o.quality.toFixed(4), o.at]);
  for (const par of o.parents) {
    if (par.quantity > 0) {
      await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit, operation_id) VALUES ($1,$2,$3,$4,$5)`,
        [par.lotId, lotId, par.quantity, par.unit, o.operationId]);
    }
  }
  return lotId;
}

/**
 * Certificazioni dell'uscita (separazione, catalogo v3.0): BIO se tutti gli input sono BIO e lo
 * stabilimento è certificato; DOP se tutti gli input sono DOP e la trasformazione avviene nella
 * regione d'origine (disciplinare simulato).
 */
export async function outputCertifications(tx: Tx, lots: LotRow[], facilityId: string | null): Promise<{ bio: boolean; dop: boolean }> {
  const bio = lots.length > 0 && lots.every((l) => l.attributes.bio === true) && (await facilityBio(tx, facilityId));
  let dop = lots.length > 0 && lots.every((l) => l.attributes.dop === true);
  if (dop && facilityId) {
    const f = await one<{ region_id: string }>(tx, 'SELECT region_id FROM facilities WHERE id = $1', [facilityId]);
    dop = lots.every((l) => l.origin_region_id === f.region_id);
  }
  return { bio, dop };
}

