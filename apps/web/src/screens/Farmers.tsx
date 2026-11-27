import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../components/Ui';
import { farmersApi, industryApi, newIdempotencyKey, type CashForecast, type ConfermentSchedule, type FacilityDto, type FarmerQuote, type FarmersView } from '../lib/api';
import { formatDateTime, formatEuro, formatKg } from '../lib/format';

/**
 * v3.5.1 §6 / v3.5.3 §1 — «I miei agricoltori»: rete personale esclusiva (nessun altro giocatore la vede o la contende),
 * espandibile con la ricerca fornitori, con rinnovo annuo, convocazione per categorie intere
 * (mensa, olio o entrambe), consegna in stabilimento il sabato senza trasporto a carico, anticipo e saldo
 * automatico, classificazione a carico del primo stabilimento, scadenzario, plafond e previsione di cassa.
 * Nessuno slider di calibri: la stima non è una fattura (quantità e importo finali alla pesatura).
 * Tutti i numeri del riepilogo vengono dal preventivo del server (stesso calcolo della conferma).
 */
type Choice = 'none' | 'table' | 'oil' | 'both';

export function Farmers({ revision, timezone, onChanged, home, regionNames }: { revision: number; timezone: string; onChanged: () => void; home: string; regionNames: Record<string, string> }) {
  const [view, setView] = useState<FarmersView | null>(null);
  const [sched, setSched] = useState<ConfermentSchedule | null>(null);
  const [baseForecast, setBaseForecast] = useState<CashForecast | null>(null);
  const [facilities, setFacilities] = useState<FacilityDto[]>([]);
  const [allRegions, setAllRegions] = useState<string[]>([]);
  const [facilityId, setFacilityId] = useState('');
  const [choice, setChoice] = useState<Record<string, Choice>>({});
  const [terms, setTerms] = useState<'credit' | 'immediate'>('credit');
  const [searchRegion, setSearchRegion] = useState('');
  const [quote, setQuote] = useState<FarmerQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([farmersApi.list(), farmersApi.schedule(), industryApi.facilities(), farmersApi.forecast()]).then(([v, s, f, fc]) => {
      setView(v); setSched(s); setBaseForecast(fc);
      const ok = f.facilities.filter((x) => x.status === 'operational' && x.warehouse);
      setFacilities(ok); setFacilityId((cur) => cur || ok[0]?.id || ''); setError(null);
      setAllRegions([...new Set([home, ...f.facilities.map((x) => x.regionCode)])]);
    }).catch((e) => setError(errorText(e)));
  }, [revision]);
  const picked = useMemo(() => Object.entries(choice).filter(([, c]) => c !== 'none') as Array<[string, Exclude<Choice, 'none'>]>, [choice]);
  const pickedKey = JSON.stringify(picked);
  useEffect(() => {
    if (picked.length === 0 || !facilityId) { setQuote(null); setQuoteError(null); return; }
    let live = true;
    const t = setTimeout(() => {
      farmersApi.quote({ facilityId, terms, items: picked.map(([farmerId, categories]) => ({ farmerId, categories })) })
        .then((q) => { if (live) { setQuote(q); setQuoteError(null); } })
        .catch((e) => { if (live) { setQuote(null); setQuoteError(errorText(e)); } });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [pickedKey, facilityId, terms, revision]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!view) return <div className="page">{error ? <div className="error-box" role="alert">{error}</div> : <p className="muted">Caricamento agricoltori…</p>}</div>;
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setError(null);
    try { await fn(); setNotice(ok); onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const SLOT: Record<string, string> = { free: 'libera', mine: 'convocata da te', delivered_mine: 'consegnata', taken: 'di un altro acquirente', none: '—' };
  const rows = view.farmers;
  const regionOptions = allRegions.map((code) => ({ code, name: regionNames[code] ?? code }));
  const forecast = quote?.forecast ?? baseForecast;
  return (
    <div className="page">
      <div className="page-head"><div><h1>Agricoltori</h1>
        <p>Convoca i produttori della tua rete per categorie intere: mensa (tutti i calibri idonei), olio (compreso il sottocrivello) o entrambe. Consegnano nel tuo stabilimento il sabato, senza costi di trasporto; un acquirente per categoria per annata.</p></div></div>
      {error && <div className="error-box" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      <div className="kpis">
        <div className="kpi"><div><span>Consegna</span><b className="num" style={{ fontSize: '1.2rem' }}>{formatDateTime(view.deliveryAt, timezone)}</b><small>annata {view.season}, prezzi congelati alla convocazione</small></div></div>
        <div className="kpi"><div><span>Prezzi di oggi</span><b className="num" style={{ fontSize: '1.2rem' }}>mensa € {view.prices.table?.replace('.', ',') ?? '—'} · olio € {view.prices.oil?.replace('.', ',') ?? '—'}</b><small>per kg accettato, senza moltiplicatori di calibro</small></div></div>
        <div className="kpi"><div><span>Affidabilità commerciale</span><b className="num">{Math.round(view.credit.reliability)}<small>/100</small></b><small>anticipo standard {Math.round(view.credit.standardAdvance * 100)}%</small></div></div>
        <div className="kpi"><div><span>Plafond commerciale</span><b className="num" style={{ fontSize: '1.2rem' }}>{formatEuro(view.credit.available)}</b><small>esposizione {formatEuro(view.credit.exposure)} su {formatEuro(view.credit.limit)}</small></div></div>
      </div>

      <section className="panel" aria-labelledby="ros-h">
        <h2 id="ros-h">La tua rete di agricoltori</h2>
        <p className="small muted">{view.roster.size} agricoltori, tutti tuoi: la rete è esclusiva, nessun altro giocatore li vede o li convoca. Nessun limite al numero:
          con la ricerca fornitori ne trovi {view.search.yield} nuovi per {formatEuro(view.search.cost)}, finché la regione ha superficie agricola libera. I rapporti si rinnovano ogni annata:
          senza rinnovo l’agricoltore non si può convocare.</p>
        <div className="inline-action">
          {view.roster.toRenew > 0 && (
            <button className="btn" disabled={busy} onClick={() => act(() => farmersApi.renewRoster(newIdempotencyKey()), `Rapporti rinnovati per l’annata ${view.season}.`)}>
              Rinnova {view.roster.toRenew} {view.roster.toRenew === 1 ? 'rapporto' : 'rapporti'} per l’annata {view.season}</button>
          )}
          <label className="sr-only" htmlFor="srch-r">Regione della ricerca</label>
          <select id="srch-r" value={searchRegion || regionOptions[0]?.code || ''} onChange={(e) => setSearchRegion(e.target.value)}>
            {regionOptions.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
          </select>
          <button className="btn btn-quiet" disabled={busy || regionOptions.length === 0}
            onClick={() => act(() => farmersApi.search(searchRegion || regionOptions[0]!.code, newIdempotencyKey()), 'Nuovi agricoltori aggiunti alla rete.')}>
            Cerca agricoltori ({formatEuro(view.search.cost)})</button>
        </div>
      </section>

      <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Agricoltore</th><th scope="col">Cultivar e raccolta</th><th scope="col" className="r">ha</th><th scope="col" className="r">Q mensa / olio</th>
            <th scope="col" className="r">Mensa (stima)</th><th scope="col" className="r">Olio (stima)</th><th scope="col">Convoca</th><th scope="col">Rete</th></tr></thead>
          <tbody>{rows.map((f) => {
            const usable = f.roster.member && f.roster.renewed;
            const canT = usable && f.table.slot === 'free'; const canO = usable && f.oil.slot === 'free';
            return (
              <tr key={f.id} className={f.roster.member ? '' : 'muted'}>
                <td>{f.name}<div className="small muted">{f.region}</div></td>
                <td>{f.cultivarName}<div className="small muted">{f.harvestMethod}</div></td>
                <td className="r num">{f.hectares.toLocaleString('it-IT')}</td>
                <td className="r num">{f.tableKg > 0 ? f.tableQuality : '—'} / {f.oilQuality}</td>
                <td className="r num">{f.tableKg > 0 ? <>{formatKg(f.tableKg)}<div className="small muted">{SLOT[f.table.slot]}</div></> : '—'}</td>
                <td className="r num">{formatKg(f.oilKg)}<div className="small muted">{SLOT[f.oil.slot]}</div></td>
                <td>
                  <label className="sr-only" htmlFor={`c-${f.id}`}>Categorie per {f.name}</label>
                  <select id={`c-${f.id}`} value={choice[f.id] ?? 'none'} onChange={(e) => setChoice((c) => ({ ...c, [f.id]: e.target.value as Choice }))} disabled={!canT && !canO}>
                    <option value="none">{!f.roster.member ? 'Fuori rete' : !f.roster.renewed ? 'Da rinnovare' : 'Non convocare'}</option>
                    {canT && <option value="table">Mensa</option>}
                    {canO && <option value="oil">Olio</option>}
                    {canT && canO && <option value="both">Entrambe</option>}
                  </select>
                </td>
                <td>{f.roster.member
                  ? <button className="btn btn-quiet btn-small" disabled={busy} onClick={() => act(() => farmersApi.removeFromRoster(f.id, newIdempotencyKey()), `${f.name} esce dalla tua rete.`)}>Lascia</button>
                  : <span className="small muted">solo convocazione in corso</span>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>

      <section className="panel" aria-labelledby="conv-h">
        <h2 id="conv-h">Riepilogo convocazione</h2>
        <div className="controls">
          <div className="field"><label htmlFor="fac">Stabilimento di consegna</label>
            <select id="fac" value={facilityId} onChange={(e) => setFacilityId(e.target.value)}>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name} (libero {formatKg(f.warehouse!.capacityKg - f.warehouse!.usedKg)})</option>)}</select></div>
          <div className="field"><label htmlFor="terms">Pagamento</label>
            <select id="terms" value={terms} onChange={(e) => setTerms(e.target.value as 'credit')}>
              <option value="credit">Anticipo {Math.round(view.credit.standardAdvance * 100)}% al sabato, saldo {view.credit.standardAdvance >= 0.5 ? 'mercoledì' : 'giovedì'}</option>
              <option value="immediate">Pagamento immediato (100% al sabato)</option></select></div>
        </div>
        {picked.length === 0 ? <p className="small muted">Scegli una categoria per almeno un agricoltore della tua rete.</p> : quoteError ? <div className="error-box" role="alert">{quoteError}</div> : !quote ? <p className="small muted">Calcolo del preventivo…</p> : (
          <>
            <dl className="kv" style={{ maxWidth: 560 }}>
              <dt>Kg stimati</dt><dd className="num">{formatKg(quote.kg)}</dd>
              <dt>Fattura stimata</dt><dd className="num">{formatEuro(quote.invoice, { cents: true })}</dd>
              <dt>Anticipo al sabato</dt><dd className="num">{formatEuro(quote.advance, { cents: true })}</dd>
              <dt>Classificazione (a carico tuo)</dt><dd className="num">{formatEuro(quote.classification, { cents: true })}</dd>
              <dt className="total">A saldo</dt><dd className="num total">{formatEuro(quote.credit, { cents: true })}</dd>
              <dt>Cassa dopo l’anticipo</dt><dd className="num">{formatEuro(quote.cashAfterAdvance, { cents: true })}</dd>
            </dl>
            {quote.blocks.length > 0 && <ul className="alerts" aria-label="Blocchi">{quote.blocks.map((b) => <li key={b}>{b}</li>)}</ul>}
            {quote.warnings.length > 0 && <ul className="alerts" style={{ color: 'var(--warn)' }} aria-label="Avvisi">{quote.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          </>
        )}
        <p className="hint">La stima non è una fattura: quantità e importo finali alla pesatura e classificazione. La classificazione è gratuita per l’agricoltore: ognuno paga solo quella di ciò che compra. Chi convoca la mensa crivella i calibri idonei nel proprio stabilimento; chi convoca l’olio paga la classificazione del sottocrivello; con «Entrambe» si paga tutta la massa.</p>
        <div><button className="btn" disabled={busy || picked.length === 0 || !facilityId || (quote?.blocks.length ?? 0) > 0} onClick={async () => {
          setBusy(true); setError(null);
          try {
            for (const [id, c] of picked) await farmersApi.book(id, { facilityId, categories: c, terms }, newIdempotencyKey());
            setNotice(`Convocati ${picked.length} agricoltori: consegna il sabato.`); setChoice({}); onChanged();
          } catch (e) { setError(errorText(e)); onChanged(); } finally { setBusy(false); }
        }}>{busy ? 'Convocazione…' : 'Convoca'}</button></div>
      </section>

      {forecast && <ForecastPanel forecast={forecast} timezone={timezone} withQuote={!!quote} />}

      {sched && (sched.bookings.length > 0 || sched.payables.length > 0) && (
        <section className="panel" aria-labelledby="sch-h">
          <h2 id="sch-h">Scadenzario</h2>
          <div className="table-wrap flat"><table>
            <thead><tr><th scope="col">Agricoltore</th><th scope="col">Voce</th><th scope="col" className="r">Importo</th><th scope="col">Data</th><th scope="col">Stato</th><th scope="col" /></tr></thead>
            <tbody>
              {sched.bookings.filter((b) => b.status === 'booked').map((b) => (
                <tr key={b.id}><td>{b.farmer}</td><td>Consegna {b.category === 'table' ? 'mensa' : 'olio'} ({formatKg(b.expectedKg)})</td><td className="r num">{formatEuro(b.estimate, { cents: true })} stimati</td>
                  <td>{formatDateTime(b.deliverAt, timezone)}</td><td>convocata</td>
                  <td><button className="btn btn-quiet btn-small" onClick={async () => { try { await farmersApi.cancel(b.id, newIdempotencyKey()); onChanged(); } catch (e) { setError(errorText(e)); } }}>Annulla</button></td></tr>
              ))}
              {sched.payables.map((p) => (
                <tr key={p.id}><td>{p.farmer}</td><td>Saldo</td><td className="r num">{formatEuro(p.residual, { cents: true })}</td><td>{formatDateTime(p.dueAt, timezone)}</td>
                  <td><span className={`status ${p.status === 'paid' ? 'ok' : p.status === 'overdue' ? 'bad' : ''}`}>{p.status === 'paid' ? 'saldato' : p.status === 'overdue' ? 'scaduto' : 'aperto'}</span></td>
                  <td>{p.status !== 'paid' && <button className="btn btn-quiet btn-small" onClick={async () => { try { await farmersApi.pay(p.id, newIdempotencyKey()); onChanged(); } catch (e) { setError(errorText(e)); } }}>Paga ora</button>}</td></tr>
              ))}
            </tbody>
          </table></div>
        </section>
      )}
    </div>
  );
}

/**
 * Previsione di cassa fino al sabato successivo (§6.3): andamento a gradini del saldo disponibile con le
 * uscite note (saldi, convocazioni, rate) e gli incassi attesi delle fatture (non garantiti). Tabella sempre
 * disponibile come alternativa al grafico.
 */
function ForecastPanel({ forecast, timezone, withQuote }: { forecast: CashForecast; timezone: string; withQuote: boolean }) {
  const pts = forecast.points.map((p) => ({ ...p, t: new Date(p.at).getTime(), v: Number(p.balance) }));
  const t0 = pts[0]!.t; const t1 = Math.max(new Date(forecast.horizon).getTime(), t0 + 3_600_000);
  const vals = pts.map((p) => p.v);
  // Scala sui valori (non da zero), così i movimenti si vedono; lo zero entra solo se la cassa va in negativo.
  const vMin = Math.min(...vals); const vMax = Math.max(...vals);
  const margin = Math.max((vMax - vMin) * 0.2, Math.abs(vMax) * 0.01, 1);
  const fido = Number(forecast.overdraftLimit ?? 0);
  const lo = vMin < 0 ? Math.min(0, vMin - margin, fido > 0 ? -fido * 1.05 : 0) : Math.max(0, vMin - margin); const hi = vMax + margin;
  const W = 640; const H = 180; const pad = 28;
  const x = (t: number) => pad + ((t - t0) / (t1 - t0)) * (W - pad * 2);
  const y = (v: number) => H - pad - ((v - lo) / (hi - lo || 1)) * (H - pad * 2);
  let d = `M ${x(t0)} ${y(pts[0]!.v)}`;
  for (let i = 1; i < pts.length; i++) d += ` H ${x(pts[i]!.t)} V ${y(pts[i]!.v)}`;
  d += ` H ${x(t1)}`;
  const negative = Number(forecast.min) < 0;
  return (
    <section className="panel" aria-labelledby="fc-h">
      <h2 id="fc-h">Previsione di cassa{withQuote ? ' con le convocazioni scelte' : ''}</h2>
      <p className="small muted">Fino al {formatDateTime(forecast.horizon, timezone)}. Minimo {formatEuro(forecast.min, { cents: true })} il {formatDateTime(forecast.minAt, timezone)};
        senza incassi (non garantiti) {formatEuro(forecast.minWithoutReceipts, { cents: true })}.
        {fido > 0 ? ` Fido ${formatEuro(fido.toFixed(2))}: sotto zero paghi interessi semplici solo sullo scoperto; le rate dei mutui non si pagano col fido.` : ' Nessun fido accordato per questa annata (rating, tetto di indebitamento o fido precedente non rientrato).'}</p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Andamento previsto della cassa disponibile" style={{ width: '100%', maxWidth: W, height: 'auto' }}>
        {lo < 0 && <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} stroke="var(--line)" strokeDasharray="4 3" strokeWidth="1" />}
        {lo < 0 && fido > 0 && <><line x1={pad} x2={W - pad} y1={y(-fido)} y2={y(-fido)} stroke="var(--danger)" strokeDasharray="4 3" strokeWidth="1" />
          <text x={W - pad - 4} y={y(-fido) - 4} fontSize="11" textAnchor="end" fill="var(--danger)">limite del fido</text></>}
        <line x1={pad} x2={pad} y1={pad / 2} y2={H - pad} stroke="var(--line)" />
        <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke="var(--line)" />
        <path d={d} fill="none" stroke={negative ? 'var(--danger)' : 'var(--olive)'} strokeWidth="2" />
        {pts.slice(1).map((p, i) => <circle key={i} cx={x(p.t)} cy={y(p.v)} r="3" fill={Number(p.amount) < 0 ? 'var(--terracotta)' : 'var(--ok)'}><title>{`${p.label}: ${formatEuro(p.amount, { cents: true })}`}</title></circle>)}
        <text x={pad + 4} y={y(hi) + 12} fontSize="11" fill="var(--ink-soft)">{formatEuro(hi.toFixed(2))}</text>
        <text x={pad + 4} y={H - pad - 4} fontSize="11" fill="var(--ink-soft)">{formatEuro(lo.toFixed(2))}</text>
      </svg>
      {pts.length > 1 && (
        <div className="table-wrap flat"><table className="small">
          <thead><tr><th scope="col">Data</th><th scope="col">Voce</th><th scope="col" className="r">Movimento</th><th scope="col" className="r">Cassa prevista</th></tr></thead>
          <tbody>{pts.slice(1).map((p, i) => (
            <tr key={i}><td>{formatDateTime(p.at, timezone)}</td><td>{p.label}</td><td className="r num">{formatEuro(p.amount, { cents: true })}</td>
              <td className={`r num ${p.v < 0 ? 'bad' : ''}`}>{formatEuro(p.balance, { cents: true })}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}
