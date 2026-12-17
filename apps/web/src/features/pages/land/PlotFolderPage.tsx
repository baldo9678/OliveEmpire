import { PhenologyCalendar } from './PhenologyCalendar';
import { useRef, useState } from 'react';
import { AuditTimeline, ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, Quantity, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { useRouter } from '../../../routes/router';
import { plotLabel, type AgronomyFolder, type IrrigationQuote } from '../../land-api';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';
import { TECH_LABEL, pct } from './shared';
import { HarvestDialog, IrrigationPolicyDialog, PruningDialog, TreatmentDialog } from './AgriOps';
import { DeliveryDialog, RenewalDialog } from './AgriPlanning';
import { Link } from '../../../routes/router';

const PASS_H = (h: number) => `${h} h`;

/** OE-012 — Cartella agronomica del terreno. Stato conservato, sezioni non disponibili con motivo, azioni compatibili con blocco esplicito. */
export function PlotFolderPage() {
  const { path } = useRouter();
  const plotId = path.split('/').filter(Boolean)[2] ?? '';
  const { data, error, loading, reload } = useApi<AgronomyFolder>(plotId ? `/agronomy/plots/${encodeURIComponent(plotId)}` : null);
  const [treatments, setTreatments] = useState(false);
  const [dialog, setDialog] = useState<null | 'pruning' | 'harvest' | 'policy' | 'renewal' | 'delivery'>(null);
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
      <PhenologyCalendar key={plot.id} plot={plot}/>
      <section aria-label="Stato del terreno" className="oe-grid oe-grid--kpi">
        <KPI label="Superficie" value={{ status: 'available', value: <Quantity value={plot.ha} unit="ha" /> }} period={`${formatDecimal(String(plot.plants))} piante`} />
        <KPI label="Età biologica" value={{ status: 'available', value: `${plot.biologicalAge} anni` }} period={`acquistato a ${plot.purchaseAge} anni · annata ${plot.acquiredSeasonNo}`} />
        <KPI label="Salute" value={{ status: 'available', value: pct(plot.health, 0) }} period={`soglia minima ${pct(String(data.biology.healthFloor), 0)}`} />
        <KPI label="Fertilità" value={{ status: 'available', value: pct(plot.fertility, 0) }} period={`soglia minima ${pct(String(data.biology.fertilityFloor), 0)}`} />
        <KPI label="Riserve biologiche" value={{ status: 'available', value: formatDecimal(plot.reserves) }} period={`stato dell’annata ${plot.stateSeasonNo}`} />
        <KPI label="Potenziale teorico" value={{ status: 'available', value: <Quantity value={plot.potentialKg} unit="kg" /> }} period={`${pct(plot.potentialShare, 0)} del potenziale a maturità (${formatDecimal(plot.matureKg)} kg)`} />
      </section>
      <Banner tone="info" title="Potenziale e stato non sono una previsione di raccolto">
        Il potenziale è il denominatore biologico (ettari × resa × curva d’età). Salute, fertilità e riserve si aggiornano a fine annata con clima, acqua, concimi e potatura; senza serie climatica restano invariate.
      </Banner>
      <div className="oe-grid oe-grid--2">
        <Card title="Acqua e irrigazione">
          <div className="oe-stack">
            <IrrigationStatus folder={data} onChanged={reload} />
            {sections.water.status === 'available'
              ? <p>Riserva {formatDecimal(sections.water.value.soilWaterMm)} mm · pioggia {formatDecimal(sections.water.value.rainMm)} mm · irrigazione {formatDecimal(sections.water.value.irrigationMm)} mm · ET {formatDecimal(sections.water.value.etMm)} mm · spesa <Money value={sections.water.value.waterCostEur} /> <span className="oe-meta">({sections.water.value.provenance})</span></p>
              : <LockedAction label="Bilancio idrico" kind="parameter" reason={sections.water.reason} />}
            <div className="oe-row"><Link to={`/uliveti/terreni/${plot.id}/clima`}>Clima e bilancio idrico</Link><Link to={`/uliveti/terreni/${plot.id}/salute`}>Diagnostica fitosanitaria</Link></div>
          </div>
        </Card>
        <Card title="Previsione di raccolto">
          {sections.forecast.status === 'available'
            ? <div className="oe-stack"><p>Stima <Quantity value={sections.forecast.value.yieldKg} unit="kg" />, raccolti <Quantity value={sections.forecast.value.harvestedKg} unit="kg" />, raccoglibili <Quantity value={sections.forecast.value.harvestableKg} unit="kg" /> · peso medio {formatDecimal(sections.forecast.value.weightG)} g</p><p className="oe-meta">{sections.forecast.value.note}</p></div>
            : <LockedAction label="Previsione" kind="parameter" reason={sections.forecast.reason} />}
        </Card>
      </div>
      <Card title="Trattamenti">
        <div className="oe-stack">
          <p>{sections.treatments.passes ? `${sections.treatments.passes} passaggi registrati per questo terreno.` : 'Nessun passaggio programmato.'}</p>
          <div className="oe-row">
            <Button ref={trigger} variant="secondary" onClick={() => setTreatments(true)}>Trattamenti cumulativi</Button>
            <Button variant="secondary" onClick={() => setDialog('pruning')}>{plot.tech === 'T' ? 'Potatura selettiva' : 'Potatura meccanica'}</Button>
            <Button variant="secondary" onClick={() => setDialog('harvest')}>Raccolta</Button>
            {data.irrigation.status === 'installed' ? <Button variant="secondary" onClick={() => setDialog('policy')}>Politica irrigua</Button> : null}
            <Button variant="secondary" onClick={() => setDialog('delivery')}>Conferimento</Button>
            {plot.tech !== 'T' ? <Button variant="secondary" onClick={() => setDialog('renewal')}>Rinnovo impianto</Button> : null}
            <Link to={`/uliveti/terreni/${plot.id}/storico`}>Storico e calibri</Link>
          </div>
        </div>
      </Card>
      <Card title="Azioni compatibili">
        <div className="oe-stack">{data.compatibleActions.filter((a) => !a.enabled).map((a) => <LockedAction key={a.key} label={a.label} kind={a.key === 'treatments' ? 'parameter' : 'not_implemented'} reason={a.reason ?? 'Non disponibile'} />)}</div>
      </Card>
      <Card title="Storico">
        <AuditTimeline events={data.history.map((h, i) => ({ id: `${h.type}-${i}`, at: h.at, description: h.label }))} emptyMessage="Nessun evento registrato per questo terreno" />
      </Card>
      <TreatmentDialog open={treatments} plot={{ id: plot.id, districtId: plot.districtId, label: `${plotLabel(plot)} · ${formatDecimal(plot.ha)} ha` }} onClose={() => setTreatments(false)} onDone={reload} returnFocusRef={trigger} />
      <PruningDialog open={dialog === 'pruning'} plot={{ id: plot.id, districtId: plot.districtId, tech: plot.tech, label: `${plotLabel(plot)} · ${formatDecimal(plot.ha)} ha` }} onClose={() => setDialog(null)} onDone={reload} returnFocusRef={trigger} />
      <HarvestDialog open={dialog === 'harvest'} plot={{ id: plot.id, districtId: plot.districtId, tech: plot.tech, label: `${plotLabel(plot)} · ${formatDecimal(plot.ha)} ha` }}
        windows={data.harvestWindows ?? null} enabled={!!data.compatibleActions.find((a) => a.key === 'harvest')?.enabled} reason={data.compatibleActions.find((a) => a.key === 'harvest')?.reason ?? null} onClose={() => setDialog(null)} onDone={reload} returnFocusRef={trigger} />
      <RenewalDialog open={dialog === 'renewal'} plotId={plot.id} label={`${plotLabel(plot)} · ${formatDecimal(plot.ha)} ha`} onClose={() => setDialog(null)} onDone={reload} returnFocusRef={trigger} />
      <DeliveryDialog open={dialog === 'delivery'} onClose={() => setDialog(null)} returnFocusRef={trigger} />
      <IrrigationPolicyDialog open={dialog === 'policy'} plotId={plot.id} label={`${plotLabel(plot)} · ${formatDecimal(plot.ha)} ha`} onClose={() => setDialog(null)} onDone={reload} returnFocusRef={trigger} />
    </div>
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
