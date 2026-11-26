import { credit, macroDynamics } from '@olive/balance';
import { clamp, D, roundCent, type Decimal } from './money';
import { standardNormal } from './rng';

/** Rata costante alla francese (§17): A = L·r / (1 − (1+r)^−n); con r = 0, L/n. */
export function annuity(principal: Decimal, rate: Decimal, n: number): Decimal {
  if (n <= 0) return principal;
  if (rate.isZero()) return roundCent(principal.div(n));
  const f = D(1).plus(rate).pow(-n);
  return roundCent(principal.times(rate).div(D(1).minus(f)));
}

/** Scomposizione della prossima rata: interessi sul residuo, capitale = rata − interessi (ultima rata chiude il residuo). */
export function nextInstallment(outstanding: Decimal, rate: Decimal, left: number) {
  const interest = roundCent(outstanding.times(rate));
  const principal = left <= 1 ? outstanding : DecimalMin(annuity(outstanding, rate, left).minus(interest), outstanding);
  return { interest, principal };
}
const DecimalMin = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);

/** Imposta (§17): aliquota sull'imponibile positivo dopo l'uso FIFO delle perdite non scadute. */
export function taxComputation(pretax: Decimal, losses: Array<{ origin: number; remaining: Decimal }>, rate: string) {
  const used: Array<{ origin: number; amount: Decimal }> = [];
  let taxable = pretax.gt(0) ? pretax : D(0);
  for (const l of [...losses].sort((a, b) => a.origin - b.origin)) {
    if (taxable.lte(0)) break;
    const u = DecimalMin(l.remaining, taxable);
    if (u.gt(0)) { used.push({ origin: l.origin, amount: u }); taxable = taxable.minus(u); }
  }
  return { taxable, used, lossUsed: used.reduce((s, x) => s.plus(x.amount), D(0)), tax: roundCent(taxable.times(rate)) };
}

export interface MacroState { baseRate: Decimal; inflation: Decimal; growth: Decimal; outputGap: Decimal; demandIndex: Decimal; energyIndex: Decimal; laborIndex: Decimal }

/**
 * Macro dell'annata successiva (§16): Taylor semplificata con smussamento e limite ±1 pp,
 * gap e inflazione con persistenza, shock deterministici dalla chiave del mondo e dell'annata.
 */
export function nextMacro(m: MacroState, key: string, p: { targetInflation: string; neutralRealRate: string; minRate: string; maxRate: string; maxRateChangePerSeason: string }): MacroState {
  const k = macroDynamics;
  const demandShock = D(standardNormal(`${key}:demand`)).times(k.demandShockSd);
  const costShock = D(standardNormal(`${key}:cost`)).times(k.costShockSd);
  const target = m.inflation.plus(p.neutralRealRate).plus(D(k.taylorInflation).times(m.inflation.minus(p.targetInflation))).plus(D(k.taylorGap).times(m.outputGap));
  let rate = D(k.rateSmoothing).times(m.baseRate).plus(D(1).minus(k.rateSmoothing).times(target));
  rate = clamp(rate, m.baseRate.minus(p.maxRateChangePerSeason), m.baseRate.plus(p.maxRateChangePerSeason));
  rate = clamp(rate, p.minRate, p.maxRate);
  const gap = D(k.gapPersistence).times(m.outputGap).minus(D(k.gapRateSensitivity).times(m.baseRate.minus(m.inflation).minus(p.neutralRealRate))).plus(demandShock);
  const inflation = clamp(D(k.inflationPersistence).times(m.inflation).plus(D(k.inflationAnchor).times(p.targetInflation)).plus(D(k.inflationGap).times(m.outputGap)).plus(costShock),
    k.inflationMin, k.inflationMax);
  const growth = D(k.baseGrowth).plus(gap.minus(m.outputGap));
  const r6 = (d: Decimal) => d.toDecimalPlaces(6);
  return {
    baseRate: r6(rate), inflation: r6(inflation), growth: r6(growth), outputGap: r6(gap),
    demandIndex: D(100).times(D(1).plus(D(k.demandGapElasticity).times(gap))).toDecimalPlaces(4),
    energyIndex: m.energyIndex.times(D(1).plus(inflation).plus(costShock)).toDecimalPlaces(4),
    laborIndex: m.laborIndex.times(D(1).plus(inflation)).toDecimalPlaces(4),
  };
}

const band = (x: number, points: Array<[number, number]>) => {
  // Interpolazione lineare su soglie ordinate (x crescente).
  if (x <= points[0]![0]) return points[0]![1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i]!; const [x0, y0] = points[i - 1]!;
    if (x <= x1) return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return points[points.length - 1]![1];
};

export interface RatingInput { debt: number; ebitda: number | null; debtService: number; equity: number; assets: number; liquid: number; currentLiabilities: number; missedRecent: number }

/**
 * Rating (§17): punteggi 0–100 su soglie versionate, pesati 25/25/20/15/15. Nessun indicatore
 * inesistente vale "infinito favorevole": senza EBITDA (startup) il rating è provvisorio.
 */
export function creditRating(i: RatingInput) {
  const w = credit.weights;
  const provisional = i.ebitda === null;
  const debtToEbitda = i.debt <= 0 ? 100 : i.ebitda && i.ebitda > 0 ? band(i.debt / i.ebitda, [[1, 100], [2, 85], [3, 70], [4, 55], [5, 40], [6, 20], [8, 0]]) : 0;
  const dscr = i.debtService <= 0 ? (i.debt <= 0 ? 100 : 50) : i.ebitda && i.ebitda > 0 ? band(i.ebitda / i.debtService, [[0.8, 0], [1, 25], [1.3, 60], [2, 85], [3, 100]]) : 0;
  const eqRatio = i.assets > 0 ? i.equity / i.assets : 0;
  const equityRatio = eqRatio <= 0 ? 0 : band(eqRatio, [[0.1, 25], [0.25, 50], [0.4, 75], [0.6, 100]]);
  const liq = i.currentLiabilities <= 0 ? (i.liquid > 0 ? 100 : 50) : band(i.liquid / i.currentLiabilities, [[0.5, 30], [1, 60], [2, 100]]);
  const history = Math.max(0, 100 - 25 * i.missedRecent);
  const components = { debtToEbitda, dscr, equityRatio, liquidity: liq, history };
  // Startup senza annata chiusa: patrimonio, liquidità e storico, con tetto al rating provvisorio BBB.
  let score = provisional
    ? Math.min(credit.startupScore, (equityRatio * w.equityRatio + liq * w.liquidity + history * w.history) / (w.equityRatio + w.liquidity + w.history))
    : (debtToEbitda * w.debtToEbitda + dscr * w.dscr + equityRatio * w.equityRatio + liq * w.liquidity + history * w.history) / 100;
  score = Math.round(score * 100) / 100;
  const cls = credit.classes.find((c) => score >= c.min)!.cls;
  return { score, cls, provisional, components };
}
export const spreadOf = (cls: string) => (credit.spreads as Record<string, string>)[cls] ?? null;
