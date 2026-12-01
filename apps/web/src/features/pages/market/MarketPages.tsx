import { useState } from 'react';
import { DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';

/**
 * M06 prima tranche (M06-S01) — Mercato (OE-005), Marketplace P2P (OE-023), Aste degli asset in consultazione (OE-024).
 * Dati, prezzi e motivi di blocco dal server: nessuna offerta NPC senza seed (P0-12), nessun trasporto senza matrice
 * (P0-09). Pubblicazione (OE-075) e conferma d'acquisto (OE-076) sono dialoghi della tranche M06-S02.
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
  if (o.error && !o.data) return <ErrorState message={o.error.message} onRetry={o.reload} />;
  if (!o.data) return <LoadingState label="Carico il mercato" />;
  const d = o.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Mercato</h1><p className="oe-meta">Fornitori NPC, marketplace tra giocatori e aste degli asset · annata {d.seasonNo}</p></div>
        <div className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}><Link to="/mercato/p2p">Marketplace P2P</Link><Link to="/mercato/aste">Aste degli asset</Link></div></div>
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
  const [f, setF] = useState({ product: '', kind: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const v = useApi<{ listings: Listing[]; mine: Listing[]; blocked: Blocked[]; rules: string[] }>(`/market/p2p/listings${qs ? `?${qs}` : ''}`, [qs]);
  const sites = useApi<{ sites: Array<{ id: string; districtId: string }> }>('/industry/sites');
  const contracts = useApi<{ contracts: Contract[] }>('/market/contracts');
  const [sel, setSel] = useState<Listing | null>(null);
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Carico le offerte" />;
  const d = v.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Marketplace P2P</h1><p className="oe-meta">Offerte individuali di altre aziende: scegli tu offerta e quantità.</p></div><Link to="/mercato">Torna al mercato</Link></div>
      <FilterBar filters={[{ id: 'product', label: 'Prodotto', value: f.product, options: [{ value: '', label: 'Tutti' }, ...Object.entries(PRODUCT).map(([value, label]) => ({ value, label }))] },
        { id: 'kind', label: 'Unità', value: f.kind, options: [{ value: '', label: 'Tutte' }, ...Object.entries(KIND).map(([value, label]) => ({ value, label }))] }]}
        onChange={(id, value) => { setF({ ...f, [id]: value }); setSel(null); }} onReset={() => { setF({ product: '', kind: '' }); setSel(null); }} resultCount={d.listings.length} scopeLabel="prezzo crescente, poi data" />
      {d.listings.length ? <DataTable caption="Offerte (prezzo crescente, a parità per data)" rows={d.listings} rowId={(l) => l.id} columns={[
        { key: 'p', header: 'Merce', render: (l) => describe(l) }, { key: 'v', header: 'Venditore', render: (l) => l.seller }, { key: 'o', header: 'Origine', render: (l) => `${l.district ?? '—'} · annata ${l.harvestSeason ?? '—'}` },
        { key: 'q', header: 'Q', align: 'right', render: (l) => fmt(l.q, 1) }, { key: 'u', header: 'Unità minima', render: (l) => `${KIND[l.kind] ?? l.kind}${l.kind !== 'fresh' && l.kind !== 'packaging' ? ` · ${fmt(l.stepQty, 0)} ${unitOf(l.unit)}` : ''}` },
        { key: 'r', header: 'Disponibile', align: 'right', render: (l) => `${fmt(l.remainingQty, 0)} ${unitOf(l.unit)}` }, { key: 'x', header: 'Prezzo', align: 'right', render: (l) => `${formatDecimal(l.unitPriceEur)} €/${unitOf(l.unit)}` },
        { key: 'c', header: 'Contenitore', render: (l) => (l.containerTerms === 'ceded' ? 'ceduto con la merce' : l.containerTerms === 'returnable' ? 'a rendere' : '—') },
        { key: 's', header: 'Stato', render: (l) => (l.commerciable ? <StatusLabel state="completed" label="Commerciabile" /> : <StatusLabel state="locked" label="Non commerciabile" reason={l.notCommerciableReason ?? undefined} />) },
        { key: 'a', header: '', render: (l) => <Button variant="secondary" onClick={() => setSel(l)}>Seleziona</Button> },
      ]} /> : <EmptyState title="Nessuna offerta" kind="no_data" message="Le offerte di altre aziende compaiono qui. Nessuna offerta NPC o disponibilità infinita." />}
      {sel ? <QuotePanel key={sel.id} l={sel} sites={sites.data?.sites ?? []} /> : null}
      <Card title="Le mie inserzioni">
        {d.mine.length ? <DataTable caption="Inserzioni della tua azienda" rows={d.mine} rowId={(l) => l.id} columns={[
          { key: 'p', header: 'Merce', render: (l) => describe(l) }, { key: 'o', header: 'Offerta · residuo', align: 'right', render: (l) => `${fmt(l.offeredQty, 0)} · ${fmt(l.remainingQty, 0)} ${unitOf(l.unit)}` },
          { key: 's', header: 'Stato', render: (l) => (l.status === 'active' ? <StatusLabel state="running" label="Attiva" /> : l.status === 'sold_out' ? <StatusLabel state="completed" label="Venduta" /> : <StatusLabel state="unavailable" label="Ritirata" />) },
          { key: 'a', header: 'Prezzo e ritiro', render: (l) => (l.status === 'active' ? <MyListingActions l={l} onDone={v.reload} /> : `${formatDecimal(l.unitPriceEur)} €/${unitOf(l.unit)}`) },
        ]} /> : <EmptyState title="Nessuna inserzione" kind="no_data" message="La pubblicazione dai lotti del magazzino arriva con il dialogo OE-075 (tranche M06-S02)." />}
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
function QuotePanel({ l, sites }: { l: Listing; sites: Array<{ id: string; districtId: string }> }) {
  const [qty, setQty] = useState(String(l.kind === 'fresh' || l.kind === 'packaging' ? Math.min(l.remainingQty, 1000) : l.stepQty)); const [site, setSite] = useState(sites[0]?.id ?? '');
  const [q, setQ] = useState<Quote | null>(null); const [err, setErr] = useState<string | null>(null);
  async function quote() { setErr(null); try { setQ(await post<Quote>(`/market/p2p/listings/${l.id}/quote`, { quantity: Number(qty), destSiteId: site })); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  return (
    <Card title={`Offerta selezionata: ${describe(l)}`}>
      <div className="oe-stack">
        <p className="oe-meta">Venditore {l.seller} · residuo {fmt(l.remainingQty, 0)} {unitOf(l.unit)} · {formatDecimal(l.unitPriceEur)} €/{unitOf(l.unit)}{l.kind !== 'fresh' && l.kind !== 'packaging' ? ` · multipli di ${fmt(l.stepQty, 0)} ${unitOf(l.unit)}` : ''}</p>
        <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
          <label className="oe-field">Quantità ({unitOf(l.unit)})<input type="number" min={l.stepQty} step={l.kind === 'fresh' || l.kind === 'packaging' ? 1 : l.stepQty} value={qty} onChange={(e) => { setQty(e.target.value); setQ(null); }} /></label>
          <label className="oe-field">Sede di destinazione<select value={site} onChange={(e) => { setSite(e.target.value); setQ(null); }}>{sites.length ? sites.map((s) => <option key={s.id} value={s.id}>{s.districtId}</option>) : <option value="">Nessuna sede</option>}</select></label>
          <Button variant="secondary" onClick={() => void quote()} {...(!site ? { disabledReason: 'Serve una sede di destinazione' } : {})}>Calcola preventivo</Button>
        </div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {q ? (q.freight.available && q.totalEur
          ? <QuoteSummary state="ready" lines={[{ label: 'Costo merce', amount: q.goodsEur }, { label: `Trasporto (${q.freight.basis ?? ''})`, amount: q.freight.eur ?? null }, { label: 'Totale', amount: q.totalEur }, { label: 'Residuo del venditore dopo l’acquisto', quantity: fmt(q.remainingAfter, 0), unit: unitOf(l.unit) }]} warnings={q.rules} />
          : <QuoteSummary state="unavailable" lines={[]} reason={`Preventivo non disponibile: ${q.freight.reason ?? q.blocked.map((b) => b.message).join('; ')}`} />) : null}
        {q?.blocked.length ? <Banner tone="warning">{q.blocked.map((b) => b.message).join(' · ')}</Banner> : null}
        <LockedAction label="Conferma acquisto" kind="not_implemented" reason="Dialogo di conferma OE-076 nella tranche M06-S02; il server riserva merce, liquidità e spazio solo alla conferma." />
      </div>
    </Card>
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
interface Auctions { auctions: unknown[]; params: { durationH: number; minRaise: number; fees: { machine: number; realestate: number; land: number } };
  eligible: Array<{ id: string; type: string; label: string; district: string; condition: number | null; usedH: number | null; reasons: string[]; eligible: boolean }>; blocked: Blocked; rules: string[] }
export function AuctionsPage() {
  const a = useApi<Auctions>('/market/auctions');
  if (a.error && !a.data) return <ErrorState message={a.error.message} onRetry={a.reload} />;
  if (!a.data) return <LoadingState label="Carico le aste" />;
  const d = a.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Aste degli asset</h1><p className="oe-meta">Durata {d.params.durationH} h reali · rilancio minimo {fmt(d.params.minRaise * 100, 0)}% · commissioni macchine {fmt(d.params.fees.machine * 100, 0)}%, immobili {fmt(d.params.fees.realestate * 100, 0)}%, terreni {fmt(d.params.fees.land * 100, 0)}%</p></div><Link to="/mercato">Torna al mercato</Link></div>
      <EmptyState title="Nessuna asta in corso" kind="no_data" message="Le aste compaiono qui quando la pubblicazione sarà attiva (tranche M06-S03)." />
      <Card title="I tuoi asset ed eleggibilità">
        {d.eligible.length ? <DataTable caption="Asset propri" rows={d.eligible} rowId={(x) => x.id} columns={[
          { key: 't', header: 'Tipo', render: (x) => x.type }, { key: 'l', header: 'Asset', render: (x) => x.label }, { key: 'd', header: 'Distretto', render: (x) => x.district },
          { key: 'c', header: 'Condizione', align: 'right', render: (x) => (x.condition === null ? '—' : `${fmt(x.condition, 0)}%`) },
          { key: 'e', header: 'Eleggibilità', render: (x) => (x.eligible ? <StatusLabel state="completed" label="Eleggibile" /> : <StatusLabel state="locked" label="Non eleggibile" reason={x.reasons.join('; ')} />) },
          { key: 'r', header: 'Motivo', render: (x) => x.reasons.join('; ') || '—' },
        ]} /> : <EmptyState title="Nessun asset" kind="no_data" message="Terreni, sedi, macchine e mezzi della tua azienda compaiono qui." />}
      </Card>
      <LockedAction label="Pubblica asset e rilancia" kind="not_implemented" reason={d.blocked.message} />
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}
