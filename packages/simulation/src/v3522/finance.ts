/**
 * M08-S01 — Finanza aziendale (Master §13): prospetti contabili, rendiconto finanziario, indicatori e preventivo dei
 * prodotti di credito. Funzioni pure: nessun parametro inventato; tutto ciò che dipende da regole non approvate
 * (rating dinamico P0-21, patrimonio prudenziale definitivo, cash flow documentato per il DSCR) è restituito come blocco.
 */
import { D, type Decimal } from '../money';
import type { BalanceRegistry } from '@olive/balance/v3522';
import { CHART_OF_ACCOUNTS_V3522, type AccountTypeV3522 } from './accounts';

export type Balances = Readonly<Record<string, Decimal>>;
const TYPE = new Map(CHART_OF_ACCOUNTS_V3522.map((a) => [a.code, a.type]));
const NAME = new Map(CHART_OF_ACCOUNTS_V3522.map((a) => [a.code, a.name]));
export function accountType(code: string, fallback?: AccountTypeV3522): AccountTypeV3522 {
  const t = TYPE.get(code) ?? fallback;
  if (!t) throw new Error(`Conto ${code} fuori dal piano dei conti 3.5.22`);
  return t;
}
const sum = (b: Balances, codes: readonly string[]) => codes.reduce((a, c) => a.plus(b[c] ?? 0), D(0));
const m2 = (d: Decimal) => d.toFixed(2);

// ------------------------------------------------------------------------------------------------ stato patrimoniale
/** Gruppi dello stato patrimoniale (piano dei conti 3.5.22). Conti non elencati finiscono in «altro» del loro tipo. */
export const BS_GROUPS = {
  liquidity: ['1000'],
  receivables: ['1100', '1110'],
  inventory: ['1200', '1210', '1220', '1230', '1240'],
  deposits: ['1300'],
  fixedGross: ['1500', '1510', '1520', '1530'],
  accumulatedDepreciation: ['1590'],
  tradePayables: ['2000'],
  financialDebt: ['2100'],
  taxPayables: ['2200'],
  capital: ['3000'],
  retainedEarnings: ['3100'],
} as const;
const KNOWN = new Set(Object.values(BS_GROUPS).flat());

export interface BalanceSheet {
  assets: { liquidity: string; receivables: string; inventory: string; currentTotal: string; deposits: string; fixedGross: string; accumulatedDepreciation: string; fixedNet: string; other: string; total: string };
  liabilities: { tradePayables: string; financialDebt: string; taxPayables: string; other: string; total: string };
  equity: { capital: string; retainedEarnings: string; cumulativeResult: string; other: string; total: string };
  /** Attivo = passività + patrimonio netto (Master §13, «a ogni chiusura»). */
  balanced: boolean;
  difference: string;
}
/**
 * Stato patrimoniale da saldi naturali (attivi e costi in dare, il resto in avere). Senza scritture di chiusura il
 * risultato economico cumulato (ricavi − costi) è esposto nel patrimonio netto: PN contabile = attivo − passività.
 */
export function balanceSheet(b: Balances, types: Readonly<Record<string, AccountTypeV3522>> = {}): BalanceSheet {
  const t = (c: string) => accountType(c, types[c]);
  let otherA = D(0); let otherL = D(0); let otherE = D(0); let result = D(0);
  for (const [code, v] of Object.entries(b)) {
    const ty = t(code);
    if (ty === 'revenue') result = result.plus(v);
    else if (ty === 'expense') result = result.minus(v);
    else if (KNOWN.has(code as never)) continue;
    else if (ty === 'asset') otherA = otherA.plus(v);
    else if (ty === 'contra_asset') otherA = otherA.minus(v);
    else if (ty === 'liability') otherL = otherL.plus(v);
    else if (ty === 'equity') otherE = otherE.plus(v);
  }
  const g = (k: keyof typeof BS_GROUPS) => sum(b, BS_GROUPS[k]);
  const current = g('liquidity').plus(g('receivables')).plus(g('inventory'));
  const fixedNet = g('fixedGross').minus(g('accumulatedDepreciation'));
  const assets = current.plus(g('deposits')).plus(fixedNet).plus(otherA);
  const liab = g('tradePayables').plus(g('financialDebt')).plus(g('taxPayables')).plus(otherL);
  const equity = g('capital').plus(g('retainedEarnings')).plus(result).plus(otherE);
  return {
    assets: { liquidity: m2(g('liquidity')), receivables: m2(g('receivables')), inventory: m2(g('inventory')), currentTotal: m2(current), deposits: m2(g('deposits')),
      fixedGross: m2(g('fixedGross')), accumulatedDepreciation: m2(g('accumulatedDepreciation')), fixedNet: m2(fixedNet), other: m2(otherA), total: m2(assets) },
    liabilities: { tradePayables: m2(g('tradePayables')), financialDebt: m2(g('financialDebt')), taxPayables: m2(g('taxPayables')), other: m2(otherL), total: m2(liab) },
    equity: { capital: m2(g('capital')), retainedEarnings: m2(g('retainedEarnings')), cumulativeResult: m2(result), other: m2(otherE), total: m2(equity) },
    balanced: assets.eq(liab.plus(equity)), difference: m2(assets.minus(liab).minus(equity)),
  };
}

// ------------------------------------------------------------------------------------------------ conto economico
export const IS_GROUPS = {
  operatingRevenue: ['4000', '4100', '4200'],
  grants: ['4900'],
  cogs: ['5000'],
  operatingCosts: ['5100', '5200', '5450', '5700', '5800'],
  depreciation: ['5600'],
  disposalGains: ['4950'],
  disposalLosses: ['5950'],
  taxes: ['5900'],
} as const;
const IS_KNOWN = new Set(Object.values(IS_GROUPS).flat());

export interface IncomeStatement {
  lines: Array<{ code: string; name: string; amount: string }>;
  operatingRevenue: string; grants: string; cogs: string; grossMargin: string; operatingCosts: string; commissions: string;
  ebitda: string; depreciation: string; disposalGains: string; disposalLosses: string; ebit: string; otherNet: string;
  preTax: string; taxes: string; netResult: string;
}
/**
 * Conto economico dei movimenti di periodo (saldo naturale dei conti di ricavo e costo nel periodo). Struttura:
 * ricavi operativi − costo del venduto = margine lordo; − costi operativi (incluse commissioni 5450) + premi = EBITDA;
 * − ammortamenti + plusvalenze − minusvalenze = EBIT; ± conti economici non classificati; − imposte = risultato netto.
 */
export function incomeStatement(delta: Balances, types: Readonly<Record<string, AccountTypeV3522>> = {}): IncomeStatement {
  const lines: IncomeStatement['lines'] = [];
  let otherNet = D(0);
  for (const [code, v] of Object.entries(delta).sort(([a], [b]) => a.localeCompare(b))) {
    const ty = accountType(code, types[code]);
    if (ty !== 'revenue' && ty !== 'expense') continue;
    if (!v.eq(0)) lines.push({ code, name: NAME.get(code) ?? code, amount: m2(v) });
    if (!IS_KNOWN.has(code as never)) otherNet = ty === 'revenue' ? otherNet.plus(v) : otherNet.minus(v);
  }
  const g = (k: keyof typeof IS_GROUPS) => sum(delta, IS_GROUPS[k]);
  const gross = g('operatingRevenue').minus(g('cogs'));
  const ebitda = gross.minus(g('operatingCosts')).plus(g('grants'));
  const ebit = ebitda.minus(g('depreciation')).plus(g('disposalGains')).minus(g('disposalLosses'));
  const preTax = ebit.plus(otherNet);
  return { lines, operatingRevenue: m2(g('operatingRevenue')), grants: m2(g('grants')), cogs: m2(g('cogs')), grossMargin: m2(gross), operatingCosts: m2(g('operatingCosts')),
    commissions: m2(sum(delta, ['5450'])), ebitda: m2(ebitda), depreciation: m2(g('depreciation')), disposalGains: m2(g('disposalGains')), disposalLosses: m2(g('disposalLosses')),
    ebit: m2(ebit), otherNet: m2(otherNet), preTax: m2(preTax), taxes: m2(g('taxes')), netResult: m2(preTax.minus(g('taxes'))) };
}

// ------------------------------------------------------------------------------------------------ rendiconto finanziario
export const CASH_CATEGORIES = ['op_sales', 'op_purchases', 'op_taxes', 'op_other', 'investing', 'financing'] as const;
export type CashCategory = (typeof CASH_CATEGORIES)[number];
export const CASH_CATEGORY_LABEL: Record<CashCategory, string> = {
  op_sales: 'Incassi da vendite e clienti', op_purchases: 'Acquisti, costi operativi e fornitori', op_taxes: 'Imposte', op_other: 'Altri flussi operativi',
  investing: 'Investimenti e disinvestimenti', financing: 'Capitale e finanziamenti',
};
/**
 * Metodo diretto: ogni registrazione che muove la cassa (1000) è classificata dalle contropartite, con priorità
 * investimento > finanziamento > imposte > vendite > acquisti/costi > altro. Una registrazione non è mai ripartita.
 */
export function cashCategory(counterparts: readonly string[]): CashCategory {
  const has = (cs: readonly string[]) => counterparts.some((c) => cs.includes(c));
  if (has(['1500', '1510', '1520', '1530', '1590', '1300', '4950', '5950'])) return 'investing';
  if (has(['3000', '3100', '2100'])) return 'financing';
  if (has(['2200', '5900'])) return 'op_taxes';
  if (has(['1100', '1110', '4000', '4100', '4200', '4900'])) return 'op_sales';
  if (has(['2000', '1200', '1210', '1220', '1230', '1240', '5000', '5100', '5200', '5450', '5700', '5800'])) return 'op_purchases';
  return 'op_other';
}
export interface CashFlowStatement {
  rows: Array<{ category: CashCategory; label: string; amount: string }>;
  operating: string; investing: string; financing: string; netChange: string; opening: string; closing: string;
  /** Cassa iniziale + flussi = cassa finale. */
  reconciled: boolean;
}
export function cashFlowStatement(flows: Readonly<Partial<Record<CashCategory, Decimal>>>, opening: Decimal, closing: Decimal): CashFlowStatement {
  const f = (c: CashCategory) => flows[c] ?? D(0);
  const op = f('op_sales').plus(f('op_purchases')).plus(f('op_taxes')).plus(f('op_other'));
  const net = op.plus(f('investing')).plus(f('financing'));
  return { rows: CASH_CATEGORIES.map((c) => ({ category: c, label: CASH_CATEGORY_LABEL[c], amount: m2(f(c)) })),
    operating: m2(op), investing: m2(f('investing')), financing: m2(f('financing')), netChange: m2(net), opening: m2(opening), closing: m2(closing), reconciled: opening.plus(net).eq(closing) };
}

// ------------------------------------------------------------------------------------------------ indicatori
export interface Indicator { key: string; label: string; value: string | null; unit: 'eur' | 'ratio' | 'pct'; formula: string; reason?: string }
/**
 * Indicatori economici e finanziari con definizione contabile standard sui dati reali dell'azienda. Nessuna soglia
 * o giudizio (le soglie di rating sono P0-21): denominatore nullo o negativo → valore non disponibile con motivo.
 */
export function indicators(bs: BalanceSheet, is: IncomeStatement, availableCash: Decimal): { economic: Indicator[]; financial: Indicator[] } {
  const ratio = (key: string, label: string, n: Decimal, d: Decimal, formula: string, unit: 'ratio' | 'pct'): Indicator =>
    d.gt(0) ? { key, label, value: (unit === 'pct' ? n.div(d).times(100) : n.div(d)).toFixed(unit === 'pct' ? 1 : 2), unit, formula }
      : { key, label, value: null, unit, formula, reason: 'Denominatore nullo o negativo nel periodo' };
  const rev = D(is.operatingRevenue);
  const cur = D(bs.assets.currentTotal); const shortLiab = D(bs.liabilities.tradePayables).plus(bs.liabilities.taxPayables);
  const equity = D(bs.equity.total); const liab = D(bs.liabilities.total); const assets = D(bs.assets.total);
  return {
    economic: [
      { key: 'revenue', label: 'Ricavi operativi', value: is.operatingRevenue, unit: 'eur', formula: '4000 + 4100 + 4200' },
      ratio('gross_margin_pct', 'Margine lordo', D(is.grossMargin), rev, '(ricavi − costo del venduto) / ricavi', 'pct'),
      { key: 'ebitda', label: 'EBITDA', value: is.ebitda, unit: 'eur', formula: 'margine lordo − costi operativi + premi' },
      ratio('ebitda_pct', 'EBITDA sui ricavi', D(is.ebitda), rev, 'EBITDA / ricavi', 'pct'),
      { key: 'ebit', label: 'EBIT', value: is.ebit, unit: 'eur', formula: 'EBITDA − ammortamenti + plusvalenze − minusvalenze' },
      { key: 'net_result', label: 'Risultato netto', value: is.netResult, unit: 'eur', formula: 'EBIT ± altri − imposte' },
      ratio('commission_pct', 'Commissioni sui ricavi', D(is.commissions), rev, '5450 / ricavi', 'pct'),
    ],
    financial: [
      { key: 'available_cash', label: 'Liquidità disponibile', value: availableCash.toFixed(2), unit: 'eur', formula: 'cassa contabile − prenotata' },
      ratio('current_ratio', 'Liquidità corrente', cur, shortLiab, '(cassa + crediti + scorte) / (debiti fornitori + tributari)', 'ratio'),
      ratio('equity_ratio', 'Patrimonio netto su attivo', equity, assets, 'PN / attivo', 'pct'),
      ratio('debt_to_equity', 'Passività su patrimonio netto', liab, equity, 'passività / PN', 'ratio'),
      ratio('financial_debt_to_equity', 'Debito finanziario su patrimonio netto', D(bs.liabilities.financialDebt), equity, '2100 / PN', 'ratio'),
    ],
  };
}

// ------------------------------------------------------------------------------------------------ prodotti di credito
export type LoanProduct = 'realestate' | 'equipment';
/** Corrispondenza finalità → prodotto (Master §13: mutuo immobiliare, finanziamento strumentale). */
export const LOAN_PURPOSE_PRODUCT: Record<string, LoanProduct | null> = {
  land: 'realestate', building: 'realestate', warehouse: 'realestate', office: 'realestate',
  new_machine: 'equipment', silo: 'equipment', upgrade: 'equipment', used_machine: 'equipment',
  grove_renewal: null, // finalità con LTV e durata nel registro ma senza prodotto assegnato dal Master
};
/** Rata annua costante (ammortamento francese, rata per annata). */
export function frenchInstallment(principal: Decimal, rate: number, annate: number): Decimal {
  if (annate <= 0) throw new Error('Durata non valida');
  if (rate === 0) return principal.div(annate);
  const r = D(rate); return principal.times(r).div(D(1).minus(D(1).plus(r).pow(-annate)));
}
export interface CreditBlock { code: string; reason: string }
export interface LoanQuote {
  product: LoanProduct | null; purpose: string; rating: string; ratingDynamic: false; rate: number | null;
  assetPriceEur: string; requestedEur: string; ltvMax: number; ltvMaxEur: string; ownShareEur: string; durationRange: [number, number]; durationAnnate: number;
  installmentEur: string | null; totalInterestEur: string | null; globalCapEur: string; committedEur: string; capHeadroomEur: string; dscrMin: number | null;
  checks: Array<{ key: string; label: string; ok: boolean | null; detail: string }>;
  blocks: CreditBlock[];
}
/**
 * Preventivo di mutuo o finanziamento strumentale (OE-030). Calcolabili dai parametri approvati: tasso per rating,
 * LTV e importo massimo, durata, rata francese, quota propria, margine del cap globale. Non decidibili senza regole
 * approvate: rating dinamico (P0-21), collateral prudenziale (proposta M08), DSCR su cash flow documentato.
 * La conferma resta bloccata finché esistono blocchi.
 */
export function loanQuote(reg: BalanceRegistry, i: { purpose: string; assetPriceEur: Decimal; requestedEur: Decimal; durationAnnate: number; equityEur: Decimal; committedEur: Decimal; availableCashEur: Decimal }): LoanQuote {
  const rating = reg.param<string>('finance.rating_start');
  const ltvTable = reg.param<Record<string, number>>('finance.ltv');
  const durTable = reg.param<Record<string, [number, number]>>('finance.duration_annate');
  if (!(i.purpose in ltvTable)) throw new Error(`Finalità ${i.purpose} non prevista dal registro`);
  const product = LOAN_PURPOSE_PRODUCT[i.purpose] ?? null;
  const ltv = ltvTable[i.purpose]!; const range = durTable[i.purpose]!;
  const rate = product ? reg.param<Record<string, number | null>>('finance.rates')[product]![rating] ?? null : null;
  const cap = D(Math.max(0, i.equityEur.toNumber())).times(reg.param<Record<string, number>>('finance.rating_cap')[rating]!);
  const ltvMaxEur = i.assetPriceEur.times(ltv); const own = i.assetPriceEur.minus(i.requestedEur);
  const headroom = cap.minus(i.committedEur);
  const n = i.durationAnnate;
  const inst = rate !== null && n > 0 ? frenchInstallment(i.requestedEur, rate, n) : null;
  const checks: LoanQuote['checks'] = [
    { key: 'ltv', label: 'Importo entro LTV', ok: i.requestedEur.gt(0) && i.requestedEur.lte(ltvMaxEur), detail: `massimo ${ltvMaxEur.toFixed(2)} € (LTV ${Math.round(ltv * 100)}%)` },
    { key: 'duration', label: 'Durata ammessa', ok: Number.isInteger(n) && n >= range[0] && n <= range[1], detail: `${range[0]}–${range[1]} annate` },
    { key: 'cap', label: 'Margine del cap complessivo', ok: i.requestedEur.lte(headroom), detail: `cap ${cap.toFixed(2)} € = max(0, PN) × ${reg.param<Record<string, number>>('finance.rating_cap')[rating]} (rating ${rating}); impegnato ${i.committedEur.toFixed(2)} €` },
    { key: 'own_share', label: 'Quota propria da liquidità disponibile', ok: own.gte(0) && own.lte(i.availableCashEur), detail: `quota propria ${own.toFixed(2)} €, disponibile ${i.availableCashEur.toFixed(2)} €` },
    { key: 'collateral', label: 'Collateral prudenziale', ok: null, detail: 'Valorizzazione prudenziale non ancora approvata (proposta M08)' },
    { key: 'dscr', label: `DSCR ≥ ${reg.param<Record<string, number | null>>('finance.dscr')[rating] ?? '—'}`, ok: null, detail: 'Cash flow «ragionevolmente documentato» non ancora definito' },
  ];
  const blocks: CreditBlock[] = [
    ...(product ? [] : [{ code: 'PRODUCT_UNDEFINED', reason: `Nessun prodotto di credito assegnato alla finalità ${i.purpose} dal Master` }]),
    { code: 'P0-21', reason: 'Rating dinamico non attivo: normalizzazione dei sotto-punteggi da approvare (rating statico di partenza)' },
    { code: 'PRUDENTIAL_EQUITY', reason: 'Collateral e patrimonio prudenziale definitivi da approvare' },
    { code: 'DSCR_CASHFLOW', reason: 'Definizione del cash flow documentato per il DSCR da approvare' },
  ];
  return { product, purpose: i.purpose, rating, ratingDynamic: false, rate, assetPriceEur: m2(i.assetPriceEur), requestedEur: m2(i.requestedEur), ltvMax: ltv, ltvMaxEur: m2(ltvMaxEur),
    ownShareEur: m2(own), durationRange: range, durationAnnate: n, installmentEur: inst ? m2(inst) : null, totalInterestEur: inst ? m2(inst.times(n).minus(i.requestedEur)) : null,
    globalCapEur: m2(cap), committedEur: m2(i.committedEur), capHeadroomEur: m2(headroom), dscrMin: reg.param<Record<string, number | null>>('finance.dscr')[rating] ?? null, checks, blocks };
}

/**
 * Termini del fido revolving (Master §13): min(quota PN, quota fatturato medio delle ultime annate o cap startup,
 * margine cap globale, limite DSCR). Il limite DSCR non è calcolabile senza definizione approvata: il fido non è
 * concedibile; si espongono i termini calcolabili.
 */
export function revolvingTerms(reg: BalanceRegistry, i: { equityEur: Decimal; closedAnnateRevenue: Decimal[]; committedEur: Decimal }) {
  const rating = reg.param<string>('finance.rating_start');
  const rolling = reg.param<number>('finance.rolling_annate');
  const last = i.closedAnnateRevenue.slice(-rolling);
  const equityTerm = D(Math.max(0, i.equityEur.toNumber())).times(reg.param<number>('finance.revolving_equity_cap'));
  const startup = last.length === 0;
  const avg = startup ? null : last.reduce((a, b) => a.plus(b), D(0)).div(last.length);
  const revenueTerm = startup ? D(reg.param<number>('finance.revolving_startup_revenue_limit_eur')) : avg!.times(reg.param<number>('finance.revolving_revenue_cap'));
  const cap = D(Math.max(0, i.equityEur.toNumber())).times(reg.param<Record<string, number>>('finance.rating_cap')[rating]!);
  const capTerm = cap.minus(i.committedEur);
  const computable = Decimal_min([equityTerm, revenueTerm, capTerm]);
  return { rating, rate: reg.param<Record<string, number | null>>('finance.rates').revolving?.[rating] ?? null, equityTermEur: m2(equityTerm), revenueTermEur: m2(revenueTerm),
    revenueBasis: startup ? 'startup' as const : 'average' as const, annateUsed: last.length, averageRevenueEur: avg ? m2(avg) : null, capTermEur: m2(capTerm), dscrTermEur: null,
    upperBoundEur: m2(computable.lt(0) ? D(0) : computable),
    blocks: [{ code: 'DSCR_CASHFLOW', reason: 'Limite DSCR non calcolabile: definizione del cash flow documentato da approvare' }, { code: 'P0-21', reason: 'Rating dinamico non attivo' }] as CreditBlock[] };
}
function Decimal_min(xs: Decimal[]): Decimal { return xs.reduce((a, b) => (b.lt(a) ? b : a)); }
