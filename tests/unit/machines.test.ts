import { describe, expect, it } from 'vitest';
import {
  conditionAfterMaintenance, extraCostShare, hazardPerHour, installationOf, machineFactor, rollBreakdown, structuralLimit,
} from '@olive/simulation';

describe('machine installation (catalogo v3.0 §5)', () => {
  it('cost % and hours by class, size picks the point in the range', () => {
    expect(installationOf('micro_mill', 'continuous', 'S', 40000)).toMatchObject({ class: 'line', cost: '4000.00', hours: 6 });
    expect(installationOf('micro_mill', 'continuous', 'XL', 40000).hours).toBe(24);
    expect(installationOf('bottler', 'continuous', 'M', 24000)).toMatchObject({ class: 'complex', cost: '1920.00', hours: 4.67 });
    expect(installationOf('calibrator', 'continuous', 'L', 42000)).toMatchObject({ class: 'simple', cost: '2100.00', hours: 2.33 });
    expect(installationOf('oil_silo', 'storage', 'M', 7000)).toMatchObject({ class: 'tank', cost: '210.00', hours: 2 });
  });
});

describe('wear, maintenance and breakdowns (manuale v1.2 §8, v2.1)', () => {
  it('machine_factor = 0.6 + 0.4·c/100, blocked below 20; extra consumption in low bands', () => {
    expect(machineFactor(100)).toBeCloseTo(1, 9);
    expect(machineFactor(50)).toBeCloseTo(0.8, 9);
    expect(machineFactor(20)).toBeCloseTo(0.68, 9);
    expect(machineFactor(19.9)).toBe(0);
    expect(extraCostShare(85)).toBe(0);
    expect(extraCostShare(45)).toBeCloseTo(0.1, 9);
    expect(extraCostShare(25)).toBeCloseTo(0.2, 9);
  });
  it('risk grows as condition falls and with age', () => {
    expect(hazardPerHour(90, 0)).toBeLessThan(hazardPerHour(70, 0));
    expect(hazardPerHour(70, 0)).toBeLessThan(hazardPerHour(50, 0));
    expect(hazardPerHour(50, 0)).toBeLessThan(hazardPerHour(25, 0));
    expect(hazardPerHour(50, 4)).toBeCloseTo(hazardPerHour(50, 0) * 1.2, 9);
  });
  it('maintenance never exceeds the structural limit and never lowers condition', () => {
    expect(structuralLimit(0)).toBe(100);
    expect(structuralLimit(4)).toBe(90);
    expect(structuralLimit(40)).toBe(60);
    expect(conditionAfterMaintenance('light', 50, 0)).toBe(60);
    expect(conditionAfterMaintenance('extraordinary', 50, 4)).toBe(90);
    expect(conditionAfterMaintenance('regeneration', 20, 4)).toBe(90);
    expect(conditionAfterMaintenance('light', 95, 4)).toBe(95);
  });
  it('breakdowns are deterministic per key and follow the catalogue ranges', () => {
    let hits = 0;
    for (let k = 0; k < 4000; k++) {
      const b = rollBreakdown(`k${k}`, 30, 0, 1);
      expect(rollBreakdown(`k${k}`, 30, 0, 1)).toEqual(b);
      if (!b) continue;
      hits++;
      const ranges: Record<string, [number, number, number, number]> = {
        minor: [0.005, 0.02, 1 / 3, 1], moderate: [0.02, 0.05, 1, 3], severe: [0.05, 0.15, 3, 8], critical: [0.15, 0.3, 8, 24],
      };
      const r = ranges[b.code]!;
      expect(b.costPct).toBeGreaterThanOrEqual(r[0]); expect(b.costPct).toBeLessThanOrEqual(r[1]);
      expect(b.hours).toBeGreaterThanOrEqual(r[2]); expect(b.hours).toBeLessThanOrEqual(r[3]);
    }
    // p(1 h, stato 30) = 1 − e^(−0,03) ≈ 2,96%
    expect(hits / 4000).toBeGreaterThan(0.02);
    expect(hits / 4000).toBeLessThan(0.04);
    expect(rollBreakdown('x', 100, 0, 0)).toBeNull();
  });
});
