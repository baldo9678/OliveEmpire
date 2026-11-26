import { describe, expect, it } from 'vitest';
import { macroInitial } from '@olive/balance';
import { annuity, creditRating, D, nextInstallment, nextMacro, taxComputation } from '@olive/simulation';

describe('M5 — prestiti, imposte, macro, rating (§16, §17)', () => {
  it('French annuity A = L·r/(1−(1+r)^−n); r = 0 gives L/n', () => {
    expect(annuity(D(100000), D('0.05'), 10).toFixed(2)).toBe('12950.46');
    expect(annuity(D(100000), D(0), 4).toFixed(2)).toBe('25000.00');
    const last = nextInstallment(D('1234.56'), D('0.05'), 1);
    expect(last.principal.toFixed(2)).toBe('1234.56'); // l'ultima rata chiude il residuo
    const first = nextInstallment(D(100000), D('0.05'), 10);
    expect(first.interest.toFixed(2)).toBe('5000.00');
    expect(first.principal.toFixed(2)).toBe('7950.46');
  });
  it('tax: 20% of positive taxable income after FIFO use of unexpired losses; never on losses', () => {
    const t = taxComputation(D(10000), [{ origin: 2, remaining: D(4000) }, { origin: 1, remaining: D(3000) }], '0.20');
    expect(t.used.map((u) => [u.origin, u.amount.toFixed(2)])).toEqual([[1, '3000.00'], [2, '4000.00']]);
    expect(t.taxable.toFixed(2)).toBe('3000.00');
    expect(t.tax.toFixed(2)).toBe('600.00');
    expect(taxComputation(D(-5000), [], '0.20').tax.toFixed(2)).toBe('0.00');
    expect(taxComputation(D(1000), [{ origin: 1, remaining: D(5000) }], '0.20').used[0]!.amount.toFixed(2)).toBe('1000.00');
  });
  it('Taylor rule: ±1 pp per season, rates within 0.5%–12%, inflation bounded, deterministic over 100 seasons', () => {
    let m = { baseRate: D(macroInitial.baseRate), inflation: D(macroInitial.inflation), growth: D(macroInitial.growth), outputGap: D(0),
      demandIndex: D(100), energyIndex: D(100), laborIndex: D(100) };
    const again = nextMacro(m, 'seed:2', macroInitial);
    expect(nextMacro(m, 'seed:2', macroInitial)).toEqual(again);
    for (let s = 2; s < 102; s++) {
      const n = nextMacro(m, `seed:${s}`, macroInitial);
      expect(n.baseRate.minus(m.baseRate).abs().toNumber()).toBeLessThanOrEqual(0.01 + 1e-9);
      expect(n.baseRate.toNumber()).toBeGreaterThanOrEqual(0.005);
      expect(n.baseRate.toNumber()).toBeLessThanOrEqual(0.12);
      expect(n.inflation.toNumber()).toBeGreaterThanOrEqual(-0.02);
      expect(n.inflation.toNumber()).toBeLessThanOrEqual(0.15);
      m = n;
    }
  });
  it('rating: a startup is provisional and capped at BBB; no infinite score from missing EBITDA', () => {
    const s = creditRating({ debt: 0, ebitda: null, debtService: 0, equity: 250000, assets: 250000, liquid: 250000, currentLiabilities: 0, missedRecent: 0 });
    expect(s).toMatchObject({ provisional: true, cls: 'BBB' });
    const strong = creditRating({ debt: 50000, ebitda: 80000, debtService: 12000, equity: 400000, assets: 500000, liquid: 100000, currentLiabilities: 30000, missedRecent: 0 });
    expect(['AAA', 'AA']).toContain(strong.cls);
    const weak = creditRating({ debt: 500000, ebitda: -10000, debtService: 80000, equity: -1000, assets: 400000, liquid: 1000, currentLiabilities: 90000, missedRecent: 2 });
    expect(weak.cls).toBe('CCC');
  });
});
