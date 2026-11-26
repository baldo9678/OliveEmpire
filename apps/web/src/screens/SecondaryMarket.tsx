import { useEffect, useMemo, useState } from 'react';
import { Dialog, errorText } from '../components/Ui';
import {
  commerceApi, farmApi, industryApi, newIdempotencyKey, type BookOrder, type LocationDto, type LotDto, type MyOrder, type ReferencePrice, type TradeDto,
} from '../lib/api';
import { formatDateTime, formatEuro, formatQty, specLabel, unitShort } from '../lib/format';

/** Commissione per controparte e tariffe di trasporto (§13, §10): solo per l'anteprima, il server ricalcola. */
const FEE = 0.005;
const RATE = { regional: 0.02, interregional: 0.08 };
const KG_PER_UNIT: Record<string, number> = { oil_bulk: 0.915, oil_bottle_500: 0.86, olive_sivigliana: 1, olive_debittered: 1 };

/** Chiave di specifica di un lotto, come sul server (prodotto + classe o calibro). */
export function lotSpec(l: LotDto): string | null {
  if (l.attributes.conforming === false) return null;
  if (l.productCode === 'oil_bulk' || l.productCode === 'oil_bottle_500') {
    const c = String(l.attributes.oilClass ?? l.categoryCode ?? '');
    return c === 'evo' || c === 'virgin' ? `${l.productCode}:${c}` : null;
  }
  if ((l.productCode === 'olive_sivigliana' || l.productCode === 'olive_debittered') && l.categoryCode) return `${l.productCode}:${l.categoryCode}`;
  return null;
}

export function SecondaryMarket({ revision, timezone, onChanged }: { revision: number; timezone: string; onChanged: () => void }) {
  const [specs, setSpecs] = useState<string[]>([]);
  const [refs, setRefs] = useState<ReferencePrice[]>([]);
  const [publicTrades, setPublicTrades] = useState<TradeDto[]>([]);
  const [spec, setSpec] = useState('oil_bulk:evo');
  const [book, setBook] = useState<BookOrder[] | null>(null);
  const [mine, setMine] = useState<{ orders: MyOrder[]; trades: TradeDto[] }>({ orders: [], trades: [] });
  const [lots, setLots] = useState<LotDto[]>([]);
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selling, setSelling] = useState<LotDto | null>(null);

  useEffect(() => {
    Promise.all([commerceApi.reference(), commerceApi.myOrders(), farmApi.inventory(), industryApi.locations()]).then(([r, m, i, l]) => {
      setSpecs(r.specs); setRefs(r.reference); setPublicTrades(r.trades); setMine(m); setLots(i.lots); setLocations(l.locations); setError(null);
    }).catch(() => setError('Impossibile caricare il mercato secondario.'));
  }, [revision]);
  useEffect(() => { commerceApi.book(spec).then((b) => setBook(b.orders)).catch(() => setBook([])); }, [spec, revision]);

  const ref = refs.find((r) => r.specKey === spec);
  const asks = (book ?? []).filter((o) => o.side === 'sell');
  const bids = (book ?? []).filter((o) => o.side === 'buy');
  const depthMax = Math.max(1, ...(book ?? []).map((o) => o.remaining));
  const myLots = lots.filter((l) => lotSpec(l) === spec && Number(l.quantityKg) - Number(l.reservedKg) > 0);
  const done = (m: string) => { setNotice(m); setError(null); onChanged(); };

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Mercato secondario</h1><p>Semilavorati e prodotti finiti fra aziende, a prezzo libero. Si esegue al prezzo dell’offerta già in book, con commissione dello 0,5% per parte. Le olive fresche si vendono solo al mercato ufficiale.</p></div>
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="market2">
        <nav className="spec-list" aria-label="Prodotti negoziabili">
          {specs.map((s) => {
            const r = refs.find((x) => x.specKey === s);
            return (
              <button key={s} aria-current={s === spec ? 'true' : undefined} onClick={() => setSpec(s)}>
                <span>{specLabel(s)}</span>
                <b className="num">{r ? formatEuro(r.price, { cents: true }) : '—'}</b>
              </button>
            );
          })}
        </nav>

        <section className="book" aria-labelledby="book-h">
          <header>
            <h2 id="book-h">{specLabel(spec)}</h2>
            {ref && <span className="small muted">Riferimento NPC {formatEuro(ref.price, { cents: true })} (fondamentale {formatEuro(ref.fundamental, { cents: true })}), {formatDateTime(ref.quoteTime, timezone)}</span>}
          </header>
          {book === null ? <p className="muted">Caricamento…</p> : (
            <div className="book-sides">
              <BookSide title="Offerte di vendita" orders={asks} max={depthMax} kind="ask" />
              <BookSide title="Richieste di acquisto" orders={bids} max={depthMax} kind="bid" />
            </div>
          )}
          {myLots.length > 0 && (
            <div className="inline-action">
              <span className="small">Hai {myLots.length} lott{myLots.length === 1 ? 'o' : 'i'} di questo prodotto.</span>
              {myLots.map((l) => <button key={l.id} className="btn btn-quiet btn-small" onClick={() => setSelling(l)}>Vendi {formatQty(Number(l.quantityKg) - Number(l.reservedKg), l.unit)} ({l.facilityName ?? l.locationName})</button>)}
            </div>
          )}
        </section>

        <BuyPanel spec={spec} refPrice={ref?.price ?? null} locations={locations} lots={lots} onDone={done} onError={setError} />
      </div>

      <div className="grid-2">
        <section className="table-wrap" aria-label="I miei ordini">
          <table>
            <thead><tr><th scope="col">I miei ordini</th><th scope="col" className="r">Prezzo</th><th scope="col" className="r">Residuo</th><th scope="col">Stato</th><th scope="col"><span className="sr-only">Azioni</span></th></tr></thead>
            <tbody>
              {mine.orders.length === 0 && <tr><td colSpan={5} className="muted small">Nessun ordine. Pubblica un’offerta o una richiesta.</td></tr>}
              {mine.orders.map((o) => (
                <tr key={o.id}>
                  <td>{o.side === 'buy' ? 'Acquisto' : 'Vendita'}: {specLabel(o.specKey)}</td>
                  <td className="r num">{formatEuro(o.price, { cents: true })}</td>
                  <td className="r num">{formatQty(o.remaining, o.unit)} di {formatQty(o.quantity, o.unit)}</td>
                  <td className="small">{ORDER_STATUS[o.status] ?? o.status}{o.status === 'open' || o.status === 'partially_filled' ? `, scade ${formatDateTime(o.expiresAt, timezone)}` : ''}</td>
                  <td className="r">{(o.status === 'open' || o.status === 'partially_filled') && (
                    <button className="btn btn-quiet btn-small" onClick={async () => {
                      try { await commerceApi.cancelOrder(o.id, newIdempotencyKey()); done('Ordine annullato: merce o cassa prenotata di nuovo disponibile.'); } catch (e) { setError(errorText(e)); }
                    }}>Annulla</button>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="table-wrap" aria-label="Scambi">
          <table>
            <thead><tr><th scope="col">Scambi recenti</th><th scope="col" className="r">Quantità</th><th scope="col" className="r">Prezzo</th><th scope="col">Quando</th></tr></thead>
            <tbody>
              {[...mine.trades.map((x) => ({ ...x, own: true })), ...publicTrades.filter((p) => !mine.trades.some((m) => m.id === p.id)).map((x) => ({ ...x, own: false }))]
                .sort((a, b) => b.executedAt.localeCompare(a.executedAt)).slice(0, 15).map((x) => (
                <tr key={x.id}>
                  <td>{x.own ? <b>{x.role === 'buy' ? 'Tuo acquisto' : 'Tua vendita'}</b> : 'Mercato'}: {specLabel(x.specKey)}</td>
                  <td className="r num">{formatQty(x.quantity, x.unit)}</td>
                  <td className="r num">{formatEuro(x.price, { cents: true })}</td>
                  <td className="num small">{formatDateTime(x.executedAt, timezone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      {selling && <SellOrderDialog lot={selling} refPrice={refs.find((r) => r.specKey === lotSpec(selling))?.price ?? null} onClose={() => setSelling(null)}
        onDone={(m) => { setSelling(null); done(m); }} />}
    </div>
  );
}

const ORDER_STATUS: Record<string, string> = { open: 'Aperto', partially_filled: 'Eseguito in parte', filled: 'Eseguito', cancelled: 'Annullato', expired: 'Scaduto' };

function BookSide({ title, orders, max, kind }: { title: string; orders: BookOrder[]; max: number; kind: 'ask' | 'bid' }) {
  return (
    <div className="book-side" data-kind={kind}>
      <h3>{title}</h3>
      {orders.length === 0 ? <p className="small muted">Nessun ordine aperto.</p> : (
        <ol>
          {orders.map((o) => (
            <li key={o.id}>
              <span className="depth" style={{ width: `${(o.remaining / max) * 100}%` }} aria-hidden="true" />
              <b className="num">{formatEuro(o.price, { cents: true })}</b>
              <span className="num">{formatQty(o.remaining, o.unit)}</span>
              <span className="small muted who">{o.companyName}
                {o.quality !== null ? `, qualità ${o.quality.toLocaleString('it-IT')}` : o.minQuality > 0 ? `, qualità ≥ ${o.minQuality}` : ''}
                {o.origin?.brand ? `, ${String(o.origin.brand)}` : ''}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const parseNum = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));

function BuyPanel({ spec, refPrice, locations, lots, onDone, onError }: { spec: string; refPrice: string | null; locations: LocationDto[]; lots: LotDto[];
  onDone: (m: string) => void; onError: (m: string) => void }) {
  const product = spec.split(':')[0]!;
  const isOil = product === 'oil_bulk';
  // Il silos riceve solo olio della stessa classe (o è vuoto); gli altri prodotti vanno in magazzino.
  const dests = locations.filter((l) => l.operational && (isOil ? l.type === 'silo' && lots.filter((x) => x.locationId === l.id).every((x) => lotSpec(x) === spec) : l.type === 'facility_warehouse'));
  const [dest, setDest] = useState('');
  const [qty, setQty] = useState('100');
  const [price, setPrice] = useState('');
  const [minQ, setMinQ] = useState('0');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPrice(refPrice ? refPrice.replace('.', ',') : ''); }, [spec, refPrice]);
  useEffect(() => { setDest((d) => (dests.some((x) => x.id === d) ? d : dests[0]?.id ?? '')); }, [spec, locations]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = parseNum(qty); const p = parseNum(price);
  const gross = q * p;
  const unit = isOil ? 'l' : product === 'oil_bottle_500' ? 'unit' : 'kg';
  const transportMax = q * (KG_PER_UNIT[product] ?? 1) * RATE.interregional;
  const key = useMemo(() => newIdempotencyKey(), [spec, dest, qty, price, minQ]);
  return (
    <aside className="panel buy-panel" aria-labelledby="buy-h">
      <h2 id="buy-h">Richiesta di acquisto</h2>
      <div className="pair">
        <div className="field"><label htmlFor="b-q">Quantità ({unitShort(unit)})</label><input id="b-q" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
        <div className="field"><label htmlFor="b-p">Prezzo massimo (€/{unitShort(unit)})</label><input id="b-p" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
      </div>
      <div className="field"><label htmlFor="b-d">Ricevi in</label>
        <select id="b-d" value={dest} onChange={(e) => setDest(e.target.value)}>
          {dests.length === 0 && <option value="">{isOil ? 'Serve un silos vuoto o con olio della stessa classe' : 'Serve il magazzino di uno stabilimento'}</option>}
          {dests.map((d) => <option key={d.id} value={d.id}>{d.type === 'silo' ? d.name : 'Magazzino'}, {d.ownerName}</option>)}
        </select></div>
      <div className="field"><label htmlFor="b-m">Qualità minima accettata</label><input id="b-m" type="number" min={0} max={100} value={minQ} onChange={(e) => setMinQ(e.target.value)} /></div>
      {q > 0 && p > 0 && (
        <dl className="kv">
          <dt>Controvalore massimo</dt><dd className="num">{formatEuro(gross.toFixed(2), { cents: true })}</dd>
          <dt>Commissione 0,5%</dt><dd className="num">{formatEuro((gross * FEE).toFixed(2), { cents: true })}</dd>
          <dt>Trasporto (fino a)</dt><dd className="num">{formatEuro(transportMax.toFixed(2), { cents: true })}</dd>
        </dl>
      )}
      <p className="hint">La cassa resta prenotata finché l’ordine è aperto. Se c’è già un’offerta a prezzo uguale o inferiore, lo scambio avviene subito al prezzo dell’offerta.</p>
      <button className="btn" disabled={busy || !dest || !(q > 0) || !(p > 0)} onClick={async () => {
        setBusy(true);
        try {
          const r = await commerceApi.placeOrder({ side: 'buy', specKey: spec, quantity: q, limitPrice: p.toFixed(2), destinationLocationId: dest, minQuality: Number(minQ) || 0 }, key);
          const filled = r.trades.reduce((s, x) => s + x.quantity, 0);
          onDone(filled > 0 ? `Acquistati ${formatQty(filled, unit)} di ${specLabel(spec)}${r.status === 'filled' ? '' : '; il resto resta in book'}.` : 'Richiesta pubblicata: resta in book fino all’esecuzione o alla scadenza.');
        } catch (e) { onError(errorText(e)); } finally { setBusy(false); }
      }}>{busy ? 'Invio…' : 'Pubblica richiesta'}</button>
    </aside>
  );
}

export function SellOrderDialog({ lot, refPrice, onClose, onDone }: { lot: LotDto; refPrice: string | null; onClose: () => void; onDone: (m: string) => void }) {
  const free = Number(lot.quantityKg) - Number(lot.reservedKg);
  const [qty, setQty] = useState(String(lot.unit === 'unit' ? Math.floor(free) : Math.floor(free * 1000) / 1000).replace('.', ','));
  const [price, setPrice] = useState(refPrice ? refPrice.replace('.', ',') : '');
  const [hours, setHours] = useState('48');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const q = parseNum(qty); const p = parseNum(price);
  const key = useMemo(() => newIdempotencyKey(), [qty, price, hours]);
  const spec = lotSpec(lot);
  return (
    <Dialog title="Vendi sul mercato secondario" onClose={() => !busy && onClose()} footer={
      <><button className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button>
        <button className="btn" disabled={busy || !(q > 0) || !(p > 0) || !spec} onClick={async () => {
          setBusy(true); setError(null);
          try {
            const r = await commerceApi.placeOrder({ side: 'sell', lotId: lot.id, quantity: q, limitPrice: p.toFixed(2), expiresInHours: Number(hours) }, key);
            const filled = r.trades.reduce((s, x) => s + x.quantity, 0);
            onDone(filled > 0 ? `Venduti subito ${formatQty(filled, lot.unit)}${r.status === 'filled' ? '' : '; il resto resta in offerta'}.` : 'Offerta pubblicata: la merce resta prenotata fino alla vendita o alla scadenza.');
          } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
        }}>{busy ? 'Invio…' : 'Pubblica offerta'}</button></>
    }>
      <p>{spec ? specLabel(spec) : lot.productName}, {lot.facilityName ?? lot.locationName}. Disponibile {formatQty(free, lot.unit)}.</p>
      <div className="pair">
        <div className="field"><label htmlFor="s-q">Quantità</label><input id="s-q" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
        <div className="field"><label htmlFor="s-p">Prezzo minimo (€/{unitShort(lot.unit)})</label><input id="s-p" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
      </div>
      <div className="field"><label htmlFor="s-h">Durata dell’offerta</label>
        <select id="s-h" value={hours} onChange={(e) => setHours(e.target.value)}>
          {[3, 12, 24, 48, 96, 168].map((h) => <option key={h} value={h}>{h < 24 ? `${h} ore` : `${h / 24} giorn${h === 24 ? 'o' : 'i'}`}</option>)}
        </select></div>
      {q > 0 && p > 0 && (
        <dl className="kv">
          <dt>Ricavo lordo</dt><dd className="num">{formatEuro((q * p).toFixed(2), { cents: true })}</dd>
          <dt>Commissione 0,5%</dt><dd className="num">−{formatEuro((q * p * FEE).toFixed(2), { cents: true })}</dd>
          <dt className="total">Incasso netto</dt><dd className="num total">{formatEuro((q * p * (1 - FEE)).toFixed(2), { cents: true })}</dd>
        </dl>
      )}
      <p className="hint">{refPrice ? `Riferimento NPC: ${formatEuro(refPrice, { cents: true })}. ` : ''}Il trasporto è a carico del compratore. Se una richiesta in book paga almeno il tuo prezzo, si vende subito al suo prezzo.</p>
      {error && <div className="error-box" role="alert">{error}</div>}
    </Dialog>
  );
}
