/**
 * M07 — Base per il confronto delle cinque strategie aziendali (docs/M07_Strategie_Bilanciamento.md).
 * Estrae in sola lettura i KPI contabili di una o più aziende da un database isolato (nessuna scrittura, nessun
 * parametro): liquidità, PN contabile, ricavi per area, costi per natura, plus/minusvalenze, indebitamento verso
 * fornitori distinto per origine, variazione del PN rispetto al capitale iniziale (`land.starter_cash`).
 *   DATABASE_URL=postgres://postgres@localhost:55432/<db>_dev npx tsx scripts/m07/strategy-kpi.ts EMAIL [EMAIL...]
 */
import { createPool, many, one, requireEnv } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';

async function main() {
  const emails = process.argv.slice(2);
  if (!emails.length) throw new Error('Uso: strategy-kpi.ts EMAIL [EMAIL...]');
  const pool = createPool(requireEnv('DATABASE_URL'), 2);
  const start = loadBalance().param<number>('land.starter_cash');
  try {
    for (const email of emails) {
      const c = await one<{ id: string; name: string }>(pool, `SELECT c.id, c.name FROM users u JOIN company_members m ON m.user_id = u.id JOIN companies c ON c.id = m.company_id WHERE u.email = $1`, [email]);
      const acc = new Map((await many<{ code: string; type: string; balance: string }>(pool, 'SELECT code, type::text, balance::text FROM accounts WHERE company_id = $1', [c.id])).map((a) => [a.code, a]));
      const b = (code: string) => Number(acc.get(code)?.balance ?? 0);
      const sum = (pred: (t: string, code: string) => boolean) => [...acc.values()].filter((a) => pred(a.type, a.code)).reduce((s, a) => s + Number(a.balance), 0);
      const assets = sum((t) => t === 'asset') - sum((t) => t === 'contra_asset');
      const liabilities = sum((t) => t === 'liability');
      const pn = assets - liabilities;
      const revenue = { agricoli: b('4000'), industriali: b('4100'), finiti: b('4200'), premi: b('4900'), plusvalenze: b('4950') };
      const costs = { venduto: b('5000'), diretti: b('5100'), affitti: b('5200'), ammortamenti: b('5600'), ricerca: b('5700'), perdite_scorte: b('5800'), minusvalenze: b('5950'), commissioni: b('5450'), oneri_finanziari: b('5750'), imposte: b('5900') };
      const p = await one<{ trade: string; other: string }>(pool, `SELECT coalesce(sum(residual_eur) FILTER (WHERE origin = 'trade_credit'),0)::text AS trade, coalesce(sum(residual_eur) FILTER (WHERE origin <> 'trade_credit'),0)::text AS other FROM v3522_supplier_payables WHERE company_id = $1 AND status = 'open'`, [c.id]);
      const netIncome = Object.values(revenue).reduce((s, x) => s + x, 0) - Object.values(costs).reduce((s, x) => s + x, 0);
      console.log(JSON.stringify({ company: c.name, cash: b('1000'), pnContabile: Math.round(pn * 100) / 100, pnVsStart: Math.round((pn - start) * 100) / 100, startCapital: start,
        revenue, costs, risultato: Math.round(netIncome * 100) / 100, roeSuCapitaleIniziale: Math.round((netIncome / start) * 10000) / 10000,
        debitiFornitori: { creditoCommerciale: Number(p.trade), operativi: Number(p.other) }, debitiFinanziari: b('2100'), debitiTributari: b('2200'), indebitamento: liabilities }, null, 2));
    }
  } finally { await pool.end(); }
}
main().catch((e) => { console.error(e); process.exit(1); });
