import { useEffect, useRef, useState } from 'react';
import { DataTable, ErrorState, LoadingState, Money, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { ApiError, post } from '../../api';
import { plotLabel, type PlotDto, type HarvestWindow } from '../../land-api';
import { useApi } from '../../session';
import { HarvestDialog, MaterialsDialog, PASS_LABEL, PruningDialog, TreatmentDialog, type OperationQuote } from './AgriOps';
import { PlotLink, pct } from './shared';

/**
 * M13 P2 — Assistente agronomico essenziale. Suggerisce, non esegue: riunisce dati e preventivi già esistenti (cartella
 * agronomica, finestre operative, preventivo trattamenti, preventivo materiali) e rimanda alle operazioni già disponibili.
 * Niente formule nuove: ciò che non è determinabile è dichiarato come tale.
 */
interface Folder { plot: PlotDto; sections: { water: { status: string; reason?: string; value?: { soilWaterMm: string; etMm: string; rainMm: string; irrigationMm: string; floweringCoverage: string | null; summerCoverage: string | null; provenance: string } }; forecast: { status: string; reason?: string; value?: { yieldKg: string; harvestableKg: string; diseaseLoss?: number; diseaseRisks?: Array<{name:string;probability:number;unprotected:number;loss:number}>; note: string } } };
  harvestWindows: { table: HarvestWindow | null; oil: HarvestWindow }; irrigation: { status: string } }
interface Windows { seasonNo: number; elapsedH: number; operations: Array<{ passId: string; kind: string; sku: string | null; startH: number; endH: number }> }
interface Mats { suppliers: Array<{ tier: string }> }
const utc = (iso: string) => new Date(iso).toLocaleDateString('it-IT', { timeZone: 'UTC', day: '2-digit', month: 'short' });
const METHOD_LABELS: Record<string, string> = { DO: "Dolcificazione", SV: "Sivigliano", GR: "Greco", CA: "Californiano", SS: "Sotto sale" };
const MATURITY: Record<string, string> = { green: "Verdi", turning: "Invaiate", black: "Nere", early: "Precoce", optimal: "Ottimale", late: "Tardiva" };
const maturityDate = (iso: string) => new Date(iso).toLocaleString("it-IT", { timeZone: "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " UTC";
const WIN: Record<string, string> = { not_yet: 'non ancora aperta', open: 'APERTA ORA', closed: 'chiusa per questa annata' };
const num = (v: unknown, d = 0) => formatDecimal(Number(v).toFixed(d));

export function AgronomyAssistant({ plot }: { plot: PlotDto }) {
  const folder = useApi<Folder>(`/agronomy/plots/${plot.id}`, [plot.id]);
  const win = useApi<Windows>(`/agronomy/plots/${plot.id}/windows`, [plot.id]);
  const mats = useApi<Mats>('/agronomy/materials');
  const [quote, setQuote] = useState<OperationQuote | null>(null); const [qErr, setQErr] = useState<string | null>(null);
  const [miss, setMiss] = useState<Record<string, { kg: number; eur: string | null }>>({});
  const [dlg, setDlg] = useState<null | 'treat' | 'prune' | 'harvest' | 'mat'>(null); const trigger = useRef<HTMLButtonElement | null>(null);
  type Strategy='table'|'mixed'|'oil';
  const storageKey='oe:agri-strategy:'+plot.id+':'+(win.data?.seasonNo??'');
  const [strategy,setStrategy]=useState<Strategy>('table');
  useEffect(()=>{
    if(!win.data||!folder.data)return;
    let saved:string|null=null;try{saved=localStorage.getItem(storageKey);}catch{}
    setStrategy(!folder.data.harvestWindows.table?'oil':saved==='oil'||saved==='mixed'||saved==='table'?saved:'table');
  },[storageKey,!!folder.data]);
  const dose=strategy==='oil'?'0.65':strategy==='mixed'?'0.85':'1';
  const open = (win.data?.operations ?? []).filter((o) => o.kind !== 'phytosanitary' && win.data && win.data.elapsedH >= o.startH && win.data.elapsedH <= o.endH);
  const openFito = (win.data?.operations ?? []).filter((o) => o.kind === 'phytosanitary' && win.data && win.data.elapsedH >= o.startH && win.data.elapsedH <= o.endH);
  const recommended=[...open.filter(o=>strategy!=='oil'||o.passId!=='CO04_B'),...openFito].map(o=>o.kind==='fertilizer'?{passId:o.passId,doseFraction:Number(dose)}:o.kind==='phytosanitary'?{passId:o.passId,sku:o.passId==='FT_2'?'FT02':'FT01'}:{passId:o.passId});
  const key = JSON.stringify(recommended);
  const initialPlan={dose,passes:quote?recommended.filter(p=>quote.passes.some(q=>q.passId===p.passId&&q.status==='planned')):recommended};
  const tier = mats.data?.suppliers?.[0]?.tier;
  useEffect(() => {
    setQuote(null); setQErr(null); setMiss({});
    if (!win.data || !recommended.length) return;
    let cancelled = false;
    (async () => {
      try {
        const passes = recommended;
        const q = (await post<{ quote: OperationQuote }>('/agronomy/operations/quote', { kind: 'treatment', request: { districtId: plot.districtId, plotIds: [plot.id], mode: 'ct', ctTier: 'M', passes } })).quote;
        if (cancelled) return; setQuote(q);
        const out: Record<string, { kg: number; eur: string | null }> = {};
        for (const m of q.materials) {
          const kg = Math.max(0, m.requiredKg - m.availableKg); if (kg <= 0) continue;
          let eur: string | null = null;
          if (tier) { try { eur = (await post<{ quote: { totalEur: string } }>('/agronomy/materials/quote', { districtId: plot.districtId, sku: m.sku, qtyKg: Math.ceil(kg), supplierTier: tier })).quote.totalEur; } catch { eur = null; } }
          out[m.sku] = { kg, eur };
        }
        if (!cancelled) setMiss(out);
      } catch (e) { if (!cancelled) setQErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); }
    })();
    return () => { cancelled = true; };
  }, [plot.id, key, !!win.data, tier]); // eslint-disable-line react-hooks/exhaustive-deps
  if (folder.error && !folder.data) return <ErrorState message={folder.error.message} onRetry={folder.reload} />;
  if (win.error && !win.data) return <ErrorState message={win.error.message} onRetry={win.reload} />;
  if (!folder.data || !win.data) return <LoadingState label="Carico l’assistente agronomico" />;
  const f = folder.data; const w = f.sections.water; const hw = f.harvestWindows;
  const missEur = Object.values(miss).reduce((a, m) => a + Number(m.eur ?? 0), 0); const missUnknown = Object.values(miss).some((m) => m.eur === null);
  const label = `${plotLabel(plot)}`;
  return (
    <Card title={`Assistente agronomico — ${label}`}>
      <div className="oe-stack" data-testid="agro-assistant">
        <p className="oe-meta">Obiettivo salvato su questo dispositivo per il terreno e l’annata selezionati. Ogni intervento richiede conferma.</p>
        <label className="oe-stack"><strong>Obiettivo di questa annata</strong><select value={strategy} onChange={e=>{const v=e.target.value as Strategy;setStrategy(v);try{localStorage.setItem(storageKey,v);}catch{}}}>
          {hw.table?<><option value="table">Olive da mensa — calibro e resa</option><option value="mixed">Misto — equilibrio</option></>:null}
          <option value="oil">Olio — contenimento dei costi</option>
        </select></label>
        <p className="oe-meta">{strategy==='oil'?'Dose concimi al 65%; secondo passaggio CO04 non consigliato. Mantiene trinciatura e protezioni preventive.':strategy==='mixed'?'Dose concimi all’85%; tutti i passaggi preventivi in finestra.':'Dose concimi al 100%; tutti i passaggi preventivi in finestra.'} Puoi modificare ogni passaggio prima di confermare.</p>
        <div className="oe-grid oe-grid--kpi">
          <div><strong>Terreno</strong><br />Salute {pct(plot.health, 0)} · Fertilità {pct(plot.fertility, 0)} · Riserva {formatDecimal(plot.reserves)}</div>
          <div><strong>Stagione</strong><br />Annata {win.data.seasonNo}, ora {num(win.data.elapsedH)} dall’inizio.<br />{open.length || openFito.length ? `Finestre aperte: ${[...open, ...openFito].map((o) => PASS_LABEL[o.passId] ?? o.passId).join(', ')}` : 'Nessuna finestra di trattamento aperta ora.'}</div>
          <div><strong>Acqua</strong><br />{w.status === 'available' && w.value ? `Acqua nel suolo ${num(w.value.soilWaterMm, 1)} mm · pioggia ${num(w.value.rainMm, 1)} · irrigazione ${num(w.value.irrigationMm, 1)} · copertura fioritura ${w.value.floweringCoverage ?? 'n.d.'} · estate ${w.value.summerCoverage ?? 'n.d.'} (${w.value.provenance})` : `Non determinabile: ${w.reason ?? 'bilancio idrico non disponibile'}`}<br />Impianto irriguo: {f.irrigation.status === 'installed' ? 'installato' : f.irrigation.status === 'none' ? 'assente' : f.irrigation.status}</div>
          <div><strong>Raccolto atteso</strong><br />{f.sections.forecast.status === 'available' && f.sections.forecast.value ? `${num(f.sections.forecast.value.yieldKg)} kg stimati, ${num(f.sections.forecast.value.harvestableKg)} kg raccoglibili ora` : `Non determinabile: ${f.sections.forecast.reason ?? 'previsione non disponibile'}`}</div>
        </div>
        {f.sections.forecast.value?.diseaseRisks ? <DataTable caption="Fitopatie — rischio maturato e danno al raccolto" rows={f.sections.forecast.value.diseaseRisks} rowId={r=>r.name} columns={[
          {key:'name',header:'Patologia',render:r=>r.name},{key:'raw',header:'Senza protezione',render:r=>pct(String(r.unprotected),1)},{key:'risk',header:'Rischio effettivo',render:r=>pct(String(r.probability),1)},{key:'loss',header:'Danno',render:r=>pct(String(r.loss),1)}
        ]}/> : null}
        <DataTable caption="Finestra di raccolta" rows={[...(hw.oil ? [{ id: 'oil', n: 'Olio', ...hw.oil }] : []), ...(hw.table ? [{ id: 'table', n: 'Mensa', ...hw.table }] : [])]} rowId={(r) => r.id}
          columns={[{ key: 'n', header: 'Destinazione', render: (r) => r.n }, { key: 'w', header: 'Dal – al', render: (r) => `${utc(r.from)} – ${utc(r.to)}` }, { key: "mat", header: "Maturazione attuale", render: (r) => r.status === "open" && r.maturity ? MATURITY[r.maturity] ?? r.maturity : "—" }, { key: "methods", header: "Metodi compatibili", render: (r) => r.id === "table" && r.status === "open" && r.compatibleMethods ? (r.compatibleMethods.length ? r.compatibleMethods.map(m => METHOD_LABELS[m] ?? m).join(", ") : "Nessuno") : "—" }, { key: "phases", header: "Transizioni previste", render: (r) => r.transitions ? `${r.id === "table" ? "Invaiatura" : "Ottimale"}: ${maturityDate(r.transitions[0])}; ${r.id === "table" ? "Nere" : "Tardiva"}: ${maturityDate(r.transitions[1])}` : "—" }, { key: 's', header: 'Stato', render: (r) => <StatusLabel state={r.status === 'open' ? 'running' : r.status === 'closed' ? 'locked' : 'ready'} label={WIN[r.status] ?? r.status} /> }]} />
        {qErr ? <Banner tone="warning" title="Trattamenti consigliati non calcolabili">{qErr}</Banner> : null}
        {!open.length && !openFito.length ? <Banner tone="info">Nessun trattamento consigliato in questo momento: non ci sono passaggi nella loro finestra.</Banner> : null}
        {quote ? (
          <div className="oe-stack">
            <DataTable caption="Trattamenti consigliati ora (finestre aperte)" rows={quote.passes} rowId={(p) => p.key} columns={[
              { key: 'p', header: 'Passaggio', render: (p) => PASS_LABEL[p.passId] ?? p.passId },
              { key: 's', header: 'Stato', render: (p) => (p.status === 'planned' ? <StatusLabel state="ready" label="Pianificabile" /> : <StatusLabel state="locked" label="Escluso" reason={p.reason ?? ''} />) },
              { key: 'm', header: 'Materiale', align: 'right', render: (p) => (p.materialKg ? `${num(p.materialKg)} kg` : '—') },
              { key: 'c', header: 'Costo lavorazione', align: 'right', render: (p) => <Money value={p.costEur} /> }]} />
            <DataTable caption="Materiali necessari, scorte e mancanze" rows={quote.materials} rowId={(m) => m.sku} columns={[
              { key: 'k', header: 'Materiale', render: (m) => m.sku }, { key: 'r', header: 'Necessario', align: 'right', render: (m) => `${num(m.requiredKg)} kg` },
              { key: 'a', header: 'In scorta', align: 'right', render: (m) => `${num(m.availableKg)} kg` },
              { key: 'x', header: 'Da acquistare', align: 'right', render: (m) => (miss[m.sku] ? `${num(Math.ceil(miss[m.sku]!.kg))} kg${miss[m.sku]!.eur ? ` · ${num(miss[m.sku]!.eur, 2)} €` : ' · costo n.d.'}` : m.ok ? '—' : '…') }]} />
            <p className="oe-meta">Costo stimato: lavorazioni (contoterzisti, fascia M) <Money value={quote.totalCostEur} />{Object.keys(miss).length ? <> + materiali mancanti {missUnknown ? 'n.d.' : <Money value={missEur.toFixed(2)} />} (fornitore «{tier}», preventivo del momento)</> : ' · materiali già in scorta'}.</p>
            {quote.warnings.map((x) => <p key={x} className="oe-meta">{x}</p>)}
          </div>) : null}
        {openFito.length ? <p className="oe-meta">Prevenzione consigliata: FT01 contro le patologie fungine in primavera e autunno, FT02 contro la mosca in estate. Modificabile.</p> : null}
        <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <Button ref={trigger} onClick={() => setDlg('treat')}>Autorizza trattamenti</Button>
          {Object.keys(miss).length ? <Button variant="secondary" onClick={() => setDlg('mat')}>Acquista materiali mancanti</Button> : null}
          <Button variant="secondary" onClick={() => setDlg('prune')}>Potatura</Button>
          <Button variant="secondary" onClick={() => setDlg('harvest')}>Raccolta</Button>
          <PlotLink id={plot.id}>Cartella del terreno</PlotLink>
        </div>
        <TreatmentDialog initialPlan={initialPlan} open={dlg === 'treat'} plot={{ id: plot.id, districtId: plot.districtId, label }} onClose={() => setDlg(null)} onDone={() => { folder.reload(); win.reload(); }} returnFocusRef={trigger} />
        <PruningDialog open={dlg === 'prune'} plot={{ id: plot.id, districtId: plot.districtId, label, tech: plot.tech }} onClose={() => setDlg(null)} onDone={() => folder.reload()} returnFocusRef={trigger} />
        <HarvestDialog initialDestination={strategy==='oil'?'oil':strategy==='table'?'table':undefined} open={dlg === 'harvest'} plot={{ id: plot.id, districtId: plot.districtId, label, tech: plot.tech }} windows={f.harvestWindows} enabled reason={null} onClose={() => setDlg(null)} onDone={() => folder.reload()} returnFocusRef={trigger} />
        <MaterialsDialog open={dlg === 'mat'} districts={[plot.districtId]} onClose={() => setDlg(null)} returnFocusRef={trigger} />
      </div>
    </Card>
  );
}
