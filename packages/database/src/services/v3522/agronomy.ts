import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { plantsPerHa, type Tech } from '@olive/simulation/v3522';
import type { BalanceRegistry } from '@olive/balance/v3522';
import { many, maybeOne, type Queryable } from '../../db';
import { loadWorldV3522 } from './context';
import { listPlots, type PlotDto } from './land';
import { irrigationForPlot, irrigationQuote, type IrrigationDto } from './irrigation';

/**
 * M03-S02 — Base del motore agronomico: cartella del terreno, trattamenti cumulativi e parco macchine.
 * Solo lettura e guardie: la programmazione cumulativa multiprodotto resta BLOCCATA da P0-26
 * (`agriculture.cumulative_scheduler`) e clima/bilancio idrico da P0-01. L'installazione irrigua è sbloccata (P0-02 approvato).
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
    water: Availability<never>;
    forecast: Availability<never>;
    treatments: { status: 'blocked' | 'empty'; blockers: Blocker[]; passes: number };
  };
  /** Impianto irriguo del terreno (P0-02 approvato): installazione e stato. */
  irrigation: IrrigationDto;
  history: Array<{ type: 'purchase' | 'starter_grant' | 'irrigation' | 'state'; at: string; label: string }>;
  compatibleActions: Array<{ key: string; label: string; enabled: boolean; reason: string | null }>;
}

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
  return {
    plot,
    biology: { initialHealth: bio('initial_health'), healthFloor: bio('health_floor'), initialFertility: bio('initial_fertility'), fertilityFloor: bio('fertility_floor'), initialReserves: bio('initial_reserves') },
    sections: {
      water: unavailable(clim[0] ? `Bilancio idrico non calcolabile: ${clim[0].reason} (${clim[0].key})` : 'Bilancio idrico non disponibile in questa tranche'),
      forecast: unavailable(clim[0] ? `Previsione di raccolto non calcolabile: ${clim[0].reason} (${clim[0].key})` : 'Previsione non disponibile'),
      treatments: { status: Number(passes?.n ?? 0) > 0 ? 'blocked' : 'empty', blockers: sched, passes: Number(passes?.n ?? 0) },
    },
    irrigation,
    history,
    compatibleActions: [
      { key: 'treatments', label: 'Trattamenti cumulativi', enabled: false, reason: sched[0] ? `${sched[0].key}: ${sched[0].reason}` : null },
      { key: 'harvest', label: 'Raccolta', enabled: false, reason: 'Raccolta in M03-S03 (non ancora implementata)' },
      { key: 'irrigation', label: 'Impianto irriguo', enabled: irrQuote.blocked === null, reason: irrQuote.blocked?.reason ?? null },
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
  scheduler: { status: 'blocked'; blockers: Blocker[] };
  /** Preventivo/autorizzazione: richiedono scheduler (P0-26), mezzi (parco) e CT; non disponibili in questa tranche. */
  quote: { status: 'unavailable'; reason: string };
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
  const blockers = blockersFor(reg, [SCHEDULER_KEY]);
  return {
    scheduler: { status: 'blocked', blockers },
    quote: { status: 'unavailable', reason: blockers[0] ? `Programmazione cumulativa bloccata da ${blockers[0].key}: ${blockers[0].reason}` : 'Preventivo non disponibile in questa tranche' },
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

/** Programmazione di una catena di passaggi: bloccata finché P0-26 non è risolto. Non scrive nulla. */
export async function requestTreatmentChain(q: Queryable, worldId: string): Promise<never> {
  const w = await loadWorldV3522(q, worldId);
  const b = blockersFor(w.reg, [SCHEDULER_KEY]);
  throw new DomainError('PARAMETER_PENDING', `Trattamenti cumulativi bloccati: ${b.map((x) => `${x.key} (${x.reason})`).join('; ') || SCHEDULER_KEY}`, { blockers: b });
}

// ----------------------------------------------------------------------------------------------------- parco macchine
export interface MachineDto {
  id: string; asset: string; tier: string; capexEur: string; lifeYears: number; powerCv: number | null; tractorMin: string | null;
  hourlyEur: Availability<string>; capacityPerWorkH: Availability<string>; tank: Availability<number> | null; maintenanceAnnualEur: string;
}

export interface MachinePark {
  catalog: MachineDto[];
  owned: Array<never>;
  purchase: { status: 'unavailable'; reason: string };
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
      hourlyEur: m.hourly_eur === null ? unavailable('Costo orario null nel Balance (DEC-009): da definire') : { status: 'available', value: toMoneyString(m.hourly_eur) },
      capacityPerWorkH: m.capacity_per_work_h === null
        ? unavailable(isTractor ? 'Non applicabile: il trattore fornisce trazione, non ha capacità propria (DEC-009, da confermare)' : 'Capacità null nel Balance (DEC-009): da definire')
        : { status: 'available', value: `${m.capacity_per_work_h} ${m.unit ?? ''}`.trim() },
      tank: m.tank === null ? null : { status: 'available', value: m.tank },
      maintenanceAnnualEur: toMoneyString(D(m.capex).times(frac)),
    };
  });
  return {
    catalog, owned: [],
    purchase: { status: 'unavailable', reason: 'L\'acquisto di mezzi e attrezzi arriva con la prossima tranche agronomica (M03-S06); nessun mezzo è posseduto da alcuna azienda' },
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
