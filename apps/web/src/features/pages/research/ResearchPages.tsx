import { useRef, useState } from 'react';
import { DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, StatusLabel, type UiState } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDateTimeUtc } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';
import { CenterWorksCard, ContractActions, HireDialog, RetrofitCard, StartResearchDialog, type CenterWork } from './ResearchS02';

/**
 * M09-S01 — Ricerca & Sviluppo (OE-008), Albero delle tecnologie (OE-033), Management (OE-032).
 * Tutti i valori arrivano dal server (Balance 3.5.22.10 e dati dell'azienda); il client non calcola importi.
 * Centro di ricerca: costruzione bloccata finché manca la superficie (P0-10). Avvio di una ricerca: dialogo OE-092 in
 * M09-S02; qui il preventivo del prossimo livello con i motivi di blocco. Assunzione dei manager: OE-091, M09-S02.
 */
const av = (v: React.ReactNode) => ({ status: 'available' as const, value: v });
type Block = { code: string; reason: string };
type Benefit = Record<string, string | number | null> | null;
interface ResearchView {
  asOf: string;
  center: { id: string; level: number; capexEur: string; opexEur: string; maxResearchLevel: number; slots: number; slotsUsed: number } | null;
  centerCatalog: Array<{ level: number; capexEur: string; opexEur: string; maxResearchLevel: number; slots: number; areaM2: number | null }>;
  centerConstruction: CenterWork;
  areas: Array<{ area: string; label: string; level: number; benefit: Benefit; next: { level: number; costEur: string; durationAnnate: number; tranchesEur: string[] } | null; admissible: boolean; blocks: Block[] }>;
  projects: Array<{ id: string; area: string; areaLabel: string; level: number; costEur: string; durationAnnate: number; status: 'active' | 'paused'; startedAt: string; pausedAt: string | null; completesAt: string | null; paidEur: string;
    steps: Array<{ n: number; amountEur: string; startsAt: string; status: string; paidAt: string | null }> }>;
  rules: string;
}
const benefitText = (b: Benefit) => b ? Object.entries(b).filter(([k, v]) => k !== 'L' && k !== 'Tecnologia' && v !== null && v !== '').map(([k, v]) => `${k}: ${typeof v === 'number' ? fmtShare(v) : v}`).join(' · ') : '';
const fmtShare = (v: number) => (Math.abs(v) <= 1 ? `${(v * 100).toLocaleString('it-IT', { maximumFractionDigits: 2 })}%` : v.toLocaleString('it-IT'));

// ------------------------------------------------------------------------------------------------ OE-008
export function ResearchPage() {
  const v = useApi<ResearchView>('/research');
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Caricamento della ricerca" />;
  const d = v.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Ricerca &amp; Sviluppo</h1><p className="oe-meta">Situazione al {formatDateTimeUtc(d.asOf)}</p></div>
        <div className="oe-row"><Link to="/ricerca/tecnologie">Albero delle tecnologie</Link></div></div>
      <div className="oe-grid oe-grid--kpi">
        <KPI label="Centro di ricerca" value={d.center ? av(`Livello ${d.center.level}`) : { status: 'unavailable', reason: 'Nessun centro' }} scope="Centro proprio" />
        <KPI label="Slot occupati" value={d.center ? av(`${d.center.slotsUsed} / ${d.center.slots}`) : av('0 / 0')} scope="Progetti paralleli" />
        <KPI label="Livello massimo di ricerca" value={av(d.center ? d.center.maxResearchLevel : 0)} scope="Dal livello del centro" />
        <KPI label="Gestione del centro" value={d.center ? av(<Money value={d.center.opexEur} />) : av(<Money value="0" />)} period="per annata" scope="Addebito alla chiusura" />
      </div>
      <Banner tone="info">{d.rules}</Banner>
      <Card title="Centro di ricerca">
        {d.center ? <p>Centro di livello {d.center.level}: {d.center.slots} slot, ricerca fino al livello {d.center.maxResearchLevel}, gestione <Money value={d.center.opexEur} /> per annata.</p>
          : <EmptyState title="Nessun centro di ricerca" message="Senza un centro proprio non ci sono slot per avviare progetti di ricerca." kind="no_data" />}
        <CenterWorksCard cw={d.centerConstruction} onDone={v.reload} />
        <DataTable caption="Livelli del centro (Balance)" rowId={(r) => String(r.level)} rows={d.centerCatalog} columns={[
          { key: 'l', header: 'Livello', render: (r) => r.level }, { key: 'c', header: 'Costruzione', align: 'right', render: (r) => <Money value={r.capexEur} /> },
          { key: 'o', header: 'Gestione per annata', align: 'right', render: (r) => <Money value={r.opexEur} /> }, { key: 'm', header: 'Ricerca fino al livello', align: 'right', render: (r) => r.maxResearchLevel },
          { key: 's', header: 'Slot', align: 'right', render: (r) => r.slots }, { key: 'a', header: 'Superficie', align: 'right', render: (r) => (r.areaM2 === null ? <span title="P0-10">Non definita</span> : `${r.areaM2} m²`) }]} />
      </Card>
      <Card title="Ricerche in corso">
        {d.projects.length === 0 ? <EmptyState title="Nessuna ricerca in corso" message="Le ricerche avviate compaiono qui con rate, scadenze e stato." /> : d.projects.map((p) => <ProjectCard key={p.id} p={p} onChange={v.reload} />)}
      </Card>
      <Card title="Aree di ricerca">
        <div className="oe-trade-grid">{d.areas.map(r=><article className="oe-trade-card" key={r.area}><h3>{r.label}</h3><strong>Livello {r.level}</strong><span>{benefitText(r.benefit)||'Nessun beneficio corrente indicato'}</span>{r.next?<><span>Prossimo livello {r.next.level} · {r.next.durationAnnate} annate</span><strong><Money value={r.next.costEur}/></strong><span>{r.admissible?'Ammissibile al preventivo':r.blocks.map(b=>b.reason).join('; ')||'Bloccata'}</span></>:<span>Completata</span>}<Link to="/ricerca/tecnologie">Consulta tecnologie</Link></article>)}</div><details><summary>Tabella tecnica delle aree</summary><DataTable caption="Livello raggiunto e prossimo livello per area" rowId={(r) => r.area} rows={d.areas} columns={[
          { key: 'a', header: 'Area', render: (r) => `${r.area} · ${r.label}` }, { key: 'l', header: 'Livello', align: 'right', render: (r) => r.level },
          { key: 'b', header: 'Beneficio corrente', render: (r) => (r.benefit ? <span>{String(r.benefit.Tecnologia ?? '')}<br /><span className="oe-meta">{benefitText(r.benefit)}</span></span> : '—') },
          { key: 'n', header: 'Prossimo livello', render: (r) => (r.next ? <span>L{r.next.level}: <Money value={r.next.costEur} /> in {r.next.durationAnnate} annat{r.next.durationAnnate === 1 ? 'a' : 'e'}</span> : 'Completata') },
          { key: 's', header: 'Stato', render: (r) => (r.admissible ? <StatusLabel state="ready" label="Ammissibile" /> : <StatusLabel state="locked" label={r.blocks.map((b) => b.reason).join('; ') || 'Bloccata'} />) }]} />
        </details><p className="oe-meta">Avvio di un progetto dall’albero delle tecnologie (selezione del livello, preventivo, conferma).</p>
      </Card>
      <RetrofitCard />
    </div>
  );
}
function ProjectCard({ p, onChange }: { p: ResearchView['projects'][number]; onChange: () => void }) {
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(crypto.randomUUID());
  async function resume() {
    setBusy(true); setMsg(null);
    try { await post(`/research/projects/${p.id}/resume`, {}, { 'Idempotency-Key': k.current }); k.current = crypto.randomUUID(); onChange(); }
    catch (e) { setMsg(e instanceof ApiError ? e.message : 'Ripresa non riuscita'); } finally { setBusy(false); }
  }
  const state: UiState = p.status === 'paused' ? 'locked' : 'running';
  return (
    <div className="oe-card oe-stack" data-project={p.id}>
      <div className="oe-row"><strong>{p.area} · {p.areaLabel} — livello {p.level}</strong><StatusLabel state={state} label={p.status === 'paused' ? 'In pausa (rata non pagata)' : 'In corso'} /></div>
      <p className="oe-meta">Costo <Money value={p.costEur} /> in {p.durationAnnate} annate · pagato <Money value={p.paidEur} /> · avvio {formatDateTimeUtc(p.startedAt)} · {p.completesAt ? `completamento ${formatDateTimeUtc(p.completesAt)}` : 'completamento sospeso'}</p>
      <DataTable caption="Rate per annata di ricerca" rowId={(r) => String(r.n)} rows={p.steps} columns={[
        { key: 'n', header: 'Rata', render: (r) => `${r.n}/${p.steps.length}` }, { key: 'a', header: 'Importo', align: 'right', render: (r) => <Money value={r.amountEur} /> },
        { key: 's', header: 'Scadenza', render: (r) => formatDateTimeUtc(r.startsAt) },
        { key: 't', header: 'Stato', render: (r) => (r.status === 'paid' ? <StatusLabel state="completed" label="Pagata" /> : <StatusLabel state="running" label="Da pagare" />) }]} />
      {p.status === 'paused' ? <div className="oe-row"><Button loading={busy} onClick={resume}>Paga la rata e riprendi</Button><span className="oe-meta">Le scadenze successive slittano del tempo di pausa; nessun beneficio prima del completamento.</span></div> : null}
      {msg ? <Banner tone="danger" role="alert">{msg}</Banner> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-033
interface Tree { centerMaxLevel: number; centerLevel: number | null;
  rows: Array<{ area: string; label: string; level: number; nodes: Array<{ level: number; technology: string; costEur: string; durationAnnate: number; perAnnataEur: string; state: 'completed' | 'active' | 'paused' | 'available' | 'blocked' | 'locked'; benefit: Benefit; blocks: Block[] }> }> }
interface Quote { ok: boolean; nextLevel: number | null; blocks: Block[]; spec: { costEur: string; durationAnnate: number; tranchesEur: string[] } | null; schedule: { completesAt: string; steps: Array<{ n: number; startsAt: string; amountEur: string }> } | null; benefitOnCompletion?: Benefit }
const NODE_STATE: Record<Tree['rows'][number]['nodes'][number]['state'], { ui: UiState; label: string }> = {
  completed: { ui: 'completed', label: 'Completato' }, active: { ui: 'running', label: 'In corso' }, paused: { ui: 'locked', label: 'In pausa' },
  available: { ui: 'ready', label: 'Ammissibile' }, blocked: { ui: 'locked', label: 'Bloccato' }, locked: { ui: 'locked', label: 'Richiede il livello precedente' },
};
export function TechTreePage() {
  const t = useApi<Tree>('/research/tree');
  const [sel, setSel] = useState<{ area: string; level: number } | null>(null);
  if (t.error && !t.data) return <ErrorState message={t.error.message} onRetry={t.reload} />;
  if (!t.data) return <LoadingState label="Caricamento dell’albero delle tecnologie" />;
  const d = t.data;
  const node = sel ? d.rows.find((r) => r.area === sel.area)?.nodes.find((n) => n.level === sel.level) ?? null : null;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Albero delle tecnologie</h1><p className="oe-meta">Sette aree, dieci livelli sequenziali per area, nessuna dipendenza fra aree. {d.centerLevel ? `Centro di livello ${d.centerLevel}: ricerca fino al livello ${d.centerMaxLevel}.` : 'Nessun centro di ricerca: nessun livello avviabile.'}</p></div>
        <div className="oe-row"><Link to="/ricerca">Centro di ricerca</Link></div></div>
      <div className="oe-tech-tree" role="grid" aria-label="Albero delle tecnologie" style={{ display: 'grid', gap: 8, overflowX: 'auto' }}>
        {d.rows.map((r) => (
          <div key={r.area} role="row" className="oe-row" style={{ flexWrap: 'nowrap', gap: 6, alignItems: 'stretch' }}>
            <div role="rowheader" style={{ minWidth: 140 }}><strong>{r.area}</strong> {r.label}<br /><span className="oe-meta">Livello {r.level}</span></div>
            {r.nodes.map((n) => {
              const s = NODE_STATE[n.state]; const on = sel?.area === r.area && sel.level === n.level;
              return (
                <button key={n.level} role="gridcell" type="button" aria-pressed={on} aria-label={`${r.area} livello ${n.level}: ${s.label}`} data-state={n.state}
                  className={`oe-card oe-tech-node oe-tech-node--${n.state}`} onClick={() => setSel({ area: r.area, level: n.level })}
                  style={{ minWidth: 92, padding: 6, textAlign: 'left', outline: on ? '2px solid var(--oe-color-focus, currentColor)' : undefined, opacity: n.state === 'locked' ? 0.7 : 1 }}>
                  <strong>L{n.level}</strong><br /><StatusLabel state={s.ui} label={s.label} />
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {sel && node ? <NodeDetail key={`${sel.area}-${sel.level}`} area={sel.area} label={d.rows.find((r) => r.area === sel.area)!.label} node={node} onDone={t.reload} /> : <EmptyState title="Seleziona un livello" message="Il dettaglio mostra costo, durata, rata per annata, prerequisiti e motivi di blocco; i benefici solo per il livello completato corrente." />}
    </div>
  );
}
function NodeDetail({ area, label, node, onDone }: { area: string; label: string; node: Tree['rows'][number]['nodes'][number]; onDone: () => void }) {
  const isNext = node.state === 'available' || node.state === 'blocked'; const [start, setStart] = useState(false); const btn = useRef<HTMLButtonElement>(null);
  const [quote, setQuote] = useState<Quote | null>(null); const [err, setErr] = useState<string | null>(null);
  async function preview() { setErr(null); try { setQuote(await post<Quote>('/research/projects/preview', { area })); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); } }
  return (
    <Card title={`${area} · ${label} — livello ${node.level}`}>
      <p>{node.technology ? <strong>{node.technology}</strong> : null}</p>
      <p>Costo <Money value={node.costEur} /> in {node.durationAnnate} annat{node.durationAnnate === 1 ? 'a' : 'e'} di ricerca · <Money value={node.perAnnataEur} /> per annata, pagata a inizio di ogni annata.</p>
      {node.state === 'completed' ? (node.benefit ? <p>Beneficio corrente: {benefitText(node.benefit)}</p> : <p className="oe-meta">Livello superato: vale il beneficio del livello corrente (non cumulato).</p>)
        : <p className="oe-meta">Benefici solo al completamento; valgono quelli del livello corrente, non la somma dei livelli.</p>}
      {node.blocks.map((b) => <LockedAction key={b.code} label="Avvio non disponibile" kind={b.code === 'NO_CENTER' ? 'parameter' : b.code === 'PREREQUISITE' ? 'unlock' : 'resource'} reason={b.reason} />)}
      {isNext ? <div className="oe-row"><Button variant="secondary" onClick={preview}>Preventivo del prossimo livello</Button></div> : null}
      {err ? <Banner tone="danger" role="alert">{err}</Banner> : null}
      {quote ? <div className="oe-stack">
        {quote.spec && quote.schedule ? <DataTable caption="Calendario delle rate (preventivo)" rowId={(r) => String(r.n)} rows={quote.schedule.steps} columns={[
          { key: 'n', header: 'Rata', render: (r) => r.n }, { key: 'a', header: 'Importo', align: 'right', render: (r) => <Money value={r.amountEur} /> }, { key: 's', header: 'Inizio annata', render: (r) => formatDateTimeUtc(r.startsAt) }]} /> : null}
        {quote.schedule ? <p className="oe-meta">Completamento previsto {formatDateTimeUtc(quote.schedule.completesAt)} se tutte le rate sono pagate alla scadenza.</p> : null}
        {quote.ok ? <Button ref={btn} onClick={() => setStart(true)}>Avvia ricerca…</Button> : quote.blocks.map((b) => <LockedAction key={b.code} label="Avvia ricerca" kind={b.code === 'NO_CENTER' ? 'resource' : 'resource'} reason={b.reason} />)}
        {start ? <StartResearchDialog area={area} label={label} returnFocusRef={btn} onClose={() => setStart(false)} onDone={onDone} /> : null}
      </div> : null}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ OE-032
interface Mgmt {
  asOf: string; hq: { siteId: string; officeLevel: number; districtId: string; maxManagerLevel: number } | null;
  hqUnlock: Array<{ officeLevel: number; playerLevel: number }>; playerLevel: number;
  roles: Array<{ role: string; hired: null | { contractId: string; level: number; salaryEur: string; hiredAt: string; endSeasonNo: number; status: string; remainingAnnate: number; noticeAnnate: number; earlyExitIndemnityEur: string }; levels: Array<{ level: number; label: string; salaryEur: string; hiringBonusEur: string; contractAnnate: number; noticeAnnate: number; mitigation: number; benefits: Array<{ key: string; label: string; value: number }>; compatible: boolean }> }>;
  admin: { fixedEur: string; variableEur: string; totalEur: string; averageRevenueEur: string; annateUsed: number; sites: number; countries: string[]; charged: boolean; note: string; byRole: Array<{ role: string; weight: number; variableEur: string }> };
  inefficiency: Array<{ role: string; metric: number | null; metricLabel: string; rate: number | null; note?: string }>;
  hiring: { blocked: boolean; code: string | null; reason: string | null };
  annualEstimate: { adminEur: string; inefficiencyEur: string; mitigationEur: string; salariesEur: string };
  history: Array<{ seasonNo: number; adminEur: string; inefficiencyEur: string; mitigationEur: string; salariesEur: string }>;
}
const ROLE_LABEL: Record<string, string> = { CEO: 'Amministratore delegato', CFO: 'Direttore finanziario', COO: 'Direttore operativo', CMO: 'Direttore marketing', CHRO: 'Direttore del personale' };
export function ManagementPage() {
  const m = useApi<Mgmt>('/management');
  const [role, setRole] = useState('CEO'); const [hire, setHire] = useState<string | null>(null); const hireBtn = useRef<HTMLButtonElement>(null);
  if (m.error && !m.data) return <ErrorState message={m.error.message} onRetry={m.reload} />;
  if (!m.data) return <LoadingState label="Caricamento del management" />;
  const d = m.data; const r = d.roles.find((x) => x.role === role) ?? d.roles[0]!;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Management</h1><p className="oe-meta">Situazione al {formatDateTimeUtc(d.asOf)} · un solo manager per ruolo, nella sede HQ</p></div></div>
      <div className="oe-grid oe-grid--kpi">
        <KPI label="Sede HQ" value={d.hq ? av(`Ufficio livello ${d.hq.officeLevel}`) : { status: 'unavailable', reason: 'Nessuna sede HQ' }} scope={d.hq?.districtId} />
        <KPI label="Livello massimo dei manager" value={av(d.hq ? d.hq.maxManagerLevel : 0)} scope="Compatibile con l’ufficio HQ" />
        <KPI label="Sedi operative" value={av(d.admin.sites)} scope={d.admin.countries.join(', ') || '—'} />
        <KPI label="Costo amministrativo di base" value={av(<Money value={d.admin.totalEur} />)} period="per annata" scope="Addebitato alla chiusura (5300)" />
      </div>
      {d.hiring.blocked ? <LockedAction label="Assumi un manager" kind="parameter" reason={d.hiring.reason ?? ''} /> : null}
      <Card title="Ruoli">
        <div className="oe-trade-grid">{d.roles.map(x=><article className="oe-trade-card" key={x.role}><h3>{ROLE_LABEL[x.role]??x.role}</h3><span>{x.hired?`In carica · livello ${x.hired.level}`:'Posizione vacante'}</span><Button variant={x.role===r.role?'primary':'secondary'} onClick={()=>setRole(x.role)}>Gestisci {x.role}</Button></article>)}</div>
        <div className="oe-row" role="tablist" aria-label="Ruolo">
          {d.roles.map((x) => <Button key={x.role} role="tab" aria-selected={x.role === r.role} variant={x.role === r.role ? 'primary' : 'secondary'} onClick={() => setRole(x.role)}>{x.role}</Button>)}
        </div>
        <p><strong>{r.role} · {ROLE_LABEL[r.role]}</strong> — {r.hired ? `livello ${r.hired.level} in carica dal ${formatDateTimeUtc(r.hired.hiredAt)}, contratto fino all’annata ${r.hired.endSeasonNo}${r.hired.status === 'notice' ? ' (in preavviso)' : ''}` : 'posizione vacante'}</p>
        {r.hired ? <ContractActions role={r.role} hired={r.hired} onDone={m.reload} />
          : !d.hiring.blocked ? (d.hq ? <Button ref={hireBtn} onClick={() => setHire(r.role)}>Assumi {r.role}…</Button> : <LockedAction label={`Assumi ${r.role}`} kind="resource" reason="Serve la sede HQ: i manager lavorano solo nella HQ" />) : null}
        {hire ? <HireDialog role={hire} maxLevel={d.hq?.maxManagerLevel ?? 0} returnFocusRef={hireBtn} onClose={() => setHire(null)} onDone={m.reload} /> : null}
        <DataTable caption={`Livelli ${r.role}`} rowId={(x) => String(x.level)} rows={r.levels} columns={[
          { key: 'l', header: 'Livello', render: (x) => `${x.level} · ${x.label}` }, { key: 's', header: 'Stipendio per annata', align: 'right', render: (x) => <Money value={x.salaryEur} /> },
          { key: 'b', header: 'Bonus d’assunzione', align: 'right', render: (x) => <Money value={x.hiringBonusEur} /> }, { key: 'c', header: 'Contratto / preavviso', render: (x) => `${x.contractAnnate} / ${x.noticeAnnate} annate` },
          { key: 'm', header: 'Mitigazione dell’inefficienza', align: 'right', render: (x) => fmtShare(x.mitigation) },
          { key: 'e', header: 'Benefici del ruolo', render: (x) => x.benefits.map((b) => `${b.label}: ${b.key.endsWith('_pp') ? `${b.value} pp` : fmtShare(b.value)}`).join(' · ') || '—' },
          { key: 'k', header: 'HQ', render: (x) => (x.compatible ? <StatusLabel state="ready" label="Compatibile" /> : <StatusLabel state="locked" label="Ufficio HQ insufficiente" />) }]} />
        <p className="oe-meta">La mitigazione riduce la sola inefficienza del ruolo, non i ricavi né i costi complessivi.</p>
      </Card>
      <div className="oe-grid oe-grid--2">
        <Card title="Inefficienze organizzative">
          <DataTable caption="Inefficienza per ruolo" rowId={(x) => x.role} rows={d.inefficiency} columns={[
            { key: 'r', header: 'Ruolo', render: (x) => x.role }, { key: 'm', header: 'Metrica', render: (x) => `${x.metricLabel}${x.metric !== null ? `: ${x.metric}` : ''}` },
            { key: 'v', header: 'Inefficienza', align: 'right', render: (x) => (x.rate !== null ? fmtShare(x.rate) : <span title={x.note}>Da definire</span>) }]} />
          <p className="oe-meta">{d.inefficiency.find((x) => x.rate === null)?.note}</p>
        </Card>
        <Card title="Costo amministrativo di base">
          <p>Fisso <Money value={d.admin.fixedEur} /> · variabile <Money value={d.admin.variableEur} /> su fatturato medio <Money value={d.admin.averageRevenueEur} /> ({d.admin.annateUsed} annate chiuse) · totale <Money value={d.admin.totalEur} /></p>
          <DataTable caption="Ripartizione per ruolo" rowId={(x) => x.role} rows={d.admin.byRole} columns={[
            { key: 'r', header: 'Ruolo', render: (x) => x.role }, { key: 'w', header: 'Peso', align: 'right', render: (x) => fmtShare(x.weight) }, { key: 'v', header: 'Quota variabile', align: 'right', render: (x) => <Money value={x.variableEur} /> }]} />
          <Banner tone="warning">{d.admin.note}</Banner>
        </Card>
      </div>
      <Card title="Addebiti delle annate chiuse (5300)">
        {d.history.length === 0 ? <EmptyState title="Nessuna annata addebitata" message="Costo amministrativo, diseconomie nette e stipendi si addebitano a ogni chiusura." />
          : <DataTable caption="Costo amministrativo, diseconomie, risparmio dei manager, stipendi" rowId={(x) => String(x.seasonNo)} rows={d.history} columns={[
            { key: 's', header: 'Annata', render: (x) => x.seasonNo }, { key: 'a', header: 'Amministrativo', align: 'right', render: (x) => <Money value={x.adminEur} /> },
            { key: 'i', header: 'Diseconomie', align: 'right', render: (x) => <Money value={x.inefficiencyEur} /> }, { key: 'm', header: 'Risparmio manager', align: 'right', render: (x) => <Money value={x.mitigationEur} /> },
            { key: 'p', header: 'Stipendi', align: 'right', render: (x) => <Money value={x.salariesEur} /> }]} />}
      </Card>
      <Card title="Sblocco degli uffici HQ">
        <DataTable caption="Livello del giocatore richiesto per l’ufficio HQ" rowId={(x) => String(x.officeLevel)} rows={d.hqUnlock} columns={[
          { key: 'o', header: 'Ufficio', render: (x) => `Livello ${x.officeLevel}` }, { key: 'p', header: 'Livello giocatore', align: 'right', render: (x) => x.playerLevel },
          { key: 's', header: 'Stato', render: (x) => (d.playerLevel >= x.playerLevel ? <StatusLabel state="ready" label="Raggiunto" /> : <StatusLabel state="locked" label={`Livello attuale ${d.playerLevel}`} />) }]} />
        <Link to="/stabilimenti/immobili">Immobili e uffici della sede</Link>
      </Card>
    </div>
  );
}
