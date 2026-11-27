/**
 * v3.5.5 — aggiornamento consolidato (27/11/2026). Configurazione versionata del nuovo modello d'investimento:
 * appezzamenti preconfigurati (420 categorie), 60 linee industriali complete, metodi mensa, listini, 48 distretti,
 * costi amministrativi progressivi e regole di mondo. Prevale su v3.5.3 per le regole riscritte; il resto resta in v1/v353.
 *
 * Tag: **R** requisito del proprietario (vincolo del motore), **B** baseline configurabile da stressare, **I** scelta
 * implementativa. Le tabelle numeriche sono generate dal documento in `v355-data.ts` (scripts/v355/gen-catalog.py).
 * Importato come namespace (`v355.*`) per non collidere con i nomi v1/v353.
 */
import {
  careCostPerHa, cultivarTable, districtTable, landPriceTable, lineTable, methodWhitelist, oilPrices, priceBands, renewalFactor, tableDemand,
  tableMethods, tablePrices,
} from './v355-data';

export const V355_CONFIG_VERSION = '3.5.5-d2';

export { careCostPerHa, cultivarTable, districtTable, landPriceTable, methodWhitelist, oilPrices, priceBands, renewalFactor, tableDemand, tableMethods, tablePrices };

// ------------------------------------------------------------------ §0.1 regole ritirate per i nuovi acquisti
/**
 * R §0.1/§16.2: vivaio, terra nuda e componenti industriali singoli non si comprano più. I beni già posseduti restano
 * (nessuna confisca): un terreno nudo legacy si completa col servizio o si vende. I componenti industriali si ritirano
 * quando le 60 linee sono acquistabili (D3): fino ad allora restano l'unico modo di trasformare, quindi il flag è spento.
 */
export const retired = {
  nurseryPurchase: true,
  bareLandPurchase: true,
  industrialComponentPurchase: false,
} as const;

// ------------------------------------------------------------------ §2 cultivar, tecnologie, densità
export type Tech = 'traditional' | 'intensive' | 'superintensive';
export const techLetter: Record<Tech, 'T' | 'I' | 'S'> = { traditional: 'T', intensive: 'I', superintensive: 'S' };
export const letterTech: Record<string, Tech> = { T: 'traditional', I: 'intensive', S: 'superintensive' };
/** R: 12 cultivar attive, 18 combinazioni cultivar/tecnologia (le colonne «Sistemi» della tabella §2). */
export const combinations: ReadonlyArray<{ cultivar: string; tech: Tech }> = cultivarTable.flatMap((c) => c.systems.map((s) => ({ cultivar: c.code, tech: s as Tech })));
/** B §2: densità convenzionale dell'olio (sostituisce 0,915 nelle nuove ricette; i lotti storici non si riscrivono). */
export const oilDensity = 0.916;
/** B §2.3: piante/ha, moltiplicatore della resa adulta e età di piena produzione. */
export const techProfile: Record<Tech, { treesPerHa: number; adultYieldMultiplier: number; fullProductionAge: number; renewalIndicativeAge: number | null }> = {
  traditional: { treesPerHa: 150, adultYieldMultiplier: 1, fullProductionAge: 15, renewalIndicativeAge: null },
  intensive: { treesPerHa: 400, adultYieldMultiplier: 1.45, fullProductionAge: 9, renewalIndicativeAge: 45 },
  superintensive: { treesPerHa: 1600, adultYieldMultiplier: 2, fullProductionAge: 5, renewalIndicativeAge: 25 },
};
/** B §2.3: frazione della resa adulta per età, lineare fra i nodi; oltre l'ultimo nodo si tiene il valore finale (I). */
export const yieldCurve: Record<Tech, ReadonlyArray<readonly [number, number]>> = {
  traditional: [[0, 0], [2, 0], [3, 0.05], [4, 0.15], [5, 0.25], [6, 0.35], [7, 0.45], [8, 0.55], [9, 0.60], [10, 0.67], [15, 1], [80, 1], [100, 0.95]],
  intensive: [[0, 0], [2, 0.10], [3, 0.25], [5, 0.65], [9, 1], [10, 1], [15, 1], [20, 1], [25, 0.95], [35, 0.85], [50, 0.65], [80, 0.30]],
  superintensive: [[0, 0], [2, 0.20], [3, 0.55], [5, 1], [9, 1], [10, 1], [15, 0.95], [20, 0.80], [25, 0.60]],
};
/** B §2.3: moltiplicatore del rischio sanitario per età (cap 1 sulla probabilità). */
export const healthAgeRisk: ReadonlyArray<readonly [number, number]> = [[5, 1], [15, 0.85], [30, 1], [40, 1.15], [50, 1.35], [60, 1.6], [80, 2], [100, 2.5], [Infinity, 3]];
/** B §2.2: budget per tecnologia (composizione indicativa, da scalare sul costo target varietale). */
export const careBudget = {
  table_T: { pruning: 900, fertilization: 600, phyto: 450, soil: 300, irrigation: 350, other: 200 },
  oil_T: { pruning: 500, fertilization: 350, phyto: 250, soil: 250, irrigation: 300, other: 150 },
  oil_I: { pruning: 350, fertilization: 400, phyto: 250, soil: 200, irrigation: 400, other: 100 },
  oil_S: { pruning: 280, fertilization: 350, phyto: 200, soil: 150, irrigation: 450, other: 100 },
} as const;
/** B §2: scarti conformi a olio delle cultivar da mensa (€/kg, stime di gioco). */
export const cullOilPerKg: Record<string, number> = { bella_cerignola: 0.32, manzanilla: 0.43, kalamon: 0.48, chalkidiki: 0.40 };

// ------------------------------------------------------------------ §3–§4 mercato degli appezzamenti
/** R §3: taglie degli appezzamenti in ettari. */
export const landSizes = { XS: 10, S: 15, M: 25, L: 35, XL: 50 } as const;
export type LandSize = keyof typeof landSizes;
/** R §3: età nominali acquistabili. */
export const landAges: Record<Tech, number[]> = { traditional: [5, 10, 15, 20, 25, 30], intensive: [1, 3, 5], superintensive: [1, 3, 5] };
export const landCategoryId = (cultivar: string, tech: Tech, age: number, size: LandSize) => `LAND:${cultivar}:${techLetter[tech]}:${age}:${size}`;
export interface LandCategory { id: string; cultivar: string; tech: Tech; initialAge: number; size: LandSize; areaHa: number; basePricePerHa: number; baseTotal: number }
/** B §4: le 420 categorie (template commerciali, non disponibilità infinite). `baseTotal = €/ha × ettari`. */
export const landCategories: ReadonlyArray<LandCategory> = landPriceTable.flatMap((p) =>
  (Object.keys(landSizes) as LandSize[]).map((size) => ({
    id: landCategoryId(p.cultivar, p.tech as Tech, p.age, size), cultivar: p.cultivar, tech: p.tech as Tech, initialAge: p.age, size,
    areaHa: landSizes[size], basePricePerHa: p.perHa, baseTotal: p.perHa * landSizes[size],
  })));
export const landCategoryById = new Map(landCategories.map((c) => [c.id, c]));
/** B §5: curva fondiaria per categoria e azienda `M = exp(k × count^α)`; onere d'acquisizione 2% sul prezzo NPC. */
export const landMarket = {
  curve: { k: 0.06, alpha: 2.5 },
  acquisitionFee: 0.02,
  /** B §4.1 (I): prezzo fisico `7500 × F_land + (base − 7500) × F_bio`. */
  physicalLandPerHa: 7500,
  fLandClamp: [0.70, 1.50] as [number, number],
  fBio: { excellent: 1.08, good: 1, neglected: 0.80, degraded: 0.58 } as Record<string, number>,
  /** B §4: minimi di impianto per età (controllo del seed). */
  minPrices: { T5: 12500, T10: 17000, Tadult: 21000, I1: 12000, I3: 15000, I5: 18000, S1: 15500, S3: 19500, S5: 23000 },
  /** R §3: la prima dotazione gratuita (10 ha) e il rinnovo non incrementano il contatore. */
  starterCountsAsPurchase: false,
} as const;
/** B §3: rinnovo integrato sugli ettari posseduti (età di ripartenza 1), €/ha × fattore varietale; 2 h per 10 ha. */
export const renewal = {
  basePerHa: { traditional: 4500, intensive: 6500, superintensive: 12000 } as Record<Tech, number>,
  factor: renewalFactor,
  hoursPer10Ha: 2,
  restartAge: 1,
} as const;
/** B §14: promozioni su lotti fondiari disponibili, sconto sul solo prezzo fisico. */
export const landPromotion = { discount: [0.20, 0.30] as [number, number] } as const;

/**
 * D2 (I/B) — registro fisico dei distretti e coorti NPC. La superficie produttiva iniziale del §9.1 è ripartita per
 * tecnologia (quote I, configurabili; il §9 attribuisce I a Picual/Hojiblanca olio e S ad Arbequina, T alle altre, con mix che
 * può evolvere) e per età in coorti annuali uniformi fino a `maxAge`. Le 420 categorie restano template: un'offerta esiste solo
 * dove una coorte della stessa cultivar/tecnologia/età ha abbastanza ettari NPC liberi.
 */
export const districtLedger = {
  initialTechShare: {
    nocellara: { traditional: 1 }, bella_cerignola: { traditional: 1 }, coratina: { traditional: 0.8, intensive: 0.2 },
    leccino: { traditional: 0.8, intensive: 0.2 }, picual: { intensive: 1 }, arbequina: { intensive: 0.4, superintensive: 0.6 },
    hojiblanca: { traditional: 0.5, intensive: 0.5 }, manzanilla: { traditional: 1 }, koroneiki: { traditional: 0.7, intensive: 0.2, superintensive: 0.1 },
    tsounati: { traditional: 1 }, kalamon: { traditional: 1 }, chalkidiki: { traditional: 1 },
  } as Record<string, Partial<Record<Tech, number>>>,
  maxAge: { traditional: 60, intensive: 45, superintensive: 25 } as Record<Tech, number>,
  /** regione climatica di ogni distretto (il clima e i salari restano per regione fino a D4). */
  region: {
    'IT-NOCELLARA': 'sicilia', 'IT-CERIGNOLA': 'puglia', 'IT-CORATINA': 'puglia', 'IT-LECCINO': 'italia_centrale',
    'ES-PICUAL': 'andalusia', 'ES-HOJIBLANCA': 'andalusia', 'ES-MANZANILLA': 'andalusia', 'ES-ARBEQUINA': 'catalogna',
    'GR-KORONEIKI': 'peloponneso', 'GR-TSOUNATI': 'creta', 'GR-KALAMON': 'peloponneso', 'GR-CHALKIDIKI': 'macedonia',
  } as Record<string, string>,
  /** I: validità del preventivo fondiario (minuti reali). */
  quoteMinutes: 15,
} as const;
/** I: distretti fuori dalla regione prevalente della cultivar (regione climatica più vicina fra quelle del gioco). */
export const districtRegionOverride: Record<string, string> = {
  'GR-KORONEIKI-02': 'creta', 'GR-KORONEIKI-03': 'creta', 'GR-TSOUNATI-03': 'peloponneso', 'GR-TSOUNATI-04': 'peloponneso', 'ES-ARBEQUINA-04': 'andalusia',
};
export const districtRegion = (districtId: string) =>
  districtRegionOverride[districtId] ?? districtLedger.region[districtId.slice(0, districtId.lastIndexOf('-'))] ?? 'sicilia';
/**
 * v3.5.9 §4 P0 (B, sperimentale) — pool starter protetto: per ogni distretto si tengono riservati ettari maturi per i futuri
 * ingressi (10 ha ciascuno), che restano NPC e producono finché qualcuno non entra. Gli acquisti d'espansione non possono
 * scendere sotto la riserva; la dotazione iniziale la consuma e l'apertura d'annata la ricostituisce da coorti mature reali.
 * Previsione: massimo fra il minimo per distretto e gli ingressi medi delle ultime 4 annate × annate di copertura × peso.
 */
export const starterPool = {
  haPerEntrant: 10,
  minEntrantsPerDistrict: 20,
  coverageSeasons: 4,
  matureAge: { traditional: 15, intensive: 5, superintensive: 3 } as Record<Tech, number>,
  /** tecnologia e età della dotazione iniziale per cultivar (la v3.5.5 non ammette Picual e Arbequina tradizionali). */
  starter: {
    picual: { tech: 'intensive' as Tech, age: 5 }, arbequina: { tech: 'intensive' as Tech, age: 5 },
  } as Record<string, { tech: Tech; age: number }>,
  defaultStarter: { tech: 'traditional' as Tech, age: 30 },
} as const;

// ------------------------------------------------------------------ §6 linee industriali complete
export type LineFamily = 'FR' | 'DO' | 'SV' | 'GR' | 'CA' | 'SS' | 'SC' | 'DN' | 'AF' | 'RI' | 'CO' | 'PT' | 'IM' | 'CF' | 'ST';
export type LineSize = 'S' | 'M' | 'L' | 'XL';
/** R §6.2: perimetro di ogni famiglia; `kind` decide come si conta la capacità (continua kg/h, batch kg/ciclo, confezionamento). */
export const lineFamilies: Record<LineFamily, { name: string; kind: 'continuous' | 'batch' | 'packaging'; maintenance: 'mill' | 'table' | 'packaging'; input: string; output: string }> = {
  FR: { name: 'Frantoio', kind: 'continuous', maintenance: 'mill', input: 'olive conformi', output: 'olio non filtrato o filtrato' },
  DO: { name: 'Dolce (Castelvetrano)', kind: 'batch', maintenance: 'table', input: 'fresco verde selezionato', output: 'base dolcificata' },
  SV: { name: 'Sivigliana', kind: 'batch', maintenance: 'table', input: 'fresco verde selezionato', output: 'base sivigliana fermentata' },
  GR: { name: 'Greca naturale', kind: 'batch', maintenance: 'table', input: 'fresco compatibile', output: 'base greca naturale' },
  CA: { name: 'Californiana', kind: 'batch', maintenance: 'table', input: 'fresco compatibile', output: 'base ossidata (WIP, finale con ST)' },
  SS: { name: 'Sale secco', kind: 'batch', maintenance: 'table', input: 'fresco maturo', output: 'base sale secco' },
  SC: { name: 'Schiacciatura', kind: 'continuous', maintenance: 'table', input: 'base matura intera', output: 'schiacciate' },
  DN: { name: 'Denocciolatura', kind: 'continuous', maintenance: 'table', input: 'base matura intera', output: 'denocciolate' },
  AF: { name: 'Affettatura', kind: 'continuous', maintenance: 'table', input: 'denocciolate', output: 'affettate' },
  RI: { name: 'Riempimento', kind: 'continuous', maintenance: 'table', input: 'denocciolate + ripieno', output: 'ripiene' },
  CO: { name: 'Condimento', kind: 'continuous', maintenance: 'table', input: 'base matura + olio', output: 'condite/marinate' },
  PT: { name: 'Paté', kind: 'continuous', maintenance: 'table', input: 'denocciolate + EVO', output: 'paté' },
  IM: { name: 'Imbottigliamento olio', kind: 'packaging', maintenance: 'packaging', input: 'olio idoneo', output: 'bottiglia/latta/fusto/IBC' },
  CF: { name: 'Confezionamento mensa', kind: 'packaging', maintenance: 'packaging', input: 'mensa matura compatibile', output: 'secchiello/fusto/vasetto' },
  ST: { name: 'Sterilizzazione', kind: 'packaging', maintenance: 'packaging', input: 'base CA, intera/DN/AF', output: 'confezione sterilizzata' },
};
export interface LineSku { sku: string; family: LineFamily; size: LineSize; capacity: number; unit: string; cycleHours: number | null; price: number; m2: number; installHours: number; setup: number }
/** B §6.1: 60 SKU `LINE:{family}:{size}`; capacità nominale in ingresso (kg/h, kg/ciclo statici, o L/kg/h al formato di riferimento 1 L/1 kg). */
export const lineCatalog: ReadonlyArray<LineSku> = lineTable as ReadonlyArray<LineSku>;
export const lineBySku = new Map(lineCatalog.map((l) => [l.sku, l]));
/** B §6.3: ricevimento del fresco t/h per FR e le primarie mensa; ST payload statico del retort (t) e ciclo 2 h. */
export const lineIntake = {
  freshTonsPerHour: { S: 2, M: 6, L: 15, XL: 40 } as Record<LineSize, number>,
  stPayloadTons: { S: 4, M: 12, L: 36, XL: 90 } as Record<LineSize, number>,
  frFilterMaxYield: 0.25,
} as const;
/**
 * v3.5.9 §2 P0 — capacità annua unica (preventivi, TIR, NPC, scheduler usano tutti questa).
 * Batch: min(kg/ciclo × cicli interi nell'annata, ricevimento t/h × finestra di raccolta). Continue e confezionamento
 * (ST compresa, già in kg/h equivalenti): kg/h × ore operative dell'annata. L'utilizzo 65% è disponibilità operativa,
 * separata dalla capacità fisica e applicata una sola volta. `continuousHours` (I): ricavato dalla riga ST della v3.5.9
 * (3.510.000 = 45.000 × 120 × 0,65), da verificare con il codice v3.5.6.
 */
export const annualCapacity = { seasonHours: 168, receivingWindowHours: 45, continuousHours: 120, utilisation: 0.65 } as const;
/** B §6.5: premio d'espansione industriale `M = exp(k × effective_count^α)`, count = capacità cumulata della famiglia ÷ capacità richiesta. */
export const industrialMarket = { curve: { k: 0.015, alpha: 1.6 }, replacementAtW: 1.0 } as const;
/** B §6.4: costi operativi. FR per kg in ingresso (lavaggio+molitura), filtro per litro filtrato; mensa per kg; coefficienti di taglia. */
export const lineCosts = {
  frPerKg: { S: { washing: 0.030, milling: 0.150 }, M: { washing: 0.020, milling: 0.100 }, L: { washing: 0.015, milling: 0.065 }, XL: { washing: 0.010, milling: 0.045 } } as Record<LineSize, { washing: number; milling: number }>,
  frFilterPerL: 0.06,
  table: { sievingPerRawKg: 0.05, washSelectPerKg: 0.06, DO: 0.24, SV: 0.32, GR: 0.25, CA: 0.45, SS: 0.30 } as Record<string, number>,
  /** applicati una volta alla sola tariffa di servizio mensa/secondarie/confezionamento. */
  sizeCoefficient: { S: 1.25, M: 1, L: 0.85, XL: 0.70 } as Record<LineSize, number>,
  secondary: {
    SC: { perKgM: 0.10, yield: 0.98 }, DN: { perKgM: 0.18, yield: 0.82 }, AF: { perKgM: 0.12, yield: 0.98 },
    RI: { perKgM: 0.35, yield: 1.15, fillingKgPerKg: 0.15 }, CO: { perKgM: 0.18, yield: 1, oilLPerKg: 0.02 },
    PT: { perKgM: 0.28, yield: 1.0516, pulpKgPerKg: 0.96, evoLPerKg: 0.10 },
  } as Record<string, { perKgM: number; yield: number; fillingKgPerKg?: number; oilLPerKg?: number; pulpKgPerKg?: number; evoLPerKg?: number }>,
  fillingPerKg: 3,
  packingM: { bottleOrJar: 0.12, pasteurization: 0.05, caSterilization: 0.10, bucket: 0.60, drum: 2.50, ibc: 8, carton: 0.20, pallet: 5 },
} as const;
/** R §6.6: manutenzione di linea per categoria (stessi valori del consolidato v3.5.3 §9). */
export const lineMaintenance: Record<'mill' | 'table' | 'packaging', { wearPerSeason: number; restoreCostPerSeasonShare: number; lifeHours: number }> = {
  mill: { wearPerSeason: 4, restoreCostPerSeasonShare: 0.015, lifeHours: 8000 },
  table: { wearPerSeason: 4, restoreCostPerSeasonShare: 0.015, lifeHours: 10000 },
  packaging: { wearPerSeason: 3, restoreCostPerSeasonShare: 0.01, lifeHours: 12000 },
};
/** B §6.1: listino fabbricati invariato (€/m²). */
export const buildingPricesPerM2 = { industrialLand: 25, agriShed: 250, warehouse: 300, foodPlant: 450, climate: 650, cold: 900 } as const;

// ------------------------------------------------------------------ §7–§8 mensa, olio, listini
/** B §8.1: moltiplicatori del prodotto finale (una volta, non in catena) e del metodo. */
export const tableProductMultiplier: Record<string, number> = { intere: 1, schiacciate: 1.15, denocciolate: 1.35, affettate: 1.40, condite: 1.50, marinate: 1.50, ripiene: 1.75, pate: 2.00 };
export const tableMethodMultiplier: Record<string, number> = { DO: 1, SV: 1, GR: 1, CA: 1, SS: 1.20 };
/** B §8: riferimento Q90 per blend delle cultivar da mensa (€/L). */
export const marginalOilQ90: Record<string, number> = { bella_cerignola: 3.35, manzanilla: 3.10, kalamon: 3.25, chalkidiki: 3.00 };
/** B §8: coefficiente d'incasso sul riferimento retail per canale. */
export const channelCoefficient: Record<string, number> = { direct: 1, ecommerce: 0.95, deli: 0.70, horeca: 0.65, gdo: 0.55, distributor: 0.50, privateLabel: 0.425 };
/** R §7.2/§9: domanda strutturale. */
export const demand = { oilLitres: 2_250_000_000, tableTons: 900_000, growthPerSeason: 0.003, methodShare: { DO: 0.10, SV: 0.50, GR: 0.15, CA: 0.22, SS: 0.03 } as Record<string, number> } as const;
/** B §9.2: elasticità per segmento, smoothing e salvaguardia numerica. */
export const elasticity = {
  epsilon: { dop: 0.35, mono: 0.45, premiumTable: 0.55, blend: 0.70, standardTable: 0.80, virgin: 0.90, economyGdo: 1.20, foodIndustry: 1.40 } as Record<string, number>,
  smoothingNew: 0.65, updateHours: 3, guard: [0.45, 2.5] as [number, number], substitutionShare: 0.25,
} as const;

// ------------------------------------------------------------------ §9–§10 distretti, antitrust, logistica
export const districts = districtTable;
export const districtById = new Map(districtTable.map((d) => [d.id, d]));
/** R §9: antitrust per distretto (terra 20% del coltivabile fisico; approvvigionamento diretto 30% del raccolto locale). */
export const antitrust = { landShare: 0.20, directSupplyShare: 0.30, lotMultipleHa: 5 } as const;
/** B §9: quote della domanda accessibile e riserva industriale NPC. */
export const npcWorld = { personalShare: 0.75, sharedShare: 0.15, tendersShare: 0.10, industrialReserve: 0.15, smoothingSeasons: 4 } as const;
/** R/B §10: conferimento locale entro il distretto ≤5 minuti, 0,005 €/kg a carico dell'acquirente. */
export const districtLogistics = { localFreshPerKg: 0.005, localFreshMinutes: 5, ownLocalMinutes: 1 } as const;

// ------------------------------------------------------------------ §11–§13 amministrazione, credito, mondo
/** R/B §11: aliquote marginali sul fatturato esterno annuo e costi fissi. */
export const admin = {
  brackets: [[1_000_000, 0.005], [5_000_000, 0.01], [20_000_000, 0.02], [100_000_000, 0.03], [Infinity, 0.04]] as ReadonlyArray<readonly [number, number]>,
  fixedPerSeason: 500, perSite: 1500, perExtraCountry: 15000,
  roles: { CEO: 0.30, CFO: 0.20, COO: 0.25, CMO: 0.15, CHRO: 0.10 } as Record<string, number>,
  levels: { junior: { salary: 15000, reduction: 0.10 }, professional: { salary: 40000, reduction: 0.20 }, senior: { salary: 100000, reduction: 0.30 }, executive: { salary: 250000, reduction: 0.40 } } as Record<string, { salary: number; reduction: number }>,
} as const;
/** R §12: insolvenza, vacanze, inattività. */
export const worldRules = {
  bankruptcy: { overdueThreshold: 500_000, continuousHours: 168, restartHa: 10 },
  vacation: { daysPerMonth: 14 },
  inactivity: { days: 30, warnings: [15, 25, 29] },
} as const;
/** R/B §13: consorzi distrettuali. */
export const consortia = { maxMembers: 20, minFounders: 3, foundationCost: 25000, entryFee: [0, 10000] as [number, number], annualFee: [0, 5000] as [number, number], commission: [0, 0.05] as [number, number], maxMemberships: 12 } as const;
