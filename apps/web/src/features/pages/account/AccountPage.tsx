import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, ErrorState, FormField, KPI, LoadingState, LockedAction, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDateTimeUtc, formatMoney } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';

/**
 * M11-S01/S02 — OE-038 Profilo e modalità vacanza; OE-096 Rientro dalla modalità vacanza (stato incorporato: anteprima
 * prima della vacanza, esito reale dopo il rientro con «torna al gioco»). Dati, budget, guardie, perdite ed esiti arrivano
 * dal server; il client non calcola nulla. Attivazione e rientro: conferma esplicita, comando idempotente.
 */
type Block = { code: string; reason: string };
interface Guard { code: string; label: string; ok: boolean; count: number; detail: string | null }
interface Outcome { endKind?: string; usedH?: number; foodWriteOffEur?: string; foodLots?: number; resumedEvents?: number; shiftedPasses?: number; failedPasses?: number; emptiedContainers?: number; retained?: Array<{ product: string; lots: number; bookValueEur: string }> }
interface Vacation {
  status: 'active' | 'inactive';
  active: { id: string; startedAt: string; plannedEndAt: string; requestedH: number; suspendedEvents: number } | null;
  lastReturn: { id: string; startedAt: string; endedAt: string; endKind: string | null; usedH: number; outcome: Outcome | null; acknowledged: boolean } | null;
  budget: { maxConsecutiveH: number; budgetH: number; periodDays: number; usedH: number; remainingH: number; maxNowH: number };
  guards: Guard[]; eligible: boolean; activation: { allowed: boolean; blocks: Block[] }; automaticActions: { ordinaryListingsToWithdraw: number };
  rules: string[]; councillor: string | null;
  returnPreview: { foodWriteOff: Array<{ product: string; location: string; lots: number; quantity: string; unit: string; historicalCostEur: string }>; foodWriteOffEur: string;
    retained: Array<{ product: string; lots: number; bookValueEur: string }>; processingJobs: number; notes: string[] };
}
interface Account {
  asOf: string;
  user: { displayName: string; email: string; timezone: string; status: string; createdAt: string; lastAccessAt: string | null };
  company: { name: string; status: string; createdAt: string; sites: Array<{ district: string | null; hq: boolean; status: string; tenure: string }> };
  plan: { current: 'base' | 'premium'; validUntil: string | null; premium: { purchasable: boolean; reason: string }; monthEur: number; yearEur: number; trialDays: number; premiumScope: string };
  sessions: Array<{ id: string; createdAt: string; expiresAt: string; revokedAt: string | null; active: boolean; current: boolean; device: string | null; ip: string | null }>;
  inactivity: { thresholdDays: number; noticeDays: number[]; lastAccessAt: string | null; inactiveDays: number | null; nextNoticeAt: string | null; thresholdAt: string | null;
    noticeChannel: { active: boolean; reason: string }; deletion: { active: boolean; reason: string }; rule: string; noticesSent: Array<{ day: number; at: string }> };
  vacation: Vacation;
}
const PRODUCT: Record<string, string> = { FRESH_OLIVES: 'Olive fresche', OIL: 'Olio', TABLE_OLIVES: 'Olive da mensa', PACKAGING: 'Packaging', CONTAINER: 'Contenitori', CO01: 'Concime organico', CO02: 'Concime minerale', CO03: 'Concime fioritura', CO04: 'Concime accrescimento' };
const av = (v: string) => ({ status: 'available' as const, value: v });
const LOC: Record<string, string> = { mensa_silo: 'Silos', inox_tank: 'Serbatoi inox', site_warehouse: 'Magazzino', retail_center: 'Retail', field_buffer: 'Campo', intake_queue: 'Ricevimento', transit: 'Transito', container: 'Contenitore', agri_depot: 'Deposito agricolo' };
const hours = (h: number) => `${h.toLocaleString('it-IT', { maximumFractionDigits: 2 })} h`;
const newKey = () => `vac-${crypto.randomUUID()}`;

export function AccountPage() {
  const a = useApi<Account>('/account');
  const [revoke, setRevoke] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'start' | 'return' | null>(null);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const [h, setH] = useState('24');
  const trigger = useRef<HTMLButtonElement>(null); const keyRef = useRef<string | null>(null);
  if (a.error && !a.data) return <ErrorState message={a.error.message} onRetry={a.reload} />;
  if (!a.data) return <LoadingState label="Carico il profilo" />;
  const d = a.data; const v = d.vacation; const i = d.inactivity;
  const hN = Number(h.replace(',', '.'));
  const hErr = !(hN > 0) ? 'Indica le ore' : hN > v.budget.maxNowH ? `Massimo ${hours(v.budget.maxNowH)} adesso (budget e limite consecutivo)` : null;

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setError(null); setMsg(null);
    try { await fn(); setMsg(ok); a.reload(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Operazione non riuscita'); } finally { setBusy(false); setConfirm(null); setRevoke(null); }
  }
  const start = () => run(async () => { await post('/account/vacation', { hours: hN }, { 'Idempotency-Key': (keyRef.current ??= newKey()) }); keyRef.current = null; }, 'Modalità vacanza attiva.');
  const back = () => run(() => post('/account/vacation/return', {}), 'Rientro completato: vedi l’esito.');
  const ack = () => run(() => post('/account/vacation/ack', {}), 'Bentornato.');

  return (
    <div className="oe-stack">
      <h1>Profilo e modalità vacanza</h1>
      {msg ? <Banner tone="success">{msg}</Banner> : null}{error ? <Banner tone="danger" role="alert">{error}</Banner> : null}
      {v.active ? <Banner tone="warning" title="Azienda in vacanza">Attività interne sospese dal {formatDateTimeUtc(v.active.startedAt)} al {formatDateTimeUtc(v.active.plannedEndAt)}; i comandi dell’azienda sono bloccati fino al rientro.</Banner> : null}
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
          <p><StatusLabel state="ready" label={d.plan.current === 'premium' ? 'Premium' : 'Base'} />{d.plan.current === 'premium' && d.plan.validUntil ? <span className="oe-meta"> fino al {formatDateTimeUtc(d.plan.validUntil)}</span> : null}</p>
          <p className="oe-meta">Base: tutte le meccaniche e le automazioni essenziali. {d.plan.premiumScope}</p>
          <p className="oe-meta">Prezzi del registro: {formatMoney(d.plan.monthEur.toFixed(2))} al mese, {formatMoney(d.plan.yearEur.toFixed(2))} all’anno; prova {d.plan.trialDays} giorni.</p>
          {d.plan.current === 'premium' ? <Link to="/uliveti/calendario/premium" className="oe-btn oe-btn--secondary">Calendario avanzato</Link> : null}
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
          <KPI label="Avvisi in app" value={av(i.noticeDays.map((n) => `${n}`).join(' · ') + ' giorni')} />
        </div>
        <p className="oe-meta">{i.rule} Prossimo avviso: {i.nextNoticeAt ? formatDateTimeUtc(i.nextNoticeAt) : '—'}; soglia: {i.thresholdAt ? formatDateTimeUtc(i.thresholdAt) : '—'}. {i.noticeChannel.reason}.</p>
        {i.noticesSent.length ? <p className="oe-meta">Avvisi inviati in questo periodo: {i.noticesSent.map((n) => `${n.day} giorni (${formatDateTimeUtc(n.at)})`).join(', ')}.</p> : null}
        <LockedAction label="Eliminazione per inattività" kind="parameter" reason={i.deletion.reason} />
      </Card>

      <Card title="Modalità vacanza">
        <div className="oe-grid oe-grid--kpi">
          <KPI label="Massimo consecutivo" value={av(hours(v.budget.maxConsecutiveH))} />
          <KPI label={`Budget mobile (${v.budget.periodDays} giorni)`} value={av(`${hours(v.budget.usedH)} usate di ${hours(v.budget.budgetH)}`)} />
          <KPI label="Attivabile adesso" value={av(hours(v.budget.maxNowH))} />
        </div>
        <ul className="oe-meta">{v.rules.map((r) => <li key={r}>{r}</li>)}</ul>
        {v.councillor ? <Banner tone="info">{v.councillor}</Banner> : null}
        {v.active ? (
          <div className="oe-stack">
            <p>In vacanza dal <strong>{formatDateTimeUtc(v.active.startedAt)}</strong>; rientro automatico il <strong>{formatDateTimeUtc(v.active.plannedEndAt)}</strong> ({hours(v.active.requestedH)} richieste). Eventi interni sospesi: {v.active.suspendedEvents}.</p>
            <Button ref={trigger} {...(busy ? { disabledReason: 'Operazione in corso' } : {})} onClick={() => setConfirm('return')}>Rientra adesso</Button>
          </div>
        ) : (<>
          <DataTable caption="Obblighi incompatibili con la sospensione" rowId={(x) => x.code} rows={v.guards} columns={[
            { key: 'l', header: 'Verifica', render: (x) => x.label }, { key: 's', header: 'Esito', render: (x) => <StatusLabel state={x.ok ? 'ready' : 'locked'} label={x.ok ? 'Superata' : `Bloccante (${x.count})`} reason={x.detail ?? undefined} /> },
            { key: 'd', header: 'Dettaglio', render: (x) => <span className="oe-meta">{x.detail ?? '—'}</span> }]} />
          <p className="oe-meta">All’attivazione: {v.automaticActions.ordinaryListingsToWithdraw} inserzioni ordinarie ritirate automaticamente.</p>
          <FormField label="Durata richiesta (ore reali)" value={h} onChange={setH} inputMode="decimal" error={v.activation.allowed ? hErr : null} help={`Frazioni ammesse, nessun arrotondamento; massimo ${hours(v.budget.maxNowH)} adesso. Rientro anticipato consentito.`} />
          {v.activation.allowed
            ? <Button ref={trigger} {...(hErr ? { disabledReason: hErr } : busy ? { disabledReason: 'Operazione in corso' } : {})} onClick={() => setConfirm('start')}>Attiva modalità vacanza</Button>
            : <LockedAction label="Attiva modalità vacanza" kind="parameter" reason={v.activation.blocks.map((b) => b.reason).join(' · ')} />}
        </>)}
      </Card>

      {v.lastReturn && !v.active ? (
        <Card title="Rientro dalla vacanza: esito">
          <p className="oe-meta">Vacanza dal {formatDateTimeUtc(v.lastReturn.startedAt)} al {formatDateTimeUtc(v.lastReturn.endedAt)} · {hours(v.lastReturn.usedH)} · {v.lastReturn.endKind === 'auto' ? 'rientro automatico' : 'rientro anticipato'}</p>
          <div className="oe-grid oe-grid--kpi">
            <KPI label="Perdita alimentare al costo storico" value={av(formatMoney(v.lastReturn.outcome?.foodWriteOffEur ?? '0.00'))} />
            <KPI label="Eventi ripresi / lavori slittati" value={av(`${v.lastReturn.outcome?.resumedEvents ?? 0} / ${v.lastReturn.outcome?.shiftedPasses ?? 0}`)} />
            <KPI label="Lavori fuori finestra non eseguiti" value={av(String(v.lastReturn.outcome?.failedPasses ?? 0))} />
          </div>
          <DataTable caption="Materiali conservati" rowId={(x) => x.product} rows={v.lastReturn.outcome?.retained ?? []} emptyMessage="Nessun materiale non alimentare" columns={[
            { key: 'p', header: 'Materiale', render: (x) => PRODUCT[x.product] ?? x.product }, { key: 'n', header: 'Lotti', render: (x) => x.lots }, { key: 'v', header: 'Valore contabile', render: (x) => formatMoney(x.bookValueEur) }]} />
          {v.lastReturn.acknowledged ? <p className="oe-meta">Esito già visionato.</p> : <Button onClick={() => void ack()} {...(busy ? { disabledReason: 'Operazione in corso' } : {})}>Torna al gioco</Button>}
        </Card>
      ) : null}

      {!v.active ? (
        <Card title="Rientro dalla vacanza: anteprima dell’esito">
          <p className="oe-meta">Mostra cosa accadrebbe oggi al rientro.</p>
          <KPI label="Perdita alimentare al costo storico" value={av(formatMoney(v.returnPreview.foodWriteOffEur))} />
          <DataTable caption="Scorte alimentari azzerate al rientro" rowId={(x) => `${x.product}-${x.location}`} rows={v.returnPreview.foodWriteOff} emptyMessage="Nessuna scorta alimentare" columns={[
            { key: 'p', header: 'Prodotto', render: (x) => PRODUCT[x.product] ?? x.product }, { key: 'l', header: 'Dove', render: (x) => LOC[x.location] ?? x.location },
            { key: 'n', header: 'Lotti', render: (x) => x.lots }, { key: 'q', header: 'Quantità', render: (x) => `${Number(x.quantity).toLocaleString('it-IT', { maximumFractionDigits: 1 })} ${x.unit}` },
            { key: 'c', header: 'Costo storico', render: (x) => formatMoney(x.historicalCostEur) }]} />
          <DataTable caption="Materiali conservati" rowId={(x) => x.product} rows={v.returnPreview.retained} emptyMessage="Nessun materiale non alimentare" columns={[
            { key: 'p', header: 'Materiale', render: (x) => PRODUCT[x.product] ?? x.product }, { key: 'n', header: 'Lotti', render: (x) => x.lots }, { key: 'v', header: 'Valore contabile', render: (x) => formatMoney(x.bookValueEur) }]} />
          <ul className="oe-meta">{v.returnPreview.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </Card>
      ) : null}

      <ConfirmDialog open={confirm === 'start'} title="Attivare la modalità vacanza?" object={`${hours(hN || 0)} dalla conferma`} submitting={busy}
        summary={<ul><li>Attività interne sospese, comandi dell’azienda bloccati fino al rientro.</li><li>Pagamenti, incassi e quote consortili restano alle scadenze originali.</li><li>Al rientro: scorte alimentari azzerate al costo storico ({formatMoney(v.returnPreview.foodWriteOffEur)} oggi).</li></ul>}
        consequences="Le ore usate si scalano dal budget mobile; il rientro anticipato è sempre possibile." confirmLabel="Attiva"
        onConfirm={() => void start()} onCancel={() => setConfirm(null)} returnFocusRef={trigger} />
      <ConfirmDialog open={confirm === 'return'} title="Rientrare adesso?" object="Modalità vacanza" submitting={busy}
        summary={<p>Gli eventi interni riprendono slittati della durata effettiva; i lavori ormai fuori finestra non si eseguono; le scorte alimentari sono azzerate al costo storico.</p>}
        consequences="Il rientro è immediato e non reversibile." confirmLabel="Rientra" onConfirm={() => void back()} onCancel={() => setConfirm(null)} returnFocusRef={trigger} />
      <ConfirmDialog open={revoke !== null} title="Revocare la sessione?" object="Accesso da un altro dispositivo" submitting={busy}
        summary={<p>Il dispositivo dovrà accedere di nuovo.</p>} consequences="La revoca è immediata e non tocca l’azienda né i suoi dati." confirmLabel="Revoca"
        onConfirm={() => void run(() => post(`/account/sessions/${revoke}/revoke`, {}), 'Sessione revocata.')} onCancel={() => setRevoke(null)} returnFocusRef={trigger} />
    </div>
  );
}
