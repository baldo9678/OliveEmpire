import type { AccountBalanceDto, CompanyDto, JournalEntryDto } from '@olive/shared';
import { useEffect, useState } from 'react';
import { api, commerceApi, type ReconciliationDto, type StatementsDto } from '../lib/api';
import { formatEuro } from '../lib/format';
import { Credit } from './Credit';

const GROUPS: Array<{ title: string; types: AccountBalanceDto['type'][] }> = [
  { title: 'Attivo', types: ['asset', 'contra_asset'] },
  { title: 'Passivo e patrimonio netto', types: ['liability', 'equity'] },
  { title: 'Conti economici (dall’ultima chiusura)', types: ['revenue', 'expense'] },
];

export function Finance({ company, timezone, revision, onChanged }: { company: CompanyDto; timezone: string; revision: number; onChanged: () => void }) {
  const [accounts, setAccounts] = useState<AccountBalanceDto[] | null>(null);
  const [entries, setEntries] = useState<JournalEntryDto[] | null>(null);
  const [rec, setRec] = useState<ReconciliationDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [st, setSt] = useState<StatementsDto | null>(null);
  const [period, setPeriod] = useState<'season' | 'total'>('season');

  useEffect(() => {
    Promise.all([api.accounts(company.id), api.journal(company.id), api.reconciliation(company.id), commerceApi.statements()])
      .then(([a, j, r, s]) => { setAccounts(a.accounts); setEntries(j.entries); setRec(r); setSt(s); setError(null); })
      .catch(() => setError('Impossibile caricare la contabilità. Controlla la connessione e ricarica la pagina.'));
  }, [company.id, revision]);

  if (error) return <div className="page"><div className="error-box" role="alert">{error}</div></div>;
  if (!accounts || !entries || !rec) return <div className="page"><p className="muted">Caricamento contabilità…</p></div>;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Finanza</h1>
          <p>Saldi dal libro giornale in partita doppia. Ogni importo deriva da registrazioni immutabili.</p>
        </div>
        <span className={`status ${rec.ok ? 'ok' : 'bad'}`} role="status">
          {rec.ok ? 'Contabilità riconciliata' : 'Riconciliazione non superata'}
        </span>
      </div>
      {st && <Statements st={st} period={period} setPeriod={setPeriod} timezone={timezone} />}
      <Credit revision={revision} timezone={timezone} onChanged={onChanged} />
      <h2>Saldi dei conti</h2>
      <div className="grid-2">
        {GROUPS.map((g) => {
          const rows = accounts.filter((a) => g.types.includes(a.type));
          return (
            <section key={g.title} className="table-wrap" aria-label={g.title}>
              <table>
                <thead><tr><th scope="col">{g.title}</th><th scope="col" className="r">Saldo</th></tr></thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.code}>
                      <td><span className="muted num">{a.code}</span>&ensp;{a.name}</td>
                      <td className="r num">{formatEuro(a.balance, { cents: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
        <section className="panel" aria-labelledby="tb-h">
          <h2 id="tb-h">Bilancio di verifica</h2>
          <dl className="kv">
            <dt>Totale Dare</dt><dd className="num">{formatEuro(rec.trialBalance.debit, { cents: true })}</dd>
            <dt>Totale Avere</dt><dd className="num">{formatEuro(rec.trialBalance.credit, { cents: true })}</dd>
            <dt>Registrazioni non bilanciate</dt><dd className="num">{rec.unbalancedEntries}</dd>
            <dt>Saldi proiettati divergenti</dt><dd className="num">{rec.projectionMismatches.length}</dd>
            <dt>Attivo = passivo + patrimonio</dt><dd>{rec.balanceSheetOk ? 'Sì' : 'No'}</dd>
          </dl>
        </section>
      </div>
      <section aria-labelledby="journal-h" style={{ display: 'grid', gap: '0.75rem' }}>
        <h2 id="journal-h">Libro giornale</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th scope="col">Data</th><th scope="col">Descrizione</th><th scope="col">Conto</th><th scope="col" className="r">Dare</th><th scope="col" className="r">Avere</th></tr>
            </thead>
            <tbody>
              {entries.flatMap((e) =>
                e.lines.map((l, i) => (
                  <tr key={`${e.id}-${i}`}>
                    <td className="num">{i === 0 ? new Intl.DateTimeFormat('it-IT', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(e.effectiveAt)) : ''}</td>
                    <td>{i === 0 ? e.description : ''}</td>
                    <td><span className="muted num">{l.accountCode}</span>&ensp;{l.accountName}</td>
                    <td className="r num">{l.debit !== '0.00' ? formatEuro(l.debit, { cents: true }) : ''}</td>
                    <td className="r num">{l.credit !== '0.00' ? formatEuro(l.credit, { cents: true }) : ''}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Statements({ st, period, setPeriod, timezone }: { st: StatementsDto; period: 'season' | 'total'; setPeriod: (p: 'season' | 'total') => void; timezone: string }) {
  const inc = st.income[period];
  const row = (label: string, v: string, opts: { strong?: boolean; neg?: boolean; pct?: string | null } = {}) => (
    <tr className={opts.strong ? 'total-row' : undefined}><td>{label}</td><td className="r num">{opts.neg && v !== '0.00' ? `−${formatEuro(v.replace('-', ''), { cents: true })}` : formatEuro(v, { cents: true })}</td>
      <td className="r num small muted">{opts.pct ? `${opts.pct.replace('.', ',')}%` : ''}</td></tr>
  );
  const bs = st.balanceSheet;
  return (
    <div className="statements">
      <section className="table-wrap" aria-labelledby="ce-h">
        <div className="table-head">
          <h2 id="ce-h">Conto economico</h2>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={period === 'season'} onClick={() => setPeriod('season')}>Annata {st.seasonNo ?? ''}</button>
            <button role="tab" aria-selected={period === 'total'} onClick={() => setPeriod('total')}>Dall’avvio</button>
          </div>
        </div>
        <table>
          <tbody>
            {inc.revenues.filter((r) => r.amount !== '0.00').map((r) => <tr key={r.code}><td className="indent">{r.name}</td><td className="r num">{formatEuro(r.amount, { cents: true })}</td><td /></tr>)}
            {row('Ricavi', inc.revenue, { strong: true })}
            {row('Costo del venduto', inc.cogs, { neg: true })}
            {row('Margine lordo', inc.grossMargin, { strong: true, pct: inc.grossMarginPct })}
            {inc.opex.filter((r) => r.amount !== '0.00').map((r) => <tr key={r.code}><td className="indent">{r.name}</td><td className="r num">−{formatEuro(r.amount, { cents: true })}</td><td /></tr>)}
            {row('EBITDA', inc.ebitda, { strong: true, pct: inc.ebitdaPct })}
            {row('Ammortamenti', inc.depreciation, { neg: true })}
            {row('Oneri finanziari', inc.interest, { neg: true })}
            {row('Imposte', inc.taxes, { neg: true })}
            {row('Risultato netto', inc.netIncome, { strong: true })}
          </tbody>
        </table>
      </section>
      <section className="table-wrap" aria-labelledby="sp-h">
        <div className="table-head"><h2 id="sp-h">Stato patrimoniale</h2><span className={`status small ${bs.balanced ? 'ok' : 'bad'}`}>{bs.balanced ? 'Quadra' : 'Non quadra'}</span></div>
        <table>
          <tbody>
            {[...bs.currentAssets, ...bs.fixedAssets].map((r) => <tr key={r.code}><td className="indent">{r.name}</td><td className="r num">{formatEuro(r.amount, { cents: true })}</td></tr>)}
            {bs.accumulatedDepreciation !== '0.00' && <tr><td className="indent">Fondi ammortamento</td><td className="r num">−{formatEuro(bs.accumulatedDepreciation, { cents: true })}</td></tr>}
            <tr className="total-row"><td>Totale attivo</td><td className="r num">{formatEuro(bs.totalAssets, { cents: true })}</td></tr>
            {bs.liabilities.map((r) => <tr key={r.code}><td className="indent">{r.name}</td><td className="r num">{formatEuro(r.amount, { cents: true })}</td></tr>)}
            {bs.equity.map((r) => <tr key={r.code}><td className="indent">{r.name}</td><td className="r num">{formatEuro(r.amount, { cents: true })}</td></tr>)}
            <tr><td className="indent">Risultato non ancora chiuso</td><td className="r num">{formatEuro(bs.currentResult, { cents: true })}</td></tr>
            <tr className="total-row"><td>Passivo e patrimonio</td><td className="r num">{formatEuro((Number(bs.totalLiabilities) + Number(bs.totalEquity)).toFixed(2), { cents: true })}</td></tr>
          </tbody>
        </table>
      </section>
      <section className="panel" aria-labelledby="cf-h">
        <h2 id="cf-h">Flussi di cassa dell’annata</h2>
        <dl className="kv">
          <dt>Gestione operativa</dt><dd className="num">{formatEuro(st.cashFlow.operating, { cents: true })}</dd>
          <dt>Investimenti</dt><dd className="num">{formatEuro(st.cashFlow.investing, { cents: true })}</dd>
          <dt>Finanziamenti e capitale</dt><dd className="num">{formatEuro(st.cashFlow.financing, { cents: true })}</dd>
        </dl>
        <h3>Crediti in scadenza</h3>
        {st.receivables.length === 0 ? <p className="small muted">Nessun credito aperto.</p> : (
          <ul className="plain small">{st.receivables.map((r) => <li key={r.id}>{r.debtor}: <b className="num">{formatEuro(r.amount, { cents: true })}</b>, incasso {new Intl.DateTimeFormat('it-IT', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(r.dueAt))}</li>)}</ul>
        )}
      </section>
    </div>
  );
}
