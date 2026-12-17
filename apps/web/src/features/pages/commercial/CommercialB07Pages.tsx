import { useRef, useState } from 'react';
import { DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { ApiError, post, request } from '../../api';
import { useApi, useSession } from '../../session';

/**
 * M12-B07-B — pannelli commerciali sperimentali (sandbox `b07_v1`): soddisfazione e reputazione (N1, N1-bis, N10),
 * e-commerce del centro (N8), gare e contratti GDO/private label (N9). Stati, punteggi, penali e scadenze vengono dal server.
 */
const fmt = (n: number, d = 0) => formatDecimal(n.toFixed(d));
const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const refLabel = (k: string) => { const p = k.split('|'); return `${p[0]} · ${p[2] ?? ''} · ${p[4] ?? ''}`; };
const OUTCOME: Record<string, string> = { delivered: 'consegnato', failed_seller: 'fallito (venditore)', cancelled_no_fault: 'annullato senza colpa' };

// ------------------------------------------------------------------------------------- N1, N1-bis, N10
interface Sat { active: boolean; reputation: number; reputationInitial: number; rollingAnnate: number;
  seasons: Array<{ season: number; orders: number; indicators: Record<string, number | boolean | null>; reputation: number }>;
  orders: Array<{ id: string; channel: string; referenceKey: string; units: number; status: string; outcome: string | null; satisfaction: number | null; factors: Record<string, number> | null; penaltyEur: string | null; lateH: number | null; shipDeadlineAt: string | null; dispatchedAt: string | null }>;
  retention: Array<{ customerId: string; season: number; satisfactionAvg: number; probability: number; kept: boolean }>; rules: string[] }
export function SatisfactionPanel() {
  const s = useApi<Sat>('/commercial/satisfaction');
  if (s.error && !s.data) return <ErrorState message={s.error.message} onRetry={s.reload} />;
  if (!s.data) return <LoadingState label="Carico soddisfazione e reputazione" />;
  const d = s.data;
  if (!d.active) return <Card title="Soddisfazione e reputazione"><LockedAction label="Soddisfazione, penali e retention" kind="parameter" reason="Attive solo nei mondi sandbox con scenario b07_v1 (N1, N10 sperimentali). Reputazione fissa al valore iniziale." /></Card>;
  const pending = d.orders.filter((o) => o.shipDeadlineAt && !o.dispatchedAt && ['accepted', 'covered'].includes(o.status));
  return (
    <Card title="Soddisfazione, scadenze e reputazione">
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Reputazione" value={{ status: 'available', value: fmt(d.reputation, 1) }} period={d.seasons.length ? `media ultime ${d.rollingAnnate} annate` : `iniziale (nessuna annata valutata)`} />
        <KPI label="Ordini da spedire" value={{ status: 'available', value: String(pending.length) }} period="con scadenza attiva" />
        <KPI label="Penali" value={{ status: 'available', value: <Money value={d.orders.reduce((a, o) => a + Number(o.penaltyEur ?? 0), 0).toFixed(2)} /> }} period="ordini recenti (conto 5460)" />
      </section>
      {pending.length ? <DataTable caption="Scadenze di spedizione" rows={pending} rowId={(o) => o.id} columns={[
        { key: 'r', header: 'Referenza', render: (o) => refLabel(o.referenceKey) }, { key: 'c', header: 'Canale', render: (o) => o.channel },
        { key: 'u', header: 'Confezioni', align: 'right', render: (o) => fmt(o.units) },
        { key: 'd', header: 'Partenza entro', render: (o) => when(o.shipDeadlineAt!) }]} /> : null}
      <DataTable caption="Ordini valutati" rows={d.orders.filter((o) => o.satisfaction !== null)} rowId={(o) => o.id} emptyMessage="Nessun ordine consegnato o fallito: nessuna valutazione" columns={[
        { key: 'r', header: 'Referenza', render: (o) => refLabel(o.referenceKey) }, { key: 'o', header: 'Esito', render: (o) => OUTCOME[o.outcome ?? ''] ?? o.status },
        { key: 'l', header: 'Ritardo', align: 'right', render: (o) => (o.lateH === null ? '—' : `${fmt(o.lateH, 1)} h`) }, { key: 'p', header: 'Penale', align: 'right', render: (o) => (o.penaltyEur ? <Money value={o.penaltyEur} /> : '—') },
        { key: 's', header: 'Soddisfazione', align: 'right', render: (o) => fmt(o.satisfaction ?? 0, 1) },
        { key: 'f', header: 'Puntualità · conformità · completezza · prezzo · affidabilità', render: (o) => (o.factors ? ['punctuality', 'conformity', 'completeness', 'price', 'reliability'].map((k) => fmt(o.factors![k] ?? 0)).join(' · ') : '—') }]} />
      <DataTable caption="Reputazione per annata (indicatori)" rows={d.seasons} rowId={(x) => String(x.season)} emptyMessage="Nessuna annata chiusa con ordini valutati" columns={[
        { key: 's', header: 'Annata', align: 'right', render: (x) => String(x.season) }, { key: 'n', header: 'Ordini', align: 'right', render: (x) => String(x.orders) },
        { key: 'i', header: 'Soddisfazione · qualità · puntualità · completezza · affidabilità', render: (x) => ['satisfaction', 'quality', 'punctuality', 'completeness', 'reliability'].map((k) => (k === 'quality' && (x.indicators[k] === null || x.indicators[k] === undefined) ? 'esclusa (nessuna merce consegnata)' : fmt(Number(x.indicators[k] ?? 0), 1))).join(' · ') },
        { key: 'r', header: 'Reputazione', align: 'right', render: (x) => fmt(x.reputation, 1) }]} />
      <DataTable caption="Retention dei clienti (estrazione a scaglioni)" rows={d.retention} rowId={(x) => `${x.customerId}:${x.season}`} emptyMessage="Nessuna chiusura d’annata con clienti valutati" columns={[
        { key: 's', header: 'Annata', align: 'right', render: (x) => String(x.season) }, { key: 'v', header: 'Soddisfazione media', align: 'right', render: (x) => fmt(x.satisfactionAvg, 1) },
        { key: 'p', header: 'Probabilità', align: 'right', render: (x) => `${fmt(x.probability * 100)}%` },
        { key: 'k', header: 'Esito', render: (x) => <StatusLabel state={x.kept ? 'completed' : 'failed'} label={x.kept ? 'mantenuto' : 'perso'} /> }]} />
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </Card>
  );
}

// ----------------------------------------------------------------------------------------------- N8
interface Ecom { active: boolean; enabled: boolean; share: number | null; aovEur: number; prices: Array<{ referenceKey: string; ecomPriceEur: string | null; ecomActive: boolean; referenceEur: string | null }>;
  orders: Array<{ id: string; referenceKey: string; units: number; revenueEur: string; status: string; statusLabel: string; dispatchedAt: string; arriveAt: string }>;
  totals: { orders: number; units: number; revenueEur: string; prepEur: string; commissionEur: string }; rules: string[] }
export function EcommerceCard({ centerId, stockRefs }: { centerId: string; stockRefs: string[] }) {
  const e = useApi<Ecom>(`/commercial/retail/centers/${centerId}/ecommerce`);
  const [price, setPrice] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  if (e.error && !e.data) return <ErrorState message={e.error.message} onRetry={e.reload} />;
  if (!e.data) return <LoadingState label="Carico l’e-commerce" />;
  const d = e.data;
  if (!d.active) return <LockedAction label="E-commerce del centro" kind="parameter" reason="Attivo solo nei mondi sandbox con scenario b07_v1 (N8 sperimentale)." />;
  async function act(fn: () => Promise<unknown>, ok: string) { setBusy(true); setMsg(null); try { await fn(); setMsg({ tone: 'info', text: ok }); e.reload(); } catch (x) { setMsg({ tone: 'warning', text: msgOf(x, 'Operazione non riuscita') }); } finally { setBusy(false); } }
  const dis = busy ? { disabledReason: 'Operazione in corso' } : {};
  const refs = [...new Set([...stockRefs, ...d.prices.map((p) => p.referenceKey)])];
  return (
    <div className="oe-stack">
      <h3>E-commerce (canale del centro, quota {d.share === null ? '—' : `${fmt(d.share * 100)}%`})</h3>
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      <div className="oe-row" style={{ gap: 8 }}>
        <StatusLabel state={d.enabled ? 'ready' : 'locked'} label={d.enabled ? 'attivo' : 'disattivato'} />
        <Button variant="secondary" onClick={() => void act(() => post(`/commercial/retail/centers/${centerId}/ecommerce`, { enabled: !d.enabled }), d.enabled ? 'E-commerce disattivato.' : 'E-commerce attivato: ordini dal tick successivo.')} {...dis}>{d.enabled ? 'Disattiva e-commerce' : 'Attiva e-commerce'}</Button>
      </div>
      <p className="oe-meta">Paniere medio (AOV) delle campagne d’acquisizione: {fmt(d.aovEur, 2)} €. Ordini {d.totals.orders}, confezioni {fmt(d.totals.units)}, ricavi <Money value={d.totals.revenueEur} />, preparazione <Money value={d.totals.prepEur} />, commissioni <Money value={d.totals.commissionEur} />.</p>
      <DataTable caption="Prezzi online" rows={refs} rowId={(k) => k} emptyMessage="Trasferisci referenze nel centro per vendere online" columns={[
        { key: 'r', header: 'Referenza', render: (k) => refLabel(k) },
        { key: 'f', header: 'Riferimento e-commerce', align: 'right', render: (k) => { const p = d.prices.find((x) => x.referenceKey === k); return p?.referenceEur ? `${formatDecimal(p.referenceEur)} €` : '—'; } },
        { key: 'p', header: 'Prezzo online', render: (k) => { const cur = d.prices.find((x) => x.referenceKey === k);
          return <div className="oe-row" style={{ gap: 6 }}><input aria-label={`Prezzo online ${refLabel(k)}`} inputMode="decimal" style={{ width: 90 }} value={price[k] ?? cur?.ecomPriceEur ?? ''} onChange={(x) => setPrice({ ...price, [k]: x.target.value })} />
            <Button variant="secondary" onClick={() => void act(() => request('PUT', `/commercial/retail/centers/${centerId}/ecommerce-prices`, { referenceKey: k, unitPriceEur: (price[k] ?? cur?.ecomPriceEur ?? '').replace(',', '.'), active: true }), 'Prezzo online salvato.')} {...dis}>Salva</Button>
            {cur?.ecomActive ? <Button variant="secondary" onClick={() => void act(() => request('PUT', `/commercial/retail/centers/${centerId}/ecommerce-prices`, { referenceKey: k, unitPriceEur: cur.ecomPriceEur ?? '1', active: false }), 'Referenza ritirata dall’e-commerce.')} {...dis}>Ritira</Button> : null}</div>; } }]} />
      <DataTable caption="Ordini online recenti" rows={d.orders} rowId={(o) => o.id} emptyMessage="Nessun ordine online" columns={[
        { key: 'r', header: 'Referenza', render: (o) => refLabel(o.referenceKey) }, { key: 'u', header: 'Confezioni', align: 'right', render: (o) => fmt(o.units) },
        { key: 'v', header: 'Ricavo', align: 'right', render: (o) => <Money value={o.revenueEur} /> }, { key: 'd', header: 'Partenza', render: (o) => when(o.dispatchedAt) },
        { key: 'a', header: 'Arrivo', render: (o) => when(o.arriveAt) }, { key: 's', header: 'Stato', render: (o) => o.statusLabel }]} />
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- N9
interface Bid { reference_key: string; unit_price_eur: string; units_per_delivery: number; eligible: boolean | null; reasons: string[] | null; score: string | null }
interface Gdo { active: boolean; reorganized?:boolean; nationalAgent?:boolean; districts: string[]; now: string;
  tenders: Array<{ id: string; district: string; channel: string; category: string; annualNeed: number; tier: string; minReputation: number; durationAnnate: number; opensAt: string; closesAt: string; status: string; myBid: Bid | null }>;
  contracts: Array<{ id: string; channel: string; referenceKey: string; unitPriceEur: string; unitsPerDelivery: number; palletsPerDelivery: number; durationAnnate: number; startsAt: string; endsAt: string; status: string; failures: number; terminatedReason: string | null;
    deliveries: Array<{ seq: number; opensAt: string; deadlineAt: string; failAt: string; status: string; orderStatus: string | null; penaltyEur: string | null; satisfaction: number | null; receivable: { amountEur: string; dueAt: string; status: string } | null }> }>; rules: string[] }
interface BidPv { preview: { eligible: boolean; reasons: string[]; units: number; pallets: number; annualUnits: number; gdoRefEur: number | null; quality: number | null; reputation: number; capacityUnits42h: number; unitPriceEur: string; contractValueAnnataEur: string; committedPerPeriod?: number; risk?: Risk; capacity?: { freeStockL: number; packagingL: number; bulkFreeL: number; packableL: number; commitmentsL: number; availableL: number; basis: string } | null } }
// E1 (M12-B09): rischio economico dell'offerta; il prezzo resta libero
interface Risk { crefUnitEur: number | null; ownUnitCostEur: number | null; stockUnits: number; unitNetEur: number; marginRefUnitEur: number | null; marginRefPct: number | null; marginOwnUnitEur: number | null; deliveries: number; totalUnits: number; unitsToProduce: number; costsToIncurEur: number; commissionsEur: number; contractMarginEur: number; deliveryValueEur: number; commissionRate: number;
  scenarios: { perfect: number; lateOver24h: number; oneFailed: number; terminated: number; withdrawAfterFirst: number | null }; flag: 'ordinaria' | 'offerta_speciale' | 'sottocosto'; requiresConfirmation: boolean; warning: string | null; notes: string[] }
const eur = (v: number | null) => (v === null ? '—' : <Money value={v.toFixed(2)} />);
function RiskBlock({ r, confirmed, onConfirm }: { r: Risk; confirmed: boolean; onConfirm: (v: boolean) => void }) {
  return (
    <div className="oe-stack" data-testid="bid-risk">
      {r.warning ? <Banner tone={r.flag === 'sottocosto' ? 'danger' : 'warning'}>{r.warning}</Banner> : null}
      <DataTable caption="Rischio economico dell’offerta (stime)" rows={[
        { k: 'Margine unitario su C_ref', v: <>{eur(r.marginRefUnitEur)}{r.marginRefPct === null ? '' : ` (${(r.marginRefPct * 100).toFixed(1)}%)`}</> },
        { k: 'Margine unitario sul costo aziendale', v: r.marginOwnUnitEur === null ? 'non determinabile (nessuna scorta libera)' : eur(r.marginOwnUnitEur) },
        { k: `Costi ancora da sostenere (${r.unitsToProduce} pz da produrre)`, v: eur(r.costsToIncurEur) },
        { k: `Commissioni (${(r.commissionRate * 100).toFixed(1)}%)`, v: eur(r.commissionsEur) },
        { k: `Margine complessivo (${r.deliveries} consegne, ${r.totalUnits} pz)`, v: eur(r.contractMarginEur) },
        { k: 'Scenario: ritardo oltre 24 h su una consegna', v: eur(r.scenarios.lateOver24h) },
        { k: 'Scenario: una consegna fallita', v: eur(r.scenarios.oneFailed) },
        { k: 'Scenario: risoluzione (due fallite)', v: eur(r.scenarios.terminated) },
        { k: 'Scenario: recesso dopo la prima consegna', v: eur(r.scenarios.withdrawAfterFirst) }]}
        rowId={(x) => x.k} columns={[{ key: 'k', header: 'Voce', render: (x) => x.k }, { key: 'v', header: '€', align: 'right', render: (x) => x.v }]} />
      {r.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      {r.requiresConfirmation ? <label><input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} /> Confermo l’offerta {r.flag === 'sottocosto' ? 'sottocosto' : 'speciale'} e i rischi indicati</label> : null}
    </div>
  );
}
const TSTATUS: Record<string, string> = { open: 'aperta', awarded: 'aggiudicata', void: 'deserta' };
const KSTATUS: Record<string, string> = { active: 'attivo', terminated: 'risolto', expired: 'scaduto', renewed: 'rinnovato' };
const DSTATUS: Record<string, string> = { scheduled: 'programmata', open: 'in corso', delivered: 'consegnata', failed: 'fallita', cancelled: 'annullata' };
interface CatRef { key: string; oil: boolean; allowedChannels: Array<{ id: string }>; stock: { freeUnits: number; bestQ: number } | null }
interface LeadPv { plan: { contacts: number; spendEur: string; conversion: number; expectedTenders: number; candidates: number; blocked: string | null } }
export function GdoPanel() {
  const g = useApi<Gdo>('/commercial/gdo');
  const cat = useApi<{ references: CatRef[] }>('/commercial/catalog?onlyReal=1');
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [lead, setLead] = useState({ district: '', customerType: 'GDO', category: 'oil', budgetEur: '500' }); const [lpv, setLpv] = useState<LeadPv['plan'] | null>(null);
  const [bid, setBid] = useState<Record<string, { referenceKey: string; unitPriceEur: string }>>({}); const [conf, setConf] = useState<Record<string, boolean>>({}); const [bpv, setBpv] = useState<Record<string, BidPv['preview']>>({});
  const [wpv, setWpv] = useState<Record<string, { residualValueEur: string; penaltyEur: string; scheduledDeliveries: number }>>({});
  const keys = useRef(new Map<string, string>()); const k = (id: string) => { const x = keys.current.get(id) ?? `gdo-${crypto.randomUUID()}`; keys.current.set(id, x); return x; };
  if (g.error && !g.data) return <ErrorState message={g.error.message} onRetry={g.reload} />;
  if (!g.data) return <LoadingState label="Carico gare e contratti GDO" />;
  const d = g.data;
  if (!d.active) return <Card title="GDO e private label"><LockedAction label="Gare e contratti GDO/PL" kind="parameter" reason="Attivi solo nei mondi sandbox con scenario b07_v1 (N9 sperimentale)." /></Card>;
  const dis = busy ? { disabledReason: 'Operazione in corso' } : {};
  const district = lead.district || d.districts[0] || '';
  const leadBody = () => ({ district, customerType: lead.customerType, category: lead.category, budgetEur: Number(lead.budgetEur) });
  async function act(id: string, fn: () => Promise<unknown>, ok: string) { setBusy(true); setMsg(null); try { await fn(); keys.current.delete(id); setMsg({ tone: 'info', text: ok }); g.reload(); await refresh(); } catch (x) { setMsg({ tone: 'warning', text: msgOf(x, 'Operazione non riuscita') }); } finally { setBusy(false); } }
  return (
    <Card title="GDO e private label: gare, contratti, consegne">
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      {d.reorganized ? <Banner tone={d.nationalAgent?"info":"warning"}>Acquisisci gare tramite agenti nazionali e fiere Private Label. {d.nationalAgent?"Agente nazionale in servizio.":"Serve un agente nazionale in servizio per presentare offerte."}</Banner> : <>
      <h3>Campagna lead GDO/PL</h3>
      {d.districts.length ? <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <label className="oe-field">Distretto<select aria-label="Distretto lead GDO" value={district} onChange={(e) => { setLead({ ...lead, district: e.target.value }); setLpv(null); }}>{d.districts.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
        <label className="oe-field">Cliente<select aria-label="Tipo cliente GDO" value={lead.customerType} onChange={(e) => { setLead({ ...lead, customerType: e.target.value }); setLpv(null); }}><option value="GDO">GDO</option><option value="Private label">Private label</option></select></label>
        <label className="oe-field">Categoria<select aria-label="Categoria GDO" value={lead.category} onChange={(e) => { setLead({ ...lead, category: e.target.value }); setLpv(null); }}><option value="oil">olio</option><option value="table">mensa</option></select></label>
        <label className="oe-field">Budget €<input aria-label="Budget lead GDO" inputMode="decimal" value={lead.budgetEur} onChange={(e) => { setLead({ ...lead, budgetEur: e.target.value }); setLpv(null); }} /></label>
        <Button variant="secondary" onClick={() => void (async () => { try { setLpv((await post<LeadPv>('/commercial/gdo/leads/preview', leadBody())).plan); } catch (x) { setMsg({ tone: 'warning', text: msgOf(x, 'Anteprima non disponibile') }); } })()} {...dis}>Anteprima</Button>
      </div> : <EmptyState title="Nessuna sede attiva" kind="no_data" message="Le gare sono aperte solo alle aziende con sede nel distretto del cliente." />}
      {lpv ? <div className="oe-stack"><p>{lpv.contacts} contatti su {lpv.candidates} clienti liberi, spesa <Money value={lpv.spendEur} />, conversione {fmt(lpv.conversion * 100)}% per contatto, gare attese {formatDecimal(String(lpv.expectedTenders))}.</p>
        {lpv.blocked ? <Banner tone="warning">{lpv.blocked}</Banner> : <Button onClick={() => void act('lead', () => post('/commercial/gdo/leads', leadBody(), { 'Idempotency-Key': k('lead') }), 'Campagna registrata: le gare aperte compaiono qui sotto.')} {...dis}>Avvia campagna</Button>}</div> : null}
      </>}
      <DataTable caption="Gare nei distretti delle tue sedi" rows={d.tenders} rowId={(t) => t.id} emptyMessage="Nessuna gara: usa agenti nazionali e fiere di settore" columns={[
        { key: 'c', header: 'Cliente', render: (t) => `${t.channel === 'GDO' ? 'GDO' : 'Private label'} · ${t.district} · fascia ${t.tier}` },
        { key: 'n', header: 'Fabbisogno annuo', align: 'right', render: (t) => `${fmt(Number(t.annualNeed))} ${t.category === 'oil' ? 'L' : 'kg'}` },
        { key: 'r', header: 'Requisiti', render: (t) => `reputazione ≥ ${fmt(Number(t.minReputation))}, durata ${t.durationAnnate} annat${t.durationAnnate === 1 ? 'a' : 'e'}` },
        { key: 'w', header: 'Chiusura', render: (t) => (t.status === 'open' ? when(t.closesAt) : <StatusLabel state={t.status === 'awarded' ? 'completed' : 'locked'} label={TSTATUS[t.status] ?? t.status} />) },
        { key: 'b', header: 'La tua offerta', render: (t) => {
          if (t.myBid) return `${refLabel(t.myBid.reference_key)} · ${formatDecimal(t.myBid.unit_price_eur)} € · ${fmt(t.myBid.units_per_delivery)} pz/consegna${t.myBid.eligible === false ? ` · esclusa: ${(t.myBid.reasons ?? []).join('; ')}` : t.myBid.score ? ` · punteggio ${formatDecimal(t.myBid.score)}` : ''}`;
          if (t.status !== 'open') return '—';
          const b = bid[t.id] ?? { referenceKey: '', unitPriceEur: '' }; const pv = bpv[t.id];
          return <div className="oe-stack">
            {(() => { const opts = (cat.data?.references ?? []).filter((r) => r.oil === (t.category === 'oil') && r.allowedChannels.some((c) => c.id === t.channel) && r.stock);
              return opts.length ? <select aria-label="Referenza offerta" value={b.referenceKey} onChange={(e) => { setBid({ ...bid, [t.id]: { ...b, referenceKey: e.target.value } }); setBpv({ ...bpv, [t.id]: undefined as unknown as BidPv['preview'] }); }}>
                <option value="">Scegli una referenza in magazzino…</option>{opts.map((r) => <option key={r.key} value={r.key}>{refLabel(r.key)} · {fmt(r.stock!.freeUnits)} pz liberi · Q{fmt(r.stock!.bestQ, 1)}</option>)}</select>
                : <span className="oe-meta">Nessuna referenza in magazzino ammessa al canale {t.channel === 'GDO' ? 'GDO' : 'private label'} per questa categoria.</span>; })()}
            <input aria-label="Prezzo offerta" placeholder="€ per confezione" inputMode="decimal" value={b.unitPriceEur} onChange={(e) => setBid({ ...bid, [t.id]: { ...b, unitPriceEur: e.target.value } })} />
            <Button variant="secondary" onClick={() => void (async () => { try { setBpv({ ...bpv, [t.id]: (await post<BidPv>(`/commercial/gdo/tenders/${t.id}/bids/preview`, { referenceKey: b.referenceKey, unitPriceEur: Number(b.unitPriceEur.replace(',', '.')) })).preview }); } catch (x) { setMsg({ tone: 'warning', text: msgOf(x, 'Verifica non disponibile') }); } })()} {...dis}>Verifica ammissibilità</Button>
            {pv ? <><p className="oe-meta">{fmt(pv.units)} confezioni per consegna ({pv.pallets} pallet completi), {fmt(pv.annualUnits)} per annata, valore <Money value={pv.contractValueAnnataEur} />; GDO_ref {pv.gdoRefEur === null ? '—' : `${fmt(pv.gdoRefEur, 2)} €`}; Q {pv.quality === null ? '—' : fmt(pv.quality, 1)}; reputazione {fmt(pv.reputation, 1)}; capacità {fmt(pv.capacityUnits42h)} pz in 42 h.</p>
              {pv.capacity ? <p className="oe-meta" data-testid="bid-capacity">Capacità commerciale per consegna (M12-B10): scorta libera della referenza {fmt(pv.capacity.freeStockL)} · confezionabile da sfuso libero {fmt(pv.capacity.packableL)} (linee {fmt(pv.capacity.packagingL)}, sfuso {fmt(pv.capacity.bulkFreeL)}) · impegni {fmt(pv.capacity.commitmentsL)} · disponibile {fmt(pv.capacity.availableL)} L/kg.</p> : null}
              {pv.risk ? <RiskBlock r={pv.risk} confirmed={!!conf[t.id]} onConfirm={(v) => setConf({ ...conf, [t.id]: v })} /> : null}
              {pv.eligible ? (pv.risk?.requiresConfirmation && !conf[t.id] ? <LockedAction label="Presenta offerta" kind="resource" reason="Conferma esplicita richiesta per offerta speciale o sottocosto" />
                : <Button onClick={() => void act(`bid:${t.id}`, () => post(`/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: b.referenceKey, unitPriceEur: Number(b.unitPriceEur.replace(',', '.')), confirmRisk: !!conf[t.id] }), 'Offerta presentata: verifica ripetuta alla chiusura della gara.')} {...dis}>Presenta offerta</Button>)
                : <LockedAction label="Presenta offerta" kind="resource" reason={pv.reasons.join(' · ')} />}</> : null}
          </div>; } }]} />
      {d.contracts.map((c) => (
        <div key={c.id} className="oe-stack">
          <h3>Contratto {c.channel === 'GDO' ? 'GDO' : 'private label'} · {refLabel(c.referenceKey)} · <StatusLabel state={c.status === 'active' ? 'running' : 'completed'} label={KSTATUS[c.status] ?? c.status} /></h3>
          <p className="oe-meta">Prezzo fisso {formatDecimal(c.unitPriceEur)} € · {fmt(c.unitsPerDelivery)} confezioni ({formatDecimal(String(c.palletsPerDelivery))} pallet) per consegna · {c.durationAnnate} annat{c.durationAnnate === 1 ? 'a' : 'e'} dal {when(c.startsAt)} al {when(c.endsAt)} · consegne fallite {c.failures}/2{c.terminatedReason ? ` · ${c.terminatedReason}` : ''}</p>
          <DataTable caption="Calendario consegne, crediti e penali" rows={c.deliveries} rowId={(x) => String(x.seq)} columns={[
            { key: 'n', header: '#', align: 'right', render: (x) => String(x.seq) }, { key: 'p', header: 'Periodo', render: (x) => `${when(x.opensAt)} → ${when(x.deadlineAt)}` },
            { key: 'f', header: 'Fallimento dopo', render: (x) => when(x.failAt) }, { key: 's', header: 'Stato', render: (x) => DSTATUS[x.status] ?? x.status },
            { key: 'k', header: 'Penale', align: 'right', render: (x) => (x.penaltyEur && Number(x.penaltyEur) > 0 ? <Money value={x.penaltyEur} /> : '—') },
            { key: 'c', header: 'Credito', render: (x) => (x.receivable ? <><Money value={x.receivable.amountEur} /> · {x.receivable.status === 'collected' ? 'incassato' : `scade ${when(x.receivable.dueAt)}`}</> : '—') },
            { key: 'v', header: 'Soddisfazione', align: 'right', render: (x) => (x.satisfaction === null ? '—' : fmt(x.satisfaction, 1)) }]} />
          {c.status === 'active' ? <div className="oe-row" style={{ gap: 8 }}>
            {wpv[c.id] ? <><span className="oe-meta">Recesso: {wpv[c.id]!.scheduledDeliveries} consegne residue, valore <Money value={wpv[c.id]!.residualValueEur} />, penale <Money value={wpv[c.id]!.penaltyEur} /> (10%).</span>
              <Button variant="destructive" onClick={() => void act(`withdraw:${c.id}`, () => post(`/commercial/gdo/contracts/${c.id}/withdraw`, {}), 'Recesso registrato: consegne future annullate, penale addebitata.')} {...dis}>Conferma recesso</Button></>
              : <Button variant="secondary" onClick={() => void (async () => { try { setWpv({ ...wpv, [c.id]: (await post<{ preview: { residualValueEur: string; penaltyEur: string; scheduledDeliveries: number } }>(`/commercial/gdo/contracts/${c.id}/withdraw/preview`, {})).preview }); } catch (x) { setMsg({ tone: 'warning', text: msgOf(x, 'Anteprima non disponibile') }); } })()} {...dis}>Recesso…</Button>}
          </div> : null}
        </div>
      ))}
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </Card>
  );
}
