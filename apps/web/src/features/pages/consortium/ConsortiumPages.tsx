import { useRef, useState } from 'react';
import { AuditTimeline, ConfirmDialog, DataTable, EmptyState, ErrorState, FormField, KPI, LoadingState, LockedAction, Money, ProgressTimer, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDateTimeUtc } from '../../../ui/format';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';

/**
 * M10-S01 — OE-009 Consorzio, OE-034 Aste consortili, OE-035 Conferimento commesse consortili.
 * Il client non calcola importi né autorizzazioni: preventivi e motivi di blocco arrivano dal server; ogni mutazione ha
 * conferma unica e chiave d'idempotenza stabile per tentativo. Nessun deposito consortile, acquisto collettivo, debito
 * del fondo o votazione operativa.
 */
type Block = { code: string; reason: string };
const errMsg = (e: unknown, f: string) => (e instanceof ApiError ? e.message : f);
const pct = (x: number | null | undefined, d = 2) => (x === null || x === undefined ? '—' : `${(x * 100).toLocaleString('it-IT', { maximumFractionDigits: d })}%`);
function useCommit() {
  const k = useRef(crypto.randomUUID()); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function run<T>(path: string, body: unknown, done: (r: T) => void) {
    setBusy(true); setError(null);
    try { const r = await post<T>(path, body, { 'Idempotency-Key': k.current }); k.current = crypto.randomUUID(); done(r); }
    catch (e) { setError(errMsg(e, 'Operazione non riuscita')); } finally { setBusy(false); }
  }
  return { busy, error, run, setError };
}

// ------------------------------------------------------------------------------------------------ OE-009
interface ConsView {
  asOf: string; cooldownH: number; nonFunctions: string;
  rules: { minMembers: number; creationEur: string; entryFeeMax: string; annualFeeMax: string; boardSize: number; cooldownH: number; treasuryShare: number; failureExtraPenalty: number };
  generation: { blocked: boolean; blocks: Block[] };
  compatibleDistricts: Array<{ districtId: string; localita: string; cultivar: string }>;
  membership: null | { memberId: string; status: string; boardSeat: boolean; isFounder: boolean; admittedAt: string | null; canLeave: boolean; leaveBlocks: Block[]; canWithdraw: boolean };
  consortium: null | { id: string; name: string; localita: string | null; cultivar: string; status: string; level: number; leagueName: string; xp: string; nextLevelXp: number | null; entryFeeEur: string; annualFeeEur: string;
    activeMembers: number; realMembers: number; maxMembers: number; minMembers: number; board: { size: number; filled: number; initialized: boolean; vacancyRule: string | null };
    fund: { cashEur: string; lockedEur: string; freeEur: string }; iAmCouncillor: boolean };
  members?: Array<{ memberId: string; companyId: string; name: string; status: string; boardSeat: boolean; isFounder: boolean; admittedAt: string | null; requestedAt: string; entryFeeEur: string; me: boolean;
    reliability: { promisedUnits: number; deliveredUnits: number; failedUnits: number } }>;
  dues?: Array<{ seasonNo: number; amountEur: string; status: string }>;
  fundMoves?: Array<{ kind: string; company: string | null; amountEur: string; cashAfter: string; lockedAfter: string; at: string }>;
  log?: Array<{ at: string; kind: string; company: string | null; detail: Record<string, unknown> }>;
}
const STATUS: Record<string, string> = { forming: 'In costituzione', active: 'Attivo', inactive: 'Inattivo (membri reali insufficienti)' };
const MOVE: Record<string, string> = { entry_fee: 'Quota d’ingresso', annual_fee: 'Quota annuale', guarantee_lock: 'Garanzia vincolata', guarantee_release: 'Garanzia liberata', guarantee_forfeit: 'Garanzia persa', contract_share: 'Quota del fondo da commessa' };
const LOG: Record<string, string> = { created: 'Costituzione', join_requested: 'Richiesta di adesione', join_admitted: 'Ammissione', join_rejected: 'Richiesta respinta', join_withdrawn: 'Richiesta ritirata', left: 'Uscita',
  status: 'Cambio di stato', bid: 'Offerta', bid_outbid: 'Offerta superata', awarded: 'Aggiudicazione', auction_unawarded: 'Asta non aggiudicata', contribution: 'Conferimento', covered: 'Copertura integrale',
  dispatched: 'Partenza', delivered: 'Consegna confermata', failed: 'Commessa fallita', due_unpaid: 'Quota annuale arretrata' };

export function ConsortiumPage() {
  const v = useApi<ConsView>('/consortium');
  const list = useApi<{ consortia: Array<{ id: string; name: string; localita: string | null; cultivar: string; status: string; level: number; leagueName: string; members: number; maxMembers: number; entryFeeEur: string; annualFeeEur: string; canJoin: boolean; joinBlocks: Block[] }> }>('/consortium/list');
  const { refresh } = useSession();
  const [dlg, setDlg] = useState<null | { kind: 'create' } | { kind: 'join'; id: string; name: string } | { kind: 'leave' } | { kind: 'withdraw' } | { kind: 'decide'; memberId: string; name: string; accept: boolean } | { kind: 'dues' }>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const done = (t: string) => { setDlg(null); setMsg(t); v.reload(); list.reload(); void refresh(); };
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Caricamento del consorzio" />;
  const d = v.data; const c = d.consortium; const m = d.membership;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Consorzio</h1><p className="oe-meta">Situazione al {formatDateTimeUtc(d.asOf)} · una sola adesione per azienda</p></div>
        {c ? <div className="oe-row"><Link to="/consorzio/aste">Aste collettive</Link></div> : null}</div>
      {msg ? <Banner tone="success">{msg}</Banner> : null}
      {!m ? (
        <>
          <Card title="Nessuna adesione">
            <p>Il consorzio partecipa alle commesse collettive della sua cultivar; aderire è facoltativo. Costituzione <Money value={d.rules.creationEur} /> (costo del fondatore, non conferita al fondo), quote d’ingresso fino a <Money value={d.rules.entryFeeMax} /> e annuali fino a <Money value={d.rules.annualFeeMax} />, attivo con {d.rules.minMembers} membri reali, consiglio di {d.rules.boardSize}.</p>
            {d.cooldownH > 0 ? <Banner tone="warning">Nuova adesione possibile tra {d.cooldownH.toLocaleString('it-IT')} h reali (attesa dopo l’uscita).</Banner> : null}
            {d.compatibleDistricts.length === 0 ? <LockedAction label="Costituisci un consorzio" kind="resource" reason="Servono un appezzamento o una sede industriale attiva nel distretto del consorzio." />
              : <Button onClick={() => setDlg({ kind: 'create' })}>Costituisci un consorzio</Button>}
          </Card>
          <Card title="Consorzi del mondo">
            {!list.data ? <LoadingState label="Elenco dei consorzi" /> : list.data.consortia.length === 0 ? <EmptyState title="Nessun consorzio" message="Nessun consorzio costituito: puoi fondarne uno nel distretto in cui operi." />
              : <DataTable caption="Consorzi e requisiti di adesione" rowId={(x) => x.id} rows={list.data.consortia} columns={[
                { key: 'n', header: 'Consorzio', render: (x) => <strong>{x.name}</strong> }, { key: 'd', header: 'Distretto', render: (x) => `${x.localita ?? ''} · ${x.cultivar}` },
                { key: 's', header: 'Stato', render: (x) => STATUS[x.status] ?? x.status }, { key: 'l', header: 'Livello', render: (x) => `${x.level} · ${x.leagueName}` },
                { key: 'm', header: 'Membri', align: 'right', render: (x) => `${x.members}/${x.maxMembers}` }, { key: 'f', header: 'Quote', align: 'right', render: (x) => <><Money value={x.entryFeeEur} /> + <Money value={x.annualFeeEur} />/annata</> },
                { key: 'a', header: 'Adesione', render: (x) => x.canJoin ? <Button variant="secondary" onClick={() => setDlg({ kind: 'join', id: x.id, name: x.name })}>Chiedi adesione</Button> : <span className="oe-meta">{x.joinBlocks.map((b) => b.reason).join('; ')}</span> }]} />}
          </Card>
        </>
      ) : c ? (
        <>
          <div className="oe-grid oe-grid--kpi">
            <KPI label="Consorzio" value={{ status: 'available', value: c.name }} scope={`${c.localita ?? ''} · ${c.cultivar}`} />
            <KPI label="Livello e lega" value={{ status: 'available', value: `${c.level} · ${c.leagueName}` }} scope={`XP ${Number(c.xp).toLocaleString('it-IT', { maximumFractionDigits: 0 })}${c.nextLevelXp !== null ? ` / ${c.nextLevelXp.toLocaleString('it-IT')}` : ''}`} />
            <KPI label="Membri" value={{ status: 'available', value: `${c.activeMembers}/${c.maxMembers}` }} scope={`${c.realMembers} reali, minimo ${c.minMembers}`} />
            <KPI label="Fondo libero" value={{ status: 'available', value: <Money value={c.fund.freeEur} /> }} scope="Cassa − garanzie vincolate" />
          </div>
          <div className="oe-row"><StatusLabel state={c.status === 'active' ? 'ready' : 'locked'} label={STATUS[c.status] ?? c.status} />
            {m.status === 'pending' ? <StatusLabel state="running" label="Richiesta in attesa di un consigliere" /> : null}
            {m.boardSeat ? <StatusLabel state="ready" label="Consigliere" /> : null}{m.isFounder ? <StatusLabel state="ready" label="Fondatore" /> : null}</div>
          {d.generation.blocked ? <Banner tone="warning" title="Commesse collettive non ancora generate">{d.generation.blocks.map((b) => b.reason).join(' · ')}</Banner> : null}
          <Card title="Soci e consiglio" actions={m.status === 'active' ? (m.canLeave ? <Button variant="secondary" onClick={() => setDlg({ kind: 'leave' })}>Esci dal consorzio</Button>
            : <span className="oe-meta">Uscita non disponibile: {m.leaveBlocks.map((b) => b.reason).join('; ')}</span>) : m.canWithdraw ? <Button variant="secondary" onClick={() => setDlg({ kind: 'withdraw' })}>Ritira la richiesta</Button> : null}>
            <p className="oe-meta">Consiglio {c.board.filled}/{c.board.size}; nessuna votazione ordinaria: i consiglieri ammettono i membri e presentano le offerte. {c.board.vacancyRule ?? ''}</p>
            <DataTable caption="Soci, ruoli e affidabilità dei conferimenti" rowId={(x) => x.memberId} rows={d.members ?? []} columns={[
              { key: 'n', header: 'Azienda', render: (x) => <>{x.name}{x.me ? ' (tu)' : ''}</> },
              { key: 'r', header: 'Ruolo', render: (x) => x.status === 'pending' ? 'Richiesta in attesa' : [x.isFounder ? 'Fondatore' : null, x.boardSeat ? 'Consigliere' : 'Socio'].filter(Boolean).join(' · ') },
              { key: 'a', header: 'Ammissione', render: (x) => x.admittedAt ? formatDateTimeUtc(x.admittedAt) : `richiesta ${formatDateTimeUtc(x.requestedAt)}` },
              { key: 'y', header: 'Unità promesse / consegnate / fallite', align: 'right', render: (x) => `${x.reliability.promisedUnits} / ${x.reliability.deliveredUnits} / ${x.reliability.failedUnits}` },
              { key: 'd', header: 'Decisione', render: (x) => x.status === 'pending' && c.iAmCouncillor ? <div className="oe-row"><Button variant="secondary" onClick={() => setDlg({ kind: 'decide', memberId: x.memberId, name: x.name, accept: true })}>Ammetti</Button>
                <Button variant="secondary" onClick={() => setDlg({ kind: 'decide', memberId: x.memberId, name: x.name, accept: false })}>Respingi</Button></div> : x.status === 'pending' ? <span className="oe-meta">Decide un consigliere</span> : null }]} />
          </Card>
          <Card title="Fondo cassa">
            <p>Cassa <Money value={c.fund.cashEur} /> · vincolato da garanzie <Money value={c.fund.lockedEur} /> · libero <Money value={c.fund.freeEur} />. Il fondo è separato dalle aziende, non può indebitarsi né diventare negativo. Quote: ingresso <Money value={c.entryFeeEur} />, annuale <Money value={c.annualFeeEur} /> (alla chiusura d’annata).</p>
            {(d.dues ?? []).some((x) => x.status === 'unpaid') ? <div className="oe-row"><Banner tone="warning">Quote annuali arretrate: {(d.dues ?? []).filter((x) => x.status === 'unpaid').map((x) => `annata ${x.seasonNo}`).join(', ')}.</Banner><Button onClick={() => setDlg({ kind: 'dues' })}>Salda le quote</Button></div> : null}
            <p className="oe-meta">Le donazioni volontarie al fondo appartengono alla tranche successiva (OE-093).</p>
            <DataTable caption="Movimenti del fondo" rowId={(x) => `${x.at}-${x.kind}-${x.amountEur}`} rows={d.fundMoves ?? []} emptyMessage="Nessun movimento" columns={[
              { key: 'a', header: 'Data', render: (x) => formatDateTimeUtc(x.at) }, { key: 'k', header: 'Movimento', render: (x) => MOVE[x.kind] ?? x.kind }, { key: 'c', header: 'Azienda', render: (x) => x.company ?? '—' },
              { key: 'm', header: 'Importo', align: 'right', render: (x) => <Money value={x.amountEur} /> }, { key: 's', header: 'Cassa dopo', align: 'right', render: (x) => <Money value={x.cashAfter} /> }, { key: 'l', header: 'Vincolato dopo', align: 'right', render: (x) => <Money value={x.lockedAfter} /> }]} />
          </Card>
          <Card title="Registro trasparente">
            <AuditTimeline events={(d.log ?? []).map((l, i) => ({ id: `${l.at}-${i}`, at: l.at, actor: l.company ?? 'Consorzio', description: `${LOG[l.kind] ?? l.kind}${describeLog(l.detail)}` }))} emptyMessage="Nessun evento" />
          </Card>
          <LockedAction label="Licenze e specialisti" kind="not_implemented" reason="Aste di licenze e specialisti, slot e bonus: tranche M10-S02 (OE-036)." />
        </>
      ) : null}
      <Card><p className="oe-meta">{d.nonFunctions}</p></Card>
      {dlg?.kind === 'create' ? <CreateDialog districts={d.compatibleDistricts} onClose={() => setDlg(null)} onDone={() => done('Consorzio costituito: sei fondatore e consigliere.')} /> : null}
      {dlg?.kind === 'join' ? <JoinDialog id={dlg.id} name={dlg.name} onClose={() => setDlg(null)} onDone={() => done('Richiesta inviata: la quota d’ingresso è prenotata fino alla decisione di un consigliere.')} /> : null}
      {dlg && dlg.kind !== 'create' && dlg.kind !== 'join' ? <SimpleAction dlg={dlg} memberId={m?.memberId ?? ''} onClose={() => setDlg(null)} onDone={done} /> : null}
    </div>
  );
}
function describeLog(d: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof d.discount === 'number') parts.push(`sconto ${pct(d.discount)}`);
  if (typeof d.guaranteeEur === 'string') parts.push(`garanzia € ${Number(d.guaranteeEur).toLocaleString('it-IT', { minimumFractionDigits: 2 })}`);
  if (typeof d.units === 'number') parts.push(`${d.units} unità`);
  if (typeof d.to === 'string') parts.push(`→ ${STATUS[d.to] ?? d.to}`);
  if (typeof d.guaranteeLostEur === 'string') parts.push(`garanzia persa € ${Number(d.guaranteeLostEur).toLocaleString('it-IT', { minimumFractionDigits: 2 })}`);
  if (d.antiSnipe === true) parts.push('proroga anti-snipe');
  return parts.length ? ` — ${parts.join(', ')}` : '';
}
function CreateDialog({ districts, onClose, onDone }: { districts: ConsView['compatibleDistricts']; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(''); const [district, setDistrict] = useState(districts[0]?.districtId ?? ''); const [entry, setEntry] = useState('0'); const [annual, setAnnual] = useState('0');
  const [q, setQ] = useState<{ ok: boolean; blocks: Block[]; creationEur: string; entryFeeEur: string; annualFeeEur: string; cultivar: string | null; notes: string } | null>(null); const [key, setKey] = useState(''); const c = useCommit();
  const body = { name, districtId: district, entryFeeEur: entry || '0', annualFeeEur: annual || '0' }; const k = JSON.stringify(body);
  if (key !== k) { setKey(k); setQ(null); if (/^\d+(\.\d{1,2})?$/.test(body.entryFeeEur) && /^\d+(\.\d{1,2})?$/.test(body.annualFeeEur) && name.length > 0) void post<typeof q>('/consortium/create/preview', body).then(setQ).catch((e) => c.setError(errMsg(e, 'Preventivo non disponibile'))); }
  const summary = (<div className="oe-stack">
    <FormField label="Nome del consorzio" value={name} onChange={setName} help="3–60 caratteri, unico nel mondo" />
    <label>Distretto e cultivar <select value={district} onChange={(e) => setDistrict(e.target.value)}>{districts.map((x) => <option key={x.districtId} value={x.districtId}>{x.localita} · {x.cultivar}</option>)}</select></label>
    <FormField label="Quota d’ingresso" value={entry} onChange={setEntry} unit="€" inputMode="decimal" help="Irreversibile, versata nel fondo all’ammissione" />
    <FormField label="Quota annuale" value={annual} onChange={setAnnual} unit="€" inputMode="decimal" help="Alla chiusura di ogni annata; le quote non sono modificabili" />
    {!q ? <p className="oe-meta">Inserisci nome e quote per il preventivo.</p> : <QuoteSummary state={q.ok ? 'ready' : 'unavailable'} reason={q.blocks.map((b) => b.reason).join('; ')} lines={[
      { label: 'Costituzione (costo del fondatore, non entra nel fondo)', amount: q.creationEur }, { label: 'Quota d’ingresso dei nuovi membri', amount: q.entryFeeEur }, { label: 'Quota annuale per membro', amount: q.annualFeeEur }]} />}
    {q ? <p className="oe-meta">{q.notes}</p> : null}
  </div>);
  return (<>{c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
    <ConfirmDialog open title="Costituisci un consorzio" summary={summary} confirmLabel="Costituisci" submitting={c.busy}
      confirmDisabledReason={!q ? 'Preventivo non disponibile' : !q.ok ? q.blocks.map((b) => b.reason).join('; ') : undefined}
      onCancel={onClose} onConfirm={() => c.run('/consortium', body, onDone)} /></>);
}
function JoinDialog({ id, name, onClose, onDone }: { id: string; name: string; onClose: () => void; onDone: () => void }) {
  const q = useApi<{ ok: boolean; blocks: Block[]; entryFeeEur: string; annualFeeEur: string; members: number; maxMembers: number; notes: string }>(`/consortium/${id}/join`); const c = useCommit();
  const summary = !q.data ? <LoadingState label="Requisiti di adesione" /> : (<div className="oe-stack"><QuoteSummary state={q.data.ok ? 'ready' : 'unavailable'} reason={q.data.blocks.map((b) => b.reason).join('; ')} lines={[
    { label: 'Quota d’ingresso (prenotata ora)', amount: q.data.entryFeeEur }, { label: 'Quota annuale', amount: q.data.annualFeeEur }, { label: `Membri ${q.data.members}/${q.data.maxMembers}` }]} /><p className="oe-meta">{q.data.notes}</p></div>);
  return (<>{c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
    <ConfirmDialog open title={`Adesione a ${name}`} summary={summary} confirmLabel="Invia la richiesta" submitting={c.busy}
      confirmDisabledReason={!q.data ? 'Requisiti in caricamento' : !q.data.ok ? q.data.blocks.map((b) => b.reason).join('; ') : undefined}
      onCancel={onClose} onConfirm={() => c.run(`/consortium/${id}/join`, {}, onDone)} /></>);
}
function SimpleAction({ dlg, memberId, onClose, onDone }: { dlg: { kind: 'leave' } | { kind: 'withdraw' } | { kind: 'decide'; memberId: string; name: string; accept: boolean } | { kind: 'dues' }; memberId: string; onClose: () => void; onDone: (t: string) => void }) {
  const c = useCommit();
  const cfg = dlg.kind === 'leave' ? { title: 'Esci dal consorzio', text: 'Le quote versate e le donazioni restano al fondo. Un seggio di consigliere lasciato resta vacante (successione straordinaria non ancora approvata). Nuova adesione dopo l’attesa prevista.', path: '/consortium/leave', body: {}, ok: 'Sei uscito dal consorzio.', destructive: true }
    : dlg.kind === 'withdraw' ? { title: 'Ritira la richiesta', text: 'La prenotazione della quota d’ingresso è liberata.', path: `/consortium/requests/${memberId}/withdraw`, body: {}, ok: 'Richiesta ritirata.', destructive: false }
    : dlg.kind === 'dues' ? { title: 'Salda le quote arretrate', text: 'Pagamento dalla liquidità propria (il fido non è ammesso); l’importo entra nel fondo.', path: '/consortium/dues/pay', body: {}, ok: 'Quote saldate.', destructive: false }
    : { title: dlg.accept ? `Ammetti ${dlg.name}` : `Respingi ${dlg.name}`, text: dlg.accept ? 'La quota d’ingresso prenotata entra nel fondo; il nuovo socio può conferire alle commesse aggiudicate.' : 'La prenotazione della quota del richiedente è liberata.', path: `/consortium/requests/${dlg.memberId}/decision`, body: { accept: dlg.accept }, ok: dlg.accept ? 'Membro ammesso.' : 'Richiesta respinta.', destructive: !dlg.accept };
  return (<>{c.error ? <Banner tone="danger" role="alert">{c.error}</Banner> : null}
    <ConfirmDialog open title={cfg.title} summary={<p>{cfg.text}</p>} confirmLabel="Conferma" destructive={cfg.destructive} submitting={c.busy} onCancel={onClose} onConfirm={() => c.run(cfg.path, cfg.body, () => onDone(cfg.ok))} /></>);
}

// ------------------------------------------------------------------------------------------------ OE-034
interface ContractRow { id: string; origin: string; cultivar: string; league: number; product: string; kind: string; formatId: string | null; containerFormat: string | null; minQ: number; unitLabel: string; unitSize: string; units: number; vbaseEur: string;
  publishedAt: string; auctionEndsAt: string; extendedMin: number; deadlineAt: string; status: string; winningDiscount: number | null; guaranteeEur: string | null; blockedReason: string | null;
  bestDiscount: number | null; bestConsortium: string | null; leading: boolean; eligible: boolean; coveredUnits: number }
const CSTATUS: Record<string, string> = { auction: 'In asta', unawarded: 'Non aggiudicata', awarded: 'Aggiudicata: conferimenti aperti', covered: 'Coperta', dispatched: 'Partita', delivered: 'Consegnata', failed: 'Fallita' };
const LEAGUES = ['Bronze', 'Silver', 'Gold', 'Platinum'];
const spec = (c: Pick<ContractRow, 'product' | 'kind' | 'formatId' | 'containerFormat' | 'cultivar' | 'minQ'>) => `${c.product === 'OIL' ? 'Olio' : c.product === 'TABLE_OLIVES' ? 'Olive da mensa' : 'Olive fresche'} ${c.cultivar} · ${c.kind === 'pack' ? `confezionato ${c.formatId}` : c.kind === 'bulk' ? `sfuso in ${c.containerFormat}` : 'fresco'} · Q ≥ ${c.minQ}`;
export function ConsortiumAuctionsPage() {
  const v = useApi<{ asOf: string; generation: { blocked: boolean; blocks: Block[] }; myConsortiumId: string | null; iAmCouncillor: boolean; contracts: ContractRow[] }>('/consortium/contracts');
  const [bid, setBid] = useState<ContractRow | null>(null); const [msg, setMsg] = useState<string | null>(null);
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Caricamento delle aste" />;
  const d = v.data; const open = d.contracts.filter((c) => c.status === 'auction'); const mine = d.contracts.filter((c) => c.status !== 'auction');
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Aste consortili</h1><p className="oe-meta">Situazione al {formatDateTimeUtc(d.asOf)} · solo i consiglieri offrono; offerte non revocabili</p></div><Link to="/consorzio">Torna al consorzio</Link></div>
      {msg ? <Banner tone="success">{msg}</Banner> : null}
      {d.generation.blocked ? <Banner tone="warning" title="Nessuna nuova commessa in produzione">{d.generation.blocks.map((b) => b.reason).join(' · ')}</Banner> : null}
      {!d.myConsortiumId ? <LockedAction label="Offerte" kind="permission" reason="Le commesse pubbliche sono accessibili solo ai consorzi: aderisci o costituisci un consorzio." remedyHref="/consorzio" remedyLabel="Vai al consorzio" /> : null}
      <Card title="Commesse in asta">
        {open.length === 0 ? <EmptyState title="Nessuna asta aperta" message={d.generation.blocked ? 'La generazione delle commesse è sospesa fino all’approvazione dei parametri indicati.' : 'Nessuna commessa compatibile in questo momento.'} />
          : <DataTable caption="Commesse in asta (valore prima della quantità)" rowId={(x) => x.id} rows={open} columns={[
            { key: 'v', header: 'Valore base', align: 'right', render: (x) => <Money value={x.vbaseEur} /> },
            { key: 's', header: 'Commessa', render: (x) => <>{spec(x)} · {x.units} {x.unitLabel}{x.origin === 'test_fixture' ? <span className="oe-badge oe-badge--warning" style={{ marginLeft: 6 }}>Commessa di prova</span> : null}</> },
            { key: 'l', header: 'Lega', render: (x) => LEAGUES[x.league - 1] },
            { key: 'b', header: 'Migliore sconto', align: 'right', render: (x) => x.bestDiscount === null ? '—' : <>{pct(x.bestDiscount)}{x.leading ? ' (tuo consorzio)' : x.bestConsortium ? ` · ${x.bestConsortium}` : ''}</> },
            { key: 't', header: 'Chiusura', render: (x) => <ProgressTimer startIso={x.publishedAt} endIso={x.auctionEndsAt} label={`Chiusura asta${x.extendedMin ? ` (+${x.extendedMin} min anti-snipe)` : ''}`} /> },
            { key: 'a', header: 'Offerta', render: (x) => !d.iAmCouncillor ? <span className="oe-meta">Solo consiglieri</span> : !x.eligible ? <span className="oe-meta">Cultivar o lega diversa</span>
              : x.leading ? <StatusLabel state="ready" label="In testa" /> : <Button onClick={() => setBid(x)}>Presenta offerta</Button> }]} />}
      </Card>
      <Card title="Commesse del mio consorzio">
        {mine.length === 0 ? <EmptyState title="Nessuna commessa aggiudicata" /> : <DataTable caption="Commesse aggiudicate e storico" rowId={(x) => x.id} rows={mine} columns={[
          { key: 's', header: 'Commessa', render: (x) => <Link to={`/consorzio/commesse/${x.id}`}>{spec(x)}</Link> }, { key: 'st', header: 'Stato', render: (x) => CSTATUS[x.status] ?? x.status },
          { key: 'd', header: 'Sconto', align: 'right', render: (x) => pct(x.winningDiscount) }, { key: 'g', header: 'Garanzia', align: 'right', render: (x) => <Money value={x.guaranteeEur} /> },
          { key: 'c', header: 'Copertura', align: 'right', render: (x) => `${x.coveredUnits}/${x.units} ${x.unitLabel}` }, { key: 'dl', header: 'Scadenza', render: (x) => formatDateTimeUtc(x.deadlineAt) }]} />}
      </Card>
      {bid ? <BidDialog c={bid} onClose={() => setBid(null)} onDone={(t) => { setBid(null); setMsg(t); v.reload(); }} /> : null}
    </div>
  );
}
interface BidQ { discount: number; minDiscount: number; maxDiscount: number; bestDiscount: number | null; guaranteeEur: string; netRevenueEur: string; fund: { freeEur: string } | null; endsAt: string; ok: boolean; blocks: Block[]; notes: string }
function BidDialog({ c, onClose, onDone }: { c: ContractRow; onClose: () => void; onDone: (t: string) => void }) {
  const [txt, setTxt] = useState(''); const [q, setQ] = useState<BidQ | null>(null); const [key, setKey] = useState<string | null>(null); const k = useCommit();
  const d = txt.trim() === '' ? null : Number(txt.replace(',', '.')) / 100;
  const qk = String(d);
  if (key !== qk) { setKey(qk); setQ(null); if (d === null || (Number.isFinite(d) && d > 0 && d < 1)) void post<BidQ>(`/consortium/contracts/${c.id}/bid/preview`, d === null ? {} : { discount: Number(d.toFixed(6)) }).then(setQ).catch((e) => k.setError(errMsg(e, 'Preventivo non disponibile'))); }
  const summary = (<div className="oe-stack">
    <p>{spec(c)} · {c.units} {c.unitLabel} · valore base <Money value={c.vbaseEur} /></p>
    <FormField label="Sconto offerto" value={txt} onChange={setTxt} unit="%" inputMode="decimal" help={q ? `Minimo ${pct(q.minDiscount)}, massimo ${pct(q.maxDiscount)}; vuoto = minimo` : undefined} />
    {!q ? <LoadingState label="Preventivo dell’offerta" /> : <QuoteSummary state={q.ok ? 'ready' : 'unavailable'} reason={q.blocks.map((b) => b.reason).join('; ')} lines={[
      { label: `Sconto ${pct(q.discount)}${q.bestDiscount !== null ? ` (migliore attuale ${pct(q.bestDiscount)})` : ''}` }, { label: 'Garanzia vincolata nel fondo (valore base × (sconto + penale aggiuntiva))', amount: q.guaranteeEur },
      { label: 'Fondo libero', amount: q.fund?.freeEur ?? null }, { label: 'Ricavo netto se eseguita', amount: q.netRevenueEur }]} />}
    {q ? <p className="oe-meta">{q.notes}</p> : null}
  </div>);
  return (<>{k.error ? <Banner tone="danger" role="alert">{k.error}</Banner> : null}
    <ConfirmDialog open title="Offerta del consiglio" object="Commessa consortile" summary={summary} confirmLabel="Presenta offerta irrevocabile" submitting={k.busy}
      confirmDisabledReason={!q ? 'Preventivo in caricamento' : !q.ok ? q.blocks.map((b) => b.reason).join('; ') : undefined}
      onCancel={onClose} onConfirm={() => k.run(`/consortium/contracts/${c.id}/bid`, { discount: q!.discount, expectedGuaranteeEur: q!.guaranteeEur }, () => onDone(`Offerta registrata: sconto ${pct(q!.discount)}, garanzia vincolata.`))} /></>);
}

// ------------------------------------------------------------------------------------------------ OE-035
interface Detail { contract: ContractRow & { revenueEur: string | null; treasuryEur: string | null }; mine: boolean; coverage: { units: number; reservedUnits: number; consumedUnits: number; missingUnits: number };
  contributions: Array<{ id: string; member: string; me: boolean; units: number; quantity: string; status: string; revenueEur: string | null; createdAt: string }>;
  myLots: Array<{ lotId: string; q: number; formatLabel: string | null; quantity: string; free: string; maxUnits: number; compatible: boolean; blocks: Block[] }>;
  canContribute: boolean; blocks: Block[]; outcome: null | { failed: boolean; guaranteeLostEur: string | null; note: string }; rules: string }
const XSTATUS: Record<string, string> = { reserved: 'Riservato (vincolante)', consumed: 'Partito', released: 'Liberato' };
export function ConsortiumContractPage() {
  const { path } = useRouter();
  const id = path.split('/').filter(Boolean).at(-1) ?? '';
  const v = useApi<Detail>(`/consortium/contracts/${id}`);
  const [pick, setPick] = useState<Detail['myLots'][number] | null>(null); const [msg, setMsg] = useState<string | null>(null);
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Caricamento della commessa" />;
  const d = v.data; const c = d.contract;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Conferimento commessa consortile</h1><p className="oe-meta">{spec(c)} · {CSTATUS[c.status] ?? c.status}{c.origin === 'test_fixture' ? ' · commessa di prova' : ''}</p></div><Link to="/consorzio/aste">Torna alle aste</Link></div>
      {msg ? <Banner tone="success">{msg}</Banner> : null}
      <div className="oe-grid oe-grid--kpi">
        <KPI label="Valore base" value={{ status: 'available', value: <Money value={c.vbaseEur} /> }} scope={`Sconto ${pct(c.winningDiscount)}`} />
        <KPI label="Garanzia vincolata" value={{ status: c.guaranteeEur ? 'available' : 'unavailable', value: <Money value={c.guaranteeEur} />, reason: 'Non aggiudicata' }} scope="Persa per intero se la commessa fallisce" />
        <KPI label="Copertura" value={{ status: 'available', value: `${d.coverage.reservedUnits + d.coverage.consumedUnits}/${d.coverage.units} ${c.unitLabel}` }} scope={`Mancano ${d.coverage.missingUnits}`} />
        <KPI label="Scadenza" value={{ status: 'available', value: formatDateTimeUtc(c.deadlineAt) }} scope="Nessuna partenza parziale" />
      </div>
      {d.outcome?.failed ? <Banner tone="danger" title="Commessa fallita">Garanzia persa <Money value={d.outcome.guaranteeLostEur} />. {d.outcome.note}</Banner> : null}
      {c.blockedReason ? <Banner tone="warning">{c.blockedReason}</Banner> : null}
      <Banner tone="info">{d.rules}</Banner>
      <Card title="Conferimenti dei soci">
        <DataTable caption="Quantità promesse e stato" rowId={(x) => x.id} rows={d.contributions} emptyMessage="Nessun conferimento" columns={[
          { key: 'm', header: 'Socio', render: (x) => <>{x.member}{x.me ? ' (tu)' : ''}</> }, { key: 'u', header: 'Unità', align: 'right', render: (x) => `${x.units} ${c.unitLabel}` },
          { key: 's', header: 'Stato', render: (x) => XSTATUS[x.status] ?? x.status }, { key: 'r', header: 'Quota di ricavo', align: 'right', render: (x) => <Money value={x.revenueEur} reason="Alla partenza" /> },
          { key: 'a', header: 'Data', render: (x) => formatDateTimeUtc(x.createdAt) }]} />
      </Card>
      <Card title="I miei lotti compatibili">
        {!d.canContribute ? <LockedAction label="Conferisci" kind="permission" reason={d.blocks.map((b) => b.reason).join('; ')} />
          : d.myLots.length === 0 ? <EmptyState title="Nessun lotto del prodotto richiesto" message="Servono lotti della cultivar e del formato richiesti, in un sito del distretto del consorzio." />
          : <DataTable caption="Lotti del tuo sito" rowId={(x) => x.lotId} rows={d.myLots} columns={[
            { key: 'f', header: 'Formato', render: (x) => x.formatLabel ?? '—' }, { key: 'q', header: 'Q', align: 'right', render: (x) => x.q.toLocaleString('it-IT') },
            { key: 'l', header: 'Libero', align: 'right', render: (x) => Number(x.free).toLocaleString('it-IT') }, { key: 'm', header: 'Unità conferibili', align: 'right', render: (x) => x.maxUnits },
            { key: 'a', header: 'Conferimento', render: (x) => x.compatible && x.maxUnits > 0 ? <Button variant="secondary" onClick={() => setPick(x)}>Conferisci</Button> : <span className="oe-meta">{x.blocks.map((b) => b.reason).join('; ') || 'Nessuna unità conferibile'}</span> }]} />}
      </Card>
      {pick ? <ContributeDialog c={c} lot={pick} onClose={() => setPick(null)} onDone={(t) => { setPick(null); setMsg(t); v.reload(); }} /> : null}
    </div>
  );
}
function ContributeDialog({ c, lot, onClose, onDone }: { c: Detail['contract']; lot: Detail['myLots'][number]; onClose: () => void; onDone: (t: string) => void }) {
  const [units, setUnits] = useState('1'); const k = useCommit();
  const n = Number(units); const valid = Number.isInteger(n) && n >= 1 && n <= lot.maxUnits;
  return (<>{k.error ? <Banner tone="danger" role="alert">{k.error}</Banner> : null}
    <ConfirmDialog open title="Conferimento vincolante" object={spec(c)} confirmLabel="Autorizza conferimento vincolante" submitting={k.busy}
      summary={<div className="oe-stack"><FormField label="Unità da conferire" value={units} onChange={setUnits} unit={c.unitLabel} inputMode="numeric" help={`Da 1 a ${lot.maxUnits}; unità logistiche intere`} error={valid ? null : 'Numero di unità non valido'} />
        <p>La merce resta nel tuo sito, riservata fino alla partenza integrale. Il conferimento non è revocabile; se la commessa fallisce la riserva è liberata senza penali individuali.</p></div>}
      confirmDisabledReason={valid ? undefined : 'Numero di unità non valido'} onCancel={onClose}
      onConfirm={() => k.run(`/consortium/contracts/${c.id}/contributions`, { lotId: lot.lotId, units: n }, () => onDone(`Conferite ${n} unità: riserva vincolante registrata.`))} /></>);
}
