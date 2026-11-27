import { Fragment, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Dialog, errorText } from '../components/Ui';
import { farmApi, newIdempotencyKey, type FarmCatalog, type PlotDto, type QuoteDto, type RenewalDto, type TaskQuote, type TaskRequest } from '../lib/api';
import { CATEGORY_SHORT, LAND_LABELS, TASK_LABELS, formatDateTime, formatDuration, formatEuro, formatKg } from '../lib/format';
import { FIELD_TASKS, WorkIcon } from '../components/WorkIcon';
import { MaintenanceControl } from './Industry';
import type { FarmEquipmentList } from '../lib/api';
import { OliveTree, ageStage } from '../art/OliveTree';

type OrchardState = NonNullable<NonNullable<PlotDto['orchard']>['state']>;
const CAL_ABBR: Record<string, string> = { super_mammouth: 'SM', mammouth: 'MM', super_colossal: 'SC', colossal: 'CO', giants: 'GI', extra_jumbo: 'EJ', jumbo: 'JU', extra_large: 'XL', large: 'L', medium: 'M', small: 'S' };
const pct = (v: number, d = 0) => `${(v * 100).toLocaleString('it-IT', { maximumFractionDigits: d })}%`;

/**
 * Cartella degli uliveti (v3.5.1 §3, §5.3): panoramica per appezzamento con indicatori reali, previsione
 * con intervallo, doppia qualità per metodo di raccolta, distribuzione dei calibri e valore indicativo ai
 * prezzi correnti. L'elenco degli appezzamenti sta nel menu laterale; le lavorazioni si avviano a mano.
 */
export function Agriculture({ catalog, revision, timezone, onChanged }: { catalog: FarmCatalog | null; revision: number; timezone: string; onChanged: () => void }) {
  const [plots, setPlots] = useState<PlotDto[] | null>(null);
  const [events, setEvents] = useState<Array<{ region: string; type: string; severity: string }>>([]);
  const [quotes, setQuotes] = useState<QuoteDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [navSlot, setNavSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setNavSlot(document.getElementById('nav-extra')); }, []);
  useEffect(() => {
    Promise.all([farmApi.plots(), farmApi.prices()]).then(([r, p]) => { setPlots(r.plots); setEvents(r.regionalEvents); setQuotes(p.quotes); setError(null); })
      .catch(() => setError('Impossibile caricare gli appezzamenti.'));
  }, [revision]);

  if (error) return <div className="page"><div className="error-box" role="alert">{error}</div></div>;
  if (!plots || !catalog) return <div className="page"><p className="muted">Caricamento appezzamenti…</p></div>;
  const riskName = (code: string) => catalog.risks.find((r) => r.code === code)?.name ?? code;
  const plot = plots.find((p) => p.id === selected) ?? plots[0];

  const list = (
    <>
      <h3>I tuoi appezzamenti ({plots.length})</h3>
      {plots.map((p) => (
        <button key={p.id} aria-current={p.id === plot?.id ? 'page' : undefined} onClick={() => setSelected(p.id)}>
          <span>{p.name}</span>
          <small>{p.orchard ? `${p.orchard.cultivarName.split(' ')[0]} · ${Number(p.areaHa).toLocaleString('it-IT')} ha` : `Terreno nudo · ${Number(p.areaHa).toLocaleString('it-IT')} ha`}</small>
        </button>
      ))}
    </>
  );

  return (
    <div className="page dossier-page">
      {navSlot ? createPortal(list, navSlot) : null}
      {!navSlot && plots.length > 1 && (
        <div className="chip-row" role="tablist" aria-label="Appezzamenti">
          {plots.map((p) => <button key={p.id} role="tab" aria-selected={p.id === plot?.id} onClick={() => setSelected(p.id)}>{p.name}</button>)}
        </div>
      )}
      {events.length > 0 && (
        <div className="notice">Eventi climatici dell’annata: {events.map((e) => `${riskName(e.type)} (${e.region}, ${Math.round(Number(e.severity) * 100)}%)`).join('; ')}.</div>
      )}
      {!plot && <div className="panel"><b>Nessun appezzamento</b><p className="muted small">Acquista un terreno vuoto o un uliveto radicato da «Terreni e impianti».</p></div>}
      {plot && <PlotDossier key={plot.id} plot={plot} catalog={catalog} quotes={quotes} timezone={timezone} onChanged={onChanged} />}
      <EquipmentPanel regions={[...new Set(plots.map((p) => p.regionCode))]} revision={revision} timezone={timezone} onChanged={onChanged} />
    </div>
  );
}

function healthLabel(h: number) { return h >= 80 ? ['Buono stato', 'ok'] : h >= 60 ? ['Da seguire', 'warn'] : ['Critico', 'bad']; }

function PlotDossier({ plot, catalog, quotes, timezone, onChanged }: { plot: PlotDto; catalog: FarmCatalog; quotes: QuoteDto[]; timezone: string; onChanged: () => void }) {
  const o = plot.orchard;
  const s = o?.state;
  const used = Number(plot.buffer.usedKg);
  const cap = Number(plot.buffer.capacityKg);
  const ha = Number(plot.areaHa);
  return (
    <>
      <header className="dossier-hero">
        <div className="hero-text">
          <span className="eyebrow">Cartella agronomica</span>
          <h1>{plot.name}</h1>
          <p>
            {o ? <>{o.cultivarName} · {o.systemName.toLowerCase()} · {ha.toLocaleString('it-IT')} ha · {o.treeCount.toLocaleString('it-IT')} piante · {o.age.toLocaleString('it-IT')} anni{o.origin === 'nursery' ? ' (da vivaio)' : ''}</>
              : <>Terreno nudo · {ha.toLocaleString('it-IT')} ha</>}
          </p>
          <p className="hero-sub">Fertilità {LAND_LABELS.fertility![plot.fertility]?.toLowerCase()}, acqua {LAND_LABELS.water![plot.waterAccess]?.toLowerCase()}, pendenza {LAND_LABELS.slope![plot.slope]?.toLowerCase()}, {plot.irrigationInstalled ? 'irrigato' : 'senza impianto irriguo'}</p>
        </div>
        <div className="hero-bins" title="Cassoni a bordo campo">
          <span>Cassoni a bordo campo</span>
          <b className="num">{formatKg(used)} / {formatKg(cap)}</b>
          <div className="meter-bar"><span style={{ width: `${Math.min(100, (used / Math.max(cap, 1)) * 100)}%` }} data-low={used >= cap || undefined} /></div>
          <small className="num">{Math.ceil(used / 240)} cassoni da 240 kg pieni o parziali</small>
        </div>
      </header>

      <RenewalPanel key={`${plot.id}-${o ? 'o' : 'b'}`} plot={plot} catalog={catalog} hasOrchard={!!o} onChanged={onChanged} />
      {!plot.irrigationInstalled && plot.waterAccess !== 'none' && <IrrigationInstall plot={plot} onChanged={onChanged} />}

      {o && s && <KpiRow s={s} />}
      {o && !s && <p className="muted small">Stato colturale in preparazione.</p>}

      {o && (
        <div className="dossier-grid">
          <div className="dossier-main">
            {s && (
              <section className="panel" aria-labelledby={`ind-${plot.id}`}>
                <h2 id={`ind-${plot.id}`}>Indicatori principali</h2>
                <div className="ind-list">
                  <Indicator icon="drop" label="Stato idrico (copertura del fabbisogno)" value={Math.min(100, s.water.ratio * 100)} warn={80} />
                  <Indicator icon="leaf" label="Nutrizione" value={s.nutrition} warn={40} />
                  <Indicator icon="shield" label="Stato fitosanitario" value={s.health} warn={60} />
                  <Indicator icon="bolt" label="Riserve energetiche (alternanza)" value={s.energyReserves} warn={40} />
                  <Indicator icon="balance" label="Equilibrio vegetativo" value={s.vegetativeBalance} warn={40} />
                  <Indicator icon="sun" label="Maturazione" value={s.maturity} />
                </div>
                <details className="factors">
                  <summary>Fattori della resa (moltiplicativi)</summary>
                  <dl className="kv">
                    {Object.entries({ water: 'Acqua', management: 'Gestione (acqua, nutrizione, equilibrio, suolo)', alternance: 'Alternanza', climate: 'Clima e fioritura', pruning: 'Potatura', transplant: 'Trapianto' })
                      .map(([k, l]) => <Fragment key={k}><dt>{l}</dt><dd className="num">× {(s.factors[k as keyof typeof s.factors] ?? 1).toLocaleString('it-IT', { maximumFractionDigits: 3 })}</dd></Fragment>)}
                    <dt>Salute</dt><dd className="num">× {(s.health / 100).toLocaleString('it-IT', { maximumFractionDigits: 3 })}</dd>
                  </dl>
                </details>
              </section>
            )}
            {s && <HarvestOutlook plot={plot} s={s} quotes={quotes} />}
            {s && <WaterPanel water={s.water} areaHa={ha} irrigation={plot.irrigationInstalled} waterAccess={plot.waterAccess} />}
          </div>
          <aside className="dossier-side">
            <section className="panel tree-card" aria-label="Modello dell’ulivo">
              <OliveTree age={o.age} health={s?.health ?? 90} fruit={s && s.cropAvailable ? Math.min(1, s.remainingKg / Math.max(1, s.potentialKg)) : 0} seed={plot.id} size={250}
                title={`Ulivo rappresentativo: ${o.cultivarName}, ${o.age} anni`} />
              <div className="stages" aria-label="Stadi di crescita">
                {[2, 8, 25, 85].map((a, i) => (
                  <div key={a} className={ageStage(o.age) === i ? 'on' : ''}>
                    <OliveTree age={a} seed={`stage-${i}`} size={56} base title={`${['1–3', '5–10', '15–40', '80+'][i]} anni`} />
                    <span>{['1–3', '5–10', '15–40', '80+'][i]} anni</span>
                  </div>
                ))}
              </div>
            </section>
            {s && <Advice plot={plot} s={s} catalog={catalog} timezone={timezone} />}
            <TaskLauncher plot={plot} catalog={catalog} onChanged={onChanged} />
          </aside>
        </div>
      )}
    </>
  );
}

function KpiRow({ s }: { s: OrchardState }) {
  const [hl, tone] = healthLabel(s.health);
  const manual = s.outlook.methods.find((m) => m.code === 'manual');
  return (
    <div className="kpis">
      <div className="kpi">
        <Glyph name="leaf" />
        <div><span>Salute generale</span><b className="num">{Math.round(s.health)}<small>/100</small></b><em className={`pill ${tone}`}>{hl}</em></div>
      </div>
      <div className="kpi">
        <Glyph name="crate" />
        {s.expectedKg > 0 || s.harvestedKg > 0 ? (
          <div><span>Produzione prevista</span><b className="num">{(s.expectedKg / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} t</b>
            <small className="num">{(s.forecastLowKg / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })}–{(s.forecastHighKg / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} t{s.monitored ? ', da sopralluogo' : ''}</small></div>
        ) : (
          <div><span>Potenziale dell’annata</span><b className="num">{(s.potentialKg / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} t</b>
            <small>il carico di frutti si forma con la fioritura</small></div>
        )}
      </div>
      <div className="kpi">
        <Glyph name="medal" />
        <div><span>Qualità prevista (raccolta manuale)</span>
          <b className="num">{manual ? Math.round(manual.tableQuality) : '—'}<small> mensa</small> · {manual ? Math.round(manual.oilQuality) : '—'}<small> olio</small></b>
          <small>{s.outlook.tableSuitable ? `idoneo mensa ${pct(s.outlook.tableEligibleShare)} della massa` : 'cultivar non idonea alla mensa'}</small></div>
      </div>
      <div className="kpi">
        <Glyph name="bars" />
        <div><span>Riserve energetiche</span><b className="num">{Math.round(s.energyReserves)}<small>/100</small></b>
          <small>{s.energyReserves >= 60 ? 'annata di carica probabile' : s.energyReserves >= 40 ? 'riserve nella media' : 'rischio di scarica'}</small></div>
      </div>
    </div>
  );
}

function HarvestOutlook({ plot, s, quotes }: { plot: PlotDto; s: OrchardState; quotes: QuoteDto[] }) {
  const ol = s.outlook;
  const codes = Object.keys(CAL_ABBR);
  const max = Math.max(0.01, ...codes.map((c) => ol.calibreShares[c] ?? 0));
  const tableP = Number(quotes.find((q) => q.categoryCode === 'table')?.price ?? NaN);
  const oilP = Number(quotes.find((q) => q.categoryCode === 'oil')?.price ?? NaN);
  const kg = s.cropAvailable ? s.remainingKg : 0;
  const trees = plot.orchard!.treeCount;
  const manual = ol.methods.find((m) => m.code === 'manual');
  const tableValue = ol.tableSuitable && manual?.tableOk ? kg * (ol.tableEligibleShare * tableP + (1 - ol.tableEligibleShare) * oilP) : NaN;
  const oilValue = kg * oilP;
  return (
    <div className="grid-2 tight">
      <section className="panel" aria-labelledby={`cal-${plot.id}`}>
        <h2 id={`cal-${plot.id}`}>Previsione pezzature <small className="muted">(per massa)</small></h2>
        <svg className="cal-chart" viewBox="0 0 440 170" role="img" aria-label="Distribuzione dei calibri per massa">
          {codes.map((c, i) => {
            const v = ol.calibreShares[c] ?? 0; const h = (v / max) * 110; const x = 10 + i * 39;
            const eligible = c !== 'medium' && c !== 'small';
            return (
              <g key={c}>
                <title>{`${CATEGORY_SHORT[c] ?? c}: ${pct(v, 1)}`}</title>
                <rect x={x} y={130 - h} width="30" height={Math.max(h, 0.5)} rx="3" fill={eligible ? (v === max ? '#4f6b3a' : '#8fa36a') : '#c5a361'} />
                {v >= 0.005 && <text x={x + 15} y={124 - h} textAnchor="middle" fontSize="10.5" fill="#232a26">{Math.round(v * 100)}%</text>}
                <text x={x + 15} y={147} textAnchor="middle" fontSize="11" fill="#55604f">{CAL_ABBR[c]}</text>
              </g>
            );
          })}
          <line x1="8" x2="432" y1="130.5" y2="130.5" stroke="#ded7c5" />
          <rect x="10" y="156" width="10" height="10" rx="2" fill="#8fa36a" /><text x="24" y="165" fontSize="10.5" fill="#55604f">mensa (Super Mammouth–Large)</text>
          <rect x="220" y="156" width="10" height="10" rx="2" fill="#c5a361" /><text x="234" y="165" fontSize="10.5" fill="#55604f">sottocrivello → olio</text>
        </svg>
        <p className="hint">Stima dal peso mediano attuale; il calibro reale si conosce solo con la crivellatura in stabilimento.</p>
      </section>
      <section className="panel" aria-labelledby={`det-${plot.id}`}>
        <h2 id={`det-${plot.id}`}>Dettaglio del raccolto</h2>
        <dl className="kv icon-kv">
          <dt>Peso mediano del frutto</dt><dd className="num">{ol.medianFruitWeightG.toLocaleString('it-IT', { maximumFractionDigits: 1 })} g ({ol.fruitsPerKg.toLocaleString('it-IT')} frutti/kg)</dd>
          <dt>Produzione per pianta</dt><dd className="num">{(s.expectedKg / Math.max(1, trees)).toLocaleString('it-IT', { maximumFractionDigits: 1 })} kg</dd>
          <dt>Produzione per ettaro</dt><dd className="num">{formatKg(s.expectedKg / Math.max(0.01, Number(plot.areaHa)))}</dd>
          <dt>Resa in olio attesa</dt><dd className="num">{pct(ol.expectedOilYield, 1)}</dd>
          <dt>Ancora da raccogliere</dt><dd className="num">{formatKg(kg)}</dd>
          <dt>Valore indicativo come mensa</dt><dd className="num">{Number.isFinite(tableValue) ? formatEuro(tableValue.toFixed(2)) : '—'}</dd>
          <dt>Valore indicativo come olio</dt><dd className="num">{Number.isFinite(oilValue) ? formatEuro(oilValue.toFixed(2)) : '—'}</dd>
        </dl>
        <p className="hint">Ai prezzi correnti (mensa € {Number.isFinite(tableP) ? tableP.toFixed(2).replace('.', ',') : '—'}, olio € {Number.isFinite(oilP) ? oilP.toFixed(2).replace('.', ',') : '—'}/kg): non è un ricavo garantito. Per la mensa il sottocrivello vale come olio.</p>
      </section>
      <section className="panel span-2" aria-labelledby={`met-${plot.id}`}>
        <h2 id={`met-${plot.id}`}>Doppia qualità per metodo di raccolta</h2>
        <div className="table-wrap flat">
          <table>
            <thead><tr><th scope="col">Metodo</th><th scope="col" className="r">Q mensa</th><th scope="col" className="r">Q olio</th><th scope="col">Esito per la mensa</th></tr></thead>
            <tbody>
              {ol.methods.map((m) => (
                <tr key={m.code}>
                  <td>{m.name}</td>
                  <td className="r"><QualityBar v={m.tableQuality} min={50} /></td>
                  <td className="r"><QualityBar v={m.oilQuality} min={40} /></td>
                  <td>{!ol.tableSuitable ? <span className="muted">cultivar da olio</span> : m.tableOk ? <span className="status ok">idonea</span> : <span className="status bad">solo olio</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">Il metodo toglie punti solo alla qualità da mensa; la qualità olearia dipende da salute, acqua, nutrizione e freschezza. Disponibilità di mezzi, pendenza e sesto decidono quali metodi puoi usare.{!ol.tableWindowOpen ? ' La finestra della mensa è chiusa per quest’annata.' : ''}</p>
      </section>
    </div>
  );
}

function QualityBar({ v, min }: { v: number; min: number }) {
  return (
    <span className="qbar" title={`Soglia ${min}`}>
      <span className="qbar-track"><span style={{ width: `${Math.max(0, Math.min(100, v))}%` }} data-low={v < min || undefined} /><i style={{ left: `${min}%` }} /></span>
      <b className="num">{Math.round(v)}</b>
    </span>
  );
}

function Advice({ plot, s, catalog, timezone }: { plot: PlotDto; s: OrchardState; catalog: FarmCatalog; timezone: string }) {
  const o = plot.orchard!;
  const items: Array<{ tone: 'warn' | 'bad' | 'ok'; title: string; text: string }> = [];
  if (!s.water.windowClosed && s.water.irrigationNeededM3PerHa > 0) items.push({ tone: s.water.ratio < 0.7 ? 'bad' : 'warn', title: 'Riserve idriche sotto il fabbisogno',
    text: `Copertura ${pct(Math.min(1, s.water.ratio))}: mancano circa ${s.water.irrigationNeededM3PerHa.toLocaleString('it-IT')} m³/ha prima della fine della formazione della resa.` });
  if (s.nutrition < 40) items.push({ tone: 'warn', title: 'Nutrizione bassa', text: 'Valuta una concimazione: l’effetto segue la curva di saturazione dell’annata.' });
  if (s.vegetativeBalance < 40) items.push({ tone: 'warn', title: 'Equilibrio vegetativo basso', text: 'Trinciatura e potatura aiutano l’equilibrio fra chioma e produzione.' });
  for (const d of o.diseases.filter((x) => x.state !== 'contained' && x.state !== 'ended')) items.push({ tone: 'bad', title: `${d.name} in corso`, text: `Rilevata ${formatDateTime(d.detectedAt, timezone)}. Un trattamento sull’intera superficie contiene il focolaio.` });
  const used = Number(plot.buffer.usedKg); const cap = Number(plot.buffer.capacityKg);
  if (cap > 0 && used / cap >= 0.8) items.push({ tone: used >= cap ? 'bad' : 'warn', title: 'Cassoni quasi pieni', text: 'Vendi o trasporta le olive allo stabilimento: a cassoni pieni la raccolta si ferma.' });
  if (o.pruning.eligible) items.push({ tone: 'ok', title: 'Potatura possibile', text: 'Finestra del lunedì (riposo vegetativo); poi due annate di attesa.' });
  for (const p of s.prevention) items.push({ tone: 'ok', title: `Protezione: ${catalog.risks.find((r) => r.code === p.code)?.name ?? p.code}`, text: `Efficacia ${Math.round(p.efficacy * 100)}% fino a ${formatDateTime(p.until, timezone)}.` });
  return (
    <section className="panel advice" aria-labelledby={`adv-${plot.id}`}>
      <h2 id={`adv-${plot.id}`}>Avvisi e consigli</h2>
      {items.length === 0 ? <p className="small muted">Nessun avviso: lo stato dell’uliveto è in ordine.</p> : (
        <ul>{items.map((i, k) => <li key={k} data-tone={i.tone}><b>{i.title}</b><span>{i.text}</span></li>)}</ul>
      )}
    </section>
  );
}

const GLYPHS: Record<string, string> = {
  leaf: 'M5 19c0-8 6-14 14-14 0 8-6 14-14 14z M5 19l9-9',
  drop: 'M12 3c3 4.5 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 3-6.5 6-11z',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z',
  bolt: 'M13 2L5 14h6l-1 8 8-12h-6z',
  balance: 'M12 3v18 M5 7h14 M5 7l-3 7a3 3 0 0 0 6 0z M19 7l-3 7a3 3 0 0 0 6 0z',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z M12 1v3 M12 20v3 M1 12h3 M20 12h3',
  crate: 'M3 8h18v12H3z M3 8l3-4h12l3 4 M7 12v5 M11 12v5 M15 12v5',
  medal: 'M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M8.5 12L7 21l5-3 5 3-1.5-9',
  bars: 'M4 20V12 M10 20V6 M16 20v-9 M22 20H2',
};
function Glyph({ name }: { name: string }) {
  return <svg className="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={GLYPHS[name]} /></svg>;
}
function Indicator({ icon, label, value, warn }: { icon: string; label: string; value: number; warn?: number }) {
  const low = warn !== undefined && value < warn;
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="ind">
      <Glyph name={icon} />
      <span className="ind-label">{label}</span>
      <span className="ind-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)}>
        <span style={{ width: `${v}%` }} data-tone={low ? 'low' : v < 70 ? 'mid' : undefined} />
      </span>
      <b className="num">{Math.round(v)}<small>/100</small>{low ? <span className="sr-only">, basso</span> : null}</b>
    </div>
  );
}

/**
 * v3.5.5 §3: rinnovo dell'impianto sugli ettari posseduti (età 1, stessa cultivar e tecnologia, nessun nuovo terreno né
 * contatore) e completamento di un terreno nudo legacy con una combinazione ammessa. Il vivaio non esiste più.
 */
function RenewalPanel({ plot, catalog, hasOrchard, onChanged }: { plot: PlotDto; catalog: FarmCatalog; hasOrchard: boolean; onChanged: () => void }) {
  const [cultivar, setCultivar] = useState(catalog.cultivars[0]?.code ?? 'nocellara');
  const [system, setSystem] = useState('traditional');
  const [open, setOpen] = useState(!hasOrchard);
  const [quote, setQuote] = useState<RenewalDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = hasOrchard ? {} : { cultivarCode: cultivar, technology: system };
  const key = useMemo(() => newIdempotencyKey(), [cultivar, system, open]);
  const allowed = catalog.cultivars.find((c) => c.code === cultivar)?.allowedSystems ?? ['traditional'];
  useEffect(() => { if (!allowed.includes(system)) setSystem(allowed[0] ?? 'traditional'); }, [allowed, system]);
  useEffect(() => {
    if (!open) return;
    setError(null);
    farmApi.renewalPreview(plot.id, body).then(setQuote).catch((e) => { setQuote(null); setError(errorText(e)); });
  }, [plot.id, cultivar, system, open]);
  if (!open) return <div className="inline-action"><button className="btn btn-quiet btn-small" onClick={() => setOpen(true)}>Rinnova l’impianto…</button></div>;
  return (
    <section className="nursery" aria-label={hasOrchard ? 'Rinnovo dell’impianto' : 'Completamento del terreno nudo'}>
      <h3>{hasOrchard ? 'Rinnovo dell’impianto' : 'Terreno nudo: completa l’impianto'}</h3>
      <p className="hint">{hasOrchard
        ? 'Sostituisce le piante sugli stessi ettari: stessa cultivar e tecnologia, età 1, irrigazione esistente conservata. Le piante vecchie escono dal bilancio. Nessun nuovo terreno e nessun aumento del prezzo delle categorie.'
        : 'Il vivaio non è più in vendita (v3.5.5): il terreno nudo che possiedi si completa con il servizio d’impianto, a prezzo per ettaro.'}</p>
      {!hasOrchard && (
        <div className="controls">
          <div className="field"><label htmlFor={`cv-${plot.id}`}>Cultivar</label>
            <select id={`cv-${plot.id}`} value={cultivar} onChange={(e) => setCultivar(e.target.value)}>{catalog.cultivars.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></div>
          <div className="field"><label htmlFor={`sy-${plot.id}`}>Tecnologia</label>
            <select id={`sy-${plot.id}`} value={system} onChange={(e) => setSystem(e.target.value)}>{catalog.plantingSystems.filter((s) => allowed.includes(s.code)).map((s) => <option key={s.code} value={s.code}>{s.name} ({s.treesPerHa}/ha)</option>)}</select></div>
        </div>
      )}
      {quote && (
        <dl className="kv">
          <dt>Prezzo per ettaro</dt><dd className="num">{formatEuro(quote.perHa, { cents: true })}</dd>
          <dt>Durata</dt><dd className="num">{quote.hours} h, uliveto non lavorabile</dd>
          <dt className="total">Totale</dt><dd className="num total">{formatEuro(quote.cost, { cents: true })}</dd>
        </dl>
      )}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="inline-action">
        {hasOrchard && <button className="btn btn-quiet btn-small" onClick={() => setOpen(false)}>Chiudi</button>}
        <button className="btn" disabled={busy || !quote} onClick={async () => {
          setBusy(true); setError(null);
          try { await farmApi.renew(plot.id, body, key); onChanged(); }
          catch (e) { setError(errorText(e)); } finally { setBusy(false); }
        }}>{busy ? 'Avvio…' : `${hasOrchard ? 'Rinnova' : 'Completa'} per ${quote ? formatEuro(quote.cost) : '…'}`}</button>
      </div>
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
    ...(type === 'irrigation' && m3PerHa !== null ? { m3PerHa } : {}), ...(type === 'harvest' ? { method, destination, ...((method === 'manual' || (method === 'assisted' && !ownMode)) && crew !== null ? { crewSize: crew } : {}) } : {}),
  }), [o.id, type, quantity, pruningType, treatmentCode, productCode, dose, mode, m3PerHa, method, destination, crew, ownMode]);
  const dosing = quote?.params.dosing;
  const dosed = type === 'fertilization' || type === 'treatment';
  const key = useMemo(() => newIdempotencyKey(), [req]);

  useEffect(() => {
    const t = setTimeout(() => farmApi.quoteTask(req).then((q) => { setQuote(q); setError(null); }).catch((e) => { setQuote(null); setError(errorText(e)); }), 200);
    return () => clearTimeout(t);
  }, [req]);

  // v3.5.3 §8: mensa solo da impianto tradizionale (intensivo e superintensivo esclusivamente olio).
  const tableOk = catalog.cultivars.find((c) => c.code === o.cultivarCode)?.tableSuitable && o.systemCode === 'traditional';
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
            <button key={k} type="button" role="radio" aria-checked={type === k} data-tutorial={`farm-task:${k}`} className={`task-card${type === k ? ' on' : ''}`}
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
            <select id={`me-${o.id}`} value={method} onChange={(e) => { setMethod(e.target.value); setCrew(null); }}>{catalog.harvestMethods.map((m) => <option key={m.code} value={m.code}>{m.name}, {m.capacityKgH.toLocaleString('it-IT')} kg/h, € {m.costPerKg.replace('.', ',')}/kg</option>)}</select></div>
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
          {method === 'assisted' && !ownMode && quote?.params.crew && (() => {
            const c = quote.params.crew;
            const n = crew ?? c.size;
            return (
              <div className="field"><label htmlFor={`ab-${o.id}`}>Squadra: <span className="num">{n} {n === 1 ? 'abbacchiatore' : 'abbacchiatori'}, {c.capacityKgH.toLocaleString('it-IT')} kg/h, + {formatEuro(c.adminCost, { cents: true })} di noleggio e trasporto</span></label>
                <input id={`ab-${o.id}`} type="range" min={c.min} max={c.max} step={1} value={Math.min(n, c.max)} onChange={(e) => setCrew(Number(e.target.value))} />
                <span className="hint">Ogni abbacchiatore raccoglie 1.050 kg/h: più abbacchiatori, meno tempo e un po’ più di spesa. Massimo {c.max} su questo uliveto.</span>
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
