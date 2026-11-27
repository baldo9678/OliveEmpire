import { useEffect, useMemo, useState } from 'react';
import { Dialog, errorText } from '../components/Ui';
import { commerceApi, farmApi, newIdempotencyKey, type ContractDto, type LotDto, type NetworkDto, type OpportunityDto } from '../lib/api';
import { CATEGORY_SHORT, formatCountdown, formatDateTime, formatEuro, formatQty, SEGMENT_LABELS } from '../lib/format';

const STATUS: Record<string, string> = {
  accepted: 'Accettata', partially_delivered: 'Consegnata in parte', fulfilled: 'Evasa', defaulted: 'Scaduta con penale', expired: 'Scaduta', open: 'Aperta',
};

function requirements(o: OpportunityDto | ContractDto): string[] {
  const r: string[] = [];
  if (o.oilClasses.length) r.push(o.oilClasses.map((c) => (c === 'evo' ? 'extravergine' : 'vergine')).join(' o '));
  if (o.oilOriginName) r.push(`origine ${o.oilOriginName}`);
  if (o.categories.length) r.push(`calibro ${o.categories.map((c) => CATEGORY_SHORT[c] ?? c).join(', ')}`);
  r.push(`qualità ≥ ${o.minQuality}`);
  if (o.certification === 'bio') r.push('certificato BIO');
  if (o.certification === 'dop') r.push('certificato DOP');
  if (o.minReputation > 0) r.push(`reputazione ≥ ${o.minReputation}`);
  if (o.minDesign > 0) r.push(`packaging design ≥ ${o.minDesign}`);
  if (o.minAwareness > 0) r.push(`marchio con notorietà ≥ ${o.minAwareness}`);
  return r;
}

/** Commesse NPC (§15): prezzo fisso del cliente, quantità finite, accettazione atomica, consegne parziali. */
export function Contracts({ revision, timezone, serverNow, onChanged }: { revision: number; timezone: string; serverNow: number; onChanged: () => void }) {
  const [tab, setTab] = useState<'open' | 'mine'>('open');
  const [opps, setOpps] = useState<OpportunityDto[] | null>(null);
  const [network, setNetwork] = useState<NetworkDto | null>(null);
  const [contracts, setContracts] = useState<ContractDto[]>([]);
  const [lots, setLots] = useState<LotDto[]>([]);
  const [accepting, setAccepting] = useState<OpportunityDto | null>(null);
  const [delivering, setDelivering] = useState<ContractDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([commerceApi.opportunities(), commerceApi.contracts(), farmApi.inventory()]).then(([o, c, i]) => {
      setOpps(o.opportunities); setNetwork(o.network); setContracts(c.contracts); setLots(i.lots); setError(null);
    }).catch(() => setError('Impossibile caricare le commesse.'));
  }, [revision]);
  const done = (m: string) => { setNotice(m); setError(null); onChanged(); };
  if (!opps) return <div className="page"><p className="muted">Caricamento commesse…</p>{error && <div className="error-box" role="alert">{error}</div>}</div>;
  const active = contracts.filter((c) => c.status === 'accepted' || c.status === 'partially_delivered');
  const available = opps.filter((o) => o.locked.length === 0);
  const locked = opps.filter((o) => o.locked.length > 0);
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Commesse</h1><p>Ordini di clienti NPC con prezzo fisso (sconto volume già applicato), termine di consegna e penale a scaglioni sul valore non consegnato. I ricavi maturano alla consegna, gli incassi alla scadenza di pagamento; i costi commerciali del segmento si addebitano a ogni consegna.</p></div>
        {network && <span className="small muted">Rete {['', 'locale', 'regionale', 'nazionale', 'europea', 'internazionale'][network.level]}, affidabilità {network.reliability.toLocaleString('it-IT', { maximumFractionDigits: 0 })}/100</span>}
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'open'} onClick={() => setTab('open')}>Opportunità ({available.length})</button>
        <button role="tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}>I miei contratti ({active.length} attivi)</button>
      </div>

      {tab === 'open' && (
        <>
          {opps.length === 0 && <div className="panel"><b>Nessuna commessa aperta in questo momento</b><p className="small muted">I clienti pubblicano nuove richieste ogni ora, in proporzione alla domanda dell’annata.</p></div>}
          <div className="commission-list">
            {[...available, ...locked].map((o) => (
              <article key={o.id} className="commission" data-locked={o.locked.length > 0 || undefined}>
                <header>
                  <div>
                    <h2>{o.client}</h2>
                    <span className="small muted">{o.channelName}, {o.family && o.family !== 'oil' ? o.segmentName.toLowerCase() : `segmento ${SEGMENT_LABELS[o.segment] ?? o.segment}`}{o.regionName ? `, ${o.regionName}` : ''}</span>
                  </div>
                  <div className="commission-value">
                    <b className="num">{formatEuro(o.gross, { cents: true })}</b>
                    <span className="small num">{formatQty(o.quantity, o.unit)} × {formatEuro(o.unitPrice, { cents: true })}</span>
                  </div>
                </header>
                <p className="small">{o.productName}: {requirements(o).join('; ')}.</p>
                <dl className="kv">
                  <dt>Accettabile fino a</dt><dd className="num">{formatDateTime(o.acceptUntil, timezone)} (tra {formatCountdown(new Date(o.acceptUntil).getTime() - serverNow)})</dd>
                  <dt>Consegna</dt><dd className="num">entro {o.deliveryHours} h dall’accettazione</dd>
                  <dt>Pagamento</dt><dd className="num">{o.paymentHours === 0 ? 'alla consegna' : `a ${o.paymentHours} h dalla consegna`}</dd>
                  <dt>Stock idoneo</dt><dd className="num">{formatQty(o.eligibleStock, o.unit)}</dd>
                  {o.estimate && <><dt>Margine stimato sul costo dei tuoi lotti</dt><dd className="num">{formatEuro(o.estimate.margin, { cents: true })}</dd></>}
                </dl>
                {o.locked.length > 0
                  ? <p className="small bad">{o.locked.join('. ')}.</p>
                  : <div className="row-actions"><button className="btn btn-small" onClick={() => setAccepting(o)}>Accetta…</button></div>}
              </article>
            ))}
          </div>
        </>
      )}

      {tab === 'mine' && (
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Cliente</th><th scope="col">Prodotto</th><th scope="col" className="r">Consegnato</th><th scope="col" className="r">Valore</th><th scope="col">Termine</th><th scope="col">Stato</th><th scope="col">Incassi</th><th scope="col"><span className="sr-only">Azioni</span></th></tr></thead>
            <tbody>
              {contracts.length === 0 && <tr><td colSpan={8} className="muted small">Nessun contratto. Accetta una commessa dalla scheda Opportunità.</td></tr>}
              {contracts.map((c) => (
                <tr key={c.id}>
                  <td>{c.client}<div className="small muted">{c.channelName}</div></td>
                  <td>{c.productName}</td>
                  <td className="r num">{formatQty(c.delivered, c.unit)} di {formatQty(c.quantity, c.unit)}</td>
                  <td className="r num">{formatEuro(c.gross, { cents: true })}</td>
                  <td className="num small">{c.dueAt ? formatDateTime(c.dueAt, timezone) : ''}{c.dueAt && (c.status === 'accepted' || c.status === 'partially_delivered') ? ` (tra ${formatCountdown(new Date(c.dueAt).getTime() - serverNow)})` : ''}</td>
                  <td className="small">{STATUS[c.status] ?? c.status}{c.penalty ? `, penale ${formatEuro(c.penalty, { cents: true })}` : ''}</td>
                  <td className="small">{c.invoices.length === 0 ? '—' : c.invoices.map((i, k) => (
                    <div key={k} className="num">{formatEuro(i.amount, { cents: true })} {i.status === 'paid' ? 'incassati' : `in scadenza ${formatDateTime(i.dueAt, timezone)}`}</div>))}</td>
                  <td className="r">{(c.status === 'accepted' || c.status === 'partially_delivered') && <button className="btn btn-small" onClick={() => setDelivering(c)}>Consegna…</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {accepting && (
        <Dialog title="Accetta la commessa" onClose={() => setAccepting(null)} footer={
          <><button className="btn btn-quiet" onClick={() => setAccepting(null)}>Annulla</button>
            <button className="btn" onClick={async () => {
              try { const r = await commerceApi.accept(accepting.id, newIdempotencyKey()); setAccepting(null); setTab('mine'); done(`Commessa accettata: consegna entro ${formatDateTime(r.dueAt, timezone)}.`); }
              catch (e) { setAccepting(null); setError(errorText(e)); }
            }}>Accetta e impegnati</button></>
        }>
          <p>{accepting.client}: {formatQty(accepting.quantity, accepting.unit)} di {accepting.productName.toLowerCase()} a {formatEuro(accepting.unitPrice, { cents: true })}, totale {formatEuro(accepting.gross, { cents: true })}.</p>
          {accepting.volumeDiscount > 0 && <p className="small">Prezzo netto dello sconto volume del {(accepting.volumeDiscount * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%, fissato sull’intera quantità.</p>}
          <p className="small">Se alla scadenza ({accepting.deliveryHours} h da ora) manca qualcosa, paghi una penale sul valore non consegnato: {accepting.penaltyTiers.filter((x) => x.rate > 0).map((x) => `${Math.round(x.rate * 100)}% se consegni ${x.minShare > 0 ? `almeno il ${Math.round(x.minShare * 100)}%` : 'meno'}`).join(', ')}. Al massimo {formatEuro((Number(accepting.gross) * Math.max(...accepting.penaltyTiers.map((x) => x.rate))).toFixed(2), { cents: true })}.</p>
          {accepting.estimate && <p className="small">Costi a tuo carico stimati: trasporto {formatEuro(accepting.estimate.transport, { cents: true })}, costi commerciali del segmento {formatEuro(accepting.estimate.commercial, { cents: true })}. Margine stimato {formatEuro(accepting.estimate.margin, { cents: true })}.</p>}
          {accepting.eligibleStock < accepting.quantity && <p className="hint">Oggi hai {formatQty(accepting.eligibleStock, accepting.unit)} idonei: il resto va prodotto o acquistato entro il termine.</p>}
        </Dialog>
      )}
      {delivering && <DeliverDialog contract={delivering} lots={lots} onClose={() => setDelivering(null)} onDone={(m) => { setDelivering(null); done(m); }} />}
    </div>
  );
}

function DeliverDialog({ contract, lots, onClose, onDone }: { contract: ContractDto; lots: LotDto[]; onClose: () => void; onDone: (m: string) => void }) {
  const candidates = lots.filter((l) => l.productCode === contract.productCode && Number(l.quantityKg) - Number(l.reservedKg) > 0);
  const remaining = contract.quantity - contract.delivered;
  const [qty, setQty] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sel = Object.entries(qty).map(([lotId, v]) => ({ lotId, quantity: Number(v.replace(',', '.')) })).filter((x) => x.quantity > 0);
  const total = sel.reduce((s, x) => s + x.quantity, 0);
  const key = useMemo(() => newIdempotencyKey(), [JSON.stringify(sel)]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog title={`Consegna a ${contract.client}`} onClose={() => !busy && onClose()} footer={
      <><button className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button>
        <button className="btn" disabled={busy || total <= 0} onClick={async () => {
          setBusy(true); setError(null);
          try {
            const r = await commerceApi.deliver(contract.id, sel, key);
            onDone(`Consegnati ${formatQty(r.delivered, contract.unit)} in totale: ricavo di ${formatEuro(r.revenue, { cents: true })}${r.remaining > 0 ? `, mancano ${formatQty(r.remaining, contract.unit)}` : ', commessa evasa'}.`);
          } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
        }}>{busy ? 'Consegna…' : `Consegna ${formatQty(total, contract.unit)}`}</button></>
    }>
      <p className="small">Da consegnare: {formatQty(remaining, contract.unit)}. Requisiti: {requirements(contract).join('; ')}. Il server verifica ogni lotto al momento della consegna.</p>
      {candidates.length === 0 ? <p className="hint">Nessun lotto di {contract.productName.toLowerCase()} in magazzino.</p> : (
        <div className="lot-pick">
          {candidates.map((l) => {
            const free = Number(l.quantityKg) - Number(l.reservedKg);
            return (
              <label key={l.id} className="lot-option" style={{ gridTemplateColumns: 'minmax(0,1fr) 7rem' }}>
                <span>{l.productName}{l.attributes.brandName ? `, ${String(l.attributes.brandName)}` : ''}{l.categoryCode ? `, ${CATEGORY_SHORT[l.categoryCode] ?? l.categoryCode}` : ''}
                  {' '}— Q {l.quality.toLocaleString('it-IT', { maximumFractionDigits: 1 })}, {formatQty(free, l.unit)}, {l.facilityName ?? l.locationName}</span>
                <input inputMode="decimal" aria-label="Quantità da consegnare" placeholder="0" value={qty[l.id] ?? ''}
                  onChange={(e) => setQty((s) => ({ ...s, [l.id]: e.target.value }))} />
              </label>
            );
          })}
        </div>
      )}
      {error && <div className="error-box" role="alert">{error}</div>}
    </Dialog>
  );
}
