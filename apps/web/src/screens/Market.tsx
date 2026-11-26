import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../components/Ui';
import { farmApi, newIdempotencyKey, type PlotDto, type QuoteDto } from '../lib/api';
import { formatDateTime, formatEuro, formatKg } from '../lib/format';

/**
 * Mercato agricolo ufficiale (§12): prezzo unico per categoria su tutto il server, legato alla
 * produzione annua ogni 1.000 giocatori. Quantità finite: domanda e stock del sistema hanno un limite.
 */
export function Market({ revision, timezone, serverNow, onChanged }: { revision: number; timezone: string; serverNow: number; onChanged: () => void }) {
  const [quotes, setQuotes] = useState<QuoteDto[] | null>(null);
  const [plots, setPlots] = useState<PlotDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [category, setCategory] = useState('oil');
  const [kg, setKg] = useState('500');
  const [plotId, setPlotId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([farmApi.prices(), farmApi.plots()]).then(([p, pl]) => {
      setQuotes(p.quotes); setPlots(pl.plots); setPlotId((cur) => cur || pl.plots[0]?.id || ''); setError(null);
    }).catch(() => setError('Quotazioni non disponibili.'));
  }, [revision]);
  const quote = quotes?.find((q) => q.categoryCode === category);
  const key = useMemo(() => newIdempotencyKey(), [category, kg, plotId, quote?.quoteId]);

  if (!quotes) return <div className="page"><p className="muted">Caricamento quotazioni…</p></div>;
  const first = quotes[0];
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Mercato agricolo</h1><p>Prezzi ufficiali delle olive fresche in due categorie, mensa e olio, uguali per ogni giocatore e indipendenti dal calibro. Aggiornati ogni 3 ore sulla produzione prevista dell’annata.</p></div>
        {first && <span className="small muted">Annata {first.seasonNo}, quotazione delle {formatDateTime(first.quoteTime, timezone)}, base di calcolo {first.nEffective.toLocaleString('it-IT')} aziende</span>}
      </div>
      {error && <div className="error-box" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      {quotes.length === 0 ? <div className="panel"><b>Nessuna quotazione ancora pubblicata</b><p className="small muted">La prima quotazione arriva al prossimo aggiornamento del mercato.</p></div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Categoria</th><th scope="col" className="r">Prezzo €/kg</th><th scope="col" className="r">Variazione</th><th scope="col" className="r">Base</th>
              <th scope="col" className="r">Produzione t/1.000</th><th scope="col" className="r">Riferimento</th><th scope="col" className="r">Il sistema compra ancora</th><th scope="col" className="r">Stock in vendita</th></tr></thead>
            <tbody>
              {quotes.map((q) => {
                const delta = q.previousPrice ? ((Number(q.price) - Number(q.previousPrice)) / Number(q.previousPrice)) * 100 : null;
                const pool = q.pool;
                return (
                  <tr key={q.categoryCode}>
                    <td>{q.categoryName}</td>
                    <td className="r num"><b>{q.price.replace('.', ',')}</b></td>
                    <td className="r num">{delta === null ? '—' : `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${Math.abs(delta).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%`}</td>
                    <td className="r num">{q.basePrice.replace('.', ',')}</td>
                    <td className="r num">{Number(q.productionTonsPer1000).toLocaleString('it-IT')}</td>
                    <td className="r num">{q.referenceTonsPer1000.toLocaleString('it-IT')}</td>
                    <td className="r num">{pool ? formatKg(Number(pool.buyBudgetKg) - Number(pool.boughtKg)) : '—'}</td>
                    <td className="r num">{pool ? (new Date(pool.availableFrom).getTime() > serverNow ? `da ${formatDateTime(pool.availableFrom, timezone)}` : formatKg(Number(pool.sellStockKg) - Number(pool.soldKg))) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">Per vendere le tue olive usa il Magazzino. Qui puoi comprare materia prima dal sistema, consegnata nei cassoni di un tuo appezzamento.</p>
      <section className="panel" aria-labelledby="buy-h" style={{ maxWidth: 560 }}>
        <h2 id="buy-h">Acquista olive dal sistema</h2>
        {plots.length === 0 ? <p className="small muted">Serve almeno un appezzamento con i cassoni per ricevere la merce.</p> : (
          <>
            <div className="controls">
              <div className="field"><label htmlFor="b-cat">Categoria</label>
                <select id="b-cat" value={category} onChange={(e) => setCategory(e.target.value)}>{quotes.map((q) => <option key={q.categoryCode} value={q.categoryCode}>{q.categoryName}</option>)}</select></div>
              <div className="field"><label htmlFor="b-kg">Quantità (kg)</label><input id="b-kg" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value.replace(',', '.'))} /></div>
              <div className="field"><label htmlFor="b-plot">Consegna a</label>
                <select id="b-plot" value={plotId} onChange={(e) => setPlotId(e.target.value)}>{plots.map((p) => <option key={p.id} value={p.id}>{p.name} (liberi {formatKg(Number(p.buffer.capacityKg) - Number(p.buffer.usedKg))})</option>)}</select></div>
            </div>
            {quote && Number(kg) > 0 && <p className="num">Totale: {formatEuro((Number(kg) * Number(quote.price) + Number(kg) * 0.02).toFixed(2), { cents: true })} (merce {formatEuro((Number(kg) * Number(quote.price)).toFixed(2), { cents: true })} + consegna € 0,02/kg)</p>}
            {category === 'table' && <p className="small muted">Le olive da mensa arrivano non crivellate: la parte di calibro idoneo si paga al prezzo mensa, Superior e Small al prezzo delle olive da olio (totale effettivo leggermente inferiore). La crivellatura si fa in stabilimento.</p>}
            <div><button className="btn" disabled={busy || !quote || !(Number(kg) > 0) || !plotId} onClick={async () => {
              setBusy(true); setError(null);
              try {
                const r = await farmApi.trade({ side: 'buy', plotId, quantityKg: Number(kg), categoryCode: category, quoteId: quote!.quoteId }, key);
                setNotice(`Acquistati ${formatKg(String(r.kg))} per ${formatEuro(String(r.total), { cents: true })}.`); onChanged();
              } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
            }}>{busy ? 'Acquisto…' : 'Acquista'}</button></div>
          </>
        )}
      </section>
    </div>
  );
}
