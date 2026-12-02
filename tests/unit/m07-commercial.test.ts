import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { campaignPreview, districtDemandBounds, oilSegments, purchaseProbability, segmentEligibility, wtpMedianEurL } from '@olive/simulation/v3522';

/** M07-S01: formule del registro (Master §9–§10), nessun parametro inventato. */
const reg = loadBalance();
const seg = (n: string) => oilSegments(reg).find((s) => s.name === n)!;

describe('M07-S01 — fondamenta commerciali', () => {
  it('domanda solo come intervallo dal bacino e dai fabbisogni del registro', () => {
    const b = districtDemandBounds(reg);
    expect(b.find((x) => x.type === 'GDO')).toMatchObject({ prospects: 10, oilL: { small: 20000, large: 500000, minTotal: 200000, maxTotal: 5000000 } });
    expect(b.reduce((s, x) => s + x.prospects, 0)).toBe(20000 + 150 + 300 + 200 + 75 + 30 + 15 + 10 + 5);
  });
  it('idoneità ai segmenti: Q, reputazione, brand; Premium e Luxury solo EVO', () => {
    expect(segmentEligibility(seg('Standard'), { q: 70, cls: 'vergine', rep: 50, brand: 0 })).toEqual([]);
    expect(segmentEligibility(seg('Premium'), { q: 90, cls: 'vergine', rep: 70, brand: 30 })).toEqual(['richiede EVO']);
    expect(segmentEligibility(seg('Economy'), { q: 59.9, cls: 'EVO', rep: 39, brand: 0 })).toHaveLength(2);
  });
  it('WTP mediano e probabilità d’acquisto', () => {
    const w = wtpMedianEurL(reg, seg('Standard'), 'HoReCa', { q: 75, rep: 50, brand: 0 });
    expect(w.toNumber()).toBeCloseTo(11 * 0.65 * 0.9 * 0.85, 6);
    expect(purchaseProbability(reg, w, w)).toBeCloseTo(0.5, 6); // al mediano metà dei prospect
    expect(purchaseProbability(reg, w.times(2), w)).toBeCloseTo(1 / (1 + 2 ** 6), 6);
    // clamp della qualità
    expect(wtpMedianEurL(reg, seg('Economy'), 'diretta', { q: 200, rep: 0, brand: 0 }).toNumber()).toBeCloseTo(8 * 0.8 * 1.15, 6);
  });
  it('campagne: spesa = integrale del CPC marginale, mai oltre il budget né oltre il bacino', () => {
    const p = campaignPreview(reg, { kind: 'social', budgetEur: 1000, poolProspects: 20000, geoFactor: 1, awareness: 0, rep: 50 });
    const x = p.reachFraction; const closed = 20000 * 0.35 * (x + 2 * x ** 2.5 / 2.5);
    expect(p.spendEur).toBeCloseTo(closed, 1);
    expect(p.spendEur).toBeLessThanOrEqual(1000);
    expect(p.conversionRate).toBeCloseTo(0.025 * (0.5 + 0.5), 9);
    const s = campaignPreview(reg, { kind: 'search', budgetEur: 1e9, poolProspects: 20000, geoFactor: 2, awareness: 0, rep: 50 });
    expect(s).toMatchObject({ poolProspects: 5000, reachFraction: 1, clicks: 5000, saturated: true });
    expect(campaignPreview(reg, { kind: 'social', budgetEur: 0, poolProspects: 20000, geoFactor: 1, awareness: 0, rep: 50 }).clicks).toBe(0);
  });
});
