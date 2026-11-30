import type { BalanceRegistry } from '@olive/balance/v3522';
import { doseResponse } from './agri-ops';
import type { Tech } from './land';

/**
 * M03-S03/S04 — Clima, bilancio idrico, nutrizione e biologia dell'annata (Master §4, formule del prototipo approvato).
 * Dominio puro. Coefficienti solo da `agriculture.climate`, `agriculture.irrigation`, `agriculture.biology`.
 * Il clima sintetico è ammesso SOLO nei test (provenienza `SYNTHETIC_TEST`): P0-01 resta aperto.
 */
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const C = (reg: BalanceRegistry, k: string) => reg.param<number>(`agriculture.climate.${k}`);
const B = (reg: BalanceRegistry, k: string) => reg.param<number>(`agriculture.biology.${k}`);

/** Mesi (1–12) dell'acqua «iniziale» che favorisce l'assorbimento di CO01/CO02 (motore.py: `if m<=3`, gennaio–aprile). */
export const RECOVERED_EARLY_WATER_MONTHS: readonly number[] = [1, 2, 3, 4];

export function slotsPerSeason(reg: BalanceRegistry): number { return 12 * C(reg, 'submonths'); }
export function slotRealH(reg: BalanceRegistry): number { return reg.param<number>('clock.season_real_h') / slotsPerSeason(reg); }
export function slotMonth(reg: BalanceRegistry, slot: number): number { return Math.floor(slot / C(reg, 'submonths')) + 1; }
export function slotDays(reg: BalanceRegistry, slot: number): number {
  return reg.param<number[]>('agriculture.climate.monthly_days')[slotMonth(reg, slot) - 1]! / C(reg, 'submonths');
}
/** Forma dell'ET per sottointervallo (frazione mensile / sottointervalli), somma 1. */
export function etShapeSlots(reg: BalanceRegistry): number[] {
  const f = reg.param<number[]>('agriculture.climate.et_month_fraction');
  const tot = f.reduce((a, b) => a + b, 0);
  return Array.from({ length: slotsPerSeason(reg) }, (_, s) => f[slotMonth(reg, s) - 1]! / tot / C(reg, 'submonths'));
}

// ------------------------------------------------------------------------------------------------ RNG deterministico
function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}
export function seededRng(seed: string): () => number {
  let [a, b, c, d] = cyrb128(seed);
  return () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); d = (d + 1) | 0;
    const r = (t + d) | 0; c = (c + r) | 0;
    return (r >>> 0) / 4294967296;
  };
}
function normal(rng: () => number): number {
  let u = 0; while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}
function gamma(rng: () => number, shape: number): number {
  if (shape < 1) return gamma(rng, shape + 1) * Math.pow(rng(), 1 / shape);
  const d = shape - 1 / 3; const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do { x = normal(rng); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = rng();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

// ------------------------------------------------------------------------------------------------ clima
export interface ClimateSeedDistrict { district_id: string; cultivar: string; mean_mm: number; sd_mm: number; monthly_rain_fraction: number[] }
export interface DistrictSeasonClimate { districtId: string; source: 'SYNTHETIC_TEST' | 'HISTORICAL'; annualRainMm: number; rainSlots: number[]; etShape: number[]; extraHeat: number; droughtClass: number; heat: number }

export function climateSeed(reg: BalanceRegistry): ClimateSeedDistrict[] { return reg.param<ClimateSeedDistrict[]>('agriculture.climate_seed'); }

/** Classe di siccità dal rapporto pioggia annua / media (soglie `drought_thresholds`): 0 normale … 3 estrema. */
export function droughtClass(reg: BalanceRegistry, ratio: number): number {
  const [a, b, c] = reg.param<number[]>('agriculture.climate.drought_thresholds');
  return ratio < c! ? 3 : ratio < b! ? 2 : ratio < a! ? 1 : 0;
}
export function residualHeat(reg: BalanceRegistry, dry: number, extraHeat: number): number {
  return Math.min(C(reg, 'heat_cap'), Math.max(reg.param<number[]>('agriculture.climate.heat_residual')[dry]!, extraHeat));
}

/**
 * Clima sintetico di un'annata per tutti i distretti (Master §4 «Clima territoriale»; motore.py `get_weather` non storico):
 * fattore paese condiviso con `annual_shared_country_loading` + componente locale; totale lognormale; frazioni mensili
 * perturbate lognormali; quote Gamma nei sottointervalli. RNG deterministico da seme mondo/annata. Solo test.
 */
export function syntheticSeasonClimate(reg: BalanceRegistry, worldSeed: string, seasonNo: number): DistrictSeasonClimate[] {
  const rng = seededRng(`climate:${worldSeed}:${seasonNo}`);
  const seed = climateSeed(reg);
  const load = C(reg, 'annual_shared_country_loading');
  const countries = [...new Set(seed.map((d) => reg.param<string>(`cultivars.${d.cultivar}.country`)))].sort();
  const cz = new Map(countries.map((c) => [c, normal(rng)]));
  const sub = C(reg, 'submonths'); const shape = C(reg, 'submonth_gamma_shape'); const ms = C(reg, 'monthly_lognormal_sigma');
  const et = etShapeSlots(reg);
  return seed.map((d) => {
    const sig = Math.sqrt(Math.log1p((d.sd_mm / d.mean_mm) ** 2));
    const z = load * cz.get(reg.param<string>(`cultivars.${d.cultivar}.country`))! + Math.sqrt(1 - load * load) * normal(rng);
    const annual = Math.exp(Math.log(d.mean_mm) - sig * sig / 2 + z * sig);
    const frac = d.monthly_rain_fraction.map((f) => f * Math.exp(ms * normal(rng)));
    const fs = frac.reduce((a, b) => a + b, 0);
    const rainSlots: number[] = [];
    for (let m = 0; m < 12; m++) {
      const g = Array.from({ length: sub }, () => gamma(rng, shape)); const gs = g.reduce((a, b) => a + b, 0);
      for (const x of g) rainSlots.push((annual * frac[m]!) / fs * (x / gs));
    }
    const dry = droughtClass(reg, annual / d.mean_mm);
    return { districtId: d.district_id, source: 'SYNTHETIC_TEST', annualRainMm: annual, rainSlots, etShape: et, extraHeat: 0, droughtClass: dry, heat: residualHeat(reg, dry, 0) };
  });
}

/** Pioggia media per sottointervallo dal seed (climatologia normale del distretto). */
export function seedMeanRainSlots(reg: BalanceRegistry, districtId: string): number[] {
  const d = climateSeed(reg).find((x) => x.district_id === districtId);
  if (!d) throw new Error(`Seed clima assente per ${districtId}`);
  const sub = C(reg, 'submonths');
  return Array.from({ length: 12 * sub }, (_, s) => (d.mean_mm * d.monthly_rain_fraction[Math.floor(s / sub)]!) / sub);
}

/**
 * Quota irrigua ordinaria (motore.py `normal_quota`; Master §4): bilancio sulla climatologia normale con warmup,
 * irrigazione di riferimento (trigger/target), buffer, minimo e cap sul fabbisogno. Restituisce mm/annata.
 */
export function normalQuotaMm(reg: BalanceRegistry, needMm: number, meanRain: number[], etShape: number[]): number {
  const cap = C(reg, 'soil_capacity_mm'); const inf = C(reg, 'rain_infiltration'); const eff = C(reg, 'irrigation_efficiency');
  const [m0, m1] = reg.param<[number, number]>('agriculture.climate.irrigation_months');
  const trig = C(reg, 'normal_quota_trigger_mm'); const tgt = C(reg, 'normal_quota_target_mm');
  let w = C(reg, 'soil_start_mm'); let b = 0;
  for (let y = 0; y < C(reg, 'normal_quota_warmup_annate'); y++) {
    b = 0;
    for (let k = 0; k < meanRain.length; k++) {
      const m = slotMonth(reg, k);
      w = Math.min(cap, w + inf * meanRain[k]!);
      const ir = m >= m0 && m <= m1 && w < trig ? Math.min(C(reg, 'irrigation_max_mm_day') * slotDays(reg, k), Math.max(0, (tgt - w) / eff)) : 0;
      b += ir; w = Math.min(cap, w + eff * ir);
      w -= Math.min(w, needMm * etShape[k]! * Math.min(1, w / C(reg, 'et_low_water_mm')));
    }
  }
  return Math.min(C(reg, 'ordinary_quota_cap_fraction') * needMm, Math.max(C(reg, 'ordinary_quota_min_mm'), C(reg, 'ordinary_quota_buffer') * b));
}

// ------------------------------------------------------------------------------------------------ bilancio idrico
export interface IrrigationPolicy { trigger: number; target: number; quotaShare: number }
export function irrigationPolicy(reg: BalanceRegistry, name: string): IrrigationPolicy {
  const p = reg.param<{ trigger: number; target: number; quota_share: number }>(`agriculture.irrigation.policy.${name}`);
  return { trigger: p.trigger, target: p.target, quotaShare: p.quota_share };
}
export interface WaterStepInput {
  slot: number; wPrev: number; rainMm: number; etShape: number; needMm: number; heat: number;
  /** Irrigazione ammessa solo con impianto installato e politica attiva (Master §4: nessuna irrigazione senza impianto). */
  irrigation: { policy: IrrigationPolicy; quotaRemainingMm: number; budgetRemainingMm: number } | null;
}
export interface WaterStep { rainIn: number; irrigMm: number; overflowMm: number; etDemand: number; etActual: number; wNext: number }
/** Passo del bilancio per sottointervallo (pseudocodice Master §4); conservazione esatta dell'acqua. */
export function waterStep(reg: BalanceRegistry, i: WaterStepInput): WaterStep {
  const cap = C(reg, 'soil_capacity_mm'); const eff = C(reg, 'irrigation_efficiency');
  const rainIn = i.rainMm * C(reg, 'rain_infiltration');
  let overflow = Math.max(0, i.wPrev + rainIn - cap);
  let w = Math.min(cap, i.wPrev + rainIn);
  const [m0, m1] = reg.param<[number, number]>('agriculture.climate.irrigation_months');
  const m = slotMonth(reg, i.slot);
  let irrig = 0;
  if (i.irrigation && i.irrigation.policy.quotaShare > 0 && m >= m0 && m <= m1 && w < i.irrigation.policy.trigger) {
    const request = Math.min(C(reg, 'irrigation_max_mm_day') * slotDays(reg, i.slot), Math.max(0, (i.irrigation.policy.target - w) / eff));
    irrig = Math.max(0, Math.min(request, i.irrigation.quotaRemainingMm, i.irrigation.budgetRemainingMm));
  }
  overflow += Math.max(0, w + eff * irrig - cap);
  w = Math.min(cap, w + eff * irrig);
  const etDemand = i.needMm * i.etShape * (1 + i.heat * C(reg, 'et_heat_coefficient'));
  const etActual = Math.min(w, etDemand * Math.min(1, w / C(reg, 'et_low_water_mm')));
  return { rainIn, irrigMm: irrig, overflowMm: overflow, etDemand, etActual, wNext: w - etActual };
}
/** Fase idrica del sottointervallo secondo `climate.phase_months`. */
export function waterPhase(reg: BalanceRegistry, slot: number): 'flowering' | 'summer' | null {
  const m = slotMonth(reg, slot);
  const pm = reg.param<Record<string, number[]>>('agriculture.climate.phase_months');
  return pm.flowering!.includes(m) ? 'flowering' : pm.summer!.includes(m) ? 'summer' : null;
}

// ------------------------------------------------------------------------------------------------ nutrizione
export interface NutrientApplication { kg: number; timing: number }
/**
 * Copertura di un nutriente nell'annata (Master §4): quantità efficace aggregata (somma delle dosi / raccomandata),
 * saturazione e sovradosaggio da `dose_response`, timing medio pesato per dose, assorbimento solo CO01/CO02.
 */
export function nutrientCoverage(reg: BalanceRegistry, sku: string, apps: NutrientApplication[], recommendedKg: number, earlyWaterMm: number): number {
  const kg = apps.reduce((s, a) => s + a.kg, 0);
  if (kg <= 0 || recommendedKg <= 0) return 0;
  const timing = apps.reduce((s, a) => s + a.kg * a.timing, 0) / kg;
  const floor = C(reg, 'uptake_floor');
  const uptake = sku === 'CO01' || sku === 'CO02' ? floor + (1 - floor) * Math.min(1, earlyWaterMm / C(reg, 'uptake_saturation_mm')) : 1;
  return doseResponse(reg, kg / recommendedKg) * timing * uptake;
}
export function recommendedKgPerPlant(reg: BalanceRegistry, cultivar: string, tech: Tech, sku: string): number {
  const p = reg.param<Array<Record<string, number | string>>>('agriculture.profiles').find((x) => x.cultivar === cultivar && x.tech === tech);
  if (!p || typeof p[sku] !== 'number') throw new Error(`Profilo ${cultivar} ${tech} senza dose ${sku}`);
  return p[sku] as number;
}
export function waterNeedMm(reg: BalanceRegistry, cultivar: string, tech: Tech): number {
  const p = reg.param<Array<Record<string, number | string>>>('agriculture.profiles').find((x) => x.cultivar === cultivar && x.tech === tech);
  if (!p) throw new Error(`Profilo ${cultivar} ${tech} assente`);
  return Number(p.water_mm);
}

// ------------------------------------------------------------------------------------------------ biologia
export interface BioInput {
  cultivar: string; tech: Tech; potentialKg: number;
  n: [number, number, number, number]; wf: number; ws: number; heat: number;
  /** Perdita sanitaria normalizzata: 0 finché le patologie non sono attivate (parametri mancanti, dichiarato). */
  disease: number;
  hStart: number; h: number; f: number; r: number; pruningFactor: number;
}
export interface CropResult { cf: number; fruitCount: number; weightG: number; yieldKg: number; fNext: number }
const tolerance = (reg: BalanceRegistry, c: string, t: Tech) => reg.param<number>(`agriculture.drought_tolerance.${c}`) * reg.param<number>(`agriculture.tech.${t}.drought_factor`);
const isTable = (reg: BalanceRegistry, c: string) => reg.optional(`cultivars.${c}.q_table`) !== null;

export function fertilityNext(reg: BalanceRegistry, f: number, n1: number): number {
  const m = B(reg, 'fertility_memory'); const b = B(reg, 'fertility_base');
  return clamp(m * f + (1 - m) * (b + (1 - b) * n1), B(reg, 'fertility_floor'), 1);
}
export function healthNext(reg: BalanceRegistry, i: BioInput): number {
  const t = tolerance(reg, i.cultivar, i.tech); const of = B(reg, 'organic_health_floor');
  return clamp(i.h + B(reg, 'health_recovery') * (1 - i.h) + B(reg, 'organic_health') * (of + (1 - of) * i.n[0])
    - B(reg, 'drought_health') * (1 - t) * (1 - i.ws) ** B(reg, 'drought_health_exponent') - B(reg, 'heat_health') * i.heat - i.disease, B(reg, 'health_floor'), 1);
}
/** Numero e peso dei frutti (formule del prototipo approvato, Master §4). Potenziale o frutti nulli → zero. */
export function cropModel(reg: BalanceRegistry, i: BioInput): CropResult {
  const fNext = fertilityNext(reg, i.f, i.n[0]);
  const ref = reg.param<number>(`cultivars.${i.cultivar}.fruit_ref_g`);
  if (i.potentialKg <= 0) return { cf: 0, fruitCount: 0, weightG: ref, yieldKg: 0, fNext };
  const t = tolerance(reg, i.cultivar, i.tech);
  const alt = B(reg, 'alt_intercept') + B(reg, 'alt_per_point') * i.r;
  const f3 = B(reg, 'fruitset_CO03_floor'); const f2 = B(reg, 'fruitset_CO02_floor'); const fw = B(reg, 'flower_water_floor'); const ft = B(reg, 'flower_tolerance');
  const fruitset = (f3 + (1 - f3) * i.n[2]) * (f2 + (1 - f2) * i.n[1]) * (fw + ft * t + (1 - fw - ft * t) * i.wf) * i.hStart * alt * i.pruningFactor;
  const retention = (1 - (B(reg, 'drop_base') - B(reg, 'drop_tolerance') * t) * (1 - i.ws) ** B(reg, 'drop_exponent')) * (1 - i.heat) * (1 - i.disease);
  const cf = clamp(fruitset * retention, 0, B(reg, 'fruit_count_cap'));
  const table = isTable(reg, i.cultivar);
  const nf = B(reg, table ? 'weight_nutrient_floor_table' : 'weight_nutrient_floor_oil');
  const wfl = B(reg, table ? 'weight_water_floor_table' : 'weight_water_floor_oil');
  const ff = B(reg, 'weight_fertility_floor');
  const w = ref * (nf + (1 - nf) * i.n[3]) * (wfl + (1 - wfl) * i.ws) * (ff + (1 - ff) * fNext)
    * clamp(1 - B(reg, 'weight_load_slope') * (cf - 1), B(reg, 'weight_load_min'), B(reg, 'weight_load_max'));
  let N = (i.potentialKg * 1000) / ref * cf;
  N = Math.min(N, (B(reg, 'yield_cap') * i.potentialKg * 1000) / w);
  return { cf, fruitCount: N, weightG: w, yieldKg: (N * w) / 1000, fNext };
}
export function reservesNext(reg: BalanceRegistry, i: BioInput, hNext: number, yieldKg: number): number {
  const meanN = (i.n[0] + i.n[1] + i.n[2] + i.n[3]) / 4;
  const load = i.potentialKg > 0 ? Math.min(B(reg, 'reserve_load_cap'), yieldKg / i.potentialKg) : 0;
  return clamp(B(reg, 'reserve_center') + B(reg, 'reserve_memory') * (i.r - B(reg, 'reserve_center'))
    + B(reg, 'reserve_recovery') * ((i.ws + meanN + hNext) / 3) - B(reg, 'reserve_crop_stress') * load - B(reg, 'reserve_water_stress') * (1 - i.ws), 0, 100);
}

// ------------------------------------------------------------------------------------------------ classificazione
const ndtr = (x: number) => 0.5 * erfc(-x / Math.SQRT2);
function erfc(x: number): number {
  // Approssimazione di Chebyshev (Numerical Recipes erfcc), errore relativo < 1.2e-7.
  const z = Math.abs(x); const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807
    + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
/** Frazione di massa con peso del frutto < x g (lognormale per massa, Master §4). */
export function massFractionBelow(reg: BalanceRegistry, weightG: number, x: number): number {
  const cv = B(reg, 'weight_cv'); const s = Math.sqrt(Math.log(1 + cv * cv)); const mu = Math.log(weightG) - (s * s) / 2;
  return ndtr((Math.log(x) - mu - s * s) / s);
}
export interface HarvestSplit { tableLarge: number; tableMedium: number; tableSmall: number; oil: number; reject: number; qTable: number | null; qOil: number }
/**
 * Classificazione di una tranche raccolta conservando la massa: scarto sanitario, mensa per gruppi di calibro
 * (primi cinque grande, due medio, due piccolo; oltre l'ultimo → olio) se destinazione mensa e Q conforme, resto olio
 * se Q olio conforme, altrimenti scarto. `large+medium+small+oil+reject = kg`.
 */
export function classifyHarvest(reg: BalanceRegistry, i: { kg: number; cultivar: string; weightG: number; h: number; ws: number; methodPenaltyQ: number; destination: 'table' | 'oil' }): HarvestSplit {
  const rej0 = i.kg * clamp(B(reg, 'reject_base') + B(reg, 'reject_health') * (1 - i.h), 0, B(reg, 'reject_cap'));
  const conform = i.kg - rej0;
  const qT0 = reg.optional<number>(`cultivars.${i.cultivar}.q_table`);
  const qTable = qT0 === null ? null : clamp(qT0 - B(reg, 'table_water_q_penalty') * (1 - i.ws) - B(reg, 'table_health_q_penalty') * (1 - i.h) - i.methodPenaltyQ, 0, 100);
  const qOil = clamp(reg.param<number>(`cultivars.${i.cultivar}.q_oil`) - B(reg, 'oil_water_q_penalty') * (1 - i.ws) - B(reg, 'oil_health_q_penalty') * (1 - i.h), 0, 100);
  const eligible = i.destination === 'table' && qTable !== null && qTable >= B(reg, 'table_min_q')
    ? clamp(B(reg, 'table_eligible_base') + B(reg, 'table_eligible_health') * i.h - B(reg, 'table_eligible_water') * (1 - i.ws), 0, 1) : 0;
  const up = reg.param<number[]>('agriculture.biology.calibre_upper_olives_kg');
  const wt = (olivesKg: number) => 1000 / olivesKg;
  const below = (x: number) => massFractionBelow(reg, i.weightG, x);
  const large = conform * (1 - below(wt(up[4]!))) * eligible;
  const medium = conform * (below(wt(up[4]!)) - below(wt(up[6]!))) * eligible;
  const small = conform * (below(wt(up[6]!)) - below(wt(up[8]!))) * eligible;
  let oil = conform - large - medium - small;
  let reject = rej0;
  if (qOil < B(reg, 'oil_min_q')) { reject += oil; oil = 0; }
  return { tableLarge: large, tableMedium: medium, tableSmall: small, oil, reject, qTable, qOil };
}
