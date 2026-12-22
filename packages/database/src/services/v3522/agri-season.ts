import { plotDisease, tillageFactor } from './agri-care';
import { createHash } from 'node:crypto';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import {
  ACCOUNT, RECOVERED_EARLY_WATER_MONTHS, plotAge, climateSeed, cropModel, droughtClass, etShapeSlots, eventSpec, healthNext, irrigationPolicy,
  normalQuotaMm, nutrientCoverage, plantsPerHa, potentialKg, pruningFactor, recommendedKgPerPlant, reservesNext, residualHeat, seasonBounds,
  seasonPosition, seededRng, seedMeanRainSlots, slotMonth, slotRealH, slotsPerSeason, syntheticSeasonClimate, waterNeedMm, waterPhase, waterStep,
  type DistrictSeasonClimate, type PruningIntensity, type Tech,
} from '@olive/simulation/v3522';
import type { BalanceRegistry } from '@olive/balance/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { vacationCompanyIds } from './vacation-state';
import { postEntry } from '../ledger';
import { coverWithRevolving, revolvingDrawable } from './revolving';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { DIRECT_COST_ACCOUNT, chargeAgriAssetsForSeason } from './agri-assets';
import type pg from 'pg';

/**
 * M03-S04 — Clima, bilancio idrico, irrigazione automatica e chiusura biologica dell'annata (Master §4).
 * Una sola realizzazione climatica per mondo/annata/distretto. Modalità del mondo: `none` (P0-01 aperto: bilancio,
 * irrigazione e raccolto non calcolabili, dichiarato), `synthetic_test` (solo orologio virtuale, provenienza esplicita),
 * `historical` (dataset importato e validato). Nessun dato sintetico presentato come osservato.
 */
type ClimateMode = 'none' | 'synthetic_test' | 'historical';
export async function worldClimateMode(q: Queryable, worldId: string): Promise<ClimateMode> {
  return (await one<{ climate_mode: ClimateMode }>(q, 'SELECT climate_mode FROM worlds WHERE id = $1', [worldId])).climate_mode;
}

// ------------------------------------------------------------------------------------------------ dataset storico
export interface DailyClimateRow { district_id: string; date: string; rain_mm: number; tmax_c: number; tmin_c: number; et0_mm: number }
/**
 * Validazione del dataset giornaliero (regole di importa_clima.py): 48 distretti del registro, tutte le date del
 * periodo una sola volta, valori finiti, pioggia ed ET0 non negative, tmax ≥ tmin. Errori elencati, nessuna correzione.
 */
export function validateDailyClimate(reg: BalanceRegistry, rows: DailyClimateRow[], period: [number, number] = reg.param<[number, number]>('agriculture.climate.historical_period')): string[] {
  const errs: string[] = [];
  const districts = climateSeed(reg).map((d) => d.district_id);
  const days: string[] = [];
  for (let d = Date.UTC(period[0], 0, 1); d <= Date.UTC(period[1], 11, 31); d += 86_400_000) days.push(new Date(d).toISOString().slice(0, 10));
  const seen = new Map<string, number>();
  for (const r of rows) {
    if (!districts.includes(r.district_id)) { errs.push(`Distretto sconosciuto ${r.district_id}`); continue; }
    const k = `${r.district_id}|${r.date}`; seen.set(k, (seen.get(k) ?? 0) + 1);
    if (![r.rain_mm, r.tmax_c, r.tmin_c, r.et0_mm].every(Number.isFinite)) errs.push(`${k}: valori mancanti`);
    else {
      if (r.rain_mm < 0 || r.et0_mm < 0) errs.push(`${k}: valori negativi`);
      if (r.tmax_c < r.tmin_c) errs.push(`${k}: temperature incoerenti`);
    }
  }
  for (const d of districts) {
    let missing = 0;
    for (const day of days) { const n = seen.get(`${d}|${day}`) ?? 0; if (n === 0) missing++; else if (n > 1) errs.push(`${d}|${day}: duplicato`); }
    if (missing) errs.push(`${d}: ${missing} giorni mancanti`);
  }
  return errs.slice(0, 200);
}
/** Aggregazione in sottointervalli (motore.py: 4 per mese) e giorni di caldo critico per anno/distretto. */
export function aggregateDailyClimate(reg: BalanceRegistry, rows: DailyClimateRow[]) {
  const sub = reg.param<number>('agriculture.climate.submonths');
  const slots = new Map<string, { rain: number; et0: number }>(); const hot = new Map<string, number>();
  const flowerC = reg.param<number>('agriculture.climate.historic_heat_flower_c'); const summerC = reg.param<number>('agriculture.climate.historic_heat_summer_c');
  for (const r of rows) {
    const d = new Date(`${r.date}T00:00:00Z`); const m = d.getUTCMonth(); const y = d.getUTCFullYear();
    const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const slot = m * sub + Math.min(sub - 1, Math.floor(((d.getUTCDate() - 1) * sub) / dim));
    const k = `${y}|${r.district_id}|${slot}`; const e = slots.get(k) ?? { rain: 0, et0: 0 };
    e.rain += r.rain_mm; e.et0 += r.et0_mm; slots.set(k, e);
    // mesi del caldo critico come nel simulatore originale (aprile–maggio a 32 °C, giugno–settembre a 35 °C)
    const isHot = ([4, 5].includes(m + 1) && r.tmax_c >= flowerC) || ([6, 7, 8, 9].includes(m + 1) && r.tmax_c >= summerC);
    if (isHot) hot.set(`${y}|${r.district_id}`, (hot.get(`${y}|${r.district_id}`) ?? 0) + 1);
  }
  return { slots, hot };
}
export async function importClimateDataset(pool: pg.Pool, reg: BalanceRegistry, rows: DailyClimateRow[], i: { source: string; provenance: 'observed_reanalysis' | 'synthetic_test'; period?: [number, number] }) {
  const period = i.period ?? reg.param<[number, number]>('agriculture.climate.historical_period');
  const errs = validateDailyClimate(reg, rows, period);
  if (errs.length) throw new DomainError('VALIDATION_ERROR', `Dataset climatico non valido (${errs.length} errori): ${errs.slice(0, 5).join('; ')}`, { errors: errs });
  const sha = createHash('sha256').update(JSON.stringify(rows.map((r) => [r.district_id, r.date, r.rain_mm, r.tmax_c, r.tmin_c, r.et0_mm]))).digest('hex');
  const { slots, hot } = aggregateDailyClimate(reg, rows);
  return withTx(pool, async (tx) => {
    const ex = await maybeOne<{ id: string }>(tx, 'SELECT id FROM climate_datasets WHERE sha256 = $1', [sha]);
    if (ex) return { id: ex.id, created: false };
    const ds = await one<{ id: string }>(tx, `INSERT INTO climate_datasets(source, period_from, period_to, sha256, districts, daily_rows, provenance) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [i.source, period[0], period[1], sha, climateSeed(reg).length, rows.length, i.provenance]);
    for (const [k, v] of slots) { const [y, d, s] = k.split('|'); await tx.query('INSERT INTO climate_dataset_slots VALUES ($1,$2,$3,$4,$5,$6)', [ds.id, Number(y), d, Number(s), v.rain.toFixed(4), v.et0.toFixed(4)]); }
    for (const d of climateSeed(reg)) for (let y = period[0]; y <= period[1]; y++) await tx.query('INSERT INTO climate_dataset_heat VALUES ($1,$2,$3,$4)', [ds.id, y, d.district_id, hot.get(`${y}|${d.district_id}`) ?? 0]);
    return { id: ds.id, created: true };
  });
}

// ------------------------------------------------------------------------------------------------ apertura annata
async function historicalSeasonClimate(tx: Tx, reg: BalanceRegistry, worldSeed: string, seasonNo: number): Promise<{ rows: DistrictSeasonClimate[]; datasetId: string; year: number } | null> {
  const ds = await maybeOne<{ id: string; period_from: number; period_to: number }>(tx, `SELECT id, period_from, period_to FROM climate_datasets WHERE provenance = 'observed_reanalysis' ORDER BY imported_at DESC LIMIT 1`);
  if (!ds) return null;
  // stesso anno storico per tutti i distretti (co-movimento regionale), RNG deterministico per mondo/annata
  const n = ds.period_to - ds.period_from + 1;
  const year = ds.period_from + Math.floor(seededRng(`climate-year:${worldSeed}:${seasonNo}`)() * n);
  const slots = await many<{ district_id: string; slot: number; rain_mm: string; et0_mm: string }>(tx, 'SELECT district_id, slot, rain_mm::text, et0_mm::text FROM climate_dataset_slots WHERE dataset_id = $1 AND year = $2 ORDER BY district_id, slot', [ds.id, year]);
  const means = await many<{ district_id: string; rain: string }>(tx, 'SELECT district_id, (sum(rain_mm)/count(DISTINCT year))::text AS rain FROM climate_dataset_slots WHERE dataset_id = $1 GROUP BY district_id', [ds.id]);
  const heat = new Map((await many<{ district_id: string; hot_days: number }>(tx, 'SELECT district_id, hot_days FROM climate_dataset_heat WHERE dataset_id = $1 AND year = $2', [ds.id, year])).map((r) => [r.district_id, r.hot_days]));
  const rows: DistrictSeasonClimate[] = climateSeed(reg).map((d) => {
    const s = slots.filter((x) => x.district_id === d.district_id);
    const rain = s.map((x) => Number(x.rain_mm)); const et = s.map((x) => Number(x.et0_mm)); const ets = et.reduce((a, b) => a + b, 0);
    const annual = rain.reduce((a, b) => a + b, 0); const mean = Number(means.find((m) => m.district_id === d.district_id)!.rain);
    const extra = Math.min(reg.param<number>('agriculture.climate.historic_heat_cap'), ((heat.get(d.district_id) ?? 0) / reg.param<number>('agriculture.climate.historic_heat_days_divisor')) * reg.param<number>('agriculture.climate.historic_heat_scale'));
    const dry = droughtClass(reg, annual / mean);
    return { districtId: d.district_id, source: 'HISTORICAL', annualRainMm: annual, rainSlots: rain, etShape: et.map((x) => x / ets), extraHeat: extra, droughtClass: dry, heat: residualHeat(reg, dry, extra) };
  });
  return { rows, datasetId: ds.id, year };
}

/** Apertura annata (agganciata a openSeasonV3522): realizzazione climatica e aggiornamenti per sottointervallo. */
export async function onSeasonOpenAgri(tx: Tx, worldId: string, seasonNo: number, startsAt: Date): Promise<void> {
  const mode = await worldClimateMode(tx, worldId);
  if (mode === 'none') return;
  const w = await loadWorldV3522(tx, worldId);
  const seed = (await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [worldId])).seed;
  let rows: DistrictSeasonClimate[]; let datasetId: string | null = null; let year: number | null = null;
  if (mode === 'synthetic_test') rows = syntheticSeasonClimate(w.reg, seed, seasonNo);
  else {
    const h = await historicalSeasonClimate(tx, w.reg, seed, seasonNo);
    if (!h) return; // nessun dataset validato: comportamento come `none` (P0-01)
    ({ rows, datasetId, year } = h);
  }
  for (const r of rows) {
    await tx.query(`INSERT INTO world_climate(world_id, season_no, district_id, source, dataset_id, historical_year, annual_rain_mm, drought_class, heat, rain_slots, et_shape)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
      [worldId, seasonNo, r.districtId, r.source, datasetId, year, r.annualRainMm.toFixed(4), r.droughtClass, r.heat.toFixed(6), r.rainSlots.map((x) => x.toFixed(4)), r.etShape.map((x) => x.toFixed(10))]);
  }
  const slotMs = slotRealH(w.reg) * 3_600_000;
  for (let s = 0; s < slotsPerSeason(w.reg); s++) {
    await scheduleEvent(tx, { worldId, type: 'AGRI_SLOT_UPDATE', ...eventSpec('AGRI_SLOT_UPDATE'), executeAt: new Date(startsAt.getTime() + Math.round((s + 1) * slotMs)),
      payload: { seasonNo, slot: s }, idempotencyKey: `agri-slot:${seasonNo}:${s}` });
  }
}

// ------------------------------------------------------------------------------------------------ completezza agronomica
/**
 * Robustezza (rilievo M07-S02): un aggiornamento agronomico d'annata fallito non deve lasciare proseguire le operazioni
 * che ne dipendono con dati incompleti. Incompleto = un evento `AGRI_SLOT_UPDATE` dell'annata già dovuto (`execute_at <= at`)
 * finito in dead-letter, oppure fallito almeno una volta e in attesa di ripetizione. Il semplice ritardo del worker su un
 * evento mai tentato non è un fallimento (lo scheduler lo esegue prima degli eventi successivi).
 */
export async function agronomyIncomplete(q: Queryable, worldId: string, seasonNo: number, at: Date): Promise<{ dead: number; retrying: number } | null> {
  const r = await one<{ dead: number; retrying: number }>(q, `SELECT count(*) FILTER (WHERE status = 'dead')::int AS dead,
      count(*) FILTER (WHERE status IN ('pending','running') AND attempts > 0)::int AS retrying
    FROM scheduled_events WHERE world_id = $1 AND type = 'AGRI_SLOT_UPDATE' AND (payload->>'seasonNo')::int = $2 AND execute_at <= $3`, [worldId, seasonNo, at]);
  return r.dead + r.retrying > 0 ? r : null;
}
export async function assertAgronomyComplete(q: Queryable, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const g = await agronomyIncomplete(q, worldId, seasonNo, at);
  if (g) throw new DomainError('ACTION_BLOCKED', g.dead
    ? `Aggiornamento agronomico dell'annata ${seasonNo} fallito (${g.dead} in errore): operazione sospesa finché non è recuperato`
    : `Aggiornamento agronomico dell'annata ${seasonNo} in ripetizione dopo un errore: riprovare a recupero completato`, { reason: 'AGRONOMY_UPDATE_INCOMPLETE', ...g });
}

// ------------------------------------------------------------------------------------------------ stato d'annata
/** Riga d'annata; per un appezzamento acquisito ad annata in corso il bilancio parte dal sottointervallo corrente. */
export async function ensureSeasonRow(tx: Tx, w: WorldV3522, plotId: string, seasonNo: number, firstSlot = 0): Promise<void> {
  const ex = await maybeOne<{ plot_id: string }>(tx, 'SELECT plot_id FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2', [plotId, seasonNo]);
  if (ex) return;
  const p = await one<{ world_id: string; company_id: string }>(tx, 'SELECT world_id, company_id FROM agri_plots WHERE id = $1', [plotId]);
  const st = await one<{ health: string }>(tx, 'SELECT health::text FROM agri_plot_state WHERE plot_id = $1', [plotId]);
  const prev = await maybeOne<{ soil_water_mm: string }>(tx, 'SELECT soil_water_mm::text FROM agri_plot_seasons WHERE plot_id = $1 AND season_no < $2 ORDER BY season_no DESC LIMIT 1', [plotId, seasonNo]);
  await tx.query(`INSERT INTO agri_plot_seasons(plot_id, season_no, world_id, company_id, h_start, soil_water_mm, slot_done) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [plotId, seasonNo, p.world_id, p.company_id, st.health, prev?.soil_water_mm ?? String(w.reg.param<number>('agriculture.climate.soil_start_mm')), firstSlot - 1]);
}

/**
 * Sottointervallo concluso: bilancio idrico di ogni appezzamento del mondo, irrigazione automatica con impianto
 * installato entro politica, quota regionale e budget, addebito dell'acqua acquistata (cassa propria).
 */
export async function agriSlotUpdate(tx: Tx, worldId: string, seasonNo: number, slot: number, at: Date): Promise<number> {
  const w = await loadWorldV3522(tx, worldId); const reg = w.reg;
  const plots = await many<{ id: string; company_id: string; district_id: string; cultivar: string; tech: Tech; ha: string }>(tx,
    // Riproducibilità: gli appezzamenti della stessa azienda competono per la liquidità (acqua). Ordine per attributi
    // di gioco (acquisizione, distretto, cultivar, tecnica, superficie), l'UUID solo tra appezzamenti economicamente identici.
    'SELECT id, company_id, district_id, cultivar, tech, ha::text FROM agri_plots WHERE world_id = $1 ORDER BY company_id, acquired_at, district_id, cultivar, tech, ha, id', [worldId]);
  const climate = new Map((await many<{ district_id: string; rain_slots: string[]; et_shape: string[]; drought_class: number; heat: string }>(tx,
    'SELECT district_id, rain_slots::text[], et_shape::text[], drought_class, heat::text FROM world_climate WHERE world_id = $1 AND season_no = $2', [worldId, seasonNo])).map((c) => [c.district_id, c]));
  const eff = reg.param<number>('agriculture.climate.irrigation_efficiency');
  const unitPerMmHa = 10 * (reg.param<number>('agriculture.irrigation.water_eur_m3') + reg.param<number>('agriculture.irrigation.operation_eur_m3'));
  let n = 0;
  const vac = await vacationCompanyIds(tx, worldId, at); // M11-S02: biologia, irrigazione e spese sospese in vacanza
  for (const p of plots) {
    if (vac.has(p.company_id)) continue;
    const cl = climate.get(p.district_id);
    if (!cl) continue;
    await ensureSeasonRow(tx, w, p.id, seasonNo, slot);
    const s = await one<{ slot_done: number; soil_water_mm: string; quota_mm: string | null; irrigation_mm: string; water_cost_eur: string }>(tx,
      'SELECT slot_done, soil_water_mm::text, quota_mm::text, irrigation_mm::text, water_cost_eur::text FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2 FOR UPDATE', [p.id, seasonNo]);
    if (s.slot_done >= slot) continue;
    if (s.slot_done !== slot - 1) throw new Error(`Bilancio idrico fuori sequenza: ${p.id} annata ${seasonNo} slot ${slot} dopo ${s.slot_done}`);
    const need = waterNeedMm(reg, p.cultivar, p.tech);
    const irr = await maybeOne<{ policy: string; budget_eur_season: string; installed_at: Date | null; status: string }>(tx, 'SELECT policy, budget_eur_season::text, installed_at, status FROM agri_irrigation WHERE plot_id = $1', [p.id]);
    let quota = s.quota_mm === null ? null : Number(s.quota_mm);
    let irrigation: Parameters<typeof waterStep>[1]['irrigation'] = null;
    const ha = Number(p.ha);
    if (irr && irr.status === 'installed' && irr.installed_at && irr.installed_at.getTime() <= at.getTime() && irr.policy !== 'none') {
      const pol = irrigationPolicy(reg, irr.policy);
      if (quota === null) {
        quota = normalQuotaMm(reg, need, seedMeanRainSlots(reg, p.district_id), etShapeSlots(reg)) * reg.param<number[]>('agriculture.climate.quota_factors')[cl.drought_class]! * pol.quotaShare;
        await tx.query('UPDATE agri_plot_seasons SET quota_mm = $3 WHERE plot_id = $1 AND season_no = $2', [p.id, seasonNo, quota.toFixed(6)]);
      }
      // M10-S01 (fido, uso ammesso «acqua ed energia»): la liquidità per l'irrigazione autorizzata comprende il fido disponibile.
      const cash = Number(await lockOwnCash(tx, p.company_id)) + Number(await revolvingDrawable(tx, { companyId: p.company_id, use: 'water_energy', at }));
      const budgetLeft = Math.max(0, Math.min(Number(irr.budget_eur_season) - Number(s.water_cost_eur), cash));
      irrigation = { policy: pol, quotaRemainingMm: Math.max(0, quota - Number(s.irrigation_mm)), budgetRemainingMm: budgetLeft / (unitPerMmHa * ha) };
    }
    const trincia = await many<{completed_at:Date}>(tx, "SELECT completed_at FROM agri_passes WHERE plot_id=$1 AND season_no=$2 AND kind='tillage' AND status='completed' AND completed_at IS NOT NULL AND completed_at < $3", [p.id,seasonNo,at]);
    const h=slotRealH(reg);
    const reducedNeed=need*tillageFactor(trincia.map(t=>(t.completed_at.getTime()-at.getTime())/3_600_000),-h,0);
    const ws = waterStep(reg, { slot, wPrev: Number(s.soil_water_mm), rainMm: Number(cl.rain_slots[slot]), etShape: Number(cl.et_shape[slot]), needMm: reducedNeed, heat: Number(cl.heat), irrigation });
    const phase = waterPhase(reg, slot);
    const early = RECOVERED_EARLY_WATER_MONTHS.includes(slotMonth(reg, slot)) ? ws.rainIn + eff * ws.irrigMm : 0;
    const cost = D(ws.irrigMm * ha * unitPerMmHa).toDecimalPlaces(2);
    if (cost.gt(0)) {
      await coverWithRevolving(tx, { companyId: p.company_id, use: 'water_energy', amountEur: cost, ref: `agri-water:${p.id}:${seasonNo}:${slot}`, at }); // sola parte scoperta
      await postEntry(tx, { companyId: p.company_id, eventId: `agri-water:${p.id}:${seasonNo}:${slot}`, postingKey: 'water', effectiveAt: at,
        description: `Irrigazione ${(ws.irrigMm * ha * 10).toFixed(1)} m³ (acqua e funzionamento)`, lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: toMoneyString(cost) }, { accountCode: ACCOUNT.CASH, credit: toMoneyString(cost) }] });
    }
    await tx.query(`UPDATE agri_plot_seasons SET slot_done = $3, soil_water_mm = $4, rain_mm = rain_mm + $5, irrigation_mm = irrigation_mm + $6, overflow_mm = overflow_mm + $7,
        et_mm = et_mm + $8, early_water_mm = early_water_mm + $9, water_cost_eur = water_cost_eur + $10,
        wf_actual = wf_actual + $11, wf_demand = wf_demand + $12, ws_actual = ws_actual + $13, ws_demand = ws_demand + $14 WHERE plot_id = $1 AND season_no = $2`,
      [p.id, seasonNo, slot, ws.wNext.toFixed(6), Number(cl.rain_slots[slot]).toFixed(6), ws.irrigMm.toFixed(6), ws.overflowMm.toFixed(6), ws.etActual.toFixed(6), early.toFixed(6), cost.toFixed(2),
        phase === 'flowering' ? ws.etActual.toFixed(6) : 0, phase === 'flowering' ? ws.etDemand.toFixed(6) : 0, phase === 'summer' ? ws.etActual.toFixed(6) : 0, phase === 'summer' ? ws.etDemand.toFixed(6) : 0]);
    n++;
  }
  return n;
}

// ------------------------------------------------------------------------------------------------ chiusura annata
/**
 * Chiusura biologica (agganciata a closeSeasonV3522): salute, fertilità e riserve dall'annata con le formule del
 * Master; raccolto non raccolto perso (scarto biologico, mai trasferito). Solo per gli appezzamenti con bilancio
 * idrico dell'annata (clima disponibile); altrimenti lo stato resta invariato e il motivo è P0-01.
 * Poi ammortamenti e manutenzioni dei cespiti agricoli.
 */
export async function onSeasonCloseAgri(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const w = await loadWorldV3522(tx, worldId); const reg = w.reg;
  await assertAgronomyComplete(tx, worldId, seasonNo, at); // chiusura (barriera) sospesa se un aggiornamento è fallito
  const rows = await many<{ plot_id: string; closed: boolean; company_id: string }>(tx, 'SELECT s.plot_id, s.closed, p.company_id FROM agri_plot_seasons s JOIN agri_plots p ON p.id = s.plot_id WHERE s.world_id = $1 AND s.season_no = $2 ORDER BY s.plot_id', [worldId, seasonNo]);
  // M11-S02 (3.5.22.14): aziende in vacanza alla chiusura — nessuna chiusura biologica (salute, fertilità, riserve, età
  // congelate); età (annate sospese in agri_plot_state.paused_annate, identità immutabile) e potatura non avanzano. Nessuna crescita né raccolto.
  const vac = await vacationCompanyIds(tx, worldId, at);
  if (vac.size) {
    const ids = [...vac];
    await tx.query(`UPDATE agri_plot_state s SET paused_annate = s.paused_annate + 1 FROM agri_plots p WHERE p.id = s.plot_id AND p.world_id = $1 AND p.company_id = ANY($2::uuid[])`, [worldId, ids]);
    await tx.query(`UPDATE agri_plot_state s SET renewed_season_no = s.renewed_season_no + 1 FROM agri_plots p WHERE p.id = s.plot_id AND p.company_id = ANY($1::uuid[]) AND s.renewed_season_no IS NOT NULL`, [ids]);
    await tx.query(`UPDATE agri_plot_state s SET last_pruning_season = s.last_pruning_season + 1 FROM agri_plots p WHERE p.id = s.plot_id AND p.company_id = ANY($1::uuid[]) AND s.last_pruning_season IS NOT NULL`, [ids]);
  }
  for (const r of rows) {
    if (r.closed || vac.has(r.company_id)) continue;
    const p = await one<{ cultivar: string; tech: Tech; ha: string; district_id: string; purchase_age: number; acquired_season_no: number }>(tx,
      'SELECT p.cultivar, p.tech, p.ha::text, p.district_id, p.purchase_age, (p.acquired_season_no + coalesce((SELECT z.paused_annate FROM agri_plot_state z WHERE z.plot_id = p.id), 0)) AS acquired_season_no FROM agri_plots p WHERE p.id = $1', [r.plot_id]);
    const s = await one<{ h_start: string; wf_actual: string; wf_demand: string; ws_actual: string; ws_demand: string; early_water_mm: string; harvested_kg: string; slot_done: number }>(tx,
      'SELECT h_start::text, wf_actual::text, wf_demand::text, ws_actual::text, ws_demand::text, early_water_mm::text, harvested_kg::text, slot_done FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2 FOR UPDATE', [r.plot_id, seasonNo]);
    const st = await one<{ health: string; fertility: string; reserves: string; last_pruning_season: number | null; last_pruning_type: PruningIntensity | null; renewed_season_no: number | null; renewal_age: number | null }>(tx,
      'SELECT health::text, fertility::text, reserves::text, last_pruning_season, last_pruning_type, renewed_season_no, renewal_age FROM agri_plot_state WHERE plot_id = $1 FOR UPDATE', [r.plot_id]);
    const cl = await one<{ heat: string; rain_slots: string[] }>(tx, 'SELECT heat::text, rain_slots::text[] FROM world_climate WHERE world_id = $1 AND season_no = $2 AND district_id = $3', [worldId, seasonNo, p.district_id]);
    const pl = Math.round(Number(p.ha) * plantsPerHa(reg, p.tech));
    const apps = await many<{ sku: string; kg: string; timing: string }>(tx, 'SELECT sku, kg::text, timing::text FROM agri_nutrient_applications WHERE plot_id = $1 AND season_no = $2', [r.plot_id, seasonNo]);
    const n = (['CO01', 'CO02', 'CO03', 'CO04'] as const).map((sku) => nutrientCoverage(reg, sku, apps.filter((a) => a.sku === sku).map((a) => ({ kg: Number(a.kg), timing: Number(a.timing) })),
      pl * recommendedKgPerPlant(reg, p.cultivar, p.tech, sku), Number(s.early_water_mm))) as [number, number, number, number];
    const age = plotAge(p.purchase_age, p.acquired_season_no, seasonNo, { seasonNo: st.renewed_season_no, age: st.renewal_age });
    const pot = potentialKg(reg, { cultivar: p.cultivar, tech: p.tech, ha: p.ha, age }).toNumber();
    const since = st.last_pruning_season === null ? seasonNo - p.acquired_season_no + 2 : seasonNo - st.last_pruning_season;
    const care=await plotDisease(tx,w,r.plot_id,p.cultivar,seasonNo,s.slot_done,cl.rain_slots.map(Number));
    const input = { cultivar: p.cultivar, tech: p.tech, potentialKg: pot, n, wf: Number(s.wf_demand) > 0 ? Number(s.wf_actual) / Number(s.wf_demand) : 1,
      ws: Number(s.ws_demand) > 0 ? Number(s.ws_actual) / Number(s.ws_demand) : 1, heat: Number(cl.heat), disease: care.damage, hStart: Number(s.h_start), h: Number(st.health),
      f: Number(st.fertility), r: Number(st.reserves), pruningFactor: pruningFactor(reg, since, st.last_pruning_type) };
    const model = cropModel(reg, input);
    // la massa già raccolta non si «disfa»: lo stress successivo alla raccolta riduce solo i frutti rimasti sulla pianta
    const crop = st.renewed_season_no === seasonNo ? { ...model, yieldKg: Number(s.harvested_kg) } : { ...model, yieldKg: Math.max(model.yieldKg, Number(s.harvested_kg)) };
    const hNext = healthNext(reg, input);
    const rNext = reservesNext(reg, input, hNext, crop.yieldKg);
    const lost = Math.max(0, crop.yieldKg - Number(s.harvested_kg));
    await tx.query(`UPDATE agri_plot_state SET health = $2, fertility = $3, reserves = $4, state_season_no = $5, version = version + 1, updated_at = $6 WHERE plot_id = $1`,
      [r.plot_id, hNext.toFixed(5), crop.fNext.toFixed(5), rNext.toFixed(3), seasonNo + 1, at]);
    await tx.query(`UPDATE agri_plot_seasons SET closed = true, crop_yield_kg = $3, lost_kg = $4, closing = $5 WHERE plot_id = $1 AND season_no = $2`,
      [r.plot_id, seasonNo, crop.yieldKg.toFixed(6), lost.toFixed(6), JSON.stringify({ n, wf: input.wf, ws: input.ws, heat: input.heat, disease: care.damage, diseaseRisks: care.risks,
        potentialKg: pot, fruitCount: crop.fruitCount, weightG: crop.weightG, pruningFactor: input.pruningFactor, health: [input.h, hNext], fertility: [input.f, crop.fNext], reserves: [input.r, rNext] })]);
  }
  await chargeAgriAssetsForSeason(tx, worldId, seasonNo, at);
}

// ------------------------------------------------------------------------------------------------ politica irrigua e viste
export async function setIrrigationPolicy(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; plotId: string; policy: string; budgetEurSeason: string }) {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    if (!['none', 'saving', 'balanced', 'quality'].includes(i.policy)) throw new DomainError('VALIDATION_ERROR', 'Politica irrigua inesistente');
    irrigationPolicy(w.reg, i.policy);
    const r = await maybeOne<{ status: string }>(tx, `SELECT i.status FROM agri_irrigation i JOIN agri_plots p ON p.id = i.plot_id WHERE i.plot_id = $1 AND p.company_id = $2 AND p.world_id = $3 FOR UPDATE`, [i.plotId, i.companyId, i.worldId]);
    if (!r) throw new DomainError('IRRIGATION_NOT_INSTALLED', 'Nessun impianto irriguo: l’irrigazione richiede un impianto proprio (Master §4)');
    if (!/^\d+(\.\d{1,2})?$/.test(i.budgetEurSeason)) throw new DomainError('VALIDATION_ERROR', 'Budget non valido');
    await tx.query('UPDATE agri_irrigation SET policy = $2, budget_eur_season = $3 WHERE plot_id = $1', [i.plotId, i.policy, i.budgetEurSeason]);
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IRRIGATION_POLICY_SET', aggregateType: 'agri_plot', aggregateId: i.plotId, payload: { policy: i.policy, budgetEurSeason: i.budgetEurSeason }, actor: `user:${i.userId}` });
    return { plotId: i.plotId, policy: i.policy, budgetEurSeason: i.budgetEurSeason, status: r.status };
  });
}

export async function irrigationPolicyView(q: Queryable, worldId: string, companyId: string, plotId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const reg = w.reg;
  const p = await maybeOne<{ cultivar: string; tech: Tech; ha: string; district_id: string }>(q, 'SELECT cultivar, tech, ha::text, district_id FROM agri_plots WHERE id = $1 AND company_id = $2 AND world_id = $3', [plotId, companyId, worldId]);
  if (!p) throw new DomainError('NOT_FOUND', 'Terreno inesistente o non di proprietà dell’azienda');
  const irr = await maybeOne<{ status: string; policy: string; budget_eur_season: string }>(q, 'SELECT status, policy, budget_eur_season::text FROM agri_irrigation WHERE plot_id = $1', [plotId]);
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const s = await maybeOne<{ quota_mm: string | null; irrigation_mm: string; water_cost_eur: string; soil_water_mm: string }>(q, 'SELECT quota_mm::text, irrigation_mm::text, water_cost_eur::text, soil_water_mm::text FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2', [plotId, season]);
  const mode = await worldClimateMode(q, worldId);
  const need = waterNeedMm(reg, p.cultivar, p.tech);
  const unit = 10 * (reg.param<number>('agriculture.irrigation.water_eur_m3') + reg.param<number>('agriculture.irrigation.operation_eur_m3'));
  return {
    plotId, ha: p.ha, installed: irr?.status === 'installed', installStatus: irr?.status ?? 'none', policy: irr?.policy ?? 'none', budgetEurSeason: irr?.budget_eur_season ?? '0.00',
    policies: Object.entries(reg.param<Record<string, { trigger: number; target: number; quota_share: number }>>('agriculture.irrigation.policy')).map(([k, v]) => ({ key: k, triggerMm: v.trigger, targetMm: v.target, quotaShare: v.quota_share })),
    irrigationMonths: reg.param<[number,number]>('agriculture.climate.irrigation_months'),
    waterEurM3: reg.param<number>('agriculture.irrigation.water_eur_m3'), operationEurM3: reg.param<number>('agriculture.irrigation.operation_eur_m3'), eurPerMmHa: unit,
    needMm: need, ordinaryQuotaMm: normalQuotaMm(reg, need, seedMeanRainSlots(reg, p.district_id), etShapeSlots(reg)),
    season: s ? { quotaMm: s.quota_mm, irrigationMm: s.irrigation_mm, waterCostEur: s.water_cost_eur, soilWaterMm: s.soil_water_mm } : null,
    climate: { mode, status: mode === 'none' ? 'unavailable' : 'available', reason: mode === 'none' ? 'agriculture.climate.historical_daily_data (P0-01): bilancio idrico e irrigazione automatica non eseguibili' : null,
      provenance: mode === 'synthetic_test' ? 'SINTETICO DI TEST — non osservato' : mode === 'historical' ? 'Serie storica validata' : null },
    depreciation: irr ? { lifeAnnate: reg.param<number>('agriculture.irrigation.life_annate'), maintenanceFraction: reg.param<number>('agriculture.irrigation.maintenance_fraction') } : null,
  };
}

export async function districtClimateView(q: Queryable, worldId: string, districtId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const reg = w.reg;
  const seed = climateSeed(reg).find((d) => d.district_id === districtId);
  if (!seed) throw new DomainError('NOT_FOUND', 'Distretto inesistente');
  const mode = await worldClimateMode(q, worldId);
  const sp = seasonPosition(w.clock, w.epoch, now);
  const c = await maybeOne<{ source: string; annual_rain_mm: string; drought_class: number; heat: string; rain_slots: string[]; historical_year: number | null }>(q,
    'SELECT source, annual_rain_mm::text, drought_class, heat::text, rain_slots::text[], historical_year FROM world_climate WHERE world_id = $1 AND season_no = $2 AND district_id = $3', [worldId, sp.season, districtId]);
  const elapsedSlots = Math.min(slotsPerSeason(reg), Math.floor(sp.elapsedH.toNumber() / slotRealH(reg)));
  return {
    districtId, seasonNo: sp.season, mode,
    seed: { meanMm: seed.mean_mm, sdMm: seed.sd_mm, source: 'SYNTHETIC_GAME_SEED', note: 'Seed sintetico del Balance, non osservato (Master §4)' },
    status: c ? 'available' : 'unavailable',
    reason: c ? null : 'agriculture.climate.historical_daily_data (P0-01): nessuna realizzazione climatica per questo mondo',
    provenance: c ? (c.source === 'SYNTHETIC_TEST' ? 'SINTETICO DI TEST — non osservato' : `Storico validato, anno ${c.historical_year}`) : null,
    // solo i sottointervalli già trascorsi: nessuna anticipazione della pioggia futura (Master §4)
    rainToDateMm: c ? c.rain_slots.slice(0, elapsedSlots).map(Number) : [],
    droughtClass: c ? c.drought_class : null, heat: c ? Number(c.heat) : null, elapsedSlots, slotRealH: slotRealH(reg),
    seasonBounds: { startsAt: sp.startsAt.toISOString(), endsAt: sp.endsAt.toISOString() },
  };
}

export { seasonBounds };
