import { useRef, useState } from 'react';
import { AuditTimeline, CapacityMeter, ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi, useSession, WORLD_ADVANCED } from '../../session';
import { PackagingDialog, PackJobsCard } from './PackagingJob';
import { SupplierPaymentSummary, type SupplierPayment } from '../finance/SupplierCredit';

/**
 * M05-S01/S02 — Magazzino (OE-004), acquisto packaging (OE-068), scadenze e declassamento (OE-071), merce in transito
 * (OE-079), fusti e IBC (OE-080). Dati, costi e motivi di blocco dal server; nessuna scorta fittizia.
 */
const fmt = (n: number, d = 1) => formatDecimal(n.toFixed(d));
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const seg = (path: string, i: number) => path.split('/').filter(Boolean)[i] ?? '';
const PRODUCT: Record<string, string> = { PACKAGING: 'Packaging', CONTAINER: 'Contenitore', OIL: 'Olio', TABLE_OLIVES: 'Olive trattate', FRESH_OLIVES: 'Olive fresche' };
const LOC: Record<string, string> = { site_warehouse: 'Magazzino', inox_tank: 'Inox', mensa_silo: 'Vasca', intake_queue: 'Coda', container: 'Fusto/IBC' };
const SKUS = ['PK01', 'PK02', 'PK03', 'PK04', 'PK05', 'PK06', 'PK07', 'PK08', 'PK09', 'PK10', 'carton', 'pallet'];
const TIERS = ['locale', 'regionale', 'nazionale', 'diretto', 'internazionale'];
interface Space { capacity: number; occupied: number; reserved: number; free: number }
interface Inv { siteId: string; districtId: string; warehouse: Space; lots: Array<{ id: string; location: { type: string; name: string }; product: string; category: string; cultivar: string | null; unit: string; quantity: number; available: number; reserved: number; inProcess: number; bookValueEur: string; unitCost: number; q: number; producedAt: string; expiresAt: string | null; containerId: string | null; formatId: string | null; packUnits: number | null; grossKg: number | null }>;
  inTransit: Array<{ orderId: string; sku: string; units: number; valueEur: string; eta: string; reservedPlaces: number }>; notes: string[] }
const unitLabel = (u: string) => (u === 'l' ? 'L' : u === 'unit' ? 'pz' : u);
const state = (l: Inv['lots'][number]) => (l.inProcess > 0 ? <StatusLabel state="running" label="In lavorazione" /> : l.reserved > 0 ? <StatusLabel state="ready" label={`Riservato ${fmt(l.reserved, 0)}`} /> : <StatusLabel state="completed" label="Disponibile" />);

function useSites() { return useApi<{ sites: Array<{ id: string; districtId: string }> }>('/industry/sites'); }

// ------------------------------------------------------------------------------------------------ OE-004
export function WarehousePage() {
  const sites = useSites(); const [sel, setSel] = useState<string>('');
  const siteId = sel || sites.data?.sites[0]?.id || '';
  const inv = useApi<Inv>(siteId ? `/warehouse/sites/${siteId}/inventory` : null);
  const [buy, setBuy] = useState(false); const [fill, setFill] = useState<null | { lotId: string; formatId: 'PK04' | 'PK08' }>(null); const [filter, setFilter] = useState(''); const [pack, setPack] = useState<string | null>(null); const [ver, setVer] = useState(0);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (sites.error && !sites.data) return <ErrorState message={sites.error.message} onRetry={sites.reload} />;
  if (!sites.data) return <LoadingState label="Carico le sedi" />;
  if (!sites.data.sites.length) return (
    <div className="oe-stack"><div className="oe-page-head"><div><h1>Magazzino</h1><p className="oe-meta">Scorte dell’azienda: depositi agricoli e, dopo l’acquisto di una sede, magazzini industriali.</p></div></div>
      <CentralStock key={ver} />
      <EmptyState title="Nessuna sede industriale" kind="no_data" message="Olio, semilavorati e confezionati stanno nel magazzino di una sede: acquista o affitta un complesso." cta={{ label: 'Stabilimenti', href: '/stabilimenti/immobili' }} /></div>);
  const d = inv.data;
  const rows = (d?.lots ?? []).filter((l) => !filter || l.product === filter);
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Magazzino</h1><p className="oe-meta">Inventario fisico per sede: disponibile, riservato, in lavorazione, in transito.</p></div>
        <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}><Link to="/magazzino/transito">Merce in transito</Link><Link to="/magazzino/contenitori">Fusti e IBC</Link></div></div>
      <details open data-testid="central-details"><summary><strong>Magazzino centralizzato — tutte le sedi e i depositi agricoli</strong></summary><CentralStock key={ver} /></details>
      <h2>Dettaglio per sede</h2>
      <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        <label className="oe-field">Sede<select value={siteId} onChange={(e) => setSel(e.target.value)}>{sites.data.sites.map((s) => <option key={s.id} value={s.id}>{s.districtId}</option>)}</select></label>
        <label className="oe-field">Merce<select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">Tutta</option>{Object.entries(PRODUCT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <Button ref={trigger} onClick={() => setBuy(true)}>Acquista packaging</Button>
      </div>
      {inv.error && !d ? <ErrorState message={inv.error.message} onRetry={inv.reload} /> : !d ? <LoadingState label="Carico l’inventario" /> : <>
        <section className="oe-grid oe-grid--kpi">
          <div className="oe-stack" style={{ gap: 4 }}><strong>Posti pallet</strong><CapacityMeter total={d.warehouse.capacity} occupied={d.warehouse.occupied} reservedAdditional={d.warehouse.reserved} unit="posti pallet" scope="Magazzino" /></div>
          <KPI label="Lotti" value={{ status: 'available', value: String(d.lots.length) }} period={`${d.lots.filter((l) => l.inProcess > 0).length} in lavorazione`} />
          <KPI label="In transito" value={{ status: 'available', value: String(d.inTransit.length) }} period="non utilizzabili fino all’arrivo" />
        </section>
        {rows.length ? <DataTable caption="Lotti (ordine FIFO)" rows={rows} rowId={(l) => l.id} columns={[
          { key: 'p', header: 'Merce', render: (l) => `${PRODUCT[l.product] ?? l.product} · ${l.category}${l.cultivar ? ` · ${l.cultivar}` : ''}${l.formatId && l.location.type === 'site_warehouse' ? ` · ${l.formatId} × ${l.packUnits ?? 0}${l.grossKg ? ` (${fmt(l.grossKg, 0)} kg lordi)` : ''}` : ''}` },
          { key: 'u', header: 'Ubicazione', render: (l) => LOC[l.location.type] ?? l.location.type },
          { key: 'q', header: 'Quantità', align: 'right', render: (l) => `${fmt(l.quantity, l.unit === 'unit' ? 0 : 1)} ${unitLabel(l.unit)}` },
          { key: 's', header: 'Stato', render: state },
          { key: 'c', header: 'Costo storico', align: 'right', render: (l) => <Money value={l.bookValueEur} /> },
          { key: 'a', header: 'Azioni', render: (l) => <span className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {['TABLE_OLIVES', 'OIL'].includes(l.product) ? <Link to={`/magazzino/lotti/${l.id}/scadenze`}>Scadenze</Link> : null}
            {l.product === 'OIL' && l.location.type === 'inox_tank' && l.available >= 1000 ? <Button variant="secondary" onClick={() => setFill({ lotId: l.id, formatId: 'PK08' })}>In IBC</Button> : null}
            {l.product === 'TABLE_OLIVES' && l.location.type === 'mensa_silo' && l.available >= 150 ? <Button variant="secondary" onClick={() => setFill({ lotId: l.id, formatId: 'PK04' })}>In fusto</Button> : null}
            {['TABLE_OLIVES', 'OIL'].includes(l.product) && ['inox_tank', 'mensa_silo', 'container'].includes(l.location.type) && l.available > 0 ? <Button variant="secondary" onClick={() => setPack(l.id)}>Confeziona</Button> : null}
          </span> },
        ]} /> : <EmptyState title="Nessun lotto" kind="no_data" message="Packaging, olio e olive della sede compaiono qui con il loro costo storico." />}
        {d.inTransit.length ? <DataTable caption="In arrivo" rows={d.inTransit} rowId={(t) => t.orderId} columns={[{ key: 's', header: 'Merce', render: (t) => `${t.sku} × ${t.units}` }, { key: 'e', header: 'Arrivo', render: (t) => utc(t.eta) }, { key: 'p', header: 'Posti riservati', align: 'right', render: (t) => String(t.reservedPlaces) }, { key: 'v', header: 'Valore', align: 'right', render: (t) => <Money value={t.valueEur} /> }]} /> : null}
        {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      </>}
      {buy && siteId ? <PackagingPurchaseDialog siteId={siteId} onClose={() => setBuy(false)} onDone={inv.reload} returnFocusRef={trigger} /> : null}
      {pack && siteId ? <PackagingDialog siteId={siteId} lotId={pack} onClose={() => setPack(null)} onDone={() => { inv.reload(); setVer((v) => v + 1); }} returnFocusRef={trigger} /> : null}
      {siteId ? <PackJobsCard siteId={siteId} version={ver} /> : null}
      {siteId && d ? <SiteTransferCard siteId={siteId} sites={sites.data.sites} lots={d.lots.filter((l) => l.location.type === 'site_warehouse' && !!l.formatId && (l.packUnits ?? 0) > 0 && l.available > 0)} onDone={inv.reload} /> : null}
      {fill && siteId ? <FillDialog siteId={siteId} lotId={fill.lotId} formatId={fill.formatId} onClose={() => setFill(null)} onDone={inv.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}


// ------------------------------------------------------------------------------------------------ M13 P1 magazzino centralizzato
interface Central { sites: Array<{ siteId: string; districtId: string; lots: Inv['lots'] }>; materials: Array<{ districtId: string; sku: string; quantityKg: number; reservedKg: number; availableKg: number; bookValueEur: number }>; materialOrders: Array<{ id: string; districtId: string; sku: string; qtyKg: string; deliverAt: string; status: string }> }
const MAT_NAME: Record<string, string> = { CO01: 'Concime organico CO01', CO02: 'Concime minerale CO02', CO03: 'Concime di fioritura CO03', CO04: 'Concime di accrescimento CO04', FT01: 'Fitofarmaco FT01', FT02: 'Fitofarmaco FT02', FT03: 'Fitofarmaco FT03' };
const GROUPS: Array<{ key: string; title: string; test: (l: Inv['lots'][number]) => boolean }> = [
  { key: 'fresh', title: 'Olive fresche', test: (l) => l.product === 'FRESH_OLIVES' },
  { key: 'bulk', title: 'Olio sfuso', test: (l) => l.product === 'OIL' && !l.formatId },
  { key: 'semi', title: 'Semilavorati (olive da mensa)', test: (l) => l.product === 'TABLE_OLIVES' && !l.formatId },
  { key: 'pack', title: 'Confezionati', test: (l) => !!l.formatId && l.location.type === 'site_warehouse' && l.product !== 'PACKAGING' && l.product !== 'CONTAINER' },
  { key: 'pkg', title: 'Packaging', test: (l) => l.product === 'PACKAGING' },
  { key: 'cont', title: 'Contenitori', test: (l) => l.product === 'CONTAINER' || l.location.type === 'container' },
];
function CentralStock() {
  const c = useApi<Central>('/warehouse/central');
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico il magazzino centralizzato" />;
  const lots = c.data.sites.flatMap((s) => s.lots.map((l) => ({ ...l, siteDistrict: s.districtId, siteId: s.siteId })));
  type Row = (typeof lots)[number];
  const seen = new Set<string>(); const sections = GROUPS.map((g) => { const rows = lots.filter((l) => { if (seen.has(l.id)) return false; if (g.test(l)) { seen.add(l.id); return true; } return false; }); return { ...g, rows }; });
  const other = lots.filter((l) => !seen.has(l.id));
  const merge = (rows: Row[]) => { // raggruppamento visivo dei lotti compatibili (stessa merce, sede e categoria); i lotti restano tracciabili nel dettaglio
    const m = new Map<string, { key: string; first: Row; ids: string[]; quantity: number; available: number; reserved: number; inProcess: number; value: number; q: number; qW: number; expires: string | null }>();
    for (const l of rows) { const k = `${l.siteId}|${l.product}|${l.category}|${l.cultivar ?? ''}|${l.formatId ?? ''}|${l.location.type}`; const e = m.get(k) ?? { key: k, first: l, ids: [], quantity: 0, available: 0, reserved: 0, inProcess: 0, value: 0, q: 0, qW: 0, expires: null };
      e.ids.push(l.id); e.quantity += l.quantity; e.available += l.available; e.reserved += l.reserved; e.inProcess += l.inProcess; e.value += Number(l.bookValueEur); e.q += l.q * l.quantity; e.qW += l.quantity; if (l.expiresAt && (!e.expires || l.expiresAt < e.expires)) e.expires = l.expiresAt; m.set(k, e); }
    return [...m.values()];
  };
  const empty = !lots.length && !c.data.materials.length;
  return (
    <div className="oe-stack" data-testid="central-stock">
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Sedi" value={{ status: 'available', value: String(c.data.sites.length) }} period="magazzini industriali" />
        <KPI label="Lotti" value={{ status: 'available', value: String(lots.length) }} period="tutte le sedi" />
        <KPI label="Materiali agricoli" value={{ status: 'available', value: String(c.data.materials.length) }} period="concimi e fitofarmaci nei depositi" />
      </section>
      {empty ? <EmptyState title="Magazzino vuoto" kind="no_data" message="Dopo il primo acquisto o raccolto le scorte compaiono qui." cta={{ label: 'Uliveti', href: '/uliveti' }} /> : null}
      {c.data.materials.length ? <DataTable caption="Concimi e fitofarmaci (depositi agricoli)" rows={c.data.materials} rowId={(m) => `${m.districtId}|${m.sku}`} columns={[
        { key: 'n', header: 'Materiale', render: (m) => MAT_NAME[m.sku] ?? m.sku }, { key: 'd', header: 'Distretto', render: (m) => m.districtId },
        { key: 'a', header: 'Disponibile · impegnato', align: 'right', render: (m) => `${fmt(m.availableKg, 0)} · ${fmt(m.reservedKg, 0)} kg` },
        { key: 'v', header: 'Valore', align: 'right', render: (m) => <Money value={m.bookValueEur.toFixed(2)} /> },
        { key: 'x', header: 'Azioni', render: () => <Link to="/uliveti">Acquista o usa in Uliveti</Link> }]} /> : null}
      {c.data.materialOrders.length ? <p className="oe-meta">In consegna: {c.data.materialOrders.map((o) => `${MAT_NAME[o.sku] ?? o.sku} ${fmt(Number(o.qtyKg), 0)} kg (${utc(o.deliverAt)})`).join(' · ')}</p> : null}
      {[...sections, { key: 'other', title: 'Altro', rows: other }].filter((g) => g.rows.length).map((g) => (
        <DataTable key={g.key} caption={g.title} rows={merge(g.rows)} rowId={(r) => r.key} columns={[
          { key: 'n', header: 'Merce', render: (r) => `${PRODUCT[r.first.product] ?? r.first.product} · ${r.first.category}${r.first.cultivar ? ` · ${r.first.cultivar}` : ''}${r.first.formatId ? ` · ${r.first.formatId}` : ''}${r.ids.length > 1 ? ` (${r.ids.length} lotti)` : ''}` },
          { key: 's', header: 'Sede', render: (r) => `${r.first.siteDistrict} · ${LOC[r.first.location.type] ?? r.first.location.type}` },
          { key: 'q', header: 'Disponibile · impegnato', align: 'right', render: (r) => `${fmt(r.available, r.first.unit === 'unit' ? 0 : 1)} · ${fmt(r.reserved + r.inProcess, r.first.unit === 'unit' ? 0 : 1)} ${unitLabel(r.first.unit)}` },
          { key: 'ql', header: 'Qualità', align: 'right', render: (r) => (r.first.product === 'PACKAGING' || r.first.product === 'CONTAINER' ? '—' : r.qW > 0 ? fmt(r.q / r.qW, 1) : '—') },
          { key: 'e', header: 'Scadenza', render: (r) => (r.expires ? utc(r.expires) : '—') },
          { key: 'v', header: 'Valore storico', align: 'right', render: (r) => <Money value={r.value.toFixed(2)} /> },
          { key: 'a', header: 'Azioni', render: (r) => <span className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {r.ids.length === 1 && ['TABLE_OLIVES', 'OIL'].includes(r.first.product) ? <Link to={`/magazzino/lotti/${r.ids[0]}/scadenze`}>Scadenze</Link> : null}
            {r.first.product === 'FRESH_OLIVES' || (r.first.product === 'OIL' && !r.first.formatId) ? <Link to="/stabilimenti">Lavora</Link> : null}
            {r.first.formatId && r.first.location.type === 'site_warehouse' ? <Link to="/commerciale">Vendi</Link> : null}
            <Link to="/magazzino/transito">Transito</Link></span> },
        ]} />))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-068
interface PkgPv { label: string; container: boolean; quote: { units: number; unitBaseEur: number; tierFactor: number; discount: number; unitEur: string; totalEur: string; deliveryRealH: number } | null; places: number; warehouse: Space | null; blocked: Array<{ reason: string; message: string }>; notes: string[]; payment: SupplierPayment | null }
export function PackagingPurchaseDialog({ siteId, onClose, onDone, returnFocusRef }: { siteId: string; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [sku, setSku] = useState('PK06'); const [units, setUnits] = useState('1200'); const [tier, setTier] = useState('regionale'); const [pv, setPv] = useState<PkgPv | null>(null); const [err, setErr] = useState<string | null>(null);
  const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(`pkg-${crypto.randomUUID()}`);
  const [useCredit, setUseCredit] = useState(true);
  const body = { sku, units: Number(units), supplierTier: tier, useSupplierCredit: useCredit };
  async function preview(over?: Partial<typeof body>) { setErr(null); try { setPv(await post<PkgPv>(`/warehouse/sites/${siteId}/packaging/preview`, { ...body, ...over })); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function go() { setBusy(true); try { await post(`/warehouse/sites/${siteId}/packaging`, { ...body, expectedTotalEur: pv?.quote?.totalEur, ...(pv?.payment ? { expectedCreditEur: pv.payment.creditEur } : {}) }, { 'Idempotency-Key': k.current }); await refresh(); setMsg('Ordine registrato: merce in transito, liquidità, credito fornitori e posti prenotati.'); onDone(); } catch (e) { setMsg(msgOf(e, 'Ordine non riuscito')); } finally { setBusy(false); } }
  const reset = () => { setPv(null); k.current = `pkg-${crypto.randomUUID()}`; };
  return (
    <ConfirmDialog open title="Acquisto packaging" object="Preventivo per SKU, quantità, sconto e spazio" confirmLabel="Acquista" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={!pv ? 'Calcola il preventivo' : pv.blocked.length ? pv.blocked.map((b) => b.message).join('; ') : undefined}
      summary={<div className="oe-stack">
        <label className="oe-field">Materiale<select value={sku} onChange={(e) => { setSku(e.target.value); reset(); }}>{SKUS.map((s) => <option key={s} value={s}>{s === 'carton' ? 'Cartoni' : s === 'pallet' ? 'Pallet' : s}</option>)}</select></label>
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
interface FillPv { quantity: number; containerSerial: string | null; containerStatus: string | null; blocked: string[]; cost: { contentEur: string; containerEur: string; transferEur: string; totalEur: string }; rules: string[] }
function FillDialog({ siteId, lotId, formatId, onClose, onDone, returnFocusRef }: { siteId: string; lotId: string; formatId: 'PK04' | 'PK08'; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [pv, setPv] = useState<FillPv | null>(null); const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(`fill-${crypto.randomUUID()}`);
  async function preview() { try { setPv(await post<FillPv>(`/warehouse/sites/${siteId}/fill/preview`, { sourceLotId: lotId, formatId })); } catch (e) { setMsg(msgOf(e, 'Anteprima non disponibile')); } }
  async function go() { setBusy(true); try { await post(`/warehouse/sites/${siteId}/fill`, { sourceLotId: lotId, formatId }, { 'Idempotency-Key': k.current }); await refresh(); setMsg('Contenitore riempito.'); onDone(); } catch (e) { setMsg(msgOf(e, 'Travaso non riuscito')); } finally { setBusy(false); } }
  return (
    <ConfirmDialog open title={formatId === 'PK08' ? 'Travaso in IBC' : 'Travaso in fusto'} object="Contenitore intero, ordine d’acquisto (FIFO)" confirmLabel="Travasa" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={!pv ? 'Calcola il costo' : pv.blocked.length ? pv.blocked.join('; ') : undefined}
      summary={<div className="oe-stack">
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola costo</Button></div>
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.join(' · ')}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[{ label: `Contenuto (${fmt(pv.quantity, 0)})`, amount: pv.cost.contentEur }, { label: `Quota d’uso del contenitore${pv.containerSerial ? ` n. ${pv.containerSerial}` : ''}${pv.containerStatus === 'clean' ? ' (riuso, con pulizia del ciclo)' : ''}`, amount: pv.cost.containerEur }, { label: 'Travaso diretto', amount: pv.cost.transferEur }, { label: 'Costo storico del lotto', amount: pv.cost.totalEur }]} warnings={pv.rules} /> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-071
interface Exp { id: string; product: string; category: string; cultivar: string | null; quantity: number; unit: string; bookValueEur: string; status: string; ageMonths: number; expiresAt: string | null; kind: string; q: number; qSnapshot: number | null; class: string | null;
  expiry: { state: string; discount: number; discountFromMonth?: number; expiryMonth?: number }; scrap: { allowed: boolean; reason?: string; writeOffEur?: string }; notes: string[] }
export function LotExpiryPage() {
  const { path } = useRouter(); const lotId = seg(path, 2);
  const e = useApi<Exp>(lotId ? `/warehouse/lots/${lotId}/expiry` : null); const { refresh } = useSession(); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  if (e.error && !e.data) return e.error.status === 404 ? <EmptyState title="Lotto non disponibile" kind="no_data" cta={{ label: 'Torna al magazzino', href: '/magazzino' }} /> : <ErrorState message={e.error.message} onRetry={e.reload} />;
  if (!e.data) return <LoadingState label="Carico scadenze" />;
  const d = e.data;
  async function scrap() { setBusy(true); try { await post(`/warehouse/lots/${d.id}/scrap`, {}); await refresh(); setMsg('Lotto scartato: valore a costo.'); e.reload(); } catch (x) { setMsg(msgOf(x, 'Scarto non riuscito')); } finally { setBusy(false); } }
  const st = d.expiry.state === 'expired' ? <StatusLabel state="locked" label="Scaduto" reason="Vendita e uso bloccati" /> : d.expiry.state === 'discount' ? <StatusLabel state="ready" label={`Sconto ${fmt(d.expiry.discount * 100, 0)}%`} /> : <StatusLabel state="completed" label="Entro i termini" />;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Scadenze e declassamento</h1><p className="oe-meta">{PRODUCT[d.product] ?? d.product} · {d.category}{d.cultivar ? ` · ${d.cultivar}` : ''} · {fmt(d.quantity, 1)} {unitLabel(d.unit)}</p></div><Link to="/magazzino">Torna al magazzino</Link></div>
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Età" value={{ status: 'available', value: `${fmt(d.ageMonths, 1)} mesi` }} period={d.expiry.discountFromMonth !== undefined ? `sconto dal mese ${d.expiry.discountFromMonth}, scadenza al ${d.expiry.expiryMonth}` : undefined} />
        <KPI label="Q attuale" value={{ status: 'available', value: fmt(d.q, 1) }} period={d.qSnapshot !== null ? `all’origine ${fmt(d.qSnapshot, 1)}` : undefined} />
        <KPI label="Classe" value={d.class ? { status: 'available', value: d.class } : { status: 'unavailable', reason: d.kind === 'table' ? 'Olive: nessuna classe' : 'Non disponibile' }} />
        <KPI label="Costo storico" value={{ status: 'available', value: <Money value={d.bookValueEur} /> }} />
      </section>
      <Card title="Stato">{st}<p className="oe-meta">Scadenza: {utc(d.expiresAt)}</p>{d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}</Card>
      {d.scrap.allowed ? <Button variant="secondary" loading={busy} onClick={() => void scrap()}>Scarta lotto scaduto ({formatDecimal(d.scrap.writeOffEur ?? '0')} € a costo)</Button> : <LockedAction label="Scarto" kind="unlock" reason={d.scrap.reason ?? ''} />}
      {msg ? <Banner tone="info">{msg}</Banner> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-079
export function TransitPage() {
  const t = useApi<{ inbound: Array<{ id: string; kind: string; origin: string; destination: { districtId: string }; goods: string; valueEur: string; eta: string; reservedPlaces: number }>; blocked: Array<{ message: string }>; notes: string[] }>('/warehouse/transit');
  if (t.error && !t.data) return <ErrorState message={t.error.message} onRetry={t.reload} />;
  if (!t.data) return <LoadingState label="Carico i transiti" />;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Spedizioni e merce in transito</h1></div><Link to="/magazzino">Torna al magazzino</Link></div>
      {t.data.inbound.length ? <DataTable caption="In arrivo" rows={t.data.inbound} rowId={(r) => r.id} columns={[
        { key: 'k', header: 'Tipo', render: (r) => r.kind }, { key: 'o', header: 'Origine', render: (r) => r.origin }, { key: 'd', header: 'Destinazione', render: (r) => r.destination.districtId },
        { key: 'g', header: 'Merce', render: (r) => r.goods }, { key: 'e', header: 'Arrivo', render: (r) => utc(r.eta) }, { key: 'p', header: 'Posti riservati', align: 'right', render: (r) => String(r.reservedPlaces) }, { key: 'v', header: 'Valore', align: 'right', render: (r) => <Money value={r.valueEur} /> },
      ]} /> : <EmptyState title="Nessuna merce in transito" kind="no_data" message="Gli acquisti di packaging in arrivo compaiono qui fino alla consegna." />}
      {t.data.blocked.map((b) => <LockedAction key={b.message} label="Spedizioni in uscita" kind="unlock" reason={b.message} />)}
      {t.data.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-080
interface Ctr { id: string; serial: string; districtId: string; formatId: string; status: string; statusLabel: string; ownership: string; purchaseEur: string; residualEur: string; pendingCleaningEur: string; uses: number; cycle: number; reusable: boolean; cleaningEur: number | null;
  content: { product: string; quantity: number; unit: string | null; valueEur: string } | null; history: Array<{ at: string; kind: string }> }
interface Ret { id: string; containerId: string; counterparty: string; freightPayer: string; dueAt: string; slotAt: string; status: string; blockedReason: string | null; processedAt: string | null }
const CSTATE: Record<string, 'running' | 'completed' | 'ready' | 'locked' | 'unavailable'> = { full: 'running', empty: 'completed', clean: 'completed', dirty: 'locked', cleaning: 'running', at_counterparty: 'ready', ceded: 'unavailable', retired: 'unavailable', in_transit: 'running', returning: 'running' };
export function ContainersPage() {
  const c = useApi<{ containers: Ctr[]; returns: { weekday: string; utcHour: number | null; nextSlotAt: string | null; obligations: Ret[]; blocked: { message: string }; pending: string | null }; reuse: { referenceUses: number; cleaningEur: Record<string, number>; pending: string | null }; notes: string[] }>('/warehouse/containers');
  const [sel, setSel] = useState<string | null>(null); const [clean, setClean] = useState<Ctr | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico i contenitori" />;
  const d = c.data; const s = d.containers.find((x) => x.id === sel);
  const KIND: Record<string, string> = { purchased: 'Acquistato', filled: 'Riempito', emptied: 'Svuotato (sporco)', ceded: 'Ceduto', dispatched: 'Presso la controparte', returned: 'Rientrato (sporco)', cleaning: 'Pulizia autorizzata', cleaned: 'Pulito, disponibile', retired: 'Dismesso', return_blocked: 'Reso bloccato (P0-09)' };
  const n = (st: string) => d.containers.filter((x) => x.status === st).length;
  const name = (x: Ctr) => `${x.formatId === 'PK08' ? 'IBC' : 'Fusto'} n. ${x.serial}`;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Fusti e IBC</h1><p className="oe-meta">Pieni {n('full')} · vuoti nuovi {n('empty')} · sporchi {n('dirty')} · in pulizia {n('cleaning')} · disponibili per il riutilizzo {n('clean')} · presso controparti {n('at_counterparty')}</p></div><Link to="/magazzino">Torna al magazzino</Link></div>
      {d.containers.length ? <DataTable caption="Contenitori individuali" rows={d.containers} rowId={(x) => x.id} columns={[
        { key: 'n', header: 'Contenitore', render: (x) => <Button variant="secondary" onClick={() => setSel(x.id)}>{name(x)}</Button> },
        { key: 'd', header: 'Sede', render: (x) => x.districtId }, { key: 's', header: 'Stato', render: (x) => <StatusLabel state={CSTATE[x.status] ?? 'ready'} label={x.statusLabel} /> },
        { key: 'c', header: 'Contenuto', render: (x) => (x.content ? `${PRODUCT[x.content.product] ?? x.content.product} ${fmt(x.content.quantity, 0)} ${unitLabel(x.content.unit ?? '')}`.trim() : '—') },
        { key: 'p', header: 'Proprietà', render: (x) => x.ownership }, { key: 'u', header: 'Usi · ciclo', align: 'right', render: (x) => `${x.uses} · ${x.cycle}` },
        { key: 'v', header: 'Acquisto · residuo', align: 'right', render: (x) => <span><Money value={x.purchaseEur} /> · <Money value={x.residualEur} /></span> },
        { key: 'a', header: 'Azioni', render: (x) => (x.status === 'dirty' ? <Button ref={trigger} variant="secondary" onClick={() => setClean(x)}>Pulisci ({formatDecimal(String(x.cleaningEur ?? 0))} €)</Button> : x.status === 'cleaning' ? <span className="oe-meta">In elaborazione</span> : '—') },
      ]} /> : <EmptyState title="Nessun contenitore" kind="no_data" message="Fusti (PK04) e IBC (PK08) si acquistano dal magazzino; sono contenitori interi, senza sconto." cta={{ label: 'Magazzino', href: '/magazzino' }} />}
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
      {clean ? <CleaningDialog container={clean} label={name(clean)} onClose={() => setClean(null)} onDone={c.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}
function CleaningDialog({ container, label, onClose, onDone, returnFocusRef }: { container: Ctr; label: string; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const pv = useApi<{ costEur: string; cycle: number; blocked: string[]; rules: string[] }>(`/warehouse/containers/${container.id}/cleaning`);
  const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  async function go() { setBusy(true); try { await post(`/warehouse/containers/${container.id}/cleaning`, {}); await refresh(); setMsg('Pulizia autorizzata: il contenitore torna disponibile appena elaborata.'); onDone(); } catch (e) { setMsg(msgOf(e, 'Pulizia non riuscita')); } finally { setBusy(false); } }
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
  fullContainers: Array<{ id: string; serial: string; siteId: string; formatId: string; quantity: number; product: string; cultivar: string | null }>;
  transfers: Array<{ id: string; statusLabel: string; status: string; departedAt: string; arriveAt: string; returnArriveAt: string | null }> }
interface CtPv { containers: number; formatId: string | null; quantity: number; palletEq: number; freight: { available: true; outboundEur: string; returnEur: string; minutes: number } | { available: false; reason: string }; unloadEur: string; totalEur: string | null; blocked: string[]; rules: string[] }
export function ContainerTransferCard({ onDone }: { onDone: () => void }) {
  const v = useApi<CtView>('/industry/container-transfers'); const { refresh } = useSession();
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [target, setTarget] = useState(''); const [sel, setSel] = useState<string[]>([]);
  const [pv, setPv] = useState<CtPv | null>(null); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null); const [busy, setBusy] = useState(false); const k = useRef(`ct-${crypto.randomUUID()}`);
  const d = v.data; if (!d) return null;
  const f = from || d.sites[0]?.id || ''; const t = to || d.sites.find((x) => x.id !== f)?.id || '';
  const cont = d.fullContainers.filter((x) => x.siteId === f); const tanks = d.tanks.filter((x) => x.siteId === t); const tg = target || tanks[0]?.id || '';
  const site = (id: string) => d.sites.find((x) => x.id === id)?.districtId ?? '—';
  const body = () => ({ fromSiteId: f, toSiteId: t, containerIds: sel, targetLocationId: tg });
  const reset = () => { setPv(null); k.current = `ct-${crypto.randomUUID()}`; };
  return (
    <Card title="Trasferimento di sfuso e semilavorati fra sedi (contenitori propri)">
      {d.sites.length < 2 ? <EmptyState title="Serve una seconda sede" kind="no_data" message="Il trasferimento richiede due sedi proprie attive." /> : <>
        <div className="oe-row">
          <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Da<select aria-label="Sede di origine" style={{ maxWidth: "100%" }} value={f} onChange={(e) => { setFrom(e.target.value); setSel([]); reset(); }}>{d.sites.map((x) => <option key={x.id} value={x.id}>{x.districtId}</option>)}</select></label>
          <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>A<select aria-label="Sede di destinazione" style={{ maxWidth: "100%" }} value={t} onChange={(e) => { setTo(e.target.value); setTarget(''); reset(); }}>{d.sites.filter((x) => x.id !== f).map((x) => <option key={x.id} value={x.id}>{x.districtId}</option>)}</select></label>
          <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Serbatoio o silo di destinazione<select aria-label="Serbatoio o silo di destinazione" style={{ maxWidth: "100%" }} value={tg} onChange={(e) => { setTarget(e.target.value); reset(); }}>{tanks.map((x) => <option key={x.id} value={x.id}>{`${x.type === 'inox_tank' ? 'Serbatoio inox' : 'Silo mensa'} · ${fmt(x.used, 0)}/${fmt(x.capacity, 0)}${x.content ? ` · ${x.content}` : ' · vuoto'}`}</option>)}</select></label>
        </div>
        {cont.length ? <fieldset className="oe-stack"><legend>Contenitori pieni nella sede d’origine</legend>{cont.map((x) => <label key={x.id}><input type="checkbox" checked={sel.includes(x.id)} onChange={(e) => { setSel(e.target.checked ? [...sel, x.id] : sel.filter((y) => y !== x.id)); reset(); }} /> {`${x.formatId === 'PK08' ? 'IBC' : 'Fusto'} n. ${x.serial} · ${PRODUCT[x.product] ?? x.product}${x.cultivar ? ` ${x.cultivar}` : ''} · ${fmt(x.quantity, 0)}`}</label>)}</fieldset>
          : <p className="oe-meta">Nessun contenitore pieno in {site(f)}.</p>}
        <div><Button variant="secondary" {...(busy ? { disabledReason: 'Operazione in corso' } : !sel.length || !tg ? { disabledReason: 'Scegli contenitori e destinazione' } : {})} onClick={() => void (async () => { setMsg(null); try { setPv(await post<CtPv>('/industry/container-transfers/preview', body())); } catch (e) { setMsg({ tone: 'warning', text: e instanceof ApiError ? e.message : 'Preventivo non disponibile' }); } })()}>Preventivo trasferimento</Button></div>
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
