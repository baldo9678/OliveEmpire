import {
  buildingTypes, consumablePrices, drumSpec, facilityRules, machineSpec, manualWork, oilClasses, processes, processingSegments, tableOliveContainers, washing,
  type ConsumableCode, type ProcessingSegment,
} from '@olive/balance';
import { DomainError, OIL_DENSITY_KG_PER_L } from '@olive/shared';
import { D, roundCent, type Decimal } from './money';

/**
 * Motore industriale puro (§9, §10). Dimensionamento in m², conversioni di processo con massa
 * conservata, classificazione dell'olio da qualità e analisi simulata.
 */

export interface FacilityQuote {
  buildingCode: string;
  coveredM2: number;
  storageM2: number;
  landM2: number;
  buildingCost: Decimal;
  landCost: Decimal;
  total: Decimal;
  powerKw: number;
  storageCapacityKg: number;
  constructionHours: number;
}

/**
 * I §9: edificio minimo 50 m², incrementi di 10 m²; terreno industriale ≥ 1,5 × area coperta;
 * costo = terreno €25/m² + costruzione €/m² del tipo di fabbricato.
 */
export function quoteFacility(i: { buildingCode: string; coveredM2: number; storageM2: number }): FacilityQuote {
  const b = buildingTypes.find((x) => x.code === i.buildingCode);
  if (!b) throw new DomainError('VALIDATION_ERROR', 'Tipo di fabbricato sconosciuto');
  if (!Number.isInteger(i.coveredM2) || i.coveredM2 < facilityRules.minCoveredM2 || i.coveredM2 % facilityRules.stepM2 !== 0) {
    throw new DomainError('VALIDATION_ERROR', `Superficie coperta minima ${facilityRules.minCoveredM2} m², a passi di ${facilityRules.stepM2} m²`);
  }
  if (!Number.isInteger(i.storageM2) || i.storageM2 < 0 || i.storageM2 + facilityRules.technicalAreaM2 > i.coveredM2) {
    throw new DomainError('VALIDATION_ERROR', 'Area di magazzino non compatibile con la superficie coperta');
  }
  const landM2 = Math.ceil(i.coveredM2 * Number(facilityRules.landToCoveredRatio));
  const buildingCost = roundCent(D(b.costM2).times(i.coveredM2));
  const landCost = roundCent(D(facilityRules.industrialLandM2).times(landM2));
  return {
    buildingCode: b.code, coveredM2: i.coveredM2, storageM2: i.storageM2, landM2, buildingCost, landCost,
    total: buildingCost.plus(landCost), powerKw: i.coveredM2 * Number(facilityRules.powerKwPerM2),
    storageCapacityKg: i.storageM2 * facilityRules.storageKgPerM2, constructionHours: b.constructionHours,
  };
}

/** Riferimento a una macchina installata: «codice» (taglia M) o «codice:taglia». */
const refSpec = (ref: string) => { const [code, size] = ref.split(':'); return machineSpec(code!, size ?? 'M'); };

/** required_area = ceil(Σ ingombri × 1,35 + 20 + magazzino dedicato) (I §9); ingombro secondo la taglia (v2.9 §2.4). */
export function requiredAreaM2(machineRefs: string[], storageM2: number): number {
  const footprint = machineRefs.reduce((s, c) => s + (refSpec(c)?.footprintM2 ?? 0), 0);
  if (footprint === 0) return storageM2 > 0 ? facilityRules.technicalAreaM2 + storageM2 : 0;
  return Math.ceil(footprint * Number(facilityRules.footprintFactor) + facilityRules.technicalAreaM2 + storageM2);
}

export function requiredPowerKw(machineRefs: string[]): number {
  return Number(machineRefs.reduce((s, c) => s + (refSpec(c)?.powerKw ?? 0), 0).toFixed(2));
}

/** Qualità in uscita da una trasformazione secondo il segmento di lavorazione (v2.9 §7.4): non si crea qualità. */
export const segmentQuality = (inputQuality: number, segment: ProcessingSegment) =>
  Math.min(100, Math.max(0, inputQuality + processingSegments[segment].qualityDelta));

/** Olio estratto: kg = kg olive × resa; litri = kg / 0,915 (§10). */
export function oilFromOlives(oliveKg: number, extractableYield: number) {
  const oilKg = oliveKg * extractableYield;
  return { oilKg, litres: oilKg / Number(OIL_DENSITY_KG_PER_L) };
}

/** Bottiglie intere riempibili; il residuo resta in silos (§10). */
export function bottlesFromLitres(litres: number, litresPerUnit = 0.5) {
  const units = Math.floor(litres / litresPerUnit + 1e-9);
  return { units, residualLitres: litres - units * litresPerUnit };
}

/** output_quality = clamp(qualità input × retention + bonus, 0, 100) (I §10). */
export const processQuality = (inputQuality: number, retention: string | number, bonus: string | number) =>
  Math.min(100, Math.max(0, inputQuality * Number(retention) + Number(bonus)));

export type OilClass = 'evo' | 'virgin' | 'lampante';

/**
 * Classe dell'olio derivata dalla qualità e da un'analisi simulata (acidità), mai scelta a mano (§10).
 * Acidità simulata = 0,1% + (100 − qualità) × 0,02%: EVO richiede anche acidità ≤ 0,8%.
 * Il lampante non è vendibile come alimento.
 */
export function classifyOil(quality: number): { oilClass: OilClass; acidityPct: number } {
  const acidityPct = Math.round((0.1 + (100 - quality) * 0.02) * 100) / 100;
  if (quality >= oilClasses.evoMin && acidityPct <= 0.8) return { oilClass: 'evo', acidityPct };
  if (quality >= oilClasses.virginMin && acidityPct <= 2.0) return { oilClass: 'virgin', acidityPct };
  return { oilClass: 'lampante', acidityPct };
}

/** Resa complessiva fresche mensa → sivigliana = deamarizzazione × fermentazione = 0,85 (§10). */
export const tableOliveYield = () => Number(processes.debittering.yield) * Number(processes.fermentation.yield);
/** v3.1 §3.3: schiacciatura finale delle intere trattate, 0,85 × 0,98 = 0,833 sul fresco. */
export const schiacciateYield = () => tableOliveYield() * Number(processes.crushing.yield);
/** v3.1 §3.4: denocciolatura finale, 0,85 × 0,82 = 0,697 sul fresco. */
export const pittedYield = () => tableOliveYield() * Number(processes.pitting.yield);

// =============================================================================================
// v3.1 — contenitori multifunzione e lavoro manuale a ore
// =============================================================================================

export type ContainerKind = 'tank' | 'drum';
/** Fattore operativo B del contenitore: si applica alla sola quota lavoro/energia (v3.1 §2.1–2.2). */
export function containerOperatingFactor(kind: ContainerKind, variant: string): string {
  return kind === 'drum' ? tableOliveContainers.drumOperatingFactor : tableOliveContainers.tankOperatingFactor[variant] ?? '1.00';
}

/** Capacità fisica di un contenitore: kg utili di olive, volume lordo e tara. */
export function containerCapacity(kind: ContainerKind, variant: string) {
  if (kind === 'drum') {
    const d = drumSpec(Number(variant));
    if (!d) throw new DomainError('VALIDATION_ERROR', 'Formato di fusto sconosciuto');
    return { usefulKg: d.usefulKg, grossVolumeL: d.grossVolumeL, tareKg: d.tareKg };
  }
  const m = machineSpec('fiberglass_tank', variant);
  if (!m) throw new DomainError('VALIDATION_ERROR', 'Taglia di silo sconosciuta');
  return { usefulKg: m.capacity, grossVolumeL: Math.round(m.capacity * Number(tableOliveContainers.tankGrossVolumeFactor)), tareKg: 0 };
}

/** Costo orario reale di un operatore: €20 × indice salari regionale (v3.1 §4.1). */
export const operatorHourly = (wageIndex: string | number) => D(manualWork.hourlyRate).times(wageIndex).div(100);

export interface PhaseCost {
  consumables: Decimal; labor: Decimal; energy: Decimal; total: Decimal;
  items: Array<{ item: ConsumableCode | 'labor'; name: string; quantity: number; unit: string; cost: string }>;
  laborHours: number;
}

/**
 * v3.1 §3.2 — costo di una fase in contenitore sul budget aggregato con ripartizione analitica (B):
 * consumabili senza fattori; lavoro × fattore operativo × indice salari; energia × fattore operativo.
 * La base è il peso di olive fresche iniziali (€55/t deamarizzazione e €60/t maturazione sulla variante M
 * a indice 100). Nessuna BOM aggiuntiva sommata al budget completo; nessun avviamento.
 */
export function containerPhaseCost(phase: 'debittering' | 'fermentation' | 'treatment_do' | 'treatment_sv', i: { freshBasisKg: number; factor: string | number; wageIndex: string | number }): PhaseCost {
  const p = processes[phase];
  const budget = D(p.budgetPerFreshKg).times(i.freshBasisKg);
  const consumables = budget.times(p.consumablesShare);
  const laborEnergy = budget.minus(consumables);
  const labor = laborEnergy.times(p.laborShareOfLaborEnergy).times(i.factor).times(i.wageIndex).div(100);
  const energy = laborEnergy.times(D(1).minus(p.laborShareOfLaborEnergy)).times(i.factor);
  const items: PhaseCost['items'] = p.consumables.map((c) => {
    const cost = consumables.times(c.share);
    const ref = consumablePrices[c.item as ConsumableCode];
    return { item: c.item as ConsumableCode, name: ref.name, quantity: Number(cost.div(ref.price).toFixed(3)), unit: ref.unit, cost: cost.toFixed(2) };
  });
  const hourly = operatorHourly(i.wageIndex);
  const laborHours = hourly.gt(0) ? Number(labor.div(hourly).toFixed(4)) : 0;
  items.push({ item: 'energy', name: consumablePrices.energy.name, quantity: Number(energy.div(consumablePrices.energy.price).toFixed(2)), unit: 'kWh', cost: energy.toFixed(2) });
  items.push({ item: 'labor', name: 'Lavoro attivo dell’operatore (ore equivalenti)', quantity: laborHours, unit: 'h', cost: labor.toFixed(2) });
  return { consumables, labor, energy, total: consumables.plus(labor).plus(energy), items, laborHours };
}

/**
 * Carico nel contenitore (v3.1 §3.1, §4.1): lavaggio e selezione €0,030/kg (una sola volta, sulle fresche)
 * + movimentazione manuale a 600 kg/h per operatore × tariffa × fattore operativo del contenitore.
 */
export function loadCostPerKg(i: { fresh: boolean; factor: string | number; wageIndex: string | number }) {
  const wash = i.fresh ? D(washing.labor).times(i.wageIndex).div(100).plus(washing.other) : D(0);
  const handling = operatorHourly(i.wageIndex).div(manualWork.transferKgPerHour).times(i.factor);
  return { wash, handling, total: wash.plus(handling) };
}

/** Pulizia di un contenitore vuoto (B): ore di lavoro attivo, detergente e acqua. */
export function cleaningCost(kind: ContainerKind, variant: string, wageIndex: string | number) {
  const c = kind === 'drum' ? tableOliveContainers.cleaning.drum : tableOliveContainers.cleaning.tank[variant] ?? tableOliveContainers.cleaning.tank.M!;
  const labor = operatorHourly(wageIndex).times(c.laborHours);
  const detergent = D(c.detergentL).times(consumablePrices.detergent.price);
  const water = D(c.waterM3).times(consumablePrices.water.price);
  return { laborHours: Number(c.laborHours), labor, detergent, water, total: labor.plus(detergent).plus(water) };
}

/** Confezionamento manuale (v3.1 §4.1): ore = unità / portata; costo = ore × €20 × indice salari. Nessun altro costo di lavoro. */
export function manualPackingRate(container: 'bucket' | 'drum', sizeKg: number) {
  const perHour = manualWork.units[container][sizeKg];
  if (!perHour) return null;
  return { unitsPerHour: perHour };
}
export function manualPackingCost(units: number, unitsPerHour: number, wageIndex: string | number) {
  const hours = units / unitsPerHour;
  return { hours, labor: roundCent(operatorHourly(wageIndex).times(hours.toFixed(9))) };
}

export { OIL_DENSITY_KG_PER_L };
