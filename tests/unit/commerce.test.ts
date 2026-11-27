import { describe, expect, it } from 'vitest';
import { networkLevels, processes, treatmentYield } from '@olive/balance';
import {
  administrationCost, awarenessAfter, commercialClassOf, commissionUnitPrice, tableCommissionUnitPrice, tableQualityFactor, D, draftCommission, fundamentalPrice, marketFee, oilGrade, penaltyRateFor, referencePrice,
  reliabilityAfter, specKeyOf, volumeDiscount,
} from '@olive/simulation';

describe('catalogo v3.0 — prezzi fondamentali e di riferimento', () => {
  it('fundamental prices anchor to bulk references and Standard list prices × content, calibre and certification', () => {
    expect(fundamentalPrice('oil_bulk:evo').toString()).toBe('6.2');
    expect(fundamentalPrice('oil_bulk:virgin').toString()).toBe('4.8');
    expect(fundamentalPrice('oil_bulk:evo_premium').toString()).toBe('7.44');
    expect(fundamentalPrice('oil_bottle_500:evo').toString()).toBe('5.5'); // 11 €/l × 0,5
    expect(fundamentalPrice('oil_bottle_500:evo_premium').toString()).toBe('9.5'); // 19 €/l × 0,5
    expect(fundamentalPrice('olive_sivigliana:super_mammouth').gt(fundamentalPrice('olive_sivigliana:medium'))).toBe(true);
    // BIO+DOP +30% una sola volta, non 1,20 × 1,15.
    expect(fundamentalPrice('oil_bulk:evo_bio_dop').toString()).toBe('8.06');
    expect(fundamentalPrice('oil_bulk:evo_bio').toString()).toBe('7.44');
  });
  it('reference price moves at most ±8% per update and stays bounded with an empty side of the book', () => {
    const f = D('2.00');
    expect(referencePrice('2.00', f, 1e6, 0, 100).toFixed(2)).toBe('2.16');
    expect(referencePrice('2.00', f, 0, 1e6, 100).toFixed(2)).toBe('1.84');
    let p = '2.00';
    for (let i = 0; i < 200; i++) p = referencePrice(p, f, 375, 0, 375).toFixed(2);
    // Equilibrio: ln P = ln F + (α/μ)·ln 2 ≈ F × 1,45.
    expect(Number(p)).toBeGreaterThan(2.8);
    expect(Number(p)).toBeLessThan(3.0);
    expect(referencePrice(null, f, 500, 500, 500).toFixed(2)).toBe('2.00');
  });
  it('market fee is 0.5% per side, rounded to the cent', () => {
    expect(marketFee(D('1425.00')).toFixed(2)).toBe('7.13');
  });
});

describe('marketing e commesse (§14, §15, v2.9 §5–§6)', () => {
  it('awareness has diminishing returns and K depends on the network level', () => {
    expect(awarenessAfter(0, 2000, 1)).toBeCloseTo(18.13, 2);
    expect(awarenessAfter(50, 2000, 1)).toBeCloseTo(59.06, 2);
    expect(awarenessAfter(0, 2000, 3)).toBeLessThan(awarenessAfter(0, 2000, 1));
    expect(awarenessAfter(99.9, 1e9, 5)).toBeLessThanOrEqual(100);
  });
  it('reliability is an exponential moving average of delivery outcomes', () => {
    expect(reliabilityAfter(70, 1)).toBeCloseTo(76, 6);
    expect(reliabilityAfter(70, 0.5)).toBeCloseTo(66, 6);
  });
  it('commission drafts are deterministic, within level ranges and the content budget, priced from the segment list', () => {
    const levels = networkLevels as unknown as Array<{ level: number; quantity: number[] }>;
    const a = draftCommission('seed:1', 'oil', 'standard', 6000, 100, levels);
    const b = draftCommission('seed:1', 'oil', 'standard', 6000, 100, levels);
    expect(a).toEqual(b);
    let n = 0;
    for (let i = 0; i < 300; i++) {
      const d = draftCommission(`seed:${i}`, 'sivigliana', 'standard', 5000, 100, levels);
      if (!d) continue;
      n++;
      const range = levels.find((l) => l.level === d.minNetwork)!.quantity;
      expect(d.quantity).toBeGreaterThanOrEqual(range[0]!);
      expect(d.contentQty).toBeLessThanOrEqual(5000 + 1e-6);
      expect(d.unitPrice.gt(0)).toBe(true);
      // v3.5.1 §9.3 (T14): solo classi producibili dalla sivigliana (Medie o Piccole), nessun requisito di segmento.
      expect(['medie', 'piccole']).toContain(d.commercialClass);
      expect(d.categories).toEqual(d.commercialClass === 'medie' ? ['extra_jumbo', 'jumbo', 'extra_large'] : ['large']);
      expect([50, 65, 76, 86, 93]).toContain(d.minQuality);
      expect(d.minReputation).toBe(0);
      expect(d.minDesign).toBe(0);
    }
    expect(n).toBeGreaterThan(0);
    expect(draftCommission('seed:x', 'oil', 'standard', 0.5, 100, levels)).toBeNull(); // budget sotto il minimo
  });
  it('v3.5.1 §9 (T15, T17): DO → Grandi only; patè without class; one class and one quality factor, list prices by channel', () => {
    const levels = networkLevels as unknown as Array<{ level: number; quantity: number[] }>;
    for (let i = 0; i < 100; i++) {
      const d = draftCommission(`do:${i}`, 'dolcificata', 'standard', 1e6, 100, levels);
      if (d) expect(d.commercialClass).toBe('grandi');
      const p = draftCommission(`pt:${i}`, 'pate', 'standard', 1e6, 100, levels);
      if (p) { expect(p.commercialClass).toBeNull(); expect(p.categories).toEqual([]); }
    }
    // Ho.Re.Ca. sfuso DO intere, Grandi, qualità 86, nessuna certificazione, mercato 1, 100 kg: 5,00 × 1,25 × 1,20.
    const u = tableCommissionUnitPrice({ family: 'dolcificata', product: 'olive_dolcificata', channel: 'horeca', classCode: 'grandi', minQuality: 86,
      certification: null, marketFactor: 1, totalContent: 100 });
    expect(u.unitPrice.toFixed(4)).toBe('7.5000');
    expect(tableQualityFactor(49).toString()).toBe('0');
    expect(tableQualityFactor(65).toString()).toBe('1');
    expect(commercialClassOf('large')).toBe('piccole');
    expect(commercialClassOf('medium')).toBeNull(); // Superior mai mensa
  });
  it('owner decision: calibres are recommended, not mandatory — off-recommendation treatments keep a lower yield', () => {
    expect(treatmentYield('do', 'giants')).toEqual({ yield: 0.9, recommended: true });
    expect(treatmentYield('do', 'jumbo')).toEqual({ yield: 0.846, recommended: false });
    expect(treatmentYield('sv', 'large')).toEqual({ yield: 0.85, recommended: true });
    expect(treatmentYield('sv', 'colossal')).toEqual({ yield: 0.799, recommended: false });
  });
  it('Luxury exists only for oil, in retail formats up to 0.75 l, with EVO ≥ 93', () => {
    const levels = networkLevels as unknown as Array<{ level: number; quantity: number[] }>;
    for (const f of ['sivigliana', 'schiacciate', 'denocciolate', 'condite', 'pate'] as const) {
      expect(draftCommission(`lux-${f}`, f, 'luxury', 1e6, 100, levels)).toBeNull();
    }
    for (let k = 0; k < 100; k++) {
      const d = draftCommission(`lux-oil-${k}`, 'oil', 'luxury', 1e6, 100, levels);
      if (!d) continue;
      expect(['oil_bottle_250', 'oil_bottle_500', 'oil_bottle_750']).toContain(d.product);
      expect(d.minQuality).toBe(93);
      expect(d.certification).toBeNull();
    }
  });
  it('volume discount is interpolated on the total contract quantity, capped, and scaled by segment', () => {
    expect(volumeDiscount(100)).toBe(0);
    expect(volumeDiscount(750)).toBeCloseTo(0.045, 9);
    expect(volumeDiscount(200000)).toBeCloseTo(0.40, 9);
    expect(volumeDiscount(1e7)).toBeCloseTo(0.40, 9);
    const base = { family: 'oil' as const, product: 'oil_bottle_500', oilClass: 'evo' as const, categories: [], minQuality: 65, certification: null, marketFactor: 1 };
    const small = commissionUnitPrice({ ...base, segment: 'standard', totalContent: 100 });
    // Standard: qualità minima 65 → fattore 0,90 (i requisiti minimi prevalgono, v3.0 §2).
    expect(small.unitPrice.toString()).toBe('4.95');
    const big = commissionUnitPrice({ ...base, segment: 'standard', totalContent: 10000 });
    expect(big.discount).toBeCloseTo(0.20 * 0.85, 9);
    expect(big.unitPrice.toNumber()).toBeCloseTo(4.95 * (1 - 0.17), 4);
  });
  it('penalty tiers apply on the missing value by delivered share; admin costs are marginal brackets', () => {
    expect(penaltyRateFor(1).toString()).toBe('0');
    expect(penaltyRateFor(0.96).toString()).toBe('0.05');
    expect(penaltyRateFor(0.8).toString()).toBe('0.1');
    expect(penaltyRateFor(0.6).toString()).toBe('0.15');
    expect(penaltyRateFor(0).toString()).toBe('0.2');
    expect(administrationCost(100_000).toString()).toBe('0');
    expect(administrationCost(1_000_000).toFixed(2)).toBe('21500.00');
    expect(administrationCost(5_000_000).toFixed(2)).toBe('206500.00');
    // Continuità alle soglie: nessun salto.
    expect(administrationCost(250_000.01).minus(administrationCost(250_000)).toNumber()).toBeLessThan(0.01);
  });
  it('only conforming semi-finished and finished goods are tradable; oil grade follows quality', () => {
    expect(specKeyOf({ product_code: 'olive_fresh', category_code: 'giants', attributes: {} })).toBeNull();
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: null, attributes: { oilClass: 'lampante' } }, 70)).toBeNull();
    // Decisione del 27/11/2026: origine nella specifica; solo la Nocellara sale ai gradi premium/eccezionale.
    const noc = { oilClass: 'evo', cultivars: ['nocellara'] };
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: null, attributes: noc }, 70)).toBe('oil_bulk:evo@nocellara');
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: null, attributes: noc }, 85.4)).toBe('oil_bulk:evo@nocellara');
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: null, attributes: noc }, 86)).toBe('oil_bulk:evo_premium@nocellara');
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: null, attributes: noc }, 93)).toBe('oil_bulk:evo_exceptional@nocellara');
    // Olive spagnole o un'altra origine: mai premium, qualunque sia la qualità.
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: null, attributes: { oilClass: 'evo', cultivars: ['arbequina'] } }, 95)).toBe('oil_bulk:evo@iberica');
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: null, attributes: { oilClass: 'evo', cultivars: ['biancolilla'] } }, 95)).toBe('oil_bulk:evo@italiana');
    // Miscela: vale l'origine più bassa.
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: null, attributes: { oilClass: 'evo', cultivars: ['nocellara', 'chemlali'] } }, 90)).toBe('oil_bulk:evo@tunisina');
    // Prezzi di riferimento per origine: Nocellara 9,50 (premium 9,79, eccezionale 9,98), italiane 8, spagnole 4,70.
    expect(fundamentalPrice('oil_bulk:evo@nocellara').toString()).toBe('9.5');
    expect(fundamentalPrice('oil_bulk:evo_premium@nocellara').toNumber()).toBeCloseTo(9.79, 2);
    expect(fundamentalPrice('oil_bulk:evo_exceptional@nocellara').toNumber()).toBeCloseTo(9.98, 2);
    expect(fundamentalPrice('oil_bulk:evo@italiana').toString()).toBe('8');
    expect(fundamentalPrice('oil_bulk:evo@iberica').toString()).toBe('4.7');
    expect(fundamentalPrice('oil_bottle_500:evo@nocellara').toNumber()).toBeCloseTo(11 * 9.5 / 8 * 0.5, 2);
    // Commesse: il prezzo segue l'origine richiesta (Nocellara > italiana > spagnola).
    const price = (o: 'nocellara' | 'italiana' | 'iberica') => commissionUnitPrice({ family: 'oil', segment: 'standard', product: 'oil_bulk', oilClass: 'evo', categories: [],
      minQuality: 70, certification: null, marketFactor: 1, totalContent: 100, oilOrigin: o }).unitPrice.toNumber();
    expect(price('nocellara')).toBeGreaterThan(price('italiana'));
    expect(price('italiana')).toBeGreaterThan(price('iberica'));
    expect(price('nocellara') / price('iberica')).toBeCloseTo(9.5 / 4.7, 2);
    expect(specKeyOf({ product_code: 'olive_debittered', category_code: 'colossal', attributes: { conforming: false } })).toBeNull();
    expect(oilGrade('virgin', 99)).toBe('virgin');
  });
});

describe('famiglie mensa e certificazioni (catalogo v3.0)', () => {
  it('chain yields: 1.000 kg → 950 deamarizzate → 850 sivigliana → 697 denocciolate → 669,12 base patè', () => {
    const deb = 1000 * Number(processes.debittering.yield);
    expect(deb).toBeCloseTo(950, 6);
    const siv = deb * Number(processes.fermentation.yield);
    expect(siv).toBeCloseTo(850, 3);
    const pitted = siv * Number(processes.pitting.yield);
    expect(pitted).toBeCloseTo(697, 3);
    expect(pitted * Number(processes.pate.yield)).toBeCloseTo(669.12, 3);
  });

  it('BIO and DOP lots have their own spec; patè has a fixed spec; olive jars keep the calibre', () => {
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: 'evo', attributes: { oilClass: 'evo', bio: true } }, 70)).toBe('oil_bulk:evo@italiana_bio');
    expect(specKeyOf({ product_code: 'oil_bulk', category_code: 'evo', attributes: { oilClass: 'evo', bio: true, dop: true } }, 70)).toBe('oil_bulk:evo@italiana_bio_dop');
    expect(fundamentalPrice('oil_bulk:evo@italiana_bio').toNumber()).toBeCloseTo(9.6, 2);
    expect(specKeyOf({ product_code: 'pate_base', category_code: null, attributes: {} })).toBe('pate_base:base');
    expect(specKeyOf({ product_code: 'denocciolate_jar_300', category_code: 'colossal', attributes: {} })).toBe('denocciolate_jar_300:colossal');
    expect(specKeyOf({ product_code: 'olive_crushed_treated', category_code: 'colossal', attributes: {} })).toBeNull(); // da maturare: non negoziabile
  });

  it('commissions for patè: right products, no calibres, certifications within the configured shares, every draft within budget', () => {
    const levels = [{ level: 1, quantity: [100, 3000] }, { level: 2, quantity: [1000, 10000] }, { level: 3, quantity: [5000, 50000] }, { level: 4, quantity: [10000, 150000] }];
    let cert = 0; let n = 0;
    for (let k = 0; k < 400; k++) {
      const d = draftCommission(`jar-${k}`, 'pate', 'standard', 4800, 100, levels);
      if (!d) continue;
      n++;
      expect(d.contentQty).toBeLessThanOrEqual(4800 + 1e-6);
      expect(d.oilClasses).toEqual([]);
      expect(d.categories).toEqual([]);
      expect(d.product.startsWith('pate_')).toBe(true);
      if (d.certification) cert++;
    }
    expect(n).toBeGreaterThan(0);
    expect(cert / n).toBeLessThan(0.3);
  });
});
