import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE_PATH, createRegistry, loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { collateralCheck, creditState, earlyRepaymentQuote, loanQuote, prospectiveDscr, purposeProduct, quoteApprovable, ratingNormalization, restructuringPlan, revolvingTerms, type CreditContext } from '@olive/simulation/v3522';

/** M08-S03 (3.5.22.10): DSCR prospettico, garanzie, stati del credito, piano di rientro, snapshot storici. */
const reg = loadBalance(); const H = 3_600_000;
const ctx = (o: Partial<CreditContext> = {}): CreditContext => ({ rating: 'A', ratingDynamic: true, prudentialEquityEur: D(300000), committedEur: D(0), availableCashEur: D(100000),
  averageOperatingCashFlow: D(40000), existingServiceEur: D(0), collateral: { kind: 'site', owned: true, starterConcession: false, onRentedProperty: false, alreadyEncumbered: false, priceEur: D(100000), bookValueEur: null },
  assetLifeAnnate: 30, stateBlocks: [], ...o });

describe('DSCR prospettico', () => {
  it('include il servizio esistente e la nuova rata; minimo per classe; startup senza storico respinta', () => {
    expect(prospectiveDscr({ averageOperatingCashFlow: D(40000), existingServiceEur: D(10000), newServiceEur: D(10000), minDscr: 1.3 })).toMatchObject({ dscr: 2, ok: true });
    expect(prospectiveDscr({ averageOperatingCashFlow: D(25000), existingServiceEur: D(10000), newServiceEur: D(10000), minDscr: 1.3 })).toMatchObject({ dscr: 1.25, ok: false, code: 'DSCR_BELOW_MIN' });
    expect(prospectiveDscr({ averageOperatingCashFlow: null, existingServiceEur: D(0), newServiceEur: D(10000), minDscr: 1.35 })).toMatchObject({ ok: false, code: 'DSCR_NO_HISTORY' });
    expect(prospectiveDscr({ averageOperatingCashFlow: D(-1), existingServiceEur: D(0), newServiceEur: D(10000), minDscr: 1.35 }).ok).toBe(false);
    expect(prospectiveDscr({ averageOperatingCashFlow: D(1e6), existingServiceEur: D(0), newServiceEur: D(10), minDscr: null })).toMatchObject({ ok: false, code: 'RATING_NO_CREDIT' });
  });
  it('assenza di debiti (S = 100) non autorizza da sola: il preventivo verifica comunque il DSCR del nuovo contratto', () => {
    const q = loanQuote(reg, { purpose: 'building', assetPriceEur: D(100000), requestedEur: D(80000), durationAnnate: 5 }, ctx({ averageOperatingCashFlow: D(10000) }));
    expect(q.checks.find((c) => c.key === 'dscr')!.ok).toBe(false);
    expect(quoteApprovable(q)).toBe(false);
    const ok = loanQuote(reg, { purpose: 'building', assetPriceEur: D(100000), requestedEur: D(80000), durationAnnate: 20 }, ctx());
    expect(ok.rate).toBe(0.03); expect(quoteApprovable(ok)).toBe(true);
  });
});

describe('Garanzie', () => {
  const base = { kind: 'site' as const, owned: true, starterConcession: false, onRentedProperty: false, alreadyEncumbered: false, priceEur: D(100000), bookValueEur: null };
  it('min(prezzo, valore contabile) × LTV; esclusioni; nessuna duplicazione', () => {
    expect(collateralCheck(base, 0.8, D(80000))).toMatchObject({ ok: true, valueEur: '100000.00', financeableEur: '80000.00' });
    expect(collateralCheck({ ...base, bookValueEur: D(90000) }, 0.8, D(80000))).toMatchObject({ ok: false, code: 'COLLATERAL_INSUFFICIENT', financeableEur: '72000.00' });
    expect(collateralCheck({ ...base, starterConcession: true, owned: false }, 0.6, D(1)).code).toBe('COLLATERAL_STARTER');
    expect(collateralCheck({ ...base, owned: false }, 0.8, D(1)).code).toBe('COLLATERAL_NOT_OWNED');
    expect(collateralCheck({ ...base, onRentedProperty: true }, 0.8, D(1)).code).toBe('COLLATERAL_RENTED');
    expect(collateralCheck({ ...base, alreadyEncumbered: true }, 0.8, D(1)).code).toBe('COLLATERAL_DUPLICATE');
    expect(collateralCheck({ ...base, kind: 'grove_renewal', onSale: true }, 0.6, D(1)).code).toBe('COLLATERAL_ON_SALE'); // M09-S01: escutibilità
  });
  it('rinnovo arboreo: strumentale (LTV 60%, 3–8 annate); concessione starter non finanziabile', () => {
    const q = loanQuote(reg, { purpose: 'grove_renewal', assetPriceEur: D(20000), requestedEur: D(12000), durationAnnate: 5 },
      ctx({ collateral: { ...base, kind: 'grove_renewal', priceEur: D(20000) }, assetLifeAnnate: null }));
    expect([q.product, q.rate, q.ltvMax, q.installmentEur]).toEqual(['equipment', 0.035, 0.6, '2657.78']);
    expect(quoteApprovable(q)).toBe(true);
    const st = loanQuote(reg, { purpose: 'grove_renewal', assetPriceEur: D(20000), requestedEur: D(12000), durationAnnate: 5 },
      ctx({ collateral: { ...base, kind: 'grove_renewal', priceEur: D(20000), owned: false, starterConcession: true }, assetLifeAnnate: null }));
    expect(st.checks.find((c) => c.key === 'collateral')).toMatchObject({ ok: false });
    expect(loanQuote(reg, { purpose: 'grove_renewal', assetPriceEur: D(20000), requestedEur: D(12000), durationAnnate: 9 }, ctx()).checks.find((c) => c.key === 'duration')!.ok).toBe(false);
  });
  it('durata oltre la vita utile residua: respinta', () => {
    expect(loanQuote(reg, { purpose: 'silo', assetPriceEur: D(18000), requestedEur: D(10000), durationAnnate: 10 }, ctx({ assetLifeAnnate: 8 })).checks.find((c) => c.key === 'useful_life')!.ok).toBe(false);
  });
});

describe('Stati del credito e piano di rientro', () => {
  const item = (amount: number, dueH: number, kind: 'installment' | 'tax' | 'supplier' = 'installment') => ({ kind, amount: D(amount), dueAt: dueH * H, restructurable: kind === 'installment' });
  it('regolare → tensione (entro la grace) → insolvente (oltre) → ristrutturazione (piano attivo)', () => {
    const c = (o: ReturnType<typeof item>[], at: number, plan = false) => creditState({ overdue: o, planActive: plan, at: at * H, graceH: 24, equityEur: D(100000), severeFraction: 0.1 });
    expect(c([], 10).state).toBe('regolare');
    expect(c([item(5000, 0)], 10)).toMatchObject({ state: 'tensione', graceEndsAt: new Date(24 * H).toISOString() });
    expect(c([item(5000, 0)], 30)).toMatchObject({ state: 'insolvente', restructurableEur: '5000.00' });
    expect(c([item(5000, 0, 'tax')], 30)).toMatchObject({ state: 'insolvente', restructurableEur: '0.00' });
    expect(c([], 30, true).state).toBe('ristrutturazione');
  });
  it('soglia d’insolvenza grave: frazione del patrimonio positivo; patrimonio negativo distinto', () => {
    expect(creditState({ overdue: [item(10001, 0)], planActive: false, at: 0, graceH: 24, equityEur: D(100000), severeFraction: 0.1 })).toMatchObject({ overThreshold: true, severeThresholdEur: '10000.00' });
    expect(creditState({ overdue: [item(10000, 0)], planActive: false, at: 0, graceH: 24, equityEur: D(100000), severeFraction: 0.1 }).overThreshold).toBe(false);
    expect(creditState({ overdue: [item(1, 0)], planActive: false, at: 0, graceH: 24, equityEur: D(-5), severeFraction: 0.1 })).toMatchObject({ overThreshold: false, negativeEquity: true, severeThresholdEur: null });
  });
  it('piano di rientro: intervallo 4–12 annate, tasso 6%, ammortamento francese', () => {
    const p = restructuringPlan(reg, D(30000), 6, new Date(0));
    expect([p.rate, p.range, p.plan.length, p.plan.at(-1)!.outstandingEur]).toEqual([0.06, [4, 12], 6, '0.00']);
    expect(() => restructuringPlan(reg, D(30000), 3, new Date(0))).toThrow(/4–12/);
    expect(() => restructuringPlan(reg, D(30000), 13, new Date(0))).toThrow();
  });
  it('rimborso anticipato con rate scadute: capitale contato una sola volta', () => {
    const q = earlyRepaymentQuote({ outstanding: D(70000), rate: 0.03, lastDueOrStart: new Date(0), at: new Date(84 * H), seasonRealH: 168, overdue: D(2100), feeRate: 0 });
    expect(q).toMatchObject({ outstandingEur: '70000.00', overdueEur: '2100.00', accruedInterestEur: '1050.00', totalEur: '73150.00' });
  });
});

describe('Snapshot storici e fido', () => {
  it('la release 3.5.22.9 non ha normalizzazione né prodotto del rinnovo: rating statico, nessun credito', () => {
    const raw = JSON.parse(readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.9.sha256-4aa9cc6c.json'), 'utf8'));
    const old = createRegistry(raw, 'archivio', '', { allowHistorical: true });
    expect(ratingNormalization(old)).toBeNull();
    expect(purposeProduct(old, 'grove_renewal')).toBeNull();
    expect(ratingNormalization(reg)).not.toBeNull();
    expect(purposeProduct(reg, 'grove_renewal')).toBe('equipment');
  });
  it('fido: limite DSCR calcolabile con storico, concessione bloccata (MIG-DISC-31)', () => {
    const t = revolvingTerms(reg, { equityEur: D(200000), closedAnnateRevenue: [D(100000)], committedEur: D(0), rating: 'BBB', dynamic: true, averageOperatingCashFlow: D(13500), existingServiceEur: D(0) });
    expect(t.dscrTermEur).toBe('142857.14'); // (13.500 / 1,35) / 0,07
    expect(t.upperBoundEur).toBe('50000.00');
    expect(t.blocks.map((b) => b.code)).toEqual(['MIG-DISC-31']);
  });
});
