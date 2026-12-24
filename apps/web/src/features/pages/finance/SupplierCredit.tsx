import { useRef, useState } from 'react';
import { DataTable, EmptyState, ErrorState, KPI, LoadingState, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDateTimeUtc } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { pathOf } from '../../../routes/navigation';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';

/** P0-13 (Balance 3.5.22.6): credito fornitori. Valori, massimale e scadenze arrivano dal server; il client non calcola. */
export interface SupplierPayment { cashEur: string; creditEur: string; creditStatus: 'ok' | 'blocked' | 'pending' | 'disabled'; creditReason: string | null; advance: string | null; balanceDay: string | null; creditAvailableEur: string | null }

const DAY: Record<string, string> = { Monday: 'lunedì', Tuesday: 'martedì', Wednesday: 'mercoledì', Thursday: 'giovedì', Friday: 'venerdì', Saturday: 'sabato', Sunday: 'domenica' };

/** Ripartizione liquidità/credito nei preventivi d'acquisto (OE-068, OE-052), con scelta di non usare il credito. */
export function SupplierPaymentSummary({ payment, useCredit, onUseCredit }: { payment: SupplierPayment | null | undefined; useCredit: boolean; onUseCredit: (v: boolean) => void }) {
  if (!payment) return null;
  // Pagamento dilazionato eliminato (decisione del proprietario): solo liquidità, nessuna scelta da mostrare.
  if (payment.creditStatus === 'disabled') return (
    <QuoteSummary state="ready" lines={[{ label: 'In liquidità (prenotata ora, pagata alla consegna)', amount: payment.cashEur }]} warnings={[]} />
  );
  const day = payment.balanceDay ? DAY[payment.balanceDay] ?? payment.balanceDay : null;
  const warnings = [
    payment.creditReason,
    payment.creditStatus === 'ok' && payment.advance ? `Anticipo minimo ${Math.round(Number(payment.advance) * 100)}% in liquidità; il credito diventa debito verso fornitori alla consegna e si salda automaticamente il ${day} (inizio del giorno, UTC).` : null,
  ].filter((x): x is string => !!x);
  return (
    <div className="oe-stack">
      <label className="oe-field"><span><input type="checkbox" checked={useCredit} onChange={(e) => onUseCredit(e.target.checked)} disabled={payment.creditStatus === 'pending'} /> Usa il credito fornitori</span></label>
      <QuoteSummary state="ready" lines={[
        { label: 'In liquidità (prenotata ora, pagata alla consegna)', amount: payment.cashEur },
        { label: 'A credito fornitori', amount: payment.creditEur },
        ...(payment.creditAvailableEur !== null ? [{ label: 'Credito fornitori disponibile prima dell’ordine', amount: payment.creditAvailableEur }] : []),
      ]} warnings={warnings} />
      {pathOf('OE-081') ? <Link to={pathOf('OE-081')!}>Credito fornitori e scadenze</Link> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-081
interface State { status: 'ok' | 'blocked' | 'pending'; reason: string | null; key?: string; score?: number; advance?: string; balanceDay?: string; equityEur?: string; ceilingEur?: string; exposureEur?: string; reservedEur?: string; payablesEur?: string; availableEur?: string; overdue?: number }
interface Row { id: string; label: string; amountEur: string; status: 'reserved' | 'payable' | 'settled'; reservedAt: string; invoicedAt: string | null; dueAt: string | null; overdue: boolean; settledAt: string | null; settledHow: 'due' | 'early' | null }
interface Payable { id: string; origin: string; description: string; initialEur: string; residualEur: string; paidEur: string; openedAt: string; dueAt: string | null; status: 'open' | 'settled'; overdue: boolean }
interface View { state: State & { tradePayablesEur?: string; otherPayablesEur?: string }; commitments: Row[]; otherPayablesEur: string; payables: Payable[]; reconciliation: { ledgerEur: string; subledgerEur: string; diffEur: string }; rules: string[] }
const ORIGIN: Record<string, string> = { trade_credit: 'Credito commerciale', agri_maintenance: 'Manutenzione agricola', industry_maintenance: 'Manutenzione industriale', lease_rent: 'Canone di locazione', backfill_unclassified: 'Pregresso non classificato', retail_opex: 'Gestione del centro vendita' };

const STATUS: Record<Row['status'], string> = { reserved: 'Prenotato (ordine in arrivo)', payable: 'Debito aperto', settled: 'Saldato' };

export function SupplierCreditPage() {
  const v = useApi<View>('/finance/supplier-credit');
  const rc = useApi<{ ledgerEur: string; subledgerEur: string; diffEur: string; ok: boolean; reservedNotInvoicedEur: string; openPayables: number; overduePayables: number; note: string }>('/finance/supplier-credit/reconciliation');
  const { refresh } = useSession();
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const keys = useRef(new Map<string, string>());
  async function pay(id: string, url: string) {
    const k = keys.current.get(id) ?? `supplier-pay-${crypto.randomUUID()}`; keys.current.set(id, k);
    setBusy(id); setMsg(null);
    try { await post(url, {}, { 'Idempotency-Key': k }); await refresh(); v.reload(); setMsg({ tone: 'info', text: 'Debito saldato: credito disponibile ripristinato.' }); }
    catch (e) { setMsg({ tone: 'warning', text: e instanceof ApiError ? e.message : 'Pagamento non riuscito' }); } finally { setBusy(null); }
  }
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Caricamento del credito fornitori" />;
  const { state: s, commitments, rules } = v.data;
  const open = commitments.filter((c) => c.status !== 'settled'); const closed = commitments.filter((c) => c.status === 'settled');
  const columns = [
    { key: 'o', header: 'Ordine', render: (r: Row) => r.label },
    { key: 'a', header: 'Importo', align: 'right' as const, render: (r: Row) => <Money value={r.amountEur} /> },
    { key: 's', header: 'Stato', render: (r: Row) => <StatusLabel state={r.overdue ? 'failed' : r.status === 'settled' ? 'completed' : r.status === 'payable' ? 'running' : 'committed'} label={r.overdue ? 'Scaduto, non saldato' : r.status === 'settled' ? `${STATUS.settled}${r.settledHow === 'early' ? ' (anticipato)' : ''}` : STATUS[r.status]} /> },
    { key: 'd', header: 'Scadenza', render: (r: Row) => (r.dueAt ? formatDateTimeUtc(r.dueAt) : 'alla consegna') },
  ];
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Credito fornitori e scadenze</h1><p className="oe-meta">Massimale unico per l’azienda, condiviso tra tutti i fornitori · Balance 3.5.22.6</p></div></div>
      <Banner tone="info" title="Credito fornitori">Separato dal fido bancario (Finanza, M08). Nessun interesse sui debiti verso fornitori.</Banner>
      {s.status === 'pending' ? <Banner tone="warning">{s.reason}</Banner> : (
        <>
          <div className="oe-grid oe-grid--kpi">
            <KPI label="Credito disponibile" value={{ status: 'available', value: <Money value={s.availableEur ?? null} /> }} scope="Tutti i fornitori" />
            <KPI label="Massimale" value={{ status: 'available', value: <Money value={s.ceilingEur ?? null} /> }} scope="20% della base patrimoniale" />
            <KPI label="Esposizione aperta" value={{ status: 'available', value: <Money value={s.exposureEur ?? null} /> }} scope="Prenotato + debiti" />
            <KPI label="Base del massimale" value={{ status: 'available', value: <Money value={s.equityEur ?? null} /> }} scope="Patrimonio prudenziale (3.5.22.10): PN contabile − svalutazione prudenziale delle scorte impegnate" />
          </div>
          {s.reason ? <Banner tone="warning">{s.reason}</Banner> : null}
          <Card title="Condizioni attuali">
            <p>Affidabilità commerciale {s.score} · anticipo minimo {Math.round(Number(s.advance) * 100)}% · saldo il {DAY[s.balanceDay ?? ''] ?? s.balanceDay}. Prenotato su ordini in arrivo: <Money value={s.reservedEur ?? null} />; debiti verso fornitori: <Money value={s.payablesEur ?? null} />{Number(v.data.otherPayablesEur) > 0 ? <> (di cui <Money value={v.data.otherPayablesEur} /> non legati a ordini a credito)</> : null}.</p>
          </Card>
        </>
      )}
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      <Card title="Impegni e debiti aperti">
        {open.length ? <DataTable caption="Impegni e debiti aperti" rows={open} rowId={(r) => r.id} columns={[...columns, { key: 'x', header: 'Azione', render: (r: Row) => r.status === 'payable'
          ? <Button variant="secondary" loading={busy === r.id} onClick={() => void pay(r.id, `/finance/supplier-credit/${r.id}/pay`)}>Salda ora</Button>
          : <span className="oe-meta">Il debito nasce alla consegna</span> }]} /> : <EmptyState title="Nessun impegno aperto" kind="no_data" message="Gli ordini di packaging e di concimi o fitofarmaci possono usare il credito fornitori." />}
      </Card>
      <Card title="Debiti verso fornitori (sottoregistro)">
        <p className="oe-meta">Credito commerciale utilizzato <Money value={v.data.state.tradePayablesEur ?? null} /> · altri debiti operativi <Money value={v.data.state.otherPayablesEur ?? v.data.otherPayablesEur} /> · riconciliazione con il conto 2000: {v.data.reconciliation.diffEur === '0.00' ? 'in quadratura' : `differenza ${v.data.reconciliation.diffEur} €`}</p>
        {v.data.payables.length ? <DataTable caption="Obbligazioni verso fornitori" rows={v.data.payables} rowId={(p) => p.id} columns={[
          { key: 'o', header: 'Origine', render: (p: Payable) => `${ORIGIN[p.origin] ?? p.origin} · ${p.description}` },
          { key: 'i', header: 'Iniziale', align: 'right' as const, render: (p: Payable) => <Money value={p.initialEur} /> },
          { key: 'p', header: 'Pagato', align: 'right' as const, render: (p: Payable) => <Money value={p.paidEur} /> },
          { key: 'r', header: 'Residuo', align: 'right' as const, render: (p: Payable) => <Money value={p.residualEur} /> },
          { key: 'a', header: 'Apertura', render: (p: Payable) => formatDateTimeUtc(p.openedAt) },
          { key: 'd', header: 'Scadenza', render: (p: Payable) => (p.dueAt ? formatDateTimeUtc(p.dueAt) : 'nessuna') },
          { key: 's', header: 'Stato', render: (p: Payable) => <StatusLabel state={p.overdue ? 'failed' : p.status === 'settled' ? 'completed' : 'running'} label={p.overdue ? 'Scaduto' : p.status === 'settled' ? 'Saldato' : 'Aperto'} /> },
          { key: 'x', header: 'Azione', render: (p: Payable) => (p.status === 'open' ? <Button variant="secondary" loading={busy === p.id} onClick={() => void pay(p.id, `/finance/supplier-payables/${p.id}/pay`)}>Salda</Button> : '—') },
        ]} /> : <EmptyState title="Nessun debito verso fornitori" kind="no_data" message="Le obbligazioni nascono alla consegna degli ordini a credito o da manutenzioni e canoni non pagati." />}
      </Card>
      {closed.length ? <Card title="Saldati"><DataTable caption="Debiti saldati" rows={closed} rowId={(r) => r.id} columns={columns} /></Card> : null}
      <Card title="Riconciliazione del credito fornitori">
        {!rc.data ? <LoadingState label="Verifico il sottoregistro" /> : <>
          <p>Conto 2000 <Money value={rc.data.ledgerEur} /> · sottoregistro <Money value={rc.data.subledgerEur} /> <StatusLabel state={rc.data.ok ? 'completed' : 'failed'} label={rc.data.ok ? 'Quadra' : `Differenza ${rc.data.diffEur} €`} /></p>
          <p className="oe-meta">Debiti aperti {rc.data.openPayables} (scaduti {rc.data.overduePayables}) · credito impegnato non ancora fatturato <Money value={rc.data.reservedNotInvoicedEur} />. {rc.data.note}</p>
        </>}
      </Card>
      <Card title="Regole"><ul>{rules.map((r) => <li key={r}>{r}</li>)}</ul></Card>
    </div>
  );
}
