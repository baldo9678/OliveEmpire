import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../components/Ui';
import { farmersApi, industryApi, newIdempotencyKey, type FacilityDto, type FarmersView, type ConfermentSchedule } from '../lib/api';
import { formatDateTime, formatEuro, formatKg } from '../lib/format';

/**
 * v3.5.1 §6 — «I miei agricoltori»: convocazione per categorie intere (mensa, olio o entrambe), consegna
 * in stabilimento il sabato senza trasporto a carico, anticipo e saldo automatico, scadenzario e plafond.
 * Nessuno slider di calibri: la stima non è una fattura (quantità e importo finali alla pesatura).
 */
export function Farmers({ revision, timezone, onChanged }: { revision: number; timezone: string; onChanged: () => void }) {
  const [view, setView] = useState<FarmersView | null>(null);
  const [sched, setSched] = useState<ConfermentSchedule | null>(null);
  const [facilities, setFacilities] = useState<FacilityDto[]>([]);
  const [facilityId, setFacilityId] = useState('');
  const [choice, setChoice] = useState<Record<string, 'none' | 'table' | 'oil' | 'both'>>({});
  const [terms, setTerms] = useState<'credit' | 'immediate'>('credit');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([farmersApi.list(), farmersApi.schedule(), industryApi.facilities()]).then(([v, s, f]) => {
      setView(v); setSched(s);
      const ok = f.facilities.filter((x) => x.status === 'operational' && x.warehouse);
      setFacilities(ok); setFacilityId((cur) => cur || ok[0]?.id || ''); setError(null);
    }).catch((e) => setError(errorText(e)));
  }, [revision]);
  const picked = useMemo(() => Object.entries(choice).filter(([, c]) => c !== 'none'), [choice]);
  if (!view) return <div className="page">{error ? <div className="error-box" role="alert">{error}</div> : <p className="muted">Caricamento agricoltori…</p>}</div>;
  const advance = terms === 'immediate' ? 1 : view.credit.standardAdvance;
  const est = picked.reduce((a, [id, c]) => {
    const f = view.farmers.find((x) => x.id === id)!;
    const v = (c === 'table' || c === 'both' ? Number(f.table.estimate ?? 0) : 0) + (c === 'oil' || c === 'both' ? Number(f.oil.estimate ?? 0) : 0);
    const kg = (c === 'table' || c === 'both' ? f.tableKg : 0) + (c === 'oil' || c === 'both' ? f.oilKg : 0);
    return { value: a.value + v, kg: a.kg + kg };
  }, { value: 0, kg: 0 });
  const SLOT: Record<string, string> = { free: 'libera', mine: 'convocata da te', delivered_mine: 'consegnata', taken: 'di un altro acquirente', none: '—' };
  return (
    <div className="page">
      <div className="page-head"><div><h1>Agricoltori</h1>
        <p>Convoca i produttori della zona per categorie intere: mensa (tutti i calibri idonei), olio (compreso il sottocrivello) o entrambe. Consegnano nel tuo stabilimento il sabato, senza costi di trasporto; un acquirente per categoria per annata.</p></div></div>
      {error && <div className="error-box" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      <div className="kpis">
        <div className="kpi"><div><span>Consegna</span><b className="num" style={{ fontSize: '1.2rem' }}>{formatDateTime(view.deliveryAt, timezone)}</b><small>annata {view.season}, prezzi congelati alla convocazione</small></div></div>
        <div className="kpi"><div><span>Prezzi di oggi</span><b className="num" style={{ fontSize: '1.2rem' }}>mensa € {view.prices.table?.replace('.', ',') ?? '—'} · olio € {view.prices.oil?.replace('.', ',') ?? '—'}</b><small>per kg accettato, senza moltiplicatori di calibro</small></div></div>
        <div className="kpi"><div><span>Affidabilità commerciale</span><b className="num">{Math.round(view.credit.reliability)}<small>/100</small></b><small>anticipo standard {Math.round(view.credit.standardAdvance * 100)}%</small></div></div>
        <div className="kpi"><div><span>Plafond commerciale</span><b className="num" style={{ fontSize: '1.2rem' }}>{formatEuro(view.credit.available)}</b><small>esposizione {formatEuro(view.credit.exposure)} su {formatEuro(view.credit.limit)}</small></div></div>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Agricoltore</th><th scope="col">Cultivar e raccolta</th><th scope="col" className="r">ha</th><th scope="col" className="r">Q mensa / olio</th>
            <th scope="col" className="r">Mensa (stima)</th><th scope="col" className="r">Olio (stima)</th><th scope="col">Convoca</th></tr></thead>
          <tbody>{view.farmers.map((f) => {
            const canT = f.table.slot === 'free'; const canO = f.oil.slot === 'free';
            return (
              <tr key={f.id}>
                <td>{f.name}<div className="small muted">{f.region}</div></td>
                <td>{f.cultivarName}<div className="small muted">{f.harvestMethod}</div></td>
                <td className="r num">{f.hectares.toLocaleString('it-IT')}</td>
                <td className="r num">{f.tableKg > 0 ? f.tableQuality : '—'} / {f.oilQuality}</td>
                <td className="r num">{f.tableKg > 0 ? <>{formatKg(f.tableKg)}<div className="small muted">{SLOT[f.table.slot]}</div></> : '—'}</td>
                <td className="r num">{formatKg(f.oilKg)}<div className="small muted">{SLOT[f.oil.slot]}</div></td>
                <td>
                  <label className="sr-only" htmlFor={`c-${f.id}`}>Categorie per {f.name}</label>
                  <select id={`c-${f.id}`} value={choice[f.id] ?? 'none'} onChange={(e) => setChoice((c) => ({ ...c, [f.id]: e.target.value as 'none' }))} disabled={!canT && !canO}>
                    <option value="none">Non convocare</option>
                    {canT && <option value="table">Mensa</option>}
                    {canO && <option value="oil">Olio</option>}
                    {canT && canO && <option value="both">Entrambe</option>}
                  </select>
                </td>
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
        <dl className="kv" style={{ maxWidth: 520 }}>
          <dt>Kg stimati</dt><dd className="num">{formatKg(est.kg)}</dd>
          <dt>Fattura stimata</dt><dd className="num">{formatEuro(est.value.toFixed(2), { cents: true })}</dd>
          <dt>Anticipo al sabato</dt><dd className="num">{formatEuro((est.value * advance).toFixed(2), { cents: true })}</dd>
          <dt className="total">A saldo</dt><dd className="num total">{formatEuro((est.value * (1 - advance)).toFixed(2), { cents: true })}</dd>
        </dl>
        <p className="hint">La stima non è una fattura: quantità e importo finali alla pesatura e classificazione. Il sottocrivello del mensa va a chi convoca l’olio; se nessuno lo convoca resta all’agricoltore.</p>
        <div><button className="btn" disabled={busy || picked.length === 0 || !facilityId} onClick={async () => {
          setBusy(true); setError(null);
          try {
            for (const [id, c] of picked) await farmersApi.book(id, { facilityId, categories: c, terms }, newIdempotencyKey());
            setNotice(`Convocati ${picked.length} agricoltori: consegna il sabato.`); setChoice({}); onChanged();
          } catch (e) { setError(errorText(e)); onChanged(); } finally { setBusy(false); }
        }}>{busy ? 'Convocazione…' : 'Convoca'}</button></div>
      </section>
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
