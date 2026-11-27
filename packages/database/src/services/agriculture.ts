import {
  TABLE_ELIGIBLE_CALIBRES, cropDynamics, cropRisks, cultivarTraits, diseaseTiming, farmOperations, harvestMethods, harvestQuality, regionClimate,
  regionRiskMultiplier, type CropRiskCode,
} from '@olive/balance';
import {
  alternanceFactor, clamp01, effectiveYieldKg, intervalProbability, isGrowthDay, isYieldFormationDay, lognormalMeanOne,
  fertilizerExcessFactor, organicReservesBonus, totalExposure,
  managementFactor, maturityAt, nextReserves, potentialYieldKg, pruningFactor, roundQty, seasonAt, transplantFactor,
  uniform, uniformBetween, D, toMoneyString, rainBetween, waterBalance, waterTerm, waterWindow, type PruningTypeCode, type WaterBalance,
  calibreMassShares, fruitWeightModifier, harvestQualityScore,
} from '@olive/simulation';
import { many, maybeOne, type Queryable, type Tx } from '../db';
import { loadWorldCtx, type WorldCtx } from './context';
import { postEntry } from './ledger';
import { processConferments } from './farmers';
import { accrueOverdraftInterest } from './overdraft';
import { notify, writeOutbox } from './outbox';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface OrchardRow {
  id: string;
  company_id: string;
  world_id: string;
  tree_count: number;
  age_at_planting: string;
  planted_season: number;
  transplant_season: number | null;
  last_pruning_season: number | null;
  last_pruning_type: string | null;
  last_pruned_share: string;
  plot_id: string;
  plot_name: string;
  area_ha: string;
  soil_fertility_score: string;
  irrigation_installed: boolean;
  water_access: string;
  slope: string;
  region_id: string;
  region_code: string;
  water_risk: string;
  cultivar_code: string;
  cultivar_name: string;
  yield_kg_ha: string;
  oil_yield: string;
  mean_fruit_weight_g: string;
  system_code: 'traditional' | 'intensive' | 'superintensive';
  yield_multiplier: string;
  is_npc: boolean;
}

export interface CropStateRow {
  orchard_id: string;
  season_no: number;
  rain_mm: string;
  irrigation_mm: string;
  nutrition: string;
  tree_health: string;
  vegetative_balance: string;
  energy_reserves: string;
  maturity: string;
  nutrition_integral: string;
  vegetative_integral: string;
  formation_hours: string;
  f_climate: string;
  q_pot_kg: string;
  forecast_kg: string;
  crop_load_kg: string;
  crop_frozen: boolean;
  harvested_kg: string;
  lost_kg: string;
  crop_available: boolean;
  prevention: Record<string, { efficacy: number; until: string }>;
  fert_exposure: Record<string, number>;
  treatment_residue: string;
  last_monitoring_at: Date | null;
  last_update_at: Date;
  closed: boolean;
}

export const ORCHARD_SELECT = `
  SELECT o.id, o.company_id, o.world_id, o.tree_count, o.age_at_planting, o.planted_season, o.transplant_season,
         o.last_pruning_season, o.last_pruning_type, o.last_pruned_share,
         p.id AS plot_id, p.name AS plot_name, p.area_ha, p.soil_fertility_score, p.irrigation_installed, p.water_access, p.slope,
         p.region_id, r.code AS region_code, r.water_risk,
         c.code AS cultivar_code, c.name AS cultivar_name, c.yield_kg_ha, c.oil_yield, c.mean_fruit_weight_g,
         s.code AS system_code, s.yield_multiplier, co.is_npc
    FROM orchards o
    JOIN land_plots p ON p.id = o.plot_id
    JOIN regions r ON r.id = p.region_id
    JOIN cultivars c ON c.id = o.cultivar_id
    JOIN planting_systems s ON s.id = o.planting_system_id
    JOIN companies co ON co.id = o.company_id`;

export const orchardAge = (o: OrchardRow, season: number) => Number(o.age_at_planting) + Math.max(0, season - o.planted_season);

/** Medie di nutrizione ed equilibrio nella formazione della resa (se non iniziata, valori correnti). */
export function formationAverages(_o: OrchardRow, s: CropStateRow) {
  const hrs = Number(s.formation_hours);
  const nutrition = hrs > 0 ? Number(s.nutrition_integral) / hrs : Number(s.nutrition) / 100;
  const vegetative = hrs > 0 ? Number(s.vegetative_integral) / hrs : Number(s.vegetative_balance) / 100;
  return { nutrition, vegetative };
}

/** Bilancio idrico stagionale dell'uliveto (fabbisogno, pioggia caduta e attesa, irrigazione). */
export function waterBalanceFor(o: OrchardRow, s: CropStateRow, rainfallMultiplier: number, dayFraction: number): WaterBalance {
  return waterBalance({ system: o.system_code, regionCode: o.region_code, rainfallMultiplier, rainMm: Number(s.rain_mm),
    irrigationMm: Number(s.irrigation_mm), dayFraction });
}

/** Moltiplicatore di pioggia dell'annata nella regione (siccità), 1 se non ancora calcolato. */
export async function rainfallMultiplier(q: Queryable, worldId: string, season: number, regionId: string): Promise<number> {
  const r = await maybeOne<{ rainfall_multiplier: string }>(q,
    'SELECT rainfall_multiplier FROM season_regional_climate WHERE world_id = $1 AND season_no = $2 AND region_id = $3', [worldId, season, regionId]);
  return r ? Number(r.rainfall_multiplier) : 1;
}

export interface Forecast {
  qPot: number;
  qEff: number;
  water: WaterBalance;
  factors: { management: number; water: number; alternance: number; health: number; climate: number; pruning: number; transplant: number; excess: number };
}

/** Qeff dell'annata con lo stato attuale e l'acqua prevista a fine finestra (§7). */
export function forecastFor(o: OrchardRow, s: CropStateRow, season: number, water: WaterBalance): Forecast {
  const age = orchardAge(o, season);
  const qPot = potentialYieldKg(Number(o.area_ha), Number(o.yield_kg_ha), Number(o.yield_multiplier), age, o.system_code);
  const avg = formationAverages(o, s);
  const wTerm = waterTerm(water.ratio, Number(cultivarTraits[o.cultivar_code]?.droughtTolerance ?? 0));
  const factors = {
    management: managementFactor({ water: wTerm, nutrition: avg.nutrition, vegetativeBalance: avg.vegetative, soilFertility: Number(o.soil_fertility_score) / 100 }),
    water: wTerm,
    alternance: alternanceFactor(Number(s.energy_reserves)),
    health: Number(s.tree_health),
    climate: Number(s.f_climate),
    pruning: pruningFactor({ season, lastPruningSeason: o.last_pruning_season, lastPruningType: o.last_pruning_type as PruningTypeCode | null, prunedShare: Number(o.last_pruned_share) }),
    transplant: transplantFactor(season, o.transplant_season, Number(o.age_at_planting)),
    excess: fertilizerExcessFactor(totalExposure(s.fert_exposure)),
  };
  const { water: _w, ...yieldFactors } = factors;
  const qEff = s.crop_available ? effectiveYieldKg({ qPot, ...yieldFactors }) : 0;
  return { qPot, qEff, water, factors };
}

// ---------------------------------------------------------------------------------------------
// Clima regionale dell'annata
// ---------------------------------------------------------------------------------------------

/**
 * Crea (idempotente) il clima regionale dell'annata: fattore di fioritura, siccità (via bilancio
 * idrico, §7) e fattore produttivo degli NPC aggregati. RNG deterministico, risultato salvato.
 */
export async function ensureSeasonClimate(tx: Tx, ctx: WorldCtx, season: number): Promise<void> {
  const regions = await many<{ id: string; code: string; water_risk: string }>(
    tx, `SELECT r.id, r.code, r.water_risk FROM regions r JOIN world_regions wr ON wr.region_id = r.id WHERE wr.world_id = $1 AND wr.enabled`, [ctx.id],
  );
  const start = new Date(ctx.epoch.getTime() + (season - 1) * 7 * DAY);
  for (const r of regions) {
    const key = `${ctx.seed}:climate:${season}:${r.code}`;
    const flowering = Math.min(Number(cropDynamics.fClimateMax), Math.max(0.85, lognormalMeanOne(`${key}:flowering`, Number(cropDynamics.floweringSigma))));
    const drought = cropRisks.find((x) => x.code === 'drought')!;
    const pDrought = intervalProbability(Number(drought.pBase), Number(regionRiskMultiplier(Number(r.water_risk), 'drought')), 1, 0, 1);
    const hasDrought = uniform(`${key}:drought`) < pDrought;
    const severity = hasDrought ? uniformBetween(`${key}:drought:sev`, Number(drought.lossMin), Number(drought.lossMax)) : 0;
    const rainfall = Math.max(0.3, 1 - 1.5 * severity);
    const npc = lognormalMeanOne(`${key}:npc`, 0.12) * flowering * (1 - 0.5 * severity);
    const ins = await tx.query(
      `INSERT INTO season_regional_climate(world_id, season_no, region_id, flowering_factor, rainfall_multiplier, npc_production_factor, rng_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [ctx.id, season, r.id, flowering.toFixed(6), rainfall.toFixed(6), npc.toFixed(6), key],
    );
    if (ins.rowCount && hasDrought) {
      await tx.query(
        `INSERT INTO crop_events(world_id, season_no, region_id, type, severity, started_at, detected_at, state, applied_loss, rng_key)
         VALUES ($1,$2,$3,'drought',$4,$5,$5,'ended',$4,$6) ON CONFLICT (rng_key) DO NOTHING`,
        [ctx.id, season, r.id, severity.toFixed(6), start, `${key}:drought`],
      );
    }
  }
}

async function regionalClimate(q: Queryable, worldId: string, season: number) {
  const rows = await many<{ region_id: string; flowering_factor: string; rainfall_multiplier: string }>(
    q, 'SELECT region_id, flowering_factor, rainfall_multiplier FROM season_regional_climate WHERE world_id = $1 AND season_no = $2', [worldId, season],
  );
  const events = await many<{ region_id: string; severity: string }>(
    q, `SELECT region_id, severity FROM crop_events WHERE world_id = $1 AND season_no = $2 AND region_id IS NOT NULL AND type <> 'drought'`, [worldId, season],
  );
  const out = new Map<string, { fClimate: number; rainfall: number }>();
  for (const r of rows) {
    let f = Number(r.flowering_factor);
    for (const e of events) if (e.region_id === r.region_id) f *= 1 - Number(e.severity);
    out.set(r.region_id, { fClimate: f, rainfall: Number(r.rainfall_multiplier) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// AGRICULTURE_UPDATE (1 h)
// ---------------------------------------------------------------------------------------------

const overlapDays = (fromDay: number, toDay: number, w: readonly [number, number]) => Math.max(0, Math.min(toDay, w[1]) - Math.max(fromDay, w[0]));

/**
 * Aggiornamento orario di tutti gli uliveti del mondo (scheduler a eventi discreti: nessun loop
 * per albero). Ogni uliveto avanza da `last_update_at` all'istante logico dell'evento.
 */
export async function agricultureUpdate(tx: Tx, worldId: string, at: Date): Promise<number> {
  const ctx = await loadWorldCtx(tx, worldId);
  const pos = seasonAt(ctx.epoch, new Date(at.getTime() - 1)); // l'intervallo (at−1h, at] appartiene a questa annata
  if (pos.seasonNo < 1) return 0;
  const season = pos.seasonNo;
  // v3.5.1 §6: consegne del sabato e saldi agli agricoltori in scadenza (anche a giocatore offline).
  await processConferments(tx, worldId, at);
  await accrueOverdraftInterest(tx, worldId, at); // interessi orari sullo scoperto di cassa (fido)
  { const { dispatchMillingQueue } = await import('./milling-queue'); await dispatchMillingQueue(tx, worldId, at); } // v3.5.3 §2: ripresa oraria della coda (silos liberati, cassa tornata)
  { const { awardAchievements } = await import('./achievements'); await awardAchievements(tx, worldId, at); } // v3.5.3 §10: traguardi una tantum
  await ensureSeasonClimate(tx, ctx, season);
  const climate = await regionalClimate(tx, worldId, season);
  const orchards = await many<OrchardRow>(tx, `${ORCHARD_SELECT} WHERE o.world_id = $1 AND o.status = 'active' ORDER BY o.id`, [worldId]);
  let updated = 0;
  for (const o of orchards) {
    const s = await maybeOne<CropStateRow>(tx, 'SELECT * FROM crop_states WHERE orchard_id = $1 AND season_no = $2 AND NOT closed FOR UPDATE', [o.id, season]);
    if (!s) continue;
    const from = new Date(s.last_update_at).getTime();
    if (from >= at.getTime()) continue;
    const seasonStart = pos.startsAt.getTime();
    const fromDay = (from - seasonStart) / DAY;
    const toDay = (at.getTime() - seasonStart) / DAY;
    const hours = (at.getTime() - from) / HOUR;
    const midDay = Math.min(6.999, Math.max(0, (fromDay + toDay) / 2));
    const dayIdx = Math.floor(midDay);
    const reg = climate.get(o.region_id) ?? { fClimate: 1, rainfall: 1 };

    // Acqua (decisione del proprietario): la pioggia caduta nella finestra si somma al fabbisogno coperto.
    const rain = rainBetween(o.region_code, reg.rainfall, fromDay, toDay);
    const rainMm = Number(s.rain_mm) + rain;

    let nutrition = Number(s.nutrition);
    let vegetative = Number(s.vegetative_balance);
    let nInt = Number(s.nutrition_integral);
    let vInt = Number(s.vegetative_integral);
    let fh = Number(s.formation_hours);
    const formation = overlapDays(fromDay, toDay, [1, 5.5]) * 24;
    if (formation > 0) {
      nInt += (nutrition / 100) * formation;
      vInt += (vegetative / 100) * formation;
      fh += formation;
    }
    if (isGrowthDay(midDay)) {
      nutrition = Math.max(0, nutrition - Number(cropDynamics.nutritionDecayPerHour) * hours);
      vegetative = Math.max(0, vegetative - Number(cropDynamics.vegetativeDecayPerHour) * hours);
    }

    // Malattie (§7): probabilità per intervallo, suscettibilità cultivar, prevenzione da trattamenti.
    let health = Number(s.tree_health);
    const existing = await many<{ id: string; type: string; severity: string; started_at: Date; state: string; applied_loss: string; detected_at: Date | null }>(
      tx, `SELECT id, type, severity, started_at, state, applied_loss, detected_at FROM crop_events WHERE orchard_id = $1 AND season_no = $2`, [o.id, season],
    );
    for (const r of cropRisks.filter((x) => x.scope === 'orchard')) {
      if (existing.some((e) => e.type === r.code)) continue; // al più un focolaio per tipo per annata
      const win = r.window.map(Number) as [number, number];
      const ov = overlapDays(fromDay, toDay, win);
      if (ov <= 0) continue;
      const prev = s.prevention[r.code];
      const prevention = prev && new Date(prev.until).getTime() >= at.getTime() ? prev.efficacy : 0;
      const susc = Number(cultivarTraits[o.cultivar_code]?.susceptibility[r.code as CropRiskCode] ?? 1);
      const p = intervalProbability(Number(r.pBase), 1, susc, prevention, ov / (win[1] - win[0]));
      const key = `${ctx.seed}:disease:${season}:${o.id}:${r.code}:${at.toISOString()}`;
      if (uniform(key) < p) {
        const severity = uniformBetween(`${key}:sev`, Number(r.lossMin), Number(r.lossMax));
        await tx.query(
          `INSERT INTO crop_events(world_id, season_no, orchard_id, type, severity, started_at, ends_at, state, rng_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'incubating',$8) ON CONFLICT (rng_key) DO NOTHING`,
          [worldId, season, o.id, r.code, severity.toFixed(6), at,
           new Date(at.getTime() + (diseaseTiming.incubationHours + diseaseTiming.progressionHours) * HOUR), key],
        );
      }
    }
    // Progressione: dopo l'incubazione i sintomi sono visibili e la salute cala fino alla perdita potenziale.
    let activeDisease = false;
    for (const e of existing) {
      if (e.state === 'contained' || e.state === 'ended') continue;
      const progStart = new Date(e.started_at).getTime() + diseaseTiming.incubationHours * HOUR;
      const progEnd = progStart + diseaseTiming.progressionHours * HOUR;
      const ovH = Math.max(0, Math.min(at.getTime(), progEnd) - Math.max(from, progStart)) / HOUR;
      const sev = Number(e.severity);
      let applied = Number(e.applied_loss);
      if (ovH > 0) {
        const loss = Math.min(sev - applied, (sev * ovH) / diseaseTiming.progressionHours);
        applied += loss;
        health = Math.max(0, health - loss * 100);
      }
      const state = at.getTime() >= progEnd ? 'ended' : at.getTime() >= progStart ? 'progressing' : 'incubating';
      if (state !== 'ended') activeDisease = true;
      await tx.query(
        `UPDATE crop_events SET applied_loss = $2, state = $3::crop_event_state,
           detected_at = CASE WHEN $3 <> 'incubating' THEN coalesce(detected_at, $4::timestamptz) ELSE detected_at END
         WHERE id = $1`,
        [e.id, applied.toFixed(6), state, new Date(Math.max(progStart, from))],
      );
      if (state !== 'incubating' && !e.detected_at) {
        await notify(tx, { worldId, companyId: o.company_id, type: 'DISEASE_DETECTED',
          message: `Sintomi di ${cropRisks.find((r) => r.code === e.type)?.name ?? e.type} su ${o.plot_name}` });
      }
    }
    if (!activeDisease) health = Math.min(100, health + Number(cropDynamics.healthRecoveryPerHour) * hours);

    const maturity = maturityAt(toDay);
    const next: CropStateRow = {
      ...s, rain_mm: String(rainMm), nutrition: String(nutrition), vegetative_balance: String(vegetative), tree_health: String(health),
      nutrition_integral: String(nInt), vegetative_integral: String(vInt), formation_hours: String(fh),
      f_climate: String(reg.fClimate), maturity: String(maturity),
    };
    const f = forecastFor(o, next, season, waterBalanceFor(o, next, reg.rainfall, toDay));
    // A fine finestra di formazione (o dal primo kg raccolto) il carico non cresce più:
    // nessuna rigenerazione della biomassa nella stessa annata.
    const harvestStarted = toDay >= waterWindow.end;
    const cropLoad = s.crop_frozen ? Math.min(Number(s.crop_load_kg), f.qEff) : f.qEff;
    await tx.query(
      `UPDATE crop_states SET rain_mm = $3, nutrition = $4, vegetative_balance = $5, tree_health = $6, maturity = $7,
         nutrition_integral = $8, vegetative_integral = $9, formation_hours = $10, f_climate = $11,
         q_pot_kg = $12, forecast_kg = $13, crop_load_kg = $14, crop_frozen = $15, last_update_at = $16
       WHERE orchard_id = $1 AND season_no = $2`,
      [o.id, season, rainMm.toFixed(4), nutrition.toFixed(4), vegetative.toFixed(4), health.toFixed(4), maturity.toFixed(4),
       nInt.toFixed(6), vInt.toFixed(6), fh.toFixed(4), reg.fClimate.toFixed(6),
       roundQty(f.qPot), roundQty(f.qEff), roundQty(Math.max(cropLoad, Number(s.harvested_kg))), s.crop_frozen || harvestStarted, at],
    );
    updated++;
  }
  return updated;
}

// ---------------------------------------------------------------------------------------------
// WEATHER_UPDATE (6 h): eventi regionali condivisi
// ---------------------------------------------------------------------------------------------

export async function weatherUpdate(tx: Tx, worldId: string, at: Date, intervalHours = 6): Promise<number> {
  const ctx = await loadWorldCtx(tx, worldId);
  const pos = seasonAt(ctx.epoch, new Date(at.getTime() - 1));
  if (pos.seasonNo < 1) return 0;
  await ensureSeasonClimate(tx, ctx, pos.seasonNo);
  const fromDay = Math.max(0, (at.getTime() - intervalHours * HOUR - pos.startsAt.getTime()) / DAY);
  const toDay = (at.getTime() - pos.startsAt.getTime()) / DAY;
  const regions = await many<{ id: string; code: string; water_risk: string; name: string }>(
    tx, `SELECT r.id, r.code, r.water_risk, r.name FROM regions r JOIN world_regions wr ON wr.region_id = r.id WHERE wr.world_id = $1 AND wr.enabled`, [worldId],
  );
  let created = 0;
  for (const r of regions) {
    for (const risk of cropRisks.filter((x) => x.scope === 'region' && x.code !== 'drought')) {
      const win = risk.window.map(Number) as [number, number];
      const ov = overlapDays(fromDay, toDay, win);
      if (ov <= 0) continue;
      const already = await maybeOne(tx, 'SELECT 1 FROM crop_events WHERE world_id = $1 AND season_no = $2 AND region_id = $3 AND type = $4',
        [worldId, pos.seasonNo, r.id, risk.code]);
      if (already) continue;
      const p = intervalProbability(Number(risk.pBase), Number(regionRiskMultiplier(Number(r.water_risk), risk.code)), 1, 0, ov / (win[1] - win[0]));
      const key = `${ctx.seed}:weather:${pos.seasonNo}:${r.code}:${risk.code}:${at.toISOString()}`;
      if (uniform(key) >= p) continue;
      const severity = uniformBetween(`${key}:sev`, Number(risk.lossMin), Number(risk.lossMax));
      await tx.query(
        `INSERT INTO crop_events(world_id, season_no, region_id, type, severity, started_at, detected_at, state, applied_loss, rng_key)
         VALUES ($1,$2,$3,$4,$5,$6,$6,'ended',$5,$7) ON CONFLICT (rng_key) DO NOTHING`,
        [worldId, pos.seasonNo, r.id, risk.code, severity.toFixed(6), at, key],
      );
      created++;
      await writeOutbox(tx, { worldId, type: 'WEATHER_EVENT', aggregateType: 'region', aggregateId: r.id,
        payload: { region: r.code, type: risk.code, severity: Number(severity.toFixed(3)) }, actor: 'system:weather' });
      const companies = await many<{ company_id: string }>(
        tx, `SELECT DISTINCT o.company_id FROM orchards o JOIN land_plots p ON p.id = o.plot_id WHERE p.region_id = $1 AND o.world_id = $2 AND o.status = 'active'`,
        [r.id, worldId],
      );
      for (const c of companies) {
        await notify(tx, { worldId, companyId: c.company_id, type: 'WEATHER_EVENT',
          message: `${risk.name} in ${r.name}: perdita potenziale stimata ${(severity * 100).toFixed(0)}%` });
      }
    }
  }
  return created;
}

// ---------------------------------------------------------------------------------------------
// Chiusura agricola dell'annata
// ---------------------------------------------------------------------------------------------

/**
 * A fine annata: il non raccolto diventa scarto biologico (§7), i costi colturali non trasferiti
 * al raccolto sono spesati (§17), le riserve aggiornano l'alternanza, e si crea lo stato
 * dell'annata successiva. Idempotente (stato `closed`).
 */
export async function closeAgricultureSeason(tx: Tx, worldId: string, season: number, at: Date): Promise<void> {
  const ctx = await loadWorldCtx(tx, worldId);
  await ensureSeasonClimate(tx, ctx, season + 1);
  const orchards = await many<OrchardRow>(tx, `${ORCHARD_SELECT} WHERE o.world_id = $1 AND o.status = 'active' ORDER BY o.id`, [worldId]);
  for (const o of orchards) {
    const s = await maybeOne<CropStateRow>(tx, 'SELECT * FROM crop_states WHERE orchard_id = $1 AND season_no = $2 FOR UPDATE', [o.id, season]);
    if (!s || s.closed) continue;
    const harvested = Number(s.harvested_kg);
    const lost = s.crop_available ? Math.max(0, Number(s.crop_load_kg) - harvested) : 0;
    const avg = formationAverages(o, s);
    const qPot = Number(s.q_pot_kg);
    const mult = await rainfallMultiplier(tx, worldId, season, o.region_id);
    const finalWater = waterTerm(waterBalanceFor(o, s, mult, 7).ratio, Number(cultivarTraits[o.cultivar_code]?.droughtTolerance ?? 0));
    const reserves = Math.min(100, nextReserves({ reserves: Number(s.energy_reserves), water: finalWater, nutrition: avg.nutrition,
      health: Number(s.tree_health) / 100, harvestedKg: harvested, qPot }) + organicReservesBonus(s.fert_exposure));
    await tx.query('UPDATE crop_states SET closed = true, lost_kg = $3, last_update_at = $4 WHERE orchard_id = $1 AND season_no = $2',
      [o.id, season, roundQty(lost), at]);

    const pool = await maybeOne<{ capitalized: string; transferred: string; written_off: string }>(
      tx, 'SELECT capitalized, transferred, written_off FROM crop_cost_pools WHERE orchard_id = $1 AND season_no = $2 FOR UPDATE', [o.id, season],
    );
    if (pool) {
      const remaining = D(pool.capitalized).minus(pool.transferred).minus(pool.written_off);
      if (remaining.gt(0)) {
        await postEntry(tx, {
          companyId: o.company_id, eventId: `crop-close:${o.id}:${season}`, postingKey: 'write_off', effectiveAt: new Date(at.getTime() - 1),
          description: `Costi colturali non recuperati annata ${season} (${o.plot_name})`,
          lines: [{ accountCode: '5900', debit: toMoneyString(remaining) }, { accountCode: '1240', credit: toMoneyString(remaining) }],
        });
        await tx.query('UPDATE crop_cost_pools SET written_off = written_off + $3 WHERE orchard_id = $1 AND season_no = $2',
          [o.id, season, toMoneyString(remaining)]);
      }
    }
    await tx.query(
      `INSERT INTO crop_states(orchard_id, season_no, world_id, company_id, nutrition, tree_health,
         vegetative_balance, energy_reserves, crop_available, last_update_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9) ON CONFLICT DO NOTHING`,
      [o.id, season + 1, worldId, o.company_id, s.nutrition, s.tree_health, s.vegetative_balance, reserves.toFixed(4), at],
    );
    await tx.query('INSERT INTO crop_cost_pools(orchard_id, season_no, company_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [o.id, season + 1, o.company_id]);
    if (lost > 0.5) {
      await notify(tx, { worldId, companyId: o.company_id, type: 'CROP_LOST',
        message: `${o.plot_name}: ${Math.round(lost).toLocaleString('it-IT')} kg non raccolti a fine annata sono andati persi` });
    }
  }
}

/**
 * v3.5.1 §5 — esito della raccolta con le condizioni attuali (unica fonte per la raccolta e per la cartella
 * dell'uliveto): peso mediano, quote di calibro per massa, qualità da mensa per metodo e qualità olearia
 * (nessuna penalità diretta del metodo sull'olio), resa olearia attesa e idoneità della cultivar.
 */
export function harvestOutlook(o: OrchardRow, s: CropStateRow, wb: WaterBalance, season: number, dayFraction: number) {
  const traits = cultivarTraits[o.cultivar_code]!;
  const health = Number(s.tree_health);
  const maturity = Number(s.maturity) / 100;
  const avg = formationAverages(o, s);
  const water = waterTerm(wb.ratio, Number(traits.droughtTolerance ?? 0));
  const qPot = Number(s.q_pot_kg) || forecastFor(o, s, season, wb).qPot;
  const medianWeightG = Number(o.mean_fruit_weight_g) * fruitWeightModifier({
    water, nutrition: avg.nutrition, loadRatio: qPot > 0 ? Number(s.crop_load_kg) / qPot : 0.75, maturity,
  });
  const inputs = { nutrition: avg.nutrition, water, health, vegetative: avg.vegetative, maturity };
  const residue = Number(s.treatment_residue ?? 0);
  const tableQualityFor = (delta: number) => Math.max(0, harvestQualityScore({ ...inputs, methodDelta: delta, potential: traits.qualityTable, destination: 'table' }) - residue);
  const oilQualityFor = (delta: number) => Math.max(0, harvestQualityScore({ ...inputs, methodDelta: delta, potential: traits.qualityOil, destination: 'oil' }) - residue);
  const shares = calibreMassShares(medianWeightG, Number(traits.fruitWeightSigma));
  const tableSuitable = traits.tableSuitable === true;
  const tableWindowOpen = dayFraction < Number(farmOperations.harvest.windowTable[1]);
  const expectedOilYield = Math.min(0.28, Math.max(0.08, Number(o.oil_yield) * (0.85 + 0.15 * maturity) * (health / 100)));
  const methods = harvestMethods.map((m) => {
    const tableQuality = tableQualityFor(m.tableQualityDelta);
    return { code: m.code, name: m.name, tableQuality, oilQuality: oilQualityFor(m.oilQualityDelta),
      tableOk: tableSuitable && health >= harvestQuality.tableMinHealth && tableQuality >= harvestQuality.tableMinQuality };
  });
  const tableEligibleShare = Object.entries(shares).reduce((a, [c, v]) => a + (TABLE_ELIGIBLE_CALIBRES.includes(c) ? v : 0), 0);
  return { medianWeightG, shares, tableEligibleShare, tableSuitable, tableWindowOpen, expectedOilYield, methods, tableQualityFor, oilQualityFor };
}

export { clamp01 };
