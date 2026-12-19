import { useRef, useState } from 'react';
import { CapacityMeter, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, get, post, request } from '../../api';
import { useApi, useSession } from '../../session';
import { EcommerceCard, GdoPanel, SatisfactionPanel } from './CommercialB07Pages';
import { AgentsB09Card, DistributorsCard } from './CommercialB09Pages';

/**
 * M07-S02 — CRM e agenti (OE-027), Commesse B2B e priorità (OE-028), Centro vendita diretta (OE-029).
 * Il server decide stati, capienze, coperture e blocchi: nessun cliente, offerta o vendita inventati.
 */
const fmt = (n: number, d = 0) => formatDecimal(n.toFixed(d));
const pct = (n: number, d = 1) => `${formatDecimal((n * 100).toFixed(d))}%`;
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
interface Block { message: string; key?: string }
const Head = ({ title, meta }: { title: string; meta: string }) => (
  <div className="oe-page-head"><div><h1>{title}</h1><p className="oe-meta">{meta}</p></div><Link to="/commerciale">Torna al commerciale</Link></div>
);

// ------------------------------------------------------------------------------------------------ OE-027
interface Crm { offices: Array<{ siteId: string; district: string; hq: boolean; officeLevel: number; clients: number; prospects: number }>; capacity: { clients: number; prospects: number }; used: { clients: number; prospects: number };
  entries: Array<{ id: string; stage: string; channel: string; district: string; type: string; size: string; satisfaction: number | null; loyal: boolean }>;
  agents: Array<{ type: string; fixedEurAnnata: number; commission: number; prospectsAnnata: number; conversion: number }>; hire: { message: string }; rules: string[] }
interface AgentsPv { plan: { fixedEurAnnata: number; prospectsAnnata: number; expectedConversions: number; prospectCapacityFree: number; withinCapacity: boolean }; blocked: string[]; confirm: { message: string } }
export function CrmPage() {
  const c = useApi<Crm>('/commercial/crm');
  const [staff, setStaff] = useState<Record<string, number>>({}); const [pv, setPv] = useState<AgentsPv | null>(null); const [err, setErr] = useState<string | null>(null);
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico il CRM" />;
  const d = c.data;
  async function preview() { setErr(null); try { setPv(await post<AgentsPv>('/commercial/agents/preview', { staff: Object.entries(staff).map(([type, count]) => ({ type, count })) })); } catch (e) { setErr(msgOf(e, 'Anteprima non disponibile')); } }
  return (
    <div className="oe-stack">
      <Head title="CRM e agenti" meta="CRM unico aziendale: clienti, prospect, capienza degli uffici e agenti." />
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Clienti B2B" value={{ status: 'available', value: `${fmt(d.used.clients)} di ${fmt(d.capacity.clients)}` }} period="capienza uffici" />
        <KPI label="Prospect e lead" value={{ status: 'available', value: `${fmt(d.used.prospects)} di ${fmt(d.capacity.prospects)}` }} period="capienza uffici" />
        <KPI label="Sedi con ufficio" value={{ status: 'available', value: String(d.offices.length) }} />
      </section>
      <Card title="Capienza degli uffici">
        {d.offices.length ? <>
          <CapacityMeter total={d.capacity.clients} occupied={d.used.clients} unit="clienti" scope="tutte le sedi attive" />
          <DataTable caption="Uffici per sede (registro property)" rows={d.offices} rowId={(o) => o.siteId} columns={[
            { key: 'd', header: 'Sede', render: (o) => `${o.district}${o.hq ? ' · HQ' : ''}` }, { key: 'l', header: 'Livello ufficio', align: 'right', render: (o) => String(o.officeLevel) },
            { key: 'c', header: 'Clienti B2B', align: 'right', render: (o) => fmt(o.clients) }, { key: 'p', header: 'Prospect', align: 'right', render: (o) => fmt(o.prospects) }]} />
        </> : <EmptyState title="Nessuna sede attiva" kind="no_data" message="La capienza del CRM dipende dagli uffici delle sedi (Industria → Sedi)." />}
      </Card>
      <Card title="Clienti, lead e prospect">
        <LockedAction label="Clienti individuali del bacino" kind="parameter" reason={d.hire.message} />
        {d.entries.length ? <DataTable caption="CRM" rows={d.entries} rowId={(e) => e.id} columns={[
          { key: 't', header: 'Cliente', render: (e) => `${e.type} · ${e.size}` }, { key: 'd', header: 'Distretto', render: (e) => e.district }, { key: 's', header: 'Stato', render: (e) => e.stage==='lost'?'KO':e.stage },
          { key: 'c', header: 'Canale di acquisizione', render: (e) => e.channel }, { key: 'f', header: 'Soddisfazione', align: 'right', render: (e) => (e.satisfaction === null ? '—' : fmt(e.satisfaction)) }, { key: 'y', header: 'Fidelizzato', render: (e) => (e.loyal ? 'sì' : 'no') }, {key:'ko',header:'Azioni',render:e=>['lead','prospect'].includes(e.stage)?<Button variant="secondary" onClick={()=>{if(window.confirm('Mandare definitivamente in KO?'))void post(`/commercial/crm/${e.id}/ko`,{}).then(()=>c.reload()).catch(e=>setErr(msgOf(e,'KO non riuscito')));}}>KO</Button>:'—'}]} />
          : <EmptyState title="CRM vuoto" kind="no_data" message="Nessun cliente o prospect: nascono da campagne, agenti e fiere, bloccati finché l’acquisizione dei prospect non è implementata." />}
      </Card>
      <Card title="Agenti">
        <DataTable caption="Tipi di agente (registro commercial.agents)" rows={d.agents} rowId={(a) => a.type} columns={[
          { key: 't', header: 'Tipo', render: (a) => a.type }, { key: 'f', header: 'Fisso per annata', align: 'right', render: (a) => <Money value={a.fixedEurAnnata.toFixed(2)} /> },
          { key: 'c', header: 'Commissione sull’incassato', align: 'right', render: (a) => pct(a.commission) }, { key: 'p', header: 'Prospect per annata', align: 'right', render: (a) => fmt(a.prospectsAnnata) },
          { key: 'v', header: 'Conversione', align: 'right', render: (a) => pct(a.conversion) },
          { key: 'n', header: 'Numero', render: (a) => <input aria-label={`Numero di agenti ${a.type}`} type="number" min={0} step={1} value={staff[a.type] ?? 0} onChange={(e) => { setStaff({ ...staff, [a.type]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }); setPv(null); }} style={{ width: 72 }} /> }]} />
        <div><Button variant="secondary" onClick={() => void preview()}>Verifica organico</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[{ label: 'Costo fisso per annata', amount: pv.plan.fixedEurAnnata.toFixed(2) }, { label: 'Prospect per annata', quantity: fmt(pv.plan.prospectsAnnata), unit: '' },
          { label: 'Capienza prospect libera', quantity: fmt(pv.plan.prospectCapacityFree), unit: '' }, { label: 'Conversioni attese (stima, non ordini)', quantity: fmt(pv.plan.expectedConversions, 1), unit: '' }]} warnings={pv.blocked} /> : null}
        <LockedAction label="Assumi agenti" kind="parameter" reason={d.hire.message} />
      </Card>
      <AgentsB09Card />
      <details><summary>Regole</summary>{d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}</details>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-028
interface StockStatus {requiredNet:number;reservedNet:number;physicalNet:number;readyNet:number;bulkNet:number;availableNet:number;committedNet:number;otherCommittedNet:number;missingNet:number}
interface Order { lines?:Array<{referenceKey:string;units:number;unitPriceEur:string;reservedUnits:number;freeUnits:number;plannedUnits:number;netUnit?:'kg'|'L';stock?:StockStatus|null}>; id: string; status: string; priority: number | null; customerType: string; district: string; channel: string; referenceKey: string; units: number; reservedUnits: number; plannedUnits:number; unplannedUnits:number; unitPriceEur: string; valueEur: string; qMin: number | null; dueAt: string; offerExpiresAt?: string; offerRemainingH?: number; shipDeadlineAt?: string | null; previewShipDeadlineAt?: string | null; readyFromAt?: string | null; shipH?: number; graceH?: number; failAt?: string | null; freeUnits?: number; otherCommittedUnits?:number; timingVersion?:number; penaltyFractionNow: number; blockedReason: string | null; aggregationStatus: string | null; windowEndsAt: string | null; freightEur?: string | null; freightNote?: string | null }
interface B2B { aggregation: { windowH: number }; receivables: { openEur: string; openCommissionEur: string; openNetExpectedEur: string; rows: Array<{ id: string; channel: string; amountEur: string; commissionRate: number | null; commissionEur: string | null; netExpectedEur: string | null; netCollectedEur: string | null; issuedAt: string; dueAt: string; status: string }> }; offers: Order[]; queue: Order[]; closed: Order[]; queueVersion: number; penalties: { tiers: Array<{ after_h: number; fraction: number }>; failure: number; spotTiers?: Array<{after_h:number;fraction:number}>; orderTimingEnabled?:boolean }; blocks: { offers: Block[]; dispatch: Block }; rules: string[] }
const refLabel = (k: string) => k.split('|').join(' · ');

// Patch 7 D: dalla commessa al preventivo industriale (nessuna produzione senza conferma).
interface ProductionView {
  status:string; requiredUnits:number; reservedUnits:number; plannedUnits:number; uncoveredUnits:number; unplannedUnits:number;
  requiredNet:number; unit:string; deadlineAt:string; previewable:boolean; authorizable:boolean; higherPriorityUncovered:number; notes:string[];
  candidates:Array<{siteId:string;district:string;hq:boolean;stockUnits:number;lotCount:number}>;
  jobs:Array<{id:string;siteId:string;status:string;units:number;endAt:string|null;blockedReason:string|null}>;
}
interface ProductionQuote {
  orderId:string;siteId:string;units:number;materials:Record<string,number>;contentEur:string;packagingEur:string;cashEur:string;totalEur:string;
  grossOrderValueEur:string;contributionBeforeCommercialEur:string;estimatedReadyAt:string;deadlineAt:string;token:string;
  rows:Array<{lotId:string;units:number;netQty:number;estimatedQ:number;queueH:number;durationH:number}>;notes:string[];
}
interface ProductionResult {created:boolean;quote:ProductionQuote;jobIds:string[]}
function OrderProductionPanel({order,lineNo,onDone,onClose}:{order:Order;lineNo:number;onDone:()=>void;onClose:()=>void}) {
  const path=`/commercial/b2b/orders/${order.id}/production`;
  const v=useApi<ProductionView>(`${path}?lineNo=${lineNo}`);
  const [selected,setSelected]=useState('');const [quantity,setQuantity]=useState<string|null>(null);
  const [quote,setQuote]=useState<ProductionQuote|null>(null);const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState<{tone:'info'|'warning';text:string}|null>(null);
  const key=useRef('');const inFlight=useRef(false);
  if(!v.data) return <Card title="Produzione su commessa">{v.error?<ErrorState message={v.error.message} onRetry={v.reload}/>:<LoadingState label="Verifico il fabbisogno produttivo"/>}<Button variant="secondary" onClick={onClose}>Chiudi</Button></Card>;
  const d=v.data;
  const site=d.candidates.find(s=>s.siteId===selected)??d.candidates.find(s=>s.stockUnits>0)??d.candidates[0];
  const units=Number(quantity??Math.min(d.unplannedUnits,site?.stockUnits??0));
  const valid=!!site&&Number.isSafeInteger(units)&&units>0&&units<=Math.min(d.unplannedUnits,site.stockUnits);
  const canCommit=!!quote&&quote.siteId===site?.siteId&&quote.units===units&&d.authorizable;
  const invalidate=()=>{setQuote(null);key.current='';setMessage(null);};
  async function preview() {
    if(inFlight.current||!site||!valid||!d.previewable)return;
    inFlight.current=true;setBusy(true);invalidate();
    try {const r=await post<ProductionResult>(`${path}/preview`,{siteId:site.siteId,units,lineNo});setQuote(r.quote);key.current=`order-production-${crypto.randomUUID()}`;}
    catch(e){setMessage({tone:'warning',text:msgOf(e,'Preventivo non disponibile')});}finally{inFlight.current=false;setBusy(false);}
  }
  async function commit() {
    if(inFlight.current||!canCommit||!quote||!key.current)return;
    inFlight.current=true;setBusy(true);setMessage(null);
    try {const r=await post<ProductionResult>(path,{siteId:quote.siteId,units:quote.units,lineNo,expectedToken:quote.token},{'Idempotency-Key':key.current});setMessage({tone:'info',text:`${r.jobIds.length} lavori autorizzati (${r.quote.units} confezioni); l’output sarà assegnato dalla coda B2B.`});setQuote(null);key.current='';setQuantity(null);v.reload();onDone();}
    catch(e){setMessage({tone:'warning',text:msgOf(e,'Autorizzazione non confermata: riprova con lo stesso preventivo o ricalcola')});}finally{inFlight.current=false;setBusy(false);}
  }
  return <Card title={`Produzione su commessa · ${refLabel(order.lines?.[lineNo]?.referenceKey??order.referenceKey)}`} actions={<Button variant="secondary" onClick={onClose} loading={busy}>Chiudi</Button>}>
    <p className="oe-meta">Cliente: {order.customerType} · {order.district} · termine {when(d.deadlineAt)}</p>
    <div className="oe-row" style={{gap:16,flexWrap:'wrap'}}><strong>{fmt(d.requiredUnits)} pz richiesti</strong><span>{fmt(d.reservedUnits)} riservati</span><span>{fmt(d.plannedUnits)} pianificati</span><strong>{fmt(d.unplannedUnits)} da fare</strong></div>
    <p>Da produrre: <strong>{fmt(d.requiredNet,2)} {d.unit}</strong>.</p>
    {d.higherPriorityUncovered>0?<Banner tone="warning">Ordini precedenti della stessa referenza: {fmt(d.higherPriorityUncovered)} confezioni ancora non riservate. Il nuovo output potrebbe servire prima questi clienti.</Banner>:null}
    {d.status==='offered'?<Banner tone="info">Puoi verificare la fattibilità prima di accettare. Per autorizzare la produzione devi accettare l’offerta e ricalcolare il preventivo.</Banner>:null}
    {!d.candidates.length?<Banner tone="warning">Nessuna sede attiva nel distretto del cliente. Trasporto fuori distretto non definito (P0-09).</Banner>:<>
      <div className="oe-row" style={{gap:12,flexWrap:'wrap'}}>
        <label>Sede <select value={site?.siteId??''} disabled={busy} onChange={e=>{setSelected(e.target.value);setQuantity(null);invalidate();}}>{d.candidates.map(s=><option key={s.siteId} value={s.siteId}>{s.district}{s.hq?' · HQ':''} · {s.siteId.slice(0,8)} · {fmt(s.stockUnits)} pz da sfuso</option>)}</select></label>
        <label>Confezioni <input type="number" min={1} max={Math.min(d.unplannedUnits,site?.stockUnits??0)} step={1} disabled={busy} value={quantity??String(Math.min(d.unplannedUnits,site?.stockUnits??0))} onChange={e=>{setQuantity(e.target.value);invalidate();}}/></label>
        <Button variant="secondary" onClick={()=>void preview()} loading={busy} disabledReason={!d.previewable?'Nessun fabbisogno pianificabile o commessa scaduta':!valid?'Quantità non valida o sfuso compatibile insufficiente':undefined}>Verifica produzione</Button>
      </div>
      <p className="oe-meta">Disponibilità teorica da sfuso: {fmt(site?.stockUnits??0)} confezioni, {site?.lotCount??0} lotti. Il preventivo verifica linee, materiali, spazio, cassa, qualità e tempo.</p>
    </>}
    {v.error?<Banner tone="warning">{v.error.message}</Banner>:null}
    {message?<Banner tone={message.tone}>{message.text}</Banner>:null}
    {quote?<>
      <QuoteSummary state="ready" lines={[
        {label:'Valore lordo potenziale delle confezioni',amount:quote.grossOrderValueEur},
        {label:'Valore storico dello sfuso',amount:quote.contentEur},
        {label:'Packaging e materiali (scorte reali)',amount:quote.packagingEur},
        {label:'Liquidità da riservare al processo',amount:quote.cashEur},
        {label:'Costo industriale totale stimato',amount:quote.totalEur},
        {label:'Margine prima dei costi commerciali',amount:quote.contributionBeforeCommercialEur},
        {label:'Fine produzione stimata',quantity:when(quote.estimatedReadyAt),unit:''},
        {label:'Termine commessa',quantity:when(quote.deadlineAt),unit:''},
        ...Object.entries(quote.materials).map(([sku,n])=>({label:`Fabbisogno ${sku}`,quantity:fmt(n),unit:'pz'}))
      ]} warnings={quote.units<d.unplannedUnits?['Preventivo parziale: non dimostra la fattibilità dell’intera commessa.']:[]}/>
      <DataTable caption="Lavori previsti, senza miscelazione" rows={quote.rows} rowId={r=>r.lotId} columns={[
        {key:'l',header:'Lotto',render:r=>r.lotId.slice(0,8)},{key:'n',header:'Confezioni',align:'right',render:r=>fmt(r.units)},
        {key:'q',header:'Q stimata',render:r=>fmt(r.estimatedQ,1)},{key:'h',header:'Coda + lavoro (h reali)',render:r=>fmt(r.queueH+r.durationH,2)}]}/>
      <Button onClick={()=>void commit()} loading={busy} disabledReason={!canCommit?'Accetta la commessa e ricalcola il preventivo':undefined}>Autorizza produzione</Button>
    </>:null}
    {d.jobs.length?<DataTable caption="Lavori già autorizzati (non ancora scorta)" rows={d.jobs} rowId={j=>j.id} columns={[
      {key:'i',header:'Lavoro',render:j=>j.id.slice(0,8)},{key:'n',header:'Confezioni',render:j=>fmt(j.units)},
      {key:'s',header:'Stato',render:j=>`${j.status}${j.blockedReason?` · ${j.blockedReason}`:''}`},{key:'t',header:'Fine',render:j=>j.endAt?when(j.endAt):'In coda'}]}/>:null}
    <details><summary>Note tecniche</summary>{d.notes.map(n=><p className="oe-meta" key={n}>{n}</p>)}</details>
  </Card>;
}

const massLabel=(l:NonNullable<Order['lines']>[number],n:number)=>`${fmt(n,2)} ${l.netUnit??'kg'}`;
const compactRef=(k:string)=>{const [cultivar,method,product,,format]=k.split('|');return [cultivar,({IM:'',DO:'Dolce',SV:'Sivigliana',GR:'Greco',CA:'Californiana'} as Record<string,string>)[method??'']??method,product?.replace(/ GDO| sfuse/g,''),({PK01:'500 g',PK02:'1 kg',PK03:'Secchiello 10 kg',PK04:'Fusto 150 kg',PK05:'Bottiglia 500 ml',PK06:'Bottiglia 1 L',PK07:'Latta 5 L',PK08:'IBC 1.000 L',PK09:'Patè 180 g',PK10:'Patè 1 kg'} as Record<string,string>)[format??'']??format].filter(Boolean).join(' · ');};
function OrderCard({o,actions}:{o:Order;actions:React.ReactNode}) {
 const covered=o.units>0?Math.max(0,Math.min(1,o.reservedUnits/o.units)):0;
 const lines=o.lines??[];
 const summary=o.status==='covered'?'Coperto · pronto per spedizione' : o.status==='accepted'?'Da evadere':o.status==='offered'?'Offerta':o.status==='dispatched'?'Spedito':o.status==='delivered'?'Consegnato':o.status==='rejected'?'Rifiutato':'Chiuso';
 return <article className="oe-trade-card rv-order" data-coverage={o.status==='covered'?'ready':lines.some(l=>(l.stock?.missingNet??0)>0)?'missing':'pending'} style={{gap:8,minWidth:0}}>
  <div className="oe-row" style={{justifyContent:'space-between',alignItems:'flex-start',flexWrap:'wrap',gap:4}}><div><strong>{o.customerType} · {o.channel}</strong><div className="oe-meta">{o.district}{o.priority!==null?` · Priorità ${o.priority}`:''}</div></div><strong className="oe-trade-price"><Money value={o.valueEur}/></strong></div>
  <div className="oe-row" style={{justifyContent:'space-between',flexWrap:'wrap'}}><strong>{summary}</strong><span>{fmt(o.reservedUnits)} / {fmt(o.units)} pz pronti</span></div>
  <progress aria-label="Copertura ordine" className="oe-trade-progress" max={1} value={covered}/>
  {lines.length?<div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}><thead><tr style={{textAlign:'right',color:'#55624c'}}><th style={{textAlign:'left'}}>Prodotto</th><th>Rich.</th><th>Libero*</th><th>Manca</th></tr></thead><tbody>{lines.map(l=><tr key={l.referenceKey} style={{borderTop:'1px solid var(--oe-border)'}}><td style={{padding:'8px 4px 8px 0'}}><strong>{compactRef(l.referenceKey)}</strong><div className="oe-meta">{l.units} pz · {l.reservedUnits} ris.</div></td><td style={{textAlign:'right',whiteSpace:'nowrap'}}>{l.stock?massLabel(l,l.stock.requiredNet):`${l.units} pz`}</td><td style={{textAlign:'right',whiteSpace:'nowrap'}}>{l.stock?massLabel(l,l.stock.availableNet):`${l.freeUnits} pz`}</td><td style={{textAlign:'right',fontWeight:600,color:(l.stock?.missingNet??0)>0?'#a44724':'#4d653b',whiteSpace:'nowrap'}}>{l.stock?massLabel(l,l.stock.missingNet):'—'}</td></tr>)}</tbody></table></div>:<strong>{compactRef(o.referenceKey)}</strong>}
  <div className="oe-row" style={{justifyContent:'space-between',flexWrap:'wrap'}}><span>{o.status==='offered'?'Accetta entro':'Spedisci entro'} <strong>{when(o.status==='offered'?o.offerExpiresAt??o.dueAt:o.shipDeadlineAt??o.dueAt)}</strong></span>{o.penaltyFractionNow>0?<span style={{color:'#a44724'}}>Penale {pct(o.penaltyFractionNow,0)}</span>:null}</div>
  {o.status==='offered'&&o.previewShipDeadlineAt?<span className="oe-meta">Consegna da preparare entro {when(o.previewShipDeadlineAt)}</span>:null}
  {o.status!=='offered'&&o.blockedReason&&o.status==='covered'?<span className="oe-meta">{o.blockedReason}</span>:null}
  {actions}
  <details><summary>Dettagli ordine</summary><div className="oe-stack"><span>* Libero dopo gli impegni precedenti, esclusa la merce già riservata.</span>{lines.map(l=><div key={l.referenceKey}>{refLabel(l.referenceKey)} · <Money value={l.unitPriceEur}/> / pz{l.stock?<div>Giacenza {massLabel(l,l.stock.physicalNet)} · pronti {massLabel(l,l.stock.readyNet)} · sfuso {massLabel(l,l.stock.bulkNet)} · riservati {massLabel(l,l.stock.reservedNet)}</div>:null}</div>)}{o.freightNote?<span>{o.freightNote}</span>:null}{o.failAt?<span>Annullamento: {when(o.failAt)}</span>:null}{o.plannedUnits>0?<span>Pianificati {o.plannedUnits} pz</span>:null}</div></details>
 </article>;
}
export function B2BPage() {
  const [lookup,setLookup]=useState('');
  const [onlyMissing,setOnlyMissing]=useState(false);
  const b = useApi<B2B>('/commercial/b2b');
  const [tab, setTab] = useState<'offers' | 'queue' | 'gdo'>('queue');
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const keys = useRef(new Map<string, string>());
  const [productionOrderId,setProductionOrderId]=useState<string|null>(null);const [productionLineNo,setProductionLineNo]=useState(0);
  if (b.error && !b.data) return <ErrorState message={b.error.message} onRetry={b.reload} />;
  if (!b.data) return <LoadingState label="Carico le commesse" />;
  const d = b.data;
  const visible=(o:Order)=>(!onlyMissing||o.lines?.some(l=>(l.stock?.missingNet??0)>0))&&[o.district,o.channel,o.customerType,o.referenceKey,...(o.lines??[]).map(l=>compactRef(l.referenceKey))].join(' ').toLocaleLowerCase().includes(lookup.trim().toLocaleLowerCase());
  const shown=(tab==='offers'?d.offers:d.queue).filter(visible);
  const productionOrder=[...d.offers,...d.queue].find(o=>o.id===productionOrderId);
  async function decide(o: Order, what: 'accept' | 'reject') {
    if(busy)return;
    const id = `${o.id}:${what}`; const k = keys.current.get(id) ?? `b2b-${what}-${crypto.randomUUID()}`; keys.current.set(id,k);
    setBusy(id);setMsg(null);
    try {
    if(what==='accept'){
      const latest=await get<B2B>('/commercial/b2b');
      const current=latest.offers.find(x=>x.id===o.id);
      if(!current){setMsg({tone:'warning',text:'Offerta non più disponibile.'});b.reload();return;}
      o=current;
      const lines=o.lines??[];
      const details=lines.map(l=>l.stock?`${refLabel(l.referenceKey)}: richiesti ${massLabel(l,l.stock.requiredNet)}, liberi dopo impegni ${massLabel(l,l.stock.availableNet)}, mancanti ${massLabel(l,l.stock.missingNet)}`:`${refLabel(l.referenceKey)}: ${fmt(l.units)} pz`).join('\n');
      const shortage=lines.some(l=>(l.stock?.missingNet??0)>0);
      if(!window.confirm(`Confermi l’obbligo di spedire entro ${o.previewShipDeadlineAt?when(o.previewShipDeadlineAt):when(o.dueAt)}?\n${details}\nIl ritardo può causare penali e perdita del cliente.`))return;
      if(shortage&&!window.confirm('ATTENZIONE: quantità insufficiente dopo gli altri impegni. Accetti consapevolmente il rischio e ti impegni a produrre o acquistare la merce mancante?'))return;
    }
    await post(`/commercial/b2b/offers/${o.id}/${what}`, {}, { 'Idempotency-Key': k }); b.reload(); setMsg({ tone: 'info', text: what === 'accept' ? 'Offerta accettata: obbligo creato, output riservato secondo priorità.' : 'Offerta rifiutata, senza penalità.' }); }
    catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Decisione non registrata') }); } finally { setBusy(null); }
  }
  async function move(idx: number, dir: -1 | 1) {
    const ids = d.queue.map((o) => o.id); const j = idx + dir; if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j]!, ids[idx]!];
    setBusy('queue'); setMsg(null);
    try { await request('PUT', '/commercial/b2b/queue', { orderIds: ids, expectedVersion: d.queueVersion }); b.reload(); setMsg({ tone: 'info', text: 'Coda riordinata: riserve non spedite riallocate.' }); }
    catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Riordino non riuscito') }); b.reload(); } finally { setBusy(null); }
  }
  const hasDrums=(o:Order)=>(o.lines??[{referenceKey:o.referenceKey}]).some(l=>(/\|PK0[48]$/.test(l.referenceKey)));
  const firstPack=(o:Order)=>(o.lines??[{referenceKey:o.referenceKey}]).findIndex(l=>!(/\|PK0[48]$/.test(l.referenceKey)));
  const offerActions = (o: Order) => <div className="oe-row" style={{ gap: 6 }}>
          <Button onClick={() => void decide(o, 'accept')} {...(busy ? { disabledReason: 'Operazione in corso' } : {})}>Accetta</Button>
          {hasDrums(o)?<Link to="/magazzino">Magazzino</Link>:null}{firstPack(o)>=0&&(o.channel==='HoReCa'||(o.timingVersion===1&&['grossista','distributore'].includes(o.channel)))?<Button variant="secondary" onClick={()=>{setProductionLineNo(firstPack(o));setProductionOrderId(o.id);}}>Verifica produzione</Button>:null}
          <Button variant="secondary" onClick={() => void decide(o, 'reject')} {...(busy ? { disabledReason: 'Operazione in corso' } : {})}>Rifiuta</Button></div>;
  const queueActions = (o: Order, i: number) => <div className="oe-row" style={{ gap: 6 }}>
          {hasDrums(o)&&o.status!=='covered'?<Link to="/magazzino">Riempi fusti o IBC</Link>:null}{firstPack(o)>=0&&o.status!=='covered'&&(o.channel==='HoReCa'||(o.timingVersion===1&&['grossista','distributore'].includes(o.channel)))?<Button variant="secondary" onClick={()=>{setProductionLineNo(firstPack(o));setProductionOrderId(o.id);}}>Produzione</Button>:null}
          <Button variant="secondary" onClick={() => void move(i, -1)} {...(i === 0 || busy ? { disabledReason: i === 0 ? 'Già in testa' : 'Operazione in corso' } : {})}>Su</Button>
          <Button variant="secondary" onClick={() => void move(i, 1)} {...(i === d.queue.length - 1 || busy ? { disabledReason: i === d.queue.length - 1 ? 'Già in coda' : 'Operazione in corso' } : {})}>Giù</Button></div>;
  const cols = (actions: (o: Order, i: number) => React.ReactNode) => [
    { key: 'p', header: 'Priorità', align: 'right' as const, render: (o: Order) => (o.priority === null ? '—' : String(o.priority)) },
    { key: 'c', header: 'Cliente', render: (o: Order) => `${o.customerType} · ${o.district}` }, { key: 'r', header: 'Referenza', render: (o: Order) => o.lines?.map(l=>`${refLabel(l.referenceKey)} × ${l.units}`).join(' · ')??refLabel(o.referenceKey) },
    { key: 'q', header: 'Richiesto · riservato', align: 'right' as const, render: (o: Order) => `${fmt(o.units)} · ${fmt(o.reservedUnits)} pz` },
    {key:'stockNet',header:'Richiesti / liberi / mancanti (netti)',render:(o:Order)=>o.lines?.map(l=>l.stock?<div key={l.referenceKey}>{refLabel(l.referenceKey)}: {massLabel(l,l.stock.requiredNet)} / {massLabel(l,l.stock.availableNet)} / {massLabel(l,l.stock.missingNet)}</div>:null)},
    { key:'missing',header:'Non riservato',align:'right' as const,render:(o:Order)=>`${fmt(Math.max(0,o.units-o.reservedUnits))} pz` },
    { key:'production',header:'Produzione pianificata',align:'right' as const,render:(o:Order)=>o.channel==='HoReCa'?`${fmt(o.plannedUnits)} pz · da pianificare ${fmt(o.unplannedUnits)}`:'—' },
    { key: 'v', header: 'Valore', align: 'right' as const, render: (o: Order) => <Money value={o.valueEur} /> }, { key: 'm', header: 'Qmin', align: 'right' as const, render: (o: Order) => (o.qMin === null ? '—' : fmt(o.qMin, 1)) },
    { key: 'd', header: 'Scadenza', render: (o: Order) => `${o.status==='offered'?`Accetta entro ${when(o.offerExpiresAt??o.dueAt)}${o.previewShipDeadlineAt?` · spedisci entro ${when(o.previewShipDeadlineAt)} se accetti ora`:''}`:`Spedisci entro ${when(o.shipDeadlineAt??o.dueAt)}`}${o.freightNote ? ` · ${o.freightNote}` : ''}${o.penaltyFractionNow > 0 ? ` · ritardo, penalità ${pct(o.penaltyFractionNow, 0)}` : ''}` },
    { key: 's', header: 'Stato', render: (o: Order) => (o.status === 'covered' ? <StatusLabel state="locked" label="Coperto, verifica partenza" reason={o.blockedReason ?? undefined} /> : o.status === 'accepted' ? <StatusLabel state="running" label="In copertura" /> : <StatusLabel state="ready" label={o.status === 'offered' ? 'Offerta' : o.status} />) },
    { key: 'a', header: '', render: (o: Order) => actions(o, d.queue.indexOf(o)) },
  ];
  return (
    <div className="oe-stack">
      <Head title="B2B e Grande distribuzione" meta="Due mercati distinti, una sola coda di evasione e contabilità." />
      <div className="oe-row" style={{gap:8,flexWrap:'wrap'}}><Button variant={tab==='gdo'?'secondary':'primary'} onClick={()=>setTab('queue')}>B2B · HoReCa e distribuzione</Button><Button variant={tab==='gdo'?'primary':'secondary'} onClick={()=>setTab('gdo')}>GDO e private label</Button></div>
      {tab==='gdo'?<GdoPanel/>:<>
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Offerte ricevute" value={{ status: 'available', value: String(d.offers.length) }} />
        <KPI label="Ordini in coda" value={{ status: 'available', value: String(d.queue.length) }} />
        <KPI label="Ordini coperti" value={{ status: 'available', value: String(d.queue.filter((o) => o.status === 'covered').length) }} />
      </section>
      <div className="oe-row" role="tablist" style={{ gap: 8 }}>
        <Button variant={tab === 'queue' ? 'primary' : 'secondary'} onClick={() => setTab('queue')}>Ordini accettati</Button>
        <Button variant={tab === 'offers' ? 'primary' : 'secondary'} onClick={() => setTab('offers')}>Offerte ricevute</Button>
      </div>
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      <div className="rv-filter"><label className="oe-field">Cerca commessa<input type="search" placeholder="Cliente, prodotto, distretto…" value={lookup} onChange={e=>setLookup(e.target.value)}/></label>
        <label><input type="checkbox" checked={onlyMissing} onChange={e=>setOnlyMissing(e.target.checked)}/> Solo merce mancante</label>
        <span role="status">{shown.length} di {tab==='offers'?d.offers.length:d.queue.length}</span>
        {onlyMissing||lookup?<Button variant="tertiary" onClick={()=>{setLookup('');setOnlyMissing(false)}}>Azzera filtri</Button>:null}
      </div>
      {!shown.length&&(onlyMissing||lookup)?<p>Nessuna commessa corrisponde ai filtri.</p>:null}
      {tab === 'offers' ? <Card title="Offerte ricevute">
        {d.blocks.offers.map((x) => <LockedAction key={x.message} label="Nuove offerte" kind="parameter" reason={x.message} />)}
        {d.offers.length ? <><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 490px),1fr))',gap:12}}>{shown.map(o=><OrderCard key={o.id} o={o} actions={offerActions(o)}/>)}</div><details><summary>Tabella tecnica offerte</summary><DataTable caption="Offerte" rows={d.offers} rowId={o=>o.id} columns={cols(offerActions)}/></details></>
          : <EmptyState title="Nessuna offerta" kind="no_data" message="Le offerte B2B nascono dai clienti del CRM: nessuna offerta inventata." />}
      </Card> : <Card title="Coda di priorità">
        <div className="oe-row" style={{justifyContent:'space-between',flexWrap:'wrap'}}><span className="oe-meta">Spedizione automatica nel distretto · ordini coperti</span><Button variant="secondary" loading={busy==='dispatch'} onClick={()=>{setBusy('dispatch');void post<{dispatched:number}>('/commercial/b2b/dispatch',{}).then(r=>{setMsg({tone:'info',text:`${r.dispatched} ordini spediti`});b.reload();}).catch(e=>setMsg({tone:'warning',text:msgOf(e,'Spedizione non riuscita')})).finally(()=>setBusy(null));}}>Verifica partenze</Button></div>
        {d.queue.length ? <><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 490px),1fr))',gap:12}}>{shown.map(o=><OrderCard key={o.id} o={o} actions={queueActions(o,d.queue.indexOf(o))}/>)}</div><details><summary>Tabella tecnica ordini</summary><DataTable caption="Ordini accettati" rows={d.queue} rowId={o=>o.id} columns={cols(queueActions)}/></details></>
          : <EmptyState title="Coda vuota" kind="no_data" message="Nessun ordine accettato." />}
        {d.penalties.orderTimingEnabled?<p className="oe-meta">Nuovi ordini B2B: ritardo oltre 6 h → 2%; oltre 12 h → 5%; dopo 24 h → annullamento e penale di fallimento {pct(d.penalties.failure,0)}. Scaglioni non cumulabili.</p>:null}
        <p className="oe-meta">Penalità di ritardo (ordini precedenti e GDO): {d.penalties.tiers.map((t) => `${pct(t.fraction, 0)} dopo ${t.after_h} h`).join(', ')} (scaglione più alto, non sommato); fallimento {pct(d.penalties.failure, 0)}.</p>
      </Card>}
      {productionOrder?<>{(productionOrder.lines?.length??0)>1?<select aria-label="Referenza da produrre" value={productionLineNo} onChange={e=>setProductionLineNo(Number(e.target.value))}>{productionOrder.lines?.map((l,i)=>(/\|PK0[48]$/.test(l.referenceKey))?null:<option key={i} value={i}>{compactRef(l.referenceKey)}</option>)}</select>:null}<OrderProductionPanel key={`${productionOrder.id}:${productionOrder.status}:${productionLineNo}`} lineNo={productionLineNo} order={productionOrder} onDone={b.reload} onClose={()=>setProductionOrderId(null)}/></>:null}
      {d.closed.length?<details><summary>Storico commesse ({d.closed.length})</summary><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 490px),1fr))',gap:12}}>{d.closed.slice(0,30).map(o=><OrderCard key={o.id} o={o} actions={null}/>)}</div></details>:null}
      <Card title="Crediti verso clienti">
        <p className="oe-meta">Aperti (lordo): <Money value={d.receivables.openEur} /> · commissioni di canale <Money value={d.receivables.openCommissionEur} /> (costo commerciale, conto 5450) · incasso netto previsto <Money value={d.receivables.openNetExpectedEur} />. Incasso automatico alla scadenza del termine del canale (HoReCa 30, grossisti e distributori 45, GDO e private label 60 giorni simulati); aggregazione sotto pallet in finestre di {d.aggregation.windowH} ore reali.</p>
        {d.receivables.rows.length ? <DataTable caption="Crediti (conto 1100)" rows={d.receivables.rows} rowId={(x) => x.id} columns={[
          { key: 'c', header: 'Canale', render: (x) => x.channel }, { key: 'a', header: 'Lordo', align: 'right', render: (x) => <Money value={x.amountEur} /> },
          { key: 'k', header: 'Commissione', align: 'right', render: (x) => (x.commissionEur === null ? 'all’incasso' : <><Money value={x.commissionEur} /> ({pct(x.commissionRate ?? 0, 1)})</>) },
          { key: 'n', header: 'Netto', align: 'right', render: (x) => (x.netCollectedEur ? <Money value={x.netCollectedEur} /> : x.netExpectedEur ? <Money value={x.netExpectedEur} /> : '—') },
          { key: 'i', header: 'Emesso', render: (x) => when(x.issuedAt) }, { key: 'd', header: 'Scadenza', render: (x) => when(x.dueAt) }, { key: 's', header: 'Stato', render: (x) => (x.status === 'open' ? 'aperto' : 'incassato') }]} />
          : <EmptyState title="Nessun credito" kind="no_data" message="I crediti nascono alla partenza degli ordini (bloccata da P0-09)." />}
      </Card>
      <SatisfactionPanel />
      <DistributorsCard />
      </>}
      <details><summary>Regole</summary>{d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}</details>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-029
interface BuildLevel { level: number; capexEur: string; buildRealH: number; lifeAnnate: number; depreciationEurAnnata: string; opexEurAnnata: string; blocked: Array<{ reason: string; message: string }> }
interface OilPanel {
 district:string;paid:number;organic:number;repeat:number;litres:number;available:number;recent:number;sold:number;revenue:number;margin:number;spend:number;status:string;next:string|null;
 label?:{name:string}|null;offers:Array<{key:string;free:number;reason:string;labelBoost:boolean;ref:number;ratio:number|null}>
}
function OilDashboard({o}:{o:OilPanel}){
 const euro=(n:number)=>fmt(n,2)+' €';
 const field=(title:string,value:string,detail:string)=><div style={{flex:'1 1 165px'}}><small>{title}</small><div style={{fontWeight:700,fontSize:19}}>{value}</div><span className="oe-meta">{detail}</span></div>;
 return <section style={{padding:16,borderRadius:12,background:'#f1f3ea',color:'#243f2e'}} className="oe-stack">
 <div className="oe-row" style={{justifyContent:'space-between',flexWrap:'wrap',gap:8}}><strong>Olio · vendita diretta · {o.district} · <Link to="/commerciale/campagne">{o.label?.name||"Crea etichetta"}</Link></strong><strong role="status" style={{color:o.status==='In vendita'?'#345820':'#92400e'}}>{o.status}</strong></div>
 <div className="oe-row" style={{gap:14,flexWrap:'wrap',alignItems:'start'}}>
 {field('Privati nel distretto',fmt(o.paid,1)+' acquisiti',fmt(o.organic,1)+' spontanei · '+fmt(o.repeat,1)+' di ritorno stimati')}
 {field('Domanda residua',fmt(o.litres,1)+' L',fmt(o.available,1)+' L liberi in negozio')}
 {field('Venduto in annata',fmt(o.sold,1)+' L',fmt(o.recent,1)+' L nelle ultime 24 ore')}
 {field('Ricavi olio',euro(o.revenue),'Margine lordo '+euro(o.margin))}
 {field('Social e Search · distretto',euro(o.spend),o.spend>0?'Copertura spesa col margine olio '+fmt(100*o.margin/o.spend,1)+'%':'Nessuna spesa in annata')}
 </div>
 {o.offers.map(x=><div key={x.key} className="oe-row" style={{justifyContent:'space-between',flexWrap:'wrap'}}><strong>{compactRef(x.key)||refLabel(x.key)} · {fmt(x.free,1)} L{x.labelBoost?" · Etichetta +6%":""}</strong><span>{x.reason||(x.ratio!==null?'Prezzo '+fmt(100*x.ratio,1)+'% di '+euro(x.ref)+' con qualità e marchio':'')}</span></div>)}
 <span className="oe-meta">{o.next?'Prossimo aggiornamento '+when(o.next)+' · ':''}I clienti privati non sono lead B2B. Domanda condivisa tra negozi del distretto. La spesa pubblicitaria include tutti i prodotti e i canali privati.</span>
 </section>
}
interface Center { district:string; expansion:{running:boolean;to:number;costEur:string;readyAt:string|null;blocked:string|null}|null; oil?:OilPanel|null; id: string; siteId: string; level: number; tenure: string; status: string; capexEur: string; lifeAnnate: number; depreciatedEur: string; readyAt: string; stockPallet: number; usedPallet: number;
  stock: Array<{ lotId: string; referenceKey: string; units: number; reservedUnits?:number; quality: number }>; prices: Array<{ referenceKey: string; unitPriceEur: string; active: boolean; version: number }>; soldUnits: number; revenueEur: string; uncollectedEur: string; stockout: boolean }
interface Retail { levels: Array<{ level: number; areaM2: number; capexEur: number; stockPallet: number; throughputPalletAnnata: number; opexEurAnnata: number }>; buildRealH: number;
  elasticities: { discount: number; premium: number; maxDemandMultiplier: number }; sites: Array<{ siteId: string; district: string; hq: boolean; tenure: string; build: BuildLevel[] }>; centers: Center[]; sales: { message: string; experimental?: boolean; blocked: unknown; references?: Array<{ key: string; contentEur?: number; bomEur?: number; processEur?: number; crefEur?: number; consumerEur?: number | null; blocked: string | null }> }; rules: string[] }
interface WhLot { id: string; reference: string | null; units: number; maxUnits:number }
function RetailPhoto({code}:{code:string}){
 const sku=code.split('|').at(-1)??'';
 const image:Record<string,string>={PK01:'riviera/jar',PK02:'riviera/jar',PK03:'riviera/bucket',PK04:'alpha/drum',PK05:'alpha/bottle',PK06:'alpha/bottle',PK07:'alpha/tin',PK08:'alpha/ibc',PK09:'riviera/pate',PK10:'riviera/pate'};
 return image[sku]?<img className="rv-thumb" alt="" loading="lazy" src={'/oe-'+image[sku]+'.webp'}/>:null;
}
export function RetailPage() {
  const r = useApi<Retail>('/commercial/retail');
  const { refresh } = useSession(); // la liquidità in intestazione cambia con prenotazioni e riscossioni
  const [lvl, setLvl] = useState<Record<string, number>>({}); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null); const [busy, setBusy] = useState(false);
  const [price, setPrice] = useState<Record<string, string>>({});
  const keys = useRef(new Map<string, string>());
  const k = (id: string) => { const x = keys.current.get(id) ?? `retail-${crypto.randomUUID()}`; keys.current.set(id, x); return x; };
  if (r.error && !r.data) return <ErrorState message={r.error.message} onRetry={r.reload} />;
  if (!r.data) return <LoadingState label="Carico il centro vendita" />;
  const d = r.data;
  async function act(id: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setMsg(null);
    try { await fn(); keys.current.delete(id); setMsg({ tone: 'info', text: ok }); r.reload(); await refresh(); } catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Operazione non riuscita') }); } finally { setBusy(false); }
  }
  const dis = busy ? { disabledReason: 'Operazione in corso' } : {};
  return (
    <div className="oe-stack">
      <div className="rv-retail"><img src="/oe-riviera/shop.webp" alt=""/><div><h1>Centro vendita diretta</h1>
      <span>{d.centers.filter(c=>c.status!=='closed'&&c.status!=='building').length} centri operativi · {fmt(d.centers.filter(c=>c.status!=='closed').reduce((n,c)=>n+c.stock.reduce((a,l)=>a+l.units,0),0))} confezioni in stock</span></div>
      <div><small>Incassi da riscuotere · centri aperti</small><strong><Money value={(d.centers.filter(c=>c.status!=='closed'&&c.status!=='building').reduce((s,c)=>s+Math.round(Number(c.uncollectedEur)*100),0)/100).toFixed(2)}/></strong></div></div>
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      {d.centers.filter((c) => c.status !== 'closed').map((c) => {
        const site = d.sites.find((s) => s.siteId === c.siteId);
        return (
          <Card key={c.id} title={`Centro livello ${c.level} · ${c.district ?? site?.district ?? ''} (negozio indipendente)`}>
            {c.status === 'building' ? <StatusLabel state="running" label={`In costruzione fino a ${when(c.readyAt)}`} reason="Liquidità prenotata; pagamento unico e attivazione al completamento" /> : <>
              {c.expansion ? c.expansion.running ? <StatusLabel state="running" label={`Ampliamento L${c.expansion.to} fino a ${when(c.expansion.readyAt!)}`} reason="Il negozio rimane operativo"/> : <Button variant="secondary" disabledReason={c.expansion.blocked??(busy?'Operazione in corso':undefined)} onClick={()=>{const e=c.expansion!;if(window.confirm(`Ampliare il negozio a L${e.to} per ${e.costEur} €? Il negozio rimane operativo durante i lavori.`)){const id=`expand-retail:${c.id}:${c.level}`;void act(id,()=>post(`/commercial/retail/centers/${c.id}/expand`,{expectedLevel:c.level,expectedCostEur:e.costEur},{'Idempotency-Key':k(id)}),'Ampliamento negozio avviato.');}}}>Amplia negozio L{c.expansion.to} · <Money value={c.expansion.costEur}/></Button> : null}
              <section className="oe-grid oe-grid--kpi">
                <KPI label="Venduto" value={{ status: 'available', value: `${fmt(c.soldUnits)} pz` }} period={`ricavi ${c.revenueEur} €`} />
                <KPI label="Incassi da riscuotere" value={{ status: 'available', value: <Money value={c.uncollectedEur} /> }} period="conto 1110" />
                <KPI label="Ammortamento" value={{ status: 'available', value: <Money value={c.depreciatedEur} /> }} period={`su ${c.lifeAnnate} annate`} />
              </section>
              {c.oil && (c.oil.available>0||c.oil.sold>0||c.oil.paid>0||c.stockout)?<OilDashboard o={c.oil}/>:null}
              <CapacityMeter total={c.stockPallet} occupied={c.usedPallet} unit="posti pallet" scope="stock del centro" />
              {c.stockout ? <Banner tone="warning">Stock esaurito: nessuna vendita finché non trasferisci merce. Il marketing non si ferma automaticamente.</Banner> : null}
              {d.sales.experimental ? <>
                <Banner tone="warning" title="Vendita al tick attiva (riferimento sperimentale)">{d.sales.message}</Banner>
                <details><summary>Confronta i prezzi di riferimento</summary><DataTable mobileCards caption="Prezzo di riferimento per confezione" rows={d.sales.references ?? []} rowId={(x) => x.key} emptyMessage="Trasferisci referenze nel centro per vedere il riferimento" columns={[
                  { key: 'r', header: 'Referenza', render: (x) => refLabel(x.key) },
                  { key: 'c', header: 'Contenuto + imballi + lavorazione', align: 'right', render: (x) => (x.crefEur === undefined ? '—' : `${fmt(x.contentEur ?? 0, 2)} + ${fmt(x.bomEur ?? 0, 2)} + ${fmt(x.processEur ?? 0, 2)} = ${fmt(x.crefEur, 2)} €`) },
                  { key: 'p', header: 'Riferimento al consumo', align: 'right', render: (x) => (x.consumerEur ? `${fmt(x.consumerEur, 2)} €` : <StatusLabel state="locked" label="Bloccata" reason={x.blocked ?? ''} />) }]} /></details>
              </> : <LockedAction label="Vendita passiva al tick" kind="parameter" reason={d.sales.message} />}
              <div className="oe-row" style={{ gap: 8 }}><Button onClick={() => void act(`collect:${c.id}`, () => post(`/commercial/retail/centers/${c.id}/collect`, {}, { 'Idempotency-Key': k(`collect:${c.id}`) }), 'Incassi riscossi: trasferiti in liquidità senza nuovo ricavo.')}
                {...(Number(c.uncollectedEur) > 0 ? dis : { disabledReason: 'Nessun incasso da riscuotere' })}>Riscuoti incassi</Button></div>
              <TransferForm center={c} busy={busy} onDone={(t) => { setMsg({ tone: 'info', text: t }); r.reload(); }} onError={(t) => setMsg({ tone: 'warning', text: t })} />
              <DataTable mobileCards searchValue={l=>compactRef(l.referenceKey)+' '+refLabel(l.referenceKey)} caption="Stock del centro" rows={c.stock} rowId={(l) => l.lotId} columns={[
                { key: 'r', header: 'Referenza', render: (l) => <><RetailPhoto code={l.referenceKey}/>{compactRef(l.referenceKey)||refLabel(l.referenceKey)}</> }, { key: 'u', header: 'Confezioni (libere / totali)', align: 'right', render: (l) => `${fmt(l.units-(l.reservedUnits??0))} / ${fmt(l.units)}` }, { key: 'q', header: 'Q', align: 'right', render: (l) => fmt(l.quality, 1) },
                { key: 'p', header: 'Prezzo per confezione', render: (l) => {
                  const cur = c.prices.find((p) => p.referenceKey === l.referenceKey); const id = `${c.id}|${l.referenceKey}`;
                  return <div className="oe-row" style={{ gap: 6 }}><input aria-label={`Prezzo ${refLabel(l.referenceKey)}`} inputMode="decimal" style={{ width: 90 }} value={price[id] ?? cur?.unitPriceEur ?? ''} onChange={(e) => setPrice({ ...price, [id]: e.target.value })} />
                    {c.oil?.offers.find(x=>x.key===l.referenceKey&&x.ref>0)?<Button variant="secondary" onClick={()=>setPrice({...price,[id]:c.oil!.offers.find(x=>x.key===l.referenceKey)!.ref.toFixed(2)})}>Usa riferimento</Button>:null}
                    <Button variant="secondary" onClick={() => void act(id, () => request('PUT', `/commercial/retail/centers/${c.id}/prices`, { referenceKey: l.referenceKey, unitPriceEur: (price[id] ?? cur?.unitPriceEur ?? '').replace(',', '.'), active: true, ...(cur ? { expectedVersion: cur.version } : {}) }), 'Prezzo salvato.')} {...dis}>Salva</Button></div>;
                } }]} />
              <EcommerceCard centerId={c.id} stockRefs={[...new Set(c.stock.map((l) => l.referenceKey))]} />
            </>}
          </Card>
        );
      })}
      <Card title="Apri un centro vendita">
        {d.sites.length ? <DataTable caption={`Distretto di apertura (costruzione in ${d.buildRealH} ore reali, senza SAL)`} rows={d.sites} rowId={(s) => s.siteId} columns={[
          { key: 'd', header: 'Sede', render: (s) => `${s.district}${s.hq ? ' · HQ' : ''}` }, { key: 't', header: 'Titolo', render: (s) => (s.tenure === 'owned' ? 'proprietà' : 'affitto') },
          { key: 'l', header: 'Livello', render: (s) => <select aria-label={`Livello per ${s.district}`} value={lvl[s.siteId] ?? 1} onChange={(e) => setLvl({ ...lvl, [s.siteId]: Number(e.target.value) })}>{s.build.map((b) => <option key={b.level} value={b.level}>{b.level}</option>)}</select> },
          { key: 'p', header: 'Preventivo', render: (s) => { const b = s.build.find((x) => x.level === (lvl[s.siteId] ?? 1))!; return `${formatDecimal(b.capexEur)} € · ammortamento ${formatDecimal(b.depreciationEurAnnata)} €/annata su ${b.lifeAnnate} · gestione ${formatDecimal(b.opexEurAnnata)} €/annata`; } },
          { key: 'a', header: '', render: (s) => { const b = s.build.find((x) => x.level === (lvl[s.siteId] ?? 1))!; const id = `build:${s.siteId}:${b.level}`;
            return b.blocked.length ? <LockedAction label="Avvia costruzione" kind="resource" reason={b.blocked.map((x) => x.message).join(' · ')} />
              : <Button onClick={() => void act(id, () => post('/commercial/retail/centers', { siteId: s.siteId, level: b.level, expectedCapexEur: b.capexEur }, { 'Idempotency-Key': k(id) }), 'Costruzione avviata: liquidità prenotata, pagamento al completamento.')} {...dis}>Avvia costruzione</Button>; } }]} />
          : <EmptyState title="Nessuna sede attiva" kind="no_data" message="Per aprire il primo negozio scegli una sede attiva come riferimento territoriale; il negozio resta indipendente." />}
      </Card>
      <Card title="Livelli del centro (registro commercial.retail)">
        <DataTable caption="Livelli" rows={d.levels} rowId={(l) => String(l.level)} columns={[
          { key: 'l', header: 'Livello', align: 'right', render: (l) => String(l.level) }, { key: 'a', header: 'Area', align: 'right', render: (l) => `${fmt(l.areaM2)} m²` },
          { key: 'c', header: 'Investimento', align: 'right', render: (l) => <Money value={l.capexEur.toFixed(2)} /> }, { key: 's', header: 'Stock', align: 'right', render: (l) => `${fmt(l.stockPallet)} pallet` },
          { key: 't', header: 'Throughput per annata', align: 'right', render: (l) => `${fmt(l.throughputPalletAnnata)} pallet eq.` }, { key: 'o', header: 'Gestione per annata', align: 'right', render: (l) => <Money value={l.opexEurAnnata.toFixed(2)} /> }]} />
        <p className="oe-meta">Domanda e prezzo: elasticità sconto {formatDecimal(String(d.elasticities.discount))}, premium {formatDecimal(String(d.elasticities.premium))}, moltiplicatore massimo {formatDecimal(String(d.elasticities.maxDemandMultiplier))}.</p>
      </Card>
      {d.rules.map((x) => <p key={x} className="oe-meta">{x}</p>)}
    </div>
  );
}

function TransferForm({ center, busy, onDone, onError }: { center: Center; busy: boolean; onDone: (t: string) => void; onError: (t: string) => void }) {
  const inv = useApi<{ lots: WhLot[] }>(`/commercial/retail/centers/${center.id}/warehouse-lots`, [center.usedPallet,center.stock]);
  const [lot, setLot] = useState(''); const [units, setUnits] = useState('');
  const [submitting,setSubmitting]=useState(false);
  const key = useRef<string | null>(null);
  const lots = inv.data?.lots ?? [];
  const selected=lots.find(l=>l.id===lot)??lots[0];
  const max=selected?.maxUnits??0;
  const disabled=busy||submitting||inv.loading||!!inv.error;
  const valid=Number.isInteger(Number(units))&&Number(units)>0&&Number(units)<=max;
  if(inv.error) return <ErrorState message={inv.error.message} onRetry={inv.reload}/>;
  if(inv.loading && !inv.data) return <LoadingState label="Calcolo merce conferibile"/>;
  if (!selected) return <p className="oe-meta">Nessun lotto confezionato nei magazzini attivi del distretto da trasferire.</p>;
  async function go() {
    if(!selected||!valid||disabled)return;
    setSubmitting(true); key.current ??= `retail-tr-${crypto.randomUUID()}`;
    try { await post(`/commercial/retail/centers/${center.id}/transfer`, { lotId: selected.id, units: Number(units) }, { 'Idempotency-Key': key.current }); key.current = null; setUnits(''); inv.reload(); onDone('Merce trasferita al negozio (stesso distretto).'); }
    catch (e) { inv.reload(); onError(msgOf(e, 'Trasferimento non riuscito')); }
    finally {setSubmitting(false);}
  }
  return (
    <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
      <label className="oe-field">Lotto dei magazzini del distretto<select disabled={disabled} value={selected.id} onChange={(e) => {setLot(e.target.value);setUnits('');key.current=null;}}>{lots.map((l) => <option key={l.id} value={l.id}>{`${refLabel(l.reference ?? '')} · ${fmt(l.units)} pz liberi`}</option>)}</select></label>
      <label className="oe-field">Confezioni<input aria-label="Confezioni da trasferire" type="number" min={1} max={max} step={1} disabled={disabled} value={units} onChange={(e) => {setUnits(e.target.value);key.current=null;}} style={{ width: 100 }} /></label>
      <Button variant="secondary" disabledReason={disabled?'Operazione in corso':max===0?'Centro pieno o nessuna confezione libera':undefined} onClick={()=>{setUnits(String(max));key.current=null;}}>Max conferibile ({fmt(max)})</Button>
      <Button variant="secondary" onClick={() => void go()} {...(disabled || !valid ? { disabledReason: disabled ? 'Operazione in corso' : `Indica una quantità intera fino a ${fmt(max)}` } : {})}>Trasferisci al centro</Button>
    </div>
  );
}
