import { useRef, useState } from 'react';
import { AssetCard, ConfirmDialog, LoadingState, LockedAction, LotDetail, Money, ProgressTimer, QuoteSummary } from '../../../ui/components';
import { Banner, Button } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';

/**
 * M06-S02/S03 — dialoghi del mercato. Ogni importo, blocco e regola arriva dal server; nessun commit all'apertura,
 * conferma unica con chiave di idempotenza stabile per intento.
 * OE-074 acquisto olive NPC (bloccato: P0-12), OE-075 pubblica inserzione, OE-076/OE-099 conferma acquisto P2P,
 * OE-077 pubblicazione asta, OE-078 rilancio con liquidità vincolata.
 */
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const fmt = (n: number, d = 0) => formatDecimal(n.toFixed(d));
const unitOf = (u: string) => (u === 'l' ? 'L' : u === 'unit' ? 'pz' : u);
const PRODUCT: Record<string, string> = { FRESH_OLIVES: 'Olive fresche', OIL: 'Olio', TABLE_OLIVES: 'Olive trattate', PACKAGING: 'Packaging' };
type FocusRef = React.RefObject<HTMLElement | null>;
function useIntentKey(prefix: string) {
  const k = useRef<{ intent: string; key: string } | null>(null);
  return (intent: string) => { if (!k.current || k.current.intent !== intent) k.current = { intent, key: `${prefix}-${crypto.randomUUID()}` }; return k.current.key; };
}

// ------------------------------------------------------------------------------------------------ OE-074
export function NpcOlivesDialog({ onClose, returnFocusRef }: { onClose: () => void; returnFocusRef: FocusRef }) {
  return (
    <ConfirmDialog open title="Acquisto olive NPC in campagna" object="Offerta NPC finita per azienda, prezzo dall’equilibrio domanda/offerta" confirmLabel="Acquista" cancelLabel="Chiudi" onConfirm={() => undefined} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason="Seed dell’offerta NPC non approvato (P0-12): nessuna disponibilità inventata"
      summary={<div className="oe-stack">
        <LockedAction label="Acquisto olive NPC" kind="parameter" reason="market.npc_offer_seed_required pendente (P0-12): i bacini NPC sono finiti e persistenti per azienda; senza seed approvato non esiste offerta." />
        <p className="oe-meta">Quando il parametro sarà approvato, il pagamento userà l’anticipo minimo e il credito fornitori (Finanza → Fornitori), come per gli altri fornitori NPC.</p>
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-075
interface SellableLot { id: string; product: string; cultivar: string | null; harvestSeason: number | null; unit: string; formatLabel: string | null; method: string | null; district: string | null; free: number; q: number; cls: string | null; unitKind: string; step: number; maxQty: number; unitLabel: string; stepLabel: string; bookValueEur: string }
interface ListingPv { lot: { id: string; quantity: number; free: number; q: number; cls: string | null; unit: string }; unit: { kind: string; step: number; maxQty: number; unitLabel: string; stepLabel: string } | null; value: { goodsEur: string; feeRate: number; feeEur: string } | null; blocked: string[]; rules: string[] }
const lotLabel = (l: SellableLot) => `${PRODUCT[l.product] ?? l.product}${l.cultivar ? ` ${l.cultivar}` : ''}${l.cls ? ` ${l.cls}` : ''}${l.method ? ` ${l.method}` : ''}${l.formatLabel ? ` · ${l.formatLabel}` : ''} · ${fmt(l.free, 0)} ${unitOf(l.unit)}`;
export function PublishListingDialog({ onClose, onDone, returnFocusRef }: { onClose: () => void; onDone: () => void; returnFocusRef: FocusRef }) {
  const lots = useApi<{ lots: SellableLot[] }>('/market/p2p/sellable-lots');
  const [lotId, setLotId] = useState(''); const [qty, setQty] = useState(''); const [price, setPrice] = useState(''); const [terms, setTerms] = useState<'ceded' | 'returnable'>('returnable');
  const [pv, setPv] = useState<ListingPv | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [done, setDone] = useState<string | null>(null);
  const keyFor = useIntentKey('listing');
  const lot = lots.data?.lots.find((l) => l.id === lotId) ?? null;
  const body = () => ({ lotId, quantity: Number(qty), unitPriceEur: Number(price).toFixed(4), ...(lot?.unitKind === 'bulk_container' ? { containerTerms: terms } : {}) });
  const reset = () => { setPv(null); setDone(null); };
  async function preview() { setErr(null); try { setPv(await post<ListingPv>('/market/p2p/listings/preview', body())); } catch (e) { setErr(msgOf(e, 'Anteprima non disponibile')); } }
  async function publish() {
    setBusy(true); setErr(null);
    try { await post('/market/p2p/listings', body(), { 'Idempotency-Key': keyFor(JSON.stringify(body())) }); setDone('Inserzione pubblicata: la quantità resta riservata nel deposito fino a vendita o ritiro.'); onDone(); }
    catch (e) { setErr(msgOf(e, 'Pubblicazione non riuscita')); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog open title="Pubblica inserzione P2P" object="Lotto, quantità e prezzo unitario libero" confirmLabel={done ? 'Pubblicata' : 'Pubblica'} cancelLabel="Chiudi" submitting={busy} onConfirm={() => void publish()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={done ? done : !pv ? 'Calcola l’anteprima' : pv.blocked.length ? pv.blocked.join('; ') : undefined}
      summary={<div className="oe-stack">
        {!lots.data ? <LoadingState label="Carico i lotti vendibili" /> : !lots.data.lots.length
          ? <Banner tone="info">Nessun lotto vendibile: olive fresche nel deposito di campo, olio in fusti/IBC pieni, confezionato su pallet interi o packaging.</Banner>
          : <label className="oe-field">Lotto<select value={lotId} onChange={(e) => { setLotId(e.target.value); const l = lots.data!.lots.find((x) => x.id === e.target.value); setQty(l ? String(l.unitKind === 'fresh' || l.unitKind === 'packaging' ? Math.min(l.free, 1000) : l.step) : ''); reset(); }}>
              <option value="">Scegli un lotto</option>{lots.data.lots.map((l) => <option key={l.id} value={l.id}>{lotLabel(l)}</option>)}</select></label>}
        {lot ? <>
          <LotDetail lot={{ sku: lotLabel(lot), quantity: String(lot.free), unit: lot.unit === 'unit' ? 'pz' : lot.unit, costHistorical: lot.bookValueEur, season: lot.harvestSeason, location: lot.district }} />
          <p className="oe-meta">Unità vendibile: {lot.stepLabel}; qualità attuale {fmt(lot.q, 1)} (dal lotto, non modificabile).</p>
          <label className="oe-field">Quantità ({unitOf(lot.unit)})<input type="number" min={lot.step} step={lot.unitKind === 'fresh' || lot.unitKind === 'packaging' ? 1 : lot.step} value={qty} onChange={(e) => { setQty(e.target.value); reset(); }} /></label>
          <label className="oe-field">Prezzo unitario (€/{unitOf(lot.unit)})<input type="number" min={0.0001} step={0.0001} value={price} onChange={(e) => { setPrice(e.target.value); reset(); }} /></label>
          {lot.unitKind === 'bulk_container' ? <label className="oe-field">Contenitore<select value={terms} onChange={(e) => { setTerms(e.target.value as 'ceded' | 'returnable'); reset(); }}><option value="returnable">a rendere (resta tuo)</option><option value="ceded">ceduto con la merce</option></select></label> : null}
          <div><Button variant="secondary" onClick={() => void preview()} {...(!price ? { disabledReason: 'Indica il prezzo' } : {})}>Calcola anteprima</Button></div>
        </> : null}
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv?.value ? <QuoteSummary state="ready" lines={[{ label: 'Valore dell’offerta', amount: pv.value.goodsEur }, { label: `Commissione merci ${fmt(pv.value.feeRate * 100, 1)}%`, amount: pv.value.feeEur }]} warnings={pv.rules} /> : null}
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.join(' · ')}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-076 / OE-099
export interface BuyListing { id: string; seller: string; kind: string; unit: string; stepQty: number; remainingQty: number; unitPriceEur: string; label: string }
interface Quote { quantity: number; remainingAfter: number; goodsEur: string | null; freight: { available: boolean; eur?: string; minutes?: number; basis?: string; reason?: string }; totalEur: string | null; places: number; blocked: Array<{ message: string }>; rules: string[] }
export function BuyListingDialog({ l, sites, onClose, onDone, returnFocusRef }: { l: BuyListing; sites: Array<{ id: string; districtId: string }>; onClose: () => void; onDone: () => void; returnFocusRef: FocusRef }) {
  const [qty, setQty] = useState(String(l.kind === 'fresh' || l.kind === 'packaging' ? Math.min(l.remainingQty, 1000) : l.stepQty)); const [site, setSite] = useState(sites[0]?.id ?? '');
  const [q, setQ] = useState<Quote | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [done, setDone] = useState<string | null>(null);
  const { refresh } = useSession(); const keyFor = useIntentKey('buy');
  const body = () => ({ quantity: Number(qty), destSiteId: site });
  async function quote() { setErr(null); setDone(null); try { setQ(await post<Quote>(`/market/p2p/listings/${l.id}/quote`, body())); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function buy() {
    if (!q?.totalEur) return; setBusy(true); setErr(null);
    try { await post(`/market/p2p/listings/${l.id}/buy`, { ...body(), expectedTotalEur: q.totalEur }, { 'Idempotency-Key': keyFor(JSON.stringify(body()) + q.totalEur) }); await refresh(); setDone('Acquisto confermato: merce, liquidità e spazio riservati; spedizione automatica.'); onDone(); }
    catch (e) { setErr(msgOf(e, 'Acquisto non riuscito')); if (e instanceof ApiError && e.code === 'QUOTE_EXPIRED') setQ(null); } finally { setBusy(false); }
  }
  const ready = q && q.freight.available && q.totalEur && !q.blocked.length;
  return (
    <ConfirmDialog open title="Conferma acquisto P2P" object={`${l.label} · venditore ${l.seller}`} confirmLabel={done ? 'Confermato' : 'Conferma acquisto'} cancelLabel="Chiudi" submitting={busy} onConfirm={() => void buy()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={done ? done : !q ? 'Calcola il preventivo' : !ready ? (q.freight.reason ?? q.blocked.map((b) => b.message).join('; ')) || 'Preventivo non disponibile' : undefined}
      summary={<div className="oe-stack">
        <p className="oe-meta">Residuo {fmt(l.remainingQty, 0)} {unitOf(l.unit)} · {formatDecimal(l.unitPriceEur)} €/{unitOf(l.unit)}{l.kind !== 'fresh' && l.kind !== 'packaging' ? ` · multipli di ${fmt(l.stepQty, 0)} ${unitOf(l.unit)}` : ''}</p>
        <label className="oe-field">Quantità ({unitOf(l.unit)})<input type="number" min={l.stepQty} step={l.kind === 'fresh' || l.kind === 'packaging' ? 1 : l.stepQty} value={qty} onChange={(e) => { setQty(e.target.value); setQ(null); }} /></label>
        <label className="oe-field">Sede di destinazione<select value={site} onChange={(e) => { setSite(e.target.value); setQ(null); }}>{sites.length ? sites.map((s) => <option key={s.id} value={s.id}>{s.districtId}</option>) : <option value="">Nessuna sede</option>}</select></label>
        <div><Button variant="secondary" onClick={() => void quote()} {...(!site ? { disabledReason: 'Serve una sede di destinazione' } : {})}>Calcola preventivo</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {q ? (q.freight.available && q.totalEur
          ? <QuoteSummary state="ready" lines={[{ label: 'Costo merce', amount: q.goodsEur }, { label: `Trasporto (${q.freight.basis ?? ''})`, amount: q.freight.eur ?? null }, { label: 'Totale', amount: q.totalEur }, { label: 'Residuo del venditore dopo l’acquisto', quantity: String(q.remainingAfter), unit: unitOf(l.unit) }]} warnings={q.rules} />
          : <QuoteSummary state="unavailable" lines={[]} reason={`Preventivo non disponibile: ${q.freight.reason ?? q.blocked.map((b) => b.message).join('; ')}`} />) : null}
        {q?.blocked.length ? <Banner tone="warning">{q.blocked.map((b) => b.message).join(' · ')}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-077
export interface EligibleAsset { id: string; type: string; assetType: 'agri_machine' | 'site' | 'agri_plot' | null; label: string; district: string; reasons: string[]; eligible: boolean; snapshot: Record<string, unknown> }
interface AuctionPv { asset: { label: string; district: string; bookEur?: string; landEur?: string; buildingNetEur?: string; remainingLifeAnnate?: number }; durationH: number; endsAt: string; minRaiseFraction: number; feeRate: number; blocked: string[]; rules: string[] }
export function PublishAuctionDialog({ assets, onClose, onDone, returnFocusRef }: { assets: EligibleAsset[]; onClose: () => void; onDone: () => void; returnFocusRef: FocusRef }) {
  const ok = assets.filter((a) => a.eligible && a.assetType);
  const [id, setId] = useState(ok[0]?.id ?? ''); const [price, setPrice] = useState('');
  const [pv, setPv] = useState<AuctionPv | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [done, setDone] = useState<string | null>(null);
  const keyFor = useIntentKey('auction');
  const a = ok.find((x) => x.id === id);
  const body = () => ({ assetType: a!.assetType!, assetId: id, startPriceEur: Number(price).toFixed(2) });
  async function preview() { setErr(null); try { setPv(await post<AuctionPv>('/market/auctions/preview', body())); } catch (e) { setErr(msgOf(e, 'Anteprima non disponibile')); } }
  async function publish() {
    setBusy(true); setErr(null);
    try { await post('/market/auctions', body(), { 'Idempotency-Key': keyFor(JSON.stringify(body())) }); setDone('Asta pubblicata: l’asset non è utilizzabile fino alla chiusura.'); onDone(); }
    catch (e) { setErr(msgOf(e, 'Pubblicazione non riuscita')); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog open title="Pubblicazione asta asset" object="Prezzo di partenza; durata, rilancio minimo e commissione dal registro" confirmLabel={done ? 'Pubblicata' : 'Pubblica asta'} cancelLabel="Chiudi" submitting={busy} onConfirm={() => void publish()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={done ? done : !pv ? 'Calcola l’anteprima' : pv.blocked.length ? pv.blocked.join('; ') : undefined}
      summary={<div className="oe-stack">
        {!ok.length ? <Banner tone="info">Nessun asset eleggibile: vedi i motivi nell’elenco dei tuoi asset.</Banner> : <>
          <label className="oe-field">Asset<select value={id} onChange={(e) => { setId(e.target.value); setPv(null); setDone(null); }}>{ok.map((x) => <option key={x.id} value={x.id}>{`${x.type} · ${x.label} · ${x.district}`}</option>)}</select></label>
          {a ? <AssetCard code={a.assetType === 'site' ? 'SEDE' : a.assetType === 'agri_plot' ? String(a.snapshot.sku ?? 'TERRENO') : String(a.snapshot.machineId ?? 'MEZZO')} title={a.label} subtitle={`${a.type} · ${a.district}`}
            meta={[...(a.snapshot.bookEur ? [{ label: 'Valore di libro', value: <Money value={String(a.snapshot.bookEur)} /> }] : []), ...(a.snapshot.remainingLifeAnnate !== undefined ? [{ label: 'Vita residua', value: `${String(a.snapshot.remainingLifeAnnate)} annate` }] : []),
              ...(a.assetType === 'agri_plot' ? [{ label: 'Terreno a libro', value: <Money value={String(a.snapshot.landBookEur)} /> }, { label: 'Migliorie nette', value: <Money value={String(a.snapshot.improvementsBookEur)} /> },
                { label: 'Età', value: `${String(a.snapshot.ageAnnate)} annate` }, { label: 'Salute / fertilità', value: `${fmt(Number(a.snapshot.health), 3)} / ${fmt(Number(a.snapshot.fertility), 3)}` }, { label: 'Riserve', value: fmt(Number(a.snapshot.reserves), 1) },
                { label: 'Subentro', value: a.snapshot.basis === 'harvest_closed' ? 'raccolto dell’annata chiuso' : 'annata non avviata' }] : [])]} /> : null}
          <label className="oe-field">Prezzo di partenza (€)<input type="number" min={0.01} step={0.01} value={price} onChange={(e) => { setPrice(e.target.value); setPv(null); setDone(null); }} /></label>
          <div><Button variant="secondary" onClick={() => void preview()} {...(!price ? { disabledReason: 'Indica il prezzo di partenza' } : {})}>Calcola anteprima</Button></div>
        </>}
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[{ label: 'Prezzo di partenza', amount: Number(price).toFixed(2) }, { label: 'Durata', quantity: String(pv.durationH), unit: 'h reali' }, { label: 'Rilancio minimo', quantity: fmt(pv.minRaiseFraction * 100, 0), unit: '%' }, { label: 'Commissione (a carico dell’acquirente)', quantity: fmt(pv.feeRate * 100, 0), unit: '%' }]} warnings={pv.rules} /> : null}
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.join(' · ')}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-078
export interface AuctionRowUi { id: string; label: string; publishedAt: string; endsAt: string; minNextBidEur: string; bestBidEur: string | null; feeRate: number; seller: string }
interface BidPv { minBidEur: string; amountEur: string; feeEur: string; reservedEur: string; endsAt: string; bestBidEur: string | null; blocked: string[] }
export function BidDialog({ a, onClose, onDone, returnFocusRef }: { a: AuctionRowUi; onClose: () => void; onDone: () => void; returnFocusRef: FocusRef }) {
  const [amount, setAmount] = useState(a.minNextBidEur); const [pv, setPv] = useState<BidPv | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [done, setDone] = useState<string | null>(null);
  const { refresh } = useSession(); const keyFor = useIntentKey('bid');
  async function preview() { setErr(null); setDone(null); try { setPv(await post<BidPv>(`/market/auctions/${a.id}/bid/preview`, { amountEur: Number(amount).toFixed(2) })); } catch (e) { setErr(msgOf(e, 'Anteprima non disponibile')); } }
  async function place() {
    setBusy(true); setErr(null);
    try { await post(`/market/auctions/${a.id}/bid`, { amountEur: Number(amount).toFixed(2) }, { 'Idempotency-Key': keyFor(`${a.id}:${Number(amount).toFixed(2)}`) }); await refresh(); setDone('Sei il miglior offerente: offerta e commissione restano vincolate fino a rilancio superiore o chiusura.'); onDone(); }
    catch (e) { setErr(msgOf(e, 'Offerta non riuscita')); setPv(null); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog open title="Rilancio asta" object={`${a.label} · venditore ${a.seller}`} confirmLabel={done ? 'Offerta registrata' : 'Conferma offerta'} cancelLabel="Chiudi" submitting={busy} onConfirm={() => void place()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={done ? done : !pv ? 'Calcola la liquidità vincolata' : pv.blocked.length ? pv.blocked.join('; ') : undefined}
      summary={<div className="oe-stack">
        <ProgressTimer startIso={a.publishedAt} endIso={a.endsAt} label="Chiusura dell’asta" />
        <p className="oe-meta">Miglior offerta: {a.bestBidEur ? <Money value={a.bestBidEur} /> : 'nessuna'} · offerta minima <Money value={a.minNextBidEur} /></p>
        <label className="oe-field">La tua offerta (€)<input type="number" min={Number(a.minNextBidEur)} step={0.01} value={amount} onChange={(e) => { setAmount(e.target.value); setPv(null); }} /></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola liquidità vincolata</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[{ label: 'Offerta', amount: pv.amountEur }, { label: `Commissione ${fmt(a.feeRate * 100, 0)}%`, amount: pv.feeEur }, { label: 'Liquidità vincolata', amount: pv.reservedEur }]}
          warnings={['Se un altro offerente rilancia, la liquidità torna subito disponibile.', 'Alla chiusura, se sei il miglior offerente, acquisisci automaticamente anche offline.']} /> : null}
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.join(' · ')}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
      </div>} />
  );
}
