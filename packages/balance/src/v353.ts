/**
 * v3.5.3 — Addendum audit, parte 1 (27/11/2026). Configurazione centralizzata e versionata.
 *
 * Regola di lettura: ogni blocco porta il tag della specifica. **R** = decisione funzionale del titolare
 * (vincolo del motore, non va «tarato»); **B** = baseline numerica configurabile, da ricalibrare con le
 * simulazioni; **I** = scelta implementativa modificabile. Nessun valore di questo file viene dai mockup UI.
 * Il catalogo v1 resta la base; dove questo file definisce un parametro, il motore legge da qui.
 */

/** §2 — deterioramento del fresco per ora reale. B: k ordinario 0,010 e cella 0,001 (sostituiscono 0,030 e 0,009). */
export const freshDecay = {
  kPerHour: { ordinary: 0.010, refrigerated: 0.001 } as Record<'ordinary' | 'refrigerated', number>,
  /** R: moltiplicatore di danno del metodo di raccolta (si applica al decadimento, non al malus immediato). */
  damageMultiplier: { manual: 1, assisted: 1.30, mechanical: 1.75, straddle: 2 } as Record<string, number>,
  /** B: cella frigorifera, costo variabile per tonnellata e ora reale occupata. */
  coldStoragePerTonHour: 0.40,
} as const;

/** §3 — curva qualità del valore dell'olio sfuso (B), nodi interpolati linearmente; sotto 50 categoria separata. */
export const oilQualityCurve: ReadonlyArray<readonly [number, number]> = [
  [50, 0.30], [60, 0.45], [65, 0.55], [70, 0.65], [75, 0.75], [80, 0.85], [85, 0.95], [90, 1.00], [95, 1.10], [100, 1.20],
];
/** §3 — perdite di qualità di processo (B). R: Q in uscita ≤ Q in ingresso, nessun bonus. */
export const processQualityLoss = { optimal: 0, suboptimalMilling: [1, 3] as [number, number], poorMachine: [2, 5] as [number, number] } as const;

/** §4 — ritenzione della qualità dell'olio per 168 h (B): Q_next = Q_prev × r^(ore/168). */
export const oilRetention168h = { stainlessClimate: 0.95, stainless: 0.90, drumsIbc: 0.85 } as Record<'stainlessClimate' | 'stainless' | 'drumsIbc', number>;

/** §4 — vita commerciale della mensa (B), mesi simulati contati dall'inizio del trattamento; 1 mese = 14 h. */
export const tableShelfLife = {
  hoursPerMonth: 14,
  do: { discountAfterMonth: 12, endMonth: 18 },
  sv: { discountAfterMonth: 14, endMonth: 21 },
  /** sconto progressivo per mese oltre soglia (punti percentuali). */
  discountPerMonth: 0.10,
  /** ritenzione annua (168 h) della qualità dopo la maturazione. */
  retention168h: { do: { ordinary: 0.90, climate: 0.95, cold: 0.97 }, sv: { ordinary: 0.94, climate: 0.97, cold: 0.98 } },
  /** B da armonizzare: limiti per formato in mesi; il minore fra formato e fine vita del lotto prevale. */
  formatMonths: { do_bucket: 6, do_jar_pasteurized: 12, sv_bucket: 12, sv_jar: 24, crushed_or_seasoned_unpasteurized: 6, seasoned_or_pate_pasteurized: 18, oil_bottle: 18 } as Record<string, number>,
} as const;

/** §5 — banca NPC (R tetto 70% del patrimonio, B tassi per annata reale di 168 h). */
export const bank = {
  ratings: ['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'CCC'] as const,
  aggregateCap: { AAA: 0.70, AA: 0.65, A: 0.60, BBB: 0.50, BB: 0.40, B: 0.25, CCC: 0 } as Record<string, number>,
  rates: {
    AAA: { land: 0.02, industrial: 0.025, leasing: 0.035, working: 0.04 },
    AA: { land: 0.025, industrial: 0.03, leasing: 0.04, working: 0.05 },
    A: { land: 0.03, industrial: 0.035, leasing: 0.045, working: 0.06 },
    BBB: { land: 0.035, industrial: 0.04, leasing: 0.05, working: 0.07 },
    BB: { land: 0.045, industrial: 0.05, leasing: 0.06, working: 0.09 },
    B: { land: 0.06, industrial: 0.07, leasing: 0.08, working: 0.12 },
    CCC: null,
  } as Record<string, { land: number; industrial: number; leasing: number; working: number } | null>,
  initialRating: 'BBB', initialScore: 65,
  /** formula del fido v3.5.2 come limite di prodotto (non sostituisce il tetto aggregato). */
  fidoFormula: { m: 0.30, i: 0.20, r4: 0.15, e: 0.10 },
  ratingFactor: { AAA: 1, AA: 0.95, A: 0.90, BBB: 0.80, BB: 0.60, B: 0.35, CCC: 0 } as Record<string, number>,
  /** B: pesi del rating e soglie. */
  ratingWeights: { bankPayments: 0.30, suppliers: 0.20, cashFlow: 0.20, leverage: 0.15, fidoUse: 0.10, stability: 0.05 },
  ratingThresholds: [[95, 'AAA'], [85, 'AA'], [75, 'A'], [60, 'BBB'], [45, 'BB'], [30, 'B'], [0, 'CCC']] as Array<[number, string]>,
  /** R: circolante annuale, nessun rinnovo automatico; B tolleranza e piano di rientro. */
  working: { durationHours: 168, graceHours: 24, recoveryPlanSeasons: [4, 12] as [number, number], recoveryRate: 0.06 },
  /** B: anni di recupero se il tetto è superato per perdite. */
  overCapRecoverySeasons: 2,
  /** §5.1 B — LTV e durate dei finanziamenti strutturali finalizzati. */
  structural: {
    land_orchard: { ltv: 0.80, seasons: [5, 20] }, building: { ltv: 0.80, seasons: [5, 15] }, warehouse_cell: { ltv: 0.75, seasons: [5, 10] },
    machine_new: { ltv: 0.80, seasons: [3, 8] }, machine_used: { ltv: 0.60, seasons: [3, 4] }, vehicle: { ltv: 0.75, seasons: [3, 6] },
    new_traditional: { ltv: 0.75, seasons: [5, 15] }, new_intensive: { ltv: 0.75, seasons: [5, 12] }, new_superintensive: { ltv: 0.70, seasons: [5, 10] },
    orchard_recovery: { ltv: 0.60, seasons: [3, 8] },
  } as Record<string, { ltv: number; seasons: [number, number] }>,
  /** B: preammortamento per i nuovi impianti (solo interessi), incluso nella durata. */
  newPlantingGraceSeasons: [1, 3] as [number, number],
  /** §5.1 B — penale di estinzione anticipata per quota di durata trascorsa [da, a) → aliquota sul capitale anticipato. */
  prepaymentPenalty: [
    { from: 0, to: 0.2, short: 0.03, long: 0.05, leasing: 0.04 },
    { from: 0.2, to: 0.4, short: 0.02, long: 0.04, leasing: 0.03 },
    { from: 0.4, to: 0.6, short: 0.01, long: 0.025, leasing: 0.02 },
    { from: 0.6, to: 0.8, short: 0.005, long: 0.01, leasing: 0.01 },
    { from: 0.8, to: 1.0001, short: 0, long: 0, leasing: 0 },
  ],
} as const;

/** §6 — pagamenti dei clienti (R): tutti alla partenza, GDO e grandi catene +72 h fisse. Nessun factoring in Alpha. */
export const customerPayment = { gdoHours: 72, otherHours: 0, factoring: false } as const;

/** §6 — volumi annui per cliente (B). */
export const customerVolumes: Record<string, { unit: 'L' | 'kg'; small: number; medium: number; large: number; payment: 'departure' | 'gdo72' | 'immediate' }> = {
  restaurant_oil: { unit: 'L', small: 150, medium: 500, large: 1500, payment: 'departure' },
  hotel_oil: { unit: 'L', small: 300, medium: 1500, large: 5000, payment: 'departure' },
  bar_olives: { unit: 'kg', small: 50, medium: 200, large: 600, payment: 'departure' },
  deli_olives: { unit: 'kg', small: 200, medium: 800, large: 2500, payment: 'departure' },
  deli_oil: { unit: 'L', small: 100, medium: 400, large: 1500, payment: 'departure' },
  table_distributor: { unit: 'kg', small: 10000, medium: 50000, large: 250000, payment: 'departure' },
  oil_wholesaler: { unit: 'L', small: 5000, medium: 25000, large: 150000, payment: 'departure' },
  gdo_oil: { unit: 'L', small: 20000, medium: 100000, large: 500000, payment: 'gdo72' },
  gdo_table: { unit: 'kg', small: 10000, medium: 50000, large: 300000, payment: 'gdo72' },
  private_oil: { unit: 'L', small: 5, medium: 15, large: 30, payment: 'immediate' },
};

/** §6.1 B — fiere. */
export const fairs = {
  events: [
    { code: 'regional_oil', name: 'Salone regionale olio', everySeasons: 1, cost: [750, 2500], tier: 'regional', targets: ['restaurant_oil', 'deli_oil', 'deli_olives', 'private_oil'] },
    { code: 'national_horeca', name: 'Fiera nazionale Ho.Re.Ca.', everySeasons: 2, cost: [2500, 7500], tier: 'national', targets: ['bar_olives', 'hotel_oil', 'restaurant_oil'] },
    { code: 'national_agrifood', name: 'Salone nazionale agroalimentare', everySeasons: 2, cost: [5000, 15000], tier: 'national', targets: ['table_distributor', 'oil_wholesaler', 'gdo_oil', 'gdo_table'] },
    { code: 'international_food', name: 'Fiera internazionale food', everySeasons: 4, cost: [10000, 35000], tier: 'international', targets: ['importer'] },
    { code: 'private_label', name: 'Salone Private Label', everySeasons: 3, cost: [7500, 25000], tier: 'national', targets: ['gdo_oil', 'gdo_table'] },
    { code: 'international_evo', name: 'Salone internazionale EVO', everySeasons: 3, cost: [5000, 20000], tier: 'international', targets: ['importer', 'oil_wholesaler'] },
  ],
  tiers: { regional: { baseCost: 750, contacts: 20, potentialRevenue: 1800 }, national: { baseCost: 5000, contacts: 55, potentialRevenue: 12000 }, international: { baseCost: 10000, contacts: 90, potentialRevenue: 30000 } } as Record<string, { baseCost: number; contacts: number; potentialRevenue: number }>,
  stands: { S: { cost: 1, contacts: 1 }, M: { cost: 1.7, contacts: 1.35 }, L: { cost: 3, contacts: 1.7 } } as Record<string, { cost: number; contacts: number }>,
  staffCost: 350,
  conversion: { base: 0.07, perQualityAbove70: 0.005, perBrand: 0.001, max: 0.38 },
} as const;

/** §6.2 B — agenti, online, vendita diretta, brand, TV, soddisfazione. */
export const marketingV353 = {
  agents: { local: { fixed: 1000, commission: 0.03 }, regional: { fixed: 2500, commission: 0.025 }, national: { fixed: 5000, commission: 0.02 }, export: { fixed: 7500, commission: 0.03 } } as Record<string, { fixed: number; commission: number }>,
  online: { cpcBase: 0.45, awarenessDiscount: 0.003, budgetKnee: 2000, budgetScale: 20000, conversion: [0.01, 0.06] as [number, number] },
  directSales: { stall: { cost: 1500, orders: 500 }, point: { cost: 10000, orders: 2000 }, showroom: { cost: 35000, orders: 5000 }, shop: { cost: 80000, orders: 12000 } } as Record<string, { cost: number; orders: number }>,
  awarenessDecay: [0.03, 0.05] as [number, number],
  awarenessCurve: [[0, 0], [1000, 3], [5000, 13], [10000, 24], [25000, 47], [50000, 71], [100000, 92]] as Array<[number, number]>,
  tv: { local: 10000, regional: 30000, national_reduced: 100000, intensive: 300000, international: 1000000 } as Record<string, number>,
  satisfactionWeights: { quality: 0.30, price: 0.25, punctuality: 0.25, continuity: 0.15, service: 0.05 },
  reorderProbability: [[0, 0.10], [40, 0.30], [60, 0.60], [75, 0.85], [90, 0.95]] as Array<[number, number]>,
} as const;

/** §7 B — commesse personali, controproposte, contratti, penali, gare. */
export const orders = {
  perCustomer: {
    restaurant: { perSeason: [2, 4], qty: [50, 500], validityH: 24, shipH: [24, 48] }, hotel: { perSeason: [3, 6], qty: [100, 1000], validityH: 24, shipH: [24, 48] },
    bar: { perSeason: [3, 6], qty: [20, 100], validityH: 24, shipH: [24, 48] }, deli: { perSeason: [4, 8], qty: [50, 300], validityH: 24, shipH: [24, 48] },
    distributor: { perSeason: [2, 6], qty: [5000, 50000], validityH: 36, shipH: [48, 96] }, wholesaler: { perSeason: [2, 4], qty: [5000, 50000], validityH: 36, shipH: [48, 96] },
    gdo: { perSeason: [4, 12], qty: null, validityH: 48, shipH: null },
  } as Record<string, { perSeason: [number, number]; qty: [number, number] | null; validityH: number; shipH: [number, number] | null }>,
  counterOffer: { base: 0.88, perSatisfaction: 0.003, satisfactionRef: 70, priceElasticity: 3.2, min: 0.05, max: 0.99 },
  contractDiscount: [0.03, 0.08] as [number, number],
  penalties: { refusedBeforeAcceptance: 0, cancellation: 0.03, lateUpTo12h: 0, late12to24h: 0.02, missedDelivery: 0.05, gdoMax: 0.10 },
  tender: { weights: { price: 0.40, quality: 0.25, reliability: 0.20, capacity: 0.10, solidity: 0.05 }, windowH: [72, 168] as [number, number] },
} as const;

/**
 * v3.5.3 consolidato §1 — mondo permanente senza limite di giocatori. Superficie fisica finita per regione (B, ordine di grandezza
 * ispirato alla realtà europea, ≈ 4 milioni di ha): NPC e giocatori condividono la stessa riserva; un acquisto trasferisce
 * proprietà, non crea superficie. Nessun cap individuale, nessuna riserva NPC percentuale fissa.
 */
export const landReserve = {
  regionHa: {
    sicilia: 177_000, puglia: 380_000, italia_centrale: 250_000, andalusia: 1_600_000, catalogna: 130_000, alentejo: 350_000,
    peloponneso: 500_000, creta: 340_000, macedonia: 140_000, tunisia: 0,
  } as Record<string, number>,
} as const;

/**
 * v3.5.3 consolidato §1.1 R/B — mercato strutturale: domanda finale potenziale per annata, indipendente dal numero di giocatori
 * (esiste anche con zero player). Gli NPC coprono la quota non conquistata dai player, per segmento (cultivar × settore).
 * I prezzi del segmento restano dietro feature flag finché non sono calibrati.
 */
export const structuralMarket = {
  enabled: false,
  oilLitres: 2_250_000_000, tableFinishedTons: 900_000,
  oilDensity: 0.915, tableFinishedYield: 0.80,
  /** riserva di capacità NPC, separata dalla quantità immessa. */
  capacityReserve: 0.15,
  /** B da verificare: domanda finale accessibile 75% reti personali, 15% condivisa ordinaria, 10% grandi gare. */
  accessibleSplit: { personal: 0.75, shared: 0.15, tenders: 0.10 },
  /** P = P_base × (D/O)^ε, clamp. */
  elasticity: 0.65, priceClamp: [0.45, 2.5] as [number, number],
  movingAverageSeasons: 4,
  /** I: correzione massima dell'offerta NPC per annata, quota del fabbisogno del segmento (graduale, nessuna distruzione di asset). */
  maxCorrectionShare: 0.25,
  refreshHours: 3,
} as const;

/**
 * v3.5.3 consolidato §8 R — catalogo attivo di 12 cultivar (quattro per IT/ES/GR, due a vocazione mensa e due olio).
 * Chemlali, Biancolilla e Lecciana solo legacy: nessuna nuova generazione, nessun relabel automatico.
 */
export const cultivarRules = {
  legacy: ['chemlali', 'biancolilla', 'lecciana'] as string[],
  /** R: impianti ammessi per cultivar (T = tradizionale, I = intensivo, S = superintensivo). */
  systems: {
    nocellara: ['traditional'], bella_cerignola: ['traditional'], coratina: ['traditional', 'intensive'], leccino: ['traditional', 'intensive'],
    picual: ['traditional', 'intensive'], arbequina: ['traditional', 'intensive', 'superintensive'], hojiblanca: ['traditional', 'intensive'],
    manzanilla: ['traditional'], koroneiki: ['traditional', 'intensive', 'superintensive'], tsounati: ['traditional'],
    kalamon: ['traditional'], chalkidiki: ['traditional'],
  } as Record<string, string[]>,
  /** R: intensivo e superintensivo esclusivamente olio. */
  oilOnlySystems: ['intensive', 'superintensive'] as string[],
  /** R: il mercato NPC vende solo terreno nudo e uliveto tradizionale. */
  npcOrchardSystems: ['traditional'] as string[],
  /**
   * B §8 — prezzi del fresco (mensa e olio €/kg) e EVO monovarietale €/L a Q90; frazione mensa media nel tradizionale
   * (ipotesi media, non limite rigido); fattore prezzo mensa rispetto alla Nocellara (applicato una sola volta).
   * Valori legacy conservati per leggere e liquidare lotti storici.
   */
  prices: {
    nocellara: { table: 2.25, oil: 1.30, evoQ90: 10.50 }, bella_cerignola: { table: 2.40, oil: 0.65, evoQ90: 7.00 },
    coratina: { table: null, oil: 1.50, evoQ90: 9.00 }, leccino: { table: null, oil: 1.15, evoQ90: 8.50 },
    picual: { table: null, oil: 1.15, evoQ90: 7.50 }, arbequina: { table: null, oil: 0.95, evoQ90: 6.80 },
    hojiblanca: { table: 1.75, oil: 1.05, evoQ90: 7.80 }, manzanilla: { table: 1.65, oil: 0.90, evoQ90: 7.50 },
    koroneiki: { table: null, oil: 1.05, evoQ90: 7.50 }, tsounati: { table: null, oil: 1.15, evoQ90: 8.00 },
    kalamon: { table: 1.90, oil: 1.10, evoQ90: 8.50 }, chalkidiki: { table: 2.00, oil: 0.90, evoQ90: 7.50 },
    biancolilla: { table: null, oil: 1.20, evoQ90: 8.75 }, lecciana: { table: null, oil: 1.10, evoQ90: 8.00 },
  } as Record<string, { table: number | null; oil: number; evoQ90: number }>,
  tableFraction: { nocellara: 0.80, bella_cerignola: 0.85, hojiblanca: 0.70, manzanilla: 0.80, kalamon: 0.80, chalkidiki: 0.85 } as Record<string, number>,
  tablePriceFactor: { nocellara: 1.0, bella_cerignola: 1.1, hojiblanca: 0.85, manzanilla: 0.8, kalamon: 0.95, chalkidiki: 1.0 } as Record<string, number>,
} as const;

/**
 * v3.5.3 consolidato §8 B — quote strutturali di domanda per cultivar, normalizzate separatamente per settore:
 * w = ln(1+q)·k (q in punti percentuali, k = 1,30 per l'Italia, 1 altrove), quota = w/Σw. Gli input q sono stime di
 * rappresentatività di gioco, non statistiche ufficiali. Olio = contributo varietale inclusi i blend.
 */
export const marketShares = {
  q: {
    table: { nocellara: 3, bella_cerignola: 2, coratina: 0, leccino: 0, picual: 0, arbequina: 0, hojiblanca: 28, manzanilla: 22, koroneiki: 0, tsounati: 0, kalamon: 10, chalkidiki: 12 },
    oil: { nocellara: 0.5, bella_cerignola: 0, coratina: 3, leccino: 3, picual: 32, arbequina: 12, hojiblanca: 10, manzanilla: 1, koroneiki: 9, tsounati: 2, kalamon: 1, chalkidiki: 0 },
  } as Record<'table' | 'oil', Record<string, number>>,
  countryWeight: { IT: 1.30 } as Record<string, number>,
  defaultWeight: 1,
} as const;

/** §8 B — impianti. */
export const plantingRules = {
  density: { traditional: 150, intensive: 400, superintensive: 1600 } as Record<string, number>,
  yieldMultiplier: { traditional: 1, intensive: 1.45, superintensive: 2 } as Record<string, number>,
  setupCostHa: { traditional: 2000, intensive: 3500, superintensive: 6000 } as Record<string, number>,
  irrigationCostHa: 3500,
  /** R: irrigazione obbligatoria nel superintensivo, terreno piano. */
  superintensiveRequires: { irrigation: true, slope: 'flat' },
  nurseryAges: { traditional: [1, 10], intensive: [1, 10], superintensive: [1, 3] } as Record<string, [number, number]>,
  firstProduction: { traditional: 3, intensive: 2, superintensive: 2 } as Record<string, number>,
  fullProduction: { traditional: 15, intensive: 9, superintensive: 5 } as Record<string, number>,
  /** master: stress da trapianto, prima annata 1 − 0,025 × (età − 1), seconda metà della perdita, terza nessuna. */
  transplantStressPerYearOfAge: 0.025,
} as const;

/** §8.1 B — prezzi: vivaio per età 1–10 (× moltiplicatore cultivar), uliveto tradizionale esistente €/ha complessivo. */
export const landPrices = {
  bareBasePerHa: 7500,
  nurseryPerTree: [3, 5, 8, 12, 17, 23, 30, 38, 47, 58],
  nurseryMultiplier: { nocellara: 1.15, bella_cerignola: 1.20, coratina: 1.00, leccino: 1.00, picual: 1.00, arbequina: 0.90, hojiblanca: 1.00,
    manzanilla: 1.00, koroneiki: 1.00, tsounati: 1.00, kalamon: 1.10, chalkidiki: 1.10 } as Record<string, number>,
  traditionalOrchardPerHa: [[0, 7500], [1, 14000], [3, 17000], [5, 20000], [7, 23000], [10, 27000], [15, 30000], [40, 30000], [50, 28500], [60, 27000], [80, 24000], [100, 21000]] as Array<[number, number]>,
  /** I: i moltiplicatori di fertilità, acqua e pendenza si applicano alla sola componente terreno; lo stato biologico alla sola componente biologica. */
  biologicalState: { excellent: [1.05, 1.10], good: [1, 1], neglected: [0.75, 0.85], degraded: [0.50, 0.65] } as Record<string, [number, number]>,
  acquisitionFeeRate: 0.02,
} as const;

/** §8.2 B — moltiplicatori di rischio malattie per età e costi colturali medi €/ha (verifica, non tassa forfettaria). */
export const orchardHealth = {
  ageRisk: [[5, 1], [15, 0.85], [30, 1], [40, 1.15], [50, 1.35], [60, 1.60], [80, 2], [100, 2.5], [Infinity, 3]] as Array<[number, number]>,
  /** v3.5.3 consolidato §8: costi colturali a regime (esclusa raccolta) per cultivar e impianto — target da ottenere con interventi veri. */
  careCostHa: {
    nocellara: { traditional: 2600 }, bella_cerignola: { traditional: 2600 }, coratina: { traditional: 2600, intensive: 4600 },
    leccino: { traditional: 2200, intensive: 3200 }, picual: { traditional: 2200, intensive: 3400 },
    arbequina: { traditional: 2600, intensive: 4000, superintensive: 2800 }, hojiblanca: { traditional: 2400, intensive: 3200 },
    manzanilla: { traditional: 2600 }, koroneiki: { traditional: 2300, intensive: 3400, superintensive: 2800 }, tsounati: { traditional: 1700 },
    kalamon: { traditional: 2600 }, chalkidiki: { traditional: 2600 },
  } as Record<string, Partial<Record<'traditional' | 'intensive' | 'superintensive', number>>>,
  harvest: { shakerPerHa: 750, straddlePerHa: 850 },
  /** B: ipotesi di trasporto fino a revisione. */
  transportPerKg: 0.05,
} as const;

/**
 * v3.5.3 consolidato §8.2 — ipotesi del modello finanziario di benchmark (`olive_v353_cultivar.py`), B configurabili.
 * Non è un test integrato: niente malattie per età, logistica, invenduto, finanziamenti, certificazioni, Q effettiva, alternanza.
 */
export const tirModel = {
  /** costo colturale × (base + quota × fattore età di crescita). */
  careBase: 0.45, careGrowthShare: 0.55,
  /** raccolta manuale della mensa: kg/albero → kg/giornata (interpolazione), giornata a 90 €. */
  manualKgPerTree: [18.333, 25.667, 36.667, 46.667, 56.667], manualKgPerDay: [180, 200, 225, 250, 270], manualDayCost: 90,
  /** irrigazione inclusa nell'investimento di ogni nuovo impianto nel benchmark (obbligatoria solo nel superintensivo). */
  irrigationInCapex: true,
  /** rinnovo: età e costo (preparazione + piante età 1 + 1.000 €/ha), terreno e irrigazione conservati. */
  renewAge: { intensive: 45, superintensive: 25 } as Record<string, number>, renewExtraHa: 1000,
  /** valore residuo prudenziale: terreno nudo + min(cap, investito − terreno) × fattore impianto × fattore età, × haircut. */
  residualImprovementCap: 22500, residualFactor: { traditional: 0.85, intensive: 0.65, superintensive: 0.5 } as Record<string, number>, residualHaircut: 0.9,
  adultAge: 30, horizons: [10, 20, 30], discountRate: 0.15,
  scenarios: { bad: { price: 0.85, yield: 0.8, cost: 1.1 }, base: { price: 1, yield: 1, cost: 1 }, good: { price: 1.15, yield: 1.1, cost: 1 } } as Record<string, { price: number; yield: number; cost: number }>,
} as const;

/** §9 B — manutenzione, vita strutturale, usato. */
export const maintenance = {
  categories: {
    agricultural: { wearPerSeason: 5, restoreCostPerSeasonShare: 0.02, life: { seasons: 30 } },
    mill: { wearPerSeason: 4, restoreCostPerSeasonShare: 0.015, life: { hours: 8000 } },
    table: { wearPerSeason: 4, restoreCostPerSeasonShare: 0.015, life: { hours: 10000 } },
    packaging: { wearPerSeason: 3, restoreCostPerSeasonShare: 0.01, life: { hours: 12000 } },
    transport: { wearPerSeason: 5, restoreCostPerSeasonShare: 0.025, life: { seasons: 25 } },
    cold: { wearPerSeason: 2, restoreCostPerSeasonShare: 0.01, life: { seasons: 40 } },
    tank: { wearPerSeason: 1, restoreCostPerSeasonShare: 0.005, life: { seasons: 60 } },
  } as Record<string, { wearPerSeason: number; restoreCostPerSeasonShare: number; life: { hours?: number; seasons?: number } }>,
  /** condizione C → capacità relativa e sovracosto. */
  condition: [[95, 1, 0], [80, 0.95, 0.05], [60, 0.85, 0.10], [40, 0.70, 0.20], [20, 0.50, 0.35], [0, 0, null]] as Array<[number, number, number | null]>,
  /** vita nominale consumata W → malus Q strutturale (frantoio) e capacità; oltre 120% non lavorabile. */
  structural: [[0, 0, 1], [0.80, 0, 1], [0.85, 1, 1], [0.90, 2, 0.98], [0.95, 4, 0.95], [1.00, 7, 0.90], [1.10, 12, 0.80], [1.20, null, 0]] as Array<[number, number | null, number]>,
  warnAt: 0.80,
  decanterKgH: { S: 1500, M: 5000, L: 15000, XL: 40000 } as Record<string, number>,
  /** usato: valore nuovo × curva(W) × C/100 × 0,99^età. */
  usedCurve: [[0, 0.85], [0.10, 0.80], [0.20, 0.75], [0.40, 0.60], [0.60, 0.45], [0.80, 0.25], [0.90, 0.15], [1.00, 0.05], [1.20, 0.02]] as Array<[number, number]>,
  usedAgeFactor: 0.99,
  /** C4 B: ore di lavoro di un'annata a uso normale (frantoio M ≈ 60 h): l'usura riparabile annua si ripartisce su queste ore. */
  normalHoursPerSeason: 60,
  /** C4 I: categoria di ogni macchina, mezzo o contenitore (usura, costo di ripristino, vita strutturale). */
  machineCategory: {
    micro_mill: 'mill', washer: 'mill', oil_crusher: 'mill', malaxer: 'mill', decanter: 'mill', separator: 'mill',
    calibrator: 'table', crusher: 'table', pitter: 'table', grinder: 'table', mixer: 'table',
    bottler: 'packaging', capper_labeler: 'packaging', jar_filler: 'packaging', jar_capper: 'packaging', pasteurizer: 'packaging',
    retail_tray_sealer: 'packaging', bucket_filler: 'packaging', bucket_closer: 'packaging', olive_drum_filler: 'packaging',
    oil_drum_filler: 'packaging', ibc_filler: 'packaging', cartoner: 'packaging',
    oil_silo: 'tank', fiberglass_tank: 'tank', manual_bulk_station: 'none', truck: 'transport',
  } as Record<string, string>,
  /** Macchine di estrazione: il malus Q strutturale del frantoio è il massimo fra queste, non la somma della linea. */
  extractionMachines: ['micro_mill', 'decanter'] as string[],
  /** R: nessun guasto casuale frequente (§9). I guasti del catalogo v3.0 restano disattivati. */
  randomBreakdowns: false,
  /** B: ore di fermo del ripristino a C 100. */
  restoreHours: 2,
  /** B: il ritiro NPC dell'usato paga questa quota del valore d'usato; il rivenditore lo rivende al valore pieno (nessun profitto circolare). */
  npcBuyBackShare: 0.80,
} as const;

/** §10 B — traguardi una tantum (premi separati dai ricavi operativi). */
export const achievements = {
  revenue: { thresholds: [100_000, 500_000, 1_000_000, 5_000_000, 10_000_000, 50_000_000, 100_000_000], prizes: [2500, 7500, 15000, 40000, 75000, 200000, 350000] },
  ownHarvestTons: { thresholds: [10, 100, 1000], prizes: [1500, 5000, 20000] },
  oilLitres: { thresholds: [10_000, 100_000, 1_000_000], prizes: [2500, 10000, 50000] },
  packagesSold: { thresholds: [100_000, 1_000_000], prizes: [15000, 60000] },
  firstEvoQ90: { prize: 2500 }, firstEvoQ95: { prize: 5000 },
  tenConsecutiveQ90: { prize: 15000 },
  activeCustomers: { thresholds: [10, 50, 100], prizes: [2500, 10000, 20000] },
  consecutiveProfitSeasons: { threshold: 10, prize: 25000 },
  seasonsWithoutInsolvency: { threshold: 20, prize: 50000 },
  /** I: lotto significativo per i traguardi di qualità (anti-frazionamento). */
  significantLotLitres: 500,
} as const;

/**
 * v3.5.3 consolidato §13 R/B — logistica automatica: il trasporto è sempre a carico di chi compra; distanza di gioco fra gli hub
 * (deterministica, visibile); nessun autista, carburante o percorso. Tempi reali al minuto, indipendenti dai tick di 20 minuti.
 */
export const logistics = {
  /** Tariffa agricola (conferimenti diretti locali e trasferimenti dei propri uliveti): fino a km → €/kg e minuti reali. */
  agricultural: [[0, 0, 1], [10, 0.005, 2], [30, 0.010, 5], [60, 0.020, 10], [100, 0.030, 15], [200, 0.045, 20]] as Array<[number, number, number]>,
  /** Oltre questa distanza si usa il preventivo commerciale. */
  agriculturalMaxKm: 200,
  /** Tariffa commerciale €/pallet interpolata ai nodi di distanza (km); oltre l'ultimo nodo tariffa continentale. */
  palletPriceNodes: [[50, 15], [150, 25], [300, 40], [600, 60], [1000, 85], [1500, 110], [2500, 150], [3500, 200]] as Array<[number, number]>,
  /** Tempo reale per fascia commerciale: fino a km → minuti. */
  commercialMinutes: [[50, 2], [150, 5], [300, 10], [600, 30], [1000, 60], [1500, 120], [2500, 240], [Infinity, 360]] as Array<[number, number]>,
  /**
   * Quantità per pallet per formato (B). Valori di esempio del §13; per gli SKU non elencati si usa il riferimento della loro
   * unità (I, da definire SKU per SKU prima del freeze): packaging vuoto 1.200 pezzi, cartoni 500, altri prodotti a peso 600 kg.
   */
  palletCapacity: {
    olive_fresh: 480, oil_ibc_1000: 1000, oil_bulk: 1000, oil_bottle: 600, oil_tin_5: 800, red_drum: 600, bucket_5: 500, bucket_10: 600, bucket_15: 600,
    jar_500: 480, jar_1000: 600,
  } as Record<string, number>,
  defaultPalletCapacity: { kg: 600, l: 1000, packagingUnits: 1200, cartons: 500 },
  refrigeratedSurcharge: 0.30,
  /** Portale fornitori: moltiplicatore sul listino e distanza tipica (km) del fornitore rispetto allo stabilimento (I). */
  supplierTiers: {
    local: { name: 'Locale', priceFactor: 1.15, km: 20 },
    regional: { name: 'Regionale', priceFactor: 1.00, km: 120 },
    national: { name: 'Nazionale', priceFactor: 0.95, km: 600 },
    producer: { name: 'Produttore diretto', priceFactor: 0.90, km: 900 },
    international: { name: 'Internazionale', priceFactor: 0.85, km: 1800 },
  } as Record<string, { name: string; priceFactor: number; km: number }>,
  /** Mezzi propri facoltativi: costo operativo pari al 50% del conto terzi (più manutenzione §9); ritorno del mezzo = stesso tempo. */
  ownVehicleCostShare: 0.5,
} as const;

/** Versione della configurazione v3.5.3 (cambia con ogni ritaratura dei B). */
export const V353_CONFIG_VERSION = '3.5.3-c4';
