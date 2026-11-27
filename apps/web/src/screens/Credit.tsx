import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../components/Ui';
import { financeApi, millingQueueApi, newIdempotencyKey, type FinanceOverviewDto, type LoanQuoteDto } from '../lib/api';
import { formatDateTime, formatEuro } from '../lib/format';

const pct = (s: string | number, d = 2) => `${(Number(s) * 100).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
const STATUS: Record<string, { label: string; tone: string; text: string }> = {
  operating: { label: 'Operativa', tone: 'ok', text: 'Nessun pagamento scaduto.' },
  observation: { label: 'In osservazione', tone: 'warn', text: 'La cassa non copre rate e imposte della prossima annata: rivedi i flussi prima delle scadenze.' },
  distress: { label: 'In difficoltà', tone: 'bad', text: 'Ci sono pagamenti scaduti. Il credito ordinario è bloccato e non puoi vendere sotto l’80% del riferimento. Puoi chiedere un piano di ristrutturazione.' },
  restructuring: { label: 'In ristrutturazione', tone: 'warn', text: 'Rate sospese e durata allungata: torni operativa quando il piano è in regola.' },
  liquidation: { label: 'In liquidazione', tone: 'bad', text: 'Liquidazione in corso.' },
};
const COMPONENT: Record<string, string> = { debtToEbitda: 'Debito/EBITDA', dscr: 'Copertura del debito', equityRatio: 'Patrimonio/attivo', liquidity: 'Liquidità', history: 'Storico pagamenti' };

/** Credito, imposte e chiusure d'annata (§17). */
export function Credit({ revision, timezone, onChanged }: { revision: number; timezone: string; onChanged: () => void }) {
  const [o, setO] = useState<FinanceOverviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ product: 'industrial', amount: '20000', seasons: '5' });
  const [quote, setQuote] = useState<LoanQuoteDto | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { financeApi.overview().then((x) => { setO(x); setError(null); }).catch(() => setError('Impossibile caricare il credito.')); }, [revision]);
  const [prizes, setPrizes] = useState<Array<{ achievement: string; label: string; threshold: number; prize: string; reachedAt: string }>>([]);
  useEffect(() => { millingQueueApi.achievements().then((r) => setPrizes(r.achievements)).catch(() => undefined); }, [revision]);
  const body = { product: form.product, amount: Number(form.amount), seasons: Number(form.seasons) };
  useEffect(() => {
    if (!(body.amount > 0) || !(body.seasons > 0)) { setQuote(null); return; }
    const t = setTimeout(() => financeApi.quote(body).then(setQuote).catch((e) => { setQuote(null); setError(errorText(e)); }), 250);
    return () => clearTimeout(t);
  }, [form.product, form.amount, form.seasons, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = useMemo(() => newIdempotencyKey(), [JSON.stringify(body)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!o) return error ? <div className="error-box" role="alert">{error}</div> : <p className="muted">Caricamento credito…</p>;
  const st = STATUS[o.status] ?? STATUS.operating!;
  const product = o.products.find((p) => p.code === form.product)!;
  const run = async (fn: () => Promise<string>) => { setBusy(true); try { setNotice(await fn()); setError(null); onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  return (
    <section className="credit" aria-labelledby="credit-h">
      <h2 id="credit-h">Credito, imposte e chiusure</h2>
      <div className={`state-banner ${st.tone}`} role="status"><b>{st.label}.</b> {st.text}
        {o.status === 'distress' && o.loans.some((l) => l.status === 'active') && (
          <button className="btn btn-small" disabled={busy} onClick={() => run(async () => {
            const r = await financeApi.restructure(newIdempotencyKey()); return `Piano di ristrutturazione attivo: rate sospese fino a ${formatDateTime(r.suspendedUntil, timezone)}.`;
          })}>Chiedi la ristrutturazione</button>)}
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="statements">
        <div className="panel">
          <h3>Rating {o.rating.cls}{o.rating.provisional ? ' (provvisorio)' : ''}</h3>
          <p className="small muted">Punteggio {o.rating.score.toLocaleString('it-IT')}/100. {o.rating.provisional ? 'Senza margini consolidati vale il capitale: limiti dimezzati sulle garanzie.' : 'Media delle ultime quattro annate chiuse.'}</p>
          {Object.entries(o.rating.components).map(([k, v]) => o.rating.provisional && (k === 'debtToEbitda' || k === 'dscr')
            ? <div key={k} className="meter"><div className="meter-head"><span>{COMPONENT[k] ?? k}</span><b className="num">N/D</b></div></div>
            : (
            <div key={k} className="meter"><div className="meter-head"><span>{COMPONENT[k] ?? k}</span><b className="num">{Math.round(v)}</b></div>
              <div className="meter-bar"><span style={{ width: `${Math.max(0, Math.min(100, v))}%` }} /></div></div>
          ))}
          <dl className="kv">
            <dt>Tasso base (annata {o.macro.season})</dt><dd className="num">{pct(o.macro.baseRate)}</dd>
            <dt>Inflazione</dt><dd className="num">{pct(o.macro.inflation)}</dd>
            <dt>Aliquota d’imposta</dt><dd className="num">{pct(o.taxRate, 0)} dell’utile</dd>
            <dt>Fatturato esterno dell’annata</dt><dd className="num">{formatEuro(o.administration.revenue, { cents: true })}</dd>
            <dt>Costi amministrativi maturati</dt><dd className="num">{formatEuro(o.administration.accrued, { cents: true })}, aliquota marginale {pct(o.administration.marginalRate, 0)}{o.administration.nextThreshold !== null ? ` fino a ${formatEuro(String(o.administration.nextThreshold))}` : ''}</dd>
            <dt>Debito finanziario</dt><dd className="num">{formatEuro(o.rating.debt.toFixed(2), { cents: true })}</dd>
          </dl>
        </div>

        <div className="panel">
          <h3>Traguardi</h3>
          <p className="small muted">Premi una tantum per risultati reali (fatturato, raccolta, olio prodotto, primo EVO Q90/Q95, annate in utile). Entrano nel patrimonio, non nel fatturato.</p>
          {prizes.length === 0 ? <p className="small muted">Nessun traguardo raggiunto finora.</p> : <ul className="small">{prizes.map((p) => (
            <li key={`${p.achievement}:${p.threshold}`}>{p.label} {p.threshold.toLocaleString('it-IT')}: {formatEuro(p.prize)} ({formatDateTime(p.reachedAt, timezone)})</li>))}</ul>}
        </div>

        <div className="panel">
          <h3>Banca: tetto di indebitamento</h3>
          <p className="small muted">Mutui, leasing e fido insieme non superano una quota del patrimonio secondo il rating ({o.creditLine.rating}). Il fido accordato occupa il tetto per intero; le rate non si pagano col fido.</p>
          <dl className="kv">
            <dt>Patrimonio considerato</dt><dd className="num">{formatEuro(String(o.creditLine.equity))}</dd>
            <dt>Tetto aggregato</dt><dd className="num">{formatEuro(String(o.creditLine.cap))}</dd>
            <dt>Finanziamenti in essere</dt><dd className="num">{formatEuro(o.creditLine.loans.toFixed(2), { cents: true })}</dd>
            <dt>Fido accordato (annata)</dt><dd className="num">{formatEuro(o.creditLine.fidoGranted.toFixed(2), { cents: true })} al {pct(String(o.creditLine.fidoRate))} per annata sul solo utilizzato</dd>
            <dt>Disponibile per nuovo credito</dt><dd className="num">{formatEuro(String(o.creditLine.headroom))}</dd>
          </dl>
        </div>

        <div className="panel">
          <h3>Nuovo finanziamento</h3>
          <div className="field"><label htmlFor="lp">Prodotto</label>
            <select id="lp" value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })}>
              {o.products.map((p) => <option key={p.code} value={p.code}>{p.name}: fino a {formatEuro(String(p.limit))}, max {p.maxSeasons} annat{p.maxSeasons === 1 ? 'a' : 'e'}</option>)}
            </select></div>
          <div className="pair">
            <div className="field"><label htmlFor="la">Importo (€)</label><input id="la" type="number" min={1000} step={1000} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
            <div className="field"><label htmlFor="ls">Durata (annate)</label><input id="ls" type="number" min={1} max={product.maxSeasons} value={form.seasons} onChange={(e) => setForm({ ...form, seasons: e.target.value })} /></div>
          </div>
          {quote && (
            <dl className="kv">
              <dt>Tasso {quote.rateType === 'variable' ? 'variabile' : 'fisso'}</dt><dd className="num">{quote.rate ? `${pct(quote.rate)} (base ${pct(quote.baseRate)} + ${pct(quote.spread ?? 0)})` : 'non concesso'}</dd>
              <dt>Rata per annata</dt><dd className="num">{quote.installment ? formatEuro(quote.installment, { cents: true }) : '—'}</dd>
              <dt>Interessi totali stimati</dt><dd className="num">{quote.totalInterest ? formatEuro(quote.totalInterest, { cents: true }) : '—'}</dd>
              {quote.dscr !== null && <><dt>DSCR prospettico</dt><dd className="num">{quote.dscr.toLocaleString('it-IT')}</dd></>}
            </dl>
          )}
          {quote?.blocking.map((b) => <p key={b} className="small bad">{b}.</p>)}
          <p className="hint">La rata scade ogni 7 giorni dall’erogazione e si paga in automatico. Se manca cassa la rata risulta scaduta e l’azienda entra in difficoltà.</p>
          <button className="btn" disabled={busy || !quote || quote.blocking.length > 0} onClick={() => run(async () => {
            const r = await financeApi.apply(body, key); return `${r.name} erogato: ${formatEuro(r.amount, { cents: true })} al ${pct(r.rate!)}, rata ${formatEuro(r.installment!, { cents: true })}.`;
          })}>Richiedi</button>
        </div>
      </div>

      {o.loans.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Prestito</th><th scope="col" className="r">Residuo</th><th scope="col" className="r">Tasso</th><th scope="col">Rate rimaste</th><th scope="col">Prossima rata</th><th scope="col"><span className="sr-only">Azioni</span></th></tr></thead>
            <tbody>{o.loans.map((l) => (
              <tr key={l.id}>
                <td>{l.name}<div className="small muted">{formatEuro(l.principal)} dal {formatDateTime(l.issuedAt, timezone)}{l.status === 'restructured' ? ', ristrutturato' : l.status === 'repaid' ? ', estinto' : ''}</div></td>
                <td className="r num">{formatEuro(l.outstanding, { cents: true })}</td>
                <td className="r num">{pct(l.rate)}{l.rateType === 'variable' ? ' var.' : ''}</td>
                <td className="num">{l.installmentsLeft} di {l.termSeasons}</td>
                <td className="num small">{l.nextDueAt ? formatDateTime(l.nextDueAt, timezone) : '—'}</td>
                <td className="r">{l.status !== 'repaid' && <button className="btn btn-quiet btn-small" disabled={busy} onClick={() => run(async () => {
                  const r = await financeApi.repay(l.id, Number(l.outstanding), newIdempotencyKey()); return `Prestito rimborsato: residuo ${formatEuro(r.outstanding, { cents: true })}.`;
                })}>Estingui</button>}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Annata chiusa</th><th scope="col" className="r">Ricavi</th><th scope="col" className="r">EBITDA</th><th scope="col" className="r">Ammortamenti</th>
            <th scope="col" className="r">Ante imposte</th><th scope="col" className="r">Perdite usate</th><th scope="col" className="r">Imposta</th><th scope="col" className="r">Utile netto</th></tr></thead>
          <tbody>
            {o.closings.length === 0 && <tr><td colSpan={8} className="small muted">La prima chiusura arriva domenica a mezzanotte (UTC): ammortamenti, imposta del {pct(o.taxRate, 0)} sull’utile e riporto delle perdite per 5 annate.</td></tr>}
            {o.closings.map((c) => (
              <tr key={c.season}><td>Annata {c.season}</td><td className="r num">{formatEuro(c.revenue)}</td><td className="r num">{formatEuro(c.ebitda)}</td><td className="r num">{formatEuro(c.depreciation)}</td>
                <td className="r num">{formatEuro(c.pretax)}</td><td className="r num">{formatEuro(c.lossUsed)}</td><td className="r num">{formatEuro(c.tax)}</td><td className="r num"><b>{formatEuro(c.netIncome)}</b></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {(o.losses.length > 0 || o.taxes.some((t) => Number(t.paid) < Number(t.amount))) && (
        <p className="small">
          {o.losses.map((l) => `Perdita dell’annata ${l.origin}: ${formatEuro(l.remaining)} riportabili fino all’annata ${l.expiry}.`).join(' ')}
          {' '}{o.taxes.filter((t) => Number(t.paid) < Number(t.amount)).map((t) => `Imposta dell’annata ${t.season} da pagare: ${formatEuro((Number(t.amount) - Number(t.paid)).toFixed(2))} entro ${formatDateTime(t.dueAt, timezone)}.`).join(' ')}
        </p>
      )}
    </section>
  );
}
