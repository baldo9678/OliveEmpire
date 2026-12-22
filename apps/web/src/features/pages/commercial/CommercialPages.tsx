import { StockArt } from '../warehouse/StockArt';
import { economicScenario } from './economic-math';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';
import { FairButton } from './CommercialS03Pages';

/**
 * M07-S01 — Commerciale (OE-006), Catalogo commerciale (OE-025), Campagne marketing (OE-026). Dati, regole e blocchi dal
 * server: nessuna domanda, cliente o vendita inventati (bacino P0-15 approvato), autorizzazione delle campagne bloccata dall'acquisizione non implementata.
 */
const fmt = (n: number, d = 0) => formatDecimal(n.toFixed(d));
const pct = (n: number, d = 1) => `${formatDecimal((n * 100).toFixed(d))}%`;
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
interface Blocked { reason: string; key?: string; message: string }

// ------------------------------------------------------------------------------------------------ OE-006
interface Bound { small: number; medium: number; large: number; minTotal: number; maxTotal: number }
interface Overview { company: { commercial11C?:boolean; districts: string[]; rep: number; brand: number }; catalog: { active: number; total: number }; revenueEur: string;
  demand: { perDistrict: Array<{ district: string; types: Array<{ type: string; prospects: number; oilL: Bound | null; tableKg: Bound | null }> }>; blocked: Blocked | null; unit: string;
    pool: { customers: number; oilL: number; tableKg: number; types: Array<{ type: string; customers: number; shares: number[]; counts: { small: number; medium: number; large: number }; oilL: number; tableKg: number; channel: string | null }> } };
  channels: Array<{ id: string; commission: number }>; geoFactors: number[]; sections: Array<{ id: string; label: string; href?: string; status: string; reason?: string }>; rules: string[] }
const range = (b: Bound | null, u: string) => (b ? `${fmt(b.minTotal)}–${fmt(b.maxTotal)} ${u}` : '—');
export function CommercialPage() {
  const o = useApi<Overview>('/commercial/overview');
  const [district, setDistrict] = useState('');
  if (o.error && !o.data) return <ErrorState message={o.error.message} onRetry={o.reload} />;
  if (!o.data) return <LoadingState label="Carico il commerciale" />;
  const d = o.data; const sel = d.demand.perDistrict.find((x) => x.district === (district || d.company.districts[0])) ?? null;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Commerciale</h1><p className="oe-meta">Bacini, catalogo, canali e campagne · reputazione {d.company.rep} · brand {d.company.brand}</p></div>
        <div className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}><Link to="/commerciale/catalogo">Catalogo</Link><Link to="/commerciale/campagne">Marchio, etichette e campagne</Link></div></div>
      <RetailMarketingCard/>
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Referenze attive" value={{ status: 'available', value: `${d.catalog.active} di ${d.catalog.total}` }} period="catalogo aziendale" />
        <KPI label="Ricavi registrati" value={{ status: 'available', value: <Money value={d.revenueEur} /> }} period="conti 4000–4200" />
        <KPI label="Bacino del distretto" value={{ status: 'available', value: `${fmt(d.demand.pool.customers)} clienti` }} period={`${fmt(d.demand.pool.oilL)} L olio · ${fmt(d.demand.pool.tableKg)} kg olive per annata`} />
        <KPI label="Reputazione" value={{ status: 'available', value: String(d.company.rep) }} period="iniziale del registro" />
      </section>
      <Card title="Aree commerciali">
        <div className="oe-trade-grid">{d.sections.map(s=><article className="oe-trade-card" key={s.id}><h3>{s.label}</h3>{s.status==='available'?<StatusLabel state="completed" label="Disponibile"/>:<StatusLabel state="locked" label="Bloccata" reason={s.reason}/>}{s.reason?<p>{s.reason}</p>:null}{s.href?<Link to={s.href}>Apri area</Link>:null}</article>)}</div><details><summary>Registro delle aree</summary><DataTable caption="Aree" rows={d.sections} rowId={(s) => s.id} columns={[
          { key: 'l', header: 'Area', render: (s) => (s.href ? <Link to={s.href}>{s.label}</Link> : s.label) },
          { key: 's', header: 'Stato', render: (s) => (s.status === 'available' ? <StatusLabel state="completed" label="Disponibile" /> : <StatusLabel state="locked" label="Bloccata" reason={s.reason} />) },
          { key: 'r', header: 'Motivo', render: (s) => s.reason ?? '—' },
        ]} /></details>
      </Card>
      <Card title="Bacino di domanda per distretto">
        {d.company.districts.length ? <>
          <label className="oe-field">Distretto<select value={district || d.company.districts[0]} onChange={(e) => setDistrict(e.target.value)}>{d.company.districts.map((x) => <option key={x}>{x}</option>)}</select></label>
          <DataTable caption={`Bacino per distretto e annata (${d.demand.unit}): clienti interi per taglia e fabbisogno annuo; condiviso da tutte le aziende, nessun riporto`} rows={d.demand.pool.types} rowId={(t) => t.type} columns={[
            { key: 't', header: 'Tipo di cliente', render: (t) => t.type }, { key: 'n', header: 'Clienti', align: 'right', render: (t) => fmt(t.customers) },
            { key: 'q', header: 'Piccoli / medi / grandi', align: 'right', render: (t) => `${fmt(t.counts.small)} / ${fmt(t.counts.medium)} / ${fmt(t.counts.large)}` },
            { key: 'o', header: 'Olio annuo', align: 'right', render: (t) => (t.oilL ? `${fmt(t.oilL)} L` : '—') }, { key: 'k', header: 'Olive annue', align: 'right', render: (t) => `${fmt(t.tableKg)} kg` },
            { key: 'c', header: 'Canale', render: (t) => t.channel ?? '—' },
          ]} />
          {sel ? <p className="oe-meta">Distretto {sel.district}: stesso bacino per ogni azienda, mai moltiplicato. Privati condivisi tra vendita diretta ed e-commerce.</p> : null}
        </> : <EmptyState title="Nessun distretto" kind="no_data" message="Il bacino si riferisce ai distretti in cui l’azienda ha terreni o sedi." />}
      </Card>
      <Card title="Canali e commissioni">
        <DataTable caption="Commissioni di canale (registro)" rows={d.channels} rowId={(c) => c.id} columns={[{ key: 'c', header: 'Canale', render: (c) => c.id }, { key: 'p', header: 'Commissione', align: 'right', render: (c) => pct(c.commission) }]} />
      </Card>
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-025
interface Segment { segment: string; eligible: boolean; reasons: string[]; audienceFraction: number; byChannel: Array<{ channel: string; wtpMedianEurL: number; probability: number | null }> }
interface ReferenceEstimate { blocked: string | null; contentEur?: number; bomEur?: number; processEur?: number; prepEcommerceEur?: number; open?: string[]; rows: Array<{ channel: string; paymentH?: number | null; costEur: number | null; priceEur: number | null; commission: number | null; breakEvenEur: number | null; netRevenueEur: number | null; contributionEur: number | null; note: string }> }
interface DemandDistrict { district: string; season: number; generated: boolean; rows: Array<{type:string; size:string; oilLeftL:string; tableLeftKg:string}> }
interface Ref { key: string; cultivar: string; method: string; product: string; formatId: string; formatLabel: string; netPerUnit: number; b2bColloUnits?: number; unit: string; oil: boolean;
  allowedChannels: Array<{ id: string; label: string; commission: number | null; referenceMargin: number | null }>; stock: { units: number; freeUnits: number; bestQ: number; cls: string | null } | null;
  item: { id: string; status: string; unitPriceEur: string; horecaPriceEur?: string|null; distributorPriceEur?: string|null; channels: string[]; version: number; b2bReadyFrom?: string | null } | null; activatable: boolean; blockedReason: string | null;
  fulfillment: 'ready' | 'on_order'; harvestWindow?:{start:string;end:string}|null; productionUnits:number; referenceEstimate: ReferenceEstimate;
  compatibility: { segments: Segment[]; tableReferenceEurKg: number | null; note: string | null } }
export function CatalogPage() {
  const [f, setF] = useState({ product: '', onlyReal: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const c = useApi<{ oilClients?:{horeca:number;bulk:number;next:string|null;rejected:number}; references: Ref[]; rules: string[]; demand: DemandDistrict[]; orderTimingEnabled?: boolean }>(`/commercial/catalog${qs ? `?${qs}` : ''}`, [qs]);
  const [limit,setLimit]=useState(24);
  const [search,setSearch] = useState(''); const [assistantKey,setAssistantKey] = useState('');
  const [edit, setEdit] = useState<Ref | null>(null); const editRef = useRef<HTMLElement | null>(null);
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico il catalogo" />;
  const all = c.data.references;
  const rows = all.filter(r => `${r.cultivar} ${r.method} ${r.product} ${r.formatLabel} ${r.formatId}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const selected = rows.find(r => r.key === assistantKey);
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Catalogo commerciale</h1><p className="oe-meta">Pianifica il catalogo prima di acquistare o produrre. Disponibilità e offerta restano separate.</p></div><div className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}><Link to="/commerciale/catalogo/certificazioni/bio-dop">Certificazioni BIO e DOP</Link><Link to="/commerciale/catalogo/certificazioni/commerciali">Certificazioni commerciali</Link><Link to="/commerciale">Torna al commerciale</Link></div></div>
      <FilterBar filters={[{ id: 'product', label: 'Prodotto', value: f.product, options: [{ value: '', label: 'Tutti' }, { value: 'oil', label: 'Olio' }, { value: 'table', label: 'Olive da mensa' }] },
        { id: 'onlyReal', label: 'Referenze', value: f.onlyReal, options: [{ value: '1', label: 'Con prodotto reale o in catalogo' }, { value: '', label: 'Tutte quelle del registro' }] }]}
        onChange={(id, value) => setF({ ...f, [id]: value })} onReset={() => setF({ product: '', onlyReal: '' })} resultCount={rows.length} scopeLabel="registro packaging.allowed_channels_by_reference" />
      <div className="oe-row" style={{gap:10,flexWrap:'wrap'}}>
        <Button variant="secondary" onClick={()=>{setF({product:'oil',onlyReal:''});setSearch('');setLimit(100)}}>Olio B2B</Button>
        <Button variant="secondary" onClick={()=>{setF({product:'oil',onlyReal:''});setSearch('PK07')}}>Latte 5 L</Button>
        <Button variant="secondary" onClick={()=>{setF({product:'oil',onlyReal:''});setSearch('PK08')}}>IBC 1.000 L</Button>
      </div>
      {f.product==='oil'&&c.data.oilClients?<Card title="Clienti olio nei distretti serviti"><p>{c.data.oilClients.horeca} ristoranti e hotel · {c.data.oilClients.bulk} distributori e grossisti</p>
      <p>{c.data.oilClients.next?'Prossima finestra B2B · '+new Date(c.data.oilClients.next).toLocaleString('it-IT'):'Nessuna finestra in coda. Salva una referenza B2B attiva.'} · Rifiuti sul prezzo nelle ultime 24 h con olio in prima riga: {c.data.oilClients.rejected}</p>
      <p className="oe-meta">Attiva il canale nella referenza. HoReCa da 250 € per ordine, latte in colli da 4. Per gli IBC basta un contenitore pieno. Gli ordini iniziano dalla seconda annata.</p></Card>:null}
      <Card title="Assistente commerciale — prima di produrre">
        <label className="oe-field">Cerca cultivar, prodotto o formato<input value={search} onChange={e => setSearch(e.target.value)} placeholder="Es. Nocellara PK06" /></label>
        <label className="oe-field">Confronta una referenza<select value={selected?.key ?? ''} onChange={e => setAssistantKey(e.target.value)}><option value="">Scegli una referenza dal Balance</option>{rows.map(r => <option key={r.key} value={r.key}>{r.cultivar} · {r.method} · {r.product} · {r.formatLabel}</option>)}</select></label>
        {selected ? <><ReferencePanel r={selected} /><EconomicComparator selected={selected} references={all} demand={c.data.demand} /><Button variant="secondary" onClick={e => { editRef.current=e.currentTarget; setEdit(selected); }}>Configura referenza</Button></> : null}
      </Card>
      {edit ? <CatalogItemDialog timingEnabled={!!c.data.orderTimingEnabled} r={edit} onClose={() => setEdit(null)} onDone={c.reload} returnFocusRef={editRef} /> : null}
      {rows.length ? <><div className="oe-trade-grid">{rows.slice(0,limit).map(r=><article className="oe-trade-card" key={r.key}><StockArt product={r.oil?'OIL':'TABLE_OLIVES'} format={r.formatId}/><h3>{r.cultivar} · {r.product}</h3><span>{r.method} · {r.formatLabel}</span><strong className="oe-trade-price">{r.item?r.formatId==='PK04'?`Distributore: ${formatDecimal(r.item.distributorPriceEur??r.item.unitPriceEur)} €/fusto`:`Base/Retail: ${formatDecimal(r.item.unitPriceEur)} €/pz`:'Prezzo da configurare'}</strong>{r.item&&r.item.channels.includes('HoReCa')?<span>HoReCa: {formatDecimal(r.item.horecaPriceEur??r.item.unitPriceEur)} €/pz</span>:null}{r.formatId!=='PK04'&&r.item&&r.item.channels.includes('distributore')?<span>Distributore: {formatDecimal(r.item.distributorPriceEur??r.item.unitPriceEur)} €/pz</span>:null}{r.b2bColloUnits!=null&&r.allowedChannels.some(c=>['HoReCa','distributore'].includes(c.id))?<span>Collo B2B: {r.b2bColloUnits} pz</span>:null}<span>{r.fulfillment==='ready'?'Pronta consegna':'Su ordinazione (da verificare)'}</span>{r.item?.b2bReadyFrom?<span>Disponibilità B2B programmata: {new Date(r.item.b2bReadyFrom).toLocaleString('it-IT')}</span>:null}<span>{r.stock?`${fmt(r.stock.freeUnits)} pz liberi · Q ${fmt(r.stock.bestQ,1)}`:'Nessuna giacenza reale'} · {fmt(r.productionUnits)} pz in produzione</span><span>{r.item?r.item.channels.join(', '):r.allowedChannels.map(x=>x.id).join(', ')}</span><span>{r.item?.status==='active'?'Attiva':r.item?'Disattiva':r.activatable?'Attivabile':'Non attivabile'}</span>{r.blockedReason?<p>{r.blockedReason}</p>:null}<details><summary>Stime economiche per canale</summary><ReferencePanel r={r}/></details><Button onClick={e=>{editRef.current=e.currentTarget;setEdit(r);}} {...(!r.activatable&&!r.item?{disabledReason:r.blockedReason??'Non attivabile'}:{})}>{r.item?'Modifica':'Attiva'}</Button></article>)}</div>{rows.length>limit?<Button variant="secondary" onClick={()=>setLimit(n=>n+24)}>Mostra altre referenze ({rows.length-limit} rimanenti)</Button>:null}<details><summary>Tabella tecnica completa</summary><DataTable caption="Referenze" rows={rows} rowId={(r) => r.key} columns={[
        { key: 'r', header: 'Referenza', render: (r) => `${r.cultivar} · ${r.method} · ${r.product} · ${r.formatLabel}` },
        { key: 's', header: 'Prodotto reale', align: 'right', render: (r) => (r.stock ? `${fmt(r.stock.freeUnits)} pz liberi · Q ${fmt(r.stock.bestQ, 1)}${r.stock.cls ? ` ${r.stock.cls}` : ''}` : '—') },
        { key: 'f', header: 'Disponibilità', render: (r) => `${r.fulfillment === 'ready' ? 'Pronta consegna (stock libero)' : 'Su ordinazione (da verificare)'}${r.productionUnits>0 ? ` · ${formatDecimal(String(r.productionUnits))} pz in produzione` : ''}` },
        { key: 'p', header: 'Prezzo base / fusto', align: 'right', render: (r) => (r.item ? `${formatDecimal(r.formatId==='PK04'?r.item.distributorPriceEur??r.item.unitPriceEur:r.item.unitPriceEur)} €/${r.formatId==='PK04'?'fusto':'pz'}` : '—') },
        { key: 'c', header: 'Canali', render: (r) => (r.item ? r.item.channels.join(', ') : r.allowedChannels.map((x) => x.id).join(', ')) },
        { key: 'g', header: 'Segmenti idonei', render: (r) => (r.oil ? (r.compatibility.segments.length ? r.compatibility.segments.filter((s) => s.eligible).map((s) => s.segment).join(', ') || 'nessuno' : '—') : r.compatibility.tableReferenceEurKg ? `riferimento sfuso ${formatDecimal(String(r.compatibility.tableReferenceEurKg))} €/kg` : '—') },
        { key: 't', header: 'Stato', render: (r) => (r.item?.status === 'active' ? <StatusLabel state="running" label="Attiva" /> : r.item ? <StatusLabel state="unavailable" label="Disattiva" /> : r.activatable ? <StatusLabel state="ready" label="Attivabile" /> : <StatusLabel state="locked" label="Non attivabile" reason={r.blockedReason ?? undefined} />) },
        { key: 'a', header: '', render: (r) => <Button variant="secondary" onClick={(e) => { editRef.current = e.currentTarget; setEdit(r); }} {...(!r.activatable && !r.item ? { disabledReason: r.blockedReason ?? 'Non attivabile' } : {})}>{r.item ? 'Modifica' : 'Attiva'}</Button> },
      ]} /></details></> : <EmptyState title="Nessuna referenza" kind="no_data" message="Modifica i filtri per vedere le referenze previste dal Balance, anche senza giacenze." />}
      {c.data.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}
function ReferencePanel({r, price}: {r: Ref; price?: number}) {
  const e = r.referenceEstimate;
  const eur = (v: number | null | undefined) => v == null ? '—' : `${formatDecimal(v.toFixed(4))} €`;
  if (!e || e.blocked) return <Banner tone="info">{e?.blocked ?? 'Riferimento non disponibile'}</Banner>;
  return <div className="oe-stack">
    <p className="oe-meta">Per confezione, qualità di riferimento del Balance: contenuto {eur(e.contentEur)} · imballaggio {eur(e.bomEur)} · processo {eur(e.processEur)}. Non sono costi storici o preventivi esecutivi.</p>
    <DataTable mobileCards caption="Confronto canali (€/confezione)" rows={e.rows} rowId={x=>x.channel} columns={[
      {key:'ch',header:'Canale',render:x=>x.channel}, {key:'p',header:'Prezzo rif.',render:x=>eur(x.priceEur)},
      {key:'c',header:'Costo rif.',render:x=>eur(x.costEur)}, {key:'b',header:'Pareggio rif.',render:x=>eur(x.breakEvenEur)},
      {key:'n',header:'Ricavo netto commissione',render:x=>eur(price && x.commission !== null ? price*(1-x.commission) : x.netRevenueEur)},
      {key:'m',header:'Margine contributivo stimato',render:x=>eur(price && x.commission !== null && x.costEur !== null ? price*(1-x.commission)-x.costEur : x.contributionEur)},
      {key:'note',header:'Ipotesi',render:x=>x.note}]} />
    <p className="oe-meta">Trasporto, imposte, sconti effettivi, capitale, tempi e domanda non sono inclusi se non quantificati dal motore. Nessun preordine vincolante o vendita automatica creati qui.</p>
  </div>;
}
function EconomicComparator({selected,references,demand}: {selected:Ref; references:Ref[]; demand:DemandDistrict[]}) {
  const [quantity,setQuantity]=useState('1000'); const [customPrice,setCustomPrice]=useState(''); const [extra,setExtra]=useState('0');
  const [district,setDistrict]=useState('');
  const d=demand.find(x=>x.district===(district||demand[0]?.district));
  const q=Number(quantity), ex=Number(extra), custom=customPrice.trim()===''?null:Number(customPrice);
  const valid=Number.isFinite(q)&&q>0&&q<=1e9&&Number.isFinite(ex)&&ex>=0&&ex<=1e12&&(custom===null||(Number.isFinite(custom)&&custom>0&&custom<=1e9));
  const candidates=references.filter(r=>r.cultivar===selected.cultivar&&r.method===selected.method&&r.product.replace(/ GDO$/,'')===selected.product.replace(/ GDO$/,'')&&r.unit===selected.unit);
  const rows=valid?candidates.flatMap(r=>r.referenceEstimate?.rows.flatMap(ch=>{
    const e=r.referenceEstimate; if(e.contentEur===undefined||ch.costEur===null) return [];
    const scenario=economicScenario({quantity:q,net:r.netPerUnit,content:e.contentEur,conversion:Math.max(0,ch.costEur-e.contentEur),commission:ch.commission,price:r.key===selected.key&&custom!==null?custom:ch.priceEur,extra:ex});
    return scenario?[{key:r.key+'|'+ch.channel,format:r.formatLabel,channel:ch.channel,paymentH:ch.paymentH??null,...scenario}]:[];
  })??[]):[];
  const eur=(v:number|null)=>v===null?'—':`${fmt(v,2)} €`;
  const left=d?.generated?d.rows.reduce((a,r)=>a+Number(selected.oil?r.oilLeftL:r.tableLeftKg),0):null;
  return <div className="oe-stack"><h3>Comparatore economico — stessa materia prima sfusa</h3>
    <p className="oe-meta">Scenari alternativi, non cumulabili: stessa cultivar, metodo e prodotto. Quantità intere di confezioni, prezzi e costi di riferimento; nessuna verifica esecutiva di scorte o impianti. Il costo incrementale esclude il valore dello sfuso e non equivale al fabbisogno finanziario effettivo.</p>
    <label className="oe-field">Quantità sfusa ({selected.unit})<input type="number" min="0.001" value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
    <label className="oe-field">Prezzo ipotizzato per confezione della referenza selezionata (facoltativo)<input type="number" min="0.0001" value={customPrice} onChange={e=>setCustomPrice(e.target.value)}/></label>
    <label className="oe-field">Costi ulteriori ipotizzati per scenario (€)<input type="number" min="0" value={extra} onChange={e=>setExtra(e.target.value)}/></label>
    <label className="oe-field">Distretto per domanda residua<select value={d?.district??''} onChange={e=>setDistrict(e.target.value)}>{demand.map(x=><option key={x.district} value={x.district}>{x.district}</option>)}</select></label>
    <p className="oe-meta">{left===null?'Bacino residuo non disponibile (non inizializzato).':`Domanda residua condivisa annata ${d?.season}: ${fmt(left,2)} ${selected.unit}. Tutti i tipi di clienti, non domanda della singola referenza né vendite garantite.`}</p>
    {!valid?<Banner tone="info">Inserisci quantità positiva e costi/prezzo validi.</Banner>:<DataTable mobileCards caption="Alternative di confezionamento e canale" rows={rows} rowId={r=>r.key} columns={[
      {key:'f',header:'Formato / canale',render:r=>`${r.format} · ${r.channel}`},{key:'u',header:'Pezzi / residuo',render:r=>`${fmt(r.units)} / ${fmt(r.residual,3)} ${selected.unit}`},
      {key:'m',header:'Valore sfuso rif.',render:r=>eur(r.material)},{key:'i',header:'Costi aggiuntivi',render:r=>eur(r.incremental)},{key:'g',header:'Ricavi lordi',render:r=>eur(r.gross)},{key:'fee',header:'Commissione',render:r=>eur(r.fee)},
      {key:'b',header:'Pareggio €/pz',render:r=>eur(r.breakEven)},{key:'c',header:'Contributo stimato',render:r=>eur(r.contribution)},{key:'p',header:'Margine',render:r=>r.margin===null?'—':pct(r.margin)},{key:'h',header:'Incasso dalla partenza',render:r=>r.paymentH===null?'—':`${fmt(r.paymentH,1)} h reali`}]} />}
    <p className="oe-meta">Prezzi mancanti restano non calcolabili. Costi di trasporto, agente, investimenti, imposte e tempi di produzione non inclusi salvo ipotesi esplicite; nessun costo non normato viene inventato.</p>
  </div>;
}
function CatalogItemDialog({ r, timingEnabled, onClose, onDone, returnFocusRef }: { r: Ref; timingEnabled:boolean; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [readyFrom,setReadyFrom]=useState(()=>{if(!r.item?.b2bReadyFrom)return '';const d=new Date(r.item.b2bReadyFrom);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);});
  const ibc=r.formatId==='PK08';const drum = ibc||r.formatId === 'PK04';
  const [price, setPrice] = useState(r.item?.unitPriceEur ? Number(drum ? r.item.distributorPriceEur ?? r.item.unitPriceEur : r.item.unitPriceEur).toFixed(4) : '');
  const [hp,setHp]=useState(r.item?.horecaPriceEur??''); const [dp,setDp]=useState(r.item?.distributorPriceEur??'');
  const [channels, setChannels] = useState<string[]>(r.item?.channels ?? r.allowedChannels.map((c) => c.id));
  const [status, setStatus] = useState<'active' | 'inactive'>(r.item?.status === 'inactive' ? 'inactive' : 'active');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null);
  const perUnit = Number(price) > 0 && r.netPerUnit > 0 ? Number(price) / r.netPerUnit : null;
  async function save() {
    setBusy(true); setErr(null);
    try { await post('/commercial/catalog/items', { referenceKey: r.key, status, unitPriceEur: Number(price).toFixed(4), ...(hp?{horecaPriceEur:Number(hp).toFixed(4)}:{}), ...(drum?{distributorPriceEur:Number(price).toFixed(4)}:dp?{distributorPriceEur:Number(dp).toFixed(4)}:{}), channels, ...(timingEnabled?{b2bReadyFrom:readyFrom?new Date(readyFrom).toISOString():null}:{}), ...(r.item ? { expectedVersion: r.item.version } : {}) }); setDone(status === 'active' ? 'Referenza attiva nel catalogo.' : 'Referenza disattivata.'); onDone(); }
    catch (e) { setErr(msgOf(e, 'Salvataggio non riuscito')); } finally { setBusy(false); }
  }
  const seg = r.compatibility.segments;
  return (
    <ConfirmDialog open title="Referenza di catalogo" object={`${r.cultivar} · ${r.method} · ${r.product} · ${r.formatLabel}`} confirmLabel={done ? 'Salvata' : 'Salva'} cancelLabel="Chiudi" submitting={busy} onConfirm={() => void save()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={done ? done : !(Number(price) > 0) ? 'Prezzo positivo obbligatorio' : !channels.length ? 'Almeno un canale' : status === 'active' && !r.activatable ? (r.blockedReason ?? 'Non attivabile') : undefined}
      summary={<div className="oe-stack">
        <label className="oe-field">Stato<select value={status} onChange={(e) => { setStatus(e.target.value as 'active' | 'inactive'); setDone(null); }}><option value="active">attiva</option><option value="inactive">disattiva</option></select></label>
        {timingEnabled&&r.harvestWindow?<p className="oe-meta">Finestra raccolta dei tuoi terreni (annata corrente): {new Date(r.harvestWindow.start).toLocaleString('it-IT')} – {new Date(r.harvestWindow.end).toLocaleString('it-IT')}. Non è la data di fine trasformazione.</p>:null}
        {timingEnabled&&r.allowedChannels.some(c=>['HoReCa','distributore'].includes(c.id))?<><label className="oe-field">Disponibilità prevista B2B (facoltativa, data e ora locali)<input type="datetime-local" value={readyFrom} onChange={e=>{setReadyFrom(e.target.value);setDone(null);}}/></label><p className="oe-meta">Puoi ricevere ordini prima della raccolta: il termine di spedizione parte dalla data prevista, o dall’accettazione se successiva. Indica quando prevedi che il prodotto sia pronto, includendo trasformazione e maturazione. Non modifica ordini già ricevuti. Lascia vuoto per ordini ordinari, oppure disattiva la referenza se non vuoi offerte.</p></>:null}
        <label className="oe-field">{ibc?'Prezzo per IBC da 1.000 L (€)':drum?'Prezzo distributore per fusto (150 kg) (€)':r.allowedChannels.some(c=>['diretta','ecommerce'].includes(c.id))?'Prezzo unitario Retail / e-commerce (€)':'Prezzo unitario base (€)'}<input type="number" min={0.01} step={0.01} value={price} onChange={(e) => { setPrice(e.target.value); setDone(null); }} /></label>
        {r.allowedChannels.some(c=>c.id==='HoReCa')?<label className="oe-field">Prezzo unitario HoReCa €/pz<input type="number" min="0.0001" step="0.0001" value={hp} onChange={e=>{setHp(e.target.value);setDone(null);}}/></label>:null}
        {!drum&&r.allowedChannels.some(c=>c.id==='distributore')?<label className="oe-field">Prezzo unitario distributore €/pz<input type="number" min="0.0001" step="0.0001" value={dp} onChange={e=>{setDp(e.target.value);setDone(null);}}/></label>:null}
        {r.oil&&r.referenceEstimate.rows.some(x=>x.priceEur&&['HoReCa','distributore'].includes(x.channel))?<div className="oe-row" style={{gap:8,flexWrap:'wrap'}}>{r.referenceEstimate.rows.filter(x=>x.priceEur&&['HoReCa','distributore'].includes(x.channel)).map(x=><Button key={x.channel} variant="secondary" onClick={()=>{const val=x.priceEur!.toFixed(2);if(ibc)setPrice(val);else if(x.channel==='HoReCa')setHp(val);else setDp(val);setDone(null)}}>Usa {x.channel} · {fmt(x.priceEur!,2)} €</Button>)}</div>:null}
        {r.oil && r.allowedChannels.some(c=>c.id==='HoReCa')?<p className="oe-meta"><strong>Olio · HoReCa</strong> Una sola referenza basta. I formati condividono la domanda in litri del cliente. Prezzo, colli e rete commerciale incidono sugli ordini.</p>:null}
        <p className="oe-meta">{ibc?'Solo grossisti e distributori, minimo 1 IBC. Riempi da una cisterna inox in Magazzino.':drum?'Un solo listino distributore. Minimo 50 fusti, anche misti.':'Prezzi per confezione: il cliente usa il listino del proprio canale. Se attivi HoReCa e distributore, imposta il secondo più basso. Il prezzo base resta il riferimento per i canali senza listino dedicato.'} I vecchi ordini non cambiano.</p>
        {r.b2bColloUnits!=null&&!drum&&r.allowedChannels.some(c=>['HoReCa','distributore'].includes(c.id))?<p className="oe-meta">Collo B2B: {r.b2bColloUnits} pz ({fmt(r.b2bColloUnits*r.netPerUnit,2)} {r.unit}). Ordini in multipli interi del collo, senza acquistare cartoni.</p>:null}
        <fieldset className="oe-field"><legend>Canali ammessi</legend>{r.allowedChannels.map((c) => (
          <label key={c.id} style={{ display: 'block' }}><input type="checkbox" checked={channels.includes(c.id)} onChange={(e) => { setChannels(e.target.checked ? [...channels, c.id] : channels.filter((x) => x !== c.id)); setDone(null); }} /> {c.label}{c.commission !== null ? ` · commissione ${pct(c.commission)}` : ''}</label>))}</fieldset>
        <ReferencePanel r={r} {...(Number(price)>0 ? {price:Number(price)} : {})} />
        {perUnit ? <p className="oe-meta">Prezzo unitario {formatDecimal(perUnit.toFixed(4))} €/{r.unit}.</p> : null}
        {r.oil && seg.length ? <QuoteSummary state="ready" lines={seg.map((s) => ({ label: `${s.segment}${s.eligible ? '' : ` — non idoneo (${s.reasons.join('; ')})`}`, quantity: s.byChannel.map((b) => `${b.channel}: WTP ${formatDecimal(b.wtpMedianEurL.toFixed(2))} €/L${b.probability !== null ? `, Pr ${pct(b.probability, 0)}` : ''}`).join(' · ') || '—', unit: '' }))}
          warnings={['Stime dal registro (oil.blend): non sono vendite né ordini.', 'Le probabilità si aggiornano al salvataggio del prezzo.']} /> : null}
        {r.compatibility.note ? <Banner tone="info">{r.compatibility.note}</Banner> : null}
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-026
interface Plan { preview: { kind: string; poolProspects: number; reachFraction: number; clicks: number; spendEur: number; avgCpcEur: number; marginalCpcEur: number; conversionRate: number; expectedConversions: number; saturated: boolean };
  durationAnnate: number | null; aovReferenceEur: number | null; geoFactors: number[]; blocked: string[]; authorize: { message: string }; rules: string[] }
export function CampaignsPage() {
  const o = useApi<Overview>('/commercial/overview');
  const [kind, setKind] = useState<'social' | 'search'>('social'); const [budget, setBudget] = useState('1000'); const [district, setDistrict] = useState(''); const [geo, setGeo] = useState<number | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null); const [err, setErr] = useState<string | null>(null);
  if (o.error && !o.data) return <ErrorState message={o.error.message} onRetry={o.reload} />;
  if (!o.data) return <LoadingState label="Carico le campagne" />;
  const ds = o.data.company.districts; const dist = district || ds[0] || '';
  const geoIdx = geo ?? Math.max(0, o.data.geoFactors.indexOf(1)); // il valore 1 del registro come riferimento iniziale
  async function preview() { setErr(null); try { setPlan(await post<Plan>('/commercial/campaigns/preview', { kind, budgetEur: Number(budget), district: dist, geoIndex: geoIdx })); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Campagne marketing</h1><p className="oe-meta">Preventivo Social e Search sul bacino del distretto: costo crescente con la quota raggiunta.</p></div><div className="oe-row" style={{ gap: 12 }}><FairButton /><Link to="/commerciale">Torna al commerciale</Link></div></div>
      <RetailMarketingCard/>
      {!o.data.company.commercial11C ? <>
      <Card title="Configura campagna">
        <div className="oe-stack">
          <label className="oe-field">Tipo<select value={kind} onChange={(e) => { setKind(e.target.value as 'social' | 'search'); setPlan(null); }}><option value="social">Social</option><option value="search">Search</option></select></label>
          <label className="oe-field">Distretto<select value={dist} onChange={(e) => { setDistrict(e.target.value); setPlan(null); }}>{ds.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="oe-field">Budget (€)<input type="number" min={0} step={50} value={budget} onChange={(e) => { setBudget(e.target.value); setPlan(null); }} /></label>
          <label className="oe-field">Fattore geografico (registro)<select value={geoIdx} onChange={(e) => { setGeo(Number(e.target.value)); setPlan(null); }}>{o.data.geoFactors.map((g, i) => <option key={i} value={i}>{formatDecimal(String(g))}</option>)}</select></label>
          <div><Button variant="secondary" onClick={() => void preview()} {...(!dist ? { disabledReason: 'Serve un distretto con presenza aziendale' } : {})}>Calcola preventivo</Button></div>
          {err ? <Banner tone="warning">{err}</Banner> : null}
          {plan ? <QuoteSummary state="ready" lines={[
            { label: 'Pubblico del bacino', quantity: String(plan.preview.poolProspects), unit: 'prospect' },
            { label: 'Quota raggiunta', quantity: pct(plan.preview.reachFraction), unit: '' },
            { label: 'Click', quantity: String(plan.preview.clicks), unit: '' },
            { label: 'Spesa effettiva', amount: plan.preview.spendEur.toFixed(2) },
            { label: 'CPC medio · marginale', quantity: `${formatDecimal(plan.preview.avgCpcEur.toFixed(4))} · ${formatDecimal(plan.preview.marginalCpcEur.toFixed(4))}`, unit: '€' },
            { label: 'Conversioni attese (stima)', quantity: plan.preview.expectedConversions.toFixed(1), unit: `al ${pct(plan.preview.conversionRate, 2)}` },
          ]} warnings={[...plan.blocked, ...(plan.preview.saturated ? ['Bacino esaurito: il budget eccede la spesa possibile'] : []), ...plan.rules]} /> : null}
          {plan ? <LockedAction label="Autorizza campagna" kind="parameter" reason={plan.authorize.message} /> : null}
        </div>
      </Card>
      </> : <><label className="oe-field">Distretto campagne Social/Search<select value={dist} onChange={e=>setDistrict(e.target.value)}>{ds.map(x=><option key={x}>{x}</option>)}</select></label></>}
      {dist ? <PrivateCampaignCard key={dist} district={dist} /> : null}
      {o.data.company.commercial11C ? <Card title="B2B e GDO"><p>Acquisizione tramite agenti commerciali e fiere di settore. Le campagne pubblicitarie sono riservate al retail.</p><Link to="/commerciale">Gestisci rete commerciale</Link></Card> : dist ? <LeadCampaignCard district={dist} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ M12-B04 lead B2B
interface LeadPreview { plan: { budgetEur: number; cplEur: number; leads: number; spendEur: number; conversion: number; expectedClients: number; limitedBy: string | null; blocked: string[] };
  crm: { freeProspects: number; freeClients: number }; audience: number; types: string[]; leadDurationAnnate: number; ordersExperimental: boolean; rules: string[] }
function LeadCampaignCard({ district }: { district: string }) {
  const [budget, setBudget] = useState('750'); const [pv, setPv] = useState<LeadPreview | null>(null); const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null); const [busy, setBusy] = useState(false); const key = useRef<string | null>(null);
  async function preview() { setErr(null); setDone(null); try { setPv(await post<LeadPreview>('/commercial/campaigns/leads/preview', { district, budgetEur: Number(budget) })); key.current = null; } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function authorize() {
    if (!pv) return; setBusy(true); setErr(null);
    key.current = key.current ?? `lead-${crypto.randomUUID()}`;
    try {
      const r = await post<{ leads: number; clients: number; spendEur: string }>('/commercial/campaigns/leads', { district, budgetEur: Number(budget), expectedSpendEur: pv.plan.spendEur.toFixed(2) }, { 'Idempotency-Key': key.current });
      setDone(`Campagna autorizzata: ${r.leads} lead, ${r.clients} clienti acquisiti, spesa ${formatDecimal(r.spendEur)} €.`); setPv(null); key.current = null;
    } catch (e) { setErr(msgOf(e, 'Autorizzazione non riuscita')); } finally { setBusy(false); }
  }
  return (
    <Card title="Campagna lead B2B HoReCa">
      <div className="oe-stack">
        <p className="oe-meta">Prospect dal bacino HoReCa del distretto {district} (ristoranti, bar, hotel), condiviso con le altre aziende. Lead a costo fisso, conversione con estrazione unica: nessun cliente né ordine garantito.</p>
        <label className="oe-field">Budget (€)<input aria-label="Budget lead" type="number" min={0} step={50} value={budget} onChange={(e) => { setBudget(e.target.value); setPv(null); }} /></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola preventivo lead</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[
          { label: 'Pubblico HoReCa disponibile', quantity: String(pv.audience), unit: 'clienti' },
          { label: 'Capienza prospect libera del CRM', quantity: String(pv.crm.freeProspects), unit: '' },
          { label: 'Lead generati', quantity: String(pv.plan.leads), unit: `a ${formatDecimal(pv.plan.cplEur.toFixed(2))} €` },
          { label: 'Spesa effettiva', amount: pv.plan.spendEur.toFixed(2) },
          { label: 'Clienti attesi (stima)', quantity: pv.plan.expectedClients.toFixed(1), unit: `al ${pct(pv.plan.conversion, 1)}` },
        ]} warnings={[...pv.plan.blocked, ...(pv.ordersExperimental ? ['Ordini dei clienti acquisiti: regola sperimentale DEC-253 attiva in questa alpha'] : ['Ordini dei clienti acquisiti: regola non approvata (DEC-253), nessun ordine generato']), ...pv.rules]} /> : null}
        {pv ? <div><Button onClick={() => void authorize()} {...(pv.plan.blocked.length ? { disabledReason: pv.plan.blocked.join('; ') } : busy ? { disabledReason: 'Operazione in corso' } : {})}>Autorizza campagna lead</Button></div> : null}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ M12-B05-B DEC-258
interface PrivPreview { preview: { clicks: number; spendEur: number; expectedConversions: number; reachFraction: number; marginalCpcEur: number; saturated: boolean }; reachFrom: number; acquiredPersons: number; blocked: string[]; active: boolean; rules: string[] }
function PrivateCampaignCard({ district }: { district: string }) {
  const [kind, setKind] = useState<'social' | 'search'>('social'); const [budget, setBudget] = useState('1000');
  const [pv, setPv] = useState<PrivPreview | null>(null); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function preview() { setErr(null); setDone(null); try { setPv(await post<PrivPreview>('/commercial/campaigns/private/preview', { district, kind, budgetEur: Number(budget) })); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function authorize() {
    if (!pv) return; setBusy(true); setErr(null);
    try { const r = await post<{ persons: number; spendEur: string }>('/commercial/campaigns/private', { district, kind, budgetEur: Number(budget), expectedSpendEur: pv.preview.spendEur.toFixed(2) }, { 'Idempotency-Key': `priv-${crypto.randomUUID()}` });
      setDone(`Campagna autorizzata: ${r.persons.toFixed(1)} clienti privati acquisiti, spesa ${formatDecimal(r.spendEur)} €.`); setPv(null);
    } catch (e) { setErr(msgOf(e, 'Autorizzazione non riuscita')); } finally { setBusy(false); }
  }
  return (
    <Card title="Campagna clienti privati (vendita diretta ed e-commerce)">
      <div className="oe-stack">
        <p className="oe-meta">Distretto {district} · I privati non generano lead B2B. Le vendite iniziano in annata 2. Per il negozio servono stock e prezzo salvato nello stesso distretto. L’olio beneficia anche di passaggio spontaneo e riacquisti. Fuori sede attiva l’e-commerce e salva il prezzo online.</p>
        <label className="oe-field">Tipo<select aria-label="Tipo campagna privati" value={kind} onChange={(e) => { setKind(e.target.value as 'social' | 'search'); setPv(null); }}><option value="social">Social</option><option value="search">Search</option></select></label>
        <label className="oe-field">Budget (€)<input aria-label="Budget privati" type="number" min={0} step={50} value={budget} onChange={(e) => { setBudget(e.target.value); setPv(null); }} /></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola preventivo privati</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[
          { label: 'Quota del pubblico già raggiunta', quantity: pct(pv.reachFrom, 1), unit: '' },
          { label: 'Clic acquistati', quantity: String(pv.preview.clicks), unit: `CPC marginale ${formatDecimal(pv.preview.marginalCpcEur.toFixed(4))} €` },
          { label: 'Spesa effettiva', amount: pv.preview.spendEur.toFixed(2) },
          { label: 'Clienti privati attesi', quantity: pv.preview.expectedConversions.toFixed(1), unit: '' },
          { label: 'Clienti privati già acquisiti', quantity: pv.acquiredPersons.toFixed(1), unit: '' },
        ]} warnings={[...pv.blocked, ...(pv.active ? [] : ['Acquisizione dei privati non attiva in questo mondo']), ...pv.rules]} /> : null}
        {pv ? <div><Button onClick={() => void authorize()} {...(pv.blocked.length ? { disabledReason: pv.blocked.join('; ') } : !pv.active ? { disabledReason: 'Non attiva in questo mondo' } : busy ? { disabledReason: 'Operazione in corso' } : {})}>Autorizza campagna privati</Button></div> : null}
      </div>
    </Card>
  );
}

interface MarketingState {label?:{name:string;style:string}|null;brandPremium:number;active:boolean;brand:number;awareness:number;minAwarenessBudget:number;actions:Array<{kind:string;points:number;costEur:number;completed:boolean}>}
interface MarketingQuote {kind:string;spendEur:string;pointsAfter:number;blocked:string[]}
function RetailMarketingCard(){
  const {refresh}=useSession();
  const m=useApi<MarketingState>('/commercial/retail-marketing');
  const [name,setName]=useState(''),[style,setStyle]=useState('estate');
  const styleName:Record<string,string>={signature:'Firma',estate:'Tenuta',family:'Tradizione'};
  const initialLabel = useRef(false);
  useEffect(()=>{if(!m.data||initialLabel.current)return;initialLabel.current=true;if(m.data.label){setName(m.data.label.name);setStyle(m.data.label.style);}},[m.data]);
  const [kind,setKind]=useState('design_packaging'); const [budget,setBudget]=useState('5000');
  const [quote,setQuote]=useState<MarketingQuote|null>(null); const [busy,setBusy]=useState(false);const [message,setMessage]=useState<string|null>(null); const key=useRef('');
  async function preview(){setBusy(true);setMessage(null);setQuote(null);try{const r=await post<{preview:MarketingQuote}>('/commercial/retail-marketing/preview',{kind,budgetEur:Number(budget)});setQuote(r.preview);key.current=`retail-marketing-${crypto.randomUUID()}`;}catch(e){setMessage(msgOf(e,'Preventivo non disponibile'));}finally{setBusy(false);}}
  async function commit(){if(!quote)return;setBusy(true);setMessage(null);try{await post('/commercial/retail-marketing',{kind:quote.kind,budgetEur:Number(budget),expectedSpendEur:quote.spendEur,expectedPointsAfter:quote.pointsAfter},{'Idempotency-Key':key.current});setQuote(null);setMessage('Investimento registrato.');m.reload();await refresh();}catch(e){setMessage(msgOf(e,'Investimento non riuscito'));}finally{setBusy(false);}}
  async function saveLabel(){
    setBusy(true);setMessage(null);
    try{await post('/commercial/oil-label',{name:name.trim(),style},{'Idempotency-Key':crypto.randomUUID()});setMessage('Etichetta attivata per tutta la gamma olio');m.reload();await refresh()}
    catch(e){setMessage(msgOf(e,'Etichetta non salvata'))}finally{setBusy(false)}
  }
  if(m.error&&!m.data)return <ErrorState message={m.error.message} onRetry={m.reload}/>;
  if(!m.data)return <LoadingState label="Carico marketing retail"/>;
  const data=m.data;
  const names:Record<string,string>={visual_identity:'Identità visiva',design_packaging:'Design etichetta',rebrand:'Rebranding'};
  const designed=data.actions.some(a=>a.kind==="design_packaging"&&a.completed);
  return <Card title="Olio · Marchio ed etichette"><div className="oe-stack">
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(240px,100%),1fr))',gap:12}}>
      <div style={{position:'relative',overflow:'hidden',borderRadius:12,alignSelf:'start'}} aria-label="Anteprima illustrativa coordinata della gamma: bottiglia 500 ml, bottiglia 1 litro e latta 5 litri">
        <img src="/oe-riviera/olio-gamma-etichette.png" alt="Gamma di olio coordinata: due bottiglie e una latta con la stessa etichetta" style={{display:'block',width:'100%',height:'auto'}}/>
        {[{x:'24.2%',y:'58%',width:'8.2%'},{x:'43.9%',y:'51%',width:'11%'},{x:'71.6%',y:'50%',width:'17%'}].map((p,i)=><div key={i} title={name||data.label?.name||'Il tuo marchio'} style={{position:'absolute',left:p.x,top:p.y,width:p.width,transform:'translate(-50%,-50%)',textAlign:'center',color:style==='family'?'var(--oe-warning)':style==='signature'?'var(--oe-header)':'var(--oe-action)',fontFamily:'Cinzel,serif',fontWeight:700,fontSize:'clamp(7px, 1.1vw, 15px)',lineHeight:1.05,overflowWrap:'anywhere',maxHeight:'14%',overflow:'hidden',pointerEvents:'none'}}>{name||data.label?.name||'Il tuo marchio'}</div>)}
      </div>
      <div className="oe-stack">
       <strong>{data.label?data.label.name+' · '+(styleName[data.label.style]??data.label.style):'Crea l’etichetta della tua linea olio'}</strong>
       <label className="oe-field">Nome in etichetta<input value={name} onChange={e=>setName(e.target.value)} maxLength={48} placeholder="Nome del marchio"/></label>
       <label className="oe-field">Stile della gamma<select value={style} onChange={e=>setStyle(e.target.value)}>{Object.entries(styleName).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
       <p className="oe-meta">+6% al riferimento usato per la domanda retail ed e-commerce di tutta la gamma olio: 500 ml, 1 L e latta 5 L. Il tuo prezzo di vendita non cambia automaticamente. Una scelta per annata; resta attiva fino alla modifica.</p>
       <Button onClick={()=>void saveLabel()} {...(!designed||name.trim().length<2||busy?{disabledReason:!designed?'Investi prima in design etichetta':busy?'Attendi':'Inserisci il nome'}:{})}>Attiva per l’annata</Button>
      </div>
    </div>
    <div className="oe-row" style={{gap:10,flexWrap:'wrap'}}>{data.actions.map(a=><Button key={a.kind} variant="secondary" onClick={()=>{setKind(a.kind);setQuote(null);setMessage(null)}} {...(a.completed||busy?{disabledReason:a.completed?'Completato':'Attendi'}:{})}>{names[a.kind]} · {a.completed?'✓':a.costEur+' €'} · +{a.points}</Button>)}</div>
    <p>Marchio {data.brand.toFixed(0)}/100 · Premio sul prezzo di riferimento {(data.brandPremium*100).toFixed(1)}% · Notorietà {data.awareness.toFixed(1)}/100</p>
    <p className="oe-meta">La notorietà riduce il costo per clic delle campagne Social e Search. Il brand migliora la disponibilità a pagare nel retail; nessun aumento della qualità del prodotto. Rebranding dopo identità visiva e design packaging.</p>
    <label className="oe-field">Intervento<select value={kind} onChange={e=>{setKind(e.target.value);setQuote(null);}}>{data.active&&<option value="awareness">Campagna di notorietà</option>}{data.actions.map(a=><option key={a.kind} value={a.kind} disabled={a.completed}>{names[a.kind]} · {a.costEur} € · +{a.points}{a.completed?' (completato)':''}</option>)}</select></label>
    {kind==='awareness'?<label className="oe-field">Budget (€)<input type="number" min={data.minAwarenessBudget} value={budget} onChange={e=>{setBudget(e.target.value);setQuote(null);}}/></label>:null}
    <Button variant="secondary" onClick={()=>void preview()} {...(busy?{disabledReason:'Operazione in corso'}:{})}>Calcola preventivo</Button>
    {quote?<><QuoteSummary state="ready" lines={[{label:'Spesa effettiva',amount:quote.spendEur},{label:'Punteggio risultante',quantity:quote.pointsAfter.toFixed(2),unit:'/100'}]} warnings={quote.blocked}/><Button onClick={()=>void commit()} {...(busy||quote.blocked.length?{disabledReason:quote.blocked.join('; ')||'Operazione in corso'}:{})}>Conferma investimento</Button></>:null}
    {message?<Banner tone="info">{message}</Banner>:null}
  </div></Card>;
}
