import { describe, expect, it } from 'vitest';
import {
  bottlesFromLitres, classifyOil, oilFromOlives, processQuality, quoteFacility, requiredAreaM2, requiredPowerKw, tableOliveYield, toMoneyString,
} from '@olive/simulation';

describe('facility sizing (§9)', () => {
  it('manual example: mill + 2 silos + bottler = 66 m² of machines → minimum 110 m²', () => {
    expect(requiredAreaM2(['micro_mill', 'oil_silo', 'oil_silo', 'bottler'], 0)).toBe(110);
  });
  it('manual example: 150 m² food plant €67.500 + land 225 m² €5.625; with €78.000 machines = €151.125', () => {
    const q = quoteFacility({ buildingCode: 'food_plant', coveredM2: 150, storageM2: 0 });
    expect(q.landM2).toBe(225);
    expect(toMoneyString(q.buildingCost)).toBe('67500.00');
    expect(toMoneyString(q.landCost)).toBe('5625.00');
    expect(toMoneyString(q.total.plus(40000 + 2 * 7000 + 24000))).toBe('151125.00');
  });
  it('dedicated storage area is counted once, power is checked separately', () => {
    expect(requiredAreaM2(['calibrator'], 40)).toBe(Math.ceil(15 * 1.35 + 20 + 40));
    expect(requiredPowerKw(['micro_mill', 'bottler', 'capper_labeler'])).toBe(24);
  });
  it('rejects below 50 m², non-10 steps, storage larger than the building', () => {
    expect(() => quoteFacility({ buildingCode: 'food_plant', coveredM2: 40, storageM2: 0 })).toThrow();
    expect(() => quoteFacility({ buildingCode: 'food_plant', coveredM2: 155, storageM2: 0 })).toThrow();
    expect(() => quoteFacility({ buildingCode: 'warehouse', coveredM2: 100, storageM2: 90 })).toThrow();
  });
});

describe('process conversions (§10)', () => {
  it('1.000 kg olives at 18% → 180 kg oil = 196,721 l → 393 bottles of 500 ml + 0,221 l', () => {
    const o = oilFromOlives(1000, 0.18);
    expect(o.oilKg).toBeCloseTo(180, 9);
    expect(o.litres).toBeCloseTo(196.721, 3);
    const b = bottlesFromLitres(o.litres);
    expect(b.units).toBe(393);
    expect(b.residualLitres).toBeCloseTo(0.221, 3);
  });
  it('1.000 kg table olives → 850 kg sivigliana (debittering × fermentation, no double loss)', () => {
    expect(1000 * tableOliveYield()).toBeCloseTo(850, 3);
  });
  it('oil class derives from quality and simulated acidity, lampante below the thresholds', () => {
    expect(classifyOil(90)).toEqual({ oilClass: 'evo', acidityPct: 0.3 });
    expect(classifyOil(70).oilClass).toBe('evo');
    expect(classifyOil(60).oilClass).toBe('virgin'); // v2.9: EVO ≥ 65, vergine ≥ 50
    expect(classifyOil(40).oilClass).toBe('lampante');
    expect(processQuality(80, '0.98', '2')).toBeCloseTo(80.4, 9);
  });
});
