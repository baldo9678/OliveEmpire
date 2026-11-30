import { AlertList, EmptyState, ErrorState, KPI, LoadingState, Money, ProgressTimer, StatusLabel } from '../../ui/components';
import { AssetPlaceholder, Banner, Card } from '../../ui/primitives';
import { formatMoney } from '../../ui/format';
import type { Dashboard, Maybe } from '../api';
import { useApi } from '../session';

const money = (m: Maybe<string>) => (m.status === 'available' ? { status: 'available' as const, value: <Money value={m.value} /> } : m);

/** OE-001 — Dashboard. Solo dati autorevoli del server: ciò che non esiste ancora è «Non disponibile» con motivo, mai un numero di esempio. */
export function DashboardPage() {
  const { data, error, loading, reload } = useApi<Dashboard>('/dashboard');
  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading && !data) return <LoadingState label="Carico la dashboard" />;
  if (!data) return null;
  const { summary, kpis } = data;
  const seasonDays = Math.round((new Date(summary.season.endsAt).getTime() - new Date(summary.season.startsAt).getTime()) / 86400000);
  return (
    <div className="oe-stack">
      <div className="oe-page-head">
        <div><h1>Dashboard</h1><p className="oe-meta">{summary.company.name} · annata {summary.season.number} · durata {seasonDays} giorni reali</p></div>
        <StatusLabel state="ready" label="Dati dal server" />
      </div>
      <AssetPlaceholder code="da assegnare" description="Banner fotografico mediterraneo della dashboard (non presente nel repository)" minHeight={96} />
      {data.pendingParameters > 0 ? (
        <Banner tone="info" title="Parametri di bilanciamento ancora da definire">
          Il Balance v3.5.22 ha {data.pendingParameters} parametri sospesi: le sole funzioni che ne dipendono restano bloccate finché non vengono definiti.
        </Banner>) : null}
      <section aria-label="Indicatori" className="oe-grid oe-grid--kpi">
        <KPI label="Cassa disponibile" value={{ status: 'available', value: <Money value={summary.cash.available} /> }} period="liquidità meno riserve" />
        <KPI label="Fido" value={{ status: 'unavailable', reason: summary.credit.reason }} />
        <KPI label="Patrimonio netto" value={money(kpis.netWorth)} period="da scritture contabili" />
        <KPI label="Fatturato" value={kpis.revenue} />
        <KPI label="Utile" value={kpis.profit} />
        <KPI label="Livello ed esperienza" value={kpis.xp} />
      </section>
      <div className="oe-grid oe-grid--2">
        <section aria-labelledby="dash-todo" data-tutorial="alerts"><Card>
          <h2 id="dash-todo" className="oe-card__title">Interventi da gestire</h2>
          <AlertList emptyMessage="Nessun intervento da gestire: l’azienda non ha ancora attività che richiedano un’autorizzazione."
            items={data.alerts.map((a) => ({ id: a.id, severity: 'info' as const, message: a.message, at: a.createdAt, read: !!a.readAt, href: null }))} />
        </Card></section>
        <section aria-labelledby="dash-run" data-tutorial="activities"><Card>
          <h2 id="dash-run" className="oe-card__title">Attività in corso</h2>
          {data.activities.length === 0
            ? <EmptyState title="Nessuna attività in corso" message="Le attività (lavorazioni, produzioni, spedizioni) compariranno qui con il conto alla rovescia reale quando i moduli corrispondenti saranno attivi." />
            : <ul className="oe-list">{data.activities.map((a) => <li key={a.id} className="oe-list__item" style={{ display: 'block' }}>
                {a.endsAt ? <ProgressTimer startIso={a.startsAt} endIso={a.endsAt} label={a.kind} onElapsed={reload} /> : <span>{a.kind}</span>}</li>)}</ul>}
        </Card></section>
      </div>
      <p className="oe-meta">Liquidità contabile {formatMoney(summary.cash.ledger)} · impegnata {formatMoney(summary.cash.reserved)}.</p>
    </div>
  );
}
