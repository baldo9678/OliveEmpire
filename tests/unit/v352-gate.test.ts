import { describe, expect, it } from 'vitest';
import { SCENARIOS, V352, qualityFactor, runWorld, specChecksV352 } from '../../packages/simulation/src/v352gate';

describe('gate v3.5.2 — parametri proposti contro gli esempi della specifica', () => {
  const checks = Object.fromEntries(specChecksV352().map((c) => [`${c.ref}:${c.item}`, c.model]));
  it('T40/T41/T43: squadre a giornate e macchine €/ha', () => {
    expect(checks['T40:10 ha / 70 t, 10 operai: ore e costo']).toBe('14 h / €25200');
    expect(checks['T40:20 operai']).toBe('9 h / €32400');
    expect(checks['T41:Abbacchiatori 2+1, ordinaria']).toBe('1600 kg, €340 / €306');
    expect(checks['T43:Scuotitore 10 ha']).toBe('€7500, 2.5 h');
  });
  it('T47: curva qualità interpolata ai nodi', () => {
    expect(qualityFactor(65)).toBeCloseTo(0.775, 6);
    expect(qualityFactor(92)).toBeCloseTo(1.07, 6);
    expect(qualityFactor(75)).toBeCloseTo(0.90, 6);
    expect(qualityFactor(39)).toBe(0);
    expect(V352.cultivar.nocellara!.table! * qualityFactor(65)).toBeCloseTo(1.74375, 6);
  });
  it('T53/T54/T50 e benchmark §10.4', () => {
    expect(checks['T53:Fido M50k I50k E250k R4=0, BBB']).toBe('50000 / 40000');
    expect(checks['T54:50k al 7% per 48 h']).toBe('€1000.00');
    expect(checks['T50:Blend 40/20/40: Q, costo']).toBe('Q90.0, €86700');
    expect(checks['§10.4:Olio Nocellara 1.000 kg: litri, costo, ricavo']).toBe('174.863 L / €1530.49 / €1836.07');
  });
  it('simulazione riproducibile: stesso seme, stessi risultati', () => {
    const cfg = { e: SCENARIOS.C, seed: 'unit', years: 3, nCompanies: 60, mix: {}, probes: false };
    const a = runWorld(cfg); const b = runWorld(cfg);
    expect(a.companies.map((c) => c.history.map((h) => Math.round(h.netIncome)))).toEqual(b.companies.map((c) => c.history.map((h) => Math.round(h.netIncome))));
  });
});
