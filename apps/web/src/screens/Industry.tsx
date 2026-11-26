import type { CompanyDto, WorldStateDto } from '@olive/shared';
import { useEffect, useMemo, useState } from 'react';
import { Dialog, errorText, Meter } from '../components/Ui';
import { PlantView } from '../components/PlantView';
import {
  commerceApi, farmApi, industryApi, newIdempotencyKey, type FacilityDto, type FacilityQuote, type IndustryCatalog, type MaintenanceOptions, type GrowerOffer, type LocationDto, type LotDto,
  type ProcessCode, type ProcessQuote, type ProcessRequest,
} from '../lib/api';
import { CATEGORY_SHORT, formatCountdown, formatDateTime, formatEuro, formatQty } from '../lib/format';

/** Regole §9 replicate solo per mostrare l'ingombro prima della conferma: il server ricalcola e decide. */
const FOOTPRINT = 1.35;
const TECH_M2 = 20;
const variantOf = (cat: IndustryCatalog, code: string, size: string) => cat.machines.find((m) => m.code === code)?.variants.find((v) => v.size === size);
const areaOf = (cat: IndustryCatalog, refs: Array<{ code: string; size: string }>, storageM2: number) =>
  Math.ceil(refs.reduce((s, r) => s + (variantOf(cat, r.code, r.size)?.footprintM2 ?? 0), 0) * FOOTPRINT + TECH_M2 + storageM2);

export const PROCESS_LABELS: Record<ProcessCode, string> = {
  calibration: 'Crivellatura', milling: 'Molitura', crushing: 'Schiacciatura', debittering: 'Deamarizzazione', fermentation: 'Fermentazione',
  pitting: 'Denocciolatura', pate: 'Patè', seasoning: 'Condimento', bottling: 'Imbottigliamento', jarring: 'Invasettamento', transfer: 'Trasporto',
  traying: 'Vaschette', bucketing: 'Secchielli', olive_drumming: 'Fusti di olive', oil_drumming: 'Fusti e taniche d’olio', ibc_filling: 'IBC d’olio',
};
/** Processi di confezionamento: formato, packaging e (per bottiglie, vasetti e vaschette) cartoni. */
export const PACKING: ProcessCode[] = ['bottling', 'jarring', 'traying', 'bucketing', 'olive_drumming', 'oil_drumming', 'ibc_filling'];
const OLIVE_PACKABLE = ['olive_sivigliana', 'olive_schiacciate', 'olive_pitted', 'olive_condite'];

const TABLE_CAL = (l: LotDto) => !!l.categoryCode && l.categoryCode !== 'oil';
const JARRABLE = ['olive_sivigliana', 'olive_schiacciate', 'olive_pitted', 'olive_condite', 'pate_base'];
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
function MaintenanceControl({ assetId, disabled, onDone, onError }: { assetId: string; disabled: boolean; onDone: (m: string) => void; onError: (m: string) => void }) {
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
    case 'debittering': return ['olive_fresh', 'olive_crushed'].includes(l.productCode) && TABLE_CAL(l) && l.locationType === 'facility_warehouse';
    case 'fermentation': return ['olive_debittered', 'olive_crushed_treated'].includes(l.productCode) && l.attributes.conforming !== false;
    case 'crushing': return l.productCode === 'olive_fresh' && TABLE_CAL(l) && l.locationType === 'facility_warehouse';
    case 'pitting': return l.productCode === 'olive_sivigliana' && l.attributes.conforming !== false && l.locationType === 'facility_warehouse';
    case 'pate': return l.productCode === 'olive_pitted' && l.locationType === 'facility_warehouse';
    case 'seasoning': return ['olive_sivigliana', 'olive_schiacciate', 'olive_pitted'].includes(l.productCode) && l.attributes.conforming !== false && l.locationType === 'facility_warehouse';
    case 'bottling': case 'oil_drumming': case 'ibc_filling': return l.productCode === 'oil_bulk' && ['evo', 'virgin'].includes(String(l.attributes.oilClass));
    case 'jarring': return JARRABLE.includes(l.productCode) && l.attributes.conforming !== false && l.locationType === 'facility_warehouse';
    case 'traying': case 'bucketing': case 'olive_drumming':
      return OLIVE_PACKABLE.includes(l.productCode) && l.attributes.conforming !== false && l.locationType === 'facility_warehouse';
    case 'transfer': return l.unit === 'kg';
  }
}

/** Processo suggerito per un lotto (il giocatore può sempre cambiarlo). */
export function suggestedProcess(l: LotDto): ProcessCode {
  if (l.productCode === 'olive_fresh' && l.categoryCode === null) return 'calibration';
  if (l.productCode === 'olive_fresh' && l.locationType === 'field_buffer') return 'transfer';
  if (l.productCode === 'olive_fresh') return 'milling';
  if (l.productCode === 'olive_debittered' || l.productCode === 'olive_crushed_treated') return 'fermentation';
  if (l.productCode === 'olive_crushed') return 'debittering';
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
  const [launch, setLaunch] = useState<{ facilityId?: string; process?: ProcessCode } | null>(null);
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
        <div><h1>Industria</h1><p>Stabilimenti dimensionati in m², macchine reali e lavorazioni a tick di 20 minuti. Lotti, rese e costi seguono le olive dal campo alla bottiglia.</p></div>
        {facilities.some((f) => f.status === 'operational') && <button className="btn" onClick={() => setLaunch({})}>Avvia lavorazione</button>}
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <RecipeBook catalog={catalog} />
      <div className="industry">
        <div className="facility-list">
          {facilities.length === 0 && (
            <div className="panel"><b>Nessuno stabilimento</b>
              <p className="muted small">Senza stabilimento puoi già far crivellare le olive da un contoterzista e venderle per calibro. Per molire o trasformare in olive da mensa serve uno stabilimento alimentare con le macchine.</p></div>
          )}
          {facilities.map((f) => (
            <FacilityCard key={f.id} f={f} catalog={catalog} lots={lots} serverNow={serverNow} timezone={timezone}
              onLaunch={(process) => setLaunch({ facilityId: f.id, process })} onDone={done} onError={setError} />
          ))}
        </div>
        <div className="industry-side">
          <GrowersPanel facilities={facilities} lots={lots} timezone={timezone} revision={revision} onDone={done} onError={setError}
            onCalibrate={() => setLaunch({ process: 'calibration' })} />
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

/** Ricettario: per ogni lavorazione cosa entra, con quali macchine, cosa esce, rese, tempi e costi dal catalogo. */
const RECIPES: Array<{ code: string; input: string; output: string; note?: string }> = [
  { code: 'calibration', input: 'Olive da mensa non calibrate (raccolta per mensa o conferimento dei produttori)', output: 'Un lotto per ogni calibro, a massa invariata' },
  { code: 'milling', input: 'Olive fresche di qualsiasi calibro o da olio, nel magazzino dello stabilimento; un silos vuoto', output: 'Olio sfuso nel silos: litri = kg × resa della cultivar ÷ 0,915; EVO da qualità 65, vergine da 50' },
  { code: 'debittering', input: 'Olive da mensa calibrate, intere o schiacciate; un calibro per vasca', output: 'Olive deamarizzate (95% della massa)' },
  { code: 'fermentation', input: 'Olive deamarizzate, intere o schiacciate', output: 'Intere: sivigliana (85% delle fresche). Schiacciate: schiacciate pronte (88% delle fresche)' },
  { code: 'crushing', input: 'Olive fresche calibrate', output: 'Olive schiacciate (massa invariata), da deamarizzare e maturare' },
  { code: 'pitting', input: 'Olive alla sivigliana', output: 'Olive denocciolate (82%)' },
  { code: 'pate', input: 'Olive denocciolate + olio EVO sfuso nello stesso stabilimento', output: 'Base patè: 96% delle olive più la massa dell’olio' },
  { code: 'seasoning', input: 'Sivigliana, schiacciate o denocciolate + olio EVO sfuso', output: 'Olive condite (stessa massa sgocciolata)' },
  { code: 'bottling', input: 'Olio EVO o vergine nel silos + bottiglie o lattine vuote del formato + cartoni da 6 o 12 per le bottiglie', output: 'Bottiglie in cartone o lattine (il residuo resta nel silos)', note: 'bottiglie: incartonatrice o incartonamento a mano' },
  { code: 'jarring', input: 'Olive trattate o base patè + vasetti vuoti del formato + cartoni da 12 o 24', output: 'Vasetti pieni in cartone', note: 'il patè richiede anche il pastorizzatore; incartonatrice o incartonamento a mano' },
  { code: 'traying', input: 'Olive trattate (sivigliana, schiacciate, denocciolate, condite) + vaschette vuote + cartoni da 12 o 24', output: 'Vaschette termosigillate da 300 o 500 g in cartone', note: 'incartonatrice o incartonamento a mano' },
  { code: 'bucketing', input: 'Olive trattate + secchielli vuoti da 5, 10 o 15 kg', output: 'Secchielli chiusi per la ristorazione' },
  { code: 'olive_drumming', input: 'Olive trattate + fusti vuoti da 50 a 250 kg', output: 'Fusti di olive (sgocciolato 70% del nominale) per grossisti e industria' },
  { code: 'oil_drumming', input: 'Olio EVO o vergine nel silos + taniche da 10/25 l o fusti da 50/100/200 l', output: 'Taniche e fusti d’olio', note: 'taniche € 0,35 a confezione' },
  { code: 'ibc_filling', input: 'Olio EVO o vergine nel silos + IBC vuote da 1.000 l', output: 'Cisternette IBC d’olio' },
  { code: 'transfer', input: 'Lotti sfusi a peso', output: 'Gli stessi lotti nella destinazione scelta', note: 'contoterzi a tariffa per distanza' },
];

function RecipeBook({ catalog }: { catalog: IndustryCatalog }) {
  const machineName = (c: string) => catalog.machines.find((m) => m.code === c)?.name ?? c;
  const unitLabel = (u?: string) => (u === 'unit' ? 'unità' : u ?? 'kg');
  return (
    <details className="panel recipes">
      <summary><b>Ricettario</b> <span className="muted small">cosa serve per ogni lavorazione</span></summary>
      <table className="recipe-table">
        <thead><tr><th>Lavorazione</th><th>Cosa entra</th><th>Macchine</th><th>Cosa esce</th><th>Tempo</th><th>Costo</th></tr></thead>
        <tbody>
          {RECIPES.map((r) => {
            const p = catalog.processes[r.code];
            if (!p) return null;
            const main = p.machines.length > 1
              ? p.machines.map((m) => [machineName(m), ...(p.lineRequires?.[m] ?? []).map(machineName)].join(' + ')).join(' oppure ')
              : p.machine ? [p.machine, ...p.requires].map(machineName).join(' + ') : 'Nessuna (contoterzi)';
            const machines = r.code === 'calibration' ? `${main} oppure contoterzi (€ ${p.contractor?.pricePerKg.replace('.', ',')}/kg)` : main;
            const time = r.code === 'transfer' ? 'Secondo la distanza' : p.batchHours ? `Ciclo di ${p.batchHours} h${p.crushedBatchHours ? ` (schiacciate ${p.crushedBatchHours} h)` : ''}` : 'Secondo la capacità della macchina';
            const cost = p.labor && p.other ? `€ ${(Number(p.labor) + Number(p.other)).toFixed(3).replace('.', ',')}/${unitLabel(p.inputUnit)}` : 'Tariffa di trasporto';
            const extra = [p.minQuality ? `qualità minima ${p.minQuality}` : null, p.oilLitresPerKg ? `${p.oilLitresPerKg.replace('.', ',')} l d’olio per kg` : null,
              p.pasteurizationPerUnit ? `pastorizzazione € ${p.pasteurizationPerUnit.replace('.', ',')}/vasetto` : null, r.note ?? null].filter(Boolean).join('; ');
            const cost2 = p.inputUnit === 'unit' ? cost.replace('/unità', '/confezione') : cost;
            return (
              <tr key={r.code}>
                <th scope="row">{p.name}</th>
                <td>{r.input}{extra && <span className="small muted"> ({extra})</span>}</td>
                <td>{machines}</td>
                <td>{r.output}</td>
                <td className="small">{time}</td>
                <td className="small num">{cost2}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted">Costi di manodopera ed energia della taglia M, prima dell’indice salari regionale e del segmento. Le olive fresche alla prima lavorazione pagano anche il lavaggio (€ {(Number(catalog.washing.labor) + Number(catalog.washing.other)).toFixed(3).replace('.', ',')}/kg). A ogni avvio si aggiunge il costo di avvio delle macchine della linea.</p>
    </details>
  );
}

/** Conferimento dai produttori della zona: olive non calibrate in magazzino, pagate per calibro dopo la crivellatura. */
function GrowersPanel({ facilities, lots, timezone, revision, onDone, onError, onCalibrate }: {
  facilities: FacilityDto[]; lots: LotDto[]; timezone: string; revision: number; onDone: (m: string) => void; onError: (m: string) => void; onCalibrate: () => void;
}) {
  const [offer, setOffer] = useState<GrowerOffer | null>(null);
  const [facilityId, setFacility] = useState('');
  const [kg, setKg] = useState(2000);
  const [busy, setBusy] = useState(false);
  useEffect(() => { industryApi.growerOffer().then(setOffer).catch(() => setOffer(null)); }, [revision]);
  const usable = facilities.filter((f) => f.status === 'operational' && f.warehouse);
  const fid = facilityId || usable[0]?.id || '';
  const consigned = lots.filter((l) => (l.attributes as Record<string, unknown>).consignment);
  if (!offer) return null;
  const free = usable.find((f) => f.id === fid)?.warehouse;
  const estimate = Number(offer.avgPricePerKg) * kg;
  return (
    <section className="panel growers" aria-label="Olive dai produttori della zona">
      <h3>Olive dai produttori della zona</h3>
      <p className="small muted">I contadini portano olive da mensa non calibrate nel tuo magazzino. Le crivelli tu (o un contoterzista) e le paghi calibro per calibro al prezzo fissato alla consegna: così hai tutte le pezzature. Qualità {offer.quality}, prezzo = quotazione × {String(offer.qualityFactor).replace('.', ',')}.</p>
      {offer.open ? (
        <>
          <table className="small recipe-table">
            <thead><tr><th>Calibro</th><th>Quota</th><th>€/kg</th></tr></thead>
            <tbody>{offer.calibres.filter((c) => c.share > 0).map((c) => (
              <tr key={c.code}><td>{c.name}</td><td className="num">{(c.share * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%</td><td className="num">{Number(c.price).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>
            ))}</tbody>
          </table>
          <p className="small">Disponibili {formatQty(offer.availableKg, 'kg')}; conferimenti fino a {formatDateTime(offer.window.to, timezone)}.</p>
          {usable.length === 0 ? <p className="small bad">Serve uno stabilimento operativo con magazzino.</p> : (
            <div className="inline-action">
              <label htmlFor="gr-f" className="sr-only">Stabilimento</label>
              <select id="gr-f" value={fid} onChange={(e) => setFacility(e.target.value)}>{usable.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
              <label htmlFor="gr-kg" className="sr-only">Chilogrammi</label>
              <input id="gr-kg" type="number" min={100} step={100} value={kg} onChange={(e) => setKg(Number(e.target.value))} style={{ width: '7rem' }} />
              <button className="btn btn-small" disabled={busy || !(kg > 0)} onClick={async () => {
                setBusy(true);
                try { const r = await industryApi.growerDelivery(fid, kg, newIdempotencyKey()); onDone(`${formatQty(r.kg, 'kg')} consegnati in magazzino. Alla crivellatura pagherai circa ${formatEuro(r.estimate, { cents: true })} (cassa già impegnata).`); }
                catch (e) { onError(errorText(e)); } finally { setBusy(false); }
              }}>Fai conferire</button>
            </div>
          )}
          {free && <p className="small muted">Magazzino: {formatQty(free.capacityKg - free.usedKg, 'kg')} liberi. Spesa stimata {formatEuro(estimate.toFixed(2), { cents: true })}.</p>}
        </>
      ) : <p className="small muted">{offer.reason}</p>}
      {consigned.length > 0 && (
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
      )}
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
  const fullLine = areaOf(catalog, ['micro_mill', 'oil_silo', 'oil_silo', 'calibrator', 'treatment_tank', 'fermentation_tank', 'bottler', 'capper_labeler']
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
        {type.food ? ` Una linea completa olio e mensa in taglia M (microfrantoio, 2 silos, calibratrice, 2 vasche, imbottigliatrice e tappatrice) con ${storage} m² di magazzino richiede ${fullLine} m².` : ' Questo fabbricato non può ospitare macchine a contatto con alimenti.'}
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
  onLaunch: (p?: ProcessCode) => void; onDone: (m: string) => void; onError: (m: string) => void;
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
      {f.warehouse && <p className="small muted">Magazzino {formatQty(f.warehouse.usedKg, 'kg')} su {formatQty(f.warehouse.capacityKg, 'kg')}; packaging vuoto: <b className="num">{packUnits.toLocaleString('it-IT')}</b> confezioni.</p>}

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
          <div className="inline-action">
            <label htmlFor={`pc-${f.id}`} className="sr-only">Tipo di packaging</label>
            <select id={`pc-${f.id}`} value={packCode || buyable[0]!.code} onChange={(e) => setPackCode(e.target.value)}>
              {buyable.map((p) => <option key={p.code} value={p.code}>{p.name}: € {p.price.replace('.', ',')}</option>)}
            </select>
            <label htmlFor={`p-${f.id}`} className="sr-only">Numero di confezioni</label>
            <input id={`p-${f.id}`} type="number" min={1} step={50} value={units} onChange={(e) => setUnits(Number(e.target.value))} style={{ width: '7rem' }} />
            <button className="btn btn-quiet btn-small" disabled={!operational || busy || !(units > 0)} onClick={() => run(async () => {
              const r = await industryApi.packaging(f.id, { code: packCode || buyable[0]!.code, units }, newIdempotencyKey());
              return `${r.units.toLocaleString('it-IT')} confezioni vuote consegnate: ${formatEuro(r.cost, { cents: true })}.`;
            })}>Acquista</button>
          </div>
        )}
        {operational && <button className="btn btn-quiet btn-small" onClick={() => onLaunch()}>Avvia lavorazione qui</button>}
      </div>
    </article>
  );
}

/** Avvio di un processo: scelta di lotti, macchina e destinazione, con preventivo del server prima della conferma. */
export function ProcessDialog({ lots, facilities, locations, initial, onClose, onDone }: {
  lots: LotDto[]; facilities: FacilityDto[]; locations: LocationDto[];
  initial: { facilityId?: string; process?: ProcessCode; lotIds?: string[] }; onClose: () => void; onDone: (m: string) => void;
}) {
  const [process, setProcess] = useState<ProcessCode>(initial.process ?? 'calibration');
  const [selected, setSelected] = useState<string[]>(initial.lotIds ?? []);
  const operational = facilities.filter((f) => f.status === 'operational');
  const machinesFor = (p: ProcessCode) => operational.flatMap((f) => f.machines.filter((m) => m.processes.includes(p)).map((m) => ({ ...m, facility: f })));
  const machineOptions = machinesFor(process);
  const [machineId, setMachineId] = useState('');
  const [siloId, setSiloId] = useState('');
  const [destId, setDestId] = useState('');
  const [qty, setQty] = useState('');
  const [quote, setQuote] = useState<ProcessQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [skuId, setSkuId] = useState('');
  const [skus, setSkus] = useState<Array<{ id: string; productCode: string; label: string }>>([]);
  const [segment, setSegment] = useState('standard');
  const [format, setFormat] = useState('');
  const [oilLotId, setOilLotId] = useState('');
  const [catalog, setCatalog] = useState<IndustryCatalog | null>(null);
  useEffect(() => { industryApi.catalog().then(setCatalog).catch(() => undefined); }, []);
  useEffect(() => {
    if (!PACKING.includes(process) || skus.length) return;
    commerceApi.marketing().then((m) => setSkus(m.brands.flatMap((b) => b.skus.map((s) => ({ id: s.id, productCode: s.productCode, label: `${b.name}: ${s.name} (packaging ${s.tier})` }))))).catch(() => undefined);
  }, [process]); // eslint-disable-line react-hooks/exhaustive-deps

  const machine = machineOptions.find((m) => m.id === machineId);
  const facility = machine?.facility;
  // Lotti ammessi: per i processi in stabilimento, solo quelli già nello stabilimento della macchina.
  const inFacility = (l: LotDto) => !facility || l.locationId === facility.warehouse?.id || facility.silos.some((s) => s.id === l.locationId);
  const needsFacilityLots = ['milling', 'debittering', 'fermentation', 'crushing', 'pitting', 'pate', ...PACKING].includes(process) || (process === 'calibration' && !!machine);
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
  const segmented = !['calibration', 'transfer'].includes(process);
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
  const req: ProcessRequest | null = selected.length === 0 ? null : {
    process, lotIds: selected, ...(machineId ? { machineId } : {}), ...(process === 'milling' && siloId ? { outputLocationId: siloId } : {}),
    ...(process === 'transfer' && destId ? { destinationLocationId: destId } : {}), ...(parsedQty && parsedQty > 0 ? { quantity: parsedQty } : {}),
    ...(packing && skuId && skuOptions.some((x) => x.id === skuId) ? { skuId } : {}),
    ...(packing && outputProduct ? { format: outputProduct } : {}),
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

      {process !== 'transfer' && (
        <div className="field"><label htmlFor="p-mach">Esegue</label>
          <select id="p-mach" value={machineId} onChange={(e) => setMachineId(e.target.value)}>
            {process === 'calibration' && <option value="">Contoterzista in loco (tariffa e capacità nel preventivo)</option>}
            {process !== 'calibration' && machineOptions.length === 0 && <option value="">Nessuna macchina installata</option>}
            {machineOptions.map((m) => <option key={m.id} value={m.id} disabled={!!m.activeOperation || m.state !== 'ready' || m.condition < 20}>{m.name} — {m.facility.name}{m.activeOperation ? ' (occupata)' : m.state !== 'ready' ? ` (${MACHINE_STATE[m.state]?.toLowerCase()})` : m.condition < 20 ? ' (da manutenere)' : ` (stato ${Math.round(m.condition)}%)`}</option>)}
          </select></div>
      )}

      <fieldset className="lot-pick">
        <legend>{multi ? 'Lotti (anche più di uno: si lavorano insieme nell’ordine scelto)' : 'Lotto'}</legend>
        {candidates.length === 0 && <p className="small muted">{needsFacilityLots && facility ? `Nessun lotto idoneo nel magazzino di ${facility.name}. Trasporta prima le olive nello stabilimento.` : 'Nessun lotto idoneo in magazzino.'}</p>}
        {candidates.map((l) => (
          <label key={l.id} className="lot-option">
            <input type={multi ? 'checkbox' : 'radio'} name="lot" checked={selected.includes(l.id)} onChange={() => toggle(l.id)} />
            <span>{lotLabel(l)}</span>
            {multi && selected.includes(l.id) && <b className="num small">#{selected.indexOf(l.id) + 1}</b>}
          </label>
        ))}
      </fieldset>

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
          </select></div>
      )}
      {segmented && catalog && (
        <div className="field"><label htmlFor="p-seg">Segmento di lavorazione</label>
          <select id="p-seg" value={segment} onChange={(e) => setSegment(e.target.value)}>
            {Object.entries(catalog.processingSegments).map(([code, sg]) => <option key={code} value={code}>{sg.name} (qualità ≥ {sg.minQuality})</option>)}
          </select>
          {catalog.processingSegments[segment] && <span className="small muted">Costo ×{catalog.processingSegments[segment]!.costFactor.replace('.', ',')}, capacità ×{catalog.processingSegments[segment]!.capacityFactor.replace('.', ',')}, qualità in uscita {String(catalog.processingSegments[segment]!.qualityDelta).replace('.', ',')} punti</span>}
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
            {formats.map(([code, f]) => <option key={code} value={code}>{f.format} ({f.perUnitLabel}){f.carton ? `, cartoni da ${f.carton.per}` : ''}</option>)}
          </select></div>
      )}
      {packing && (
        <div className="field"><label htmlFor="p-sku">Referenza</label>
          <select id="p-sku" value={skuId} onChange={(e) => setSkuId(e.target.value)}>
            <option value="">Senza marchio, packaging della fascia del segmento</option>
            {skuOptions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select></div>
      )}
      <div className="field"><label htmlFor="p-qty">Quantità ({quote?.unit === 'unit' ? PACK_LABEL[process] ?? 'unità' : 'kg'}; vuoto = massimo)</label>
        <input id="p-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={quote ? quote.maxQuantity.toLocaleString('it-IT') : ''} /></div>

      {quote && (
        <dl className="kv">
          <dt>Quantità</dt><dd className="num">{formatQty(quote.quantity, quote.unit)} (max {formatQty(quote.maxQuantity, quote.unit)})</dd>
          <dt>{quote.batch ? 'Ciclo' : 'Capacità'}</dt><dd className="num">{quote.batch ? `${hours.toLocaleString('it-IT')} h, l’output esce solo a fine ciclo` : `${quote.capacityPerHour.toLocaleString('it-IT')} ${quote.unit === 'unit' ? PACK_LABEL[process] ?? 'unità' : 'kg'}/h, circa ${hours.toLocaleString('it-IT', { maximumFractionDigits: 1 })} h`}</dd>
          <dt>Costo unitario</dt><dd className="num">€ {Number(quote.unitCost).toLocaleString('it-IT', { minimumFractionDigits: 3, maximumFractionDigits: 4 })}/{quote.unit === 'unit' ? 'confezione' : 'kg'}{quote.byContractor ? ', contoterzista' : ''}</dd>
          <dt className="total">Costo stimato</dt><dd className="num total">{formatEuro(quote.estimate, { cents: true })}</dd>
        </dl>
      )}
      {quote?.warnings.map((w) => <p key={w} className="hint">{w}</p>)}
      {quote?.batch && <p className="hint">Un ciclo in vasca non si può interrompere una volta avviato.</p>}
      {error && <div className="error-box" role="alert">{error}</div>}
    </Dialog>
  );
}
