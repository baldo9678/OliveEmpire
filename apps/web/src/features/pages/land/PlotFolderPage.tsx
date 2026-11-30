import { useRef, useState } from 'react';
import { AuditTimeline, ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, Quantity, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { useRouter } from '../../../routes/router';
import type { AgronomyFolder, PassRef, TreatmentsOverview } from '../../land-api';
import { useApi } from '../../session';
import { TECH_LABEL, pct } from './shared';

const PASS_H = (h: number) => `${h} h`;

/** OE-012 — Cartella agronomica del terreno. Stato conservato, sezioni non disponibili con motivo, azioni compatibili con blocco esplicito. */
export function PlotFolderPage() {
  const { path } = useRouter();
  const plotId = path.split('/').filter(Boolean)[2] ?? '';
  const { data, error, loading, reload } = useApi<AgronomyFolder>(plotId ? `/agronomy/plots/${encodeURIComponent(plotId)}` : null);
  const [treatments, setTreatments] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (!plotId) return <EmptyState title="Terreno non indicato" kind="no_data" cta={{ label: 'Torna agli uliveti', href: '/uliveti' }} />;
  if (error && !data) return error.status === 404
    ? <EmptyState title="Terreno non disponibile" kind="no_data" message="Il terreno non esiste o non appartiene alla tua azienda." cta={{ label: 'Torna agli uliveti', href: '/uliveti' }} />
    : <ErrorState message={error.message} onRetry={reload} />;
  if (loading && !data) return <LoadingState label="Carico la cartella agronomica" />;
  if (!data) return null;
  const { plot, sections } = data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head">
        <div><h1>Cartella agronomica</h1><p className="oe-meta">{plot.sku} · {plot.locality} ({plot.districtId}) · {plot.cultivar} {TECH_LABEL[plot.tech] ?? plot.tech}</p></div>
        <StatusLabel state="ready" label="Dati dal server" />
      </div>
      <section aria-label="Stato del terreno" className="oe-grid oe-grid--kpi">
        <KPI label="Superficie" value={{ status: 'available', value: <Quantity value={plot.ha} unit="ha" /> }} period={`${formatDecimal(String(plot.plants))} piante`} />
        <KPI label="Età biologica" value={{ status: 'available', value: `${plot.biologicalAge} anni` }} period={`acquistato a ${plot.purchaseAge} anni · annata ${plot.acquiredSeasonNo}`} />
        <KPI label="Salute" value={{ status: 'available', value: pct(plot.health, 0) }} period={`soglia minima ${pct(String(data.biology.healthFloor), 0)}`} />
        <KPI label="Fertilità" value={{ status: 'available', value: pct(plot.fertility, 0) }} period={`soglia minima ${pct(String(data.biology.fertilityFloor), 0)}`} />
        <KPI label="Riserve biologiche" value={{ status: 'available', value: formatDecimal(plot.reserves) }} period={`stato dell’annata ${plot.stateSeasonNo}`} />
        <KPI label="Potenziale teorico" value={{ status: 'available', value: <Quantity value={plot.potentialKg} unit="kg" /> }} period={`${pct(plot.potentialShare, 0)} del potenziale a maturità (${formatDecimal(plot.matureKg)} kg)`} />
      </section>
      <Banner tone="info" title="Potenziale e stato non sono una previsione di raccolto">
        Il potenziale è il denominatore biologico (ettari × resa × curva d’età). Salute, fertilità e riserve restano quelle conservate: le variazioni stagionali richiedono il clima, non ancora disponibile.
      </Banner>
      <div className="oe-grid oe-grid--2">
        <Card title="Acqua e irrigazione"><LockedAction label="Bilancio idrico" kind="parameter" reason={sections.water.reason} /></Card>
        <Card title="Previsione di raccolto"><LockedAction label="Previsione" kind="parameter" reason={sections.forecast.reason} /></Card>
      </div>
      <Card title="Trattamenti">
        <div className="oe-stack">
          {sections.treatments.blockers.length ? <p>Programmazione cumulativa bloccata — {sections.treatments.blockers.map((b) => `${b.key}: ${b.reason}`).join('; ')}</p> : <p>Nessun passaggio programmato.</p>}
          <div><Button ref={trigger} variant="secondary" onClick={() => setTreatments(true)}>Apri trattamenti cumulativi</Button></div>
        </div>
      </Card>
      <Card title="Azioni compatibili">
        <div className="oe-stack">{data.compatibleActions.map((a) => <LockedAction key={a.key} label={a.label} kind={a.key === 'treatments' ? 'parameter' : 'not_implemented'} reason={a.reason ?? 'Non disponibile'} />)}</div>
      </Card>
      <Card title="Storico">
        <AuditTimeline events={data.history.map((h, i) => ({ id: `${h.type}-${i}`, at: h.at, description: h.label }))} emptyMessage="Nessun evento registrato per questo terreno" />
      </Card>
      <TreatmentsDialog open={treatments} plotId={plot.id} onClose={() => setTreatments(false)} returnFocusRef={trigger} />
    </div>
  );
}

/** OE-013 — Trattamenti cumulativi (dialogo). Riferimenti dal Balance; preventivo e autorizzazione bloccati da P0-26 con motivo. */
function TreatmentsDialog({ open, plotId, onClose, returnFocusRef }: { open: boolean; plotId: string; onClose: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const { data, error, loading, reload } = useApi<TreatmentsOverview>(open ? '/agronomy/treatments' : null);
  const plot = data?.plots.find((p) => p.plotId === plotId) ?? null;
  const blocker = data?.scheduler.blockers[0] ?? null;
  const reason = blocker ? `${blocker.key}: ${blocker.reason}` : 'Programmazione non disponibile';
  return (
    <ConfirmDialog open={open} title="Trattamenti cumulativi" object={plot ? `${plot.sku} · ${formatDecimal(plot.ha)} ha · ${formatDecimal(String(plot.plants))} piante` : undefined}
      confirmLabel="Autorizza catena" confirmDisabledReason={reason} cancelLabel="Chiudi" onConfirm={onClose} onCancel={onClose} returnFocusRef={returnFocusRef}
      summary={
        <div className="oe-stack">
          {error && !data ? <ErrorState message={error.message} onRetry={reload} /> : null}
          {loading && !data ? <LoadingState label="Carico i trattamenti" /> : null}
          {data ? (
            <>
              <Banner tone="warning" title="Programmazione cumulativa bloccata">Preventivo e autorizzazione restano non disponibili. Sotto trovi i riferimenti del Balance: non sono un preventivo.</Banner>
              <QuoteSummary state="unavailable" lines={[]} reason={data.quote.reason} />
              {plot && plot.passes.length ? (
                <DataTable<PassRef> caption="Passaggi di concimazione di riferimento" rows={plot.passes} rowId={(p) => p.passId}
                  columns={[
                    { key: 'p', header: 'Passaggio', render: (p) => p.passId },
                    { key: 'sku', header: 'Prodotto', render: (p) => p.sku },
                    { key: 'sh', header: 'Quota annua', align: 'right', render: (p) => pct(p.annualShare, 0) },
                    { key: 'w', header: 'Finestra (ore dell’annata)', render: (p) => `${PASS_H(p.startH)}–${PASS_H(p.endH)}` },
                    { key: 'kg', header: 'Quantità di riferimento', align: 'right', render: (p) => <Quantity value={p.referenceKg} unit="kg" /> },
                    { key: 'eur', header: 'Materiale a listino', align: 'right', render: (p) => <Money value={p.referenceMaterialEur} /> },
                  ]} />
              ) : <EmptyState title="Nessun profilo di concimazione" kind="no_data" message="Per questa cultivar/tecnologia il Balance non ha un profilo." />}
              <p className="oe-meta">Fitofarmaci in catalogo: {data.phytosanitary.map((f) => `${f.id} (€ ${formatDecimal(f.eurKg, 2)}/kg)`).join(' · ')}. Sconti quantità, mezzi propri/contoterzista e scorte arrivano con le tranche successive.</p>
            </>
          ) : null}
        </div>
      } />
  );
}
