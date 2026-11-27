import { decayPerHour, cultivarOilOrigin, OIL_LIST_ORIGIN, type OilOrigin } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, blend, bulkOilValuePerLitre, classifyOil, lowestOrigin, roundQty, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, type Tx } from '../db';
import { currentQuality, type LotRow } from './inventory';
import { notify } from './outbox';

/**
 * v3.5.3 consolidato §3 — blend di oli sfusi dei propri silos: Q = Σ L·Q / Σ L, composizione per cultivar e annata ponderata
 * per volume, costo effettivo (somma dei valori), lineage anche per blend di blend. Nessun bonus: il blend non supera il
 * migliore input e non perde punti (B: 0). Solo oli della stessa classe (nessun vergine o lampante in un blend EVO).
 * Valore di riferimento per composizione: Σ quota × prezzo base della cultivar (Q90) × fattore Q (§3).
 */
const compositionOf = (l: LotRow): Record<string, number> => {
  const c = l.attributes.composition as Record<string, number> | undefined;
  if (c && Object.keys(c).length) return c;
  const list = (l.attributes.cultivars as string[] | undefined)?.filter(Boolean) ?? (l.cultivar_code ? [l.cultivar_code] : []);
  if (!list.length) return { sconosciuta: 1 };
  return Object.fromEntries(list.map((x) => [x, 1 / list.length]));
};
const vintagesOf = (l: LotRow): Record<string, number> =>
  (l.attributes.vintages as Record<string, number> | undefined) ?? { [String(l.harvest_season ?? '')]: 1 };

export interface BlendRequest { worldId: string; companyId: string; lots: Array<{ lotId: string; litres?: number }>; destinationSiloId: string; at: Date; preview?: boolean }

export async function blendOils(tx: Tx, i: BlendRequest) {
  if (i.lots.length < 2) throw new DomainError('VALIDATION_ERROR', 'Un blend unisce almeno due lotti d’olio');
  const dest = await maybeOne<{ id: string; facility_id: string; capacity: string; type: string }>(tx,
    `SELECT id, facility_id, capacity, type FROM storage_locations WHERE id = $1 AND company_id = $2 FOR UPDATE`, [i.destinationSiloId, i.companyId]);
  if (!dest || dest.type !== 'silo') throw new DomainError('VALIDATION_ERROR', 'Scegli un silos di destinazione dello stabilimento');
  const ids = i.lots.map((x) => x.lotId);
  if (new Set(ids).size !== ids.length) throw new DomainError('VALIDATION_ERROR', 'Ogni lotto entra una sola volta nel blend');
  const rows = await many<LotRow & { facility_id: string | null }>(tx, `SELECT l.*, s.facility_id FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id
    WHERE l.id = ANY($1::uuid[]) AND l.company_id = $2 AND l.status = 'available' ORDER BY l.id FOR UPDATE OF l`, [ids, i.companyId]);
  if (rows.length !== ids.length) throw new DomainError('NOT_FOUND', 'Uno o più lotti non sono disponibili');
  const parts = i.lots.map((x) => {
    const l = rows.find((r) => r.id === x.lotId)!;
    if (l.product_code !== 'oil_bulk') throw new DomainError('VALIDATION_ERROR', 'Si miscelano solo oli sfusi dei silos');
    if (l.facility_id !== dest.facility_id) throw new DomainError('VALIDATION_ERROR', 'I lotti del blend devono essere nei silos dello stesso stabilimento');
    const free = Number(l.quantity) - Number(l.reserved_quantity);
    const litres = roundQty(Math.min(x.litres ?? free, free));
    if (!(litres > 0)) throw new DomainError('NO_STOCK', 'Lotto senza olio libero (in lavorazione o in vendita)');
    if (x.litres !== undefined && x.litres > free + 1e-6) throw new DomainError('NO_STOCK', `Disponibili ${roundQty(free)} l nel lotto`);
    return { lot: l, litres, q: currentQuality(l, i.at), value: Number(l.quantity) - litres <= 1e-9 ? D(l.book_value) : D(l.book_value).times(litres).div(l.quantity).toDecimalPlaces(2) };
  });
  const classes = new Set(parts.map((p) => String(p.lot.attributes.oilClass)));
  if (classes.size > 1) throw new DomainError('CONTRACT_INELIGIBLE', 'Nel blend solo oli della stessa classe: niente vergine o lampante in un extravergine');
  // Il silos di destinazione deve essere vuoto o contenere solo lotti del blend (che vi confluiscono per intero).
  const present = await many<{ id: string; quantity: string }>(tx, `SELECT id, quantity FROM inventory_lots WHERE location_id = $1 AND status IN ('available','in_transit')`, [dest.id]);
  for (const p of present) {
    const part = parts.find((x) => x.lot.id === p.id);
    if (!part || part.litres < Number(p.quantity) - 1e-6) throw new DomainError('RESOURCE_BUSY', 'Il silos di destinazione contiene altro olio: scegline uno vuoto o uno dei lotti del blend, preso per intero');
  }
  const b = blend(parts.map((p) => ({ lotId: p.lot.id, litres: p.litres, q: p.q, cost: Number(p.value), composition: compositionOf(p.lot), vintages: vintagesOf(p.lot),
    components: (p.lot.attributes.components as string[] | undefined) ?? [] })));
  if (b.litres > Number(dest.capacity) + 1e-6) throw new DomainError('NO_CAPACITY', `Il silos contiene ${Number(dest.capacity).toLocaleString('it-IT')} l: il blend ne fa ${roundQty(b.litres).toLocaleString('it-IT')}`);
  const origin: OilOrigin = lowestOrigin(parts.map((p) => (p.lot.attributes.oilOrigin as OilOrigin | undefined)
    ?? (p.lot.cultivar_code ? cultivarOilOrigin[p.lot.cultivar_code] : undefined)).filter((x): x is OilOrigin => !!x)) ?? OIL_LIST_ORIGIN;
  const cultivars = Object.keys(b.composition).filter((c) => c !== 'sconosciuta');
  const reference = bulkOilValuePerLitre(b.composition, b.q);
  const value = parts.reduce((s, p) => s.plus(p.value), D(0));
  const summary = { litres: roundQty(b.litres), quality: Number(b.q.toFixed(2)), composition: b.composition, vintages: b.vintages, origin,
    cost: toMoneyString(value), costPerLitre: (Number(value) / b.litres).toFixed(4), referenceValuePerLitre: reference === null ? null : reference.toFixed(4),
    inputs: parts.map((p) => ({ lotId: p.lot.id, litres: p.litres, quality: Number(p.q.toFixed(2)) })) };
  if (i.preview) return { ...summary, lotId: null };
  const allBio = parts.every((p) => p.lot.attributes.bio === true);
  const allDop = parts.every((p) => p.lot.attributes.dop === true);
  const seasons = parts.map((p) => p.lot.harvest_season).filter((x): x is number => typeof x === 'number');
  const produced = new Date(Math.min(...parts.map((p) => new Date(p.lot.produced_at).getTime())));
  const eventId = `blend:${i.companyId}:${i.at.getTime()}:${ids.join(',')}`;
  for (const p of parts) {
    const left = roundQty(Number(p.lot.quantity) - p.litres);
    await tx.query(`UPDATE inventory_lots SET quantity = $2::numeric, book_value = book_value - $3::numeric, quality_score = $4, last_quality_at = $5,
      status = CASE WHEN round($2::numeric, 6) <= 0 THEN 'depleted'::lot_status ELSE status END, output_key = CASE WHEN round($2::numeric, 6) <= 0 THEN NULL ELSE output_key END WHERE id = $1`,
    [p.lot.id, Math.max(0, left), p.value.toFixed(4), p.q.toFixed(4), i.at]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
      VALUES ($1,$2,$3,$4,'consume',$5,$6,$7,$8)`, [i.worldId, i.companyId, eventId, p.lot.id, -p.litres, p.value.negated().toFixed(4), p.q.toFixed(4), i.at]);
  }
  const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
      last_quality_at, decay_per_hour, attributes, origin_region_id, cultivar_code, harvest_season, produced_at, output_key)
    VALUES ($1,$2,$3,'oil_bulk',NULL,'l',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
  [i.worldId, i.companyId, dest.id, roundQty(b.litres), value.toFixed(4), b.q.toFixed(4), i.at, decayPerHour.oilSilosOrdinary,
    JSON.stringify({ ...classifyOil(b.q), blend: true, cultivars, monovarietal: cultivars.length === 1, composition: b.composition, vintages: b.vintages,
      components: b.components, oilOrigin: origin, ...(allBio ? { bio: true } : {}), ...(allDop ? { dop: true } : {}),
      ...(reference !== null ? { referenceValuePerLitre: Number(reference.toFixed(4)) } : {}) }),
    parts[0]!.lot.origin_region_id, cultivars.length === 1 ? cultivars[0] : null, seasons.length ? Math.min(...seasons) : null, produced, `silo:${dest.id}:blend:${i.at.getTime()}`]);
  for (const p of parts) {
    await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,'l')`, [p.lot.id, lot.id, p.litres]);
  }
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
    VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [i.worldId, i.companyId, eventId, lot.id, roundQty(b.litres), value.toFixed(4), b.q.toFixed(4), i.at]);
  await notify(tx, { worldId: i.worldId, companyId: i.companyId, type: 'BLEND_DONE',
    message: `Blend di ${parts.length} lotti: ${roundQty(b.litres).toLocaleString('it-IT')} l a Q ${b.q.toFixed(1).replace('.', ',')}, costo € ${toMoneyString(value)}.` });
  return { ...summary, lotId: lot.id };
}
