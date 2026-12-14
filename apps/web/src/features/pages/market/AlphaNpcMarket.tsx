import { useEffect, useState } from 'react';
import { ConfirmDialog, DataTable, FormField, Money } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { ApiError, get, post } from '../../api';
import { WORLD_ADVANCED } from '../../session';

/**
 * M12-B01 — Mercato NPC SPERIMENTALE dell'alpha (P0-12 approvato solo per la sandbox). Compare solo se il server è il
 * sandbox con il mercato attivo (`GET /alpha/npc-market`); nell'API ordinaria la rotta non esiste. Preventivo dal
 * server, conferma esplicita, commit idempotente.
 */
interface Offer { siteId: string; districtId: string; cultivar: string; product: 'fresh_oil' | 'fresh_table'; pBaseEurKg: string; capacityKg: number; o0Kg: number | null; remainingKg: number | null; window: { from: string; to: string } | null; open: boolean }
interface Sellable { lotId: string; product: string | null; category: string; freeQty: number; unit: string; cultivar: string | null; districtId: string | null; npcOrigin: boolean }
interface View { params: { k: number; f: number; m: number; scenario: string }; season: number; offers: Offer[]; sellable: Sellable[]; demand: Array<{ districtId: string; product: string; d0: number; remaining: number; unit: string }>;
  trades: Array<{ side: string; product: string; quantity: number; unit: string; goodsEur: string; freightEur: string; at: string; season: number }>; rules: string[] }
const LABEL: Record<string, string> = { fresh_oil: 'Olive da olio', fresh_table: 'Olive da mensa', bulk_oil: 'Olio sfuso EVO' };
const CAL: Record<string, string> = { table_large: 'calibro grande', table_medium: 'calibro medio', table_small: 'calibro piccolo' };
const utc = (iso: string) => new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';
type Pending = { kind: 'buy'; offer: Offer; qty: string; category: string } | { kind: 'sell'; lot: Sellable; qty: string };

export function AlphaNpcMarket() {
  const [v, setV] = useState<View | null>(null); const [err, setErr] = useState<string | null>(null);
  const [p, setP] = useState<Pending | null>(null); const [quote, setQuote] = useState<Record<string, string | number | null> | null>(null); const [busy, setBusy] = useState(false); const [done, setDone] = useState<string | null>(null);
  const load = () => get<View>('/alpha/npc-market').then(setV).catch(() => setV(null));
  useEffect(() => { void load(); const f = () => void load(); window.addEventListener(WORLD_ADVANCED, f); return () => window.removeEventListener(WORLD_ADVANCED, f); }, []);
  if (!v) return null;
  const body = (x: Pending) => x.kind === 'buy' ? { siteId: x.offer.siteId, product: x.offer.product, ...(x.offer.product === 'fresh_table' ? { category: x.category } : {}), kg: Number(x.qty) } : { lotId: x.lot.lotId, quantity: Number(x.qty) };
  const doQuote = async (x: Pending) => {
    setErr(null); setQuote(null);
    try { const r = await post<{ quote: Record<string, string | number | null> }>(`/alpha/npc-market/${x.kind}/quote`, body(x)); setQuote(r.quote); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Preventivo non riuscito'); }
  };
  const commit = async () => {
    if (!p || !quote) return; setBusy(true); setErr(null);
    try {
      await post(`/alpha/npc-market/${p.kind}`, { ...body(p), expectedTotalEur: p.kind === 'buy' ? quote.totalEur : quote.goodsEur }, { 'idempotency-key': crypto.randomUUID() });
      setDone(p.kind === 'buy' ? 'Acquisto registrato: olive in coda nella sede.' : 'Vendita registrata: incasso immediato, ritiro presso il venditore.'); setP(null); setQuote(null); void load(); window.dispatchEvent(new Event(WORLD_ADVANCED));
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Operazione non riuscita'); } finally { setBusy(false); }
  };
  const qty = p?.qty ?? ''; const qOk = /^\d+(\.\d+)?$/.test(qty) && Number(qty) > 0;
  return (
    <Card title="Mercato NPC sperimentale (solo alpha)">
      <Banner tone="warning" title="Regole sperimentali, fuori dal Balance ufficiale">P0-12 approvato solo per l’alpha privata: k = {v.params.k}, f = {v.params.f}, m = {v.params.m} (scenario {v.params.scenario}) · annata {v.season}.</Banner>
      <ul className="oe-meta">{v.rules.map((r) => <li key={r}>{r}</li>)}</ul>
      <DataTable caption="Acquisti dagli NPC (riserva annuale dell’azienda)" rows={v.offers} rowId={(o) => `${o.siteId}-${o.product}`} emptyMessage="Nessuna sede con linee compatibili: la riserva è proporzionale alla capacità di trasformazione" columns={[
        { key: 'p', header: 'Prodotto', render: (o) => `${LABEL[o.product]} ${o.cultivar}` }, { key: 'b', header: 'Pbase €/kg', align: 'right', render: (o) => formatDecimal(o.pBaseEurKg) },
        { key: 'r', header: 'Riserva (kg)', align: 'right', render: (o) => (o.o0Kg === null ? `${formatDecimal(o.capacityKg.toFixed(0))} (stimata)` : `${formatDecimal(String(Math.round(o.remainingKg ?? 0)))} / ${formatDecimal(String(Math.round(o.o0Kg)))}`) },
        { key: 'w', header: 'Finestra di raccolta', render: (o) => (o.window ? `${utc(o.window.from)} – ${utc(o.window.to)}` : '—') },
        { key: 'a', header: '', render: (o) => <Button variant="secondary" {...(!o.open ? { disabledReason: 'Fuori dalla finestra di raccolta' } : o.capacityKg <= 0 ? { disabledReason: 'Nessuna capacità compatibile' } : {})} onClick={() => { setDone(null); setQuote(null); setErr(null); setP({ kind: 'buy', offer: o, qty: '', category: 'table_medium' }); }}>Acquista</Button> }]} />
      <DataTable caption="Vendite agli NPC (domanda condivisa del distretto)" rows={[...v.sellable].sort((a, b) => b.freeQty - a.freeQty)} rowId={(l) => l.lotId} emptyMessage="Nessun lotto di olive fresche o olio sfuso disponibile" columns={[
        { key: 'p', header: 'Merce', render: (l) => `${l.product ? LABEL[l.product] : l.category} ${l.cultivar ?? ''}${CAL[l.category] ? ` · ${CAL[l.category]}` : ''}` }, { key: 'q', header: 'Disponibile', align: 'right', render: (l) => `${formatDecimal(l.freeQty.toFixed(l.freeQty < 10 ? 2 : 0))} ${l.unit === 'l' ? 'L' : 'kg'}` },
        { key: 'd', header: 'Distretto', render: (l) => l.districtId ?? '—' },
        { key: 'a', header: '', render: (l) => <Button variant="secondary" {...(l.npcOrigin ? { disabledReason: 'Merce NPC non trasformata: non rivendibile agli NPC' } : {})} onClick={() => { setDone(null); setQuote(null); setErr(null); setP({ kind: 'sell', lot: l, qty: '' }); }}>Vendi</Button> }]} />
      {v.demand.length ? <p className="oe-meta">Domanda NPC dell’annata: {v.demand.map((d) => `${d.districtId} ${LABEL[d.product] ?? d.product} ${formatDecimal(String(Math.round(d.remaining)))}/${formatDecimal(String(Math.round(d.d0)))} ${d.unit === 'l' ? 'L' : 'kg'}`).join(' · ')}</p> : null}
      {v.trades.length ? <DataTable caption="Ultimi scambi con gli NPC" rows={v.trades} rowId={(t) => `${t.at}-${t.side}-${t.quantity}`} columns={[
        { key: 'a', header: 'Data', render: (t) => utc(t.at) }, { key: 's', header: 'Tipo', render: (t) => (t.side === 'buy' ? 'Acquisto' : 'Vendita') }, { key: 'p', header: 'Merce', render: (t) => LABEL[t.product] ?? t.product },
        { key: 'q', header: 'Quantità', align: 'right', render: (t) => `${formatDecimal(t.quantity.toFixed(0))} ${t.unit === 'l' ? 'L' : 'kg'}` }, { key: 'v', header: 'Importo', align: 'right', render: (t) => <Money value={t.goodsEur} /> }]} /> : null}
      {done ? <Banner tone="success">{done}</Banner> : null}
      <ConfirmDialog open={!!p} title={p?.kind === 'buy' ? 'Acquisto dagli NPC (alpha)' : 'Vendita agli NPC (alpha)'} submitting={busy} confirmLabel="Conferma" confirmDisabledReason={!quote ? 'Calcola prima il preventivo' : undefined}
        summary={<div className="oe-stack">
          <FormField label={p?.kind === 'sell' && p.lot.unit === 'l' ? 'Quantità (L)' : 'Quantità (kg)'} value={qty} inputMode="decimal" onChange={(x) => { if (p) setP({ ...p, qty: x } as Pending); setQuote(null); }} />
          {p?.kind === 'buy' && p.offer.product === 'fresh_table' ? <label>Calibro <select value={p.category} onChange={(e) => { setP({ ...p, category: e.target.value }); setQuote(null); }}><option value="table_large">grande</option><option value="table_medium">medio</option><option value="table_small">piccolo</option></select></label> : null}
          <div><Button variant="secondary" {...(qOk ? {} : { disabledReason: 'Indica la quantità' })} onClick={() => { if (p) void doQuote(p); }}>Calcola preventivo</Button></div>
          {quote ? <p>{p?.kind === 'buy' ? <>Merce <Money value={String(quote.goodsEur)} /> + trasporto locale <Money value={String(quote.freightEur)} /> = <strong><Money value={String(quote.totalEur)} /></strong> (media {formatDecimal(String(quote.avgEurKg))} €/kg, Pbase {formatDecimal(String(quote.pBaseEurKg))})</>
            : <>Incasso <strong><Money value={String(quote.goodsEur)} /></strong> (media {formatDecimal(String(quote.avgEur))} €, Pbase {formatDecimal(String(quote.pBaseEur))}), ritiro presso il venditore</>}</p> : null}
          {err ? <Banner tone="danger" role="alert">{err}</Banner> : null}
        </div>}
        onCancel={() => { setP(null); setQuote(null); setErr(null); }} onConfirm={() => void commit()} />
    </Card>
  );
}
