import { OperationalPreset } from '../../OperationalPreset';
import { oneOf, numeric } from '../../../ui/operational-presets';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FormField, KPI, LoadingState, LockedAction, Money, Quantity, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { useRouter } from '../../../routes/router';
import { ApiError, post, request } from '../../api';
import { useApi, useSession, WORLD_ADVANCED } from '../../session';
import { CompareOwnCt } from './AgriPlanning';
import { TECH_LABEL, pct } from './shared';
import { SupplierPaymentSummary, type SupplierPayment } from '../finance/SupplierCredit';
import type { HarvestWindow } from '../../land-api';
const utcShort = (iso: string) => new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';

/**
 * M03-S03/S04/S05 — Dialoghi e pagine operative (OE-013, 015, 045, 047, 048, 049, 050, 051, 052).
 * Il client non calcola: preventivi, vincoli, motivi di blocco ed esiti arrivano dal server. Nessun commit all'apertura:
 * preventivo → conferma → commit idempotente → esito. Stesso componente su desktop e mobile (OE-045).
 */
const fmtUtc = (iso: string): string => new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';
const newKey = (p: string): string => `${p}-${crypto.randomUUID()}`;

export interface OwnedMachine { id: string; machineId: string; asset: string; tier: string | null; districtId: string; capexEur: string; bookValueEur: string; depreciatedEur: string; lifeAnnate: number }
interface PlannedPass { key: string; plotId: string; passId: string; kind: string; sku: string | null; materialKg: number; workH: number; durationH: number; costEur: string; status: 'planned' | 'excluded'; reason: string | null; segments: Array<{ from: string; to: string }>; detail: Record<string, unknown> }
export interface OperationQuote { kind: string; passes: PlannedPass[]; totalCostEur: string; materials: Array<{ sku: string; requiredKg: number; availableKg: number; ok: boolean }>; warnings: string[]; blocked: { code: string; reason: string } | null; quoteToken: string }

export const PASS_LABEL: Record<string, string> = { CO01: 'CO01 organico', CO02_A: 'CO02 minerale (1° passaggio)', CO02_B: 'CO02 minerale (2°)', CO03: 'CO03 fioritura', CO04_A: 'CO04 accrescimento (1°)', CO04_B: 'CO04 accrescimento (2°)',
  FT_1: 'Fitosanitario 1', FT_2: 'Fitosanitario 2', FT_3: 'Fitosanitario 3', TR_1: 'Trinciatura 1', TR_2: 'Trinciatura 2', PRUNE: 'Potatura', HARVEST_TABLE: 'Raccolta mensa', HARVEST_OIL: 'Raccolta olio' };

interface ExpectedSplit { tableLarge: number; tableMedium: number; tableSmall: number; oil: number; reject: number; qTable: number | null; qOil: number; minTableWeightG: number }
/** M12-B01: stima della classificazione del raccolto (calibri mensa, olio, scarto) con lo stato colturale attuale, prima dell’autorizzazione. */
function HarvestSplitPreview({ passes }: { passes: PlannedPass[] }) {
  const rows = passes.filter((p) => p.status === 'planned' && p.detail.expectedSplit);
  if (!rows.length) return null;
  const kg = (x: number) => formatDecimal(String(Math.round(x)));
  return <>{rows.map((p) => {
    const e = p.detail.expectedSplit as ExpectedSplit; const w = Number(p.detail.weightG ?? 0); const table = e.tableLarge + e.tableMedium + e.tableSmall;
    const tot = table + e.oil + e.reject; const isTable = p.passId === 'HARVEST_TABLE';
    return <div key={p.key} className="oe-stack">
      <p className="oe-meta">Classificazione stimata (stato colturale attuale; ogni tranche usa lo stato al momento della raccolta): {isTable ? <>calibro grande {kg(e.tableLarge)} kg · medio {kg(e.tableMedium)} kg · piccolo {kg(e.tableSmall)} kg (Q {e.qTable === null ? '—' : formatDecimal(e.qTable.toFixed(1))}) · </> : null}olio {kg(e.oil)} kg (Q {formatDecimal(e.qOil.toFixed(1))}) · scarto di cernita {kg(e.reject)} kg. Peso medio stimato del frutto {formatDecimal(w.toFixed(2))} g.</p>
      {isTable && tot > 0 && table / tot < 0.5 ? <Banner tone="warning" title="Gran parte del raccolto non raggiunge i calibri da mensa">Il calibro minimo da mensa corrisponde a circa {formatDecimal(e.minTableWeightG.toFixed(2))} g per frutto: la quota sotto calibro viene classificata come olive da olio. Il peso dei frutti dipende da nutrizione in accrescimento (CO04), disponibilità idrica, fertilità e carico della pianta.</Banner> : null}
    </div>;
  })}</>;
}

/** Dialogo generico di autorizzazione: preventivo del server, passaggi EDF, esclusioni con motivo, conferma esplicita del parziale. */
function OperationDialog({ open, title, object, kind, request: req, form, onClose, onDone, returnFocusRef, presetRevision = 0 }: {
  open: boolean; title: string; object: string; kind: 'treatment' | 'pruning' | 'harvest'; request: Record<string, unknown> | null; form: React.ReactNode; presetRevision?: number;
  onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const { refresh } = useSession();
  const [quoted, setQuote] = useState<{ key:string; value:OperationQuote } | null>(null);
  const requestKey = JSON.stringify([req, presetRevision]);
  const requestRef = useRef(requestKey); requestRef.current = requestKey;
  const quote = quoted?.key === requestKey ? quoted.value : null;
  const [qErr, setQErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [partial, setPartial] = useState(false);
  useEffect(() => { setQuote(null); setPartial(false); }, [requestKey]);
  const [done, setDone] = useState<string | null>(null);
  const keyRef = useRef<{ intent: string; key: string } | null>(null);
  async function doQuote() {
    if (!req || busy) return;
    const snapshot = requestKey;
    setBusy(true); setQErr(null); setDone(null); setQuote(null); setPartial(false);
    try { const r = await post<{ quote: OperationQuote }>('/agronomy/operations/quote', { kind, request: req }); if (requestRef.current === snapshot) setQuote({key:snapshot,value:r.quote}); }
    catch (e) { setQuote(null); setQErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); } finally { setBusy(false); }
  }
  async function commit() {
    if (!quote || !req || busy || quote.blocked || (quote.passes.some(p=>p.status==='excluded') && !partial)) return;
    const intent = `${kind}|${quote.quoteToken}|${partial}`;
    if (keyRef.current?.intent !== intent) keyRef.current = { intent, key: newKey(kind) };
    setBusy(true);
    try {
      await post('/agronomy/operations', { kind, request: req, quoteToken: quote.quoteToken, acceptPartial: partial }, { 'Idempotency-Key': keyRef.current.key });
      await refresh(); setDone('Autorizzazione registrata: i passaggi partono nelle loro finestre, anche offline.'); setQuote(null); onDone(); window.dispatchEvent(new Event(WORLD_ADVANCED));
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      if (err?.code === 'QUOTE_EXPIRED') { keyRef.current = null; setQErr('Il preventivo è cambiato: ricalcolalo e conferma di nuovo.'); setQuote(null); }
      else setQErr(err?.message ?? 'Autorizzazione non riuscita');
    } finally { setBusy(false); }
  }
  const excluded = quote?.passes.filter((p) => p.status === 'excluded') ?? [];
  const disabled = !quote ? 'Calcola prima il preventivo' : quote.blocked ? quote.blocked.reason : excluded.length && !partial ? 'Alcuni passaggi sono esclusi: conferma l’autorizzazione parziale' : undefined;
  return (
    <ConfirmDialog open={open} title={title} object={object} submitting={busy} confirmLabel="Autorizza" confirmDisabledReason={disabled} cancelLabel="Chiudi"
      onConfirm={() => void commit()} onCancel={() => { setQuote(null); setQErr(null); setDone(null); onClose(); }} returnFocusRef={returnFocusRef}
      summary={
        <div className="oe-stack">
          <fieldset disabled={busy} className="oe-stack">{form}</fieldset>
          <div><Button variant="secondary" onClick={() => { if (req && !busy) void doQuote(); }} {...(!req || busy ? {disabledReason:'Parametri mancanti o operazione in corso'} : {})}>Calcola preventivo</Button></div>
          {qErr ? <Banner tone="warning" title="Preventivo non disponibile">{qErr}</Banner> : null}
          {done ? <Banner tone="success" title="Autorizzato">{done}</Banner> : null}
          {quote ? (
            <>
              <QuoteSummary state={quote.blocked ? 'unavailable' : 'ready'} reason={quote.blocked?.reason} balanceVersion="Balance del mondo"
                lines={[{ label: 'Costo lavorazioni (prenotato ora, addebitato all’esecuzione)', amount: quote.totalCostEur },
                  ...quote.materials.map((m) => ({ label: `${m.sku} dal deposito (disponibile ${formatDecimal(String(Math.round(m.availableKg)))} kg)`, quantity: String(Math.round(m.requiredKg)), unit: 'kg' }))]}
                warnings={quote.warnings} />
              <DataTable<PlannedPass> caption="Passaggi pianificati (EDF)" rows={quote.passes} rowId={(p) => p.key}
                columns={[
                  { key: 'p', header: 'Passaggio', render: (p) => `${PASS_LABEL[p.passId] ?? p.passId} · ${p.plotId.slice(0,8)}` },
                  { key: 's', header: 'Stato', render: (p) => p.status === 'planned' ? <StatusLabel state="ready" label="Pianificato" /> : <StatusLabel state="locked" label="Escluso" reason={p.reason ?? ''} /> },
                  { key: 't', header: 'Esecuzione', render: (p) => p.segments.length ? `${fmtUtc(p.segments[0]!.from)} → ${fmtUtc(p.segments[p.segments.length - 1]!.to)}` : (p.reason ?? '—') },
                  { key: 'q', header: 'Materiale', align: 'right', render: (p) => p.materialKg ? <Quantity value={String(Math.round(p.materialKg))} unit="kg" /> : '—' },
                  { key: 'h', header: 'Ore operative', align: 'right', render: (p) => formatDecimal(p.workH.toFixed(2)) },
                  { key: 'c', header: 'Costo', align: 'right', render: (p) => <Money value={p.costEur} /> },
                ]} />
              {kind === 'harvest' ? <HarvestSplitPreview passes={quote.passes} /> : null}
              {excluded.length ? (
                <label className="oe-row"><input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} /> Autorizza solo i passaggi pianificabili ({excluded.length} esclusi con motivo)</label>
              ) : null}
            </>
          ) : null}
        </div>} />
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }> }) {
  return (
    <label className="oe-field"><span className="oe-field__label">{label}</span>
      <select className="oe-input" value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    </label>
  );
}
const machineOpts = (ms: OwnedMachine[], pred: (m: OwnedMachine) => boolean) => [{ value: '', label: '— nessuno —' }, ...ms.filter(pred).map((m) => ({ value: m.id, label: `${m.machineId} · ${m.id.slice(0, 8)}` }))];

/** Selezione cumulativa: il motore EDF valida ogni terreno e pianifica i mezzi senza sovrapposizioni. */
function usePlotSelection(open:boolean, plot:{id:string;districtId:string;tech?:string}, sameTech=false) {
  const all=useApi<{plots:Array<{id:string;districtId:string;cultivar:string;tech:string;ha:string}>}>(open?`/land/plots?districtId=${encodeURIComponent(plot.districtId)}`:null);
  const [extra,setExtra]=useState<string[]>([]);
  useEffect(()=>setExtra([]),[plot.id,open]);
  const options=(all.data?.plots??[]).filter(p=>p.id!==plot.id&&p.districtId===plot.districtId&&(!sameTech||p.tech===plot.tech));
  const selected=options.filter(p=>extra.includes(p.id)).slice(0,49).map(p=>p.id);
  return { ids:[plot.id,...selected], field: <fieldset className="oe-stack"><legend>Appezzamenti ({selected.length+1})</legend><p className="oe-meta">Il terreno corrente è incluso. Seleziona altri terreni nello stesso distretto (massimo 50); il preventivo mostra le eventuali esclusioni.</p>{options.length?<><div className="oe-row"><Button variant="secondary" onClick={()=>setExtra(options.slice(0,49).map(p=>p.id))}>Seleziona tutti (max 50)</Button><Button variant="secondary" onClick={()=>setExtra([])}>Solo terreno corrente</Button></div>{options.map(p=><label key={p.id} className="oe-row"><input type="checkbox" checked={selected.includes(p.id)} disabled={!selected.includes(p.id)&&selected.length>=49} onChange={e=>setExtra(old=>e.target.checked?[...old,p.id]:old.filter(id=>id!==p.id))}/>{p.cultivar} · {p.tech} · {formatDecimal(Number(p.ha).toFixed(2))} ha · {p.id.slice(0,8)}</label>)}</>:null}{all.error?<Banner tone="warning">{all.error.message}</Banner>:null}</fieldset> };
}

// ------------------------------------------------------------------------------------------------ OE-013 trattamenti
export function TreatmentDialog({ open, plot, onClose, onDone, returnFocusRef, seasonNo, initialPlan }: { open: boolean; plot: { id: string; districtId: string; label: string }; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null>; seasonNo?: number; initialPlan?: {passes: Array<{passId:string;sku?:string;doseFraction?:number}>;dose:string} }) {
  const selection = usePlotSelection(open, plot, false);
  const machines = useApi<{ owned: OwnedMachine[] }>(open ? '/agronomy/machines' : null);
  const owned = (machines.data?.owned ?? []).filter((m) => m.districtId === plot.districtId);
  const [mode, setMode] = useState<'own' | 'ct'>('ct');
  const [presetRevision, bumpPreset] = useState(0);
  const [tier, setTier] = useState('M');
  const [sel, setSel] = useState<Record<string, boolean>>({ CO01: true });
  const [dose, setDose] = useState('1');
  const [ft, setFt] = useState('FT01');
  const [ftByPass,setFtByPass]=useState<Record<string,string>>({});
  useEffect(()=>{
    if(!open || !initialPlan)return;
    setSel(Object.fromEntries(initialPlan.passes.map(p=>[p.passId,true])));
    setDose(initialPlan.dose);
    setFtByPass(Object.fromEntries(initialPlan.passes.filter(p=>p.sku).map(p=>[p.passId,p.sku!])));
  },[open]);
  const [tr, setTr] = useState(''); const [co, setCo] = useState(''); const [fi, setFi] = useState(''); const [tc, setTc] = useState('');
  const passes = Object.entries(sel).filter(([, v]) => v).map(([k]) => (k.startsWith('FT') ? { passId: k, sku: ftByPass[k] ?? ft } : k.startsWith('CO') ? { passId: k, doseFraction: Number(dose) } : { passId: k }));
  const pairs = (att: string) => (tr && att ? [{ tractorId: tr, attachmentId: att }] : undefined);
  const req = passes.length ? { districtId: plot.districtId, plotIds: selection.ids, mode, ...(seasonNo ? { seasonNo } : {}), ...(mode === 'ct' ? { ctTier: tier } : { fleet: { concime: pairs(co), fito: pairs(fi), trincia: pairs(tc) } }), passes } : null;
  return (
    <OperationDialog open={open} title={seasonNo ? `Trattamenti dell’annata ${seasonNo} (Premium)` : 'Trattamenti cumulativi'} object={plot.label} kind="treatment" presetRevision={presetRevision} request={req} onClose={onClose} onDone={onDone} returnFocusRef={returnFocusRef}
      form={
        <div className="oe-stack">
          {selection.field}
          <OperationalPreset operation="treatment" context={plot.districtId} value={{tier,dose,ft,mode}} schema={{tier:oneOf('S','M','L'),dose:numeric(0.01,2),ft:oneOf('FT01','FT02','FT03'),mode:oneOf('ct','own')}} onRestore={d=>{setTier(d.tier!);setDose(d.dose!);setFt(d.ft!);setFtByPass({});setMode(d.mode as 'ct'|'own');setTr('');setCo('');setFi('');setTc('');bumpPreset(n=>n+1);}} />
          <fieldset className="oe-stack"><legend>Passaggi (un passaggio per prodotto e appezzamento)</legend>
            <div className="oe-grid oe-grid--2">{Object.keys(PASS_LABEL).filter((k) => /^(CO|FT|TR)/.test(k)).map((k) => (
              <label key={k} className="oe-row"><input type="checkbox" checked={!!sel[k]} onChange={(e) => setSel({ ...sel, [k]: e.target.checked })} /> {PASS_LABEL[k]}</label>))}</div>
          </fieldset>
          <div className="oe-grid oe-grid--2">
            <FormField label="Dose concimi rispetto alla raccomandazione" value={dose} onChange={setDose} unit="× dose kg/pianta" inputMode="decimal" help="1 = dose del profilo cultivar/tecnologia; massimo 2" />
            <Select label="Fitofarmaco predefinito" value={ft} onChange={v=>{setFt(v);setFtByPass({});}} options={[{ value: 'FT01', label: 'FT01 fungicida' }, { value: 'FT02', label: 'FT02 mosca' }, { value: 'FT03', label: 'FT03 BIO' }]} />
            <Select label="Esecuzione" value={mode} onChange={(v) => setMode(v as 'own' | 'ct')} options={[{ value: 'ct', label: 'Contoterzista' }, { value: 'own', label: 'Mezzi propri' }]} />
            {mode === 'ct' ? <Select label="Servizio CT" value={tier} onChange={setTier} options={[{ value: 'S', label: 'Economico (S)' }, { value: 'M', label: 'Ordinario (M)' }, { value: 'L', label: 'Rapido (L)' }]} /> : null}
          </div>
          {Object.keys(sel).filter(k=>sel[k]&&k.startsWith('FT')).map(k=><Select key={k} label={PASS_LABEL[k]??k} value={ftByPass[k]??ft} onChange={v=>setFtByPass(old=>({...old,[k]:v}))} options={[{value:'FT01',label:'FT01 fungicida'},{value:'FT02',label:'FT02 mosca'},{value:'FT03',label:'FT03 BIO (mosca)'}]} />)}
          {mode === 'own' ? (
            owned.length ? <div className="oe-grid oe-grid--2">
              <Select label="Trattore" value={tr} onChange={setTr} options={machineOpts(owned, (m) => m.asset.startsWith('Trattore'))} />
              <Select label="Spandiconcime" value={co} onChange={setCo} options={machineOpts(owned, (m) => m.asset === 'concime')} />
              <Select label="Atomizzatore" value={fi} onChange={setFi} options={machineOpts(owned, (m) => m.asset === 'fito')} />
              <Select label="Trincia" value={tc} onChange={setTc} options={machineOpts(owned, (m) => m.asset === 'trincia')} />
            </div> : <LockedAction label="Mezzi propri" kind="resource" reason="Nessun mezzo proprio in questo distretto: acquistalo dal parco macchine o usa il contoterzista." remedyHref="/uliveti/mezzi" remedyLabel="Parco macchine" />
          ) : null}
          {Object.keys(sel).some((k) => sel[k] && k.startsWith('FT')) ? <Banner tone="info">La protezione riduce il rischio delle patologie compatibili fino alla scadenza; non recupera i danni già avvenuti.</Banner> : null}
          <CompareOwnCt request={req ? { ...req, mode: 'ct', ctTier: tier } : null} />
        </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-049 / OE-050 potatura
export function PruningDialog({ open, plot, onClose, onDone, returnFocusRef, seasonNo }: { open: boolean; plot: { id: string; districtId: string; label: string; tech: string }; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null>; seasonNo?: number }) {
  const selection = usePlotSelection(open, plot, true);
  const machines = useApi<{ owned: OwnedMachine[] }>(open ? '/agronomy/machines' : null);
  const owned = (machines.data?.owned ?? []).filter((m) => m.districtId === plot.districtId);
  const low = plot.tech !== 'T';
  const [presetRevision, bumpPreset] = useState(0);
  const [intensity, setIntensity] = useState('ordinary');
  const [mode, setMode] = useState<'own' | 'ct'>('ct');
  const [tr, setTr] = useState(''); const [tl, setTl] = useState(''); const [pr, setPr] = useState('');
  const kits = owned.filter((m) => m.asset === 'kit_potatura_selettiva').map((m) => m.id);
  const req = { districtId: plot.districtId, plotIds: selection.ids, intensity, mode, ...(seasonNo ? { seasonNo } : {}), ...(mode === 'own' ? (low ? { tractorId: tr || undefined, prunerId: pr || undefined } : { kitIds: kits, tractorId: tr || undefined, trailerId: tl || undefined }) : {}) };
  return (
    <OperationDialog open={open} title={`${low ? 'Potatura meccanica su chioma bassa' : 'Potatura selettiva'}${seasonNo ? ` dell’annata ${seasonNo} (Premium)` : ''}`} object={plot.label} kind="pruning" presetRevision={presetRevision} request={req} onClose={onClose} onDone={onDone} returnFocusRef={returnFocusRef}
      form={
        <div className="oe-stack">
          {selection.field}
          <OperationalPreset operation="pruning" context={plot.tech} value={{intensity,mode}} schema={{intensity:oneOf('light','ordinary','intense','reform'),mode:oneOf('ct','own')}} onRestore={d=>{setIntensity(d.intensity!);setMode(d.mode as 'ct'|'own');setTr('');setTl('');setPr('');bumpPreset(n=>n+1);}} />
          <p className="oe-meta">{low ? 'Chioma bassa I/S: potatrice compatibile o servizio CT; la riforma strutturale resta distinta.' : 'Tradizionale: squadra con strumenti manuali; trattore e rimorchio solo per i residui (smaltimento astratto).'} Cooldown biennale per appezzamento.</p>
          <div className="oe-grid oe-grid--2">
            <Select label="Intensità" value={intensity} onChange={setIntensity} options={[{ value: 'light', label: 'Leggera' }, { value: 'ordinary', label: 'Ordinaria' }, { value: 'intense', label: 'Intensa' }, { value: 'reform', label: 'Riforma' }]} />
            <Select label="Esecuzione" value={mode} onChange={(v) => setMode(v as 'own' | 'ct')} options={[{ value: 'ct', label: 'Contoterzista' }, { value: 'own', label: low ? 'Potatrice propria' : `Squadra propria (${kits.length} kit)` }]} />
            {mode === 'own' ? <Select label="Trattore" value={tr} onChange={setTr} options={machineOpts(owned, (m) => m.asset.startsWith('Trattore'))} /> : null}
            {mode === 'own' && !low ? <Select label="Rimorchio residui" value={tl} onChange={setTl} options={machineOpts(owned, (m) => m.asset === 'rimorchio')} /> : null}
            {mode === 'own' && low ? <Select label="Potatrice" value={pr} onChange={setPr} options={machineOpts(owned, (m) => m.asset === 'potatrice_bassa')} /> : null}
          </div>
        </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-015 raccolta
export function HarvestDialog({ open, plot, enabled, reason, windows, onClose, onDone, returnFocusRef, initialDestination }: { open: boolean; plot: { id: string; districtId: string; label: string; tech: string }; windows?: { table: HarvestWindow | null; oil: HarvestWindow } | null; initialDestination?: 'table'|'oil'; enabled: boolean; reason: string | null; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const selection = usePlotSelection(open, plot, false);
  const machines = useApi<{ owned: OwnedMachine[] }>(open ? '/agronomy/machines' : null);
  const owned = (machines.data?.owned ?? []).filter((m) => m.districtId === plot.districtId);
  const [presetRevision, bumpPreset] = useState(0);
  const [method, setMethod] = useState('manual');
  // Destinazione predefinita: la mensa se la sua finestra è aperta (o non ancora aperta) e quella dell'olio no.
  const [dest, setDest] = useState<string>(initialDestination ?? (windows?.table && windows.table.status !== 'closed' && windows.oil.status !== 'open' ? 'table' : 'oil'));
  useEffect(()=>{if(open&&initialDestination)setDest(initialDestination);},[open,initialDestination]);
  const maturityLabels: Record<string, string> = { green: "Verdi", turning: "Invaiate", black: "Nere", early: "Precoce", optimal: "Ottimale", late: "Tardiva" };
  const winText = (x: HarvestWindow | null | undefined) => {
    if (!x) return "non prevista per questa cultivar";
    const status = x.status === "open" ? "aperta" : x.status === "closed" ? "chiusa" : "non ancora aperta";
    const base = `${utcShort(x.from)} – ${utcShort(x.to)}: ${status}`;
    const current = x.maturity && x.status === "open" ? ` | Maturazione attuale: ${maturityLabels[x.maturity] ?? x.maturity}` : "";
    const table = x.maturity === "green" || x.maturity === "turning" || x.maturity === "black";
    const phases = x.transitions ? ` | ${table ? "Invaiatura" : "Fase ottimale"} dal ${utcShort(x.transitions[0])}; ${table ? "Olive nere" : "Fase tardiva"} dal ${utcShort(x.transitions[1])}` : "";
    const methodLabels: Record<string, string> = { DO: "Dolcificazione", SV: "Sivigliano", GR: "Greco", CA: "Californiano", SS: "Sotto sale" };
    const methods = x.status === "open" && x.compatibleMethods ? ` | Metodi compatibili: ${x.compatibleMethods.length ? x.compatibleMethods.map(m => methodLabels[m] ?? m).join(", ") : "Nessuno"}` : "";
    return base + current + phases + methods;
  };
  const destWin = dest === 'table' ? windows?.table : windows?.oil;
  const [mode, setMode] = useState<'own' | 'ct'>('own');
  const [workers, setWorkers] = useState('10'); const [ops, setOps] = useState('2'); const [helpers, setHelpers] = useState('1'); const [rented, setRented] = useState('2');
  const toolIds = owned.filter((m) => m.asset === 'abbacchiatore').map((m) => m.id);
  const machineIds = owned.filter((m) => m.asset === (method === 'shaker' ? 'scuotitore' : 'scavallante')).map((m) => m.id);
  const req = enabled ? { districtId: plot.districtId, plotIds: selection.ids, method, destination: dest, mode,
    ...(method === 'manual' ? { workers: Number(workers) } : method === 'electric' ? { operators: Number(ops), helpers: Number(helpers), rentedTools: Number(rented), ownToolIds: toolIds } : mode === 'own' ? { machineIds } : {}) } : null;
  return (
    <OperationDialog open={open} title="Raccolta" object={plot.label} kind="harvest" presetRevision={presetRevision} request={req} onClose={onClose} onDone={onDone} returnFocusRef={returnFocusRef}
      form={enabled ? (
        <div className="oe-stack">
          {selection.field}
          {method==='manual'||method==='electric' ? <OperationalPreset operation="harvest-labour" context={`${plot.tech}:${method}`} value={{workers,ops,helpers,rented}} schema={{workers:numeric(1,100000,true),ops:numeric(1,100000,true),helpers:numeric(0,100000,true),rented:numeric(0,100000,true)}} onRestore={d=>{setWorkers(d.workers!);setOps(d.ops!);setHelpers(d.helpers!);setRented(d.rented!);bumpPreset(n=>n+1);}} />:null}
          <div className="oe-grid oe-grid--2">
            <Select label="Tecnica" value={method} onChange={setMethod} options={[{ value: 'manual', label: 'Manuale selettiva' }, { value: 'electric', label: 'Abbacchiatori' }, { value: 'shaker', label: 'Scuotitore (T/I)' }, { value: 'overrow', label: 'Scavallante (S)' }]} />
            <Select label="Destinazione" value={dest} onChange={setDest} options={[{ value: 'oil', label: 'Olio' }, ...(windows && !windows.table ? [] : [{ value: 'table', label: 'Mensa (classificata per calibro)' }])]} />
            {method === 'shaker' || method === 'overrow' ? <Select label="Esecuzione" value={mode} onChange={(v) => setMode(v as 'own' | 'ct')} options={[{ value: 'ct', label: 'Contoterzista (€/ha)' }, { value: 'own', label: `Macchina propria (${machineIds.length})` }]} /> : null}
            {method === 'manual' ? <FormField label="Operai" value={workers} onChange={setWorkers} inputMode="numeric" unit="persone" help="Oltre 1 addetto per ettaro la produttività marginale cala (congestione)" /> : null}
            {method === 'electric' ? <>
              <FormField label="Operatori abbacchiatore" value={ops} onChange={setOps} inputMode="numeric" />
              <FormField label="Aiuti (reti e cassette)" value={helpers} onChange={setHelpers} inputMode="numeric" />
              <FormField label="Abbacchiatori a noleggio" value={rented} onChange={setRented} inputMode="numeric" help={`Propri nel distretto: ${toolIds.length}`} />
            </> : null}
          </div>
          {windows ? <div className="oe-meta"><p>Finestra mensa: {winText(windows.table)}.</p><p>Finestra olio: {winText(windows.oil)}.</p></div> : null}
          {destWin && destWin.status !== 'open' ? <Banner tone="warning">La finestra della destinazione scelta è {destWin.status === 'closed' ? 'chiusa per questa annata' : 'non ancora aperta'}: il preventivo escluderà il terreno.</Banner> : null}
          <p className="oe-meta">La raccolta da mensa non richiede impianti propri: il raccolto resta in campo (area conferimento), classificato per calibro, in attesa di conferimento a una sede compatibile o di vendita; la qualità decade nel tempo.</p>
        </div>
      ) : <LockedAction label="Raccolta" kind="parameter" reason={reason ?? 'Non disponibile'} />} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-047 politica irrigua
interface PolicyView { ha: string; irrigationMonths: [number,number]; waterEurM3: number; operationEurM3: number; installed: boolean; installStatus: string; policy: string; budgetEurSeason: string; policies: Array<{ key: string; triggerMm: number; targetMm: number; quotaShare: number }>; eurPerMmHa: number; needMm: number; ordinaryQuotaMm: number;
  season: { quotaMm: string | null; irrigationMm: string; waterCostEur: string; soilWaterMm: string } | null; climate: { status: string; reason: string | null; provenance: string | null }; depreciation: { lifeAnnate: number; maintenanceFraction: number } | null }
export function IrrigationPolicyDialog({ open, plotId, label, onClose, onDone, returnFocusRef }: { open: boolean; plotId: string; label: string; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const v = useApi<PolicyView>(open ? `/agronomy/plots/${encodeURIComponent(plotId)}/irrigation/policy` : null);
  const [policy, setPolicy] = useState<string | null>(null);
  const [budget, setBudget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const d = v.data;
  const pol = policy ?? d?.policy ?? 'none'; const bud = budget ?? d?.budgetEurSeason ?? '0';
  const selected = d?.policies.find(p => p.key === pol);
  const ha = Number(d?.ha ?? 0); const spent = Number(d?.season?.waterCostEur ?? 0);
  const plannedBudget = Number(bud); const validBudget = Number.isFinite(plannedBudget) && plannedBudget >= 0;
  const unitCost = d ? (d.waterEurM3 + d.operationEurM3) : 0;
  const budgetLeft = validBudget ? Math.max(0, plannedBudget - spent) : null;
  const policyNames:Record<string,string> = {none:'Disattivata',saving:'Risparmio',balanced:'Bilanciata',quality:'Qualità'};
  const display = (x:number,digits=1) => formatDecimal(x.toFixed(digits));

  async function save() {
    setBusy(true); setMsg(null);
    try { await request('PUT', `/agronomy/plots/${encodeURIComponent(plotId)}/irrigation/policy`, { policy: pol, budgetEurSeason: bud }); setMsg('Politica salvata.'); v.reload(); onDone(); }
    catch (e) { setMsg(e instanceof ApiError ? e.message : 'Salvataggio non riuscito'); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog open={open} title="Politica irrigua e budget" object={label} confirmLabel="Salva politica" submitting={busy} cancelLabel="Chiudi" onConfirm={() => void save()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={!d ? 'Caricamento' : !d.installed ? 'Serve un impianto irriguo installato: nessuna irrigazione senza impianto' : undefined}
      summary={
        <div className="oe-stack">
          {v.error && !d ? <ErrorState message={v.error.message} onRetry={v.reload} /> : null}
          {v.loading && !d ? <LoadingState label="Carico la politica" /> : null}
          {d ? <>
            {d.climate.status !== 'available' ? <Banner tone="warning" title="Irrigazione automatica non eseguibile">{d.climate.reason}</Banner> : <Banner tone="info" title="Provenienza del clima">{d.climate.provenance}</Banner>}
            <div className="oe-grid oe-grid--2">
              <Select label="Come irrigare" value={pol} onChange={setPolicy} options={d.policies.map(p=>({value:p.key,label:policyNames[p.key]??p.key}))} />
              <FormField label="Tetto di spesa per annata" value={bud} onChange={setBudget} unit="€" inputMode="decimal" help="Massimo autorizzato per acqua e funzionamento; non è una spesa anticipata." />
            </div>
            <div className="oe-card oe-stack" style={{gap:8}}><strong>Come funziona la politica scelta</strong>
              {pol==='none'||!selected||selected.quotaShare<=0 ? <p>Irrigazione automatica disattivata.</p> : <p>Dal mese {d.irrigationMonths[0]} al mese {d.irrigationMonths[1]} dell’annata, il sistema controlla l’acqua nel suolo dopo la pioggia. Se scende sotto <strong>{display(selected.triggerMm,0)} mm</strong>, irriga per avvicinarsi a <strong>{display(selected.targetMm,0)} mm</strong>, entro i limiti giornalieri e le risorse disponibili.</p>}
              {selected&&selected.quotaShare>0?<p>La politica prevede il {display(selected.quotaShare*100,0)}% della quota base, prima del fattore siccità. La quota effettiva può differire; se già fissata nell’annata, cambiare politica non la ricalcola.</p>:null}
              <p className="oe-meta">L’acqua effettiva dipende da pioggia, riserva nel suolo, quota disponibile, budget residuo e liquidità o credito utilizzabile. Un budget alto non significa che sarà interamente speso.</p>
            </div>
            <section className="oe-grid oe-grid--kpi">
              <KPI label="Acqua già usata" value={d.season ? {status:'available',value:`${display(Number(d.season.irrigationMm)*ha*10,0)} m³`} : {status:'unavailable',reason:'Bilancio idrico non disponibile'}} period={d.season?`${display(Number(d.season.irrigationMm),1)} mm sul terreno`:undefined} />
              <KPI label="Spesa già sostenuta" value={d.season ? {status:'available',value:<Money value={d.season.waterCostEur}/>} : {status:'unavailable',reason:'Bilancio idrico non disponibile'}} period="Acqua e funzionamento" />
              <KPI label="Budget residuo indicativo" value={budgetLeft!==null&&d.season ? {status:'available',value:<Money value={budgetLeft.toFixed(2)}/>} : {status:'unavailable',reason:'Budget o bilancio non disponibile'}} period="Budget inserito meno spesa già contabilizzata" />
              <KPI label="Acqua nel suolo" value={d.season ? {status:'available',value:`${display(Number(d.season.soilWaterMm),1)} mm`} : {status:'unavailable',reason:'Bilancio idrico non disponibile'}} />
            </section>
            <div className="oe-card oe-stack" style={{gap:6}}><strong>Quanto costa e quanta acqua puoi acquistare</strong>
              <p>Superficie {display(ha,2)} ha · acqua € {display(d.waterEurM3,2)}/m³ + funzionamento € {display(d.operationEurM3,2)}/m³ = <strong>€ {display(unitCost,2)}/m³</strong>.</p>
              <p>Su questo terreno, 1 mm corrisponde a {display(ha*10,0)} m³ e costa circa € {display(d.eurPerMmHa*ha,2)}.</p>
              {budgetLeft!==null&&d.season&&unitCost>0&&ha>0&&d.eurPerMmHa>0&&selected&&selected.quotaShare>0?<p>Il budget residuo inserito coprirebbe al massimo <strong>{display(budgetLeft/unitCost,0)} m³</strong> ({display(budgetLeft/(d.eurPerMmHa*ha),1)} mm): è un limite teorico, non una previsione di consumo.</p>:null}
              <p>Fabbisogno indicativo cultivar {display(d.needMm,0)} mm/annata · quota ordinaria di riferimento {display(d.ordinaryQuotaMm,0)} mm, prima di siccità e politica.</p>
              <p>Quota effettiva dell’annata: {d.season?.quotaMm!==null&&d.season?.quotaMm!==undefined?`${display(Number(d.season.quotaMm),1)} mm (${display(Number(d.season.quotaMm)*ha*10,0)} m³)`:'non ancora determinata'}.</p>
            </div>
            {d.depreciation ? <p className="oe-meta">Impianto: ammortamento su {d.depreciation.lifeAnnate} annate, manutenzione {pct(String(d.depreciation.maintenanceFraction), 0)} del costo per annata.</p> : null}
            {msg ? <Banner tone="info">{msg}</Banner> : null}
          </> : null}
        </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-052 materiali
type MaterialCartQuote={rows:Array<{sku:string;qtyKg:number;totalEur:string;cashEur:string;creditEur:string}>;totalEur:string;cashEur:string;creditEur:string;token:string};
function MaterialCart({district,tier,onDone}:{district:string;tier:string;onDone:()=>void}){
  const [qty,setQty]=useState<Record<string,string>>({}); const [credit,setCredit]=useState(true); const [q,setQ]=useState<MaterialCartQuote|null>(null); const [busy,setBusy]=useState(false);const [msg,setMsg]=useState<string|null>(null); const key=useRef(newKey('mat-batch')); const rev=useRef(0);const {refresh}=useSession();
  const body={districtId:district,supplierTier:tier,useSupplierCredit:credit,items:Object.entries(qty).filter(([,v])=>Number(v)>0).map(([sku,v])=>({sku,qtyKg:Number(v)}))};
  const intent=JSON.stringify(body); const latest=useRef(intent);latest.current=intent;
  const reset=()=>{rev.current++;setQ(null);setMsg(null);key.current=newKey('mat-batch');};
  useEffect(()=>{reset();},[district,tier]);
  async function quote(){const version=++rev.current;const snap=intent;setBusy(true);setQ(null);setMsg(null);try{const r=await post<{quote:MaterialCartQuote}>('/agronomy/materials/batch/quote',body);if(version===rev.current&&snap===latest.current)setQ(r.quote);}catch(e){if(version===rev.current)setMsg(e instanceof ApiError?e.message:'Preventivo carrello non disponibile');}finally{setBusy(false);}}
  async function buy(){if(!q||busy)return;setBusy(true);try{await post('/agronomy/materials/batch',{...body,expectedToken:q.token},{'Idempotency-Key':key.current});setQ(null);setQty({});setMsg('Carrello autorizzato: tutti gli ordini sono registrati.');key.current=newKey('mat-batch');await refresh();onDone();window.dispatchEvent(new Event(WORLD_ADVANCED));}catch(e){if(e instanceof ApiError&&e.code==='QUOTE_EXPIRED')setQ(null);setMsg(e instanceof ApiError?e.message:'Carrello non autorizzato');}finally{setBusy(false);}}
  return <details><summary><strong>Acquisto cumulativo (carrello)</strong></summary><fieldset disabled={busy} className="oe-stack"><p className="oe-meta">Stesso distretto e fornitore selezionati sopra. Inserisci i kg dei prodotti necessari; quantità zero = non ordinare.</p><div className="oe-grid oe-grid--2">{['CO01','CO02','CO03','CO04','FT01','FT02','FT03'].map(s=><label key={s} className="oe-field">{s} · kg<input type="number" min={0} step="any" value={qty[s]??''} onChange={e=>{setQty(old=>({...old,[s]:e.target.value}));reset();}}/></label>)}</div><label className="oe-row"><input type="checkbox" checked={credit} onChange={e=>{setCredit(e.target.checked);reset();}}/> Usa credito fornitori disponibile</label><Button variant="secondary" onClick={()=>void quote()} {...(!body.items.length||!district||busy?{disabledReason:'Indica quantità e distretto'}:{})}>Calcola carrello</Button>{q?<><QuoteSummary state="ready" lines={[...q.rows.map(r=>({label:`${r.sku} × ${r.qtyKg} kg`,amount:r.totalEur})),{label:'Totale',amount:q.totalEur},{label:'Quota liquidità',amount:q.cashEur},{label:'Credito fornitori',amount:q.creditEur}]}/><Button onClick={()=>void buy()}>Autorizza tutto il carrello</Button></>:null}{msg?<Banner tone="info">{msg}</Banner>:null}</fieldset></details>;
}

export function MaterialsDialog({ open, districts, onClose, returnFocusRef }: { open: boolean; districts: string[]; onClose: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const { refresh } = useSession();
  const [districtSel, setDistrict] = useState<string | null>(null);
  const district = districtSel ?? districts[0] ?? '';
  const [sku, setSku] = useState('CO01'); const [qty, setQty] = useState('1000'); const [tier, setTier] = useState('regionale');
  const stock = useApi<{ stock: Array<{ sku: string; availableKg: number; reservedKg: number }>; orders: Array<{ id: string; sku: string; qtyKg: string; status: string; deliverAt: string; totalEur: string }>; suppliers: Array<{ tier: string; price_factor: number; delivery_h: number }> }>(open && district ? `/agronomy/materials?districtId=${encodeURIComponent(district)}` : null, [district]);
  const [q, setQ] = useState<{ totalEur: string; discount: number; discountReason: string | null; deliveryRealH: number; minimumReason: string; payment: SupplierPayment } | null>(null);
  const [useCredit, setUseCredit] = useState(true);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const keyRef = useRef<{ intent: string; key: string } | null>(null);
  const body = { districtId: district, sku, qtyKg: Number(qty), supplierTier: tier, useSupplierCredit: useCredit };
  const quoteSeq=useRef(0); const bodyRef=useRef(JSON.stringify(body));bodyRef.current=JSON.stringify(body);
  const [quotedBody,setQuotedBody]=useState('');
  async function quote(over?: Partial<typeof body>) { const payload={...body,...over};const snapshot=JSON.stringify(payload);const version=++quoteSeq.current;setMsg(null);setQ(null);setBusy(true);try {const r=await post<{ quote: typeof q }>('/agronomy/materials/quote',payload);if(version===quoteSeq.current&&bodyRef.current===snapshot){setQ(r.quote);setQuotedBody(snapshot);}}catch(e){if(version===quoteSeq.current){setQ(null);setMsg(e instanceof ApiError?e.message:'Preventivo non disponibile');}}finally{setBusy(false);} }
  async function buy() {
    if (!q || busy || quotedBody !== JSON.stringify(body)) return;
    const intent = JSON.stringify(body) + q.totalEur + q.payment.creditEur; if (keyRef.current?.intent !== intent) keyRef.current = { intent, key: newKey('material') };
    setBusy(true);
    try { await post('/agronomy/materials/orders', { ...body, expectedTotalEur: q.totalEur, expectedCreditEur: q.payment.creditEur }, { 'Idempotency-Key': keyRef.current.key }); await refresh(); setMsg(`Ordine registrato: consegna nel deposito del distretto tra ${q.deliveryRealH} h reali.`); setQ(null); stock.reload(); window.dispatchEvent(new Event(WORLD_ADVANCED)); }
    catch (e) { setMsg(e instanceof ApiError ? e.message : 'Acquisto non riuscito'); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog open={open} title="Acquisto concimi e fitofarmaci" object={district} confirmLabel="Acquista" submitting={busy} cancelLabel="Chiudi" onConfirm={() => void buy()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={q && quotedBody===JSON.stringify(body) ? undefined : 'Calcola prima il preventivo'}
      summary={
        <div className="oe-stack">
          <OperationalPreset operation="materials" context={district} value={{sku,qty,tier}} schema={{sku:oneOf('CO01','CO02','CO03','CO04','FT01','FT02','FT03'),qty:numeric(0.001,Number.MAX_SAFE_INTEGER),tier:oneOf(...(stock.data?.suppliers??[]).map(s=>s.tier))}} disabled={busy||!district} onRestore={d=>{quoteSeq.current++;setQ(null);setQuotedBody('');keyRef.current=null;setMsg(null);setSku(d.sku!);setQty(d.qty!);setTier(d.tier!);}} />
          {districts.length ? null : <EmptyState title="Nessun distretto" kind="no_data" message="Serve un appezzamento per avere un deposito di distretto." />}
          <div className="oe-grid oe-grid--2">
            <Select label="Distretto" value={district} onChange={(v) => { setDistrict(v); setQ(null); }} options={districts.map((d) => ({ value: d, label: d }))} />
            <Select label="Prodotto" value={sku} onChange={(v) => { setSku(v); setQ(null); }} options={['CO01', 'CO02', 'CO03', 'CO04', 'FT01', 'FT02', 'FT03'].map((s) => ({ value: s, label: s }))} />
            <FormField label="Quantità" value={qty} onChange={(v) => { setQty(v); setQ(null); }} unit="kg" inputMode="decimal" />
            <Select label="Fornitore" value={tier} onChange={(v) => { setTier(v); setQ(null); }} options={(stock.data?.suppliers ?? []).map((s) => ({ value: s.tier, label: `${s.tier} · fattore ${s.price_factor} · consegna ${formatDecimal(s.delivery_h.toFixed(2))} h` }))} />
          </div>
          <div><Button variant="secondary" onClick={() => void quote()}>Calcola preventivo</Button></div>
          {q ? <QuoteSummary state="ready" lines={[{ label: `${sku} × ${qty} kg`, amount: q.totalEur }]} warnings={[q.discountReason ?? `Sconto quantità ${pct(String(q.discount), 1)}`, q.minimumReason]} /> : null}
          {q ? <SupplierPaymentSummary payment={q.payment} useCredit={useCredit} onUseCredit={(v) => { setUseCredit(v); void quote({ useSupplierCredit: v }); }} /> : null}
          {msg ? <Banner tone="info">{msg}</Banner> : null}
          {open ? <MaterialCart key={`${district}|${tier}`} district={district} tier={tier} onDone={stock.reload}/> : null}
          {stock.data ? <DataTable caption="Giacenze del deposito" rows={stock.data.stock} rowId={(s) => s.sku} emptyMessage="Deposito vuoto"
            columns={[{ key: 's', header: 'Prodotto', render: (s) => s.sku }, { key: 'a', header: 'Disponibile', align: 'right', render: (s) => <Quantity value={String(Math.round(s.availableKg))} unit="kg" /> }, { key: 'r', header: 'Riservato', align: 'right', render: (s) => <Quantity value={String(Math.round(s.reservedKg))} unit="kg" /> }]} /> : null}
        </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-048 clima
export function ClimatePage() {
  const { path } = useRouter();
  const plotId = path.split('/').filter(Boolean)[2] ?? '';
  const folder = useApi<{ plot: { districtId: string; locality: string; cultivar: string; tech: string }; sections: { water: { status: string; reason?: string; value?: Record<string, string | null> } } }>(plotId ? `/agronomy/plots/${encodeURIComponent(plotId)}` : null);
  const district = folder.data?.plot.districtId;
  const c = useApi<{ mode: string; status: string; reason: string | null; provenance: string | null; seed: { meanMm: number; sdMm: number; note: string }; rainToDateMm: number[]; droughtClass: number | null; heat: number | null; elapsedSlots: number; slotRealH: number; seasonNo: number }>(district ? `/agronomy/districts/${encodeURIComponent(district)}/climate` : null, [district]);
  if (folder.error && !folder.data) return <ErrorState message={folder.error.message} onRetry={folder.reload} />;
  if (!folder.data || (!c.data && !c.error)) return <LoadingState label="Carico clima e bilancio idrico" />;
  const d = c.data; const w = folder.data.sections.water;
  const max = Math.max(1, ...(d?.rainToDateMm ?? [1]));
  const DROUGHT = ['normale', 'secca', 'siccità', 'estrema'];
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Clima e bilancio idrico</h1><p className="oe-meta">{folder.data.plot.locality} ({district}) · annata {d?.seasonNo}</p></div>
        {d?.status === 'available' ? <StatusLabel state="ready" label={d.provenance ?? ''} /> : <StatusLabel state="unavailable" label="Clima non disponibile" />}</div>
      {d?.status !== 'available' ? <Banner tone="warning" title="Serie climatica non disponibile">{d?.reason ?? c.error?.message}</Banner> : null}
      {d?.mode === 'synthetic_test' ? <Banner tone="warning" title="Dati sintetici di test">Questa realizzazione climatica è sintetica e serve a verificare le formule: non è un’osservazione.</Banner> : null}
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Pioggia media del seed" value={{ status: 'available', value: `${d?.seed.meanMm ?? '—'} mm` }} period={d?.seed.note} />
        <KPI label="Regime dell’annata" value={d?.droughtClass === null || d?.droughtClass === undefined ? { status: 'unavailable', reason: 'Nessuna realizzazione climatica' } : { status: 'available', value: DROUGHT[d.droughtClass] ?? '—' }} period="determina la quota irrigua regionale" />
        <KPI label="Riserva idrica del suolo" value={w.status === 'available' ? { status: 'available', value: `${w.value?.soilWaterMm} mm` } : { status: 'unavailable', reason: w.reason ?? '' }} />
        <KPI label="Copertura estiva ET" value={w.status === 'available' && w.value?.summerCoverage ? { status: 'available', value: pct(w.value.summerCoverage, 0) } : { status: 'unavailable', reason: 'Estate non ancora iniziata o clima assente' }} />
      </section>
      <Card title="Pioggia per sottointervallo (solo periodi trascorsi)">
        {d && d.rainToDateMm.length ? (
          <div role="img" aria-label={`Pioggia di ${d.rainToDateMm.length} sottointervalli trascorsi`} style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 120 }}>
            {d.rainToDateMm.map((r, i) => <div key={i} title={`${r.toFixed(1)} mm`} style={{ width: 8, height: `${(r / max) * 100}%`, background: 'var(--oe-action)' }} />)}
          </div>) : <EmptyState title="Nessun dato" kind="no_data" message="Nessun sottointervallo trascorso o clima non disponibile. La pioggia futura non viene mai mostrata." />}
      </Card>
      {w.status === 'available' && w.value ? (
        <Card title="Bilancio dell’annata (mm)">
          <DataTable caption="Bilancio idrico" rows={[w.value]} rowId={() => 'b'} columns={[
            { key: 'r', header: 'Pioggia', align: 'right', render: (x) => x.rainMm }, { key: 'i', header: 'Irrigazione', align: 'right', render: (x) => x.irrigationMm },
            { key: 'e', header: 'ET effettiva', align: 'right', render: (x) => x.etMm }, { key: 'o', header: 'Drenaggio', align: 'right', render: (x) => x.overflowMm }, { key: 's', header: 'Riserva', align: 'right', render: (x) => x.soilWaterMm }]} />
        </Card>) : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-051 diagnostica
export function PhytoPage() {
  const { path } = useRouter();
  const plotId = path.split('/').filter(Boolean)[2] ?? '';
  const d = useApi<{ status: string; reason: string; events: Array<{ event: string; annual_probability: number; loss_range: [number, number] | null; status: string }>; products: Array<{ sku: string; eur_kg: number; dose_kg_ha: number; protection_h: number; efficacy: number }>; protections: Array<{ plotId: string; sku: string; efficacy: string; protectedUntil: string; active: boolean }> }>('/agronomy/phytosanitary');
  const f = useApi<{ plot: { health: string; locality: string; cultivar: string; tech: string } }>(plotId ? `/agronomy/plots/${encodeURIComponent(plotId)}` : null);
  if (d.error && !d.data) return <ErrorState message={d.error.message} onRetry={d.reload} />;
  if (!d.data) return <LoadingState label="Carico la diagnostica" />;
  const mine = d.data.protections.filter((p) => p.plotId === plotId);
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Diagnostica fitosanitaria</h1><p className="oe-meta">{f.data ? `${f.data.plot.locality} · ${f.data.plot.cultivar} ${TECH_LABEL[f.data.plot.tech] ?? f.data.plot.tech} · salute ${pct(f.data.plot.health, 0)}` : ''}</p></div><StatusLabel state="ready" label="Prevenzione attiva · alpha" /></div>
      <Banner tone="info" title="Prevenzione fitosanitaria">{d.data.reason}</Banner>
      <Card title="Rischi registrati nel Balance">
        <DataTable caption="Eventi" rows={d.data.events} rowId={(e) => e.event} columns={[
          { key: 'e', header: 'Evento', render: (e) => e.event }, { key: 'p', header: 'Probabilità annua di base', align: 'right', render: (e) => pct(String(e.annual_probability), 1) },
          { key: 'l', header: 'Perdita potenziale', align: 'right', render: (e) => (e.loss_range ? `${pct(String(e.loss_range[0]), 0)}–${pct(String(e.loss_range[1]), 0)}` : 'pluriennale grave') },
          { key: 's', header: 'Stato', render: (e) => <StatusLabel state={e.status==='active'?'ready':'locked'} label={e.status==='active'?'Attivo':'Non attivo'} /> }]} />
      </Card>
      <Card title="Protezioni applicate a questo terreno">
        {mine.length ? <DataTable caption="Protezioni" rows={mine} rowId={(p) => `${p.sku}-${p.protectedUntil}`} columns={[
          { key: 's', header: 'Prodotto', render: (p) => p.sku }, { key: 'e', header: 'Efficacia', align: 'right', render: (p) => pct(p.efficacy, 0) },
          { key: 'u', header: 'Protetto fino a', render: (p) => fmtUtc(p.protectedUntil) }, { key: 'a', header: 'Stato', render: (p) => <StatusLabel state={p.active ? 'ready' : 'completed'} label={p.active ? 'Attiva' : 'Scaduta'} /> }]} />
          : <EmptyState title="Nessuna protezione" kind="no_data" message="Nessun trattamento fitosanitario eseguito: puoi autorizzarlo dai trattamenti cumulativi della cartella." cta={{ label: 'Apri la cartella', href: `/uliveti/terreni/${plotId}` }} />}
      </Card>
    </div>
  );
}
