import {useEffect,useRef,useState} from 'react';
import {Search, X, Star, ArrowUpRight, Rows3} from 'lucide-react';
import {ROOTS,menuPresentation,pathOf,screenById} from '../../routes/navigation';
import {useRouter} from '../../routes/router';
const pages=ROOTS.flatMap(root=>{
 const group=menuPresentation(root.target,root.label).label;
 return [root.target,...root.tabs.map(t=>t.target)].flatMap(id=>{
  const path=pathOf(id), screen=screenById(id);
  if(!path||!screen||/[:{}]/.test(path))return [];
  const title=id===root.target?group:screen.label;
  return [{path,title,group}];
 });
}).filter((p,i,a)=>a.findIndex(v=>v.path===p.path)===i);
const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const aliases:Record<string,string>={'/commerciale/retail':'negozio retail olio vendita diretta','/commerciale/commesse':'ordini clienti spedizioni','/stabilimenti':'frantoio oleificio produzione impianti','/uliveti':'assistente agronomico trattamenti raccolta','/magazzino':'fusti confeziona scorte lotti vasche','/finanza/previsione':'credito cassa'};
function read(key:string){try{return localStorage.getItem('oe.ux01.'+key)}catch{return null}}
function save(key:string,value:string){try{localStorage.setItem('oe.ux01.'+key,value)}catch{}}
export function QuickAccess(){
 const {navigate}=useRouter();
 const ref=useRef<HTMLDialogElement>(null), input=useRef<HTMLInputElement>(null);
 const [q,setQ]=useState(''),[dense,setDense]=useState(()=>read('dense')==='1');
 const [pins,setPins]=useState(()=>new Set((read('pins')??'').split('|').filter(Boolean)));
 function open(){if(document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]'))return;setQ('');ref.current?.showModal();input.current?.focus();if(ref.current)ref.current.scrollTop=0}
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();open()}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[]);
 useEffect(()=>{document.documentElement.classList.toggle('oe-dense',dense);save('dense',dense?'1':'0');return()=>document.documentElement.classList.remove('oe-dense')},[dense]);
 const matches=pages.filter(p=>normalize(q.trim()).split(/\s+/).every(t=>normalize([p.title,p.group,p.path,aliases[p.path]].join(' ')).includes(t))).sort((a,b)=>Number(pins.has(b.path))-Number(pins.has(a.path)));
 function go(path:string){ref.current?.close();navigate(path)}
 return <><button className="rv-search" aria-label="Cerca sezioni e preferiti" title="Cerca sezioni (Ctrl+K)" onClick={open}><Search size={18}/><span>Cerca</span><kbd>Ctrl K</kbd></button>
 <dialog className="rv-palette" ref={ref} aria-label="Accesso rapido">
 <div className="rv-find"><Search size={20}/><input ref={input} aria-label="Cerca sezione" placeholder="Cerca una sezione…" value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&matches[0])go(matches[0].path)}}/><button aria-label="Chiudi" onClick={()=>ref.current?.close()}><X size={20}/></button></div>
 <button className="rv-density" aria-pressed={dense} onClick={()=>setDense(!dense)}><Rows3 size={17}/>Vista compatta · {dense?'attiva':'disattiva'}</button>
 {!matches.length?<p>Nessuna sezione trovata</p>:null}
 {matches.map(p=><div key={p.path} className="rv-result"><button onClick={()=>go(p.path)}><ArrowUpRight size={16}/><span>{p.title}{p.title!==p.group?<small>{p.group}</small>:null}</span></button><button aria-pressed={pins.has(p.path)} aria-label={'Preferito · '+p.title} onClick={()=>{const s=new Set(pins);if(!s.delete(p.path))s.add(p.path);save('pins',[...s].join('|'));setPins(s)}}><Star size={18} fill={pins.has(p.path)?'currentColor':'none'}/></button></div>)}
 </dialog></>
}
