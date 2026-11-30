import { activeSystems, type BalanceRegistry } from '@olive/balance/v3522';
import { D, Decimal, interpolate, roundCent, type DecimalLike } from '../money';

/**
 * M03-S01 — Terreni v3.5.22 (Master §3). Dominio puro: nessun accesso al database, nessun valore numerico proprio;
 * tutti i parametri si leggono dal registro Balance dello snapshot del mondo. Le vecchie categorie fondiarie legacy
 * non sono usate: la fonte è `land.catalog` (SKU), `land.districts` e `cultivars`.
 */

export type Tech = 'T' | 'I' | 'S';

export interface LandSku {
  sku: string;
  cultivar: string;
  tech: Tech;
  purchaseAge: number;
  ha: number;
  basePricePerHa: number;
  /** Acquistabile da NPC: la tecnologia deve essere attiva per la cultivar (Arbequina I e Koroneiki T sono solo legacy). */
  purchasable: boolean;
  notPurchasableReason: string | null;
}

export interface DistrictInfo { districtId: string; country: string; locality: string; cultivar: string; nominalHa: number }

export function landCatalog(reg: BalanceRegistry): LandSku[] {
  return reg.document.land.catalog.map((c) => {
    const active = activeSystems(reg.param<string>(`cultivars.${c.cultivar}.systems`));
    const purchasable = active.includes(c.tecnologia);
    return {
      sku: c.sku, cultivar: c.cultivar, tech: c.tecnologia as Tech, purchaseAge: c.eta_acquisto, ha: c.ha, basePricePerHa: c.prezzo_base_eur_ha,
      purchasable, notPurchasableReason: purchasable ? null : `${c.cultivar} ${c.tecnologia}: tecnologia solo legacy, nessun nuovo acquisto NPC (Master §3)`,
    };
  });
}

export function skuById(reg: BalanceRegistry, sku: string): LandSku | undefined {
  return landCatalog(reg).find((s) => s.sku === sku);
}

export function districts(reg: BalanceRegistry): DistrictInfo[] {
  return reg.document.land.districts.map((d) => ({
    districtId: d.district_id, country: d.district_id.slice(0, 2), locality: d.localita, cultivar: d.cultivar, nominalHa: d.ha_totali,
  }));
}

export function districtById(reg: BalanceRegistry, id: string): DistrictInfo | undefined {
  return districts(reg).find((d) => d.districtId === id);
}

/** Combinazioni cultivar/tecnologia presenti nel catalogo (16 nella v3.5.22). */
export function cultivarTechCombinations(reg: BalanceRegistry): Array<{ cultivar: string; tech: Tech }> {
  const seen = new Map<string, { cultivar: string; tech: Tech }>();
  for (const s of landCatalog(reg)) seen.set(`${s.cultivar}|${s.tech}`, { cultivar: s.cultivar, tech: s.tech });
  return [...seen.values()];
}

// ------------------------------------------------------------------------------------------------ biologia e potenziale
export function plantsPerHa(reg: BalanceRegistry, tech: Tech): number {
  return reg.param<number>(`agriculture.tech.${tech}.density_ha`);
}

export function ageCurve(reg: BalanceRegistry, tech: Tech): Array<{ x: number; y: number }> {
  return reg.param<Array<[number, number]>>(`agriculture.tech.${tech}.age_curve`).map(([x, y]) => ({ x, y }));
}

/** Età biologica = età di acquisto + annate trascorse dall'acquisto (Master §3: distinta dal contatore di acquisto). */
export function biologicalAge(purchaseAge: number, acquiredSeasonNo: number, currentSeasonNo: number): number {
  return purchaseAge + Math.max(0, currentSeasonNo - acquiredSeasonNo);
}

/**
 * `potential_kg = ha * yield_T_kg_ha * tech.yield_factor * interpolate(age_curve, age)` (Master §3).
 * È un potenziale teorico del denominatore biologico, NON una previsione di raccolto (clima, salute e carico
 * arrivano nelle tranche successive e dipendono da P0-01).
 */
export function potentialKg(reg: BalanceRegistry, i: { cultivar: string; tech: Tech; ha: DecimalLike; age: number }): Decimal {
  const base = D(reg.param<number>(`cultivars.${i.cultivar}.yield_T_kg_ha`)).times(reg.param<number>(`agriculture.tech.${i.tech}.yield_factor`));
  return D(i.ha).times(base).times(interpolate(ageCurve(reg, i.tech), i.age));
}

/** Potenziale a maturità (fattore curva massimo) per il confronto «% del potenziale». */
export function matureKg(reg: BalanceRegistry, i: { cultivar: string; tech: Tech; ha: DecimalLike }): Decimal {
  const max = Math.max(...ageCurve(reg, i.tech).map((p) => p.y));
  return D(i.ha).times(reg.param<number>(`cultivars.${i.cultivar}.yield_T_kg_ha`)).times(reg.param<number>(`agriculture.tech.${i.tech}.yield_factor`)).times(max);
}

/**
 * Fattore sanitario per età: `age_health_risk` è una lista [età_da, moltiplicatore]; si usa l'ultima soglia ≤ età.
 * Interpretazione per intervallo da confermare (DEC-022); è solo un'informazione, non riduce la resa (Master §3).
 */
export function ageHealthBand(reg: BalanceRegistry, age: number): { fromAge: number; multiplier: number } {
  const rows = reg.param<Array<[number, number]>>('agriculture.age_health_risk');
  let pick = rows[0]!;
  for (const r of rows) if (r[0] <= age) pick = r;
  return { fromAge: pick[0], multiplier: pick[1] };
}

export function initialPlotState(reg: BalanceRegistry): { health: string; fertility: string; reserves: string } {
  return {
    health: D(reg.param<number>('agriculture.biology.initial_health')).toFixed(5),
    fertility: D(reg.param<number>('agriculture.biology.initial_fertility')).toFixed(5),
    reserves: D(reg.param<number>('agriculture.biology.initial_reserves')).toFixed(3),
  };
}

// ------------------------------------------------------------------------------------------------------------ prezzo
export interface LandQuoteInput {
  sku: LandSku;
  /** Acquisti storici personali dello SKU prima di questo (Master §3: `count`). */
  countBefore: number;
  /** Ettari controllati da tutti i giocatori nel distretto prima dell'acquisto. */
  controlledHaBefore: DecimalLike;
  /** Ettari già controllati dall'azienda nel distretto. */
  companyHaBefore: DecimalLike;
  nominalHa: DecimalLike;
}

export interface LandQuote {
  baseLot: Decimal;
  countFactor: Decimal;
  districtFactor: Decimal;
  price: Decimal;
  fee: Decimal;
  total: Decimal;
  /** S = ettari controllati post-acquisto / area nominale distrettuale (può superare 1). */
  saturationAfter: Decimal;
  companyShareAfter: Decimal;
  companyAreaCap: Decimal;
  withinCompanyAreaCap: boolean;
}

/**
 * Prezzo marginale NPC (Master §3):
 * `base_lotto = ha * prezzo_base_eur_ha`; `price = base_lotto * exp(c * count^e) * exp(dc * max(0, S - soglia)^2)`;
 * `fee = price * land.fee`. Il totale è prezzo + fee (fee una sola volta, mai ripetuta).
 */
export function quoteLand(reg: BalanceRegistry, i: LandQuoteInput): LandQuote {
  const L = reg.document.land;
  const baseLot = D(i.sku.ha).times(i.sku.basePricePerHa);
  const countFactor = D(reg.param<number>('land.price_count_coefficient')).times(D(i.countBefore).pow(reg.param<number>('land.price_count_exponent'))).exp();
  const nominal = D(i.nominalHa);
  const saturationAfter = D(i.controlledHaBefore).plus(i.sku.ha).div(nominal);
  const excess = Decimal.max(0, saturationAfter.minus(reg.param<number>('land.district_free_threshold')));
  const districtFactor = D(reg.param<number>('land.district_coefficient')).times(excess.pow(2)).exp();
  const price = roundCent(baseLot.times(countFactor).times(districtFactor));
  const fee = roundCent(price.times(L.fee));
  const companyShareAfter = D(i.companyHaBefore).plus(i.sku.ha).div(nominal);
  const cap = D(reg.param<number>('land.company_area_cap'));
  return { baseLot, countFactor, districtFactor, price, fee, total: price.plus(fee), saturationAfter, companyShareAfter, companyAreaCap: cap, withinCompanyAreaCap: companyShareAfter.lte(cap) };
}
