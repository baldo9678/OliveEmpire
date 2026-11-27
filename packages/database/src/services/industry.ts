import { randomUUID } from 'node:crypto';
import {
  TABLE_ELIGIBLE_CALIBRES, buildingTypes, consumablePrices, finishingInputs, decayPerHour, drumSpec, tableOliveContainers, harvestQuality, machineSpec, manualWork, machines, machineInstallation, cartoningCostPerCarton, cartonSizes, manualCartoning, type CartonSize, machineWear, packagingCatalog, packagingDiscountPoints, packingFormats, processes, processingSegments,
  products, logistics, farmEquipment, washing, type ProcessCode, type ProcessingSegment,
  cultivarOilOrigin, OIL_LIST_ORIGIN, type OilOrigin,
} from '@olive/balance';
import { DomainError, OIL_DENSITY_KG_PER_L } from '@olive/shared';
import {
  D, classifyOil, computeTick, estimatedDurationSeconds, quoteFacility, requiredAreaM2, requiredPowerKw, segmentQuality,
  roundCent, roundQty, seasonAt, toMoneyString, type Decimal, installationOf, machineFactor, extraCostShare, manualPackingRate, operatorHourly,
  oilOriginOf, lowestOrigin, processOutputQ, regionDistanceKm, shipmentKind, shipmentQuote, palletCapacityOf, palletLoad, supplierOffer, carrierPlan, type ShipmentKind,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { facilityBio } from './certifications';
import { assertFunds, consumeReservation, loadWorldCtx, releaseReservation, reserveCash } from './context';
import { currentQuality, locationUsageKg, oilQualityOf, type LotRow } from './inventory';
import { allocateGrid } from './land';
import { postEntry } from './ledger';
import { scheduleTick } from './op-schedule';
import { notify, writeOutbox } from './outbox';
import { scheduleEvent, type ScheduledEventRow } from './scheduler';
import { consignmentPayment, settleConsignmentIfDone } from './growers';
import { addOutput, consumeReserved, outputCertifications, productOf } from './lot-ops';
import { advanceProductionOrder } from './production-orders';
import { dispatchShipment, freeVehicle } from './shipments';
import { takeUsedOffer } from './used-machines';
import {
  cleanDrumsAvailable, completeContainerJobs, consumeCleanDrums, distributeLoad, isContainerBatch, listContainers, loadRoomLeft, planContainerBatch, planTableLoad,
  releaseContainers, startContainerJobs,
} from './containers';
import { assetEffects, assetSelect, assertUsable, effectiveState, isAvailable, wearMachines, type AssetRow } from './machines';

const HOUR = 3_600_000;
/** Interpolazione lineare a tratti (sconti a scaglioni continui). */
export function interpolate(points: ReadonlyArray<readonly [number, number]>, x: number): number {
  if (x <= points[0]![0]) return points[0]![1];
  for (let k = 1; k < points.length; k++) {
    const [x1, y1] = points[k]!; const [x0, y0] = points[k - 1]!;
    if (x <= x1) return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return points[points.length - 1]![1];
}
const machineOf = (code: string, size = 'M') => machineSpec(code, size) ?? machineSpec(code, Object.keys(machines.find((m) => m.code === code)!.sizes)[0]!)!;

// =============================================================================================
// Stabilimenti (§9)
// =============================================================================================

interface FacilityRow {
  id: string; world_id: string; company_id: string; region_id: string; name: string; building_code: string; food_grade: boolean;
  covered_m2: number; storage_m2: number; land_m2: number; power_kw: string; status: 'under_construction' | 'operational'; ready_at: Date;
  region_code: string; wage_index: string;
}

const FACILITY_SELECT = `SELECT f.*, r.code AS region_code, r.wage_index FROM facilities f JOIN regions r ON r.id = f.region_id`;

async function lockFacility(tx: Queryable, companyId: string, facilityId: string, lock = true): Promise<FacilityRow> {
  const f = await maybeOne<FacilityRow>(tx, `${FACILITY_SELECT} WHERE f.id = $1 AND f.company_id = $2${lock ? ' FOR UPDATE OF f' : ''}`, [facilityId, companyId]);
  if (!f) throw new DomainError('NOT_FOUND', 'Stabilimento inesistente');
  return f;
}

async function installedMachines(q: Queryable, facilityId: string): Promise<Array<{ code: string; size: string }>> {
  return many<{ code: string; size: string }>(q, `SELECT asset_code AS code, size FROM company_assets WHERE facility_id = $1 AND status = 'installed'`, [facilityId]);
}
async function installedCodes(q: Queryable, facilityId: string): Promise<string[]> {
  return (await installedMachines(q, facilityId)).map((r) => r.code);
}
/** Riferimenti «codice:taglia» per ingombri e potenza. */
const refsOf = (rows: Array<{ code: string; size: string }>) => rows.map((r) => `${r.code}:${r.size}`);
/**
 * Macchina di linea più capace di quel tipo fra quelle disponibili adesso (v2.9 §2), con la
 * capacità ridotta dallo stato (machine_factor). null se nessuna è installata; errore se tutte sono
 * ferme (installazione, manutenzione, guasto, usura sotto soglia).
 */
async function bestLineMachine(q: Queryable, facilityId: string, code: string, at: Date): Promise<{ id: string; capacity: number; qMalus: number } | null> {
  const rows = await many<AssetRow>(q, `${assetSelect} WHERE facility_id = $1 AND asset_code = $2 AND status = 'installed'`, [facilityId, code]);
  if (!rows.length) return null;
  const usable = rows.filter((r) => isAvailable(r, at) && !assetEffects(r).stopped);
  if (!usable.length) {
    const r = rows[0]!;
    assertUsable(r, at, machineOf(r.asset_code, r.size).name);
  }
  // v3.5.3 §9 (A30): una macchina di linea condivisa fra più linee in parallelo non si prenota due volte. La capacità già
  // impegnata dalle lavorazioni in corso che la usano si sottrae: due linee da 5 t/h con una lavatrice da 7,5 t/h restano ≤ 7,5 t/h.
  const scored = [];
  for (const r of usable) {
    const nominal = machineOf(r.asset_code, r.size).capacity * assetEffects(r).capacity;
    const used = await one<{ kgh: string }>(q, `SELECT coalesce(sum(capacity_per_hour),0)::text AS kgh FROM operations
      WHERE status IN ('running','blocked','paused','queued') AND (machine_id = $1 OR payload->'lineMachineIds' ? $1::text)`, [r.id]);
    scored.push({ id: r.id, capacity: Math.max(0, nominal - Number(used.kgh)), qMalus: assetEffects(r).qMalus });
  }
  const best = scored.sort((a, b) => b.capacity - a.capacity)[0]!;
  if (best.capacity <= 1e-9) throw new DomainError('RESOURCE_BUSY', `${machineOf(code).name}: tutta la capacità è impegnata dalle altre linee in lavorazione`);
  return best;
}

/**
 * Costruzione di uno stabilimento dal catalogo uniforme (§9): terreno industriale + fabbricato.
 * Resta in costruzione per le ore del tipo di fabbricato; le macchine si possono installare subito
 * ma lavorano solo a stabilimento operativo.
 */
export async function buildFacility(
  tx: Tx, i: { worldId: string; companyId: string; regionCode: string; buildingCode: string; coveredM2: number; storageM2: number; name?: string; at: Date },
) {
  const ctx = await loadWorldCtx(tx, i.worldId);
  const region = await maybeOne<{ id: string }>(tx,
    `SELECT r.id FROM regions r JOIN world_regions wr ON wr.region_id = r.id AND wr.world_id = $1 AND wr.enabled WHERE r.code = $2 AND r.balance_version_id = $3`,
    [ctx.id, i.regionCode, ctx.balanceVersionId]);
  if (!region) throw new DomainError('REGION_NOT_AVAILABLE', 'Regione non disponibile');
  const q = quoteFacility({ buildingCode: i.buildingCode, coveredM2: i.coveredM2, storageM2: i.storageM2 });
  await assertFunds(tx, i.companyId, q.total);
  const b = buildingTypes.find((x) => x.code === i.buildingCode)!;
  const side = Math.max(2, Math.ceil(Math.sqrt(q.landM2 / 120)));
  const g = await allocateGrid(tx, i.companyId, side);
  const readyAt = new Date(i.at.getTime() + q.constructionHours * HOUR);
  const f = await one<{ id: string }>(
    tx,
    `INSERT INTO facilities(world_id, company_id, region_id, name, building_code, food_grade, covered_m2, storage_m2, land_m2, power_kw,
       building_cost, land_cost, status, ready_at, grid_x, grid_y, grid_w, grid_h, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'under_construction',$13,$14,$15,$16,$17,$18) RETURNING id`,
    [ctx.id, i.companyId, region.id, i.name?.trim() || b.name, b.code, b.food, i.coveredM2, i.storageM2, q.landM2, q.powerKw,
     toMoneyString(q.buildingCost), toMoneyString(q.landCost), readyAt, g.x, g.y, g.w, g.h, i.at],
  );
  if (i.storageM2 > 0) {
    await tx.query(
      `INSERT INTO storage_locations(world_id, company_id, facility_id, type, name, capacity, unit, decay_class)
       VALUES ($1,$2,$3,'facility_warehouse',$4,$5,'kg','freshOrdinary')`,
      [ctx.id, i.companyId, f.id, `Magazzino ${i.name?.trim() || b.name}`, q.storageCapacityKg],
    );
  }
  await postEntry(tx, {
    companyId: i.companyId, eventId: `facility-build:${f.id}`, postingKey: 'build', effectiveAt: i.at,
    description: `${b.name} ${i.coveredM2} m² su terreno industriale ${q.landM2} m²`,
    lines: [
      { accountCode: '1520', debit: toMoneyString(q.buildingCost) },
      { accountCode: '1500', debit: toMoneyString(q.landCost) },
      { accountCode: '1000', credit: toMoneyString(q.total) },
    ],
  });
  await scheduleEvent(tx, { worldId: ctx.id, companyId: i.companyId, type: 'FACILITY_READY', executeAt: readyAt,
    payload: { facilityId: f.id }, idempotencyKey: `facility-ready:${f.id}` });
  await writeOutbox(tx, { worldId: ctx.id, companyId: i.companyId, type: 'FACILITY_BUILD_STARTED', aggregateType: 'facility', aggregateId: f.id,
    payload: { coveredM2: i.coveredM2, readyAt: readyAt.toISOString() }, actor: `company:${i.companyId}` });
  return { facilityId: f.id, landM2: q.landM2, buildingCost: toMoneyString(q.buildingCost), landCost: toMoneyString(q.landCost),
    total: toMoneyString(q.total), readyAt: readyAt.toISOString(), powerKw: q.powerKw, storageCapacityKg: q.storageCapacityKg };
}

export async function completeFacility(tx: Tx, facilityId: string): Promise<void> {
  const f = await maybeOne<{ world_id: string; company_id: string; name: string; status: string }>(
    tx, 'SELECT world_id, company_id, name, status FROM facilities WHERE id = $1 FOR UPDATE', [facilityId]);
  if (!f || f.status === 'operational') return;
  await tx.query(`UPDATE facilities SET status = 'operational' WHERE id = $1`, [facilityId]);
  await notify(tx, { worldId: f.world_id, companyId: f.company_id, type: 'FACILITY_READY', message: `${f.name}: costruzione completata, lo stabilimento è operativo` });
  await writeOutbox(tx, { worldId: f.world_id, companyId: f.company_id, type: 'FACILITY_READY', aggregateType: 'facility', aggregateId: facilityId,
    payload: {}, actor: 'system:construction' });
}

/**
 * Installazione di una macchina della taglia scelta (v2.9 §2): verifica uso alimentare, m²
 * (§9 required_area, ingombro secondo la taglia) e potenza. Più macchine uguali lavorano in parallelo.
 */
export async function installMachine(tx: Tx, i: { worldId: string; companyId: string; facilityId: string; machineCode: string; size?: string; at: Date; usedOfferId?: string }) {
  const f = await lockFacility(tx, i.companyId, i.facilityId);
  // v3.5.3 §9: macchina usata dal rivenditore, con seriale, condizione, vita consumata ed età invariati.
  const used = i.usedOfferId ? await takeUsedOffer(tx, { worldId: i.worldId, companyId: i.companyId, offerId: i.usedOfferId, at: i.at }) : null;
  if (used && used.kind !== 'machine') throw new DomainError('VALIDATION_ERROR', 'Questa offerta è un mezzo agricolo');
  if (used) { i.machineCode = used.code; i.size = used.size; }
  const m = machineSpec(i.machineCode, i.size ?? 'M');
  if (!m) throw new DomainError('VALIDATION_ERROR', 'Macchina o taglia sconosciuta');
  if (m.food && !f.food_grade) throw new DomainError('VALIDATION_ERROR', `${m.name} richiede uno stabilimento alimentare`);
  const refs = [...refsOf(await installedMachines(tx, f.id)), `${m.code}:${m.size}`];
  const area = requiredAreaM2(refs, f.storage_m2);
  if (area > f.covered_m2) {
    throw new DomainError('NO_CAPACITY', `Spazio insufficiente: servono ${area} m² su ${f.covered_m2} m² coperti`, { requiredM2: area, coveredM2: f.covered_m2 });
  }
  const power = requiredPowerKw(refs);
  if (power > Number(f.power_kw)) {
    throw new DomainError('NO_CAPACITY', `Potenza insufficiente: servono ${power} kW su ${f.power_kw} kW disponibili`, { requiredKw: power });
  }
  // Installazione (catalogo v3.0 §5): costo % del prezzo, capitalizzato con la macchina; ore secondo classe e taglia.
  const price = used ? used.price : m.price;
  const inst = installationOf(m.code, m.kind, m.size, price);
  const total = D(price).plus(inst.cost);
  await assertFunds(tx, i.companyId, total);
  const readyAt = new Date(i.at.getTime() + Math.round(inst.hours * HOUR));
  const asset = await one<{ id: string }>(tx,
    `INSERT INTO company_assets(world_id, company_id, facility_id, asset_code, size, acquisition_cost, installation_cost, acquired_at, state, available_at,
       condition, w_share, work_hours, origin_acquired_at, serial)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'installing',$9,$10,$11,$12,$13, coalesce($14, 'OE-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)))) RETURNING id`,
    [i.worldId, i.companyId, f.id, m.code, m.size, price, inst.cost, i.at, readyAt, used?.condition ?? 100, used?.wShare ?? 0, used?.workHours ?? 0,
      used?.originAcquiredAt ?? i.at, used?.serial ?? null]);
  await tx.query(`INSERT INTO machine_events(world_id, company_id, asset_id, kind, code, cost, condition_before, condition_after, started_at, ends_at)
    VALUES ($1,$2,$3,'installation',$4,$5,100,100,$6,$7)`, [i.worldId, i.companyId, asset.id, inst.class, inst.cost, i.at, readyAt]);
  await postEntry(tx, { companyId: i.companyId, eventId: `machine-install:${asset.id}`, postingKey: 'install', effectiveAt: i.at,
    description: `${m.name} ${m.size}${used ? ` usata (${used.serial})` : ''} in ${f.name} (installazione ${inst.className.toLowerCase()} € ${inst.cost})`,
    lines: [{ accountCode: '1530', debit: toMoneyString(total) }, { accountCode: '1000', credit: toMoneyString(total) }] });
  await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'MACHINE_AVAILABLE', executeAt: readyAt,
    payload: { assetId: asset.id }, idempotencyKey: `machine-installed:${asset.id}` });
  return { assetId: asset.id, size: m.size, requiredM2: area, coveredM2: f.covered_m2, powerKw: power, cost: toMoneyString(total),
    price: toMoneyString(price), installationCost: inst.cost, installationHours: inst.hours, readyAt: readyAt.toISOString(), ...(used ? { serial: used.serial, used: true } : {}) };
}

async function warehouseOf(q: Queryable, facilityId: string) {
  return maybeOne<{ id: string; capacity: string; name: string }>(q,
    `SELECT id, capacity, name FROM storage_locations WHERE facility_id = $1 AND type = 'facility_warehouse'`, [facilityId]);
}

/**
 * v3.5.3 §13 — portale fornitori del packaging: per ogni fornitore (locale, regionale, nazionale, produttore, internazionale)
 * prezzo merce con lo sconto volume (una sola volta), pallet, trasporto, costo consegnato, unitario ed ETA; ordinati per costo consegnato.
 */
export function packagingSupplierQuotes(code: string, units: number) {
  const item = packagingCatalog.find((p) => p.code === code);
  if (!item) throw new DomainError('VALIDATION_ERROR', 'Packaging sconosciuto');
  if (!Number.isInteger(units) || units <= 0) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
  const discount = interpolate(packagingDiscountPoints, units);
  const cap = palletLoad(code, 'unit', units).capacity;
  return Object.keys(logistics.supplierTiers).map((tier) => ({ ...supplierOffer({ tier, listUnitPrice: Number(item.price), units, volumeDiscount: discount, palletCapacity: cap }),
    discount, listPrice: item.price, available: true, quality: 100 }))
    .sort((a, b) => a.delivered - b.delivered || a.etaMinutes - b.etaMinutes);
}

/** Acquisto di packaging dal portale fornitori: merce e trasporto pagati all'ordine, consegna in viaggio fino all'ETA (§13, §14). */
export async function buyPackaging(tx: Tx, i: { worldId: string; companyId: string; facilityId: string; code: string; units: number; supplier?: string; at: Date }) {
  const f = await lockFacility(tx, i.companyId, i.facilityId);
  if (f.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Stabilimento non ancora operativo');
  const item = packagingCatalog.find((p) => p.code === i.code);
  if (!item) throw new DomainError('VALIDATION_ERROR', 'Packaging sconosciuto');
  if (!Number.isInteger(i.units) || i.units <= 0) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
  const tier = i.supplier ?? 'regional';
  if (!logistics.supplierTiers[tier]) throw new DomainError('VALIDATION_ERROR', 'Fornitore sconosciuto');
  const wh = await warehouseOf(tx, f.id);
  if (!wh) throw new DomainError('NO_CAPACITY', 'Lo stabilimento non ha area di magazzino');
  await tx.query('SELECT id FROM storage_locations WHERE id = $1 FOR UPDATE', [wh.id]);
  const kg = i.units * productOf(item.code).kgPerUnit;
  const free = Number(wh.capacity) - (await locationUsageKg(tx, wh.id));
  if (kg > free + 1e-6) throw new DomainError('NO_CAPACITY', 'Spazio insufficiente in magazzino', { freeKg: roundQty(Math.max(0, free)) });
  // Sconto volume (v2.9 §1.8) applicato una sola volta sul prezzo del fornitore; il costo storico è merce + trasporto.
  const offer = packagingSupplierQuotes(item.code, i.units).find((o) => o.tier === tier)!;
  const cost = D(offer.delivered);
  await assertFunds(tx, i.companyId, cost);
  const lot = await one<{ id: string }>(tx,
    `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, unit, quantity, book_value, quality_score, last_quality_at,
       decay_per_hour, attributes, produced_at, status) VALUES ($1,$2,$3,$4,'unit',$5,$6,100,$7,0,$8,$7,'in_transit') RETURNING id`,
    [i.worldId, i.companyId, wh.id, item.code, i.units, toMoneyString(cost), i.at, JSON.stringify({ supplier: offer.name, supplierTier: tier, design: item.design })]);
  const eventId = `packaging-buy:${lot.id}`;
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                  VALUES ($1,$2,$3,$4,'purchase',$5,$6,100,$7)`, [i.worldId, i.companyId, eventId, lot.id, i.units, toMoneyString(cost), i.at]);
  await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'purchase', effectiveAt: i.at,
    description: `Acquisto ${i.units} ${item.name} da ${offer.name} (merce € ${offer.goods.toFixed(2)}, trasporto € ${offer.transport.toFixed(2)})`,
    lines: [{ accountCode: '1230', debit: toMoneyString(cost) }, { accountCode: '1000', credit: toMoneyString(cost) }] });
  const ship = await dispatchShipment(tx, { worldId: i.worldId, companyId: i.companyId, kind: 'commercial', source: 'supplier', sourceRef: lot.id,
    fromRegion: `supplier:${tier}`, toLocationId: wh.id, km: offer.km, pallets: offer.pallets, cost: offer.transport.toFixed(2), lotIds: [lot.id], at: i.at, minutes: offer.etaMinutes });
  return { lotId: lot.id, units: i.units, cost: toMoneyString(cost), goods: offer.goods.toFixed(2), transport: offer.transport.toFixed(2), discount: offer.discount,
    pallets: offer.pallets, supplier: tier, etaMinutes: offer.etaMinutes, arriveAt: ship.arriveAt.toISOString() };
}

// =============================================================================================
// Processi (§10): crivellatura, molitura, deamarizzazione, fermentazione, imbottigliamento, trasporto
// =============================================================================================

export const PACKING_TYPES = ['bottling', 'jarring', 'traying', 'bucketing', 'olive_drumming', 'oil_drumming', 'ibc_filling'] as const;
export const INDUSTRIAL_TYPES = ['calibration', 'milling', 'table_load', 'debittering', 'fermentation', 'treatment_do', 'treatment_sv', 'container_cleaning', 'transfer', 'crushing', 'pitting', 'pate', 'seasoning',
  ...PACKING_TYPES] as const;
export type IndustrialType = (typeof INDUSTRIAL_TYPES)[number];
export const isIndustrial = (t: string): t is IndustrialType => (INDUSTRIAL_TYPES as readonly string[]).includes(t);

export interface ProcessRequest {
  process: IndustrialType;
  lotIds: string[];
  quantity?: number;
  /** v2.9 §3: percentuale delle scorte disponibili all'avvio (in alternativa a quantity; nessuno = tutto). */
  percent?: number;
  machineId?: string;
  outputLocationId?: string;
  /** Destinazione dei trasporti: magazzino di uno stabilimento oppure cassoni di un appezzamento. */
  destinationLocationId?: string;
  /** Confezionamento con un proprio SKU: brand e packaging della referenza (§14). */
  skuId?: string;
  /** v2.9 §8.2: segmento di lavorazione. */
  segment?: ProcessingSegment;
  /** Olio EVO usato come ingrediente (patè, condite). */
  oilLotId?: string;
  /** Formato di confezionamento (codice prodotto); default: il primo formato con packaging in magazzino. */
  format?: string;
  /** Cartone S/M/L (16/32/48 pezzi) per i prodotti al dettaglio fino a 1 kg; default: il primo a magazzino. */
  cartonSize?: 'S' | 'M' | 'L';
  /** v3.1: fusti o silos della lavorazione (carico: destinazione; fasi: contenitori trattati). */
  containerIds?: string[];
  /** v3.1 §3.1: operatori assegnati al carico manuale (600 kg/h ciascuno). */
  operators?: number;
  /** v3.1 §4: confezionamento a mano sul banco (solo fusti e secchielli non retail), a macchina o conto terzi (vaschette). */
  mode?: 'machine' | 'manual' | 'contractor';
  /** v3.1 §3.4: selezione ottica finale della denocciolatura (€0,020/kg), se adottata. */
  opticalSelection?: boolean;
  /** v3.5.3 §13: trasporto con l'autocarro proprio (default conto terzi) e autorizzazione al conto terzi per l'eccedenza. */
  carrier?: 'contractor' | 'own';
  allowOverflow?: boolean;
  /** v3.5.1 §8.4: fase di un ordine commerciale di produzione (impostata dal server, non dal client). */
  productionOrder?: { id: string; step: number };
}

interface Plan {
  process: IndustrialType;
  unit: 'kg' | 'l' | 'unit';
  quantity: number;
  maxQuantity: number;
  allocations: Array<{ lot: LotRow; quantity: number; role: 'main' | 'ingredient' }>;
  machine: { id: string; code: string; size: string; facility: FacilityRow; condition: number; wShare: number; effects: ReturnType<typeof assetEffects> } | null;
  byContractor: boolean;
  capacityPerHour: number;
  setupSeconds: number;
  batchHours: number | null;
  unitCost: Decimal;
  estimate: Decimal;
  outputLocationId: string;
  facilityId: string | null;
  regionId: string;
  warnings: string[];
  extra: Record<string, unknown>;
}

async function loadLots(q: Queryable, companyId: string, ids: string[], lock: boolean): Promise<LotRow[]> {
  if (ids.length === 0) throw new DomainError('VALIDATION_ERROR', 'Seleziona almeno un lotto');
  const rows = await many<LotRow>(q, `SELECT * FROM inventory_lots WHERE id = ANY($1::uuid[]) AND company_id = $2 AND status = 'available' ORDER BY id${lock ? ' FOR UPDATE' : ''}`,
    [ids, companyId]);
  if (rows.length !== new Set(ids).size) throw new DomainError('NOT_FOUND', 'Uno o più lotti non sono disponibili');
  return ids.map((id) => rows.find((r) => r.id === id)!);
}

async function locationInfo(q: Queryable, id: string) {
  return one<{ id: string; type: string; facility_id: string | null; plot_id: string | null; capacity: string; unit: string; company_id: string; region_id: string; region_code: string }>(q,
    `SELECT s.id, s.type, s.facility_id, s.plot_id, s.capacity, s.unit, s.company_id, coalesce(f.region_id, p.region_id) AS region_id, r.code AS region_code
       FROM storage_locations s LEFT JOIN facilities f ON f.id = s.facility_id LEFT JOIN land_plots p ON p.id = s.plot_id
       LEFT JOIN regions r ON r.id = coalesce(f.region_id, p.region_id) WHERE s.id = $1`, [id]);
}

async function loadMachine(q: Queryable, companyId: string, machineId: string, lock: boolean, at: Date) {
  const a = await maybeOne<AssetRow>(q, `${assetSelect} WHERE id = $1 AND company_id = $2 AND status = 'installed'`, [machineId, companyId]);
  if (!a) throw new DomainError('NOT_FOUND', 'Macchina inesistente');
  const facility = await lockFacility(q, companyId, a.facility_id, lock);
  if (facility.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Stabilimento ancora in costruzione');
  assertUsable(a, at, machineOf(a.asset_code, a.size).name);
  const e = assetEffects(a);
  return { id: a.id, code: a.asset_code, size: a.size, facility, condition: Number(a.condition), wShare: e.wShare, effects: e };
}

const free = (l: LotRow) => Number(l.quantity) - Number(l.reserved_quantity);
/** v3.5.1 §7: calibri ammessi alle lavorazioni da mensa (Superior e Small vanno all'olio, anche se legacy). */
const TABLE_BULKS = ['olive_dolcificata', 'olive_sivigliana', 'olive_schiacciate', 'olive_pitted', 'olive_condite', 'pate_base', 'olive_debittered'];
const isCalibre = (c: string | null) => !!c && TABLE_ELIGIBLE_CALIBRES.includes(c);
/** Formato di confezionamento richiesto: deve avere come input il prodotto sfuso del lotto. */
const formatFor = (process: string, inputProduct: string, wanted?: string) =>
  Object.entries(packingFormats).find(([code, f]) => f.process === process && f.input === inputProduct && (!wanted || code === wanted));
/** Quantità di input per unità confezionata, dal payload dell'operazione (litri o kg). */
const perUnitOf = (op: { type: string; payload: Record<string, unknown> }) => Number(op.payload.perUnit ?? 0.5);
const isPacking = (t: string) => (PACKING_TYPES as readonly string[]).includes(t);
/** Portata di una macchina della linea espressa in confezioni/h (kg/h o l/h ÷ contenuto, cartoni/h × confezioni per cartone). */
const unitsPerHour = (code: string, capacity: number, perUnit: number, perCarton: number | null) => {
  const unitLabel = machineOf(code).capacityUnit as string;
  if (unitLabel === 'kg/h' || unitLabel === 'l/h') return capacity / perUnit;
  if (unitLabel === 'cartoni/h') return capacity * (perCarton ?? 1);
  return capacity;
};
const PACK_NOUN: Record<string, string> = { bottling: 'Si imbottiglia olio sfuso EVO o vergine', jarring: 'Si invasettano olive trattate (sivigliana, schiacciate, denocciolate, condite) o base patè',
  traying: 'Nelle vaschette vanno olive trattate (sivigliana, schiacciate, denocciolate, condite)', bucketing: 'Nei secchielli vanno olive trattate (sivigliana, schiacciate, denocciolate, condite)',
  olive_drumming: 'Nei fusti di olive vanno olive trattate (sivigliana, schiacciate, denocciolate, condite)', oil_drumming: 'Fusti e taniche si riempiono di olio sfuso EVO o vergine',
  ibc_filling: 'Le IBC si riempiono di olio sfuso EVO o vergine' };
/** Processi che trasformano il prodotto (perdita di qualità secondo il segmento). */
const TRANSFORMING = ['milling', 'crushing', 'debittering', 'fermentation', 'pitting', 'pate', 'seasoning'];

/** Costruisce e valida il piano di un processo: input, macchina, capacità, costi, uscita. */
async function planProcess(q: Queryable, companyId: string, r: ProcessRequest, at: Date, lock: boolean): Promise<Plan> {
  // v3.1: deamarizzazione, maturazione e pulizia lavorano i contenitori scelti (il lotto è quello contenuto).
  if (isContainerBatch(r.process)) {
    const cp = await planContainerBatch(q, companyId, { process: r.process, containerIds: r.containerIds ?? [], segment: r.segment }, at, lock);
    return { process: r.process, unit: cp.unit, quantity: cp.quantity, maxQuantity: cp.maxQuantity, allocations: cp.allocations, machine: null, byContractor: false,
      capacityPerHour: cp.capacityPerHour, setupSeconds: 0, batchHours: cp.batchHours, unitCost: cp.unitCost, estimate: cp.estimate, outputLocationId: cp.outputLocationId,
      facilityId: cp.facilityId, regionId: cp.regionId, warnings: cp.warnings, extra: cp.extra };
  }
  const lots = await loadLots(q, companyId, r.lotIds, lock);
  if (r.process !== 'calibration' && lots.some((l) => l.attributes.consignment)) {
    throw new DomainError('CONTRACT_INELIGIBLE', 'Olive in conferimento: prima crivellale (si pagano al produttore per calibro) oppure restituiscile');
  }
  const warnings: string[] = [];
  const def = processes[r.process as ProcessCode];
  if (!def) throw new DomainError('VALIDATION_ERROR', 'Processo sconosciuto');
  let machine: Plan['machine'] = null;
  if (r.machineId) {
    machine = await loadMachine(q, companyId, r.machineId, lock, at);
    const manual = r.mode === 'manual';
    if (manual && !['bucketing', 'olive_drumming'].includes(r.process)) {
      throw new DomainError('VALIDATION_ERROR', 'Il confezionamento retail richiede macchine idonee (proprie o conto terzi): a mano si preparano solo fusti e secchielli non retail');
    }
    const allowed: readonly string[] = manual ? [manualWork.station] : 'machines' in def ? def.machines : def.machine ? [def.machine] : [];
    if (!allowed.includes(machine.code)) throw new DomainError('VALIDATION_ERROR', `Serve una macchina di tipo ${machineOf(allowed[0]!).name}`);
  } else if (r.process !== 'calibration' && r.process !== 'transfer' && r.process !== 'table_load' && !(r.process === 'traying' && r.mode === 'contractor')) {
    throw new DomainError('VALIDATION_ERROR', 'Seleziona la macchina che esegue il processo');
  }
  const wage = machine?.facility.wage_index ?? '100';
  const main = machine ? machineOf(machine.code, machine.size) : null;
  // Costo interno: manodopera × indice regionale + altri costi, × fattore taglia della macchina che esegue la fase (v2.9 §2.4).
  const ownCost = (labor: string, other: string) => D(labor).times(wage).div(100).plus(other).times(main?.costFactor ?? '1');
  const inFacilityWarehouse = async (lot: LotRow) => {
    const loc = await locationInfo(q, lot.location_id);
    return loc.type === 'facility_warehouse' && loc.facility_id === machine?.facility.id;
  };
  /** Magazzino o contenitori (fusti, silos in vetroresina) dello stabilimento della macchina: prelievo a fine ciclo (v3.1 §3.3). */
  const inFacility = async (lot: LotRow) => {
    const loc = await locationInfo(q, lot.location_id);
    return (loc.type === 'facility_warehouse' || loc.type === 'container') && loc.facility_id === machine?.facility.id;
  };
  const lotQuality = (l: LotRow) => currentQuality(l, at);
  const lineMachineIds: string[] = [];
  let lineQMalus = 0;
  const requireLine = async (codes: readonly string[]) => {
    const caps: number[] = [];
    for (const c of codes) {
      const best = await bestLineMachine(q, machine!.facility.id, c, at);
      if (best === null) throw new DomainError('VALIDATION_ERROR', `Linea incompleta: serve anche ${machineOf(c).name}`);
      caps.push(best.capacity);
      lineMachineIds.push(best.id);
      lineQMalus = Math.max(lineQMalus, best.qMalus);
    }
    return caps;
  };
  let unit: Plan['unit'] = 'kg';
  let capacity = 0;
  let setup = 0;
  let batchHours: number | null = null;
  let unitCost = D(0);
  let outputLocationId = '';
  let maxQuantity = 0;
  let byContractor = false;
  let regionId = '';
  let facilityId: string | null = machine?.facility.id ?? null;
  let startupMachines: string[] = machine ? [machine.code] : [];
  let ingredient: { lot: LotRow; perInput: number } | null = null;
  const extra: Record<string, unknown> = {};

  // Segmento di lavorazione (v2.9 §8.2): qualità minima in ingresso, costo e capacità.
  const minInputQuality = lots.length ? Math.min(...lots.map(lotQuality)) : 0;
  // v3.5.1 §9: olive da mensa e patè non hanno segmenti (nessun malus di capacità, sovrapprezzo, soglia QC o
  // perdita di qualità di segmento). Il packaging usa la fascia unica ex Standard.
  const tableInput = lots.length > 0 && lots.every((l) => TABLE_BULKS.includes(l.product_code));
  const segment: ProcessingSegment = tableInput ? 'standard' : r.segment ?? (minInputQuality >= processingSegments.standard.minQuality ? 'standard' : 'economy');
  const seg = tableInput
    ? { ...processingSegments.standard, name: 'Mensa', costFactor: '1', capacityFactor: '1', minQuality: harvestQuality.tableMinQuality, qualityDelta: 0 }
    : processingSegments[segment];
  if (tableInput) extra.noSegment = true;
  if (TRANSFORMING.includes(r.process) || isPacking(r.process)) {
    if (Math.round(minInputQuality) < seg.minQuality) {
      throw new DomainError('CONTRACT_INELIGIBLE', `Il segmento ${seg.name} richiede qualità ≥ ${seg.minQuality} in ingresso (lotto: ${Math.round(minInputQuality)})`);
    }
    extra.segment = segment;
  }

  switch (r.process) {
    case 'calibration': {
      if (lots.length !== 1) throw new DomainError('VALIDATION_ERROR', 'La crivellatura lavora un lotto alla volta');
      const l = lots[0]!;
      if (l.product_code !== 'olive_fresh' || l.category_code !== null || !l.attributes.calibreShares) {
        throw new DomainError('VALIDATION_ERROR', 'Si crivellano solo olive da mensa non ancora calibrate');
      }
      const p = processes.calibration;
      if (machine) {
        if (!(await inFacilityWarehouse(l))) throw new DomainError('VALIDATION_ERROR', 'Il lotto deve essere nel magazzino dello stabilimento della calibratrice');
        capacity = main!.capacity; setup = p.setupSeconds; unitCost = ownCost(p.labor, p.other);
      } else {
        byContractor = true; capacity = p.contractor.capacityKgH; setup = p.contractor.setupSeconds; unitCost = D(p.contractor.pricePerKg);
      }
      outputLocationId = l.location_id; // la crivellatura separa in loco
      maxQuantity = free(l);
      regionId = (await locationInfo(q, l.location_id)).region_id;
      break;
    }
    case 'milling': {
      let yieldSum = 0; let kgSum = 0;
      for (const l of lots) {
        if (l.product_code !== 'olive_fresh') throw new DomainError('VALIDATION_ERROR', 'Il frantoio lavora solo olive fresche');
        if (!(await inFacilityWarehouse(l))) throw new DomainError('VALIDATION_ERROR', 'Le olive devono essere nel magazzino dello stabilimento del frantoio');
        if (oilQualityOf(l, at) < harvestQuality.oilMinQuality) throw new DomainError('CONTRACT_INELIGIBLE', 'Olive sotto la qualità olearia minima per la molitura: non commercializzabili');
        yieldSum += free(l) * Number(l.attributes.expectedOilYield ?? 0.18); kgSum += free(l);
      }
      const p = processes.milling;
      capacity = main!.capacity;
      if (machine!.code === 'decanter') {
        // Linea modulare: minimo delle portate convertite in kg di olive/h (separatore: kg d'olio/h ÷ resa).
        const line = p.lineRequires.decanter;
        const caps = await requireLine(line);
        const avgYield = kgSum > 0 ? yieldSum / kgSum : 0.18;
        capacity = Math.min(capacity, ...caps.map((c, k) => (line[k] === 'separator' ? c / avgYield : c)));
        startupMachines = [machine!.code, ...line];
      }
      setup = p.setupSeconds; unitCost = ownCost(p.labor, p.other);
      if (!r.outputLocationId) throw new DomainError('VALIDATION_ERROR', 'Scegli il silos di destinazione dell’olio');
      const silo = await locationInfo(q, r.outputLocationId);
      if (silo.type !== 'silo' || silo.facility_id !== machine!.facility.id) throw new DomainError('VALIDATION_ERROR', 'Il silos deve essere nello stesso stabilimento');
      const content = await maybeOne<{ status: string }>(q, `SELECT status FROM inventory_lots WHERE location_id = $1 AND status IN ('available','in_transit') LIMIT 1`, [silo.id]);
      if (content) throw new DomainError('RESOURCE_BUSY', content.status === 'in_transit' ? 'Al silos è destinato olio in viaggio: scegline uno vuoto' : 'Il silos contiene già olio: un silos, un lotto (scegline uno vuoto)');
      outputLocationId = silo.id;
      maxQuantity = kgSum;
      const expectedLitres = yieldSum / Number(OIL_DENSITY_KG_PER_L);
      if (expectedLitres > Number(silo.capacity)) warnings.push(`L’olio atteso (${Math.round(expectedLitres)} l) supera la capacità del silos (${Number(silo.capacity)} l): la molitura si fermerà a silos pieno.`);
      regionId = machine!.facility.region_id;
      break;
    }
    case 'table_load': {
      if (lots.length !== 1) throw new DomainError('VALIDATION_ERROR', 'Si carica un lotto alla volta (un calibro, una cultivar, una qualità)');
      const tl = await planTableLoad(q, companyId, { lot: lots[0]!, containerIds: r.containerIds ?? [], operators: r.operators }, at, lock);
      capacity = tl.capacityPerHour; unitCost = tl.unitCost; maxQuantity = tl.maxQuantity; outputLocationId = tl.outputLocationId;
      regionId = tl.regionId; facilityId = tl.facilityId; warnings.push(...tl.warnings); Object.assign(extra, tl.extra);
      startupMachines = [];
      break;
    }
    case 'crushing':
    case 'pitting':
    case 'pate':
    case 'seasoning': {
      const p = processes[r.process];
      // v3.5.1 §7/§8.2: schiacciatura solo dolcificata; denocciolatura solo sivigliana; condite e patè dalle denocciolate SV.
      const accepted = finishingInputs as unknown as Record<string, string[]>;
      const first = lots[0]!;
      for (const l of lots) {
        if (!accepted[r.process]!.includes(l.product_code)) {
          throw new DomainError('VALIDATION_ERROR', {
            crushing: 'Si schiacciano solo olive dolcificate mature (base DO): mai fresche, sivigliana o deamarizzate',
            pitting: 'Si denocciolano solo olive alla sivigliana mature (base SV)',
            pate: 'Il patè si fa con olive sivigliana denocciolate', seasoning: 'Si condiscono solo olive sivigliana denocciolate',
          }[r.process]!);
        }
        if (r.process === 'crushing' && !isCalibre(l.category_code)) throw new DomainError('VALIDATION_ERROR', 'Le olive devono essere calibrate prima della schiacciatura');
        if (l.product_code !== first.product_code || l.category_code !== first.category_code) {
          throw new DomainError('VALIDATION_ERROR', 'I lotti di una lavorazione devono avere stesso prodotto e calibro');
        }
        if (l.attributes.conforming === false) throw new DomainError('CONTRACT_INELIGIBLE', 'Lotto non conforme');
        if (lotQuality(l) < p.minQuality) throw new DomainError('CONTRACT_INELIGIBLE', `Qualità sotto ${p.minQuality}: le olive non sono idonee alla mensa`);
        if (!(await inFacility(l))) throw new DomainError('VALIDATION_ERROR', 'I lotti devono essere nel magazzino o nei contenitori dello stabilimento della macchina');
      }
      const req = 'requires' in p ? (p.requires as readonly string[]) : [];
      const caps = await requireLine(req);
      capacity = Math.min(main!.capacity, ...caps) * Number(seg.capacityFactor);
      startupMachines = [machine!.code, ...req];
      setup = p.setupSeconds; unitCost = ownCost(p.labor, p.other);
      if (r.process === 'pitting' && r.opticalSelection) {
        // Selezione ottica finale €0,020/kg sull'input della fase (v3.1 §3.4), solo se adottata.
        unitCost = unitCost.plus(D(processes.pitting.opticalSelectionPerKg).times(main!.costFactor));
        extra.opticalSelection = true;
      }
      maxQuantity = lots.reduce((s, l) => s + free(l), 0);
      if ('oilLitresPerKg' in p) {
        // Ricetta multi-input: l'olio EVO è l'ingrediente limitante possibile (v2.9 §3).
        if (!r.oilLotId) throw new DomainError('VALIDATION_ERROR', 'Scegli il lotto di olio EVO da usare come ingrediente');
        const [oil] = await loadLots(q, companyId, [r.oilLotId], lock);
        if (oil!.product_code !== 'oil_bulk' || oil!.attributes.oilClass !== 'evo') throw new DomainError('VALIDATION_ERROR', 'Serve olio extravergine sfuso');
        const oilLoc = await locationInfo(q, oil!.location_id);
        if (oilLoc.facility_id !== machine!.facility.id) throw new DomainError('VALIDATION_ERROR', 'L’olio deve essere in un silos dello stesso stabilimento');
        const ratio = Number(p.oilLitresPerKg);
        ingredient = { lot: oil!, perInput: ratio };
        maxQuantity = Math.min(maxQuantity, free(oil!) / ratio);
        extra.oilLitresPerKg = p.oilLitresPerKg;
      }
      outputLocationId = (await warehouseOf(q, machine!.facility.id))!.id;
      regionId = machine!.facility.region_id;
      break;
    }
    case 'bottling': case 'jarring': case 'traying': case 'bucketing': case 'olive_drumming': case 'oil_drumming': case 'ibc_filling': {
      unit = 'unit';
      const oilProcess = ['bottling', 'oil_drumming', 'ibc_filling'].includes(r.process);
      if (lots.length !== 1) throw new DomainError('VALIDATION_ERROR', oilProcess ? 'Seleziona un lotto di olio sfuso' : 'Seleziona un lotto sfuso da confezionare');
      const l = lots[0]!;
      const manual = r.mode === 'manual';
      const contractor = r.mode === 'contractor';
      if (contractor && r.process !== 'traying') throw new DomainError('VALIDATION_ERROR', 'Il confezionamento conto terzi è disponibile per le vaschette retail');
      // Stabilimento: quello della macchina (o del banco); per il contoterzista quello dove si trova il lotto.
      const lotLoc = await locationInfo(q, l.location_id);
      const fac: FacilityRow = machine?.facility ?? (lotLoc.facility_id ? await lockFacility(q, companyId, lotLoc.facility_id, lock) : null as never);
      if (!fac) throw new DomainError('VALIDATION_ERROR', 'Il lotto deve essere in uno stabilimento');
      if (fac.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Stabilimento ancora in costruzione');
      facilityId = fac.id;
      let sku: { id: string; name: string; packaging_code: string; product_code: string; min_quality: string; brand_id: string; brand_name: string } | null = null;
      if (r.skuId) {
        sku = await maybeOne(q, `SELECT s.id, s.name, s.packaging_code, s.product_code, s.min_quality, s.brand_id, b.name AS brand_name FROM skus s
          JOIN brands b ON b.id = s.brand_id WHERE s.id = $1 AND s.company_id = $2`, [r.skuId, companyId]);
        if (!sku) throw new DomainError('NOT_FOUND', 'Referenza (SKU) inesistente');
      }
      const whStock = await warehouseOf(q, fac.id);
      if (!whStock) throw new DomainError('NO_CAPACITY', 'Serve un’area di magazzino per confezioni e packaging');
      let wantedFormat = sku?.product_code ?? r.format;
      if (!wantedFormat) {
        // Senza formato esplicito: il primo formato per cui c'è packaging in magazzino (o fusti puliti) nello stabilimento.
        const stocked = await many<{ product_code: string }>(q, `SELECT DISTINCT product_code FROM inventory_lots
          WHERE location_id = $1 AND status = 'available' AND quantity > reserved_quantity`, [whStock.id]);
        const codes = new Set(stocked.map((x) => x.product_code));
        const candidates = Object.entries(packingFormats).filter(([, f]) => f.process === r.process && f.input === l.product_code && (!manual || f.manualAllowed));
        for (const [code, f] of candidates) {
          if (f.drumNominal ? (await cleanDrumsAvailable(q, fac.id, f.drumNominal)) > 0 : f.packaging.some((c) => codes.has(c))) { wantedFormat = code; break; }
        }
      }
      const fmt = formatFor(r.process, l.product_code, wantedFormat);
      if (!fmt) throw new DomainError('VALIDATION_ERROR', sku ? 'La referenza è di un altro prodotto o formato' : PACK_NOUN[r.process]!);
      const [outputProduct, format] = fmt;
      // v3.1 §5: nessuna scorciatoia manuale per il retail; un secchiello B2B non diventa una referenza retail.
      if (manual && !format.manualAllowed) {
        throw new DomainError('VALIDATION_ERROR', 'Il confezionamento retail richiede macchine idonee (proprie o conto terzi): a mano si preparano solo fusti e secchielli non retail');
      }
      const isOil = format.family === 'oil';
      if (isOil && !['evo', 'virgin'].includes(String(l.attributes.oilClass))) throw new DomainError('CONTRACT_INELIGIBLE', 'L’olio lampante non è vendibile come alimento');
      if (segment === 'luxury' && (format.container !== 'bottle' || l.attributes.oilClass !== 'evo' || !['0.25', '0.5', '0.75'].includes(format.perUnit))) {
        throw new DomainError('VALIDATION_ERROR', 'Il Luxury esiste solo per EVO in bottiglie da 250, 500 o 750 ml');
      }
      if (l.attributes.conforming === false) throw new DomainError('CONTRACT_INELIGIBLE', 'Lotto non conforme: non si confeziona come alimento');
      if (lotLoc.facility_id !== fac.id) throw new DomainError('VALIDATION_ERROR', isOil ? 'L’olio deve essere in un silos dello stesso stabilimento'
        : 'Il lotto deve essere nel magazzino o in un contenitore dello stesso stabilimento');
      const p = processes[r.process];
      // Cartone S/M/L (decisione del proprietario): quello scelto, altrimenti il primo a magazzino (M, L, S), altrimenti M.
      let carton: { code: string; per: number; size: string } | null = null;
      if (format.carton) {
        const order: CartonSize[] = r.cartonSize ? [r.cartonSize as CartonSize] : ['M', 'L', 'S'];
        const inStock = new Set((await many<{ product_code: string }>(q, `SELECT DISTINCT product_code FROM inventory_lots WHERE location_id = $1 AND status = 'available'
          AND quantity > reserved_quantity AND product_code = ANY($2::text[])`, [whStock.id, Object.values(cartonSizes).map((c) => c.code)])).map((x) => x.product_code));
        const size = order.find((z) => inStock.has(cartonSizes[z].code)) ?? order[0]!;
        carton = { code: cartonSizes[size].code, per: cartonSizes[size].per, size };
      }
      const per = Number(format.perUnit);
      // Linea: macchine della fase, pastorizzatore per il patè, incartonatrice a valle dei formati al dettaglio (v2.9 §1.8).
      // Senza incartonatrice si incartona a mano (postazione manuale: più lenta e più cara, nessuno spazio macchina).
      const cartonerInstalled = carton ? (await bestLineMachine(q, fac.id, 'cartoner', at)) !== null : false;
      let req: string[] = [];
      let caps: number[] = [];
      if (manual) {
        // v3.1 §4.1: un operatore per banco, portata per ciclo manuale completo; costo = ore × €20 × indice salari.
        const rate = manualPackingRate(format.container === 'drum' ? 'drum' : 'bucket', format.container === 'drum' ? format.drumNominal! : per);
        if (!rate) throw new DomainError('VALIDATION_ERROR', 'Formato non previsto per il banco manuale');
        capacity = rate.unitsPerHour;
        unitCost = operatorHourly(wage).div(rate.unitsPerHour);
        setup = 0;
        startupMachines = [];
        Object.assign(extra, { mode: 'manual', unitsPerHour: rate.unitsPerHour, hourlyRate: operatorHourly(wage).toFixed(2) });
      } else if (contractor) {
        const c = processes.traying.contractor;
        byContractor = true;
        req = cartonerInstalled ? ['cartoner'] : [];
        if (req.length) { const best = await bestLineMachine(q, fac.id, 'cartoner', at); caps = best ? [best.capacity] : []; }
        capacity = Math.min(c.capacityUnitsH, ...caps.map((x) => unitsPerHour('cartoner', x, per, carton?.per ?? null)),
          ...(carton && !cartonerInstalled ? [manualCartoning.cartonsPerHour * carton.per] : []));
        setup = c.setupSeconds; unitCost = D(c.pricePerUnit);
        startupMachines = [];
        Object.assign(extra, { mode: 'contractor' });
        warnings.push(`Vaschette conto terzi su linea industriale: € ${c.pricePerUnit} a vaschetta escluso il packaging, che resta tuo.`);
      } else {
        req = [...p.requires, ...(format.pasteurize ? [processes.jarring.pasteurizer] : []), ...(cartonerInstalled ? ['cartoner'] : [])];
        caps = await requireLine(req);
        startupMachines = [machine!.code, ...req];
        const manualCartons = carton && !cartonerInstalled ? [manualCartoning.cartonsPerHour * carton.per] : [];
        capacity = Math.min(unitsPerHour(machine!.code, main!.capacity, per, carton?.per ?? null),
          ...caps.map((c, k) => unitsPerHour(req[k]!, c, per, carton?.per ?? null)), ...manualCartons) * Number(seg.capacityFactor);
        setup = p.setupSeconds;
        const tank = r.process === 'oil_drumming' && format.container === 'tank';
        unitCost = tank ? ownCost(processes.oil_drumming.tankLabor, processes.oil_drumming.tankOther) : ownCost(p.labor, p.other);
        if (format.pasteurize) unitCost = unitCost.plus(processes.jarring.pasteurizationPerUnit);
        Object.assign(extra, { mode: 'machine' });
      }
      const tierOrder = ['economy', 'standard', 'premium', 'luxury'];
      let packagingCode: string;
      let packUnits: number;
      if (format.drumNominal) {
        // v3.1 §2.2: il fusto di vendita è un fusto riutilizzabile pulito della stessa taglia, non un imballaggio a perdere.
        packagingCode = format.packaging[0]!;
        packUnits = await cleanDrumsAvailable(q, fac.id, format.drumNominal);
      } else {
        // Senza referenza: la fascia del segmento se c'è in magazzino, altrimenti la fascia disponibile più vicina.
        const stockedPack = new Set((await many<{ product_code: string }>(q, `SELECT DISTINCT product_code FROM inventory_lots
          WHERE location_id = $1 AND status = 'available' AND quantity > reserved_quantity AND product_code = ANY($2::text[])`, [whStock.id, [...format.packaging]])).map((x) => x.product_code));
        const bySegment = format.packaging.find((c) => c.endsWith(`_${segment}`));
        const near = [...format.packaging].sort((a, b) => Math.abs(tierOrder.indexOf(a.split('_').pop()!) - tierOrder.indexOf(segment))
          - Math.abs(tierOrder.indexOf(b.split('_').pop()!) - tierOrder.indexOf(segment))).find((c) => stockedPack.has(c));
        packagingCode = (bySegment && stockedPack.has(bySegment) ? bySegment : near) ?? bySegment ?? format.packaging[0]!;
        packUnits = 0;
      }
      if (sku) {
        if (!format.packaging.includes(sku.packaging_code)) throw new DomainError('VALIDATION_ERROR', 'La referenza è di un altro prodotto o formato');
        if (lotQuality(l) < Number(sku.min_quality)) throw new DomainError('CONTRACT_INELIGIBLE', `Qualità sotto il minimo della referenza (${Number(sku.min_quality)})`);
        packagingCode = sku.packaging_code;
        Object.assign(extra, { skuId: sku.id, skuName: sku.name, brandId: sku.brand_id, brandName: sku.brand_name });
      }
      Object.assign(extra, { packagingCode, outputProduct, perUnit: format.perUnit, format: format.format, family: format.family, container: format.container,
        ...(format.drumNominal ? { drumNominal: format.drumNominal } : {}),
        ...(carton ? { cartonCode: carton.code, perCarton: carton.per, cartonSize: carton.size } : {}) });
      const stockOf = async (code: string) => Number((await one<{ units: string }>(q, `SELECT coalesce(sum(quantity - reserved_quantity),0)::text AS units FROM inventory_lots
        WHERE location_id = $1 AND product_code = $2 AND status = 'available'`, [whStock.id, code])).units);
      if (!format.drumNominal) packUnits = await stockOf(packagingCode);
      if (carton) {
        unitCost = unitCost.plus(cartonerInstalled ? D(cartoningCostPerCarton).div(carton.per)
          : D(manualCartoning.laborPerCarton).times(wage).div(100).div(carton.per));
        extra.cartoning = cartonerInstalled ? 'machine' : 'manual';
        if (!cartonerInstalled) warnings.push(`Incartonamento a mano: al massimo ${manualCartoning.cartonsPerHour} cartoni/h e € ${manualCartoning.laborPerCarton} di manodopera a cartone. Con l’incartonatrice si va più veloci e si spende € ${cartoningCostPerCarton} a cartone.`);
      }
      maxQuantity = Math.min(Math.floor(free(l) / per + 1e-9), Math.floor(packUnits));
      if (packUnits <= 0) {
        warnings.push(format.drumNominal ? `Nessun fusto da ${format.drumNominal} kg vuoto e pulito nello stabilimento: acquistali o pulisci quelli svuotati.`
          : `Nessun «${packagingCatalog.find((x) => x.code === packagingCode)?.name}» in magazzino: acquista il packaging prima di avviare.`);
      }
      if (carton) {
        const cartons = await stockOf(carton.code);
        maxQuantity = Math.min(maxQuantity, Math.floor(cartons) * carton.per);
        if (cartons <= 0) warnings.push(`Nessun «${packagingCatalog.find((x) => x.code === carton.code)?.name}» in magazzino: acquista i cartoni prima di avviare.`);
      }
      if (manual) {
        warnings.push(`Banco manuale: ${capacity} confezioni/h per operatore, € ${operatorHourly(wage).toFixed(2).replace(".", ",")} l’ora reale; un solo addebito di lavoro, packaging a parte.`);
      }
      outputLocationId = whStock.id;
      regionId = fac.region_id;
      break;
    }
    case 'transfer': {
      // v3.5.3 §13: distanza di gioco fra le zone, tipo di spedizione non scelto dal giocatore, costo e tempo reali per fascia.
      if (!r.destinationLocationId) throw new DomainError('VALIDATION_ERROR', 'Scegli la destinazione');
      const dest = await locationInfo(q, r.destinationLocationId);
      if (dest.company_id !== companyId || dest.type === 'silo') throw new DomainError('VALIDATION_ERROR', 'Destinazione non valida');
      if (dest.facility_id) {
        const f = await lockFacility(q, companyId, dest.facility_id, false);
        if (f.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Lo stabilimento di destinazione è ancora in costruzione');
      }
      let km = 0;
      for (const l of lots) {
        if (productOf(l.product_code).unit !== 'kg') throw new DomainError('VALIDATION_ERROR', 'In questa versione si trasportano solo prodotti sfusi a peso (kg)');
        if (l.product_code !== lots[0]!.product_code) throw new DomainError('VALIDATION_ERROR', 'Una spedizione trasporta un solo prodotto');
        const src = await locationInfo(q, l.location_id);
        if (src.id === dest.id) throw new DomainError('VALIDATION_ERROR', 'Il lotto è già nella destinazione');
        km = Math.max(km, regionDistanceKm(src.region_code, dest.region_code));
      }
      const fresh = lots[0]!.product_code === 'olive_fresh';
      const kind = shipmentKind({ km, freshOlives: fresh, ownGoods: true });
      byContractor = true; capacity = 1; setup = 0;
      maxQuantity = Math.min(lots.reduce((s, l) => s + free(l), 0), Math.max(0, Number(dest.capacity) - (await locationUsageKg(q, dest.id))));
      unitCost = D(0);
      Object.assign(extra, { transport: { kind, km, carrier: r.carrier ?? 'contractor', allowOverflow: !!r.allowOverflow } });
      if (fresh && km > logistics.agriculturalMaxKm) warnings.push(`Olive fresche oltre ${logistics.agriculturalMaxKm} km: si applica la tariffa commerciale a pallet; la qualità cala durante il viaggio.`);
      outputLocationId = dest.id;
      regionId = dest.region_id;
      break;
    }
  }

  // Stato della macchina principale (manuale v1.2 §8): capacità × machine_factor (fissata all'avvio)
  // e maggiori consumi nelle fasce basse. Le macchine di linea entrano già ridotte nel minimo.
  if (machine && !byContractor) {
    // v3.5.3 §9: capacità × effetto della condizione C e della vita strutturale W; sovracosto di lavorazione secondo C.
    const f = machine.effects.capacity;
    if (batchHours === null) capacity = capacity * f;
    const extraCost = machine.effects.surcharge;
    if (extraCost > 0) {
      unitCost = unitCost.times(1 + extraCost);
      warnings.push(`Condizione ${Math.round(machine.condition)}%: capacità al ${Math.round(f * 100)}% e lavorazione +${Math.round(extraCost * 100)}%. Un ripristino riporta la condizione a 100.`);
    }
    if (machine.effects.warn) warnings.push(`Vita strutturale consumata ${Math.round(machine.wShare * 100)}%: oltre l'80% calano capacità${machine.effects.qMalus > 0 || r.process === 'milling' ? ' e qualità dell’olio' : ''}; la manutenzione non la ripristina.`);
    // Malus Q strutturale del frantoio: il massimo fra le macchine di estrazione della linea, mai la somma.
    const qMalus = Math.max(machine.effects.qMalus, r.process === 'milling' ? lineQMalus : 0);
    if (qMalus > 0) { extra.structuralQMalus = Number(qMalus.toFixed(2)); warnings.push(`Frantoio a fine vita: −${qMalus.toFixed(1).replace('.', ',')} punti di qualità sull’olio.`); }
    extra.lineMachineIds = lineMachineIds;
  }
  // Quantità: esatta, percentuale o tutto il disponibile all'avvio (snapshot, v2.9 §3).
  const wanted = r.quantity ?? (r.percent !== undefined ? maxQuantity * r.percent / 100 : maxQuantity);
  const quantity = isPacking(r.process) ? Math.floor(Math.min(wanted, maxQuantity) + 1e-9) : roundQty(Math.min(wanted, maxQuantity));
  if (r.quantity !== undefined && r.quantity > maxQuantity + 1e-9) {
    throw new DomainError('NO_STOCK', `Massimo ${roundQty(maxQuantity).toLocaleString('it-IT')} ${unit}`);
  }
  if (!(quantity > 0)) throw new DomainError('NO_STOCK', 'Nessuna quantità lavorabile');
  if (r.process === 'transfer') {
    const t = extra.transport as { kind: ShipmentKind; km: number; carrier: string; allowOverflow: boolean };
    const quote = shipmentQuote({ km: t.km, kind: t.kind, quantity: quantity, massKg: quantity, palletCapacity: palletCapacityOf(lots[0]!.product_code, 'kg') });
    let cost = quote.cost;
    if (t.carrier === 'own' && t.kind === 'commercial') {
      const v = await freeVehicle(q, companyId, at);
      const plan = carrierPlan({ pallets: quote.pallets, contractorCost: quote.cost, vehicleCapacity: v === null ? null : v === 'busy' ? (farmEquipment.find((e) => e.code === 'truck')?.capacity ?? 0) : v.capacity,
        vehicleFree: v !== 'busy', allowOverflow: t.allowOverflow });
      if (!plan.ok) {
        throw new DomainError('RESOURCE_BUSY', plan.reason === 'NO_VEHICLE' ? 'Non hai un autocarro: acquistalo o affida il trasporto al conto terzi'
          : plan.reason === 'VEHICLE_BUSY' ? 'L’autocarro è in viaggio o non è ancora rientrato: autorizza il conto terzi o attendi'
          : `L’autocarro porta ${(v as { capacity: number }).capacity} pallet per viaggio: autorizza il conto terzi per i ${quote.pallets - (v as { capacity: number }).capacity} pallet in più`);
      }
      cost = plan.cost;
      if (plan.ownPallets > 0 && v && v !== 'busy') {
        Object.assign(extra, { vehicleAssetId: v.id, ownPallets: plan.ownPallets,
          vehicleFreeAt: new Date(at.getTime() + 2 * quote.minutes * 60_000).toISOString() });
      }
    }
    Object.assign(extra.transport as object, { pallets: quote.pallets, minutes: quote.minutes, cost: cost.toFixed(2) });
    // Tempo reale della fascia, non arrotondato ai tick: tutta la merce arriva insieme alla fine.
    setup = Math.max(0, Math.round(quote.minutes * 60) - 1);
    capacity = quantity * 3600 * 1.000001;
    unitCost = D(cost).div(quantity);
    if (t.kind !== 'internal_local') warnings.push(`${t.kind === 'farm_direct' ? 'Conferimento agricolo' : `Trasporto commerciale, ${quote.pallets} pallet`}: ${t.km} km, € ${cost.toFixed(2)}, arrivo in ${quote.minutes} min.`);
  }
  // Ripartizione FIFO sui lotti nell'ordine scelto dal giocatore (per il confezionamento: litri o kg).
  const allocations: Plan['allocations'] = [];
  let left = isPacking(r.process) ? quantity * Number(extra.perUnit) : quantity;
  for (const l of lots) {
    if (left <= 0) break;
    const take = roundQty(Math.min(free(l), left));
    if (take > 0) allocations.push({ lot: l, quantity: take, role: 'main' });
    left = roundQty(left - take);
  }
  if (ingredient) allocations.push({ lot: ingredient.lot, quantity: roundQty(quantity * ingredient.perInput), role: 'ingredient' });
  // Avviamento per macchina (v2.9 §2.4), ripartito sul lotto: sostituisce la pulizia ordinaria.
  if (machine && extra.mode !== 'manual') {
    const rows = await installedMachines(q, machine.facility.id);
    const startup = startupMachines.reduce((s2, c) => {
      const size = c === machine!.code ? machine!.size : (rows.filter((x) => x.code === c).sort((a, b) => machineOf(b.code, b.size).capacity - machineOf(a.code, a.size).capacity)[0]?.size ?? 'M');
      return s2.plus(machineOf(c, size).startupCost);
    }, D(0));
    extra.startupCost = startup.toFixed(2);
    unitCost = unitCost.times(TRANSFORMING.includes(r.process) || isPacking(r.process) ? seg.costFactor : '1').plus(startup.div(quantity));
  }
  return {
    process: r.process, unit, quantity, maxQuantity: roundQty(maxQuantity), allocations, machine, byContractor, capacityPerHour: capacity,
    setupSeconds: setup, batchHours, unitCost, estimate: roundCent(unitCost.times(quantity)), outputLocationId,
    facilityId, regionId, warnings, extra,
  };
}

export interface ProcessQuoteDto {
  process: IndustrialType; name: string; unit: string; quantity: number; maxQuantity: number; unitCost: string; estimate: string;
  capacityPerHour: number; durationSeconds: number; batch: boolean; byContractor: boolean; warnings: string[];
  inputs: Array<{ lotId: string; quantity: number }>;
  /** v3.5.3 §13: preventivo di trasporto (tipo, km, pallet, minuti, costo). */
  transport?: { kind: string; km: number; pallets: number; minutes: number; cost: string; carrier: string };
  /** v3.1: dettaglio del costo (consumabili, lavoro attivo, energia), contenitori e modalità manuale/industriale. */
  details: { mode?: string; containers?: number; operatorHours?: number; costBreakdown?: { consumables: string; labor: string; energy: string; laborHours: number;
    items: Array<{ item: string; name: string; quantity: number; unit: string; cost: string }> } };
}

/** Somma i dettagli di costo dei contenitori di una fase (consumabili con quantità equivalenti, lavoro, energia). */
function phaseDetails(p: Plan): ProcessQuoteDto['details'] {
  const jobs = (p.extra.containerJobs as Array<{ breakdown: { consumables?: string; labor?: string; energy?: string; laborHours?: number; items?: Array<{ item: string; name: string; quantity: number; unit: string; cost: string }>;
    detergent?: string; water?: string } }> | undefined) ?? [];
  const containers = jobs.length || ((p.extra.containerIds as string[] | undefined)?.length ?? 0) || undefined;
  const mode = p.extra.mode as string | undefined;
  const operatorHours = mode === 'manual' ? Number((p.quantity / Math.max(1e-9, p.capacityPerHour)).toFixed(4)) : undefined;
  if (!jobs.length) return { mode, containers, operatorHours };
  const items = new Map<string, { item: string; name: string; quantity: number; unit: string; cost: Decimal }>();
  let consumables = D(0); let labor = D(0); let energy = D(0); let laborHours = 0;
  for (const j of jobs) {
    const b = j.breakdown;
    if (b.items) {
      consumables = consumables.plus(b.consumables ?? 0); labor = labor.plus(b.labor ?? 0); energy = energy.plus(b.energy ?? 0); laborHours += b.laborHours ?? 0;
      for (const it of b.items) {
        const x = items.get(it.item) ?? { item: it.item, name: it.name, quantity: 0, unit: it.unit, cost: D(0) };
        x.quantity += it.quantity; x.cost = x.cost.plus(it.cost); items.set(it.item, x);
      }
    } else {
      // Pulizia: lavoro attivo, detergente e acqua.
      consumables = consumables.plus(b.detergent ?? 0).plus(b.water ?? 0); labor = labor.plus(b.labor ?? 0); laborHours += b.laborHours ?? 0;
    }
  }
  return { mode, containers, costBreakdown: { consumables: consumables.toFixed(2), labor: labor.toFixed(2), energy: energy.toFixed(2), laborHours: Number(laborHours.toFixed(3)),
    items: [...items.values()].map((x) => ({ ...x, quantity: Number(x.quantity.toFixed(3)), cost: x.cost.toFixed(2) })) } };
}

function durationOf(p: Plan) {
  return p.batchHours !== null ? p.batchHours * 3600 : estimatedDurationSeconds(p.quantity, p.capacityPerHour, p.setupSeconds);
}

export async function quoteProcess(q: Queryable, companyId: string, r: ProcessRequest, at: Date): Promise<ProcessQuoteDto> {
  const p = await planProcess(q, companyId, r, at, false);
  return {
    process: p.process, name: processes[p.process].name, unit: p.unit, quantity: p.quantity, maxQuantity: p.maxQuantity,
    unitCost: p.unitCost.toFixed(4), estimate: toMoneyString(p.estimate), capacityPerHour: p.capacityPerHour, durationSeconds: durationOf(p),
    batch: p.batchHours !== null, byContractor: p.byContractor, warnings: p.warnings,
    inputs: p.allocations.map((a) => ({ lotId: a.lot.id, quantity: a.quantity })),
    details: phaseDetails(p),
    ...(p.extra.transport ? { transport: p.extra.transport as ProcessQuoteDto['transport'] } : {}),
  };
}

/** Avvio manuale di un processo (base): prenota input e cassa; il batch consuma l'input all'avvio. */
export async function startProcess(tx: Tx, i: ProcessRequest & { worldId: string; companyId: string; userId: string; at: Date }) {
  const plan = await planProcess(tx, i.companyId, i, i.at, true);
  const ctx = await loadWorldCtx(tx, i.worldId);
  const season = Math.max(1, seasonAt(ctx.epoch, i.at).seasonNo);
  const id = randomUUID();
  await reserveCash(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'operation', sourceId: id, amount: plan.estimate });
  const duration = durationOf(plan);
  const expectedEnd = new Date(i.at.getTime() + duration * 1000);
  const op = await one<{ id: string; world_id: string; company_id: string; anchor_at: Date; expected_end_at: Date; anchor_interval: number }>(tx,
    `INSERT INTO operations(id, world_id, company_id, type, season_no, unit, authorized_quantity, capacity_per_hour, setup_seconds, unit_cost, cost_estimate,
       status, anchor_at, work_from, started_at, expected_end_at, payload, started_by, facility_id, machine_id, output_location_id, by_contractor)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'running',$12,$13,$12,$14,$15,$16,$17,$18,$19,$20)
     RETURNING id, world_id, company_id, anchor_at, expected_end_at, anchor_interval`,
    [id, i.worldId, i.companyId, plan.process, season, plan.unit, plan.quantity, plan.capacityPerHour || 1, plan.setupSeconds, plan.unitCost.toFixed(6),
     toMoneyString(plan.estimate), i.at, new Date(i.at.getTime() + plan.setupSeconds * 1000), expectedEnd,
     JSON.stringify({ process: plan.process, batchHours: plan.batchHours, regionId: plan.regionId, ...plan.extra, ...(i.productionOrder ? { productionOrder: i.productionOrder } : {}) }), i.userId, plan.facilityId, plan.machine?.id ?? null,
     plan.outputLocationId, plan.byContractor],
  ).catch((e: { code?: string }) => {
    if (e.code === '23505') throw new DomainError('RESOURCE_BUSY', 'La macchina sta già lavorando un’altra operazione');
    throw e;
  });
  for (const a of plan.allocations) {
    await tx.query(`INSERT INTO operation_inputs(operation_id, lot_id, authorized_quantity, role) VALUES ($1,$2,$3,$4)`, [id, a.lot.id, a.quantity, a.role]);
    await tx.query(`UPDATE inventory_lots SET reserved_quantity = reserved_quantity + $2 WHERE id = $1`, [a.lot.id, a.quantity]);
  }
  if (isContainerBatch(plan.process) || plan.process === 'table_load') {
    // v3.1: contenitori riservati e lavori per contenitore; il lotto resta nel contenitore (prenotato) fino a fine fase.
    await startContainerJobs(tx, { id, type: plan.process, payload: plan.extra }, i.at, expectedEnd);
  }
  await scheduleTick(tx, op, 1);
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'OPERATION_STARTED', aggregateType: 'operation', aggregateId: id,
    payload: { type: plan.process, quantity: plan.quantity, unit: plan.unit, estimate: toMoneyString(plan.estimate) }, actor: `user:${i.userId}` });
  return { operationId: id, quote: { ...(await quoteSummary(plan)), durationSeconds: duration, expectedEndAt: expectedEnd.toISOString() } };
}

async function quoteSummary(p: Plan) {
  return { process: p.process, quantity: p.quantity, unit: p.unit, estimate: toMoneyString(p.estimate), warnings: p.warnings,
    ...(p.extra.transport ? { transport: p.extra.transport } : {}) };
}

interface IndustrialOpRow {
  id: string; world_id: string; company_id: string; type: IndustrialType; season_no: number; unit: string; authorized_quantity: string; processed_quantity: string;
  capacity_per_hour: string; unit_cost: string; cost_estimate: string; cost_accrued: string; status: string; anchor_at: Date; work_from: Date;
  next_interval: number; anchor_interval: number; expected_end_at: Date; facility_id: string | null; machine_id: string | null; output_location_id: string;
  by_contractor: boolean; wip_quantity: string; wip_value: string; payload: Record<string, unknown>;
}

/** Tick di un processo industriale (continuo o batch). Chiamato dal dispatcher di OPERATION_OUTPUT_TICK. */
export async function executeIndustrialTick(tx: Tx, op: IndustrialOpRow, p: { anchorMs: number; interval: number }, at: Date): Promise<void> {
  const eventId = `tick:${op.id}:${p.anchorMs}:${p.interval}`;
  const outputs: Array<Record<string, unknown>> = [];
  const isBatch = processes[op.type as ProcessCode].kind === 'batch';
  let processed = 0;
  let cost = D(0);
  let bindingLimit: string | null = null;

  if (isBatch) {
    // Avanzamento visibile ogni 20 minuti; output solo a fine ciclo (§10).
    if (at.getTime() >= new Date(op.expected_end_at).getTime()) {
      // v3.1: fine della fase in ogni contenitore del lotto; costo della fase addebitato una sola volta.
      processed = Number(op.authorized_quantity);
      cost = await completeContainerJobs(tx, op, at, eventId, outputs);
    } else {
      outputs.push({ progress: Math.min(1, (at.getTime() - new Date(op.anchor_at).getTime()) / (new Date(op.expected_end_at).getTime() - new Date(op.anchor_at).getTime())) });
    }
  } else {
    const allInputs = await many<{ lot_id: string; authorized_quantity: string; consumed_quantity: string; role: string }>(tx,
      `SELECT lot_id, authorized_quantity, consumed_quantity, role FROM operation_inputs WHERE operation_id = $1 AND NOT released ORDER BY ctid`, [op.id]);
    const inputs = allInputs.filter((x) => x.role === 'main');
    const ingredients = allInputs.filter((x) => x.role === 'ingredient');
    const inputLeft = inputs.reduce((s, x) => s + Number(x.authorized_quantity) - Number(x.consumed_quantity), 0);
    const remaining = Number(op.authorized_quantity) - Number(op.processed_quantity);
    const packing = isPacking(op.type);
    const limits = [{ code: 'input', max: packing ? Math.floor(inputLeft / perUnitOf(op) + 1e-9) : inputLeft }];
    if (ingredients.length && op.payload.oilLitresPerKg) {
      const ingLeft = ingredients.reduce((s, x) => s + Number(x.authorized_quantity) - Number(x.consumed_quantity), 0);
      limits.push({ code: 'input', max: ingLeft / Number(op.payload.oilLitresPerKg) });
    }
    const outLoc = await locationInfo(tx, op.output_location_id);
    await tx.query('SELECT id FROM storage_locations WHERE id = $1 FOR UPDATE', [outLoc.id]);
    const outFree = Math.max(0, Number(outLoc.capacity) - (await locationUsageKg(tx, outLoc.id)));
    if (op.type === 'milling') {
      const y = await weightedYield(tx, inputs);
      limits.push({ code: 'output', max: y > 0 ? (outFree * Number(OIL_DENSITY_KG_PER_L)) / y : 0 });
    } else if (packing) {
      const packCode = String(op.payload.packagingCode);
      const drumNominal = op.payload.drumNominal ? Number(op.payload.drumNominal) : null;
      const pack = drumNominal ? { units: String(await cleanDrumsAvailable(tx, op.facility_id!, drumNominal)) }
        : await one<{ units: string }>(tx, `SELECT coalesce(sum(quantity - reserved_quantity),0)::text AS units FROM inventory_lots
        WHERE location_id = $1 AND product_code = $2 AND status = 'available'`, [outLoc.id, packCode]);
      limits.push({ code: 'packaging', max: Math.floor(Number(pack.units)) });
      if (op.payload.cartonCode) {
        // Un cartone si apre alla prima confezione che ci entra: confezioni ancora possibili con i cartoni a magazzino.
        const per = Number(op.payload.perCarton);
        const cartons = await one<{ units: string }>(tx, `SELECT coalesce(sum(quantity - reserved_quantity),0)::text AS units FROM inventory_lots
          WHERE location_id = $1 AND product_code = $2 AND status = 'available'`, [outLoc.id, String(op.payload.cartonCode)]);
        const done = Number(op.processed_quantity);
        limits.push({ code: 'packaging', max: Math.max(0, (Math.ceil(done / per - 1e-9) + Math.floor(Number(cartons.units))) * per - done) });
      }
      // Ogni confezione piena pesa più del packaging vuoto che sostituisce (e dello sfuso, se era nello stesso magazzino).
      const inputHere = await maybeOne(tx, 'SELECT 1 FROM inventory_lots WHERE id = $1 AND location_id = $2', [inputs[0]?.lot_id, outLoc.id]);
      const packKg = drumNominal ? drumSpec(drumNominal)!.tareKg : productOf(packCode).kgPerUnit;
      const delta = productOf(String(op.payload.outputProduct)).kgPerUnit - packKg - (inputHere ? perUnitOf(op) : 0);
      limits.push({ code: 'output', max: delta > 0 ? Math.floor(outFree / delta) : Number.MAX_SAFE_INTEGER });
    } else if (op.type === 'transfer') {
      // Lo spazio è già riservato dalla partenza (trasferimento in arrivo): si riaggiunge il proprio residuo.
      limits.push({ code: 'output', max: outFree + remaining });
    } else if (op.type === 'table_load') {
      limits.push({ code: 'output', max: await loadRoomLeft(tx, op.id) });
    }
    const tick = computeTick({ workFrom: Math.max(new Date(op.work_from).getTime(), new Date(op.anchor_at).getTime()), tickAt: at.getTime(),
      capacityPerHour: Number(op.capacity_per_hour), remainingAuthorized: remaining, limits });
    processed = packing ? Math.floor(tick.processable + 1e-9) : tick.processable;
    bindingLimit = tick.bindingLimit;
    const totalProcessed = roundQty(Number(op.processed_quantity) + processed);
    const accrued = DecimalMin(roundCent(D(op.unit_cost).times(totalProcessed)), D(op.cost_estimate));
    cost = accrued.minus(op.cost_accrued);
    if (processed > 0) await continuousTick(tx, op, inputs, ingredients, processed, cost, at, eventId, outputs);
  }

  // Usura e guasti (manuale v1.2 §8): ore di lavoro effettivo del tick sulle macchine dell'operazione.
  let breakdown: Awaited<ReturnType<typeof wearMachines>> = null;
  if (isContainerBatch(op.type) && ((op.payload.containerAssetIds as string[] | undefined) ?? []).length) {
    // Silos in vetroresina: usura per le ore di permanenza, nessun guasto a ciclo avviato.
    const prevAt = Math.max(new Date(op.work_from).getTime(), new Date(op.anchor_at).getTime());
    const hours = Math.max(0, Math.min(at.getTime(), new Date(op.expected_end_at).getTime()) - prevAt) / HOUR;
    await wearMachines(tx, { assetIds: op.payload.containerAssetIds as string[], operationId: op.id, hours, at, tickKey: eventId, failures: false });
  } else if (op.machine_id && !op.by_contractor && op.payload.mode !== 'manual') {
    const prevAt = Math.max(new Date(op.work_from).getTime(), new Date(op.anchor_at).getTime());
    const hours = isBatch ? Math.max(0, Math.min(at.getTime(), new Date(op.expected_end_at).getTime()) - prevAt) / HOUR
      : processed / Math.max(1e-9, Number(op.capacity_per_hour));
    const ids = [op.machine_id, ...((op.payload.lineMachineIds as string[] | undefined) ?? [])];
    // I vasconi a lotti non si guastano a ciclo avviato: solo usura. Nessun guasto all'ultimo tick.
    const finishing = Number(op.processed_quantity) + processed >= Number(op.authorized_quantity) - 1e-6;
    breakdown = await wearMachines(tx, { assetIds: [...new Set(ids)], operationId: op.id, hours, at, tickKey: eventId, failures: !isBatch && !finishing,
      processedKg: op.unit === 'kg' ? processed : undefined });
    if (breakdown) outputs.push({ breakdown: breakdown.name, until: breakdown.until.toISOString() });
  }

  await consumeReservation(tx, op.company_id, 'operation', op.id, cost);
  await tx.query(`INSERT INTO production_ticks(operation_id, interval_index, execute_at, work_hours, processed_quantity, cost, outputs, binding_limit)
                  VALUES ($1,$2,$3,0,$4,$5,$6,$7)`, [op.id, p.interval, at, processed, toMoneyString(cost), JSON.stringify(outputs), bindingLimit]);
  const totalProcessed = roundQty(Number(op.processed_quantity) + processed);
  const inputLeftAfter = await one<{ left: string }>(tx,
    `SELECT coalesce(sum(authorized_quantity - consumed_quantity),0)::text AS left FROM operation_inputs WHERE operation_id = $1 AND NOT released AND role = 'main'`, [op.id]);
  let status: 'running' | 'completed' | 'blocked' = 'running';
  let reason: string | null = null;
  if (isBatch) {
    if (at.getTime() >= new Date(op.expected_end_at).getTime()) status = 'completed';
  } else if (totalProcessed >= Number(op.authorized_quantity) - 1e-6 || Number(inputLeftAfter.left) <= 1e-6 ||
             (isPacking(op.type) && Number(inputLeftAfter.left) < perUnitOf(op) - 1e-9)) {
    status = 'completed';
  } else if (breakdown) {
    status = 'blocked'; reason = 'MACHINE_BREAKDOWN';
  } else if (processed <= 0 && (bindingLimit === 'output' || bindingLimit === 'packaging')) {
    status = 'blocked'; reason = bindingLimit === 'packaging' ? 'NO_STOCK' : 'NO_CAPACITY';
  }
  const workFrom = new Date(Math.max(at.getTime(), new Date(op.work_from).getTime()));
  const accrued = D(op.cost_accrued).plus(cost);
  if (status === 'running') {
    let expectedEnd = new Date(op.expected_end_at);
    if (!isBatch && at.getTime() >= expectedEnd.getTime()) {
      const left = Number(op.authorized_quantity) - totalProcessed;
      expectedEnd = new Date(at.getTime() + Math.ceil((left / Number(op.capacity_per_hour)) * 3600) * 1000);
    }
    await tx.query(`UPDATE operations SET processed_quantity = $2, cost_accrued = $3, work_from = $4, next_interval = next_interval + 1,
                      expected_end_at = $5, version = version + 1 WHERE id = $1`, [op.id, isBatch ? 0 : totalProcessed, toMoneyString(accrued), workFrom, expectedEnd]);
    await scheduleTick(tx, { ...op, expected_end_at: expectedEnd }, p.interval + 1);
  } else {
    await tx.query(`UPDATE operations SET processed_quantity = $2, cost_accrued = $3, work_from = $4, status = $5::operation_status, blocked_reason = $6,
                      next_interval = next_interval + 1, ended_at = CASE WHEN $5 = 'completed' THEN $7::timestamptz ELSE NULL END, version = version + 1 WHERE id = $1`,
      [op.id, totalProcessed, toMoneyString(accrued), workFrom, status, reason, at]);
    if (status === 'completed') {
      await finishIndustrial(tx, op, at, 'completed');
      // v3.5.1 §8.4: la fase successiva dell'ordine commerciale parte sull'output effettivo.
      await advanceProductionOrder(tx, op as unknown as { id: string; payload: Record<string, unknown> }, at, 'completed');
      // v3.5.3 §2: linea di molitura libera → parte il lotto successivo della coda autorizzata (anche offline, anche Base).
      if (op.type === 'milling' && op.facility_id) { const { dispatchMillingQueue } = await import('./milling-queue'); await dispatchMillingQueue(tx, op.world_id, at, op.facility_id); }
    }
    else if (reason !== 'MACHINE_BREAKDOWN') await notify(tx, { worldId: op.world_id, companyId: op.company_id, type: 'OPERATION_BLOCKED',
      message: `${processes[op.type as ProcessCode].name} ferma: ${reason === 'NO_STOCK' ? 'packaging vuoto esaurito' : 'spazio di uscita pieno'}. Libera spazio o rifornisci e riprendi.` });
  }
  await writeOutbox(tx, { worldId: op.world_id, companyId: op.company_id, type: 'OPERATION_TICK', aggregateType: 'operation', aggregateId: op.id,
    payload: { interval: p.interval, processed, status, cost: toMoneyString(cost), outputs }, actor: 'system:scheduler' });
}

const DecimalMin = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);

async function weightedYield(q: Queryable, inputs: Array<{ lot_id: string; authorized_quantity: string; consumed_quantity: string }>) {
  let kg = 0;
  let oil = 0;
  for (const x of inputs) {
    const left = Number(x.authorized_quantity) - Number(x.consumed_quantity);
    if (left <= 0) continue;
    const l = await one<LotRow>(q, 'SELECT * FROM inventory_lots WHERE id = $1', [x.lot_id]);
    kg += left;
    oil += left * Number(l.attributes.expectedOilYield ?? 0.18);
  }
  return kg > 0 ? oil / kg : 0;
}

/** Processi continui: consuma gli input FIFO e produce le uscite del tick, con contabilità e bilancio di massa. */
async function continuousTick(
  tx: Tx, op: IndustrialOpRow, inputs: Array<{ lot_id: string; authorized_quantity: string; consumed_quantity: string }>,
  ingredientInputs: Array<{ lot_id: string; authorized_quantity: string; consumed_quantity: string }>,
  processed: number, cost: Decimal, at: Date, eventId: string, outputs: Array<Record<string, unknown>>,
) {
  // Quantità di input da consumare: per il confezionamento litri o kg = unità × contenuto.
  let need = isPacking(op.type) ? processed * perUnitOf(op) : processed;
  const consumed: Array<{ lot: LotRow; qty: number; value: Decimal; quality: number }> = [];
  for (const x of inputs) {
    if (need <= 1e-9) break;
    const left = Number(x.authorized_quantity) - Number(x.consumed_quantity);
    const take = roundQty(Math.min(left, need));
    if (take <= 0) continue;
    const lot = await one<LotRow>(tx, 'SELECT * FROM inventory_lots WHERE id = $1 FOR UPDATE', [x.lot_id]);
    const c = await consumeReserved(tx, lot, take, at, `${eventId}:in:${lot.id}`);
    await tx.query('UPDATE operation_inputs SET consumed_quantity = consumed_quantity + $3 WHERE operation_id = $1 AND lot_id = $2', [op.id, x.lot_id, take]);
    consumed.push({ lot, qty: take, value: c.value, quality: c.quality });
    need = roundQty(need - take);
  }
  // Ingredienti (olio EVO per patè e condite): consumati in proporzione ai kg di olive lavorati.
  const ingredients: Array<{ lot: LotRow; qty: number; value: Decimal; quality: number }> = [];
  let ingNeed = op.payload.oilLitresPerKg ? roundQty(processed * Number(op.payload.oilLitresPerKg)) : 0;
  for (const x of ingredientInputs) {
    if (ingNeed <= 1e-9) break;
    const take = roundQty(Math.min(Number(x.authorized_quantity) - Number(x.consumed_quantity), ingNeed));
    if (take <= 0) continue;
    const lot = await one<LotRow>(tx, 'SELECT * FROM inventory_lots WHERE id = $1 FOR UPDATE', [x.lot_id]);
    const c = await consumeReserved(tx, lot, take, at, `${eventId}:ing:${lot.id}`);
    await tx.query('UPDATE operation_inputs SET consumed_quantity = consumed_quantity + $3 WHERE operation_id = $1 AND lot_id = $2', [op.id, x.lot_id, take]);
    ingredients.push({ lot, qty: take, value: c.value, quality: c.quality });
    ingNeed = roundQty(ingNeed - take);
  }
  const ingValue = ingredients.reduce((s2, c) => s2.plus(c.value), D(0));
  const ingLitres = ingredients.reduce((s2, c) => s2 + c.qty, 0);
  const inValue = consumed.reduce((s, c) => s.plus(c.value), D(0));
  const inQty = consumed.reduce((s, c) => s + c.qty, 0);
  const avgQuality = inQty > 0 ? consumed.reduce((s, c) => s + c.quality * c.qty, 0) / inQty : 0;
  const segment = (op.payload.segment as ProcessingSegment | undefined) ?? 'standard';
  const certs = await outputCertifications(tx, [...consumed, ...ingredients].map((c) => c.lot), op.facility_id);
  const first = consumed[0]?.lot;
  const origin = { regionId: first?.origin_region_id ?? null, cultivarCode: first?.cultivar_code ?? null, season: first?.harvest_season ?? null };
  const parents = [...consumed, ...ingredients].map((c) => ({ lotId: c.lot.id, quantity: c.qty, unit: c.lot.unit }));
  const base = { worldId: op.world_id, companyId: op.company_id, locationId: op.output_location_id, operationId: op.id, eventId, at, origin };
  const lines: Array<{ accountCode: string; debit?: string; credit?: string }> = [];
  const credit = (account: string, v: Decimal) => { if (v.gt(0)) lines.push({ accountCode: account, credit: v.toFixed(2) }); };

  switch (op.type) {
    case 'table_load': {
      // v3.1 §3.1: lavaggio/selezione e carico; i kg entrano nei contenitori riservati, uno per uno, senza miscelazioni.
      const lot = first!;
      const placed = await distributeLoad(tx, { op, lot, qty: inQty, value: inValue, cost, quality: avgQuality, at, eventId });
      outputs.push({ loadedKg: inQty, containers: placed.length });
      const acc = productOf(lot.product_code).account;
      lines.push({ accountCode: acc, debit: cost.toFixed(2) }); credit('1000', cost);
      break;
    }
    case 'calibration': {
      // Separazione fisica secondo le quote fissate alla raccolta: massa e valore conservati.
      // v3.5.1 §7: i calibri idonei restano lotti per calibro; Superior e Small (sottocrivello) formano
      // un unico lotto fresco da olio con la sua qualità olearia, molibile o vendibile al prezzo olio.
      const total = inValue.plus(cost);
      const lot = first!;
      const shares = lot.attributes.calibreShares as Record<string, number>;
      const codes = Object.keys(shares).filter((k) => shares[k]! > 0);
      let assigned = 0; let assignedValue = D(0);
      // Conferimento dei produttori: si pagano i kg di ogni calibro appena separati, al prezzo fissato alla consegna.
      let paid = D(0);
      const oilPart = { kg: 0, value: D(0), calibres: {} as Record<string, number> };
      const { calibreShares: _s, consignment: _c, priceList: _p, ...attrs } = lot.attributes;
      for (const [idx, code] of codes.entries()) {
        const last = idx === codes.length - 1;
        const kg = last ? roundQty(inQty - assigned) : roundQty(inQty * shares[code]!);
        const value = last ? total.minus(assignedValue) : roundCent(total.times(kg).div(inQty));
        assigned = roundQty(assigned + kg); assignedValue = assignedValue.plus(value);
        if (kg <= 0) continue;
        const pay = consignmentPayment(lot, code, kg);
        paid = paid.plus(pay);
        if (!TABLE_ELIGIBLE_CALIBRES.includes(code)) {
          oilPart.kg = roundQty(oilPart.kg + kg); oilPart.value = oilPart.value.plus(value).plus(pay); oilPart.calibres[code] = kg;
          outputs.push({ category: code, kg, destination: 'oil', ...(pay.gt(0) ? { paidToGrower: toMoneyString(pay) } : {}) });
          continue;
        }
        await addOutput(tx, { ...base, key: code, productCode: 'olive_fresh', categoryCode: code, quantity: kg, value: value.plus(pay), quality: avgQuality,
          attributes: { ...attrs, calibrated: true, sourceCaliber: code, ...(lot.attributes.consignment ? { origin: 'conferimento' } : {}) },
          parents: [{ lotId: lot.id, quantity: kg, unit: 'kg' }] });
        outputs.push({ category: code, kg, ...(pay.gt(0) ? { paidToGrower: toMoneyString(pay) } : {}) });
      }
      if (oilPart.kg > 0) {
        const oilQuality = lot.attributes.oilQuality !== undefined && lot.attributes.tableQuality !== undefined
          ? Math.max(1, Math.min(100, avgQuality + Number(lot.attributes.oilQuality) - Number(lot.attributes.tableQuality))) : avgQuality;
        await addOutput(tx, { ...base, key: 'oil', productCode: 'olive_fresh', categoryCode: 'oil', quantity: oilPart.kg, value: oilPart.value, quality: oilQuality,
          attributes: { ...attrs, calibrated: true, undersize: true, sourceCalibers: Object.keys(oilPart.calibres), destination: 'oil',
            ...(lot.attributes.consignment ? { origin: 'conferimento' } : {}) },
          parents: [{ lotId: lot.id, quantity: oilPart.kg, unit: 'kg' }] });
      }
      lines.push({ accountCode: '1200', debit: cost.plus(paid).toFixed(2) }); credit('1000', cost.plus(paid));
      if (paid.gt(0)) {
        await consumeReservation(tx, op.company_id, 'consignment', lot.id, paid);
        await settleConsignmentIfDone(tx, op.company_id, lot.id);
      }
      break;
    }
    case 'milling': {
      let oilKg = 0;
      for (const c of consumed) oilKg += c.qty * Number(c.lot.attributes.expectedOilYield ?? 0.18);
      const litres = oilKg / Number(OIL_DENSITY_KG_PER_L);
      // v2.9 §7: in frantoio conta la qualità oleogenica (le olive raccolte per la mensa ne hanno una propria).
      const oilQ = (c: (typeof consumed)[number]) => (c.lot.category_code !== 'oil' && c.lot.attributes.oilQuality !== undefined && c.lot.attributes.tableQuality !== undefined
        ? Math.max(1, Math.min(100, c.quality + Number(c.lot.attributes.oilQuality) - Number(c.lot.attributes.tableQuality))) : c.quality);
      const avgOilQuality = inQty > 0 ? consumed.reduce((s2, c) => s2 + oilQ(c) * c.qty, 0) / inQty : 0;
      // v3.5.3 §3/§9: Q in uscita ≤ Q in ingresso; il frantoio a fine vita toglie il suo malus strutturale (mai bonus).
      const quality = processOutputQ(segmentQuality(avgOilQuality, segment), Number(op.payload.structuralQMalus ?? 0));
      // Composizione per cultivar e annata ponderata sui kg di olio attesi (§3, per blend e prezzo per composizione).
      const composition: Record<string, number> = {}; const vintages: Record<string, number> = {};
      for (const c of consumed) {
        const k = c.qty * Number(c.lot.attributes.expectedOilYield ?? 0.18) / Math.max(1e-9, oilKg);
        const cv = c.lot.cultivar_code ?? 'sconosciuta';
        composition[cv] = (composition[cv] ?? 0) + k;
        const v = String(c.lot.harvest_season ?? '');
        vintages[v] = (vintages[v] ?? 0) + k;
      }
      // Nessun sottoprodotto (v2.1 §11): sansa e acque restano perdita di resa interna, senza costi né ricavi.
      const cultivars = [...new Set(consumed.map((c) => c.lot.cultivar_code).filter(Boolean))];
      await addOutput(tx, { ...base, key: 'oil', productCode: 'oil_bulk', categoryCode: null, quantity: litres, value: inValue.plus(cost), quality,
        // Origine dell'olio dalle cultivar molite (decisione del 27/11/2026): miscela = origine più bassa.
        attributes: { ...certs, segment, mills: op.machine_id ? 'frantoio' : 'contoterzi', cultivars, monovarietal: cultivars.length === 1, composition, vintages,
          oilOrigin: lowestOrigin(consumed.map((c) => (c.lot.attributes.oilOrigin as OilOrigin | undefined) ?? (c.lot.cultivar_code ? cultivarOilOrigin[c.lot.cultivar_code] : undefined))
            .filter((x): x is OilOrigin => !!x)) ?? OIL_LIST_ORIGIN,
          categoriesIn: [...new Set(consumed.map((c) => c.lot.category_code ?? 'da_calibrare'))] },
        parents });
      outputs.push({ oilLitres: Number(litres.toFixed(3)), oilKg: Number(oilKg.toFixed(3)), yieldLossKg: Number((inQty - oilKg).toFixed(3)), oliveKg: inQty });
      lines.push({ accountCode: '1210', debit: inValue.plus(cost).toFixed(2) }); credit('1200', inValue); credit('1000', cost);
      break;
    }
    case 'crushing':
    case 'pitting':
    case 'pate':
    case 'seasoning': {
      const def = processes[op.type];
      const y = 'yield' in def ? Number(def.yield) : 1;
      const olivesOut = roundQty(inQty * y);
      // Patè: alle olive si somma la massa dell'olio (1.000 kg → 960 + 91,5 kg). Condite: uscita in kg sgocciolati, olio come peso lordo.
      const oilKg = ingLitres * Number(OIL_DENSITY_KG_PER_L);
      const outQty = op.type === 'pate' ? roundQty(olivesOut + oilKg) : olivesOut;
      const productCode = { crushing: 'olive_schiacciate', pitting: 'olive_pitted', pate: 'pate_base', seasoning: 'olive_condite' }[op.type];
      const quality = op.payload.noSegment ? avgQuality : segmentQuality(avgQuality, segment);
      const { calibreShares: _c, ...attrs } = first!.attributes;
      await addOutput(tx, { ...base, key: productCode, productCode, categoryCode: op.type === 'pate' ? null : first!.category_code, quantity: outQty,
        value: inValue.plus(ingValue).plus(cost), quality, attributes: { ...attrs, ...certs, segment, conforming: true, process: op.type,
          freshPerKg: Number((Number(first!.attributes.freshPerKg ?? 1) / (op.type === 'pate' ? 1 : y)).toFixed(6)),
          ...(op.type === 'pitting' || op.type === 'seasoning' ? { base: first!.product_code } : {}),
          ...(op.type === 'seasoning' ? { oilKgPerKg: Number((oilKg / Math.max(inQty, 1e-9)).toFixed(4)) } : {}) }, parents });
      outputs.push({ productCode, kg: outQty, yieldLossKg: roundQty(inQty - olivesOut), oilLitres: ingLitres || undefined, quality: Number(quality.toFixed(2)) });
      lines.push({ accountCode: '1210', debit: inValue.plus(ingValue).plus(cost).toFixed(2) }); credit(productOf(first!.product_code).account, inValue);
      credit('1210', ingValue); credit('1000', cost);
      break;
    }
    case 'bottling': case 'jarring': case 'traying': case 'bucketing': case 'olive_drumming': case 'oil_drumming': case 'ibc_filling': {
      const units = processed;
      const wh = op.output_location_id;
      const outputProduct = String(op.payload.outputProduct);
      // Packaging FIFO dal magazzino.
      let packNeed = units; let packValue = D(0);
      const packCode = String(op.payload.packagingCode);
      // Fusti di olive: fusti riutilizzabili puliti (v3.1 §2.2), il loro valore passa alla confezione.
      const pkInfo = packagingCatalog.find((x) => x.code === packCode) ?? { tier: 'economy', design: 20 };
      if (op.payload.drumNominal) {
        packValue = await consumeCleanDrums(tx, { facilityId: op.facility_id!, nominal: Number(op.payload.drumNominal), units, operationId: op.id, at });
        packNeed = 0;
      }
      const packs = packNeed > 0 ? await many<LotRow>(tx, `SELECT * FROM inventory_lots WHERE location_id = $1 AND product_code = $2 AND status = 'available'
                                             ORDER BY produced_at FOR UPDATE`, [wh, packCode]) : [];
      for (const pk of packs) {
        if (packNeed <= 0) break;
        const take = Math.min(packNeed, Number(pk.quantity) - Number(pk.reserved_quantity));
        if (take <= 0) continue;
        await tx.query('UPDATE inventory_lots SET reserved_quantity = reserved_quantity + $2 WHERE id = $1', [pk.id, take]);
        const c = await consumeReserved(tx, pk, take, at, `${eventId}:pack:${pk.id}`);
        packValue = packValue.plus(c.value);
        parents.push({ lotId: pk.id, quantity: take, unit: 'unit' });
        packNeed -= take;
      }
      // Cartoni (incartonatrice): si consumano quelli aperti da queste confezioni, FIFO.
      let cartonValue = D(0);
      if (op.payload.cartonCode) {
        const per = Number(op.payload.perCarton);
        const before = Number(op.processed_quantity);
        let need = Math.ceil((before + units) / per - 1e-9) - Math.ceil(before / per - 1e-9);
        const cartons = await many<LotRow>(tx, `SELECT * FROM inventory_lots WHERE location_id = $1 AND product_code = $2 AND status = 'available'
                                                 ORDER BY produced_at FOR UPDATE`, [wh, String(op.payload.cartonCode)]);
        for (const ct of cartons) {
          if (need <= 0) break;
          const take = Math.min(need, Number(ct.quantity) - Number(ct.reserved_quantity));
          if (take <= 0) continue;
          await tx.query('UPDATE inventory_lots SET reserved_quantity = reserved_quantity + $2 WHERE id = $1', [ct.id, take]);
          const c = await consumeReserved(tx, ct, take, at, `${eventId}:carton:${ct.id}`);
          cartonValue = cartonValue.plus(c.value);
          parents.push({ lotId: ct.id, quantity: take, unit: 'unit' });
          need -= take;
        }
        packValue = packValue.plus(cartonValue);
      }
      const value = inValue.plus(packValue).plus(cost);
      const isOil = (op.payload.family ?? (op.type === 'bottling' ? 'oil' : null)) === 'oil';
      const spec = isOil ? String(first!.attributes.oilClass) : (first!.category_code ?? 'base');
      const sku = op.payload.skuId ? { skuId: op.payload.skuId, skuName: op.payload.skuName, brandId: op.payload.brandId, brandName: op.payload.brandName } : {};
      const { calibreShares: _c, ...attrs } = first!.attributes;
      await addOutput(tx, { ...base, key: `pack:${outputProduct}:${spec}:${certs.bio ? 'bio' : 'conv'}${certs.dop ? ':dop' : ''}:${String(op.payload.skuId ?? packCode)}`,
        productCode: outputProduct, categoryCode: isOil ? spec : first!.category_code, quantity: units, value, quality: avgQuality,
        attributes: isOil
          ? { oilClass: spec, acidityPct: first!.attributes.acidityPct, cultivars: first!.attributes.cultivars, monovarietal: first!.attributes.monovarietal,
              oilOrigin: oilOriginOf(first!.attributes),
              format: op.payload.format, packaging: pkInfo.tier, packagingCode: packCode, design: pkInfo.design, segment, ...certs, ...sku }
          : { ...attrs, conforming: true, format: op.payload.format, packaging: pkInfo.tier, packagingCode: packCode, design: pkInfo.design, segment, ...certs, ...sku }, parents });
      if (op.payload.cartonCode) outputs.push({ cartons: Math.ceil((Number(op.processed_quantity) + units) / Number(op.payload.perCarton) - 1e-9) - Math.ceil(Number(op.processed_quantity) / Number(op.payload.perCarton) - 1e-9) });
      outputs.push(isOil ? { units, oilLitres: inQty } : { units, kg: inQty });
      lines.push({ accountCode: '1220', debit: value.toFixed(2) }); credit(productOf(first!.product_code).account, inValue); credit('1230', packValue); credit('1000', cost);
      break;
    }
    case 'transfer': {
      let costAssigned = D(0);
      for (const [idx, c] of consumed.entries()) {
        const share = idx === consumed.length - 1 ? cost.minus(costAssigned) : roundCent(cost.times(c.qty).div(inQty));
        costAssigned = costAssigned.plus(share);
        const v = c.value.plus(share);
        await addOutput(tx, { ...base, key: `from:${c.lot.id}`, productCode: c.lot.product_code, categoryCode: c.lot.category_code, quantity: c.qty, value: v,
          quality: c.quality, attributes: c.lot.attributes,
          origin: { regionId: c.lot.origin_region_id, cultivarCode: c.lot.cultivar_code, season: c.lot.harvest_season },
          parents: [{ lotId: c.lot.id, quantity: c.qty, unit: c.lot.unit }] });
      }
      // Il trasporto è un costo direttamente imputabile: si capitalizza nelle rimanenze (§17).
      const acc = productOf(first!.product_code).account;
      lines.push({ accountCode: acc, debit: cost.toFixed(2) }); credit('1000', cost);
      outputs.push({ kg: inQty });
      break;
    }
  }
  const debitTotal = lines.reduce((s, l) => s.plus(l.debit ?? 0), D(0));
  const creditTotal = lines.reduce((s, l) => s.plus(l.credit ?? 0), D(0));
  // Allinea eventuali centesimi residui (il valore uscito dai lotti è già al centesimo).
  const filtered = lines.filter((l) => D(l.debit ?? l.credit ?? 0).gt(0));
  if (filtered.length >= 2 && debitTotal.eq(creditTotal)) {
    await postEntry(tx, { companyId: op.company_id, eventId, postingKey: op.type, effectiveAt: at,
      description: `${processes[op.type as ProcessCode].name}: ${processed.toLocaleString('it-IT', { maximumFractionDigits: 3 })} ${op.unit}`, lines: filtered });
  } else if (filtered.length >= 2) {
    throw new Error(`Registrazione di processo non bilanciata (${debitTotal.toFixed(2)} / ${creditTotal.toFixed(2)})`);
  }
}

/** Fine (o arresto) di un processo: rilascia input non consumati e cassa non usata. */
async function finishIndustrial(tx: Tx, op: IndustrialOpRow, at: Date, how: 'completed' | 'cancelled') {
  await releaseReservation(tx, op.company_id, 'operation', op.id);
  if (op.type === 'table_load' || isContainerBatch(op.type)) await releaseContainers(tx, op.id, at);
  const inputs = await many<{ lot_id: string; authorized_quantity: string; consumed_quantity: string }>(tx,
    'SELECT lot_id, authorized_quantity, consumed_quantity FROM operation_inputs WHERE operation_id = $1 AND NOT released', [op.id]);
  for (const x of inputs) {
    const left = Number(x.authorized_quantity) - Number(x.consumed_quantity);
    if (left > 0) await tx.query('UPDATE inventory_lots SET reserved_quantity = GREATEST(0, reserved_quantity - $2) WHERE id = $1', [x.lot_id, left]);
    await tx.query('UPDATE operation_inputs SET released = true WHERE operation_id = $1 AND lot_id = $2', [op.id, x.lot_id]);
  }
  await notify(tx, { worldId: op.world_id, companyId: op.company_id, type: how === 'completed' ? 'OPERATION_COMPLETED' : 'OPERATION_STOPPED',
    message: `${processes[op.type as ProcessCode].name} ${how === 'completed' ? 'completata' : 'interrotta'}` });
}

/** Arresto di un processo continuo. Un batch in vasca non si interrompe (I). */
export async function stopIndustrial(tx: Tx, op: IndustrialOpRow, at: Date) {
  if (processes[op.type as ProcessCode].kind === 'batch') throw new DomainError('RESOURCE_BUSY', 'Un ciclo in vasca non si può interrompere: attendi la fine');
  await tx.query(`UPDATE operations SET status = 'cancelled', ended_at = $2, version = version + 1 WHERE id = $1`, [op.id, at]);
  await finishIndustrial(tx, op, at, 'cancelled');
  await advanceProductionOrder(tx, op as unknown as { id: string; payload: Record<string, unknown> }, at, 'cancelled');
  return { status: 'cancelled', processed: op.processed_quantity, costAccrued: op.cost_accrued };
}

// =============================================================================================
// Letture
// =============================================================================================

export async function listFacilities(q: Queryable, companyId: string, at: Date) {
  const rows = await many<FacilityRow & { building_cost: string; land_cost: string; grid_x: number; grid_y: number; grid_w: number; grid_h: number }>(q,
    `${FACILITY_SELECT} WHERE f.company_id = $1 ORDER BY f.created_at`, [companyId]);
  const out = [];
  for (const f of rows) {
    const assets = await many<AssetRow>(q, `${assetSelect} WHERE facility_id = $1 AND status = 'installed' ORDER BY acquired_at`, [f.id]);
    // Operazioni in corso con avanzamento, per la vista animata dell'impianto (anche le macchine di linea).
    const busy = await many<{ machine_id: string; id: string; type: string; status: string; expected_end_at: Date; started_at: Date; anchor_at: Date;
      authorized_quantity: string; processed_quantity: string; unit: string; blocked_reason: string | null; payload: Record<string, unknown> }>(q,
      `SELECT machine_id, id, type, status, expected_end_at, started_at, anchor_at, authorized_quantity, processed_quantity, unit, blocked_reason, payload
         FROM operations WHERE facility_id = $1 AND status IN ('running','blocked')`, [f.id]);
    const silos = await many<{ id: string; asset_id: string; name: string; capacity: string }>(q,
      `SELECT id, asset_id, name, capacity FROM storage_locations WHERE facility_id = $1 AND type = 'silo' ORDER BY name`, [f.id]);
    const wh = await warehouseOf(q, f.id);
    const codes = assets.map((a) => `${a.asset_code}:${a.size}`);
    out.push({
      id: f.id, name: f.name, regionCode: f.region_code, buildingCode: f.building_code, foodGrade: f.food_grade, coveredM2: f.covered_m2, storageM2: f.storage_m2,
      landM2: f.land_m2, powerKw: Number(f.power_kw), status: f.status, readyAt: new Date(f.ready_at).toISOString(),
      usedM2: requiredAreaM2(codes, f.storage_m2), usedKw: requiredPowerKw(codes),
      grid: { x: f.grid_x, y: f.grid_y, w: f.grid_w, h: f.grid_h },
      machines: assets.map((a) => {
        const m = machineOf(a.asset_code, a.size);
        const op = busy.find((b) => b.machine_id === a.id)
          ?? busy.find((b) => ((b.payload.lineMachineIds as string[] | undefined) ?? []).includes(a.id));
        return { id: a.id, code: a.asset_code, size: a.size, name: m.name, kind: m.kind, capacity: m.capacity, capacityUnit: m.capacityUnit,
          processes: m.processes, state: effectiveState(a, at), availableAt: a.available_at && !isAvailable(a, at) ? new Date(a.available_at).toISOString() : null,
          condition: Number(a.condition), capacityFactor: Number(assetEffects(a).capacity.toFixed(3)), workHours: Number(Number(a.work_hours).toFixed(1)),
          serial: a.serial, wShare: Number(assetEffects(a).wShare.toFixed(4)), lifeRemaining: Number(assetEffects(a).lifeRemaining.toFixed(4)), lifeWarning: assetEffects(a).warn,
          installationCost: a.installation_cost, activeOperation: op ? { id: op.id, type: op.type, status: op.status, expectedEndAt: new Date(op.expected_end_at).toISOString(),
            startedAt: new Date(op.anchor_at).toISOString(), authorized: Number(op.authorized_quantity), processed: Number(op.processed_quantity), unit: op.unit,
            blockedReason: op.blocked_reason, batch: processes[op.type as ProcessCode]?.kind === 'batch', role: op.machine_id === a.id ? 'main' : 'line' } : null };
      }),
      silos: await Promise.all(silos.map(async (s) => {
        const lot = await maybeOne<LotRow>(q, `SELECT * FROM inventory_lots WHERE location_id = $1 AND status = 'available' LIMIT 1`, [s.id]);
        const inTransit = Number((await one<{ l: string }>(q, `SELECT coalesce(sum(quantity),0)::text AS l FROM inventory_lots WHERE location_id = $1 AND status = 'in_transit'`, [s.id])).l);
        return { id: s.id, assetId: s.asset_id, name: s.name, capacityL: Number(s.capacity), usedL: lot ? Number(lot.quantity) : 0, inTransitL: inTransit,
          lot: lot ? { id: lot.id, oilClass: lot.attributes.oilClass, acidityPct: lot.attributes.acidityPct, quality: Math.round(currentQuality(lot, at) * 10) / 10 } : null };
      })),
      warehouse: wh ? { id: wh.id, capacityKg: Number(wh.capacity), usedKg: Math.round((await locationUsageKg(q, wh.id)) * 10) / 10 } : null,
      containers: await listContainers(q, f.id, at),
    });
  }
  return out;
}

export function industryCatalog() {
  return {
    buildingTypes: buildingTypes.map((b) => ({ ...b })),
    machines: machines.map((m) => ({ ...m, variants: Object.keys(m.sizes).map((size) => machineSpec(m.code, size)!).map((v) => ({
      size: v.size, capacity: v.capacity, price: v.price, footprintM2: Number(v.footprintM2.toFixed(2)), powerKw: v.powerKw, costFactor: v.costFactor, startupCost: v.startupCost })) })),
    processingSegments,
    installation: machineInstallation,
    washing,
    maintenance: machineWear.maintenance.map((m) => ({ ...m })),
    packaging: packagingCatalog.map((p) => ({ ...p, formats: Object.entries(packingFormats).filter(([, f]) => (f.packaging as readonly string[]).includes(p.code)).map(([k]) => k) })),
    packingFormats: Object.fromEntries(Object.entries(packingFormats).map(([k, f]) => [k, { ...f, packaging: [...f.packaging] }])),
    cartonSizes,
    // v3.1: contenitori multifunzione, lavoro manuale a ore e prezzi dei consumabili.
    containers: { ...tableOliveContainers, drums: tableOliveContainers.drums.map((d) => drumSpec(d.nominal)!) },
    manualWork, consumablePrices,
    processes: Object.fromEntries(Object.entries(processes).map(([k, v]) => [k, { ...v, name: v.name, kind: v.kind, machine: v.machine,
      machines: 'machines' in v ? [...v.machines] : v.machine ? [v.machine] : [],
      requires: 'requires' in v ? [...(v.requires as readonly string[])] : [] }])),
    products: products.map((p) => ({ code: p.code, name: p.name, unit: p.unit })),
  };
}

export { isIndustrial as isIndustrialOperation };
export type { IndustrialOpRow };
