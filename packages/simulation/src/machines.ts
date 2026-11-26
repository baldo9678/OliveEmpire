import { machineInstallation, machineWear } from '@olive/balance';
import { uniform } from './rng';

/** Valore della fascia di stato (tabelle ordinate per soglia minima decrescente). */
function band<T>(table: ReadonlyArray<readonly [number, T]>, condition: number): T {
  for (const [min, v] of table) if (condition >= min) return v;
  return table[table.length - 1]![1];
}

export type InstallClass = 'simple' | 'complex' | 'line' | 'tank' | 'included';

export function installClassOf(code: string, kind: string): InstallClass {
  return machineInstallation.machineClass[code] ?? (kind === 'storage' || kind === 'batch' || kind === 'container' ? 'tank' : 'simple');
}

/** Installazione (v3.0 §5): % del prezzo e ore secondo la classe; la taglia sceglie il punto nell'intervallo. */
export function installationOf(code: string, kind: string, size: string, price: number | string) {
  const cls = installClassOf(code, kind);
  const c = machineInstallation.classes[cls];
  const share = machineInstallation.sizeShare[size] ?? 1 / 3;
  const hours = Number((c.hours[0] + (c.hours[1] - c.hours[0]) * share).toFixed(2));
  return { class: cls, className: c.name, cost: (Number(price) * Number(c.pct)).toFixed(2), hours };
}

/** machine_factor = 0,6 + 0,4 × stato/100 (manuale v1.2 §8); 0 sotto la soglia di blocco. */
export function machineFactor(condition: number): number {
  if (condition < machineWear.minOperating) return 0;
  return Number(machineWear.factorBase) + Number(machineWear.factorSpan) * Math.min(100, condition) / 100;
}

export const extraCostShare = (condition: number) => Number(band(machineWear.extraCost, condition));

export const wearPerHour = (kind: string) =>
  Number((machineWear.wearPerHour as Record<string, string>)[kind] ?? machineWear.wearPerHour.continuous);

/** Rischio di guasto per ora: fascia di stato × (1 + 5% per annata d'età). */
export function hazardPerHour(condition: number, ageSeasons: number): number {
  return Number(band(machineWear.hazardPerHour, condition)) * (1 + Number(machineWear.ageHazardPerSeason) * Math.max(0, ageSeasons));
}

/** Limite strutturale dello stato: scende con l'età, la manutenzione non lo supera. */
export function structuralLimit(ageSeasons: number): number {
  const l = machineWear.structuralLimit;
  return Math.max(l.floor, 100 - Number(l.perSeason) * Math.max(0, ageSeasons));
}

export interface Breakdown {
  code: string; name: string; costPct: number; hours: number; conditionLoss: number;
}

/**
 * Guasto durante `hours` di lavoro: probabilità 1 − e^(−h·ore); gravità e parametri estratti
 * dalla stessa chiave persistente (stesso esito su qualsiasi worker e in replay).
 */
export function rollBreakdown(key: string, condition: number, ageSeasons: number, hours: number): Breakdown | null {
  if (hours <= 0) return null;
  const p = 1 - Math.exp(-hazardPerHour(condition, ageSeasons) * hours);
  if (uniform(`${key}:occurs`) >= p) return null;
  const mix = band(machineWear.severityMix, condition);
  const u = uniform(`${key}:severity`);
  let acc = 0;
  let idx = mix.length - 1;
  for (let i = 0; i < mix.length; i++) { acc += mix[i]!; if (u < acc) { idx = i; break; } }
  const f = machineWear.failures[idx]!;
  const between = (k: string, a: number, b: number) => a + (b - a) * uniform(`${key}:${k}`);
  return {
    code: f.code, name: f.name,
    costPct: between('cost', Number(f.costPct[0]), Number(f.costPct[1])),
    hours: between('hours', f.hours[0], f.hours[1]),
    conditionLoss: f.conditionLoss,
  };
}

/** Stato dopo una manutenzione: + recupero, mai oltre il limite strutturale (rigenerazione = fino al limite). */
export function conditionAfterMaintenance(code: string, condition: number, ageSeasons: number): number {
  const m = machineWear.maintenance.find((x) => x.code === code);
  if (!m) throw new Error(`Manutenzione sconosciuta: ${code}`);
  const limit = structuralLimit(ageSeasons);
  return Math.max(condition, Math.min(limit, condition + m.gain));
}
