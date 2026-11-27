import { useEffect, useMemo, useState } from 'react';
import { Dialog, errorText } from '../components/Ui';
import { farmApi, industryApi, newIdempotencyKey, type FacilityDto, type InTransitDto, type LocationDto, type LotDto, type FreshRules, type QuoteDto } from '../lib/api';
import { CATEGORY_SHORT, formatCountdown, formatEuro, formatKg, formatQty } from '../lib/format';
import { eligibleFor, OIL_CLASS, ProcessDialog, PROCESS_LABELS, suggestedProcess } from './Industry';
import { lotSpec, SellOrderDialog } from './SecondaryMarket';

/** Qualità corrente calcolata come sul server: Q(t) = Q0·exp(−k·h). Solo visualizzazione. */
const liveQuality = (lot: LotDto, fetchedAt: number, now: number) => lot.quality * Math.exp(-Number(lot.decayPerHour) * Math.max(0, now - fetchedAt) / 3_600_000);


export function Warehouse({ revision, serverNow, onChanged }: { revision: number; serverNow: number; onChanged: () => void }) {
  const [lots, setLots] = useState<LotDto[] | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [quotes, setQuotes] = useState<QuoteDto[]>([]);
  const [rules, setRules] = useState<FreshRules>({ tableEligibleCalibres: [], tableMinQuality: 100, oilMinQuality: 100 });
  const [selling, setSelling] = useState<LotDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [facilities, setFacilities] = useState<FacilityDto[]>([]);
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [working, setWorking] = useState<LotDto | null>(null);
  const [listing, setListing] = useState<LotDto | null>(null);
  const [transit, setTransit] = useState<InTransitDto[]>([]);
  useEffect(() => {
    Promise.all([farmApi.inventory(), farmApi.prices(), industryApi.facilities(), industryApi.locations()]).then(([i, p, f, l]) => {
      setLots(i.lots); setTransit(i.inTransit ?? []); setFetchedAt(new Date(i.serverNow).getTime()); setQuotes(p.quotes); setRules(p.rules); setFacilities(f.facilities); setLocations(l.locations); setError(null);
    }).catch(() => setError('Impossibile caricare il magazzino.'));
  }, [revision]);

  async function scrap(lot: LotDto) {
    try { const r = await farmApi.scrap(lot.id, newIdempotencyKey()); setNotice(`Lotto scartato: svalutazione di ${formatEuro(r.scrappedValue, { cents: true })}.`); onChanged(); }
    catch (e) { setError(errorText(e)); }
  }

  if (!lots) return <div className="page"><p className="muted">Caricamento magazzino…</p></div>;
  const totalKg = lots.filter((l) => l.unit === 'kg').reduce((s, l) => s + Number(l.quantityKg), 0);
  const fitness = (l: LotDto, q: number) => {
    if (l.productCode === 'olive_fresh') {
      if (q < 20) return 'Non vendibile';
      if (l.attributes.consignment) return 'In conferimento: crivella e paga per calibro, o restituisci (Industria)';
      if (l.categoryCode === null) return q >= rules.tableMinQuality ? 'Da crivellare: mensa (calibri idonei) o olio' : 'Solo olio';
      return rules.tableEligibleCalibres.includes(l.categoryCode) && q >= rules.tableMinQuality ? 'Mensa o olio' : 'Solo olio';
    }
    if (l.productCode === 'oil_bulk') return `${OIL_CLASS[String(l.attributes.oilClass)] ?? ''}, acidità ${String(l.attributes.acidityPct ?? '').replace('.', ',')}%`;
    if (l.productCode === 'olive_debittered') return l.attributes.conforming === false ? 'Non conforme'
      : l.locationType === 'container' ? 'Nel contenitore: avvia salamoia e maturazione da Industria' : 'Da caricare in un fusto o silo per la maturazione';
    if (l.locationType === 'container' && l.productCode === 'olive_fresh') return 'Crude nel contenitore: avvia la deamarizzazione da Industria';
    if (l.productCode.startsWith('packaging_')) return `Packaging per imbottigliamento, design ${String(l.attributes.design ?? '')}`;
    if (l.productCode === 'oil_bottle_500') return `${OIL_CLASS[String(l.attributes.oilClass)] ?? ''}${l.attributes.brandName ? `, ${String(l.attributes.brandName)}` : ', senza marchio'}, design ${String(l.attributes.design ?? 45)}`;
    return l.attributes.conforming === false ? 'Non conforme' : 'Vendibile sul secondario o con le commesse';
  };
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Magazzino</h1><p>Lotti reali con qualità che decade nel tempo. Le olive fresche perdono circa metà della qualità in 24 ore: dopo la crivellatura scegli per ogni calibro se venderlo, molirlo o trasformarlo in olive da mensa.</p></div>
        <b className="num">{formatKg(totalKg, 1)} sfusi in giacenza</b>
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      {transit.length > 0 && (
        <div className="panel">
          <b>In viaggio</b>
          <p className="muted small">Merce già tua e pagata, con lo spazio di destinazione riservato: si potrà usare o vendere solo all’arrivo.</p>
          <ul className="small">
            {transit.map((t) => <li key={t.lotId}>{t.productName}, {formatQty(t.quantity, t.unit)} verso {t.destination}: {t.km.toLocaleString('it-IT')} km{t.pallets ? `, ${t.pallets} pallet` : ''}, trasporto {formatEuro(t.transportCost, { cents: true })}, arrivo tra {formatCountdown(new Date(t.arriveAt).getTime() - serverNow)}</li>)}
          </ul>
        </div>
      )}
      {lots.length === 0 ? <div className="panel"><b>Magazzino vuoto</b><p className="muted small">Le olive raccolte arrivano qui ogni 20 minuti durante la raccolta.</p></div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Prodotto</th><th scope="col">Calibro</th><th scope="col">Ubicazione</th><th scope="col" className="r">Quantità</th>
              <th scope="col" className="r">Qualità</th><th scope="col" className="r">Valore contabile</th><th scope="col">Idoneità</th><th scope="col"><span className="sr-only">Azioni</span></th></tr></thead>
            <tbody>
              {lots.map((l) => {
                const q = liveQuality(l, fetchedAt, serverNow);
                return (
                  <tr key={l.id}>
                    <td>{l.productName}{l.cultivarCode ? `, ${l.cultivarCode}` : ''}</td>
                    <td>{l.productCode.startsWith('oil') || l.productCode.startsWith('packaging') ? '—' : l.categoryCode ? CATEGORY_SHORT[l.categoryCode] ?? l.categoryCode : l.productCode === 'olive_fresh' ? 'Non crivellate' : '—'}</td>
                    <td>{l.facilityName ? `${l.locationType === 'silo' || l.locationType === 'container' ? l.locationName : 'Magazzino'}, ${l.facilityName}` : `Cassoni, ${l.plotName ?? l.locationName}`}{l.attributes.origin === 'mercato_ufficiale' ? ' (acquistate)' : ''}</td>
                    <td className="r num">{formatQty(l.quantityKg, l.unit)}{Number(l.reservedKg) > 0 && <span className="muted small"> ({formatQty(l.reservedKg, l.unit)} in lavorazione)</span>}</td>
                    <td className="r num">{l.productCode.startsWith('packaging_') ? '—' : <span className={q >= 60 ? 'q-ok' : q >= 20 ? 'q-mid' : 'q-bad'}>{q.toFixed(1)}</span>}</td>
                    <td className="r num">{formatEuro(l.bookValue, { cents: true })}</td>
                    <td className="small">{fitness(l, q)}</td>
                    <td className="r">
                      <div className="row-actions">
                        {l.productCode === 'olive_fresh' && <button className="btn btn-small" disabled={q < 20} onClick={() => setSelling(l)}>Vendi</button>}
                        {!l.productCode.startsWith('packaging_') && l.productCode !== 'oil_bottle_500' && eligibleFor(suggestedProcess(l), l) && (
                          <button className="btn btn-quiet btn-small" onClick={() => setWorking(l)}>{PROCESS_LABELS[suggestedProcess(l)]}…</button>
                        )}
                        {lotSpec(l) && Number(l.quantityKg) > Number(l.reservedKg) && <button className="btn btn-quiet btn-small" onClick={() => setListing(l)}>Vendi sul secondario…</button>}
                        {q < 20 && l.productCode === 'olive_fresh' && <button className="btn btn-quiet btn-small" onClick={() => scrap(l)}>Scarta</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {selling && <SellDialog lot={selling} quality={liveQuality(selling, fetchedAt, serverNow)} quotes={quotes} rules={rules}
        onClose={() => setSelling(null)} onDone={(msg) => { setSelling(null); setNotice(msg); onChanged(); }} />}
      {listing && <SellOrderDialog lot={listing} refPrice={null} onClose={() => setListing(null)} onDone={(msg) => { setListing(null); setNotice(msg); onChanged(); }} />}
      {working && <ProcessDialog lots={lots} facilities={facilities} locations={locations}
        initial={{ process: suggestedProcess(working), lotIds: [working.id], facilityId: facilities.find((f) => f.warehouse?.id === working.locationId
          || (f.containers?.tanks ?? []).some((t) => t.locationId === working.locationId) || (f.containers?.drums ?? []).some((d) => d.locationId === working.locationId))?.id }}
        onClose={() => setWorking(null)} onDone={(msg) => { setWorking(null); setNotice(msg); onChanged(); }} />}
    </div>
  );
}

function SellDialog({ lot, quality, quotes, rules, onClose, onDone }: { lot: LotDto; quality: number; quotes: QuoteDto[]; rules: FreshRules; onClose: () => void; onDone: (m: string) => void }) {
  // v3.5.1 §6.1: due categorie. «Mensa» per lotti idonei (calibro da mensa o non crivellati): il
  // sottocrivello dei non crivellati è pagato al prezzo olio. Superior, Small e olio: solo olio.
  const shares = lot.attributes.calibreShares as Record<string, number> | undefined;
  const tableShare = lot.categoryCode === null ? (shares ? Object.entries(shares).reduce((s, [c, v]) => s + (rules.tableEligibleCalibres.includes(c) ? v : 0), 0) : 0)
    : rules.tableEligibleCalibres.includes(lot.categoryCode) ? 1 : 0;
  const options = quotes.filter((q) => q.categoryCode === 'oil' || (q.categoryCode === 'table' && tableShare > 0 && quality >= rules.tableMinQuality));
  const [category, setCategory] = useState(options.find((o) => o.categoryCode === 'table')?.categoryCode ?? 'oil');
  const [kg, setKg] = useState(String(Math.floor(Number(lot.quantityKg) * 1000) / 1000).replace('.', ','));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const quote = options.find((o) => o.categoryCode === category);
  const key = useMemo(() => newIdempotencyKey(), [category, kg, quote?.quoteId]);
  const qty = Number(kg.replace(/\./g, '').replace(',', '.'));
  const oilQuote = quotes.find((q) => q.categoryCode === 'oil');
  const gross = !quote ? 0 : category === 'table' ? qty * tableShare * Number(quote.price) + qty * (1 - tableShare) * Number(oilQuote?.price ?? 0) : qty * Number(quote.price);
  const fee = qty * 0.02;
  return (
    <Dialog title="Vendi al mercato ufficiale" onClose={() => !busy && onClose()} footer={
      <><button className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button>
        <button className="btn" disabled={busy || !quote || !(qty > 0)} onClick={async () => {
          setBusy(true); setError(null);
          try {
            const r = await farmApi.trade({ side: 'sell', lotId: lot.id, quantityKg: qty, categoryCode: category, quoteId: quote!.quoteId }, key);
            onDone(`Venduti ${formatKg(String(r.kg), 1)} a € ${String(r.price).replace('.', ',')}/kg: incasso netto ${formatEuro(String(r.net), { cents: true })}.`);
          } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
        }}>{busy ? 'Vendita…' : 'Conferma vendita'}</button></>
    }>
      <div className="field"><label htmlFor="sell-cat">Categoria</label>
        <select id="sell-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
          {options.map((o) => <option key={o.categoryCode} value={o.categoryCode}>{o.categoryName}: € {o.price.replace('.', ',')}/kg</option>)}
        </select></div>
      <div className="field"><label htmlFor="sell-kg">Quantità (kg, max {Number(lot.quantityKg).toLocaleString('it-IT')})</label>
        <input id="sell-kg" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} /></div>
      {quote && category === 'table' && tableShare < 1 && <p className="small muted">Olive non crivellate: il compratore classifica il lotto. Circa {Math.round(tableShare * 100)}% idoneo alla mensa, il resto (Superior e Small) pagato al prezzo delle olive da olio.</p>}
      {quote && (
        <dl className="kv">
          <dt>Ricavo lordo</dt><dd className="num">{formatEuro(gross.toFixed(2), { cents: true })}</dd>
          <dt>Conferimento (€ 0,02/kg)</dt><dd className="num">−{formatEuro(fee.toFixed(2), { cents: true })}</dd>
          <dt className="total">Netto stimato</dt><dd className="num total">{formatEuro((gross - fee).toFixed(2), { cents: true })}</dd>
        </dl>
      )}
      <p className="hint">Prezzo ufficiale uguale per tutti, quotazione delle {quote ? new Date(quote.quoteTime).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '…'}. Se la quotazione cambia prima della conferma, il server chiede di accettare il nuovo prezzo.</p>
      {error && <div className="error-box" role="alert">{error}</div>}
    </Dialog>
  );
}
