import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, ErrorState, FormField, KPI, LoadingState, LockedAction, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDateTimeUtc, formatMoney } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';

/**
 * M11-S01 — OE-038 Profilo e modalità vacanza, con OE-096 Rientro come stato incorporato (anteprima dell'esito).
 * Tutti i dati e i motivi di blocco arrivano dal server; il client non calcola budget, guardie né perdite. L'attivazione
 * della vacanza resta bloccata lato server finché il congelamento per azienda non è approvato: nessun pulsante finto.
 */
type Block = { code: string; reason: string };
interface Guard { code: string; label: string; ok: boolean; count: number; detail: string | null }
interface Account {
  asOf: string;
  user: { displayName: string; email: string; timezone: string; status: string; createdAt: string; lastAccessAt: string | null };
  company: { name: string; status: string; createdAt: string; sites: Array<{ district: string | null; hq: boolean; status: string; tenure: string }> };
  plan: { current: 'base' | 'premium'; premium: { purchasable: boolean; reason: string }; monthEur: number; yearEur: number; trialDays: number; premiumScope: string };
  sessions: Array<{ id: string; createdAt: string; expiresAt: string; revokedAt: string | null; active: boolean; current: boolean; device: string | null; ip: string | null }>;
  inactivity: { thresholdDays: number; noticeDays: number[]; lastAccessAt: string | null; inactiveDays: number | null; noticesDue: number[]; nextNoticeAt: string | null; thresholdAt: string | null;
    noticeChannel: { active: boolean; reason: string }; deletion: { active: boolean; reason: string }; rule: string };
  vacation: { status: string; budget: { maxDays: number; budgetDays: number; periodDays: number; usedDays: number; remainingDays: number }; guards: Guard[]; eligible: boolean;
    activation: { allowed: boolean; blocks: Block[] }; automaticActions: { ordinaryListingsToWithdraw: number; nonContractualReservationsToRelease: number };
    freeze: { scope: string[]; rules: string[] }; councillor: string | null;
    returnPreview: { foodWriteOff: Array<{ product: string; location: string; lots: number; quantity: string; unit: string; historicalCostEur: string }>; foodWriteOffEur: string;
      retained: Array<{ product: string; lots: number; bookValueEur: string }>; processingJobs: number; notes: string[] } };
}
const PRODUCT: Record<string, string> = { FRESH_OLIVES: 'Olive fresche', OIL: 'Olio', TABLE_OLIVES: 'Olive da mensa', PACKAGING: 'Packaging', CONTAINER: 'Contenitori', CO01: 'Concime organico' };
const av = (v: string) => ({ status: 'available' as const, value: v });
const LOC: Record<string, string> = { mensa_silo: 'Silos', inox_tank: 'Serbatoi inox', site_warehouse: 'Magazzino', retail_center: 'Retail', field_buffer: 'Campo', intake_queue: 'Ricevimento', transit: 'Transito', container: 'Contenitore', agri_depot: 'Deposito agricolo' };

export function AccountPage() {
  const a = useApi<Account>('/account');
  const [revoke, setRevoke] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState('14');
  const trigger = useRef<HTMLButtonElement>(null);
  if (a.error && !a.data) return <ErrorState message={a.error.message} onRetry={a.reload} />;
  if (!a.data) return <LoadingState label="Carico il profilo" />;
  const d = a.data; const v = d.vacation; const i = d.inactivity;
  const daysN = Number(days); const daysErr = !Number.isInteger(daysN) || daysN < 1 || daysN > v.budget.maxDays ? `Da 1 a ${v.budget.maxDays} giorni` : null;

  async function doRevoke() {
    if (!revoke) return; setBusy(true); setError(null);
    try { await post(`/account/sessions/${revoke}/revoke`, {}); setMsg('Sessione revocata.'); a.reload(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Revoca non riuscita'); } finally { setBusy(false); setRevoke(null); }
  }

  return (
    <div className="oe-stack">
      <h1>Profilo e modalità vacanza</h1>
      {msg ? <Banner tone="success">{msg}</Banner> : null}{error ? <Banner tone="danger" role="alert">{error}</Banner> : null}
      <div className="oe-grid oe-grid--2">
        <Card title="Azienda e account">
          <dl className="oe-stack" style={{ gap: 6, margin: 0 }}>
            <div><dt className="oe-meta">Azienda</dt><dd style={{ margin: 0 }}><strong>{d.company.name}</strong> · {d.company.status === 'operating' ? 'operativa' : d.company.status}</dd></div>
            <div><dt className="oe-meta">Giocatore</dt><dd style={{ margin: 0 }}>{d.user.displayName} · {d.user.email}</dd></div>
            <div><dt className="oe-meta">Fuso orario</dt><dd style={{ margin: 0 }}>{d.user.timezone}</dd></div>
            <div><dt className="oe-meta">Ultimo accesso effettivo</dt><dd style={{ margin: 0 }}>{d.user.lastAccessAt ? formatDateTimeUtc(d.user.lastAccessAt) : '—'}</dd></div>
          </dl>
          <DataTable caption="Sedi" rowId={(x) => `${x.district}-${x.hq}-${x.tenure}`} rows={d.company.sites} emptyMessage="Nessuna sede industriale" columns={[
            { key: 'd', header: 'Distretto', render: (x) => x.district ?? '—' }, { key: 'h', header: 'Ruolo', render: (x) => (x.hq ? 'Sede principale' : 'Sede secondaria') },
            { key: 's', header: 'Stato', render: (x) => x.status }]} />
          <div className="oe-row"><Link to="/azienda/management" className="oe-btn oe-btn--secondary">Apri management</Link><Link to="/azienda/progressione" className="oe-btn oe-btn--secondary">Progressione</Link></div>
        </Card>
        <Card title="Piano">
          <p><StatusLabel state="ready" label={d.plan.current === 'premium' ? 'Premium' : 'Base'} /></p>
          <p className="oe-meta">Base: tutte le meccaniche e le automazioni essenziali. {d.plan.premiumScope}</p>
          <p className="oe-meta">Prezzi del registro: {formatMoney(d.plan.monthEur.toFixed(2))} al mese, {formatMoney(d.plan.yearEur.toFixed(2))} all’anno; prova {d.plan.trialDays} giorni.</p>
          <LockedAction label="Gestisci abbonamento" kind="not_implemented" reason={d.plan.premium.reason} />
        </Card>
      </div>

      <Card title="Sessioni">
        <DataTable caption="Accessi a questo account" rowId={(x) => x.id} rows={d.sessions} emptyMessage="Nessuna sessione" columns={[
          { key: 'c', header: 'Aperta il', render: (x) => formatDateTimeUtc(x.createdAt) }, { key: 'e', header: 'Scade il', render: (x) => formatDateTimeUtc(x.expiresAt) },
          { key: 'd', header: 'Dispositivo', render: (x) => <span className="oe-meta">{x.device ?? '—'}{x.ip ? ` · ${x.ip}` : ''}</span> },
          { key: 's', header: 'Stato', render: (x) => <StatusLabel state={x.active ? 'ready' : 'locked'} label={x.current ? 'Questa sessione' : x.active ? 'Attiva' : x.revokedAt ? 'Revocata' : 'Scaduta'} /> },
          { key: 'a', header: 'Azione', render: (x) => (x.active && !x.current ? <Button variant="secondary" {...(busy ? { disabledReason: 'Operazione in corso' } : {})} onClick={() => setRevoke(x.id)}>Revoca</Button> : <span className="oe-meta">—</span>) }]} />
      </Card>

      <Card title="Inattività">
        <div className="oe-grid oe-grid--kpi">
          <KPI label="Giorni senza accesso effettivo" value={av(i.inactiveDays === null ? '—' : i.inactiveDays.toLocaleString('it-IT', { maximumFractionDigits: 1 }))} />
          <KPI label="Soglia" value={av(`${i.thresholdDays} giorni`)} />
          <KPI label="Avvisi" value={av(i.noticeDays.map((n) => `${n}`).join(' · ') + ' giorni')} />
        </div>
        <p className="oe-meta">{i.rule} Prossimo avviso: {i.nextNoticeAt ? formatDateTimeUtc(i.nextNoticeAt) : '—'}; soglia: {i.thresholdAt ? formatDateTimeUtc(i.thresholdAt) : '—'}.</p>
        <LockedAction label="Avvisi di inattività" kind="parameter" reason={i.noticeChannel.reason} />
        <LockedAction label="Eliminazione per inattività" kind="parameter" reason={i.deletion.reason} />
      </Card>

      <Card title="Modalità vacanza">
        <div className="oe-grid oe-grid--kpi">
          <KPI label="Durata massima" value={av(`${v.budget.maxDays} giorni consecutivi`)} />
          <KPI label="Budget mobile" value={av(`${v.budget.budgetDays} giorni / ${v.budget.periodDays}`)} />
          <KPI label="Residuo" value={av(`${v.budget.remainingDays} giorni`)} />
        </div>
        <Banner tone="warning" title="Congelamento completo dell’azienda">Si fermano {v.freeze.scope.join(', ')}. {v.freeze.rules.join(' ')} Al rientro tutte le scorte alimentari sono azzerate al costo storico; packaging, concimi, fitofarmaci e contenitori vuoti restano.</Banner>
        {v.councillor ? <Banner tone="info">{v.councillor}</Banner> : null}
        <DataTable caption="Obblighi incompatibili con la sospensione" rowId={(x) => x.code} rows={v.guards} columns={[
          { key: 'l', header: 'Verifica', render: (x) => x.label }, { key: 's', header: 'Esito', render: (x) => <StatusLabel state={x.ok ? 'ready' : 'locked'} label={x.ok ? 'Superata' : `Bloccante (${x.count})`} reason={x.detail ?? undefined} /> },
          { key: 'd', header: 'Dettaglio', render: (x) => <span className="oe-meta">{x.detail ?? '—'}</span> }]} />
        <p className="oe-meta">All’attivazione: {v.automaticActions.ordinaryListingsToWithdraw} inserzioni ordinarie ritirate automaticamente, {v.automaticActions.nonContractualReservationsToRelease} riserve non contrattuali rilasciate.</p>
        <FormField label="Durata richiesta (giorni)" value={days} onChange={setDays} inputMode="numeric" error={daysErr} help={`Da 1 a ${v.budget.maxDays} giorni; rientro anticipato consentito.`} />
        {v.activation.allowed ? null : <LockedAction label="Attiva modalità vacanza" kind="parameter" reason={v.activation.blocks.map((b) => b.reason).join(' · ')} />}
      </Card>

      <Card title="Rientro dalla vacanza: anteprima dell’esito">
        <p className="oe-meta">Stato incorporato (OE-096): mostra cosa accadrebbe oggi al rientro. Nessuna vacanza in corso.</p>
        <KPI label="Perdita alimentare al costo storico" value={av(formatMoney(v.returnPreview.foodWriteOffEur))} />
        <DataTable caption="Scorte alimentari azzerate al rientro" rowId={(x) => `${x.product}-${x.location}`} rows={v.returnPreview.foodWriteOff} emptyMessage="Nessuna scorta alimentare" columns={[
          { key: 'p', header: 'Prodotto', render: (x) => PRODUCT[x.product] ?? x.product }, { key: 'l', header: 'Dove', render: (x) => LOC[x.location] ?? x.location },
          { key: 'n', header: 'Lotti', render: (x) => x.lots }, { key: 'q', header: 'Quantità', render: (x) => `${Number(x.quantity).toLocaleString('it-IT', { maximumFractionDigits: 1 })} ${x.unit}` },
          { key: 'c', header: 'Costo storico', render: (x) => formatMoney(x.historicalCostEur) }]} />
        <DataTable caption="Materiali conservati" rowId={(x) => x.product} rows={v.returnPreview.retained} emptyMessage="Nessun materiale non alimentare" columns={[
          { key: 'p', header: 'Materiale', render: (x) => PRODUCT[x.product] ?? x.product }, { key: 'n', header: 'Lotti', render: (x) => x.lots }, { key: 'v', header: 'Valore contabile', render: (x) => formatMoney(x.bookValueEur) }]} />
        <ul className="oe-meta">{v.returnPreview.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      </Card>

      <ConfirmDialog open={revoke !== null} title="Revocare la sessione?" object="Accesso da un altro dispositivo" submitting={busy}
        summary={<p>Il dispositivo dovrà accedere di nuovo.</p>} consequences="La revoca è immediata e non tocca l’azienda né i suoi dati." confirmLabel="Revoca"
        onConfirm={() => void doRevoke()} onCancel={() => setRevoke(null)} returnFocusRef={trigger} />
    </div>
  );
}
