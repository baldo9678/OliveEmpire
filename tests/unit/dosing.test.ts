import { describe, expect, it } from 'vitest';
import {
  alternanceFactor, applicationCostPerHa, doseForDensity, effectiveYieldKg, equivalentDose, fertilizerExcessFactor, fertilizerGain,
  maxTreatmentDose, nutritionCurve, organicReservesBonus, treatmentEfficacy, treatmentResiduePenalty,
} from '@olive/simulation';
import { certifications, fertilizers, treatments } from '@olive/balance';

describe('variable-dose fertilizers (v3.0 §7, curve v2.1 §7)', () => {
  it('response saturates: each extra kg adds less', () => {
    const g1 = nutritionCurve('mineral', 1);
    const g2 = nutritionCurve('mineral', 2) - g1;
    const g3 = nutritionCurve('mineral', 3) - nutritionCurve('mineral', 2);
    expect(g1).toBeGreaterThan(g2);
    expect(g2).toBeGreaterThan(g3);
    expect(nutritionCurve('mineral', 50)).toBeLessThanOrEqual(60);
    expect(nutritionCurve('mineral', 50)).toBeCloseTo(60, 6);
  });
  it('splitting an application gives no advantage', () => {
    const once = fertilizerGain('mineral', 0, 2, 1);
    const split = fertilizerGain('mineral', 0, 1, 1) + fertilizerGain('mineral', 1, 2, 1);
    expect(split).toBeCloseTo(once, 9);
  });
  it('outside the product window the effect is halved', () => {
    expect(fertilizerGain('flowering', 0, 1, 0.5)).toBeCloseTo(fertilizerGain('flowering', 0, 1, 2) / 2, 9);
  });
  it('excess over 3 kg/tree reduces yield quadratically, floor 0.5', () => {
    expect(fertilizerExcessFactor(3)).toBe(1);
    expect(fertilizerExcessFactor(5)).toBeCloseTo(0.9, 9);
    expect(fertilizerExcessFactor(7)).toBeCloseTo(0.6, 9);
    expect(fertilizerExcessFactor(20)).toBe(0.5);
    const base = { qPot: 1000, management: 1, alternance: 1, health: 100, climate: 1, pruning: 1, transplant: 1 };
    expect(effectiveYieldKg({ ...base, excess: fertilizerExcessFactor(5) })).toBeCloseTo(900, 6);
  });
  it('same nutrition improvement is worth more kg in a carica year (F_alt multiplies)', () => {
    const base = { qPot: 1000, health: 100, climate: 1, pruning: 1, transplant: 1 };
    const delta = (alt: number) => effectiveYieldKg({ ...base, management: 0.9, alternance: alt }) - effectiveYieldKg({ ...base, management: 0.8, alternance: alt });
    expect(delta(alternanceFactor(90))).toBeGreaterThan(delta(alternanceFactor(10)));
  });
  it('dose is normalised to traditional-equivalent: density brings no free advantage', () => {
    expect(equivalentDose(doseForDensity(1.5, 1600), 1600)).toBeCloseTo(1.5, 9);
    const trad = applicationCostPerHa({ kind: 'fertilization', mode: 'contractor', treesPerHa: 150, dosePerTree: 1.5, unitPrice: '0.80' });
    const sup = applicationCostPerHa({ kind: 'fertilization', mode: 'contractor', treesPerHa: 1600, dosePerTree: doseForDensity(1.5, 1600), unitPrice: '0.80' });
    expect(trad.total.toFixed(2)).toBe('250.00');
    expect(sup.total.toFixed(2)).toBe('250.00');
  });
  it('cost = trees × dose × price + ha × mode tariff', () => {
    const c = applicationCostPerHa({ kind: 'fertilization', mode: 'manual', treesPerHa: 400, dosePerTree: 0.5, unitPrice: '1.20' });
    expect(c.product.toFixed(2)).toBe('240.00');
    expect(c.application.toFixed(2)).toBe('90.00');
  });
  it('organic adds next-season reserves, capped', () => {
    expect(organicReservesBonus({ organic: 1.5 })).toBeCloseTo(3, 9);
    expect(organicReservesBonus({ organic: 10, mineral: 2 })).toBe(6);
    expect(organicReservesBonus({ mineral: 2 })).toBe(0);
  });
  it('BIO: only organic is allowed', () => {
    const forbidden = certifications.bio.forbiddenTreatments as readonly string[];
    for (const f of fertilizers) expect(forbidden.includes(f.code)).toBe(!f.bio);
    expect(forbidden.includes('organic')).toBe(false);
  });
});

describe('variable-dose treatments (v3.0 §7)', () => {
  it('label dose gives the catalogue efficacy, more dose saturates below 0.90', () => {
    for (const t of treatments) expect(treatmentEfficacy(t.code, Number(t.labelDose))).toBeCloseTo(Number(t.efficacy), 9);
    expect(treatmentEfficacy('copper', 0.024)).toBeGreaterThan(0.7);
    expect(treatmentEfficacy('copper', 0.03)).toBeLessThan(0.9);
    expect(treatmentEfficacy('copper', 0.006)).toBeLessThan(0.7 * 0.8);
  });
  it('overdose leaves residues; safety limit is 2.5× label', () => {
    expect(treatmentResiduePenalty('copper', 0.012)).toBe(0);
    expect(treatmentResiduePenalty('copper', 0.018)).toBeCloseTo(0, 9);
    expect(treatmentResiduePenalty('copper', 0.024)).toBeCloseTo(3, 9);
    expect(maxTreatmentDose('copper')).toBeCloseTo(0.03, 9);
  });
  it('label-dose material cost matches the previous fixed tariffs', () => {
    const cost = (code: string) => {
      const t = treatments.find((x) => x.code === code)!;
      return Number(t.pricePerUnit) * Number(t.labelDose) * 150;
    };
    expect(cost('copper')).toBeCloseTo(39.6, 6);
    expect(cost('fly_control')).toBeCloseTo(59.4, 6);
    expect(cost('systemic_fungicide')).toBeCloseTo(69.75, 6);
  });
});

describe('manual harvest crew (owner decision 26/11/2026)', () => {
  it('capacity is linear in people, labor per kg grows with the crew', async () => {
    const { manualHarvestCrew, maxHarvestCrew } = await import('@olive/simulation');
    expect(manualHarvestCrew(12, '0.22')).toEqual({ capacityKgH: 300, laborPerKg: 0.22 });
    const small = manualHarvestCrew(4, '0.22');
    const big = manualHarvestCrew(60, '0.22');
    expect(small.capacityKgH).toBe(100);
    expect(big.capacityKgH).toBe(1500);
    expect(small.laborPerKg).toBeCloseTo(0.22 * (4 / 12) ** 0.2, 9);
    expect(big.laborPerKg).toBeCloseTo(0.22 * 5 ** 0.2, 9);
    expect(small.laborPerKg).toBeLessThan(0.22);
    expect(big.laborPerKg).toBeGreaterThan(0.22);
    expect(maxHarvestCrew(7)).toBe(105);
    expect(maxHarvestCrew(20)).toBe(150);
    expect(maxHarvestCrew(0.1)).toBe(2);
  });
});
