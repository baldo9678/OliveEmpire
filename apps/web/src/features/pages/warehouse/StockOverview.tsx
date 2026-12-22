import { emptyFormatName, readableFormat } from './stock-presentation';
import {useMemo,useState} from 'react';
import {DataTable} from '../../../ui/components';
import {Button,Card} from '../../../ui/primitives';
import {formatDecimal} from '../../../ui/format';
import {summarizeStock,type OverviewSite,type Amount} from './stock-overview';

const qty=(n:number,d=2)=>{const rounded=n.toFixed(d);return n>0&&Number(rounded)===0?'< '+formatDecimal((10**-d).toFixed(d)):formatDecimal(rounded);};
const unit=(u:string)=>u==='l'?'L':u==='unit'?'pz':u;
const mass=(n:number,u:string)=>qty(n,u==='unit'?0:2)+' '+unit(u);
const pcs=(n:number)=>qty(n,0)+' pz';
function Unavailable({row,unitCode}:{row:Amount;unitCode:string}){
 return <div className="oe-stack" style={{gap:2}}>
  <span>Riservati {mass(row.reserved,unitCode)}</span>
  <span>In lavorazione {mass(row.processing,unitCode)}</span>
  {row.unavailable>0?<span>Altri non disponibili {mass(row.unavailable,unitCode)}</span>:null}
 </div>;
}
type Tab='products'|'formats'|'packaging';
const TABS:ReadonlyArray<{id:Tab;label:string}>=[{id:'products',label:'Lavorazioni'},{id:'formats',label:'Prodotti in fusti e confezioni'},{id:'packaging',label:'Packaging e contenitori vuoti'}];
export function StockOverview({sites,selectedSiteId}:{sites:readonly OverviewSite[];selectedSiteId?:string}){
 const [scope,setScope]=useState('all');const [tab,setTab]=useState<Tab>('products');const [byCultivar,setByCultivar]=useState(false);
 const currentScope=scope==='all'||sites.some(s=>s.siteId===scope)?scope:'all';
 const overview=useMemo(()=>summarizeStock(currentScope==='all'?sites:sites.filter(s=>s.siteId===currentScope),byCultivar),[sites,currentScope,byCultivar]);
 return <Card title="Riepilogo giacenze" actions={<label className="oe-field" style={{minWidth:0}}>Sede<select value={currentScope} onChange={e=>setScope(e.target.value)}>
  <option value="all">Tutte le sedi</option>
  {sites.map((s,i)=><option key={s.siteId} value={s.siteId}>{s.districtId} · sede {i+1}{s.siteId===selectedSiteId?' · selezionata':''}</option>)}
 </select></label>}>
  <div className="oe-stack" style={{gap:12}}>
   <div role="group" aria-label="Tipo di riepilogo" className="oe-row" style={{flexWrap:'wrap',gap:6}}>
    {TABS.map(t=><Button key={t.id} variant={tab===t.id?'primary':'secondary'} aria-pressed={tab===t.id} onClick={()=>setTab(t.id)}>{t.label}</Button>)}
   </div>
   {tab!=='packaging'?<label className="oe-field" style={{maxWidth:360}}>Raggruppamento<select value={byCultivar?'cultivar':'method'} onChange={e=>setByCultivar(e.target.value==='cultivar')}><option value="method">Totale per metodo e prodotto</option><option value="cultivar">Dettaglio per cultivar</option></select></label>:null}
   {tab==='products'?<>
    <p className="oe-meta">Totali fisici di tutte le annate, distinti per trattamento e prodotto; puoi separare le cultivar. Le quantità libere escludono riserve e lavorazioni; non sono una promessa di consegna.</p>
    <DataTable caption="Giacenze per lavorazione" rowId={r=>r.key} rows={overview.products} mobileCards emptyMessage="Nessuna merce presente in magazzino." columns={[
     {key:'p',header:'Prodotto / lavorazione',render:r=><strong>{r.label}</strong>,sortValue:r=>r.label},
     {key:'t',header:'Totale fisico',align:'right',render:r=>mass(r.total,r.unit),sortValue:r=>r.total},
     {key:'f',header:'Liberi',align:'right',render:r=><strong>{mass(r.free,r.unit)}</strong>,sortValue:r=>r.free},
     {key:'d',header:'Dove sono i liberi',render:r=><div className="oe-stack" style={{gap:2}}>
      {r.loose>0?<span>Sfuso / in vasca {mass(r.loose,r.unit)}</span>:null}
      {r.container>0?<span>Fusti / IBC {mass(r.container,r.unit)}</span>:null}
      {r.packaged>0?<span>Confezionati {mass(r.packaged,r.unit)}</span>:null}
      {r.other>0?<span>Altre ubicazioni {mass(r.other,r.unit)}</span>:null}
      {r.free===0?'—':null}
     </div>},
     {key:'r',header:'Impegni e lavorazioni',render:r=><Unavailable row={r} unitCode={r.unit}/>}
    ]}/>
   </>:tab==='formats'?<>
    <p className="oe-meta">Pezzi interi calcolati dalla quantità netta rimasta in ciascun lotto, non dal numero prodotto in origine. Fusti e IBC pieni sono distinti dai contenitori vuoti.</p>
    <DataTable caption="Prodotti per formato" rowId={r=>r.key} rows={overview.formats} mobileCards emptyMessage="Nessun prodotto in fusti, IBC o confezioni." columns={[
     {key:'p',header:'Prodotto',render:r=><strong>{r.label}</strong>,sortValue:r=>r.label},
     {key:'fmt',header:'Formato',render:r=>readableFormat(r.formatId,r.formatLabel),sortValue:r=>r.formatId},
     {key:'t',header:'Totale fisico',align:'right',render:r=><>{r.unknownCounts?'—':pcs(r.wholeTotal)}<div className="oe-meta">{mass(r.total,r.unit)}</div></>,sortValue:r=>r.wholeTotal},
     {key:'f',header:'Interi liberi',align:'right',render:r=><><strong>{r.unknownCounts?'—':pcs(r.wholeFree)}</strong><div className="oe-meta">{mass(r.free,r.unit)} liberi</div></>,sortValue:r=>r.wholeFree},
     {key:'r',header:'Impegni e lavorazioni',render:r=><Unavailable row={r} unitCode={r.unit}/>}
    ]}/>
   </>:<>
    <p className="oe-meta">Disponibilità reale del packaging. I fusti e gli IBC vuoti e puliti sono distinti dai pieni e dai contenitori da recuperare. Gli acquisti in arrivo non sono ancora utilizzabili.</p>
    <DataTable caption="Giacenze materiali di confezionamento" rowId={r=>r.key} rows={overview.packaging} mobileCards emptyMessage="Nessun materiale di confezionamento presente." columns={[
     {key:'p',header:'Formato',render:r=><strong>{emptyFormatName(r.key,r.label)}</strong>,sortValue:r=>r.label},
     {key:'f',header:'Disponibili / vuoti puliti',align:'right',render:r=><strong>{pcs(r.free)}</strong>,sortValue:r=>r.free},
     {key:'t',header:'Altre quantità',render:r=>r.isContainer?<div className="oe-stack" style={{gap:2}}><span>Pieni {pcs(r.full)}</span><span>Sporchi / in pulizia {pcs(r.cleaning)}</span>{r.away>0?<span>Altrove / in rientro {pcs(r.away)}</span>:null}</div>:<Unavailable row={r} unitCode="unit"/>},
     {key:'i',header:'In arrivo',align:'right',render:r=>pcs(r.incoming),sortValue:r=>r.incoming}
    ]}/>
   </>}
  </div>
 </Card>;
}
