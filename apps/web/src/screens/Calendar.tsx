import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../components/Ui';
import {
  commerceApi, farmApi, industryApi, newIdempotencyKey, type FacilityDto, type FarmCatalog, type LocationDto, type MarketingDto, type OperationDto, type PlotDto,
  type ProcessCode, type ScheduledDto,
} from '../lib/api';
import { formatDateTime, STATUS_LABELS, TASK_LABELS } from '../lib/format';
import { PROCESS_LABELS } from './Industry';

const SCHED_STATUS: Record<string, string> = { scheduled: 'Programmata', started: 'Avviata', blocked: 'Bloccata', cancelled: 'Annullata', suspended: 'Sospesa' };
/** Prodotto prelevato da ogni processo quando si programma "quello che c'è" in un'ubicazione. */
const INPUT_PRODUCT: Record<ProcessCode, string> = {
  calibration: 'olive_fresh', milling: 'olive_fresh', table_load: 'olive_fresh', debittering: 'olive_fresh', fermentation: 'olive_debittered', treatment_do: 'olive_fresh', treatment_sv: 'olive_fresh', container_cleaning: '',
  bottling: 'oil_bulk', transfer: 'olive_fresh', crushing: 'olive_dolcificata', pitting: 'olive_sivigliana', pate: 'olive_pitted', seasoning: 'olive_pitted', jarring: 'olive_sivigliana',
  traying: 'olive_sivigliana', bucketing: 'olive_sivigliana', olive_drumming: 'olive_sivigliana', oil_drumming: 'oil_bulk', ibc_filling: 'oil_bulk',
};
const pad = (n: number) => String(n).padStart(2, '0');
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Calendario (§4, §22): tutti vedono le operazioni; solo il premium programma avvii entro 14 giorni. */
export function Calendar({ revision, timezone, serverNow, plan, catalog, onChanged }: {
  revision: number; timezone: string; serverNow: number; plan: 'base' | 'premium'; catalog: FarmCatalog | null; onChanged: () => void;
}) {
  const [scheduled, setScheduled] = useState<ScheduledDto[] | null>(null);
  const [ops, setOps] = useState<OperationDto[]>([]);
  const [plots, setPlots] = useState<PlotDto[]>([]);
  const [facilities, setFacilities] = useState<FacilityDto[]>([]);
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [mkt, setMkt] = useState<MarketingDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([commerceApi.calendar(), farmApi.operations(true), farmApi.plots(), industryApi.facilities(), industryApi.locations(), commerceApi.marketing()])
      .then(([c, o, p, f, l, m]) => { setScheduled(c.scheduled); setOps(o.operations); setPlots(p.plots); setFacilities(f.facilities); setLocations(l.locations); setMkt(m); setError(null); })
      .catch(() => setError('Impossibile caricare il calendario.'));
  }, [revision]);
  if (!scheduled) return <div className="page"><p className="muted">Caricamento calendario…</p>{error && <div className="error-box" role="alert">{error}</div>}</div>;
  const upcoming = scheduled.filter((s) => s.status === 'scheduled').sort((a, b) => a.startAt.localeCompare(b.startAt));
  const past = scheduled.filter((s) => s.status !== 'scheduled');
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Calendario</h1><p>Operazioni in corso e avvii programmati. All’ora scelta il server ricontrolla fondi, spazio, input e macchine: se manca qualcosa l’avvio si blocca senza costi e ricevi un avviso.</p></div>
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="grid-2">
        <section className="panel" aria-labelledby="up-h">
          <h2 id="up-h">Prossimi avvii</h2>
          {upcoming.length === 0 && <p className="small muted">{plan === 'premium' ? 'Nessun avvio programmato.' : 'Con l’account base ogni fase si avvia a mano dalle schede di Agricoltura, Industria e Magazzino.'}</p>}
          <ul className="timeline">
            {ops.filter((o) => o.status === 'running' || o.status === 'blocked').map((o) => (
              <li key={o.id} data-kind="running"><b>{`${TASK_LABELS[o.type] ?? o.type}${o.plotName ? `, ${o.plotName}` : ''}`}</b><span className="small muted">{STATUS_LABELS[o.status]}, fine stimata {formatDateTime(o.expectedEndAt, timezone)}</span></li>
            ))}
            {upcoming.map((s) => (
              <li key={s.id} data-kind="scheduled">
                <b>{s.label}</b><span className="small muted"> {formatDateTime(s.startAt, timezone)}</span>
                <button className="btn btn-quiet btn-small" onClick={async () => {
                  try { await commerceApi.unschedule(s.id, newIdempotencyKey()); setNotice('Avvio programmato annullato.'); onChanged(); } catch (e) { setError(errorText(e)); }
                }}>Annulla</button>
              </li>
            ))}
          </ul>
          {past.length > 0 && (
            <details>
              <summary className="small">Storico programmazioni ({past.length})</summary>
              <ul className="plain small">
                {past.map((s) => <li key={s.id}>{formatDateTime(s.startAt, timezone)}: {s.label}, {SCHED_STATUS[s.status]}{s.blockedReason ? ` (${s.blockedReason})` : ''}</li>)}
              </ul>
            </details>
          )}
        </section>
        {plan === 'premium'
          ? <ScheduleForm serverNow={serverNow} timezone={timezone} plots={plots} facilities={facilities} locations={locations} catalog={catalog} mkt={mkt}
              onDone={(m) => { setNotice(m); setError(null); onChanged(); }} onError={setError} />
          : <section className="panel"><h2>Programmazione anticipata</h2><p className="small">Con il premium prenoti l’avvio di una fase a una data e ora entro 14 giorni, per esempio venerdì alle 18 o sabato alle 11. Le regole economiche sono identiche per tutti.</p></section>}
      </div>
    </div>
  );
}

function ScheduleForm({ serverNow, timezone, plots, facilities, locations, catalog, mkt, onDone, onError }: {
  serverNow: number; timezone: string; plots: PlotDto[]; facilities: FacilityDto[]; locations: LocationDto[]; catalog: FarmCatalog | null; mkt: MarketingDto | null;
  onDone: (m: string) => void; onError: (m: string) => void;
}) {
  const [kind, setKind] = useState<'farm_task' | 'process'>('process');
  const [when, setWhen] = useState(toLocalInput(new Date(serverNow + 2 * 3600_000)));
  const [process, setProcess] = useState<ProcessCode>('milling');
  const [machineId, setMachineId] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [skuId, setSkuId] = useState('');
  const [cap, setCap] = useState('');
  const [orchardId, setOrchardId] = useState('');
  const [task, setTask] = useState('harvest');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const machines = facilities.filter((f) => f.status === 'operational').flatMap((f) => f.machines.filter((m) => m.processes.includes(process)).map((m) => ({ ...m, facility: f })));
  const machine = machines.find((m) => m.id === machineId);
  const sources = locations.filter((l) => (['bottling', 'oil_drumming', 'ibc_filling'].includes(process) ? l.type === 'silo' : l.type !== 'silo') && (!machine || process === 'transfer' || process === 'calibration' || machine.facility.id === facilities.find((f) => f.warehouse?.id === l.id || f.silos.some((s) => s.id === l.id))?.id));
  const orchards = plots.filter((p) => p.orchard);
  useEffect(() => { setMachineId(machines[0]?.id ?? ''); }, [process, facilities.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSourceId(sources[0]?.id ?? ''); }, [process, machineId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!orchardId && orchards[0]) setOrchardId(orchards[0].orchard!.id); }, [orchards.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = new Date(when);
  const body = kind === 'process'
    ? { kind, startAt: start.toISOString(), request: {
        process, lotSelector: { locationId: sourceId, productCode: INPUT_PRODUCT[process] },
        ...(machineId && process !== 'transfer' ? { machineId } : {}),
        ...(process === 'milling' && targetId ? { outputLocationId: targetId } : {}),
        ...(process === 'transfer' && targetId ? { destinationLocationId: targetId } : {}),
        ...(process === 'bottling' && skuId ? { skuId } : {}),
        ...(Number(cap) > 0 ? { quantity: Number(cap) } : {}) } }
    : { kind, startAt: start.toISOString(), request: { orchardId, type: task, ...(task === 'harvest' ? { method: 'mechanical', destination: 'table' } : {}),
        ...(task === 'pruning' ? { pruningType: 'ordinary' } : {}), ...(task === 'treatment' ? { treatmentCode: catalog?.treatments[0]?.code } : {}),
        ...(Number(cap) > 0 ? { quantity: Number(cap) } : {}) } };
  const key = useMemo(() => newIdempotencyKey(), [JSON.stringify(body)]); // eslint-disable-line react-hooks/exhaustive-deps
  const horizon = serverNow + 14 * 86_400_000;
  const valid = !Number.isNaN(start.getTime()) && start.getTime() > serverNow && start.getTime() <= horizon && (kind === 'farm_task' ? !!orchardId : !!sourceId);
  const targets = process === 'milling' ? (machine?.facility.silos.filter((s) => !s.lot) ?? []).map((s) => ({ id: s.id, label: s.name }))
    : process === 'transfer' ? locations.filter((l) => l.type !== 'silo' && l.operational).map((l) => ({ id: l.id, label: `${l.type === 'field_buffer' ? 'Cassoni' : 'Magazzino'}, ${l.ownerName}` })) : [];
  useEffect(() => { setTargetId(targets[0]?.id ?? ''); }, [process, machineId]); // eslint-disable-line react-hooks/exhaustive-deps
  const skus = mkt?.brands.flatMap((b) => b.skus.map((s) => ({ ...s, brand: b.name }))) ?? [];
  return (
    <section className="panel" aria-labelledby="sch-h">
      <h2 id="sch-h">Programma un avvio</h2>
      <div className="pair">
        <div className="field"><label htmlFor="k">Attività</label>
          <select id="k" value={kind} onChange={(e) => setKind(e.target.value as 'farm_task' | 'process')}><option value="process">Industria e logistica</option><option value="farm_task">Lavorazione agricola</option></select></div>
        <div className="field"><label htmlFor="w">Data e ora ({timezone})</label>
          <input id="w" type="datetime-local" value={when} min={toLocalInput(new Date(serverNow))} max={toLocalInput(new Date(horizon))} onChange={(e) => setWhen(e.target.value)} /></div>
      </div>
      {!Number.isNaN(start.getTime()) && <p className="small muted">Ora server {new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }).format(start)} UTC. Orizzonte fino a {formatDateTime(new Date(horizon).toISOString(), timezone)}.</p>}
      {kind === 'process' ? (
        <>
          <div className="pair">
            <div className="field"><label htmlFor="p">Fase</label>
              <select id="p" value={process} onChange={(e) => setProcess(e.target.value as ProcessCode)}>{(Object.keys(PROCESS_LABELS) as ProcessCode[]).map((p) => <option key={p} value={p}>{PROCESS_LABELS[p]}</option>)}</select></div>
            {process !== 'transfer' && <div className="field"><label htmlFor="m">Macchina</label>
              <select id="m" value={machineId} onChange={(e) => setMachineId(e.target.value)}>
                {process === 'calibration' && <option value="">Contoterzista</option>}
                {machines.map((m) => <option key={m.id} value={m.id}>{m.name}, {m.facility.name}</option>)}</select></div>}
          </div>
          <div className="field"><label htmlFor="src">Preleva quello che c’è in</label>
            <select id="src" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              {sources.length === 0 && <option value="">Nessuna ubicazione adatta</option>}
              {sources.map((l) => <option key={l.id} value={l.id}>{l.type === 'silo' ? l.name : l.type === 'field_buffer' ? 'Cassoni' : 'Magazzino'}, {l.ownerName}</option>)}</select></div>
          {targets.length > 0 && <div className="field"><label htmlFor="tg">{process === 'milling' ? 'Silos di destinazione' : 'Destinazione'}</label>
            <select id="tg" value={targetId} onChange={(e) => setTargetId(e.target.value)}>{targets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>}
          {process === 'bottling' && <div className="field"><label htmlFor="sku">Referenza</label>
            <select id="sku" value={skuId} onChange={(e) => setSkuId(e.target.value)}><option value="">Senza marchio, packaging standard</option>{skus.map((s) => <option key={s.id} value={s.id}>{s.brand}: {s.name}</option>)}</select></div>}
        </>
      ) : (
        <div className="pair">
          <div className="field"><label htmlFor="o">Uliveto</label>
            <select id="o" value={orchardId} onChange={(e) => setOrchardId(e.target.value)}>{orchards.map((p) => <option key={p.orchard!.id} value={p.orchard!.id}>{p.name}</option>)}</select></div>
          <div className="field"><label htmlFor="tk">Lavorazione</label>
            <select id="tk" value={task} onChange={(e) => setTask(e.target.value)}>{['harvest', 'irrigation', 'fertilization', 'treatment', 'mulching', 'monitoring', 'pruning'].map((t) => <option key={t} value={t}>{TASK_LABELS[t]}</option>)}</select></div>
        </div>
      )}
      <div className="field"><label htmlFor="cap">Tetto di quantità (vuoto = tutto il disponibile all’avvio)</label><input id="cap" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} /></div>
      {warnings.map((w) => <p key={w} className="hint">{w}</p>)}
      <button className="btn" disabled={busy || !valid} onClick={async () => {
        setBusy(true);
        try {
          const r = await commerceApi.schedule(body, key);
          setWarnings(r.warnings);
          onDone(`Programmato «${r.label}» per ${formatDateTime(r.startAt, timezone)}${r.estimate ? `, costo stimato oggi € ${r.estimate.replace('.', ',')}` : ''}.`);
        } catch (e) { onError(errorText(e)); } finally { setBusy(false); }
      }}>{busy ? 'Programmazione…' : 'Programma avvio'}</button>
    </section>
  );
}
