import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { plantsPerHa, type Tech } from '@olive/simulation/v3522';
import type { BalanceRegistry } from '@olive/balance/v3522';
import { many, maybeOne, type Queryable } from '../../db';
import { loadWorldV3522 } from './context';
import { listPlots, type PlotDto } from './land';
import { irrigationForPlot, irrigationQuote, type IrrigationDto } from './irrigation';
import { cropNow } from './agri-ops';
import { worldClimateMode } from './agri-season';
import { cultivarHarvestWindows, seasonPosition, harvestMaturity, harvestMaturityThresholds, compatibleTableMethods } from '@olive/simulation/v3522';

/**
 * M03 — Cartella del terreno, trattamenti cumulativi e parco macchine (letture). Lo scheduler cumulativo (P0-26) è
 * implementato su autorizzazione del proprietario (agri-ops.ts); clima e bilancio idrico dipendono dalla modalità
 * climatica del mondo (P0-01 aperto: senza serie validata non sono calcolabili). Installazione irrigua sbloccata (P0-02).
 * Nessun valore ricavato da mockup; null del Balance = «non disponibile», mai zero (Master §1).
 */

export type Availability<T> = { status: 'available'; value: T } | { status: 'unavailable'; reason: string };
const unavailable = (reason: string): { status: 'unavailable'; reason: string } => ({ status: 'unavailable', reason });

export interface Blocker { key: string; reason: string }

function blockersFor(reg: BalanceRegistry, keys: readonly string[]): Blocker[] {
  return reg.blockers(keys).map((b) => ({ key: b.key, reason: b.note }));
}

export const SCHEDULER_KEY = 'agriculture.cumulative_scheduler';
export const CLIMATE_KEY = 'agriculture.climate.historical_daily_data';

// ------------------------------------------------------------------------------------------------ cartella agronomica
export interface AgronomyFolder {
  plot: PlotDto;
  biology: { initialHealth: number; healthFloor: number; initialFertility: number; fertilityFloor: number; initialReserves: number };
  sections: {
    water: Availability<{ seasonNo: number; soilWaterMm: string; rainMm: string; irrigationMm: string; etMm: string; overflowMm: string; floweringCoverage: string | null; summerCoverage: string | null; waterCostEur: string; provenance: string }>;
    forecast: Availability<{ yieldKg: string; harvestedKg: string; harvestableKg: string; weightG: string; potentialKg: string; diseaseLoss: number; diseaseRisks: Array<{name:string;probability:number;unprotected:number;loss:number}>; note: string }>;
    treatments: { status: 'available' | 'empty'; blockers: Blocker[]; passes: number };
  };
  /** Impianto irriguo del terreno (P0-02 approvato): installazione e stato. */
  irrigation: IrrigationDto;
  history: Array<{ type: 'purchase' | 'starter_grant' | 'irrigation' | 'state'; at: string; label: string }>;
  compatibleActions: Array<{ key: string; label: string; enabled: boolean; reason: string | null }>;
  /** Finestre di raccolta dell'annata corrente (Balance `agriculture.phenology.harvest_*_h` con lo sfasamento della cultivar); `table` null se la cultivar non ha uso mensa. */
  harvestWindows: { table: HarvestWindowDto | null; oil: HarvestWindowDto };
}
export interface HarvestWindowDto { compatibleMethods?: string[]; maturity?: string; transitions?: [string, string]; fromH: number; toH: number; from: string; to: string; status: 'not_yet' | 'open' | 'closed' }

export async function agronomyFolder(q: Queryable, worldId: string, companyId: string, plotId: string, now: Date): Promise<AgronomyFolder> {
  const w = await loadWorldV3522(q, worldId);
  const plot = (await listPlots(q, worldId, companyId, now, { plotId }))[0];
  if (!plot) throw new DomainError('NOT_FOUND', 'Terreno inesistente');
  const bio = (k: string) => w.reg.param<number>(`agriculture.biology.${k}`);
  const clim = blockersFor(w.reg, [CLIMATE_KEY]);
  const irrigation = await irrigationForPlot(q, plotId);
  const irrQuote = await irrigationQuote(q, worldId, companyId, plotId, now);
  const sched = blockersFor(w.reg, [SCHEDULER_KEY]);
  const passes = await maybeOne<{ n: string }>(q, 'SELECT count(*)::text AS n FROM agri_passes WHERE plot_id = $1', [plotId]);
  const purchase = await maybeOne<{ sku: string; total_eur: string; created_at: Date }>(q, 'SELECT sku, total_eur::text, created_at FROM land_purchases WHERE plot_id = $1', [plotId]);
  const history: AgronomyFolder['history'] = [];
  if (purchase) history.push({ type: 'purchase', at: purchase.created_at.toISOString(), label: `Acquisto ${purchase.sku}, totale € ${purchase.total_eur}` });
  const grant = await maybeOne<{ created_at: Date; initial_age: number; kind: string; sku: string | null }>(q, 'SELECT created_at, initial_age, kind, sku FROM starter_grants WHERE plot_id = $1', [plotId]);
  if (grant) history.push({ type: 'starter_grant', at: grant.created_at.toISOString(), label: `Concessione starter gratuita (${grant.kind === 'catalog_sku' ? `SKU ${grant.sku}` : 'dal registro, non uno SKU'}), età iniziale ${grant.initial_age} anni` });
  if (irrigation.status !== 'none') history.push({ type: 'irrigation', at: irrigation.installedAt ?? irrigation.startedAt!, label: irrigation.status === 'installed' ? `Impianto irriguo installato (€ ${irrigation.capexEur})` : `Installazione impianto irriguo in corso, fine prevista ${irrigation.readyAt}` });
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const mode = await worldClimateMode(q, worldId);
  const sr = await maybeOne<{ soil_water_mm: string; rain_mm: string; irrigation_mm: string; et_mm: string; overflow_mm: string; wf_actual: string; wf_demand: string; ws_actual: string; ws_demand: string; water_cost_eur: string }>(q,
    'SELECT soil_water_mm::text, rain_mm::text, irrigation_mm::text, et_mm::text, overflow_mm::text, wf_actual::text, wf_demand::text, ws_actual::text, ws_demand::text, water_cost_eur::text FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2', [plotId, season]);
  const provenance = mode === 'synthetic_test' ? 'Clima SINTETICO DI TEST — non osservato' : 'Serie storica validata';
  const climateReason = clim[0] ? `${clim[0].reason} (${clim[0].key})` : 'Serie climatica non disponibile';
  const water: AgronomyFolder['sections']['water'] = mode !== 'none' && sr ? { status: 'available', value: {
    seasonNo: season, soilWaterMm: D(sr.soil_water_mm).toFixed(1), rainMm: D(sr.rain_mm).toFixed(1), irrigationMm: D(sr.irrigation_mm).toFixed(1), etMm: D(sr.et_mm).toFixed(1), overflowMm: D(sr.overflow_mm).toFixed(1),
    floweringCoverage: Number(sr.wf_demand) > 0 ? D(sr.wf_actual).div(sr.wf_demand).toFixed(3) : null, summerCoverage: Number(sr.ws_demand) > 0 ? D(sr.ws_actual).div(sr.ws_demand).toFixed(3) : null,
    waterCostEur: sr.water_cost_eur, provenance } }
    : unavailable(mode === 'none' ? `Bilancio idrico non calcolabile: ${climateReason}` : 'Bilancio idrico: nessun sottointervallo ancora concluso in questa annata');
  const cr = mode !== 'none' ? await cropNow(q, w, plotId, season) : null;
  const forecast: AgronomyFolder['sections']['forecast'] = cr ? { status: 'available', value: { yieldKg: cr.crop.yieldKg.toFixed(0), harvestedKg: cr.harvestedKg.toFixed(0), harvestableKg: cr.harvestableKg.toFixed(0),
    weightG: cr.crop.weightG.toFixed(2), potentialKg: cr.potentialKg.toFixed(0), diseaseLoss: cr.care.damage, diseaseRisks: cr.care.risks, note: `Stima allo stato attuale (${provenance.toLowerCase()}); patologie attive in calibrazione alpha` } }
    : unavailable(mode === 'none' ? `Previsione di raccolto non calcolabile: ${climateReason}` : 'Previsione disponibile dopo fioritura e inizio estate (bilancio idrico di fase)');
  const pos = seasonPosition(w.clock, w.epoch, now); const nowH = pos.elapsedH.toNumber(); const hw = cultivarHarvestWindows(w.reg, plot.cultivar);
  const winDto = (x: [number, number]): HarvestWindowDto => ({ fromH: x[0], toH: x[1], from: new Date(pos.startsAt.getTime() + x[0] * 3_600_000).toISOString(), to: new Date(pos.startsAt.getTime() + x[1] * 3_600_000).toISOString(), status: nowH < x[0] ? 'not_yet' : nowH <= x[1] ? 'open' : 'closed' });
  const maturity = harvestMaturity(w.reg, nowH, plot.cultivar);
  const thresholds = harvestMaturityThresholds(w.reg, plot.cultivar);
  const transitionDates = (x: [number, number]): [string, string] => [new Date(pos.startsAt.getTime() + x[0] * 3_600_000).toISOString(), new Date(pos.startsAt.getTime() + x[1] * 3_600_000).toISOString()];
  return {
    harvestWindows: {
      table: hw.table ? { ...winDto(hw.table), maturity: maturity.table, compatibleMethods: compatibleTableMethods(w.reg, plot.cultivar, maturity.table, plot.tech), transitions: transitionDates(thresholds.table) } : null,
      oil: { ...winDto(hw.oil), maturity: maturity.oil, transitions: transitionDates(thresholds.oil) }
    },
    plot,
    biology: { initialHealth: bio('initial_health'), healthFloor: bio('health_floor'), initialFertility: bio('initial_fertility'), fertilityFloor: bio('fertility_floor'), initialReserves: bio('initial_reserves') },
    sections: {
      water, forecast,
      treatments: { status: Number(passes?.n ?? 0) > 0 ? 'available' : 'empty', blockers: [], passes: Number(passes?.n ?? 0) },
    },
    irrigation,
    history,
    compatibleActions: [
      { key: 'treatments', label: 'Trattamenti cumulativi', enabled: true, reason: null },
      { key: 'pruning', label: 'Potatura', enabled: true, reason: null },
      { key: 'harvest', label: 'Raccolta', enabled: mode !== 'none', reason: mode === 'none' ? `Raccolto non calcolabile senza serie climatica: ${climateReason}` : null },
      { key: 'irrigation', label: 'Impianto irriguo', enabled: irrQuote.blocked === null, reason: irrQuote.blocked?.reason ?? null },
      { key: 'irrigation_policy', label: 'Politica irrigua', enabled: irrigation.status === 'installed', reason: irrigation.status === 'installed' ? null : 'Richiede un impianto irriguo installato' },
    ],
  };
}

// ----------------------------------------------------------------------------------------- trattamenti cumulativi
export interface PassRefDto {
  passId: string; sku: string; annualShare: string; startH: number; endH: number;
  /** kg del passaggio = piante × profilo kg/pianta della cultivar/tecnologia × quota annua. Riferimento, non preventivo. */
  referenceKg: string; referenceMaterialEur: string;
}

export interface TreatmentsOverview {
  scheduler: { status: 'available'; note: string };
  quote: { status: 'available'; endpoint: string };
  plots: Array<{ plotId: string; sku: string | null; cultivar: string; tech: string; ha: string; plants: number; kgPerPlantProfile: Record<string, number> | null; passes: PassRefDto[] }>;
  products: Array<{ sku: string; eurKgList: string }>;
  phytosanitary: Array<{ id: string; eurKg: string; doseKgHa: string; protectionH: number; efficacy: string }>;
}

export async function treatmentsOverview(q: Queryable, worldId: string, companyId: string, now: Date): Promise<TreatmentsOverview> {
  const w = await loadWorldV3522(q, worldId);
  const reg = w.reg;
  const plots = await listPlots(q, worldId, companyId, now);
  const passes = reg.param<Array<{ sku: string; pass_id: string; annual_share: number; start_h: number; end_h: number }>>('agriculture.fertilizer_passes');
  const profiles = reg.param<Array<Record<string, number | string>>>('agriculture.profiles');
  const price = reg.param<Record<string, number>>('agriculture.fertilizer_eur_kg');
  const phyto = reg.param<Record<string, { eur_kg: number; dose_kg_ha: number; protection_h: number; efficacy: number }>>('agriculture.phytosanitary');
  return {
    scheduler: { status: 'available', note: 'Scheduler EDF implementato su autorizzazione del proprietario (P0-26); chiusura formale della nota pending nel Balance da approvare' },
    quote: { status: 'available', endpoint: '/api/v1/agronomy/operations/quote' },
    plots: plots.map((p) => {
      const prof = profiles.find((x) => x.cultivar === p.cultivar && x.tech === p.tech) ?? null;
      const kgPlant = prof ? { CO01: Number(prof.CO01), CO02: Number(prof.CO02), CO03: Number(prof.CO03), CO04: Number(prof.CO04) } : null;
      return {
        plotId: p.id, sku: p.sku, cultivar: p.cultivar, tech: p.tech, ha: p.ha, plants: p.plants, kgPerPlantProfile: kgPlant,
        passes: kgPlant ? passes.map((ps) => {
          const kg = D(p.plants).times(kgPlant[ps.sku as 'CO01'] ?? 0).times(ps.annual_share);
          return { passId: ps.pass_id, sku: ps.sku, annualShare: String(ps.annual_share), startH: ps.start_h, endH: ps.end_h, referenceKg: kg.toFixed(0), referenceMaterialEur: toMoneyString(kg.times(price[ps.sku] ?? 0)) };
        }) : [],
      };
    }),
    products: Object.entries(price).map(([sku, eur]) => ({ sku, eurKgList: toMoneyString(eur) })),
    phytosanitary: Object.entries(phyto).map(([id, f]) => ({ id, eurKg: toMoneyString(f.eur_kg), doseKgHa: String(f.dose_kg_ha), protectionH: f.protection_h, efficacy: String(f.efficacy) })),
  };
}

// ----------------------------------------------------------------------------------------------------- parco macchine
export interface MachineDto {
  id: string; asset: string; tier: string; capexEur: string; lifeYears: number; powerCv: number | null; tractorMin: string | null;
  hourlyEur: Availability<string>; capacityPerWorkH: Availability<string>; tank: Availability<number> | null; maintenanceAnnualEur: string;
}

export interface MachinePark {
  catalog: MachineDto[];
  owned: Array<never>;
  purchase: { status: 'available'; endpoint: string };
  maintenanceAssetFraction: string;
}

type RawMachine = { id: string; asset: string; tier: string; capex: number; life_years: number; power_cv?: number; tractor_min: string; hourly_eur: number | null; capacity_per_work_h: number | null; unit: string | null; tank: number | null };

export function machinePark(reg: BalanceRegistry): MachinePark {
  const list = reg.param<RawMachine[]>('agriculture.machines');
  const frac = reg.param<number>('agriculture.maintenance_asset_fraction');
  const catalog = list.map((m): MachineDto => {
    const isTractor = m.asset.toLowerCase().startsWith('trattore');
    return {
      id: m.id, asset: m.asset, tier: m.tier, capexEur: toMoneyString(m.capex), lifeYears: m.life_years, powerCv: m.power_cv ?? null, tractorMin: m.tractor_min === '-' ? null : m.tractor_min,
      hourlyEur: m.hourly_eur === null ? unavailable(m.asset === 'abbacchiatore' ? 'Non applicabile: attrezzo di squadra, costo giornaliero in agriculture.harvest (8 € proprio, 25 € noleggio)' : 'Costo orario null nel Balance') : { status: 'available', value: toMoneyString(m.hourly_eur) },
      capacityPerWorkH: m.capacity_per_work_h === null
        ? unavailable(isTractor ? 'Non applicabile: il trattore fornisce trazione, la portata è dell’attrezzo' : m.asset === 'abbacchiatore' ? 'Non applicabile: produttività per carico in agriculture.harvest (kg/operatore/giornata)' : 'Capacità null nel Balance')
        : { status: 'available', value: `${m.capacity_per_work_h} ${m.unit ?? ''}`.trim() },
      tank: m.tank === null ? null : { status: 'available', value: m.tank },
      maintenanceAnnualEur: toMoneyString(D(m.capex).times(frac)),
    };
  });
  return {
    catalog, owned: [],
    purchase: { status: 'available', endpoint: '/api/v1/agronomy/machines/purchase' },
    maintenanceAssetFraction: String(frac),
  };
}

export async function ownedPlotsSummary(q: Queryable, worldId: string, companyId: string): Promise<{ plots: number; ha: string; plants: number; byTech: Record<string, string> }> {
  const w = await loadWorldV3522(q, worldId);
  const rows = await many<{ tech: Tech; ha: string }>(q, 'SELECT tech, sum(ha)::text AS ha FROM agri_plots WHERE world_id = $1 AND company_id = $2 GROUP BY tech', [worldId, companyId]);
  const n = await maybeOne<{ n: string }>(q, 'SELECT count(*)::text AS n FROM agri_plots WHERE world_id = $1 AND company_id = $2', [worldId, companyId]);
  return {
    plots: Number(n?.n ?? 0), ha: rows.reduce((a, r) => a.plus(r.ha), D(0)).toFixed(4),
    plants: rows.reduce((a, r) => a + D(r.ha).times(plantsPerHa(w.reg, r.tech)).round().toNumber(), 0),
    byTech: Object.fromEntries(rows.map((r) => [r.tech, D(r.ha).toFixed(4)])),
  };
}
