import { AlphaArt } from '../../../art/AlphaArt';
import { duration } from './PhenologyCalendar';
import { DeliveryDialog } from './AgriPlanning';
import { post } from '../../api';
import { HarvestDialog, MaterialsDialog, PASS_LABEL, TreatmentDialog } from './AgriOps';
import { OliveTree } from '../../../art/OliveTree';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, Quantity, StatusLabel } from '../../../ui/components';
import { Banner, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { plotLabel, type AgronomyFolder, type PlotDto, type PlotsResponse } from '../../land-api';
import { useApi } from '../../session';
import { useOperationalFilter } from '../../operational-preferences';
import { PlotLink, TECH_LABEL, pct, purchasePath } from './shared';


/** OE-002 — Uliveti. Elenco reale dei terreni dell'azienda: stato agronomico persistente e potenziale teorico (non una previsione). */
export function UlivetiPage() {
  const { data, error, loading, reload } = useApi<PlotsResponse>('/land/plots');
  const [district, setDistrict] = useOperationalFilter('plots.district', 'all');
  const [cultivar, setCultivar] = useOperationalFilter('plots.cultivar', 'all');
  const [assist, setAssist] = useState('');
  const [technical,setTechnical]=useState(false);
  const [query,setQuery]=useState('');
  const plots = data?.plots ?? [];
  const filtered = useMemo(() => plots.filter((p) => (district === 'all' || p.districtId === district) && (!query.trim() || [plotLabel(p),p.locality,p.districtId,p.cultivar,p.tech,p.id].join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) && (cultivar === 'all' || p.cultivar === cultivar)), [plots, district, cultivar, query]);
  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading && !data) return <LoadingState label="Carico i terreni" />;
  if (!data) return null;
  const districtOpts = [...new Map(plots.map((p) => [p.districtId, p.locality])).entries()].map(([value, label]) => ({ value, label: `${label} (${value})` }));
  const cultivarOpts = [...new Set(plots.map((p) => p.cultivar))].sort().map((c) => ({ value: c, label: c }));
  const potential = filtered.reduce((a, p) => a + Number(p.potentialKg), 0);
  return (
    <div className="oe-stack">
      <div className="oe-page-head">
        <div><h1>Uliveti</h1><p className="oe-meta">Terreni dell’azienda, stato agronomico e potenziale teorico.</p></div>
        <Link to={purchasePath()} className="oe-btn oe-btn--primary">Acquista terreno</Link>
      </div>
      {data.starterLand.status !== 'assigned' && data.starterLand.status !== 'not_chosen' ? (
        <Banner tone="warning" title="Terreno starter non ancora assegnato">
          {data.starterLand.choice ? <>La tua scelta ({data.starterLand.choice.cultivar} · {TECH_LABEL[data.starterLand.choice.tech] ?? data.starterLand.choice.tech} · {data.starterLand.choice.districtId}) è registrata. </> : null}
          {data.starterLand.reason}. Nel frattempo puoi acquistare terreni dal catalogo.
        </Banner>) : null}
      <section aria-label="Riepilogo terreni" className="oe-grid oe-grid--kpi">
        <KPI label="Appezzamenti" value={{ status: 'available', value: String(data.summary.plots) }} scope="tutta l’azienda" />
        <KPI label="Superficie" value={{ status: 'available', value: formatDecimal(data.summary.ha) }} unit="ha" />
        <KPI label="Piante" value={{ status: 'available', value: formatDecimal(String(data.summary.plants)) }} />
        <KPI label="Potenziale teorico" value={{ status: 'available', value: formatDecimal(String(Math.round(potential))) }} unit="kg/anno" period="denominatore biologico, non previsione di raccolto" />
      </section>
      {plots.length === 0 ? (
        <EmptyState title="Nessun terreno" kind="no_data" message="L’azienda non possiede ancora terreni. Scegli un distretto e acquista il primo appezzamento dal catalogo." cta={{ label: 'Apri la mappa dei distretti', href: '/uliveti/mappa' }} />
      ) : (
        <>
        <div className="oe-land-focus" id="oe-plot-calendar">
          <label className="oe-field">Terreno selezionato<select value={assist || plots[0]?.id || ''} onChange={(e) => setAssist(e.target.value)}>{plots.map((p) => <option key={p.id} value={p.id}>{plotLabel(p)}</option>)}</select></label>
          {(() => { const selected = plots.find((p) => p.id === (assist || plots[0]?.id)); return selected ? <LandActions key={selected.id} plot={selected} onChanged={reload}/> : null; })()}
        </div>
        <Card title="Terreni">
          <div className="oe-stack">
            <FilterBar filters={[
              { id: 'district', label: 'Distretto', value: district, options: [{ value: 'all', label: 'Tutti i distretti' }, ...districtOpts] },
              { id: 'cultivar', label: 'Cultivar', value: cultivar, options: [{ value: 'all', label: 'Tutte le cultivar' }, ...cultivarOpts] },
            ]} onChange={(id, v) => (id === 'district' ? setDistrict(v) : setCultivar(v))} onReset={() => { setDistrict('all'); setCultivar('all'); }} resultCount={filtered.length} scopeLabel="terreni" />
            <label className="oe-field">Cerca terreno<input value={query} onChange={e=>setQuery(e.target.value)}/></label><div className="oe-plot-grid">{filtered.map(p=><article className="oe-plot-card" key={p.id}><div className="oe-plot-art"><AlphaArt name="orchard" className="oe-orchard-art" fallback={<OliveTree age={p.biologicalAge} health={Number(p.health)*100} seed={p.id} size={128} procedural/>}/><span className="oe-art-note">Paesaggio indicativo</span></div><div className="oe-stack"><strong>{plotLabel(p)}</strong><span>{p.locality} · {TECH_LABEL[p.tech]??p.tech}</span><strong>{formatDecimal(p.ha)} ha · {p.biologicalAge} anni</strong><span>Salute {pct(p.health,0)} · Fertilità {pct(p.fertility,0)}</span><Link className="oe-btn oe-btn--primary" to={`/uliveti/terreni/${p.id}`}>Gestisci terreno</Link><button className="oe-btn oe-btn--secondary" onClick={()=>{setAssist(p.id);document.getElementById("oe-plot-calendar")?.scrollIntoView({block:"start"});}}>Seleziona terreno</button></div></article>)}</div>
            <button className="oe-btn oe-btn--secondary" onClick={()=>setTechnical(v=>!v)}>{technical?'Nascondi tabella tecnica':'Mostra tabella tecnica'}</button>
            {technical?<DataTable<PlotDto> caption="Terreni dell’azienda" rows={filtered} rowId={(p) => p.id} searchValue={(p) => [plotLabel(p), p.locality, p.districtId, p.cultivar, p.tech, p.id].join(" ")} state={filtered.length ? 'ready' : 'empty'} emptyMessage="Nessun terreno con questi filtri"
              columns={[
                { key: 'plot', header: 'Terreno', render: (p) => <PlotLink id={p.id}>{plotLabel(p)}</PlotLink>, sortValue: (p) => plotLabel(p) },
                { key: 'district', header: 'Distretto', render: (p) => `${p.locality}`, sortValue: (p) => p.locality },
                { key: 'cultivar', header: 'Cultivar · sistema', render: (p) => `${p.cultivar} · ${p.tech}`, sortValue: (p) => p.cultivar },
                { key: 'ha', header: 'Ettari', align: 'right', render: (p) => <Quantity value={p.ha} unit="ha" />, sortValue: (p) => Number(p.ha) },
                { key: 'plants', header: 'Piante', align: 'right', render: (p) => formatDecimal(String(p.plants)), sortValue: (p) => p.plants },
                { key: 'age', header: 'Età biologica', align: 'right', render: (p) => `${p.biologicalAge} anni`, sortValue: (p) => p.biologicalAge },
                { key: 'health', header: 'Salute', align: 'right', render: (p) => pct(p.health, 0), sortValue: (p) => Number(p.health) },
                { key: 'fert', header: 'Fertilità', align: 'right', render: (p) => pct(p.fertility, 0), sortValue: (p) => Number(p.fertility) },
                { key: 'res', header: 'Riserva', align: 'right', render: (p) => formatDecimal(p.reserves), sortValue: (p) => Number(p.reserves) },
                { key: 'pot', header: 'Potenziale teorico', align: 'right', render: (p) => <Quantity value={p.potentialKg} unit="kg" />, sortValue: (p) => Number(p.potentialKg) },
              ]} />:null}
            <p className="oe-meta"><StatusLabel state="ready" label="Dati dal server" /> Salute, fertilità e riserva sono lo stato conservato; le dinamiche stagionali dipendono dal clima, non ancora disponibile.</p>
          </div>
        </Card>
        </>
      )}
    </div>
  );
}


type LandWindows = { seasonNo: number; elapsedH: number; currentPhase: string; phases: Array<{ key: string; startH: number; endH: number }>; operations: Array<{ passId: string; kind: string; sku: string | null; startH: number; endH: number }> };
const PHASES: Record<string, string> = { rest: 'Riposo vegetativo', vegetative: 'Ripresa vegetativa', flower: 'Fioritura', set: 'Allegagione', growth: 'Accrescimento', mature: 'Maturazione' };

/** Azioni rapide: le finestre descrivono il periodo, la disponibilità effettiva è verificata dal server. */
function LandActions({ plot, onChanged }: { plot: PlotDto; onChanged: () => void }) {
  const windows = useApi<LandWindows>(`/agronomy/plots/${encodeURIComponent(plot.id)}/windows`, [plot.id]);
  const folder = useApi<AgronomyFolder>(`/agronomy/plots/${encodeURIComponent(plot.id)}`, [plot.id]);
  const [dialog, setDialog] = useState<null | 'materials' | 'treatment' | 'harvest' | 'delivery'>(null);
  const agenda = useApi<{ seasonNo: number; passes: Array<{ plotId: string; passId: string; seasonNo: number; status: string; blockReason: string | null }> }>(`/agronomy/agenda?districtId=${encodeURIComponent(plot.districtId)}`, [plot.districtId]);
  const stock = useApi<{ stock: Array<{ sku: string; availableKg: number }> }>(`/agronomy/materials?districtId=${encodeURIComponent(plot.districtId)}`, [plot.districtId]);
  const [estimates, setEstimates] = useState<Record<string, { sku: string; materialKg: number }> | null>(null);
  const [estimateError, setEstimateError] = useState(false);
  const [revision, setRevision] = useState(0);
  const fertilizerIds = JSON.stringify((windows.data?.operations ?? []).filter(o => o.kind === 'fertilizer').map(o => o.passId));
  useEffect(() => {
    const ids: string[] = JSON.parse(fertilizerIds);
    if (!ids.length) { setEstimates({}); return; }
    let cancelled = false; setEstimates(null); setEstimateError(false);
    post<{quote: {passes: Array<{passId: string; sku: string | null; materialKg: number}>}}>('/agronomy/operations/quote', {kind:'treatment', request:{districtId:plot.districtId, plotIds:[plot.id], mode:'ct', ctTier:'M', passes:ids.map(passId=>({passId, doseFraction:1}))}})
      .then(({quote}) => { if (!cancelled) setEstimates(Object.fromEntries(quote.passes.filter(p => p.sku).map(p => [p.passId, {sku:p.sku!, materialKg:p.materialKg}]))); })
      .catch(() => { if (!cancelled) setEstimateError(true); });
    return () => { cancelled = true; };
  }, [fertilizerIds, plot.id, plot.districtId, revision, windows.data?.seasonNo]);
  const refreshLand = () => { folder.reload(); windows.reload(); agenda.reload(); stock.reload(); setRevision(v => v + 1); onChanged(); };
  const trigger = useRef<HTMLButtonElement | null>(null);
  const reload = useRef(() => {}); reload.current = () => { windows.reload(); agenda.reload(); stock.reload(); };
  useEffect(() => { const timer = window.setInterval(() => { if (document.visibilityState === 'visible') reload.current(); }, 60000); return () => window.clearInterval(timer); }, []);
  const d = windows.data;
  const open = d?.operations.filter(o => d.elapsedH >= o.startH && d.elapsedH < o.endH) ?? [];
  const current = d?.phases.find(p => p.key === d.currentPhase && d.elapsedH >= p.startH && d.elapsedH < p.endH);
  const action = folder.data?.compatibleActions.find(a => a.key === 'harvest');
  const historyReady = !agenda.error && !!agenda.data && !!d && agenda.data.seasonNo === d.seasonNo;
  const statusOf = (passId: string) => {
    if (!historyReady) return 'Stato non disponibile';
    const matches = agenda.data!.passes.filter(p => p.plotId === plot.id && p.seasonNo === d!.seasonNo && p.passId === passId);
    if (matches.some(p => p.status === 'running')) return 'In corso';
    if (matches.some(p => p.status === 'authorized')) return 'Programmato';
    if (matches.some(p => p.status === 'completed')) return 'Eseguito';
    if (matches.some(p => p.status === 'blocked')) return 'Bloccato · verifica';
    return 'Da fare';
  };
  const plotInfo = { id: plot.id, districtId: plot.districtId, tech: plot.tech, label: plotLabel(plot) };
  return <section className="oe-land-panel" aria-label="Azioni del terreno">
    <div className="oe-land-top"><div><span className="oe-land-eyebrow">IL TUO ULIVETO</span><h2>{plotLabel(plot)}</h2><p>{plot.locality} · {formatDecimal(plot.ha)} ha · {TECH_LABEL[plot.tech] ?? plot.tech}</p></div>
      <div className="oe-land-phase"><span>FASE ATTUALE {d ? `· ANNATA ${d.seasonNo}` : ''}</span><strong>{d ? PHASES[d.currentPhase] ?? d.currentPhase : windows.error ? 'Fase non disponibile' : 'Caricamento…'}</strong>{d && current ? <small>Termina tra {duration(current.endH - d.elapsedH)}</small> : null}</div></div>
    <div className="oe-land-period"><strong>In questo periodo</strong>{windows.error ? <span>Impossibile caricare le finestre. <button className="oe-land-retry" onClick={windows.reload}>Riprova</button></span> : !d ? <span>Caricamento trattamenti…</span> : <span>{open.length ? open.map(o => PASS_LABEL[o.passId] ?? o.passId).join(' · ') : 'Nessun trattamento in finestra ora'}</span>}<small>Finestre aperte: verifica disponibilità e costi nel preventivo.</small></div>
    <details className="oe-land-treatments" open><summary>Trattamenti dell’annata · stato e concime</summary>
      {agenda.error ? <p>Stato dei trattamenti non disponibile. <button className="oe-land-retry" onClick={agenda.reload}>Riprova</button></p> : null}
      {d ? <div className="oe-land-treatment-list">{d.operations.map(o => {
        const status = statusOf(o.passId); const estimate = estimates?.[o.passId];
        const material = estimate && stock.data ? stock.data.stock.find(x => x.sku === estimate.sku)?.availableKg ?? 0 : null;
        const isOpen = d.elapsedH >= o.startH && d.elapsedH < o.endH;
        const window = isOpen ? 'In finestra' : d.elapsedH < o.startH ? 'Prossimamente' : 'Finestra chiusa';
        return <div className="oe-land-treatment" key={o.passId}><div><strong>{PASS_LABEL[o.passId] ?? o.passId}</strong><small>{window}</small></div><div className="oe-land-treatment-info"><strong>{status}</strong>{o.kind === 'fertilizer' && (status === 'Da fare' || status === 'Bloccato · verifica') ? <small>{estimate && material !== null ? `${estimate.sku}: ${formatDecimal(material.toFixed(1))} kg disponibili / ${formatDecimal(estimate.materialKg.toFixed(1))} kg necessari${material + 1e-9 < estimate.materialKg ? ` · mancano ${formatDecimal((estimate.materialKg-material).toFixed(1))} kg` : ' · sufficienti'}` : estimateError || stock.error || (estimates !== null && !estimate) ? 'Quantità non disponibile' : 'Calcolo concime…'}</small> : null}</div></div>;
      })}</div> : <p>Caricamento trattamenti…</p>}
      <p className="oe-meta">Concime stimato per singolo passaggio alla dose raccomandata; scorte libere del distretto, non sommare la disponibilità tra passaggi con lo stesso prodotto. Il preventivo conferma quantità e fattibilità. Un intervento eseguito può essere stato parziale.</p>
    </details>
    <div className="oe-land-actions"><button ref={trigger} className="oe-btn oe-btn--primary" onClick={() => setDialog('treatment')}>Trattamenti</button><button className="oe-btn oe-btn--secondary" onClick={() => setDialog('materials')}>Compra concimi e fitofarmaci</button><button className="oe-btn oe-btn--secondary" onClick={() => setDialog('harvest')}>Raccogli</button><button className="oe-btn oe-btn--secondary" onClick={() => setDialog('delivery')}>Conferisci</button></div>
    <div className="oe-land-foot"><span>Salute {pct(plot.health,0)} · Fertilità {pct(plot.fertility,0)}</span><Link to={`/uliveti/terreni/${plot.id}`}>Dettagli e altre operazioni →</Link></div>
    {dialog === 'treatment' ? <TreatmentDialog open plot={plotInfo} onClose={() => setDialog(null)} onDone={refreshLand} returnFocusRef={trigger}/> : null}
    {dialog === 'materials' ? <MaterialsDialog open districts={[plot.districtId]} onClose={() => { setDialog(null); stock.reload(); setRevision(v => v + 1); }} returnFocusRef={trigger}/> : null}
    {dialog === 'harvest' && folder.data ? <HarvestDialog open plot={plotInfo} windows={folder.data.harvestWindows ?? null} enabled={!!action?.enabled} reason={action?.reason ?? null} onClose={() => setDialog(null)} onDone={() => { folder.reload(); onChanged(); }} returnFocusRef={trigger}/> : null}
    {dialog === 'harvest' && !folder.data ? <div role="status">{folder.error ? <>Dati di raccolta non disponibili. <button onClick={folder.reload}>Riprova</button></> : 'Carico i dati di raccolta…'} <button onClick={() => setDialog(null)}>Chiudi</button></div> : null}
    {dialog === 'delivery' ? <DeliveryDialog open onClose={() => setDialog(null)} returnFocusRef={trigger}/> : null}
  </section>;
}
