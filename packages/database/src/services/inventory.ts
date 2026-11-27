import { TABLE_ELIGIBLE_CALIBRES, decayPerHour, freshDecay, harvestQuality, products } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, decayedQuality, roundQty, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { postEntry } from './ledger';

export interface LotRow {
  id: string;
  company_id: string;
  world_id: string;
  location_id: string;
  product_code: string;
  category_code: string | null;
  unit: string;
  quantity: string;
  reserved_quantity: string;
  book_value: string;
  quality_score: string;
  last_quality_at: Date;
  decay_per_hour: string;
  attributes: Record<string, unknown>;
  origin_region_id: string | null;
  cultivar_code: string | null;
  harvest_season: number | null;
  source_operation_id: string | null;
  produced_at: Date;
  status: string;
  output_key?: string | null;
}

/** v3.5.3 §2: k del fresco × moltiplicatore di danno del metodo di raccolta (manuale 1, abbacchiatore 1,30, scuotitore 1,75, scavallante 2). */
export const freshDecayPerHour = (method?: string, env: 'ordinary' | 'refrigerated' = 'ordinary') =>
  (Number(env === 'ordinary' ? decayPerHour.freshOrdinary : decayPerHour.freshRefrigerated) * (freshDecay.damageMultiplier[method ?? 'manual'] ?? 1)).toFixed(6);

/** Qualità corrente: Q0·exp(−k·Δh) dall'ultimo aggiornamento persistito (§11). */
export const currentQuality = (lot: Pick<LotRow, 'quality_score' | 'last_quality_at' | 'decay_per_hour'>, at: Date) =>
  decayedQuality(Number(lot.quality_score), Number(lot.decay_per_hour), (at.getTime() - new Date(lot.last_quality_at).getTime()) / 3_600_000);

/**
 * v3.5.1 §5: qualità olearia attuale di un lotto di olive fresche. Nei lotti da mensa la qualità del
 * lotto è quella da mensa; lo scarto olio − mensa fissato alla raccolta si applica alla qualità attuale
 * (robusto a fusioni e crivellatura). Nei lotti da olio coincide con la qualità del lotto.
 */
export const oilQualityOf = (lot: Pick<LotRow, 'quality_score' | 'last_quality_at' | 'decay_per_hour' | 'category_code' | 'attributes'>, at: Date) => {
  const q0 = currentQuality(lot, at);
  const a = lot.attributes as Record<string, unknown>;
  if (lot.category_code === 'oil' || a.oilQuality === undefined || a.tableQuality === undefined) return q0;
  return Math.max(1, Math.min(100, q0 + Number(a.oilQuality) - Number(a.tableQuality)));
};

/**
 * Occupazione di un'ubicazione nella sua unità: litri per i silos, kg equivalenti per magazzini e
 * cassoni (i prodotti a unità pesano kgPerUnit del catalogo, §11: capacità finita in ogni transazione).
 */
export async function locationUsageKg(q: Queryable, locationId: string): Promise<number> {
  const rows = await many<{ product_code: string; unit: string; qty: string }>(
    q, `SELECT product_code, unit, sum(quantity)::text AS qty FROM inventory_lots WHERE location_id = $1 AND status IN ('available','in_transit') GROUP BY 1, 2`, [locationId],
  );
  const own = rows.reduce((s, r) => {
    if (r.unit === 'l') return s + Number(r.qty);
    const kgPerUnit = r.unit === 'unit' ? (products.find((p) => p.code === r.product_code)?.kgPerUnit ?? 1) : 1;
    return s + Number(r.qty) * kgPerUnit;
  }, 0);
  // v3.1 §2.3: i fusti nel magazzino ne occupano lo spazio (tara + liquido + olive), nessuna capacità gratuita.
  const drums = await maybeOne<{ kg: string }>(q,
    `SELECT (coalesce((SELECT sum(c.tare_kg + c.liquid_l) FROM storage_locations s JOIN container_instances c ON c.location_id = s.id
                        WHERE s.parent_location_id = $1 AND c.status = 'active'), 0)
           + coalesce((SELECT sum(l.quantity) FROM storage_locations s JOIN inventory_lots l ON l.location_id = s.id
                        WHERE s.parent_location_id = $1 AND l.status = 'available'), 0))::text AS kg`, [locationId]);
  // v3.5.3 §13: i trasferimenti in corso verso questa ubicazione ne riservano lo spazio dalla partenza.
  const inbound = await maybeOne<{ kg: string }>(q, `SELECT coalesce(sum(authorized_quantity - processed_quantity), 0)::text AS kg FROM operations
    WHERE type = 'transfer' AND output_location_id = $1 AND status IN ('running','blocked','paused','queued')`, [locationId]);
  return own + Number(drums?.kg ?? 0) + Math.max(0, Number(inbound?.kg ?? 0));
}

export async function bufferForPlot(q: Queryable, plotId: string) {
  return one<{ id: string; capacity: string; name: string }>(
    q, `SELECT id, capacity, name FROM storage_locations WHERE plot_id = $1 AND type = 'field_buffer'`, [plotId],
  );
}

/**
 * Aggiunge olive raccolte al lotto (operazione, categoria). Se il lotto esiste la qualità esistente
 * viene prima deteriorata fino a `at`, poi mediata per massa con il nuovo raccolto: tracciabilità e
 * origine invariate, nessuna duplicazione di massa o valore.
 */
export async function addHarvestToLot(
  tx: Tx,
  i: {
    worldId: string; companyId: string; locationId: string; operationId: string; eventId: string; categoryCode: string | null;
    kg: number; value: string; quality: number; at: Date; regionId: string; cultivarCode: string; season: number;
    attributes: Record<string, unknown>;
  },
): Promise<string> {
  const outputKey = `${i.operationId}:${i.categoryCode ?? '-'}`;
  const existing = await maybeOne<LotRow>(
    tx, `SELECT * FROM inventory_lots WHERE output_key = $1 AND status = 'available' FOR UPDATE`, [outputKey],
  );
  let lotId: string;
  if (existing) {
    const q0 = currentQuality(existing, i.at);
    const qty0 = Number(existing.quantity);
    const qty = roundQty(qty0 + i.kg);
    const quality = qty > 0 ? (q0 * qty0 + i.quality * i.kg) / qty : i.quality;
    // Lotto "da calibrare": le quote di calibro si combinano pesate per massa (classificazione una sola volta).
    const prevShares = existing.attributes.calibreShares as Record<string, number> | undefined;
    const newShares = i.attributes.calibreShares as Record<string, number> | undefined;
    const attributes = prevShares && newShares
      ? { ...existing.attributes, calibreShares: Object.fromEntries(Object.keys({ ...prevShares, ...newShares })
          .map((k) => [k, ((prevShares[k] ?? 0) * qty0 + (newShares[k] ?? 0) * i.kg) / qty])) }
      : existing.attributes;
    await tx.query(
      `UPDATE inventory_lots SET quantity = $2, book_value = book_value + $3, quality_score = $4, last_quality_at = $5, attributes = $6 WHERE id = $1`,
      [existing.id, qty, i.value, quality.toFixed(4), i.at, JSON.stringify(attributes)],
    );
    lotId = existing.id;
  } else {
    const lot = await one<{ id: string }>(
      tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value,
         quality_score, last_quality_at, decay_per_hour, attributes, origin_region_id, cultivar_code, harvest_season, source_operation_id, produced_at, output_key)
       VALUES ($1,$2,$3,'olive_fresh',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$8,$15) RETURNING id`,
      [i.worldId, i.companyId, i.locationId, i.categoryCode, roundQty(i.kg), i.value, i.quality.toFixed(4), i.at,
       freshDecayPerHour(i.attributes.method as string | undefined), JSON.stringify(i.attributes), i.regionId, i.cultivarCode, i.season, i.operationId, outputKey],
    );
    lotId = lot.id;
  }
  await tx.query(
    `INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
     VALUES ($1,$2,$3,$4,'harvest',$5,$6,$7,$8)`,
    [i.worldId, i.companyId, i.eventId, lotId, roundQty(i.kg), i.value, i.quality.toFixed(4), i.at],
  );
  return lotId;
}

/**
 * Riduce un lotto (vendita/scarto) aggiornando qualità corrente e valore contabile in proporzione.
 * Restituisce il valore contabile scaricato (al centesimo; l'ultimo scarico prende il residuo esatto).
 */
export async function takeFromLot(
  tx: Tx, lot: LotRow, kg: number, at: Date, movement: 'sale' | 'scrap', eventId: string,
): Promise<{ value: string; quality: number }> {
  const qty = Number(lot.quantity);
  const free = qty - Number(lot.reserved_quantity);
  if (kg <= 0 || kg > free + 1e-9) throw new DomainError('NO_STOCK', 'Quantità non disponibile nel lotto', { available: roundQty(free) });
  const remaining = roundQty(qty - kg);
  const value = remaining <= 0 ? D(lot.book_value) : D(lot.book_value).times(kg).div(qty).toDecimalPlaces(2);
  const quality = currentQuality(lot, at);
  await tx.query(
    `UPDATE inventory_lots SET quantity = $2::numeric, book_value = book_value - $3::numeric, quality_score = $4, last_quality_at = $5,
       status = CASE WHEN round($2::numeric, 6) = 0 THEN (CASE WHEN $6::text = 'scrap' THEN 'scrapped' ELSE 'depleted' END)::lot_status ELSE status END
     WHERE id = $1`,
    [lot.id, remaining, value.toFixed(4), quality.toFixed(4), at, movement],
  );
  await tx.query(
    `INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [lot.world_id, lot.company_id, eventId, lot.id, movement, -kg, value.negated().toFixed(4), quality.toFixed(4), at],
  );
  return { value: value.toFixed(2), quality };
}

/** Scarto di un lotto non più vendibile: Dare Svalutazioni / Avere Materie prime. */
export async function scrapLot(tx: Tx, i: { companyId: string; lotId: string; at: Date }) {
  const lot = await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE id = $1 AND company_id = $2 AND status = 'available' FOR UPDATE`, [i.lotId, i.companyId]);
  if (!lot) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
  if (lot.attributes.consignment) throw new DomainError('CONTRACT_INELIGIBLE', 'Olive in conferimento: restituiscile al produttore invece di scartarle');
  const eventId = `scrap:${lot.id}:${i.at.getTime()}`;
  const r = await takeFromLot(tx, lot, Number(lot.quantity) - Number(lot.reserved_quantity), i.at, 'scrap', eventId);
  if (D(r.value).gt(0)) {
    await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'scrap', effectiveAt: i.at,
      description: `Scarto lotto olive fresche (qualità ${r.quality.toFixed(0)})`,
      lines: [{ accountCode: '5900', debit: r.value }, { accountCode: '1200', credit: r.value }] });
  }
  return { scrappedValue: r.value };
}

export interface LotDto {
  id: string;
  productCode: string;
  productName: string;
  unit: string;
  locationId: string;
  locationType: string;
  facilityName: string | null;
  categoryCode: string | null;
  quantityKg: string;
  reservedKg: string;
  bookValue: string;
  quality: number;
  qualityAt: string;
  decayPerHour: string;
  cultivarCode: string | null;
  harvestSeason: number | null;
  locationName: string;
  plotName: string | null;
  attributes: Record<string, unknown>;
  producedAt: string;
  tableEligible: boolean;
  oilEligible: boolean;
}

export async function listLots(q: Queryable, companyId: string, at: Date): Promise<LotDto[]> {
  const rows = await many<LotRow & { location_name: string; plot_name: string | null; location_type: string; facility_name: string | null }>(
    q,
    `SELECT l.*, s.name AS location_name, s.type AS location_type, p.name AS plot_name, f.name AS facility_name
       FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id LEFT JOIN land_plots p ON p.id = s.plot_id
       LEFT JOIN facilities f ON f.id = s.facility_id
      WHERE l.company_id = $1 AND l.status = 'available' AND l.quantity > 0 ORDER BY l.produced_at DESC`,
    [companyId],
  );
  return rows.map((l) => {
    const quality = currentQuality(l, at);
    return {
      id: l.id, productCode: l.product_code, productName: products.find((p) => p.code === l.product_code)?.name ?? l.product_code, unit: l.unit,
      locationId: l.location_id, locationType: l.location_type, facilityName: l.facility_name,
      categoryCode: l.category_code, quantityKg: D(l.quantity).toFixed(3),
      reservedKg: D(l.reserved_quantity).toFixed(3), bookValue: D(l.book_value).toFixed(2), quality: Math.round(quality * 100) / 100,
      qualityAt: at.toISOString(), decayPerHour: l.decay_per_hour, cultivarCode: l.cultivar_code, harvestSeason: l.harvest_season,
      locationName: l.location_name, plotName: l.plot_name, attributes: l.attributes, producedAt: new Date(l.produced_at).toISOString(),
      tableEligible: l.product_code === 'olive_fresh' && !!l.category_code && TABLE_ELIGIBLE_CALIBRES.includes(l.category_code) && quality >= harvestQuality.tableMinQuality,
      oilEligible: l.product_code === 'olive_fresh' && quality >= harvestQuality.oilMinQuality,
    };
  });
}

export { toMoneyString };
