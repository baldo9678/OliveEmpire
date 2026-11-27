import {
  ageCurve, cropDynamics, harvestQuality, noPruningFactors, noPruningFloor, nurseryPrices, officialOliveCategories,
  operationWindows, pruningTypes,
} from '@olive/balance';

/**
 * Motore agricolo puro (§6, §7). Unità minima = appezzamento omogeneo, mai singoli alberi.
 * Grandezze agronomiche in number (non monetarie); le quantità in kg sono arrotondate a 6 decimali
 * solo ai confini di persistenza.
 */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clamp01 = (v: number) => clamp(v, 0, 1);

type SystemCode = 'traditional' | 'intensive' | 'superintensive';

function interp(points: Array<[number, number]>, x: number): number {
  if (x <= points[0]![0]) return points[0]![1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i]!;
    const [x0, y0] = points[i - 1]!;
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points[points.length - 1]![1];
}

/**
 * Fattore età (0–1) per sistema d'impianto. Per il tradizionale usa anche i punti intermedi della tabella
 * vivaio (età 1–10). Curve v3.5.3 consolidato §8, lineari tra i nodi.
 */
export function ageFactor(system: SystemCode, age: number): number {
  if (age < 0) return 0;
  let pts: Array<[number, number]>;
  if (system === 'traditional') {
    const nursery = nurseryPrices.map((p) => [p.age, p.traditionalProductivityPct] as [number, number]);
    const tail = ageCurve.filter((p) => p.age > 10).map((p) => [p.age, p.traditional] as [number, number]);
    pts = [[0, 0], ...nursery, ...tail];
  } else {
    pts = ageCurve.map((p) => [p.age, p[system]] as [number, number]);
  }
  let pct = interp(pts, age);
  // v3.5.3 consolidato §8: tradizionale lineare tra i nodi fino a 95% a 100 anni, poi −0,25 pt/anno (pendenza del tratto
  // 80–100) fino al floor 70% (I). Intensivo e superintensivo: −0,5 pt/anno oltre 80 fino al floor 5% (I master).
  if (system === 'traditional' && age > 100) pct = Math.max(70, pct - 0.25 * (age - 100));
  if (system === 'intensive' && age > 80) pct = Math.max(5, pct - 0.5 * (age - 80));
  // v3.5.5 §2.3: superintensivo fermo al nodo finale oltre i 25 anni (nessun reset automatico, coda da calibrare).
  return pct / 100;
}

/** Qpot = ha × resa cultivar × moltiplicatore densità × fattore età (§7). */
export function potentialYieldKg(hectares: number, yieldKgHa: number, densityMultiplier: number, age: number, system: SystemCode): number {
  return hectares * yieldKgHa * densityMultiplier * ageFactor(system, age);
}

/** F_management = .35·acqua + .25·nutrizione + .20·equilibrio vegetativo + .20·fertilità suolo (input 0–1). */
export function managementFactor(i: { water: number; nutrition: number; vegetativeBalance: number; soilFertility: number }): number {
  return 0.35 * clamp01(i.water) + 0.25 * clamp01(i.nutrition) + 0.2 * clamp01(i.vegetativeBalance) + 0.2 * clamp01(i.soilFertility);
}

/** F_alt = .65 + .006 × riserve (0,65–1,25). */
export const alternanceFactor = (reserves: number) => 0.65 + 0.006 * clamp(reserves, 0, 100);

/** riserve_next = clamp(50 + .5(r−50) + recovery − stress) con recovery e stress del §7 (I). */
export function nextReserves(i: { reserves: number; water: number; nutrition: number; health: number; harvestedKg: number; qPot: number }): number {
  const recovery = 20 * ((clamp01(i.water) + clamp01(i.nutrition) + clamp01(i.health)) / 3);
  const load = i.qPot > 0 ? Math.min(1.5, i.harvestedKg / i.qPot) : 0;
  const stress = 25 * load + 10 * (1 - clamp01(i.water));
  return clamp(50 + 0.5 * (i.reserves - 50) + recovery - stress, 0, 100);
}

export type PruningTypeCode = (typeof pruningTypes)[number]['code'];

/**
 * F_pruning (§7): annata della potatura → fattore attuale; annata successiva → fattore successivo;
 * poi decadimento senza potatura (anni 1–6, floor 0,50). La quota potata (`prunedShare`) pesa il
 * fattore sulla superficie effettivamente lavorata, senza doppio effetto.
 */
export function pruningFactor(i: { season: number; lastPruningSeason: number | null; lastPruningType: PruningTypeCode | null; prunedShare: number }): number {
  if (i.lastPruningSeason === null) return 1;
  const since = i.season - i.lastPruningSeason;
  const unpruned = (years: number) => {
    if (years <= 0) return 1;
    const idx = years - 1;
    return idx < noPruningFactors.length ? Number(noPruningFactors[idx]) : Number(noPruningFloor);
  };
  const t = pruningTypes.find((p) => p.code === i.lastPruningType);
  if (!t) return unpruned(since);
  const share = clamp01(i.prunedShare);
  // La parte non potata segue la curva "senza potatura" dalla potatura precedente (approssimata a 2 anni).
  if (since === 0) return share * Number(t.factorCurrent) + (1 - share) * unpruned(2);
  if (since === 1) return share * Number(t.factorNext) + (1 - share) * unpruned(3);
  return unpruned(since);
}

/** R §7: una potatura ogni due annate. */
export const pruningAllowed = (season: number, lastPruningSeason: number | null) => lastPruningSeason === null || season - lastPruningSeason >= 2;

/** I §6: stress da trapianto: 1ª annata 1 − 0,025(età−1), 2ª recupera metà della perdita, poi 1. */
export function transplantFactor(season: number, transplantSeason: number | null, ageAtPlanting: number): number {
  if (transplantSeason === null) return 1;
  const loss = Number(cropDynamics.transplantPenaltyPerYear) * Math.max(0, ageAtPlanting - 1);
  const since = season - transplantSeason;
  if (since <= 0) return clamp01(1 - loss);
  if (since === 1) return clamp01(1 - loss / 2);
  return 1;
}

export interface EffectiveYieldInput {
  qPot: number;
  management: number;
  alternance: number;
  health: number; // 0–100
  climate: number;
  pruning: number;
  transplant: number;
  /** F_eccesso di concimazione (v2.1 §7), 1 se assente. */
  excess?: number;
}

/** Qeff = Qpot × F_mgmt × F_alt × F_health × F_climate × F_pruning × F_transplant × F_eccesso, limitato a 1,5·Qpot (I §7). */
export function effectiveYieldKg(i: EffectiveYieldInput): number {
  if (i.qPot <= 0) return 0;
  const fClimate = clamp(i.climate, Number(cropDynamics.fClimateMin), Number(cropDynamics.fClimateMax));
  const q = i.qPot * i.management * i.alternance * (clamp(i.health, 0, 100) / 100) * fClimate * i.pruning * i.transplant * (i.excess ?? 1);
  return clamp(q, 0, Number(cropDynamics.maxQeffOverQpot) * i.qPot);
}

/** Maturazione 0–100 lineare nella finestra di maturazione (§3: [3,6; 6)). */
export function maturityAt(dayFraction: number): number {
  const [s, e] = operationWindows.ripening.map(Number) as [number, number];
  return clamp(((dayFraction - s) / (e - s)) * 100, 0, 100);
}

/** Giorni fenologici in cui la nutrizione e l'equilibrio vegetativo decadono (crescita attiva). */
export const isGrowthDay = (dayFraction: number) => dayFraction >= 1 && dayFraction < 6;

/** Periodo in cui acqua/nutrizione determinano la resa (fioritura → fine maturazione). */
export const isYieldFormationDay = (dayFraction: number) => dayFraction >= 1 && dayFraction < 5.5;

/** Modificatore peso frutto (I §7). */
export function fruitWeightModifier(i: { water: number; nutrition: number; loadRatio: number; maturity: number }): number {
  return clamp(1 + 0.25 * (i.water - 0.75) + 0.15 * (i.nutrition - 0.75) - 0.2 * (i.loadRatio - 0.75) + 0.1 * (i.maturity - 0.75), 0.65, 1.25);
}

/** Funzione di ripartizione normale standard (erf Abramowitz–Stegun 7.1.26, errore < 1,5e-7). */
export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

export type OliveCategoryCode = (typeof officialOliveCategories)[number]['code'];
export const TABLE_CATEGORIES = officialOliveCategories.filter((c) => c.code !== 'oil').map((c) => c.code) as OliveCategoryCode[];

/**
 * Ripartizione per MASSA nelle classi di calibro (v2.1 §8, catalogo v3.0 §9).
 * Peso W ~ LogNormal(μ = ln(mediana), σ²); la distribuzione pesata per massa è LogNormal(μ + σ², σ²).
 * Classi contigue sul calibro continuo (frutti/kg = 1000/peso): (max precedente, max] → nessun buco.
 * Le quote sommano esattamente a 1 (massa conservata); il residuo numerico va all'ultima classe.
 */
export function calibreMassShares(medianWeightG: number, sigma: number): Record<string, number> {
  const s = Math.max(0.01, sigma);
  const median = Math.max(0.01, medianWeightG);
  const mu = Math.log(median) + s * s;
  // Limiti biologici (v2.1 §8): la distribuzione è troncata e rinormalizzata entro [min, max].
  const wMin = median * Number(harvestQuality.fruitWeightMinFactor);
  const wMax = median * Number(harvestQuality.fruitWeightMaxFactor);
  const raw = (w: number) => normalCdf((Math.log(w) - mu) / s);
  const lo = raw(wMin); const span = raw(wMax) - lo;
  const massCdf = (w: number) => (w <= wMin ? 0 : w >= wMax ? 1 : (raw(w) - lo) / span);
  const shares: Record<string, number> = {};
  const table = officialOliveCategories.filter((c) => c.code !== 'oil');
  let prevMax: number | null = null;
  let assigned = 0;
  for (const c of table) {
    // frutti/kg ∈ (prevMax, maxFruits] ⇔ peso ∈ [1000/maxFruits, 1000/prevMax)
    const wLow = c.maxFruits === null ? 0 : 1000 / c.maxFruits;
    const wHigh = prevMax === null ? Infinity : 1000 / prevMax;
    const share = Math.max(0, massCdf(wHigh) - massCdf(wLow));
    shares[c.code] = share;
    assigned += share;
    prevMax = c.maxFruits;
  }
  const last = table[table.length - 1]!.code;
  shares[last] = Math.max(0, shares[last]! + (1 - assigned));
  return shares;
}

/** Classe di calibro di un frutto di peso w grammi. */
export function calibreOf(weightG: number): OliveCategoryCode {
  const fruitsPerKg = 1000 / weightG;
  const c = officialOliveCategories.find((x) => x.code !== 'oil' && (x.maxFruits === null || fruitsPerKg <= x.maxFruits));
  return (c?.code ?? 'small') as OliveCategoryCode;
}

/**
 * Qualità del raccolto (v2.9 §7.4): potenziale della cultivar per la destinazione meno penalità
 * da nutrizione, acqua, salute (malattie e grandine), equilibrio vegetativo, raccolta tardiva per la
 * mensa e metodo di raccolta. La qualità non si crea: al massimo resta il potenziale.
 */
export function harvestQualityScore(i: {
  potential: number; nutrition: number; water: number; health: number; vegetative: number; maturity: number;
  destination: 'table' | 'oil'; methodDelta: number;
}): number {
  const p = harvestQuality.penalties;
  const nutr = p.nutrition * clamp01((harvestQuality.nutritionTarget / 100 - i.nutrition) / (harvestQuality.nutritionTarget / 100));
  const water = p.water * clamp01(1 - i.water);
  const health = p.health * clamp01((100 - i.health) / 100);
  const veg = p.vegetative * clamp01((harvestQuality.vegetativeTarget / 100 - i.vegetative) / (harvestQuality.vegetativeTarget / 100));
  const late = Number(harvestQuality.tableLateMaturity);
  const timing = i.destination === 'table' ? p.timing * clamp01((i.maturity - late) / (1 - late)) : 0;
  return clamp(i.potential - nutr - water - health - veg - timing + i.methodDelta, 1, 100);
}

/** Q(t) = Q0·exp(−k·h) (§11). */
export const decayedQuality = (q0: number, kPerHour: number, hours: number) => q0 * Math.exp(-kPerHour * Math.max(0, hours));

/**
 * Probabilità di un evento nell'intervallo (§7):
 * λ = −ln(1 − P_base); P = 1 − exp(−λ · rischio_regione · suscettibilità · (1 − prevenzione) · frazione).
 * `deltaFraction` è la frazione dell'intervallo rispetto alla finestra di rischio: sommando gli
 * intervalli della finestra si ritrova esattamente P_base (mai la probabilità annua ogni ora).
 */
export function intervalProbability(pBase: number, regionRisk: number, susceptibility: number, prevention: number, deltaFraction: number): number {
  if (pBase <= 0) return 0;
  const lambda = -Math.log(1 - pBase);
  return 1 - Math.exp(-lambda * regionRisk * susceptibility * (1 - clamp01(prevention)) * Math.max(0, deltaFraction));
}

/** Arrotonda una quantità al confine di persistenza NUMERIC(20,6). */
export const roundQty = (q: number) => Math.round(q * 1e6) / 1e6;
