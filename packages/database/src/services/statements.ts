import { chartOfAccounts } from '@olive/balance';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { many, maybeOne, type Queryable } from '../db';
import { receivables } from './commissions';

/**
 * Rendiconti dal ledger (§17): conto economico per periodo, stato patrimoniale alla data,
 * flussi di cassa classificati dalla contropartita della registrazione. Nessun ricavo ipotetico:
 * solo scritture contabilizzate. Indicatori con denominatore nullo o negativo → N/D.
 */

const REVENUE = ['4000', '4100', '4200', '4300'];
const OPEX = ['5100', '5150', '5200', '5300', '5350', '5400', '5450', '5500', '5550', '5900'];
const nameOf = (code: string) => chartOfAccounts.find((a) => a.code === code)?.name ?? code;

async function movements(q: Queryable, companyId: string, from: Date | null, to: Date, includeClose = false) {
  const rows = await many<{ code: string; debit: string; credit: string }>(q,
    `SELECT a.code, coalesce(sum(l.debit),0)::text AS debit, coalesce(sum(l.credit),0)::text AS credit
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE l.company_id = $1 AND e.effective_at <= $3 AND ($2::timestamptz IS NULL OR e.effective_at >= $2) AND ($4 OR e.posting_key <> 'season_close')
      GROUP BY a.code`, [companyId, from, to, includeClose]);
  return new Map(rows.map((r) => [r.code, { debit: D(r.debit), credit: D(r.credit) }]));
}

function incomeStatement(m: Map<string, { debit: Decimal; credit: Decimal }>) {
  const credit = (c: string) => (m.get(c)?.credit ?? D(0)).minus(m.get(c)?.debit ?? D(0));
  const debit = (c: string) => (m.get(c)?.debit ?? D(0)).minus(m.get(c)?.credit ?? D(0));
  const revenues = REVENUE.map((c) => ({ code: c, name: nameOf(c), amount: credit(c) }));
  const revenue = revenues.reduce((s, r) => s.plus(r.amount), D(0));
  const cogs = debit('5000');
  const gross = revenue.minus(cogs);
  const opex = OPEX.map((c) => ({ code: c, name: nameOf(c), amount: debit(c) }));
  const opexTotal = opex.reduce((s, r) => s.plus(r.amount), D(0));
  const ebitda = gross.minus(opexTotal);
  const da = debit('5600');
  const ebit = ebitda.minus(da);
  const interest = debit('5700');
  const taxes = debit('5800');
  const otherIncome = credit('4900').plus(credit('4950')).minus(debit('5950')).minus(debit('5960')); // v3.5.3 §10/§9: premi e plus/minusvalenze, fuori dai ricavi operativi
  const net = ebit.plus(otherIncome).minus(interest).minus(taxes);
  const pct = (a: Decimal) => (revenue.gt(0) ? a.div(revenue).times(100).toFixed(1) : null);
  const m2 = (d: Decimal) => toMoneyString(d);
  return {
    revenues: revenues.map((r) => ({ ...r, amount: m2(r.amount) })), revenue: m2(revenue), cogs: m2(cogs), grossMargin: m2(gross), grossMarginPct: pct(gross),
    opex: opex.map((r) => ({ ...r, amount: m2(r.amount) })), opexTotal: m2(opexTotal), ebitda: m2(ebitda), ebitdaPct: pct(ebitda),
    depreciation: m2(da), ebit: m2(ebit), otherIncome: m2(otherIncome), interest: m2(interest), taxes: m2(taxes), netIncome: m2(net),
  };
}

export async function financialStatements(q: Queryable, companyId: string, at: Date) {
  const c = await maybeOne<{ world_id: string }>(q, 'SELECT world_id FROM companies WHERE id = $1', [companyId]);
  const season = await maybeOne<{ season_no: number; starts_at: Date }>(q,
    `SELECT season_no, starts_at FROM seasons WHERE world_id = $1 AND starts_at <= $2 ORDER BY season_no DESC LIMIT 1`, [c!.world_id, at]);
  const all = await movements(q, companyId, null, at);
  const current = season ? await movements(q, companyId, new Date(season.starts_at), at) : all;

  // Stato patrimoniale alla data: saldi effettivi, comprese le chiusure d'annata.
  const ledger = await movements(q, companyId, null, at, true);
  const bal = (code: string) => {
    const x = ledger.get(code);
    const type = chartOfAccounts.find((a) => a.code === code)!.type;
    const d = (x?.debit ?? D(0)).minus(x?.credit ?? D(0));
    return type === 'asset' || type === 'expense' ? d : d.negated();
  };
  const group = (codes: string[]) => codes.map((code) => ({ code, name: nameOf(code), amount: toMoneyString(bal(code)) })).filter((r) => r.amount !== '0.00');
  const sum = (codes: string[]) => codes.reduce((s, code) => s.plus(bal(code)), D(0));
  const currentAssets = ['1000', '1100', '1200', '1210', '1220', '1230', '1240'];
  const fixedAssets = ['1500', '1510', '1515', '1520', '1530'];
  const liabilities = ['2000', '2100', '2200', '2300'];
  const equity = ['3000', '3100'];
  // Risultato corrente con le partite non operative (premi, plus/minusvalenze, svalutazione dei premi d'espansione).
  const result = sum([...REVENUE, '4900', '4950']).minus(sum(['5000', ...OPEX, '5600', '5700', '5800', '5950', '5960']));
  const totalAssets = sum(currentAssets).plus(sum(fixedAssets)).minus(bal('1590')).minus(bal('1595'));
  const totalLiab = sum(liabilities);
  const totalEquity = sum(equity).plus(result);

  // Flussi di cassa del periodo (annata corrente), classificati per contropartita.
  const flows = await many<{ cls: string; amount: string }>(q,
    `WITH cash AS (
       SELECT e.id AS entry_id, sum(l.debit - l.credit) AS amount FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
        WHERE l.company_id = $1 AND a.code = '1000' AND e.effective_at <= $3 AND e.effective_at >= $2 GROUP BY e.id),
     cls AS (
       SELECT c.entry_id, c.amount, CASE
         WHEN bool_or(a.code IN ('1500','1510','1515','1520','1530')) THEN 'investing'
         WHEN bool_or(a.code IN ('2100','3000')) THEN 'financing'
         ELSE 'operating' END AS cls
         FROM cash c JOIN journal_lines l ON l.entry_id = c.entry_id JOIN accounts a ON a.id = l.account_id AND a.code <> '1000'
        GROUP BY c.entry_id, c.amount)
     SELECT cls, sum(amount)::text AS amount FROM cls GROUP BY cls`, [companyId, season ? new Date(season.starts_at) : new Date(0), at]);
  const flow = (k: string) => toMoneyString(flows.find((f) => f.cls === k)?.amount ?? '0');

  return {
    asOf: at.toISOString(), seasonNo: season?.season_no ?? null,
    income: { season: incomeStatement(current), total: incomeStatement(all) },
    balanceSheet: {
      currentAssets: group(currentAssets), fixedAssets: group(fixedAssets), accumulatedDepreciation: toMoneyString(bal('1590')), expansionPremiumImpairment: toMoneyString(bal('1595')),
      liabilities: group(liabilities), equity: group(equity), currentResult: toMoneyString(result),
      totalAssets: toMoneyString(totalAssets), totalLiabilities: toMoneyString(totalLiab), totalEquity: toMoneyString(totalEquity),
      balanced: totalAssets.minus(totalLiab).minus(totalEquity).abs().lt('0.005'),
    },
    cashFlow: { operating: flow('operating'), investing: flow('investing'), financing: flow('financing') },
    receivables: await receivables(q, companyId),
  };
}
