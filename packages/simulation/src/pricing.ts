import { cultivars, land, nurseryPrices, plantingSystems } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, roundCent, type Decimal } from './money';

type FertilityCode = (typeof land.fertility)[number]['code'];
type WaterCode = (typeof land.water)[number]['code'];
type SlopeCode = (typeof land.slope)[number]['code'];

export interface LandQuoteInput {
  hectares: number;
  fertility: FertilityCode;
  water: WaterCode;
  slope: SlopeCode;
}

export interface LandQuote {
  hectares: number;
  basePricePerHa: Decimal;
  multipliers: { fertility: Decimal; water: Decimal; slope: Decimal };
  landValue: Decimal;
  acquisitionFee: Decimal;
  total: Decimal;
}

function pick<T extends { code: string; multiplier: string }>(list: readonly T[], code: string, what: string): Decimal {
  const row = list.find((r) => r.code === code);
  if (!row) throw new DomainError('VALIDATION_ERROR', `${what} non valida: ${code}`);
  return D(row.multiplier);
}

/**
 * B §5: land_value = hectares × base_price × fertility × water × slope;
 * oneri di acquisizione 2% sul valore acquistato. Prezzo identico per tutti i giocatori.
 */
export function quoteEmptyLand(input: LandQuoteInput): LandQuote {
  if (!Number.isInteger(input.hectares) || input.hectares < land.minHectares || input.hectares > land.maxHectares) {
    throw new DomainError('VALIDATION_ERROR', `Superficie ammessa ${land.minHectares}–${land.maxHectares} ha`);
  }
  const fertility = pick(land.fertility, input.fertility, 'Fertilità');
  const water = pick(land.water, input.water, 'Accesso acqua');
  const slope = pick(land.slope, input.slope, 'Pendenza');
  const base = D(land.basePricePerHa);
  const landValue = roundCent(base.times(input.hectares).times(fertility).times(water).times(slope));
  const acquisitionFee = roundCent(landValue.times(land.acquisitionFeeRate));
  return {
    hectares: input.hectares,
    basePricePerHa: base,
    multipliers: { fertility, water, slope },
    landValue,
    acquisitionFee,
    total: landValue.plus(acquisitionFee),
  };
}

export interface NurseryQuoteInput {
  hectares: number;
  cultivarCode: string;
  systemCode: string;
  age: number;
}

export interface NurseryQuote {
  trees: number;
  pricePerTree: Decimal;
  treesCost: Decimal;
  setupCost: Decimal;
  total: Decimal;
}

/**
 * B §6: numero piante = ha × densità (arrotondamento esplicito a intero, I: per difetto),
 * prezzo = prezzo età × moltiplicatore cultivar; costo d'impianto separato, mai sommato due volte.
 */
export function quoteNursery(input: NurseryQuoteInput): NurseryQuote {
  const cultivar = cultivars.find((c) => c.code === input.cultivarCode);
  if (!cultivar) throw new DomainError('VALIDATION_ERROR', `Cultivar sconosciuta: ${input.cultivarCode}`);
  const system = plantingSystems.find((s) => s.code === input.systemCode);
  if (!system) throw new DomainError('VALIDATION_ERROR', `Sistema d'impianto sconosciuto: ${input.systemCode}`);
  if (!(cultivar.allowedSystems as readonly string[]).includes(system.code)) {
    throw new DomainError('VALIDATION_ERROR', `${cultivar.name} non compatibile con impianto ${system.name}`);
  }
  const agePrice = nurseryPrices.find((p) => p.age === input.age);
  if (!agePrice) throw new DomainError('VALIDATION_ERROR', 'Età vivaio ammessa da 1 a 10 anni');
  if (!(input.hectares > 0)) throw new DomainError('VALIDATION_ERROR', 'Superficie non valida');

  const trees = D(input.hectares).times(system.treesPerHa).floor().toNumber();
  const pricePerTree = D(agePrice.pricePerTree).times(cultivar.nurseryMultiplier);
  const treesCost = roundCent(pricePerTree.times(trees));
  const setupCost = roundCent(D(system.setupCostHa).times(input.hectares));
  return { trees, pricePerTree, treesCost, setupCost, total: treesCost.plus(setupCost) };
}

// ---------------------------------------------------------------------------------------------
// Uliveti radicati da catalogo (§6)
// ---------------------------------------------------------------------------------------------
import { cultivarRules, rootedOrchards, rootedTraditionalTreePrices } from '@olive/balance';
import { ageFactor } from './agriculture';

/** Prezzo base per pianta tradizionale con interpolazione lineare tra le età del catalogo (I §6). */
export function rootedTraditionalPricePerTree(age: number): Decimal {
  const pts = rootedTraditionalTreePrices;
  if (age <= pts[0]!.age) return D(pts[0]!.price);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (age <= b.age) return D(a.price).plus(D(b.price).minus(a.price).times(age - a.age).div(b.age - a.age));
  }
  return D(pts[pts.length - 1]!.price);
}

export interface RootedOrchardQuote {
  trees: number;
  land: LandQuote;
  pricePerTree: Decimal;
  treesValue: Decimal;
  /** Oneri 2% sul valore complessivo acquistato (terreno + piante). */
  acquisitionFee: Decimal;
  total: Decimal;
}

/**
 * Terreno con ulivi radicati (età 10–80): valore terreno + valore piante esistenti (§6).
 * Tradizionale: prezzo per pianta × cultivar. Intensivo/superintensivo (I §6):
 * valore/ha = 150 × prezzo tradizionale età × moltiplicatore densità × max(0,10; fattore età) × cultivar;
 * prezzo unitario = valore/ha ÷ densità. Mai il valore tradizionale × 1.600 piante.
 */
export function quoteRootedOrchard(input: LandQuoteInput & { cultivarCode: string; systemCode: string; age: number }): RootedOrchardQuote {
  if (!(rootedOrchards.ages as readonly number[]).includes(input.age)) {
    throw new DomainError('VALIDATION_ERROR', `Età ammesse a catalogo: ${rootedOrchards.ages.join(', ')} anni`);
  }
  const cultivar = cultivars.find((c) => c.code === input.cultivarCode);
  if (!cultivar) throw new DomainError('VALIDATION_ERROR', `Cultivar sconosciuta: ${input.cultivarCode}`);
  const system = plantingSystems.find((s) => s.code === input.systemCode);
  if (!system) throw new DomainError('VALIDATION_ERROR', `Sistema d'impianto sconosciuto: ${input.systemCode}`);
  if (!(cultivar.allowedSystems as readonly string[]).includes(system.code)) {
    throw new DomainError('VALIDATION_ERROR', `${cultivar.name} non compatibile con impianto ${system.name}`);
  }
  // v3.5.3 §8 R: il mercato NPC vende solo terreno nudo e uliveto tradizionale; intensivi e superintensivi li realizza il giocatore.
  if (!(cultivarRules.npcOrchardSystems as readonly string[]).includes(system.code)) {
    throw new DomainError('VALIDATION_ERROR', 'Il mercato vende solo uliveti tradizionali: intensivi e superintensivi si realizzano dal vivaio');
  }
  const landQ = quoteEmptyLand(input);
  const trees = D(input.hectares).times(system.treesPerHa).floor().toNumber();
  const trad = rootedTraditionalPricePerTree(input.age);
  let pricePerTree: Decimal;
  if (system.code === 'traditional') {
    // v3.5.3 §8.1 B: listino complessivo €/ha uguale per tutte le cultivar (adulto sano 30.000 €/ha a condizioni standard).
    pricePerTree = trad;
  } else {
    const f = Math.max(Number(rootedOrchards.minAgeFactor), ageFactor(system.code as 'intensive' | 'superintensive', input.age));
    const perHa = D(150).times(trad).times(system.yieldMultiplier).times(f.toFixed(6)).times(cultivar.nurseryMultiplier);
    pricePerTree = perHa.div(system.treesPerHa);
  }
  const treesValue = roundCent(pricePerTree.times(trees));
  const acquisitionFee = roundCent(landQ.landValue.plus(treesValue).times(land.acquisitionFeeRate));
  return { trees, land: landQ, pricePerTree, treesValue, acquisitionFee, total: landQ.landValue.plus(treesValue).plus(acquisitionFee) };
}
