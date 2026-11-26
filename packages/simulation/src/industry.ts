import { buildingTypes, facilityRules, machineSpec, oilClasses, processes, processingSegments, type ProcessingSegment } from '@olive/balance';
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
export const schiacciateYield = () => Number(processes.debittering.yield) * Number(processes.fermentation.crushedYield);

export { OIL_DENSITY_KG_PER_L };
