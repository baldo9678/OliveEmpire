import { catalogCare, cropDynamics, farmOperations, regionClimate, treatments, water } from '@olive/balance';
import { D, type Decimal } from './money';

/**
 * Acqua (decisione del proprietario, 25/11/2026). Ogni ettaro ha un fabbisogno stagionale per la
 * resa massima; pioggia e irrigazione nella finestra di formazione si sommano mm per mm.
 * La pioggia caduta riduce l'irrigazione necessaria; oltre il fabbisogno non c'è beneficio.
 */

const [WIN_START, WIN_END] = water.accountingWindow.map(Number) as [number, number];

export const waterWindow = { start: WIN_START, end: WIN_END };

/** Fabbisogno stagionale in mm (= m³/ha ÷ 10) per sistema d'impianto. */
export function requirementMm(system: string): number {
  const m3 = water.requirementM3PerHa[system];
  if (!m3) throw new Error(`Fabbisogno idrico non definito per ${system}`);
  return m3 / water.m3PerMmHa;
}

/**
 * Pioggia utile (mm) caduta fra due istanti dell'annata (giorni frazionari), integrata esattamente
 * sulla tabella per fase e limitata alla finestra di formazione. `multiplier` < 1 in annate siccitose.
 */
export function rainBetween(regionCode: string, multiplier: number, fromDay: number, toDay: number): number {
  const cl = regionClimate[regionCode] ?? regionClimate.sicilia!;
  const a = Math.max(fromDay, WIN_START);
  const b = Math.min(toDay, WIN_END);
  let mm = 0;
  for (let d = Math.floor(a); d < b && d < 7; d++) {
    const ov = Math.min(b, d + 1) - Math.max(a, d);
    if (ov > 0) mm += cl.rainMmPerDay[d]! * ov;
  }
  return mm * multiplier;
}

export interface WaterBalance {
  requirementMm: number;
  rainMm: number;
  irrigationMm: number;
  /** Pioggia attesa da ora alla fine della finestra (clima dell'annata). */
  expectedRainMm: number;
  /** Pioggia caduta + attesa + irrigazione già fatta. */
  projectedMm: number;
  /** Quota del fabbisogno coperta (0–1), prevista a fine finestra. */
  ratio: number;
  /** Irrigazione ancora utile per arrivare al 100% (mm; × 10 = m³/ha). */
  irrigationNeededMm: number;
  /** La finestra di formazione è chiusa: l'acqua non conta più per quest'annata. */
  windowClosed: boolean;
}

export function waterBalance(i: { system: string; regionCode: string; rainfallMultiplier: number; rainMm: number; irrigationMm: number; dayFraction: number }): WaterBalance {
  const req = requirementMm(i.system);
  const expected = rainBetween(i.regionCode, i.rainfallMultiplier, i.dayFraction, WIN_END);
  const projected = i.rainMm + i.irrigationMm + expected;
  return {
    requirementMm: req,
    rainMm: i.rainMm,
    irrigationMm: i.irrigationMm,
    expectedRainMm: expected,
    projectedMm: projected,
    ratio: Math.min(1, projected / req),
    irrigationNeededMm: Math.max(0, req - projected),
    windowClosed: i.dayFraction >= WIN_END,
  };
}

/** Termine acqua di F_management (0–1): la tolleranza alla siccità attenua il deficit. */
export function waterTerm(ratio: number, droughtTolerance: number): number {
  const r = Math.min(1, Math.max(0, ratio));
  return 1 - (1 - r) * (1 - Math.min(1, Math.max(0, droughtTolerance)));
}

// ---------------------------------------------------------------------------------------------
// Lavorazioni standard degli uliveti di catalogo (acquisto a stagione avanzata)
// ---------------------------------------------------------------------------------------------

export type CareOp = (typeof catalogCare)[number];

/** Costo per ettaro di una lavorazione standard a tariffa contoterzi della regione. */
export function careCostPerHa(op: CareOp, wageIndex: number | string): Decimal {
  const w = (labor: string) => D(labor).times(wageIndex).div(100);
  switch (op.code) {
    case 'fertilization': {
      const f = farmOperations.fertilization;
      return w(f.labor).plus(f.materials).plus(f.machinery);
    }
    case 'mulching': {
      const f = farmOperations.mulching;
      return w(f.labor).plus(f.materials).plus(f.machinery);
    }
    case 'treatment': {
      const f = farmOperations.treatment;
      const t = treatments.find((x) => x.code === op.treatmentCode)!;
      return w(f.labor).plus(t.materialsHa).plus(f.machinery);
    }
  }
}

export interface CatalogCareState {
  done: CareOp[];
  nutrition: number;
  vegetativeBalance: number;
  nutritionIntegral: number;
  vegetativeIntegral: number;
  formationHours: number;
  /** Prevenzione attiva: scadenza espressa in giorni dall'inizio annata. */
  prevention: Record<string, { efficacy: number; untilDay: number }>;
}

/**
 * Stato colturale di un uliveto di catalogo al giorno `dayFraction`, gestito dal sistema con le
 * lavorazioni standard. Stesse dinamiche dell'aggiornamento orario (decadimento nei giorni di
 * crescita, medie nella finestra di formazione), così l'uliveto arriva in uno stato coerente.
 */
export function catalogCareState(dayFraction: number): CatalogCareState {
  const done = catalogCare.filter((c) => Number(c.day) <= dayFraction);
  let nutrition: number = cropDynamics.initial.nutrition;
  let vegetative: number = cropDynamics.initial.vegetativeBalance;
  let nInt = 0;
  let vInt = 0;
  let fh = 0;
  const prevention: CatalogCareState['prevention'] = {};
  const step = 1 / 24;
  const applied = new Set<CareOp>();
  for (let t = 0; t < dayFraction - 1e-9; t += step) {
    const next = Math.min(dayFraction, t + step);
    for (const op of done) {
      if (!applied.has(op) && Number(op.day) < next) {
        applied.add(op);
        if (op.code === 'fertilization') nutrition = Math.min(100, nutrition + farmOperations.fertilization.nutritionGain);
        if (op.code === 'mulching') vegetative = Math.min(100, vegetative + farmOperations.mulching.vegetativeGain);
        if (op.code === 'treatment') {
          const tr = treatments.find((x) => x.code === op.treatmentCode)!;
          for (const target of tr.targets) prevention[target] = { efficacy: Number(tr.efficacy), untilDay: Number(op.day) + tr.durationHours / 24 };
        }
      }
    }
    const hours = (next - t) * 24;
    const formation = Math.max(0, Math.min(next, 5.5) - Math.max(t, 1)) * 24;
    if (formation > 0) {
      nInt += (nutrition / 100) * formation;
      vInt += (vegetative / 100) * formation;
      fh += formation;
    }
    const mid = (t + next) / 2;
    if (mid >= 1 && mid < 6) {
      nutrition = Math.max(0, nutrition - Number(cropDynamics.nutritionDecayPerHour) * hours);
      vegetative = Math.max(0, vegetative - Number(cropDynamics.vegetativeDecayPerHour) * hours);
    }
  }
  return { done: [...done], nutrition, vegetativeBalance: vegetative, nutritionIntegral: nInt, vegetativeIntegral: vInt, formationHours: fh, prevention };
}
