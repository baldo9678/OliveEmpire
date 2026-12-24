/**
 * M08-S01 — Finanza aziendale (Master §13): prospetti contabili, rendiconto finanziario, indicatori e preventivo dei
 * prodotti di credito. Funzioni pure: nessun parametro inventato; tutto ciò che dipende da regole non approvate
 * (rating dinamico P0-21, patrimonio prudenziale definitivo, cash flow documentato per il DSCR) è restituito come blocco.
 */
import { D, type Decimal, type DecimalLike } from '../money';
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
  commissionPayables: ['2300'],
  capital: ['3000'],
  retainedEarnings: ['3100'],
} as const;
const KNOWN = new Set(Object.values(BS_GROUPS).flat());

export interface BalanceSheet {
  assets: { liquidity: string; receivables: string; inventory: string; currentTotal: string; deposits: string; fixedGross: string; accumulatedDepreciation: string; fixedNet: string; other: string; total: string };
  liabilities: { tradePayables: string; financialDebt: string; taxPayables: string; commissionPayables: string; other: string; total: string };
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
  const liab = g('tradePayables').plus(g('financialDebt')).plus(g('taxPayables')).plus(g('commissionPayables')).plus(otherL);
  const equity = g('capital').plus(g('retainedEarnings')).plus(result).plus(otherE);
  return {
    assets: { liquidity: m2(g('liquidity')), receivables: m2(g('receivables')), inventory: m2(g('inventory')), currentTotal: m2(current), deposits: m2(g('deposits')),
      fixedGross: m2(g('fixedGross')), accumulatedDepreciation: m2(g('accumulatedDepreciation')), fixedNet: m2(fixedNet), other: m2(otherA), total: m2(assets) },
    liabilities: { tradePayables: m2(g('tradePayables')), financialDebt: m2(g('financialDebt')), taxPayables: m2(g('taxPayables')), commissionPayables: m2(g('commissionPayables')), other: m2(otherL), total: m2(liab) },
    equity: { capital: m2(g('capital')), retainedEarnings: m2(g('retainedEarnings')), cumulativeResult: m2(result), other: m2(otherE), total: m2(equity) },
    balanced: assets.eq(liab.plus(equity)), difference: m2(assets.minus(liab).minus(equity)),
  };
}

// ------------------------------------------------------------------------------------------------ conto economico
export const IS_GROUPS = {
  operatingRevenue: ['4000', '4100', '4200'],
  grants: ['4900'],
  cogs: ['5000'],
  operatingCosts: ['5100', '5200', '5300', '5400', '5450', '5460', '5700', '5800', '5810', '5850'],
  depreciation: ['5600'],
  disposalGains: ['4950'],
  disposalLosses: ['5950'],
  financialCharges: ['5750'],
  taxes: ['5900'],
} as const;
const IS_KNOWN = new Set(Object.values(IS_GROUPS).flat());

export interface IncomeStatement {
  lines: Array<{ code: string; name: string; amount: string }>;
  operatingRevenue: string; grants: string; cogs: string; grossMargin: string; operatingCosts: string; commissions: string;
  ebitda: string; depreciation: string; disposalGains: string; disposalLosses: string; ebit: string; financialCharges: string; otherNet: string;
  preTax: string; taxes: string; netResult: string;
}
/**
 * Conto economico dei movimenti di periodo (saldo naturale dei conti di ricavo e costo nel periodo). Struttura:
 * ricavi operativi − costo del venduto = margine lordo; − costi operativi (incluse commissioni 5450) + premi = EBITDA;
 * − ammortamenti + plusvalenze − minusvalenze = EBIT; − oneri finanziari (5750) ± conti non classificati = ante imposte;
 * − imposte = risultato netto.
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
  const preTax = ebit.minus(g('financialCharges')).plus(otherNet);
  return { lines, operatingRevenue: m2(g('operatingRevenue')), grants: m2(g('grants')), cogs: m2(g('cogs')), grossMargin: m2(gross), operatingCosts: m2(g('operatingCosts')),
    commissions: m2(sum(delta, ['5450'])), ebitda: m2(ebitda), depreciation: m2(g('depreciation')), disposalGains: m2(g('disposalGains')), disposalLosses: m2(g('disposalLosses')),
    ebit: m2(ebit), financialCharges: m2(g('financialCharges')), otherNet: m2(otherNet), preTax: m2(preTax), taxes: m2(g('taxes')), netResult: m2(preTax.minus(g('taxes'))) };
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
  if (has(['3000', '3100', '2100', '2150', '5750'])) return 'financing';
  if (has(['2200', '5900'])) return 'op_taxes';
  if (has(['1100', '1110', '4000', '4100', '4200', '4900'])) return 'op_sales';
  if (has(['2000', '1200', '1210', '1220', '1230', '1240', '5000', '5100', '5200', '5300', '5400', '5450', '5700', '5800', '5850'])) return 'op_purchases';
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
  const cur = D(bs.assets.currentTotal); const shortLiab = D(bs.liabilities.tradePayables).plus(bs.liabilities.taxPayables).plus(bs.liabilities.commissionPayables);
  const equity = D(bs.equity.total); const liab = D(bs.liabilities.total); const assets = D(bs.assets.total);
  return {
    economic: [
      { key: 'revenue', label: 'Ricavi operativi', value: is.operatingRevenue, unit: 'eur', formula: '4000 + 4100 + 4200' },
      ratio('gross_margin_pct', 'Margine lordo', D(is.grossMargin), rev, '(ricavi − costo del venduto) / ricavi', 'pct'),
      { key: 'ebitda', label: 'EBITDA', value: is.ebitda, unit: 'eur', formula: 'margine lordo − costi operativi + premi' },
      ratio('ebitda_pct', 'EBITDA sui ricavi', D(is.ebitda), rev, 'EBITDA / ricavi', 'pct'),
      { key: 'ebit', label: 'EBIT', value: is.ebit, unit: 'eur', formula: 'EBITDA − ammortamenti + plusvalenze − minusvalenze' },
      { key: 'net_result', label: 'Risultato netto', value: is.netResult, unit: 'eur', formula: 'EBIT − oneri finanziari ± altri − imposte' },
      ratio('commission_pct', 'Commissioni sui ricavi', D(is.commissions), rev, '5450 / ricavi', 'pct'),
    ],
    financial: [
      { key: 'available_cash', label: 'Liquidità disponibile', value: availableCash.toFixed(2), unit: 'eur', formula: 'cassa contabile − prenotata' },
      ratio('current_ratio', 'Liquidità corrente', cur, shortLiab, '(cassa + crediti + scorte) / (debiti fornitori, tributari e commissioni da regolare)', 'ratio'),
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
export type Check = { key: string; label: string; ok: boolean | null; detail: string };
export interface LoanQuote {
  product: LoanProduct | null; purpose: string; rating: string; ratingDynamic: boolean; rate: number | null; classRate: number | null; cfoDiscountPp: number; startup: boolean;
  assetPriceEur: string; requestedEur: string; ltvMax: number; ltvMaxEur: string; ownShareEur: string; durationRange: [number, number]; durationAnnate: number;
  installmentEur: string | null; totalInterestEur: string | null; globalCapEur: string; committedEur: string; capHeadroomEur: string; dscrMin: number | null; dscrProspective: number | null;
  collateralValueEur: string | null; collateralFinanceableEur: string | null;
  checks: Check[];
  blocks: CreditBlock[];
}
/** Contesto del credito calcolato dal servizio: rating corrente, base patrimoniale prudenziale, DSCR e garanzia, blocchi di stato. */
export interface CreditContext {
  rating: string; ratingDynamic: boolean; prudentialEquityEur: Decimal; committedEur: Decimal; availableCashEur: Decimal;
  averageOperatingCashFlow: Decimal | null; existingServiceEur: Decimal;
  collateral: CollateralInput | null; assetLifeAnnate: number | null; stateBlocks: CreditBlock[];
  /** M09-S02: sconto CFO sul tasso dei soli nuovi contratti (punti percentuali, `management.cfo_rate_discount_pp`); 0 senza CFO. */
  cfoDiscountPp?: number;
  /** 3.5.22.11 (MIG-DISC-34): azienda senza annate chiuse → procedura startup sui flussi contrattuali netti documentati. */
  startup?: { contractualNetFlowsEur: Decimal; detail: string } | null;
  /** Decisione del proprietario (24/12/2026): senza annate chiuse e senza flussi contrattuali netti il DSCR non è valutabile e non blocca; restano cap startup, LTV e garanzia. */
  startupDscrWaiver?: boolean;
  /** 3.5.22.11 (MIG-DISC-35): spiegazione della vita finanziabile delle macchine a ore. */
  assetLifeNote?: string | null;
}
/**
 * Tasso del nuovo contratto con lo sconto CFO (Master §15, decisione 6 approvata): tasso di classe − sconto in punti
 * percentuali, mai sotto `management.cfo_rate_floor`; se il tasso di classe è già sotto il pavimento resta invariato.
 */
export function cfoRate(reg: BalanceRegistry, classRate: number | null, discountPp: number): number | null {
  if (classRate === null || !(discountPp > 0)) return classRate;
  const floor = reg.param<number>('management.cfo_rate_floor');
  if (classRate <= floor) return classRate;
  return Math.max(floor, Number((classRate - discountPp / 100).toFixed(6)));
}
/**
 * Preventivo e verifica di mutuo o finanziamento strumentale (OE-030, 3.5.22.10): tasso per classe di rating corrente,
 * LTV e importo massimo, durata (e vita utile residua), rata francese, quota propria dalla sola liquidità disponibile,
 * margine del cap = max(0, patrimonio prudenziale) × cap di classe − impegnato, garanzia sul bene finanziato, DSCR
 * prospettico ≥ minimo di classe. Approvabile solo se tutte le verifiche sono positive e non esistono blocchi.
 */
export function loanQuote(reg: BalanceRegistry, i: { purpose: string; assetPriceEur: Decimal; requestedEur: Decimal; durationAnnate: number }, c: CreditContext): LoanQuote {
  const ltvTable = reg.param<Record<string, number>>('finance.ltv');
  const durTable = reg.param<Record<string, [number, number]>>('finance.duration_annate');
  if (!(i.purpose in ltvTable)) throw new Error(`Finalità ${i.purpose} non prevista dal registro`);
  const rating = c.rating;
  const product = purposeProduct(reg, i.purpose);
  const ltv = ltvTable[i.purpose]!; const range = durTable[i.purpose]!;
  const classRate = product ? reg.param<Record<string, Record<string, number | null>>>('finance.rates')[product]![rating] ?? null : null;
  const rate = cfoRate(reg, classRate, c.cfoDiscountPp ?? 0);
  const capFactor = reg.param<Record<string, number>>('finance.rating_cap')[rating]!;
  const startup = c.ratingDynamic && c.averageOperatingCashFlow === null && c.startup ? c.startup : null;
  const ratingCap = D(Math.max(0, c.prudentialEquityEur.toNumber())).times(capFactor);
  const startupCap = startup ? D(Math.max(0, c.prudentialEquityEur.toNumber())).times(reg.param<number>('finance.startup_capacity_fraction')) : null;
  const cap = startupCap && startupCap.lt(ratingCap) ? startupCap : ratingCap;
  const ltvMaxEur = i.assetPriceEur.times(ltv); const own = i.assetPriceEur.minus(i.requestedEur);
  const headroom = cap.minus(c.committedEur);
  const n = i.durationAnnate;
  const inst = rate !== null && n > 0 && Number.isInteger(n) ? frenchInstallment(i.requestedEur, rate, n) : null;
  const dscrMin = reg.param<Record<string, number | null>>('finance.dscr')[rating] ?? null;
  const ds0 = c.ratingDynamic ? prospectiveDscr({ averageOperatingCashFlow: startup ? startup.contractualNetFlowsEur : c.averageOperatingCashFlow, existingServiceEur: c.existingServiceEur, newServiceEur: inst ?? D(0), minDscr: dscrMin }) : null;
  const noFlows = !!(ds0 && startup && !ds0.ok && startup.contractualNetFlowsEur.lte(0));
  const ds = noFlows
    ? (c.startupDscrWaiver
      ? { ...ds0!, ok: true, code: 'STARTUP_DSCR_WAIVED', reason: 'Non applicabile: nessuna annata chiusa e nessun flusso contrattuale netto documentato (startup). Restano cap startup, LTV, durata e garanzia.' }
      : { ...ds0!, code: 'STARTUP_NO_CONTRACT_FLOWS', reason: 'Procedura startup: nessun flusso contrattuale netto documentato per l’annata successiva (vendite ipotetiche, merce invenduta e clienti non acquisiti esclusi)' })
    : ds0;
  const col = c.ratingDynamic && c.collateral ? collateralCheck(c.collateral, ltv, i.requestedEur) : null;
  const checks: Check[] = [
    { key: 'ltv', label: 'Importo entro LTV', ok: i.requestedEur.gt(0) && i.requestedEur.lte(ltvMaxEur), detail: `massimo ${ltvMaxEur.toFixed(2)} € (LTV ${Math.round(ltv * 100)}%)` },
    { key: 'duration', label: 'Durata ammessa', ok: Number.isInteger(n) && n >= range[0] && n <= range[1], detail: `${range[0]}–${range[1]} annate` },
    { key: 'useful_life', label: 'Durata entro la vita utile residua', ok: c.assetLifeAnnate === null ? true : n <= c.assetLifeAnnate, detail: c.assetLifeNote ?? (c.assetLifeAnnate === null ? 'bene non ammortizzato (terreno)' : `vita utile residua ${c.assetLifeAnnate} annate`) },
    { key: 'cap', label: 'Margine del cap bancario', ok: i.requestedEur.lte(headroom), detail: startupCap && cap.eq(startupCap)
      ? `cap startup ${cap.toFixed(2)} € = ${reg.param<number>('finance.startup_capacity_fraction') * 100}% del patrimonio prudenziale positivo ${c.prudentialEquityEur.toFixed(2)} € (nessuna annata chiusa); impegnato ${c.committedEur.toFixed(2)} €`
      : `cap ${cap.toFixed(2)} € = max(0, patrimonio prudenziale ${c.prudentialEquityEur.toFixed(2)}) × ${capFactor} (rating ${rating}); impegnato ${c.committedEur.toFixed(2)} €` },
    { key: 'own_share', label: 'Quota propria dalla liquidità disponibile (mai dal fido)', ok: own.gte(0) && own.lte(c.availableCashEur), detail: `quota propria ${own.toFixed(2)} €, disponibile ${c.availableCashEur.toFixed(2)} €` },
    { key: 'collateral', label: 'Garanzia sul bene finanziato', ok: col ? col.ok : null, detail: col ? (col.reason ?? `valore ${col.valueEur} €, finanziabile ${col.financeableEur} €`) : c.ratingDynamic ? 'Bene da indicare nell’acquisto' : 'Regole di garanzia non attive per lo snapshot del mondo' },
    { key: 'dscr', label: `DSCR prospettico ≥ ${dscrMin ?? '—'}${startup ? ' (procedura startup: flussi contrattuali netti)' : ''}`, ok: ds ? ds.ok : null, detail: ds ? (ds.reason ?? `DSCR ${ds.dscr === null ? 'n.d. (nessun servizio)' : ds.dscr.toFixed(2)}${startup ? ` su flussi contrattuali netti ${startup.contractualNetFlowsEur.toFixed(2)} € (${startup.detail})` : ''}`) : 'Regole DSCR non attive per lo snapshot del mondo' },
  ];
  const blocks: CreditBlock[] = [
    ...(product ? [] : [{ code: 'PRODUCT_UNDEFINED', reason: `Nessun prodotto di credito assegnato alla finalità ${i.purpose}` }]),
    ...(c.ratingDynamic ? [] : [{ code: 'P0-21', reason: 'Snapshot del mondo anteriore alla 3.5.22.10: rating statico, credito bancario non attivabile' }]),
    ...(rate === null && product ? [{ code: 'RATE_UNDEFINED', reason: `Nessun tasso per la classe ${rating}: nessun nuovo credito` }] : []),
    ...c.stateBlocks,
  ];
  return { product, purpose: i.purpose, rating, ratingDynamic: c.ratingDynamic, rate, classRate, cfoDiscountPp: c.cfoDiscountPp ?? 0, startup: !!startup, assetPriceEur: m2(i.assetPriceEur), requestedEur: m2(i.requestedEur), ltvMax: ltv, ltvMaxEur: m2(ltvMaxEur),
    ownShareEur: m2(own), durationRange: range, durationAnnate: n, installmentEur: inst ? m2(inst) : null, totalInterestEur: inst ? m2(inst.times(n).minus(i.requestedEur)) : null,
    globalCapEur: m2(cap), committedEur: m2(c.committedEur), capHeadroomEur: m2(headroom), dscrMin, dscrProspective: ds?.dscr ?? null,
    collateralValueEur: col?.valueEur ?? null, collateralFinanceableEur: col?.financeableEur ?? null, checks, blocks };
}
/** Approvabile: nessun blocco e tutte le verifiche positive (una verifica non decidibile non approva). */
export function quoteApprovable(q: LoanQuote): boolean { return q.blocks.length === 0 && q.checks.every((k) => k.ok === true); }
/**
 * Importo massimo finanziabile per l'acquisto (offerta predefinita): il più alto capitale per cui tutte le verifiche del
 * credito, tranne la quota propria, sono positive e non ci sono blocchi. Ricerca binaria al centesimo sulle stesse regole di
 * `loanQuote` (nessuna formula duplicata; le verifiche sono monotone nell'importo). 0 se nemmeno 0,01 € è approvabile.
 */
export function maxFinanceablePrincipal(reg: BalanceRegistry, i: { purpose: string; assetPriceEur: Decimal; durationAnnate: number }, c: CreditContext): Decimal {
  const ok = (p: Decimal) => { const q = loanQuote(reg, { ...i, requestedEur: p }, c); return q.blocks.length === 0 && q.checks.filter((k) => k.key !== 'own_share').every((k) => k.ok === true); };
  const cent = D('0.01');
  if (i.assetPriceEur.lt(cent) || !ok(cent)) return D(0);
  if (ok(i.assetPriceEur)) return i.assetPriceEur.toDecimalPlaces(2, 1);
  let lo = 1; let hi = i.assetPriceEur.times(100).floor().toNumber(); // in centesimi: ok(lo) vero, ok(hi) falso
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (ok(D(mid).div(100))) lo = mid; else hi = mid; }
  return D(lo).div(100);
}
/** Durata predefinita: la più lunga ammessa dal prodotto e dalla vita utile residua (rata più bassa), mai sotto il minimo. */
export function defaultFinancingDuration(reg: BalanceRegistry, purpose: string, assetLifeAnnate: number | null): number {
  const range = reg.param<Record<string, [number, number]>>('finance.duration_annate')[purpose]!;
  return Math.max(range[0], assetLifeAnnate === null ? range[1] : Math.min(range[1], assetLifeAnnate));
}

/**
 * Termini del fido revolving (Master §13): min(quota del patrimonio prudenziale, quota del fatturato medio delle ultime
 * annate o cap startup, margine del cap, limite DSCR). Limite DSCR = (OCF / DSCRmin − servizio esistente) / tasso.
 * Concessione e utilizzo restano non attivabili finché non sono definiti i costi operativi ammessi al draw automatico e
 * la soglia di saturazione (MIG-DISC-31).
 */
export function revolvingTerms(reg: BalanceRegistry, i: { equityEur: Decimal; closedAnnateRevenue: Decimal[]; committedEur: Decimal; rating?: string; averageOperatingCashFlow?: Decimal | null; existingServiceEur?: Decimal; dynamic?: boolean; usesApproved?: boolean; startupContractFlowsEur?: Decimal | null; grantedEur?: Decimal; startupDscrWaiver?: boolean }) {
  const rating = i.rating ?? reg.param<string>('finance.rating_start');
  const rolling = reg.param<number>('finance.rolling_annate');
  const last = i.closedAnnateRevenue.slice(-rolling);
  const equityTerm = D(Math.max(0, i.equityEur.toNumber())).times(reg.param<number>('finance.revolving_equity_cap'));
  const startup = last.length === 0;
  const avg = startup ? null : last.reduce((a, b) => a.plus(b), D(0)).div(last.length);
  const revenueTerm = startup ? D(reg.param<number>('finance.revolving_startup_revenue_limit_eur')) : avg!.times(reg.param<number>('finance.revolving_revenue_cap'));
  const cap = D(Math.max(0, i.equityEur.toNumber())).times(reg.param<Record<string, number>>('finance.rating_cap')[rating]!);
  const capTerm = cap.minus(i.committedEur).plus(i.grantedEur ?? D(0)); // il fido già concesso è nell'impegnato: non contarlo due volte
  const rate = reg.param<Record<string, Record<string, number | null>>>('finance.rates').revolving?.[rating] ?? null;
  const dscrMin = reg.param<Record<string, number | null>>('finance.dscr')[rating] ?? null;
  // 3.5.22.11: senza annate chiuse il limite DSCR usa i soli flussi contrattuali netti documentati (procedura startup)
  const ocf = i.averageOperatingCashFlow ?? (i.usesApproved && i.startupContractFlowsEur && i.startupContractFlowsEur.gt(0) ? i.startupContractFlowsEur : null);
  const head = i.dynamic ? dscrServiceHeadroom(ocf, i.existingServiceEur ?? D(0), dscrMin) : null;
  const dscrTerm = head !== null && rate ? head.div(rate) : null;
  const terms = [equityTerm, revenueTerm, capTerm, ...(dscrTerm ? [dscrTerm] : [])];
  const computable = Decimal_min(terms);
  const blocks: CreditBlock[] = [
    ...(i.dynamic ? (dscrTerm === null && !i.startupDscrWaiver ? [{ code: 'DSCR_NO_HISTORY', reason: 'Limite DSCR non calcolabile: nessuna annata chiusa con flussi documentati né flussi contrattuali netti positivi' }] : []) : [{ code: 'P0-21', reason: 'Snapshot del mondo anteriore alla 3.5.22.10: rating statico' }]),
    ...(i.usesApproved ? [] : [{ code: 'MIG-DISC-31', reason: 'Concessione e utilizzo del fido non attivabili: costi operativi ammessi al draw automatico e soglia di saturazione non definiti dal Master' }]),
    ...(rate === null ? [{ code: 'RATE_UNDEFINED', reason: `Nessun tasso del fido per la classe ${rating}` }] : []),
  ];
  return { rating, rate, equityTermEur: m2(equityTerm), revenueTermEur: m2(revenueTerm),
    revenueBasis: startup ? 'startup' as const : 'average' as const, annateUsed: last.length, averageRevenueEur: avg ? m2(avg) : null, capTermEur: m2(capTerm), dscrTermEur: dscrTerm ? m2(dscrTerm) : null,
    upperBoundEur: m2(computable.lt(0) ? D(0) : computable), blocks };
}
function Decimal_min(xs: Decimal[]): Decimal { return xs.reduce((a, b) => (b.lt(a) ? b : a)); }

// ================================================================================================ M08-S02
// ------------------------------------------------------------------------------------------------ piano francese
export interface PlanRow { n: number; dueAt: string; installmentEur: string; interestEur: string; principalEur: string; outstandingEur: string }
/**
 * Piano di ammortamento francese con rata per annata (Master §13: tasso fisso per contratto). Scadenze a ogni annata
 * reale dall'erogazione (`clock.season_real_h`). Arrotondamento al centesimo per rata; l'ultima quota capitale chiude
 * il residuo esatto (nessun residuo d'arrotondamento).
 */
export function amortizationPlan(principal: Decimal, rate: number, annate: number, start: Date, seasonRealH: number): PlanRow[] {
  const inst = frenchInstallment(principal, rate, annate).toDecimalPlaces(2);
  const rows: PlanRow[] = []; let out = principal;
  for (let n = 1; n <= annate; n++) {
    const interest = out.times(rate).toDecimalPlaces(2);
    const princ = n === annate ? out : inst.minus(interest);
    out = out.minus(princ);
    rows.push({ n, dueAt: new Date(start.getTime() + n * seasonRealH * 3_600_000).toISOString(), installmentEur: m2(princ.plus(interest)), interestEur: m2(interest), principalEur: m2(princ), outstandingEur: m2(out) });
  }
  return rows;
}
/**
 * Rimborso anticipato (Master §13: «gratuito secondo parametro», `finance.early_repayment_fee`): capitale residuo +
 * rate scadute non pagate + interessi maturati pro rata dall'ultima scadenza (Master v3.5.21 §16.5: interessi maturati
 * dalla data di erogazione) + commissione = residuo × fee.
 */
export function earlyRepaymentQuote(i: { outstanding: Decimal; rate: number; lastDueOrStart: Date; at: Date; seasonRealH: number; overdue: Decimal; feeRate: number }) {
  const elapsedH = Math.max(0, (i.at.getTime() - i.lastDueOrStart.getTime()) / 3_600_000);
  const accrued = i.outstanding.times(i.rate).times(Math.min(1, elapsedH / i.seasonRealH)).toDecimalPlaces(2);
  const fee = i.outstanding.times(i.feeRate).toDecimalPlaces(2);
  return { outstandingEur: m2(i.outstanding), accruedInterestEur: m2(accrued), overdueEur: m2(i.overdue), feeEur: m2(fee), totalEur: m2(i.outstanding.plus(accrued).plus(i.overdue).plus(fee)) };
}

// ------------------------------------------------------------------------------------------------ cap e fido
/**
 * Cap impegnato (Master §13; v3.5.21 §16): capitale residuo dei finanziamenti + fido concesso per intero + impegni
 * approvati non erogati + ristrutturazioni. Il fido utilizzato è già dentro il concesso: non si somma di nuovo.
 */
export function capCommitted(c: { loansOutstanding: Decimal; revolvingGranted: Decimal; revolvingUsed: Decimal; commitments: Decimal; restructured: Decimal }) {
  if (c.revolvingUsed.gt(c.revolvingGranted)) throw new Error('Fido utilizzato oltre il concesso');
  return c.loansOutstanding.plus(c.revolvingGranted).plus(c.commitments).plus(c.restructured);
}
export function revolvingAvailability(granted: Decimal, used: Decimal) {
  return { grantedEur: m2(granted), usedEur: m2(used), availableEur: m2(Decimal_max(D(0), granted.minus(used))), saturation: granted.gt(0) ? used.div(granted).toNumber() : null };
}
function Decimal_max(a: Decimal, b: Decimal) { return a.gt(b) ? a : b; }

// ------------------------------------------------------------------------------------------------ previsione
export interface ForecastFlow { at: string; kind: string; label: string; amountEur: string; direction: 'in' | 'out' }
/**
 * Previsione contrattuale (Master §13, `finance.forecast_h`): cassa disponibile iniziale, solo flussi contrattuali con
 * data certa (crediti, debiti a scadenza, rate, imposte). Nessuna merce invenduta fra gli incassi. Restituisce il saldo
 * progressivo, il minimo e il primo istante di scopertura.
 */
export function forecastLiquidity(openingAvailable: Decimal, flows: ForecastFlow[], revolvingAvailable: Decimal) {
  const sorted = [...flows].sort((a, b) => a.at.localeCompare(b.at) || (a.direction === b.direction ? 0 : a.direction === 'out' ? -1 : 1));
  let bal = openingAvailable; let min = openingAvailable; let minAt: string | null = null; let firstShortfall: string | null = null;
  const timeline = sorted.map((f) => {
    bal = f.direction === 'in' ? bal.plus(f.amountEur) : bal.minus(f.amountEur);
    if (bal.lt(min)) { min = bal; minAt = f.at; }
    if (bal.lt(0) && !firstShortfall) firstShortfall = f.at;
    return { ...f, balanceEur: m2(bal) };
  });
  return { openingEur: m2(openingAvailable), closingEur: m2(bal), minimumEur: m2(min), minimumAt: minAt, firstShortfallAt: firstShortfall,
    inEur: m2(sorted.filter((f) => f.direction === 'in').reduce((a, f) => a.plus(f.amountEur), D(0))), outEur: m2(sorted.filter((f) => f.direction === 'out').reduce((a, f) => a.plus(f.amountEur), D(0))),
    revolvingAvailableEur: m2(revolvingAvailable), coveredByRevolving: bal.plus(revolvingAvailable).gte(0) && min.plus(revolvingAvailable).gte(0), timeline };
}

// ------------------------------------------------------------------------------------------------ imposte
/**
 * Imposta d'annata (Master §13 Ledger; `finance.tax_rate`, `finance.tax_loss_carry_annate`): risultato ante imposte
 * meno perdite fiscali riportabili delle ultime N annate (FIFO, dalla più vecchia), aliquota sull'imponibile positivo.
 * Una perdita genera solo riporto. Nessuna IVA.
 */
export function taxAssessment(i: { seasonNo: number; preTax: Decimal; rate: number; carryAnnate: number; priorLosses: Array<{ seasonNo: number; remaining: Decimal }> }) {
  const usable = i.priorLosses.filter((l) => l.seasonNo < i.seasonNo && l.seasonNo >= i.seasonNo - i.carryAnnate && l.remaining.gt(0)).sort((a, b) => a.seasonNo - b.seasonNo);
  if (i.preTax.lte(0)) return { taxableEur: '0.00', lossesUsed: [] as Array<{ seasonNo: number; amountEur: string }>, lossesUsedEur: '0.00', taxEur: '0.00', lossEur: m2(i.preTax.negated()) };
  let left = i.preTax; const used: Array<{ seasonNo: number; amountEur: string }> = [];
  for (const l of usable) { if (left.lte(0)) break; const u = l.remaining.lt(left) ? l.remaining : left; used.push({ seasonNo: l.seasonNo, amountEur: m2(u) }); left = left.minus(u); }
  const usedTot = i.preTax.minus(left);
  return { taxableEur: m2(left), lossesUsed: used, lossesUsedEur: m2(usedTot), taxEur: m2(left.times(i.rate).toDecimalPlaces(2)), lossEur: '0.00' };
}

// ------------------------------------------------------------------------------------------------ P0-21 (approvato, 3.5.22.10)
/** Interpolazione lineare su punti (x crescente), limitata ai valori estremi (stessa funzione del rating legacy v1). */
export function bandInterp(x: number, points: ReadonlyArray<readonly [number, number]>): number {
  if (x <= points[0]![0]) return points[0]![1];
  for (let k = 1; k < points.length; k++) { const [x1, y1] = points[k]!; const [x0, y0] = points[k - 1]!; if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0); }
  return points[points.length - 1]![1];
}
export interface RatingNormalization {
  punctuality_late_ramp_h: number; punctuality_unpaid_score: number; punctuality_no_obligation_score: number;
  dscr_points: Array<[number, number]>; no_debt_service_score: number; equity_ratio_points: Array<[number, number]>; max_class_change_per_annata: number;
}
/**
 * Normalizzazione approvata (`finance.rating_function_normalization`, 3.5.22.10). Nei mondi registrati su uno snapshot
 * anteriore il parametro è pending: null → rating statico di partenza e credito bancario non attivabile (snapshot immutabili).
 */
export function ratingNormalization(reg: BalanceRegistry): RatingNormalization | null {
  if (reg.isPending('finance.rating_function_normalization')) return null;
  return reg.optional<RatingNormalization>('finance.rating_function_normalization') ?? null;
}
/** Prodotto per finalità: `finance.purpose_product` (3.5.22.10); negli snapshot anteriori la tabella M08-S01 senza rinnovo. */
export function purposeProduct(reg: BalanceRegistry, purpose: string): LoanProduct | null {
  const fin = reg.document.finance as Record<string, unknown>;
  const t = 'purpose_product' in fin ? reg.param<Record<string, LoanProduct>>('finance.purpose_product') : null; // assente negli snapshot anteriori alla 3.5.22.10
  return t ? t[purpose] ?? null : LOAN_PURPOSE_PRODUCT[purpose] ?? null;
}
const clamp100 = (x: number) => Math.max(0, Math.min(100, x));
export interface Obligation { amount: number; dueAt: number; paidAt: number | null }
/**
 * Puntualità P = 100 × Σ aᵢsᵢ / Σ aᵢ sulle obbligazioni scadute entro `evalAt`: sᵢ = 1 se pagata entro la scadenza,
 * max(0, 1 − ritardo_h / rampa) se pagata in ritardo, punteggio «non pagata» (0) se scaduta e non pagata. Senza
 * obbligazioni scadute P = 100. Nessuna penalità fissa per ritardo.
 */
export function punctualityScore(obl: readonly Obligation[], evalAt: number, n: Pick<RatingNormalization, 'punctuality_late_ramp_h' | 'punctuality_unpaid_score' | 'punctuality_no_obligation_score'>): { score: number; basis: 'none' | 'obligations'; dueEur: number } {
  const due = obl.filter((o) => o.amount > 0 && o.dueAt <= evalAt);
  const tot = due.reduce((a, o) => a + o.amount, 0);
  if (tot === 0) return { score: n.punctuality_no_obligation_score, basis: 'none', dueEur: 0 };
  const w = due.reduce((a, o) => {
    if (o.paidAt === null || o.paidAt > evalAt) return a + o.amount * (n.punctuality_unpaid_score / 100);
    const lateH = (o.paidAt - o.dueAt) / 3_600_000;
    return a + o.amount * (lateH <= 0 ? 1 : Math.max(0, 1 - lateH / n.punctuality_late_ramp_h));
  }, 0);
  return { score: clamp100((100 * w) / tot), basis: 'obligations', dueEur: tot };
}
/** Capacità di servizio S dal DSCR storico; senza servizio del debito S = 100; servizio positivo e flusso ≤ 0 (o assente) → 0. */
export function serviceCapacityScore(operatingCashFlow: number | null, debtService: number, n: Pick<RatingNormalization, 'dscr_points' | 'no_debt_service_score'>): { score: number; dscr: number | null } {
  if (debtService <= 0) return { score: n.no_debt_service_score, dscr: null };
  if (operatingCashFlow === null || operatingCashFlow <= 0) return { score: 0, dscr: operatingCashFlow === null ? null : operatingCashFlow / debtService };
  const d = operatingCashFlow / debtService; return { score: clamp100(bandInterp(d, n.dscr_points)), dscr: d };
}
/** Solidità E = interpolazione di patrimonio prudenziale / attivo prudenziale; uno dei due non positivo → 0. */
export function equityScore(prudentialEquity: number, prudentialAssets: number, n: Pick<RatingNormalization, 'equity_ratio_points'>): { score: number; ratio: number | null } {
  if (prudentialAssets <= 0 || prudentialEquity <= 0) return { score: 0, ratio: prudentialAssets > 0 ? prudentialEquity / prudentialAssets : null };
  const r = prudentialEquity / prudentialAssets; return { score: clamp100(bandInterp(r, n.equity_ratio_points)), ratio: r };
}
export type RatingReason = 'startup' | 'computed' | 'one_class_limit' | 'negative_equity' | 'severe_insolvency' | 'static';
/** Ordine delle classi dalla migliore (soglie `finance.rating_scores`). */
export function ratingOrder(reg: BalanceRegistry): string[] {
  const th = reg.param<Record<string, number>>('finance.rating_scores');
  return Object.entries(th).sort((a, b) => b[1] - a[1]).map(([k]) => k);
}
/**
 * Rating dinamico (P0-21): punteggio = pesi `finance.rating_weights` × (P, S, E); classe dalle soglie; variazione e
 * recupero massimi di `max_class_change_per_annata` classi per annata rispetto alla classe precedente; PN negativo o
 * insolvenza grave → CCC; startup senza annate chiuse → classe e punteggio di partenza.
 */
export function ratingUpdate(reg: BalanceRegistry, n: RatingNormalization, i: { closedAnnate: number; punctuality: number; serviceCapacity: number; equity: number; previousClass: string | null; severeInsolvency: boolean; negativeEquity: boolean }): { score: number; rawClass: string; cls: string; reason: RatingReason } {
  const w = reg.param<number[]>('finance.rating_weights'); const th = reg.param<Record<string, number>>('finance.rating_scores');
  const order = ratingOrder(reg); const classOf = (s: number) => order.find((c) => s >= th[c]!)!;
  const worst = order[order.length - 1]!;
  if (i.closedAnnate === 0 && !i.severeInsolvency && !i.negativeEquity) { const s = reg.param<number>('finance.rating_score_start'); return { score: s, rawClass: classOf(s), cls: reg.param<string>('finance.rating_start'), reason: 'startup' }; }
  const score = Math.round((w[0]! * i.punctuality + w[1]! * i.serviceCapacity + w[2]! * i.equity) * 100) / 100;
  const raw = classOf(score);
  if (i.severeInsolvency) return { score, rawClass: raw, cls: worst, reason: 'severe_insolvency' };
  if (i.negativeEquity) return { score, rawClass: raw, cls: worst, reason: 'negative_equity' };
  const prev = i.previousClass ?? reg.param<string>('finance.rating_start');
  const pi = order.indexOf(prev); const ri = order.indexOf(raw); const m = n.max_class_change_per_annata;
  const cls = ri < pi - m ? order[pi - m]! : ri > pi + m ? order[pi + m]! : raw;
  return { score, rawClass: raw, cls, reason: cls === raw ? 'computed' : 'one_class_limit' };
}

// ------------------------------------------------------------------------------------------------ DSCR prospettico
/**
 * DSCR prospettico (approvato 3.5.22.10): flusso di cassa operativo medio delle annate chiuse / (servizio annuo del
 * debito esistente + rata del nuovo contratto) ≥ `finance.dscr[classe]`. Solo flussi contabilizzati delle annate chiuse
 * (nessun invenduto, vendita ipotetica o ricavo non contrattualizzato). Senza annate chiuse non è dimostrabile.
 */
export function prospectiveDscr(i: { averageOperatingCashFlow: Decimal | null; existingServiceEur: Decimal; newServiceEur: Decimal; minDscr: number | null }): { dscr: number | null; ok: boolean; code: string | null; reason: string | null } {
  const service = i.existingServiceEur.plus(i.newServiceEur);
  if (i.minDscr === null) return { dscr: null, ok: false, code: 'RATING_NO_CREDIT', reason: 'Classe di rating senza DSCR minimo: nessun nuovo credito' };
  if (i.averageOperatingCashFlow === null) return { dscr: null, ok: false, code: 'DSCR_NO_HISTORY', reason: 'DSCR non dimostrabile: nessuna annata chiusa con flussi documentati' };
  if (service.lte(0)) return { dscr: null, ok: true, code: null, reason: null };
  const d = i.averageOperatingCashFlow.div(service).toNumber();
  if (i.averageOperatingCashFlow.lte(0)) return { dscr: d, ok: false, code: 'DSCR_BELOW_MIN', reason: 'Flusso di cassa operativo medio nullo o negativo' };
  return d >= i.minDscr ? { dscr: d, ok: true, code: null, reason: null } : { dscr: d, ok: false, code: 'DSCR_BELOW_MIN', reason: `DSCR prospettico ${d.toFixed(2)} sotto il minimo ${i.minDscr} della classe` };
}
/** Massimo servizio annuo aggiuntivo compatibile con il DSCR minimo: OCF / DSCRmin − servizio esistente (≥ 0). */
export function dscrServiceHeadroom(averageOperatingCashFlow: Decimal | null, existingServiceEur: Decimal, minDscr: number | null): Decimal | null {
  if (averageOperatingCashFlow === null || minDscr === null) return null;
  const h = averageOperatingCashFlow.div(minDscr).minus(existingServiceEur);
  return h.lt(0) ? D(0) : h;
}

// ------------------------------------------------------------------------------------------------ garanzie
export type CollateralKind = 'land_plot' | 'site' | 'site_expansion' | 'ind_asset' | 'asset_upgrade' | 'grove_renewal';
export interface CollateralInput { kind: CollateralKind; owned: boolean; starterConcession: boolean; onRentedProperty: boolean; alreadyEncumbered: boolean; priceEur: Decimal; bookValueEur: Decimal | null; onSale?: boolean }
/**
 * Garanzia (approvata 3.5.22.10): solo il bene acquistato con il finanziamento, di proprietà; valore finanziabile =
 * min(prezzo, valore contabile applicabile) × LTV. Escluse concessione starter, migliorie su immobili in affitto,
 * scorte e crediti (non sono mai beni finanziati); nessuna duplicazione della stessa garanzia.
 */
export function collateralCheck(c: CollateralInput, ltv: number, principalEur: Decimal): { ok: boolean; valueEur: string; financeableEur: string; code: string | null; reason: string | null } {
  const base = c.bookValueEur !== null && c.bookValueEur.lt(c.priceEur) ? c.bookValueEur : c.priceEur;
  const fin = base.times(ltv);
  const out = (code: string | null, reason: string | null) => ({ ok: code === null, valueEur: m2(base), financeableEur: m2(code === null || code === 'COLLATERAL_INSUFFICIENT' ? fin : D(0)), code, reason });
  if (c.starterConcession) return out('COLLATERAL_STARTER', 'Concessione starter: valore di garanzia nullo, non finanziabile');
  if (!c.owned) return out('COLLATERAL_NOT_OWNED', 'Il bene finanziato non è di proprietà dell’azienda');
  if (c.onRentedProperty) return out('COLLATERAL_RENTED', 'Miglioria non cedibile su immobile in affitto: non costituisce garanzia');
  if (c.alreadyEncumbered) return out('COLLATERAL_DUPLICATE', 'Garanzia già costituita sullo stesso bene');
  if (c.onSale) return out('COLLATERAL_ON_SALE', 'Bene in vendita all’asta: garanzia non escutibile');
  if (principalEur.gt(fin)) return out('COLLATERAL_INSUFFICIENT', `Importo oltre il valore finanziabile ${m2(fin)} € (min(prezzo, valore contabile) × LTV ${Math.round(ltv * 100)}%)`);
  return out(null, null);
}

// ------------------------------------------------------------------------------------------------ crisi finanziaria
export type CreditState = 'regolare' | 'tensione' | 'insolvente' | 'ristrutturazione';
export interface OverdueItem { kind: 'installment' | 'tax' | 'supplier'; amount: Decimal; dueAt: number; restructurable: boolean }
/**
 * Stato del credito (Master §13): regolare senza arretrati; tensione con arretrati tutti entro la grace reale
 * `finance.grace_h`; insolvente con arretrati oltre la grace non coperti da un piano; ristrutturazione con piano di
 * rientro attivo e nessun arretrato oltre la grace fuori dal piano. Insolvenza grave: arretrato > frazione × patrimonio
 * positivo ininterrottamente per `finance.severe_duration_h` (timer persistito dal chiamante); patrimonio negativo distinto.
 */
export function creditState(i: { overdue: readonly OverdueItem[]; planActive: boolean; at: number; graceH: number; equityEur: Decimal; severeFraction: number }): { state: CreditState; arrearsEur: string; beyondGraceEur: string; restructurableEur: string; graceEndsAt: string | null; severeThresholdEur: string | null; overThreshold: boolean; negativeEquity: boolean } {
  const tot = i.overdue.reduce((a, o) => a.plus(o.amount), D(0));
  const beyond = i.overdue.filter((o) => i.at - o.dueAt >= i.graceH * 3_600_000);
  const beyondEur = beyond.reduce((a, o) => a.plus(o.amount), D(0));
  const restr = beyond.filter((o) => o.restructurable).reduce((a, o) => a.plus(o.amount), D(0));
  const within = i.overdue.filter((o) => i.at - o.dueAt < i.graceH * 3_600_000);
  const graceEnds = within.length ? new Date(Math.min(...within.map((o) => o.dueAt)) + i.graceH * 3_600_000).toISOString() : null;
  const negative = i.equityEur.lt(0);
  const threshold = i.equityEur.gt(0) ? i.equityEur.times(i.severeFraction) : null;
  const over = threshold !== null && tot.gt(threshold);
  const state: CreditState = beyond.length ? 'insolvente' : i.planActive ? 'ristrutturazione' : i.overdue.length ? 'tensione' : 'regolare';
  return { state, arrearsEur: m2(tot), beyondGraceEur: m2(beyondEur), restructurableEur: m2(restr), graceEndsAt: graceEnds, severeThresholdEur: threshold ? m2(threshold) : null, overThreshold: over, negativeEquity: negative };
}
/** Piano di rientro (Master §13: piano rateale entro `finance.restructure_annate` al tasso `finance.restructure_rate`), ammortamento francese per annata. */
export function restructuringPlan(reg: BalanceRegistry, amountEur: Decimal, annate: number, start: Date) {
  const [lo, hi] = reg.param<[number, number]>('finance.restructure_annate');
  if (!Number.isInteger(annate) || annate < lo || annate > hi) throw new Error(`Durata del piano fuori intervallo ${lo}–${hi} annate`);
  const rate = reg.param<number>('finance.restructure_rate');
  const plan = amortizationPlan(amountEur, rate, annate, start, reg.param<number>('clock.season_real_h'));
  return { rate, annate, range: [lo, hi] as [number, number], installmentEur: plan[0]!.installmentEur, totalInterestEur: m2(plan.reduce((a, r) => a.plus(r.interestEur), D(0))), plan };
}

/**
 * Saturazione del fido (3.5.22.12): utilizzato / concesso, misurata alla revisione annuale sul concesso in vigore
 * durante l'annata (prima dell'adeguamento della revisione). Raggiungere la soglia non blocca: conta la persistenza in
 * revisioni consecutive (DEC-205); `saturated_block_increase_annate` blocca gli aumenti, `saturated_plan_annate` innesca il
 * piano (termini pending). Una revisione sotto soglia interrompe la persistenza.
 */
export function saturationReview(reg: BalanceRegistry, i: { usedEur: DecimalLike; grantedEur: DecimalLike; streak: number }) {
  const th = reg.param<number>('finance.revolving_saturation_threshold');
  const g = D(i.grantedEur); const u = D(i.usedEur);
  const sat = g.gt(0) ? u.div(g) : null;
  const saturated = sat !== null && sat.gte(th);
  const streak = saturated ? i.streak + 1 : 0;
  return { saturation: sat === null ? null : Number(sat.toFixed(6)), threshold: th, saturated, streak,
    blockIncrease: streak >= reg.param<number>('finance.saturated_block_increase_annate'), planRequired: streak >= reg.param<number>('finance.saturated_plan_annate') };
}
