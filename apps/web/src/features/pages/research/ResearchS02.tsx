import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDateTimeUtc } from '../../../ui/format';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';

/**
 * M09-S02 — centro di ricerca (costruzione/ampliamento), OE-092 avvio ricerca, retrofit IN, OE-091 assunzione manager,
 * azioni sui contratti, OE-037 progressione, fido revolving. Il client non calcola importi: preventivo del server,
 * conferma unica, commit idempotente (chiave stabile per tentativo), esito o motivo del blocco.
 */
type Block = { code: string; reason: string };
const errMsg = (e: unknown, f: string) => (e instanceof ApiError ? e.message : f);
function useCommit() {
  const k = useRef(crypto.randomUUID()); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function run<T>(path: string, body: unknown, done: (r: T) => void) {
    setBusy(true); setError(null);
    try { const r = await post<T>(path, body, { 'Idempotency-Key': k.current }); k.current = crypto.randomUUID(); done(r); }
    catch (e) { setError(errMsg(e, 'Operazione non riuscita')); } finally { setBusy(false); }
  }
  return { busy, error, run, setError };
}

// ------------------------------------------------------------------------------------------------ centro di ricerca
export interface CenterWork {
  blocked: boolean; blocks: Block[]; rules: string;
  quote: { fromLevel: number; toLevel: number; kind: 'build' | 'expand'; capexEur: string; landM2: number; landEur: string; totalEur: string; areaM2: number; durationH: number } | null;
  sites: Array<{ siteId: string; districtId: string; isHq: boolean }>;
  running: { id: string; siteId: string; toLevel: number; readyAt: string; totalEur: string } | null;
}
export function CenterWorksCard({ cw, onDone }: { cw: CenterWork; onDone: () => void }) {
  const [open, setOpen] = useState(false); const [site, setSite] = useState(cw.sites[0]?.siteId ?? ''); const btn = useRef<HTMLButtonElement>(null);
  const c = useCommit(); const q = cw.quote;
  return (
    <div className="oe-stack" data-center-works>
      {cw.running ? <Banner tone="info">Lavori del centro in corso: livello {cw.running.toLevel}, pronto {formatDateTimeUtc(cw.running.readyAt)} · <Money value={cw.running.totalEur} /> prenotati</Banner> : null}
      {q ? <QuoteSummary state={cw.blocked ? 'unavailable' : 'ready'} reason={cw.blocks.map((b) => b.reason).join('; ')} lines={[
        { label: q.kind === 'build' ? 'Costruzione del centro (livello 1)' : `Ampliamento al livello ${q.toLevel}`, amount: q.capexEur },
        { label: `Terreno occupato ${q.landM2.toLocaleString('it-IT')} m² (superficie ${q.areaM2} m²)`, amount: q.landEur },
        { label: 'Totale prenotato all’avvio, pagato al completamento', amount: q.totalEur },
        { label: 'Durata', quantity: String(q.durationH), unit: 'ore' }]} /> : null}
      {cw.blocked ? cw.blocks.map((b) => <LockedAction key={b.code} label={q?.kind === 'expand' ? 'Amplia il centro' : 'Costruisci il centro'} kind={b.code === 'NO_OWNED_SITE' ? 'resource' : 'unlock'} reason={b.reason} />)
        : <div className="oe-row">
          {cw.sites.length > 1 && q?.kind === 'build' ? <label>Sede <select value={site} onChange={(e) => setSite(e.target.value)}>{cw.sites.map((s) => <option key={s.siteId} value={s.siteId}>{s.districtId}{s.isHq ? ' (HQ)' : ''}</option>)}</select></label> : null}
          <Button ref={btn} onClick={() => setOpen(true)}>{q?.kind === 'expand' ? `Amplia al livello ${q.toLevel}` : 'Costruisci il centro'}</Button></div>}
      <p className="oe-meta">{cw.rules}</p>
      {c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
      <ConfirmDialog open={open && !!q} title={q?.kind === 'expand' ? 'Ampliamento del centro di ricerca' : 'Costruzione del centro di ricerca'} object={`Livello ${q?.toLevel}`} returnFocusRef={btn}
        summary={<p>Prenotazione di <Money value={q?.totalEur ?? '0'} /> ora; pagamento e attivazione al completamento ({q?.durationH} h). Non finanziabile.</p>}
        confirmLabel="Conferma" submitting={c.busy} onCancel={() => setOpen(false)}
        onConfirm={() => c.run('/research/center/works', { siteId: site, expectedTotalEur: q!.totalEur }, () => { setOpen(false); onDone(); })} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-092 avvio ricerca
interface Quote { ok: boolean; nextLevel: number | null; blocks: Block[]; spec: { costEur: string; durationAnnate: number; tranchesEur: string[] } | null;
  schedule: { completesAt: string; ceoReduction: number; steps: Array<{ n: number; startsAt: string; amountEur: string }> } | null }
export function StartResearchDialog({ area, label, onClose, onDone, returnFocusRef }: { area: string; label: string; onClose: () => void; onDone: () => void; returnFocusRef?: React.RefObject<HTMLElement | null> }) {
  const [q, setQ] = useState<Quote | null>(null); const [loadErr, setLoadErr] = useState<string | null>(null); const c = useCommit();
  const load = async () => { try { setQ(await post<Quote>('/research/projects/preview', { area })); } catch (e) { setLoadErr(errMsg(e, 'Preventivo non disponibile')); } };
  if (!q && !loadErr) void load();
  const summary = !q ? <LoadingState label="Preventivo della ricerca" /> : (
    <div className="oe-stack">
      <QuoteSummary state={q.ok ? 'ready' : 'unavailable'} reason={q.blocks.map((b) => b.reason).join('; ')} lines={q.spec ? [
        { label: `Livello ${q.nextLevel}: costo totale`, amount: q.spec.costEur },
        { label: 'Durata', quantity: String(q.spec.durationAnnate), unit: q.spec.durationAnnate === 1 ? 'annata' : 'annate' },
        { label: 'Prima rata, pagata all’avvio', amount: q.spec.tranchesEur[0] ?? null },
        ...(q.schedule && q.schedule.ceoReduction > 0 ? [{ label: `Riduzione della durata dal CEO ${(q.schedule.ceoReduction * 100).toFixed(1)}%` }] : [])] : []} />
      {q.schedule ? <p className="oe-meta">Completamento previsto {formatDateTimeUtc(q.schedule.completesAt)} se ogni rata è pagata all’inizio dell’annata; rata non pagabile → pausa senza beneficio. Non finanziabile né con il fido.</p> : null}
    </div>);
  return (
    <>
      {loadErr ? <Banner tone="danger" role="alert">{loadErr}</Banner> : null}
      {c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
      <ConfirmDialog open title={`Avvio ricerca ${area} · ${label}`} object={q?.nextLevel ? `Livello ${q.nextLevel}` : undefined} summary={summary} confirmLabel="Avvia ricerca"
        confirmDisabledReason={q && !q.ok ? q.blocks.map((b) => b.reason).join('; ') : !q ? 'Preventivo in caricamento' : undefined}
        submitting={c.busy} onCancel={onClose} returnFocusRef={returnFocusRef} onConfirm={() => c.run('/research/projects', { area }, () => { onDone(); onClose(); })} />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ retrofit IN
interface RetroRow { assetId: string; family: string; machineLevel: number; installedLevel: number; targetLevel: number; technicalEur: string; ok: boolean; blocks: Block[]; districtId: string;
  quote: { fraction: number; costEur: string; durationH: number } | null; benefitNow: { capacity: number; directCost: number; wear: number }; benefitAfter: { capacity: number; directCost: number; wear: number } | null; running: { toLevel: number; readyAt: string } | null }
const pct = (x: number) => `${(x * 100).toLocaleString('it-IT', { maximumFractionDigits: 2 })}%`;
export function RetrofitCard() {
  const r = useApi<{ inLevel: number; machines: RetroRow[] }>('/research/retrofits');
  const [sel, setSel] = useState<RetroRow | null>(null); const c = useCommit();
  if (r.error && !r.data) return <ErrorState message={r.error.message} onRetry={r.reload} />;
  if (!r.data) return <LoadingState label="Macchine e retrofit" />;
  return (
    <Card title={`Retrofit IN delle macchine (livello di ricerca IN ${r.data.inLevel})`}>
      {r.data.machines.length === 0 ? <EmptyState title="Nessuna macchina industriale" message="Il retrofit IN si applica alle macchine delle sedi." />
        : <DataTable caption="Macchine e tecnologia IN installata" rowId={(x) => x.assetId} rows={r.data.machines} columns={[
          { key: 'm', header: 'Macchina', render: (x) => `${x.family} L${x.machineLevel} · ${x.districtId}` },
          { key: 'i', header: 'IN installato', align: 'right', render: (x) => x.installedLevel },
          { key: 'b', header: 'Beneficio attuale', render: (x) => x.installedLevel > 0 ? `+${pct(x.benefitNow.capacity)} capacità, −${pct(x.benefitNow.directCost)} costi diretti, −${pct(x.benefitNow.wear)} usura` : '—' },
          { key: 'q', header: 'Retrofit', render: (x) => x.running ? <StatusLabel state="running" label={`In corso fino a ${formatDateTimeUtc(x.running.readyAt)}`} />
            : x.ok && x.quote ? <Button variant="secondary" onClick={() => setSel(x)}>IN {x.installedLevel}→{x.targetLevel}: <Money value={x.quote.costEur} /></Button>
            : <StatusLabel state="locked" label={x.blocks.map((b) => b.reason).join('; ')} /> }]} />}
      <p className="oe-meta">Costo = frazioni incrementali IN × costo tecnico della macchina (cumulato L10 = 20%, mai 20% per livello); durata dell’upgrade con macchina ferma; nessun recupero di ore, età o usura; capitalizzato sulla macchina.</p>
      {c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
      <ConfirmDialog open={!!sel} title={`Retrofit IN della macchina ${sel?.family} L${sel?.machineLevel}`} object={`IN ${sel?.installedLevel} → ${sel?.targetLevel}`}
        summary={sel?.quote ? <QuoteSummary state="ready" lines={[{ label: `Frazione ${pct(sel.quote.fraction)} del costo tecnico ${sel.technicalEur} €`, amount: sel.quote.costEur }, { label: 'Durata, macchina ferma', quantity: String(sel.quote.durationH), unit: 'ore' },
          ...(sel.benefitAfter ? [{ label: `Dopo: +${pct(sel.benefitAfter.capacity)} capacità, −${pct(sel.benefitAfter.directCost)} costi diretti, −${pct(sel.benefitAfter.wear)} usura (livello corrente, non cumulato)` }] : [])]} /> : null}
        confirmLabel="Avvia retrofit" submitting={c.busy} onCancel={() => setSel(null)}
        onConfirm={() => c.run(`/industry/assets/${sel!.assetId}/retrofit`, { expectedCostEur: sel!.quote!.costEur }, () => { setSel(null); r.reload(); })} />
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ OE-091 assunzione
interface HireQuote { ok: boolean; blocks: Block[]; terms: { salaryEur: string; hiringBonusEur: string; contractAnnate: number; noticeAnnate: number; mitigation: number; benefits: Array<{ label: string; value: number; key: string }> };
  hq: { officeLevel: number; maxManagerLevel: number } | null; economics: { annualSalaryEur: string; hiringBonusEur: string; inefficiencySavingEur: string; netAnnualEur: string; note: string } }
export function HireDialog({ role, maxLevel, onClose, onDone, returnFocusRef }: { role: string; maxLevel: number; onClose: () => void; onDone: () => void; returnFocusRef?: React.RefObject<HTMLElement | null> }) {
  const [level, setLevel] = useState(Math.max(1, Math.min(1, maxLevel))); const [q, setQ] = useState<HireQuote | null>(null); const [ql, setQl] = useState(0); const c = useCommit();
  if (ql !== level) { setQl(level); setQ(null); void post<HireQuote>('/management/hire/preview', { role, level }).then(setQ).catch((e) => c.setError(errMsg(e, 'Preventivo non disponibile'))); }
  const summary = (
    <div className="oe-stack">
      <label>Livello <select value={level} onChange={(e) => setLevel(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((L) => <option key={L} value={L} disabled={L > Math.max(1, maxLevel)}>{L}{L > maxLevel ? ' (ufficio HQ insufficiente)' : ''}</option>)}</select></label>
      {!q ? <LoadingState label="Preventivo dell’assunzione" /> : <QuoteSummary state={q.ok ? 'ready' : 'unavailable'} reason={q.blocks.map((b) => b.reason).join('; ')} lines={[
        { label: 'Bonus d’assunzione alla firma', amount: q.economics.hiringBonusEur }, { label: 'Stipendio per annata', amount: q.economics.annualSalaryEur },
        { label: 'Risparmio annuo sulla diseconomia del ruolo (stima su dati correnti)', amount: q.economics.inefficiencySavingEur },
        { label: 'Netto incrementale per annata (risparmio − stipendio)', amount: q.economics.netAnnualEur },
        { label: `Contratto ${q.terms.contractAnnate} annate, preavviso ${q.terms.noticeAnnate}; mitigazione ${pct(q.terms.mitigation)}` },
        ...q.terms.benefits.map((b) => ({ label: `${b.label}: ${b.key.endsWith('_pp') ? `${b.value} pp (solo nuovi contratti)` : pct(b.value)}` }))]} />}
      {q ? <p className="oe-meta">{q.economics.note}</p> : null}
    </div>);
  return (<>
    {c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
    <ConfirmDialog open title={`Assunzione ${role}`} object="Sede HQ" summary={summary} confirmLabel="Conferma assunzione" submitting={c.busy} returnFocusRef={returnFocusRef}
      confirmDisabledReason={q && !q.ok ? q.blocks.map((b) => b.reason).join('; ') : !q ? 'Preventivo in caricamento' : undefined}
      onCancel={onClose} onConfirm={() => c.run('/management/hire', { role, level, expectedBonusEur: q!.terms.hiringBonusEur }, () => { onDone(); onClose(); })} />
  </>);
}
export function ContractActions({ role, hired, onDone }: { role: string; hired: { contractId: string; status: string; remainingAnnate: number; noticeAnnate: number; earlyExitIndemnityEur: string }; onDone: () => void }) {
  const [act, setAct] = useState<'notice' | 'exit' | null>(null); const c = useCommit();
  return (<div className="oe-row">
    {hired.status === 'active' ? <Button variant="secondary" onClick={() => setAct('notice')}>Dai preavviso</Button> : <StatusLabel state="locked" label="In preavviso" />}
    <Button variant="secondary" onClick={() => setAct('exit')}>Uscita anticipata</Button>
    {c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
    <ConfirmDialog open={act !== null} destructive title={act === 'exit' ? `Uscita anticipata ${role}` : `Preavviso ${role}`}
      summary={act === 'exit' ? <p>Indennità <Money value={hired.earlyExitIndemnityEur} /> (25% delle annate residue {hired.remainingAnnate}, al massimo due stipendi) e stipendio maturato pro rata.</p>
        : <p>Il contratto termina dopo {hired.noticeAnnate} annat{hired.noticeAnnate === 1 ? 'a' : 'e'} di preavviso (mai oltre la scadenza); nessun rinnovo automatico.</p>}
      confirmLabel="Conferma" submitting={c.busy} onCancel={() => setAct(null)}
      onConfirm={() => c.run(`/management/contracts/${hired.contractId}/${act}`, {}, () => { setAct(null); onDone(); })} />
  </div>);
}

// ------------------------------------------------------------------------------------------------ OE-037 progressione
interface Prog { asOf: string; active: boolean; level: number; maxLevel: number; xp: string; vaEur: string; currentThreshold: number; nextThreshold: number | null; xpPerEurVa: number;
  rewards: Array<{ level: number; amountEur: string; paidAt: string | null }>; unlocks: Array<{ player_level: number; production_level: number; warehouse_level: number; office_level: number; reached: boolean }>;
  events: Array<{ eventId: string; source: string; revenueNetEur: string; extCostEur: string; vaEur: string; xp: string; levelAfter: number; at: string }>;
  p2p: { reason: string }; achievements: { active: boolean; reason: string }; rules: string }
export function ProgressionPage() {
  const p = useApi<Prog>('/progression');
  if (p.error && !p.data) return <ErrorState message={p.error.message} onRetry={p.reload} />;
  if (!p.data) return <LoadingState label="Caricamento della progressione" />;
  const d = p.data; const next = d.rewards.find((r) => !r.paidAt && r.level > d.level);
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Progressione e achievement</h1><p className="oe-meta">Situazione al {formatDateTimeUtc(d.asOf)}</p></div></div>
      <div className="oe-grid oe-grid--kpi">
        <KPI label="Livello" value={{ status: 'available', value: `${d.level} / ${d.maxLevel}` }} scope="Mai in discesa" />
        <KPI label="XP" value={{ status: 'available', value: `${Number(d.xp).toLocaleString('it-IT', { maximumFractionDigits: 0 })}${d.nextThreshold !== null ? ` / ${d.nextThreshold.toLocaleString('it-IT')}` : ''}` }} scope={`${d.xpPerEurVa} XP per € di VA`} />
        <KPI label="Valore aggiunto realizzato" value={{ status: 'available', value: <Money value={d.vaEur} /> }} scope="Dall’attivazione" />
        <KPI label="Prossimo premio" value={next ? { status: 'available', value: <Money value={next.amountEur} /> } : { status: 'unavailable', reason: 'Nessun premio residuo' }} scope={next ? `al livello ${next.level}` : undefined} />
      </div>
      <Card title="Percorso di crescita"><strong>Livello {d.level} / {d.maxLevel}</strong>{d.nextThreshold!==null&&d.nextThreshold>d.currentThreshold?<><progress className="oe-trade-progress" max={d.nextThreshold-d.currentThreshold} value={Math.max(0,Math.min(d.nextThreshold-d.currentThreshold,Number(d.xp)-d.currentThreshold))}/><p>XP mancanti al prossimo livello: {Math.max(0,d.nextThreshold-Number(d.xp)).toLocaleString('it-IT')}</p></>:<p>Nessuna soglia successiva indicata.</p>}<div className="oe-trade-grid">{d.unlocks.map(x=><article className="oe-trade-card" key={x.player_level}><strong>Livello {x.player_level}</strong><StatusLabel state={x.reached?'ready':'locked'} label={x.reached?'Raggiunto':'Non raggiunto'}/><span>Produzione L{x.production_level} · Magazzino L{x.warehouse_level} · Uffici L{x.office_level}</span></article>)}</div></Card>
      <Banner tone="info">{d.rules}</Banner>
      <Card title="Ultime consegne con XP">
        {d.events.length === 0 ? <EmptyState title="Nessuna consegna confermata" message="L’XP matura alla consegna B2B confermata (non alla partenza), alle vendite dirette e alle consegne consortili confermate; P2P e movimenti interni non danno XP." />
          : <DataTable caption="Consegne e valore aggiunto" rowId={(x) => x.eventId} rows={d.events} columns={[
            { key: 'a', header: 'Data', render: (x) => formatDateTimeUtc(x.at) }, { key: 's', header: 'Fonte', render: (x) => (x.source === 'b2b' ? 'Consegna B2B confermata' : x.source === 'consortium' ? 'Commessa consortile' : 'Vendita diretta') },
            { key: 'r', header: 'Ricavo netto', align: 'right', render: (x) => <Money value={x.revenueNetEur} /> }, { key: 'e', header: 'Costo esterno', align: 'right', render: (x) => <Money value={x.extCostEur} /> },
            { key: 'v', header: 'VA', align: 'right', render: (x) => <Money value={x.vaEur} /> }, { key: 'x', header: 'XP', align: 'right', render: (x) => x.xp }]} />}
      </Card>
      <div className="oe-grid oe-grid--2">
        <Card title="Premi di livello">
          <DataTable caption="Premi una sola volta, senza XP" rowId={(x) => String(x.level)} rows={d.rewards} columns={[
            { key: 'l', header: 'Livello', render: (x) => x.level }, { key: 'a', header: 'Premio', align: 'right', render: (x) => <Money value={x.amountEur} /> },
            { key: 's', header: 'Stato', render: (x) => (x.paidAt ? <StatusLabel state="completed" label={`Pagato ${formatDateTimeUtc(x.paidAt)}`} /> : <StatusLabel state="locked" label="Da raggiungere" />) }]} />
        </Card>
        <Card title="Sblocchi per livello">
          <DataTable caption="Livelli massimi di produzione, magazzino e uffici" rowId={(x) => String(x.player_level)} rows={d.unlocks} columns={[
            { key: 'p', header: 'Livello giocatore', render: (x) => x.player_level }, { key: 'pr', header: 'Produzione', align: 'right', render: (x) => x.production_level },
            { key: 'w', header: 'Magazzino', align: 'right', render: (x) => x.warehouse_level }, { key: 'o', header: 'Uffici', align: 'right', render: (x) => x.office_level },
            { key: 's', header: 'Stato', render: (x) => (x.reached ? <StatusLabel state="ready" label="Raggiunto" /> : <StatusLabel state="locked" label="Non raggiunto" />) }]} />
        </Card>
      </div>
      <LockedAction label="XP dalle vendite P2P" kind="parameter" reason={d.p2p.reason} />
      <LockedAction label="Achievement per ramo" kind="not_implemented" reason={d.achievements.reason} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ fido revolving
interface RevStatus { active: boolean; terms: { startupBridge?:boolean; rate: number | null; upperBoundEur: string; equityTermEur: string; revenueTermEur: string; capTermEur: string; dscrTermEur: string | null; blocks: Block[] };
  revolving: { grantedEur: string; usedEur: string; availableEur: string; rate: number; interestDueEur: string; reviewAt: string; increaseBlocked: boolean } | null;
  moves: Array<{ kind: string; use: string | null; amountEur: string; at: string }>; eligibleUses: string[]; excludedUses: string[]; unclassified: string[];
  saturation: { active: false; reason: string } | { active: true; threshold: number; blockAfterAnnate: number; planAfterAnnate: number; current: number | null; lastReview: number | null; streak: number; increaseBlocked: boolean; planRequired: boolean; planNote: string | null; planLoanId: string | null; planSince: string | null; reviews: Array<{ seasonNo: number; saturation: number | null; saturated: boolean; streak: number }> } }
const USE: Record<string, string> = { olive_oil_purchase: 'acquisto di olive e olio', fertilizer_phyto: 'concimi e fitofarmaci', packaging: 'packaging', water_energy: 'acqua ed energia', ordinary_maintenance: 'manutenzione ordinaria', transport: 'trasporto', industrial_processing: 'lavorazioni e confezionamento', bulk_transfer: 'travaso in fusti e IBC',
  land_buildings: 'terreni e immobili', machinery: 'macchinari', construction: 'costruzioni', retrofit: 'retrofit', research: 'ricerca e sviluppo', loan_own_share: 'quota propria dei finanziamenti', bank_installments: 'rate bancarie',
  interest_and_restructuring: 'interessi e piani di rientro', taxes: 'imposte', auction_bids: 'rilanci d’asta', deposits: 'depositi' };
export function RevolvingCard() {
  const s = useApi<RevStatus>('/finance/revolving/status');
  const [amount, setAmount] = useState(''); const [open, setOpen] = useState(false); const c = useCommit();
  if (s.error && !s.data) return <ErrorState message={s.error.message} onRetry={s.reload} />;
  if (!s.data) return <LoadingState label="Fido" />;
  const d = s.data; const r = d.revolving;
  return (
    <Card title="Fido operativo">
      {r ? <div className="oe-grid oe-grid--kpi">
        <KPI label="Concesso" value={{ status: 'available', value: <Money value={r.grantedEur} /> }} scope={`tasso ${(r.rate * 100).toFixed(2)}% per annata sull’utilizzato`} />
        <KPI label="Utilizzato" value={{ status: 'available', value: <Money value={r.usedEur} /> }} scope={r.increaseBlocked ? 'Aumenti bloccati alla revisione' : 'Rientro automatico dagli incassi'} />
        <KPI label="Disponibile" value={{ status: 'available', value: <Money value={r.availableEur} /> }} scope="Solo usi ammessi" />
        <KPI label="Interessi dovuti" value={{ status: 'available', value: <Money value={r.interestDueEur} /> }} scope={`revisione ${formatDateTimeUtc(r.reviewAt)}`} />
      </div> : <EmptyState title="Fido non concesso" message={`Massimo concedibile ${d.terms.upperBoundEur} €`} />}
      {d.terms.startupBridge ? <Banner tone="info">Fido ponte iniziale: fino al 10% del patrimonio prudenziale, massimo 10.000 €, entro il cap bancario.</Banner> : null}
      {d.terms.blocks.length ? d.terms.blocks.map((b) => <LockedAction key={b.code} label="Concessione del fido" kind="resource" reason={b.reason} />)
        : <div className="oe-row"><label>Importo concesso (€) <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={d.terms.upperBoundEur} /></label>
          <Button variant="secondary" onClick={()=>setAmount(d.terms.upperBoundEur)}>Usa massimo</Button>
          <Button {...(/^\d+(\.\d{1,2})?$/.test(amount) ? {} : { disabledReason: 'Indica un importo in euro' })} onClick={() => setOpen(true)}>{r ? 'Aumenta il fido' : 'Richiedi il fido'}</Button></div>}
      <p className="oe-meta">Usi ammessi: {d.eligibleUses.map((u) => USE[u] ?? u).join(', ')}. Esclusi: {d.excludedUses.map((u) => USE[u] ?? u).join(', ')}. Da classificare (non ammessi): {d.unclassified.join(', ')}.{d.saturation.active ? '' : ` ${d.saturation.reason}.`}</p>
      {d.saturation.active ? <div className="oe-stack">
        <p>Saturazione {!r || d.saturation.current === null ? '—' : `${(d.saturation.current * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%`} (soglia {(d.saturation.threshold * 100).toLocaleString('it-IT')}% del concesso).
          Misurata alla revisione annuale: raggiungere la soglia non blocca; {d.saturation.blockAfterAnnate} revisioni consecutive sopra soglia bloccano gli aumenti, {d.saturation.planAfterAnnate} innescano il piano di rientro. Revisioni sature consecutive: {d.saturation.streak}.</p>
        {d.saturation.increaseBlocked ? <Banner tone="warning">Aumenti del fido bloccati per saturazione persistente.</Banner> : null}
        {d.saturation.planRequired ? <Banner tone="warning" title="Piano di rientro innescato">{d.saturation.planNote}</Banner> : null}
        {d.saturation.planRequired && !d.saturation.planLoanId ? <SaturationPlan onDone={s.reload} /> : null}
      </div> : null}
      {d.moves.length ? <DataTable caption="Movimenti del fido" rowId={(x) => `${x.at}-${x.kind}-${x.amountEur}`} rows={d.moves} columns={[
        { key: 'a', header: 'Data', render: (x) => formatDateTimeUtc(x.at) }, { key: 'k', header: 'Movimento', render: (x) => ({ draw: 'Utilizzo', repay: 'Rientro dall’incasso', interest: 'Interessi maturati', interest_paid: 'Interessi pagati', plan_conversion: 'Conversione nel piano di rientro' }[x.kind] ?? x.kind) + (x.use ? ` · ${USE[x.use] ?? x.use}` : '') },
        { key: 'v', header: 'Importo', align: 'right', render: (x) => <Money value={x.amountEur} /> }]} /> : null}
      {c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
      <ConfirmDialog open={open} title="Concessione del fido" summary={<p>Fido di <Money value={amount || '0'} />: conta per intero nel cap bancario; interessi solo sull’utilizzato; utilizzo automatico solo per gli usi ammessi.</p>}
        confirmLabel="Conferma" submitting={c.busy} onCancel={() => setOpen(false)} onConfirm={() => c.run('/finance/revolving/grant', { amountEur: amount }, () => { setOpen(false); setAmount(''); s.reload(); })} />
    </Card>
  );
}

interface PlanPv { ok: boolean; blocks: Array<{ code: string; reason: string }>; range: [number, number]; deadlineAt: string | null; defaultAnnate: number; rate: number; principalEur: string; interestDueEur: string; installmentEur: string | null; totalInterestEur: string | null;
  plan: Array<{ n: number; dueAt: string; principalEur: string; interestEur: string; installmentEur: string }>; notes: string[] }
/** Piano di rientro da saturazione (3.5.22.13): l'azienda sceglie la durata nell'intervallo del registro; preventivo e conversione dal server. */
function SaturationPlan({ onDone }: { onDone: () => void }) {
  const [annate, setAnnate] = useState(''); const [open, setOpen] = useState(false); const c = useCommit();
  const n = /^\d{1,2}$/.test(annate) ? Number(annate) : null;
  const pv = useApi<PlanPv>(n === null ? '/finance/revolving/plan' : `/finance/revolving/plan?annate=${n}`, [n]);
  const q = pv.data;
  return (
    <div className="oe-stack">
      <div className="oe-row"><label>Durata del piano (annate{q ? `, ${q.range[0]}–${q.range[1]}` : ''}) <input inputMode="numeric" value={annate} onChange={(e) => setAnnate(e.target.value)} /></label>
        <Button {...(q?.ok ? {} : { disabledReason: q?.blocks.map((b) => b.reason).join('; ') || 'Indica la durata' })} onClick={() => setOpen(true)}>Converti in piano di rientro</Button></div>
      {q?.deadlineAt ? <p><strong>Scegli entro il {formatDateTimeUtc(q.deadlineAt)}</strong>: poi la conversione avviene automaticamente in {q.defaultAnnate} annate sull’utilizzato a quel momento (i rimborsi ricevuti nel frattempo lo riducono).</p> : null}
      {q && n !== null ? <p className="oe-meta">Capitale {q.principalEur} € (utilizzato) · tasso fisso {(q.rate * 100).toLocaleString('it-IT')}% · rata {q.installmentEur ?? '—'} € · interessi del piano {q.totalInterestEur ?? '—'} € · interessi del fido ancora dovuti {q.interestDueEur} €.</p> : null}
      {c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
      <ConfirmDialog open={open} title="Conversione nel piano di rientro" object={`${n ?? ''} annate`} submitting={c.busy}
        summary={<ul>{(q?.notes ?? []).map((x) => <li key={x}>{x}</li>)}</ul>} consequences="La conversione è definitiva: una sola per fido; nessun nuovo utilizzo del fido fino alla chiusura del piano."
        confirmLabel="Converti" onCancel={() => setOpen(false)} onConfirm={() => c.run('/finance/revolving/plan', { annate: n }, () => { setOpen(false); onDone(); })} />
    </div>
  );
}
