import {
  OIL_ORIGINS, administration, cultivarOilOrigin, cultivarTraits, cultivars, farmOperations, farmerNetwork, freshMarket, harvestCrew, harvestMethods,
  machineInstallation, machineSpec, manualWork, networkLevels, npcDemand, officialMarket, officialPriceParams, officialOliveCategories, plantingSystems,
  processes, regions, rootedTraditionalTreePrices, starterKit, structuralCosts, tableCommerce, tableTreatments, volumeDiscountPoints, worldRules,
} from '@olive/balance';
import { calibreMassShares } from './agriculture';
import { quoteFacility, requiredAreaM2 } from './industry';
import { lognormalMeanOne, uniform, uniformBetween } from './rng';

/**
 * Gate economico v3.5.2 §10.4 — backtest aggregato multi-impresa e multi-annata.
 *
 * Mondo di N imprese (default 1.000) per 20 annate con mercato endogeno: prezzo del fresco dalla previsione di
 * offerta (NPC aggregati + raccolto dei giocatori, elasticità 0,65 e clamp 0,45–2,50, come `market.ts`), pool di
 * acquisto del sistema, rete di agricoltori NPC finita con rose personali, domanda finale finita per prodotto
 * (mensa a sei famiglie, olio sfuso e confezionato), credito commerciale (anticipo/saldo all'annata successiva),
 * fido, imposte con riporto perdite, amministrazione progressiva e costi strutturali del catalogo.
 * Le «sonde» sono imprese di peso nullo (non muovono il mercato) che coprono ogni cella strategia × cultivar ×
 * dimensione ai prezzi d'equilibrio del mondo.
 *
 * Il blocco A legge il catalogo attivo (2.19.0 = v3.5.1 + decisioni del proprietario); il blocco C contiene i
 * parametri v3.5.2 **proposti**, non ancora attivi nel catalogo: questo file serve a decidere se attivarli.
 * Ogni ipotesi non presente né nel catalogo né nella specifica è in `ASSUMPTIONS` con tag B/I.
 */

// ------------------------------------------------------------------ parametri v3.5.2 (proposta, non attiva)
export const V352 = {
  /** §6.5 — fresco per cultivar e destinazione (€/kg, null = nessun mercato mensa ordinario), EVO mono sfuso €/L. */
  cultivar: {
    nocellara: { table: 2.25, oil: 1.30, evo: 10.50 },
    bella_cerignola: { table: 2.40, oil: 0.65, evo: 7.00 },
    manzanilla: { table: 1.65, oil: 0.90, evo: 7.50 },
    kalamon: { table: 1.90, oil: 1.10, evo: 8.50 },
    biancolilla: { table: null, oil: 1.15, evo: 8.75 },
    coratina: { table: null, oil: 1.50, evo: 9.00 },
    arbequina: { table: null, oil: 0.95, evo: 6.80 },
    chemlali: { table: null, oil: 0.85, evo: 6.00 },
    lecciana: { table: null, oil: 1.10, evo: 8.00 },
  } as Record<string, { table: number | null; oil: number; evo: number }>,
  /** §6.5 — esponenti comune/specifico (I da testare) e curva qualità a nodi (interpolazione lineare). */
  elasticity: { table: [0.30, 0.35], oil: [0.45, 0.20] } as Record<'table' | 'oil', [number, number]>,
  qualityCurve: [[40, 0.35], [50, 0.50], [60, 0.70], [70, 0.85], [80, 0.95], [85, 1.00], [90, 1.05], [95, 1.10], [100, 1.10]] as Array<[number, number]>,
  /** §4.4 — servizi €/ha, materiali €/kg, acqua €/m³. */
  agro: { pruningOrdinary: 700, fertService: 120, fertOwn: 65, treatService: 110, mulch: 160, waterM3: 0.25, mineralKg: 1.20, treatMaterialHa: 50 },
  /** §5.2 — giornate, produttività per carico (kg/albero → kg/op./giornata), squadre, macchine €/ha. */
  harvest: {
    loads: [[18.333, 180, 640], [25.667, 200, 710], [36.667, 225, 800], [46.667, 250, 890], [56.667, 270, 960]] as Array<[number, number, number]>,
    manualDay: 90, operatorDay: 100, helperDay: 90, toolRentDay: 25, realHoursPerDay: 0.5,
    congestionManual: 0.22, congestionAssisted: 0.30,
    shaker: { perHa: 750, haPerDay: 2 }, straddle: { perHa: 850, haPerDay: 6 },
    damageMultiplier: { manual: 1, assisted: 1.30, mechanical: 1.75, straddle: 2 } as Record<string, number>,
  },
  /** §8.2, §10.1 — costi industriali €/kg in ingresso (€/L il filtro). */
  industry: { crivellatura: 0.05, washing: 0.06, do: 0.24, sv: 0.32, crushing: 0.10, pitting: 0.18, seasoning: 0.18, pate: 0.28,
    oilWash: 0.05, milling: 0.17, filterL: 0.06, benchHour: 28, bottlingUnit: 0.12, pasteurUnit: 0.05, cartonPer: 0.20 },
  /** §10.2 — coefficienti cultivar sui prodotti mensa. */
  tableCultivarCoef: { nocellara: 1.00, bella_cerignola: 1.10, kalamon: 0.95, manzanilla: 0.80 } as Record<string, number>,
  /** §10.2 — EVO monovarietale confezionato Standard €/L (riferimento ereditato, B). */
  bottledMonoStandard: 15,
  /** §9.4 / §10.2 — domanda finale per 1.000 attivi. */
  demand: { oilLitres: 6_500_000 },
  /** §6.6 — fido rotativo. */
  fido: { m: 0.30, i: 0.20, r4: 0.15, e: 0.10, equityCap: 0.60,
    ratings: { AAA: [1, 0.04], AA: [0.95, 0.05], A: [0.90, 0.06], BBB: [0.80, 0.07], BB: [0.60, 0.09], B: [0.35, 0.12], CCC: [0, 0.12] } as Record<string, [number, number]> },
  /** §5.2 — decadimento del fresco per ora reale. */
  decayK: 0.030,
} as const;

/** Ipotesi del modello che non vengono dal catalogo né dalla specifica (dichiarate nel report). */
export const ASSUMPTIONS: Array<[string, string]> = [
  ['B', 'Piano colturale ordinario per annata: potatura ordinaria ogni due annate, 3 concimazioni (142 kg/ha di minerale), 3 trattamenti, 2 trinciature, 500 m³/ha di acqua. v3.5.2 ≈ €2.150/ha, v3.5.1 ≈ €1.480/ha. Cura scarsa = 50% del piano (resa ×0,85, −8 punti di qualità, rischio malattia 30%); intensa = 140% (resa ×1,06, rischio 8%); ordinaria rischio 15%.'],
  ['B', 'Annata: fattore meteo regionale lognormale σ 0,15; alternanza aziendale ±15% con probabilità di inversione 0,7; malattia: perdita 10–40% della resa e 5–20 punti su entrambi gli assi.'],
  ['B', 'Attesa media fra raccolta (o consegna) e lavorazione/vendita: 6 h con 2 accessi al giorno (3 h con 4, 12 h con 1, 1 h con programmazione Premium). Decadimento §5.2 su entrambi gli assi con il moltiplicatore del metodo.'],
  ['B', 'Agricoltori NPC: superficie media dalle fasce §6.2 (≈5,2 ha), resa 7 t/ha × (0,7–1,1), raccolta manuale fino a 3 ha, scuotitore oltre; trasporto alla consegna 2 h. Numero per 1.000 attivi variabile (catalogo: 24 per regione e per mondo).'],
  ['I', 'Il pianificatore convoca categorie intere nei limiti di rosa (4 + 3 per livello di rete), capacità e cassa prevista: punto minimo ≥ −80% del fido + 5% dei costi. Gli shock dell\'annata (prezzi, invenduto) possono poi portare a saldi scaduti.'],
  ['B', 'Incassi entro l\'annata: fresco 100%, olio sfuso 60%, confezionato 50%, mensa trasformata 30% (il resto all\'annata successiva). Saldo NPC all\'annata successiva (mercoledì/giovedì §6.3). Interessi sul fido: punto minimo × tasso × 0,5 annata.'],
  ['B', 'Fattore di mercato su olio e mensa trasformata: (domanda/offerta)^0,65 limitato a 0,85–1,15 (catalogo, marketFactorRange).'],
  ['B', 'Invenduto: resta a magazzino al costo e torna sul mercato l\'annata dopo; dopo due annate è svalutato a zero.'],
  ['I', 'Mix di prodotto dei trasformatori proporzionale alla domanda §9.4; si prezza la fascia qualità del proprio lotto (limite superiore: le commesse pagano la qualità minima richiesta).'],
  ['I', 'Fusto rosso: 150 kg di fresco per ciclo; rotazioni per annata DO 1,5 (21 h), SV 1 (49 h). Fabbricato alimentare ammortizzato in 30 annate, fusti in 10.'],
  ['B', 'Olio confezionato v3.5.2: 15 €/L × EVO mono cultivar / 9,00. Bottiglia 750 ml Standard €1,00. Quote della domanda olio: confezionato 40%, sfuso 60%.'],
  ['I', 'Brand: vasetti 500 g al dettaglio con confezionamento contoterzi, marketing aggiuntivo 8% dei ricavi più €20.000 per annata.'],
  ['I', 'Crescita: +1 livello di rete ogni 3 annate se la cassa supera tre volte il costo del livello; macchine e contenitori aggiunti quando la capacità non basta. Nessun acquisto di terreni.'],
  ['I', 'Patrimonio iniziale E0 = €250.000 + dotazione in natura (terreno €8.250/ha, 150 piante/ha a €175, magazzino 200 m² a €300) ≈ €654.000 per la taglia S. Le taglie M e L moltiplicano ettari, capitale, dotazione e rosa (×4 e ×15).'],
  ['I', 'Nessun mercato del fresco crivellato fra giocatori (§13 vieta il fresco sul secondario): il «crivellatore» puro non è una strategia autonoma simulabile, solo un servizio contoterzi.'],
];

// ------------------------------------------------------------------ scenari
export type Block = 'v351' | 'v352';
export interface Econ {
  code: string; label: string;
  costMult: number;
  agro: Block; harvest: Block; freshPrices: Block; qualityCurve: boolean; oilPrices: Block; industry: Block;
  fido: Block | 'off';
  marketScale: number;
  /** Moltiplicatore della sola domanda finale (mensa trasformata e olio); null = come marketScale. */
  demandScale: number | null;
  oilDemandPer1000L: number;
  npcFarmersPer1000: number;
  waitH: number;
  doHours: number; svHours: number;
  yieldShock: number; demandShock: number; priceShock: number;
  /** Quota del riferimento acquistata dal pool di sistema (catalogo 0,15). */ poolShare: number;
  /** Molitura contoterzi per il fresco invenduto degli agricoltori (non presente nel catalogo). */ farmerMilling: boolean; oilYieldOverride: number | null; diseaseMult: number; crewPerHa: number | null; delayedReceipts: boolean;
}
const REPO_OIL_DEMAND = Object.values(npcDemand.per1000.oil as Record<string, number>).reduce((a, b) => a + b, 0) / 10; // senza MARKET_SCALE
export function scenario(code: string, label: string, over: Partial<Econ> = {}): Econ {
  return {
    code, label, costMult: 1, agro: 'v351', harvest: 'v351', freshPrices: 'v351', qualityCurve: false, oilPrices: 'v351', industry: 'v351', fido: 'v351',
    marketScale: 10, demandScale: null, oilDemandPer1000L: REPO_OIL_DEMAND, npcFarmersPer1000: 1000, waitH: 6, doHours: 21, svHours: 49,
    yieldShock: 1, demandShock: 1, priceShock: 1, poolShare: Number(officialMarket.buyBudgetShare), farmerMilling: false, oilYieldOverride: null, diseaseMult: 1, crewPerHa: null, delayedReceipts: false, ...over,
  };
}
const C352: Partial<Econ> = { agro: 'v352', harvest: 'v352', freshPrices: 'v352', qualityCurve: true, oilPrices: 'v352', industry: 'v352', fido: 'v352', oilDemandPer1000L: V352.demand.oilLitres };
export const SCENARIOS = {
  A: scenario('A', 'A — catalogo attivo 2.19.0 (v3.5.1 + decisioni del proprietario)'),
  B: scenario('B', 'B — A con costi +50%', { costMult: 1.5 }),
  C: scenario('C', 'C — listino v3.5.2 completo', C352),
  D: scenario('D', 'D — C con costi +20%', { ...C352, costMult: 1.2 }),
};
export const ISOLATIONS = [
  scenario('A+harvest', 'A + sola raccolta v3.5.2 (giornate, squadre, €/ha)', { harvest: 'v352' }),
  scenario('A+agro', 'A + soli costi colturali v3.5.2', { agro: 'v352' }),
  scenario('A+quality', 'A + sola curva qualità sul fresco', { qualityCurve: true }),
  scenario('A+cultivar', 'A + soli prezzi per cultivar (fresco e olio)', { freshPrices: 'v352', oilPrices: 'v352' }),
  scenario('A+industry', 'A + soli costi industriali v3.5.2', { industry: 'v352' }),
  scenario('A+fido', 'A + solo fido v3.5.2', { fido: 'v352' }),
  scenario('C-fido', 'C senza fido', { ...C352, fido: 'off' }),
  scenario('C-scale1', 'C con riferimenti e domanda letterali della specifica (MARKET_SCALE 1)', { ...C352, marketScale: 1 }),
  scenario('C-npcRepo', 'C con la rete NPC del catalogo (24 agricoltori per regione e per mondo)', { ...C352, npcFarmersPer1000: 144 }),
];
export const STRESSES = [
  scenario('S-crop-40', 'C, raccolto −40% (scarica generalizzata)', { ...C352, yieldShock: 0.6 }),
  scenario('S-crop+30', 'C, raccolto +30%', { ...C352, yieldShock: 1.3 }),
  scenario('S-price-30', 'C, tutti i prezzi di vendita e del fresco −30%', { ...C352, priceShock: 0.7 }),
  scenario('S-price+30', 'C, tutti i prezzi +30%', { ...C352, priceShock: 1.3 }),
  scenario('S-demand-30', 'C, domanda finale −30%', { ...C352, demandShock: 0.7 }),
  scenario('S-oil12', 'C, resa olio 12%', { ...C352, oilYieldOverride: 0.12 }),
  scenario('S-oil25', 'C, resa olio 25%', { ...C352, oilYieldOverride: 0.25 }),
  scenario('S-disease', 'C, pressione malattie ×2', { ...C352, diseaseMult: 2 }),
  scenario('S-congestion', 'C, squadre manuali a 3 addetti/ha (congestione)', { ...C352, crewPerHa: 3 }),
  scenario('S-slow', 'C, maturazioni lunghe DO 28 h / SV 56 h', { ...C352, doHours: 28, svHours: 56 }),
  scenario('S-fast', 'C, maturazioni brevi DO 14 h / SV 42 h', { ...C352, doHours: 14, svHours: 42 }),
  scenario('S-delay', 'C, incassi tutti all\'annata successiva (ritardi)', { ...C352, delayedReceipts: true }),
  scenario('S-access1', 'C, 1 accesso al giorno (attesa 12 h)', { ...C352, waitH: 12 }),
  scenario('S-access4', 'C, 4 accessi al giorno (attesa 3 h)', { ...C352, waitH: 3 }),
  scenario('S-premium', 'C, programmazione Premium (attesa 1 h)', { ...C352, waitH: 1 }),
];

// ------------------------------------------------------------------ imprese
export type Strategy = 'FARM' | 'FARM_MECH' | 'MILL' | 'MILL_BOTTLE' | 'BASES' | 'PACKER' | 'INTEGRATED' | 'BRAND';
export const STRATEGY_NAMES: Record<Strategy, string> = {
  FARM: 'Agricoltore, fresco a mano o agevolata', FARM_MECH: 'Agricoltore meccanizzato (scuotitore/scavallante)', MILL: 'Frantoio, olio sfuso',
  MILL_BOTTLE: 'Frantoio + imbottigliamento', BASES: 'Basi DO/SV a stock', PACKER: 'Confezionatore (compra basi a stock)',
  INTEGRATED: 'Integrato mensa Ho.Re.Ca.', BRAND: 'Integrato mensa retail con marchio',
};
export const TABLE_STRATEGIES: Strategy[] = ['BASES', 'INTEGRATED', 'BRAND'];
export type Size = 'S' | 'M' | 'L';
export const SIZE_MULT: Record<Size, number> = { S: 1, M: 4, L: 15 };
const SIZE_LEVEL: Record<Size, number> = { S: 1, M: 3, L: 5 };
const SYSTEM_OF = (cv: string, mech: boolean) => (mech && cv === 'arbequina' ? 'superintensive' : 'traditional');
const REGION_OF: Record<string, string> = { nocellara: 'sicilia', biancolilla: 'sicilia', coratina: 'puglia', bella_cerignola: 'puglia', manzanilla: 'andalusia', arbequina: 'alentejo', kalamon: 'peloponneso', chemlali: 'tunisia' };

interface Company {
  id: string; strategy: Strategy; cultivar: string; size: Size; weight: number; region: string; system: string;
  ha: number; cash: number; equity0: number; level: number; reliability: number; rating: string; defaults: number; overdueOpen: number;
  machines: Record<string, number>; fixedBook: number; buildingBook: number; treeBook: number; drums: number; silosKg: number;
  receivables: number; payables: number; inventory: Array<{ fam: string; kg: number; cost: number; age: number }>;
  revenueHist: number[]; lossCarry: number[]; alt: number; equity: number; history: YearRow[];
}
export interface YearRow {
  year: number; revenue: number; netIncome: number; equity: number; cash: number; cashTrough: number; fidoLimit: number; fidoPeak: number; interest: number;
  ownKg: number; npcKg: number; processedKg: number; unsoldValue: number; harvestCostPerKg: number; qTable: number; qOil: number; defaulted: boolean; capex: number;
  hoursHarvest: number; lostKg: number; investedCapital: number; nopat: number;
}

const interp = (pts: Array<[number, number]> | number[][], x: number, col = 1) => {
  if (x <= pts[0]![0]!) return pts[0]![col]!;
  for (let i = 1; i < pts.length; i++) if (x <= pts[i]![0]!) {
    const [x0, x1] = [pts[i - 1]![0]!, pts[i]![0]!]; const [y0, y1] = [pts[i - 1]![col]!, pts[i]![col]!];
    return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return pts[pts.length - 1]![col]!;
};
export const qualityFactor = (q: number) => (q < 40 ? 0 : interp(V352.qualityCurve, q));
const finishedQf = (q: number) => Number(tableCommerce.qualityFactors.find(([m]) => q >= m)?.[1] ?? 0);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const wageOf = (region: string) => (regions.find((r) => r.code === region)?.wageIndex ?? 100) / 100;
const machinePrice = (code: string, size: string) => Number(machineSpec(code, size)!.price) * (1 + Number(machineInstallation.classes[machineInstallation.machineClass[code] ?? 'simple'].pct));
const SHARES_CACHE = new Map<string, Record<string, number>>();
function shares(cv: string, wf: number) {
  const k = `${cv}:${wf.toFixed(2)}`;
  if (!SHARES_CACHE.has(k)) SHARES_CACHE.set(k, calibreMassShares(Number(cultivars.find((c) => c.code === cv)!.meanFruitWeightG) * wf, Number(cultivarTraits[cv]!.fruitWeightSigma)));
  return SHARES_CACHE.get(k)!;
}
const DO_CAL = tableTreatments.do.recommendedCalibres as readonly string[];
const SV_CAL = tableTreatments.sv.recommendedCalibres as readonly string[];
const calFactor = (sh: Record<string, number>, codes: readonly string[]) => {
  const t = codes.reduce((s, c) => s + (sh[c] ?? 0), 0);
  return t > 0 ? codes.reduce((s, c) => s + (sh[c] ?? 0) * Number(officialOliveCategories.find((o) => o.code === c)!.transformedFactor), 0) / t : 1;
};
const volDisc = (kg: number) => interp(volumeDiscountPoints as unknown as number[][], kg);

/** Valore della dotazione iniziale per ettaro (terreno pianeggiante medio + 150 piante di 30 anni) e del magazzino. */
const TREE_PRICE = Number(rootedTraditionalTreePrices.find((t) => t.age === starterKit.orchard.age)!.price);
const LAND_HA = 7500 * 1.10;
const WAREHOUSE = starterKit.warehouse.coveredM2 * 300;

function newCompany(id: string, strategy: Strategy, cultivar: string, size: Size, weight: number, region?: string): Company {
  const m = SIZE_MULT[size];
  const ha = starterKit.orchard.hectares * m;
  const cash = Number(worldRules.initialCapital) * m;
  const trees = ha * 150 * TREE_PRICE;
  const equity0 = cash + ha * LAND_HA + trees + WAREHOUSE * m;
  return {
    id, strategy, cultivar, size, weight, region: region ?? REGION_OF[cultivar]!, system: SYSTEM_OF(cultivar, strategy === 'FARM_MECH'),
    ha, cash, equity0, level: SIZE_LEVEL[size], reliability: 65, rating: 'BBB', defaults: 0, overdueOpen: 0,
    machines: {}, fixedBook: 0, buildingBook: WAREHOUSE * m, treeBook: trees, drums: 0, silosKg: 0, receivables: 0, payables: 0, inventory: [],
    revenueHist: [], lossCarry: [], alt: uniform(`${id}:alt0`) < 0.5 ? 1 : -1, equity: equity0, history: [],
  };
}

// ------------------------------------------------------------------ mercato
const FAMS = ['dolcificata', 'schiacciate', 'sivigliana', 'denocciolate', 'condite', 'pate'] as const;
type Fam = (typeof FAMS)[number] | 'oil_bulk' | 'oil_bottled';
const FAM_DEMAND_KG: Record<string, number> = Object.fromEntries(FAMS.map((f) => [f, Object.values((npcDemand.per1000 as Record<string, Record<string, number>>)[f]!).reduce((a, b) => a + b, 0) / 10]));
const DO_MIX = { dolcificata: 1900 / 3100, schiacciate: 1200 / 3100 };
const SV_MIX = { sivigliana: 500 / 3000, denocciolate: 1600 / 3000, condite: 600 / 3000, pate: 300 / 3000 };

interface MarketState {
  freshPrice: Record<string, { table: number; oil: number }>;
  poolShare: { table: number; oil: number };
  sellShare: Record<string, number>; marketFactor: Record<string, number>; oilBulkPrice: Record<string, number>;
  npcShare: { table: number; oil: number };
}

/** Offerte e domande aggregate di un'annata (pesate). */
interface Aggregates {
  harvestByCv: Record<string, { table: number; oil: number }>;
  freshOffered: { table: number; oil: number };
  npcRequest: { table: number; oil: number };
  supply: Record<string, number>;
  basesOffered: Record<string, number>; basesWanted: Record<string, number>;
}

function npcPool(e: Econ, nPer1000: number) {
  const meanHa = farmerNetwork.sizeBands.reduce((s, [a, b, w]) => s + ((a + b) / 2) * w, 0) / farmerNetwork.sizeBands.reduce((s, [, , w]) => s + w, 0);
  const kg = e.npcFarmersPer1000 * (nPer1000 / 1000) * meanHa * 7000 * 0.9 * e.yieldShock;
  return { farmers: e.npcFarmersPer1000 * nPer1000 / 1000, meanKg: meanHa * 7000 * 0.9 * e.yieldShock, table: kg * 0.55, oil: kg * 0.45 };
}

// ------------------------------------------------------------------ annata di un'impresa
interface Plan { harvestKg: number; method: string; hours: number; harvestCost: number; tableKg: number; doKg: number; svKg: number; oilKg: number; qT: number; qO: number; careCost: number; npcTableKg: number; npcOilKg: number; sh: Record<string, number> }

function harvestQuote(e: Econ, c: Company, kg: number, method: string, tableShareWanted: boolean) {
  const wage = wageOf(c.region);
  const sys = plantingSystems.find((s) => s.code === c.system)!;
  const trees = c.ha * sys.treesPerHa;
  const kgTree = kg / Math.max(1, trees);
  const windowH = tableShareWanted ? 38.4 : 72;
  if (e.harvest === 'v351') {
    const hm = harvestMethods.find((m) => m.code === method)!;
    let crew = 1; let cap: number;
    if (method === 'manual') { crew = e.crewPerHa ? Math.round(e.crewPerHa * c.ha) : Math.min(harvestCrew.manual.maxCrew, Math.max(1, Math.ceil(kg / (windowH * 250)))); cap = crew * 250; }
    else if (method === 'assisted') { crew = Math.min(harvestCrew.assisted.maxCrew, Math.max(1, Math.ceil(kg / (windowH * 1050)))); cap = crew * 1050; }
    else cap = hm.capacityKgH;
    const cost = kg * (Number(hm.labor) * wage + Number(hm.materials) + Number(hm.machinery)) * e.costMult
      + (method === 'manual' ? crew * Number(harvestCrew.manual.adminPerWorker) : method === 'assisted' ? crew * Number(harvestCrew.assisted.fixedPerUnit) : 0) * e.costMult;
    return { cost, hours: kg / cap };
  }
  const H = c.ha; const h = V352.harvest;
  if (method === 'mechanical' || method === 'straddle') {
    const m = method === 'mechanical' ? h.shaker : h.straddle;
    const machines = Math.max(1, Math.ceil(H / (m.haPerDay * windowH / h.realHoursPerDay)));
    return { cost: H * m.perHa * e.costMult, hours: Math.ceil(H / (machines * m.haPerDay)) * h.realHoursPerDay };
  }
  let best = { cost: Infinity, hours: Infinity };
  for (let n = Math.max(1, Math.round(H * 0.5)); n <= Math.max(2, Math.round(H * 6)); n += Math.max(1, Math.round(H / 10))) {
    let kgDay: number; let daily: number;
    if (method === 'manual') {
      const N = e.crewPerHa ? Math.round(e.crewPerHa * H) : n;
      kgDay = N * interp(h.loads, kgTree, 1) / (1 + h.congestionManual * Math.max(0, N / H - 1)); daily = N * h.manualDay * wage;
    } else {
      const ops = n; const helpers = Math.ceil(ops / 2); const N = ops + helpers;
      kgDay = ops * interp(h.loads, kgTree, 2) / (1 + h.congestionAssisted * Math.max(0, N / H - 1)); daily = (ops * h.operatorDay + helpers * h.helperDay) * wage + ops * h.toolRentDay;
    }
    const days = Math.ceil(kg / kgDay);
    const q = { cost: days * daily * e.costMult, hours: days * h.realHoursPerDay };
    if (q.hours <= windowH && q.cost < best.cost) best = q;
    if (e.crewPerHa) { if (q.cost < best.cost) best = q; break; }
  }
  if (!Number.isFinite(best.cost)) return harvestQuote({ ...e, crewPerHa: 6 }, c, kg, method, false);
  return best;
}

function careCost(e: Econ, c: Company) {
  if (e.agro === 'v352') {
    const a = V352.agro;
    return c.ha * (a.pruningOrdinary / 2 + 3 * (a.fertService + 142 * a.mineralKg) + 3 * (a.treatService + a.treatMaterialHa) + 2 * a.mulch + 500 * a.waterM3) * e.costMult;
  }
  return c.ha * (350 / 2 + 3 * 250 + 3 * 100 + 2 * 90 + 500 * 0.15) * e.costMult;
}

function planOrchard(e: Econ, c: Company, year: number, seed: string, regionWeather: number): Plan {
  const cv = cultivars.find((x) => x.code === c.cultivar)!;
  const tr = cultivarTraits[c.cultivar]!;
  const sys = plantingSystems.find((s) => s.code === c.system)!;
  const k = `${seed}:${c.id}:${year}`;
  if (uniform(`${k}:altflip`) < 0.7) c.alt = -c.alt;
  const disease = uniform(`${k}:dis`) < 0.15 * e.diseaseMult;
  const dLoss = disease ? uniformBetween(`${k}:dl`, 0.10, 0.40) : 0;
  const dQ = disease ? uniformBetween(`${k}:dq`, 5, 20) : 0;
  const yf = regionWeather * (1 + 0.15 * c.alt) * (1 - dLoss) * e.yieldShock;
  const harvestKg = c.ha * cv.yieldKgHa * Number(sys.yieldMultiplier) * yf;
  const wf = clamp(Math.round(Math.pow(Math.max(0.3, yf), -0.2) * uniformBetween(`${k}:wf`, 0.95, 1.05) * 20) / 20, 0.7, 1.3);
  const sh = shares(c.cultivar, wf);
  const wantsTable = TABLE_STRATEGIES.includes(c.strategy) || ((c.strategy === 'FARM' || c.strategy === 'PACKER') && tr.tableSuitable);
  const candidates = c.strategy === 'FARM_MECH' ? [c.system === 'superintensive' ? 'straddle' : 'mechanical']
    : wantsTable ? ['manual', 'assisted'] : c.strategy === 'FARM' ? ['manual', 'assisted'] : ['assisted', 'mechanical'];
  const tableMarket = e.freshPrices === 'v352' ? V352.cultivar[c.cultivar]!.table : (tr.tableSuitable ? Number(freshMarket.categories[0].basePrice) : null);
  let best: Plan | null = null; let bestNet = -Infinity;
  for (const method of candidates) {
    const hm = harvestMethods.find((m) => m.code === method)!;
    const mult = e.harvest === 'v352' ? V352.harvest.damageMultiplier[method]! : 1;
    const decay = Math.exp(-V352.decayK * mult * e.waitH);
    const qT = clamp(tr.qualityTable + hm.tableQualityDelta - dQ, 0, 100) * decay;
    const qO = clamp(tr.qualityOil - dQ, 0, 100) * decay;
    const hq = harvestQuote(e, c, harvestKg, method, wantsTable);
    const tableShare = Math.min(1, 38.4 / Math.max(0.01, hq.hours));
    const eligible = wantsTable && tr.tableSuitable && qT >= 50 && tableMarket !== null;
    const doKg = eligible ? harvestKg * tableShare * DO_CAL.reduce((s, x) => s + (sh[x] ?? 0), 0) : 0;
    const svKg = eligible ? harvestKg * tableShare * SV_CAL.reduce((s, x) => s + (sh[x] ?? 0), 0) : 0;
    const tableKg = doKg + svKg;
    const oilKg = harvestKg - tableKg;
    // valore indicativo per la scelta del metodo: fresco ai prezzi base con curva qualità
    const qfT = e.qualityCurve ? qualityFactor(qT) : 1; const qfO = e.qualityCurve ? qualityFactor(qO) : 1;
    const oilP = e.freshPrices === 'v352' ? V352.cultivar[c.cultivar]!.oil : Number(freshMarket.categories[1].basePrice);
    const value = tableKg * (tableMarket ?? 0) * qfT * (TABLE_STRATEGIES.includes(c.strategy) ? 1.6 : 1) + oilKg * oilP * qfO;
    const net = value - hq.cost;
    if (net > bestNet) { bestNet = net; best = { harvestKg, method, hours: hq.hours, harvestCost: hq.cost, tableKg, doKg, svKg, oilKg, qT, qO, careCost: careCost(e, c), npcTableKg: 0, npcOilKg: 0, sh }; }
  }
  return best!;
}

/** Fido disponibile (limite) per l'annata. */
function fidoLimit(e: Econ, c: Company) {
  if (e.fido === 'off') return { limit: 0, rate: 0 };
  if (e.fido === 'v351') return { limit: 0.30 * Math.max(0, c.revenueHist[c.revenueHist.length - 1] ?? 0), rate: 0.08 };
  const f = V352.fido; const r = f.ratings[c.rating]!;
  const r4 = c.revenueHist.slice(-4); const R4 = r4.length ? r4.reduce((a, b) => a + b, 0) / r4.length : 0;
  const E = Math.max(0, c.equity);
  const theory = f.m * c.fixedBook + f.i * c.buildingBook + f.r4 * R4 + f.e * E;
  return { limit: Math.min(theory * r[0], f.equityCap * E), rate: r[1] };
}

interface YearCtx { e: Econ; m: MarketState; year: number; seed: string; agg: Aggregates | null; nPer1000: number; npcPoolNow: ReturnType<typeof npcPool> }

/** Capacità (kg/h) e costo per kg/h di una macchina: acquista unità della taglia più conveniente per la capacità mancante. */
function ensureMachine(c: Company, code: string, needKgH: number): number {
  const have = c.machines[code] ?? 0;
  if (needKgH <= have) return 0;
  const avail = (['S', 'M', 'L', 'XL'] as const).filter((sz) => machineSpec(code, sz)).map((sz) => ({ s: sz, cap: machineSpec(code, sz)!.capacity, price: machinePrice(code, sz) }));
  let missing = needKgH - have; let spend = 0;
  while (missing > 0) {
    const fit = avail.find((x) => x.cap >= missing) ?? avail[avail.length - 1]!;
    spend += fit.price; missing -= fit.cap; c.machines[code] = (c.machines[code] ?? 0) + fit.cap;
  }
  return spend;
}

const unitsOf = (kg: number, per: number) => Math.ceil(kg / per);

function runCompanyYear(ctx: YearCtx, c: Company, plan: Plan): { row: YearRow; supply: Record<string, number>; fresh: { table: number; oil: number }; bases: Record<string, number> } {
  const { e, m } = ctx;
  const wage = wageOf(c.region);
  const opex: Record<string, number> = {}; const rev: Record<string, number> = {};
  let capex = 0; let depreciation = c.treeBook / 50 + c.buildingBook / 30;
  const add = (o: Record<string, number>, k: string, v: number) => { o[k] = (o[k] ?? 0) + v; };
  add(opex, 'care', plan.careCost); add(opex, 'harvest', plan.harvestCost);
  const fid = fidoLimit(e, c);
  const supply: Record<string, number> = {}; const bases: Record<string, number> = {};
  const fresh = { table: 0, oil: 0 };
  const cv = c.cultivar;
  const freshP = m.freshPrice[cv] ?? { table: 0, oil: 0 };
  const qfT = (q: number) => (e.qualityCurve ? qualityFactor(q) : 1);
  const transport = Number(officialMarket.transportPerKg);
  const ind = e.industry === 'v352' ? V352.industry : null;
  const cm = e.costMult;
  const oilYield = e.oilYieldOverride ?? Number(cultivars.find((x) => x.code === cv)!.oilYield);
  const bulkPrice = m.oilBulkPrice[cv] ?? 0;
  const receivedShare = (fam: string) => (e.delayedReceipts ? 0 : fam === 'fresh' ? 1 : fam === 'oil_bulk' ? 0.6 : fam === 'oil_bottled' ? 0.5 : 0.3);
  let receiptsNow = 0; let receiptsNext = 0;
  const sell = (fam: string, kg: number, price: number, costBasis: number) => {
    const share = m.sellShare[fam] ?? 1;
    const sold = kg * share;
    const r = sold * price * (m.marketFactor[fam] ?? 1) * e.priceShock;
    add(rev, fam, r);
    receiptsNow += r * receivedShare(fam); receiptsNext += r * (1 - receivedShare(fam));
    if (kg - sold > 1e-6) c.inventory.push({ fam, kg: kg - sold, cost: costBasis * (kg - sold) / Math.max(1e-9, kg), age: 0 });
    supply[fam] = (supply[fam] ?? 0) + kg;
    return r;
  };
  // 0. Invenduto delle annate precedenti: torna sul mercato (stesso prezzo medio di listino della famiglia) o si svaluta.
  let inventoryWriteOff = 0; const carried = c.inventory; c.inventory = [];
  for (const it of carried) {
    if (it.age >= 1) { inventoryWriteOff += it.cost; continue; }
    const share = m.sellShare[it.fam] ?? 1;
    supply[it.fam] = (supply[it.fam] ?? 0) + it.kg;
    const priceGuess = it.cost / Math.max(1e-9, it.kg) * 1.15; // realizzo prudenziale al costo + 15% (I)
    const r = it.kg * share * priceGuess; add(rev, 'carried', r); receiptsNow += r;
    add(opex, 'cogsCarried', it.cost * share);
    if (share < 1) c.inventory.push({ ...it, kg: it.kg * (1 - share), cost: it.cost * (1 - share), age: it.age + 1 });
  }

  // 1. Conferimenti NPC (categorie intere, anticipo, saldo l'annata dopo).
  const advance = c.reliability >= 90 ? 0.2 : c.reliability >= 75 ? 0.3 : c.reliability >= 60 ? 0.5 : c.reliability >= 40 ? 0.7 : 1;
  const npcTableKg = plan.npcTableKg * m.npcShare.table; const npcOilKg = plan.npcOilKg * m.npcShare.oil;
  const npcRegionCv = c.cultivar; // NPC della zona, stessa cultivar regionale (I)
  const npcQ = (axis: 'table' | 'oil') => {
    const tr = cultivarTraits[npcRegionCv]!;
    const mechShare = 0.25; // quota di superficie NPC oltre 3 ha raccolta a scuotitore (fasce §6.2 → 25% della massa, I)
    const qt = (tr.qualityTable - 25 * mechShare) * Math.exp(-V352.decayK * (1 + 0.75 * mechShare) * 2);
    const qo = tr.qualityOil * Math.exp(-V352.decayK * (1 + 0.75 * mechShare) * 2);
    return axis === 'table' ? qt : qo;
  };
  const npcTableInvoice = npcTableKg * freshP.table * qfT(npcQ('table'));
  const npcOilInvoice = npcOilKg * freshP.oil * qfT(npcQ('oil'));
  const npcInvoice = npcTableInvoice + npcOilInvoice;
  add(opex, 'npc', npcInvoice);
  const npcPaidNow = npcInvoice * advance;

  // 2. Flussi per strategia.
  let ownTableKg = plan.tableKg; let ownOilKg = plan.oilKg;
  const isTable = TABLE_STRATEGIES.includes(c.strategy);
  if (!isTable) { ownOilKg += ownTableKg; ownTableKg = 0; }
  const sellFresh = (cat: 'table' | 'oil', kg: number, q: number) => {
    const sold = kg * m.poolShare[cat];
    const r = sold * (cat === 'table' ? freshP.table : freshP.oil) * qfT(q);
    add(rev, `fresh_${cat}`, r); add(opex, 'freshTransport', sold * transport); receiptsNow += r;
    fresh[cat] += kg;
    return kg - sold;
  };
  let processedKg = 0; let lostKg = 0; let buildingSpend = 0; let drumSpend = 0;
  const facilityRefs: string[] = []; let storageM2 = 0;
  const mill = (kg: number, q: number, bottle: boolean) => {
    if (kg <= 0) return;
    const litres = kg * oilYield / 0.915;
    processedKg += kg;
    if (kg / 48 > 1250 * 2) {
      for (const code of ['washer', 'oil_crusher', 'malaxer', 'decanter']) capex += ensureMachine(c, code, kg / 48);
      capex += ensureMachine(c, 'separator', kg / 48 * oilYield);
      facilityRefs.push('decanter:L', 'washer:L', 'oil_crusher:L', 'malaxer:L', 'separator:L');
    } else { capex += ensureMachine(c, 'micro_mill', kg / 48); facilityRefs.push('micro_mill'); }
    capex += ensureMachine(c, 'oil_silo', litres);
    const millCost = ind ? kg * (ind.oilWash + ind.milling) + litres * ind.filterL : kg * (Number(processes.milling.labor) * wage + Number(processes.milling.other)) + litres * 0.04;
    add(opex, 'milling', millCost * cm);
    const grade = q < 50 ? 0.5 : q < 65 ? 0.83 : q < 86 ? 1 : (e.oilPrices === 'v352' || cv === 'nocellara') ? (q < 93 ? 1.03 : 1.05) : 1;
    const unitCost = millCost * cm / litres;
    if (bottle) {
      const bl = litres * Math.min(1, (m.sellShare.oil_bottled ?? 1) * 1.0);
      const bottles = bl / 0.75;
      capex += ensureMachine(c, 'bottler', bottles / 150); capex += ensureMachine(c, 'capper_labeler', bottles / 150);
      const pack = bottles * (1.0 + 0.5 / 32 + (ind ? ind.bottlingUnit : 0.07)) * cm;
      add(opex, 'bottling', pack);
      const price = e.oilPrices === 'v352' ? V352.bottledMonoStandard * V352.cultivar[cv]!.evo / 9 : 13 * Number(OIL_ORIGINS[cultivarOilOrigin[cv] ?? 'italiana'].evo) / 8;
      const r = sell('oil_bottled', bl, price * grade * (1 - 0.06 * 0.85), unitCost * bl + pack);
      add(opex, 'commercial', r * 0.07);
      sell('oil_bulk', litres - bl, bulkPrice * grade, unitCost * (litres - bl));
    } else sell('oil_bulk', litres, bulkPrice * grade, unitCost * litres);
  };

  if (c.strategy === 'FARM' || c.strategy === 'FARM_MECH' || c.strategy === 'PACKER') {
    // il confezionatore vende il proprio raccolto come un agricoltore
    const tableOk = cultivarTraits[cv]!.tableSuitable && freshP.table > 0 && plan.qT >= 50;
    const tKg = tableOk ? plan.doKg + plan.svKg : 0;
    const restTable = tKg > 0 ? sellFresh('table', tKg, plan.qT) : 0;
    const restOil = sellFresh('oil', plan.harvestKg - tKg, plan.qO);
    // invenduto del pool: il catalogo non ha molitura contoterzi → il fresco invenduto si perde (segnalato).
    lostKg = restTable + restOil;
    if (e.farmerMilling && lostKg > 0) {
      // B: molitura contoterzi = costi v3.5.2 di frantoio × 1,5 (margine del servizio), olio venduto sfuso.
      const litres = lostKg * oilYield / 0.915;
      add(opex, 'tollMilling', (lostKg * (V352.industry.oilWash + V352.industry.milling) + litres * V352.industry.filterL) * 1.5 * cm);
      const grade = plan.qO < 50 ? 0.5 : plan.qO < 65 ? 0.83 : 1;
      sell('oil_bulk', litres, bulkPrice * grade, 0);
      lostKg = 0;
    }
  }
  if (c.strategy === 'MILL' || c.strategy === 'MILL_BOTTLE') {
    mill(ownOilKg + npcOilKg, (plan.qO * ownOilKg + npcQ('oil') * npcOilKg) / Math.max(1, ownOilKg + npcOilKg), c.strategy === 'MILL_BOTTLE');
  }
  if (c.strategy === 'PACKER') {
    // compra basi mature a stock (quota disponibile nel mercato) e confeziona per Ho.Re.Ca. in secchielli 10 kg
    const want = 60000 * SIZE_MULT[c.size] * Math.min(1, c.level / 2);
    const got = want * (m.sellShare.bases_for_packers ?? 0);
    bases.wanted = want;
    const doMat = got * 0.5; const svMat = got * 0.5;
    const doP = Number(tableCommerce.prices.dolcificata!.stock); const svP = Number(tableCommerce.prices.sivigliana!.stock);
    const buyCost = doMat * doP * 1.2 + svMat * svP * 1.05; // calibro medio grandi ~1,2, medi ~1,05 (I)
    add(opex, 'basesBought', buyCost);
    finishTable(doMat, svMat, 88, 1.2, 1.0, 'horeca');
  }
  // eslint-disable-next-line no-inner-declarations
  function finishTable(doMat: number, svMat: number, q: number, doCalF: number, svCalF: number, channel: 'horeca' | 'retail' | 'stock') {
    const cvCoef = e.industry === 'v352' || e.freshPrices === 'v352' ? (V352.tableCultivarCoef[cv] ?? 1) : 1;
    const qf = finishedQf(q);
    if (qf <= 0) return;
    const totalOut = doMat + svMat;
    const disc = channel === 'stock' ? 1 : 1 - volDisc(clamp(totalOut / 30, 500, 50000)) * Number(tableCommerce.discountFactor);
    const commercialShare = channel === 'stock' ? 0 : Number(tableCommerce.commercial.marketing) + Number(tableCommerce.commercial.distribution) + (c.strategy === 'BRAND' ? 0.08 : 0);
    const classF = (fam: string, isDo: boolean) => (channel === 'stock' ? (isDo ? doCalF : svCalF) : fam === 'pate' ? 1 : isDo ? Number(tableCommerce.classes.grandi!.factor) : 0.75 + 0.25 * Number(tableCommerce.classes.piccole!.factor));
    const pr = (fam: string) => Number(tableCommerce.prices[fam]![channel === 'stock' ? 'stock' : channel]);
    const finishing: Array<[string, number, boolean]> = [];
    if (channel === 'stock') { finishing.push(['dolcificata', doMat, true], ['sivigliana', svMat, false]); }
    else {
      finishing.push(['dolcificata', doMat * DO_MIX.dolcificata, true]);
      const crushIn = doMat * DO_MIX.schiacciate; add(opex, 'crushing', crushIn * (ind ? ind.crushing : 0.04 * 1.25) * cm); capex += ensureMachine(c, 'crusher', crushIn / 100);
      finishing.push(['schiacciate', crushIn * 0.98, true]);
      finishing.push(['sivigliana', svMat * SV_MIX.sivigliana, false]);
      const pitIn = svMat * (SV_MIX.denocciolate + SV_MIX.condite + SV_MIX.pate); add(opex, 'pitting', pitIn * (ind ? ind.pitting : 0.08 * 1.25) * cm); capex += ensureMachine(c, 'pitter', pitIn / 100);
      const pitted = pitIn * 0.82; const shareD = SV_MIX.denocciolate / (SV_MIX.denocciolate + SV_MIX.condite + SV_MIX.pate);
      const shareC = SV_MIX.condite / (SV_MIX.denocciolate + SV_MIX.condite + SV_MIX.pate);
      const cond = pitted * shareC; const pate = pitted * (1 - shareD - shareC);
      add(opex, 'seasoning', cond * ((ind ? ind.seasoning : 0.08) * cm + 0.02 * bulkPriceAny()));
      add(opex, 'pate', pate * ((ind ? ind.pate : 0.12) * cm + 0.1 * bulkPriceAny()));
      if (cond > 0) capex += ensureMachine(c, 'mixer', cond / 100);
      if (pate > 0) { capex += ensureMachine(c, 'grinder', pate / 100); capex += ensureMachine(c, 'mixer', pate / 100); }
      finishing.push(['denocciolate', pitted * shareD, false], ['condite', cond, false], ['pate', pate * 1.0515, false]);
      // confezionamento
      const units = channel === 'horeca' ? finishing.reduce((s, [, kg]) => s + unitsOf(kg, 10), 0) : finishing.reduce((s, [, kg]) => s + unitsOf(kg, 0.5), 0);
      if (channel === 'horeca') {
        const hours = units / manualWork.units.bucket[10]!;
        capex += ensureMachine(c, 'manual_bulk_station', Math.ceil(hours / 150));
        add(opex, 'packaging', units * 3.20 * cm); add(opex, 'packingLabor', hours * (ind ? ind.benchHour : Number(manualWork.hourlyRate)) * wage * cm);
      } else {
        add(opex, 'packaging', units * (0.70 + 0.5 / 32) * cm);
        add(opex, 'packingService', units * (ind ? ind.bottlingUnit + ind.pasteurUnit : 0.20) * cm);
      }
      facilityRefs.push('crusher:S', 'pitter:S', 'manual_bulk_station');
    }
    const costSoFar = Object.entries(opex).filter(([k]) => !['care', 'harvest', 'freshTransport', 'cogsCarried'].includes(k)).reduce((s, [, v]) => s + v, 0);
    let r = 0;
    for (const [fam, kg, isDo] of finishing) {
      if (kg <= 0) continue;
      const price = pr(fam) * classF(fam, isDo) * qf * cvCoef * disc;
      r += sell(fam, kg, price, costSoFar * kg / Math.max(1e-9, totalOut));
    }
    add(opex, 'commercial', r * commercialShare);
    if (c.strategy === 'BRAND') add(opex, 'brandFixed', 20000 * SIZE_MULT[c.size] ** 0.6);
  }
  // eslint-disable-next-line no-inner-declarations
  function bulkPriceAny() { return bulkPrice || 6; }

  if (isTable) {
    const doSh = DO_CAL.reduce((s, x) => s + (plan.sh[x] ?? 0), 0); const svSh = SV_CAL.reduce((s, x) => s + (plan.sh[x] ?? 0), 0);
    const doIn = plan.doKg + npcTableKg * doSh / Math.max(1e-9, doSh + svSh);
    const svIn = (plan.tableKg + npcTableKg) - doIn;
    const tableIn = doIn + svIn;
    processedKg += tableIn;
    const crivKg = plan.harvestKg + npcTableKg; // crivellatura del proprio raccolto misto + mensa NPC
    capex += ensureMachine(c, 'calibrator', crivKg / 38.4);
    add(opex, 'crivellatura', crivKg * (ind ? ind.crivellatura : (Number(processes.calibration.labor) * wage + Number(processes.calibration.other)) * 1.25) * cm);
    add(opex, 'washing', tableIn * (ind ? ind.washing : 0.03) * cm);
    add(opex, 'treatment', (doIn * (ind ? ind.do : Number(processes.treatment_do.budgetPerFreshKg)) + svIn * (ind ? ind.sv : Number(processes.treatment_sv.budgetPerFreshKg))) * cm);
    if (!ind) add(opex, 'loading', tableIn / manualWork.transferKgPerHour * Number(manualWork.hourlyRate) * wage * cm);
    const rotDo = clamp(38.4 / e.doHours, 1, 2) * 0.82; const rotSv = clamp(38.4 / e.svHours, 0.78, 1);
    const drumsNeed = Math.ceil(doIn / 150 / rotDo);
    if (drumsNeed > c.drums) { drumSpend = (drumsNeed - c.drums) * 35; capex += drumSpend; c.drums = drumsNeed; }
    const silosNeed = svIn / rotSv;
    if (silosNeed > c.silosKg) { capex += ensureMachine(c, 'fiberglass_tank', silosNeed); c.silosKg = c.machines.fiberglass_tank ?? silosNeed; }
    facilityRefs.push('calibrator:S', 'fiberglass_tank:M');
    storageM2 += Math.ceil(doIn * 0.9 / 300);
    // olio dell'impresa da mensa: venduto fresco
    const restOil = sellFresh('oil', plan.oilKg, plan.qO);
    lostKg = restOil;
    const doMat = doIn * 0.90; const svMat = svIn * 0.85;
    const q = (plan.qT * plan.tableKg + npcQ('table') * npcTableKg) / Math.max(1, plan.tableKg + npcTableKg);
    const doCalF = calFactor(plan.sh, DO_CAL); const svCalF = calFactor(plan.sh, SV_CAL);
    if (c.strategy === 'BASES') {
      // basi a stock: prima ai confezionatori, il resto alla domanda finale (dolcificata/sivigliana intere)
      bases.offered = doMat + svMat;
      const toPack = (doMat + svMat) * (m.sellShare.bases_to_packers ?? 0);
      const rp = toPack * (0.5 * Number(tableCommerce.prices.dolcificata!.stock) * doCalF + 0.5 * Number(tableCommerce.prices.sivigliana!.stock) * svCalF) * finishedQf(q);
      add(rev, 'basesToPackers', rp * e.priceShock); receiptsNow += rp * 0.5; receiptsNext += rp * 0.5;
      const k = 1 - (m.sellShare.bases_to_packers ?? 0);
      finishTable(doMat * k, svMat * k, q, doCalF, svCalF, 'stock');
    } else finishTable(doMat, svMat, q, doCalF, svCalF, c.strategy === 'BRAND' ? 'retail' : 'horeca');
  }
  if (c.strategy === 'MILL' || c.strategy === 'MILL_BOTTLE' || isTable) {
    const area = requiredAreaM2(facilityRefs.length ? facilityRefs : ['micro_mill'], storageM2);
    const need = Math.max(50, Math.ceil(area / 10) * 10);
    const have = (c as Company & { plantM2?: number }).plantM2 ?? 0;
    if (need > have) {
      const fq = quoteFacility({ buildingCode: 'food_plant', coveredM2: need - have >= 50 ? need - have : 50, storageM2: 0 });
      buildingSpend = fq.total.toNumber(); capex += buildingSpend; c.buildingBook += fq.buildingCost.toNumber();
      (c as Company & { plantM2?: number }).plantM2 = have + Math.max(50, need - have);
    }
  }

  // 3. Costi generali, ammortamenti, interessi, imposte.
  const revenue = Object.values(rev).reduce((a, b) => a + b, 0);
  let admin = 0; for (const b of administration.brackets) admin += Math.max(0, Math.min(revenue, b.to ?? Infinity) - b.from) * Number(b.rate);
  add(opex, 'admin', admin);
  add(opex, 'structural', c.ha * Number(structuralCosts.landPerHa) + c.buildingBook * Number(structuralCosts.buildingRate) + ((c as Company & { plantM2?: number }).plantM2 ? 350 : 0));
  // rete commerciale
  if (ctx.year > 1 && ctx.year % 3 === 0 && c.level < 5 && c.strategy !== 'FARM' && c.strategy !== 'FARM_MECH') {
    const cost = Number(networkLevels[c.level]!.cost);
    if (c.cash > 3 * cost) { c.level += 1; add(opex, 'network', cost); }
  }
  c.fixedBook += capex - buildingSpend - drumSpend;
  const machineDep = c.fixedBook / 12;
  depreciation += machineDep;
  depreciation += c.drums * 35 / 10;
  const opexTotal = Object.values(opex).reduce((a, b) => a + b, 0);
  // liquidità: punto minimo prima degli incassi
  const outflowsBefore = capex + opexTotal - npcInvoice + npcPaidNow - (opex.cogsCarried ?? 0) - admin;
  const startCash = c.cash + c.receivables - c.payables; // incassi e saldi dell'annata precedente regolati a inizio annata
  const trough = startCash - outflowsBefore + (rev.fresh_table ?? 0) * 0.3 + (rev.fresh_oil ?? 0) * 0.3;
  const drawn = Math.max(0, -trough);
  const interest = Math.min(drawn, fid.limit) * fid.rate * 0.5;
  let defaulted = false;
  const preTax = revenue - opexTotal - depreciation - interest - inventoryWriteOff;
  // il magazzino invenduto non è costo dell'annata: lo stock aggiunto è al costo
  const addedInv = c.inventory.filter((it) => it.age === 0).reduce((s, it) => s + it.cost, 0);
  const ebt = preTax + addedInv - 0;
  let taxable = ebt; const carryUsed: number[] = [];
  if (taxable > 0) { for (let i = 0; i < c.lossCarry.length && taxable > 0; i++) { const u = Math.min(taxable, c.lossCarry[i]!); taxable -= u; c.lossCarry[i]! -= u; carryUsed.push(u); } }
  else c.lossCarry.push(-taxable);
  c.lossCarry = c.lossCarry.filter((v) => v > 0.01).slice(-5);
  const tax = Math.max(0, taxable) * Number(worldRules.taxRate);
  const net = ebt - tax;
  // cassa a fine annata
  const cashEnd = startCash - capex - (opexTotal - (opex.cogsCarried ?? 0)) + npcInvoice - npcPaidNow + receiptsNow - interest - tax;
  c.receivables = receiptsNext; c.payables = npcInvoice - npcPaidNow;
  if (trough < -fid.limit - 1 || cashEnd + c.receivables - c.payables < -fid.limit - 1) {
    defaulted = true; c.defaults += 1; c.reliability = Math.max(0, c.reliability - 10);
    if (e.fido === 'v352') c.rating = c.rating === 'BBB' ? 'BB' : c.rating === 'BB' ? 'B' : 'CCC';
  } else if (c.reliability < 90) c.reliability = Math.min(100, c.reliability + 2);
  if (!defaulted && e.fido === 'v352' && net > 0.1 * c.equity && c.history.length >= 3 && c.rating !== 'AAA') {
    const up: Record<string, string> = { CCC: 'B', B: 'BB', BB: 'BBB', BBB: 'A', A: 'AA', AA: 'AAA' };
    if (c.history.slice(-3).every((h) => h.netIncome > 0)) c.rating = up[c.rating]!;
  }
  c.cash = cashEnd;
  c.fixedBook = Math.max(0, c.fixedBook - machineDep);
  c.buildingBook = Math.max(0, c.buildingBook - c.buildingBook / 30);
  c.treeBook = Math.max(0, c.treeBook - c.treeBook / 50);
  c.equity += net;
  c.revenueHist.push(revenue);
  const unsoldValue = c.inventory.reduce((s, it) => s + it.cost, 0);
  const invested = c.fixedBook + c.buildingBook + c.treeBook + c.ha * LAND_HA + unsoldValue + c.receivables - c.payables + Math.max(0, c.drums * 35);
  const row: YearRow = {
    year: ctx.year, revenue, netIncome: net, equity: c.equity, cash: c.cash, cashTrough: trough, fidoLimit: fid.limit, fidoPeak: Math.min(drawn, fid.limit), interest,
    ownKg: plan.harvestKg, npcKg: npcTableKg + npcOilKg, processedKg, unsoldValue, harvestCostPerKg: plan.harvestCost / Math.max(1, plan.harvestKg),
    qTable: plan.qT, qOil: plan.qO, defaulted, capex, hoursHarvest: plan.hours, lostKg, investedCapital: invested, nopat: (preTax + addedInv + interest) * 0.8,
  };
  c.history.push(row);
  return { row, supply, fresh, bases };
}

/** Pianificazione dei conferimenti NPC entro rosa, capacità implicita e cassa prevista. */
function planNpc(ctx: YearCtx, c: Company, plan: Plan) {
  const { e, m } = ctx;
  if (!['MILL', 'MILL_BOTTLE', ...TABLE_STRATEGIES].includes(c.strategy)) return;
  const roster = farmerNetwork.rosterInitial + farmerNetwork.rosterPerNetworkLevel * (c.level - 1);
  const perFarmer = ctx.npcPoolNow.meanKg;
  const isTable = TABLE_STRATEGIES.includes(c.strategy);
  const tableCv = cultivarTraits[c.cultivar]!.tableSuitable && (m.freshPrice[c.cultivar]?.table ?? 0) > 0;
  if (isTable && !tableCv) return;
  const catKg = roster * perFarmer * (isTable ? 0.55 : 0.45);
  const price = isTable ? m.freshPrice[c.cultivar]!.table : m.freshPrice[c.cultivar]!.oil;
  const advance = c.reliability >= 90 ? 0.2 : c.reliability >= 75 ? 0.3 : c.reliability >= 60 ? 0.5 : c.reliability >= 40 ? 0.7 : 1;
  const nextCost = isTable ? (e.industry === 'v352' ? 0.65 : 0.40) * e.costMult + 0.5 : 0.25 * e.costMult;
  const fid = fidoLimit(e, c);
  const ownOutflows = plan.careCost + plan.harvestCost + plan.harvestKg * nextCost * 0.6;
  const startCash = c.cash + c.receivables - c.payables;
  const room = startCash - ownOutflows - 0.05 * ownOutflows + 0.8 * fid.limit - (c.history.length === 0 ? 80000 * SIZE_MULT[c.size] : 0);
  const cashKg = Math.max(0, room / (price * advance + nextCost));
  const farmers = Math.floor(Math.min(catKg, cashKg) / Math.max(1, perFarmer * (isTable ? 0.55 : 0.45)));
  const kg = farmers * perFarmer * (isTable ? 0.55 : 0.45);
  if (isTable) plan.npcTableKg = kg; else plan.npcOilKg = kg;
}

// ------------------------------------------------------------------ mondo
export interface WorldConfig { e: Econ; seed: string; years: number; nCompanies: number; mix: Partial<Record<Strategy, number>>; probes: boolean; monoculture?: Strategy; probeReplicas?: number }
export const DEFAULT_MIX: Record<Strategy, number> = { FARM: 0.30, FARM_MECH: 0.10, MILL: 0.15, MILL_BOTTLE: 0.05, BASES: 0.08, PACKER: 0.04, INTEGRATED: 0.20, BRAND: 0.08 };
/** Gate storico v3.5.2: solo le cultivar che hanno listino v3.5.2 (il catalogo v3.5.3 consolidato non è ritarato qui). */
/** Regioni e cultivar tipiche del gate v3.5.2 (storico, invariato). */
const GATE_REGION_CV: Record<string, string> = { sicilia: 'nocellara', puglia: 'coratina', andalusia: 'manzanilla', alentejo: 'arbequina', peloponneso: 'kalamon', tunisia: 'lecciana' };
export const GATE_CULTIVARS = cultivars.filter((c) => c.code in V352.cultivar);
export const PROBE_CULTIVARS = GATE_CULTIVARS.map((c) => c.code);

export interface WorldResult {
  scenario: string; seed: string;
  companies: Array<{ id: string; strategy: Strategy; cultivar: string; size: Size; weight: number; equity0: number; history: YearRow[]; defaults: number }>;
  market: Array<{ year: number; freshPrice: Record<string, { table: number; oil: number }>; poolShare: { table: number; oil: number }; sellShare: Record<string, number>; marketFactor: Record<string, number>; npcShare: { table: number; oil: number }; oilBulk: Record<string, number> }>;
}

function buildWorld(cfg: WorldConfig): Company[] {
  const out: Company[] = [];
  const regionsList = Object.keys(GATE_REGION_CV);
  const mix = cfg.monoculture ? { [cfg.monoculture]: 1 } as Record<Strategy, number> : { ...DEFAULT_MIX, ...cfg.mix };
  const entries = Object.entries(mix) as Array<[Strategy, number]>;
  for (let i = 0; i < cfg.nCompanies; i++) {
    const region = regionsList[i % regionsList.length]!;
    const cv = GATE_REGION_CV[region]!;
    let u = uniform(`${cfg.seed}:mix:${i}`); let strat: Strategy = entries[0]![0];
    for (const [s, w] of entries) { if (u < w) { strat = s; break; } u -= w; }
    if (TABLE_STRATEGIES.includes(strat) && !cultivarTraits[cv]!.tableSuitable) strat = cfg.monoculture ? strat : (uniform(`${cfg.seed}:re:${i}`) < 0.5 ? 'MILL' : 'FARM');
    if (strat === 'FARM_MECH' && cv !== 'arbequina' && cfg.monoculture === undefined && uniform(`${cfg.seed}:fm:${i}`) < 0.0) strat = 'FARM';
    out.push(newCompany(`w${i}`, strat, cv, 'S', 1, region));
  }
  if (cfg.probes) {
    for (const s of Object.keys(STRATEGY_NAMES) as Strategy[]) for (const cv of PROBE_CULTIVARS) for (const size of ['S', 'M', 'L'] as Size[]) {
      if (TABLE_STRATEGIES.includes(s) && !cultivarTraits[cv]!.tableSuitable) continue;
      for (let r = 0; r < (cfg.probeReplicas ?? 4); r++) out.push(newCompany(`p:${s}:${cv}:${size}:${r}`, s, cv, size, 0));
    }
  }
  return out;
}

export function runWorld(cfg: WorldConfig): WorldResult {
  const { e } = cfg;
  const companies = buildWorld(cfg);
  const nAct = companies.filter((c) => c.weight > 0).length;
  const nEff = Math.max(officialPriceParams.minEffectivePlayers, nAct);
  const per1000 = nEff / 1000;
  const result: WorldResult = { scenario: e.code, seed: cfg.seed, companies: [], market: [] };
  let prevSell: Record<string, number> = {};
  for (let year = 1; year <= cfg.years; year++) {
    const weather: Record<string, number> = {};
    for (const r of Object.keys(GATE_REGION_CV)) weather[r] = Math.min(1.35, lognormalMeanOne(`${cfg.seed}:wx:${r}:${year}`, 0.15));
    const demandNoise = lognormalMeanOne(`${cfg.seed}:dem:${year}`, 0.08) * e.demandShock;
    const npcNow = npcPool(e, nEff);
    // 1. piani agricoli
    const plans = new Map<string, Plan>();
    for (const c of companies) plans.set(c.id, planOrchard(e, c, year, cfg.seed, weather[c.region] ?? 1));
    // 2. offerta del fresco → prezzi ufficiali (previsione totale: NPC aggregati = riferimento + raccolto dei giocatori)
    const refTot = { table: freshMarket.categories[0].referenceTonsPer1000 / 10 * 1000 * e.marketScale * per1000, oil: freshMarket.categories[1].referenceTonsPer1000 / 10 * 1000 * e.marketScale * per1000 };
    const harvestByCv: Record<string, { table: number; oil: number }> = {};
    for (const c of companies) {
      if (c.weight === 0) continue; const p = plans.get(c.id)!;
      const t = cultivarTraits[c.cultivar]!.tableSuitable ? p.harvestKg * eligibleOf(p) : 0;
      harvestByCv[c.cultivar] = { table: (harvestByCv[c.cultivar]?.table ?? 0) + t, oil: (harvestByCv[c.cultivar]?.oil ?? 0) + p.harvestKg - t };
    }
    const supTot = { table: refTot.table * e.yieldShock + sumCat(harvestByCv, 'table') + npcNow.table, oil: refTot.oil * e.yieldShock + sumCat(harvestByCv, 'oil') + npcNow.oil };
    const freshPrice: MarketState['freshPrice'] = {};
    const tableCvs = GATE_CULTIVARS.filter((x) => cultivarTraits[x.code]!.tableSuitable).map((x) => x.code);
    for (const cv of GATE_CULTIVARS.map((x) => x.code)) {
      if (e.freshPrices === 'v351') {
        const f = (cat: 'table' | 'oil') => clamp((refTot[cat] / Math.max(refTot[cat] * 0.01, supTot[cat])) ** 0.65, 0.45, 2.5);
        freshPrice[cv] = { table: cultivarTraits[cv]!.tableSuitable ? Number(freshMarket.categories[0].basePrice) * f('table') : 0, oil: Number(freshMarket.categories[1].basePrice) * f('oil') };
      } else {
        const v = V352.cultivar[cv]!;
        const spec = (cat: 'table' | 'oil') => {
          const n = cat === 'table' ? tableCvs.length : GATE_CULTIVARS.length;
          const refC = refTot[cat] / n; const supC = refC * e.yieldShock + (harvestByCv[cv]?.[cat] ?? 0) + (cat === 'table' ? npcNow.table : npcNow.oil) / n;
          const [eg, es] = V352.elasticity[cat];
          return clamp((refTot[cat] / Math.max(refTot[cat] * 0.01, supTot[cat])) ** eg * (refC / Math.max(refC * 0.01, supC)) ** es, 0.45, 2.5);
        };
        freshPrice[cv] = { table: v.table ? v.table * spec('table') : 0, oil: v.oil * spec('oil') };
      }
    }
    for (const v of Object.values(freshPrice)) { v.table *= e.priceShock; v.oil *= e.priceShock; }
    const m: MarketState = { freshPrice, poolShare: { table: 1, oil: 1 }, sellShare: { ...prevSell }, marketFactor: {}, oilBulkPrice: {}, npcShare: { table: 1, oil: 1 } };
    // 3. conferimenti NPC: richieste e riparto
    const ctx: YearCtx = { e, m, year, seed: cfg.seed, agg: null, nPer1000: nEff, npcPoolNow: npcNow };
    let reqT = 0; let reqO = 0;
    for (const c of companies) { const p = plans.get(c.id)!; planNpc(ctx, c, p); reqT += p.npcTableKg * c.weight; reqO += p.npcOilKg * c.weight; }
    m.npcShare = { table: reqT > 0 ? Math.min(1, npcNow.table / reqT) : 1, oil: reqO > 0 ? Math.min(1, npcNow.oil / reqO) : 1 };
    // 4. due passate: la prima stima l'offerta per famiglia (pesata), la seconda vende con quote e fattori di mercato
    const famDemand: Record<string, number> = {};
    const ds = e.demandScale ?? e.marketScale;
    for (const f of FAMS) famDemand[f] = FAM_DEMAND_KG[f]! * ds * per1000 * demandNoise;
    famDemand.oil_bulk = e.oilDemandPer1000L * 0.6 * ds * per1000 * demandNoise;
    famDemand.oil_bottled = e.oilDemandPer1000L * 0.4 * ds * per1000 * demandNoise;
    for (const cv of GATE_CULTIVARS.map((x) => x.code)) {
      const base = e.oilPrices === 'v352' ? V352.cultivar[cv]!.evo : Number(OIL_ORIGINS[cultivarOilOrigin[cv] ?? 'italiana'].evo);
      m.oilBulkPrice[cv] = base;
    }
    const probeState = companies.map((c) => JSON.stringify(c));
    const pass = (final: boolean) => {
      const supply: Record<string, number> = {}; const fresh = { table: 0, oil: 0 }; let basesOff = 0; let basesWant = 0;
      const rows: YearRow[] = [];
      companies.forEach((c, i) => {
        if (!final) Object.assign(c, JSON.parse(probeState[i]!));
        // Anteprima del giocatore (§6.4, T36): se il punto minimo di cassa supera l'80% del fido, riduce le convocazioni.
        const snap = JSON.stringify(c);
        let p = { ...plans.get(c.id)! };
        let r = runCompanyYear(ctx, c, p);
        for (let it = 0; it < 6 && r.row.cashTrough < -0.8 * r.row.fidoLimit && p.npcTableKg + p.npcOilKg > 0; it++) {
          Object.assign(c, JSON.parse(snap));
          p = { ...p, npcTableKg: p.npcTableKg * (it < 5 ? 0.5 : 0), npcOilKg: p.npcOilKg * (it < 5 ? 0.5 : 0) };
          r = runCompanyYear(ctx, c, p);
        }
        if (final) plans.set(c.id, p);
        if (c.weight > 0) {
          for (const [k, v] of Object.entries(r.supply)) supply[k] = (supply[k] ?? 0) + v;
          fresh.table += r.fresh.table; fresh.oil += r.fresh.oil; basesOff += r.bases.offered ?? 0; basesWant += r.bases.wanted ?? 0;
        }
        rows.push(r.row);
      });
      return { supply, fresh, basesOff, basesWant, rows };
    };
    // stima con quote piene
    m.sellShare = {}; m.marketFactor = {}; m.poolShare = { table: 1, oil: 1 }; m.sellShare.bases_for_packers = 1; m.sellShare.bases_to_packers = 0;
    const est = pass(false);
    const pool = { table: refTot.table * e.poolShare, oil: refTot.oil * e.poolShare };
    m.poolShare = { table: est.fresh.table > 0 ? Math.min(1, pool.table / est.fresh.table) : 1, oil: est.fresh.oil > 0 ? Math.min(1, pool.oil / est.fresh.oil) : 1 };
    m.sellShare.bases_for_packers = est.basesWant > 0 ? Math.min(1, est.basesOff * 0.5 / est.basesWant) : 0;
    m.sellShare.bases_to_packers = est.basesOff > 0 ? Math.min(0.5, est.basesWant * m.sellShare.bases_for_packers / est.basesOff) : 0;
    for (const [f, s] of Object.entries(est.supply)) {
      const d = famDemand[f] ?? Infinity;
      m.sellShare[f] = s > 0 ? Math.min(1, d / s) : 1;
      m.marketFactor[f] = clamp((d / Math.max(1, s)) ** 0.65, 0.85, 1.15);
    }
    // vendita definitiva: ripristina lo stato e ripassa con quote e fattori
    companies.forEach((c, i) => Object.assign(c, JSON.parse(probeState[i]!)));
    pass(true);
    prevSell = {};
    result.market.push({ year, freshPrice, poolShare: { ...m.poolShare }, sellShare: { ...m.sellShare }, marketFactor: { ...m.marketFactor }, npcShare: { ...m.npcShare }, oilBulk: { ...m.oilBulkPrice } });
  }
  result.companies = companies.map((c) => ({ id: c.id, strategy: c.strategy, cultivar: c.cultivar, size: c.size, weight: c.weight, equity0: c.equity0, history: c.history, defaults: c.defaults }));
  return result;
}
const eligibleOf = (p: Plan) => (p.harvestKg > 0 ? (p.doKg + p.svKg) / p.harvestKg || (TABLE_STRATEGIES.length ? 0 : 0) : 0);
const sumCat = (h: Record<string, { table: number; oil: number }>, k: 'table' | 'oil') => Object.values(h).reduce((s, v) => s + v[k], 0);

// ------------------------------------------------------------------ sintesi
const q = (xs: number[], p: number) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]!; };
export interface CellStats {
  key: string; strategy: Strategy; cultivar: string; size: Size; n: number;
  roe1: [number, number, number]; roeAvg: [number, number, number]; roeOnCash1: number; roic: number;
  equity: Record<1 | 5 | 10 | 20, [number, number, number]>; equityMultiple20: number;
  marginPerHa: number; marginPerTon: number; troughMin: number; fidoPeak: number; fidoUse: number; interestTot: number; defaults: number; unsoldShare: number; harvestCostPerKg: number; qTable: number; qOil: number; lostFreshShare: number; roe1OnCash: [number, number, number];
}
export function summarize(results: WorldResult[], filter: (c: WorldResult['companies'][number]) => boolean, keyOf: (c: WorldResult['companies'][number]) => string): CellStats[] {
  const groups = new Map<string, Array<WorldResult['companies'][number]>>();
  for (const r of results) for (const c of r.companies) if (filter(c)) { const k = keyOf(c); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(c); }
  const out: CellStats[] = [];
  for (const [key, cs] of groups) {
    const roe1 = cs.map((c) => c.history[0]!.netIncome / c.equity0);
    const roeAvg = cs.map((c) => c.history.reduce((s, h, i) => s + h.netIncome / (i === 0 ? c.equity0 : c.history[i - 1]!.equity), 0) / c.history.length);
    const eq = (y: number) => cs.map((c) => c.history[Math.min(y, c.history.length) - 1]!.equity);
    const trip = (xs: number[]): [number, number, number] => [q(xs, 0.1), q(xs, 0.5), q(xs, 0.9)];
    const all = cs.flatMap((c) => c.history);
    const ha = cs[0]!.size === 'S' ? 10 : cs[0]!.size === 'M' ? 40 : 150;
    out.push({
      key, strategy: cs[0]!.strategy, cultivar: cs[0]!.cultivar, size: cs[0]!.size, n: cs.length,
      roe1: trip(roe1), roeAvg: trip(roeAvg), roeOnCash1: q(cs.map((c) => c.history[0]!.netIncome / (Number(worldRules.initialCapital) * SIZE_MULT[c.size])), 0.5),
      roic: q(all.map((h) => h.nopat / Math.max(1, h.investedCapital)), 0.5),
      equity: { 1: trip(eq(1)), 5: trip(eq(5)), 10: trip(eq(10)), 20: trip(eq(20)) },
      equityMultiple20: q(cs.map((c) => c.history[c.history.length - 1]!.equity / c.equity0), 0.5),
      marginPerHa: q(all.map((h) => h.netIncome / ha), 0.5),
      marginPerTon: q(all.filter((h) => h.processedKg + h.ownKg > 0).map((h) => h.netIncome / ((h.ownKg + h.npcKg) / 1000)), 0.5),
      troughMin: q(cs.map((c) => Math.min(...c.history.map((h) => h.cashTrough))), 0.1),
      fidoPeak: q(cs.map((c) => Math.max(...c.history.map((h) => h.fidoPeak))), 0.9),
      fidoUse: q(cs.map((c) => { const hs = c.history.filter((h) => h.fidoLimit > 0); return hs.length ? hs.reduce((a, h) => a + h.fidoPeak / h.fidoLimit, 0) / hs.length : 0; }), 0.9),
      interestTot: q(cs.map((c) => c.history.reduce((s, h) => s + h.interest, 0)), 0.5),
      defaults: cs.reduce((s, c) => s + c.history.filter((h) => h.defaulted).length, 0) / (cs.length * cs[0]!.history.length),
      unsoldShare: q(all.map((h) => h.unsoldValue / Math.max(1, h.revenue + h.unsoldValue)), 0.5),
      harvestCostPerKg: q(all.map((h) => h.harvestCostPerKg), 0.5),
      qTable: q(all.map((h) => h.qTable), 0.5), qOil: q(all.map((h) => h.qOil), 0.5),
      lostFreshShare: q(all.map((h) => h.lostKg / Math.max(1, h.ownKg)), 0.5),
      roe1OnCash: trip(cs.map((c) => c.history[0]!.netIncome / (Number(worldRules.initialCapital) * SIZE_MULT[c.size]))),
    });
  }
  return out;
}

/** Concentrazione del patrimonio fra le imprese reali alla fine (quota del 10% più ricco, Gini). */
export function concentration(results: WorldResult[]) {
  const eq = results.flatMap((r) => r.companies.filter((c) => c.weight > 0).map((c) => Math.max(0, c.history[c.history.length - 1]!.equity)));
  const s = [...eq].sort((a, b) => a - b); const tot = s.reduce((a, b) => a + b, 0);
  const top10 = s.slice(Math.floor(s.length * 0.9)).reduce((a, b) => a + b, 0) / tot;
  let g = 0; s.forEach((v, i) => { g += (2 * (i + 1) - s.length - 1) * v; });
  return { top10Share: top10, gini: g / (s.length * tot) };
}

/** Verifiche numeriche degli esempi v3.5.2 con i parametri V352 (devono coincidere con la specifica). */
export function specChecksV352() {
  const fq = qualityFactor;
  const h = V352.harvest;
  const manual = (N: number, kg: number, p: number, H: number) => { const E = 1 / (1 + h.congestionManual * Math.max(0, N / H - 1)); const days = Math.ceil(kg / (N * p * E)); return { hours: days * 0.5, cost: days * N * 90 }; };
  const m10 = manual(10, 70000, 250, 10); const m20 = manual(20, 70000, 250, 10);
  const assisted = { kg: 2 * interp(h.loads, 36.667, 2), rent: 2 * 100 + 90 + 2 * 25, own: 2 * 100 + 90 + 2 * 8 };
  const noc = 1000 * 1.30 + 1000 * (0.05 + 0.17); const nocL = 1000 * 0.16 / 0.915;
  return [
    { ref: 'T40', item: '10 ha / 70 t, 10 operai: ore e costo', spec: '14 h / €25.200', model: `${m10.hours} h / €${m10.cost}` },
    { ref: 'T40', item: '20 operai', spec: '9 h / €32.400', model: `${m20.hours} h / €${m20.cost}` },
    { ref: 'T41', item: 'Abbacchiatori 2+1, ordinaria', spec: '1.600 kg, €340 noleggio / €306 propri', model: `${assisted.kg} kg, €${assisted.rent} / €${assisted.own}` },
    { ref: 'T43', item: 'Scuotitore 10 ha', spec: '€7.500, 2,5 h', model: `€${10 * h.shaker.perHa}, ${Math.ceil(10 / h.shaker.haPerDay) * 0.5} h` },
    { ref: 'T46', item: 'Q 95/96 scuotitore, 6 h', spec: 'mensa 70→…, olio 96 decade', model: `mensa ${(70 * Math.exp(-0.03 * 1.75 * 6)).toFixed(2)}, olio ${(96 * Math.exp(-0.03 * 1.75 * 6)).toFixed(2)}` },
    { ref: 'T47', item: 'F(65), F(92), F(75)', spec: '0,775 / 1,07 / 0,90', model: `${fq(65).toFixed(3)} / ${fq(92).toFixed(3)} / ${fq(75).toFixed(3)}` },
    { ref: '§10.4', item: 'Olio Nocellara 1.000 kg: litri, costo, ricavo', spec: '174,863 L / €1.530,49 / €1.836,07', model: `${nocL.toFixed(3)} L / €${(noc + nocL * 0.06).toFixed(2)} / €${(nocL * 10.5).toFixed(2)}` },
    { ref: '§10.4', item: 'DO 1.000 kg Nocellara mensa Q85', spec: 'costo 2.600, ricavo 3.420', model: `costo ${(2250 + 50 + 60 + 240).toFixed(0)}, ricavo ${(900 * 3.8).toFixed(0)}` },
    { ref: 'T29/T30', item: 'Conferimento 30 t: solo mensa / entrambe', spec: '57.375 / 63.225', model: `${25500 * 2.25} / ${25500 * 2.25 + 4500 * 1.3}` },
    { ref: 'T53', item: 'Fido M50k I50k E250k R4=0, BBB', spec: 'teorico 50k, ≤40k', model: `${0.3 * 50000 + 0.2 * 50000 + 0.1 * 250000} / ${(0.3 * 50000 + 0.2 * 50000 + 0.1 * 250000) * 0.8}` },
    { ref: 'T54', item: '50k al 7% per 48 h', spec: '€1.000', model: `€${(50000 * 0.07 * 48 * 3600 / 604800).toFixed(2)}` },
    { ref: 'T50', item: 'Blend 40/20/40: Q, costo', spec: 'Q90, €86.700', model: `Q${(0.4 * 96 + 0.2 * 94 + 0.4 * 82).toFixed(1)}, €${(10000 * (0.4 * 10.5 + 0.2 * 8.75 + 0.4 * 6.8)).toFixed(0)}` },
  ];
}
