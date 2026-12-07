import { useRef, useState } from 'react';
import { CapacityMeter, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, post, request } from '../../api';
import { useApi } from '../../session';

/**
 * M07-S02 — CRM e agenti (OE-027), Commesse B2B e priorità (OE-028), Centro vendita diretta (OE-029).
 * Il server decide stati, capienze, coperture e blocchi: nessun cliente, offerta o vendita inventati.
 */
const fmt = (n: number, d = 0) => formatDecimal(n.toFixed(d));
const pct = (n: number, d = 1) => `${formatDecimal((n * 100).toFixed(d))}%`;
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
interface Block { message: string; key?: string }
const Head = ({ title, meta }: { title: string; meta: string }) => (
  <div className="oe-page-head"><div><h1>{title}</h1><p className="oe-meta">{meta}</p></div><Link to="/commerciale">Torna al commerciale</Link></div>
);

// ------------------------------------------------------------------------------------------------ OE-027
interface Crm { offices: Array<{ siteId: string; district: string; hq: boolean; officeLevel: number; clients: number; prospects: number }>; capacity: { clients: number; prospects: number }; used: { clients: number; prospects: number };
  entries: Array<{ id: string; stage: string; channel: string; district: string; type: string; size: string; satisfaction: number | null; loyal: boolean }>;
  agents: Array<{ type: string; fixedEurAnnata: number; commission: number; prospectsAnnata: number; conversion: number }>; hire: { message: string }; rules: string[] }
interface AgentsPv { plan: { fixedEurAnnata: number; prospectsAnnata: number; expectedConversions: number; prospectCapacityFree: number; withinCapacity: boolean }; blocked: string[]; confirm: { message: string } }
export function CrmPage() {
  const c = useApi<Crm>('/commercial/crm');
  const [staff, setStaff] = useState<Record<string, number>>({}); const [pv, setPv] = useState<AgentsPv | null>(null); const [err, setErr] = useState<string | null>(null);
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico il CRM" />;
  const d = c.data;
  async function preview() { setErr(null); try { setPv(await post<AgentsPv>('/commercial/agents/preview', { staff: Object.entries(staff).map(([type, count]) => ({ type, count })) })); } catch (e) { setErr(msgOf(e, 'Anteprima non disponibile')); } }
  return (
    <div className="oe-stack">
      <Head title="CRM e agenti" meta="CRM unico aziendale: clienti, prospect, capienza degli uffici e agenti." />
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Clienti B2B" value={{ status: 'available', value: `${fmt(d.used.clients)} di ${fmt(d.capacity.clients)}` }} period="capienza uffici" />
        <KPI label="Prospect e lead" value={{ status: 'available', value: `${fmt(d.used.prospects)} di ${fmt(d.capacity.prospects)}` }} period="capienza uffici" />
        <KPI label="Sedi con ufficio" value={{ status: 'available', value: String(d.offices.length) }} />
      </section>
      <Card title="Capienza degli uffici">
        {d.offices.length ? <>
          <CapacityMeter total={d.capacity.clients} occupied={d.used.clients} unit="clienti" scope="tutte le sedi attive" />
          <DataTable caption="Uffici per sede (registro property)" rows={d.offices} rowId={(o) => o.siteId} columns={[
            { key: 'd', header: 'Sede', render: (o) => `${o.district}${o.hq ? ' · HQ' : ''}` }, { key: 'l', header: 'Livello ufficio', align: 'right', render: (o) => String(o.officeLevel) },
            { key: 'c', header: 'Clienti B2B', align: 'right', render: (o) => fmt(o.clients) }, { key: 'p', header: 'Prospect', align: 'right', render: (o) => fmt(o.prospects) }]} />
        </> : <EmptyState title="Nessuna sede attiva" kind="no_data" message="La capienza del CRM dipende dagli uffici delle sedi (Industria → Sedi)." />}
      </Card>
      <Card title="Clienti, lead e prospect">
        <LockedAction label="Clienti individuali del bacino" kind="parameter" reason={d.hire.message} />
        {d.entries.length ? <DataTable caption="CRM" rows={d.entries} rowId={(e) => e.id} columns={[
          { key: 't', header: 'Cliente', render: (e) => `${e.type} · ${e.size}` }, { key: 'd', header: 'Distretto', render: (e) => e.district }, { key: 's', header: 'Stato', render: (e) => e.stage },
          { key: 'c', header: 'Canale di acquisizione', render: (e) => e.channel }, { key: 'f', header: 'Soddisfazione', align: 'right', render: (e) => (e.satisfaction === null ? '—' : fmt(e.satisfaction)) }, { key: 'y', header: 'Fidelizzato', render: (e) => (e.loyal ? 'sì' : 'no') }]} />
          : <EmptyState title="CRM vuoto" kind="no_data" message="Nessun cliente o prospect: nascono da campagne, agenti e fiere, bloccati finché la distribuzione delle taglie (P0-15) non è approvata." />}
      </Card>
      <Card title="Agenti">
        <DataTable caption="Tipi di agente (registro commercial.agents)" rows={d.agents} rowId={(a) => a.type} columns={[
          { key: 't', header: 'Tipo', render: (a) => a.type }, { key: 'f', header: 'Fisso per annata', align: 'right', render: (a) => <Money value={a.fixedEurAnnata.toFixed(2)} /> },
          { key: 'c', header: 'Commissione sull’incassato', align: 'right', render: (a) => pct(a.commission) }, { key: 'p', header: 'Prospect per annata', align: 'right', render: (a) => fmt(a.prospectsAnnata) },
          { key: 'v', header: 'Conversione', align: 'right', render: (a) => pct(a.conversion) },
          { key: 'n', header: 'Numero', render: (a) => <input aria-label={`Numero di agenti ${a.type}`} type="number" min={0} step={1} value={staff[a.type] ?? 0} onChange={(e) => { setStaff({ ...staff, [a.type]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }); setPv(null); }} style={{ width: 72 }} /> }]} />
        <div><Button variant="secondary" onClick={() => void preview()}>Verifica organico</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[{ label: 'Costo fisso per annata', amount: pv.plan.fixedEurAnnata.toFixed(2) }, { label: 'Prospect per annata', quantity: fmt(pv.plan.prospectsAnnata), unit: '' },
          { label: 'Capienza prospect libera', quantity: fmt(pv.plan.prospectCapacityFree), unit: '' }, { label: 'Conversioni attese (stima, non ordini)', quantity: fmt(pv.plan.expectedConversions, 1), unit: '' }]} warnings={pv.blocked} /> : null}
        <LockedAction label="Assumi agenti" kind="parameter" reason={d.hire.message} />
      </Card>
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-028
interface Order { id: string; status: string; priority: number | null; customerType: string; district: string; channel: string; referenceKey: string; units: number; reservedUnits: number; unitPriceEur: string; valueEur: string; qMin: number | null; dueAt: string; penaltyFractionNow: number; blockedReason: string | null }
interface B2B { offers: Order[]; queue: Order[]; closed: Order[]; queueVersion: number; penalties: { tiers: Array<{ after_h: number; fraction: number }>; failure: number }; blocks: { offers: Block[]; dispatch: Block }; rules: string[] }
const refLabel = (k: string) => k.split('|').join(' · ');
export function B2BPage() {
  const b = useApi<B2B>('/commercial/b2b');
  const [tab, setTab] = useState<'offers' | 'queue'>('queue');
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const keys = useRef(new Map<string, string>());
  if (b.error && !b.data) return <ErrorState message={b.error.message} onRetry={b.reload} />;
  if (!b.data) return <LoadingState label="Carico le commesse" />;
  const d = b.data;
  async function decide(o: Order, what: 'accept' | 'reject') {
    const id = `${o.id}:${what}`; const k = keys.current.get(id) ?? `b2b-${what}-${crypto.randomUUID()}`; keys.current.set(id, k);
    setBusy(id); setMsg(null);
    try { await post(`/commercial/b2b/offers/${o.id}/${what}`, {}, { 'Idempotency-Key': k }); b.reload(); setMsg({ tone: 'info', text: what === 'accept' ? 'Offerta accettata: obbligo creato, output riservato secondo priorità.' : 'Offerta rifiutata, senza penalità.' }); }
    catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Decisione non registrata') }); } finally { setBusy(null); }
  }
  async function move(idx: number, dir: -1 | 1) {
    const ids = d.queue.map((o) => o.id); const j = idx + dir; if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j]!, ids[idx]!];
    setBusy('queue'); setMsg(null);
    try { await request('PUT', '/commercial/b2b/queue', { orderIds: ids, expectedVersion: d.queueVersion }); b.reload(); setMsg({ tone: 'info', text: 'Coda riordinata: riserve non spedite riallocate.' }); }
    catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Riordino non riuscito') }); b.reload(); } finally { setBusy(null); }
  }
  const cols = (actions: (o: Order, i: number) => React.ReactNode) => [
    { key: 'p', header: 'Priorità', align: 'right' as const, render: (o: Order) => (o.priority === null ? '—' : String(o.priority)) },
    { key: 'c', header: 'Cliente', render: (o: Order) => `${o.customerType} · ${o.district}` }, { key: 'r', header: 'Referenza', render: (o: Order) => refLabel(o.referenceKey) },
    { key: 'q', header: 'Richiesto · riservato', align: 'right' as const, render: (o: Order) => `${fmt(o.units)} · ${fmt(o.reservedUnits)} pz` },
    { key: 'v', header: 'Valore', align: 'right' as const, render: (o: Order) => <Money value={o.valueEur} /> }, { key: 'm', header: 'Qmin', align: 'right' as const, render: (o: Order) => (o.qMin === null ? '—' : fmt(o.qMin, 1)) },
    { key: 'd', header: 'Consegna', render: (o: Order) => `${when(o.dueAt)}${o.penaltyFractionNow > 0 ? ` · ritardo, penalità ${pct(o.penaltyFractionNow, 0)}` : ''}` },
    { key: 's', header: 'Stato', render: (o: Order) => (o.status === 'covered' ? <StatusLabel state="locked" label="Coperto, partenza bloccata" reason={o.blockedReason ?? undefined} /> : o.status === 'accepted' ? <StatusLabel state="running" label="In copertura" /> : <StatusLabel state="ready" label={o.status === 'offered' ? 'Offerta' : o.status} />) },
    { key: 'a', header: '', render: (o: Order) => actions(o, d.queue.indexOf(o)) },
  ];
  return (
    <div className="oe-stack">
      <Head title="Commesse B2B e priorità" meta="Offerte ricevute, ordini accettati, coda di priorità e copertura con output reale." />
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Offerte ricevute" value={{ status: 'available', value: String(d.offers.length) }} />
        <KPI label="Ordini in coda" value={{ status: 'available', value: String(d.queue.length) }} />
        <KPI label="Ordini coperti" value={{ status: 'available', value: String(d.queue.filter((o) => o.status === 'covered').length) }} />
      </section>
      <div className="oe-row" role="tablist" style={{ gap: 8 }}>
        <Button variant={tab === 'queue' ? 'primary' : 'secondary'} onClick={() => setTab('queue')}>Ordini accettati</Button>
        <Button variant={tab === 'offers' ? 'primary' : 'secondary'} onClick={() => setTab('offers')}>Offerte ricevute</Button>
      </div>
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      {tab === 'offers' ? <Card title="Offerte ricevute">
        {d.blocks.offers.map((x) => <LockedAction key={x.message} label="Nuove offerte" kind="parameter" reason={x.message} />)}
        {d.offers.length ? <DataTable caption="Offerte" rows={d.offers} rowId={(o) => o.id} columns={cols((o) => <div className="oe-row" style={{ gap: 6 }}>
          <Button onClick={() => void decide(o, 'accept')} {...(busy ? { disabledReason: 'Operazione in corso' } : {})}>Accetta</Button>
          <Button variant="secondary" onClick={() => void decide(o, 'reject')} {...(busy ? { disabledReason: 'Operazione in corso' } : {})}>Rifiuta</Button></div>)} />
          : <EmptyState title="Nessuna offerta" kind="no_data" message="Le offerte B2B nascono dai clienti del CRM e dall’aggregazione: nessuna offerta inventata." />}
      </Card> : <Card title="Coda di priorità">
        <LockedAction label="Partenza automatica degli ordini coperti" kind="parameter" reason={d.blocks.dispatch.message} />
        {d.queue.length ? <DataTable caption="Ordini accettati" rows={d.queue} rowId={(o) => o.id} columns={cols((o, i) => <div className="oe-row" style={{ gap: 6 }}>
          <Button variant="secondary" onClick={() => void move(i, -1)} {...(i === 0 || busy ? { disabledReason: i === 0 ? 'Già in testa' : 'Operazione in corso' } : {})}>Su</Button>
          <Button variant="secondary" onClick={() => void move(i, 1)} {...(i === d.queue.length - 1 || busy ? { disabledReason: i === d.queue.length - 1 ? 'Già in coda' : 'Operazione in corso' } : {})}>Giù</Button></div>)} />
          : <EmptyState title="Coda vuota" kind="no_data" message="Nessun ordine accettato." />}
        <p className="oe-meta">Penalità di ritardo: {d.penalties.tiers.map((t) => `${pct(t.fraction, 0)} dopo ${t.after_h} h`).join(', ')} (scaglione più alto, non sommato); fallimento {pct(d.penalties.failure, 0)}.</p>
      </Card>}
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-029
interface Retail { levels: Array<{ level: number; areaM2: number; capexEur: number; stockPallet: number; throughputPalletAnnata: number; opexEurAnnata: number }>;
  elasticities: { discount: number; premium: number; maxDemandMultiplier: number }; sites: Array<{ siteId: string; district: string; hq: boolean; tenure: string; blocked: Block[] }>; sales: { message: string }; rules: string[] }
export function RetailPage() {
  const r = useApi<Retail>('/commercial/retail');
  if (r.error && !r.data) return <ErrorState message={r.error.message} onRetry={r.reload} />;
  if (!r.data) return <LoadingState label="Carico il centro vendita" />;
  const d = r.data;
  return (
    <div className="oe-stack">
      <Head title="Centro vendita diretta" meta="Edificio opzionale condiviso fisico/e-commerce: livelli, sedi idonee, prezzi e incassi." />
      <Card title="Livelli del centro (registro commercial.retail)">
        <DataTable caption="Livelli" rows={d.levels} rowId={(l) => String(l.level)} columns={[
          { key: 'l', header: 'Livello', align: 'right', render: (l) => String(l.level) }, { key: 'a', header: 'Area', align: 'right', render: (l) => `${fmt(l.areaM2)} m²` },
          { key: 'c', header: 'Investimento', align: 'right', render: (l) => <Money value={l.capexEur.toFixed(2)} /> }, { key: 's', header: 'Stock', align: 'right', render: (l) => `${fmt(l.stockPallet)} pallet` },
          { key: 't', header: 'Throughput per annata', align: 'right', render: (l) => `${fmt(l.throughputPalletAnnata)} pallet eq.` }, { key: 'o', header: 'Gestione per annata', align: 'right', render: (l) => <Money value={l.opexEurAnnata.toFixed(2)} /> }]} />
        <p className="oe-meta">Domanda e prezzo: elasticità sconto {formatDecimal(String(d.elasticities.discount))}, premium {formatDecimal(String(d.elasticities.premium))}, moltiplicatore massimo {formatDecimal(String(d.elasticities.maxDemandMultiplier))}.</p>
      </Card>
      <Card title="Sedi">
        {d.sites.length ? <DataTable caption="Sedi attive" rows={d.sites} rowId={(s) => s.siteId} columns={[
          { key: 'd', header: 'Sede', render: (s) => `${s.district}${s.hq ? ' · HQ' : ''}` }, { key: 't', header: 'Titolo', render: (s) => (s.tenure === 'owned' ? 'proprietà' : 'affitto') },
          { key: 'c', header: 'Centro vendita', render: () => 'assente' }, { key: 'b', header: 'Apertura', render: (s) => <LockedAction label="Apri investimento" kind="parameter" reason={s.blocked.map((x) => x.message).join(' · ')} /> }]} />
          : <EmptyState title="Nessuna sede attiva" kind="no_data" message="Il centro vendita è un edificio opzionale di una sede." />}
      </Card>
      <Card title="Vendite, prezzi e incassi">
        <LockedAction label="Prezzi per SKU, budget e vendite passive" kind="parameter" reason={d.sales.message} />
        <LockedAction label="Riscuoti incassi" kind="parameter" reason="Nessun credito retail maturato: nessun centro vendita attivo." />
      </Card>
      {d.rules.map((x) => <p key={x} className="oe-meta">{x}</p>)}
    </div>
  );
}
