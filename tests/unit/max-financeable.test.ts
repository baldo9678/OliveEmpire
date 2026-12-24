import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { defaultFinancingDuration, loanQuote, maxFinanceablePrincipal, type CreditContext } from '@olive/simulation/v3522';

/** Offerta predefinita all'acquisto: l'importo massimo finanziabile è il più alto che supera tutte le verifiche tranne la quota propria. */
const reg = loadBalance();
const ctx = (o: Partial<CreditContext> = {}): CreditContext => ({
  rating: 'BBB', ratingDynamic: true, prudentialEquityEur: D(5_000_000), committedEur: D(0), availableCashEur: D(10_000_000),
  averageOperatingCashFlow: D(40_000), existingServiceEur: D(0), stateBlocks: [], assetLifeAnnate: null,
  collateral: { kind: 'ind_asset', owned: true, starterConcession: false, onRentedProperty: false, alreadyEncumbered: false, priceEur: D(1_000_000), bookValueEur: null }, ...o });
const base = { purpose: 'new_machine', assetPriceEur: D(1_000_000) };
const check = (p: ReturnType<typeof D>, n: number, c: CreditContext, key: string) => loanQuote(reg, { ...base, requestedEur: p, durationAnnate: n }, c).checks.find((k) => k.key === key)!.ok;

describe('maxFinanceablePrincipal', () => {
  it('con storico limitato dal DSCR: il massimo passa, un centesimo in più no', () => {
    const n = defaultFinancingDuration(reg, 'new_machine', null); const c = ctx();
    const m = maxFinanceablePrincipal(reg, { ...base, durationAnnate: n }, c);
    expect(m.gt(0) && m.lt(D(800_000))).toBe(true);
    expect(check(m, n, c, 'dscr')).toBe(true);
    expect(check(m.plus('0.01'), n, c, 'dscr')).toBe(false);
  });
  it('senza vincoli stringenti: il massimo è la quota LTV, non l’intero prezzo', () => {
    const n = defaultFinancingDuration(reg, 'new_machine', null); const c = ctx({ averageOperatingCashFlow: D(10_000_000) });
    const m = maxFinanceablePrincipal(reg, { ...base, durationAnnate: n }, c);
    expect(m.toFixed(2)).toBe('800000.00');
  });
  it('il cap bancario ancora disponibile limita il massimo', () => {
    const n = defaultFinancingDuration(reg, 'new_machine', null); const c = ctx({ averageOperatingCashFlow: D(10_000_000), committedEur: D(4_900_000) });
    expect(maxFinanceablePrincipal(reg, { ...base, durationAnnate: n }, c).toFixed(2)).toBe('100000.00');
  });
  it('con blocchi di stato o rating senza tasso: 0', () => {
    const n = defaultFinancingDuration(reg, 'new_machine', null);
    expect(maxFinanceablePrincipal(reg, { ...base, durationAnnate: n }, ctx({ stateBlocks: [{ code: 'INSOLVENT', reason: 'insolvenza' }] })).toFixed(2)).toBe('0.00');
  });
  it('la durata predefinita è la più lunga ammessa e rispetta la vita utile residua', () => {
    const [lo, hi] = reg.param<Record<string, [number, number]>>('finance.duration_annate')['new_machine']!;
    expect(defaultFinancingDuration(reg, 'new_machine', null)).toBe(hi);
    expect(defaultFinancingDuration(reg, 'new_machine', hi + 5)).toBe(hi);
    expect(defaultFinancingDuration(reg, 'new_machine', lo)).toBe(lo);
    expect(defaultFinancingDuration(reg, 'new_machine', 0)).toBe(lo);
  });
});
