import { useEffect, useRef } from 'react';
import { Link } from '../../../routes/router';
import { useServerNow } from '../../../ui/clock';
import { formatDecimal } from '../../../ui/format';
import { useApi } from '../../session';

type Machine = { id: string; kind: string; family: string | null; level: number; status: string };
type FreshJob = { id: string; family: string; status: string; kg: number; cultivar: string | null; blockedReason: string | null; startAt: string | null; endAt: string | null };
type SecondaryJob = { id: string; family: string; status: string; cultivar: string | null; product: string; inKg: number; outKg: number; blockedReason: string | null; startAt: string | null; endAt: string | null };
type PackJob = { id: string; family: string; status: string; label: string; units: number; blockedReason: string | null; startAt: string | null; endAt: string | null };
type DashboardJob = { id: string; family: string; status: string; title: string; quantity: string; blockedReason: string | null; startAt: string | null; endAt: string | null; source: string };
const NAMES: Record<string,string> = { FR:'Frantoio', CR:'Crivellatrice', SC:'Schiacciatrice', DN:'Denocciolatrice', AF:'Affettatrice', RI:'Riempitrice', CO:'Condimento', PT:'Linea patè', IM:'Imbottigliatrice', CF:'Confezionatrice', ST:'Sterilizzatore' };
const STATUS: Record<string,string> = { active:'Installata e attiva', upgrading:'In aggiornamento', maintenance:'In manutenzione', end_of_life:'Fine vita', retired:'Dismessa', installing:'In installazione' };
const label = (family: string) => family.split('>').map(f => NAMES[f] ?? f).join(' → ');
const num = (n: number) => formatDecimal(Number(n).toFixed(0));
const time = (x: string | null) => x ? new Date(x).toLocaleString('it-IT', {timeZone:'UTC', dateStyle:'short', timeStyle:'short'}) + ' UTC' : 'Da definire';

/** Stato per linea: le API esistenti non associano ogni lavoro a una singola macchina in tutte le filiere. */
export function FactoryDashboard({siteId, assets, onPack}: {siteId:string; assets:Machine[]; onPack:()=>void}) {
  const queue = useApi<{jobs:FreshJob[]}>(`/industry/sites/${encodeURIComponent(siteId)}/queue`,[siteId]);
  const secondary = useApi<{secondaryJobs?:SecondaryJob[]}>(`/industry/sites/${encodeURIComponent(siteId)}/silos`,[siteId]);
  const pack = useApi<{jobs:PackJob[]}>(`/industry/sites/${encodeURIComponent(siteId)}/packaging/jobs`,[siteId]);
  const now = useServerNow(15000);
  const reload = useRef(() => {}); reload.current = () => { queue.reload(); secondary.reload(); pack.reload(); };
  useEffect(() => { const t=window.setInterval(() => { if(document.visibilityState === 'visible') reload.current(); },30000); return () => window.clearInterval(t); },[siteId]);
  const live = (s:string) => s !== 'completed' && s !== 'cancelled';
  const jobs: DashboardJob[] = [
    ...(queue.data?.jobs ?? []).filter(j=>live(j.status)).map(j=>({id:j.id, family:j.family, status:j.status, title:j.cultivar ? `${label(j.family)} · ${j.cultivar}` : label(j.family), quantity:`${num(j.kg)} kg in ingresso`, blockedReason:j.blockedReason, startAt:j.startAt, endAt:j.endAt, source:'Ricezione'})),
    ...(secondary.data?.secondaryJobs ?? []).filter(j=>live(j.status)).map(j=>({id:j.id, family:j.family, status:j.status, title:`${label(j.family)} · ${j.product}${j.cultivar ? ` · ${j.cultivar}` : ''}`, quantity:`${num(j.inKg)} kg in ingresso · ${num(j.outKg)} kg previsti`, blockedReason:j.blockedReason, startAt:j.startAt, endAt:j.endAt, source:'Trasformazione'})),
    ...(pack.data?.jobs ?? []).filter(j=>live(j.status)).map(j=>({id:j.id, family:j.family, status:j.status, title:`${label(j.family)} · ${j.label}`, quantity:`${num(j.units)} confezioni`, blockedReason:j.blockedReason, startAt:j.startAt, endAt:j.endAt, source:'Confezionamento'})),
  ].sort((a,b) => (a.status==='running'?0:a.status==='queued'?1:2)-(b.status==='running'?0:b.status==='queued'?1:2) || (a.startAt??'').localeCompare(b.startAt??''));
  const failed = [queue.error ? 'ricezione' : '',secondary.error ? 'trasformazioni' : '',pack.error ? 'confezionamento' : ''].filter(Boolean);
  const loading = (!queue.data && !queue.error) || (!secondary.data && !secondary.error) || (!pack.data && !pack.error);
  const machines = assets.filter(a=>a.kind==='machine' && a.status !== 'retired');
  return <section className="oe-factory-dashboard" aria-label="Cruscotto produzione">
    <div className="oe-factory-dashboard-head"><div><h3>Macchine e produzione</h3><p className="oe-meta">Macchinari della sede e lavori in corso o in coda.</p></div><button className="oe-btn oe-btn--secondary" onClick={()=>reload.current()}>Aggiorna</button></div>
    <div className="oe-factory-machine-grid">{machines.map(m=><div className="oe-factory-machine" key={m.id}><strong>{NAMES[m.family ?? ''] ?? m.family ?? 'Macchinario'} · L{m.level}</strong><span>{STATUS[m.status] ?? m.status}</span><small>Linea {m.family ?? '—'}</small></div>)}{!machines.length ? <p>Nessun macchinario installato nella sede.</p> : null}</div>
    <div className="oe-row oe-factory-shortcuts"><button className="oe-btn oe-btn--primary" onClick={onPack}>Confeziona</button><Link className="oe-btn oe-btn--secondary" to={`/stabilimenti/${siteId}/silos`}>Trasforma olive</Link><Link className="oe-btn oe-btn--secondary" to={`/stabilimenti/${siteId}/ricezione`}>Ricezione e molitura</Link><Link className="oe-btn oe-btn--secondary" to={`/stabilimenti/${siteId}/layout`}>Gestisci macchine</Link></div>
    <div className="oe-factory-job-header"><strong>Lavori della sede</strong><span>{jobs.filter(j=>j.status==='running').length} in corso · {jobs.filter(j=>j.status==='queued').length} in coda</span></div>
    {failed.length ? <p role="alert">Dati non disponibili: {failed.join(', ')}. <button className="oe-factory-retry" onClick={()=>reload.current()}>Riprova</button></p> : null}
    {loading ? <p>Carico le lavorazioni…</p> : null}
    {!loading && !failed.length && !jobs.length ? <p className="oe-meta">Nessun lavoro in corso o in coda.</p> : null}
    {jobs.map(j=>{const start=j.startAt ? Date.parse(j.startAt) : NaN; const end=j.endAt ? Date.parse(j.endAt) : NaN; const fraction=j.status==='running' && Number.isFinite(start) && Number.isFinite(end) && end>start ? Math.min(1,Math.max(0,(now-start)/(end-start))) : null; const state=j.blockedReason || j.status==='blocked' ? 'Bloccato' : j.status==='running' ? 'In corso' : j.status==='queued' ? 'In coda' : j.status;
      return <article className="oe-factory-job" key={`${j.source}-${j.id}`}><div className="oe-factory-job-head"><strong>{j.title}</strong><span>{state}</span></div><p>{j.quantity} · {j.source}</p>{j.blockedReason ? <p>{j.blockedReason}</p> : null}{fraction !== null ? <><progress aria-label={`Avanzamento temporale ${j.title}`} value={fraction} max={1}/><small>Tempo trascorso {Math.round(fraction*100)}% · fine prevista {time(j.endAt)}</small></> : j.status==='queued' && j.startAt ? <small>Inizio previsto {time(j.startAt)}</small> : null}</article>;
    })}
    <p className="oe-meta">L’avanzamento è una stima sul tempo previsto e non indica merce già disponibile. Le lavorazioni sono riportate per linea; la macchina specifica non è sempre identificabile dai dati attuali.</p>
  </section>;
}
