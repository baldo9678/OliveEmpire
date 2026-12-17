import { useEffect, useRef, useState } from 'react';
import { useApi } from '../../session';
import { Card } from '../../../ui/primitives';
import { ErrorState, LoadingState } from '../../../ui/components';
import { plotLabel, type PlotDto } from '../../land-api';
import { PASS_LABEL } from './AgriOps';
export interface CalendarWindow { startH: number; endH: number }
export interface CalendarPhase extends CalendarWindow { key: string }
interface CalendarDto { seasonNo: number; elapsedH: number; startsAt: string; seasonRealH: number; biologicalDays: number; cultivar: string; currentPhase: string; phases: CalendarPhase[]; operations: Array<CalendarWindow & { passId: string; kind: string }>; harvest: { table: [number, number] | null; oil: [number, number] }; pruning: [number, number] }
const LABEL: Record<string,string> = { rest: 'Riposo vegetativo', vegetative: 'Ripresa vegetativa', flower: 'Fioritura', set: 'Allegagione', growth: 'Accrescimento', mature: 'Maturazione' };
const COLORS: Record<string,string> = { rest:'#8996a3', vegetative:'#8ba866', flower:'#c3a14c', set:'#a0b65a', growth:'#739346', mature:'#50683d' };
export const windowStatus = (w: CalendarWindow, h: number) => h < w.startH ? 'future' : h >= w.endH ? 'closed' : 'open';
export const duration = (h: number) => { const m=Math.max(0,Math.ceil(h*60)); return `${Math.floor(m/60)} h ${m%60} min`; };
export function calendarPosition(h:number, season:number, days:number) { const fraction=Math.min(1,Math.max(0,h/season)); return { fraction, day: Math.min(Math.ceil(season/24),Math.floor(h/24)+1), biologicalDay:Math.min(days,Math.floor(fraction*days)+1), biologicalWeek:Math.floor(Math.min(days-1,Math.floor(fraction*days))/7)+1 }; }
const range = (w:CalendarWindow) => `${Number(w.startH.toFixed(2))}–${Number(w.endH.toFixed(2))} h`;
const pair = (w:[number,number]):CalendarWindow => ({startH:w[0],endH:w[1]});
function WindowRow({ label,w,h,season }: {label:string;w:CalendarWindow;h:number;season:number}) { const st=windowStatus(w,h); return <div className="oe-phen-window"><div><strong>{label}</strong><span>{range(w)} · {st==='open'?`Aperta · chiude tra ${duration(w.endH-h)}`:st==='future'?`Apre tra ${duration(w.startH-h)}`:'Chiusa'}</span></div><div className="oe-phen-track"><span style={{left:`${w.startH/season*100}%`,width:`${Math.max(0,w.endH-w.startH)/season*100}%`,background:st==='open'?'#729148':'#a6ab9c'}}/><i style={{left:`${h/season*100}%`}}/></div></div>; }
export function PhenologyCalendar({plot}:{plot:PlotDto}) {
 const q=useApi<CalendarDto>(`/agronomy/plots/${encodeURIComponent(plot.id)}/windows`,[plot.id]); const [expanded,setExpanded]=useState(false);
 const reloadRef=useRef(q.reload); reloadRef.current=q.reload;
 useEffect(()=>{const timer=window.setInterval(()=>{if(document.visibilityState==='visible')reloadRef.current();},60000);return ()=>window.clearInterval(timer);},[]);
 if(q.loading&&!q.data) return <LoadingState label="Carico il calendario fenologico"/>;
 if(q.error) return <ErrorState message={q.error.message} onRetry={q.reload}/>;
 const d=q.data; if(!d || !d.phases?.length || d.cultivar!==plot.cultivar || !(d.seasonRealH>0)) return <p>Calendario fenologico non disponibile.</p>;
 const h=d.elapsedH, season=d.seasonRealH, pos=calendarPosition(h,season,d.biologicalDays);
 const current=d.phases.find(p=>p.key===d.currentPhase && windowStatus(p,h)==='open');
 const next=d.phases.filter(p=>p.startH>h).sort((a,b)=>a.startH-b.startH)[0];
 const ops=d.operations.slice().sort((a,b)=>a.startH-b.startH || a.endH-b.endH);
 const visibleOps=expanded?ops:ops.filter(o=>windowStatus(o,h)==='open');
 return <Card title={`Calendario fenologico · ${plot.cultivar}`}><div className="oe-stack">
 <div className="oe-phen-hero"><p>Annata {d.seasonNo} · Giorno reale {pos.day}/{Math.ceil(season/24)} · Settimana agricola {pos.biologicalWeek}</p><h2>{current?(LABEL[d.currentPhase]??d.currentPhase):'Intervallo di fine ciclo biologico'}</h2><p>Prossima fase: <strong>{next?LABEL[next.key]??next.key:'Nuova annata'}</strong> · tra {duration((next?.startH??season)-h)}</p><p>Giorno biologico {pos.biologicalDay}/{d.biologicalDays} · {duration(h)} trascorse · {new Date(Date.parse(d.startsAt)+h*3600000).toLocaleString('it-IT',{timeZone:'UTC'})} UTC</p>{current?<progress aria-label="Avanzamento fase" value={h-current.startH} max={current.endH-current.startH}/>:null}<button className="oe-btn oe-btn--secondary" onClick={q.reload}>Aggiorna orologio</button></div>
 <div className="oe-phen-track oe-phen-year" aria-label="Calendario annuale">{d.phases.map(p=><span key={p.key} title={`${LABEL[p.key]??p.key}: ${range(p)}`} style={{left:`${p.startH/season*100}%`,width:`${(p.endH-p.startH)/season*100}%`,background:COLORS[p.key]??'#777'}}/>)}<i style={{left:`${pos.fraction*100}%`}}/></div>
 <div className="oe-phen-days">{Array.from({length:Math.ceil(season/24)},(_,i)=><span key={i} style={{flex:Math.min(24,season-i*24)}}>G{i+1}</span>)}</div>
 <div className="oe-phen-phases">{d.phases.map(p=><div key={p.key} className={p===current?'oe-phen-current':''}><span style={{background:COLORS[p.key]??'#777'}}/><strong>{LABEL[p.key]??p.key}</strong><small>{range(p)} · {windowStatus(p,h)==='open'?'In corso':windowStatus(p,h)==='closed'?'Conclusa':`Tra ${duration(p.startH-h)}`}</small></div>)}</div>
 <h3>Finestre di raccolta e potatura</h3>{d.harvest.table?<WindowRow label="Olive da mensa" w={pair(d.harvest.table)} h={h} season={season}/>:<p className="oe-meta">Raccolta mensa non prevista per questa cultivar.</p>}<WindowRow label="Olive da olio" w={pair(d.harvest.oil)} h={h} season={season}/><WindowRow label="Potatura" w={pair(d.pruning)} h={h} season={season}/>
 <h3>Trattamenti {expanded?'dell’annata':'in finestra ora'}</h3>{visibleOps.map(o=><WindowRow key={o.passId} label={PASS_LABEL[o.passId]??o.passId} w={o} h={h} season={season}/>)}{!visibleOps.length?<p>Nessun passaggio nella sua finestra ora.</p>:null}<button className="oe-btn oe-btn--secondary" onClick={()=>setExpanded(v=>!v)}>{expanded?'Mostra solo le finestre aperte':'Mostra tutte le finestre dell’annata'}</button><p className="oe-meta">Calendario del server per {plotLabel(plot)}. Una finestra aperta non garantisce la fattibilità: disponibilità, lavori già svolti e risorse sono verificati nel preventivo. Orari riletti dal server ogni minuto con pagina visibile, oppure tramite Aggiorna.</p>
 </div></Card>;
}
