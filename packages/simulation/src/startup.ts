import {
  TABLE_ELIGIBLE_CALIBRES, bulkReferences, OIL_ORIGINS, cultivarOilOrigin, cultivarTraits, cultivars, farmOperations, freshMarket, harvestCrew, harvestMethods,
  machineInstallation, machineSpec, manualWork, npcDemand, officialMarket, officialPriceParams, officialOliveCategories, operationCosts, packagingCatalog,
  processes, regions, starterKit, tableCommerce, tableOliveContainers, tableTreatments, worldRules,
} from '@olive/balance';
import { ageFactor, calibreMassShares } from './agriculture';
import { quoteFacility, requiredAreaM2 } from './industry';
import { lognormalMeanOne, uniform, uniformBetween } from './rng';

/**
 * Fase 4 v3.5.1 §6.4 / §10.3 — bilancio economico della prima annata di startup (10 ha + €250.000).
 * Modello aggregato e deterministico per seme: legge prezzi, costi, rese, capacità e finestre dal
 * catalogo versionato (`@olive/balance`) e riusa le funzioni del motore (calibri per massa, età,
 * dimensionamento fabbricati). Non sostituisce il backtest multiplayer del gate §10.3: serve a vedere
 * se la startup regge, dove si immobilizza la cassa e quali coefficienti B pesano di più.
 *
 * Ogni ipotesi che non viene dal catalogo è dichiarata in `assumptions` con tag B/I.
 */

export type StrategyCode = 'fresh' | 'bases_stock' | 'integrated_horeca' | 'mill' | 'integrated_npc';

export interface StartupConfig {
  regionCode: string;
  cultivarCode: string;
  hectares: number;
  treeAge: number;
  harvest: { method: 'manual' | 'assisted'; crew: number };
  /** Piano colturale (B, interventi per annata). */
  care: { fertilization: number; treatments: number; mulching: number; pruningShare: number };
  /** Quota venduta dei prodotti a stock/commessa entro l'annata (B; il resto resta a magazzino al costo). */
  sellThrough: number;
  /** Fattore di mercato sui listini trasformati (catalogo 0,85–1,15). */
  marketFactor: number;
  /** Prezzo dell'olio sfuso EVO €/L usato per il frantoio. */
  oilPriceL: number;
  /** Qualità minima richiesta dalle commesse HoReCa (definisce il fattore qualità). */
  horecaMinQuality: number;
  /** Formato secchiello (kg) per HoReCa. */
  bucketKg: 5 | 10 | 15;
  /** NPC: anticipo e quota di cassa residua destinata ai conferimenti. */
  npc: { advance: number; cashShare: number; tableShare: number };
  /**
   * Mercato. price_taker: il giocatore da solo non muove prezzi né esaurisce la domanda.
   * symmetric: tutti gli attivi hanno lo stesso starter kit e la stessa strategia; pool del fresco
   * (quota di sistema), prezzo ufficiale (elasticità 0,65, clamp) e domanda finale per 1.000 attivi
   * del catalogo, scalati con N_effective (minimo di catalogo) e divisi fra gli attivi.
   */
  market: { mode: 'price_taker' | 'symmetric'; activePlayers: number };
}

export function defaultStartupConfig(): StartupConfig {
  const region = 'sicilia';
  return {
    regionCode: region,
    cultivarCode: starterKit.cultivarByRegion[region]!,
    hectares: starterKit.orchard.hectares,
    treeAge: starterKit.orchard.age,
    harvest: { method: 'manual', crew: harvestCrew.manual.standardCrew },
    care: { fertilization: 1, treatments: 2, mulching: 1, pruningShare: 0.5 },
    sellThrough: 1,
    marketFactor: 1,
    // Decisione del 27/11/2026: prezzo dell'olio secondo la cultivar dello starter kit.
    oilPriceL: Number(OIL_ORIGINS[cultivarOilOrigin[starterKit.cultivarByRegion[region]!] ?? 'italiana'].evo),
    horecaMinQuality: 76,
    bucketKg: 10,
    npc: { advance: 0.5, cashShare: 0.5, tableShare: 0.8 },
    market: { mode: 'price_taker', activePlayers: 1000 },
  };
}

export interface Draw {
  /** Fattore di annata sulla produzione (meteo, alternanza, rischi). */
  yieldFactor: number;
  /** Fattore sul peso mediano del frutto (sposta i calibri). */
  fruitWeightFactor: number;
  /** Punti di Q mensa persi per salute/maturazione. */
  qTablePenalty: number;
  marketFactor: number;
  sellThrough: number;
}

export const NEUTRAL_DRAW: Draw = { yieldFactor: 1, fruitWeightFactor: 1, qTablePenalty: 0, marketFactor: 1, sellThrough: 1 };

/** B: distribuzioni dell'annata per il Monte Carlo (dichiarate nel report). */
export const DRAW_MODEL = {
  yieldSigma: 0.15, riskProbability: 0.15, riskLossRange: [0.10, 0.40] as const,
  fruitWeightRange: [0.9, 1.1] as const, qTablePenaltyRange: [0, 8] as const,
  marketRange: [0.85, 1.15] as const, sellThroughRange: [0.7, 1.0] as const,
};

export function drawFor(seed: string, i: number): Draw {
  const k = `${seed}:${i}`;
  const risk = uniform(`${k}:risk`) < DRAW_MODEL.riskProbability ? 1 - uniformBetween(`${k}:loss`, ...DRAW_MODEL.riskLossRange) : 1;
  return {
    yieldFactor: Math.min(1.35, lognormalMeanOne(`${k}:yield`, DRAW_MODEL.yieldSigma) * risk),
    fruitWeightFactor: uniformBetween(`${k}:w`, ...DRAW_MODEL.fruitWeightRange),
    qTablePenalty: uniformBetween(`${k}:q`, ...DRAW_MODEL.qTablePenaltyRange),
    marketFactor: uniformBetween(`${k}:m`, ...DRAW_MODEL.marketRange),
    sellThrough: uniformBetween(`${k}:s`, ...DRAW_MODEL.sellThroughRange),
  };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const sum = (o: Record<string, number>) => Object.values(o).reduce((s, v) => s + v, 0);
const priceOf = (code: string, size: string) => Number(machineSpec(code, size)!.price);
const installPct = (code: string) => Number(machineInstallation.classes[machineInstallation.machineClass[code] ?? 'simple'].pct);
const opFactor = (code: string, size: string) => Number(machineSpec(code, size)!.costFactor);

export interface SeasonResult {
  strategy: StrategyCode;
  harvestKg: number;
  qTable: number;
  massKg: Record<string, number>;
  capex: Record<string, number>;
  opex: Record<string, number>;
  revenue: Record<string, number>;
  /** Merce prodotta e non venduta nell'annata, al costo variabile (non è cassa). */
  inventoryAtCost: number;
  depreciation: number;
  ebit: number;
  tax: number;
  netIncome: number;
  /** Cassa minima toccata: capitale − investimenti − costi prima degli incassi. */
  cashTrough: number;
  cashEnd: number;
  roiOnCapital: number;
  capacity: Record<string, number | string | boolean>;
  warnings: string[];
}

/** Limite teorico §6.4: floor(cassa / (prezzo × anticipo + costo successivo per kg)), in kg. */
export const npcFundingLimitKg = (cash: number, price: number, advance: number, nextCostPerKg: number) =>
  Math.floor(cash / (price * advance + nextCostPerKg));

/** Una annata della startup con una strategia e un'estrazione. */
export function simulateSeason(cfg: StartupConfig, strategy: StrategyCode, d: Draw = NEUTRAL_DRAW): SeasonResult {
  const warnings: string[] = [];
  const region = regions.find((r) => r.code === cfg.regionCode)!;
  const wage = region.wageIndex / 100;
  const cv = cultivars.find((c) => c.code === cfg.cultivarCode)!;
  const traits = cultivarTraits[cv.code]!;
  const capital = Number(worldRules.initialCapital);
  const capex: Record<string, number> = {};
  const opex: Record<string, number> = {};
  const revenue: Record<string, number> = {};
  const capacity: SeasonResult['capacity'] = {};
  const mass: Record<string, number> = {};
  let depreciation = 0;
  let inventoryAtCost = 0;
  const buy = (key: string, code: string, size: string, n = 1) => {
    const p = priceOf(code, size) * n * (1 + installPct(code));
    capex[key] = r2((capex[key] ?? 0) + p);
    depreciation += p / machineSpec(code, size)!.lifespanSeasons;
  };

  // 1. Uliveto proprio (starter kit): produzione, cure, raccolta.
  const harvestKg = cfg.hectares * cv.yieldKgHa * ageFactor('traditional', cfg.treeAge) * d.yieldFactor;
  mass.harvest = harvestKg;
  const cost = (code: string) => Number(operationCosts.find((o) => o.code === code)!.total);
  opex.care = r2(cfg.hectares * (cfg.care.fertilization * cost('fertilization') + cfg.care.treatments * cost('treatment')
    + cfg.care.mulching * cost('mulching') + cfg.care.pruningShare * cost('pruning_ordinary')));
  const hm = harvestMethods.find((m) => m.code === cfg.harvest.method)!;
  const harvestCapKgH = cfg.harvest.method === 'manual'
    ? cfg.harvest.crew * harvestCrew.manual.realKgPerWorkerHour * harvestCrew.manual.workHoursPerGameHour : hm.capacityKgH;
  opex.harvest = r2(harvestKg * (Number(hm.labor) * wage + Number(hm.materials) + Number(hm.machinery))
    + (cfg.harvest.method === 'manual' ? cfg.harvest.crew * Number(harvestCrew.manual.adminPerWorker) : 0));
  const tableWindowH = (Number(farmOperations.harvest.windowTable[1]) - Number(farmOperations.harvest.windowTable[0])) * 24;
  const harvestHours = harvestKg / harvestCapKgH;
  capacity.harvestHours = r2(harvestHours);
  capacity.tableWindowHours = r2(tableWindowH);
  const tableHarvestableShare = Math.min(1, tableWindowH / harvestHours);
  if (tableHarvestableShare < 1) warnings.push(`Raccolta: ${harvestHours.toFixed(1)} h contro ${tableWindowH.toFixed(1)} h di finestra mensa; solo ${(tableHarvestableShare * 100).toFixed(0)}% raccoglibile da mensa`);

  // 2. Qualità e calibri (lognormale troncata del motore, per massa).
  const qTable = Math.max(1, traits.qualityTable + hm.tableQualityDelta - d.qTablePenalty);
  const shares = calibreMassShares(Number(cv.meanFruitWeightG) * d.fruitWeightFactor, Number(traits.fruitWeightSigma));
  const eligible = qTable >= 50 && traits.tableSuitable;
  const tableKg = eligible ? harvestKg * tableHarvestableShare * TABLE_ELIGIBLE_CALIBRES.reduce((s, c) => s + (shares[c] ?? 0), 0) : 0;
  const oilKg = harvestKg - tableKg;
  mass.tableEligible = tableKg; mass.oilCategory = oilKg;
  const doKg = eligible ? harvestKg * tableHarvestableShare * tableTreatments.do.recommendedCalibres.reduce((s, c) => s + (shares[c] ?? 0), 0) : 0;
  const svKg = tableKg - doKg;
  const priceTable = Number(freshMarket.categories[0].basePrice);
  const transport = Number(officialMarket.transportPerKg);
  // Mercato simmetrico: N_effective con il minimo di catalogo; ogni attivo ha la stessa offerta.
  const sym = cfg.market.mode === 'symmetric';
  const nEff = Math.max(officialPriceParams.minEffectivePlayers, cfg.market.activePlayers);
  const perPlayer = (per1000: number) => per1000 * nEff / 1000 / cfg.market.activePlayers;
  const freshPrice = (cat: 0 | 1, supplyKgPerPlayer: number) => {
    const c = freshMarket.categories[cat]; const base = Number(c.basePrice);
    if (!sym || supplyKgPerPlayer <= 0) return base;
    const ref = perPlayer(c.referenceTonsPer1000 * 1000);
    const f = Math.min(Number(officialPriceParams.clampMax), Math.max(Number(officialPriceParams.clampMin), (ref / supplyKgPerPlayer) ** Number(officialPriceParams.elasticityExponent)));
    return base * f;
  };
  /** kg che il pool di sistema compra a ogni attivo (quota del riferimento, catalogo). */
  const freshPool = (cat: 0 | 1) => sym ? perPlayer(freshMarket.categories[cat].referenceTonsPer1000 * 1000) * Number(officialMarket.buyBudgetShare) : Infinity;
  /** Quota vendibile di un prodotto finito: domanda finale per attivo / produzione. */
  const demandShare = (families: string[], producedKg: number) => {
    if (!sym || producedKg <= 0) return 1;
    const dem = families.reduce((t, f) => t + perPlayer(Object.values((npcDemand.per1000 as Record<string, Record<string, number>>)[f] ?? {}).reduce((a, b) => a + b, 0)), 0);
    return Math.min(1, dem / producedKg);
  };
  const sellFreshOil = (kg: number) => {
    const sold = Math.min(kg, freshPool(1));
    if (sold < kg) warnings.push(`Pool di sistema olive da olio: venduti ${Math.round(sold)} kg su ${Math.round(kg)}`);
    revenue.freshOil = r2((revenue.freshOil ?? 0) + sold * freshPrice(1, kg));
    opex.freshTransport = r2((opex.freshTransport ?? 0) + sold * transport);
    capacity.unsoldFreshOilKg = r2(kg - sold);
  };

  if (strategy === 'fresh') {
    const sold = Math.min(tableKg, freshPool(0));
    if (sold < tableKg) warnings.push(`Pool di sistema olive da mensa: venduti ${Math.round(sold)} kg su ${Math.round(tableKg)}`);
    capacity.freshTablePrice = r2(freshPrice(0, tableKg));
    revenue.freshTable = r2(sold * freshPrice(0, tableKg));
    opex.freshTransport = r2(sold * transport);
    capacity.unsoldFreshTableKg = r2(tableKg - sold);
    sellFreshOil(oilKg);
  } else if (strategy === 'mill') {
    // Microfrantoio integrato: tutto a olio, EVO sfuso.
    buy('micro_mill', 'micro_mill', 'M');
    const litres = harvestKg * Number(cv.oilYield) / 0.915;
    mass.oilLitres = litres;
    opex.milling = r2(harvestKg * (Number(processes.milling.labor) + Number(processes.milling.other)) * opFactor('micro_mill', 'M'));
    const silos = Math.ceil(litres / 10000);
    buy('oil_silo', 'oil_silo', 'M', silos);
    capacity.oilSilosM = silos;
    capacity.millHours = r2(harvestKg / machineSpec('micro_mill', 'M')!.capacity);
    const st = Math.min(d.sellThrough, demandShare(['oil'], litres));
    capacity.sellThrough = Number(st.toFixed(4));
    const sold = litres * st;
    revenue.oilBulk = r2(sold * cfg.oilPriceL * d.marketFactor);
    inventoryAtCost += (litres - sold) * (opex.milling / litres);
    const area = requiredAreaM2(['micro_mill', ...Array(silos).fill('oil_silo')], 0);
    const fq = quoteFacility({ buildingCode: 'food_plant', coveredM2: Math.max(50, Math.ceil(area / 10) * 10), storageM2: 0 });
    capex.facility = r2(fq.total.toNumber());
    depreciation += fq.buildingCost.toNumber() / 30;
  } else {
    // Basi DO/SV (§8): crivellatura in stabilimento, DO in fusti rossi, SV in silos PRFV.
    let npcTableKg = 0; let npcInvoice = 0;
    const calSize = 'S';
    buy('calibrator', 'calibrator', calSize);
    const crivKg = tableKg;
    opex.calibration = r2(crivKg * (Number(processes.calibration.labor) + Number(processes.calibration.other)) * opFactor('calibrator', calSize));
    sellFreshOil(oilKg);

    const runBases = (doIn: number, svIn: number) => {
      const drum = tableOliveContainers.drums.find((x) => x.nominal === 220)!;
      const doMature = doIn * Number(processes.treatment_do.yield);
      const svMature = svIn * Number(processes.treatment_sv.yield);
      const drums = Math.ceil(doMature / drum.usefulKg!);
      const tanks = svIn > 0 ? tanksFor(svIn) : [];
      return { doMature, svMature, drums, tanks, drumPrice: Number(drum.price) };
    };
    // Conferimenti NPC (§6.4): categoria mensa intera, entro la cassa residua dopo la propria annata.
    if (strategy === 'integrated_npc') {
      const own = simulateSeason(cfg, 'integrated_horeca', d);
      const residual = own.cashTrough;
      const budget = Math.max(0, residual * cfg.npc.cashShare);
      const nextCost = 0.65; // §6.4 esempio: costo successivo ipotetico €/kg (B)
      const limit = npcFundingLimitKg(budget, priceTable, cfg.npc.advance, nextCost);
      npcTableKg = limit;
      npcInvoice = npcTableKg * priceTable;
      capacity.npcBudget = r2(budget);
      capacity.npcFundingLimitKg = limit;
      opex.npcTable = r2(npcInvoice);
      opex.npcCalibration = r2(npcTableKg / cfg.npc.tableShare * (Number(processes.calibration.labor) + Number(processes.calibration.other)) * opFactor('calibrator', calSize));
      mass.npcTable = npcTableKg;
    }
    const sysShares = shares; // stessa distribuzione per gli NPC della zona (stessa cultivar regionale, I)
    const eligibleShare = TABLE_ELIGIBLE_CALIBRES.reduce((s, c) => s + (sysShares[c] ?? 0), 0);
    const npcDo = npcTableKg * tableTreatments.do.recommendedCalibres.reduce((s, c) => s + (sysShares[c] ?? 0), 0) / eligibleShare;
    const npcSv = npcTableKg - npcDo;
    const b = runBases(doKg + npcDo, svKg + npcSv);
    mass.doMature = b.doMature; mass.svMature = b.svMature;
    capex.drums = r2(b.drums * b.drumPrice);
    for (const t of b.tanks) buy(`prfv_${t}`, 'fiberglass_tank', t);
    capacity.drums = b.drums;
    capacity.prfv = b.tanks.join('+') || '—';
    opex.washing = r2((doKg + svKg + npcDo + npcSv) * 0.030);
    opex.treatment = r2((doKg + npcDo) * Number(processes.treatment_do.budgetPerFreshKg) + (svKg + npcSv) * Number(processes.treatment_sv.budgetPerFreshKg));
    opex.containerLoading = r2((doKg + svKg + npcDo + npcSv) / manualWork.transferKgPerHour * Number(manualWork.hourlyRate) * wage);
    capacity.doHours = processes.treatment_do.batchHours; capacity.svHours = processes.treatment_sv.batchHours;
    // Calibro medio pesato delle basi per il listino a stock (§9.2: coefficienti specifici per calibro).
    const avgFactor = (codes: readonly string[]) => {
      const tot = codes.reduce((s, c) => s + (sysShares[c] ?? 0), 0);
      return tot > 0 ? codes.reduce((s, c) => s + (sysShares[c] ?? 0) * Number(officialOliveCategories.find((o) => o.code === c)!.transformedFactor), 0) / tot : 1;
    };
    const doCal = avgFactor(tableTreatments.do.recommendedCalibres);
    const svCal = avgFactor(tableTreatments.sv.recommendedCalibres);
    const variableCost = sum(opex) - (opex.care ?? 0) - (opex.harvest ?? 0) - (opex.freshTransport ?? 0);

    if (strategy === 'bases_stock') {
      // Le basi a stock finiscono nella stessa domanda finale (DO: intere+schiacciate; SV: tutte le famiglie SV).
      const stDo = Math.min(d.sellThrough, demandShare(['dolcificata', 'schiacciate'], b.doMature));
      const stSv = Math.min(d.sellThrough, demandShare(['sivigliana', 'denocciolate', 'condite', 'pate'], b.svMature));
      capacity.sellThroughDo = Number(stDo.toFixed(4)); capacity.sellThroughSv = Number(stSv.toFixed(4));
      revenue.doStock = r2(b.doMature * stDo * Number(tableCommerce.prices.dolcificata!.stock) * doCal * d.marketFactor);
      revenue.svStock = r2(b.svMature * stSv * Number(tableCommerce.prices.sivigliana!.stock) * svCal * d.marketFactor);
      const doShare = b.doMature / Math.max(1, b.doMature + b.svMature);
      inventoryAtCost += ((1 - stDo) * doShare + (1 - stSv) * (1 - doShare)) * variableCost;
    } else {
      // Integrato: DO schiacciate (schiacciatrice) e SV denocciolate (denocciolatrice), secchielli su banco manuale.
      buy('crusher', 'crusher', 'S'); buy('pitter', 'pitter', 'S'); buy('bench', 'manual_bulk_station', 'M');
      const crushed = b.doMature * Number(processes.crushing.yield);
      const pitted = b.svMature * Number(processes.pitting.yield);
      mass.schiacciate = crushed; mass.denocciolate = pitted;
      opex.crushing = r2(b.doMature * (Number(processes.crushing.labor) + Number(processes.crushing.other)) * opFactor('crusher', 'S'));
      opex.pitting = r2(b.svMature * (Number(processes.pitting.labor) + Number(processes.pitting.other)) * opFactor('pitter', 'S'));
      const pkg = packagingCatalog.find((p) => p.code.includes(`_bucket_${cfg.bucketKg}_standard`));
      if (!pkg) throw new Error(`Secchiello ${cfg.bucketKg} kg non a catalogo`);
      const units = Math.floor((crushed + pitted) / cfg.bucketKg);
      const perHour = manualWork.units.bucket[cfg.bucketKg]!;
      opex.packaging = r2(units * Number(pkg.price));
      opex.packingLabor = r2(units / perHour * Number(manualWork.hourlyRate) * wage);
      capacity.packingHours = r2(units / perHour);
      capacity.crusherHours = r2(b.doMature / machineSpec('crusher', 'S')!.capacity);
      capacity.pitterHours = r2(b.svMature / machineSpec('pitter', 'S')!.capacity);
      if (Number(capacity.packingHours) > 168) warnings.push(`Banco manuale: ${capacity.packingHours} h di confezionamento oltre le 168 h dell'annata, servono più banchi`);
      if (Number(capacity.pitterHours) > 168) warnings.push(`Denocciolatrice S: ${capacity.pitterHours} h oltre le 168 h dell'annata`);
      const qf = Number(tableCommerce.qualityFactors.find(([q]) => cfg.horecaMinQuality >= q)![1]);
      if (qTable < cfg.horecaMinQuality) warnings.push(`Q mensa ${qTable.toFixed(0)} sotto la qualità minima ${cfg.horecaMinQuality} delle commesse`);
      const disc = Number(tableCommerce.discountFactor);
      const commercial = Number(tableCommerce.commercial.marketing) + Number(tableCommerce.commercial.distribution);
      const svClass = Number(tableCommerce.classes.medie!.factor) * 0.75 + Number(tableCommerce.classes.piccole!.factor) * 0.25;
      const stDo = Math.min(d.sellThrough, demandShare(['schiacciate'], crushed));
      const stSv = Math.min(d.sellThrough, demandShare(['denocciolate'], pitted));
      capacity.sellThroughDo = Number(stDo.toFixed(4)); capacity.sellThroughSv = Number(stSv.toFixed(4));
      const doRev = crushed * stDo * Number(tableCommerce.prices.schiacciate!.horeca) * Number(tableCommerce.classes.grandi!.factor) * qf * disc * d.marketFactor;
      const svRev = pitted * stSv * Number(tableCommerce.prices.denocciolate!.horeca) * svClass * qf * disc * d.marketFactor;
      revenue.horecaSchiacciate = r2(doRev); revenue.horecaDenocciolate = r2(svRev);
      opex.commercial = r2((doRev + svRev) * commercial);
      const doShare = crushed / Math.max(1, crushed + pitted);
      inventoryAtCost += ((1 - stDo) * doShare + (1 - stSv) * (1 - doShare)) * (sum(opex) - (opex.care ?? 0) - (opex.harvest ?? 0) - (opex.freshTransport ?? 0) - (opex.commercial ?? 0));
    }
    // Stabilimento alimentare: macchine + magazzino per fusti pieni (300 kg/m², catalogo).
    const refs = ['calibrator:S', ...b.tanks.map((t) => `fiberglass_tank:${t}`), ...(strategy === 'bases_stock' ? [] : ['crusher:S', 'pitter:S', 'manual_bulk_station'])];
    const storageM2 = Math.ceil(b.doMature / 300);
    const area = requiredAreaM2(refs, storageM2);
    const fq = quoteFacility({ buildingCode: 'food_plant', coveredM2: Math.max(50, Math.ceil(area / 10) * 10), storageM2 });
    capex.facility = r2(fq.total.toNumber());
    capacity.facilityM2 = fq.coveredM2;
    depreciation += fq.buildingCost.toNumber() / 30; // I: fabbricato ammortizzato su 30 annate
    depreciation += capex.drums! / 10; // I: fusti su 10 annate
    if (strategy === 'integrated_npc') {
      // Il debito residuo verso gli NPC si salda dagli incassi: entra nella cassa minima solo l'anticipo.
      capacity.npcAdvancePaid = r2(npcInvoice * cfg.npc.advance);
    }
  }

  const capexTotal = sum(capex); const opexTotal = sum(opex); const revTotal = sum(revenue);
  // I: la merce invenduta resta a magazzino al costo variabile, non entra nel risultato come costo.
  const ebit = revTotal - (opexTotal - inventoryAtCost) - depreciation;
  const tax = Math.max(0, ebit) * Number(worldRules.taxRate);
  const net = ebit - tax;
  const deferred = strategy === 'integrated_npc' ? (opex.npcTable ?? 0) * (1 - cfg.npc.advance) : 0;
  const cashTrough = capital - capexTotal - (opexTotal - deferred);
  const cashEnd = capital - capexTotal - opexTotal + revTotal - tax;
  if (cashTrough < 0) warnings.push(`Cassa negativa prima degli incassi: ${Math.round(cashTrough).toLocaleString('it-IT')} €`);
  return {
    strategy, harvestKg: r2(harvestKg), qTable: r2(qTable), massKg: Object.fromEntries(Object.entries(mass).map(([k, v]) => [k, r2(v)])),
    capex, opex, revenue, inventoryAtCost: r2(inventoryAtCost), depreciation: r2(depreciation), ebit: r2(ebit), tax: r2(tax), netIncome: r2(net),
    cashTrough: r2(cashTrough), cashEnd: r2(cashEnd), roiOnCapital: Number((net / capital).toFixed(4)), capacity, warnings,
  };
}

/** Silos PRFV per la massa fresca della sivigliana: il minimo numero di taglie del catalogo che la contiene (I). */
function tanksFor(kg: number): string[] {
  const sizes = (['XL', 'L', 'M', 'S'] as const).map((s) => ({ s, cap: machineSpec('fiberglass_tank', s)!.capacity, price: Number(machineSpec('fiberglass_tank', s)!.price) }));
  // Taglia singola più economica che basta, altrimenti la più grande ripetuta più una di completamento.
  const single = [...sizes].reverse().find((x) => x.cap >= kg);
  if (single) return [single.s];
  const out: string[] = []; let left = kg;
  while (left > sizes[0]!.cap) { out.push('XL'); left -= sizes[0]!.cap; }
  out.push([...sizes].reverse().find((x) => x.cap >= left)!.s);
  return out;
}

export interface MonteCarloSummary {
  strategy: StrategyCode; n: number;
  netIncome: { p10: number; p50: number; p90: number; mean: number };
  cashTrough: { p10: number; p50: number; min: number };
  roi: { p10: number; p50: number; p90: number };
  lossProbability: number;
  negativeCashProbability: number;
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]!; };

export function monteCarlo(cfg: StartupConfig, strategy: StrategyCode, n: number, seed: string): MonteCarloSummary {
  const res = Array.from({ length: n }, (_, i) => simulateSeason(cfg, strategy, drawFor(seed, i)));
  const ni = res.map((r) => r.netIncome); const ct = res.map((r) => r.cashTrough); const roi = res.map((r) => r.roiOnCapital);
  return {
    strategy, n,
    netIncome: { p10: r2(pct(ni, 0.1)), p50: r2(pct(ni, 0.5)), p90: r2(pct(ni, 0.9)), mean: r2(ni.reduce((s, v) => s + v, 0) / n) },
    cashTrough: { p10: r2(pct(ct, 0.1)), p50: r2(pct(ct, 0.5)), min: r2(Math.min(...ct)) },
    roi: { p10: pct(roi, 0.1), p50: pct(roi, 0.5), p90: pct(roi, 0.9) },
    lossProbability: res.filter((r) => r.netIncome < 0).length / n,
    negativeCashProbability: res.filter((r) => r.cashTrough < 0).length / n,
  };
}

/** Stress deterministici richiesti dal §10.3 (resa, raccolto, prezzi, invenduto). */
export function stressScenarios(): Array<{ code: string; label: string; cfg?: Partial<StartupConfig>; draw: Partial<Draw> }> {
  return [
    { code: 'base', label: 'Base (annata media)', draw: {} },
    { code: 'short_crop', label: 'Raccolto scarso −40%', draw: { yieldFactor: 0.6 } },
    { code: 'big_crop', label: 'Raccolto abbondante +30%', draw: { yieldFactor: 1.3 } },
    { code: 'price_down', label: 'Prezzi trasformati −30%', draw: { marketFactor: 0.7 } },
    { code: 'price_up', label: 'Prezzi trasformati +30%', draw: { marketFactor: 1.3 } },
    { code: 'unsold', label: 'Invenduto 30%', draw: { sellThrough: 0.7 } },
    { code: 'small_fruit', label: 'Frutti piccoli (peso −10%)', draw: { fruitWeightFactor: 0.9 } },
    { code: 'assisted', label: 'Raccolta con abbacchiatore', cfg: { harvest: { method: 'assisted', crew: 0 } }, draw: {} },
    { code: 'oil_spec', label: 'Olio EVO a 7,80 €/L (v3.5.1 §10.2)', cfg: { oilPriceL: 7.8 }, draw: {} },
  ];
}

/** Controlli numerici degli esempi della specifica (§6.4, §10.3) ricalcolati con i valori del catalogo. */
export function specChecks() {
  const t = Number(freshMarket.categories[0].basePrice); const o = Number(freshMarket.categories[1].basePrice);
  const farmer = 7000 * 0.8 * t + 7000 * 0.2 * o;
  const limits = [1, 0.5, 0.3, 0.2].map((a) => ({ advance: a, tons: Number((50000 / (t * a + 0.65) / 1000).toFixed(2)) }));
  const oilL = 1000 * 0.19 / 0.915;
  const oilCost = 1000 * o + 1000 * (Number(processes.milling.labor) + Number(processes.milling.other)) + oilL * 0.04;
  const conferment = 25500 * t + 4500 * o;
  return [
    { ref: '§6.4', item: 'Agricoltore 1 ha, 7 t, 80/20: fattura', spec: 14420, model: r2(farmer) },
    ...limits.map((l) => ({ ref: '§6.4', item: `Limite con €50k, anticipo ${l.advance * 100}%`, spec: ({ 1: 17.24, 0.5: 28.17, 0.3: 37.74, 0.2: 45.45 } as Record<number, number>)[l.advance]!, model: l.tons })),
    { ref: '§10.3', item: 'Olio da 1.000 kg, resa 19%: litri', spec: 207.65, model: r2(oilL) },
    { ref: '§10.3', item: 'Olio da 1.000 kg: costo con filtro 0,04 €/L', spec: 1438.31, model: r2(oilCost) },
    { ref: '§10.3', item: 'Conferimento 30 t entrambe: fattura', spec: 63225, model: r2(conferment) },
    { ref: '§10.3', item: 'Crivellatura 30 t a 0,025 €/kg (taglia M)', spec: 750, model: r2(30000 * (Number(processes.calibration.labor) + Number(processes.calibration.other))) },
  ];
}

export const STRATEGIES: Array<{ code: StrategyCode; name: string }> = [
  { code: 'fresh', name: 'Agricoltore: vendita del fresco' },
  { code: 'bases_stock', name: 'Basi DO/SV vendute a stock' },
  { code: 'integrated_horeca', name: 'Integrato: schiacciate e denocciolate HoReCa in secchielli' },
  { code: 'mill', name: 'Microfrantoio: olio EVO sfuso' },
  { code: 'integrated_npc', name: 'Integrato + conferimenti NPC (mensa)' },
];
