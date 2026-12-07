import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D, offsetClock } from '@olive/simulation';
import { balanceSheet, cashCategory, cashFlowStatement, channelCommissionRate, frenchInstallment, incomeStatement, indicators, loanQuote, revolvingTerms } from '@olive/simulation/v3522';
import { configFromEnv } from '@olive/api';

/** M08-S01: prospetti contabili, rendiconto, indicatori, preventivi di credito (Master §13), commissioni DEC-124. */
const reg = loadBalance();
const b = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, D(v)]));

describe('Stato patrimoniale e conto economico', () => {
  it('equazione patrimoniale con risultato cumulato nel PN; fondo ammortamento sottratto', () => {
    // capitale 1000; acquisto edificio 400; acquisto scorta 100; ammortamento 40; vendita 300 con costo 100; commissione 6; plusvalenza 20 incassata
    const bal = b({ '1000': 1000 - 400 - 100 + 300 - 6 + 20, '1520': 400, '1590': 40, '3000': 1000, '4200': 300, '5000': 100, '5450': 6, '5600': 40, '4950': 20 }); // scorta 100 acquistata e venduta
    const bs = balanceSheet(bal);
    expect(bs.balanced).toBe(true);
    expect(bs.assets.fixedNet).toBe('360.00');
    expect(bs.equity.cumulativeResult).toBe('174.00'); // 300 − 100 − 6 − 40 + 20
    const is = incomeStatement(bal);
    expect(is).toMatchObject({ operatingRevenue: '300.00', grossMargin: '200.00', commissions: '6.00', ebitda: '194.00', disposalGains: '20.00', ebit: '174.00', netResult: '174.00' });
    expect(balanceSheet(b({ '1000': 10, '3000': 5 })).balanced).toBe(false);
  });
  it('conto fuori piano: errore, mai ignorato', () => {
    expect(() => balanceSheet(b({ '9999': 1 }))).toThrow(/fuori dal piano/);
  });
});

describe('Rendiconto finanziario (metodo diretto)', () => {
  it('classificazione per contropartita con priorità e quadratura cassa', () => {
    expect(cashCategory(['1520'])).toBe('investing');
    expect(cashCategory(['3000'])).toBe('financing');
    expect(cashCategory(['1100', '5450'])).toBe('op_sales'); // incasso netto di commissione
    expect(cashCategory(['2000'])).toBe('op_purchases');
    expect(cashCategory(['1520', '5100'])).toBe('investing'); // registrazione mai ripartita
    expect(cashCategory(['2200'])).toBe('op_taxes');
    const s = cashFlowStatement({ financing: D(1000), investing: D(-400), op_sales: D(294) }, D(0), D(894));
    expect(s).toMatchObject({ operating: '294.00', netChange: '894.00', reconciled: true });
    expect(cashFlowStatement({ op_sales: D(1) }, D(0), D(2)).reconciled).toBe(false);
  });
});

describe('Indicatori', () => {
  it('definizioni contabili, nessun valore con denominatore nullo', () => {
    const bs = balanceSheet(b({ '1000': 1000, '3000': 1000 }));
    const is = incomeStatement({});
    const ind = indicators(bs, is, D(900));
    expect(ind.economic.find((x) => x.key === 'gross_margin_pct')).toMatchObject({ value: null });
    expect(ind.financial.find((x) => x.key === 'available_cash')!.value).toBe('900.00');
    expect(ind.financial.find((x) => x.key === 'current_ratio')).toMatchObject({ value: null, reason: expect.any(String) });
    expect(ind.financial.find((x) => x.key === 'equity_ratio')!.value).toBe('100.0');
  });
});

describe('Preventivi di credito (OE-030) e fido', () => {
  it('rata francese', () => {
    expect(frenchInstallment(D(1000), 0, 4).toFixed(2)).toBe('250.00');
    expect(frenchInstallment(D(150000), 0.035, 20).toFixed(2)).toBe('10554.16');
  });
  const ctx = (o: Partial<import('@olive/simulation/v3522').CreditContext> = {}) => ({ rating: 'BBB', ratingDynamic: true, prudentialEquityEur: D(100000), committedEur: D(0), availableCashEur: D(20000),
    averageOperatingCashFlow: D(50000), existingServiceEur: D(0), collateral: null, assetLifeAnnate: null, stateBlocks: [], ...o });
  it('3.5.22.10: rinnovo arboreo = finanziamento strumentale; finalità ignota rifiutata', () => {
    const q = loanQuote(reg, { purpose: 'grove_renewal', assetPriceEur: D(10000), requestedEur: D(5000), durationAnnate: 5 }, ctx());
    expect(q.product).toBe('equipment'); expect(q.rate).toBe(0.04);
    expect(q.blocks).toEqual([]);
    expect(() => loanQuote(reg, { purpose: 'yacht', assetPriceEur: D(1), requestedEur: D(1), durationAnnate: 5 }, ctx())).toThrow();
  });
  it('cap complessivo sul patrimonio prudenziale: negativo → 0', () => {
    const q = loanQuote(reg, { purpose: 'new_machine', assetPriceEur: D(10000), requestedEur: D(8000), durationAnnate: 5 }, ctx({ prudentialEquityEur: D(-5000), availableCashEur: D(5000) }));
    expect(q.globalCapEur).toBe('0.00');
    expect(q.checks.find((c) => c.key === 'cap')!.ok).toBe(false);
  });
  it('fido: base startup senza annate chiuse; media delle ultime annate; limite DSCR non calcolabile senza storico', () => {
    const st = revolvingTerms(reg, { equityEur: D(200000), closedAnnateRevenue: [], committedEur: D(0), dynamic: true, averageOperatingCashFlow: null });
    expect(st).toMatchObject({ revenueBasis: 'startup', revenueTermEur: '50000.00', equityTermEur: '100000.00', dscrTermEur: null, upperBoundEur: '50000.00' });
    const av = revolvingTerms(reg, { equityEur: D(200000), closedAnnateRevenue: [D(10), D(100000), D(200000), D(300000), D(400000)], committedEur: D(0) });
    expect(av).toMatchObject({ revenueBasis: 'average', annateUsed: 4, averageRevenueEur: '250000.00', revenueTermEur: '125000.00' });
  });
});

describe('DEC-124 — commissioni di canale', () => {
  it('aliquote approvate, HoReCa tramite HoReCa_agent; canale senza aliquota: errore', () => {
    expect(channelCommissionRate(reg, 'GDO')).toBe(0.015);
    expect(channelCommissionRate(reg, 'HoReCa')).toBe(0.025);
    expect(channelCommissionRate(reg, 'diretta')).toBe(0);
    expect(() => channelCommissionRate(reg, 'grossista')).toThrow();
  });
});

describe('Orologio con offset per prove locali', () => {
  it('ammesso solo con ALLOW_VIRTUAL_CLOCK fuori produzione', () => {
    expect(() => offsetClock(48, { allowVirtual: false })).toThrow();
    const c = offsetClock(48, { allowVirtual: true });
    expect(c.now().getTime() - Date.now()).toBeGreaterThan(47.9 * 3_600_000);
    expect(configFromEnv({ ALLOW_VIRTUAL_CLOCK: 'true', VIRTUAL_CLOCK_OFFSET_H: '48' }).clockOffsetH).toBe(48);
    expect(configFromEnv({}).clockOffsetH).toBeNull();
    expect(() => configFromEnv({ VIRTUAL_CLOCK_OFFSET_H: '48' })).toThrow();
    expect(() => configFromEnv({ NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(40), ALLOW_VIRTUAL_CLOCK: 'true', VIRTUAL_CLOCK_OFFSET_H: '1' })).toThrow();
  });
});
