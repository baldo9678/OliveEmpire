import { AlertList, EmptyState, ErrorState, KPI, LoadingState, Money, ProgressTimer } from '../../ui/components';
import { Banner, Card, Icon } from '../../ui/primitives';
import { formatMoney } from '../../ui/format';
import type { Dashboard, Maybe } from '../api';
import { useApi } from '../session';
import { Link } from '../../routes/router';
import { ROOTS, pathOf } from '../../routes/navigation';

const money = (m: Maybe<string>) => (m.status === 'available' ? { status: 'available' as const, value: <Money value={m.value} /> } : m);

/** OE-001 — Dashboard. Solo dati autorevoli del server: ciò che non esiste ancora è «Non disponibile» con motivo, mai un numero di esempio. */
export function DashboardPage() {
  const { data, error, loading, reload } = useApi<Dashboard>('/dashboard');
  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading && !data) return <LoadingState label="Carico la dashboard" />;
  if (!data) return null;
  const { summary, kpis } = data;
  const destinations = [
    ['OE-002', 'Uliveti', 'Coltiva, cura e raccogli'],
    ['OE-003', 'Stabilimenti', 'Trasforma le olive e gestisci gli impianti'],
    ['OE-004', 'Magazzino', 'Conserva, confeziona e movimenta'],
    ['OE-006', 'Commerciale', 'Catalogo, clienti e ordini'],
    ['OE-005', 'Mercato', 'Acquista e vendi sul mercato'],
    ['OE-007', 'Finanza', 'Controlla capitale e risultati'],
    ['OE-008', 'Sviluppo aziendale', 'Ricerca e management'],
    ['OE-009', 'Consorzio', 'Contratti, licenze e aste'],
  ];
  const seasonDays = Math.round((new Date(summary.season.endsAt).getTime() - new Date(summary.season.startsAt).getTime()) / 86400000);
  return (
    <div className="oe-stack">
      <section className="oe-command-hero" aria-label="Situazione aziendale">
        <div className="oe-command-eyebrow"><Icon name="leaf" size={24} /> Olive Empire · Annata {summary.season.number}</div>
        <h1>Centro di comando</h1>
        <p>{summary.company.name} · mese {summary.season.simulatedMonth}/{summary.season.monthsPerYear} · {seasonDays} giorni reali per annata</p>
        <div className="oe-command-balance"><div><span>Liquidità disponibile</span><strong><Money value={summary.cash.available} /></strong></div><div><span>Impegni di cassa</span><strong><Money value={summary.cash.reserved} /></strong></div></div>
      </section>
      <section aria-label="Attività aziendali" className="oe-stack">
        <h2>Gestisci la tua azienda</h2>
        <div className="oe-command-destinations">{destinations.map(([id, label, description]) => {
          const route = id ? pathOf(id) : undefined; const root = ROOTS.find(r => r.target === id);
          return route && root ? <Link key={id} to={route} className="oe-command-destination"><Icon name={root.icon} size={24}/><strong>{label}</strong><span>{description}</span></Link> : null;
        })}</div>
      </section>
      <details className="oe-command-details"><summary>Indicatori e informazioni economiche</summary>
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
      </details>
      <div className="oe-grid oe-grid--2">
        <section aria-labelledby="dash-todo" data-tutorial="alerts"><Card>
          <h2 id="dash-todo" className="oe-card__title">Richiedono la tua attenzione</h2>
          <AlertList emptyMessage="Nessun avviso da gestire al momento."
            items={data.alerts.map((a) => ({ id: a.id, severity: 'info' as const, message: a.message, at: a.createdAt, read: !!a.readAt, href: null }))} />
        </Card></section>
        <section aria-labelledby="dash-run" data-tutorial="activities"><Card>
          <h2 id="dash-run" className="oe-card__title">Attività in corso</h2>
          {data.activities.length === 0
            ? <EmptyState title="Nessuna attività in corso" message="Avvia una lavorazione o una spedizione dalle sezioni aziendali." />
            : <ul className="oe-list">{data.activities.map((a) => <li key={a.id} className="oe-list__item" style={{ display: 'block' }}>
                {a.endsAt ? <ProgressTimer startIso={a.startsAt} endIso={a.endsAt} label={a.kind} onElapsed={reload} /> : <span>{a.kind}</span>}</li>)}</ul>}
        </Card></section>
      </div>
      <p className="oe-meta">Liquidità contabile {formatMoney(summary.cash.ledger)} · impegnata {formatMoney(summary.cash.reserved)}.</p>
    </div>
  );
}
