import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { amortizationPlan, bandInterp, capCommitted, earlyRepaymentQuote, equityScore, forecastLiquidity, punctualityScore, ratingNormalization, ratingUpdate, revolvingAvailability, serviceCapacityScore, taxAssessment } from '@olive/simulation/v3522';

/** M08-S02: piano francese, rimborso anticipato, cap senza doppio conteggio del fido, previsione, imposte, proposta P0-21. */
const reg = loadBalance(); const H = 3_600_000;

describe('Piano francese e rimborso anticipato', () => {
  it('rate costanti, residuo chiuso esattamente, scadenze per annata reale', () => {
    const start = new Date('2026-12-01T00:00:00Z');
    const p = amortizationPlan(D(70000), 0.035, 10, start, 168);
    expect(p).toHaveLength(10);
    expect(p.reduce((a, r) => a.plus(r.principalEur), D(0)).toFixed(2)).toBe('70000.00');
    expect(p.at(-1)!.outstandingEur).toBe('0.00');
    expect(new Set(p.slice(0, -1).map((r) => r.installmentEur)).size).toBe(1);
    expect(p[0]!.interestEur).toBe('2450.00'); // 70.000 × 3,5%
    expect(Date.parse(p[1]!.dueAt) - start.getTime()).toBe(2 * 168 * H);
    expect(amortizationPlan(D(1000), 0, 4, start, 168).map((r) => r.installmentEur)).toEqual(['250.00', '250.00', '250.00', '250.00']);
  });
  it('rimborso anticipato: residuo + interessi pro rata + rate scadute, penale da parametro (0)', () => {
    const q = earlyRepaymentQuote({ outstanding: D(10000), rate: 0.04, lastDueOrStart: new Date(0), at: new Date(84 * H), seasonRealH: 168, overdue: D(50), feeRate: reg.param<number>('finance.early_repayment_fee') });
    expect(q).toEqual({ outstandingEur: '10000.00', accruedInterestEur: '200.00', overdueEur: '50.00', feeEur: '0.00', totalEur: '10250.00' });
  });
});

describe('Cap e fido', () => {
  it('fido concesso contato per intero, utilizzato non sommato di nuovo', () => {
    expect(capCommitted({ loansOutstanding: D(50000), revolvingGranted: D(20000), revolvingUsed: D(15000), commitments: D(10000), restructured: D(0) }).toFixed(2)).toBe('80000.00');
    expect(() => capCommitted({ loansOutstanding: D(0), revolvingGranted: D(1), revolvingUsed: D(2), commitments: D(0), restructured: D(0) })).toThrow();
    expect(revolvingAvailability(D(20000), D(15000))).toMatchObject({ grantedEur: '20000.00', usedEur: '15000.00', availableEur: '5000.00', saturation: 0.75 });
    expect(revolvingAvailability(D(0), D(0)).saturation).toBeNull();
  });
});

describe('Previsione della liquidità', () => {
  it('saldo progressivo, minimo, prima scopertura; uscite prima degli incassi allo stesso istante', () => {
    const f = forecastLiquidity(D(1000), [
      { at: '2026-12-02T00:00:00.000Z', kind: 'receivable', label: 'c', amountEur: '500.00', direction: 'in' },
      { at: '2026-12-02T00:00:00.000Z', kind: 'installment', label: 'r', amountEur: '1200.00', direction: 'out' },
      { at: '2026-12-03T00:00:00.000Z', kind: 'tax', label: 't', amountEur: '400.00', direction: 'out' },
    ], D(0));
    expect(f).toMatchObject({ openingEur: '1000.00', closingEur: '-100.00', minimumEur: '-200.00', firstShortfallAt: '2026-12-02T00:00:00.000Z', inEur: '500.00', outEur: '1600.00', coveredByRevolving: false });
  });
});

describe('Imposte', () => {
  it('25% sull’imponibile, perdita FIFO entro 5 annate, perdite più vecchie scadute', () => {
    const r = reg.param<number>('finance.tax_rate'); const k = reg.param<number>('finance.tax_loss_carry_annate');
    expect(taxAssessment({ seasonNo: 3, preTax: D(10000), rate: r, carryAnnate: k, priorLosses: [] })).toMatchObject({ taxEur: '2500.00', taxableEur: '10000.00' });
    expect(taxAssessment({ seasonNo: 3, preTax: D(-4000), rate: r, carryAnnate: k, priorLosses: [] })).toMatchObject({ taxEur: '0.00', lossEur: '4000.00' });
    const t = taxAssessment({ seasonNo: 8, preTax: D(10000), rate: r, carryAnnate: k, priorLosses: [{ seasonNo: 2, remaining: D(9000) }, { seasonNo: 3, remaining: D(3000) }, { seasonNo: 6, remaining: D(4000) }] });
    expect(t.lossesUsed).toEqual([{ seasonNo: 3, amountEur: '3000.00' }, { seasonNo: 6, amountEur: '4000.00' }]); // annata 2 oltre le 5 annate
    expect(t).toMatchObject({ taxableEur: '3000.00', taxEur: '750.00' });
  });
});

describe('P0-21 — normalizzazione approvata (3.5.22.10)', () => {
  const n = ratingNormalization(reg)!;
  it('puntualità ponderata per importo; ritardo max(0, 1 − ritardo/24); scaduta e non pagata = 0', () => {
    const small = [...Array.from({ length: 190 }, (_, i) => ({ amount: 100, dueAt: i * H, paidAt: i * H })), ...Array.from({ length: 10 }, (_, i) => ({ amount: 100, dueAt: i * H, paidAt: i * H + 12 * H })), ...Array.from({ length: 5 }, (_, i) => ({ amount: 10000, dueAt: i * H, paidAt: i * H }))];
    expect(punctualityScore(small, 10_000 * H, n).score).toBeCloseTo(99.29, 2);
    expect(punctualityScore([], 0, n)).toEqual({ score: 100, basis: 'none', dueEur: 0 });
    expect(punctualityScore([{ amount: 1000, dueAt: 0, paidAt: 30 * H }], 100 * H, n).score).toBe(0);
    expect(punctualityScore([{ amount: 1000, dueAt: 0, paidAt: 6 * H }], 100 * H, n).score).toBe(75);
    expect(punctualityScore([{ amount: 1000, dueAt: 0, paidAt: null }], 10 * H, n).score).toBe(0); // scaduta e non pagata
    expect(punctualityScore([{ amount: 1000, dueAt: 20 * H, paidAt: null }], 10 * H, n).basis).toBe('none'); // non ancora scaduta
  });
  it('capacità di servizio e patrimonio: estremi, denominatori nulli, interpolazione', () => {
    expect(serviceCapacityScore(null, 0, n)).toEqual({ score: 100, dscr: null });
    expect(serviceCapacityScore(-1, 100, n).score).toBe(0);
    expect(serviceCapacityScore(0, 100, n).score).toBe(0);
    expect(serviceCapacityScore(130, 100, n).score).toBeCloseTo(60, 6);
    expect(serviceCapacityScore(1000, 100, n).score).toBe(100);
    expect(serviceCapacityScore(70, 100, n).score).toBe(0);
    expect(equityScore(0, 100, n).score).toBe(0); expect(equityScore(10, 0, n)).toEqual({ score: 0, ratio: null });
    expect(equityScore(5, 100, n).score).toBeCloseTo(12.5, 6);
    expect(equityScore(90, 100, n).score).toBe(100);
    expect(bandInterp(0.7, [[0.6, 100]])).toBe(100);
  });
  it('rating: startup BBB 65; ±1 classe per annata; PN negativo o insolvenza grave → CCC', () => {
    const base = { closedAnnate: 2, punctuality: 100, serviceCapacity: 100, equity: 100, severeInsolvency: false, negativeEquity: false };
    expect(ratingUpdate(reg, n, { ...base, closedAnnate: 0, previousClass: null })).toMatchObject({ cls: 'BBB', score: 65, reason: 'startup' });
    expect(ratingUpdate(reg, n, { ...base, previousClass: 'BBB' })).toMatchObject({ score: 100, rawClass: 'AAA', cls: 'A', reason: 'one_class_limit' });
    expect(ratingUpdate(reg, n, { ...base, punctuality: 0, serviceCapacity: 0, equity: 0, previousClass: 'A' })).toMatchObject({ rawClass: 'CCC', cls: 'BBB' });
    expect(ratingUpdate(reg, n, { ...base, previousClass: 'BBB', negativeEquity: true }).cls).toBe('CCC');
    expect(ratingUpdate(reg, n, { ...base, closedAnnate: 0, previousClass: null, severeInsolvency: true }).cls).toBe('CCC');
  });
});
