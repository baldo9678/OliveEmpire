import { StockArt } from '../warehouse/StockArt';
import { useRef, useState } from 'react';
import { useOperationalFilter } from '../../operational-preferences';
import { DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { flowId, flowHref } from '../../../routes/operational-flow';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';
import { AlphaNpcMarket, NpcBulkOfferCard, NpcSemiOfferCard } from './AlphaNpcMarket';
import { BidDialog, BuyListingDialog, NpcOlivesDialog, PublishAuctionDialog, PublishListingDialog, type AuctionRowUi, type EligibleAsset } from './MarketDialogs';

/**
 * M06 — Mercato (OE-005, con OE-074), Marketplace P2P (OE-023, con OE-075 e OE-076/OE-099), Aste degli asset (OE-024,
 * con OE-077 e OE-078). Dati, prezzi e motivi di blocco dal server: nessuna offerta NPC senza seed (P0-12), nessun
 * trasporto senza matrice (P0-09).
 */
const fmt = (n: number, d = 1) => formatDecimal(n.toFixed(d));
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const PRODUCT: Record<string, string> = { FRESH_OLIVES: 'Olive fresche', OIL: 'Olio', TABLE_OLIVES: 'Olive trattate', PACKAGING: 'Packaging' };
const KIND: Record<string, string> = { fresh: 'fresco (kg)', bulk_container: 'sfuso in fusto/IBC', packaged: 'confezionato (pallet)', packaging: 'packaging (pz)' };
interface Blocked { reason: string; key?: string; message: string }

// ------------------------------------------------------------------------------------------------ OE-005
interface Overview { seasonNo: number; npc: Array<{ category: string; label: string; status: string; blocked?: Blocked; href?: string; note: string | null }>; p2p: { openListings: number }; references: Array<{ cultivar: string; bulkOilQ90EurL: number }>; freight: { blocked: Blocked }; notes: string[] }
export function MarketPage() {
  const o = useApi<Overview>('/market/overview');
  const [npc, setNpc] = useState(false); const npcRef = useRef<HTMLButtonElement>(null);
  if (o.error && !o.data) return <ErrorState message={o.error.message} onRetry={o.reload} />;
  if (!o.data) return <LoadingState label="Carico il mercato" />;
  const d = o.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Mercato</h1><p className="oe-meta">Fornitori NPC, marketplace tra giocatori e aste degli asset · annata {d.seasonNo}</p></div>
        <div className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}><Link to="/mercato/p2p">Marketplace P2P</Link><Link to="/mercato/aste">Aste degli asset</Link></div></div>
      <div className="oe-trade-grid"><Link to="/mercato/p2p"><article className="oe-trade-card"><h2>Marketplace tra aziende</h2><strong className="oe-trade-price">{d.p2p.openListings} offerte aperte</strong><span>Acquista o pubblica merce</span></article></Link><Link to="/mercato/aste"><article className="oe-trade-card"><h2>Aste degli asset</h2><span>Terreni, immobili e macchinari</span></article></Link></div>
      <AlphaNpcMarket />
      <NpcBulkOfferCard />
      <NpcSemiOfferCard />
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Offerte P2P aperte" value={{ status: 'available', value: String(d.p2p.openListings) }} period="di altre aziende" />
        <KPI label="Offerte NPC di merce" value={{ status: 'unavailable', reason: 'Seed dell’offerta finita non approvato (P0-12)' }} />
        <KPI label="Preventivi di trasporto" value={{ status: 'unavailable', reason: 'Solo fresco nello stesso distretto (P0-09)' }} />
      </section>
      <Card title="Fornitori NPC">
        <DataTable caption="Categorie" rows={d.npc} rowId={(r) => r.category} columns={[
          { key: 'l', header: 'Categoria', render: (r) => r.label },
          { key: 's', header: 'Stato', render: (r) => (r.status === 'available' ? <StatusLabel state="completed" label="Disponibile" /> : <StatusLabel state="locked" label="Bloccata" reason={r.blocked?.message} />) },
          { key: 'n', header: 'Note', render: (r) => r.blocked?.message ?? r.note ?? '—' },
          { key: 'a', header: '', render: (r) => (r.href ? <Link to={r.href}>Apri</Link> : '—') },
        ]} />
      </Card>
      <div><Button ref={npcRef} variant="secondary" onClick={() => setNpc(true)}>Acquista olive NPC in campagna</Button></div>
      {npc ? <NpcOlivesDialog onClose={() => setNpc(false)} returnFocusRef={npcRef} /> : null}
      <LockedAction label="Preventivo di trasporto" kind="parameter" reason={d.freight.blocked.message} />
      {d.references.length ? <Card title="Ancore di riferimento (non offerte)">
        <DataTable caption="Olio sfuso Q90 per cultivar" rows={d.references} rowId={(r) => r.cultivar} columns={[{ key: 'c', header: 'Cultivar', render: (r) => r.cultivar }, { key: 'p', header: '€/L (riferimento Q90)', align: 'right', render: (r) => formatDecimal(r.bulkOilQ90EurL.toFixed(4)) }]} />
      </Card> : null}
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-023
interface Listing { id: string; own: boolean; seller: string; kind: string; status: string; product: string; category: string; cultivar: string | null; harvestSeason: number | null; unit: string; method: string | null; productKind: string | null;
  formatId: string | null; formatLabel: string | null; district: string | null; q: number; cls: string | null; commerciable: boolean; notCommerciableReason: string | null; stepQty: number; offeredQty: number; remainingQty: number; unitPriceEur: string; containerTerms: string | null; createdAt: string; version: number }
interface Quote { kind: string; quantity: number; remainingAfter: number; unitPriceEur: string; goodsEur: string | null; freight: { available: boolean; eur?: string; minutes?: number; basis?: string; reason?: string }; totalEur: string | null; places: number; blocked: Blocked[]; rules: string[] }
interface Contract { id: string; role: string; status: string; kind: string; product: string; cultivar: string | null; format: string | null; quantity: number; goodsEur: string; freightEur: string; totalEur: string; containerTerms: string | null; acceptedAt: string; arriveAt: string | null; deliveredAt: string | null }
const unitOf = (u: string) => (u === 'l' ? 'L' : u === 'unit' ? 'pz' : u);
const describe = (l: Listing) => `${PRODUCT[l.product] ?? l.product}${l.cultivar ? ` ${l.cultivar}` : ''}${l.cls ? ` ${l.cls}` : ''}${l.method ? ` ${l.method}` : ''}${l.productKind && l.product !== 'OIL' ? ` ${l.productKind}` : ''}${l.formatLabel ? ` · ${l.formatLabel}` : ''}`;
export function P2PMarketPage() {
  const {search}=useRouter(); const params=new URLSearchParams(search); const requestedLot=flowId(params.get('lot')); const requestedSite=flowId(params.get('site'));
  const [product, setProduct] = useOperationalFilter('p2p.product', '');
  const [kind, setKind] = useOperationalFilter('p2p.kind', '');
  const f = { product, kind };
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const v = useApi<{ listings: Listing[]; mine: Listing[]; blocked: Blocked[]; rules: string[] }>(`/market/p2p/listings${qs ? `?${qs}` : ''}`, [qs]);
  const sites = useApi<{ sites: Array<{ id: string; districtId: string }> }>('/industry/sites');
  const contracts = useApi<{ contracts: Contract[] }>('/market/contracts');
  const [query,setQuery]=useState('');
  const [sel, setSel] = useState<Listing | null>(null); const [pub, setPub] = useState(false);
  const pubRef = useRef<HTMLButtonElement>(null); const selRef = useRef<HTMLElement | null>(null);
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Carico le offerte" />;
  const d = v.data;
  const listings=d.listings.filter(l=>[describe(l),l.seller,l.district,l.harvestSeason,l.id].join(" ").toLocaleLowerCase("it-IT").includes(query.trim().toLocaleLowerCase("it-IT")));
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Marketplace P2P</h1><p className="oe-meta">Offerte individuali di altre aziende: scegli tu offerta e quantità.</p></div>
        <div className="oe-row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}><Button ref={pubRef} onClick={() => setPub(true)}>{requestedLot ? "Verifica vendita del lotto indicato" : "Pubblica inserzione"}</Button><Link to="/mercato">Torna al mercato</Link></div></div>
      {requestedLot ? <Banner tone="info">Lotto dalla filiera: {requestedLot.slice(0,8)}. La vendibilità viene verificata prima della pubblicazione. {requestedSite ? <Link to={flowHref('/magazzino',requestedSite,requestedLot)}>Torna al lotto</Link>:null}</Banner>:null}
      {pub ? <PublishListingDialog initialLotId={requestedLot} key={requestedLot??'manual'} onClose={() => setPub(false)} onDone={v.reload} returnFocusRef={pubRef} /> : null}
      <FilterBar filters={[{ id: 'product', label: 'Prodotto', value: f.product, options: [{ value: '', label: 'Tutti' }, ...Object.entries(PRODUCT).map(([value, label]) => ({ value, label }))] },
        { id: 'kind', label: 'Unità', value: f.kind, options: [{ value: '', label: 'Tutte' }, ...Object.entries(KIND).map(([value, label]) => ({ value, label }))] }]}
        onChange={(id, value) => { if (id === 'product') setProduct(value); else if (id === 'kind') setKind(value); setSel(null); }} onReset={() => { setProduct(''); setKind(''); setSel(null); }} resultCount={listings.length} scopeLabel="prezzo crescente, poi data" />
      <label className="oe-field">Cerca offerte<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Prodotto, cultivar, venditore o distretto"/></label>
      {listings.length ? <><div className="oe-trade-grid">{listings.map(l=><article className="oe-trade-card" key={l.id}><StockArt product={l.product} format={l.formatId}/><h3>{describe(l)}</h3><span>{l.seller} · {l.district??'—'} · annata {l.harvestSeason??'—'}</span><strong className="oe-trade-price">{formatDecimal(l.unitPriceEur)} €/{unitOf(l.unit)}</strong><span>{fmt(l.remainingQty,2)} {unitOf(l.unit)} disponibili · Q {fmt(l.q,1)}</span><span>Unità minima {fmt(l.stepQty,2)} {unitOf(l.unit)} · {KIND[l.kind]??l.kind}</span><span>{l.containerTerms==='ceded'?'Contenitore ceduto':l.containerTerms==='returnable'?'Contenitore a rendere':'Contenitore: —'}</span>{!l.commerciable?<p>{l.notCommerciableReason??'Non commerciabile'}</p>:null}<Button onClick={e=>{selRef.current=e.currentTarget;setSel(l);}} {...(!l.commerciable?{disabledReason:l.notCommerciableReason??'Non commerciabile'}:{})}>Calcola acquisto</Button><small>Trasporto e totale nel preventivo</small></article>)}</div><details><summary>Confronto tecnico delle offerte</summary><DataTable caption="Offerte (prezzo crescente, a parità per data)" rows={listings} rowId={(l) => l.id} searchValue={(l) => [describe(l), l.seller, l.district, l.harvestSeason, l.id].join(" ")} columns={[
        { key: 'p', header: 'Merce', render: (l) => describe(l) }, { key: 'v', header: 'Venditore', render: (l) => l.seller }, { key: 'o', header: 'Origine', render: (l) => `${l.district ?? '—'} · annata ${l.harvestSeason ?? '—'}` },
        { key: 'q', header: 'Q', align: 'right', render: (l) => fmt(l.q, 1) }, { key: 'u', header: 'Unità minima', render: (l) => `${KIND[l.kind] ?? l.kind}${l.kind !== 'fresh' && l.kind !== 'packaging' ? ` · ${fmt(l.stepQty, 0)} ${unitOf(l.unit)}` : ''}` },
        { key: 'r', header: 'Disponibile', align: 'right', render: (l) => `${fmt(l.remainingQty, 0)} ${unitOf(l.unit)}` }, { key: 'x', header: 'Prezzo', align: 'right', render: (l) => `${formatDecimal(l.unitPriceEur)} €/${unitOf(l.unit)}` },
        { key: 'c', header: 'Contenitore', render: (l) => (l.containerTerms === 'ceded' ? 'ceduto con la merce' : l.containerTerms === 'returnable' ? 'a rendere' : '—') },
        { key: 's', header: 'Stato', render: (l) => (l.commerciable ? <StatusLabel state="completed" label="Commerciabile" /> : <StatusLabel state="locked" label="Non commerciabile" reason={l.notCommerciableReason ?? undefined} />) },
        { key: 'a', header: '', render: (l) => <Button variant="secondary" onClick={(e) => { selRef.current = e.currentTarget; setSel(l); }} {...(!l.commerciable ? { disabledReason: l.notCommerciableReason ?? 'Non commerciabile' } : {})}>Acquista</Button> },
      ]} /></details></> : <EmptyState title="Nessuna offerta corrispondente" kind="no_data" message="Modifica la ricerca o i filtri. Le offerte sono quelle realmente pubblicate dalle altre aziende." />}
      {sel ? <BuyListingDialog key={sel.id} l={{ id: sel.id, seller: sel.seller, kind: sel.kind, unit: sel.unit, stepQty: sel.stepQty, remainingQty: sel.remainingQty, unitPriceEur: sel.unitPriceEur, label: describe(sel) }}
        sites={sites.data?.sites ?? []} onClose={() => setSel(null)} onDone={() => { v.reload(); contracts.reload(); }} returnFocusRef={selRef} /> : null}
      <Card title="Le mie inserzioni">
        {d.mine.length ? <DataTable caption="Inserzioni della tua azienda" rows={d.mine} rowId={(l) => l.id} columns={[
          { key: 'p', header: 'Merce', render: (l) => describe(l) }, { key: 'o', header: 'Offerta · residuo', align: 'right', render: (l) => `${fmt(l.offeredQty, 0)} · ${fmt(l.remainingQty, 0)} ${unitOf(l.unit)}` },
          { key: 's', header: 'Stato', render: (l) => (l.status === 'active' ? <StatusLabel state="running" label="Attiva" /> : l.status === 'sold_out' ? <StatusLabel state="completed" label="Venduta" /> : <StatusLabel state="unavailable" label="Ritirata" />) },
          { key: 'a', header: 'Prezzo e ritiro', render: (l) => (l.status === 'active' ? <MyListingActions l={l} onDone={v.reload} /> : `${formatDecimal(l.unitPriceEur)} €/${unitOf(l.unit)}`) },
        ]} /> : <EmptyState title="Nessuna inserzione" kind="no_data" message="Pubblica un lotto del magazzino con «Pubblica inserzione»." />}
      </Card>
      <Card title="Contratti">
        {contracts.data?.contracts.length ? <DataTable caption="Acquisti e vendite" rows={contracts.data.contracts} rowId={(c) => c.id} columns={[
          { key: 'r', header: 'Tipo', render: (c) => c.role }, { key: 'm', header: 'Merce', render: (c) => `${PRODUCT[c.product] ?? c.product}${c.cultivar ? ` ${c.cultivar}` : ''}${c.format ? ` · ${c.format}` : ''} · ${fmt(c.quantity, 0)}` },
          { key: 's', header: 'Stato', render: (c) => (c.status === 'delivered' ? <StatusLabel state="completed" label="Consegnato" /> : c.status === 'in_transit' ? <StatusLabel state="running" label="In viaggio" /> : <StatusLabel state="ready" label="Accettato" />) },
          { key: 'e', header: 'Arrivo', render: (c) => utc(c.deliveredAt ?? c.arriveAt) }, { key: 'g', header: 'Merce', align: 'right', render: (c) => <Money value={c.goodsEur} /> },
          { key: 'f', header: 'Trasporto', align: 'right', render: (c) => <Money value={c.freightEur} /> }, { key: 't', header: 'Totale', align: 'right', render: (c) => <Money value={c.role === 'acquisto' ? c.totalEur : c.goodsEur} /> },
        ]} /> : <EmptyState title="Nessun contratto" kind="no_data" message="Acquisti e vendite P2P con stato di viaggio e consegna." />}
      </Card>
      {d.blocked.map((b) => <LockedAction key={b.message} label={b.key === 'progression.p2p_anti_wash' ? 'Controlli anti-wash completi' : 'Durata del preventivo'} kind="parameter" reason={b.message} />)}
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}
function MyListingActions({ l, onDone }: { l: Listing; onDone: () => void }) {
  const [price, setPrice] = useState(Number(l.unitPriceEur).toFixed(4)); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save() { setBusy(true); try { await post(`/market/p2p/listings/${l.id}/price`, { unitPriceEur: Number(price).toFixed(4), expectedVersion: l.version }); setMsg('Prezzo aggiornato'); onDone(); } catch (e) { setMsg(msgOf(e, 'Modifica non riuscita')); } finally { setBusy(false); } }
  async function withdraw() { setBusy(true); try { await post(`/market/p2p/listings/${l.id}/withdraw`, {}); setMsg('Residuo ritirato'); onDone(); } catch (e) { setMsg(msgOf(e, 'Ritiro non riuscito')); } finally { setBusy(false); } }
  return (
    <span className="oe-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
      <label className="oe-field">€/{unitOf(l.unit)}<input type="number" min={0.0001} step={0.0001} value={price} onChange={(e) => setPrice(e.target.value)} style={{ width: 110 }} /></label>
      <Button variant="secondary" loading={busy} onClick={() => void save()}>Aggiorna prezzo</Button>
      <Button variant="secondary" loading={busy} onClick={() => void withdraw()}>Ritira residuo</Button>
      {msg ? <span className="oe-meta" role="status">{msg}</span> : null}
    </span>
  );
}

// ------------------------------------------------------------------------------------------------ OE-024
interface AuctionUi extends AuctionRowUi { assetType: string; district: string; mine: boolean; leading: boolean; bidsCount: number; status: string; startPriceEur: string; myReservedEur: string | null; canCancel: boolean; result: { outcome?: string; reasons?: string[]; priceEur?: string } | null }
interface Auctions { auctions: AuctionUi[]; params: { durationH: number; minRaise: number; fees: { machine: number; realestate: number; land: number } }; eligible: EligibleAsset[]; rules: string[] }
const STATUS: Record<string, [string, string]> = { active: ['running', 'In corso'], sold: ['completed', 'Aggiudicata'], unsold: ['unavailable', 'Senza offerte'], cancelled: ['unavailable', 'Ritirata'], void: ['failed', 'Nulla (gravami)'] };
export function AuctionsPage() {
  const a = useApi<Auctions>('/market/auctions');
  const [pub, setPub] = useState(false); const [bid, setBid] = useState<AuctionUi | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const pubRef = useRef<HTMLButtonElement>(null); const bidRef = useRef<HTMLElement | null>(null);
  if (a.error && !a.data) return <ErrorState message={a.error.message} onRetry={a.reload} />;
  if (!a.data) return <LoadingState label="Carico le aste" />;
  const d = a.data;
  async function cancel(x: AuctionUi) { try { await post(`/market/auctions/${x.id}/cancel`, {}); setMsg('Asta ritirata'); a.reload(); } catch (e) { setMsg(msgOf(e, 'Ritiro non riuscito')); } }
  const active = d.auctions.filter((x) => x.status === 'active'); const past = d.auctions.filter((x) => x.status !== 'active');
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Aste degli asset</h1><p className="oe-meta">Durata {d.params.durationH} h reali · rilancio minimo {fmt(d.params.minRaise * 100, 0)}% · commissioni macchine {fmt(d.params.fees.machine * 100, 0)}%, immobili {fmt(d.params.fees.realestate * 100, 0)}%, terreni {fmt(d.params.fees.land * 100, 0)}% (a carico dell’acquirente)</p></div>
        <div className="oe-row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}><Button ref={pubRef} onClick={() => setPub(true)}>Pubblica asta</Button><Link to="/mercato">Torna al mercato</Link></div></div>
      {pub ? <PublishAuctionDialog assets={d.eligible} onClose={() => setPub(false)} onDone={a.reload} returnFocusRef={pubRef} /> : null}
      {bid ? <BidDialog a={bid} onClose={() => setBid(null)} onDone={a.reload} returnFocusRef={bidRef} /> : null}
      {msg ? <Banner tone="info">{msg}</Banner> : null}
      <Card title="Aste in corso">
        {active.length ? <><div className="oe-trade-grid">{active.map(x=><article className="oe-trade-card" key={x.id}><h3>{x.label}</h3><span>{x.district} · {x.mine?'La tua azienda':x.seller}</span><strong className="oe-trade-price"><Money value={x.bestBidEur??x.startPriceEur}/></strong><span>{x.bestBidEur?'Miglior offerta':'Prezzo di partenza'} · {x.bidsCount} offerte</span><span>Chiusura {utc(x.endsAt)}</span>{x.leading?<StatusLabel state="completed" label={`In testa · vincolati ${formatDecimal(x.myReservedEur??'0')} €`}/>:null}{x.mine?(x.canCancel?<Button variant="secondary" onClick={()=>void cancel(x)}>Ritira</Button>:<span>Niente ritiro dopo la prima offerta</span>):<Button onClick={e=>{bidRef.current=e.currentTarget;setBid(x);}} {...(x.leading?{disabledReason:'Sei già il miglior offerente'}:{})}>Rilancia</Button>}</article>)}</div><details><summary>Tabella tecnica delle aste</summary><DataTable caption="Aste in corso" rows={active} rowId={(x) => x.id} columns={[
          { key: 'l', header: 'Asset', render: (x) => `${x.label} · ${x.district}` }, { key: 'v', header: 'Venditore', render: (x) => (x.mine ? 'La tua azienda' : x.seller) },
          { key: 'b', header: 'Miglior offerta', align: 'right', render: (x) => (x.bestBidEur ? <Money value={x.bestBidEur} /> : <span className="oe-meta">da <Money value={x.startPriceEur} /></span>) },
          { key: 'n', header: 'Offerte', align: 'right', render: (x) => String(x.bidsCount) }, { key: 'e', header: 'Chiusura', render: (x) => utc(x.endsAt) },
          { key: 's', header: 'Stato', render: (x) => (x.leading ? <StatusLabel state="completed" label={`In testa · vincolati ${formatDecimal(x.myReservedEur ?? '0')} €`} /> : <StatusLabel state="running" label="In corso" />) },
          { key: 'a', header: '', render: (x) => (x.mine ? (x.canCancel ? <Button variant="secondary" onClick={() => void cancel(x)}>Ritira</Button> : <span className="oe-meta">Niente ritiro dopo la prima offerta</span>)
            : <Button variant="secondary" onClick={(e) => { bidRef.current = e.currentTarget; setBid(x); }} {...(x.leading ? { disabledReason: 'Sei già il miglior offerente' } : {})}>Rilancia</Button>) },
        ]} /></details></> : <EmptyState title="Nessuna asta in corso" kind="no_data" message="Le aste di altre aziende e le tue compaiono qui." />}
      </Card>
      {past.length ? <Card title="Aste chiuse (tue o con tue offerte)">
        <DataTable caption="Aste chiuse" rows={past} rowId={(x) => x.id} columns={[
          { key: 'l', header: 'Asset', render: (x) => x.label }, { key: 's', header: 'Esito', render: (x) => { const s = STATUS[x.status] ?? ['unavailable', x.status]; return <StatusLabel state={s[0] as 'completed'} label={s[1]} reason={x.result?.reasons?.join('; ')} />; } },
          { key: 'p', header: 'Prezzo', align: 'right', render: (x) => (x.result?.priceEur ? <Money value={x.result.priceEur} /> : '—') }, { key: 'm', header: 'Ruolo', render: (x) => (x.mine ? 'venditore' : 'offerente') },
          { key: 'r', header: 'Motivo', render: (x) => x.result?.reasons?.join('; ') ?? '—' },
        ]} />
      </Card> : null}
      <Card title="I tuoi asset ed eleggibilità">
        {d.eligible.length ? <DataTable caption="Asset propri" rows={d.eligible} rowId={(x) => x.id} columns={[
          { key: 't', header: 'Tipo', render: (x) => x.type }, { key: 'l', header: 'Asset', render: (x) => x.label }, { key: 'd', header: 'Distretto', render: (x) => x.district },
          { key: 'e', header: 'Eleggibilità', render: (x) => (x.eligible ? <StatusLabel state="completed" label="Eleggibile" /> : <StatusLabel state="locked" label="Non eleggibile" reason={x.reasons.join('; ')} />) },
          { key: 'r', header: 'Motivo', render: (x) => x.reasons.join('; ') || '—' },
        ]} /> : <EmptyState title="Nessun asset" kind="no_data" message="Sedi, mezzi agricoli, impianti e terreni della tua azienda compaiono qui." />}
      </Card>
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}
