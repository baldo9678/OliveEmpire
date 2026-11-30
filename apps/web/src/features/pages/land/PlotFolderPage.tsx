import { useRef, useState } from 'react';
import { AuditTimeline, ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, Quantity, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { useRouter } from '../../../routes/router';
import { plotLabel, type AgronomyFolder, type IrrigationQuote, type PassRef, type TreatmentsOverview } from '../../land-api';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';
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
        <div><h1>Cartella agronomica</h1><p className="oe-meta">{plotLabel(plot)} · {plot.locality} ({plot.districtId}) · {plot.cultivar} {TECH_LABEL[plot.tech] ?? plot.tech}</p></div>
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
        <Card title="Acqua e irrigazione">
          <div className="oe-stack">
            <IrrigationStatus folder={data} onChanged={reload} />
            <LockedAction label="Bilancio idrico" kind="parameter" reason={sections.water.reason} />
          </div>
        </Card>
        <Card title="Previsione di raccolto"><LockedAction label="Previsione" kind="parameter" reason={sections.forecast.reason} /></Card>
      </div>
      <Card title="Trattamenti">
        <div className="oe-stack">
          {sections.treatments.blockers.length ? <p>Programmazione cumulativa bloccata — {sections.treatments.blockers.map((b) => `${b.key}: ${b.reason}`).join('; ')}</p> : <p>Nessun passaggio programmato.</p>}
          <div><Button ref={trigger} variant="secondary" onClick={() => setTreatments(true)}>Apri trattamenti cumulativi</Button></div>
        </div>
      </Card>
      <Card title="Azioni compatibili">
        <div className="oe-stack">{data.compatibleActions.filter((a) => a.key !== 'irrigation').map((a) => <LockedAction key={a.key} label={a.label} kind={a.key === 'treatments' ? 'parameter' : 'not_implemented'} reason={a.reason ?? 'Non disponibile'} />)}</div>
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
    <ConfirmDialog open={open} title="Trattamenti cumulativi" object={plot ? `${plotLabel(plot)} · ${formatDecimal(plot.ha)} ha · ${formatDecimal(String(plot.plants))} piante` : undefined}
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

const newKey = (): string => `irrigation-${crypto.randomUUID()}`;
const fmtUtc = (iso: string): string => new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';

/** Impianto irriguo del terreno: stato, preventivo del server e installazione (durata e costo dal Balance, P0-02 approvato). */
function IrrigationStatus({ folder, onChanged }: { folder: AgronomyFolder; onChanged: () => void }) {
  const { refresh } = useSession();
  const { irrigation, plot } = folder;
  const action = folder.compatibleActions.find((a) => a.key === 'irrigation');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const keyRef = useRef<{ intent: string; key: string } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const quote = useApi<{ quote: IrrigationQuote }>(open ? `/agronomy/plots/${encodeURIComponent(plot.id)}/irrigation/quote` : null);
  const q = quote.data?.quote ?? null;

  async function commit() {
    if (!q) return;
    setBusy(true); setFail(null);
    const intent = `${plot.id}|${q.quoteToken}`;
    if (keyRef.current?.intent !== intent) keyRef.current = { intent, key: newKey() };
    try {
      await post(`/agronomy/plots/${encodeURIComponent(plot.id)}/irrigation`, { expectedCapexEur: q.capexEur, quoteToken: q.quoteToken }, { 'Idempotency-Key': keyRef.current.key });
      await refresh(); setOpen(false); onChanged();
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      if (err?.code === 'QUOTE_EXPIRED') { keyRef.current = null; quote.reload(); setFail('Il preventivo è cambiato: controlla il nuovo costo e conferma di nuovo.'); }
      else { setOpen(false); setFail(err?.message ?? 'Installazione non riuscita'); onChanged(); }
    } finally { setBusy(false); }
  }

  return (
    <div className="oe-stack">
      {irrigation.status === 'installed' ? <p><StatusLabel state="ready" label="Impianto installato" /> Costo <Money value={irrigation.capexEur ?? '0'} />, operativo dal {irrigation.installedAt ? fmtUtc(irrigation.installedAt) : ''}.</p> : null}
      {irrigation.status === 'installing' ? <p><StatusLabel state="running" label="Installazione in corso" /> Fine prevista {irrigation.readyAt ? fmtUtc(irrigation.readyAt) : ''}; costo prenotato <Money value={irrigation.capexEur ?? '0'} />.</p> : null}
      {irrigation.status === 'none' ? (
        action?.enabled
          ? <div><Button ref={trigger} variant="secondary" onClick={() => { setOpen(true); setFail(null); }}>Installa impianto irriguo</Button></div>
          : <LockedAction label="Installa impianto irriguo" kind="resource" reason={action?.reason ?? 'Non disponibile'} />
      ) : null}
      {fail && !open ? <Banner tone="danger" title="Operazione non riuscita">{fail}</Banner> : null}
      <ConfirmDialog open={open} title="Installare l’impianto irriguo?" object={`${plotLabel(plot)} · ${formatDecimal(plot.ha)} ha`} submitting={busy}
        confirmLabel="Installa" confirmDisabledReason={q?.blocked?.reason ?? (q ? undefined : 'Preventivo non disponibile')}
        onConfirm={() => void commit()} onCancel={() => setOpen(false)} returnFocusRef={trigger}
        summary={
          <div className="oe-stack">
            {quote.error && !quote.data ? <ErrorState message={quote.error.message} onRetry={quote.reload} /> : null}
            {quote.loading && !q ? <LoadingState label="Calcolo il preventivo" /> : null}
            {q ? (q.capexEur && q.durationRealH && q.readyAtIfStartedNow
              ? <QuoteSummary state="ready" balanceVersion="Balance del mondo"
                  lines={[{ label: 'Superficie', quantity: q.ha, unit: 'ha' }, { label: 'Costo dell’impianto (ettari × costo per ettaro)', amount: q.capexEur }, { label: 'Durata dei lavori (ore reali)', quantity: q.durationRealH, unit: 'h' }]}
                  warnings={[`Fine lavori prevista ${fmtUtc(q.readyAtIfStartedNow)}.`, 'Il costo è prenotato ora e addebitato al completamento.']} />
              : <QuoteSummary state="unavailable" lines={[]} reason={q.blocked?.reason ?? 'Preventivo non disponibile'} />) : null}
            {fail ? <Banner tone="warning">{fail}</Banner> : null}
          </div>} />
    </div>
  );
}
