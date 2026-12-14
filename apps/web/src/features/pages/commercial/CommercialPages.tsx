import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';
import { FairButton } from './CommercialS03Pages';

/**
 * M07-S01 — Commerciale (OE-006), Catalogo commerciale (OE-025), Campagne marketing (OE-026). Dati, regole e blocchi dal
 * server: nessuna domanda, cliente o vendita inventati (bacino P0-15 approvato), autorizzazione delle campagne bloccata dall'acquisizione non implementata.
 */
const fmt = (n: number, d = 0) => formatDecimal(n.toFixed(d));
const pct = (n: number, d = 1) => `${formatDecimal((n * 100).toFixed(d))}%`;
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
interface Blocked { reason: string; key?: string; message: string }

// ------------------------------------------------------------------------------------------------ OE-006
interface Bound { small: number; medium: number; large: number; minTotal: number; maxTotal: number }
interface Overview { company: { districts: string[]; rep: number; brand: number }; catalog: { active: number; total: number }; revenueEur: string;
  demand: { perDistrict: Array<{ district: string; types: Array<{ type: string; prospects: number; oilL: Bound | null; tableKg: Bound | null }> }>; blocked: Blocked | null; unit: string;
    pool: { customers: number; oilL: number; tableKg: number; types: Array<{ type: string; customers: number; shares: number[]; counts: { small: number; medium: number; large: number }; oilL: number; tableKg: number; channel: string | null }> } };
  channels: Array<{ id: string; commission: number }>; geoFactors: number[]; sections: Array<{ id: string; label: string; href?: string; status: string; reason?: string }>; rules: string[] }
const range = (b: Bound | null, u: string) => (b ? `${fmt(b.minTotal)}–${fmt(b.maxTotal)} ${u}` : '—');
export function CommercialPage() {
  const o = useApi<Overview>('/commercial/overview');
  const [district, setDistrict] = useState('');
  if (o.error && !o.data) return <ErrorState message={o.error.message} onRetry={o.reload} />;
  if (!o.data) return <LoadingState label="Carico il commerciale" />;
  const d = o.data; const sel = d.demand.perDistrict.find((x) => x.district === (district || d.company.districts[0])) ?? null;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Commerciale</h1><p className="oe-meta">Bacini, catalogo, canali e campagne · reputazione {d.company.rep} · brand {d.company.brand}</p></div>
        <div className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}><Link to="/commerciale/catalogo">Catalogo</Link><Link to="/commerciale/campagne">Campagne</Link></div></div>
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Referenze attive" value={{ status: 'available', value: `${d.catalog.active} di ${d.catalog.total}` }} period="catalogo aziendale" />
        <KPI label="Ricavi registrati" value={{ status: 'available', value: <Money value={d.revenueEur} /> }} period="conti 4000–4200" />
        <KPI label="Bacino del distretto" value={{ status: 'available', value: `${fmt(d.demand.pool.customers)} clienti` }} period={`${fmt(d.demand.pool.oilL)} L olio · ${fmt(d.demand.pool.tableKg)} kg olive per annata`} />
        <KPI label="Reputazione" value={{ status: 'available', value: String(d.company.rep) }} period="iniziale del registro" />
      </section>
      <Card title="Aree commerciali">
        <DataTable caption="Aree" rows={d.sections} rowId={(s) => s.id} columns={[
          { key: 'l', header: 'Area', render: (s) => (s.href ? <Link to={s.href}>{s.label}</Link> : s.label) },
          { key: 's', header: 'Stato', render: (s) => (s.status === 'available' ? <StatusLabel state="completed" label="Disponibile" /> : <StatusLabel state="locked" label="Bloccata" reason={s.reason} />) },
          { key: 'r', header: 'Motivo', render: (s) => s.reason ?? '—' },
        ]} />
      </Card>
      <Card title="Bacino di domanda per distretto">
        {d.company.districts.length ? <>
          <label className="oe-field">Distretto<select value={district || d.company.districts[0]} onChange={(e) => setDistrict(e.target.value)}>{d.company.districts.map((x) => <option key={x}>{x}</option>)}</select></label>
          <DataTable caption={`Bacino per distretto e annata (${d.demand.unit}): clienti interi per taglia e fabbisogno annuo; condiviso da tutte le aziende, nessun riporto`} rows={d.demand.pool.types} rowId={(t) => t.type} columns={[
            { key: 't', header: 'Tipo di cliente', render: (t) => t.type }, { key: 'n', header: 'Clienti', align: 'right', render: (t) => fmt(t.customers) },
            { key: 'q', header: 'Piccoli / medi / grandi', align: 'right', render: (t) => `${fmt(t.counts.small)} / ${fmt(t.counts.medium)} / ${fmt(t.counts.large)}` },
            { key: 'o', header: 'Olio annuo', align: 'right', render: (t) => (t.oilL ? `${fmt(t.oilL)} L` : '—') }, { key: 'k', header: 'Olive annue', align: 'right', render: (t) => `${fmt(t.tableKg)} kg` },
            { key: 'c', header: 'Canale', render: (t) => t.channel ?? '—' },
          ]} />
          {sel ? <p className="oe-meta">Distretto {sel.district}: stesso bacino per ogni azienda, mai moltiplicato. Privati condivisi tra vendita diretta ed e-commerce.</p> : null}
        </> : <EmptyState title="Nessun distretto" kind="no_data" message="Il bacino si riferisce ai distretti in cui l’azienda ha terreni o sedi." />}
      </Card>
      <Card title="Canali e commissioni">
        <DataTable caption="Commissioni di canale (registro)" rows={d.channels} rowId={(c) => c.id} columns={[{ key: 'c', header: 'Canale', render: (c) => c.id }, { key: 'p', header: 'Commissione', align: 'right', render: (c) => pct(c.commission) }]} />
      </Card>
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-025
interface Segment { segment: string; eligible: boolean; reasons: string[]; audienceFraction: number; byChannel: Array<{ channel: string; wtpMedianEurL: number; probability: number | null }> }
interface Ref { key: string; cultivar: string; method: string; product: string; formatId: string; formatLabel: string; netPerUnit: number; unit: string; oil: boolean;
  allowedChannels: Array<{ id: string; label: string; commission: number | null; referenceMargin: number | null }>; stock: { units: number; freeUnits: number; bestQ: number; cls: string | null } | null;
  item: { id: string; status: string; unitPriceEur: string; channels: string[]; version: number } | null; activatable: boolean; blockedReason: string | null;
  compatibility: { segments: Segment[]; tableReferenceEurKg: number | null; note: string | null } }
export function CatalogPage() {
  const [f, setF] = useState({ product: '', onlyReal: '1' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const c = useApi<{ references: Ref[]; rules: string[] }>(`/commercial/catalog${qs ? `?${qs}` : ''}`, [qs]);
  const [edit, setEdit] = useState<Ref | null>(null); const editRef = useRef<HTMLElement | null>(null);
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico il catalogo" />;
  const rows = c.data.references;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Catalogo commerciale</h1><p className="oe-meta">Referenze del registro, attivabili solo con prodotto reale in magazzino.</p></div><div className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}><Link to="/commerciale/catalogo/certificazioni/bio-dop">Certificazioni BIO e DOP</Link><Link to="/commerciale/catalogo/certificazioni/commerciali">Certificazioni commerciali</Link><Link to="/commerciale">Torna al commerciale</Link></div></div>
      <FilterBar filters={[{ id: 'product', label: 'Prodotto', value: f.product, options: [{ value: '', label: 'Tutti' }, { value: 'oil', label: 'Olio' }, { value: 'table', label: 'Olive da mensa' }] },
        { id: 'onlyReal', label: 'Referenze', value: f.onlyReal, options: [{ value: '1', label: 'Con prodotto reale o in catalogo' }, { value: '', label: 'Tutte quelle del registro' }] }]}
        onChange={(id, value) => setF({ ...f, [id]: value })} onReset={() => setF({ product: '', onlyReal: '1' })} resultCount={rows.length} scopeLabel="registro packaging.allowed_channels_by_reference" />
      {edit ? <CatalogItemDialog r={edit} onClose={() => setEdit(null)} onDone={c.reload} returnFocusRef={editRef} /> : null}
      {rows.length ? <DataTable caption="Referenze" rows={rows} rowId={(r) => r.key} columns={[
        { key: 'r', header: 'Referenza', render: (r) => `${r.cultivar} · ${r.method} · ${r.product} · ${r.formatLabel}` },
        { key: 's', header: 'Prodotto reale', align: 'right', render: (r) => (r.stock ? `${fmt(r.stock.freeUnits)} pz liberi · Q ${fmt(r.stock.bestQ, 1)}${r.stock.cls ? ` ${r.stock.cls}` : ''}` : '—') },
        { key: 'p', header: 'Prezzo', align: 'right', render: (r) => (r.item ? `${formatDecimal(r.item.unitPriceEur)} €/pz` : '—') },
        { key: 'c', header: 'Canali', render: (r) => (r.item ? r.item.channels.join(', ') : r.allowedChannels.map((x) => x.id).join(', ')) },
        { key: 'g', header: 'Segmenti idonei', render: (r) => (r.oil ? (r.compatibility.segments.length ? r.compatibility.segments.filter((s) => s.eligible).map((s) => s.segment).join(', ') || 'nessuno' : '—') : r.compatibility.tableReferenceEurKg ? `riferimento sfuso ${formatDecimal(String(r.compatibility.tableReferenceEurKg))} €/kg` : '—') },
        { key: 't', header: 'Stato', render: (r) => (r.item?.status === 'active' ? <StatusLabel state="running" label="Attiva" /> : r.item ? <StatusLabel state="unavailable" label="Disattiva" /> : r.activatable ? <StatusLabel state="ready" label="Attivabile" /> : <StatusLabel state="locked" label="Non attivabile" reason={r.blockedReason ?? undefined} />) },
        { key: 'a', header: '', render: (r) => <Button variant="secondary" onClick={(e) => { editRef.current = e.currentTarget; setEdit(r); }} {...(!r.activatable && !r.item ? { disabledReason: r.blockedReason ?? 'Non attivabile' } : {})}>{r.item ? 'Modifica' : 'Attiva'}</Button> },
      ]} /> : <EmptyState title="Nessuna referenza" kind="no_data" message="Confeziona un lotto (Magazzino → Confezionamento) per avere un prodotto reale da mettere a catalogo." />}
      {c.data.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}
function CatalogItemDialog({ r, onClose, onDone, returnFocusRef }: { r: Ref; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [price, setPrice] = useState(r.item?.unitPriceEur ? Number(r.item.unitPriceEur).toFixed(2) : '');
  const [channels, setChannels] = useState<string[]>(r.item?.channels ?? r.allowedChannels.map((c) => c.id));
  const [status, setStatus] = useState<'active' | 'inactive'>(r.item?.status === 'inactive' ? 'inactive' : 'active');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null);
  const perUnit = Number(price) > 0 && r.netPerUnit > 0 ? Number(price) / r.netPerUnit : null;
  async function save() {
    setBusy(true); setErr(null);
    try { await post('/commercial/catalog/items', { referenceKey: r.key, status, unitPriceEur: Number(price).toFixed(4), channels, ...(r.item ? { expectedVersion: r.item.version } : {}) }); setDone(status === 'active' ? 'Referenza attiva nel catalogo.' : 'Referenza disattivata.'); onDone(); }
    catch (e) { setErr(msgOf(e, 'Salvataggio non riuscito')); } finally { setBusy(false); }
  }
  const seg = r.compatibility.segments;
  return (
    <ConfirmDialog open title="Referenza di catalogo" object={`${r.cultivar} · ${r.method} · ${r.product} · ${r.formatLabel}`} confirmLabel={done ? 'Salvata' : 'Salva'} cancelLabel="Chiudi" submitting={busy} onConfirm={() => void save()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={done ? done : !(Number(price) > 0) ? 'Prezzo positivo obbligatorio' : !channels.length ? 'Almeno un canale' : status === 'active' && !r.activatable ? (r.blockedReason ?? 'Non attivabile') : undefined}
      summary={<div className="oe-stack">
        <label className="oe-field">Stato<select value={status} onChange={(e) => { setStatus(e.target.value as 'active' | 'inactive'); setDone(null); }}><option value="active">attiva</option><option value="inactive">disattiva</option></select></label>
        <label className="oe-field">Prezzo per confezione (€)<input type="number" min={0.01} step={0.01} value={price} onChange={(e) => { setPrice(e.target.value); setDone(null); }} /></label>
        <fieldset className="oe-field"><legend>Canali ammessi</legend>{r.allowedChannels.map((c) => (
          <label key={c.id} style={{ display: 'block' }}><input type="checkbox" checked={channels.includes(c.id)} onChange={(e) => { setChannels(e.target.checked ? [...channels, c.id] : channels.filter((x) => x !== c.id)); setDone(null); }} /> {c.label}{c.commission !== null ? ` · commissione ${pct(c.commission)}` : ''}</label>))}</fieldset>
        {perUnit ? <p className="oe-meta">Prezzo unitario {formatDecimal(perUnit.toFixed(4))} €/{r.unit}.</p> : null}
        {r.oil && seg.length ? <QuoteSummary state="ready" lines={seg.map((s) => ({ label: `${s.segment}${s.eligible ? '' : ` — non idoneo (${s.reasons.join('; ')})`}`, quantity: s.byChannel.map((b) => `${b.channel}: WTP ${formatDecimal(b.wtpMedianEurL.toFixed(2))} €/L${b.probability !== null ? `, Pr ${pct(b.probability, 0)}` : ''}`).join(' · ') || '—', unit: '' }))}
          warnings={['Stime dal registro (oil.blend): non sono vendite né ordini.', 'Le probabilità si aggiornano al salvataggio del prezzo.']} /> : null}
        {r.compatibility.note ? <Banner tone="info">{r.compatibility.note}</Banner> : null}
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-026
interface Plan { preview: { kind: string; poolProspects: number; reachFraction: number; clicks: number; spendEur: number; avgCpcEur: number; marginalCpcEur: number; conversionRate: number; expectedConversions: number; saturated: boolean };
  durationAnnate: number | null; aovReferenceEur: number | null; geoFactors: number[]; blocked: string[]; authorize: { message: string }; rules: string[] }
export function CampaignsPage() {
  const o = useApi<Overview>('/commercial/overview');
  const [kind, setKind] = useState<'social' | 'search'>('social'); const [budget, setBudget] = useState('1000'); const [district, setDistrict] = useState(''); const [geo, setGeo] = useState<number | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null); const [err, setErr] = useState<string | null>(null);
  if (o.error && !o.data) return <ErrorState message={o.error.message} onRetry={o.reload} />;
  if (!o.data) return <LoadingState label="Carico le campagne" />;
  const ds = o.data.company.districts; const dist = district || ds[0] || '';
  const geoIdx = geo ?? Math.max(0, o.data.geoFactors.indexOf(1)); // il valore 1 del registro come riferimento iniziale
  async function preview() { setErr(null); try { setPlan(await post<Plan>('/commercial/campaigns/preview', { kind, budgetEur: Number(budget), district: dist, geoIndex: geoIdx })); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Campagne marketing</h1><p className="oe-meta">Preventivo Social e Search sul bacino del distretto: costo crescente con la quota raggiunta.</p></div><div className="oe-row" style={{ gap: 12 }}><FairButton /><Link to="/commerciale">Torna al commerciale</Link></div></div>
      <Card title="Configura campagna">
        <div className="oe-stack">
          <label className="oe-field">Tipo<select value={kind} onChange={(e) => { setKind(e.target.value as 'social' | 'search'); setPlan(null); }}><option value="social">Social</option><option value="search">Search</option></select></label>
          <label className="oe-field">Distretto<select value={dist} onChange={(e) => { setDistrict(e.target.value); setPlan(null); }}>{ds.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="oe-field">Budget (€)<input type="number" min={0} step={50} value={budget} onChange={(e) => { setBudget(e.target.value); setPlan(null); }} /></label>
          <label className="oe-field">Fattore geografico (registro)<select value={geoIdx} onChange={(e) => { setGeo(Number(e.target.value)); setPlan(null); }}>{o.data.geoFactors.map((g, i) => <option key={i} value={i}>{formatDecimal(String(g))}</option>)}</select></label>
          <div><Button variant="secondary" onClick={() => void preview()} {...(!dist ? { disabledReason: 'Serve un distretto con presenza aziendale' } : {})}>Calcola preventivo</Button></div>
          {err ? <Banner tone="warning">{err}</Banner> : null}
          {plan ? <QuoteSummary state="ready" lines={[
            { label: 'Pubblico del bacino', quantity: String(plan.preview.poolProspects), unit: 'prospect' },
            { label: 'Quota raggiunta', quantity: pct(plan.preview.reachFraction), unit: '' },
            { label: 'Click', quantity: String(plan.preview.clicks), unit: '' },
            { label: 'Spesa effettiva', amount: plan.preview.spendEur.toFixed(2) },
            { label: 'CPC medio · marginale', quantity: `${formatDecimal(plan.preview.avgCpcEur.toFixed(4))} · ${formatDecimal(plan.preview.marginalCpcEur.toFixed(4))}`, unit: '€' },
            { label: 'Conversioni attese (stima)', quantity: plan.preview.expectedConversions.toFixed(1), unit: `al ${pct(plan.preview.conversionRate, 2)}` },
          ]} warnings={[...plan.blocked, ...(plan.preview.saturated ? ['Bacino esaurito: il budget eccede la spesa possibile'] : []), ...plan.rules]} /> : null}
          {plan ? <LockedAction label="Autorizza campagna" kind="parameter" reason={plan.authorize.message} /> : null}
        </div>
      </Card>
      {dist ? <PrivateCampaignCard district={dist} /> : null}
      {dist ? <LeadCampaignCard district={dist} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ M12-B04 lead B2B
interface LeadPreview { plan: { budgetEur: number; cplEur: number; leads: number; spendEur: number; conversion: number; expectedClients: number; limitedBy: string | null; blocked: string[] };
  crm: { freeProspects: number; freeClients: number }; audience: number; types: string[]; leadDurationAnnate: number; ordersExperimental: boolean; rules: string[] }
function LeadCampaignCard({ district }: { district: string }) {
  const [budget, setBudget] = useState('750'); const [pv, setPv] = useState<LeadPreview | null>(null); const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null); const [busy, setBusy] = useState(false); const key = useRef<string | null>(null);
  async function preview() { setErr(null); setDone(null); try { setPv(await post<LeadPreview>('/commercial/campaigns/leads/preview', { district, budgetEur: Number(budget) })); key.current = null; } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function authorize() {
    if (!pv) return; setBusy(true); setErr(null);
    key.current = key.current ?? `lead-${crypto.randomUUID()}`;
    try {
      const r = await post<{ leads: number; clients: number; spendEur: string }>('/commercial/campaigns/leads', { district, budgetEur: Number(budget), expectedSpendEur: pv.plan.spendEur.toFixed(2) }, { 'Idempotency-Key': key.current });
      setDone(`Campagna autorizzata: ${r.leads} lead, ${r.clients} clienti acquisiti, spesa ${formatDecimal(r.spendEur)} €.`); setPv(null); key.current = null;
    } catch (e) { setErr(msgOf(e, 'Autorizzazione non riuscita')); } finally { setBusy(false); }
  }
  return (
    <Card title="Campagna lead B2B HoReCa">
      <div className="oe-stack">
        <p className="oe-meta">Prospect dal bacino HoReCa del distretto {district} (ristoranti, bar, hotel), condiviso con le altre aziende. Lead a costo fisso, conversione con estrazione unica: nessun cliente né ordine garantito.</p>
        <label className="oe-field">Budget (€)<input aria-label="Budget lead" type="number" min={0} step={50} value={budget} onChange={(e) => { setBudget(e.target.value); setPv(null); }} /></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola preventivo lead</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[
          { label: 'Pubblico HoReCa disponibile', quantity: String(pv.audience), unit: 'clienti' },
          { label: 'Capienza prospect libera del CRM', quantity: String(pv.crm.freeProspects), unit: '' },
          { label: 'Lead generati', quantity: String(pv.plan.leads), unit: `a ${formatDecimal(pv.plan.cplEur.toFixed(2))} €` },
          { label: 'Spesa effettiva', amount: pv.plan.spendEur.toFixed(2) },
          { label: 'Clienti attesi (stima)', quantity: pv.plan.expectedClients.toFixed(1), unit: `al ${pct(pv.plan.conversion, 1)}` },
        ]} warnings={[...pv.plan.blocked, ...(pv.ordersExperimental ? ['Ordini dei clienti acquisiti: regola sperimentale DEC-253 attiva in questa alpha'] : ['Ordini dei clienti acquisiti: regola non approvata (DEC-253), nessun ordine generato']), ...pv.rules]} /> : null}
        {pv ? <div><Button onClick={() => void authorize()} {...(pv.plan.blocked.length ? { disabledReason: pv.plan.blocked.join('; ') } : busy ? { disabledReason: 'Operazione in corso' } : {})}>Autorizza campagna lead</Button></div> : null}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ M12-B05-B DEC-258
interface PrivPreview { preview: { clicks: number; spendEur: number; expectedConversions: number; reachFraction: number; marginalCpcEur: number; saturated: boolean }; reachFrom: number; acquiredPersons: number; blocked: string[]; active: boolean; rules: string[] }
function PrivateCampaignCard({ district }: { district: string }) {
  const [kind, setKind] = useState<'social' | 'search'>('social'); const [budget, setBudget] = useState('1000');
  const [pv, setPv] = useState<PrivPreview | null>(null); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function preview() { setErr(null); setDone(null); try { setPv(await post<PrivPreview>('/commercial/campaigns/private/preview', { district, kind, budgetEur: Number(budget) })); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function authorize() {
    if (!pv) return; setBusy(true); setErr(null);
    try { const r = await post<{ persons: number; spendEur: string }>('/commercial/campaigns/private', { district, kind, budgetEur: Number(budget), expectedSpendEur: pv.preview.spendEur.toFixed(2) }, { 'Idempotency-Key': `priv-${crypto.randomUUID()}` });
      setDone(`Campagna autorizzata: ${r.persons.toFixed(1)} clienti privati acquisiti, spesa ${formatDecimal(r.spendEur)} €.`); setPv(null);
    } catch (e) { setErr(msgOf(e, 'Autorizzazione non riuscita')); } finally { setBusy(false); }
  }
  return (
    <Card title="Campagna clienti privati (vendita diretta ed e-commerce)">
      <div className="oe-stack">
        <p className="oe-meta">Il centro vendita serve solo i privati acquisiti dall’azienda nel distretto {district}: bacino condiviso con le altre aziende, saturazione che non si azzera ripetendo la campagna, nessuna vendita garantita.</p>
        <label className="oe-field">Tipo<select aria-label="Tipo campagna privati" value={kind} onChange={(e) => { setKind(e.target.value as 'social' | 'search'); setPv(null); }}><option value="social">Social</option><option value="search">Search</option></select></label>
        <label className="oe-field">Budget (€)<input aria-label="Budget privati" type="number" min={0} step={50} value={budget} onChange={(e) => { setBudget(e.target.value); setPv(null); }} /></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola preventivo privati</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {done ? <Banner tone="info">{done}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[
          { label: 'Quota del pubblico già raggiunta', quantity: pct(pv.reachFrom, 1), unit: '' },
          { label: 'Clic acquistati', quantity: String(pv.preview.clicks), unit: `CPC marginale ${formatDecimal(pv.preview.marginalCpcEur.toFixed(4))} €` },
          { label: 'Spesa effettiva', amount: pv.preview.spendEur.toFixed(2) },
          { label: 'Clienti privati attesi', quantity: pv.preview.expectedConversions.toFixed(1), unit: '' },
          { label: 'Clienti privati già acquisiti', quantity: pv.acquiredPersons.toFixed(1), unit: '' },
        ]} warnings={[...pv.blocked, ...(pv.active ? [] : ['Acquisizione dei privati non attiva in questo mondo']), ...pv.rules]} /> : null}
        {pv ? <div><Button onClick={() => void authorize()} {...(pv.blocked.length ? { disabledReason: pv.blocked.join('; ') } : !pv.active ? { disabledReason: 'Non attiva in questo mondo' } : busy ? { disabledReason: 'Operazione in corso' } : {})}>Autorizza campagna privati</Button></div> : null}
      </div>
    </Card>
  );
}
