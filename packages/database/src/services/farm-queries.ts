import {
  catalogCare, cropRisks, enabledInPhase, cultivarTraits, cultivars, water, farmOperations, harvestMethods, monitoring, nurseryPrices, plantingSystems, pruningCooldownSeasons,
  pruningTypes, rootedOrchards, treatments, treatmentDosing, fertilizers, fertilizerResponse, standardCare, applicationModes, harvestCrew,
} from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, type Decimal, pruningAllowed, quoteNursery, quoteRootedOrchard, seasonAt, toMoneyString, type WaterBalance } from '@olive/simulation';
import { many, maybeOne, type Queryable } from '../db';
import { forecastFor, harvestOutlook, orchardAge, ORCHARD_SELECT, rainfallMultiplier, waterBalanceFor, type CropStateRow, type OrchardRow } from './agriculture';
import { loadWorldCtx } from './context';
import { locationUsageKg } from './inventory';
import { midSeasonCare } from './land';

const SYSTEM_NAMES = Object.fromEntries(plantingSystems.map((s) => [s.code, s.name]));

export interface PlotDto {
  id: string;
  name: string;
  regionCode: string;
  areaHa: string;
  fertility: string;
  waterAccess: string;
  slope: string;
  irrigationInstalled: boolean;
  grid: { x: number; y: number; w: number; h: number };
  buffer: { id: string; capacityKg: string; usedKg: string };
  orchard: OrchardSummaryDto | null;
}

export interface OrchardSummaryDto {
  id: string;
  cultivarCode: string;
  cultivarName: string;
  systemCode: string;
  systemName: string;
  treeCount: number;
  age: number;
  origin: string;
  pruning: { lastSeason: number | null; lastType: string | null; eligible: boolean; nextEligibleSeason: number };
  state: {
    seasonNo: number;
    water: WaterBalance & { requirementM3PerHa: number; irrigationNeededM3PerHa: number };
    nutrition: number; health: number; vegetativeBalance: number; energyReserves: number; maturity: number;
    potentialKg: number; expectedKg: number; harvestedKg: number; remainingKg: number;
    forecastLowKg: number; forecastHighKg: number; forecastSpread: number; monitored: boolean;
    cropAvailable: boolean; cropFrozen: boolean;
    factors: { management: number; alternance: number; health: number; climate: number; pruning: number; transplant: number };
    /** v3.5.1 §5.3: esito atteso della raccolta con le condizioni attuali (stima, non garanzia). */
    outlook: {
      medianFruitWeightG: number; fruitsPerKg: number; calibreShares: Record<string, number>; tableEligibleShare: number; tableSuitable: boolean;
      tableWindowOpen: boolean; expectedOilYield: number;
      methods: Array<{ code: string; name: string; tableQuality: number; oilQuality: number; tableOk: boolean }>;
    };
    prevention: Array<{ code: string; efficacy: number; until: string }>;
  } | null;
  diseases: Array<{ type: string; name: string; state: string; severity: number | null; detectedAt: string }>;
  activeOperation: { id: string; type: string; status: string } | null;
}

/** Vista dell'azienda agricola: appezzamenti, impianti, stato colturale e previsione con incertezza. */
export async function listPlots(q: Queryable, worldId: string, companyId: string, at: Date): Promise<PlotDto[]> {
  const ctx = await loadWorldCtx(q, worldId);
  const pos = seasonAt(ctx.epoch, at);
  const season = Math.max(1, pos.seasonNo);
  const plots = await many<{ id: string; name: string; region_code: string; area_ha: string; fertility: string; water_access: string; slope: string;
    irrigation_installed: boolean; grid_x: number; grid_y: number; grid_w: number; grid_h: number; buffer_id: string; capacity: string }>(
    q,
    `SELECT p.*, r.code AS region_code, s.id AS buffer_id, s.capacity
       FROM land_plots p JOIN regions r ON r.id = p.region_id JOIN storage_locations s ON s.plot_id = p.id AND s.type = 'field_buffer'
      WHERE p.company_id = $1 ORDER BY p.purchased_at`, [companyId],
  );
  const out: PlotDto[] = [];
  for (const p of plots) {
    const o = await maybeOne<OrchardRow & { origin: string }>(q, `${ORCHARD_SELECT.replace('co.is_npc', 'co.is_npc, o.origin')} WHERE o.plot_id = $1 AND o.status = 'active'`, [p.id]);
    out.push({
      id: p.id, name: p.name, regionCode: p.region_code, areaHa: D(p.area_ha).toString(), fertility: p.fertility, waterAccess: p.water_access,
      slope: p.slope, irrigationInstalled: p.irrigation_installed, grid: { x: p.grid_x, y: p.grid_y, w: p.grid_w, h: p.grid_h },
      buffer: { id: p.buffer_id, capacityKg: D(p.capacity).toFixed(0), usedKg: (await locationUsageKg(q, p.buffer_id)).toFixed(1) },
      orchard: o ? await orchardSummary(q, o, season, at, pos.dayFraction) : null,
    });
  }
  return out;
}

async function orchardSummary(q: Queryable, o: OrchardRow & { origin: string }, season: number, at: Date, dayFraction: number): Promise<OrchardSummaryDto> {
  const s = await maybeOne<CropStateRow>(q, 'SELECT * FROM crop_states WHERE orchard_id = $1 AND season_no = $2', [o.id, season]);
  const active = await maybeOne<{ id: string; type: string; status: string }>(
    q, `SELECT id, type, status FROM operations WHERE orchard_id = $1 AND status IN ('running','blocked','paused','queued')`, [o.id]);
  // Solo malattie con sintomi visibili o diagnosticate dal sopralluogo (§7).
  const events = await many<{ type: string; state: string; severity: string; detected_at: Date }>(
    q, `SELECT type, state, severity, detected_at FROM crop_events WHERE orchard_id = $1 AND season_no = $2 AND detected_at IS NOT NULL ORDER BY started_at`,
    [o.id, season],
  );
  let state: OrchardSummaryDto['state'] = null;
  if (s) {
    const wb = waterBalanceFor(o, s, await rainfallMultiplier(q, o.world_id, season, o.region_id), dayFraction);
    const f = forecastFor(o, s, season, wb);
    const expected = Number(s.crop_load_kg);
    const harvested = Number(s.harvested_kg);
    const monitored = !!s.last_monitoring_at && at.getTime() - new Date(s.last_monitoring_at).getTime() <= monitoring.validityHours * 3_600_000;
    const spread = monitored ? Number(monitoring.forecastSpreadWith) : Number(monitoring.forecastSpreadWithout);
    // L'incertezza riguarda solo la parte non ancora raccolta e si annulla a carico congelato.
    const remaining = s.crop_available && !s.closed ? Math.max(0, expected - harvested) : 0;
    const effSpread = s.crop_frozen ? spread / 3 : spread;
    state = {
      seasonNo: season,
      water: { ...wb, requirementM3PerHa: Math.round(wb.requirementMm * 10), irrigationNeededM3PerHa: Math.ceil(wb.irrigationNeededMm * 10) },
      nutrition: Number(s.nutrition), health: Number(s.tree_health),
      vegetativeBalance: Number(s.vegetative_balance), energyReserves: Number(s.energy_reserves), maturity: Number(s.maturity),
      potentialKg: Math.round(f.qPot), expectedKg: Math.round(expected), harvestedKg: Math.round(harvested * 10) / 10,
      remainingKg: Math.round(remaining), forecastLowKg: Math.round(harvested + remaining * (1 - effSpread)),
      forecastHighKg: Math.round(harvested + remaining * (1 + effSpread)), forecastSpread: effSpread, monitored,
      cropAvailable: s.crop_available, cropFrozen: s.crop_frozen,
      factors: Object.fromEntries(Object.entries(f.factors).map(([k, v]) => [k, Math.round(v * 1000) / 1000])) as never,
      outlook: (() => {
        const h = harvestOutlook(o, s, wb, season, dayFraction);
        return { medianFruitWeightG: Math.round(h.medianWeightG * 100) / 100, fruitsPerKg: Math.round(1000 / h.medianWeightG),
          calibreShares: Object.fromEntries(Object.entries(h.shares).map(([k, v]) => [k, Math.round(v * 10000) / 10000])),
          tableEligibleShare: Math.round(h.tableEligibleShare * 10000) / 10000, tableSuitable: h.tableSuitable, tableWindowOpen: h.tableWindowOpen,
          expectedOilYield: Math.round(h.expectedOilYield * 10000) / 10000,
          methods: h.methods.map((m) => ({ ...m, tableQuality: Math.round(m.tableQuality * 10) / 10, oilQuality: Math.round(m.oilQuality * 10) / 10 })) };
      })(),
      prevention: Object.entries(s.prevention).filter(([, v]) => new Date(v.until).getTime() > at.getTime())
        .map(([code, v]) => ({ code, efficacy: Math.round(v.efficacy * 100) / 100, until: v.until })),
    };
  }
  return {
    id: o.id, cultivarCode: o.cultivar_code, cultivarName: o.cultivar_name, systemCode: o.system_code, systemName: SYSTEM_NAMES[o.system_code] ?? o.system_code,
    treeCount: o.tree_count, age: Math.round(orchardAge(o, season) * 10) / 10, origin: o.origin,
    pruning: { lastSeason: o.last_pruning_season, lastType: o.last_pruning_type, eligible: pruningAllowed(season, o.last_pruning_season),
      nextEligibleSeason: (o.last_pruning_season ?? season - pruningCooldownSeasons) + pruningCooldownSeasons },
    state,
    diseases: events.map((e) => ({ type: e.type, name: cropRisks.find((r) => r.code === e.type)?.name ?? e.type, state: e.state,
      severity: null, detectedAt: new Date(e.detected_at).toISOString() })),
    activeOperation: active,
  };
}

/** Eventi meteo regionali dell'annata (informazione pubblica). */
export async function regionalEvents(q: Queryable, worldId: string, at: Date) {
  const ctx = await loadWorldCtx(q, worldId);
  const season = Math.max(1, seasonAt(ctx.epoch, at).seasonNo);
  return many<{ region: string; type: string; severity: string; startedAt: Date }>(
    q, `SELECT r.name AS region, e.type, e.severity, e.started_at AS "startedAt" FROM crop_events e JOIN regions r ON r.id = e.region_id
        WHERE e.world_id = $1 AND e.season_no = $2 AND e.region_id IS NOT NULL ORDER BY e.started_at`, [worldId, season],
  );
}

/** Catalogo agricolo: cultivar della fase corrente, sistemi, lavorazioni, trattamenti, metodi, finestre (dati di bilanciamento). */
export function farmCatalog() {
  const alpha = cultivars.filter((c) => enabledInPhase(c) && !c.legacy); // v3.5.3: le cultivar legacy non si offrono più
  return {
    cultivars: alpha.map((c) => ({ code: c.code, name: c.name, use: c.use, yieldKgHa: c.yieldKgHa, oilYield: c.oilYield, meanFruitWeightG: c.meanFruitWeightG,
      nurseryMultiplier: c.nurseryMultiplier, allowedSystems: c.allowedSystems, tableSuitable: cultivarTraits[c.code]?.tableSuitable ?? false })),
    plantingSystems: plantingSystems.map((s) => ({ code: s.code, name: s.name, treesPerHa: s.treesPerHa, yieldMultiplier: s.yieldMultiplier,
      setupCostHa: s.setupCostHa, fullProductionYears: s.fullProductionYears })),
    nurseryAges: nurseryPrices.map((p) => ({ age: p.age, pricePerTree: p.pricePerTree, traditionalProductivityPct: p.traditionalProductivityPct })),
    rootedAges: rootedOrchards.ages,
    pruningTypes: pruningTypes.map((p) => ({ ...p })),
    treatments: treatments.map((t) => ({ code: t.code, name: t.name, targets: t.targets, efficacy: t.efficacy, durationHours: t.durationHours,
      pricePerUnit: t.pricePerUnit, labelDose: t.labelDose, bio: t.bio, maxDoseFactor: treatmentDosing.maxDoseFactor, residueFrom: treatmentDosing.residueFrom })),
    fertilizers: fertilizers.map((f) => ({ code: f.code, name: f.name, pricePerKg: f.pricePerKg, nutritionMax: f.nutritionMax, window: f.window, bio: f.bio,
      organic: Number(f.reservesPerKg) > 0 })),
    fertilizerLimits: { referenceTreesPerHa: fertilizerResponse.referenceTreesPerHa, excessThresholdKg: fertilizerResponse.excessThresholdKg,
      maxDosePerApplication: fertilizerResponse.maxDosePerApplication, standardDose: standardCare.doseKgPerTraditionalTree },
    // «Mezzi propri» è sempre selezionabile: il preventivo verifica attrezzo e trattore nella regione dell'uliveto.
    applicationModes: { fertilization: applicationModes.fertilization.map((m) => ({ ...m, available: true })),
      treatment: applicationModes.treatment.map((m) => ({ ...m, available: true })) },
    harvestMethods: harvestMethods.map((m) => ({ code: m.code, name: m.name, capacityKgH: m.capacityKgH, costPerKg: D(m.labor).plus(m.materials).plus(m.machinery).toFixed(2),
      systems: m.systems, maxSlope: m.maxSlope })),
    harvestCrew: harvestCrew.manual,
    windows: Object.fromEntries(Object.entries(farmOperations).map(([k, v]) => [k, v.window])),
    risks: cropRisks.map((r) => ({ code: r.code, name: r.name, kind: r.kind, scope: r.scope })),
    water: { requirementM3PerHa: water.requirementM3PerHa, accountingWindow: water.accountingWindow, costPerM3: '0.15' },
    catalogCare: catalogCare.map((c) => ({ ...c })),
  };
}

export function nurseryQuote(hectares: number, cultivarCode: string, systemCode: string, age: number) {
  const q = quoteNursery({ hectares, cultivarCode, systemCode, age });
  return { trees: q.trees, pricePerTree: q.pricePerTree.toFixed(2), treesCost: toMoneyString(q.treesCost), setupCost: toMoneyString(q.setupCost), total: toMoneyString(q.total) };
}

/** Preventivo uliveto radicato: terreno + piante + oneri + lavorazioni standard già eseguite nell'annata. */
export function rootedQuote(
  input: { hectares: number; fertility: string; water: string; slope: string; cultivarCode: string; systemCode: string; age: number },
  care: { cost: Decimal; ops: unknown[] },
) {
  const q = quoteRootedOrchard({ ...input, fertility: input.fertility as never, water: input.water as never, slope: input.slope as never });
  return {
    trees: q.trees, pricePerTree: q.pricePerTree.toFixed(2), landValue: toMoneyString(q.land.landValue), treesValue: toMoneyString(q.treesValue),
    acquisitionFee: toMoneyString(q.acquisitionFee), careCost: toMoneyString(care.cost), careOps: care.ops,
    total: toMoneyString(q.total.plus(care.cost)),
  };
}

/** Costo delle lavorazioni standard già eseguite oggi su `hectares` nella regione (per i preventivi). */
export async function careQuote(q: Queryable, worldId: string, regionCode: string, hectares: number, at: Date) {
  const ctx = await loadWorldCtx(q, worldId);
  const r = await maybeOne<{ wage_index: string }>(q, 'SELECT wage_index FROM regions WHERE code = $1 AND balance_version_id = $2', [regionCode, ctx.balanceVersionId]);
  if (!r) throw new DomainError('REGION_NOT_AVAILABLE', 'Regione sconosciuta');
  return midSeasonCare(ctx, at, hectares, r.wage_index);
}

export async function assertPlotOwned(q: Queryable, companyId: string, plotId: string) {
  const ok = await maybeOne(q, 'SELECT 1 FROM land_plots WHERE id = $1 AND company_id = $2', [plotId, companyId]);
  if (!ok) throw new DomainError('NOT_FOUND', 'Appezzamento inesistente');
}
