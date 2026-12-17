import { useRef, useState } from 'react';
import { FinancingField, type Financing } from '../finance/FinancingField';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, LockedAction, Money, Quantity, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';
import { IrrigationPolicyDialog, PruningDialog, TreatmentDialog } from './AgriOps';
import { TECH_LABEL, pct } from './shared';

/**
 * M03-S06/S07/S08 — Agenda (OE-054) e operatività mobile (OE-097), storico e calibri (OE-055), rinnovo (OE-056),
 * conferimento (OE-057), calendario Premium (OE-095), confronto proprio/CT (OE-053). Dati e motivi solo dal server.
 */
const fmtUtc = (iso: string | null): string => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const PASS: Record<string, string> = { CO01: 'CO01 organico', CO02_A: 'CO02 (1°)', CO02_B: 'CO02 (2°)', CO03: 'CO03 fioritura', CO04_A: 'CO04 (1°)', CO04_B: 'CO04 (2°)', FT_1: 'Fitosanitario 1', FT_2: 'Fitosanitario 2', FT_3: 'Fitosanitario 3',
  TR_1: 'Trinciatura 1', TR_2: 'Trinciatura 2', PRUNE: 'Potatura', HARVEST_TABLE: 'Raccolta mensa', HARVEST_OIL: 'Raccolta olio' };
const STATE: Record<string, { s: 'ready' | 'running' | 'completed' | 'locked' | 'failed'; l: string }> = {
  authorized: { s: 'ready', l: 'In coda' }, running: { s: 'running', l: 'In corso' }, completed: { s: 'completed', l: 'Completato' }, blocked: { s: 'locked', l: 'Bloccato' }, failed: { s: 'failed', l: 'Fallito' } };

// ------------------------------------------------------------------------------------------------ OE-053
interface Alt { key: string; label: string; totalCostEur: string; workH: number; plannedPasses: number; excluded: Array<{ passId: string; reason: string | null }>; completesAt: string | null; blocked: { reason: string } | null; note: string }
export function CompareOwnCt({ request }: { request: Record<string, unknown> | null }) {
  const [alts, setAlts] = useState<Alt[] | null>(null); const [err, setErr] = useState<string | null>(null);
  async function run() { if (!request) return; setErr(null); try { setAlts((await post<{ alternatives: Alt[] }>('/agronomy/operations/compare', { request })).alternatives); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Confronto non disponibile'); } }
  return (
    <div className="oe-stack">
      <div><Button variant="secondary" onClick={() => void run()}>Confronta mezzi propri e contoterzista</Button></div>
      {err ? <Banner tone="warning">{err}</Banner> : null}
      {alts ? <DataTable<Alt> caption="Alternative (materiali separati)" rows={alts} rowId={(a) => a.key} columns={[
        { key: 'l', header: 'Alternativa', render: (a) => <><strong>{a.label}</strong><br /><span className="oe-meta">{a.note}</span></> },
        { key: 'c', header: 'Costo lavorazioni', align: 'right', render: (a) => <Money value={a.totalCostEur} /> },
        { key: 'h', header: 'Ore operative', align: 'right', render: (a) => formatDecimal(a.workH.toFixed(2)) },
        { key: 'e', header: 'Fine prevista', render: (a) => fmtUtc(a.completesAt) },
        { key: 's', header: 'Stato', render: (a) => a.blocked ? <StatusLabel state="locked" label="Bloccata" reason={a.blocked.reason} /> : a.excluded.length ? <StatusLabel state="locked" label={`${a.excluded.length} esclusi`} /> : <StatusLabel state="ready" /> },
      ]} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-054 / OE-097
interface Agenda { seasonNo: number; startsAt: string; endsAt: string; now: string; plots: Array<{ id: string; districtId: string; cultivar: string; tech: string; ha: string; sku: string | null }>;
  windows: Array<{ plotId: string; districtId: string; passId: string; kind: string; start: string; end: string }>;
  passes: Array<{ id: string; plotId: string; passId: string; status: string; start: string | null; eta: string | null; resources: string[]; blockReason: string | null; waiting: boolean; costEur: string }>;
  renewals: Array<{ plotId: string; eta: string }>; notes: string[] }
export function AgendaPage() {
  const [district, setDistrict] = useState('all');
  const [view, setView] = useState('passes');
  const a = useApi<Agenda>('/agronomy/agenda');
  const [dlg, setDlg] = useState<null | { kind: 'treat' | 'policy'; plotId: string }>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (a.error && !a.data) return <ErrorState message={a.error.message} onRetry={a.reload} />;
  if (!a.data) return <LoadingState label="Carico l’agenda" />;
  const d = a.data; const districts = [...new Set(d.plots.map((p) => p.districtId))];
  const inD = (x: { districtId?: string; plotId?: string }) => district === 'all' || (x.districtId ?? d.plots.find((p) => p.id === x.plotId)?.districtId) === district;
  const plot = (id: string) => d.plots.find((p) => p.id === id);
  const now = Date.parse(d.now);
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Agenda dei passaggi agricoli</h1><p className="oe-meta">Annata {d.seasonNo} · {fmtUtc(d.startsAt)} → {fmtUtc(d.endsAt)}</p></div>
        <Link to="/uliveti/calendario/premium">Calendario avanzato</Link></div>
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      <FilterBar filters={[{ id: 'd', label: 'Distretto', value: district, options: [{ value: 'all', label: 'Tutti' }, ...districts.map((x) => ({ value: x, label: x }))] },
        { id: 'v', label: 'Vista', value: view, options: [{ value: 'passes', label: 'Passaggi autorizzati' }, { value: 'windows', label: 'Finestre' }] }]}
        onChange={(id, v) => (id === 'd' ? setDistrict(v) : setView(v))} onReset={() => { setDistrict('all'); setView('passes'); }} resultCount={view === 'passes' ? d.passes.filter(inD).length : d.windows.filter(inD).length} scopeLabel="righe" />
      {view === 'passes' ? (
        d.passes.length ? <DataTable caption="Passaggi" rows={d.passes.filter(inD)} rowId={(p) => p.id} columns={[
          { key: 'p', header: 'Passaggio', render: (p) => PASS[p.passId] ?? p.passId },
          { key: 't', header: 'Terreno', render: (p) => <Link to={`/uliveti/terreni/${p.plotId}`}>{plot(p.plotId)?.sku ?? 'Concessione starter'}</Link> },
          { key: 's', header: 'Stato', render: (p) => { const s = STATE[p.status] ?? { s: 'ready' as const, l: p.status }; return <StatusLabel state={s.s} label={p.waiting ? 'In attesa della finestra' : s.l} reason={p.blockReason ?? undefined} />; } },
          { key: 'a', header: 'Inizio', render: (p) => fmtUtc(p.start), sortValue: (p) => p.start ?? '' },
          { key: 'e', header: 'ETA', render: (p) => fmtUtc(p.eta) },
          { key: 'r', header: 'Risorse occupate', render: (p) => p.resources.map((r) => r.startsWith('ct:') ? 'Contoterzista' : 'Mezzo proprio').join(', ') || '—' },
        ]} /> : <EmptyState title="Nessun passaggio autorizzato" kind="no_data" message="Autorizza trattamenti, potatura o raccolta dalla cartella del terreno." />
      ) : (
        <DataTable caption="Finestre dell’annata" rows={d.windows.filter(inD)} rowId={(w) => `${w.plotId}-${w.passId}`} columns={[
          { key: 'p', header: 'Finestra', render: (w) => PASS[w.passId] ?? w.passId },
          { key: 't', header: 'Terreno', render: (w) => plot(w.plotId)?.cultivar ?? '' },
          { key: 'a', header: 'Apre', render: (w) => fmtUtc(w.start) }, { key: 'b', header: 'Chiude', render: (w) => fmtUtc(w.end) },
          { key: 's', header: 'Stato', render: (w) => Date.parse(w.end) <= now ? <StatusLabel state="completed" label="Chiusa" /> : Date.parse(w.start) <= now ? <StatusLabel state="running" label="Aperta" /> : <StatusLabel state="ready" label="Futura" /> },
        ]} />)}
      <Card title="Operatività rapida (irrigazione e trattamenti)">
        <div className="oe-stack">{d.plots.filter((p) => inD({ districtId: p.districtId })).map((p) => (
          <div key={p.id} className="oe-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong>{p.cultivar} {TECH_LABEL[p.tech] ?? p.tech}</strong><span className="oe-meta">{p.districtId} · {formatDecimal(p.ha)} ha</span>
            <Button ref={trigger} variant="secondary" onClick={() => setDlg({ kind: 'treat', plotId: p.id })}>Trattamento</Button>
            <Button variant="secondary" onClick={() => setDlg({ kind: 'policy', plotId: p.id })}>Irrigazione</Button>
          </div>))}</div>
      </Card>
      {dlg?.kind === 'treat' ? <TreatmentDialog open plot={{ id: dlg.plotId, districtId: plot(dlg.plotId)!.districtId, label: `${plot(dlg.plotId)!.cultivar} · ${formatDecimal(plot(dlg.plotId)!.ha)} ha` }} onClose={() => setDlg(null)} onDone={a.reload} returnFocusRef={trigger} /> : null}
      {dlg?.kind === 'policy' ? <IrrigationPolicyDialog open plotId={dlg.plotId} label={`${plot(dlg.plotId)!.cultivar} · ${formatDecimal(plot(dlg.plotId)!.ha)} ha`} onClose={() => setDlg(null)} onDone={a.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-095
export function PremiumCalendarPage() {
  const c = useApi<{ horizonDays: number; until: string; seasons: Array<{ seasonNo: number; startsAt: string; endsAt: string }>; entitlement: { status: string; reason: string | null; validUntil: string | null }; plannableSeasons: number[];
    items: Array<{ type: string; label: string; at: string | null; until: string | null; costEur: string }>; funds: { cashEur: string; reservedEur: string; availableEur: string; conflict: boolean }; rules: string[] }>('/agronomy/agenda/premium');
  const plots = useApi<{ plots: Array<{ id: string; districtId: string; cultivar: string; tech: string; ha: string }> }>('/land/plots');
  const [season, setSeason] = useState<number | null>(null); const [plotId, setPlotId] = useState('');
  const [dlg, setDlg] = useState<'treat' | 'prune' | null>(null); const trigger = useRef<HTMLButtonElement>(null);
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico il calendario" />;
  const d = c.data; const active = d.entitlement.status === 'active';
  const ps = plots.data?.plots ?? []; const sel = ps.find((p) => p.id === plotId) ?? null; const target = season ?? d.plannableSeasons[0] ?? null;
  const label = sel ? `${sel.cultivar} · ${formatDecimal(sel.ha)} ha` : '';
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Calendario avanzato</h1><p className="oe-meta">Orizzonte {d.horizonDays} giorni reali, fino al {fmtUtc(d.until)} · {d.seasons.length} annate</p></div><StatusLabel state={active ? 'ready' : 'locked'} label={active ? 'Premium attivo' : 'Piano Base'} /></div>
      {active ? (
        <Card title="Programma le annate successive">
          <p className="oe-meta">Trattamenti e potature con finestra entro l’orizzonte; stesso preventivo, conferma e riserve dell’annata corrente. Nessun vantaggio economico.</p>
          {d.plannableSeasons.length ? (<>
            <div className="oe-row">
              <label>Annata <select value={target ?? ''} onChange={(e) => setSeason(Number(e.target.value))}>{d.plannableSeasons.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
              <label>Appezzamento <select value={plotId} onChange={(e) => setPlotId(e.target.value)}><option value="">Scegli…</option>{ps.map((p) => <option key={p.id} value={p.id}>{p.cultivar} · {formatDecimal(p.ha)} ha · {p.districtId}</option>)}</select></label>
            </div>
            <div className="oe-row">
              <Button ref={trigger} {...(sel ? {} : { disabledReason: 'Scegli un appezzamento' })} onClick={() => setDlg('treat')}>Programma trattamenti</Button>
              <Button variant="secondary" {...(sel ? {} : { disabledReason: 'Scegli un appezzamento' })} onClick={() => setDlg('prune')}>Programma potatura</Button>
            </div></>) : <p className="oe-meta">Nessuna annata successiva inizia entro l’orizzonte.</p>}
        </Card>
      ) : <LockedAction label="Programmazione futura Premium" kind="unlock" reason={d.entitlement.reason ?? ''} />}
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Liquidità" value={{ status: 'available', value: <Money value={d.funds.cashEur} /> }} />
        <KPI label="Prenotata" value={{ status: 'available', value: <Money value={d.funds.reservedEur} /> }} />
        <KPI label="Disponibile" value={{ status: 'available', value: <Money value={d.funds.availableEur} /> }} period={d.funds.conflict ? 'Conflitto: prenotazioni oltre la liquidità' : 'Nessun conflitto di fondi'} />
      </section>
      <DataTable caption="Annate nell’orizzonte" rows={d.seasons} rowId={(s) => String(s.seasonNo)} columns={[{ key: 'n', header: 'Annata', render: (s) => s.seasonNo }, { key: 'a', header: 'Inizio', render: (s) => fmtUtc(s.startsAt) }, { key: 'b', header: 'Fine', render: (s) => fmtUtc(s.endsAt) }]} />
      {d.items.length ? <DataTable caption="Lavori e consegne nell’orizzonte" rows={d.items} rowId={(x) => `${x.type}-${x.label}-${x.at}`} columns={[
        { key: 't', header: 'Tipo', render: (x) => (x.type === 'pass' ? 'Lavorazione' : 'Consegna') }, { key: 'l', header: 'Voce', render: (x) => PASS[x.label] ?? x.label },
        { key: 'a', header: 'Quando', render: (x) => fmtUtc(x.at) }, { key: 'c', header: 'Importo', align: 'right', render: (x) => <Money value={x.costEur} /> }]} />
        : <EmptyState title="Nessun lavoro nell’orizzonte" kind="no_data" message="Le autorizzazioni compaiono qui." />}
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
      {sel && target && dlg === 'treat' ? <TreatmentDialog open seasonNo={target} plot={{ id: sel.id, districtId: sel.districtId, label }} onClose={() => setDlg(null)} onDone={c.reload} returnFocusRef={trigger} /> : null}
      {sel && target && dlg === 'prune' ? <PruningDialog open seasonNo={target} plot={{ id: sel.id, districtId: sel.districtId, label, tech: sel.tech }} onClose={() => setDlg(null)} onDone={c.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-055
interface History { cultivar: string; tech: string; ha: string; calibreGroups: Record<string, string>; seasons: Array<{ seasonNo: number; closed: boolean; cropKg: string | null; harvestedKg: string; lostKg: string; irrigationMm: string; rainMm: string; waterCostEur: string;
  harvest: { kg: string; tableLarge: string; tableMedium: string; tableSmall: string; oil: string; reject: string; weightG: string | null; qTable: string | null; qOil: string | null; costEur: string } | null; health: number[] | null; fertility: number[] | null; summerCoverage: number | null }> }
export function HistoryPage() {
  const { path } = useRouter();
  const plotId = path.split('/').filter(Boolean)[2] ?? '';
  const h = useApi<History>(plotId ? `/agronomy/plots/${encodeURIComponent(plotId)}/history` : null);
  if (h.error && !h.data) return h.error.status === 404 ? <EmptyState title="Terreno non disponibile" kind="no_data" cta={{ label: 'Torna agli uliveti', href: '/uliveti' }} /> : <ErrorState message={h.error.message} onRetry={h.reload} />;
  if (!h.data) return <LoadingState label="Carico lo storico" />;
  const d = h.data; const r = (x: string | null | undefined) => (x === null || x === undefined ? '—' : formatDecimal(Number(x).toFixed(0)));
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Storico agronomico e calibri</h1><p className="oe-meta">{d.cultivar} {TECH_LABEL[d.tech] ?? d.tech} · {formatDecimal(d.ha)} ha · gruppi: grande {d.calibreGroups.large}, medio {d.calibreGroups.medium}, piccolo {d.calibreGroups.small}</p></div></div>
      {d.seasons.length ? <DataTable caption="Annate" rows={d.seasons} rowId={(s) => String(s.seasonNo)} columns={[
        { key: 'n', header: 'Annata', render: (s) => <>{s.seasonNo}{s.closed ? '' : <span className="oe-meta"> (in corso)</span>}</> },
        { key: 'c', header: 'Produzione kg', align: 'right', render: (s) => r(s.cropKg) }, { key: 'h', header: 'Raccolto kg', align: 'right', render: (s) => r(s.harvestedKg) }, { key: 'l', header: 'Perso kg', align: 'right', render: (s) => r(s.lostKg) },
        { key: 'g', header: 'Grande / medio / piccolo kg', align: 'right', render: (s) => s.harvest ? `${r(s.harvest.tableLarge)} / ${r(s.harvest.tableMedium)} / ${r(s.harvest.tableSmall)}` : '—' },
        { key: 'o', header: 'Olio / scarto kg', align: 'right', render: (s) => s.harvest ? `${r(s.harvest.oil)} / ${r(s.harvest.reject)}` : '—' },
        { key: 'w', header: 'Peso medio g', align: 'right', render: (s) => s.harvest?.weightG ? formatDecimal(Number(s.harvest.weightG).toFixed(2)) : '—' },
        { key: 'q', header: 'Q mensa / olio', align: 'right', render: (s) => s.harvest ? `${s.harvest.qTable ? Number(s.harvest.qTable).toFixed(0) : '—'} / ${s.harvest.qOil ? Number(s.harvest.qOil).toFixed(0) : '—'}` : '—' },
        { key: 'a', header: 'Irrigazione / pioggia mm', align: 'right', render: (s) => `${r(s.irrigationMm)} / ${r(s.rainMm)}` },
        { key: 's', header: 'Salute fine annata', align: 'right', render: (s) => (s.health ? pct(String(s.health[1]), 0) : '—') },
      ]} /> : <EmptyState title="Nessuna annata registrata" kind="no_data" message="Lo storico si compone dal bilancio idrico e dalle raccolte; senza serie climatica (P0-01) non ci sono annate calcolate." />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-056
export function RenewalDialog({ open, plotId, label, onClose, onDone, returnFocusRef }: { open: boolean; plotId: string; label: string; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const { refresh } = useSession();
  const q = useApi<{ quote: { costEur: string; durationRealH: number; ageNow: number; ageAfter: number; recommendedAge: number | null; noticeFromAge: number | null; readyAtIfStartedNow: string; blocked: { reason: string } | null; keeps: string[]; notes: string[] } }>(open ? `/agronomy/plots/${encodeURIComponent(plotId)}/renewal/quote` : null);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [fin, setFin] = useState<Financing | null>(null);
  const keyRef = useRef<string | null>(null);
  const d = q.data?.quote;
  async function go() {
    if (!d) return; keyRef.current ??= `renewal-${crypto.randomUUID()}`; setBusy(true);
    try { await post(`/agronomy/plots/${encodeURIComponent(plotId)}/renewal`, { expectedCostEur: d.costEur, ...(fin ? { financing: fin } : {}) }, { 'Idempotency-Key': keyRef.current }); await refresh(); setMsg(`Rinnovo avviato: fine ${fmtUtc(d.readyAtIfStartedNow)}.`); onDone(); }
    catch (e) { setMsg(e instanceof ApiError ? e.message : 'Rinnovo non riuscito'); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog open={open} title="Rinnovo dell’uliveto" object={label} confirmLabel="Avvia rinnovo" submitting={busy} cancelLabel="Chiudi" onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={!d ? 'Caricamento' : d.blocked && !(fin && /liquidit/i.test(d.blocked.reason)) ? d.blocked.reason : undefined}
      summary={<div className="oe-stack">
        {q.error && !d ? <ErrorState message={q.error.message} onRetry={q.reload} /> : null}
        {d ? <>
          <QuoteSummary state={d.blocked ? 'unavailable' : 'ready'} reason={d.blocked?.reason} lines={[{ label: 'Costo (ettari × costo per ettaro × fattore cultivar)', amount: d.costEur }, { label: 'Durata (ore reali)', quantity: String(d.durationRealH), unit: 'h' }]}
            warnings={[`Età attuale ${d.ageNow} anni → ${d.ageAfter} dopo il rinnovo${d.recommendedAge ? `; soglia indicativa ${d.recommendedAge} anni (avviso da ${d.noticeFromAge})` : ''}.`, ...d.notes]} />
          <p className="oe-meta">Restano invariati: {d.keeps.join(', ')}.</p>
          <FinancingField target={{ kind: 'renewal', plotId }} onChange={setFin} />
          <p className="oe-meta">Finanziabile solo su terreno acquistato (finanziamento strumentale, garanzia il nuovo impianto); la concessione starter non è finanziabile.</p>
        </> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-057
/**
 * Conferimento del raccolto (M12-B01): la porta `POST /agronomy/harvest/deliveries` esisteva già lato server
 * (destinazione `own_facility` registrata dall'industria M04), ma il dialogo era rimasto il segnaposto M03. Ora il
 * giocatore sceglie i lotti (raggruppati per categoria, cultivar e annata, con selezione massiva e singola) e li
 * conferisce alla propria sede compatibile; ogni lotto è inviato separatamente per conservare l'esito individuale
 * (capienza o politica d'ingresso) e la tracciabilità. La vendita del fresco avviene dal Mercato.
 */
type FreshLot = { id: string; groupKey?: string; deliverable?: boolean; maturity?: { table?: string; oil?: string } | null; tech?: string | null; category: string; cultivar: string; seasonNo: number; districtId: string; kg: string; bookValueEur: string; qualityAtHarvest: string; qualityNow: string; method: string | null };
const CAT: Record<string, string> = { table_large: 'Mensa grande', table_medium: 'Mensa media', table_small: 'Mensa piccola', oil: 'Olio' };
export function DeliveryDialog({ open, onClose, returnFocusRef }: { open: boolean; onClose: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const f = useApi<{ lots: FreshLot[]; groups?: Array<{key:string;count:number;quantity:string;available:string;bookValueEur:string;minQ:number|null;maxQ:number|null}>; totals: { kg: string; bookValueEur: string };
    destinations: Array<{ key: string; label: string; module: string; byDistrict: Record<string, { status: string; reason: string | null }> }>; notes: string[] }>(open ? '/agronomy/harvest/fresh' : null);
  const d = f.data;
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [kg,setKg]=useState('');const [maxKg,setMaxKg]=useState<number|null>(null);const [failure,setFailure]=useState<string|null>(null);const key=useRef(`fresh-group-${crypto.randomUUID()}`);
  const [busy, setBusy] = useState(false); const [log, setLog] = useState<Array<{ id: string; ok: boolean; msg: string }>>([]);
  const own = d?.destinations.find((x) => x.key === 'own_facility');
  const okDistrict = (dist: string) => own?.byDistrict[dist]?.status === 'available';
  const deliverable = (d?.lots ?? []).filter((l) => okDistrict(l.districtId) && l.deliverable !== false);
  const chosen = sel ?? new Set(deliverable.map((l) => l.id));
  const chosenLots = deliverable.filter((l) => chosen.has(l.id));
  const groups = Object.values((d?.lots ?? []).reduce<Record<string, { key: string; label: string; lots: FreshLot[] }>>((acc, l) => {
    const k = l.groupKey ?? l.id; (acc[k] ??= { key: k, label: `${CAT[l.category] ?? l.category} · ${l.cultivar} · annata ${l.seasonNo} · ${l.districtId} · ${l.tech ?? "tecnologia n.d."} · ${l.maturity?.table ?? "—"}/${l.maturity?.oil ?? "—"}`, lots: [] }).lots.push(l); return acc; }, {}));
  const toggle = (ids: string[], on: boolean) => { const s = new Set(chosen); ids.forEach((i) => (on ? s.add(i) : s.delete(i))); setSel(s);setMaxKg(null);setKg('');key.current=`fresh-group-${crypto.randomUUID()}`; };
  async function preview() {setBusy(true);setFailure(null);setMaxKg(null);try{const p=await post<{kg:number}>('/agronomy/harvest/deliveries/group/preview',{lotIds:chosenLots.map(l=>l.id)});setMaxKg(p.kg);setKg(String(p.kg));key.current=`fresh-group-${crypto.randomUUID()}`;}catch(e){setFailure(e instanceof ApiError?e.message:'MAX non disponibile');}finally{setBusy(false);}}
  async function deliver() {
    if(busy||maxKg===null||!Number.isInteger(Number(kg))||Number(kg)<=0||Number(kg)>maxKg)return;
    setBusy(true);setFailure(null);
    try{const r=await post<{kg:number;transfers:Array<{fromLotId:string;kg:string}>}>('/agronomy/harvest/deliveries/group',{lotIds:chosenLots.map(l=>l.id),kg:Number(kg)},{'Idempotency-Key':key.current});setLog(r.transfers.map(x=>({id:x.fromLotId,ok:true,msg:`${x.kg} kg`})));setSel(null);setMaxKg(null);setKg('');key.current=`fresh-group-${crypto.randomUUID()}`;f.reload();}catch(e){setFailure(e instanceof ApiError?e.message:'Conferimento non riuscito');}finally{setBusy(false);}
  }
  const okN = log.filter((x) => x.ok).length;
  return (
    <ConfirmDialog open={open} title="Conferimento del raccolto" confirmLabel={`Conferisci ${kg||0} kg alla sede`} cancelLabel="Chiudi" onConfirm={() => void deliver()} onCancel={() => { setLog([]); setSel(null);setMaxKg(null);setKg('');setFailure(null); onClose(); }} returnFocusRef={returnFocusRef} submitting={busy}
      confirmDisabledReason={!deliverable.length ? (own ? Object.values(own.byDistrict)[0]?.reason ?? 'Nessuna sede compatibile nel distretto' : 'Destinazione non disponibile') : !chosenLots.length ? 'Seleziona almeno un lotto' : maxKg===null ? 'Calcola MAX compatibile' : !Number.isInteger(Number(kg))||Number(kg)<=0||Number(kg)>maxKg ? 'Quantità intera entro MAX' : undefined}
      summary={<div className="oe-stack">
        {f.error && !d ? <ErrorState message={f.error.message} onRetry={f.reload} /> : null}
        {d ? <>
          <section className="oe-grid oe-grid--kpi"><KPI label="Olive in campo" value={{ status: 'available', value: <Quantity value={d.totals.kg} unit="kg" /> }} /><KPI label="Costo storico" value={{ status: 'available', value: <Money value={d.totals.bookValueEur} /> }} />
            <KPI label="Selezionate" value={{ status: 'available', value: <Quantity value={chosenLots.reduce((s, l) => s + Number(l.kg), 0).toFixed(0)} unit="kg" /> }} /></section>
          <div className="oe-row"><Button variant="secondary" onClick={()=>void preview()} disabledReason={busy||!chosenLots.length?'Seleziona il raccolto e attendi':undefined}>MAX compatibile</Button><label className="oe-field">Quantità da conferire (kg)<input type="number" min={1} step={1} value={kg} disabled={busy||maxKg===null} onChange={e=>{setKg(e.target.value);key.current=`fresh-group-${crypto.randomUUID()}`;}}/></label></div>
          {maxKg!==null?<p className="oe-meta">MAX verificato: {maxKg} kg. Il resto rimane in campo. Capienza ricontrollata alla conferma.</p>:null}
          {failure?<Banner tone="warning">{failure}</Banner>:null}
          {groups.length ? groups.map((g) => {
            const ids = g.lots.filter((l) => okDistrict(l.districtId) && l.deliverable !== false).map((l) => l.id); const all = ids.length > 0 && ids.every((i) => chosen.has(i));
            const aggregate=d.groups?.find(x=>x.key===g.key);
            return <details key={g.key} className="oe-card"><summary><label><input type="checkbox" checked={all} disabled={busy||!ids.length} onChange={(e) => toggle(ids, e.target.checked)} /> {g.label}: {g.lots.length} lotti, <Quantity value={aggregate?.quantity ?? g.lots.reduce((s, l) => s + Number(l.kg), 0).toFixed(0)} unit="kg" />{aggregate ? <> · conferibili <Quantity value={aggregate.available} unit="kg" /> · <Money value={aggregate.bookValueEur} /> · Q {aggregate.minQ?.toFixed(1) ?? "—"}–{aggregate.maxQ?.toFixed(1) ?? "—"}</> : null}</label></summary>
              <DataTable caption={`Lotti ${g.label}`} rows={g.lots} rowId={(l) => l.id} columns={[
                { key: 's', header: '', render: (l) => <input type="checkbox" aria-label={`Seleziona il lotto ${l.id.slice(0, 8)}`} checked={chosen.has(l.id)} disabled={busy||!okDistrict(l.districtId)||l.deliverable===false} onChange={(e) => toggle([l.id], e.target.checked)} /> },
                { key: 'k', header: 'kg', align: 'right', render: (l) => <Quantity value={l.kg} unit="kg" /> },
                { key: 'q', header: 'Q alla raccolta → ora', align: 'right', render: (l) => `${formatDecimal(Number(l.qualityAtHarvest).toFixed(1))} → ${formatDecimal(Number(l.qualityNow).toFixed(1))}` },
                { key: 'b', header: 'Costo storico', align: 'right', render: (l) => <Money value={l.bookValueEur} /> }]} /></details>;
          }) : <EmptyState title="Nessun raccolto in attesa" kind="no_data" message="Le olive raccolte compaiono qui fino al conferimento o alla vendita." />}
          {d.destinations.map((x) => { const st = Object.entries(x.byDistrict); const av = st.some(([, v]) => v.status === 'available');
            return av ? <p key={x.key} className="oe-meta">{x.label}: disponibile{st.filter(([, v]) => v.status !== 'available').map(([k, v]) => ` · ${k}: ${v.reason}`).join('')}</p>
              : <LockedAction key={x.key} label={x.label} kind={x.key === 'own_facility' ? 'resource' : 'not_implemented'} reason={st[0]?.[1].reason ?? 'Destinazione non attiva'} />; })}
          <p className="oe-meta">Vendita del fresco: dal Mercato (nell’alpha, mercato NPC sperimentale con ritiro presso il venditore).</p>
          {log.length ? <Banner tone={okN === log.length ? 'success' : 'warning'} role="status">{okN} di {log.length} lotti conferiti.{log.filter((x) => !x.ok).slice(0, 3).map((x) => ` ${x.msg}.`).join('')}</Banner> : null}
          {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
        </> : <LoadingState label="Carico il raccolto" />}
      </div>} />
  );
}
