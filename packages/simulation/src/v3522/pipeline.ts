import { cultivarHarvestWindows } from "./agri-ops";
import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, Decimal, roundCent, type DecimalLike } from '../money';
import { industrialShiftHPerDay, type ClockModel } from './time';
import { complexValue, machineNominal, machineSpec, secondaryProcessEur, type Levels } from './industry';

/**
 * M04-S04/S05/S06 — Pipeline industriali pure del motore 3.5.22 (Master §6–§8; Balance `industry`, `mensa`, `oil`,
 * `cultivars`, `agriculture`). Nessun accesso al database. Le regole provvisorie (non nel Balance, in attesa di
 * conferma del proprietario) sono raccolte in PROVISIONAL e documentate in `docs/M04_Decisioni_Progettuali.md`.
 */
export const PROVISIONAL = {
  /** DEC-037 (proposta del proprietario, provvisoria): utilizzo normale = 50% delle ore operative teoriche dell'annata. */
  normalUseFraction: 0.5,
} as const;

const HOURS_PER_DAY = 24;
/** Ore operative simulate consumate da un lavoro di `realH` ore reali (turno della famiglia e del livello; compressione una volta). */
export function workHForRealH(reg: BalanceRegistry, clock: ClockModel, family: string, level: number, realH: DecimalLike): Decimal {
  return D(realH).times(clock.compression).times(industrialShiftHPerDay(reg, family, level)).div(HOURS_PER_DAY);
}
/**
 * Ore operative teoriche per annata: FR/CR lavorano in campagna (`clock.industrial_campaign_h` ore reali con turno di
 * campagna), le altre famiglie tutta l'annata con turno ordinario. Utilizzo normale = frazione provvisoria (DEC-037).
 */
export function normalWorkHPerSeason(reg: BalanceRegistry, clock: ClockModel, family: string, level: number): Decimal {
  const realH = family === 'FR' || family === 'CR' ? reg.param<number>('clock.industrial_campaign_h') : reg.param<number>('clock.season_real_h');
  return workHForRealH(reg, clock, family, level, realH).times(PROVISIONAL.normalUseFraction);
}
const lossKey = (family: string) => (['FR', 'CR', 'IM', 'CF', 'ST'].includes(family) ? family : 'secondary');
/** DEC-037: perdita di condizione proporzionale alle ore lavorate rispetto all'utilizzo normale. */
export function conditionLoss(reg: BalanceRegistry, clock: ClockModel, family: string, level: number, workH: DecimalLike): Decimal {
  const normal = reg.param<Record<string, number>>('industry.wear.condition_loss_normal')[lossKey(family)]!;
  return D(workH).times(normal).div(normalWorkHPerSeason(reg, clock, family, level));
}
/** Manutenzione ordinaria automatica: `maintenance_fraction`·costo tecnico per ogni «perdita normale» di punti ripristinata. */
export function machineMaintenanceCost(reg: BalanceRegistry, family: string, technicalEur: DecimalLike, pointsRestored: DecimalLike): Decimal {
  const normal = reg.param<Record<string, number>>('industry.wear.condition_loss_normal')[lossKey(family)]!;
  return roundCent(D(technicalEur).times(machineSpec(reg, family).maintenance_fraction).times(pointsRestored).div(normal));
}

// ------------------------------------------------------------------------------------------------ maturazione del frutto
export type TableMaturity = 'green' | 'turning' | 'black';
export type OilMaturity = 'early' | 'optimal' | 'late';
/**
 * Maturazione alla raccolta dalla posizione nell'annata rispetto a `agriculture.phenology.mature_h` [inizio, fine]:
 * prima → verde/precoce, dentro → invaiata/ottimale, dopo → nera/tardiva (DEC-046, interpretazione).
 */
export function harvestMaturityThresholds(reg: BalanceRegistry, cultivar: string) {
  if (!reg.document.agriculture.harvest_maturity) {
    const thresholds = reg.param<[number, number]>("agriculture.phenology.mature_h");
    return { table: thresholds, oil: thresholds };
  }
  const shares = reg.param<{ table: [number, number, number]; oil: [number, number, number] }>("agriculture.harvest_maturity");
  const windows = cultivarHarvestWindows(reg, cultivar);
  const [ta, tb] = windows.table ?? windows.oil;
  const [oa, ob] = windows.oil;
  return {
    table: [ta + (tb - ta) * shares.table[0], ta + (tb - ta) * (shares.table[0] + shares.table[1])] as [number, number],
    oil: [oa + (ob - oa) * shares.oil[0], oa + (ob - oa) * (shares.oil[0] + shares.oil[1])] as [number, number]
  };
}

export function harvestMaturity(reg: BalanceRegistry, seasonHour: number, cultivar?: string): { table: TableMaturity; oil: OilMaturity } {
  if (!cultivar || !reg.document.agriculture.harvest_maturity) {
    const [a, b] = reg.param<[number, number]>("agriculture.phenology.mature_h");
    return seasonHour < a ? { table: "green", oil: "early" } : seasonHour <= b ? { table: "turning", oil: "optimal" } : { table: "black", oil: "late" };
  }
  const thresholds = harvestMaturityThresholds(reg, cultivar);
  return {
    table: seasonHour < thresholds.table[0] ? "green" : seasonHour < thresholds.table[1] ? "turning" : "black",
    oil: seasonHour < thresholds.oil[0] ? "early" : seasonHour < thresholds.oil[1] ? "optimal" : "late"
  };
}

// ------------------------------------------------------------------------------------------------ crivellatura e molitura
/** Gruppo di calibro della vasca dalla categoria del lotto fresco (M03 classifica alla raccolta). */
export function calibreGroup(category: string): 'large' | 'medium' | 'small' | null {
  return category === 'table_large' ? 'large' : category === 'table_medium' ? 'medium' : category === 'table_small' ? 'small' : null;
}
export const levelCostPerInput = (reg: BalanceRegistry, family: 'FR' | 'CR', level: number): number => machineSpec(reg, family).process_eur_per_input![level - 1]!;
/** Crivellatura: costo CR sul kg realmente crivellato + lavaggio/selezione (pertinente alla mensa). */
export function crCost(reg: BalanceRegistry, level: number, kg: DecimalLike) {
  const cr = roundCent(D(kg).times(levelCostPerInput(reg, 'CR', level)));
  const wash = roundCent(D(kg).times(reg.param<number>('mensa.wash_selection_eur_kg')));
  return { crEur: cr, washEur: wash, totalEur: cr.plus(wash) };
}
/** Resa massica in olio: `oil_mass_fraction`·estrazione della maturazione, nei limiti `oil_extraction_bounds`; litri con densità. */
export function oilYield(reg: BalanceRegistry, cultivar: string, maturity: OilMaturity, kg: DecimalLike) {
  const f = reg.param<number>(`cultivars.${cultivar}.oil_mass_fraction`) * reg.param<Record<string, { extraction: number }>>('oil.maturity')[maturity]!.extraction;
  const [lo, hi] = reg.param<[number, number]>('agriculture.biology.oil_extraction_bounds');
  const frac = Math.min(hi, Math.max(lo, f));
  const oilKg = D(kg).times(frac);
  return { massFraction: frac, oilKg, liters: oilKg.div(reg.param<number>('oil.density_kg_L')), residueKg: D(kg).minus(oilKg) };
}
/** Molitura: costo FR per kg di input dal livello; filtro integrato opzionale per litro. */
export function frCost(reg: BalanceRegistry, level: number, kg: DecimalLike, liters: DecimalLike, filter: boolean) {
  const fr = roundCent(D(kg).times(levelCostPerInput(reg, 'FR', level)));
  const f = filter ? roundCent(D(liters).times(reg.param<number>('industry.filter_eur_L'))) : D(0);
  return { frEur: fr, filterEur: f, totalEur: fr.plus(f) };
}

// ------------------------------------------------------------------------------------------------ campagna mensa
export const TABLE_METHODS = ['DO', 'SV', 'GR', 'CA', 'SS'] as const;
export type TableMethod = (typeof TABLE_METHODS)[number];
interface MethodCfg { duration_real_h: number; yield: number; process_eur_kg: number; discount_from_month: number; expiry_month: number; retention_ordinary: number; retention_climate: number }
export const methodCfg = (reg: BalanceRegistry, m: string): MethodCfg => reg.param<Record<string, MethodCfg>>('mensa.methods')[m]!;
/** Compatibilità cultivar/metodo/maturazione dal registro (Hojiblanca mensa solo T: tecnologia del lotto). */
export function campaignBlock(reg: BalanceRegistry, i: { method: string; cultivar: string; maturity: TableMaturity; tech?: string }): string | null {
  if (!(TABLE_METHODS as readonly string[]).includes(i.method)) return 'Metodo inesistente';
  const comp = reg.param<Record<string, string[]>>('mensa.compatibility')[i.cultivar];
  if (!comp) return `${i.cultivar} non è una cultivar da mensa`;
  if (!comp.includes(i.method)) return `${i.cultivar}: metodo ${i.method} non ammesso (${comp.join(', ')})`;
  if (!reg.param<Record<string, string[]>>('mensa.method_maturity')[i.method]!.includes(i.maturity)) return `Metodo ${i.method} non ammesso per olive ${i.maturity === 'green' ? 'verdi' : i.maturity === 'turning' ? 'invaiate' : 'nere'}`;
  if (i.cultivar === 'Hojiblanca' && i.tech && i.tech !== 'T') return 'Hojiblanca da mensa solo da impianto tradizionale';
  return null;
}
/** Campagna: resa sull'input selezionato, costo una volta sul kg effettivo, durata in ore reali del metodo (non ricompressa). */
export function compatibleTableMethods(reg: BalanceRegistry, cultivar: string, maturity: TableMaturity, tech?: string): TableMethod[] {
  return TABLE_METHODS.filter(method => campaignBlock(reg, { method, cultivar, maturity, ...(tech !== undefined ? { tech } : {}) }) === null);
}

export function campaignQuote(reg: BalanceRegistry, method: string, kg: DecimalLike, tanks: readonly DecimalLike[] = [kg]) {
  const c = methodCfg(reg, method);
  // Round once per physical tank, never per technical lot. Floor avoids creating product.
  const outputKg=tanks.reduce<Decimal>((sum,input)=>sum.plus(D(input).times(c.yield).floor()),D(0));
  return { method, kg: D(kg), outputKg, wasteKg: D(kg).minus(outputKg), costEur: roundCent(D(kg).times(c.process_eur_kg)), durationH: c.duration_real_h, expiryMonth: c.expiry_month };
}
/** Q mensa conservata: `Q_snapshot·retention^(elapsed/season)` con la modalità effettiva (ordinaria: nessuna dotazione clima). */
export function tableQualityNow(reg: BalanceRegistry, method: string, qSnapshot: number, elapsedRealH: number, climate = false): number {
  const c = methodCfg(reg, method);
  return qSnapshot * Math.pow(climate ? c.retention_climate : c.retention_ordinary, Math.max(0, elapsedRealH) / reg.param<number>('clock.season_real_h'));
}

// ------------------------------------------------------------------------------------------------ trasformazioni secondarie
export interface SecondaryStep { family: string; level: number; inKg: Decimal; outKg: Decimal; wasteKg: Decimal; processEur: Decimal; ingredientKg: Decimal; ingredientEur: Decimal; oilL: Decimal; workH: Decimal; realH: Decimal }
/** Percorso ricetta dal registro (`mensa.recipe_paths`); ripiene solo per `stuffed_cultivars`. */
export function recipePath(reg: BalanceRegistry, method: string, product: string, cultivar: string): { steps: string[] } | { blocked: string } {
  const p = reg.param<Record<string, Record<string, string[]>>>('mensa.recipe_paths')[method]?.[product];
  if (!p) return { blocked: `Prodotto ${product} non previsto per il metodo ${method}` };
  if (product === 'ripiene' && !reg.param<string[]>('mensa.stuffed_cultivars').includes(cultivar)) return { blocked: `Ripiene solo per ${reg.param<string[]>('mensa.stuffed_cultivars').join(', ')}` };
  return { steps: p };
}
/**
 * Catena secondaria (Master §7): DN resa 0,82 (noccioli scarto), SC/AF rese, RI +ingrediente, CO olio per kg sgocciolato
 * senza aumentare la massa dichiarata, PT polpa + olio convertito con densità. Costi di processo per famiglia e livello;
 * tempi dalla portata della macchina (turno ordinario).
 */
export function secondaryChain(reg: BalanceRegistry, clock: ClockModel, steps: Array<{ family: string; level: number }>, inKg: DecimalLike) {
  const S = reg.param<Record<string, { yield?: number; ingredient_kg_per_kg?: number; ingredient_eur_kg?: number; oil_L_kg?: number; pulp_kg_kg?: number }>>('mensa.secondary');
  const dens = reg.param<number>('oil.density_kg_L');
  let kg = D(inKg); const out: SecondaryStep[] = [];
  for (const s of steps) {
    const c = S[s.family]!;
    let outKg: Decimal; let ing = D(0); let ingEur = D(0); let oilL = D(0);
    if (s.family === 'PT') { oilL = kg.times(c.oil_L_kg!); outKg = kg.times(c.pulp_kg_kg!).plus(oilL.times(dens)); }
    else if (s.family === 'CO') { oilL = kg.times(c.oil_L_kg!); outKg = kg.times(c.yield!); }
    else if (s.family === 'RI') { ing = kg.times(c.ingredient_kg_per_kg!); ingEur = roundCent(ing.times(c.ingredient_eur_kg!)); outKg = kg.times(c.yield!); }
    else outKg = kg.times(c.yield!);
    const waste = s.family === 'PT' ? kg.times(1 - c.pulp_kg_kg!) : s.family === 'RI' || s.family === 'CO' ? D(0) : kg.minus(outKg);
    const rate = D(machineNominal(reg, s.family, s.level));
    const workH = kg.div(rate);
    const realH = workH.times(HOURS_PER_DAY).div(clock.compression.times(industrialShiftHPerDay(reg, s.family, s.level)));
    out.push({ family: s.family, level: s.level, inKg: kg, outKg, wasteKg: waste, processEur: roundCent(kg.times(secondaryProcessEur(reg, s.family, s.level))), ingredientKg: ing, ingredientEur: ingEur, oilL, workH, realH });
    kg = outKg;
  }
  // Only final output is stored. Fractional kg are technical loss, not rounded at each intermediate step.
  if(out.length){const final=out[out.length-1]!;const rounded=kg.floor();final.wasteKg=final.wasteKg.plus(kg.minus(rounded));final.outKg=rounded;kg=rounded;}
  return { steps: out, outKg: kg, processEur: out.reduce((a, s) => a.plus(s.processEur), D(0)), ingredientEur: out.reduce((a, s) => a.plus(s.ingredientEur), D(0)),
    oilL: out.reduce((a, s) => a.plus(s.oilL), D(0)), wasteKg: out.reduce((a, s) => a.plus(s.wasteKg), D(0)), realH: out.reduce((a, s) => a.plus(s.realH), D(0)) };
}

// ------------------------------------------------------------------------------------------------ sterilizzazione (Californiana)
/** ST discreto: batch completi da `nominal` kg ciascuno, `st_batch_work_h` ore operative per batch, una sola volta per requisito. */
export function stQuote(reg: BalanceRegistry, clock: ClockModel, level: number, kg: DecimalLike) {
  const cap = D(machineNominal(reg, 'ST', level));
  const batches = D(kg).div(cap).ceil();
  const workH = batches.times(reg.param<number>('industry.st_batch_work_h'));
  const realH = workH.times(HOURS_PER_DAY).div(clock.compression.times(industrialShiftHPerDay(reg, 'ST', level)));
  return { batches: batches.toNumber(), batchKg: cap.toNumber(), workH, realH, costEur: roundCent(D(kg).times(secondaryProcessEur(reg, 'ST', level))) };
}

// ------------------------------------------------------------------------------------------------ costruzione (3.5.22.4, senza SAL)
/**
 * Nuova costruzione personalizzata (Master §6, 3.5.22.4): valore = complesso completo ai livelli scelti; durata = massimo
 * dei `*_new_h` dei tre edifici (cantieri paralleli). Nessun SAL: il servizio prenota il 100% all'avvio e paga al completamento.
 */
export function constructionQuote(reg: BalanceRegistry, l: Levels) {
  const v = complexValue(reg, l);
  const h = Math.max(...(['production', 'warehouse', 'office'] as const).map((k) => reg.param<number[]>(`property.${k}_new_h`)[l[k] - 1]!));
  // 3.5.22.4: nessun SAL — 100% prenotato all'avvio, pagamento integrale al completamento (stesso totale, cambia solo il flusso).
  return { totalEur: v.totalEur, landEur: v.landEur, depreciableEur: v.depreciableEur, durationH: h };
}
