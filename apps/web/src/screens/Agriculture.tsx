import { Fragment, useEffect, useMemo, useState } from 'react';
import { Dialog, Meter, errorText } from '../components/Ui';
import { farmApi, newIdempotencyKey, type FarmCatalog, type PlotDto, type TaskQuote, type TaskRequest } from '../lib/api';
import { LAND_LABELS, TASK_LABELS, formatDateTime, formatDuration, formatEuro, formatKg } from '../lib/format';
import { FIELD_TASKS, WorkIcon } from '../components/WorkIcon';
import { MaintenanceControl } from './Industry';
import type { FarmEquipmentList } from '../lib/api';

/**
 * Agricoltura (§22): schede appezzamento con stato colturale reale, previsione con incertezza,
 * vivaio per i terreni vuoti e avvio manuale delle lavorazioni con preventivo del server.
 */
export function Agriculture({ catalog, revision, timezone, onChanged }: { catalog: FarmCatalog | null; revision: number; timezone: string; onChanged: () => void }) {
  const [plots, setPlots] = useState<PlotDto[] | null>(null);
  const [events, setEvents] = useState<Array<{ region: string; type: string; severity: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    farmApi.plots().then((r) => { setPlots(r.plots); setEvents(r.regionalEvents); setError(null); })
      .catch(() => setError('Impossibile caricare gli appezzamenti.'));
  }, [revision]);

  if (error) return <div className="page"><div className="error-box" role="alert">{error}</div></div>;
  if (!plots || !catalog) return <div className="page"><p className="muted">Caricamento appezzamenti…</p></div>;
  const riskName = (code: string) => catalog.risks.find((r) => r.code === code)?.name ?? code;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Agricoltura</h1>
          <p>Ogni lavorazione si avvia a mano e prosegue anche a browser chiuso. Il costo comprende già la manodopera della squadra contoterzi.</p>
        </div>
      </div>
      {events.length > 0 && (
        <div className="notice">Eventi climatici dell’annata: {events.map((e) => `${riskName(e.type)} (${e.region}, ${Math.round(Number(e.severity) * 100)}%)`).join('; ')}.</div>
      )}
      {plots.length === 0 && <div className="panel"><b>Nessun appezzamento</b><p className="muted small">Acquista un terreno vuoto o un uliveto radicato dalla sezione Terreni.</p></div>}
      <div className="plot-list">
        {plots.map((p) => <PlotCard key={p.id} plot={p} catalog={catalog} timezone={timezone} onChanged={onChanged} />)}
      </div>
      <EquipmentPanel regions={[...new Set(plots.map((p) => p.regionCode))]} revision={revision} timezone={timezone} onChanged={onChanged} />
    </div>
  );
}

function PlotCard({ plot, catalog, timezone, onChanged }: { plot: PlotDto; catalog: FarmCatalog; timezone: string; onChanged: () => void }) {
  const o = plot.orchard;
  const s = o?.state;
  const used = Number(plot.buffer.usedKg);
  const cap = Number(plot.buffer.capacityKg);
  return (
    <article className="plot-card" aria-labelledby={`plot-${plot.id}`}>
      <header className="plot-head">
        <div>
          <h2 id={`plot-${plot.id}`}>{plot.name}</h2>
          <p className="muted small">{Number(plot.areaHa).toLocaleString('it-IT')} ha, fertilità {LAND_LABELS.fertility![plot.fertility]?.toLowerCase()}, acqua {LAND_LABELS.water![plot.waterAccess]?.toLowerCase()}, pendenza {LAND_LABELS.slope![plot.slope]?.toLowerCase()}, {plot.irrigationInstalled ? 'irrigato' : 'senza impianto irriguo'}</p>
        </div>
        <div className="buffer" title="Cassoni a bordo campo">
          <span className="small muted">Cassoni</span>
          <b className="num">{formatKg(used)} / {formatKg(cap)}</b>
          <div className="meter-bar"><span style={{ width: `${Math.min(100, (used / cap) * 100)}%` }} data-low={used >= cap || undefined} /></div>
        </div>
      </header>
      {!o && <NurseryPanel plot={plot} catalog={catalog} onChanged={onChanged} />}
      {!plot.irrigationInstalled && plot.waterAccess !== 'none' && <IrrigationInstall plot={plot} onChanged={onChanged} />}
      {o && (
        <div className="plot-body">
          <section aria-label="Impianto">
            <p className="orchard-line"><b>{o.cultivarName}</b>, {o.systemName.toLowerCase()}, {o.treeCount.toLocaleString('it-IT')} piante di {o.age.toLocaleString('it-IT')} anni{o.origin === 'nursery' ? ' (da vivaio)' : ''}</p>
            {s ? (
              <>
                <div className="forecast">
                  <div><span className="small muted">Raccolto atteso</span><b className="num">{formatKg(s.expectedKg)}</b>
                    <span className="small muted num">{`tra ${formatKg(s.forecastLowKg)} e ${formatKg(s.forecastHighKg)}${s.monitored ? ', stima da sopralluogo' : ''}`}</span></div>
                  <div><span className="small muted">Potenziale</span><b className="num">{formatKg(s.potentialKg)}</b></div>
                  <div><span className="small muted">Raccolto</span><b className="num">{formatKg(s.harvestedKg)}</b></div>
                  <div><span className="small muted">Da raccogliere</span><b className="num">{formatKg(s.remainingKg)}</b></div>
                </div>
                <WaterPanel water={s.water} areaHa={Number(plot.areaHa)} irrigation={plot.irrigationInstalled} waterAccess={plot.waterAccess} />
                <div className="meters">
                  <Meter label="Nutrizione" value={s.nutrition} warnBelow={40} />
                  <Meter label="Salute piante" value={s.health} warnBelow={60} />
                  <Meter label="Equilibrio vegetativo" value={s.vegetativeBalance} warnBelow={40} />
                  <Meter label="Riserve (alternanza)" value={s.energyReserves} />
                  <Meter label="Maturazione" value={s.maturity} />
                </div>
                <details className="factors">
                  <summary>Fattori della resa</summary>
                  <dl className="kv">
                    {Object.entries({ water: 'Acqua (copertura del fabbisogno)', management: 'Gestione (acqua, nutrizione, equilibrio, suolo)', alternance: 'Alternanza', climate: 'Clima e fioritura', pruning: 'Potatura', transplant: 'Trapianto' })
                      .map(([k, l]) => <Fragment key={k}><dt>{l}</dt><dd className="num">× {(s.factors[k] ?? 1).toLocaleString('it-IT', { maximumFractionDigits: 3 })}</dd></Fragment>)}
                    <dt>Salute</dt><dd className="num">× {(s.health / 100).toLocaleString('it-IT', { maximumFractionDigits: 3 })}</dd>
                  </dl>
                </details>
                {o.diseases.length > 0 && (
                  <ul className="alerts">
                    {o.diseases.map((d) => <li key={d.type + d.detectedAt}>{d.name}: {d.state === 'contained' ? 'contenuta' : d.state === 'ended' ? 'decorso concluso' : 'in corso'}, rilevata {formatDateTime(d.detectedAt, timezone)}</li>)}
                  </ul>
                )}
                {s.prevention.length > 0 && <p className="small muted">Protezione attiva: {s.prevention.map((p) => `${catalog.risks.find((r) => r.code === p.code)?.name} ${Math.round(p.efficacy * 100)}% fino a ${formatDateTime(p.until, timezone)}`).join('; ')}</p>}
              </>
            ) : <p className="muted small">Stato colturale in preparazione.</p>}
            <p className="small muted">Potatura: {o.pruning.eligible ? 'possibile in questa annata (finestra lunedì)' : `prossima dall’annata ${o.pruning.nextEligibleSeason}`}.</p>
          </section>
          <TaskLauncher plot={plot} catalog={catalog} onChanged={onChanged} />
        </div>
      )}
    </article>
  );
}

function NurseryPanel({ plot, catalog, onChanged }: { plot: PlotDto; catalog: FarmCatalog; onChanged: () => void }) {
  const [cultivar, setCultivar] = useState(catalog.cultivars[0]?.code ?? 'nocellara');
  const [system, setSystem] = useState('traditional');
  const [age, setAge] = useState(3);
  const [quote, setQuote] = useState<{ trees: number; pricePerTree: string; treesCost: string; setupCost: string; total: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useMemo(() => newIdempotencyKey(), [cultivar, system, age]);
  const allowed = catalog.cultivars.find((c) => c.code === cultivar)?.allowedSystems ?? ['traditional'];
  useEffect(() => { if (!allowed.includes(system)) setSystem('traditional'); }, [allowed, system]);
  useEffect(() => {
    farmApi.nurseryQuote({ hectares: Number(plot.areaHa), cultivarCode: cultivar, systemCode: system, age }).then(setQuote).catch((e) => setError(errorText(e)));
  }, [plot.areaHa, cultivar, system, age]);
  const productivity = catalog.nurseryAges.find((a) => a.age === age)?.traditionalProductivityPct ?? 0;
  return (
    <section className="nursery" aria-label="Vivaio">
      <h3>Vivaio: metti a dimora</h3>
      <div className="controls">
        <div className="field"><label htmlFor={`cv-${plot.id}`}>Cultivar</label>
          <select id={`cv-${plot.id}`} value={cultivar} onChange={(e) => setCultivar(e.target.value)}>{catalog.cultivars.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></div>
        <div className="field"><label htmlFor={`sy-${plot.id}`}>Impianto</label>
          <select id={`sy-${plot.id}`} value={system} onChange={(e) => setSystem(e.target.value)}>{catalog.plantingSystems.filter((s) => allowed.includes(s.code)).map((s) => <option key={s.code} value={s.code}>{s.name} ({s.treesPerHa}/ha)</option>)}</select></div>
        <div className="field"><label htmlFor={`ag-${plot.id}`}>Età piante</label>
          <select id={`ag-${plot.id}`} value={age} onChange={(e) => setAge(Number(e.target.value))}>{catalog.nurseryAges.map((a) => <option key={a.age} value={a.age}>{a.age} {a.age === 1 ? 'anno' : 'anni'}</option>)}</select></div>
      </div>
      {quote && (
        <dl className="kv">
          <dt>Piante</dt><dd className="num">{quote.trees.toLocaleString('it-IT')} a {formatEuro(quote.pricePerTree, { cents: true })}</dd>
          <dt>Costo piante</dt><dd className="num">{formatEuro(quote.treesCost, { cents: true })}</dd>
          <dt>Preparazione e messa a dimora</dt><dd className="num">{formatEuro(quote.setupCost, { cents: true })}</dd>
          <dt className="total">Totale</dt><dd className="num total">{formatEuro(quote.total, { cents: true })}</dd>
        </dl>
      )}
      <p className="hint">Produttività iniziale in tradizionale: {productivity}% del potenziale. Le piante più vecchie soffrono di più il trapianto nella prima annata.</p>
      {error && <div className="error-box" role="alert">{error}</div>}
      <button className="btn" disabled={busy || !quote} onClick={async () => {
        setBusy(true); setError(null);
        try { await farmApi.plant({ plotId: plot.id, cultivarCode: cultivar, systemCode: system, age }, key); onChanged(); }
        catch (e) { setError(errorText(e)); } finally { setBusy(false); }
      }}>{busy ? 'Messa a dimora…' : `Metti a dimora per ${quote ? formatEuro(quote.total) : '…'}`}</button>
    </section>
  );
}

function IrrigationInstall({ plot, onChanged }: { plot: PlotDto; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useMemo(() => newIdempotencyKey(), []);
  const cost = (Number(plot.areaHa) * 3500).toFixed(2);
  return (
    <div className="inline-action">
      <span className="small">Impianto irriguo: {formatEuro(cost)} ({formatEuro('3500')}/ha). Necessario per irrigare.</span>
      <button className="btn btn-quiet btn-small" disabled={busy} onClick={async () => {
        setBusy(true); setError(null);
        try { await farmApi.irrigation(plot.id, key); onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
      }}>Installa impianto irriguo</button>
      {error && <span className="error-box small" role="alert">{error}</span>}
    </div>
  );
}

/** Cosa fa ogni lavorazione in campagna sui parametri dell'uliveto, con il valore attuale. */
function fieldEffect(type: string, o: NonNullable<PlotDto['orchard']>, catalog: FarmCatalog): { now: string; effect: string } {
  const st = o.state;
  const n = (v: number | undefined) => (v === undefined ? '—' : Math.round(v).toLocaleString('it-IT'));
  switch (type) {
    case 'monitoring':
      return { now: st?.monitored ? 'previsione ±10%' : 'previsione ±30%',
        effect: 'Sopralluogo: la previsione del raccolto passa da ±30% a ±10% e le malattie in incubazione diventano visibili, così puoi trattare in tempo.' };
    case 'pruning': {
      const p = catalog.pruningTypes.find((x) => x.code === 'ordinary');
      return { now: o.pruning.eligible ? 'si può potare' : `dall'annata ${o.pruning.nextEligibleSeason}`,
        effect: `Potatura: cambia il fattore potatura della resa. Quest'annata cala (ordinaria × ${p?.factorCurrent.replace('.', ',')}), la prossima cresce (× ${p?.factorNext.replace('.', ',')}). Si pota una volta ogni due annate.` };
    }
    case 'fertilization':
      return { now: `nutrizione ${n(st?.nutrition)}`,
        effect: `Concimazione: alza la nutrizione (ora ${n(st?.nutrition)}/100), che pesa sulla resa; l'effetto si satura con la dose e fuori dalla finestra del concime vale la metà. Oltre 3 kg per pianta equivalente l'eccesso riduce la resa. L'organico aumenta anche le riserve dell'annata dopo.` };
    case 'treatment':
      return { now: `salute ${n(st?.health)}${st?.prevention.length ? ', protetto' : ''}`,
        effect: `Trattamento: protegge dalle malattie bersaglio del prodotto per la sua durata e, se copre tutto l'uliveto, ferma i focolai in corso. Salute ora ${n(st?.health)}/100. Oltre 1,5 volte la dose di riferimento i residui tolgono qualità alle olive.` };
    case 'mulching':
      return { now: `equilibrio ${n(st?.vegetativeBalance)}`,
        effect: `Trinciatura: equilibrio vegetativo +25 (ora ${n(st?.vegetativeBalance)}/100), uno dei fattori di gestione della resa e della qualità alla raccolta.` };
    case 'irrigation':
      return { now: st ? `acqua ${Math.round(st.water.ratio * 100)}%` : '—',
        effect: `Irrigazione: aumenta la copertura del fabbisogno idrico (ora ${st ? Math.round(st.water.ratio * 100) : '—'}% con la pioggia prevista). Più acqua fino al 100% significa più resa e frutti più grossi, quindi calibri meglio pagati; oltre il 100% non serve. Conta fino alla fine della formazione della resa.` };
    case 'harvest':
      return { now: st ? `${formatKg(st.remainingKg, 0)} da raccogliere` : '—',
        effect: 'Raccolta: porta le olive nei cassoni a bordo campo, per mensa (classificate per calibro) o per olio. Il metodo cambia velocità, costo e qualità; i cassoni vanno svuotati vendendo o trasportando.' };
    default:
      return { now: '', effect: '' };
  }
}

function TaskLauncher({ plot, catalog, onChanged }: { plot: PlotDto; catalog: FarmCatalog; onChanged: () => void }) {
  const o = plot.orchard!;
  const [type, setType] = useState<string>('monitoring');
  const [pruningType, setPruningType] = useState('ordinary');
  const [treatmentCode, setTreatment] = useState(catalog.treatments[0]?.code ?? 'copper');
  // null = volume proposto dal server: quanto manca per coprire il fabbisogno.
  const [m3PerHa, setM3] = useState<number | null>(null);
  const [method, setMethod] = useState('manual');
  const [productCode, setProduct] = useState('mineral');
  // vuoto = dose di riferimento proposta dal server per il sesto dell'uliveto.
  const [dose, setDose] = useState<string>('');
  const [mode, setMode] = useState('contractor');
  // Potatura, trinciatura e raccolta agevolata o meccanica: contoterzi o mezzi propri.
  const [ownMode, setOwnMode] = useState(false);
  // null = squadra standard proposta dal server.
  const [crew, setCrew] = useState<number | null>(null);
  const [destination, setDestination] = useState<'table' | 'oil'>('oil');
  const [quantity, setQuantity] = useState<string>('');
  const [quote, setQuote] = useState<TaskQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const req: TaskRequest = useMemo(() => ({
    orchardId: o.id, type,
    ...(quantity ? { quantity: Number(quantity) } : {}),
    ...(type === 'pruning' ? { pruningType } : {}), ...(type === 'treatment' ? { treatmentCode } : {}),
    ...(type === 'fertilization' ? { productCode } : {}),
    ...(type === 'fertilization' || type === 'treatment' ? { mode, ...(Number(dose) > 0 ? { dosePerTree: Number(dose) } : {}) } : {}),
    ...((type === 'pruning' || type === 'mulching' || (type === 'harvest' && method !== 'manual')) && ownMode ? { mode: 'own' } : {}),
    ...(type === 'irrigation' && m3PerHa !== null ? { m3PerHa } : {}), ...(type === 'harvest' ? { method, destination, ...(method === 'manual' && crew !== null ? { crewSize: crew } : {}) } : {}),
  }), [o.id, type, quantity, pruningType, treatmentCode, productCode, dose, mode, m3PerHa, method, destination, crew, ownMode]);
  const dosing = quote?.params.dosing;
  const dosed = type === 'fertilization' || type === 'treatment';
  const key = useMemo(() => newIdempotencyKey(), [req]);

  useEffect(() => {
    const t = setTimeout(() => farmApi.quoteTask(req).then((q) => { setQuote(q); setError(null); }).catch((e) => { setQuote(null); setError(errorText(e)); }), 200);
    return () => clearTimeout(t);
  }, [req]);

  const tableOk = catalog.cultivars.find((c) => c.code === o.cultivarCode)?.tableSuitable;
  if (o.activeOperation) {
    return <aside className="task-box"><h3>Lavorazioni</h3><p className="small">{TASK_LABELS[o.activeOperation.type]} {o.activeOperation.status === 'blocked' ? 'bloccata' : 'in corso'}: seguila nel Centro operativo.</p></aside>;
  }
  return (
    <aside className="task-box" aria-label="Avvia una lavorazione">
      <h3>Lavorazioni in campagna</h3>
      <div className="task-grid" role="radiogroup" aria-label="Lavorazione">
        {FIELD_TASKS.map((k) => {
          const fx = fieldEffect(k, o, catalog);
          return (
            <button key={k} type="button" role="radio" aria-checked={type === k} className={`task-card${type === k ? ' on' : ''}`}
              onClick={() => { setType(k); setQuantity(''); setDose(''); }}>
              <WorkIcon code={k} size={22} />
              <span className="task-name">{TASK_LABELS[k]}</span>
              <span className="task-now">{fx.now}</span>
            </button>
          );
        })}
      </div>
      <p className="task-effect"><WorkIcon code={type} size={16} /> {fieldEffect(type, o, catalog).effect}</p>
      {type === 'pruning' && <div className="field"><label htmlFor={`pt-${o.id}`}>Tipo</label>
        <select id={`pt-${o.id}`} value={pruningType} onChange={(e) => setPruningType(e.target.value)}>{catalog.pruningTypes.map((p) => <option key={p.code} value={p.code}>{p.name}: quest’annata × {p.factorCurrent.replace('.', ',')}, prossima × {p.factorNext.replace('.', ',')}</option>)}</select></div>}
      {type === 'treatment' && <div className="field"><label htmlFor={`tr-${o.id}`}>Prodotto</label>
        <select id={`tr-${o.id}`} value={treatmentCode} onChange={(e) => { setTreatment(e.target.value); setDose(''); }}>{catalog.treatments.map((t) => <option key={t.code} value={t.code}>{t.name} ({t.targets.map((x) => catalog.risks.find((r) => r.code === x)?.name).join(', ')}), € {t.pricePerUnit.replace('.', ',')}/unità{t.bio ? ', ammesso BIO' : ''}</option>)}</select></div>}
      {type === 'fertilization' && <div className="field"><label htmlFor={`fe-${o.id}`}>Concime</label>
        <select id={`fe-${o.id}`} value={productCode} onChange={(e) => { setProduct(e.target.value); setDose(''); }}>{catalog.fertilizers.map((f) => <option key={f.code} value={f.code}>{f.name}, € {f.pricePerKg.replace('.', ',')}/kg{f.bio ? ', ammesso BIO' : ''}{f.organic ? ', migliora le riserve' : ''}</option>)}</select></div>}
      {dosed && (
        <>
          <div className="field"><label htmlFor={`do-${o.id}`}>Dose per pianta ({type === 'fertilization' ? 'kg' : 'unità'})</label>
            <input id={`do-${o.id}`} inputMode="decimal" placeholder={dosing ? `consigliata: ${dosing.suggestedDose.toLocaleString('it-IT', { maximumFractionDigits: 5 })}` : ''}
              value={dose} onChange={(e) => setDose(e.target.value.replace(',', '.'))} />
            {dosing && <span className="hint">{dosing.trees.toLocaleString('it-IT')} piante; massimo {dosing.maxDose.toLocaleString('it-IT', { maximumFractionDigits: 5 })} per pianta.
              {dose !== '' && <> <button type="button" className="linkish" onClick={() => setDose('')}>usa la dose consigliata</button></>}</span>}</div>
          <div className="field"><label htmlFor={`mo-${o.id}`}>Somministrazione</label>
            <select id={`mo-${o.id}`} value={mode} onChange={(e) => setMode(e.target.value)}>
              {catalog.applicationModes[type as 'fertilization' | 'treatment'].map((m) => <option key={m.code} value={m.code} disabled={!m.available}>{m.code === 'own' ? `${m.name}: manodopera + carburante` : `${m.name}, € ${m.costHa}/ha`}</option>)}
            </select></div>
        </>
      )}
      {type === 'irrigation' && (() => {
        const v = m3PerHa ?? quote?.params.m3PerHa ?? 500;
        const gap = o.state?.water.irrigationNeededM3PerHa ?? 0;
        return (
          <div className="field"><label htmlFor={`m3-${o.id}`}>Volume: <span className="num">{v.toLocaleString('it-IT')} m³/ha ({(v / 10).toLocaleString('it-IT')} mm)</span></label>
            <input id={`m3-${o.id}`} type="range" min={50} max={3000} step={50} value={v} onChange={(e) => setM3(Number(e.target.value))} />
            <span className="hint">{gap > 0 ? `Mancano ${gap.toLocaleString('it-IT')} m³/ha per la resa massima` : 'Fabbisogno già coperto con la pioggia prevista'}{m3PerHa !== null ? ', ' : ''}
              {m3PerHa !== null && <button type="button" className="linkish" onClick={() => setM3(null)}>usa il volume consigliato</button>}</span>
          </div>
        );
      })()}
      {type === 'harvest' && (
        <>
          <div className="field"><label htmlFor={`me-${o.id}`}>Metodo</label>
            <select id={`me-${o.id}`} value={method} onChange={(e) => setMethod(e.target.value)}>{catalog.harvestMethods.map((m) => <option key={m.code} value={m.code}>{m.name}, {m.capacityKgH.toLocaleString('it-IT')} kg/h, € {m.costPerKg.replace('.', ',')}/kg</option>)}</select></div>
          <div className="field"><label htmlFor={`de-${o.id}`}>Destinazione</label>
            <select id={`de-${o.id}`} value={destination} onChange={(e) => setDestination(e.target.value as 'table' | 'oil')}>
              <option value="oil">Olio</option>{tableOk && <option value="table">Mensa (classificata per calibro)</option>}</select></div>
          {method === 'manual' && quote?.params.crew && (() => {
            const c = quote.params.crew;
            const n = crew ?? c.size;
            return (
              <div className="field"><label htmlFor={`cr-${o.id}`}>Squadra: <span className="num">{n} {n === 1 ? 'addetto' : 'addetti'}, {c.capacityKgH.toLocaleString('it-IT')} kg/h, € {c.laborPerKg.replace('.', ',')}/kg + {formatEuro(c.adminCost, { cents: true })} di costi amministrativi</span></label>
                <input id={`cr-${o.id}`} type="range" min={c.min} max={c.max} step={1} value={Math.min(n, c.max)} onChange={(e) => setCrew(Number(e.target.value))} />
                <span className="hint">Ogni addetto raccoglie 25 kg/h reali; un’ora di gioco vale circa 10 ore di lavoro. Ogni addetto in più aggiunge un piccolo costo amministrativo. Massimo {c.max} su questo uliveto.
                  {crew !== null && <> <button type="button" className="linkish" onClick={() => setCrew(null)}>squadra standard ({c.standard})</button></>}</span>
              </div>
            );
          })()}
        </>
      )}
      {(type === 'pruning' || type === 'mulching' || (type === 'harvest' && method !== 'manual')) && (
        <div className="field"><label htmlFor={`ex-${o.id}`}>Esegue</label>
          <select id={`ex-${o.id}`} value={ownMode ? 'own' : 'contractor'} onChange={(e) => setOwnMode(e.target.value === 'own')}>
            <option value="contractor">Contoterzista (tariffa completa)</option>
            <option value="own" disabled={quote?.params.own ? !quote.params.own.possible && !ownMode : false}>Mezzi propri (manodopera, materiali e carburante)</option>
          </select>
          {quote?.params.own && !quote.params.own.possible && <span className="hint">{quote.params.own.reason}</span>}
          {quote?.params.equipment && <span className="hint">{quote.params.equipment.implement}{quote.params.equipment.tractor ? ` con ${quote.params.equipment.tractor.toLowerCase()}` : ''}, stato {Math.round(quote.params.equipment.condition)}%</span>}
        </div>
      )}
      {dosed && mode === 'own' && quote?.params.equipment && <p className="hint">{quote.params.equipment.implement} con {quote.params.equipment.tractor?.toLowerCase()}, stato {Math.round(quote.params.equipment.condition)}%</p>}
      <div className="field"><label htmlFor={`q-${o.id}`}>Quantità ({quote?.unit ?? (type === 'harvest' ? 'kg' : 'ha')})</label>
        <input id={`q-${o.id}`} inputMode="decimal" placeholder={quote ? `tutto: ${quote.maxQuantity.toLocaleString('it-IT')}` : ''} value={quantity} onChange={(e) => setQuantity(e.target.value.replace(',', '.'))} /></div>
      {quote && (
        <dl className="kv">
          {dosing ? (
            <>
              <dt>Prodotto ({dosing.productQuantity.toLocaleString('it-IT')} {dosing.productUnit})</dt><dd className="num">{formatEuro(quote.breakdown.materials, { cents: true })}</dd>
              <dt>Somministrazione</dt><dd className="num">{formatEuro(quote.breakdown.labor, { cents: true })}</dd>
              {dosing.nutritionGain !== undefined && <><dt>Nutrizione</dt><dd className="num">{(dosing.nutritionNow ?? 0).toLocaleString('it-IT')} → +{dosing.nutritionGain.toLocaleString('it-IT')} punti</dd></>}
              {dosing.excessFactor !== undefined && dosing.excessFactor < 0.999 && <><dt>Resa per eccesso</dt><dd className="num">× {dosing.excessFactor.toLocaleString('it-IT')}</dd></>}
              {dosing.efficacy !== undefined && <><dt>Protezione attesa</dt><dd className="num">{Math.round(dosing.efficacy * 100)}%</dd></>}
              {!!dosing.residuePenalty && <><dt>Residui (qualità)</dt><dd className="num">−{dosing.residuePenalty.toLocaleString('it-IT')} punti</dd></>}
            </>
          ) : (
            <>
              <dt>Manodopera</dt><dd className="num">{formatEuro(quote.breakdown.labor, { cents: true })}</dd>
              <dt>Materiali e acqua</dt><dd className="num">{formatEuro(quote.breakdown.materials, { cents: true })}</dd>
              <dt>Mezzi ed energia</dt><dd className="num">{formatEuro(quote.breakdown.machinery, { cents: true })}</dd>
            </>
          )}
          <dt className="total">Preventivo</dt><dd className="num total">{formatEuro(quote.estimate, { cents: true })}</dd>
          <dt>Durata stimata</dt><dd className="num">{formatDuration(quote.durationSeconds)}</dd>
        </dl>
      )}
      {quote?.blocking && <div className="error-box small" role="status">{quote.blocking.message}</div>}
      {quote && !quote.blocking && <p className="hint">{quote.windowLabel}.</p>}
      {quote?.warnings.map((w) => <p key={w} className="hint warn">{w}</p>)}
      {error && <div className="error-box small" role="alert">{error}</div>}
      <button className="btn" disabled={!quote || !!quote.blocking} onClick={() => setConfirming(true)}>Avvia {TASK_LABELS[type]?.toLowerCase()}</button>
      {confirming && quote && (
        <Dialog title={`Avviare ${TASK_LABELS[type]?.toLowerCase()} su ${plot.name}?`} onClose={() => !busy && setConfirming(false)} footer={
          <><button className="btn btn-quiet" onClick={() => setConfirming(false)} disabled={busy}>Annulla</button>
            <button className="btn" disabled={busy} onClick={async () => {
              setBusy(true);
              try { await farmApi.startTask(req, key); setConfirming(false); onChanged(); }
              catch (e) { setError(errorText(e)); setConfirming(false); } finally { setBusy(false); }
            }}>{busy ? 'Avvio…' : `Avvia e impegna ${formatEuro(quote.estimate, { cents: true })}`}</button></>
        }>
          <p>{quote.quantity.toLocaleString('it-IT')} {quote.unit} in circa {formatDuration(quote.durationSeconds)}. La cassa viene impegnata ora e addebitata ogni 20 minuti sul lavoro effettivamente svolto; quello che resta torna disponibile se interrompi.</p>
          {type === 'harvest' && <p className="hint">Le olive arrivano nei cassoni a bordo campo ogni 20 minuti. A cassoni pieni la raccolta si ferma finché non liberi spazio.</p>}
        </Dialog>
      )}
    </aside>
  );
}

/**
 * Acqua dell'annata: fabbisogno per la resa massima, pioggia caduta e attesa, irrigazione fatta.
 * La pioggia riduce l'irrigazione necessaria; oltre il fabbisogno l'acqua non aumenta la resa.
 */
function WaterPanel({ water: w, areaHa, irrigation, waterAccess }: { water: NonNullable<NonNullable<PlotDto['orchard']>['state']>['water']; areaHa: number; irrigation: boolean; waterAccess: string }) {
  const pct = (mm: number) => `${Math.min(100, (mm / w.requirementMm) * 100)}%`;
  const m3 = (mm: number) => `${Math.round(mm * 10).toLocaleString('it-IT')} m³/ha`;
  return (
    <section className="water" aria-label="Acqua dell’annata">
      <div className="water-head">
        <span>Acqua dell’annata</span>
        <b className="num">{Math.round(w.ratio * 100)}% del fabbisogno{w.windowClosed ? '' : ' a fine finestra'}</b>
      </div>
      <div className="water-bar" role="img" aria-label={`Pioggia caduta ${m3(w.rainMm)}, irrigazione ${m3(w.irrigationMm)}, pioggia attesa ${m3(w.expectedRainMm)}, fabbisogno ${m3(w.requirementMm)}`}>
        <span className="rain" style={{ width: pct(w.rainMm) }} />
        <span className="irr" style={{ width: pct(w.irrigationMm) }} />
        <span className="exp" style={{ width: pct(w.expectedRainMm) }} />
      </div>
      <dl className="water-legend">
        <div><dt><i className="rain" />Pioggia caduta</dt><dd className="num">{m3(w.rainMm)}</dd></div>
        <div><dt><i className="irr" />Irrigazione</dt><dd className="num">{m3(w.irrigationMm)}</dd></div>
        <div><dt><i className="exp" />Pioggia attesa</dt><dd className="num">{m3(w.expectedRainMm)}</dd></div>
        <div><dt>Fabbisogno</dt><dd className="num">{w.requirementM3PerHa.toLocaleString('it-IT')} m³/ha</dd></div>
      </dl>
      <p className="small">
        {w.windowClosed ? 'Finestra di formazione chiusa: l’acqua non conta più per quest’annata.'
          : w.irrigationNeededM3PerHa > 0
            ? <>Per la resa massima mancano <b className="num">{w.irrigationNeededM3PerHa.toLocaleString('it-IT')} m³/ha</b> ({Math.round(w.irrigationNeededM3PerHa * areaHa).toLocaleString('it-IT')} m³ sull’appezzamento, acqua {formatEuro((w.irrigationNeededM3PerHa * areaHa * 0.15).toFixed(2))}). {irrigation ? 'Puoi irrigare dalla scheda Lavorazioni.' : waterAccess === 'none' ? 'Il terreno non ha risorsa idrica: si conta solo la pioggia.' : 'Serve prima l’impianto irriguo.'}</>
            : 'Con la pioggia caduta e prevista il fabbisogno è coperto: altra acqua non aumenta la resa.'}
      </p>
    </section>
  );
}

const regionLabel = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);
const EQUIP_TASK: Record<string, string> = { pruning: 'potatura', mulching: 'trinciatura', treatment: 'trattamenti', fertilization: 'concimazione', harvest: 'raccolta' };
const EQUIP_STATE: Record<string, string> = { ready: 'pronto', maintenance: 'in manutenzione', broken: 'guasto, in riparazione', installing: 'in consegna' };

/** Mezzi agricoli propri: parco per regione, usura, manutenzione e acquisto (catalogo v3.0 «Farm Asset»). */
function EquipmentPanel({ regions, revision, timezone, onChanged }: { regions: string[]; revision: number; timezone: string; onChanged: () => void }) {
  const [data, setData] = useState<FarmEquipmentList | null>(null);
  const [code, setCode] = useState('tractor_compact');
  const [region, setRegion] = useState(regions[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { farmApi.equipment().then(setData).catch(() => setData(null)); }, [revision]);
  const key = useMemo(() => newIdempotencyKey(), [code, region, revision]);
  if (!data) return null;
  const pick = data.catalog.find((c) => c.code === code);
  return (
    <section className="panel equipment" aria-labelledby="eq-h">
      <h2 id="eq-h"><WorkIcon code="mulching" size={20} /> Mezzi agricoli propri</h2>
      <p className="small muted">Con i mezzi propri paghi manodopera, materiali e il gasolio (€ 1,10/l) al posto della quota mezzi del contoterzista; in cambio compri i mezzi, che si usurano, si ammortizzano e vanno manutenuti. Si usano su tutti i tuoi uliveti. Gli attrezzi trainati richiedono un trattore libero: un trattore traina un attrezzo alla volta.</p>
      {data.equipment.length === 0 ? <p className="small">Nessun mezzo: per ora lavori solo con i contoterzisti.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th scope="col">Mezzo</th><th scope="col">Ricovero</th><th scope="col">Usa per</th><th scope="col" className="r">Capacità</th><th scope="col">Stato</th><th scope="col" className="r">Ore</th><th scope="col">Azioni</th></tr></thead>
          <tbody>{data.equipment.map((e) => (
            <tr key={e.id}>
              <td>{e.name}</td><td>{regionLabel(e.regionCode)}</td>
              <td>{e.role === 'tractor' ? 'traina gli attrezzi' : `${EQUIP_TASK[e.task ?? ''] ?? e.task}${e.needsTractor ? ' (col trattore)' : ''}`}</td>
              <td className="r num">{e.capacity ? `${(e.capacity * e.capacityFactor).toLocaleString('it-IT', { maximumFractionDigits: 1 })} ${e.unit}` : '—'}</td>
              <td><span className={e.condition < 40 ? 'bad' : e.condition < 60 ? 'warn' : ''}>{Math.round(e.condition)}%</span>, {e.busy ? 'al lavoro' : EQUIP_STATE[e.state] ?? e.state}{e.availableAt ? ` fino a ${formatDateTime(e.availableAt, timezone)}` : ''}</td>
              <td className="r num">{e.workHours.toLocaleString('it-IT', { maximumFractionDigits: 1 })}</td>
              <td><MaintenanceControl assetId={e.id} disabled={!!e.busy || e.state !== 'ready'} onDone={(m) => { setMsg(m); onChanged(); }} onError={setError} /></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <div className="inline-action">
        <label htmlFor="eq-code" className="sr-only">Mezzo da acquistare</label>
        <select id="eq-code" value={code} onChange={(e) => setCode(e.target.value)}>
          {data.catalog.map((c) => <option key={c.code} value={c.code}>{c.name}, {formatEuro(c.price)}{c.capacity ? `, ${c.capacity.toLocaleString('it-IT')} ${c.unit}` : ''}{c.fuelLph ? `, ${c.fuelLph} l/h di gasolio` : ''}, {c.lifespanSeasons} annate</option>)}
        </select>
        <label htmlFor="eq-region" className="sr-only">Ricovero (regione)</label>
        <select id="eq-region" value={region} onChange={(e) => setRegion(e.target.value)}>
          {regions.map((r) => <option key={r} value={r}>{regionLabel(r)}</option>)}
        </select>
        <button className="btn btn-small" disabled={busy || !region} onClick={async () => {
          setBusy(true); setError(null); setMsg(null);
          try { const r = await farmApi.buyEquipment({ code, regionCode: region }, key); setMsg(`Acquistato ${pick?.name.toLowerCase()} per ${formatEuro(r.price)}.`); onChanged(); }
          catch (e) { setError(errorText(e)); } finally { setBusy(false); }
        }}>Acquista</button>
      </div>
      {pick?.initialCondition !== undefined && pick.initialCondition < 100 && <p className="hint">Mezzo usato: arriva al {pick.initialCondition}% di stato.</p>}
      {msg && <p className="hint">{msg}</p>}
      {error && <div className="error-box small" role="alert">{error}</div>}
    </section>
  );
}
