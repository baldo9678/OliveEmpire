import { StockArt } from './StockArt';
import { OperationalPreset } from '../../OperationalPreset';
import { oneOf, numeric } from '../../../ui/operational-presets';
import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { ApiError, post } from '../../api';
import { useApi, useSession, WORLD_ADVANCED } from '../../session';
import { PalletBomPanel, SpaceBlockPanel, type Need, type Space } from '../industry/IndustryLifecycle';

/**
 * OE-022 — confezionamento definitivo (M05, sbloccato dalle tare approvate P0-18): lotto, formato e unità; preventivo del
 * server con distinta reale FIFO, peso lordo, posti pallet netti, cassa del processo, scadenza; autorizzazione idempotente.
 */
const fmt = (n: number, d = 1) => formatDecimal(n.toFixed(d));
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const FORMATS: Record<string, string[]> = { olio: ['PK05', 'PK06', 'PK07'], olive: ['PK01', 'PK02', 'PK03'], pate: ['PK09', 'PK10'], tutti: ['PK01', 'PK02', 'PK03', 'PK05', 'PK06', 'PK07', 'PK09', 'PK10'] };
const NETTO: Record<string, number> = { PK01: 0.5, PK02: 1, PK03: 10, PK05: 0.5, PK06: 1, PK07: 5, PK09: 0.18, PK10: 1 };
interface Source { poolKey?:string|null;id: string; product: string; category: string; cultivar: string | null; unit: string; free: number; location: string; locationId:string; expiresAt:string|null; containerFormat:unknown; harvestSeason:number|null; blend:boolean; maturity:unknown; calibre:unknown; containerId: string | null; method: string | null; productKind: string; maturing: boolean; wip: boolean; expired: boolean; cls: string | null }
interface PackPv {
  format: { id: string; formato: string; netto: number }; family: string; line: { level: number } | null; st: { level: number; batches: number; realH: number; costEur: string } | null;
  units: number; netQty: number; quote: { units: number; cartons: number; pallets: number; fullPallets: number; partialUnits: number; process: { perNet: number; totalEur: string; timeShare: number; speed: number }; ratePerRealH: number; durationRealH: number } | null;
  bom: { picks: Array<{ sku: string; units: number; costEur: string }>; historicalEur: string; shortages: Record<string, number>; complete: boolean };
  weight: { contentKg: number; tareKg: number; grossKg: number } | null; cost: { contentEur: string; packagingEur: string; processEur: string; totalEur: string; cashEur: string; perUnitEur: string | null };
  warehouse: Space; need: Need; expiresAt: string | null; expiryNote: string | null; queue: { jobId: string; endAt: string } | null; authorize: { blocked: Array<{ reason: string; message: string }> }; notes: string[];
}
const srcLabel = (s: Source) => `${s.product === 'OIL' ? `Olio ${s.cultivar ?? 'blend'}${s.cls ? ` ${s.cls}` : ''}` : `Olive ${s.cultivar ?? ''} ${s.method ?? ''} ${s.productKind}`} · ${fmt(s.free, 2)} ${s.unit === 'l' ? 'L' : 'kg'} liberi · ${s.location === 'container' ? 'in contenitore' : s.location === 'inox_tank' ? 'inox' : 'vasca'}`;
const famOf = (s: Source | undefined) => (!s ? 'tutti' : s.product === 'OIL' ? 'olio' : s.productKind === 'pate' ? 'pate' : 'olive');

export function PackagingDialog({ siteId, lotId, onClose, onDone, returnFocusRef, groupByDefault = false, crossTankOil = false }: { siteId: string; lotId?: string; groupByDefault?: boolean; crossTankOil?: boolean; onClose: () => void; onDone?: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const catalog = useApi<{ packagingCatalog?: Array<{ sku: string; label: string; available: number|null; incoming: number }> }>(`/warehouse/sites/${siteId}/inventory`);
  const src = useApi<{ lots: Source[] }>(`/industry/sites/${siteId}/packaging/sources`);
  const [lot, setLot] = useState(lotId ?? ''); const sel = src.data?.lots.find((l) => l.id === lot);
  const [formatId, setFormat] = useState(''); const [units, setUnits] = useState('1');
  const [multi,setMulti]=useState(groupByDefault); const [split,setSplit]=useState<Record<string,string>>({});const [batch,setBatch]=useState<{quote:{token:string;units:number;cashEur:string;totalEur:string;rows:Array<{lotId:string;formatId:string;units:number;netQty:number}>}}|null>(null);
  const [pv, setPv] = useState<PackPv | null>(null); const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const { refresh } = useSession(); const k = useRef(`pack-${crypto.randomUUID()}`); const revision = useRef(0); const [quoting,setQuoting] = useState(false); const [done,setDone] = useState(false);
  const fmts = FORMATS[famOf(sel)] ?? [];
  const fid = formatId && fmts.includes(formatId) ? formatId : (sel?.method === 'CA' ? 'PK01' : fmts[0] ?? '');
  const reset = () => { revision.current++; setBatch(null); setPv(null); setMsg(null); setErr(null); setDone(false); k.current = `pack-${crypto.randomUUID()}`; };
  const formats = [{formatId:fid,units:Number(units)},...fmts.filter(f=>f!==fid && Number(split[f]??0)>0).map(f=>({formatId:f,units:Number(split[f])}))];

  const groups = new Map<string,Source[]>();
  for(const l of src.data?.lots??[]) {const k=(l.product==='OIL'&&!crossTankOil?null:l.poolKey)??JSON.stringify([l.location==='container'&&!l.blend&&!l.wip&&l.containerId?'container:'+String(l.containerFormat)+':'+String(l.expiresAt):l.locationId,l.product,l.category,l.cultivar,l.harvestSeason,l.blend?l.id:null,l.maturity,l.calibre,l.method,l.productKind,l.cls,l.wip,l.expired,l.maturing]);const a=groups.get(k)??[];a.push(l);groups.set(k,a);}
  const selectedGroup=[...groups.values()].find(a=>a.some(l=>l.id===lot));
  const containerLotIds = multi && sel?.location==='container' && !sel.blend && !sel.wip && selectedGroup && selectedGroup.length>1 ? selectedGroup.slice(0,200).map(l=>l.id) : undefined;
  const body = { ...(lot ? { lotId: lot } : {}), formatId: fid, units: Number(units), ...(multi ? {formats,...(crossTankOil ? {crossTank:true}: {})}: {}), ...(containerLotIds ? {containerLotIds: [...new Set([lot,...containerLotIds])].slice(0,200)} : {}) };
  async function preview(max = false) {
    const seq = ++revision.current; setErr(null); setPv(null); setBatch(null); setQuoting(true);
    try {
      if (multi && max) {
        const r=await post<{maxUnits:number;stockLimit:number;preview:NonNullable<typeof batch>|null;reason:string|null}>(`/industry/sites/${siteId}/packaging/batch/max`,{lotId:lot,formatId:fid,...(crossTankOil?{crossTank:true}:{}),...(body.containerLotIds?{containerLotIds:body.containerLotIds}:{})});
        if(seq!==revision.current)return;
        if(!r.preview){setErr(r.reason??'Nessuna quantità autorizzabile nel gruppo.');return;}
        setUnits(String(r.maxUnits));setSplit({});setBatch(r.preview);k.current=`pack-${crypto.randomUUID()}`;
        if(r.maxUnits<r.stockLimit)setMsg('MAX verificato con i vincoli effettivi del gruppo.');
      } else if (multi) { const r=await post<NonNullable<typeof batch>>(`/industry/sites/${siteId}/packaging/batch/preview`,body); if(seq===revision.current)setBatch(r); } else if (max) {
        const r = await post<{ maxUnits:number; stockLimit:number; preview:PackPv|null; reason?:string }>(`/industry/sites/${siteId}/packaging/max`, {lotId:lot,formatId:fid});
        if (seq !== revision.current) return;
        if (!r.preview) {setErr(r.reason??'Nessuna quantità autorizzabile trovata: verifica scorte, spazio, linea e liquidità.');return;}
        setUnits(String(r.maxUnits)); setPv(r.preview); k.current = `pack-${crypto.randomUUID()}`;
        if (r.maxUnits < r.stockLimit) setMsg('Quantità verificata dal server; il limite delle scorte è superiore, ma gli altri vincoli possono ridurlo.');
      } else {
        const r = await post<PackPv>(`/industry/sites/${siteId}/packaging/preview`, body);
        if (seq === revision.current) setPv(r);
      }
    } catch (e) { if(seq===revision.current) setErr(msgOf(e, 'Preventivo non disponibile')); } finally {setQuoting(false);}
  }
  async function go() {
    if (busy || quoting || done || (multi ? !batch : !pv || pv.authorize.blocked.length)) return;
    setBusy(true);
    try { if(multi&&batch){await post(`/industry/sites/${siteId}/packaging/batch`,{...body,expectedToken:batch.quote.token},{'Idempotency-Key':k.current});setDone(true);setBatch(null);await refresh();src.reload();catalog.reload();window.dispatchEvent(new Event(WORLD_ADVANCED));setMsg('Lavori multilotto autorizzati.');onDone?.();return;} const r = await post<{ status: string; endAt: string | null }>(`/industry/sites/${siteId}/packaging`, { ...body, expectedCashEur: pv?.cost.processEur }, { 'Idempotency-Key': k.current }); setDone(true); setPv(null); await refresh(); src.reload(); catalog.reload(); window.dispatchEvent(new Event(WORLD_ADVANCED)); setMsg(r.status === 'running' ? `Confezionamento avviato: fine ${utc(r.endAt)}.` : 'Confezionamento in coda: parte quando la linea si libera.'); onDone?.(); }
    catch (e) { if(e instanceof ApiError && e.code==='QUOTE_EXPIRED'){setPv(null);setBatch(null);} setMsg(msgOf(e, 'Autorizzazione non riuscita')); } finally { setBusy(false); }
  }
  const q = pv?.quote;
  return (
    <ConfirmDialog open title="Confezionamento" object="Lotto, formato e distinta reale" confirmLabel="Autorizza produzione" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={done ? 'Operazione completata' : quoting ? 'Preventivo in corso' : multi ? (!batch ? 'Calcola prima il preventivo multilotto' : undefined) : !pv ? 'Calcola prima il preventivo' : pv.authorize.blocked.length ? pv.authorize.blocked.map((b) => b.message).join(' · ') : undefined}
      summary={<div className="oe-stack">
        {src.error ? <Banner tone="warning">{src.error.message}</Banner> : null}
        {src.data && !src.data.lots.length ? <EmptyState title="Nessun lotto confezionabile" kind="no_data" message="Servono olio in inox o in IBC, oppure olive trattate mature in vasca o in fusto, nella sede." /> : null}
        <label className="oe-field">Vasca / gruppo di contenitori / lotto<select disabled={busy} value={lot} onChange={(e) => { setLot(e.target.value); setFormat(''); setSplit({}); reset(); }}><option value="">— (solo preventivo di spazio e distinta)</option>{[...groups.values()].map(a=>{const l=a.find(x=>x.id===lot)??a[0]!;return <option key={l.id} value={l.id} disabled={l.expired||l.maturing}>{srcLabel(multi?{...l,free:a.reduce((n,x)=>n+x.free,0)}:l)} · {a.length} lotti · {new Set(a.map(x=>x.locationId)).size} ubicazioni{l.expired?' (scaduto)':l.maturing?' (in maturazione)':l.wip?' (WIP: CF→ST)':''}</option>;})}</select></label>
        {multi && sel?.location==='container' && (selectedGroup?.length??0)>200 ? <Banner tone="warning">Il gruppo supera 200 lotti: questa autorizzazione usa al massimo 200 contenitori, incluso il lotto selezionato.</Banner>:null}
        {selectedGroup && selectedGroup.length>1 ? <details><summary>Dettaglio lotti del gruppo ({selectedGroup.length})</summary><label className="oe-field">Lotto specifico<select value={lot} disabled={busy} onChange={e=>{setLot(e.target.value);reset();}}>{selectedGroup.map(l=><option key={l.id} value={l.id}>{l.id.slice(0,8)} · {fmt(l.free,2)} liberi</option>)}</select></label></details>:null}
        {sel ? <OperationalPreset operation="packaging" context={`${siteId}:${famOf(sel)}:${sel.method??''}:${sel.wip}`} value={{format:fid,units}} schema={{format:oneOf(...fmts),units:numeric(1,Number.MAX_SAFE_INTEGER,true)}} disabled={busy||quoting} onRestore={d=>{setFormat(d.format!);setUnits(d.units!);setMulti(false);setSplit({});reset();}} />:null}
        {sel?<div className="oe-stock-source"><StockArt product={sel.product} location={sel.location}/><div><strong>{srcLabel(multi&&selectedGroup?{...sel,free:selectedGroup.reduce((n,x)=>n+x.free,0)}:sel)}</strong><p className="oe-meta">Lotto {sel.id.slice(0,8)} · scadenza {utc(sel.expiresAt)}</p></div></div>:null}
        <div className="oe-format-grid" role="group" aria-label="Scegli formato">{fmts.map(f=><button type="button" className="oe-format-option" key={f} disabled={busy} aria-pressed={fid===f} onClick={()=>{setFormat(f);setSplit({});reset();}}><StockArt product="PACKAGING" format={f}/><strong>{catalog.data?.packagingCatalog?.find(x=>x.sku===f)?.label??f}</strong><span>{f}</span></button>)}</div>
        <label className="oe-field">Formato<select disabled={busy} value={fid} onChange={(e) => { setFormat(e.target.value); setSplit({}); reset(); }}>{fmts.map((f) => <option key={f} value={f}>{catalog.data?.packagingCatalog?.find(x=>x.sku===f)?.label ?? f} ({f})</option>)}</select></label>
        <label className="oe-field"><span><input type="checkbox" checked={multi} disabled={busy} onChange={e=>{setMulti(e.target.checked);reset();}}/> Usa le scorte compatibili della sede o il gruppo di contenitori / più formati</span></label>
        <label className="oe-field">Confezioni<input disabled={busy} type="number" min={1} step={1} value={units} onChange={(e) => { setUnits(e.target.value); reset(); }} /></label>
        {multi ? fmts.filter(f=>f!==fid).map(f=><label key={f} className="oe-field">{catalog.data?.packagingCatalog?.find(x=>x.sku===f)?.label??f} — confezioni aggiuntive<input type="number" min={0} step={1} value={split[f]??''} disabled={busy} onChange={e=>{setSplit({...split,[f]:e.target.value});reset();}} /></label>):null}
        {catalog.data && formats.filter(f=>f.formatId).map(f=>{const x=catalog.data?.packagingCatalog?.find(c=>c.sku===f.formatId);return x && x.available!==null?<p key={f.formatId} className="oe-meta">{x.label}: {f.units} richiesti · {x.available} liberi in sede{ x.incoming>0? ` · ${x.incoming} in arrivo`:''}{f.units>x.available? ` · mancano ${f.units-x.available}`:''}</p>:null;})}
        {!multi && sel && fid && NETTO[fid] ? <p className="oe-meta">Disponibili {fmt(sel.free,2)} {sel.unit === 'l' ? 'L' : 'kg'} · massimo teorico {Math.floor(sel.free / NETTO[fid]!)} confezioni (prima dei vincoli del preventivo) · residuo previsto {fmt(Math.max(0,sel.free-Number(units||0)*NETTO[fid]!),2)}.</p> : null}
        <div className="oe-row"><Button variant="secondary" onClick={() => void preview()} {...(!fid || quoting || busy ? { disabledReason: 'Scegli il formato o attendi il preventivo' } : {})}>Calcola preventivo</Button><Button variant="secondary" onClick={() => void preview(true)} {...(!lot || !fid || quoting || busy || (multi && formats.length>1) ? {disabledReason:'Scegli lotto e un solo formato per MAX'}:{})}>MAX verificato</Button></div>
        {batch ? <QuoteSummary state="ready" lines={[{label:'Confezioni',quantity:String(batch.quote.units),unit:`in ${batch.quote.rows.length} lotti`},{label:'Cassa prenotata',amount:batch.quote.cashEur},{label:'Costo storico totale',amount:batch.quote.totalEur}]} warnings={[containerLotIds?'Solo i contenitori del gruppo selezionato (max 200); lotti e lavori distinti, nessuna miscelazione.':sel?.product==='OIL'?'Olio da cisterne compatibili: lavori separati per lotto, senza miscelazione tra cisterne.':'Olive compatibili da più vasche della sede; costi, genealogia e scadenza conservati.']} /> : null}
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv?.authorize.blocked.length ? <Banner tone="warning">{pv.authorize.blocked.map((b) => b.message).join(' · ')}</Banner> : null}
        {q ? <QuoteSummary state="ready" lines={[
          { label: `${pv!.format.id} ${pv!.format.formato}`, quantity: `${q.units} confezioni · ${fmt(pv!.netQty, 1)} netti`, unit: '' }, { label: 'Pallet equivalenti', quantity: `${q.pallets}`, unit: `(${q.fullPallets} completi, ${q.partialUnits} sciolte)` },
          { label: 'Contenuto (costo storico)', amount: pv!.cost.contentEur }, { label: pv!.bom.complete ? 'Packaging dalle scorte (FIFO)' : 'Packaging dalle scorte (FIFO, incompleto)', amount: pv!.cost.packagingEur },
          { label: `Processo ${pv!.family}${pv!.st ? ' + sterilizzazione ST' : ''}`, amount: pv!.cost.processEur }, { label: 'Costo storico del confezionato', amount: pv!.cost.totalEur },
          ...(pv!.cost.perUnitEur ? [{ label: 'Per confezione', quantity: formatDecimal(pv!.cost.perUnitEur), unit: '€' }] : []),
          ...(pv!.weight ? [{ label: 'Peso convenzionale: contenuto · tare · lordo (olive: netto sgocciolato, liquido di governo escluso)', quantity: `${fmt(pv!.weight.contentKg, 1)} · ${fmt(pv!.weight.tareKg, 1)} · ${fmt(pv!.weight.grossKg, 1)}`, unit: 'kg' }] : []),
          { label: 'Durata', quantity: fmt(q.durationRealH, 2), unit: 'h reali' }, { label: 'Cassa prenotata ora, pagata alla fine', amount: pv!.cost.cashEur },
        ]} warnings={[...(pv!.expiryNote ? [`${pv!.expiryNote}${pv!.expiresAt ? `: scade ${utc(pv!.expiresAt)}` : ''}`] : []), ...(pv!.queue ? [`Linea occupata: il lavoro entra in coda (fine attuale ${utc(pv!.queue.endAt)})`] : []), ...pv!.notes]} /> : null}
        {pv && !pv.bom.complete ? <p className="oe-meta">Mancano: {Object.entries(pv.bom.shortages).map(([s, n]) => `${s} ${n}`).join(', ')}. Acquistali dal magazzino.</p> : null}
        {pv && ['PK05','PK06','PK07'].includes(fid) && pv.bom.complete && pv.need.netPlaces === 0 ? <p className="oe-meta">Imbottigliamento senza spazio aggiuntivo. Le confezioni piene occupano il posto dei vuoti.</p> : null}
        {pv ? <SpaceBlockPanel warehouse={pv.warehouse} need={pv.need} /> : null}
        {pv && fid ? <PalletBomPanel siteId={siteId} formatId={fid} netQty={Number(units) * (NETTO[fid] ?? 1)} /> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}

interface Job { id: string; family: string; status: string; formatId: string; label: string; units: number; netQty: number; startAt: string | null; endAt: string | null; processEur: string; grossKg: number; blockedReason: string | null; valueEur: string | null; productionOrderId:string|null }
export function PackJobsCard({ siteId, version = 0 }: { siteId: string; version?: number }) {
  const j = useApi<{ jobs: Job[] }>(`/industry/sites/${siteId}/packaging/jobs`, [version]);
  if (!j.data?.jobs.length) return null;
  const st = (x: Job) => (x.status === 'completed' ? <StatusLabel state="completed" label="Completato" /> : x.status === 'running' ? <StatusLabel state="running" label="In corso" /> : <StatusLabel state="ready" label={x.blockedReason ? 'In attesa' : 'In coda'} reason={x.blockedReason ?? undefined} />);
  return (
    <Card title="Confezionamenti della sede">
      <div className="oe-stock-grid">{j.data.jobs.filter(x=>x.status!=='completed').map(x=><article className="oe-stock-card" key={x.id}><StockArt product="PACKAGING" format={x.formatId}/><strong>{x.label} · {x.formatId}</strong>{st(x)}<strong className="oe-stock-quantity">{x.units} confezioni</strong><span>Linea {x.family} · Fine {utc(x.endAt)}</span>{x.blockedReason?<p>{x.blockedReason}</p>:null}{x.productionOrderId?<span>Commessa {x.productionOrderId.slice(0,8)}</span>:null}</article>)}</div><details><summary>Registro completo dei lavori ({j.data.jobs.length})</summary><DataTable caption="Lavori di confezionamento" rows={j.data.jobs} rowId={(x) => x.id} columns={[
        { key: 'f', header: 'Formato', render: (x) => `${x.formatId} ${x.label}` }, { key: 'u', header: 'Confezioni', align: 'right', render: (x) => String(x.units) },
        { key: 'l', header: 'Linea', render: (x) => x.family }, {key:'order',header:'Commessa HoReCa',render:x=>x.productionOrderId?x.productionOrderId.slice(0,8):'—'}, { key: 's', header: 'Stato', render: st }, { key: 'e', header: 'Fine', render: (x) => utc(x.endAt) },
        { key: 'g', header: 'Peso lordo convenzionale', align: 'right', render: (x) => `${fmt(x.grossKg, 1)} kg` }, { key: 'v', header: 'Costo storico', align: 'right', render: (x) => (x.valueEur ? <Money value={Number(x.valueEur).toFixed(2)} /> : <Money value={x.processEur} />) },
      ]} /></details>
    </Card>
  );
}
