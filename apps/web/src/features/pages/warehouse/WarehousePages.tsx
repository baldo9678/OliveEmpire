import { readableLocation, stockTitle, wholeAvailable } from './stock-presentation';
import { visualStockKey, physicalVesselKey, physicalStockKey, vesselAmounts } from './stock-overview';
import { StockOverview } from './StockOverview';
import { EmptyOilVesselAction } from './EmptyOilVesselAction';
import { SecondaryDialog } from '../industry/IndustryPipeline';
import { StockArt } from './StockArt';
import { addSelection } from '../../../ui/operational-selection';
import { useRef, useState, type ReactNode } from 'react';
import { containerGroupKey, groupRows, CONTAINER_BATCH_LIMIT } from './container-groups';
import { AuditTimeline, CapacityMeter, ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { flowHref, flowId } from '../../../routes/operational-flow';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi, useSession, WORLD_ADVANCED } from '../../session';
import { useOperationalFilter } from '../../operational-preferences';
import { PackagingDialog, PackJobsCard } from './PackagingJob';
import { SupplierPaymentSummary, type SupplierPayment } from '../finance/SupplierCredit';

/**
 * M05-S01/S02 — Magazzino (OE-004), acquisto packaging (OE-068), scadenze e declassamento (OE-071), merce in transito
 * (OE-079), fusti e IBC (OE-080). Dati, costi e motivi di blocco dal server; nessuna scorta fittizia.
 */
const fmt = (n: number, d = 1) => formatDecimal(n.toFixed(d));
const qtyFmt = (n: number, d = 2) => n > 0 && n < 10 ** -d ? '<' + fmt(10 ** -d, d) : fmt(n, d);
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const seg = (path: string, i: number) => path.split('/').filter(Boolean)[i] ?? '';
const PRODUCT: Record<string, string> = { PACKAGING: 'Packaging', CONTAINER: 'Contenitore', OIL: 'Olio', TABLE_OLIVES: 'Olive trattate', FRESH_OLIVES: 'Olive fresche' };
const LOC: Record<string, string> = { site_warehouse: 'Magazzino', inox_tank: 'Inox', mensa_silo: 'Vasca', intake_queue: 'Coda', container: 'Fusto/IBC' };
const SKUS = ['PK01', 'PK02', 'PK03', 'PK04', 'PK05', 'PK06', 'PK07', 'PK08', 'PK09', 'PK10'];
const TIERS = ['locale', 'regionale', 'nazionale', 'diretto', 'internazionale'];
interface Space { capacity: number; occupied: number; reserved: number; free: number }
interface PkgCatalogRow { sku: string; label: string; baseEur: number | null; available: number | null; incoming: number }
interface Inv { containerCounts?: Array<{ formatId: string; status: string; count: number }>; packagingCatalog?: PkgCatalogRow[]; siteId: string; districtId: string; warehouse: Space; lots: Array<{ id: string; operationKey?: string | null; drumSiteKey?:string|null; drumEligible?:boolean; secondaryOptions?:Array<{product:string;steps:string[]}>; location: { id?: string; type: string; name: string }; harvestSeason?: number | null; method?: unknown; maturity?: unknown; calibre?: unknown; cls?: unknown; blend?: boolean; product: string; category: string; cultivar: string | null; unit: string; quantity: number; available: number; reserved: number; inProcess: number; bookValueEur: string; unitCost: number; q: number; producedAt: string; expiresAt: string | null; containerId: string | null; formatId: string | null; productName?:string|null; netPerUnit?:number|null; packUnits: number | null; grossKg: number | null }>;
  inTransit: Array<{ orderId: string; sku: string; units: number; valueEur: string; eta: string; reservedPlaces: number }>; notes: string[] }
const unitLabel = (u: string) => (u === 'l' ? 'L' : u === 'unit' ? 'pz' : u);
const state = (l: Inv['lots'][number]) => (l.inProcess > 0 ? <StatusLabel state="running" label="In lavorazione" /> : l.reserved > 0 ? <StatusLabel state="ready" label={`Riservato ${fmt(l.reserved, 0)}`} /> : <StatusLabel state="completed" label="Disponibile" />);

// A display group never replaces the underlying lot IDs or their reservations.
type StockLot = Inv['lots'][number];
function stockKey(l:StockLot):string {
  return visualStockKey(l);
}
function StockDetails({label,children,testId}:{label:ReactNode;children:ReactNode;testId?:string}) {
  const [open,setOpen]=useState(false);
  return <details data-testid={testId} onToggle={e=>setOpen(e.currentTarget.open)}><summary>{label}</summary>{open?children:null}</details>;
}
function availableFirst(rows:StockLot[]):StockLot {
  return rows.find(l=>l.available>0)??rows[0]!;
}

function useSites() { return useApi<{ sites: Array<{ id: string; districtId: string }> }>('/industry/sites'); }

// ------------------------------------------------------------------------------------------------ OE-004
export function WarehousePage() {
  const sites = useSites(); const { search, navigate } = useRouter();
  if (sites.error && !sites.data) return <ErrorState message={sites.error.message} onRetry={sites.reload} />;
  if (!sites.data) return <LoadingState label="Carico le sedi" />;
  const params = new URLSearchParams(search); const requested = params.get('site'); const requestedLot = flowId(params.get('lot'));
  const siteId = sites.data.sites.find(s => s.id === requested)?.id ?? sites.data.sites[0]?.id ?? '';
  return <WarehouseSite key={siteId} sites={sites.data.sites} siteId={siteId}
    requestedMissing={!!requested && !sites.data.sites.some(s => s.id === requested)} requestedLot={siteId === requested ? requestedLot : undefined}
    onSelectSite={(id) => { const params = new URLSearchParams(search); params.set('site', id); params.delete('lot'); navigate(`/magazzino?${params}`, { replace: true }); }} />;
}
function WarehouseSite({ sites, siteId, requestedMissing, requestedLot, onSelectSite }: { sites: Array<{ id: string; districtId: string }>; siteId: string; requestedMissing: boolean; requestedLot?: string; onSelectSite: (id: string) => void }) {
  const inv = useApi<Inv>(siteId ? `/warehouse/sites/${siteId}/inventory` : null);
  const [buy, setBuy] = useState(false); const [fill, setFill] = useState<null | { lotId: string; formatId: 'PK04' | 'PK08' }>(null); const [filter, setFilter] = useOperationalFilter('warehouse.product', ''); const [pack, setPack] = useState<string | null>(null); const [ver, setVer] = useState(0);
  const [crossOil,setCrossOil]=useState(false);
  const [mixBusy,setMixBusy]=useState<string|null>(null); const [mixMsg,setMixMsg]=useState<string|null>(null);
  const [secondary,setSecondary]=useState<{lotId:string;kg:number;options:Array<{product:string;steps:string[]}>}|null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [query,setQuery]=useState('');const [showPhysical,setShowPhysical]=useState(false);const [operation,setOperation]=useState('');
  const [compactBusy,setCompactBusy]=useState(false);const [compactMsg,setCompactMsg]=useState<string|null>(null);
  if (!sites.length) return (
    <div className="oe-stack"><div className="oe-page-head"><div><h1>Magazzino</h1><p className="oe-meta">Scorte dell’azienda: depositi agricoli e, dopo l’acquisto di una sede, magazzini industriali.</p></div></div>
      <CentralWarehousePanel version={ver} />
      <EmptyState title="Nessuna sede industriale" kind="no_data" message="Olio, semilavorati e confezionati stanno nel magazzino di una sede: acquista o affitta un complesso." cta={{ label: 'Stabilimenti', href: '/stabilimenti/immobili' }} /></div>);
  const d = inv.data?.siteId === siteId ? inv.data : null;
  const focusedLot = d?.lots.find(l => l.id === requestedLot && l.quantity > 0);
  const rows = (d?.lots ?? []).filter((l) => l.quantity > 0 && l.product !== 'CONTAINER' && (!filter || l.product === filter) && [stockTitle(l,d?.packagingCatalog?.find(x=>x.sku===(l.formatId??l.category))?.label),PRODUCT[l.product]??l.product,l.category,l.cultivar,l.productName,l.formatId,l.harvestSeason,l.location.name,l.id].join(' ').toLocaleLowerCase('it-IT').includes(query.trim().toLocaleLowerCase('it-IT')));
  const stockGroups=groupRows(rows.filter(l=>l.location.type!=='container'),physicalStockKey);
  const occupiedVessels=groupRows((d?.lots??[]).filter(l=>l.quantity>0&&physicalVesselKey(l)!==null),l=>physicalVesselKey(l)!);
  const drumPools=groupRows((d?.lots??[]).filter(l=>l.drumEligible&&l.available>0&&l.drumSiteKey),l=>l.drumSiteKey!);
  const drumFree=(l:StockLot)=>l.drumSiteKey? (drumPools.get(l.drumSiteKey)??[]).reduce((n,x)=>n+x.available,0):l.available;
  const aggregateGroups=[...groupRows(rows.filter(l=>l.product==='TABLE_OLIVES'&&l.location.type==='mensa_silo'&&!!l.drumSiteKey),l=>l.drumSiteKey!).entries()].map(([key,lots])=>({key,lots,head:availableFirst(lots),free:lots.reduce((n,x)=>n+x.available,0),vessels:new Set(lots.map(l=>l.location.id??l.location.name)).size,total:lots.reduce((n,x)=>n+x.quantity,0),value:lots.reduce((n,x)=>n+Number(x.bookValueEur),0)}));
  // Raggruppamento di sola consultazione: lotti e qualità rimangono distinti nelle rispettive cisterne.
  const oilGroups=[...groupRows(rows.filter(l=>l.product==='OIL' && l.location.type==='inox_tank'),l=>JSON.stringify([l.product,l.category,l.cultivar,l.harvestSeason,l.cls,l.unit,l.blend?l.id:null])).entries()].map(([key,lots])=>({key,lots,head:availableFirst(lots),free:lots.reduce((n,x)=>n+x.available,0),total:lots.reduce((n,x)=>n+x.quantity,0),reserved:lots.reduce((n,x)=>n+x.reserved,0),inProcess:lots.reduce((n,x)=>n+x.inProcess,0),vessels:new Set(lots.map(l=>l.location.id??l.location.name)).size}));
  const mergeOil = async (locationId:string) => { setMixBusy(locationId);setMixMsg(null);try {const result=await post<{changed:boolean;liters:number;sourceCount:number}>(`/industry/sites/${siteId}/tanks/${locationId}/homogenize`,{});setMixMsg(result.changed?`Accorpati ${result.sourceCount} lotti nella cisterna · ${qtyFmt(result.liters,2)} L`:'La cisterna ha già un solo lotto.');inv.reload();setVer(v=>v+1);}catch(e){setMixMsg(msgOf(e,'Accorpamento non riuscito'));}finally{setMixBusy(null);} };
  const maturityLabel=(l:StockLot)=>{const raw=typeof l.maturity==='object'&&l.maturity!==null?String((l.maturity as {table?:unknown}).table??''):String(l.maturity??'');return ({green:'verde',turning:'invaiata',black:'nera'} as Record<string,string>)[raw]??raw;};
  const processNames:Record<string,string>={DO:'Dolce',SV:'Sivigliana',GR:'Greca',SS:'Sale secco',CA:'Californiana'};
  const actionNames:Record<string,string>={schiacciate:'Schiaccia',denocciolate:'Denocciola',condite:'Condisci',marinate:'Marina',ripiene:'Riempi olive',affettate:'Affetta',pate:'Produci paté'};
  const summaryKinds=[['OIL','Olio','l','oil'],['TABLE_OLIVES','Olive trattate','kg','silo'],['FRESH_OLIVES','Olive fresche','kg','tree'],['PACKAGING','Imballaggi','unit','bucket']] as const;
  const eligibleGroups=aggregateGroups.filter(g=>!operation||operation==='pack'&&g.free>0||operation==='drum'&&g.head.drumEligible&&g.free>=150||g.head.secondaryOptions?.some(x=>x.product===operation)&&g.free>=1);

  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Magazzino</h1><p className="oe-meta">Inventario fisico per sede: disponibile, riservato, in lavorazione, in transito.</p></div>
        <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}><Link to="/magazzino/transito">Merce in transito</Link><Link to="/magazzino/contenitori">Fusti e IBC</Link></div></div>
      <div className="oe-row" style={{justifyContent:'space-between',flexWrap:'wrap'}}><h2>Dettaglio operativo per sede</h2><Button variant="secondary" loading={compactBusy} onClick={()=>{setCompactBusy(true);setCompactMsg(null);void post<{movedKg:number;freed:number;scrappedKg:number}>(`/warehouse/sites/${siteId}/consolidate`,{}).then(x=>{setCompactMsg(`${qtyFmt(x.movedKg)} kg accorpati · ${qtyFmt(x.scrappedKg)} kg di residui scartati · ${x.freed} vasche liberate`);inv.reload();setVer(v=>v+1);}).catch(e=>setCompactMsg(msgOf(e,'Accorpamento non riuscito'))).finally(()=>setCompactBusy(false));}}>Accorpa e svuota residui &lt; 1 kg</Button></div>
      {compactMsg?<Banner tone="info">{compactMsg}</Banner>:null}
      {requestedLot && d ? focusedLot ? <Card title="Lotto proveniente dalla filiera"><p>{PRODUCT[focusedLot.product] ?? focusedLot.product} · {focusedLot.category} · {focusedLot.id.slice(0,8)} · {qtyFmt(focusedLot.available,2)} {unitLabel(focusedLot.unit)} disponibili</p><div className="oe-row" style={{flexWrap:'wrap',gap:8}}>{['TABLE_OLIVES','OIL'].includes(focusedLot.product) && ['inox_tank','mensa_silo','container'].includes(focusedLot.location.type) && focusedLot.available > 0 ? <Button variant="secondary" onClick={e=>{trigger.current=e.currentTarget;setPack(focusedLot.id);}}>Confeziona questo lotto</Button>:null}{focusedLot.available>0 ? <Link to={flowHref('/mercato/p2p',siteId,focusedLot.id)}>Verifica vendita P2P</Link>:null}</div></Card> : <Banner tone="warning">Il lotto indicato non è più presente in questa sede. Nessun altro lotto è stato selezionato.</Banner> : null}
      {requestedMissing ? <Banner tone="warning">La sede indicata non è disponibile. Verifica la sede selezionata prima di operare.</Banner> : null}
      <nav aria-label="Operazioni nella sede selezionata" className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <Link to={`/stabilimenti/${siteId}/ricezione`}>Ricezione e molitura</Link><Link to={`/stabilimenti/${siteId}/silos`}>Maturazione</Link><Link to={`/stabilimenti/${siteId}/cisterne`}>Cisterne inox</Link>
      </nav>
      <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        <label className="oe-field">Sede<select value={siteId} onChange={(e) => onSelectSite(e.target.value)}>{sites.map((s) => <option key={s.id} value={s.id}>{s.districtId}</option>)}</select></label>
        <label className="oe-field">Merce<select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">Tutta</option>{Object.entries(PRODUCT).filter(([k]) => k !== 'CONTAINER').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="oe-field">Cerca merce<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cultivar, formato, lotto…"/></label><Button ref={trigger} onClick={() => setBuy(true)}>Acquista packaging</Button>
      </div>
      {inv.error && !d ? <ErrorState message={inv.error.message} onRetry={inv.reload} /> : !d ? <LoadingState label="Carico l’inventario" /> : <>
        <section aria-label="Disponibilità della sede" className="rv-stock">{summaryKinds.map(([id,label,unit,art])=>{
          const lots=d.lots.filter(l=>l.product===id&&l.unit===unit&&l.quantity>0);
          if(!lots.length)return null;
          const sum=(field:'quantity'|'available')=>qtyFmt(lots.reduce((a,l)=>a+Number(l[field]),0),unit==='unit'?0:2);
          return <button key={id} aria-pressed={filter===id} onClick={()=>{setFilter(filter===id?'':id);setQuery('');setOperation('')}}>
          <img alt="" src={'/oe-riviera/'+art+'.webp'}/><span>{label} · sede<strong>{sum('available')} {unitLabel(unit)} liberi</strong><small>Totale {sum('quantity')} {unitLabel(unit)}</small></span></button>
        })}</section>
        <section className="oe-grid oe-grid--kpi">
          <div className="oe-stack" style={{ gap: 4 }}><strong>Posti pallet</strong><CapacityMeter total={d.warehouse.capacity} occupied={d.warehouse.occupied} reservedAdditional={d.warehouse.reserved} unit="posti pallet" scope="Magazzino" /></div>
          <KPI label="Vasche e cisterne occupate" value={{ status: 'available', value: String(occupiedVessels.size) }} period="contenitori fisici della sede" />
          <KPI label="In transito" value={{ status: 'available', value: String(d.inTransit.length) }} period="non utilizzabili fino all’arrivo" />
        </section>
        {aggregateGroups.length>0?<Card title="Produzione da giacenze aggregate">
          <div className="oe-row" style={{flexWrap:'wrap',gap:12,alignItems:'end'}}><label className="oe-field">Operazione<select value={operation} onChange={e=>setOperation(e.target.value)}><option value="">Tutte</option>{Object.entries(actionNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}<option value="pack">Confeziona</option><option value="drum">Riempimento fusti</option></select></label></div>
          <div className="rv-production" style={{overflowX:'auto'}}><table className="oe-table" style={{width:'100%'}}><thead><tr><th>Prodotto / annata</th><th>Disponibile</th><th>Totale</th><th>Costo medio</th><th>Azioni</th></tr></thead><tbody>
          {eligibleGroups.map(g=><tr key={g.key}><td>{g.head.productName==='pate'?<img className="rv-thumb" src="/oe-riviera/pate.webp" alt=""/>:null}<strong>{g.head.cultivar} · {processNames[String(g.head.method)]??g.head.category} · {g.head.productName??''}</strong><div className="oe-meta">Annata {g.head.harvestSeason??'—'} · {({large:'grande',medium:'medio',small:'piccolo'} as Record<string,string>)[String(g.head.calibre)]??String(g.head.calibre??'')} {maturityLabel(g.head)} · {g.vessels} vasche</div></td><td><strong>{qtyFmt(g.free,2)} kg</strong></td><td>{qtyFmt(g.total,2)} kg</td><td>{fmt(g.total?g.value/g.total:0,3)} €/kg</td><td><div className="oe-row" style={{gap:6,flexWrap:'wrap'}}>
          {g.free>=1?g.head.secondaryOptions?.map(o=><Button key={o.product} variant="secondary" onClick={e=>{trigger.current=e.currentTarget;setSecondary({lotId:g.head.id,kg:g.free,options:[o]});}}>{actionNames[o.product]??o.product}</Button>):null}
          {g.free>0?<Button variant="secondary" onClick={e=>{trigger.current=e.currentTarget;setPack(g.head.id);}}>Confeziona</Button>:null}
          {g.head.drumEligible&&g.free+1e-8>=150?<Button variant="secondary" onClick={e=>{trigger.current=e.currentTarget;setFill({lotId:g.head.id,formatId:'PK04'});}}>Fusti · {Math.floor((g.free+1e-8)/150)}</Button>:null}
          </div></td></tr>)}</tbody></table></div>{!eligibleGroups.length?<p>Nessun prodotto disponibile per questa operazione.</p>:null}
          </Card>:null}
        {oilGroups.length>0?<Card title="Olio · giacenze aggregate">
          <p className="oe-meta">Riepilogo della sede: puoi imbottigliare più cisterne con un’unica autorizzazione. Accorpa i lotti dentro ciascuna cisterna per rappresentare l’olio già miscelato.</p>{mixMsg?<Banner tone="info">{mixMsg}</Banner>:null}
          <div className="rv-production" style={{overflowX:'auto'}}><table className="oe-table" style={{width:'100%'}}><thead><tr><th>Olio / annata</th><th>Disponibile</th><th>Totale</th><th>Cisterne</th><th>Operazioni</th></tr></thead><tbody>
          {oilGroups.map(g=><tr key={g.key}><td><strong>{g.head.blend?'Blend':g.head.cultivar??'Cultivar non indicata'} · {String(g.head.cls??g.head.category)}</strong><div className="oe-meta">Annata {g.head.harvestSeason??'—'}</div></td><td><strong>{qtyFmt(g.free,2)} L</strong></td><td>{qtyFmt(g.total,2)} L<div className="oe-meta">Riservati {qtyFmt(g.reserved,2)} · in lavorazione {qtyFmt(g.inProcess,2)} L</div></td><td>{g.vessels}</td><td><div className="oe-stack">{g.free>0&&!g.head.blend?<Button variant="secondary" onClick={e=>{trigger.current=e.currentTarget;setCrossOil(true);setPack(g.head.id);}}>Confeziona dal gruppo</Button>:null}<StockDetails label="Scegli cisterna"><div className="oe-stack">{[...groupRows(g.lots,l=>l.location.id??l.location.name).entries()].map(([id,ls])=>{const head=availableFirst(ls);const free=ls.reduce((n,x)=>n+x.available,0);return <div className="oe-row" style={{gap:8,flexWrap:'wrap'}} key={id}><span>{head.location.name} · {qtyFmt(free,2)} L disponibili · {ls.length} lotti</span>{ls.length>1&&head.location.id?<Button variant="secondary" loading={mixBusy===head.location.id} onClick={()=>void mergeOil(head.location.id!)}>Accorpa lotti</Button>:null}{free>0?<Button variant="secondary" onClick={e=>{trigger.current=e.currentTarget;setPack(head.id);}}>Confeziona</Button>:null}</div>;})}</div></StockDetails></div></td></tr>)}
          </tbody></table></div>
          <p className="oe-meta">I lavori delle diverse cisterne restano distinti. L’accorpamento riguarda soltanto olio già presente nella stessa cisterna e mantiene la genealogia; le scorte impegnate impediscono l’accorpamento.</p>
        </Card>:null}
        <Button variant="secondary" onClick={()=>setShowPhysical(x=>!x)}>{showPhysical?'Nascondi vasche e cisterne':`Mostra vasche e cisterne (${occupiedVessels.size})`}</Button>
        {rows.some(l=>l.location.type!=='container') ? <>{([true,false] as const).filter(isVessel=>!isVessel||showPhysical).map(isVessel=>{const entries=[...stockGroups.entries()].filter(([,g])=>(physicalVesselKey(g[0]!)!==null)===isVessel);return entries.length?<section className="oe-stack" key={String(isVessel)}><h3>{isVessel?`Vasche e cisterne — vista fisica (${entries.length})`:'Altre giacenze'}</h3><div className="oe-stock-grid" data-testid={isVessel?'physical-stock-grid':'other-stock-grid'}>{entries.map(([physicalKey,physicalRows])=>{
          const vessel=physicalVesselKey(physicalRows[0]!)!==null;
          const products=[...groupRows(physicalRows,stockKey).entries()];
          const renderProduct=([key,group]:[string,StockLot[]],nested=false)=>{
          const l=availableFirst(group);const catalogLabel=d.packagingCatalog?.find(x=>x.sku===(l.formatId??l.category))?.label;const title=stockTitle(l,catalogLabel);const whole=l.location.type==='site_warehouse'&&l.product!=='PACKAGING'&&l.formatId?wholeAvailable(group):null;const qty=group.reduce((n,x)=>n+x.quantity,0);const free=group.reduce((n,x)=>n+x.available,0);
          const reserved=group.reduce((n,x)=>n+x.reserved,0);const wip=group.reduce((n,x)=>n+x.inProcess,0);
          const value=group.reduce((n,x)=>n+Number(x.bookValueEur),0);
          const quality=qty?group.reduce((n,x)=>n+x.q*x.quantity,0)/qty:0;
          const expiry=group.flatMap(x=>x.expiresAt?[x.expiresAt]:[]).sort()[0]??null;
          const pools=[...groupRows(group.filter(x=>x.available>0),x=>x.operationKey??key).values()].map(g=>({head:availableFirst(g),free:g.reduce((n,x)=>n+x.available,0)})).sort((a,b)=>b.free-a.free);
          const actions=(pool:typeof pools[number])=><div className="oe-stack" key={pool.head.id}>
            {pools.length>1?<span>{qtyFmt(pool.free,2)} {unitLabel(l.unit)} compatibili</span>:null}
            {pool.head.secondaryOptions?.length?<Button onClick={e=>{trigger.current=e.currentTarget;setSecondary({lotId:pool.head.id,kg:pool.free,options:pool.head.secondaryOptions!});}}>Trasforma: {pool.head.secondaryOptions.map(x=>x.product).join(" / ")}</Button>:null}
            {pool.head.drumEligible&&drumFree(pool.head)+1e-8>=150?<Button variant="secondary" onClick={e=>{trigger.current=e.currentTarget;setFill({lotId:pool.head.id,formatId:'PK04'});}}>In fusto · {Math.floor((drumFree(pool.head)+1e-8)/150)} interi in sede</Button>:null}
            {['TABLE_OLIVES','OIL'].includes(l.product)&&['inox_tank','mensa_silo'].includes(l.location.type)?<Button onClick={e=>{trigger.current=e.currentTarget;setPack(pool.head.id);}}>Confeziona</Button>:null}
          </div>;
          return <div className={nested?"oe-stack":"oe-stock-card"} key={key}>
            {!nested?<StockArt product={l.product} format={l.product==='PACKAGING'?l.category:l.formatId} location={l.location.type}/>:null}
            <h3>{title}</h3>
            <span>{[l.cultivar,l.harvestSeason!=null?`Annata ${l.harvestSeason}`:null].filter(Boolean).join(' · ')}</span>
            <strong className="oe-stock-quantity">{whole!==null?`${fmt(whole,0)} confezioni intere · `:''}{qtyFmt(free,l.unit==='unit'?0:2)} {unitLabel(l.unit)} liberi</strong>
            <span>Totale {qtyFmt(qty,l.unit==='unit'?0:2)} · riservati {qtyFmt(reserved,l.unit==='unit'?0:2)} · in lavorazione {qtyFmt(wip,l.unit==='unit'?0:2)} {unitLabel(l.unit)}</span>
            {l.product!=='PACKAGING'?<span>Qualità media {fmt(quality,1)} · prima scadenza {utc(expiry)}</span>:null}
            {pools[0]?actions(pools[0]):null}
            {pools.length>1?<StockDetails label={`Altri ${pools.length-1} gruppi compatibili per lavorazione`}>{pools.slice(1).map(actions)}</StockDetails>:null}
            {l.product==='OIL'&&l.location.type==='inox_tank'&&group.some(x=>x.available>=1000)?<Button variant="secondary" onClick={e=>{trigger.current=e.currentTarget;setFill({lotId:group.find(x=>x.available>=1000)!.id,formatId:'PK08'});}}>In IBC</Button>:null}
            
            <StockDetails label={`${group.length} lotti · valore e dettaglio tecnico`}><p>Formato tecnico: {l.formatId??(l.product==='PACKAGING'?l.category:'—')} · Ubicazione: {l.location.name}</p><p>Costo storico <Money value={value.toFixed(2)}/> · costo medio {fmt(qty?value/qty:0,4)} €/{unitLabel(l.unit)}</p>
              <DataTable caption="Lotti originali (FIFO)" rows={group} rowId={x=>x.id} columns={[
                {key:'id',header:'Lotto',render:x=>x.id.slice(0,8)},
                {key:'free',header:'Liberi',render:x=>qtyFmt(x.available,2)},
                {key:'q',header:'Q',render:x=>fmt(x.q,1)},
                {key:'a',header:'Azioni',render:x=><span className="oe-row">{['TABLE_OLIVES','OIL'].includes(x.product)?<Link to={`/magazzino/lotti/${x.id}/scadenze`}>Dettagli</Link>:null}{x.available>0?<Link to={flowHref('/mercato/p2p',siteId,x.id)}>P2P</Link>:null}</span>}
              ]}/>
            </StockDetails>
          </div>;
          };
          if(!vessel)return renderProduct(products[0]!);
          const first=physicalRows[0]!;
          return <article className="oe-stock-card" key={physicalKey} data-testid="physical-vessel">
            <StockArt product={first.product} format={null} location={first.location.type}/>
            <h3>{first.location.name}</h3>

            {vesselAmounts(physicalRows).map(a=><div key={a.unit} className="oe-stack" style={{gap:3}}>
              <strong className="oe-stock-quantity">{qtyFmt(a.free,2)} {unitLabel(a.unit)} liberi</strong>
              <span>Totale {qtyFmt(a.total,2)} · riservati {qtyFmt(a.reserved,2)} · in lavorazione {qtyFmt(a.processing,2)} {unitLabel(a.unit)}</span>
              {a.unavailable>0?<span>Altri non disponibili {qtyFmt(a.unavailable,2)} {unitLabel(a.unit)}</span>:null}
            </div>)}
            {products.length===1?renderProduct(products[0]!,true):<StockDetails label={`Prodotti e lavorazioni (${products.length})`}>{products.map(p=>renderProduct(p,true))}</StockDetails>}
            {first.location.type==='inox_tank'&&first.location.id?<EmptyOilVesselAction id={first.location.id} name={first.location.name} onDone={()=>{inv.reload();setVer(v=>v+1);}}/>:null}
          </article>;
        })}</div></section>:null;})}<StockDetails label="Tabella tecnica dei lotti (FIFO)"><DataTable caption="Lotti (ordine FIFO, esclusi contenitori raggruppati sotto)" rows={rows.filter(l=>l.location.type!=='container')} rowId={(l) => l.id} searchValue={(l) => [PRODUCT[l.product] ?? l.product, l.category, l.cultivar, l.formatId, l.harvestSeason, LOC[l.location.type], l.location.name, l.id].join(" ")} columns={[
          { key: 'p', header: 'Merce', render: (l) => `${PRODUCT[l.product] ?? l.product} · ${l.category}${l.cultivar ? ` · ${l.cultivar}` : ''}${l.formatId && l.location.type === 'site_warehouse' ? ` · ${l.formatId} × ${l.packUnits ?? 0}${l.grossKg ? ` (${fmt(l.grossKg, 0)} kg lordi)` : ''}` : ''}` },
          { key: 'u', header: 'Ubicazione', render: (l) => LOC[l.location.type] ?? l.location.type },
          { key: 'q', header: 'Quantità', align: 'right', render: (l) => `${qtyFmt(l.quantity, l.unit === 'unit' ? 0 : 2)} ${unitLabel(l.unit)}` },
          { key: 'free', header: 'Disponibile', align: 'right', render: (l) => `${qtyFmt(l.available, l.unit === 'unit' ? 0 : 2)} ${unitLabel(l.unit)}` },
          { key: 's', header: 'Stato', render: state },
          { key: 'c', header: 'Costo storico', align: 'right', sortValue: (l) => Number(l.bookValueEur), render: (l) => <Money value={l.bookValueEur} /> },
          { key: 'a', header: 'Azioni', render: (l) => <span className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {['TABLE_OLIVES', 'OIL'].includes(l.product) ? <Link to={`/magazzino/lotti/${l.id}/scadenze`}>Scadenze</Link> : null}
            {l.available > 0 ? <Link to={flowHref('/mercato/p2p',siteId,l.id)}>Verifica vendita P2P</Link>:null}
            {l.product === 'OIL' && l.location.type === 'inox_tank' && l.available >= 1000 ? <Button variant="secondary" onClick={() => setFill({ lotId: l.id, formatId: 'PK08' })}>In IBC</Button> : null}
            {l.drumEligible && l.available>0 && drumFree(l)+1e-8 >= 150 ? <Button variant="secondary" onClick={() => setFill({ lotId: l.id, formatId: 'PK04' })}>In fusto</Button> : null}
            {['TABLE_OLIVES', 'OIL'].includes(l.product) && ['inox_tank', 'mensa_silo', 'container'].includes(l.location.type) && l.available > 0 ? <Button variant="secondary" onClick={() => setPack(l.id)}>Confeziona</Button> : null}
          </span> },
         ]} /></StockDetails></> : !rows.length ? <EmptyState title="Nessun lotto corrispondente" kind="no_data" message="Modifica i filtri oppure attendi nuove scorte." /> : null}
        {[...groupRows(rows.filter(l=>l.location.type==='container'),l=>JSON.stringify([l.product,l.category,l.cultivar,l.harvestSeason,l.method,l.maturity,l.calibre,l.cls,l.blend?l.id:null,l.unit,l.formatId,l.expiresAt,l.inProcess>0,l.reserved>0])).entries()].map(([key,group])=>{const first=group[0]!;return <details key={key} className="oe-stock-group"><summary><StockArt product={first.product} format={first.formatId} location="container"/>{group.length} lotti in contenitori · {PRODUCT[first.product]??first.product} {first.cultivar??''} {first.category} · {qtyFmt(group.reduce((n,l)=>n+l.quantity,0),2)} {unitLabel(first.unit)} · liberi {qtyFmt(group.reduce((n,l)=>n+l.available,0),2)}</summary><DataTable caption="Lotti nei contenitori (FIFO)" rows={group} rowId={l=>l.id} columns={[{key:'id',header:'Lotto',render:l=>l.id.slice(0,8)},{key:'q',header:'Disponibile',render:l=>qtyFmt(l.available,2)},{key:'v',header:'Costo storico',render:l=><Money value={l.bookValueEur}/>},{key:'a',header:'Azioni',render:l=><span className="oe-row"><Link to={`/magazzino/lotti/${l.id}/scadenze`}>Scadenze</Link>{l.available>0&&['TABLE_OLIVES','OIL'].includes(l.product)?<Button variant="secondary" onClick={()=>setPack(l.id)}>Confeziona</Button>:null}</span>}]} /></details>;})}
        {[...groupRows(d.lots.filter(l=>l.location.type==='container'&&l.product==='OIL'&&l.formatId==='PK08'&&l.quantity>0&&!!l.location.id),l=>l.location.id!).entries()].map(([id,lots])=><Card key={id} title={`IBC · ${lots[0]!.location.name}`}><p>{qtyFmt(lots.reduce((n,l)=>n+l.quantity,0),2)} L · {lots.length} lotti</p><EmptyOilVesselAction id={id} name={lots[0]!.location.name} label="Svuota IBC" onDone={()=>{inv.reload();setVer(v=>v+1);}}/></Card>)}
        {d.inTransit.length ? <DataTable caption="In arrivo" rows={d.inTransit} rowId={(t) => t.orderId} columns={[{ key: 's', header: 'Merce', render: (t) => `${t.sku} × ${t.units}` }, { key: 'e', header: 'Arrivo', render: (t) => utc(t.eta) }, { key: 'p', header: 'Posti riservati', align: 'right', render: (t) => String(t.reservedPlaces) }, { key: 'v', header: 'Valore', align: 'right', render: (t) => <Money value={t.valueEur} /> }]} /> : null}
        {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      </>}
      <CentralWarehousePanel version={ver} selectedSiteId={siteId} />
      {buy && siteId ? <PackagingPurchaseDialog siteId={siteId} onClose={() => setBuy(false)} onDone={() => { inv.reload(); setVer(v => v + 1); }} returnFocusRef={trigger} /> : null}
      {pack && siteId ? <PackagingDialog groupByDefault crossTankOil={crossOil} siteId={siteId} lotId={pack} onClose={() => {setCrossOil(false);setPack(null);}} onDone={() => { inv.reload(); setVer((v) => v + 1); }} returnFocusRef={trigger} /> : null}
      {siteId ? <PackJobsCard siteId={siteId} version={ver} /> : null}
      {siteId && d ? <SiteTransferCard siteId={siteId} sites={sites} lots={d.lots.filter((l) => l.location.type === 'site_warehouse' && !!l.formatId && (l.packUnits ?? 0) > 0 && l.available > 0)} onDone={() => { inv.reload(); setVer(v => v + 1); }} /> : null}
      {secondary&&siteId?<SecondaryDialog siteId={siteId} lotId={secondary.lotId} options={secondary.options} maxKg={secondary.kg} onClose={()=>setSecondary(null)} onDone={()=>{inv.reload();setVer(v=>v+1);}} returnFocusRef={trigger}/>:null}
      {fill && siteId ? <FillDialog siteId={siteId} lotId={fill.lotId} formatId={fill.formatId} onClose={() => setFill(null)} onDone={() => { inv.reload(); setVer(v => v + 1); }} returnFocusRef={trigger} /> : null}
    </div>
  );
}


// ------------------------------------------------------------------------------------------------ M13 P1 magazzino centralizzato
interface Central { sites: Array<{ siteId: string; districtId: string; lots: Inv['lots']; packagingCatalog?: PkgCatalogRow[]; containerCounts?: Inv['containerCounts']; inTransit?: Inv['inTransit'] }>; materials: Array<{ districtId: string; sku: string; quantityKg: number; reservedKg: number; availableKg: number; bookValueEur: number }>; materialOrders: Array<{ id: string; districtId: string; sku: string; qtyKg: string; deliverAt: string; status: string }> }
const MAT_NAME: Record<string, string> = { CO01: 'Concime organico CO01', CO02: 'Concime minerale CO02', CO03: 'Concime di fioritura CO03', CO04: 'Concime di accrescimento CO04', FT01: 'Fitofarmaco FT01', FT02: 'Fitofarmaco FT02', FT03: 'Fitofarmaco FT03' };
const GROUPS: Array<{ key: string; title: string; test: (l: Inv['lots'][number]) => boolean }> = [
  { key: 'fresh', title: 'Olive fresche', test: (l) => l.product === 'FRESH_OLIVES' },
  { key: 'bulk', title: 'Olio sfuso', test: (l) => l.product === 'OIL' && (!l.formatId || l.location.type === 'container') },
  { key: 'semi', title: 'Semilavorati (olive da mensa)', test: (l) => l.product === 'TABLE_OLIVES' && (!l.formatId || l.location.type === 'container') },
  { key: 'pack', title: 'Confezionati', test: (l) => !!l.formatId && l.location.type === 'site_warehouse' && l.product !== 'PACKAGING' && l.product !== 'CONTAINER' },
  { key: 'pkg', title: 'Packaging', test: (l) => l.product === 'PACKAGING' },
];
function CentralWarehousePanel({version,selectedSiteId}:{version:number;selectedSiteId?:string}) {
  const c = useApi<Central>('/warehouse/central',[version]);
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico il riepilogo giacenze" />;
  return <section className="oe-stack" aria-busy={c.loading}>
    {c.error?<Banner tone="warning">Aggiornamento delle giacenze non riuscito: vengono mostrati gli ultimi dati ricevuti. <Button variant="secondary" onClick={c.reload}>Riprova</Button></Banner>:null}
    <StockOverview sites={c.data.sites} selectedSiteId={selectedSiteId}/>
    <StockDetails testId="central-details" label={<strong>Magazzino centralizzato — dettaglio di tutte le sedi e depositi agricoli</strong>}><CentralStock data={c.data} onDone={c.reload}/></StockDetails>
  </section>;
}
function CentralStock({data,onDone}:{data:Central;onDone:()=>void}) {
  const lots = data.sites.flatMap((s) => s.lots.filter(l => l.quantity > 0 && l.product !== 'CONTAINER').map((l) => ({ ...l, siteDistrict: s.districtId, siteId: s.siteId, label: s.packagingCatalog?.find(x => x.sku === (l.formatId ?? l.category))?.label })));
  type Row = (typeof lots)[number];
  const vessels=groupRows(lots.filter(l=>physicalVesselKey(l)!==null),l=>JSON.stringify([l.siteId,physicalVesselKey(l)]));
  const seen = new Set<string>([...vessels.values()].flatMap(rows=>rows.map(l=>l.id))); const sections = GROUPS.map((g) => { const rows = lots.filter((l) => { if (seen.has(l.id)) return false; if (g.test(l)) { seen.add(l.id); return true; } return false; }); return { ...g, rows }; });
  const other = lots.filter((l) => !seen.has(l.id));
  const merge = (rows: Row[]) => { // raggruppamento visivo dei lotti compatibili (stessa merce, sede e categoria); i lotti restano tracciabili nel dettaglio
    const m = new Map<string, { key: string; first: Row; ids: string[]; details: Row[]; quantity: number; available: number; reserved: number; inProcess: number; value: number; q: number; qW: number; expires: string | null }>();
    for (const l of rows) { const k = JSON.stringify([l.siteId,l.location.type==='container'?[l.product,l.category,l.cultivar,l.harvestSeason,l.method,l.maturity,l.calibre,l.cls,l.blend?l.id:null,l.unit,l.formatId,l.expiresAt,l.inProcess>0,l.reserved>0]:stockKey(l)]); const e = m.get(k) ?? { key: k, first: l, ids: [], details: [], quantity: 0, available: 0, reserved: 0, inProcess: 0, value: 0, q: 0, qW: 0, expires: null };
      e.ids.push(l.id); e.details.push(l); e.quantity += l.quantity; e.available += l.available; e.reserved += l.reserved; e.inProcess += l.inProcess; e.value += Number(l.bookValueEur); e.q += l.q * l.quantity; e.qW += l.quantity; if (l.expiresAt && (!e.expires || l.expiresAt < e.expires)) e.expires = l.expiresAt; m.set(k, e); }
    return [...m.values()];
  };
  const empty = !lots.length && !data.materials.length && !data.sites.some(s => s.containerCounts?.some(x => x.count > 0) || s.inTransit?.length);
  return (
    <div className="oe-stack" data-testid="central-stock">
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Sedi" value={{ status: 'available', value: String(data.sites.length) }} period="magazzini industriali" />
        <KPI label="Vasche e cisterne occupate" value={{ status: 'available', value: String(vessels.size) }} period="tutte le sedi" />
        <KPI label="Materiali agricoli" value={{ status: 'available', value: String(data.materials.length) }} period="concimi e fitofarmaci nei depositi" />
      </section>
      {empty ? <EmptyState title="Magazzino vuoto" kind="no_data" message="Dopo il primo acquisto o raccolto le scorte compaiono qui." cta={{ label: 'Uliveti', href: '/uliveti' }} /> : null}
      {data.materials.length ? <DataTable caption="Concimi e fitofarmaci (depositi agricoli)" rows={data.materials} rowId={(m) => `${m.districtId}|${m.sku}`} columns={[
        { key: 'n', header: 'Materiale', render: (m) => MAT_NAME[m.sku] ?? m.sku }, { key: 'd', header: 'Distretto', render: (m) => m.districtId },
        { key: 'a', header: 'Disponibile · impegnato', align: 'right', render: (m) => `${fmt(m.availableKg, 0)} · ${fmt(m.reservedKg, 0)} kg` },
        { key: 'v', header: 'Valore', align: 'right', render: (m) => <Money value={m.bookValueEur.toFixed(2)} /> },
        { key: 'x', header: 'Azioni', render: () => <Link to="/uliveti">Acquista o usa in Uliveti</Link> }]} /> : null}
      {data.materialOrders.length ? <p className="oe-meta">In consegna: {data.materialOrders.map((o) => `${MAT_NAME[o.sku] ?? o.sku} ${fmt(Number(o.qtyKg), 0)} kg (${utc(o.deliverAt)})`).join(' · ')}</p> : null}
      <Card title="Fusti e IBC per sede"><DataTable caption="Disponibilità contenitori" rows={data.sites.flatMap(s => ['PK04','PK08'].map(f => ({ key: `${s.siteId}|${f}`, district: s.districtId, format: f, counts: s.containerCounts?.filter(x => x.formatId === f) ?? [], incoming: s.inTransit?.filter(x => x.sku === f).reduce((a,x) => a+x.units,0) ?? 0 })))} rowId={r => r.key} columns={[
        { key:'n', header:'Formato', render:r => `${r.format === 'PK04' ? 'Fusti' : 'IBC'} · ${r.district}` },
        { key:'a', header:'Vuoti nuovi / puliti', render:r => String(r.counts.filter(x => ['empty','clean'].includes(x.status)).reduce((a,x)=>a+x.count,0)) },
        { key:'f', header:'Pieni', render:r => String(r.counts.find(x=>x.status==='full')?.count ?? 0) },
        { key:'d', header:'Sporchi / in pulizia', render:r => String(r.counts.filter(x=>['dirty','cleaning'].includes(x.status)).reduce((a,x)=>a+x.count,0)) },
        { key:'i', header:'In arrivo (acquisti)', render:r => String(r.incoming) },
        { key:'x', header:'Azioni', render:()=> <Link to="/magazzino/contenitori">Gestisci</Link> },
      ]} /></Card>
      {vessels.size>0?<section className="oe-stack"><h3>Vasche e cisterne occupate</h3><div className="oe-stock-grid">{[...vessels.entries()].map(([key,rows])=>{const first=rows[0]!;return <article className="oe-stock-card" key={key} data-testid="central-physical-vessel"><StockArt product={first.product} format={null} location={first.location.type}/><h3>{first.location.name}</h3><span>{first.siteDistrict}</span>{vesselAmounts(rows).map(a=><div key={a.unit} className="oe-stack" style={{gap:3}}><strong className="oe-stock-quantity">{qtyFmt(a.free,2)} {unitLabel(a.unit)} liberi</strong><span>Totale {qtyFmt(a.total,2)} · riservati {qtyFmt(a.reserved,2)} · in lavorazione {qtyFmt(a.processing,2)} {unitLabel(a.unit)}</span>{a.unavailable>0?<span>Altri non disponibili {qtyFmt(a.unavailable,2)} {unitLabel(a.unit)}</span>:null}</div>)}{first.location.type==='inox_tank'&&first.location.id?<EmptyOilVesselAction id={first.location.id} name={first.location.name} onDone={onDone}/>:null}<Link to={flowHref('/magazzino',first.siteId)}>Gestisci nella sede</Link><StockDetails label="Dettaglio tecnico dei lotti">{rows.map(l=><div key={l.id} className="oe-meta">{l.id.slice(0,8)} · {PRODUCT[l.product]??l.product} · {l.category} · {qtyFmt(l.quantity,2)} {unitLabel(l.unit)}</div>)}</StockDetails></article>})}</div></section>:null}
      {[...sections, { key: 'other', title: 'Altro', rows: other }].filter((g) => g.rows.length).map((g) => (
        <section key={g.key} className="oe-stack"><h3>{g.title}</h3><div className="oe-stock-grid">{merge(g.rows).map(r=><article className="oe-stock-card" key={r.key}><StockArt product={r.first.product} format={r.first.product==='PACKAGING'?r.first.category:r.first.formatId} location={r.first.location.type}/><strong>{stockTitle(r.first,r.first.label)}</strong><span>{r.first.siteDistrict} · {readableLocation(r.first.location)} · {r.ids.length} lotti</span><strong className="oe-stock-quantity">{qtyFmt(r.available,2)} {unitLabel(r.first.unit)} liberi</strong><span>Totale {qtyFmt(r.quantity,2)} · riservati {qtyFmt(r.reserved,2)} · in lavorazione {qtyFmt(r.inProcess,2)}</span><span>Valore storico <Money value={r.value.toFixed(2)}/></span><Link to={flowHref('/magazzino',r.first.siteId,r.ids.length===1?r.ids[0]:undefined)}>{r.ids.length===1?'Apri lotto':'Apri sede'}</Link></article>)}</div><details><summary>Dettaglio tecnico · {g.title}</summary><DataTable caption={g.title} rows={merge(g.rows)} rowId={(r) => r.key} searchValue={(r) => [PRODUCT[r.first.product] ?? r.first.product, r.first.category, r.first.label, r.first.cultivar, r.first.harvestSeason, r.first.formatId, r.first.siteDistrict, ...r.ids].join(" ")} columns={[
          { key: 'n', header: 'Merce', render: (r) => `${PRODUCT[r.first.product] ?? r.first.product} · ${r.first.label ?? r.first.category}${r.first.cultivar ? ` · ${r.first.cultivar}` : ''}${r.first.harvestSeason ? ` · annata ${r.first.harvestSeason}` : ''}${r.first.formatId ? ` · ${r.first.formatId}` : ''} (${r.ids.length} lotti)` },
          { key: 's', header: 'Sede', render: (r) => `${r.first.siteDistrict} · ${LOC[r.first.location.type] ?? r.first.location.type}` },
          { key: 'q', header: 'Totale / libero', align: 'right', render: (r) => `${qtyFmt(r.quantity, r.first.unit === 'unit' ? 0 : 2)} / ${qtyFmt(r.available, r.first.unit === 'unit' ? 0 : 2)} ${unitLabel(r.first.unit)}` },
          { key: 'r', header: 'Riservato / in lavorazione', align: 'right', render: r => `${fmt(r.reserved,2)} / ${fmt(r.inProcess,2)} ${unitLabel(r.first.unit)}` },
          { key: 'ql', header: 'Qualità', align: 'right', render: (r) => (r.first.product === 'PACKAGING' || r.first.product === 'CONTAINER' ? '—' : r.qW > 0 ? fmt(r.q / r.qW, 1) : '—') },
          { key: 'e', header: 'Scadenza', render: (r) => (r.expires ? utc(r.expires) : '—') },
          { key: 'v', header: 'Valore storico / costo medio', align: 'right', sortValue: (r) => r.value, render: (r) => <><Money value={r.value.toFixed(2)} /><div className="oe-meta">{r.quantity > 0 ? `${fmt(r.value/r.quantity,4)} €/${unitLabel(r.first.unit)}` : '—'}</div></> },
          { key: 'detail', header: 'Lotti', render:r => <details><summary>{r.ids.length} lotti</summary>{r.details.map(l => <div key={l.id} className="oe-meta">{l.id.slice(0,8)} · {l.location.name} · {qtyFmt(l.quantity,2)} totali / {qtyFmt(l.available,2)} liberi {unitLabel(l.unit)} · Q {fmt(l.q,1)} · scadenza {utc(l.expiresAt)}{['TABLE_OLIVES','OIL'].includes(l.product) ? <> · <Link to={`/magazzino/lotti/${l.id}/scadenze`}>Dettagli</Link></> : null}</div>)}</details> },
          { key: 'a', header: 'Azioni', render: (r) => <span className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {r.ids.length === 1 && ['TABLE_OLIVES', 'OIL'].includes(r.first.product) ? <Link to={`/magazzino/lotti/${r.ids[0]}/scadenze`}>Scadenze</Link> : null}
            {r.first.product === 'FRESH_OLIVES' || (r.first.product === 'OIL' && !r.first.formatId) ? <Link to={r.first.product === 'FRESH_OLIVES' ? `/stabilimenti/${r.first.siteId}/ricezione` : `/stabilimenti/${r.first.siteId}/cisterne`}>Lavora nella sede</Link> : null}
            {r.ids.length===1 ? <Link to={flowHref('/magazzino',r.first.siteId,r.ids[0])}>Apri lotto nella sede</Link> : <Link to={flowHref('/magazzino',r.first.siteId)}>Apri sede</Link>}{r.first.formatId && r.first.location.type === 'site_warehouse' ? <Link to={flowHref('/commerciale',r.first.siteId)}>Commerciale</Link> : null}
            <Link to="/magazzino/transito">Transito</Link></span> },
        ]} /></details></section>))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-068
interface PkgPv { label: string; container: boolean; quote: { units: number; unitBaseEur: number; tierFactor: number; discount: number; unitEur: string; totalEur: string; deliveryRealH: number } | null; places: number; warehouse: Space | null; blocked: Array<{ reason: string; message: string }>; notes: string[]; payment: SupplierPayment | null }
export function PackagingPurchaseDialog({ siteId, onClose, onDone, returnFocusRef }: { siteId: string; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const catalog = useApi<Inv>(`/warehouse/sites/${siteId}/inventory`);
  const [sku, setSku] = useState('PK06'); const [units, setUnits] = useState('1200'); const [tier, setTier] = useState('regionale'); const [pv, setPv] = useState<PkgPv | null>(null); const [err, setErr] = useState<string | null>(null);
  const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(`pkg-${crypto.randomUUID()}`);
  const [useCredit, setUseCredit] = useState(true);
  const selected = catalog.data?.packagingCatalog?.find(x => x.sku === sku);
  const body = { sku, units: Number(units), supplierTier: tier, useSupplierCredit: useCredit };
  async function preview(over?: Partial<typeof body>) { setErr(null); try { setPv(await post<PkgPv>(`/warehouse/sites/${siteId}/packaging/preview`, { ...body, ...over })); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function go() { setBusy(true); try { await post(`/warehouse/sites/${siteId}/packaging`, { ...body, expectedTotalEur: pv?.quote?.totalEur, ...(pv?.payment ? { expectedCreditEur: pv.payment.creditEur } : {}) }, { 'Idempotency-Key': k.current }); await refresh(); setMsg('Ordine registrato: merce in transito, liquidità, credito fornitori e posti prenotati.'); catalog.reload(); onDone(); } catch (e) { setMsg(msgOf(e, 'Ordine non riuscito')); } finally { setBusy(false); } }
  const reset = () => { setPv(null); k.current = `pkg-${crypto.randomUUID()}`; };
  return (
    <ConfirmDialog open title="Acquisto packaging" object="Preventivo per SKU, quantità, sconto e spazio" confirmLabel="Acquista" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={!pv ? 'Calcola il preventivo' : pv.blocked.length ? pv.blocked.map((b) => b.message).join('; ') : undefined}
      summary={<div className="oe-stack">
        <label className="oe-field">Materiale<select value={sku} onChange={(e) => { setSku(e.target.value); reset(); }}>{SKUS.map((s) => <option key={s} value={s}>{stockTitle({product:'PACKAGING',category:s,formatId:null,location:{type:'site_warehouse',name:''},available:0},catalog.data?.packagingCatalog?.find(x => x.sku === s)?.label)}</option>)}</select></label>
        {selected ? <p className="oe-meta">{selected.baseEur !== null ? `Prezzo base: ${formatDecimal(String(selected.baseEur))} €/pz · ` : ''}{selected.available !== null ? `Disponibili: ${fmt(selected.available, 0)} pz · ` : 'Giacenza fusti/IBC: vedi Contenitori · '}In arrivo: {fmt(selected.incoming, 0)} pz</p> : null}
        <label className="oe-field">Unità<input type="number" min={1} step={1} value={units} onChange={(e) => { setUnits(e.target.value); reset(); }} /></label>
        <label className="oe-field">Fornitore<select value={tier} onChange={(e) => { setTier(e.target.value); reset(); }}>{TIERS.map((t) => <option key={t}>{t}</option>)}</select></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola preventivo</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.map((b) => b.message).join(' · ')}</Banner> : null}
        {pv?.quote ? <QuoteSummary state="ready" lines={[{ label: `${pv.label} × ${pv.quote.units}`, quantity: `${formatDecimal(String(pv.quote.unitBaseEur))} € base × ${formatDecimal(String(pv.quote.tierFactor))}`, unit: '' },
          { label: 'Sconto quantità (per SKU, su questo ordine)', quantity: fmt(pv.quote.discount * 100, 2), unit: '%' }, { label: 'Prezzo unitario', quantity: formatDecimal(pv.quote.unitEur), unit: '€' }, { label: 'Totale', amount: pv.quote.totalEur },
          { label: 'Posti pallet riservati', quantity: String(pv.places), unit: pv.container ? '(fusti e IBC all’esterno)' : '' }, { label: 'Consegna', quantity: fmt(pv.quote.deliveryRealH, 2), unit: 'h reali' }]} warnings={pv.notes} /> : null}
        {pv?.quote ? <SupplierPaymentSummary payment={pv.payment} useCredit={useCredit} onUseCredit={(v) => { setUseCredit(v); k.current = `pkg-${crypto.randomUUID()}`; void preview({ useSupplierCredit: v }); }} /> : null}
        {pv?.warehouse ? <CapacityMeter total={pv.warehouse.capacity} occupied={pv.warehouse.occupied} reservedAdditional={pv.warehouse.reserved} unit="posti pallet" scope="Magazzino" /> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ riempimento fusto/IBC
interface FillPv { count: number; maxCount: number; quantity: number; freeQuantity: number; remainingQuantity: number; containerCapacity: number; blocked: string[]; cost: { contentEur: string; containerEur: string; transferEur: string; totalEur: string }; rules: string[] }
function FillDialog({ siteId, lotId, formatId, onClose, onDone, returnFocusRef }: { siteId: string; lotId: string; formatId: 'PK04' | 'PK08'; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [pv, setPv] = useState<FillPv | null>(null); const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(`fill-${crypto.randomUUID()}`);
  const [count, setCount] = useState('1'); const [done, setDone] = useState(false);
  const [group,setGroup]=useState(formatId==='PK04');const [groupPv,setGroupPv]=useState<{quote:{count:number;quantity:number;totalEur:string;transferEur:string;token:string;rows:Array<{lotId:string;count:number;sources?:Array<{lotId:string;quantity:string;locationId:string;locationName:string}>}>}}|null>(null);
  const unit = formatId === 'PK08' ? 'L' : 'kg';
  async function preview(maximum = false) {
    setBusy(true); setMsg(null); setPv(null);setGroupPv(null);
    try {
      if(group){const result=await post<NonNullable<typeof groupPv>>(`/warehouse/sites/${siteId}/fill/group/preview`,{sourceLotId:lotId,formatId,...(maximum?{}:{count:Number(count)})});
        if(result.quote.count===0){setMsg('Nessun contenitore intero riempibile nel gruppo.');return;}setCount(String(result.quote.count));setGroupPv(result);k.current=`fill-${crypto.randomUUID()}`;return;}
      let p = await post<FillPv>(`/warehouse/sites/${siteId}/fill/preview`, { sourceLotId: lotId, formatId, count: maximum ? 1 : Number(count) });
      if (maximum && p.maxCount > 0) { setCount(String(p.maxCount)); if (p.maxCount !== 1) p = await post<FillPv>(`/warehouse/sites/${siteId}/fill/preview`, { sourceLotId: lotId, formatId, count: p.maxCount }); }
      setPv(p);
    } catch (e) { setMsg(msgOf(e, 'Anteprima non disponibile')); } finally { setBusy(false); }
  }
  async function go() {
    if (done || (group ? !groupPv : !pv || pv.blocked.length)) return;
    setBusy(true);
    try { if(group&&groupPv){await post(`/warehouse/sites/${siteId}/fill/group`,{sourceLotId:lotId,formatId,count:groupPv.quote.count,expectedToken:groupPv.quote.token},{'Idempotency-Key':k.current});setDone(true);setMsg(`${groupPv.quote.count} contenitori riempiti · ${fmt(groupPv.quote.quantity,2)} ${unit}.`);onDone();await refresh();return;}if(!pv)return;await post(`/warehouse/sites/${siteId}/fill`, { sourceLotId: lotId, formatId, count: pv.count }, { 'Idempotency-Key': k.current }); setDone(true); setMsg(`${pv.count} contenitori riempiti · ${fmt(pv.quantity,2)} ${unit}.`); onDone(); await refresh(); }
    catch (e) { setMsg(msgOf(e, 'Travaso non riuscito')); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog open title={formatId === 'PK08' ? 'Travaso cumulativo in IBC' : 'Travaso cumulativo in fusti'} object="Contenitori interi, ordine d’acquisto (FIFO)" confirmLabel="Travasa" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={done ? 'Travaso eseguito' : group ? (!groupPv?'Calcola il costo cumulativo':undefined) : !pv ? 'Calcola il costo' : pv.blocked.length ? pv.blocked.join('; ') : undefined}
      summary={<div className="oe-stack">
        <label className="oe-field"><span><input type="checkbox" checked={group} disabled={busy||done||formatId==='PK04'} onChange={e=>{setGroup(e.target.checked);setPv(null);setGroupPv(null);k.current=`fill-${crypto.randomUUID()}`;}}/> {formatId==='PK04'?'Usa automaticamente i residui compatibili di tutte le vasche della sede':'Usa i lotti compatibili della stessa cisterna (un lotto per IBC)'}</span></label>
        <label className="oe-field">Numero di contenitori<input type="number" min={1} max={CONTAINER_BATCH_LIMIT} step={1} disabled={busy || done} value={count} onChange={e => { setCount(e.target.value); setPv(null);setGroupPv(null); k.current = `fill-${crypto.randomUUID()}`; }} /></label>
        <div className="oe-row"><Button variant="secondary" {...(busy || done || !Number.isInteger(Number(count)) || Number(count)<1 || Number(count)>CONTAINER_BATCH_LIMIT ? { disabledReason: "Operazione non disponibile" } : {})} onClick={() => void preview()}>Calcola costo</Button><Button variant="secondary" {...(busy || done ? { disabledReason: "Operazione non disponibile" } : {})} onClick={() => void preview(true)}>Riempi il massimo</Button></div>
        {groupPv&&formatId==='PK04'?<div className="oe-stack"><strong>Quantità prelevate dalle vasche</strong>{[...groupRows(groupPv.quote.rows.flatMap(r=>r.sources??[]),x=>x.locationId).entries()].map(([id,sources])=><span key={id}>{sources[0]!.locationName}: {qtyFmt(sources.reduce((n,x)=>n+Number(x.quantity),0),2)} kg</span>)}</div>:null}
        {groupPv?<QuoteSummary state="ready" lines={[{label:'Contenitori',quantity:String(groupPv.quote.count),unit:formatId==='PK04'?'interi':`da ${groupPv.quote.rows.length} lotti`},{label:'Quantità',quantity:fmt(groupPv.quote.quantity,2),unit},{label:'Travaso diretto (cassa)',amount:groupPv.quote.transferEur},{label:'Costo storico complessivo',amount:groupPv.quote.totalEur}]} warnings={[formatId==='PK04'?'Fusti interi anche da più vasche compatibili della sede; scadenza più vicina e costo storico conservati.':'Un solo lotto sorgente per IBC.']} />:null}
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.join(' · ')}</Banner> : null}
        {pv ? <><p className="oe-meta">Capacità: {pv.containerCapacity} {unit} · massimo {pv.maxCount} contenitori per operazione · disponibile prima del travaso {fmt(pv.freeQuantity,2)} {unit}.</p><QuoteSummary state={pv.blocked.length ? 'unavailable' : 'ready'} lines={[{ label: `Contenuto (${fmt(pv.quantity,2)} ${unit})`, amount: pv.cost.contentEur }, { label: 'Quote d’uso contenitori', amount: pv.cost.containerEur }, { label: 'Travaso diretto (cassa)', amount: pv.cost.transferEur }, { label: 'Costo storico del contenuto trasferito', amount: pv.cost.totalEur }, { label: 'Rimanenza libera prevista nel lotto', quantity: fmt(pv.remainingQuantity,3), unit }]} warnings={pv.rules} /></> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-071
interface Exp { technicalResidual?: { threshold: number; writeOffEur: string } | null; id: string; product: string; category: string; cultivar: string | null; quantity: number; unit: string; bookValueEur: string; status: string; ageMonths: number; expiresAt: string | null; kind: string; q: number; qSnapshot: number | null; class: string | null;
  expiry: { state: string; discount: number; discountFromMonth?: number; expiryMonth?: number }; scrap: { allowed: boolean; reason?: string; writeOffEur?: string }; notes: string[] }
export function LotExpiryPage() {
  const { path } = useRouter(); const lotId = seg(path, 2);
  const e = useApi<Exp>(lotId ? `/warehouse/lots/${lotId}/expiry` : null); const { refresh } = useSession(); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  if (e.error && !e.data) return e.error.status === 404 ? <EmptyState title="Lotto non disponibile" kind="no_data" cta={{ label: 'Torna al magazzino', href: '/magazzino' }} /> : <ErrorState message={e.error.message} onRetry={e.reload} />;
  if (!e.data) return <LoadingState label="Carico scadenze" />;
  const d = e.data;
  async function scrap() { if (!window.confirm(`Scartare ${qtyFmt(d.quantity)} ${unitLabel(d.unit)} al costo storico? L’operazione è definitiva; eventuali lotti compatibili altrove non vengono uniti.`)) return; setBusy(true); try { await post(`/warehouse/lots/${d.id}/scrap`, d.technicalResidual ? { technicalOnly: true, expectedQuantity: d.quantity } : { expectedQuantity: d.quantity }); await refresh(); setMsg('Lotto scartato: valore a costo.'); e.reload(); } catch (x) { setMsg(msgOf(x, 'Scarto non riuscito')); } finally { setBusy(false); } }
  const st = d.expiry.state === 'expired' ? <StatusLabel state="locked" label="Scaduto" reason="Vendita e uso bloccati" /> : d.expiry.state === 'discount' ? <StatusLabel state="ready" label={`Sconto ${fmt(d.expiry.discount * 100, 0)}%`} /> : <StatusLabel state="completed" label="Entro i termini" />;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Scadenze e declassamento</h1><p className="oe-meta">{PRODUCT[d.product] ?? d.product} · {d.category}{d.cultivar ? ` · ${d.cultivar}` : ''} · {qtyFmt(d.quantity, 2)} {unitLabel(d.unit)}</p></div><Link to="/magazzino">Torna al magazzino</Link></div>
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Età" value={{ status: 'available', value: `${fmt(d.ageMonths, 1)} mesi` }} period={d.expiry.discountFromMonth !== undefined ? `sconto dal mese ${d.expiry.discountFromMonth}, scadenza al ${d.expiry.expiryMonth}` : undefined} />
        <KPI label="Q attuale" value={{ status: 'available', value: fmt(d.q, 1) }} period={d.qSnapshot !== null ? `all’origine ${fmt(d.qSnapshot, 1)}` : undefined} />
        <KPI label="Classe" value={d.class ? { status: 'available', value: d.class } : { status: 'unavailable', reason: d.kind === 'table' ? 'Olive: nessuna classe' : 'Non disponibile' }} />
        <KPI label="Costo storico" value={{ status: 'available', value: <Money value={d.bookValueEur} /> }} />
      </section>
      <Card title="Stato">{st}<p className="oe-meta">Scadenza: {utc(d.expiresAt)}</p>{d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}</Card>
      {d.kind === 'oil' ? <p className="oe-meta">Per scartare olio sfuso usa Svuota cisterna nella vista fisica del magazzino. <Link to="/magazzino">Vai al magazzino</Link></p> : d.technicalResidual || d.scrap.allowed ? <Button variant="secondary" loading={busy} onClick={() => void scrap()}>{d.technicalResidual ? `Elimina residuo tecnico (${qtyFmt(d.quantity)} ${unitLabel(d.unit)})` : 'Scarta lotto'} ({formatDecimal(d.technicalResidual?.writeOffEur ?? d.scrap.writeOffEur ?? '0')} € a costo)</Button> : <LockedAction label="Scarto" kind="unlock" reason={d.scrap.reason ?? ''} />}
      {msg ? <Banner tone="info">{msg}</Banner> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-079
export function TransitPage() {
  const t = useApi<{ inbound: Array<{ id: string; kind: string; origin: string; destination: { districtId: string }; goods: string; valueEur: string; eta: string; reservedPlaces: number }>; outbound: Array<{ id: string; kind: string; destination: { districtId: string }; goods: string; valueEur: string; departedAt: string; eta: string }>; blocked: Array<{ message: string }>; notes: string[] }>('/warehouse/transit');
  if (t.error && !t.data) return <ErrorState message={t.error.message} onRetry={t.reload} />;
  if (!t.data) return <LoadingState label="Carico i transiti" />;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Spedizioni e merce in transito</h1></div><Link to="/magazzino">Torna al magazzino</Link></div>
      {t.data.inbound.length ? <DataTable caption="In arrivo" rows={t.data.inbound} rowId={(r) => r.id} columns={[
        { key: 'k', header: 'Tipo', render: (r) => r.kind }, { key: 'o', header: 'Origine', render: (r) => r.origin }, { key: 'd', header: 'Destinazione', render: (r) => r.destination.districtId },
        { key: 'g', header: 'Merce', render: (r) => r.goods }, { key: 'e', header: 'Arrivo', render: (r) => utc(r.eta) }, { key: 'p', header: 'Posti riservati', align: 'right', render: (r) => String(r.reservedPlaces) }, { key: 'v', header: 'Valore', align: 'right', render: (r) => <Money value={r.valueEur} /> },
      ]} /> : <EmptyState title="Nessuna merce in arrivo" kind="no_data" message="Gli acquisti in arrivo compaiono qui fino alla consegna." />}
      {t.data.outbound?.length ? <DataTable caption="In uscita" rows={t.data.outbound} rowId={r=>r.id} columns={[
        { key:'k', header:'Tipo', render:r=>r.kind }, {key:'d',header:'Destinazione',render:r=>r.destination.districtId}, {key:'g',header:'Merce',render:r=>r.goods}, {key:'p',header:'Partenza',render:r=>utc(r.departedAt)}, {key:'a',header:'Arrivo',render:r=>utc(r.eta)}, {key:'v',header:'Valore',render:r=><Money value={r.valueEur}/>},
      ]}/> : <EmptyState title="Nessuna merce in uscita" kind="no_data" />}
      {t.data.blocked.map((b) => <LockedAction key={b.message} label="Spedizioni in uscita" kind="unlock" reason={b.message} />)}
      {t.data.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-080
interface Ctr { id: string; serial: string; siteId: string; districtId: string; formatId: string; status: string; statusLabel: string; ownership: string; purchaseEur: string; residualEur: string; pendingCleaningEur: string; uses: number; cycle: number; reusable: boolean; cleaningEur: number | null;
  content: { product: string; cultivar?: string | null; category?: string | null; harvestSeason?: number | null; quantity: number; unit: string | null; valueEur: string; expiresAt?: string | null; reserved?: number; method?: unknown; maturity?: unknown; calibre?: unknown; cls?: unknown; blend?: boolean; wip?: boolean } | null; history: Array<{ at: string; kind: string }> }
interface Ret { id: string; containerId: string; counterparty: string; freightPayer: string; dueAt: string; slotAt: string; status: string; blockedReason: string | null; processedAt: string | null }
const CSTATE: Record<string, 'running' | 'completed' | 'ready' | 'locked' | 'unavailable'> = { full: 'running', empty: 'completed', clean: 'completed', dirty: 'locked', cleaning: 'running', at_counterparty: 'ready', ceded: 'unavailable', retired: 'unavailable', in_transit: 'running', returning: 'running' };
export function ContainersPage() {
  const c = useApi<{ containers: Ctr[]; returns: { weekday: string; utcHour: number | null; nextSlotAt: string | null; obligations: Ret[]; blocked: { message: string }; pending: string | null }; reuse: { referenceUses: number; cleaningEur: Record<string, number>; pending: string | null }; notes: string[] }>('/warehouse/containers');
  const [sel, setSel] = useState<string | null>(null); const [clean, setClean] = useState<Ctr | null>(null); const [batchClean, setBatchClean] = useState<Ctr[] | null>(null); const [formatFilter,setFormatFilter] = useOperationalFilter('containers.format',''); const [statusFilter,setStatusFilter] = useOperationalFilter('containers.status','');
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico i contenitori" />;
  const d = c.data; const s = d.containers.find((x) => x.id === sel);
  const KIND: Record<string, string> = { purchased: 'Acquistato', filled: 'Riempito', emptied: 'Svuotato (sporco)', ceded: 'Ceduto', dispatched: 'Presso la controparte', returned: 'Rientrato (sporco)', cleaning: 'Pulizia autorizzata', cleaned: 'Pulito, disponibile', retired: 'Dismesso', return_blocked: 'Reso bloccato (P0-09)' };
  const n = (st: string) => d.containers.filter((x) => x.status === st).length;
  const name = (x: Ctr) => `${x.formatId === 'PK08' ? 'IBC' : 'Fusto'} n. ${x.serial}`;
  const grouped = groupRows(d.containers.filter(x => (!formatFilter || x.formatId === formatFilter) && (!statusFilter || x.status === statusFilter)), x => containerGroupKey({ ...x, ...(x.content ?? {}) }));
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Fusti e IBC</h1><p className="oe-meta">Pieni {n('full')} · vuoti nuovi {n('empty')} · sporchi {n('dirty')} · in pulizia {n('cleaning')} · disponibili per il riutilizzo {n('clean')} · presso controparti {n('at_counterparty')}</p></div><Link to="/magazzino">Torna al magazzino</Link></div>
      <div className="oe-row"><label className="oe-field">Formato<select value={formatFilter} onChange={e=>setFormatFilter(e.target.value)}><option value="">Tutti</option><option value="PK04">Fusti</option><option value="PK08">IBC</option></select></label><label className="oe-field">Stato<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="">Tutti</option>{[...new Set(d.containers.map(x=>x.status))].map(st=><option key={st} value={st}>{d.containers.find(x=>x.status===st)?.statusLabel ?? st}</option>)}</select></label></div>
      {d.containers.length ? <div className="oe-stack">{[...grouped].map(([key, rows]) => { const x = rows[0]!; const content = x.content; const qty = rows.reduce((a,r)=>a+(r.content?.quantity ?? 0),0); return <details key={key} className="oe-stock-group"><summary><StockArt product="CONTAINER" format={x.formatId}/><strong>{rows.length} {x.formatId === 'PK08' ? 'IBC' : 'fusti'} · {x.districtId} · {x.statusLabel}</strong>{content ? ` · ${PRODUCT[content.product] ?? content.product} ${content.cultivar ?? ''} ${content.category ?? ''}${content.harvestSeason ? ` · annata ${content.harvestSeason}` : ''} · ${qtyFmt(qty,2)} ${unitLabel(content.unit ?? '')}` : ''}</summary><p className="oe-meta">Valore residuo dei contenitori: <Money value={rows.reduce((n,r)=>n+Number(r.residualEur),0).toFixed(2)}/> · contenuto: <Money value={rows.reduce((n,r)=>n+Number(r.content?.valueEur ?? 0),0).toFixed(2)}/>{content?.expiresAt ? ` · scadenza ${utc(content.expiresAt)}` : ''}{content?.reserved ? ' · contenuto con riserve' : ''}</p>{x.status === 'dirty' && rows.every(r=>r.cleaningEur !== null) ? <Button variant="secondary" onClick={()=>setBatchClean(rows)}>Pulisci gruppo</Button> : null}<DataTable caption="Dettaglio contenitori" rows={rows} rowId={(x) => x.id} searchValue={(x) => [name(x), x.districtId, x.statusLabel, x.ownership, x.content?.cultivar, x.content?.category, x.content?.harvestSeason].join(" ")} columns={[
        { key: 'n', header: 'Contenitore', render: (x) => <Button variant="secondary" onClick={() => setSel(x.id)}>{name(x)}</Button> },
        { key: 'd', header: 'Sede', render: (x) => x.districtId }, { key: 's', header: 'Stato', render: (x) => <StatusLabel state={CSTATE[x.status] ?? 'ready'} label={x.statusLabel} /> },
        { key: 'c', header: 'Contenuto', render: (x) => (x.content ? `${PRODUCT[x.content.product] ?? x.content.product} ${qtyFmt(x.content.quantity, 2)} ${unitLabel(x.content.unit ?? '')}`.trim() : '—') },
        { key: 'p', header: 'Proprietà', render: (x) => x.ownership }, { key: 'u', header: 'Usi · ciclo', align: 'right', render: (x) => `${x.uses} · ${x.cycle}` },
        { key: 'v', header: 'Acquisto · residuo', align: 'right', render: (x) => <span><Money value={x.purchaseEur} /> · <Money value={x.residualEur} /></span> },
        { key: 'a', header: 'Azioni', render: (x) => (x.status === 'dirty' ? <Button ref={trigger} variant="secondary" onClick={() => setClean(x)}>Pulisci ({formatDecimal(String(x.cleaningEur ?? 0))} €)</Button> : x.status === 'cleaning' ? <span className="oe-meta">In elaborazione</span> : '—') },
      ]} /></details>; })}{!grouped.size ? <p className="oe-meta">Nessun contenitore con questi filtri.</p> : null}</div> : <EmptyState title="Nessun contenitore" kind="no_data" message="Fusti (PK04) e IBC (PK08) si acquistano dal magazzino; sono contenitori interi, senza sconto." cta={{ label: 'Magazzino', href: '/magazzino' }} />}
      {s ? <Card title={`Storia ${name(s)}`}><AuditTimeline events={s.history.map((h, k) => ({ id: String(k), at: h.at, description: KIND[h.kind] ?? h.kind }))} /></Card> : null}
      <Card title="Reso automatico dei vuoti">
        {d.returns.utcHour === null ? <LockedAction label="Reso automatico" kind="parameter" reason={d.returns.pending ?? ''} /> : <p>Ogni giovedì alle {String(d.returns.utcHour).padStart(2, '0')}:00 UTC, fisso (nessuna variazione per l’ora legale). Prossimo: {utc(d.returns.nextSlotAt)}.</p>}
        {d.returns.obligations.length ? <DataTable caption="Resi previsti dai contratti" rows={d.returns.obligations} rowId={(r) => r.id} columns={[
          { key: 'c', header: 'Contenitore', render: (r) => { const x = d.containers.find((y) => y.id === r.containerId); return x ? name(x) : '—'; } }, { key: 'p', header: 'Controparte', render: (r) => r.counterparty },
          { key: 'f', header: 'Trasporto', render: (r) => (r.freightPayer === 'owner' ? 'a carico nostro' : 'a carico della controparte') }, { key: 't', header: 'Slot', render: (r) => utc(r.slotAt) },
          { key: 's', header: 'Esito', render: (r) => (r.status === 'returned' ? <StatusLabel state="completed" label="Rientrato" /> : r.status === 'blocked' ? <StatusLabel state="locked" label="Bloccato" reason={r.blockedReason ?? undefined} /> : <StatusLabel state="ready" label="Programmato" />) },
        ]} /> : <EmptyState title="Nessun reso programmato" kind="no_data" message="Gli obblighi di reso nascono dai contratti di vendita con contenitore a rendere (M06)." />}
        <LockedAction label="Resi con trasporto a nostro carico" kind="unlock" reason={d.returns.blocked.message} />
      </Card>
      {d.reuse.pending ? <LockedAction label="Pulizia e riuso" kind="parameter" reason={d.reuse.pending} /> : null}
      <ContainerTransferCard onDone={c.reload} />
      <p className="oe-meta">Riuso: quota d’uso = costo d’acquisto / {d.reuse.referenceUses} usi di riferimento, più la pulizia del ciclo ({Object.entries(d.reuse.cleaningEur).map(([k, v]) => `${k} ${formatDecimal(String(v))} €`).join(', ')}).</p>
      {d.notes.map((x) => <p key={x} className="oe-meta">{x}</p>)}
      {batchClean ? <BatchCleaningDialog rows={batchClean} onClose={()=>setBatchClean(null)} onDone={c.reload} returnFocusRef={trigger}/> : null}
      {clean ? <CleaningDialog container={clean} label={name(clean)} onClose={() => setClean(null)} onDone={c.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}
function BatchCleaningDialog({ rows, onClose, onDone, returnFocusRef }: { rows: Ctr[]; onClose: ()=>void; onDone: ()=>void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const max = Math.min(CONTAINER_BATCH_LIMIT,rows.length);
  const [count,setCount] = useState(String(max)); const [busy,setBusy] = useState(false); const [msg,setMsg] = useState<string|null>(null); const [done,setDone] = useState(false);
  const { refresh } = useSession();
  const n = Number(count); const valid = Number.isInteger(n) && n>=1 && n<=max;
  const selection = valid ? rows.slice(0,n) : [];
  const total = selection.reduce((sum,r)=>sum+Math.round((r.cleaningEur ?? 0)*100),0)/100;
  async function go() {
    if (!valid || busy || done) return;
    setBusy(true); setMsg(null);
    try { const r = await post<{count:number}>('/warehouse/containers/cleaning-batch',{containers:selection.map(x=>({id:x.id,cycle:x.cycle})),expectedTotalEur:total.toFixed(2)}); setDone(true); setMsg(`${r.count} pulizie autorizzate.`); await refresh(); onDone(); window.dispatchEvent(new Event(WORLD_ADVANCED)); }
    catch(e){setMsg(msgOf(e,'Pulizia cumulativa non riuscita'));} finally{setBusy(false);}
  }
  return <ConfirmDialog open title="Pulizia cumulativa" object="Contenitori sporchi dello stesso gruppo" confirmLabel="Autorizza pulizia" cancelLabel="Chiudi" submitting={busy} onConfirm={()=>void go()} onCancel={onClose} returnFocusRef={returnFocusRef} confirmDisabledReason={done?'Operazione completata':!valid?'Quantità non valida':undefined} summary={<div className="oe-stack"><label className="oe-field">Contenitori (max {max})<input type="number" min={1} max={max} step={1} value={count} disabled={busy||done} onChange={e=>setCount(e.target.value)}/></label><Button variant="secondary" onClick={()=>setCount(String(max))} {...(busy||done?{disabledReason:'Operazione in corso o completata'}:{})}>MAX</Button><p>Costo complessivo: <Money value={total.toFixed(2)}/></p><p className="oe-meta">Unica autorizzazione, una pulizia per ciclo. In caso di errore nessun contenitore viene autorizzato.</p>{msg?<Banner tone="info">{msg}</Banner>:null}</div>}/>;
}
function CleaningDialog({ container, label, onClose, onDone, returnFocusRef }: { container: Ctr; label: string; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const pv = useApi<{ costEur: string; cycle: number; blocked: string[]; rules: string[] }>(`/warehouse/containers/${container.id}/cleaning`);
  const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  async function go() { setBusy(true); try { await post(`/warehouse/containers/${container.id}/cleaning`, {}); await refresh(); setMsg('Pulizia autorizzata: il contenitore torna disponibile appena elaborata.'); onDone(); window.dispatchEvent(new Event(WORLD_ADVANCED)); } catch (e) { setMsg(msgOf(e, 'Pulizia non riuscita')); } finally { setBusy(false); } }
  return (
    <ConfirmDialog open title={`Pulizia ${label}`} object="Una pulizia per ciclo" confirmLabel="Autorizza pulizia" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={!pv.data ? 'Carico il preventivo' : pv.data.blocked.length ? pv.data.blocked.join('; ') : undefined}
      summary={<div className="oe-stack">
        {pv.error ? <Banner tone="warning">{pv.error.message}</Banner> : null}
        {pv.data ? <QuoteSummary state="ready" lines={[{ label: `Ciclo ${pv.data.cycle}`, amount: pv.data.costEur }]} warnings={pv.data.rules} /> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ M12-B06 (N12): trasferimento fra sedi
interface StPreview { units: number; freeUnits: number; palletEq: number; destinationPlaces: number; freight: { available: true; eur: string; minutes: number; basis: string } | { available: false; reason: string }; blocked: Array<{ reason: string; message: string }>; rules: string[] }
interface StList { transfers: Array<{ id: string; fromSiteId: string; toSiteId: string; reference: string | null; units: number; freightEur: string; status: string; statusLabel: string; departedAt: string; arriveAt: string }> }
/** Confezionati da questa sede a un'altra sede dell'azienda: preventivo del trasporto, posti riservati, viaggio e arrivo. */
export function SiteTransferCard({ siteId, sites, lots, onDone }: { siteId: string; sites: Array<{ id: string; districtId: string }>; lots: Inv['lots']; onDone: () => void }) {
  const others = sites.filter((x) => x.id !== siteId);
  const [lot, setLot] = useState(''); const [to, setTo] = useState(''); const [units, setUnits] = useState('');
  const [pv, setPv] = useState<StPreview | null>(null); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const list = useApi<StList>('/industry/site-transfers');
  const lotId = lot || lots[0]?.id || ''; const dest = to || others[0]?.id || '';
  const body = () => ({ fromSiteId: siteId, toSiteId: dest, lotId, units: Number(units) });
  const preview = async () => { setErr(null); setDone(null); setPv(null); try { setPv(await post<StPreview>('/industry/site-transfers/preview', body())); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); } };
  const confirm = async () => {
    if (!pv || !pv.freight.available) return; setBusy(true); setErr(null);
    try { const r = await post<{ arriveAt: string; freightEur: string }>('/industry/site-transfers', { ...body(), expectedFreightEur: pv.freight.eur }, { 'Idempotency-Key': crypto.randomUUID() }); setDone(`Partito: arrivo previsto ${utc(r.arriveAt)}, trasporto ${r.freightEur} €.`); setPv(null); onDone(); list.reload(); window.dispatchEvent(new Event(WORLD_ADVANCED)); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Trasferimento non riuscito'); } finally { setBusy(false); }
  };
  const site = (id: string) => sites.find((x) => x.id === id)?.districtId ?? id.slice(0, 8);
  const reason = !others.length ? 'Serve una seconda sede dell’azienda' : !lots.length ? 'Nessun confezionato disponibile in questa sede' : !(Number(units) > 0) ? 'Indica il numero di confezioni' : null;
  return (
    <Card title="Trasferimento fra sedi (confezionati)">
      <p className="oe-meta">Trasporto esternalizzato nello stesso distretto con la prima fascia (sandbox, P0-09); fra distretti diversi resta bloccato finché manca la matrice delle distanze.</p>
      <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        <label className="oe-field">Lotto<select aria-label="Lotto da trasferire" value={lotId} onChange={(e) => { setLot(e.target.value); setPv(null); }}>{lots.map((l) => <option key={l.id} value={l.id}>{`${l.formatId} × ${l.packUnits} · ${l.cultivar ?? ''} ${l.category}`}</option>)}</select></label>
        <label className="oe-field">Destinazione<select aria-label="Sede di destinazione" value={dest} onChange={(e) => { setTo(e.target.value); setPv(null); }}>{others.map((x) => <option key={x.id} value={x.id}>{x.districtId}</option>)}</select></label>
        <label className="oe-field">Confezioni<input aria-label="Confezioni da trasferire" type="number" min={1} step={1} value={units} onChange={(e) => { setUnits(e.target.value); setPv(null); }} /></label>
        <Button variant="secondary" onClick={() => void preview()} {...(reason ? { disabledReason: reason } : {})}>Calcola trasferimento</Button>
      </div>
      {err ? <Banner tone="warning">{err}</Banner> : null}
      {done ? <Banner tone="info">{done}</Banner> : null}
      {pv ? <div className="oe-stack">
        <p>{pv.units} confezioni ({pv.palletEq} pallet equivalenti, {pv.destinationPlaces} posti riservati a destinazione) · {pv.freight.available ? <>trasporto <Money value={pv.freight.eur} />, {pv.freight.minutes} minuti — {pv.freight.basis}</> : pv.freight.reason}</p>
        {pv.blocked.map((b) => <Banner key={b.reason + b.message} tone="warning">{b.message}</Banner>)}
        <ul className="oe-meta">{pv.rules.map((r) => <li key={r}>{r}</li>)}</ul>
        <Button onClick={() => void confirm()} {...(pv.blocked.length ? { disabledReason: pv.blocked[0]!.message } : busy ? { disabledReason: 'Operazione in corso' } : {})}>Conferma trasferimento</Button>
      </div> : null}
      {list.data?.transfers.length ? <DataTable caption="Trasferimenti" rows={list.data.transfers} rowId={(t) => t.id} columns={[
        { key: 'r', header: 'Da → a', render: (t) => `${site(t.fromSiteId)} → ${site(t.toSiteId)}` },
        { key: 'u', header: 'Confezioni', align: 'right', render: (t) => String(t.units) },
        { key: 's', header: 'Stato', render: (t) => <StatusLabel state={t.status === 'delivered' ? 'completed' : 'running'} label={t.statusLabel} /> },
        { key: 'a', header: 'Arrivo', render: (t) => utc(t.arriveAt) },
        { key: 'f', header: 'Trasporto', align: 'right', render: (t) => <Money value={t.freightEur} /> },
      ]} /> : null}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ M12-B09 (T1): sfuso e semilavorati in contenitori propri
interface CtView { sites: Array<{ id: string; districtId: string }>; tanks: Array<{ id: string; type: string; siteId: string; capacity: number; used: number; content: string | null }>;
  fullContainers: Array<{ id: string; serial: string; siteId: string; formatId: string; quantity: number; product: string; cultivar: string | null; category: string; harvestSeason: number | null; unit: string; expiresAt: string | null; method: unknown; maturity: unknown; calibre: unknown; cls: unknown; blend: boolean }>;
  transfers: Array<{ id: string; statusLabel: string; status: string; departedAt: string; arriveAt: string; returnArriveAt: string | null }> }
interface CtPv { containers: number; formatId: string | null; quantity: number; palletEq: number; freight: { available: true; outboundEur: string; returnEur: string; minutes: number } | { available: false; reason: string }; unloadEur: string; totalEur: string | null; blocked: string[]; rules: string[] }
export function ContainerTransferCard({ onDone }: { onDone: () => void }) {
  const v = useApi<CtView>('/industry/container-transfers'); const { refresh } = useSession();
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [target, setTarget] = useState(''); const [sel, setSel] = useState<string[]>([]);
  const [pv, setPv] = useState<CtPv | null>(null); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null); const [busy, setBusy] = useState(false); const k = useRef(`ct-${crypto.randomUUID()}`);
  const d = v.data; if (!d) return null;
  const f = from || d.sites[0]?.id || ''; const t = to && to !== f ? to : d.sites.find((x) => x.id !== f)?.id || '';
  const cont = d.fullContainers.filter((x) => x.siteId === f); const containerGroups = groupRows(cont, containerGroupKey); const tanks = d.tanks.filter((x) => x.siteId === t); const tg = tanks.some(x => x.id === target) ? target : tanks[0]?.id || '';
  const site = (id: string) => d.sites.find((x) => x.id === id)?.districtId ?? '—';
  const body = () => ({ fromSiteId: f, toSiteId: t, containerIds: sel, targetLocationId: tg });
  const reset = () => { setPv(null); k.current = `ct-${crypto.randomUUID()}`; };
  return (
    <Card title="Trasferimento di sfuso e semilavorati fra sedi (contenitori propri)">
      {d.sites.length < 2 ? <EmptyState title="Serve una seconda sede" kind="no_data" message="Il trasferimento richiede due sedi proprie attive." /> : <>
        <div className="oe-row">
          <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Da<select aria-label="Sede di origine" style={{ maxWidth: "100%" }} value={f} disabled={busy} onChange={(e) => { setFrom(e.target.value); setSel([]); reset(); }}>{d.sites.map((x) => <option key={x.id} value={x.id}>{x.districtId}</option>)}</select></label>
          <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>A<select aria-label="Sede di destinazione" style={{ maxWidth: "100%" }} value={t} disabled={busy} onChange={(e) => { setTo(e.target.value); setTarget(''); reset(); }}>{d.sites.filter((x) => x.id !== f).map((x) => <option key={x.id} value={x.id}>{x.districtId}</option>)}</select></label>
          <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Serbatoio o silo di destinazione<select aria-label="Serbatoio o silo di destinazione" style={{ maxWidth: "100%" }} value={tg} disabled={busy} onChange={(e) => { setTarget(e.target.value); reset(); }}>{tanks.map((x) => <option key={x.id} value={x.id}>{`${x.type === 'inox_tank' ? 'Serbatoio inox' : 'Silo mensa'} · ${fmt(x.used, 0)}/${fmt(x.capacity, 0)}${x.content ? ` · ${x.content}` : ' · vuoto'}`}</option>)}</select></label>
        </div>
        {cont.length ? <fieldset className="oe-stack"><legend>Gruppi di contenitori pieni · selezionati {sel.length}/{CONTAINER_BATCH_LIMIT}</legend><Button variant="secondary" disabledReason={busy||!sel.length?"Nessuna selezione modificabile":undefined} onClick={()=>{setSel([]);reset();}}>Deseleziona tutti</Button>{[...containerGroups].map(([key,rows])=>{ const x=rows[0]!; const chosen=rows.filter(r=>sel.includes(r.id)).length; return <details key={key}><summary>{rows.length} {x.formatId==='PK08'?'IBC':'fusti'} · {PRODUCT[x.product]??x.product} {x.cultivar??''} {x.category} · annata {x.harvestSeason??'—'} · {fmt(rows.reduce((n,r)=>n+r.quantity,0),2)} {unitLabel(x.unit)} · selezionati {chosen}</summary><div className="oe-row"><Button variant="secondary" {...(busy?{disabledReason:'Operazione in corso'}:{})} onClick={()=>{setSel(old=>addSelection(old,rows.map(r=>r.id),CONTAINER_BATCH_LIMIT));reset();}}>Aggiungi gruppo (max {CONTAINER_BATCH_LIMIT})</Button><Button variant="secondary" {...(busy?{disabledReason:"Operazione in corso"}:{})} onClick={()=>{setSel(old=>old.filter(id=>!rows.some(r=>r.id===id)));reset();}}>Deseleziona gruppo</Button></div>{rows.map(r=><label key={r.id}><input type="checkbox" disabled={busy||(!sel.includes(r.id)&&sel.length>=CONTAINER_BATCH_LIMIT)} checked={sel.includes(r.id)} onChange={e=>{setSel(old=>e.target.checked?addSelection(old,[r.id],CONTAINER_BATCH_LIMIT):old.filter(id=>id!==r.id));reset();}}/> n. {r.serial} · {fmt(r.quantity,2)} {unitLabel(r.unit)}</label>)}</details>;})}</fieldset>
          : <p className="oe-meta">Nessun contenitore pieno in {site(f)}.</p>}
        <div><Button variant="secondary" {...(busy ? { disabledReason: 'Operazione in corso' } : !sel.length || !tg ? { disabledReason: 'Scegli contenitori e destinazione' } : {})} onClick={() => void (async () => { setBusy(true);setPv(null);setMsg(null); try { setPv(await post<CtPv>('/industry/container-transfers/preview', body())); } catch (e) { setMsg({ tone: 'warning', text: e instanceof ApiError ? e.message : 'Preventivo non disponibile' }); } finally {setBusy(false);} })()}>Preventivo trasferimento</Button><Button variant="secondary" {...(busy||!sel.length||!tg?{disabledReason:'Scegli contenitori e destinazione'}:{})} onClick={()=>void(async()=>{
          setBusy(true);setMsg(null);setPv(null);
          try{const r=await post<{containerIds:string[];maxCount:number;preview:CtPv|null;reason:string|null}>('/industry/container-transfers/max',body());
            if(!r.preview){setMsg({tone:'warning',text:r.reason??'Nessun contenitore trasferibile'});return;}
            setSel(r.containerIds);setPv(r.preview);k.current=`ct-${crypto.randomUUID()}`;setMsg({tone:'info',text:`MAX sulla selezione: ${r.maxCount} contenitori. Costi di arrivo e reso restano dovuti.`});
          }catch(e){setMsg({tone:'warning',text:e instanceof ApiError?e.message:'MAX non disponibile'});}finally{setBusy(false);}
        })()}>MAX selezionati</Button></div>
        {pv ? <>
          <QuoteSummary state="ready" lines={[{ label: `Quantità (${pv.containers} contenitori, ${pv.palletEq} pallet-equivalenti)`, quantity: fmt(pv.quantity, 0), unit: '' },
            ...(pv.freight.available ? [{ label: 'Trasporto d’andata', amount: pv.freight.outboundEur }, { label: 'Reso dei vuoti', amount: pv.freight.returnEur }] : []),
            { label: 'Travaso a destinazione', amount: pv.unloadEur }, ...(pv.totalEur ? [{ label: 'Totale', amount: pv.totalEur }] : [])]} warnings={[...pv.blocked, ...(pv.freight.available ? [] : [pv.freight.reason])]} />
          {pv.blocked.length || !pv.freight.available ? <LockedAction label="Avvia trasferimento" kind="resource" reason={[...pv.blocked, ...(pv.freight.available ? [] : [pv.freight.reason])].join(' · ')} />
            : <Button {...(busy ? { disabledReason: 'Operazione in corso' } : {})} onClick={() => void (async () => { setBusy(true); try { await post('/industry/container-transfers', { ...body(), expectedFreightEur: pv.freight.available ? pv.freight.outboundEur : undefined }, { 'idempotency-key': k.current }); setMsg({ tone: 'info', text: 'Partito: merce non disponibile fino all’arrivo, capienza di destinazione prenotata.' }); setSel([]); reset(); v.reload(); onDone(); void refresh(); } catch (e) { setMsg({ tone: 'warning', text: e instanceof ApiError ? e.message : 'Avvio non riuscito' }); } finally { setBusy(false); } })()}>Avvia trasferimento</Button>}
          {pv.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
        </> : null}
        {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      </>}
      {d.transfers.length ? <DataTable caption="Trasferimenti in contenitori" rows={d.transfers} rowId={(x) => x.id} columns={[
        { key: 's', header: 'Stato', render: (x) => <StatusLabel state={x.status === 'returned' ? 'completed' : 'running'} label={x.statusLabel} /> },
        { key: 'p', header: 'Partenza', render: (x) => new Date(x.departedAt).toLocaleString('it-IT') }, { key: 'a', header: 'Arrivo', render: (x) => new Date(x.arriveAt).toLocaleString('it-IT') },
        { key: 'r', header: 'Rientro vuoti', render: (x) => (x.returnArriveAt ? new Date(x.returnArriveAt).toLocaleString('it-IT') : '—') }]} /> : null}
    </Card>
  );
}
