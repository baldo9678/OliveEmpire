import type { CompanyDto, WorldStateDto } from '@olive/shared';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Dialog, errorText, Meter } from '../components/Ui';
import { WorkIcon } from '../components/WorkIcon';
import { PlantView } from '../components/PlantView';
import { YardScene } from '../art/YardScene';
import { SPRITES } from '../art/assets';
import {
  commerceApi, farmApi, industryApi, millingQueueApi, newIdempotencyKey, type MillingQueueItem, type FacilityDto, type FacilityQuote, type IndustryCatalog, type MaintenanceOptions, type LocationDto, type LotDto,
  type ProcessCode, type ProcessQuote, type SupplierQuote, type SupplierTier, type ProcessRequest, type ProductionOrderDto, type ProductionOrderQuote,
} from '../lib/api';
import { CATEGORY_SHORT, formatCountdown, formatDateTime, formatEuro, formatQty } from '../lib/format';

/** Regole §9 replicate solo per mostrare l'ingombro prima della conferma: il server ricalcola e decide. */
const FOOTPRINT = 1.35;
const TECH_M2 = 20;
const variantOf = (cat: IndustryCatalog, code: string, size: string) => cat.machines.find((m) => m.code === code)?.variants.find((v) => v.size === size);
const areaOf = (cat: IndustryCatalog, refs: Array<{ code: string; size: string }>, storageM2: number) =>
  Math.ceil(refs.reduce((s, r) => s + (variantOf(cat, r.code, r.size)?.footprintM2 ?? 0), 0) * FOOTPRINT + TECH_M2 + storageM2);

export const PROCESS_LABELS: Record<ProcessCode, string> = {
  calibration: 'Crivellatura', milling: 'Molitura', table_load: 'Carico nei contenitori', debittering: 'Deamarizzazione (storica)', fermentation: 'Salamoia e maturazione (storica)',
  treatment_do: 'Dolcificata: trattamento e maturazione', treatment_sv: 'Sivigliana: trattamento e maturazione',
  container_cleaning: 'Pulizia contenitori', crushing: 'Schiacciatura',
  pitting: 'Denocciolatura', pate: 'Patè', seasoning: 'Condimento', bottling: 'Imbottigliamento', jarring: 'Invasettamento', transfer: 'Trasporto',
  traying: 'Vaschette', bucketing: 'Secchielli', olive_drumming: 'Fusti di olive', oil_drumming: 'Fusti e taniche d’olio', ibc_filling: 'IBC d’olio',
};
/** Processi di confezionamento: formato, packaging e (per bottiglie, vasetti e vaschette) cartoni. */
export const PACKING: ProcessCode[] = ['bottling', 'jarring', 'traying', 'bucketing', 'olive_drumming', 'oil_drumming', 'ibc_filling'];
const OLIVE_PACKABLE = ['olive_dolcificata', 'olive_sivigliana', 'olive_schiacciate', 'olive_pitted', 'olive_condite'];

const TABLE_CAL = (l: LotDto) => !!l.categoryCode && l.categoryCode !== 'oil';
/** v3.1: fasi nei fusti e nei silos in vetroresina (lavorano i contenitori, non i lotti sfusi). */
export const CONTAINER_PHASES: ProcessCode[] = ['table_load', 'treatment_do', 'treatment_sv', 'debittering', 'fermentation', 'container_cleaning'];
const PHASE_STATE: Record<string, string> = { table_load: 'EMPTY_CLEAN', treatment_do: 'RAW_STORED', treatment_sv: 'RAW_STORED', debittering: 'RAW_STORED', fermentation: 'DEBITTERED', container_cleaning: 'EMPTY_DIRTY' };
/** Magazzino o contenitore di uno stabilimento: da qui si preleva a fine ciclo. */
const IN_PLANT = (l: LotDto) => l.locationType === 'facility_warehouse' || l.locationType === 'container';
const JARRABLE = ['olive_dolcificata', 'olive_sivigliana', 'olive_schiacciate', 'olive_pitted', 'olive_condite', 'pate_base'];
/** Processi con olio EVO come ingrediente (v2.9 §3). */
const WITH_OIL: ProcessCode[] = ['pate', 'seasoning'];
const PACK_LABEL: Record<string, string> = { bottling: 'bottiglie', jarring: 'vasetti', traying: 'vaschette', bucketing: 'secchielli', olive_drumming: 'fusti',
  oil_drumming: 'fusti o taniche', ibc_filling: 'IBC' };
/** Macchine senza processo proprio: a quale linea servono (§10). */
/** Installazione (catalogo v3.0 §5): costo % e ore secondo classe e taglia, come il server. */
function installationOf(cat: IndustryCatalog, code: string, kind: string, size: string, price: string) {
  const cls = cat.installation.machineClass[code] ?? (kind === 'storage' || kind === 'batch' ? 'tank' : 'simple');
  const c = cat.installation.classes[cls]!;
  const share = cat.installation.sizeShare[size] ?? 1 / 3;
  return { name: c.name, cost: (Number(price) * Number(c.pct)).toFixed(2), hours: c.hours[0]! + (c.hours[1]! - c.hours[0]!) * share };
}
const fmtHours = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : `${h.toLocaleString('it-IT', { maximumFractionDigits: 1 })} h`);
const MACHINE_STATE: Record<string, string> = { installing: 'In installazione', maintenance: 'In manutenzione', broken: 'Guasta, in riparazione' };

/** Manutenzione di una macchina ferma: opzioni dal server con costo, ore e stato risultante. */
export function MaintenanceControl({ assetId, disabled, onDone, onError }: { assetId: string; disabled: boolean; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [opts, setOpts] = useState<MaintenanceOptions | null>(null);
  const [code, setCode] = useState('ordinary');
  const [busy, setBusy] = useState(false);
  if (!opts) {
    return <button className="btn btn-quiet btn-small" disabled={disabled} onClick={() => industryApi.maintenanceOptions(assetId).then(setOpts).catch((e) => onError(errorText(e)))}>Manutenzione</button>;
  }
  const o = opts.options.find((x) => x.code === code) ?? opts.options[0]!;
  return (
    <span className="inline-action">
      <label htmlFor={`mt-${assetId}`} className="sr-only">Tipo di manutenzione</label>
      <select id={`mt-${assetId}`} value={o.code} onChange={(e) => setCode(e.target.value)}>
        {opts.options.map((x) => <option key={x.code} value={x.code} disabled={x.gain <= 0}>{x.name}: {formatEuro(x.cost)}, {fmtHours(x.hours)}, stato {Math.round(x.conditionAfter)}%</option>)}
      </select>
      <button className="btn btn-small" disabled={busy || o.gain <= 0} onClick={async () => {
        setBusy(true);
        try { const r = await industryApi.maintain(assetId, o.code, newIdempotencyKey()); setOpts(null); onDone(`${o.name} avviata: ${formatEuro(r.cost, { cents: true })}, stato ${Math.round(r.conditionAfter)}%.`); }
        catch (e) { onError(errorText(e)); } finally { setBusy(false); }
      }}>Esegui</button>
      {opts.structuralLimit < 100 && <span className="small muted">Limite per l’età ({opts.ageSeasons} annate): {opts.structuralLimit}%</span>}
    </span>
  );
}

const SUPPORT_OF: Record<string, string> = {
  capper_labeler: 'lavora con l’imbottigliatrice', mixer: 'lavora con il trituratore (patè)', jar_capper: 'lavora con la dosatrice vasetti',
  pasteurizer: 'pastorizza i vasetti di patè', bucket_closer: 'chiude i secchielli della riempitrice',
  cartoner: 'mette in cartone bottiglie, vasetti e vaschette (senza, si incartona a mano: 60 cartoni/h)',
};

/** Quali lotti ogni processo accetta (stesse condizioni del server, per filtrare la scelta). */
export function eligibleFor(process: ProcessCode, l: LotDto): boolean {
  const free = Number(l.quantityKg) - Number(l.reservedKg) > 0;
  if (!free) return false;
  // Olive in conferimento: si possono solo crivellare (si pagano al produttore per calibro).
  if (l.attributes.consignment && process !== 'calibration') return false;
  switch (process) {
    case 'calibration': return l.productCode === 'olive_fresh' && l.categoryCode === null && !!l.attributes.calibreShares;
    case 'milling': return l.productCode === 'olive_fresh' && l.locationType === 'facility_warehouse';
    // v3.1: si caricano nei contenitori le fresche calibrate (o deamarizzate acquistate); le fasi lavorano i contenitori.
    case 'table_load': return ((l.productCode === 'olive_fresh' && TABLE_CAL(l)) || l.productCode === 'olive_debittered') && l.attributes.conforming !== false && l.locationType === 'facility_warehouse';
    case 'debittering': case 'fermentation': case 'container_cleaning': case 'treatment_do': case 'treatment_sv': return false;
    // Schiacciatura e denocciolatura solo a fine ciclo, sulle intere trattate (nel contenitore o in magazzino).
    // v3.5.1 §8.2: schiacciatura solo della dolcificata, denocciolatura solo della sivigliana.
    case 'crushing': return l.productCode === 'olive_dolcificata' && l.attributes.conforming !== false && IN_PLANT(l);
    case 'pitting': return l.productCode === 'olive_sivigliana' && l.attributes.conforming !== false && IN_PLANT(l);
    case 'pate': return l.productCode === 'olive_pitted' && IN_PLANT(l);
    case 'seasoning': return l.productCode === 'olive_pitted' && l.attributes.conforming !== false && IN_PLANT(l);
    case 'bottling': case 'oil_drumming': case 'ibc_filling': return l.productCode === 'oil_bulk' && ['evo', 'virgin'].includes(String(l.attributes.oilClass));
    case 'jarring': return JARRABLE.includes(l.productCode) && l.attributes.conforming !== false && IN_PLANT(l);
    case 'traying': case 'bucketing': case 'olive_drumming':
      return OLIVE_PACKABLE.includes(l.productCode) && l.attributes.conforming !== false && IN_PLANT(l);
    case 'transfer': return l.unit === 'kg' && l.locationType !== 'container';
  }
  return false;
}

/** Processo suggerito per un lotto (il giocatore può sempre cambiarlo). */
export function suggestedProcess(l: LotDto): ProcessCode {
  if (l.productCode === 'olive_fresh' && l.categoryCode === null) return 'calibration';
  if (l.productCode === 'olive_fresh' && l.locationType === 'field_buffer') return 'transfer';
  if (l.productCode === 'olive_fresh' && TABLE_CAL(l) && l.locationType === 'facility_warehouse') return 'table_load';
  if (l.productCode === 'olive_fresh') return 'milling';
  if (l.productCode === 'olive_debittered' && l.locationType === 'facility_warehouse') return 'table_load';
  if (l.productCode === 'olive_sivigliana' && l.locationType === 'container') return 'bucketing';
  if (l.productCode === 'olive_pitted') return 'pate';
  if (JARRABLE.includes(l.productCode)) return 'jarring';
  if (l.productCode === 'oil_bulk') return 'bottling';
  return 'transfer';
}

const lotLabel = (l: LotDto) =>
  `${l.productName}${l.attributes.bio === true ? ' BIO' : ''}${l.categoryCode ? `, ${CATEGORY_SHORT[l.categoryCode] ?? l.categoryCode}` : l.productCode === 'olive_fresh' ? ', da crivellare' : ''}` +
  ` — ${formatQty(Number(l.quantityKg) - Number(l.reservedKg), l.unit)} in ${l.facilityName ?? l.plotName ?? l.locationName}`;

export const OIL_CLASS: Record<string, string> = { evo: 'Extravergine', virgin: 'Vergine', lampante: 'Lampante' };

export function Industry({ company, world, revision, serverNow, timezone, onChanged }: {
  company: CompanyDto; world: WorldStateDto; revision: number; serverNow: number; timezone: string; onChanged: () => void;
}) {
  const [catalog, setCatalog] = useState<IndustryCatalog | null>(null);
  const [facilities, setFacilities] = useState<FacilityDto[] | null>(null);
  const [lots, setLots] = useState<LotDto[]>([]);
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [launch, setLaunch] = useState<LaunchInit | null>(null);
  useEffect(() => { industryApi.catalog().then(setCatalog).catch(() => setError('Impossibile caricare il catalogo industriale.')); }, []);
  useEffect(() => {
    Promise.all([industryApi.facilities(), farmApi.inventory(), industryApi.locations()]).then(([f, i, l]) => {
      setFacilities(f.facilities); setLots(i.lots); setLocations(l.locations);
    }).catch(() => setError('Impossibile caricare gli stabilimenti.'));
  }, [revision]);

  if (!catalog || !facilities) return <div className="page"><p className="muted">Caricamento stabilimenti…</p>{error && <div className="error-box" role="alert">{error}</div>}</div>;
  const done = (msg: string) => { setNotice(msg); setError(null); onChanged(); };
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Stabilimento</h1><p>Stabilimenti dimensionati in m², macchine reali e lavorazioni a tick di 20 minuti. Lotti, rese e costi seguono le olive dal campo alla bottiglia.</p></div>
        {facilities.some((f) => f.status === 'operational') && <button className="btn" onClick={() => setLaunch({})}>Avvia lavorazione</button>}
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <FlowBar facilities={facilities} lots={lots} onLaunch={(process) => setLaunch({ process })} />
      <OrdersPanel lots={lots} catalog={catalog} revision={revision} onDone={done} onError={setError} />
      <RecipeBook catalog={catalog} />
      <div className="industry">
        <div className="facility-list">
          {facilities.length === 0 && (
            <div className="panel"><b>Nessuno stabilimento</b>
              <p className="muted small">Senza stabilimento puoi già far crivellare le olive da un contoterzista e venderle per calibro. Per molire o trasformare in olive da mensa serve uno stabilimento alimentare con le macchine.</p></div>
          )}
          {facilities.map((f) => (
            <FacilityCard key={f.id} f={f} catalog={catalog} lots={lots} serverNow={serverNow} timezone={timezone}
              onLaunch={(process, more) => setLaunch({ facilityId: f.id, process, ...more })} onDone={done} onError={setError} />
          ))}
        </div>
        <div className="industry-side">
          <MillingQueuePanel facilities={facilities} lots={lots} revision={revision} onDone={done} onError={setError} />
          <LegacyConsignmentsPanel lots={lots} onDone={done} onError={setError} onCalibrate={() => setLaunch({ process: 'calibration' })} />
          <BuildPanel catalog={catalog} company={company} world={world} onDone={done} />
        </div>
      </div>
      {launch && (
        <ProcessDialog lots={lots} facilities={facilities} locations={locations} initial={launch}
          onClose={() => setLaunch(null)} onDone={(m) => { setLaunch(null); done(m); }} />
      )}
    </div>
  );
}

/**
 * Ricettario per prodotto finito (richiesta del proprietario): da cosa si parte, tutti i passaggi in
 * ordine, le macchine che servono, la resa complessiva e le confezioni possibili.
 */
const PRODUCT_RECIPES: Array<{ key: string; product: string; start: string; steps: ProcessCode[]; extra?: string; yieldText: string; packs: ProcessCode[]; note?: string }> = [
  { key: 'oil', product: 'Olio extravergine o vergine', start: 'Olive da olio (o da mensa) dei tuoi uliveti, del mercato agricolo o dei produttori', steps: ['transfer', 'milling'],
    yieldText: '131–240 l ogni 1.000 kg, secondo la cultivar; EVO da qualità 65', packs: ['bottling', 'oil_drumming', 'ibc_filling'], note: 'serve un silos inox vuoto per ogni lotto d’olio (filiera olearia invariata)' },
  { key: 'dolcificata', product: 'Olive dolcificate intere (DO)', start: 'Calibri consigliati: Super Mammouth, Mammouth, Super Colossal, Colossal, Giants (altri calibri ammessi con resa 0,846)', steps: ['calibration', 'table_load', 'treatment_do'],
    yieldText: '900 kg ogni 1.000 kg di fresche (resa 0,90)', packs: ['bucketing', 'olive_drumming', 'jarring', 'traying'],
    note: 'un solo avvio di trattamento e maturazione nei fusti rossi da 220 L; durata provvisoria da confermare' },
  { key: 'schiacciate', product: 'Olive dolcificate schiacciate', start: 'Base dolcificata matura', steps: ['calibration', 'table_load', 'treatment_do', 'crushing'],
    yieldText: '882 kg ogni 1.000 kg di fresche (900 × 98%)', packs: ['bucketing', 'olive_drumming', 'jarring', 'traying'], note: 'la schiacciatura è solo per la dolcificata' },
  { key: 'sivigliana', product: 'Olive intere alla sivigliana (SV)', start: 'Calibri consigliati: Extra Jumbo, Jumbo, Extra Large, Large (altri calibri ammessi con resa 0,799)', steps: ['calibration', 'table_load', 'treatment_sv'],
    yieldText: '850 kg ogni 1.000 kg di fresche (resa 0,85)', packs: ['bucketing', 'olive_drumming', 'jarring', 'traying'],
    note: 'un solo avvio nei silos in vetroresina; la sivigliana matura si può trasferire in fusti per la vendita' },
  { key: 'denocciolate', product: 'Sivigliana denocciolata', start: 'Base sivigliana matura', steps: ['calibration', 'table_load', 'treatment_sv', 'pitting'],
    yieldText: 'circa 697 kg ogni 1.000 kg di fresche (850 × 82%, selezione inclusa)', packs: ['bucketing', 'olive_drumming', 'jarring', 'traying'] },
  { key: 'condite', product: 'Sivigliana denocciolata condita', start: 'Sivigliana denocciolata', steps: ['seasoning'], extra: '+ 20 l di olio EVO ogni 1.000 kg',
    yieldText: 'stessa massa sgocciolata in ingresso', packs: ['bucketing', 'olive_drumming', 'jarring', 'traying'] },
  { key: 'pate', product: 'Patè di sivigliana', start: 'Sivigliana denocciolata', steps: ['calibration', 'table_load', 'treatment_sv', 'pitting', 'pate'], extra: '+ 100 l di olio EVO ogni 1.000 kg di denocciolate',
    yieldText: 'circa 669 kg di olive nella base ogni 1.000 kg di fresche, più l’olio', packs: ['jarring'], note: 'i vasetti di patè passano dal pastorizzatore' },
];

function RecipeBook({ catalog }: { catalog: IndustryCatalog }) {
  const machineName = (c: string) => catalog.machines.find((m) => m.code === c)?.name ?? c;
  const machinesOf = (code: ProcessCode): string => {
    const p = catalog.processes[code];
    if (!p) return '';
    if (code === 'transfer') return 'trasporto contoterzi';
    if (code === 'calibration') return `${machineName('calibrator')} o contoterzista`;
    if (code === 'table_load') return 'fusti alimentari o silo in vetroresina, operatori a 600 kg/h';
    if (code === 'treatment_do') return 'fusti rossi da 220 L (150 kg utili), un solo avvio';
    if (code === 'treatment_sv') return 'silos in vetroresina, un solo avvio';
    if (code === 'debittering' || code === 'fermentation') return 'lavori storici nello stesso contenitore';
    if (code === 'bucketing' || code === 'olive_drumming') return `${machineName('manual_bulk_station')} (a ore) oppure ${[p.machine, ...p.requires].filter(Boolean).map((m) => machineName(m!)).join(' + ')}`;
    if (code === 'traying') return `${machineName('retail_tray_sealer')} o contoterzista`;
    if (p.machines.length > 1) return p.machines.map((m) => [machineName(m), ...(p.lineRequires?.[m] ?? []).map(machineName)].join(' + ')).join(', oppure ');
    return [p.machine, ...p.requires].filter(Boolean).map((m) => machineName(m!)).join(' + ');
  };
  const BULK: Record<string, string> = { oil: 'oil_bulk', sivigliana: 'olive_sivigliana', schiacciate: 'olive_schiacciate', denocciolate: 'olive_pitted', condite: 'olive_condite', pate: 'pate_base' };
  const packText = (code: ProcessCode, key: string) => {
    const fmts = Object.values(catalog.packingFormats).filter((f) => f.process === code && f.input === BULK[key]);
    const labels = [...new Set(fmts.map((f) => f.format))];
    const cartoned = fmts.some((f) => f.carton);
    return { name: PROCESS_LABELS[code], formats: labels.join(', '), machines: machinesOf(code), cartoned };
  };
  return (
    <details className="panel recipes">
      <summary><b>Ricettario</b> <span className="muted small">per ogni prodotto finito: passaggi, macchine e confezioni</span></summary>
      <div className="recipe-cards">
        {PRODUCT_RECIPES.map((r) => {
          const machines = [...new Set(r.steps.map(machinesOf).filter(Boolean))];
          return (
            <article key={r.key} className="recipe-card">
              <h4><WorkIcon code={r.steps[r.steps.length - 1]!} size={18} /> {r.product}</h4>
              <p className="small muted">Si parte da: {r.start}{r.extra ? ` ${r.extra}` : ''}.</p>
              <ol className="recipe-steps" aria-label="Passaggi">
                {r.steps.map((st) => <li key={st}><WorkIcon code={st} size={15} /> {PROCESS_LABELS[st]}</li>)}
              </ol>
              <div className="recipe-meta small">
                <div><span className="recipe-label">Macchine</span>{machines.join('; ')}</div>
                <div><span className="recipe-label">Resa</span>{r.yieldText}</div>
                <div><span className="recipe-label">Confezioni</span>
                  <ul className="recipe-packs">{r.packs.map((pk) => {
                    const t = packText(pk, r.key);
                    return (
                      <li key={pk}><WorkIcon code={pk} size={14} />
                        <span><b>{t.formats}</b><br /><span className="muted">{t.machines}{t.cartoned ? ' + cartone S/M/L (incartonatrice o a mano)' : ''}</span></span></li>
                    );
                  })}</ul></div>
                {r.note && <div><span className="recipe-label">Nota</span>{r.note}</div>}
              </div>
            </article>
          );
        })}
      </div>
      <p className="small muted">Dopo crivellatura, lavaggio e selezione le olive si caricano in fusti o silos in vetroresina: deamarizzazione, salamoia, maturazione e conservazione avvengono nello stesso contenitore. Schiacciatura e denocciolatura chiudono il ciclo. Fusti e secchielli non retail si preparano anche a mano sul banco, pagando le ore dell’operatore; vasetti e vaschette retail richiedono macchine idonee, proprie o conto terzi. Costi e tempi di ogni passaggio compaiono nel preventivo prima dell’avvio.</p>
    </details>
  );
}

/**
 * Lotti legacy del vecchio conferimento per calibro (ritirato in v3.5.1 §6.1): si crivellano (pagati per calibro)
 * o si restituiscono. Le nuove olive dei produttori si convocano per categorie intere nella schermata Agricoltori.
 */
/** v3.5.3 §2 — coda di molitura: lotti già nel magazzino, autorizzati; partono da soli quando una linea e un silos vuoto sono liberi (anche Base). */
function MillingQueuePanel({ facilities, lots, revision, onDone, onError }: { facilities: FacilityDto[]; lots: LotDto[]; revision: number; onDone: (m: string) => void; onError: (m: string) => void }) {
  const mills = facilities.filter((f) => f.machines.some((m) => m.code === 'micro_mill' || m.code === 'decanter'));
  const [queue, setQueue] = useState<MillingQueueItem[]>([]);
  const [fid, setFid] = useState<string>('');
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<'manual' | 'fefo' | 'quality'>('manual');
  const [busy, setBusy] = useState(false);
  useEffect(() => { millingQueueApi.list().then((r) => setQueue(r.queue)).catch(() => undefined); }, [revision]);
  if (!mills.length) return null;
  const f = mills.find((x) => x.id === fid) ?? mills[0]!;
  const queuedLots = new Set(queue.filter((q) => q.status === 'queued').map((q) => q.lotId));
  const candidates = lots.filter((l) => l.productCode === 'olive_fresh' && l.locationType === 'facility_warehouse' && l.facilityName === f.name
    && Number(l.quantityKg) > Number(l.reservedKg) && !queuedLots.has(l.id));
  const mine = queue.filter((q) => q.facilityId === f.id && (q.status === 'queued' || q.status === 'started'));
  return (
    <section className="panel" aria-label="Coda di molitura">
      <h3>Coda di molitura</h3>
      <p className="small muted">Una linea molisce un lotto per volta; più linee lavorano insieme. I lotti autorizzati partono da soli appena una linea e un silos vuoto sono liberi, anche quando non sei collegato. Nessun acquisto automatico; in attesa le olive continuano a perdere qualità.</p>
      {mills.length > 1 && <div className="field"><label htmlFor="mq-f">Stabilimento</label>
        <select id="mq-f" value={f.id} onChange={(e) => { setFid(e.target.value); setPicked([]); }}>{mills.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>}
      {mine.length > 0 && <ol className="small">{mine.map((q) => (
        <li key={q.id}>{formatQty(Number(q.quantityKg), 'kg')} {q.cultivarCode ?? ''} · Q {q.quality.toLocaleString('it-IT')} · {q.status === 'started' ? 'in molitura' : `in coda${q.reason ? ` (${q.reason})` : ''}`}
          {q.status === 'queued' && <button className="btn btn-quiet btn-small" disabled={busy} onClick={async () => {
            setBusy(true); try { await millingQueueApi.cancel(q.id, newIdempotencyKey()); onDone('Lotto tolto dalla coda.'); } catch (e) { onError(errorText(e)); } finally { setBusy(false); }
          }}>Togli</button>}</li>))}</ol>}
      {candidates.length > 0 ? <>
        <ul className="small">{candidates.map((l) => (
          <li key={l.id}><label><input type="checkbox" checked={picked.includes(l.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, l.id] : picked.filter((x) => x !== l.id))} />
            {' '}{formatQty(Number(l.quantityKg) - Number(l.reservedKg), 'kg')} {l.cultivarCode ?? ''} · Q {l.quality.toLocaleString('it-IT', { maximumFractionDigits: 1 })}</label></li>))}</ul>
        <div className="field"><label htmlFor="mq-m">Priorità</label>
          <select id="mq-m" value={mode} onChange={(e) => setMode(e.target.value as 'manual' | 'fefo' | 'quality')}>
            <option value="manual">Ordine di autorizzazione</option><option value="fefo">Prima chi decade più in fretta</option><option value="quality">Prima la qualità migliore</option></select></div>
        <button className="btn btn-small" disabled={busy || picked.length === 0} onClick={async () => {
          setBusy(true);
          try { const r = await millingQueueApi.enqueue(f.id, { lotIds: picked, priorityMode: mode }, newIdempotencyKey()); setPicked([]); onDone(`${r.queued.length} lotti in coda, ${r.started} avviati subito.`); }
          catch (e) { onError(errorText(e)); } finally { setBusy(false); }
        }}>Metti in coda</button>
      </> : <p className="small muted">Nessuna oliva fresca libera nel magazzino di {f.name}.</p>}
    </section>
  );
}

function LegacyConsignmentsPanel({ lots, onDone, onError, onCalibrate }: {
  lots: LotDto[]; onDone: (m: string) => void; onError: (m: string) => void; onCalibrate: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const consigned = lots.filter((l) => (l.attributes as Record<string, unknown>).consignment);
  if (consigned.length === 0) return null;
  return (
    <section className="panel growers" aria-label="Conferimenti per calibro ancora aperti">
      <h3>Conferimenti per calibro ancora aperti</h3>
      <p className="small muted">Il conferimento per calibro dai produttori della zona non è più disponibile. Questi lotti restano tuoi da crivellare (pagati per calibro) o da restituire; per nuove olive convoca gli agricoltori della tua rete dalla schermata Agricoltori.</p>
      <ul className="consigned">
        {consigned.map((l) => (
          <li key={l.id}>
            <span>{formatQty(Number(l.quantityKg), 'kg')} in conferimento</span>
            <button className="btn btn-small" onClick={onCalibrate}>Crivella</button>
            <button className="btn btn-quiet btn-small" disabled={busy} onClick={async () => {
              setBusy(true);
              try { const r = await industryApi.growerReturn(l.id, newIdempotencyKey()); onDone(`${formatQty(r.returnedKg, 'kg')} restituiti al produttore.`); }
              catch (e) { onError(errorText(e)); } finally { setBusy(false); }
            }}>Restituisci</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function BuildPanel({ catalog, company, world, onDone }: { catalog: IndustryCatalog; company: CompanyDto; world: WorldStateDto; onDone: (m: string) => void }) {
  const regions = world.regions.filter((r) => r.alphaEnabled);
  const [regionCode, setRegion] = useState(company.regionCode);
  const [buildingCode, setBuilding] = useState('food_plant');
  const [covered, setCovered] = useState(200);
  const [storage, setStorage] = useState(30);
  const [name, setName] = useState('');
  const [quote, setQuote] = useState<FacilityQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = covered >= 50 && covered % 10 === 0 && storage >= 0 && storage < covered;
  const body = { regionCode, buildingCode, coveredM2: covered, storageM2: storage, ...(name.trim().length >= 2 ? { name: name.trim() } : {}) };
  const key = useMemo(() => newIdempotencyKey(), [JSON.stringify(body)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!valid) { setQuote(null); return; }
    const t = setTimeout(() => industryApi.quoteFacility(body).then((q) => { setQuote(q); setError(null); }).catch((e) => { setQuote(null); setError(errorText(e)); }), 250);
    return () => clearTimeout(t);
  }, [regionCode, buildingCode, covered, storage]); // eslint-disable-line react-hooks/exhaustive-deps
  const type = catalog.buildingTypes.find((b) => b.code === buildingCode)!;
  // Esempio di dimensionamento della linea completa olio + mensa (§9), utile come riferimento.
  const fullLine = areaOf(catalog, ['micro_mill', 'oil_silo', 'oil_silo', 'calibrator', 'fiberglass_tank', 'bottler', 'capper_labeler']
    .map((code) => ({ code, size: 'M' })), storage);
  return (
    <aside className="panel build-panel" aria-labelledby="build-h">
      <h2 id="build-h">Nuovo fabbricato</h2>
      <div className="field"><label htmlFor="b-type">Tipo</label>
        <select id="b-type" value={buildingCode} onChange={(e) => setBuilding(e.target.value)}>
          {catalog.buildingTypes.map((b) => <option key={b.code} value={b.code}>{b.name}: € {b.costM2}/m², {b.constructionHours} h</option>)}
        </select></div>
      <div className="field"><label htmlFor="b-region">Regione</label>
        <select id="b-region" value={regionCode} onChange={(e) => setRegion(e.target.value)}>
          {regions.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
        </select></div>
      <div className="pair">
        <div className="field"><label htmlFor="b-cov">Area coperta (m²)</label>
          <input id="b-cov" type="number" min={50} step={10} value={covered} onChange={(e) => setCovered(Number(e.target.value))} /></div>
        <div className="field"><label htmlFor="b-sto">di cui magazzino (m²)</label>
          <input id="b-sto" type="number" min={0} step={10} value={storage} onChange={(e) => setStorage(Number(e.target.value))} /></div>
      </div>
      <div className="field"><label htmlFor="b-name">Nome (facoltativo)</label>
        <input id="b-name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Frantoio aziendale" /></div>
      {!valid && <p className="hint">Minimo 50 m², multipli di 10; il magazzino deve lasciare spazio alle macchine.</p>}
      {quote && (
        <dl className="kv">
          <dt>Terreno industriale ({quote.landM2.toLocaleString('it-IT')} m²)</dt><dd className="num">{formatEuro(quote.landCost, { cents: true })}</dd>
          <dt>Fabbricato</dt><dd className="num">{formatEuro(quote.buildingCost, { cents: true })}</dd>
          <dt>Potenza elettrica</dt><dd className="num">{quote.powerKw.toLocaleString('it-IT')} kW</dd>
          <dt>Capacità magazzino</dt><dd className="num">{formatQty(quote.storageCapacityKg, 'kg')}</dd>
          <dt className="total">Totale</dt><dd className="num total">{formatEuro(quote.total, { cents: true })}</dd>
        </dl>
      )}
      <p className="hint">
        Lo spazio richiesto è l’ingombro delle macchine × 1,35 più 20 m² tecnici più il magazzino.
        {type.food ? ` Una linea completa olio e mensa in taglia M (microfrantoio, 2 silos inox, calibratrice, silo in vetroresina, imbottigliatrice e tappatrice) con ${storage} m² di magazzino richiede ${fullLine} m².` : ' Questo fabbricato non può ospitare macchine a contatto con alimenti.'}
      </p>
      {error && <div className="error-box" role="alert">{error}</div>}
      <button className="btn" disabled={!quote || busy} onClick={async () => {
        setBusy(true);
        try { const r = await industryApi.build(body, key); onDone(`Cantiere aperto: ${formatEuro(r.total, { cents: true })}. Pronto alle ${new Date(r.readyAt).toLocaleString('it-IT', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.`); }
        catch (e) { setError(errorText(e)); } finally { setBusy(false); }
      }}>{busy ? 'Avvio cantiere…' : `Costruisci (${type.constructionHours} h)`}</button>
    </aside>
  );
}

function FacilityCard({ f, catalog, lots, serverNow, timezone, onLaunch, onDone, onError }: {
  f: FacilityDto; catalog: IndustryCatalog; lots: LotDto[]; serverNow: number; timezone: string;
  onLaunch: (p?: ProcessCode, more?: { containerIds?: string[]; lotIds?: string[] }) => void; onDone: (m: string) => void; onError: (m: string) => void;
}) {
  const [machineCode, setMachine] = useState('');
  const [size, setSize] = useState('M');
  const [units, setUnits] = useState(500);
  const [packCode, setPackCode] = useState('');
  const [busy, setBusy] = useState(false);
  const building = catalog.buildingTypes.find((b) => b.code === f.buildingCode);
  const codes = f.machines.map((m) => m.code);
  const installable = catalog.machines.filter((m) => f.foodGrade || !m.food);
  const pick = catalog.machines.find((m) => m.code === machineCode);
  const variant = pick ? (pick.variants.find((v) => v.size === size) ?? pick.variants[0]) : undefined;
  const afterM2 = pick && variant ? areaOf(catalog, [...f.machines.map((m) => ({ code: m.code, size: m.size })), { code: pick.code, size: variant.size }], f.storageM2) : f.usedM2;
  const afterKw = variant ? f.usedKw + variant.powerKw : f.usedKw;
  const fits = afterM2 <= f.coveredM2 && afterKw <= f.powerKw + 1e-9;
  const operational = f.status === 'operational';
  const whLots = lots.filter((l) => l.locationId === f.warehouse?.id);
  const packUnits = whLots.filter((l) => l.productCode.startsWith('pkg_')).reduce((s, l) => s + Number(l.quantityKg), 0);
  // Packaging acquistabile: quello dei formati che le linee installate sanno confezionare.
  const lines = catalog.machines.filter((m) => codes.includes(m.code)).flatMap((m) => m.processes).filter((p) => PACKING.includes(p as ProcessCode));
  const buyable = catalog.packaging.filter((p) => p.formats.some((fm) => lines.includes(catalog.packingFormats[fm]?.process ?? '')));
  // v3.5.3 §13: portale fornitori — preventivi per fornitore (merce, sconto, pallet, trasporto, consegnato, ETA).
  const [supplier, setSupplier] = useState<SupplierTier>('regional');
  const [offers, setOffers] = useState<SupplierQuote[]>([]);
  const packChoice = packCode || buyable[0]?.code || '';
  useEffect(() => {
    if (!packChoice || !(units > 0)) { setOffers([]); return; }
    const t = setTimeout(() => industryApi.supplierQuotes(packChoice, units).then((r) => setOffers(r.quotes)).catch(() => setOffers([])), 250);
    return () => clearTimeout(t);
  }, [packChoice, units]);
  const run = async (fn: () => Promise<string>) => { setBusy(true); try { onDone(await fn()); } catch (e) { onError(errorText(e)); } finally { setBusy(false); } };

  // Pianta: un segmento per macchina (ingombro × 1,35), area tecnica, magazzino, libero.
  const segs = [
    ...f.machines.map((m) => ({ key: m.id, label: `${m.name} ${m.size}`, m2: (variantOf(catalog, m.code, m.size)?.footprintM2 ?? 0) * FOOTPRINT, kind: m.activeOperation ? 'busy' : 'machine' })),
    { key: 'tech', label: 'Area tecnica', m2: TECH_M2, kind: 'tech' },
    ...(f.storageM2 > 0 ? [{ key: 'store', label: 'Magazzino', m2: f.storageM2, kind: 'store' }] : []),
  ];
  return (
    <article className="facility-card" data-status={f.status}>
      <header>
        <div>
          <h2>{f.name}</h2>
          <span className="muted small">{building?.name}, {f.coveredM2.toLocaleString('it-IT')} m² coperti su {f.landM2.toLocaleString('it-IT')} m² di terreno</span>
        </div>
        <span className={`status ${operational ? 'ok' : ''}`}>{operational ? 'Operativo' : `In costruzione, pronto tra ${formatCountdown(new Date(f.readyAt).getTime() - serverNow)}`}</span>
      </header>

      <YardScene f={f} lots={lots} />
      <LineFigures f={f} />

      <figure className="floor" aria-label={`Pianta: ${f.usedM2} m² occupati su ${f.coveredM2}`}>
        <div className="floor-bar">
          {segs.map((s) => <span key={s.key} data-kind={s.kind} style={{ flexGrow: s.m2 }} title={`${s.label}: ${s.m2.toLocaleString('it-IT', { maximumFractionDigits: 1 })} m²`} />)}
          {f.coveredM2 > f.usedM2 && <span data-kind="free" style={{ flexGrow: f.coveredM2 - f.usedM2 }} title={`Libero: ${f.coveredM2 - f.usedM2} m²`} />}
        </div>
        <figcaption className="small muted"><b className="num">{f.usedM2.toLocaleString('it-IT')}</b> di {f.coveredM2.toLocaleString('it-IT')} m² occupati; <b className="num">{f.usedKw.toLocaleString('it-IT', { maximumFractionDigits: 1 })}</b> di {f.powerKw.toLocaleString('it-IT')} kW impegnati</figcaption>
      </figure>

      {f.machines.length > 0 ? (
        <PlantView f={f} serverNow={serverNow} renderDetail={({ machine: m, silo, progress, blocked }) => {
          const op = m.activeOperation;
          const unit = op?.unit === 'unit' ? 'unità' : op?.unit ?? '';
          return (
            <>
              <header><b>{m.name}</b> <span className="muted small">taglia {m.size}, {m.capacity.toLocaleString('it-IT')} {m.capacityUnit}</span></header>
              <dl className="kv">
                <dt>Stato</dt><dd>{m.state !== 'ready' ? `${MACHINE_STATE[m.state]}${m.availableAt ? `, pronta ${formatDateTime(m.availableAt, timezone)}` : ''}`
                  : op ? (blocked ? `Ferma: ${op.blockedReason === 'MACHINE_BREAKDOWN' ? 'guasto' : op.blockedReason === 'NO_STOCK' ? 'manca materiale' : 'spazio di uscita pieno'}` : 'In lavorazione') : 'Pronta'}</dd>
                {m.kind !== 'storage' && <><dt>Usura</dt><dd className={m.condition < 40 ? 'bad' : m.condition < 60 ? 'warn' : ''}>stato {Math.round(m.condition)}%, capacità al {Math.round(m.capacityFactor * 100)}%, {m.workHours.toLocaleString('it-IT')} ore di lavoro</dd></>}
                {op && <><dt>Lavorazione</dt><dd>{PROCESS_LABELS[op.type as ProcessCode] ?? op.type}{op.role === 'line' ? ' (macchina di linea)' : ''}</dd>
                  <dt>Avanzamento</dt><dd className="num">{Math.round((progress ?? 0) * 100)}%{!op.batch && op.authorized > 0 ? `, ${op.processed.toLocaleString('it-IT', { maximumFractionDigits: 1 })} di ${op.authorized.toLocaleString('it-IT', { maximumFractionDigits: 1 })} ${unit}` : ''}</dd>
                  <dt>Fine prevista</dt><dd>{formatDateTime(op.expectedEndAt, timezone)}</dd></>}
                {silo && <><dt>Contenuto</dt><dd>{formatQty(silo.usedL, 'l')} su {silo.capacityL.toLocaleString('it-IT')} l{silo.lot ? `: ${OIL_CLASS[silo.lot.oilClass] ?? silo.lot.oilClass}, acidità ${String(silo.lot.acidityPct).replace('.', ',')}%, qualità ${silo.lot.quality.toLocaleString('it-IT')}` : ', vuoto'}</dd></>}
                {m.processes.length === 0 && m.kind !== 'storage' && <><dt>Ruolo</dt><dd>{SUPPORT_OF[m.code] ?? 'macchina di linea'}</dd></>}
              </dl>
              <div className="inline-action">
                {m.state === 'ready' && !op && m.processes.length > 0 &&
                  <button className="btn btn-small" disabled={!operational || m.condition < 20} onClick={() => onLaunch(m.processes[0] as ProcessCode)}>Avvia {PROCESS_LABELS[m.processes[0] as ProcessCode]?.toLowerCase() ?? 'lavorazione'}</button>}
                {m.kind !== 'storage' && m.state === 'ready' && !op && m.condition < 100 &&
                  <MaintenanceControl assetId={m.id} disabled={busy} onDone={onDone} onError={onError} />}
              </div>
            </>
          );
        }} />
      ) : <p className="small muted">Nessuna macchina installata: scegline una qui sotto.</p>}
      {f.warehouse && <p className="small muted">Magazzino {formatQty(f.warehouse.usedKg, 'kg')} su {formatQty(f.warehouse.capacityKg, 'kg')} (fusti compresi); packaging vuoto: <b className="num">{packUnits.toLocaleString('it-IT')}</b> confezioni.</p>}
      {f.foodGrade && operational && <ContainersPanel f={f} catalog={catalog} serverNow={serverNow} timezone={timezone} onLaunch={onLaunch} onDone={onDone} onError={onError} />}

      <div className="facility-actions">
        <div className="inline-action">
          <label htmlFor={`m-${f.id}`} className="sr-only">Macchina da installare</label>
          <select id={`m-${f.id}`} value={machineCode} onChange={(e) => { setMachine(e.target.value); const m = catalog.machines.find((x) => x.code === e.target.value);
            if (m && !m.variants.some((v) => v.size === size)) setSize(m.variants[0]!.size); }}>
            <option value="">Installa macchina…</option>
            {installable.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
          </select>
          {pick && (
            <>
              <label htmlFor={`ms-${f.id}`} className="sr-only">Taglia</label>
              <select id={`ms-${f.id}`} value={variant?.size} onChange={(e) => setSize(e.target.value)}>
                {pick.variants.map((v) => <option key={v.size} value={v.size}>{v.size}: {v.capacity.toLocaleString('it-IT')} {pick.capacityUnit}, € {Number(v.price).toLocaleString('it-IT')}, {v.footprintM2.toLocaleString('it-IT')} m², {v.powerKw.toLocaleString('it-IT')} kW</option>)}
              </select>
            </>
          )}
          <button className="btn btn-small" disabled={!pick || !variant || busy || !fits} onClick={() => run(async () => {
            const r = await industryApi.install(f.id, pick!.code, variant!.size, newIdempotencyKey());
            setMachine('');
            return `${pick!.name} ${variant!.size} acquistata: ${formatEuro(r.cost, { cents: true })} con l’installazione, pronta ${formatDateTime(r.readyAt, timezone)}.`;
          })}>Installa</button>
        </div>
        {pick && variant && (() => { const inst = installationOf(catalog, pick.code, pick.kind, variant.size, variant.price);
          return <p className="small muted">Installazione {inst.name.toLowerCase()}: {formatEuro(inst.cost, { cents: true })} in più, {fmtHours(inst.hours)} prima che la macchina possa lavorare.</p>; })()}
        {pick && variant && <p className={`small ${fits ? 'muted' : 'bad'}`}>Costo di avvio linea {formatEuro(variant.startupCost, { cents: true })} per lavorazione. Dopo l’installazione: {afterM2} di {f.coveredM2} m², {afterKw.toLocaleString('it-IT', { maximumFractionDigits: 1 })} di {f.powerKw} kW{fits ? '' : '. Non entra: amplia con un nuovo fabbricato o scegli un’altra macchina.'}</p>}
        {f.warehouse && buyable.length > 0 && (
          <div className="inline-action" data-tutorial="packaging">
            <label htmlFor={`pc-${f.id}`} className="sr-only">Tipo di packaging</label>
            <select id={`pc-${f.id}`} value={packCode || buyable[0]!.code} onChange={(e) => setPackCode(e.target.value)}>
              {buyable.map((p) => <option key={p.code} value={p.code}>{p.name}: € {p.price.replace('.', ',')}</option>)}
            </select>
            <label htmlFor={`p-${f.id}`} className="sr-only">Numero di confezioni</label>
            <input id={`p-${f.id}`} type="number" min={1} step={50} value={units} onChange={(e) => setUnits(Number(e.target.value))} style={{ width: '7rem' }} />
            <label htmlFor={`ps-${f.id}`} className="sr-only">Fornitore</label>
            <select id={`ps-${f.id}`} value={supplier} onChange={(e) => setSupplier(e.target.value as SupplierTier)}>
              {offers.map((o) => <option key={o.tier} value={o.tier}>{o.name}: {formatEuro(String(o.delivered), { cents: true })} consegnato, {fmtEta(o.etaMinutes)}</option>)}
            </select>
            <button className="btn btn-quiet btn-small" disabled={!operational || busy || !(units > 0)} onClick={() => run(async () => {
              const r = await industryApi.packaging(f.id, { code: packChoice, units, supplier }, newIdempotencyKey());
              return `${r.units.toLocaleString('it-IT')} confezioni vuote ordinate: merce ${formatEuro(r.goods, { cents: true })} + trasporto ${formatEuro(r.transport, { cents: true })} (${r.pallets} pallet) = ${formatEuro(r.cost, { cents: true })}; in viaggio, arrivo ${formatDateTime(r.arriveAt, timezone)}.`;
            })}>Ordina</button>
          </div>
        )}
        {f.warehouse && offers.length > 0 && (() => { const o = offers.find((x) => x.tier === supplier) ?? offers[0]!;
          return <p className="small muted">{o.name} ({o.km} km): merce {formatEuro(String(o.goods), { cents: true })}{o.discount > 0 ? ` con sconto volume ${Math.round(o.discount * 100)}%` : ''}, {o.pallets} pallet, trasporto {formatEuro(String(o.transport), { cents: true })}, {formatEuro(String(o.unitDelivered), { cents: true })} a pezzo consegnato, arrivo in {fmtEta(o.etaMinutes)}. Fornitori ordinati per costo consegnato.</p>; })()}
        {operational && <button className="btn btn-quiet btn-small" onClick={() => onLaunch()}>Avvia lavorazione qui</button>}
      </div>
    </article>
  );
}

const TRANSPORT_KIND: Record<string, string> = { internal_local: 'Movimentazione locale', farm_direct: 'Conferimento agricolo', commercial: 'Trasporto commerciale' };
/** Tempo reale di consegna leggibile (minuti o ore). */
function fmtEta(min: number) { return min < 60 ? `${min} min` : `${(min / 60).toLocaleString('it-IT', { maximumFractionDigits: 1 })} h`; }

export interface LaunchInit { facilityId?: string; process?: ProcessCode; lotIds?: string[]; containerIds?: string[] }

const NEXT_FROM_CURED: ProcessCode[] = ['bucketing', 'olive_drumming', 'crushing', 'pitting', 'seasoning', 'traying', 'jarring'];
const PHASE_ACTION: Record<string, { process: ProcessCode; label: string } | undefined> = {
  EMPTY_CLEAN: { process: 'table_load', label: 'Carica olive' }, RAW_STORED: { process: 'treatment_sv', label: 'Avvia sivigliana' },
  DEBITTERED: { process: 'fermentation', label: 'Salamoia e maturazione' }, EMPTY_DIRTY: { process: 'container_cleaning', label: 'Pulisci' },
};

/**
 * v3.1 §8 — batterie di silos in vetroresina e gruppi di fusti: stato, capienza, contenuto (cultivar,
 * calibro, qualità), timer e azioni contestuali. Ogni fase si avvia solo dallo stato compatibile.
 */
function ContainersPanel({ f, catalog, serverNow, timezone, onLaunch, onDone, onError }: {
  f: FacilityDto; catalog: IndustryCatalog; serverNow: number; timezone: string;
  onLaunch: (p?: ProcessCode, more?: { containerIds?: string[]; lotIds?: string[] }) => void; onDone: (m: string) => void; onError: (m: string) => void;
}) {
  const [nominal, setNominal] = useState(200);
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<Record<string, ProcessCode>>({});
  const drum = catalog.containers.drums.find((d) => d.nominal === nominal);
  const tanks = f.containers?.tanks ?? [];
  const groups = f.containers?.drumGroups ?? [];
  const content = (c: { productCode: string | null; categoryCode: string | null; cultivarCode: string | null }) => c.productCode
    ? `${catalog.products.find((p) => p.code === c.productCode)?.name ?? c.productCode}${c.categoryCode ? `, ${CATEGORY_SHORT[c.categoryCode] ?? c.categoryCode}` : ''}${c.cultivarCode ? `, ${c.cultivarCode}` : ''}`
    : '—';
  const timer = (endsAt: string | null | undefined) => endsAt ? `fine ${formatDateTime(endsAt, timezone)} (tra ${formatCountdown(new Date(endsAt).getTime() - serverNow)})` : '';
  const actions = (key: string, state: string, ids: string[], lotIds: string[], busyBy: boolean) => {
    if (busyBy) return <span className="small muted">in lavorazione</span>;
    // v3.5.1: il metodo segue il contenitore (fusti rossi → dolcificata, silos → sivigliana).
    const a = state === 'RAW_STORED' && key.startsWith('drum') ? { process: 'treatment_do' as ProcessCode, label: 'Avvia dolcificata' } : PHASE_ACTION[state];
    if (a) return <button className="btn btn-small" onClick={() => onLaunch(a.process, { containerIds: ids })}>{a.label}</button>;
    if (state === 'CURED_STORED' && lotIds.length) {
      const p = next[key] ?? 'bucketing';
      return (
        <span className="inline-action">
          <label className="sr-only" htmlFor={`nx-${key}`}>Prelievo</label>
          <select id={`nx-${key}`} value={p} onChange={(e) => setNext((n) => ({ ...n, [key]: e.target.value as ProcessCode }))}>
            {NEXT_FROM_CURED.map((x) => <option key={x} value={x}>{PROCESS_LABELS[x]}</option>)}
          </select>
          <button className="btn btn-small" onClick={() => onLaunch(p, { lotIds })}>Preleva…</button>
        </span>
      );
    }
    return null;
  };
  return (
    <section className="containers" aria-label="Contenitori per olive da mensa">
      <h3>Fusti e silos per olive da mensa</h3>
      <p className="small muted">Carico, deamarizzazione, salamoia, maturazione e conservazione avvengono nello stesso contenitore. Il contenitore resta occupato fino al prelievo; svuotato va pulito prima del riuso. I fusti stanno nel magazzino e ne occupano lo spazio.</p>
      {tanks.length > 0 && (
        <div className="table-wrap"><table className="small">
          <thead><tr><th scope="col">Silo</th><th scope="col">Stato</th><th scope="col">Contenuto</th><th scope="col" className="r">kg / capienza</th><th scope="col" className="r">Qualità</th><th scope="col"><span className="sr-only">Azioni</span></th></tr></thead>
          <tbody>{tanks.map((t) => (
            <tr key={t.id}>
              <td>{t.name}<br /><span className="muted">fattore lavoro ×{String(t.operatingFactor).replace('.', ',')}</span></td>
              <td>{t.stateLabel}{t.job && <><br /><span className="muted">{timer(t.job.endsAt)}</span></>}</td>
              <td>{t.content ? content({ productCode: t.content.productCode, categoryCode: t.content.categoryCode, cultivarCode: t.content.cultivarCode }) : '—'}{t.liquidL > 0 ? <><br /><span className="muted">{formatQty(t.liquidL, 'l')} di liquido</span></> : null}</td>
              <td className="r num">{formatQty(t.content?.kg ?? 0, 'kg')} / {formatQty(t.usefulKg, 'kg')}</td>
              <td className="r num">{t.content ? t.content.quality.toLocaleString('it-IT') : '—'}</td>
              <td className="r">{actions(t.id, t.state, [t.id], t.content ? [t.content.lotId] : [], !!t.reservedBy || !!t.job)}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {groups.length > 0 && (
        <div className="table-wrap"><table className="small">
          <thead><tr><th scope="col">Fusti</th><th scope="col">Stato</th><th scope="col">Contenuto</th><th scope="col" className="r">kg / capienza</th><th scope="col" className="r">Qualità min.</th><th scope="col"><span className="sr-only">Azioni</span></th></tr></thead>
          <tbody>{groups.map((g) => {
            const members = (f.containers?.drums ?? []).filter((d) => g.ids.includes(d.id));
            return (
              <tr key={g.key}>
                <td>{g.count} × fusto {g.variant} kg</td>
                <td>{g.stateLabel}{g.jobEndsAt && <><br /><span className="muted">{timer(g.jobEndsAt)}</span></>}</td>
                <td>{content(g)}</td>
                <td className="r num">{formatQty(g.kg, 'kg')} / {formatQty(g.usefulKg, 'kg')}</td>
                <td className="r num">{g.minQuality !== null ? g.minQuality.toLocaleString('it-IT') : '—'}</td>
                <td className="r">{actions(g.key, g.state, g.ids, members.map((d) => d.content?.lotId).filter((x): x is string => !!x), g.reserved > 0 || !!g.jobEndsAt)}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {tanks.length === 0 && groups.length === 0 && <p className="small">Nessun contenitore: compra qualche fusto (ingresso artigianale) o installa un silo in vetroresina.</p>}
      <div className="inline-action">
        <label htmlFor={`dn-${f.id}`} className="sr-only">Taglia del fusto</label>
        <select id={`dn-${f.id}`} value={nominal} onChange={(e) => setNominal(Number(e.target.value))}>
          {catalog.containers.drums.map((d) => <option key={d.nominal} value={d.nominal}>Fusto {d.nominal} kg: {d.usefulKg.toLocaleString('it-IT')} kg utili, € {d.price}</option>)}
        </select>
        <label htmlFor={`dc-${f.id}`} className="sr-only">Numero di fusti</label>
        <input id={`dc-${f.id}`} type="number" min={1} max={2000} value={count} onChange={(e) => setCount(Number(e.target.value))} style={{ width: '6rem' }} />
        <button className="btn btn-quiet btn-small" disabled={busy || !(count >= 1)} onClick={async () => {
          setBusy(true);
          try { const r = await industryApi.drums(f.id, { nominal, count }, newIdempotencyKey()); onDone(`${r.count} fusti da ${r.nominal} kg acquistati: ${formatEuro(r.cost, { cents: true })}. Si riusano dopo la pulizia, senza nuovi costi d’acquisto.`); }
          catch (e) { onError(errorText(e)); } finally { setBusy(false); }
        }}>Compra fusti{drum ? ` (${formatEuro((Number(drum.price) * count).toFixed(2))})` : ''}</button>
      </div>
    </section>
  );
}

/** Avvio di un processo: scelta di lotti, macchina e destinazione, con preventivo del server prima della conferma. */
export function ProcessDialog({ lots, facilities, locations, initial, onClose, onDone }: {
  lots: LotDto[]; facilities: FacilityDto[]; locations: LocationDto[];
  initial: LaunchInit; onClose: () => void; onDone: (m: string) => void;
}) {
  const [process, setProcess] = useState<ProcessCode>(initial.process ?? 'calibration');
  const [selected, setSelected] = useState<string[]>(initial.lotIds ?? []);
  const operational = facilities.filter((f) => f.status === 'operational');
  const containerPhase = CONTAINER_PHASES.includes(process);
  // Le fasi in contenitore non hanno una macchina: il silo in vetroresina è un contenitore, non la «macchina» della fase.
  const machinesFor = (p: ProcessCode) => CONTAINER_PHASES.includes(p) ? [] : operational.flatMap((f) => f.machines.filter((m) => m.processes.includes(p)).map((m) => ({ ...m, facility: f })));
  const machineOptions = machinesFor(process);
  // v3.1: stabilimento e gruppo di contenitori (un silo o un gruppo omogeneo di fusti) per carico, fasi e pulizia.
  const [cFacilityId, setCFacilityId] = useState(initial.facilityId ?? operational.find((f) => (f.containers?.tanks.length ?? 0) + (f.containers?.drums.length ?? 0) > 0)?.id ?? operational[0]?.id ?? '');
  const cFacility = operational.find((f) => f.id === cFacilityId);
  const containerGroups = (cFacility && containerPhase) ? [
    ...(cFacility.containers?.tanks ?? []).filter((t) => t.state === PHASE_STATE[process] && !t.reservedBy && !t.job)
      .map((t) => ({ key: `tank:${t.id}`, label: `${t.name} (${formatQty(t.content?.kg ?? t.usefulKg, 'kg')}${t.content ? '' : ' di capienza'})`, ids: [t.id], max: 1, perKg: t.usefulKg })),
    ...(cFacility.containers?.drumGroups ?? []).filter((g) => g.state === PHASE_STATE[process] && g.reserved === 0 && !g.jobEndsAt)
      .map((g) => ({ key: `drum:${g.key}`, label: `Fusti ${g.variant} kg — ${g.count} ${g.stateLabel.toLowerCase()}${g.kg ? `, ${formatQty(g.kg, 'kg')}` : ''}`, ids: g.ids, max: g.count, perKg: g.usefulKg / g.count })),
  ] : [];
  const initialGroup = containerGroups.find((g) => (initial.containerIds ?? []).length > 0 && (initial.containerIds ?? []).every((id) => g.ids.includes(id)));
  const [groupKey, setGroupKey] = useState(initialGroup?.key ?? containerGroups[0]?.key ?? '');
  const [groupCount, setGroupCount] = useState(initial.containerIds?.length ?? initialGroup?.max ?? 1);
  const group = containerGroups.find((g) => g.key === groupKey) ?? containerGroups[0];
  const containerIds = group ? group.ids.slice(0, Math.max(1, Math.min(group.max, groupCount))) : [];
  const [operators, setOperators] = useState(1);
  const [optical, setOptical] = useState(false);
  const [machineId, setMachineId] = useState('');
  const [siloId, setSiloId] = useState('');
  const [destId, setDestId] = useState('');
  const [carrier, setCarrier] = useState<'contractor' | 'own'>('contractor');
  const [overflow, setOverflow] = useState(false);
  const [qty, setQty] = useState('');
  const [quote, setQuote] = useState<ProcessQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [skuId, setSkuId] = useState('');
  const [skus, setSkus] = useState<Array<{ id: string; productCode: string; label: string }>>([]);
  const [segment, setSegment] = useState('standard');
  const [format, setFormat] = useState('');
  const [cartonSize, setCartonSize] = useState<'' | 'S' | 'M' | 'L'>('');
  const [oilLotId, setOilLotId] = useState('');
  const [catalog, setCatalog] = useState<IndustryCatalog | null>(null);
  useEffect(() => { industryApi.catalog().then(setCatalog).catch(() => undefined); }, []);
  useEffect(() => {
    if (!PACKING.includes(process) || skus.length) return;
    commerceApi.marketing().then((m) => setSkus(m.brands.flatMap((b) => b.skus.map((s) => ({ id: s.id, productCode: s.productCode, label: `${b.name}: ${s.name} (packaging ${s.tier})` }))))).catch(() => undefined);
  }, [process]); // eslint-disable-line react-hooks/exhaustive-deps

  const machine = machineOptions.find((m) => m.id === machineId);
  const contractor = process === 'traying' && machineId === 'contractor';
  const manual = machine?.code === 'manual_bulk_station';
  const facility = containerPhase ? cFacility : machine?.facility;
  // Lotti ammessi: per i processi in stabilimento, solo quelli già nello stabilimento (magazzino, silos inox o contenitori).
  const inFacility = (l: LotDto) => !facility || l.locationId === facility.warehouse?.id || facility.silos.some((s) => s.id === l.locationId)
    || (facility.containers?.tanks ?? []).some((t) => t.locationId === l.locationId) || (facility.containers?.drums ?? []).some((d) => d.locationId === l.locationId);
  const needsFacilityLots = ['milling', 'table_load', 'crushing', 'pitting', 'pate', ...PACKING].includes(process) || (process === 'calibration' && !!machine);
  const lotFree = containerPhase && process !== 'table_load';
  const candidates = lots.filter((l) => eligibleFor(process, l) && (!needsFacilityLots || inFacility(l)));
  const multi = ['milling', 'transfer', 'crushing', 'pitting', 'pate'].includes(process);
  const packing = PACKING.includes(process);
  const inputLot = lots.find((l) => l.id === selected[0]);
  // Formati del catalogo per il prodotto sfuso scelto (bottiglie, lattine, vasetti).
  const formats = catalog && inputLot ? Object.entries(catalog.packingFormats).filter(([, f]) => f.process === process && f.input === inputLot.productCode) : [];
  const outputProduct = formats.some(([c]) => c === format) ? format : undefined;
  const skuOptions = skus.filter((s) => s.productCode === outputProduct);
  const withOil = WITH_OIL.includes(process);
  const oilLots = lots.filter((l) => l.productCode === 'oil_bulk' && l.attributes.oilClass === 'evo' && Number(l.quantityKg) > Number(l.reservedKg)
    && (!facility || facility.silos.some((x) => x.id === l.locationId)));
  const segmented = !['calibration', 'transfer', 'table_load', 'container_cleaning'].includes(process) && !manual;
  const emptySilos = facility?.silos.filter((s) => !s.lot) ?? [];
  const destinations = locations.filter((d) => d.type !== 'silo' && d.operational);

  // Sceglie in automatico la macchina se ce n'è una sola (o quella dello stabilimento di partenza).
  useEffect(() => {
    const free = machineOptions.filter((m) => !m.activeOperation && m.state === 'ready' && m.condition >= 20);
    const holds = (m: (typeof free)[number]) => (initial.lotIds ?? []).some((id) => {
      const l = lots.find((x) => x.id === id);
      return !!l && (l.locationId === m.facility.warehouse?.id || m.facility.silos.some((s) => s.id === l.locationId));
    });
    // Per la crivellatura di olive ancora nei cassoni la scelta naturale è il contoterzista in loco.
    const preferred = free.find(holds) ?? (process === 'calibration' && initial.lotIds?.length ? undefined
      : free.find((m) => m.facility.id === initial.facilityId) ?? free[0]);
    setMachineId(preferred?.id ?? '');
    setQty(''); setQuote(null); setError(null);
  }, [process]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSelected((s) => s.filter((id) => candidates.some((c) => c.id === id))); }, [process, machineId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSiloId(emptySilos[0]?.id ?? ''); }, [machineId]); // eslint-disable-line react-hooks/exhaustive-deps

  const parsedQty = qty.trim() ? Number(qty.replace(/\./g, '').replace(',', '.')) : undefined;
  const req: ProcessRequest | null = (lotFree ? containerIds.length === 0 : selected.length === 0 || (process === 'table_load' && containerIds.length === 0)) ? null : {
    process, lotIds: lotFree ? [] : selected, ...(machineId && !contractor ? { machineId } : {}), ...(process === 'milling' && siloId ? { outputLocationId: siloId } : {}),
    ...(containerPhase ? { containerIds } : {}), ...(process === 'table_load' ? { operators } : {}),
    ...(manual ? { mode: 'manual' as const } : contractor ? { mode: 'contractor' as const } : PACKING.includes(process) ? { mode: 'machine' as const } : {}),
    ...(process === 'pitting' && optical ? { opticalSelection: true } : {}),
    ...(process === 'transfer' && destId ? { destinationLocationId: destId, ...(carrier === 'own' ? { carrier, allowOverflow: overflow } : {}) } : {}), ...(parsedQty && parsedQty > 0 ? { quantity: parsedQty } : {}),
    ...(packing && skuId && skuOptions.some((x) => x.id === skuId) ? { skuId } : {}),
    ...(packing && outputProduct ? { format: outputProduct } : {}),
    ...(packing && cartonSize ? { cartonSize } : {}),
    ...(segmented ? { segment } : {}),
    ...(withOil && oilLotId ? { oilLotId } : {}),
  };
  const reqKey = JSON.stringify(req);
  const key = useMemo(() => newIdempotencyKey(), [reqKey]);
  useEffect(() => {
    if (!req) { setQuote(null); return; }
    const t = setTimeout(() => industryApi.quoteProcess(req).then((q) => { setQuote(q); setError(null); }).catch((e) => { setQuote(null); setError(errorText(e)); }), 250);
    return () => clearTimeout(t);
  }, [reqKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => setSelected((s) => (multi ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id]));
  const hours = quote ? quote.durationSeconds / 3600 : 0;
  return (
    <Dialog title="Avvia lavorazione" onClose={() => !busy && onClose()} footer={
      <><button className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button>
        <button className="btn" disabled={!quote || busy} onClick={async () => {
          setBusy(true); setError(null);
          try {
            const r = await industryApi.startProcess(req!, key);
            onDone(`${PROCESS_LABELS[process]} avviata: ${formatQty(r.quote.quantity, r.quote.unit)}, costo stimato ${formatEuro(r.quote.estimate, { cents: true })}.`);
          } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
        }}>{busy ? 'Avvio…' : 'Conferma e avvia'}</button></>
    }>
      <div className="field"><label htmlFor="p-proc">Lavorazione</label>
        <select id="p-proc" value={process} onChange={(e) => setProcess(e.target.value as ProcessCode)}>
          {(Object.keys(PROCESS_LABELS) as ProcessCode[]).map((p) => <option key={p} value={p}>{PROCESS_LABELS[p]}</option>)}
        </select></div>

      {process !== 'transfer' && !containerPhase && (
        <div className="field"><label htmlFor="p-mach">Esegue</label>
          <select id="p-mach" value={machineId} onChange={(e) => setMachineId(e.target.value)}>
            {process === 'calibration' && <option value="">Contoterzista in loco (tariffa e capacità nel preventivo)</option>}
            {process !== 'calibration' && machineOptions.length === 0 && process !== 'traying' && <option value="">Nessuna macchina installata</option>}
            {machineOptions.map((m) => <option key={m.id} value={m.id} disabled={!!m.activeOperation || m.state !== 'ready' || m.condition < 20}>{m.code === 'manual_bulk_station' ? 'Banco manuale (lavoro a ore)' : m.name} — {m.facility.name}{m.activeOperation ? ' (occupata)' : m.state !== 'ready' ? ` (${MACHINE_STATE[m.state]?.toLowerCase()})` : m.condition < 20 ? ' (da manutenere)' : ` (stato ${Math.round(m.condition)}%)`}</option>)}
            {process === 'traying' && <option value="contractor">Contoterzista: linea industriale esterna (€ 0,20 a vaschetta, packaging tuo)</option>}
          </select>
          {(process === 'bucketing' || process === 'olive_drumming') && <span className="hint">Fusti e secchielli non retail: a mano sul banco (ore × € 20 × indice salari) oppure con le macchine. Il retail (vasetti, vaschette) richiede sempre macchine idonee.</span>}
        </div>
      )}
      {containerPhase && (
        <>
          <div className="field"><label htmlFor="p-cfac">Stabilimento</label>
            <select id="p-cfac" value={cFacilityId} onChange={(e) => { setCFacilityId(e.target.value); setGroupKey(''); }}>
              {operational.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="p-cgrp">{process === 'table_load' ? 'Contenitori puliti da riempire' : 'Contenitori'}</label>
            <select id="p-cgrp" value={group?.key ?? ''} onChange={(e) => { setGroupKey(e.target.value); setGroupCount(containerGroups.find((g) => g.key === e.target.value)?.max ?? 1); }}>
              {containerGroups.length === 0 && <option value="">Nessun contenitore nello stato giusto ({PROCESS_LABELS[process].toLowerCase()})</option>}
              {containerGroups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
            </select>
            {group && group.max > 1 && (
              <span className="inline-action small"><label htmlFor="p-ccount">Quanti fusti</label>
                <input id="p-ccount" type="number" min={1} max={group.max} value={Math.min(group.max, groupCount)} onChange={(e) => setGroupCount(Number(e.target.value))} style={{ width: '5rem' }} />
                <span className="muted">di {group.max}{process === 'table_load' ? `, ${formatQty(Math.min(group.max, groupCount) * group.perKg, 'kg')} di capienza` : ''}</span></span>
            )}
          </div>
          {process === 'table_load' && (
            <div className="field"><label htmlFor="p-ops">Operatori al carico (600 kg/h ciascuno, pagati per le ore di lavoro)</label>
              <input id="p-ops" type="number" min={1} max={10} value={operators} onChange={(e) => setOperators(Math.max(1, Math.min(10, Number(e.target.value))))} style={{ width: '5rem' }} /></div>
          )}
        </>
      )}
      {process === 'pitting' && (
        <label className="small"><input type="checkbox" checked={optical} onChange={(e) => setOptical(e.target.checked)} /> Selezione ottica finale (€ 0,020/kg)</label>
      )}

      {!lotFree && <fieldset className="lot-pick">
        <legend>{multi ? 'Lotti (anche più di uno: si lavorano insieme nell’ordine scelto)' : 'Lotto'}</legend>
        {candidates.length === 0 && <p className="small muted">{needsFacilityLots && facility ? `Nessun lotto idoneo nel magazzino di ${facility.name}. Trasporta prima le olive nello stabilimento.` : 'Nessun lotto idoneo in magazzino.'}</p>}
        {candidates.map((l) => (
          <label key={l.id} className="lot-option">
            <input type={multi ? 'checkbox' : 'radio'} name="lot" checked={selected.includes(l.id)} onChange={() => toggle(l.id)} />
            <span>{lotLabel(l)}</span>
            {multi && selected.includes(l.id) && <b className="num small">#{selected.indexOf(l.id) + 1}</b>}
          </label>
        ))}
      </fieldset>}

      {process === 'milling' && facility && (
        <div className="field"><label htmlFor="p-silo">Silos di destinazione dell’olio</label>
          <select id="p-silo" value={siloId} onChange={(e) => setSiloId(e.target.value)}>
            {emptySilos.length === 0 && <option value="">Nessun silos vuoto: un silos contiene un solo lotto</option>}
            {emptySilos.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.capacityL.toLocaleString('it-IT')} l)</option>)}
          </select></div>
      )}
      {process === 'transfer' && (
        <div className="field"><label htmlFor="p-dest">Destinazione</label>
          <select id="p-dest" value={destId} onChange={(e) => setDestId(e.target.value)}>
            <option value="">Scegli…</option>
            {destinations.map((d) => <option key={d.id} value={d.id}>{d.type === 'field_buffer' ? 'Cassoni' : 'Magazzino'} — {d.ownerName ?? d.name}</option>)}
          </select>
          <span className="hint">Il tipo di trasporto dipende dalla distanza: nella stessa zona è una movimentazione gratuita di 1 minuto; i conferimenti agricoli entro 200 km pagano a €/kg; oltre, si paga a pallet.</span></div>
      )}
      {process === 'transfer' && quote?.transport?.kind === 'commercial' && (
        <div className="field"><label htmlFor="p-carrier">Vettore</label>
          <select id="p-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value as 'contractor' | 'own')}>
            <option value="contractor">Conto terzi (tariffa a pallet)</option>
            <option value="own">Autocarro proprio (50% del conto terzi, fino a 24 pallet per viaggio)</option>
          </select>
          {carrier === 'own' && <label className="small"><input type="checkbox" checked={overflow} onChange={(e) => setOverflow(e.target.checked)} /> Se l’autocarro è occupato o non basta, affida il resto al conto terzi</label>}
        </div>
      )}
      {segmented && catalog && (
        <div className="field"><label htmlFor="p-seg">Segmento di lavorazione</label>
          <select id="p-seg" value={segment} onChange={(e) => setSegment(e.target.value)}>
            {Object.entries(catalog.processingSegments).map(([code, sg]) => <option key={code} value={code}>{sg.name} (qualità ≥ {sg.minQuality})</option>)}
          </select>
          {catalog.processingSegments[segment] && (containerPhase
            ? <span className="small muted">Qualità in uscita {String(catalog.processingSegments[segment]!.qualityDelta).replace('.', ',')} punti; il costo è il budget della fase (consumabili, lavoro attivo, energia)</span>
            : <span className="small muted">Costo ×{catalog.processingSegments[segment]!.costFactor.replace('.', ',')}, capacità ×{catalog.processingSegments[segment]!.capacityFactor.replace('.', ',')}, qualità in uscita {String(catalog.processingSegments[segment]!.qualityDelta).replace('.', ',')} punti</span>)}
          </div>
      )}
      {withOil && (
        <div className="field"><label htmlFor="p-oil">Olio extravergine come ingrediente</label>
          <select id="p-oil" value={oilLotId} onChange={(e) => setOilLotId(e.target.value)}>
            <option value="">{oilLots.length ? 'Scegli il lotto di olio…' : 'Nessun olio EVO nei silos di questo stabilimento'}</option>
            {oilLots.map((l) => <option key={l.id} value={l.id}>{lotLabel(l)}</option>)}
          </select></div>
      )}
      {packing && formats.length > 0 && (
        <div className="field"><label htmlFor="p-fmt">Formato</label>
          <select id="p-fmt" value={outputProduct ?? ''} onChange={(e) => { setFormat(e.target.value); setSkuId(''); }}>
            <option value="">Il primo con packaging in magazzino</option>
            {formats.map(([code, f]) => <option key={code} value={code}>{f.format} ({f.perUnitLabel})</option>)}
          </select></div>
      )}
      {packing && catalog && (outputProduct ? catalog.packingFormats[outputProduct]?.carton : formats.some(([, f]) => f.carton)) && (
        <div className="field"><label htmlFor="p-cart">Cartone</label>
          <select id="p-cart" value={cartonSize} onChange={(e) => setCartonSize(e.target.value as '' | 'S' | 'M' | 'L')}>
            <option value="">Il primo a magazzino (M, poi L, poi S)</option>
            {(['S', 'M', 'L'] as const).map((z) => {
              const c = catalog.cartonSizes[z];
              const stock = lots.filter((l) => l.productCode === c.code && (!facility || l.locationId === facility.warehouse?.id)).reduce((t, l) => t + Number(l.quantityKg) - Number(l.reservedKg), 0);
              return <option key={z} value={z}>{z}: {c.per} pezzi, € {c.price.replace('.', ',')} a cartone ({stock.toLocaleString('it-IT')} a magazzino)</option>;
            })}
          </select>
          <span className="hint">Bottiglie, vasetti e vaschette fino a 1 kg si spediscono in cartone. Con l’incartonatrice € 0,12 a cartone; senza si incartona a mano, più lentamente.</span></div>
      )}
      {packing && (
        <div className="field"><label htmlFor="p-sku">Referenza</label>
          <select id="p-sku" value={skuId} onChange={(e) => setSkuId(e.target.value)}>
            <option value="">Senza marchio, packaging della fascia del segmento</option>
            {skuOptions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select></div>
      )}
      {!lotFree && <div className="field"><label htmlFor="p-qty">Quantità ({quote?.unit === 'unit' ? PACK_LABEL[process] ?? 'unità' : 'kg'}; vuoto = massimo)</label>
        <input id="p-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={quote ? quote.maxQuantity.toLocaleString('it-IT') : ''} /></div>}

      {quote && (
        <dl className="kv">
          <dt>Quantità</dt><dd className="num">{formatQty(quote.quantity, quote.unit)} (max {formatQty(quote.maxQuantity, quote.unit)})</dd>
          <dt>{quote.batch ? 'Ciclo' : 'Capacità'}</dt><dd className="num">{quote.batch ? `${hours.toLocaleString('it-IT')} h, l’output esce solo a fine ciclo` : `${quote.capacityPerHour.toLocaleString('it-IT')} ${quote.unit === 'unit' ? PACK_LABEL[process] ?? 'unità' : 'kg'}/h, circa ${hours.toLocaleString('it-IT', { maximumFractionDigits: 1 })} h`}</dd>
          <dt>Costo unitario</dt><dd className="num">€ {Number(quote.unitCost).toLocaleString('it-IT', { minimumFractionDigits: 3, maximumFractionDigits: 4 })}/{quote.unit === 'unit' ? 'confezione' : 'kg'}{quote.byContractor ? ', contoterzista' : ''}</dd>
          {quote.details?.operatorHours !== undefined && <><dt>Lavoro dell’operatore</dt><dd className="num">{(quote.details.operatorHours * 60).toLocaleString('it-IT', { maximumFractionDigits: 1 })} min, un solo addebito; packaging a parte</dd></>}
          {quote.details?.costBreakdown && <>
            {quote.details.costBreakdown.items.filter((it) => it.item !== 'labor' && it.item !== 'energy').map((it) => (
              <Fragment key={it.item}><dt>{it.name}</dt><dd className="num">{it.quantity.toLocaleString('it-IT', { maximumFractionDigits: 2 })} {it.unit}, {formatEuro(it.cost, { cents: true })}</dd></Fragment>
            ))}
            {quote.details.costBreakdown.items.length === 0 && <><dt>Detergente e acqua</dt><dd className="num">{formatEuro(quote.details.costBreakdown.consumables, { cents: true })}</dd></>}
            <dt>Lavoro attivo</dt><dd className="num">{quote.details.costBreakdown.laborHours.toLocaleString('it-IT', { maximumFractionDigits: 2 })} h, {formatEuro(quote.details.costBreakdown.labor, { cents: true })}</dd>
            {Number(quote.details.costBreakdown.energy) > 0 && <><dt>Energia</dt><dd className="num">{formatEuro(quote.details.costBreakdown.energy, { cents: true })}</dd></>}
          </>}
          {quote.transport && <><dt>Trasporto</dt><dd className="num">{TRANSPORT_KIND[quote.transport.kind]}, {quote.transport.km.toLocaleString('it-IT')} km{quote.transport.pallets ? `, ${quote.transport.pallets} pallet` : ''}, arrivo in {fmtEta(quote.transport.minutes)}</dd></>}
          <dt className="total">Costo stimato</dt><dd className="num total">{formatEuro(quote.estimate, { cents: true })}</dd>
        </dl>
      )}
      {quote?.warnings.map((w) => <p key={w} className="hint">{w}</p>)}
      {quote?.batch && <p className="hint">Una fase nel contenitore non si può interrompere una volta avviata; il contenitore resta occupato fino al prelievo.</p>}
      {error && <div className="error-box" role="alert">{error}</div>}
    </Dialog>
  );
}

/**
 * v3.5.1 §8.3 / §2.4 — filiera in un colpo d'occhio: le fasi della mensa e dell'olio con le lavorazioni
 * realmente in corso (dalle macchine e dai contenitori) e le scorte che le alimentano. Clic su una fase:
 * avvio con il dialogo unico. Nessun dato inventato: i contatori vengono dallo stato del server.
 */
const FLOW: Array<{ line: 'Olive da mensa' | 'Olio'; steps: Array<{ key: string; label: string; icon: string; processes: string[]; launch?: ProcessCode; stock?: (l: LotDto) => boolean }> }> = [
  { line: 'Olive da mensa', steps: [
    { key: 'in', label: 'Ricezione', icon: 'M3 8h18v12H3z M3 8l3-4h12l3 4 M8 12h8', processes: ['transfer'], stock: (l) => l.productCode === 'olive_fresh' && l.categoryCode === null },
    { key: 'cal', label: 'Crivellatura', icon: 'M4 6h16 M6 10h12 M8 14h8 M10 18h4', processes: ['calibration'], launch: 'calibration', stock: (l) => l.productCode === 'olive_fresh' && !!l.categoryCode && l.categoryCode !== 'oil' },
    { key: 'trt', label: 'Trattamento e maturazione', icon: 'M7 3h10v4l2 3v11H5V10l2-3z M5 13h14', processes: ['table_load', 'treatment_do', 'treatment_sv', 'debittering', 'fermentation'], launch: 'table_load', stock: (l) => ['olive_dolcificata', 'olive_sivigliana', 'olive_debittered'].includes(l.productCode) },
    { key: 'fin', label: 'Lavorazioni finali', icon: 'M12 3v4 M5 9l3 2 M19 9l-3 2 M12 21a6 6 0 1 0 0-12 6 6 0 0 0 0 12z', processes: ['crushing', 'pitting', 'pate', 'seasoning'], stock: (l) => ['olive_schiacciate', 'olive_pitted', 'pate_base', 'olive_condite'].includes(l.productCode) },
    { key: 'pack', label: 'Confezionamento', icon: 'M7 4h10v3H7z M6 7h12v13H6z M9 12h6', processes: ['jarring', 'traying', 'bucketing', 'olive_drumming'], stock: (l) => l.unit === 'unit' && !l.productCode.startsWith('pkg_') && !l.productCode.startsWith('oil') },
  ] },
  { line: 'Olio', steps: [
    { key: 'oin', label: 'Olive da olio', icon: 'M3 8h18v12H3z M3 8l3-4h12l3 4', processes: [], stock: (l) => l.productCode === 'olive_fresh' && l.categoryCode === 'oil' },
    { key: 'mill', label: 'Molitura', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7v10 M7 12h10', processes: ['milling'], launch: 'milling' },
    { key: 'silo', label: 'Silos inox', icon: 'M8 3h8v18H8z M8 8h8', processes: [], stock: (l) => l.productCode === 'oil_bulk' },
    { key: 'bott', label: 'Imbottigliamento', icon: 'M10 3h4v4l2 3v11H8V10l2-3z', processes: ['bottling', 'oil_drumming', 'ibc_filling'], launch: 'bottling', stock: (l) => l.productCode.startsWith('oil_') && l.productCode !== 'oil_bulk' && l.unit === 'unit' },
  ] },
];
function FlowBar({ facilities, lots, onLaunch }: { facilities: FacilityDto[]; lots: LotDto[]; onLaunch: (p: ProcessCode) => void }) {
  const running: Record<string, number> = {};
  for (const f of facilities) {
    for (const m of f.machines) if (m.activeOperation && m.activeOperation.role === 'main') running[m.activeOperation.type] = (running[m.activeOperation.type] ?? 0) + 1;
    for (const c of [...f.containers.tanks, ...f.containers.drums]) if (c.job) running[c.job.phase] = (running[c.job.phase] ?? 0) + 1;
  }
  const operational = facilities.some((f) => f.status === 'operational');
  return (
    <section className="flowbar" aria-label="Filiera dello stabilimento">
      {FLOW.map((row) => (
        <div key={row.line} className="flow-row">
          <span className="flow-line">{row.line}</span>
          <ol>
            {row.steps.map((st, i) => {
              const active = st.processes.reduce((s, p) => s + (running[p] ?? 0), 0);
              const stockQty = st.stock ? lots.filter(st.stock).reduce((s, l) => s + Number(l.quantityKg), 0) : 0;
              const unit = st.key === 'silo' ? 'l' : st.key === 'pack' || st.key === 'bott' ? 'pz' : 'kg';
              const content = (
                <>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={st.icon} /></svg>
                  <span className="flow-label">{st.label}</span>
                  <small className="num">{active > 0 ? `${active} in corso` : stockQty > 0 ? `${Math.round(stockQty).toLocaleString('it-IT')} ${unit}` : '—'}</small>
                </>
              );
              return (
                <li key={st.key} data-active={active > 0 || undefined} data-stock={stockQty > 0 || undefined}>
                  {i > 0 && <span className="flow-arrow" aria-hidden="true">→</span>}
                  {st.launch && operational ? <button onClick={() => onLaunch(st.launch!)} title={`Avvia: ${st.label}`}>{content}</button> : <div>{content}</div>}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </section>
  );
}

/**
 * v3.5.1 §8.3–8.4 — ordini commerciali di produzione: dalla base matura al prodotto scelto con un solo
 * avvio. Il confezionamento è facoltativo (decisione del proprietario): senza, resta sfuso e si confeziona
 * poi con un ordine autonomo. Anteprima del server: preventivo reale della prima fase e rese delle successive.
 */
const ORDER_OPTIONS: Array<{ code: string; base: string; label: string; output: string }> = [
  { code: 'do_whole', base: 'olive_dolcificata', label: 'Dolcificate intere (solo confezionamento)', output: 'olive_dolcificata' },
  { code: 'do_crushed', base: 'olive_dolcificata', label: 'Dolcificate schiacciate', output: 'olive_schiacciate' },
  { code: 'sv_whole', base: 'olive_sivigliana', label: 'Sivigliana intera (solo confezionamento)', output: 'olive_sivigliana' },
  { code: 'sv_pitted', base: 'olive_sivigliana', label: 'Sivigliana denocciolata', output: 'olive_pitted' },
  { code: 'sv_seasoned', base: 'olive_sivigliana', label: 'Sivigliana denocciolata condita', output: 'olive_condite' },
  { code: 'sv_pate', base: 'olive_sivigliana', label: 'Patè di sivigliana', output: 'pate_base' },
];
function OrdersPanel({ lots, catalog, revision, onDone, onError }: { lots: LotDto[]; catalog: IndustryCatalog; revision: number; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [orders, setOrders] = useState<ProductionOrderDto[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => { industryApi.orders().then((r) => setOrders(r.orders)).catch(() => setOrders([])); }, [revision]);
  const bases = lots.filter((l) => (l.productCode === 'olive_dolcificata' || l.productCode === 'olive_sivigliana') && Number(l.quantityKg) - Number(l.reservedKg) > 0.001);
  const STATUS: Record<string, string> = { running: 'In corso', paused: 'In pausa', completed: 'Completato', cancelled: 'Annullato' };
  return (
    <section className="panel" aria-labelledby="orders-h">
      <div className="page-head"><h2 id="orders-h">Ordini di produzione</h2>
        <button className="btn btn-small" disabled={bases.length === 0} onClick={() => setOpen(true)} title={bases.length === 0 ? 'Serve una base dolcificata o sivigliana matura' : undefined}>Nuovo ordine</button></div>
      <p className="small muted">Un solo avvio dalla base matura al prodotto: il server concatena schiacciatura o denocciolatura, condimento o patè ed eventuale confezionamento. Il confezionamento si può anche scegliere dopo.</p>
      {orders.length > 0 && (
        <div className="table-wrap flat"><table>
          <thead><tr><th scope="col">Ordine</th><th scope="col">Fasi</th><th scope="col">Stato</th><th scope="col" /></tr></thead>
          <tbody>{orders.slice(0, 8).map((o) => (
            <tr key={o.id}>
              <td>{o.name}</td>
              <td className="small">{o.steps.map((st, k) => <span key={k} className={`step-chip ${st.status}`}>{st.name}</span>)}</td>
              <td><span className={`status ${o.status === 'completed' ? 'ok' : o.status === 'paused' ? 'warn' : ''}`}>{STATUS[o.status]}</span>{o.pauseReason && <div className="hint warn">{o.pauseReason}</div>}</td>
              <td>{o.status === 'paused' && <button className="btn btn-quiet btn-small" onClick={async () => {
                try { await industryApi.resumeOrder(o.id, newIdempotencyKey()); onDone('Ordine ripreso'); } catch (e) { onError(errorText(e)); }
              }}>Riprendi</button>}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {open && <OrderDialog bases={bases} catalog={catalog} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); onDone(m); }} />}
    </section>
  );
}

function OrderDialog({ bases, catalog, onClose, onDone }: { bases: LotDto[]; catalog: IndustryCatalog; onClose: () => void; onDone: (m: string) => void }) {
  const [lotId, setLotId] = useState(bases[0]?.id ?? '');
  const lot = bases.find((l) => l.id === lotId);
  const options = ORDER_OPTIONS.filter((o) => o.base === lot?.productCode);
  const [recipe, setRecipe] = useState(options.find((o) => !o.code.endsWith('whole'))?.code ?? options[0]?.code ?? '');
  const opt = ORDER_OPTIONS.find((o) => o.code === recipe) ?? options[0];
  const [withPack, setWithPack] = useState(false);
  const formats = Object.entries(catalog.packingFormats).filter(([, f]) => f.input === opt?.output);
  const [format, setFormat] = useState('');
  const [mode, setMode] = useState<'machine' | 'manual' | 'contractor'>('machine');
  const [units, setUnits] = useState('');
  const [kg, setKg] = useState('');
  const [quote, setQuote] = useState<ProductionOrderQuote | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mustPack = !!opt?.code.endsWith('whole');
  const packing = withPack || mustPack;
  const fmt = format || formats[0]?.[0] || '';
  const body = useMemo(() => ({ recipe: opt?.code, lotIds: lotId ? [lotId] : [], ...(kg ? { quantity: Number(kg.replace(',', '.')) } : {}),
    pack: packing && fmt ? { format: fmt, mode, ...(units ? { quantity: Number(units) } : {}) } : null }), [opt?.code, lotId, kg, packing, fmt, mode, units]);
  const key = useMemo(() => newIdempotencyKey(), [body]);
  useEffect(() => {
    if (!body.recipe || !lotId) return;
    const t = setTimeout(() => { industryApi.orderQuote(body).then((q) => { setQuote(q); setErr(null); }).catch((e) => { setQuote(null); setErr(errorText(e)); }); }, 250);
    return () => clearTimeout(t);
  }, [body, lotId]);
  return (
    <Dialog title="Nuovo ordine di produzione" onClose={() => !busy && onClose()} footer={<>
      <button className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button>
      <button className="btn" disabled={busy || !quote} onClick={async () => {
        setBusy(true); setErr(null);
        try { await industryApi.startOrder(body, key); onDone(`Ordine avviato: ${opt?.label}${packing ? ', con confezionamento' : ', sfuso'}.`); }
        catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
      }}>{busy ? 'Avvio…' : 'Avvia ordine'}</button></>}>
      <div className="field"><label htmlFor="o-lot">Base matura</label>
        <select id="o-lot" value={lotId} onChange={(e) => setLotId(e.target.value)}>
          {bases.map((l) => <option key={l.id} value={l.id}>{l.productCode === 'olive_dolcificata' ? 'Dolcificata' : 'Sivigliana'}{l.categoryCode ? `, ${CATEGORY_SHORT[l.categoryCode] ?? l.categoryCode}` : ''}: {formatQty(Number(l.quantityKg) - Number(l.reservedKg), 'kg')}</option>)}
        </select></div>
      <div className="field"><label htmlFor="o-rec">Prodotto</label>
        <select id="o-rec" value={opt?.code ?? ''} onChange={(e) => setRecipe(e.target.value)}>{options.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}</select></div>
      <div className="field"><label htmlFor="o-kg">Base da usare (kg, vuoto = tutta o calcolata dalle confezioni)</label>
        <input id="o-kg" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} /></div>
      {!mustPack && <label className="check"><input type="checkbox" checked={withPack} onChange={(e) => setWithPack(e.target.checked)} /> Confeziona nello stesso ordine (facoltativo)</label>}
      {packing && (
        <div className="controls">
          <div className="field"><label htmlFor="o-fmt">Formato</label>
            <select id="o-fmt" value={fmt} onChange={(e) => setFormat(e.target.value)}>{formats.map(([c, f]) => <option key={c} value={c}>{f.format}</option>)}</select></div>
          <div className="field"><label htmlFor="o-mode">Come</label>
            <select id="o-mode" value={mode} onChange={(e) => setMode(e.target.value as 'machine')}><option value="machine">Linea propria</option><option value="manual">Banco manuale</option><option value="contractor">Contoterzi</option></select></div>
          <div className="field"><label htmlFor="o-units">Confezioni (vuoto = tutto)</label><input id="o-units" inputMode="numeric" value={units} onChange={(e) => setUnits(e.target.value.replace(/\D/g, ''))} /></div>
        </div>
      )}
      {quote && (
        <ol className="order-steps">
          {quote.steps.map((st, k) => (
            <li key={k}><b>{st.name}</b> <span className="muted small">{formatQty(st.inputQuantity, k === quote.steps.length - 1 && packing ? 'kg' : 'kg')} in ingresso{st.expectedOutput !== null ? ` → ${formatQty(st.expectedOutput, 'kg')} attesi` : ''}{st.quoted ? `, preventivo ${formatEuro(quote.firstStep.estimate, { cents: true })}` : ''}</span></li>
          ))}
        </ol>
      )}
      {quote && <p className="hint">{quote.note}</p>}
      {err && <div className="error-box" role="alert">{err}</div>}
    </Dialog>
  );
}

/** M9: vista d'insieme della linea (sprite di servizio) solo se lo stabilimento ha davvero quelle macchine. */
const OIL_LINE = ['micro_mill', 'washer', 'oil_crusher', 'malaxer', 'decanter', 'separator'];
const TABLE_LINE = ['calibrator', 'crusher', 'pitter', 'grinder', 'mixer'];
function LineFigures({ f }: { f: FacilityDto }) {
  const lines = [
    { sprite: SPRITES.LN01, title: 'Linea olio', codes: OIL_LINE },
    { sprite: SPRITES.LN02, title: 'Linea olive da mensa', codes: TABLE_LINE },
  ].map((l) => ({ ...l, machines: f.machines.filter((m) => l.codes.includes(m.code)) })).filter((l) => l.machines.length > 0);
  if (!lines.length) return null;
  return (
    <div className="line-figs">
      {lines.map((l) => (
        <figure key={l.title} className="line-fig">
          <img src={l.sprite.file} alt={l.sprite.note} loading="lazy" />
          <figcaption className="small">
            <b>{l.title}</b>: {l.machines.map((m) => `${m.name} ${m.size}${m.activeOperation ? ' (in lavoro)' : m.state === 'broken' ? ' (guasta)' : ''}`).join(', ')}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
