import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, Decimal, interpolate, roundCent, type DecimalLike } from '../money';
import { industrialShiftHPerDay, effectiveRatePerRealH, type ClockModel } from './time';

/**
 * M04-S01/S02/S03 — Dominio industriale puro del motore 3.5.22 (Master §6, §7, §16; Balance `property`, `industry`,
 * `packaging`, `progression`). Nessun accesso al database, nessun valore numerico locale: tutto dal registro.
 * Le scelte interpretative sono documentate in `docs/M04_Decisioni_Progettuali.md` (DEC-036…).
 */

export type BuildingKind = 'production' | 'warehouse' | 'office';
export const BUILDING_KINDS: readonly BuildingKind[] = ['production', 'warehouse', 'office'];
export interface Levels { production: number; warehouse: number; office: number }

const arr = (reg: BalanceRegistry, path: string): number[] => reg.param<number[]>(path);
function at(list: readonly number[], level: number, what: string): number {
  const v = list[level - 1];
  if (!Number.isInteger(level) || level < 1 || v === undefined) throw new Error(`${what}: livello ${level} fuori da 1…${list.length}`);
  return v;
}
export const buildingMaxLevel = (reg: BalanceRegistry, kind: BuildingKind): number => arr(reg, `property.${kind}_area_m2`).length;

export interface BuildingCost { kind: BuildingKind; level: number; areaM2: number; buildEur: Decimal; landEur: Decimal; fitoutEur: Decimal; totalEur: Decimal; depreciableEur: Decimal }
/**
 * Costo di un edificio a livello L (Master §6):
 * produzione `A·production_build + A·(1+yard_to_cover[L])·land`; magazzino `A·warehouse_build + A·(1+extra_land)·land + fitout[L]`;
 * ufficio `A·(office_build + office_land_to_cover·land + office_fitout)`. Terreno e piazzale non ammortizzabili.
 */
export function buildingCost(reg: BalanceRegistry, kind: BuildingKind, level: number): BuildingCost {
  const A = at(arr(reg, `property.${kind}_area_m2`), level, kind);
  const land = reg.param<number>('property.land_eur_m2');
  let build: Decimal; let landEur: Decimal; let fitout = D(0);
  if (kind === 'production') {
    build = D(A).times(reg.param<number>('property.production_build_eur_m2'));
    landEur = D(A).times(D(1).plus(at(arr(reg, 'property.yard_to_cover'), level, 'yard'))).times(land);
  } else if (kind === 'warehouse') {
    build = D(A).times(reg.param<number>('property.warehouse_build_eur_m2'));
    landEur = D(A).times(D(1).plus(reg.param<number>('property.warehouse_extra_land_ratio'))).times(land);
    fitout = D(at(arr(reg, 'property.warehouse_fitout_eur'), level, 'fitout'));
  } else {
    build = D(A).times(reg.param<number>('property.office_build_eur_m2'));
    landEur = D(A).times(reg.param<number>('property.office_land_to_cover')).times(land);
    fitout = D(A).times(reg.param<number>('property.office_fitout_eur_m2'));
  }
  const total = build.plus(landEur).plus(fitout);
  return { kind, level, areaM2: A, buildEur: roundCent(build), landEur: roundCent(landEur), fitoutEur: roundCent(fitout), totalEur: roundCent(total), depreciableEur: roundCent(build.plus(fitout)) };
}

export const productionUsableM2 = (reg: BalanceRegistry, level: number): Decimal =>
  D(at(arr(reg, 'property.production_area_m2'), level, 'production')).times(at(arr(reg, 'property.production_usable_fraction'), level, 'usable'));
/** Posti pallet `floor(A·usable/m2_per_pallet)·rack_levels[L]` (Master §6). */
export function warehousePallets(reg: BalanceRegistry, level: number): number {
  const A = at(arr(reg, 'property.warehouse_area_m2'), level, 'warehouse');
  return Math.floor(A * reg.param<number>('property.warehouse_usable_fraction') / reg.param<number>('property.warehouse_ground_m2_per_pallet')) * at(arr(reg, 'property.warehouse_rack_levels'), level, 'rack');
}
export const officeCapacity = (reg: BalanceRegistry, level: number) => ({
  clients: at(arr(reg, 'property.office_client_capacity'), level, 'office'), prospects: at(arr(reg, 'property.office_prospect_capacity'), level, 'office'),
});

/** Valore base del complesso completo allestito: somma dei tre edifici. */
export function complexValue(reg: BalanceRegistry, l: Levels) {
  const parts = BUILDING_KINDS.map((k) => buildingCost(reg, k, l[k]));
  const sum = (f: (c: BuildingCost) => Decimal) => parts.reduce((s, c) => s.plus(f(c)), D(0));
  return { parts, totalEur: sum((c) => c.totalEur), landEur: sum((c) => c.landEur), depreciableEur: sum((c) => c.depreciableEur) };
}

/** Affitto NPC: canone per annata = `rent_fraction`·valore base completo; deposito `deposit_rent_fraction`·canone; anticipo + deposito alla firma. */
export function rentQuote(reg: BalanceRegistry, level: number) {
  const v = complexValue(reg, { production: level, warehouse: level, office: level }).totalEur;
  const rent = roundCent(v.times(reg.param<number>('property.rent_fraction')));
  const deposit = roundCent(rent.times(reg.param<number>('property.deposit_rent_fraction')));
  return { level, valueEur: v, rentEurSeason: rent, depositEur: deposit, upfrontEur: rent.plus(deposit), minAnnate: reg.param<number>('property.rent_min_annate'), noticeAnnate: reg.param<number>('property.rent_notice_annate') };
}

/**
 * Ampliamento indipendente (solo proprietà), un livello per volta: costo `premium·Δ(costruzione+terreno) + Δallestimento`;
 * durata `<kind>_expand_h[L_nuovo]` ore reali. Si paga solo la differenza, non la parte esistente.
 */
export function expansionQuote(reg: BalanceRegistry, kind: BuildingKind, from: number, to: number) {
  if (to !== from + 1) throw new Error('Ampliamento di un livello per volta');
  const a = buildingCost(reg, kind, from); const b = buildingCost(reg, kind, to);
  const premium = reg.param<number>('property.expansion_premium');
  const landPart = roundCent(b.landEur.minus(a.landEur).times(premium));
  const buildPart = roundCent(b.buildEur.minus(a.buildEur).times(premium).plus(b.fitoutEur.minus(a.fitoutEur)));
  return { kind, from, to, landEur: landPart, buildingEur: buildPart, totalEur: landPart.plus(buildPart), durationH: at(arr(reg, `property.${kind}_expand_h`), to, 'expand_h'), areaM2: b.areaM2 };
}

/** Livelli sbloccati dal livello giocatore (`progression.unlocks`, ultima soglia ≤ livello). */
export function unlockedLevels(reg: BalanceRegistry, playerLevel: number): Levels {
  const u = reg.param<Array<{ player_level: number; production_level: number; warehouse_level: number; office_level: number }>>('progression.unlocks');
  const row = [...u].reverse().find((x) => x.player_level <= playerLevel) ?? u[0]!;
  return { production: row.production_level, warehouse: row.warehouse_level, office: row.office_level };
}
/** Sedi massime: `hq_sites[livello HQ]`, con livello HQ limitato dall'ufficio della sede HQ e da `progression.hq_unlock`. */
export function maxSites(reg: BalanceRegistry, playerLevel: number, hqOfficeLevel: number): number {
  const allowed = reg.param<number[]>('progression.hq_unlock').filter((p) => p <= playerLevel).length;
  return at(arr(reg, 'property.hq_sites'), Math.max(1, Math.min(hqOfficeLevel, allowed)), 'hq_sites');
}

// ------------------------------------------------------------------------------------------------ macchine
export const MACHINE_FAMILIES = ['FR', 'CR', 'SC', 'DN', 'AF', 'RI', 'CO', 'PT', 'IM', 'CF', 'ST'] as const;
export type MachineFamily = (typeof MACHINE_FAMILIES)[number];
export interface MachineSpec {
  entry_eur: number; nominal_capacity: number[]; capacity_unit: string; area_m2: number[] | null; area_anchors: Record<string, number> | null;
  process_eur_per_input: number[] | null; reference_process_eur: number | null; life_work_h: number; maintenance_fraction: number;
}
export function machineSpec(reg: BalanceRegistry, family: string): MachineSpec {
  if (!(MACHINE_FAMILIES as readonly string[]).includes(family)) throw new Error(`Famiglia ${family} inesistente`);
  return reg.param<MachineSpec>(`industry.machines.${family}`);
}
const levelCount = (reg: BalanceRegistry) => reg.param<number>('industry.level_count');
function checkLevel(reg: BalanceRegistry, level: number) { if (!Number.isInteger(level) || level < 1 || level > levelCount(reg)) throw new Error(`Livello ${level} fuori da 1…${levelCount(reg)}`); }

/** Costo fisico (tecnico) al livello L: `entry·Σ_{i<L}(1+g)^i`. */
export function machineTechnicalCost(reg: BalanceRegistry, family: string, level: number): Decimal {
  checkLevel(reg, level);
  const g = D(1).plus(reg.param<number>('industry.upgrade_growth')); const e = D(machineSpec(reg, family).entry_eur);
  let s = D(0); for (let i = 0; i < level; i++) s = s.plus(g.pow(i));
  return roundCent(e.times(s));
}
/** Upgrade verso L: `entry·(1+g)^(L−1)`, non il cumulativo e senza secondo moltiplicatore. */
export function machineUpgradeCost(reg: BalanceRegistry, family: string, toLevel: number): Decimal {
  checkLevel(reg, toLevel);
  return roundCent(D(machineSpec(reg, family).entry_eur).times(D(1).plus(reg.param<number>('industry.upgrade_growth')).pow(toLevel - 1)));
}
/** Ingombro: FR/CR tabellati; secondarie interpolate linearmente tra gli anchor (Master §6, nessun secondo catalogo). */
export function machineArea(reg: BalanceRegistry, family: string, level: number): Decimal {
  checkLevel(reg, level);
  const s = machineSpec(reg, family);
  if (s.area_m2) return D(at(s.area_m2, level, 'area'));
  if (!s.area_anchors) throw new Error(`Ingombro non definito per ${family}`);
  return interpolate(Object.entries(s.area_anchors).map(([x, y]) => ({ x: Number(x), y })).sort((a, b) => a.x - b.x), level);
}
export const machineNominal = (reg: BalanceRegistry, family: string, level: number): number => at(machineSpec(reg, family).nominal_capacity, level, 'capacity');

/** Premio storico di famiglia `exp(c·count^e)`, count = capacità storica installata / capacità della macchina acquistata. */
export function historicalPremium(reg: BalanceRegistry, historicalCapacity: DecimalLike, machineCapacity: DecimalLike): Decimal {
  const count = D(historicalCapacity).div(machineCapacity);
  if (count.lte(0)) return D(1);
  return D(Math.exp(reg.param<number>('industry.price_count_coefficient') * Math.pow(count.toNumber(), reg.param<number>('industry.price_count_exponent'))));
}
/** Livelli di vendita diretta NPC, sblocco per livello giocatore e ore di installazione corrispondenti. */
export function npcOffer(reg: BalanceRegistry, level: number, playerLevel: number): { direct: boolean; unlocked: boolean; requiredPlayerLevel: number | null; installH: number | null } {
  const lv = reg.param<number[]>('industry.npc_direct_levels'); const i = lv.indexOf(level);
  if (i < 0) return { direct: false, unlocked: false, requiredPlayerLevel: null, installH: null };
  const req = reg.param<number[]>('industry.npc_player_unlock')[i]!;
  return { direct: true, unlocked: playerLevel >= req, requiredPlayerLevel: req, installH: reg.param<number[]>('industry.npc_install_h')[i]! };
}
export function machinePurchaseQuote(reg: BalanceRegistry, family: string, level: number, historicalCapacity: DecimalLike) {
  const technical = machineTechnicalCost(reg, family, level);
  const premium = historicalPremium(reg, historicalCapacity, machineNominal(reg, family, level));
  return { technicalEur: technical, premiumFactor: premium, totalEur: roundCent(technical.times(premium)) };
}
/** Slot per famiglia e livello massimo macchina in funzione del livello della produzione. */
export const slotLimits = (reg: BalanceRegistry, productionLevel: number) => ({
  perFamily: at(arr(reg, 'property.machine_count_per_family'), productionLevel, 'slot'), maxMachineLevel: at(arr(reg, 'property.machine_level_cap'), productionLevel, 'cap'),
});
export const upgradeDurationH = (reg: BalanceRegistry, toLevel: number): number => at(arr(reg, 'industry.upgrade_duration_real_h'), toLevel, 'upgrade_h');

// ------------------------------------------------------------------------------------------------ usura (Master §16)
type Node3 = [number, number, number];
/** Fattore di capacità dalla condizione (0–100), colonna 2 di `wear.condition_nodes`. */
export const conditionCapacityFactor = (reg: BalanceRegistry, condition: number): Decimal =>
  interpolate(reg.param<Node3[]>('industry.wear.condition_nodes').map(([x, y]) => ({ x, y })), condition);
/** Fattore di capacità dalla frazione di vita strutturale consumata; 0 al fine vita (arresto obbligatorio). */
export const structuralCapacityFactor = (reg: BalanceRegistry, usedFraction: number): Decimal =>
  usedFraction >= 1 ? D(0) : interpolate(reg.param<Node3[]>('industry.wear.structural_nodes').map(([x, y]) => ({ x, y })), usedFraction);
/** P0-06: ogni upgrade autorizzato moltiplica l'usura strutturale accumulata per (1 − recovery); non azzera l'età. */
export const structuralAfterUpgrade = (reg: BalanceRegistry, usedH: DecimalLike): Decimal => D(usedH).times(D(1).minus(reg.param<number>('industry.wear.upgrade_wear_recovery')));
/**
 * P0-07/P0-23: revisione strutturale al livello massimo (`industry.level_count`), costo `revision_cost`·costo tecnico a nuovo
 * nella configurazione corrente, recupero `revision_life_recovery` della vita consumata, al più `revision_max_per_asset`.
 */
export function revisionQuote(reg: BalanceRegistry, a: { family: string; level: number; usedH: DecimalLike; revisions: number }) {
  const life = machineSpec(reg, a.family).life_work_h; const used = D(a.usedH);
  const max = reg.param<number>('industry.wear.revision_max_per_asset');
  const blocked = a.revisions >= max ? `Revisione strutturale già eseguita: massimo ${max} per asset`
    : used.gte(life) ? 'Asset a fine vita: arresto obbligatorio, nessun ringiovanimento'
    : a.level < levelCount(reg) ? `Revisione solo al livello massimo ${levelCount(reg)}: prima resta l'upgrade` : used.lte(0) ? 'Nessuna vita strutturale consumata' : null;
  return { costEur: roundCent(machineTechnicalCost(reg, a.family, a.level).times(reg.param<number>('industry.wear.revision_cost'))),
    usedAfterH: used.times(D(1).minus(reg.param<number>('industry.wear.revision_life_recovery'))), lifeH: life, blocked };
}
/** Capacità operativa per ora reale (Master §6): nominale × compressione × turno/24 × condizione × struttura. */
export function machineRatePerRealH(reg: BalanceRegistry, clock: ClockModel, family: string, level: number, condition = 100, usedFraction = 0, speed: DecimalLike = 1): Decimal {
  const f = conditionCapacityFactor(reg, condition).times(structuralCapacityFactor(reg, usedFraction)).times(speed);
  return effectiveRatePerRealH(clock, machineNominal(reg, family, level), industrialShiftHPerDay(reg, family, level), f);
}

// ------------------------------------------------------------------------------------------------ silos e inox
export interface SiloBlockSpec { level: number; underground: boolean; tanks: number; tankKg: Decimal; totalKg: Decimal; capexEur: Decimal; technicalEur: Decimal; surfaceM2: Decimal; undergroundM2: Decimal }
/** Blocco di vasche neutre (numero dal registro); interrato: CAPEX × fattore, ingombro sotterraneo + quota d'accesso in superficie. */
export function siloBlockSpec(reg: BalanceRegistry, level: number, underground = false): SiloBlockSpec {
  const tanks = reg.param<number>('industry.silo.tanks_per_block');
  const tankKg = D(at(arr(reg, 'industry.silo.capacity_t_each'), level, 'silo')).times(1000);
  const base = D(at(arr(reg, 'industry.silo.cumulative_eur'), level, 'silo'));
  const above = D(at(arr(reg, 'industry.silo.area_above_m2'), level, 'silo'));
  const f = underground ? reg.param<number>('industry.silo.underground_cost_factor') : 1;
  return { level, underground, tanks, tankKg, totalKg: tankKg.times(tanks), capexEur: roundCent(base.times(f)), technicalEur: roundCent(base),
    surfaceM2: underground ? above.times(reg.param<number>('industry.silo.surface_access_fraction')) : above,
    undergroundM2: underground ? D(at(arr(reg, 'industry.silo.area_below_m2'), level, 'silo')) : D(0) };
}
/** Upgrade blocco (solo vuoto): differenza cumulativa tabellata (× fattore se interrato), durata come le macchine. */
export function siloUpgradeQuote(reg: BalanceRegistry, from: number, to: number, underground: boolean) {
  const a = siloBlockSpec(reg, from, underground); const b = siloBlockSpec(reg, to, underground);
  return { costEur: b.capexEur.minus(a.capexEur), durationH: upgradeDurationH(reg, to), to: b };
}
/** P0-05: predisposizione `underground_preparation_eur_m2` sulla superficie effettivamente predisposta. */
export const undergroundPrepCost = (reg: BalanceRegistry, m2: DecimalLike): Decimal => roundCent(D(m2).times(reg.param<number>('industry.silo.underground_preparation_eur_m2')));
export function undergroundGate(reg: BalanceRegistry, s: { owned: boolean; playerLevel: number; productionLevel: number }): string | null {
  if (!s.owned) return 'Interramento solo su sede di proprietà';
  const pl = reg.param<number>('industry.silo.underground_player_level');
  if (s.playerLevel < pl) return `Interramento dal livello giocatore ${pl}`;
  const min = reg.param<number>('industry.silo.underground_production_min_m2');
  if (at(arr(reg, 'property.production_area_m2'), s.productionLevel, 'production') < min) return `Interramento con produzione di almeno ${min} m²`;
  return null;
}
export function inoxSpec(reg: BalanceRegistry, level: number) {
  return { level, capacityL: D(at(arr(reg, 'industry.inox.capacity_L'), level, 'inox')), capexEur: D(at(arr(reg, 'industry.inox.cumulative_eur'), level, 'inox')), areaM2: D(at(arr(reg, 'industry.inox.area_m2'), level, 'inox')) };
}
export function inoxUpgradeQuote(reg: BalanceRegistry, from: number, to: number) {
  const a = inoxSpec(reg, from); const b = inoxSpec(reg, to);
  return { costEur: b.capexEur.minus(a.capexEur), durationH: at(arr(reg, 'industry.inox.upgrade_h'), to, 'upgrade_h'), to: b };
}

// ------------------------------------------------------------------------------------------------ confezionamento e travaso
/** P0-03: `c_per_net = c_level·((1 − share) + share/speed)`; la riduzione riguarda solo la quota temporale. */
export function packProcessCostPerNet(reg: BalanceRegistry, cLevel: DecimalLike, speed: DecimalLike): Decimal {
  const share = D(reg.param<number>('industry.pack_process_time_share'));
  return D(cLevel).times(D(1).minus(share).plus(share.div(speed)));
}
/** Costo di processo di riferimento per livello delle secondarie/confezionamento: base × `secondary_cost_factor[L]`. */
export function secondaryProcessEur(reg: BalanceRegistry, family: string, level: number): Decimal {
  const s = machineSpec(reg, family);
  if (s.reference_process_eur === null) throw new Error(`${family}: costo per livello tabellato, non secondario`);
  return D(s.reference_process_eur).times(at(arr(reg, 'industry.secondary_cost_factor'), level, 'factor'));
}
export interface PackFormat { id: string; formato: string; famiglia: string; netto: number; prezzo_imballo: number; unita_pallet: number; unita_cartone: number; cartoni_pallet: number }
export const packFormat = (reg: BalanceRegistry, id: string): PackFormat | undefined => reg.param<PackFormat[]>('packaging.formats').find((f) => f.id === id);
/**
 * Preventivo di confezionamento su una linea IM (olio) o CF (olive): unità, cartoni e pallet consumati una volta,
 * materiali al prezzo base senza sconti presunti, processo con la ripartizione tempo/massa, capacità e durata.
 * Fusti e IBC (unita_pallet 0) non usano la linea: travaso diretto.
 */
export function packagingQuote(reg: BalanceRegistry, clock: ClockModel, i: { formatId: string; netQty: DecimalLike; family: 'IM' | 'CF'; level: number; condition?: number; usedFraction?: number }) {
  const f = packFormat(reg, i.formatId);
  if (!f) throw new Error('Formato inesistente');
  if (f.unita_pallet === 0) return { blocked: 'Fusti e IBC non usano IM/CF: travaso diretto (OE-067)' } as const;
  if ((i.family === 'IM') !== (f.famiglia === 'olio')) return { blocked: f.famiglia === 'olio' ? 'Formati olio sulla linea IM' : 'Olive e patè sulla linea CF' } as const;
  const speed = reg.param<Record<string, number>>('industry.pack_speed')[f.id];
  if (speed === undefined) return { blocked: `Velocità di confezionamento non definita per ${f.id}` } as const;
  const units = D(i.netQty).div(f.netto).ceil();
  const cartons = f.unita_cartone > 0 ? units.div(f.unita_cartone).ceil() : D(0);
  const pallets = units.div(f.unita_pallet).ceil();
  const packEur = roundCent(units.times(f.prezzo_imballo));
  const cartonEur = roundCent(cartons.times(reg.param<number>('packaging.carton_eur')));
  const palletEur = roundCent(pallets.times(reg.param<number>('packaging.pallet_eur')));
  const cLevel = secondaryProcessEur(reg, i.family, i.level);
  const perNet = packProcessCostPerNet(reg, cLevel, speed);
  const rate = machineRatePerRealH(reg, clock, i.family, i.level, i.condition ?? 100, i.usedFraction ?? 0, speed);
  return {
    blocked: null, format: f, speed, units, cartons, pallets, fullPallets: units.div(f.unita_pallet).floor(), partialUnits: units.mod(f.unita_pallet),
    materials: { packEur, cartonEur, palletEur, totalEur: packEur.plus(cartonEur).plus(palletEur) },
    process: { cLevelPerNet: cLevel, perNet, totalEur: roundCent(perNet.times(i.netQty)) }, ratePerRealH: rate, durationRealH: D(i.netQty).div(rate),
  };
}
/** P0-04: travaso diretto sfuso, una volta sulla quantità effettivamente trasferita, senza CF/IM, esclusi logistica e contenitori. */
export function transferProcessCost(reg: BalanceRegistry, product: 'olives' | 'oil', qty: DecimalLike): Decimal {
  const t = reg.param<{ olives_eur_kg: number; oil_eur_L: number }>('industry.transfer_process_eur');
  return roundCent(D(qty).times(product === 'olives' ? t.olives_eur_kg : t.oil_eur_L));
}

// ------------------------------------------------------------------------------------------------ cespiti: ammortamento e manutenzione
/** Edifici: quota costante del valore ammortizzabile su `life_building_annate`; manutenzione `maintenance_building`. */
export const buildingSeasonCharges = (reg: BalanceRegistry, depreciable: DecimalLike) => ({
  depreciationEur: roundCent(D(depreciable).div(reg.param<number>('property.life_building_annate'))), maintenanceEur: roundCent(D(depreciable).times(reg.param<number>('property.maintenance_building'))),
});
/**
 * Serbatoi (silos, inox): vita in annate, ammortamento costante; perdita di condizione `condition_loss_normal.tank` punti per annata
 * ripristinata automaticamente a costo `maintenance_fraction`·costo tecnico in proporzione ai punti (DEC-036).
 */
export function tankSeasonCharges(reg: BalanceRegistry, kind: 'silo' | 'inox', technical: DecimalLike, capex: DecimalLike) {
  const life = reg.param<number>(`industry.${kind}.life_annate`);
  return { depreciationEur: roundCent(D(capex).div(life)), maintenanceEur: roundCent(D(technical).times(reg.param<number>(`industry.${kind}.maintenance_fraction`))), conditionLoss: reg.param<Record<string, number>>('industry.wear.condition_loss_normal').tank! };
}
/** Macchine: vita in ore di lavoro, ammortamento per uso effettivo capex·Δwork_h/life_work_h (DEC-036); nessuna quota senza lavoro. */
export const machineUsageDepreciation = (reg: BalanceRegistry, family: string, capex: DecimalLike, workH: DecimalLike): Decimal =>
  roundCent(D(capex).times(workH).div(machineSpec(reg, family).life_work_h));
