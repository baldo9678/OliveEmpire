import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { flowHref } from '../../../routes/operational-flow';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';
import { SiteTabs } from './IndustryPages';
import { SaturationPanel } from './IndustryLifecycle';

/**
 * M04-S04/S05/S06 — Costruzione senza SAL (OE-060, 3.5.22.4), ricezione e coda (OE-061), esito crivellatura (OE-062), campagne
 * (OE-063), secondarie (OE-064), Californiana/ST (OE-065), analisi olio (OE-066), travaso (OE-067). Dati e motivi dal server.
 */
const fmt = (n: number, d = 1) => formatDecimal(n.toFixed(d));
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const newKey = (p: string) => `${p}-${crypto.randomUUID()}`;
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const seg = (path: string, i: number) => path.split('/').filter(Boolean)[i] ?? '';
const CAL: Record<string, string> = { large: 'grande', medium: 'medio', small: 'piccolo' };
const CAT: Record<string, string> = { table_large: 'mensa grandi', table_medium: 'mensa medie', table_small: 'mensa piccole', oil: 'da olio' };
const cat = (c: string | null) => (c ? CAT[c] ?? c : '');
const MET: Record<string, string> = { DO: 'Dolcificazione', SV: 'Sivigliana', GR: 'Greca', CA: 'Californiana', SS: 'Sale secco' };

function useAction() {
  const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(newKey('act'));
  async function run(url: string, body: unknown, ok: string, done?: () => void) { setBusy(true); try { await post(url, body, { 'Idempotency-Key': k.current }); await refresh(); setMsg(ok); done?.(); } catch (e) { setMsg(msgOf(e, 'Operazione non riuscita')); } finally { setBusy(false); } }
  return { busy, msg, run };
}

// ------------------------------------------------------------------------------------------------ OE-060
interface CPreview { totalEur: string; landEur: string; durationH: number; reservedAtStartEur: string; blocked: string | null; financing: { blocked: string }; rules: string[] }
export function ConstructionDialog({ districtId, onClose, onDone, returnFocusRef }: { districtId: string; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [lv, setLv] = useState({ production: 1, warehouse: 1, office: 1 }); const [pv, setPv] = useState<CPreview | null>(null); const [err, setErr] = useState<string | null>(null); const a = useAction();
  async function preview() { setErr(null); try { setPv(await post<CPreview>('/industry/construction/preview', lv)); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  return (
    <ConfirmDialog open title="Costruzione nuova sede" object={districtId || 'distretto da indicare'} confirmLabel="Avvia cantiere" cancelLabel="Chiudi" submitting={a.busy} onCancel={onClose} returnFocusRef={returnFocusRef}
      onConfirm={() => void a.run('/industry/construction', { districtId, levels: lv, expectedTotalEur: pv?.totalEur }, 'Cantiere avviato: l’intero costo è prenotato e sarà pagato al completamento.', onDone)}
      confirmDisabledReason={!districtId ? 'Indica il distretto' : !pv ? 'Calcola prima il preventivo' : pv.blocked ?? undefined}
      summary={<div className="oe-stack">
        {(['production', 'warehouse', 'office'] as const).map((k) => <label key={k} className="oe-field">{k === 'production' ? 'Produzione' : k === 'warehouse' ? 'Magazzino' : 'Ufficio'} (livello)
          <input type="number" min={1} max={10} value={lv[k]} onChange={(e) => { setLv({ ...lv, [k]: Number(e.target.value) }); setPv(null); }} /></label>)}
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola preventivo</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv?.blocked ? <Banner tone="warning">{pv.blocked}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[{ label: 'Costo complessivo', amount: pv.totalEur }, { label: 'di cui terreno', amount: pv.landEur }, { label: 'Liquidità prenotata all’avvio', amount: pv.reservedAtStartEur }, { label: 'Durata', quantity: String(pv.durationH), unit: 'h reali' }]} warnings={[...pv.rules, pv.financing.blocked]} /> : null}
        {a.msg ? <Banner tone="info">{a.msg}</Banner> : null}
      </div>} />
  );
}
export function ConstructionsCard() {
  const c = useApi<{ constructions: Array<{ siteId: string; districtId: string; levels: Record<string, number>; totalEur: string; reservedEur: string; status: string; progressPct: number; remainingH: number; readyAt: string | null; suspendedReason: string | null; legacySal: boolean }> }>('/industry/construction');
  const a = useAction();
  if (!c.data?.constructions.length) return null;
  return (
    <Card title="Cantieri">
      <DataTable caption="Cantieri" rows={c.data.constructions} rowId={(x) => x.siteId} columns={[
        { key: 'd', header: 'Sede', render: (x) => `${x.districtId} · P${x.levels.production}/M${x.levels.warehouse}/U${x.levels.office}` },
        { key: 't', header: 'Costo complessivo', align: 'right', render: (x) => <Money value={x.totalEur} /> },
        { key: 'r', header: 'Liquidità prenotata', align: 'right', render: (x) => <Money value={x.reservedEur} /> },
        { key: 'p', header: 'Avanzamento (tempo)', render: (x) => (x.status === 'completed' ? '100%' : `${fmt(x.progressPct, 0)}% · ${fmt(x.remainingH, 1)} h residue`) },
        { key: 's', header: 'Stato', render: (x) => x.status === 'suspended' ? <StatusLabel state="locked" label="In attesa del saldo" reason={x.suspendedReason ?? undefined} /> : x.status === 'completed' ? <StatusLabel state="completed" label="Completato" /> : <StatusLabel state="running" label={`Fine ${utc(x.readyAt)}`} /> },
        { key: 'a', header: 'Azione', render: (x) => x.status === 'suspended' ? <Button variant="secondary" onClick={() => void a.run(`/industry/sites/${x.siteId}/construction/resume`, {}, 'Cantiere ripreso', c.reload)}>Riprendi</Button> : '—' },
      ]} />
      <p className="oe-meta">L’avanzamento è solo temporale e non genera pagamenti: il costo si paga per intero al completamento.</p>
      {a.msg ? <Banner tone="info">{a.msg}</Banner> : null}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ OE-061 / OE-062
interface OperationalGroup { key: string; lotIds: string[]; count: number; quantity: string; available: string; bookValueEur: string; minQ: number | null; maxQ: number | null }
interface Queue { activeGroups?: OperationalGroup[]; siteId: string; districtId: string; intakePolicy: string; oilFilter: boolean; families: Array<{ family: string; machines: number; ratePerRealH: number; backlogKg: number; backlogRealH: number | null }>;
  jobs: Array<{ id: string; kind: string; family: string; kg: number; status: string; queuedAt: string; startAt: string | null; endAt: string | null; costEur: string; blockedReason: string | null; cultivar: string | null; category: string | null; outputs: Array<{ lotId: string; qty: number }> | null }>; notes: string[] }
export function ReceptionPage() {
  const { path } = useRouter(); const siteId = seg(path, 1);
  const q = useApi<Queue>(siteId ? `/industry/sites/${siteId}/queue` : null); const a = useAction();
  if (q.error && !q.data) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  if (!q.data) return <LoadingState label="Carico la coda" />;
  const d = q.data;
  const jobMap = new Map(d.jobs.map(j => [j.id,j]));
  const active = d.activeGroups ?? d.jobs.filter(j=>j.status!=='completed').map(j=>({key:j.id,lotIds:[j.id],count:1,quantity:String(j.kg),available:'0',bookValueEur:j.costEur,minQ:null,maxQ:null}));
  const history = d.jobs.filter(j=>j.status==='completed');
  const jobTable = (rows: Queue['jobs']) => <DataTable caption="Lavori" rows={rows} rowId={(j) => j.id} columns={[
        { key: 'f', header: 'Linea', render: (j) => (j.family === 'CR' ? 'Crivellatura' : 'Molitura') },
        { key: 'l', header: 'Lotto', render: (j) => `${j.cultivar ?? ''} · ${cat(j.category)}` },
        { key: 'k', header: 'kg', align: 'right', render: (j) => fmt(j.kg, 0) },
        { key: 's', header: 'Stato', render: (j) => j.blockedReason ? <StatusLabel state="locked" label="Fermo" reason={j.blockedReason} /> : <StatusLabel state={j.status === 'completed' ? 'completed' : j.status === 'running' ? 'running' : 'ready'} label={j.status === 'completed' ? 'Completato' : j.status === 'running' ? `Fine ${utc(j.endAt)}` : 'In coda'} /> },
        { key: 'c', header: 'Costo', align: 'right', render: (j) => <Money value={j.costEur} /> },
        { key: 'e', header: 'Esito', render: (j) => (j.status === 'completed' ? <Link to={`/stabilimenti/${d.siteId}/ricezione/${j.id}/esito`}>Esito</Link> : '—') },
      ]} />;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Coda automatica olive fresche</h1><p className="oe-meta">{d.districtId} · politica d’ingresso: {d.intakePolicy === 'both' ? 'mensa e olio' : d.intakePolicy === 'table' ? 'solo mensa' : 'solo olio'}{d.oilFilter ? ' · filtro integrato' : ''}</p></div>
        </div>
      <SiteTabs siteId={d.siteId} active="ricezione" />
      <SaturationPanel siteId={d.siteId} />
      <section className="oe-grid oe-grid--kpi">{d.families.map((f) => <KPI key={f.family} label={f.family === 'CR' ? 'Crivellatura' : 'Molitura'} value={f.machines ? { status: 'available', value: `${fmt(f.ratePerRealH, 0)} kg/h reale` } : { status: 'unavailable', reason: 'nessuna macchina installata' }}
        period={`${fmt(f.backlogKg, 0)} kg in coda${f.backlogRealH !== null ? ` · ${fmt(f.backlogRealH, 2)} h` : ''}`} />)}</section>
      <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {(['both', 'table', 'oil'] as const).map((p) => <Button key={p} variant={d.intakePolicy === p ? 'primary' : 'secondary'} onClick={() => void a.run(`/industry/sites/${d.siteId}/intake-policy`, { policy: p }, 'Politica aggiornata', q.reload)}>{p === 'both' ? 'Mensa e olio' : p === 'table' ? 'Solo mensa' : 'Solo olio'}</Button>)}
        <Button variant="secondary" onClick={() => void a.run(`/industry/sites/${d.siteId}/intake-policy`, { policy: d.intakePolicy, oilFilter: !d.oilFilter }, 'Filtro aggiornato', q.reload)}>{d.oilFilter ? 'Disattiva filtro' : 'Attiva filtro integrato'}</Button>
        <Button variant="secondary" onClick={() => void a.run(`/industry/sites/${d.siteId}/queue/resume`, {}, 'Coda riavviata', q.reload)}>Riprova lavori fermi</Button>
      </div>
      {a.msg ? <Banner tone="info">{a.msg}</Banner> : null}
      {active.length ? active.map(g=>{const rows=g.lotIds.flatMap(id=>{const j=jobMap.get(id);return j?[j]:[]});const j=rows[0];return j?<details className="oe-card" key={g.key}><summary>{j.family} · {j.cultivar ?? '—'} · {cat(j.category)} · {j.status} · {g.count} lavori · {fmt(Number(g.quantity),0)} kg{j.blockedReason ? ` · ${j.blockedReason}` : ''}</summary>{jobTable(rows)}</details>:null}) : <EmptyState title="Coda attiva vuota" kind="no_data" message="I conferimenti alimentano automaticamente le code." />}
      {history.length ? <details className="oe-card"><summary>Ultimi lavori completati ({history.length})</summary>{jobTable(history)}</details>:null}
      <p className="oe-meta">Gruppi di consultazione: lavori, riserve e genealogie restano distinti.</p>
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
    </div>
  );
}
export function SortingResultPage() {
  const { path } = useRouter(); const siteId = seg(path, 1); const jobId = seg(path, 3);
  const q = useApi<Queue>(siteId ? `/industry/sites/${siteId}/queue` : null);
  if (q.error && !q.data) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  if (!q.data) return <LoadingState label="Carico l’esito" />;
  const j = q.data.jobs.find((x) => x.id === jobId);
  if (!j) return <EmptyState title="Lavoro non trovato" kind="no_data" cta={{ label: 'Torna alla coda', href: `/stabilimenti/${siteId}/ricezione` }} />;
  const out = j.outputs ?? []; const outQty = out.reduce((s, o) => s + o.qty, 0);
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Esito {j.family === 'CR' ? 'crivellatura e smistamento' : 'molitura'}</h1><p className="oe-meta">{j.cultivar} · {cat(j.category)} · {fmt(j.kg, 0)} kg · {utc(j.startAt)} → {utc(j.endAt)}</p></div><Link to={`/stabilimenti/${siteId}/ricezione`}>Torna alla coda</Link></div>
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Ingresso" value={{ status: 'available', value: `${fmt(j.kg, 0)} kg` }} />
        <KPI label={j.family === 'CR' ? 'Nelle vasche' : 'Olio'} value={{ status: 'available', value: `${fmt(outQty, 1)} ${j.family === 'CR' ? 'kg' : 'L'}` }} period={j.family === 'FR' ? `residuo ${fmt(j.kg - outQty * 0.916, 0)} kg` : 'calibro assegnato alla raccolta'} />
        <KPI label="Costo di processo" value={{ status: 'available', value: <Money value={j.costEur} /> }} />
      </section>
      <DataTable caption="Lotti prodotti (genealogia verso il lotto in coda)" rows={out} rowId={(o) => o.lotId} columns={[{ key: 'l', header: 'Lotto', render: (o) => (j.family === 'FR' ? <Link to={`/stabilimenti/${siteId}/cisterne/lotti/${o.lotId}/analisi`}>{o.lotId.slice(0, 8)}</Link> : o.lotId.slice(0, 8)) }, { key: 'next', header: 'Prosegui', render: o => <Link to={flowHref('/magazzino',siteId,o.lotId)}>Apri lotto</Link> }, { key: 'q', header: 'Quantità', align: 'right', render: (o) => fmt(o.qty, 1) }]} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-019 matrice, OE-063, OE-064, OE-065
interface Matrix { siteId: string; seasonNo: number; tanks: Array<{ locationId: string; ord: number; cultivar: string | null; calibre: string | null; maturity: string | null; status: string; state: string; capacityKg: number; kg: number; availableKg?: number; compatibleMethods?: string[]; pendingKg: number; groups?: OperationalGroup[];
  lots: Array<{ id: string; product: string; category: string; kg: number; q: number; method: string | null; wip: boolean }> }>; methods: Array<{ method: string; duration_real_h: number; yield: number; process_eur_kg: number }>; recipePaths: Record<string, Record<string, string[]>> }
export function SiloMatrix({ siteId }: { siteId: string }) {
  const m = useApi<Matrix>(`/industry/sites/${siteId}/silos`);
  const [camp, setCamp] = useState<null | { cultivar: string; calibre: string }>(null); const [sec, setSec] = useState<null | { lotId: string; method: string }>(null); const [ca, setCa] = useState<null | string>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (m.error && !m.data) return <ErrorState message={m.error.message} onRetry={m.reload} />;
  if (!m.data) return <LoadingState label="Carico le vasche" />;
  const d = m.data;
  const groups = [...new Set(d.tanks.filter((t) => t.status === 'filling' && t.cultivar && (t.compatibleMethods === undefined || t.compatibleMethods.length > 0)).map((t) => `${t.cultivar}|${t.calibre}`))];
  const treated = d.tanks.flatMap(t => { const byId=new Map(t.lots.map(l=>[l.id,l])); return (t.groups ?? t.lots.map(l=>({key:l.id,lotIds:[l.id],count:1,quantity:String(l.kg),available:'0',bookValueEur:'0',minQ:l.q,maxQ:l.q}))).flatMap(g=>{ const rows=g.lotIds.flatMap(id=>{const l=byId.get(id);return l?.product==='TABLE_OLIVES'?[l]:[]});return rows.length?[{g,rows,ord:t.ord}]:[]}); });
  return (
    <div className="oe-stack">
      <DataTable caption={`Vasche (annata ${d.seasonNo})`} rows={d.tanks} rowId={(t) => t.locationId} columns={[
        { key: 'n', header: 'Vasca', render: (t) => `#${t.ord}` },
        { key: 'c', header: 'Cultivar · calibro', render: (t) => (t.cultivar ? `${t.cultivar} · ${CAL[t.calibre ?? ''] ?? '—'}` : '—') },
        { key: 'k', header: 'kg / capacità', align: 'right', render: (t) => `${fmt(t.kg, 0)} / ${fmt(t.capacityKg, 0)}${t.pendingKg ? ` (+${fmt(t.pendingKg, 0)} in arrivo)` : ''}` },
        { key: 'free', header: 'kg non impegnati', align: 'right', render: (t) => t.availableKg === undefined ? '—' : fmt(t.availableKg, 1) },
        { key: 'mat', header: 'Maturazione', render: (t) => ({green: 'Verdi', turning: 'Invaiate', black: 'Nere'} as Record<string,string>)[t.maturity ?? ''] ?? '—' },
        { key: 'compat', header: 'Metodi pronti', render: (t) => t.compatibleMethods?.map(m => MET[m] ?? m).join(', ') || '—' },
        { key: 's', header: 'Stato', render: (t) => <StatusLabel state={t.status === 'empty' ? 'ready' : t.status === 'maturing' ? 'running' : t.status === 'mature' ? 'completed' : 'ready'} label={t.state} /> },
        { key: 'm', header: 'Prodotto', render: (t) => [...new Set(t.lots.filter((l) => l.product === 'TABLE_OLIVES').map((l) => `${MET[l.method!] ?? l.method} ${l.category.includes(':') ? l.category.split(':')[1] : 'intere'}${l.wip ? ' (WIP)' : ''}`))].join(', ') || '—' },
      ]} />
      {d.tanks.flatMap(t=>{const byId=new Map(t.lots.map(l=>[l.id,l]));return (t.groups??[]).flatMap(g=>{const rows=g.lotIds.flatMap(id=>{const l=byId.get(id);return l?.product==='FRESH_OLIVES'?[l]:[]});return rows.length?[<details className="oe-card" key={g.key}><summary>Vasca #{t.ord} · Fresche · {g.count} lotti · {fmt(Number(g.quantity),1)} kg · <Money value={g.bookValueEur} /> · Q {g.minQ?.toFixed(1)??'—'}–{g.maxQ?.toFixed(1)??'—'}</summary><DataTable caption="Fresche — dettaglio tracciabile" rows={rows} rowId={l=>l.id} columns={[{key:'id',header:'Lotto',render:l=>l.id.slice(0,8)},{key:'kg',header:'kg',align:'right',render:l=>fmt(l.kg,1)},{key:'q',header:'Q',align:'right',render:l=>fmt(l.q,1)}]} /></details>]:[]})})}
      <Card title="Avvio cumulativo della maturazione">
        {groups.length ? <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>{groups.map((g) => { const [c, cal] = g.split('|'); return <Button key={g} ref={trigger} variant="secondary" onClick={() => setCamp({ cultivar: c!, calibre: cal! })}>{c} · {CAL[cal!]}</Button>; })}</div>
          : <p className="oe-meta">Nessuna vasca in attesa di campagna.</p>}
      </Card>
      {treated.length ? treated.map(({g,rows,ord})=><details className="oe-card" key={g.key}><summary>Vasca #{ord} · {MET[rows[0]?.method ?? ''] ?? rows[0]?.method} · {g.count} lotti · {fmt(Number(g.quantity),1)} kg · {fmt(Number(g.available),1)} kg liberi · <Money value={g.bookValueEur} /> · Q {g.minQ===null?'—':fmt(g.minQ,1)}–{g.maxQ===null?'—':fmt(g.maxQ,1)}</summary><DataTable caption="Olive trattate — dettaglio tracciabile" rows={rows} rowId={(l) => l.id} columns={[
        { key: 'p', header: 'Prodotto', render: (l) => `${MET[l.method ?? ''] ?? l.method} · ${l.category.includes(':') ? l.category.split(':')[1] : 'intere'}${l.wip ? ' · WIP non commerciabile' : ''}` },
        { key: 'k', header: 'kg', align: 'right', render: (l) => fmt(l.kg, 0) }, { key: 'q', header: 'Q', align: 'right', render: (l) => fmt(l.q, 1) },
        { key: 'next', header: 'Prosegui', render: l => <Link to={flowHref('/magazzino',siteId,l.id)}>Apri lotto in magazzino</Link> },
        { key: 'a', header: 'Azione', render: (l) => l.category.includes(':') ? '—' : l.method === 'CA' ? <Button variant="secondary" onClick={() => setCa(l.id)}>Californiana e ST</Button> : Object.keys(d.recipePaths[l.method ?? ''] ?? {}).some((k) => k !== 'intere') ? <Button variant="secondary" onClick={() => setSec({ lotId: l.id, method: l.method! })}>Trasforma</Button> : 'Nessuna secondaria per il metodo' },
      ]} /></details>) : null}
      {camp ? <CampaignDialog siteId={siteId} cultivar={camp.cultivar} calibre={camp.calibre} max={d.tanks.length} methodCounts={Object.fromEntries(Object.keys(MET).map(m => [m, d.tanks.filter(t => t.cultivar === camp.cultivar && t.calibre === camp.calibre && t.status === 'filling' && (t.compatibleMethods === undefined || t.compatibleMethods.includes(m))).length]))} onClose={() => setCamp(null)} onDone={m.reload} returnFocusRef={trigger} /> : null}
      {sec ? <SecondaryDialog siteId={siteId} lotId={sec.lotId} options={Object.entries(d.recipePaths[sec.method] ?? {}).filter(([k]) => k !== 'intere').map(([k, v]) => ({ product: k, steps: v }))} onClose={() => setSec(null)} onDone={m.reload} returnFocusRef={trigger} /> : null}
      {ca ? <CaliforniaDialog siteId={siteId} lotId={ca} onClose={() => setCa(null)} returnFocusRef={trigger} /> : null}
    </div>
  );
}
interface CampPv { tanks: Array<{ ord: number; kg: number }>; availableTanks: number; maturity: string; blocked: string | null; quote: { kg: number; outputKg: number; wasteKg: number; costEur: string; durationH: number; readyAt: string } | null; notes: string[] }
function CampaignDialog({ siteId, cultivar, calibre, max, methodCounts, onClose, onDone, returnFocusRef }: { siteId: string; cultivar: string; calibre: string; max: number; methodCounts: Record<string, number>; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [method, setMethod] = useState(() => Object.keys(MET).find(m => (methodCounts[m] ?? 0) > 0) ?? 'GR'); const [n, setN] = useState(1); const [pv, setPv] = useState<CampPv | null>(null); const [err, setErr] = useState<string | null>(null); const a = useAction();
  const body = { method, cultivar, calibre, tankCount: n };
  async function preview() { setErr(null); try { setPv(await post<CampPv>(`/industry/sites/${siteId}/campaigns/preview`, body)); } catch (e) { setErr(msgOf(e, 'Anteprima non disponibile')); } }
  return (
    <ConfirmDialog open title="Avvio cumulativo della maturazione" object={`${cultivar} · calibro ${CAL[calibre]}`} confirmLabel="Autorizza campagna" cancelLabel="Chiudi" submitting={a.busy} onCancel={onClose} returnFocusRef={returnFocusRef}
      onConfirm={() => void a.run(`/industry/sites/${siteId}/campaigns`, { ...body, expectedCostEur: pv?.quote?.costEur }, 'Campagna avviata.', onDone)} confirmDisabledReason={!pv ? 'Calcola l’anteprima' : pv.blocked ?? undefined}
      summary={<div className="oe-stack">
        <label className="oe-field">Metodo<select value={method} onChange={(e) => { setMethod(e.target.value); setN(1); setPv(null); }}>{Object.entries(MET).map(([k, v]) => <option key={k} value={k} disabled={!methodCounts[k]}>{v} ({methodCounts[k] ?? 0} vasche compatibili)</option>)}</select></label>
        <label className="oe-field">Numero di vasche<input type="number" min={1} max={Math.max(1, Math.min(max, methodCounts[method] ?? 0))} value={n} onChange={(e) => { setN(Number(e.target.value)); setPv(null); }} /></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola anteprima</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv?.blocked ? <Banner tone="warning">{pv.blocked}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={pv.quote ? [{ label: 'Olive in ingresso', quantity: fmt(pv.quote.kg, 0), unit: 'kg' }, { label: 'Resa', quantity: fmt(pv.quote.outputKg, 0), unit: 'kg' }, { label: 'Scarto', quantity: fmt(pv.quote.wasteKg, 0), unit: 'kg' },
          { label: 'Costo del trattamento', amount: pv.quote.costEur }, { label: 'Durata', quantity: String(pv.quote.durationH), unit: 'h reali' }] : []} warnings={[`Vasche pronte: ${pv.availableTanks} · una campagna per vasca per annata`, ...pv.notes]} /> : null}
        {a.msg ? <Banner tone="info">{a.msg}</Banner> : null}
      </div>} />
  );
}
interface SecPv { blocked: string[]; method: string | null; chain: { steps: Array<{ family: string; inKg: number; outKg: number; wasteKg: number; processEur: string; ingredientEur: string; oilL: number }>; inKg: number; outKg: number; wasteKg: number; processEur: string; ingredientEur: string; oilL: number; oilBookEur: string; realH: number; cashEur: string } | null; paths: Record<string, Record<string, string[]>> }
function SecondaryDialog({ siteId, lotId, options, onClose, onDone, returnFocusRef }: { siteId: string; lotId: string; options: Array<{ product: string; steps: string[] }>; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [product, setProduct] = useState(options[0]?.product ?? ''); const [pv, setPv] = useState<SecPv | null>(null); const [err, setErr] = useState<string | null>(null); const a = useAction();
  async function preview(p = product) { setErr(null); try { setPv(await post<SecPv>(`/industry/sites/${siteId}/secondary/preview`, { lotId, product: p })); } catch (e) { setErr(msgOf(e, 'Anteprima non disponibile')); } }
  return (
    <ConfirmDialog open title="Trasformazione secondaria" object="Catena con una sola conferma" confirmLabel="Autorizza catena" cancelLabel="Chiudi" submitting={a.busy} onCancel={onClose} returnFocusRef={returnFocusRef}
      onConfirm={() => void a.run(`/industry/sites/${siteId}/secondary`, { lotId, product, expectedCashEur: pv?.chain?.cashEur }, 'Catena avviata.', onDone)} confirmDisabledReason={!pv ? 'Calcola l’anteprima' : pv.blocked.length ? pv.blocked.join('; ') : undefined}
      summary={<div className="oe-stack">
        <label className="oe-field">Prodotto<select value={product} onChange={(e) => { setProduct(e.target.value); setPv(null); }}>{options.map((o) => <option key={o.product} value={o.product}>{o.product} ({o.steps.join(' → ')})</option>)}</select></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola anteprima</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.join(' · ')}</Banner> : null}
        {pv?.chain ? <QuoteSummary state="ready" lines={[...pv.chain.steps.map((s) => ({ label: `${s.family}: ${fmt(s.inKg, 0)} → ${fmt(s.outKg, 0)} kg${s.wasteKg ? ` (scarto ${fmt(s.wasteKg, 0)})` : ''}${s.oilL ? ` · olio ${fmt(s.oilL, 1)} L` : ''}`, amount: s.processEur })),
          { label: 'Ingredienti', amount: pv.chain.ingredientEur }, { label: 'Olio dagli inox (costo storico)', amount: pv.chain.oilBookEur }, { label: 'Durata', quantity: fmt(pv.chain.realH, 2), unit: 'h reali' }, { label: 'Cassa', amount: pv.chain.cashEur }]} /> : null}
        {a.msg ? <Banner tone="info">{a.msg}</Banner> : null}
      </div>} />
  );
}
function CaliforniaDialog({ siteId, lotId, onClose, returnFocusRef }: { siteId: string; lotId: string; onClose: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [fmtId, setFmt] = useState('PK01');
  const p = useApi<{ kg: number; st: { level: number; batches: number; batchKg: number; realH: number; costEur: string } | null; authorize: { blocked: Array<{ reason: string; message: string }> }; rules: string[] }>(null);
  const [d, setD] = useState<typeof p.data>(null);
  async function run() { setD(await post(`/industry/sites/${siteId}/california/preview`, { lotId, formatId: fmtId })); }
  return (
    <ConfirmDialog open title="Californiana e sterilizzazione" object="Pipeline CF → ST" confirmLabel="Autorizza" cancelLabel="Chiudi" onConfirm={onClose} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={d ? d.authorize.blocked.map((b) => b.message).join(' · ') : 'Calcola prima'}
      summary={<div className="oe-stack">
        <label className="oe-field">Formato<select value={fmtId} onChange={(e) => setFmt(e.target.value)}>{['PK01', 'PK02'].map((f) => <option key={f}>{f}</option>)}</select></label>
        <div><Button variant="secondary" onClick={() => void run()}>Calcola</Button></div>
        {d?.st ? <QuoteSummary state="ready" lines={[{ label: `Batch ST (${d.st.batchKg} kg ciascuno)`, quantity: String(d.st.batches), unit: 'batch' }, { label: 'Durata ST', quantity: fmt(d.st.realH, 2), unit: 'h reali' }, { label: 'Costo ST', amount: d.st.costEur }]} /> : null}
        {d?.authorize.blocked.map((b) => <LockedAction key={b.reason + b.message} label="Pipeline CF→ST" kind={b.reason === 'MODULE' ? 'not_implemented' : 'unlock'} reason={b.message} />)}
        {d?.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-066 / OE-067
interface Analysis { lotId: string; cultivar: string; harvestSeason: number; liters: number; bookValueEur: string; unitCostEurL: number; blend: boolean; mode: string; snapshotAt: string;
  atSnapshot: { q: number; cls: string }; now: { analysis: Record<string, number>; q: number; cls: string; scores: Record<string, number>; stability: number }; projection: Array<{ afterAnnate: number; q: number; cls: string; phenols: number; acidity: number }>;
  generation: { waitingH?: number; health?: number; millCondition?: number; maturity?: string; massFraction?: number } | null; genealogy: { parents: Array<{ lotId: string; liters: number }>; children: Array<{ lotId: string; liters: number }> }; notes: string[] }
const LABEL: Record<string, string> = { phenols: 'Fenoli mg/kg', oleic: 'Oleico %', linoleic: 'Linoleico %', palmitic: 'Palmitico %', fruity: 'Fruttato', bitter: 'Amaro', pungent: 'Piccante', acidity: 'Acidità %', pv: 'Perossidi', k232: 'K232', k270: 'K270', deltaK: 'ΔK', defects: 'Difetti', oxidation: 'Ossidazione' };
export function AnalysisPage() {
  const { path } = useRouter(); const lotId = seg(path, 4); const siteId = seg(path, 1);
  const a = useApi<Analysis>(lotId ? `/industry/lots/${lotId}/analysis` : null);
  if (a.error && !a.data) return a.error.status === 404 ? <EmptyState title="Lotto non disponibile" kind="no_data" cta={{ label: 'Torna alle cisterne', href: `/stabilimenti/${siteId}/cisterne` }} /> : <ErrorState message={a.error.message} onRetry={a.reload} />;
  if (!a.data) return <LoadingState label="Carico l’analisi" />;
  const d = a.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Analisi chimica lotto olio</h1><p className="oe-meta">{d.cultivar}{d.blend ? ' (blend)' : ''} · annata {d.harvestSeason} · {fmt(d.liters, 1)} L · istantanea {utc(d.snapshotAt)}</p></div><span className="oe-row" style={{flexWrap:"wrap",gap:8}}><Link to={`/stabilimenti/${siteId}/cisterne`}>Torna alle cisterne</Link><Link to={flowHref("/magazzino",siteId,lotId)}>Apri lotto in magazzino</Link></span></div>
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Classe" value={{ status: 'available', value: d.now.cls }} period={`all’ingresso ${d.atSnapshot.cls}`} />
        <KPI label="Q" value={{ status: 'available', value: fmt(d.now.q, 1) }} period={`all’ingresso ${fmt(d.atSnapshot.q, 1)}`} />
        <KPI label="Stabilità" value={{ status: 'available', value: fmt(d.now.stability, 2) }} />
        <KPI label="Costo storico" value={{ status: 'available', value: <Money value={d.bookValueEur} /> }} period={`${formatDecimal(d.unitCostEurL.toFixed(3))} €/L`} />
      </section>
      <DataTable caption="Analisi attuale" rows={Object.keys(LABEL).map((k) => ({ k, v: d.now.analysis[k] ?? 0 }))} rowId={(r) => r.k} columns={[{ key: 'a', header: 'Parametro', render: (r) => LABEL[r.k] }, { key: 'v', header: 'Valore', align: 'right', render: (r) => fmt(r.v, r.k.startsWith('k') || r.k === 'deltaK' ? 4 : 2) }]} />
      <DataTable caption="Evoluzione prevista (conservazione attuale)" rows={d.projection} rowId={(p) => String(p.afterAnnate)} columns={[{ key: 'a', header: 'Dopo', render: (p) => `${p.afterAnnate} annate` }, { key: 'q', header: 'Q', align: 'right', render: (p) => fmt(p.q, 1) }, { key: 'c', header: 'Classe', render: (p) => p.cls }, { key: 'f', header: 'Fenoli', align: 'right', render: (p) => fmt(p.phenols, 0) }]} />
      {d.generation ? <p className="oe-meta">Generazione: salute {fmt((d.generation.health ?? 0) * 100, 0)}%, attesa {fmt(d.generation.waitingH ?? 0, 2)} h, condizione frantoio {fmt((d.generation.millCondition ?? 0) * 100, 0)}%, maturazione {d.generation.maturity}, resa massica {fmt((d.generation.massFraction ?? 0) * 100, 1)}%.</p> : null}
      <p className="oe-meta">Genealogia: {d.genealogy.parents.length} genitori, {d.genealogy.children.length} figli.</p>
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
    </div>
  );
}
export function TransferDialog({ siteId, lotId, maxQty, tanks, onClose, onDone, returnFocusRef }: { siteId: string; lotId: string; maxQty: number; tanks: Array<{ locationId: string; label: string }>; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [qty, setQty] = useState(String(Math.floor(maxQty))); const [target, setTarget] = useState(tanks[0]?.locationId ?? ''); const [pv, setPv] = useState<{ blocked: string[]; costEur: string; unit: string; containers: { blocked: { message: string } }; rules: string[] } | null>(null); const a = useAction();
  async function preview() { setPv(await post(`/industry/sites/${siteId}/transfer/preview`, { lotId, quantity: Number(qty), targetLocationId: target })); }
  return (
    <ConfirmDialog open title="Travaso sfuso" object="Da serbatoio a serbatoio" confirmLabel="Travasa" cancelLabel="Chiudi" submitting={a.busy} onCancel={onClose} returnFocusRef={returnFocusRef}
      onConfirm={() => void a.run(`/industry/sites/${siteId}/transfer`, { lotId, quantity: Number(qty), targetLocationId: target }, 'Travaso eseguito.', onDone)} confirmDisabledReason={!pv ? 'Calcola il costo' : pv.blocked.length ? pv.blocked.join('; ') : undefined}
      summary={<div className="oe-stack">
        <label className="oe-field">Quantità<input type="number" min={0} value={qty} onChange={(e) => { setQty(e.target.value); setPv(null); }} /></label>
        <label className="oe-field">Destinazione<select value={target} onChange={(e) => { setTarget(e.target.value); setPv(null); }}>{tanks.map((t) => <option key={t.locationId} value={t.locationId}>{t.label}</option>)}</select></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola costo</Button></div>
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.join(' · ')}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[{ label: 'Costo di processo', amount: pv.costEur }]} warnings={pv.rules} /> : null}
        {pv ? <LockedAction label="Fusti e IBC" kind="not_implemented" reason={pv.containers.blocked.message} /> : null}
        {a.msg ? <Banner tone="info">{a.msg}</Banner> : null}
      </div>} />
  );
}
