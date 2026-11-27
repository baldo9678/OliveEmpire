import { describe, expect, it } from 'vitest';
import { cropRisks, officialOliveCategories, qualityClasses, qualityClassOf } from '@olive/balance';
import {
  calibreOf, harvestQualityScore,
  ageFactor, alternanceFactor, calibreMassShares, computeTick, decayedQuality, effectiveYieldKg, intervalProbability,
  managementFactor, maturityAt, nEffective, nextReserves, nextTickAt, normalCdf, officialPrice, potentialYieldKg,
  pruningAllowed, pruningFactor, quoteRootedOrchard, rootedTraditionalPricePerTree, smoothPrice, toMoneyString,
  transplantFactor, uniform, rainBetween, requirementMm, waterBalance, waterTerm, catalogCareState, careCostPerHa,
} from '@olive/simulation';

describe('age curve (§6)', () => {
  it('uses nursery points for young traditional trees and the system table otherwise', () => {
    expect(ageFactor('traditional', 3)).toBeCloseTo(0.05);
    expect(ageFactor('traditional', 7)).toBeCloseTo(0.45);
    expect(ageFactor('traditional', 12.5)).toBeCloseTo(0.835); // tra 67% (10) e 100% (15)
    expect(ageFactor('superintensive', 5)).toBe(1);
    expect(ageFactor('superintensive', 20)).toBeCloseTo(0.8);
    expect(ageFactor('intensive', 2)).toBeCloseTo(0.1);
  });
  it('beyond 80 years decays slowly to the floors (v3.5.3: traditional 95% at 100, floor 70%; others 5%)', () => {
    expect(ageFactor('traditional', 90)).toBeCloseTo(0.975);
    expect(ageFactor('traditional', 100)).toBeCloseTo(0.95);
    expect(ageFactor('traditional', 120)).toBeCloseTo(0.9);
    expect(ageFactor('traditional', 200)).toBeCloseTo(0.7);
    expect(ageFactor('intensive', 200)).toBeCloseTo(0.05);
  });
  it('Qpot never explodes with density: per-hectare multiplier, not per tree', () => {
    const trad = potentialYieldKg(1, 6000, 1, 30, 'traditional');
    const sup = potentialYieldKg(1, 6000, 1.75, 6, 'superintensive');
    expect(trad).toBe(6000);
    expect(sup).toBe(10500);
  });
});

describe('yield factors (§7)', () => {
  it('management, alternance and Qeff cap', () => {
    expect(managementFactor({ water: 1, nutrition: 1, vegetativeBalance: 1, soilFertility: 1 })).toBeCloseTo(1);
    expect(managementFactor({ water: 0.5, nutrition: 1, vegetativeBalance: 1, soilFertility: 1 })).toBeCloseTo(0.825);
    expect(alternanceFactor(0)).toBeCloseTo(0.65);
    expect(alternanceFactor(100)).toBeCloseTo(1.25);
    expect(effectiveYieldKg({ qPot: 1000, management: 1, alternance: 1.25, health: 100, climate: 1.1, pruning: 1.45, transplant: 1 })).toBe(1500);
    expect(effectiveYieldKg({ qPot: 0, management: 1, alternance: 1, health: 100, climate: 1, pruning: 1, transplant: 1 })).toBe(0);
  });
  it('reserves create alternance memory: heavy harvest lowers, light harvest raises', () => {
    const base = { water: 1, nutrition: 1, health: 1, qPot: 1000 };
    const afterHeavy = nextReserves({ ...base, reserves: 50, harvestedKg: 1000 });
    const afterLight = nextReserves({ ...base, reserves: 50, harvestedKg: 100 });
    expect(afterHeavy).toBeLessThan(50);
    expect(afterLight).toBeGreaterThan(50);
    expect(nextReserves({ ...base, qPot: 0, reserves: 50, harvestedKg: 0 })).toBe(70);
  });
  it('maturity grows linearly in the ripening window', () => {
    expect(maturityAt(3)).toBe(0);
    expect(maturityAt(4.8)).toBeCloseTo(50);
    expect(maturityAt(6.5)).toBe(100);
  });
});

describe('water requirement (owner decision 25/11/2026)', () => {
  it('per-hectare seasonal requirement grows with density', () => {
    expect(requirementMm('traditional')).toBe(550);
    expect(requirementMm('intensive')).toBe(650);
    expect(requirementMm('superintensive')).toBe(750);
  });
  it('rain is integrated exactly per phase inside the formation window [0; 5,5)', () => {
    expect(rainBetween('sicilia', 1, 0, 5.5)).toBeCloseTo(150 + 90 + 50 + 10 + 20 + 40, 9);
    expect(rainBetween('sicilia', 1, 5.5, 7)).toBe(0); // la pioggia dopo la finestra non conta
    expect(rainBetween('sicilia', 0.5, 0, 1)).toBeCloseTo(75, 9); // annata siccitosa
    expect(rainBetween('sicilia', 1, 0.25, 1.5)).toBeCloseTo(150 * 0.75 + 90 * 0.5, 9);
  });
  it('rain reduces the irrigation needed; irrigation fills the gap; excess gives nothing', () => {
    const start = waterBalance({ system: 'traditional', regionCode: 'sicilia', rainfallMultiplier: 1, rainMm: 0, irrigationMm: 0, dayFraction: 0 });
    expect(start.expectedRainMm).toBeCloseTo(360, 9);
    expect(start.irrigationNeededMm).toBeCloseTo(190, 9); // 1.900 m³/ha
    expect(start.ratio).toBeCloseTo(360 / 550, 9);
    const dry = waterBalance({ system: 'traditional', regionCode: 'sicilia', rainfallMultiplier: 0.7, rainMm: 0, irrigationMm: 0, dayFraction: 0 });
    expect(dry.irrigationNeededMm).toBeCloseTo(550 - 252, 9); // meno pioggia → più irrigazione
    const irrigated = waterBalance({ system: 'traditional', regionCode: 'sicilia', rainfallMultiplier: 1, rainMm: 290, irrigationMm: 190, dayFraction: 3 });
    expect(irrigated).toMatchObject({ ratio: 1, irrigationNeededMm: 0 });
    const over = waterBalance({ system: 'traditional', regionCode: 'sicilia', rainfallMultiplier: 1, rainMm: 290, irrigationMm: 400, dayFraction: 3 });
    expect(over.ratio).toBe(1);
  });
  it('water term in F_management: drought tolerance softens the deficit', () => {
    expect(waterTerm(1, 0)).toBe(1);
    expect(waterTerm(0.65, 0)).toBeCloseTo(0.65, 9);
    expect(waterTerm(0.65, 0.1)).toBeCloseTo(0.685, 9);
  });
});

describe('mid-season purchase: standard care already done (owner decision 25/11/2026)', () => {
  it('only operations whose day has passed are included, with coherent crop state', () => {
    expect(catalogCareState(0.2).done).toHaveLength(0);
    const thu = catalogCareState(3.2);
    expect(thu.done.map((d) => `${d.code}${'treatmentCode' in d ? ':' + d.treatmentCode : ''}`)).toEqual(['fertilization', 'mulching', 'treatment:copper']);
    expect(thu.nutrition).toBeCloseTo(100 - 0.3 * 2.2 * 24, 6); // concimata lunedì, poi decadimento dei giorni di crescita
    expect(thu.formationHours).toBeCloseTo(2.2 * 24, 6);
    expect(thu.prevention.peacock_spot!.untilDay).toBeCloseTo(3.6, 9);
    expect(catalogCareState(6).done).toHaveLength(4);
  });
  it('care is priced as product at reference dose + contractor tariff (v3.0 §7)', () => {
    // minerale 1,5 kg × 150 piante × € 0,80 + € 70/ha contoterzi
    expect(careCostPerHa({ code: 'fertilization', day: '0.5' }, 100).toFixed(2)).toBe('250.00');
    expect(careCostPerHa({ code: 'fertilization', day: '0.5' }, 90).toFixed(2)).toBe('250.00');
    // contro mosca 0,022 × 150 × € 18 + € 65/ha
    expect(careCostPerHa({ code: 'treatment', treatmentCode: 'fly_control', day: '3.6' }, 100).toFixed(2)).toBe('124.40');
  });
});

describe('biennial pruning (R §7)', () => {
  it('cooldown: allowed after two seasons only', () => {
    expect(pruningAllowed(5, null)).toBe(true);
    expect(pruningAllowed(5, 4)).toBe(false);
    expect(pruningAllowed(6, 4)).toBe(true);
  });
  it('current/next factors, decay without pruning, floor 0.50', () => {
    const f = (season: number) => pruningFactor({ season, lastPruningSeason: 10, lastPruningType: 'ordinary', prunedShare: 1 });
    expect(f(10)).toBeCloseTo(0.85);
    expect(f(11)).toBeCloseTo(1.25);
    expect(f(12)).toBeCloseTo(1.0);
    expect(f(13)).toBeCloseTo(0.92);
    expect(f(16)).toBeCloseTo(0.65);
    expect(f(30)).toBeCloseTo(0.5);
  });
  it('partial pruning weights the effect by pruned share (no double effect)', () => {
    expect(pruningFactor({ season: 1, lastPruningSeason: 1, lastPruningType: 'intense', prunedShare: 0.5 })).toBeCloseTo(0.5 * 0.65 + 0.5 * 1);
  });
});

describe('transplant (I §6)', () => {
  it('older nursery trees suffer more, half recovered the second season', () => {
    expect(transplantFactor(1, 1, 1)).toBe(1);
    expect(transplantFactor(1, 1, 9)).toBeCloseTo(0.8);
    expect(transplantFactor(2, 1, 9)).toBeCloseTo(0.9);
    expect(transplantFactor(3, 1, 9)).toBe(1);
  });
});

describe('calibre classification by mass (§7)', () => {
  it('shares sum to 1 (mass conserved) for every cultivar median and sigma (v2.1 §8)', () => {
    for (const [w, sg] of [[8.5, 0.38], [6, 0.42], [5.5, 0.35], [4.5, 0.35], [3.5, 0.3], [2.8, 0.3], [1.8, 0.25], [1.5, 0.25]] as const) {
      const shares = calibreMassShares(w, sg);
      const total = Object.values(shares).reduce((a, b) => a + b, 0);
      expect(total).toBeCloseTo(1, 9);
      expect(Object.keys(shares)).toHaveLength(officialOliveCategories.length - 1);
    }
  });
  it('heavier fruit shifts mass toward lower fruits/kg classes; Mammouth stays rare for Nocellara', () => {
    const big = calibreMassShares(8.5, 0.38);
    const small = calibreMassShares(1.8, 0.25);
    expect(big.super_mammouth! + big.mammouth! + big.super_colossal! + big.colossal!).toBeGreaterThan(0.5);
    expect(small.small!).toBeGreaterThan(0.9);
    const noc = calibreMassShares(6, 0.42);
    expect(noc.super_mammouth! + noc.mammouth!).toBeLessThan(0.2);
    expect(noc.super_mammouth! + noc.mammouth!).toBeGreaterThan(0.02);
  });
  it('classes are contiguous on the continuous calibre: no gaps at decimal values', () => {
    expect(calibreOf(10)).toBe('super_mammouth');       // 100,0 frutti/kg
    expect(calibreOf(9.99)).toBe('mammouth');           // 100,1
    expect(calibreOf(1000 / 110)).toBe('mammouth');     // 110 incluso
    expect(calibreOf(1000 / 110.5)).toBe('super_colossal');
    expect(calibreOf(1000 / 320.4)).toBe('small');
    expect(calibreOf(20)).toBe('super_mammouth');       // < 91 frutti/kg aggregati
  });
  it('quality: potential minus penalties; Nocellara excellent > 85, ordinary near the threshold, never above potential', () => {
    const excellent = harvestQualityScore({ potential: 97, nutrition: 0.85, water: 1, health: 100, vegetative: 0.8, maturity: 0.7, destination: 'table', methodDelta: 0 });
    expect(excellent).toBe(97);
    const ordinary = harvestQualityScore({ potential: 97, nutrition: 0.6, water: 0.68, health: 88, vegetative: 0.6, maturity: 0.8, destination: 'table', methodDelta: -2 });
    expect(ordinary).toBeGreaterThan(75);
    expect(ordinary).toBeLessThan(90);
    const late = harvestQualityScore({ potential: 97, nutrition: 0.85, water: 1, health: 100, vegetative: 0.8, maturity: 1, destination: 'table', methodDelta: 0 });
    expect(late).toBe(82);
    expect(harvestQualityScore({ potential: 98, nutrition: 0.85, water: 1, health: 100, vegetative: 0.8, maturity: 1, destination: 'oil', methodDelta: 0 })).toBe(98);
  });
  it('quality classes (v2.9 §8.1): 85 is not Premium, 86 is; no fresh price factor (v3.5.1 §6.1)', () => {
    expect(qualityClassOf(85).code).toBe('standard_plus');
    expect(qualityClassOf(85.6).code).toBe('premium');
    expect(qualityClassOf(39).code).toBe('unsaleable');
    expect(qualityClassOf(45).code).toBe('low');
    expect(qualityClasses.some((c) => 'freshFactor' in c)).toBe(false);
  });
  it('normal CDF is accurate', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 4);
  });
});

describe('deterioration (§11)', () => {
  it('fresh 100 after 24 h: 48,68 ordinary, 80,57 refrigerated', () => {
    expect(decayedQuality(100, 0.03, 24)).toBeCloseTo(48.68, 2);
    expect(decayedQuality(100, 0.009, 24)).toBeCloseTo(80.57, 2);
  });
});

describe('risk probability scaling (§7)', () => {
  it('summing hourly intervals over the window reproduces P_base (not P_base every hour)', () => {
    for (const r of cropRisks) {
      const p = Number(r.pBase);
      const [s, e] = r.window.map(Number) as [number, number];
      const hours = (e - s) * 24;
      let survive = 1;
      // Ultimo intervallo parziale se la finestra non è un numero intero di ore (come nel motore).
      for (let h = 0; h < hours; h++) survive *= 1 - intervalProbability(p, 1, 1, 0, Math.min(1, hours - h) / hours);
      expect(1 - survive).toBeCloseTo(p, 9);
    }
  });
  it('prevention and susceptibility scale lambda', () => {
    expect(intervalProbability(0.35, 1, 1, 1, 1)).toBe(0);
    expect(intervalProbability(0.35, 1, 2, 0, 1)).toBeCloseTo(1 - 0.65 ** 2, 9);
  });
  it('deterministic RNG: same key same value, different keys differ', () => {
    expect(uniform('w:1:sicilia:hail')).toBe(uniform('w:1:sicilia:hail'));
    expect(uniform('a')).not.toBe(uniform('b'));
  });
});

describe('progressive output (§4 example)', () => {
  // Raccolta 12.000 kg a 2.000 kg/h, frantoio 1.000 kg/h, senza ritardo di avvio.
  const T0 = Date.UTC(2026, 10, 28, 18, 0);
  const min = 60_000;
  it('harvest: 666,667 kg at 18:20, 4.000 kg at 20:00', () => {
    const t1 = computeTick({ workFrom: T0, tickAt: T0 + 20 * min, capacityPerHour: 2000, remainingAuthorized: 12000, limits: [] });
    expect(t1.processable).toBeCloseTo(666.667, 3);
    let done = 0;
    let from = T0;
    for (let k = 1; k <= 6; k++) {
      const at = nextTickAt(T0, k, T0 + 6 * 3600_000);
      done += computeTick({ workFrom: from, tickAt: at, capacityPerHour: 2000, remainingAuthorized: 12000 - done, limits: [] }).processable;
      from = at;
    }
    expect(done).toBeCloseTo(4000, 2);
  });
  it('mill started at 18:20 is limited by olives actually available (no anticipated work)', () => {
    // 18:40: capacità 333,333 kg; olive disponibili 666,667 → 333,333 moliti.
    const m = computeTick({ workFrom: T0 + 20 * min, tickAt: T0 + 40 * min, capacityPerHour: 1000, remainingAuthorized: 12000,
      limits: [{ code: 'input', max: 666.667 }] });
    expect(m.processable).toBeCloseTo(333.333, 3);
    expect(m.bindingLimit).toBeNull();
    const starved = computeTick({ workFrom: T0, tickAt: T0 + 60 * min, capacityPerHour: 1000, remainingAuthorized: 12000,
      limits: [{ code: 'input', max: 100 }] });
    expect(starved).toMatchObject({ processable: 100, bindingLimit: 'input' });
  });
  it('final partial interval processes the exact residual and nothing more', () => {
    const end = T0 + 50 * min; // 1.000 kg a 1.200 kg/h
    expect(nextTickAt(T0, 3, end)).toBe(end);
    const last = computeTick({ workFrom: T0 + 40 * min, tickAt: end, capacityPerHour: 1200, remainingAuthorized: 200, limits: [] });
    expect(last.processable).toBe(200);
  });
  it('full buffer blocks with zero processed', () => {
    const r = computeTick({ workFrom: T0, tickAt: T0 + 20 * min, capacityPerHour: 2000, remainingAuthorized: 5000, limits: [{ code: 'buffer', max: 0 }] });
    expect(r).toMatchObject({ processable: 0, bindingLimit: 'buffer' });
  });
});

describe('official price (§12, §23)', () => {
  // Esempio numerico del §12/§23 (base €1,70, riferimento 1.200 t): verifica della formula.
  const cat = { basePrice: '1.70', referenceTonsPer1000: 1200 };
  const ref = String(cat.referenceTonsPer1000 * 1000);
  it('1.000 active, 600 t vs 1.200 t reference → ~€2,67; 2.400 t → ~€1,08', () => {
    expect(toMoneyString(officialPrice({ basePrice: cat.basePrice, referenceKg: ref, normalizedKg: '600000' }))).toBe('2.67');
    expect(toMoneyString(officialPrice({ basePrice: cat.basePrice, referenceKg: ref, normalizedKg: '2400000' }))).toBe('1.08');
    expect(toMoneyString(officialPrice({ basePrice: cat.basePrice, referenceKg: ref, normalizedKg: ref }))).toBe('1.70');
  });
  it('zero production does not divide by zero and is capped at 2,50×', () => {
    expect(toMoneyString(officialPrice({ basePrice: cat.basePrice, referenceKg: ref, normalizedKg: '0' }))).toBe('4.25');
  });
  it('smoothing limits change per update to ±8%', () => {
    expect(smoothPrice('2.00', officialPrice({ basePrice: '2.00', referenceKg: '100', normalizedKg: '10' })).toFixed(2)).toBe('2.16');
    expect(smoothPrice(null, officialPrice({ basePrice: '2.00', referenceKg: '100', normalizedKg: '100' })).toFixed(2)).toBe('2.00');
  });
  it('N_effective never below the minimum', () => {
    expect(nEffective([])).toBe(100);
    expect(nEffective([3, 5])).toBe(100);
    expect(nEffective([900, 1100])).toBe(1000);
  });
});

describe('rooted orchards (§6)', () => {
  it('traditional: interpolated tree price, land + trees + 2% fee', () => {
    expect(rootedTraditionalPricePerTree(25).toFixed(2)).toBe('150.00'); // v3.5.3: (30.000 − 7.500) / 150
    const q = quoteRootedOrchard({ hectares: 4, fertility: 'medium', water: 'medium', slope: 'moderate', cultivarCode: 'nocellara', systemCode: 'traditional', age: 30 });
    expect(q.trees).toBe(600);
    expect(toMoneyString(q.treesValue)).toBe('90000.00'); // 600 × 150 (listino complessivo uguale per cultivar)
    expect(toMoneyString(q.land.landValue)).toBe('28500.00');
    expect(toMoneyString(q.acquisitionFee)).toBe('2370.00');
    expect(toMoneyString(q.total)).toBe('120870.00');
  });
  it('v3.5.3 A25: il mercato non vende intensivi né superintensivi; adulto tradizionale standard 30.000 €/ha', () => {
    expect(() => quoteRootedOrchard({ hectares: 1, fertility: 'medium', water: 'medium', slope: 'flat', cultivarCode: 'arbequina', systemCode: 'superintensive', age: 10 })).toThrow(/solo uliveti tradizionali/);
    expect(() => quoteRootedOrchard({ hectares: 1, fertility: 'medium', water: 'medium', slope: 'flat', cultivarCode: 'coratina', systemCode: 'intensive', age: 10 })).toThrow(/solo uliveti tradizionali/);
    const q = quoteRootedOrchard({ hectares: 1, fertility: 'medium', water: 'medium', slope: 'flat', cultivarCode: 'nocellara', systemCode: 'traditional', age: 30 });
    expect(q.land.landValue.div(1.10).plus(q.treesValue).toFixed(2)).toBe('30000.00'); // terreno base 7.500 + 22.500 di componente biologica
    expect(() => quoteRootedOrchard({ hectares: 1, fertility: 'medium', water: 'medium', slope: 'flat', cultivarCode: 'chemlali', systemCode: 'traditional', age: 30 })).toThrow();
  });
  it('rejects ages outside the catalog and incompatible systems', () => {
    expect(() => quoteRootedOrchard({ hectares: 1, fertility: 'medium', water: 'medium', slope: 'flat', cultivarCode: 'coratina', systemCode: 'traditional', age: 9 })).toThrow();
    expect(() => quoteRootedOrchard({ hectares: 1, fertility: 'medium', water: 'medium', slope: 'flat', cultivarCode: 'coratina', systemCode: 'superintensive', age: 10 })).toThrow();
  });
});
