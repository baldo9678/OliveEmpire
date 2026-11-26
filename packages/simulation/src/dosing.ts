import {
  applicationModes, fertilizerResponse, fertilizers, treatmentDosing, treatments,
  type FertilizerCode,
} from '@olive/balance';
import { D, type Decimal } from './money';

/**
 * Dosi variabili di concimi e fitofarmaci (catalogo v3.0 §7, curve v2.1 §7).
 * Tutte le dosi sono espresse per pianta; la risposta biologica usa la dose equivalente per
 * pianta del sesto tradizionale (dose × piante/ha ÷ 150), così un superintensivo con piante più
 * piccole non riceve un vantaggio (o una penalità) solo per la densità.
 */

export type ApplicationKind = keyof typeof applicationModes;
export type ApplicationModeCode = 'manual' | 'contractor' | 'own';

export const equivalentDose = (dosePerTree: number, treesPerHa: number) =>
  (dosePerTree * treesPerHa) / fertilizerResponse.referenceTreesPerHa;

/** Dose per pianta che equivale a `traditionalDose` nel sesto tradizionale. */
export const doseForDensity = (traditionalDose: number, treesPerHa: number) =>
  (traditionalDose * fertilizerResponse.referenceTreesPerHa) / treesPerHa;

export function fertilizerOf(code: string) {
  const f = fertilizers.find((x) => x.code === code);
  if (!f) throw new Error(`Concime sconosciuto: ${code}`);
  return f;
}

export function modeOf(kind: ApplicationKind, code: string) {
  const m = (applicationModes[kind] as readonly { code: string; name: string; costHa: string; capacityPerHour: string; requires: string | null }[])
    .find((x) => x.code === code);
  if (!m) throw new Error(`Modalità sconosciuta: ${code}`);
  return m;
}

/** G(E) = Gmax × (1 − e^(−k·E)): nutrizione cumulata dell'annata per un prodotto. */
export function nutritionCurve(code: FertilizerCode | string, exposure: number): number {
  const f = fertilizerOf(code);
  return f.nutritionMax * (1 - Math.exp(-Number(f.k) * Math.max(0, exposure)));
}

/** Quota di efficacia del concime al giorno d'annata: piena in finestra, ridotta fuori. */
export function fertilizerWindowShare(code: string, dayFraction: number): number {
  const [a, b] = fertilizerOf(code).window.map(Number) as [number, number];
  return dayFraction >= a && dayFraction <= b ? 1 : Number(fertilizerResponse.offWindowShare);
}

/**
 * Punti di nutrizione aggiunti passando da un'esposizione cumulata `before` a `after`
 * (kg/pianta equivalente): marginale decrescente, nessun vantaggio dal frazionamento.
 */
export function fertilizerGain(code: string, before: number, after: number, dayFraction: number): number {
  return Math.max(0, nutritionCurve(code, after) - nutritionCurve(code, before)) * fertilizerWindowShare(code, dayFraction);
}

/** F_eccesso = max(min, 1 − c × max(0, E_tot − soglia)²) sulla somma delle esposizioni dell'annata. */
export function fertilizerExcessFactor(totalExposure: number): number {
  const over = Math.max(0, totalExposure - Number(fertilizerResponse.excessThresholdKg));
  return Math.max(Number(fertilizerResponse.excessMinFactor), 1 - Number(fertilizerResponse.excessCoeff) * over * over);
}

export const totalExposure = (exp: Record<string, number> | null | undefined) =>
  Object.values(exp ?? {}).reduce((a, v) => a + Number(v), 0);

/** Riserve energetiche aggiunte a fine annata dal concime organico (struttura del suolo). */
export function organicReservesBonus(exp: Record<string, number> | null | undefined): number {
  let bonus = 0;
  for (const f of fertilizers) bonus += Number(exp?.[f.code] ?? 0) * Number(f.reservesPerKg);
  return Math.min(fertilizerResponse.maxReservesBonus, bonus);
}

export function treatmentOf(code: string) {
  const t = treatments.find((x) => x.code === code);
  if (!t) throw new Error(`Trattamento sconosciuto: ${code}`);
  return t;
}

/** Efficacia preventiva: efficacyMax × (1 − e^(−k·d/label)), con efficacia(label) = efficacia di catalogo. */
export function treatmentEfficacy(code: string, equivalentDosePerTree: number): number {
  const t = treatmentOf(code);
  const max = Number(treatmentDosing.efficacyMax);
  const k = -Math.log(1 - Number(t.efficacy) / max);
  const x = Math.max(0, equivalentDosePerTree) / Number(t.labelDose);
  return max * (1 - Math.exp(-k * x));
}

/** Punti di qualità persi per residui (dose oltre `residueFrom` × dose di riferimento). */
export function treatmentResiduePenalty(code: string, equivalentDosePerTree: number): number {
  const t = treatmentOf(code);
  const x = equivalentDosePerTree / Number(t.labelDose);
  return Math.max(0, x - Number(treatmentDosing.residueFrom)) * treatmentDosing.residueQualityPerLabel;
}

export const maxTreatmentDose = (code: string) => Number(treatmentOf(code).labelDose) * Number(treatmentDosing.maxDoseFactor);

/** Costo per ettaro: prodotto (piante × dose × prezzo) + tariffa della modalità di somministrazione. */
export function applicationCostPerHa(i: {
  kind: ApplicationKind; mode: string; treesPerHa: number; dosePerTree: number; unitPrice: string | number;
}): { product: Decimal; application: Decimal; total: Decimal } {
  const product = D(i.unitPrice).times(i.dosePerTree).times(i.treesPerHa);
  const application = D(modeOf(i.kind, i.mode).costHa);
  return { product, application, total: product.plus(application) };
}
