import { DomainError } from '@olive/shared';
import { coverWithRevolving } from './revolving';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import {
  ACCOUNT, BUILDING_KINDS, MACHINE_FAMILIES, buildingCost, buildingMaxLevel, buildingSeasonCharges, complexValue, districtById, eventSpec, expansionQuote,
  inoxSpec, inoxUpgradeQuote, machineArea, machineInBenefit, machineNominal, machinePurchaseQuote, machineRatePerRealH, machineSpec, machineTechnicalCost, machineUpgradeCost,
  machineMaintenanceCost, machineUsageDepreciation, maxSites, npcOffer, officeCapacity, productionUsableM2, rentQuote, revisionQuote, seasonPosition, siloBlockSpec, siloUpgradeQuote,
  slotLimits, structuralAfterUpgrade, tankSeasonCharges, undergroundGate, undergroundPrepCost, unlockedLevels, upgradeDurationH, warehousePallets,
  type BuildingKind, type Levels,
} from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { vacationCompanyIds } from './vacation-state';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { machineFinanceableLife } from './credit';
import { m09s02Active } from './management';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { consumeCashReservation, reserveCashV3522 } from './reservations';
import { ACCUMULATED_DEPRECIATION_ACCOUNT, DEPRECIATION_ACCOUNT, DIRECT_COST_ACCOUNT, MACHINE_ASSET_ACCOUNT, SUPPLIER_PAYABLE_ACCOUNT } from './agri-assets';
import { openPayable } from './supplier-credit';
import { commitFinancing, settlePurchase, type FinancingRequest } from './loans';
import { checkTanksEndOfLife, logMaintenance } from './industry-lifecycle';
import type pg from 'pg';

/**
 * M04-S01/S02 — Immobili, layout e cespiti industriali del motore 3.5.22 (Master §6, §16). Server autoritativo:
 * preventivo, conferma idempotente, commit atomico; ogni azione bloccata espone il motivo. Nessun finanziamento (M08):
 * solo liquidità propria. Funzioni pure in `@olive/simulation/v3522/industry`.
 */
export const LAND_ACCOUNT = '1500';
export const BUILDING_ACCOUNT = '1520';
export const DEPOSIT_ACCOUNT = '1300';
export const RENT_ACCOUNT = '5200';
const H_MS = 3_600_000;
const SRC = { expansion: 'ind_expansion', upgrade: 'ind_upgrade', blend: 'ind_blend' } as const;

type Blocked = { code: string; reason: string } | null;
const block = (code: string, reason: string): Blocked => ({ code, reason });
const money = (v: Decimal | string) => toMoneyString(v);
/** Azione bloccata da una regola: codice generico ACTION_BLOCKED (409) con il motivo specifico nei dettagli. */
export const blockedError = (reason: string, message: string) => new DomainError('ACTION_BLOCKED', message, { reason });

export interface SiteRow {
  id: string; world_id: string; company_id: string; district_id: string; tenure: 'owned' | 'rented'; is_hq: boolean; production_level: number; warehouse_level: number;
  office_level: number; site_kind: 'industrial' | 'oil_depot'; status: string; land_eur: string; building_eur: string; depreciated_eur: string; underground_prepared_m2: string; acquired_at: Date; acquired_season_no: number;
}
export interface AssetRow {
  id: string; site_id: string; company_id: string; world_id: string; kind: 'machine' | 'silo_block' | 'inox'; family: string | null; level: number; underground: boolean;
  area_m2: string; underground_m2: string; status: string; ready_at: Date | null; condition: string; work_h: string; structural_used_h: string; revisions: number;
  capacity_counted: string; technical_eur: string; capex_eur: string; premium_factor: string; depreciated_eur: string; acquired_at: Date; acquired_season_no: number; in_level?: number;
}
export const SITE_COLS = `id, world_id, company_id, district_id, tenure, is_hq, production_level, warehouse_level, office_level, site_kind, status, land_eur::text, building_eur::text,
  depreciated_eur::text, underground_prepared_m2::text, acquired_at, acquired_season_no`;
export const ASSET_COLS = `id, site_id, company_id, world_id, kind, family, level, underground, area_m2::text, underground_m2::text, status, ready_at, condition::text, work_h::text,
  structural_used_h::text, revisions, capacity_counted::text, technical_eur::text, capex_eur::text, premium_factor::text, depreciated_eur::text, acquired_at, acquired_season_no, in_level`;

export async function playerLevel(q: Queryable, companyId: string): Promise<number> {
  return (await one<{ player_level: number }>(q, 'SELECT player_level FROM companies WHERE id = $1', [companyId])).player_level;
}
async function activeSites(q: Queryable, companyId: string): Promise<SiteRow[]> {
  return many<SiteRow>(q, `SELECT ${SITE_COLS} FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY acquired_at, id`, [companyId]);
}
export async function siteFor(q: Queryable, worldId: string, companyId: string, siteId: string, lock = false): Promise<SiteRow> {
  if (!/^[0-9a-f-]{36}$/i.test(siteId)) throw new DomainError('NOT_FOUND', 'Sede inesistente');
  const s = await maybeOne<SiteRow>(q, `SELECT ${SITE_COLS} FROM ind_sites WHERE id = $1 AND company_id = $2 AND world_id = $3 ${lock ? 'FOR UPDATE' : ''}`, [siteId, companyId, worldId]);
  if (!s || s.status !== 'active') throw new DomainError('NOT_FOUND', 'Sede inesistente o non dell’azienda');
  return s;
}
export async function siteAssets(q: Queryable, siteId: string): Promise<AssetRow[]> {
  return many<AssetRow>(q, `SELECT ${ASSET_COLS} FROM ind_assets WHERE site_id = $1 AND status <> 'retired' ORDER BY kind, family NULLS LAST, acquired_at, id`, [siteId]);
}
/** Area occupata: ingombro installato, in installazione e riservato per gli upgrade in corso (area dopo upgrade). */
export async function footprint(q: Queryable, siteId: string): Promise<{ surfaceM2: Decimal; undergroundM2: Decimal }> {
  const r = await one<{ s: string; u: string }>(q,
    `SELECT coalesce(sum(greatest(a.area_m2, coalesce(u.area_after_m2, 0))),0)::text AS s, coalesce(sum(a.underground_m2),0)::text AS u
       FROM ind_assets a LEFT JOIN ind_upgrades u ON u.asset_id = a.id AND u.status = 'running' WHERE a.site_id = $1 AND a.status <> 'retired'`, [siteId]);
  return { surfaceM2: D(r.s), undergroundM2: D(r.u) };
}
// Deposito da 50 m²: 30 m² di zona macchine (25,5 utili con margine di servizio) + 20 m² scorte.
const DEPOT_WORK_M2 = 30, DEPOT_STOCK_M2 = 20;
export function depotPallets(w: WorldV3522) { return Math.floor(DEPOT_STOCK_M2 * w.reg.param<number>('property.warehouse_usable_fraction') / w.reg.param<number>('property.warehouse_ground_m2_per_pallet')); }
export function siteUsableM2(w: WorldV3522, s: SiteRow) { return s.site_kind === 'oil_depot' ? D(DEPOT_WORK_M2).times(w.reg.param<number[]>('property.production_usable_fraction')[0]!) : productionUsableM2(w.reg, s.production_level); }
function depotRent(w: WorldV3522) {
  const full = rentQuote(w.reg, 1); const c = buildingCost(w.reg, 'warehouse', 1);
  const valueEur = c.totalEur.times(50).div(c.areaM2).toDecimalPlaces(2);
  const rentEurSeason = valueEur.times(w.reg.param<number>('property.rent_fraction')).toDecimalPlaces(2);
  const depositEur = rentEurSeason.times(w.reg.param<number>('property.deposit_rent_fraction')).toDecimalPlaces(2);
  return {...full, valueEur, rentEurSeason, depositEur, upfrontEur: rentEurSeason.plus(depositEur)};
}
function depotBuildings(w: WorldV3522) { return [
  {...buildingDto(w,'production',1), areaM2: DEPOT_WORK_M2, usableM2: siteUsableM2(w, {site_kind:'oil_depot'} as SiteRow).toNumber(), valueEur:'0.00'},
  {...buildingDto(w,'warehouse',1), areaM2: DEPOT_STOCK_M2, palletPlaces: depotPallets(w), valueEur:'0.00'},
]; }
const levelsOf = (s: SiteRow): Levels => ({ production: s.production_level, warehouse: s.warehouse_level, office: s.office_level });
async function hqOfficeLevel(q: Queryable, companyId: string): Promise<number> {
  const hq = await maybeOne<{ office_level: number }>(q, `SELECT office_level FROM ind_sites WHERE company_id = $1 AND is_hq AND status = 'active'`, [companyId]);
  return hq?.office_level ?? 1;
}
export async function siteLimit(q: Queryable, w: WorldV3522, companyId: string, pl: number) {
  const count = (await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM ind_sites WHERE company_id = $1 AND status <> 'closed'`, [companyId])).n; // anche sedi in costruzione o sospese
  return { count: Number(count), max: maxSites(w.reg, pl, await hqOfficeLevel(q, companyId)) };
}

// ------------------------------------------------------------------------------------------------ OE-003 / OE-016
function buildingDto(w: WorldV3522, kind: BuildingKind, level: number) {
  const c = buildingCost(w.reg, kind, level);
  return { kind, level, areaM2: c.areaM2, valueEur: money(c.totalEur),
    ...(kind === 'production' ? { usableM2: productionUsableM2(w.reg, level).toNumber(), ...slotLimits(w.reg, level) } : {}),
    ...(kind === 'warehouse' ? { palletPlaces: warehousePallets(w.reg, level) } : {}),
    ...(kind === 'office' ? officeCapacity(w.reg, level) : {}) };
}
async function assetDto(w: WorldV3522, a: AssetRow, now: Date) {
  const base = { id: a.id, kind: a.kind, family: a.family, level: a.level, underground: a.underground, areaM2: Number(a.area_m2), undergroundM2: Number(a.underground_m2),
    status: a.status, readyAt: a.ready_at?.toISOString() ?? null, condition: Number(a.condition), capexEur: a.capex_eur, technicalEur: a.technical_eur,
    bookValueEur: money(D(a.capex_eur).minus(a.depreciated_eur)), revisions: a.revisions, acquiredAt: a.acquired_at.toISOString() };
  if (a.kind === 'machine') {
    const s = machineSpec(w.reg, a.family!); const used = Number(a.structural_used_h) / s.life_work_h;
    const op = a.status === 'active'; const inb = machineInBenefit(w.reg, a.in_level ?? 0); // retrofit installato (livelli senza componente fisica: vedi pipeline)
    const micro=isMicro(a);
    return { ...base, micro, nominal: micro?250:machineNominal(w.reg, a.family!, a.level), unit: s.capacity_unit, workH: Number(a.work_h), structuralUsedH: Number(a.structural_used_h), lifeWorkH: s.life_work_h,
      inLevel: a.in_level ?? 0, inBenefit: inb,
      residualLifeFraction: Math.max(0, 1 - used), ratePerRealH: op ? machineRatePerRealH(w.reg, w.clock, a.family!, a.level, Number(a.condition), used).times(micro?0.5:1).times(1 + inb.capacity).toNumber() : 0,
      processEurPerInput: micro?0.18:s.process_eur_per_input ? s.process_eur_per_input[a.level - 1] : null, operational: op, now: now.toISOString() };
  }
  if (a.kind === 'silo_block') { const b = siloBlockSpec(w.reg, a.level, a.underground); return { ...base, tanks: b.tanks, tankKg: b.tankKg.toNumber(), totalKg: b.totalKg.toNumber(), lifeAnnate: w.reg.param<number>('industry.silo.life_annate') }; }
  const t = inoxSpec(w.reg, a.level);
  return { ...base, capacityL: t.capacityL.toNumber(), lifeAnnate: w.reg.param<number>('industry.inox.life_annate') };
}
export async function industryOverview(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const pl = await playerLevel(q, companyId);
  const sites = await activeSites(q, companyId);
  const out = [];
  for (const s of sites) {
    const fp = await footprint(q, s.id); const usable = siteUsableM2(w, s);
    const assets = await Promise.all((await siteAssets(q, s.id)).map((a) => assetDto(w, a, now)));
    const exp = await many<{ building: string; to_level: number; ready_at: Date }>(q, `SELECT building, to_level, ready_at FROM ind_expansions WHERE site_id = $1 AND status = 'running'`, [s.id]);
    const lease = s.tenure === 'rented' ? await maybeOne<{ rent_eur_season: string; deposit_eur: string; start_season_no: number; min_end_season_no: number; notice_season_no: number | null; end_season_no: number | null; unpaid_eur: string }>(q,
      'SELECT rent_eur_season::text, deposit_eur::text, start_season_no, min_end_season_no, notice_season_no, end_season_no, unpaid_eur::text FROM ind_leases WHERE site_id = $1', [s.id]) : null;
    out.push({ id: s.id, siteKind: s.site_kind, districtId: s.district_id, tenure: s.tenure, isHq: s.is_hq, acquiredAt: s.acquired_at.toISOString(),
      buildings: s.site_kind === 'oil_depot' ? depotBuildings(w) : BUILDING_KINDS.map((k) => buildingDto(w, k, levelsOf(s)[k])),
      area: { usableM2: usable.toNumber(), usedM2: fp.surfaceM2.toNumber(), freeM2: Math.max(0, usable.minus(fp.surfaceM2).toNumber()), undergroundPreparedM2: Number(s.underground_prepared_m2), undergroundUsedM2: fp.undergroundM2.toNumber() },
      assets, expansions: exp.map((e) => ({ building: e.building, toLevel: e.to_level, readyAt: e.ready_at.toISOString() })),
      lease: lease ? { rentEurSeason: lease.rent_eur_season, depositEur: lease.deposit_eur, startSeasonNo: lease.start_season_no, minEndSeasonNo: lease.min_end_season_no,
        noticeSeasonNo: lease.notice_season_no, endSeasonNo: lease.end_season_no, unpaidEur: lease.unpaid_eur } : null,
      bookValueEur: money(D(s.land_eur).plus(s.building_eur).minus(s.depreciated_eur)) });
  }
  return { playerLevel: pl, playerLevelNote: 'Progressione (XP) non ancora attiva: livello giocatore iniziale (M09)', sites: out, limits: await siteLimit(q, w, companyId, pl),
    notes: ['Il complesso industriale comprende tre edifici; il deposito olio è una sede commerciale compatta.', 'Manutenzione ordinaria automatica a fine annata; usura e vita strutturale separate.'] };
}

/** OE-016 / OE-058: offerte di complessi pronti e in affitto, ampliamenti per sede, con blocchi motivati. */
export async function propertyOffers(q: Queryable, worldId: string, companyId: string) {
  const w = await loadWorldV3522(q, worldId); const reg = w.reg; const pl = await playerLevel(q, companyId);
  const unl = unlockedLevels(reg, pl); const lim = await siteLimit(q, w, companyId, pl);
  const cash = await one<{ b: string }>(q, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId]);
  const reserved = await one<{ r: string }>(q, `SELECT coalesce(sum(amount),0)::text AS r FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [companyId]);
  const avail = D(cash.b).minus(reserved.r);
  const levelGate = (L: number): Blocked => (L > Math.min(unl.production, unl.warehouse, unl.office) ? block('LEVEL_LOCKED', `Livello ${L} non sbloccato al livello giocatore ${pl} (progression.unlocks)`) : null);
  const siteGate: Blocked = lim.count >= lim.max ? block('SITE_LIMIT', `Limite sedi raggiunto (${lim.count}/${lim.max}, HQ e livello giocatore)`) : null;
  const ready = []; const rental = [];
  for (let L = 1; L <= reg.param<number>('property.ready_purchase_max_level'); L++) {
    const c = complexValue(reg, { production: L, warehouse: L, office: L });
    const b = levelGate(L) ?? siteGate ?? (avail.lt(c.totalEur) ? block('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente') : null);
    ready.push({ level: L, totalEur: money(c.totalEur), landEur: money(c.landEur), depreciableEur: money(c.depreciableEur), buildings: BUILDING_KINDS.map((k) => buildingDto(w, k, L)), blocked: b });
  }
  for (let L = 1; L <= reg.param<number>('property.rental_max_level'); L++) {
    const r = rentQuote(reg, L);
    const b = (L <= 2 ? null : levelGate(L)) ?? siteGate ?? (avail.lt(r.upfrontEur) ? block('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per canone anticipato e deposito') : null);
    rental.push({ level: L, valueEur: money(r.valueEur), rentEurSeason: money(r.rentEurSeason), depositEur: money(r.depositEur), upfrontEur: money(r.upfrontEur), minAnnate: r.minAnnate, noticeAnnate: r.noticeAnnate,
      buildings: BUILDING_KINDS.map((k) => buildingDto(w, k, L)), blocked: b });
  }
  const dep = depotRent(w);
  const oilDepot = { level: 1, buildings: depotBuildings(w), valueEur: money(dep.valueEur), rentEurSeason: money(dep.rentEurSeason), depositEur: money(dep.depositEur), upfrontEur: money(dep.upfrontEur), minAnnate: dep.minAnnate, noticeAnnate: dep.noticeAnnate, blocked: siteGate ?? (avail.lt(dep.upfrontEur) ? block('INSUFFICIENT_FUNDS', 'Liquidità insufficiente') : null) };
  const expansions = [];
  for (const s of await activeSites(q, companyId)) {
    if (s.site_kind === "oil_depot") continue;
    const running = await many<{ building: string }>(q, `SELECT building FROM ind_expansions WHERE site_id = $1 AND status = 'running'`, [s.id]);
    for (const k of BUILDING_KINDS) {
      const L = levelsOf(s)[k];
      const top = L >= buildingMaxLevel(reg, k);
      const qte = top ? null : expansionQuote(reg, k, L, L + 1);
      const b = s.tenure !== 'owned' ? block('RENTED', 'Solo la proprietà può ampliare: sede in affitto')
        : top ? block('MAX_LEVEL', 'Livello massimo raggiunto')
        : L + 1 > unl[k] ? block('LEVEL_LOCKED', `Livello ${L + 1} non sbloccato al livello giocatore ${pl}`)
        : running.some((x) => x.building === k) ? block('RUNNING', 'Ampliamento già in corso')
        : avail.lt(qte!.totalEur) ? block('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente') : null;
      expansions.push({ siteId: s.id, districtId: s.district_id, building: k, from: L, to: top ? null : L + 1, quote: qte ? { landEur: money(qte.landEur), buildingEur: money(qte.buildingEur), totalEur: money(qte.totalEur), durationH: qte.durationH, areaM2: qte.areaM2 } : null, blocked: b });
    }
  }
  return {
    playerLevel: pl, unlocked: unl, limits: lim, availableEur: money(avail), ready, rental, oilDepot, expansions,
    districts: reg.param<Array<{ district_id: string; localita: string; cultivar: string }>>('land.districts').map(d => ({ id: d.district_id, name: d.localita, cultivar: d.cultivar })),
    construction: { blocked: null, route: '/stabilimenti/costruzione' },
    financing: { blocked: null, note: 'Mutuo o finanziamento strumentale richiesto nella conferma dell’acquisto (sede, ampliamento, macchina, silos, upgrade): garanzia il bene acquistato, erogazione diretta al fornitore al completamento.' },
    sale: { blocked: block('MODULE', 'Vendita di sedi e asset tramite asta (M06)') },
    retailOnRental: { blocked: null, route: '/commerciale/retail', note: 'Centro vendita consentito anche su complesso in affitto (3.5.22.9, variante A): ammortamento entro la durata residua, residuo a 5950 alla cessazione' },
    rules: ['Affitto di complessi completi oppure deposito olio 50 m²; nessuna proprietà mista o riscatto.',
      'Ampliamento: si paga la differenza; la capacità esistente resta attiva durante i lavori, la nuova dopo il completamento.'],
  };
}

async function requireDistrict(w: WorldV3522, districtId: string) { if (!districtById(w.reg, districtId)) throw new DomainError('NOT_FOUND', 'Distretto inesistente'); }

/** Acquisto atomico di un complesso pronto (tre edifici dello stesso livello): terreno 1500, edifici 1520, cassa 1000. */
export async function buySite(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; districtId: string; level: number; idempotencyKey: string; now: Date; expectedTotalEur?: string; financing?: FinancingRequest }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId); // serializza le operazioni economiche dell'azienda prima del controllo d'idempotenza
    const prev = await maybeOne<{ id: string; district_id: string; production_level: number; tenure: string }>(tx, 'SELECT id, district_id, production_level, tenure FROM ind_sites WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.district_id !== i.districtId || prev.production_level !== i.level || prev.tenure !== 'owned') throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro acquisto'); return { created: false, siteId: prev.id }; }
    const w = await loadWorldV3522(tx, i.worldId); await requireDistrict(w, i.districtId);
    const pl = await playerLevel(tx, i.companyId); const unl = unlockedLevels(w.reg, pl);
    if (!Number.isInteger(i.level) || i.level < 1 || i.level > w.reg.param<number>('property.ready_purchase_max_level')) throw new DomainError('VALIDATION_ERROR', 'Livello non acquistabile pronto: oltre si costruisce (OE-060)');
    if (i.level > Math.min(unl.production, unl.warehouse, unl.office)) throw blockedError('LEVEL_LOCKED', `Livello ${i.level} non sbloccato al livello giocatore ${pl}`);
    const lim = await siteLimit(tx, w, i.companyId, pl);
    if (lim.count >= lim.max) throw blockedError('SITE_LIMIT', `Limite sedi raggiunto (${lim.count}/${lim.max})`);
    const c = complexValue(w.reg, { production: i.level, warehouse: i.level, office: i.level });
    if (i.expectedTotalEur && i.expectedTotalEur !== money(c.totalEur)) throw new DomainError('QUOTE_EXPIRED', 'Prezzo cambiato: ricalcolato, conferma di nuovo');
    const avail = await lockOwnCash(tx, i.companyId);
    if (!i.financing && avail.lt(c.totalEur)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: money(c.totalEur), available: money(avail) });
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const s = await one<{ id: string }>(tx, `INSERT INTO ind_sites(world_id, company_id, district_id, tenure, is_hq, production_level, warehouse_level, office_level, land_eur, building_eur, acquired_at, acquired_season_no, balance_version_id, idempotency_key)
      VALUES ($1,$2,$3,'owned',$4,$5,$5,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [i.worldId, i.companyId, i.districtId, lim.count === 0, i.level, money(c.landEur), money(c.depreciableEur), i.now, season, w.balanceVersionId, i.idempotencyKey]);
    await createIntakeLocation(tx, s.id);
    if (i.financing) await commitFinancing(tx, i.worldId, i.companyId, { purpose: 'building', assetAccount: BUILDING_ACCOUNT, sourceType: 'ind_site', sourceRef: s.id, assetPriceEur: money(c.totalEur),
      assetLifeAnnate: w.reg.param<number>('property.life_building_annate'), collateral: { kind: 'site', assetRef: s.id, componentRef: s.id, owned: true, starterConcession: false, onRentedProperty: false, bookValueEur: null } }, i.financing, i.now);
    const pay = await settlePurchase(tx, { companyId: i.companyId, sourceType: 'ind_site', sourceRef: s.id, totalEur: money(c.totalEur), at: i.now, cash: null, verify: { owned: true } });
    await postEntry(tx, { companyId: i.companyId, eventId: `ind-site:${s.id}`, postingKey: 'capex', effectiveAt: i.now, description: `Acquisto complesso industriale livello ${i.level} (${i.districtId})${pay.loanId ? ' con mutuo immobiliare' : ''}`,
      lines: [{ accountCode: LAND_ACCOUNT, debit: money(c.landEur) }, { accountCode: BUILDING_ACCOUNT, debit: money(c.depreciableEur) }, ...pay.lines] });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_SITE_BOUGHT', aggregateType: 'ind_site', aggregateId: s.id, payload: { level: i.level, districtId: i.districtId, totalEur: money(c.totalEur) }, actor: `user:${i.userId}` });
    return { created: true, siteId: s.id, totalEur: money(c.totalEur) };
  });
}

/** Affitto NPC di un complesso completo (OE-058): canone anticipato dell'annata (5200) e deposito (1300). */
export async function rentSite(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; districtId: string; level: number; idempotencyKey: string; now: Date; expectedUpfrontEur?: string; siteKind?: "industrial" | "oil_depot" }) {
  return withTx(pool, async (tx) => {
    const depot = i.siteKind === "oil_depot";
    if (depot && i.level !== 1) throw new DomainError("VALIDATION_ERROR", "Deposito olio disponibile a livello 1");
    await lockOwnCash(tx, i.companyId); // serialize before idempotency check, as buySite does
    const prev = await maybeOne<{ id: string; district_id: string; production_level: number; tenure: string; site_kind: string }>(tx, 'SELECT id, district_id, production_level, tenure, site_kind FROM ind_sites WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.district_id !== i.districtId || prev.production_level !== i.level || prev.tenure !== 'rented' || prev.site_kind !== (depot ? 'oil_depot' : 'industrial')) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro contratto'); return { created: false, siteId: prev.id }; }
    const w = await loadWorldV3522(tx, i.worldId); await requireDistrict(w, i.districtId);
    const pl = await playerLevel(tx, i.companyId); const unl = unlockedLevels(w.reg, pl);
    if (!Number.isInteger(i.level) || i.level < 1 || i.level > w.reg.param<number>('property.rental_max_level')) throw new DomainError('VALIDATION_ERROR', 'Livello non disponibile in affitto');
    if (i.level > Math.max(2, Math.min(unl.production, unl.warehouse, unl.office))) throw blockedError('LEVEL_LOCKED', `Livello ${i.level} non sbloccato al livello giocatore ${pl}`);
    const lim = await siteLimit(tx, w, i.companyId, pl);
    if (lim.count >= lim.max) throw blockedError('SITE_LIMIT', `Limite sedi raggiunto (${lim.count}/${lim.max})`);
    const r = depot ? depotRent(w) : rentQuote(w.reg, i.level);
    if (i.expectedUpfrontEur && i.expectedUpfrontEur !== money(r.upfrontEur)) throw new DomainError('QUOTE_EXPIRED', 'Importo cambiato: ricalcolato, conferma di nuovo');
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(r.upfrontEur)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: money(r.upfrontEur), available: money(avail) });
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const s = await one<{ id: string }>(tx, `INSERT INTO ind_sites(world_id, company_id, district_id, tenure, is_hq, production_level, warehouse_level, office_level, acquired_at, acquired_season_no, balance_version_id, idempotency_key, site_kind, intake_policy)
      VALUES ($1,$2,$3,'rented',$4,$5,$5,$5,$6,$7,$8,$9,$10,$11) RETURNING id`, [i.worldId, i.companyId, i.districtId, lim.count === 0, i.level, i.now, season, w.balanceVersionId, i.idempotencyKey, depot ? "oil_depot" : "industrial", depot ? "oil" : "both"]);
    await createIntakeLocation(tx, s.id);
    await tx.query(`INSERT INTO ind_leases(world_id, company_id, site_id, level, rent_eur_season, deposit_eur, start_season_no, min_end_season_no, paid_through_season_no) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$7)`,
      [i.worldId, i.companyId, s.id, i.level, money(r.rentEurSeason), money(r.depositEur), season, season + r.minAnnate - 1]);
    await postEntry(tx, { companyId: i.companyId, eventId: `ind-lease:${s.id}:${season}`, postingKey: 'rent', effectiveAt: i.now, description: `Canone e deposito ${depot ? "deposito olio" : "complesso in affitto"} livello ${i.level} (annata ${season})`,
      lines: [{ accountCode: RENT_ACCOUNT, debit: money(r.rentEurSeason) }, { accountCode: DEPOSIT_ACCOUNT, debit: money(r.depositEur) }, { accountCode: ACCOUNT.CASH, credit: money(r.upfrontEur) }] });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_SITE_RENTED', aggregateType: 'ind_site', aggregateId: s.id, payload: { level: i.level, rentEurSeason: money(r.rentEurSeason) }, actor: `user:${i.userId}` });
    return { created: true, siteId: s.id, upfrontEur: money(r.upfrontEur) };
  });
}

/** Disdetta: preavviso `rent_notice_annate`, mai prima del minimo contrattuale; produzione vuota (nessun asset) richiesta. */
export async function giveLeaseNotice(pool: pg.Pool, i: { worldId: string; companyId: string; siteId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const s = await siteFor(tx, i.worldId, i.companyId, i.siteId, true);
    if (s.tenure !== 'rented') throw new DomainError('VALIDATION_ERROR', 'La sede non è in affitto');
    const l = await one<{ id: string; min_end_season_no: number; notice_season_no: number | null; end_season_no: number | null }>(tx, 'SELECT id, min_end_season_no, notice_season_no, end_season_no FROM ind_leases WHERE site_id = $1 FOR UPDATE', [s.id]);
    if (l.notice_season_no !== null) return { endSeasonNo: l.end_season_no!, created: false };
    if ((await siteAssets(tx, s.id)).length) throw new DomainError('VALIDATION_ERROR', 'Disdetta con produzione vuota: rimuovere prima macchine e serbatoi (vendita all’asta M06)');
    const w = await loadWorldV3522(tx, i.worldId); const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const end = Math.max(season + w.reg.param<number>('property.rent_notice_annate'), l.min_end_season_no);
    await tx.query('UPDATE ind_leases SET notice_season_no = $2, end_season_no = $3 WHERE id = $1', [l.id, season, end]);
    return { endSeasonNo: end, created: true };
  });
}

/** Apertura d'annata: canone anticipato delle locazioni attive o fine contratto con restituzione del deposito. */
export async function onSeasonOpenIndustry(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<void> {
  const leases = await many<{ id: string; company_id: string; site_id: string; rent_eur_season: string; deposit_eur: string; paid_through_season_no: number; end_season_no: number | null }>(tx,
    `SELECT id, company_id, site_id, rent_eur_season::text, deposit_eur::text, paid_through_season_no, end_season_no FROM ind_leases WHERE world_id = $1 AND status = 'active' ORDER BY company_id, start_season_no, level, rent_eur_season, id FOR UPDATE`, [worldId]);
  for (const l of leases) {
    if (l.end_season_no !== null && seasonNo > l.end_season_no) {
      await postEntry(tx, { companyId: l.company_id, eventId: `ind-lease-end:${l.id}`, postingKey: 'deposit_refund', effectiveAt: at, description: 'Fine locazione: restituzione deposito',
        lines: [{ accountCode: ACCOUNT.CASH, debit: l.deposit_eur }, { accountCode: DEPOSIT_ACCOUNT, credit: l.deposit_eur }] });
      await tx.query(`UPDATE ind_leases SET status = 'ended' WHERE id = $1`, [l.id]);
      await tx.query(`UPDATE ind_sites SET status = 'closed', is_hq = false, version = version + 1 WHERE id = $1`, [l.site_id]);
      continue;
    }
    if (l.paid_through_season_no >= seasonNo) continue;
    const cash = await lockOwnCash(tx, l.company_id);
    const credit = cash.gte(l.rent_eur_season) ? ACCOUNT.CASH : SUPPLIER_PAYABLE_ACCOUNT; // inadempienza e default: M08
    await postEntry(tx, { companyId: l.company_id, eventId: `ind-lease:${l.site_id}:${seasonNo}`, postingKey: 'rent', effectiveAt: at, description: `Canone di locazione annata ${seasonNo}`,
      lines: [{ accountCode: RENT_ACCOUNT, debit: l.rent_eur_season }, { accountCode: credit, credit: l.rent_eur_season }] });
    await tx.query(`UPDATE ind_leases SET paid_through_season_no = $2, unpaid_eur = unpaid_eur + $3 WHERE id = $1`, [l.id, seasonNo, credit === ACCOUNT.CASH ? '0' : l.rent_eur_season]);
    if (credit !== ACCOUNT.CASH) await openPayable(tx, { worldId, companyId: l.company_id, origin: 'lease_rent', sourceRef: `${l.id}:${seasonNo}`, description: `Canone di locazione annata ${seasonNo} non pagato`, amount: l.rent_eur_season, at });
  }
}

/** Ampliamento indipendente di produzione o ufficio (solo proprietà); predisposizione interrata opzionale sulla produzione. */
export async function startExpansion(pool: pg.Pool, i: { financing?: FinancingRequest; worldId: string; companyId: string; userId: string; siteId: string; building: BuildingKind; undergroundPrepM2?: number; idempotencyKey: string; now: Date; expectedTotalEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; site_id: string; building: string }>(tx, 'SELECT id, site_id, building FROM ind_expansions WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.site_id !== i.siteId || prev.building !== i.building) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, expansionId: prev.id }; }
    if (!BUILDING_KINDS.includes(i.building)) throw new DomainError('VALIDATION_ERROR', 'Edificio inesistente');
    const w = await loadWorldV3522(tx, i.worldId); const s = await siteFor(tx, i.worldId, i.companyId, i.siteId, true);
    if (s.tenure !== 'owned') throw blockedError('RENTED', 'Solo la proprietà può ampliare: sede in affitto');
    const L = levelsOf(s)[i.building];
    if (L >= buildingMaxLevel(w.reg, i.building)) throw blockedError('MAX_LEVEL', 'Livello massimo raggiunto');
    const pl = await playerLevel(tx, i.companyId);
    if (L + 1 > unlockedLevels(w.reg, pl)[i.building]) throw blockedError('LEVEL_LOCKED', `Livello ${L + 1} non sbloccato al livello giocatore ${pl}`);
    const run = await maybeOne<{ id: string }>(tx, `SELECT id FROM ind_expansions WHERE site_id = $1 AND building = $2 AND status = 'running'`, [s.id, i.building]);
    if (run) throw blockedError('RUNNING', 'Ampliamento già in corso per questo edificio');
    const qte = expansionQuote(w.reg, i.building, L, L + 1);
    const prepM2 = D(i.undergroundPrepM2 ?? 0);
    if (prepM2.gt(0)) {
      if (i.building !== 'production') throw new DomainError('VALIDATION_ERROR', 'Predisposizione interrata solo con la produzione');
      const g = undergroundGate(w.reg, { owned: true, playerLevel: pl, productionLevel: L + 1 });
      if (g) throw blockedError('LOCKED', g);
      if (prepM2.plus(s.underground_prepared_m2).gt(qte.areaM2)) throw new DomainError('VALIDATION_ERROR', `Superficie interrata oltre l’area coperta (${qte.areaM2} m²)`);
    }
    const prepEur = undergroundPrepCost(w.reg, prepM2);
    const total = qte.totalEur.plus(prepEur);
    if (i.expectedTotalEur && i.expectedTotalEur !== money(total)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const readyAt = new Date(i.now.getTime() + qte.durationH * H_MS);
    const e = await one<{ id: string }>(tx, `INSERT INTO ind_expansions(world_id, company_id, site_id, building, from_level, to_level, land_eur, building_eur, prep_m2, prep_eur, started_at, ready_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [i.worldId, i.companyId, s.id, i.building, L, L + 1, money(qte.landEur), money(qte.buildingEur), prepM2.toString(), money(prepEur), i.now, readyAt, i.idempotencyKey]);
    if (i.financing) { // M08-S03: mutuo con l'ampliamento (garanzia: l'ampliamento sulla sede di proprietà); prenotata la sola quota propria
      await commitFinancing(tx, i.worldId, i.companyId, { purpose: 'building', assetAccount: BUILDING_ACCOUNT, sourceType: SRC.expansion, sourceRef: e.id, assetPriceEur: money(total),
        assetLifeAnnate: w.reg.param<number>('property.life_building_annate'), collateral: { kind: 'site_expansion', assetRef: s.id, componentRef: e.id, owned: s.tenure === 'owned', starterConcession: false, onRentedProperty: s.tenure !== 'owned', bookValueEur: null } }, i.financing, i.now);
    } else {
      const res = await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: SRC.expansion, sourceId: e.id, amount: money(total) });
      await tx.query('UPDATE ind_expansions SET cash_reservation_id = $2 WHERE id = $1', [e.id, res]);
    }
    if (qte.durationH === 0) await completeExpansion(tx, e.id, i.now);
    else await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_EXPANSION_COMPLETE', ...eventSpec('IND_EXPANSION_COMPLETE'), executeAt: readyAt, payload: { expansionId: e.id }, idempotencyKey: `ind-expansion:${e.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_EXPANSION_STARTED', aggregateType: 'ind_site', aggregateId: s.id, payload: { building: i.building, toLevel: L + 1, totalEur: money(total) }, actor: `user:${i.userId}` });
    return { created: true, expansionId: e.id, readyAt: readyAt.toISOString(), totalEur: money(total) };
  });
}
export async function completeExpansion(tx: Tx, expansionId: string, at: Date): Promise<boolean> {
  const e = await maybeOne<{ company_id: string; site_id: string; building: BuildingKind; to_level: number; land_eur: string; building_eur: string; prep_m2: string; prep_eur: string; status: string }>(tx,
    'SELECT company_id, site_id, building, to_level, land_eur::text, building_eur::text, prep_m2::text, prep_eur::text, status FROM ind_expansions WHERE id = $1 FOR UPDATE', [expansionId]);
  if (!e || e.status === 'completed') return false;
  await lockOwnCash(tx, e.company_id);
  const build = D(e.building_eur).plus(e.prep_eur);
  const site = await one<{ tenure: string }>(tx, 'SELECT tenure FROM ind_sites WHERE id = $1', [e.site_id]);
  const pay = await settlePurchase(tx, { companyId: e.company_id, sourceType: SRC.expansion, sourceRef: expansionId, totalEur: D(e.land_eur).plus(build).toFixed(2), at, cash: { sourceType: SRC.expansion, sourceId: expansionId }, verify: { owned: site.tenure === 'owned' } });
  await postEntry(tx, { companyId: e.company_id, eventId: `ind-expansion:${expansionId}`, postingKey: 'capex', effectiveAt: at, description: `Ampliamento ${e.building} al livello ${e.to_level}${D(e.prep_m2).gt(0) ? ` con predisposizione interrata ${e.prep_m2} m²` : ''}${pay.loanId ? ' con mutuo immobiliare' : ''}`,
    lines: [...(D(e.land_eur).gt(0) ? [{ accountCode: LAND_ACCOUNT, debit: e.land_eur }] : []), { accountCode: BUILDING_ACCOUNT, debit: money(build) }, ...pay.lines] });
  await tx.query(`UPDATE ind_sites SET ${e.building}_level = $2, land_eur = land_eur + $3, building_eur = building_eur + $4, underground_prepared_m2 = underground_prepared_m2 + $5, version = version + 1 WHERE id = $1`,
    [e.site_id, e.to_level, e.land_eur, money(build), e.prep_m2]);
  await tx.query(`UPDATE ind_expansions SET status = 'completed' WHERE id = $1`, [expansionId]);
  return true;
}

// ------------------------------------------------------------------------------------------------ OE-017 / OE-018 layout e macchine
export async function historicalCapacity(q: Queryable, companyId: string, family: string): Promise<Decimal> {
  return D((await one<{ c: string }>(q, `SELECT coalesce(sum(capacity_counted),0)::text AS c FROM ind_assets WHERE company_id = $1 AND family = $2`, [companyId, family])).c);
}
function machineBuyGate(w: WorldV3522, s: SiteRow, family: string, level: number, pl: number, assets: AssetRow[], free: Decimal): Blocked {
  if (s.site_kind === "oil_depot" && family !== "IM") return block("SITE_KIND", "Deposito olio: solo imbottigliatrice e cisterna inox");
  const off = npcOffer(w.reg, level, pl); const lim = slotLimits(w.reg, s.production_level);
  if (!off.direct) return block('NOT_NPC_LEVEL', `Livello ${level} non venduto dagli NPC (solo ${w.reg.param<number[]>('industry.npc_direct_levels').join('/')}); altri livelli con upgrade o asta P2P (M06)`);
  if (!off.unlocked) return block('LEVEL_LOCKED', `Livello ${level} dal livello giocatore ${off.requiredPlayerLevel}`);
  if (level > lim.maxMachineLevel) return block('BUILDING_CAP', `Produzione livello ${s.production_level}: macchine fino al livello ${lim.maxMachineLevel}`);
  const n = assets.filter((a) => a.kind === 'machine' && a.family === family).length;
  if (n >= lim.perFamily) return block('SLOT_FULL', `Slot ${family} esauriti (${n}/${lim.perFamily})`);
  if (machineArea(w.reg, family, level).gt(free)) return block('NO_SPACE', `Area libera insufficiente (${free.toFixed(1)} m² liberi, servono ${machineArea(w.reg, family, level).toFixed(1)})`);
  return null;
}
export async function siteLayout(q: Queryable, worldId: string, companyId: string, siteId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId); const s = await siteFor(q, worldId, companyId, siteId); const pl = await playerLevel(q, companyId);
  const assets = await siteAssets(q, s.id); const fp = await footprint(q, s.id); const usable = siteUsableM2(w, s);
  const free = usable.minus(fp.surfaceM2); const lim = slotLimits(w.reg, s.production_level);
  const catalog = [];
  for (const f of MACHINE_FAMILIES) {
    if (s.site_kind === "oil_depot" && f !== "IM") continue;
    const hist = await historicalCapacity(q, companyId, f);
    const levels = w.reg.param<number[]>('industry.npc_direct_levels').map((L) => {
      const qte = machinePurchaseQuote(w.reg, f, L, hist);
      return { level: L, technicalEur: money(qte.technicalEur), premiumFactor: qte.premiumFactor.toNumber(), totalEur: money(qte.totalEur), areaM2: machineArea(w.reg, f, L).toNumber(),
        nominal: machineNominal(w.reg, f, L), installH: npcOffer(w.reg, L, pl).installH, blocked: machineBuyGate(w, s, f, L, pl, assets, free) };
    });
    catalog.push({ family: f, unit: machineSpec(w.reg, f).capacity_unit, installed: assets.filter((a) => a.family === f).length, slots: lim.perFamily, levels });
  }
  const dtos = [];
  for (const a of assets) {
    const d = await assetDto(w, a, now);
    let upgrade: unknown = null;
    if (a.level < w.reg.param<number>('industry.level_count')) {
      const to = a.level + 1;
      if (a.kind === 'machine') {
        const area = machineArea(w.reg, a.family!, to); const delta = area.minus(a.area_m2);
        upgrade = { to, costEur: money(machineUpgradeCost(w.reg, a.family!, to).plus(isMicro(a)?70000:0)), durationH: upgradeDurationH(w.reg, to), areaAfterM2: area.toNumber(),
          blocked: a.status === 'end_of_life' ? block('END_OF_LIFE', 'Fine vita: arresto obbligatorio, solo dismissione o sostituzione (OE-073)') : a.status !== 'active' ? block('BUSY', 'Macchina non operativa (installazione o upgrade in corso)') : to > lim.maxMachineLevel ? block('BUILDING_CAP', `Limite dell’edificio: livello ${lim.maxMachineLevel}`) : delta.gt(free) ? block('NO_SPACE', 'Area libera insufficiente per il nuovo ingombro') : null };
      } else {
        const u = a.kind === 'silo_block' ? siloUpgradeQuote(w.reg, a.level, to, a.underground) : inoxUpgradeQuote(w.reg, a.level, to);
        const area = a.kind === 'silo_block' ? (u as ReturnType<typeof siloUpgradeQuote>).to.surfaceM2 : (u as ReturnType<typeof inoxUpgradeQuote>).to.areaM2;
        const empty = await tankEmpty(q, a.id);
        upgrade = { to, costEur: money(u.costEur), durationH: u.durationH, areaAfterM2: area.toNumber(),
          blocked: a.status !== 'active' ? block('BUSY', 'Serbatoio non operativo') : !empty ? block('NOT_EMPTY', 'Upgrade solo a serbatoio interamente vuoto') : area.minus(a.area_m2).gt(free) ? block('NO_SPACE', 'Area libera insufficiente') : null };
      }
    }
    const rev = a.kind === 'machine' ? revisionQuote(w.reg, { family: a.family!, level: a.level, usedH: a.structural_used_h, revisions: a.revisions }) : null;
    dtos.push({ ...d, upgrade, revision: rev ? { costEur: money(rev.costEur), usedAfterH: rev.usedAfterH.toNumber(), blocked: rev.blocked ? block('REVISION', rev.blocked) : null } : null });
  }
  return { siteId: s.id, siteKind: s.site_kind, districtId: s.district_id, tenure: s.tenure, productionLevel: s.production_level, playerLevel: pl,
    area: { usableM2: usable.toNumber(), usedM2: fp.surfaceM2.toNumber(), freeM2: Math.max(0, free.toNumber()), undergroundPreparedM2: Number(s.underground_prepared_m2), undergroundUsedM2: fp.undergroundM2.toNumber() },
    slots: { perFamily: lim.perFamily, maxMachineLevel: lim.maxMachineLevel }, assets: dtos, catalog,
    notes: ['Silos e serbatoi non usano slot macchina, solo area effettiva.', 'Più unità della stessa famiglia lavorano in parallelo con coda unica (pipeline dalle tranche successive).'] };
}

export async function tankEmpty(q: Queryable, assetId: string): Promise<boolean> {
  const r = await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE s.asset_ref = $1 AND l.status = 'available' AND l.quantity > 0`, [assetId]);
  return r.n === '0';
}

export async function insertAsset(tx: Tx, w: WorldV3522, i: { companyId: string; siteId: string; kind: string; family: string | null; level: number; underground?: boolean; areaM2: Decimal; undergroundM2?: Decimal;
  status: string; readyAt: Date | null; capacityCounted: Decimal; technical: Decimal; capex: Decimal; premium: Decimal; now: Date; idempotencyKey: string }) {
  const season = seasonPosition(w.clock, w.epoch, i.now).season;
  return one<{ id: string }>(tx, `INSERT INTO ind_assets(world_id, company_id, site_id, kind, family, level, underground, area_m2, underground_m2, status, ready_at, capacity_counted, technical_eur, capex_eur, premium_factor,
      acquired_at, acquired_season_no, balance_version_id, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
    [w.id, i.companyId, i.siteId, i.kind, i.family, i.level, i.underground ?? false, i.areaM2.toString(), (i.undergroundM2 ?? D(0)).toString(), i.status, i.readyAt, i.capacityCounted.toString(),
      money(i.technical), money(i.capex), i.premium.toFixed(10), i.now, season, w.balanceVersionId, i.idempotencyKey]);
}
export async function prevAsset(tx: Tx, companyId: string, key: string, expect: { siteId: string; kind: string; family: string | null; level: number }) {
  const p = await maybeOne<{ id: string; site_id: string; kind: string; family: string | null; level: number }>(tx, 'SELECT id, site_id, kind, family, level FROM ind_assets WHERE company_id = $1 AND idempotency_key = $2', [companyId, key]);
  if (p && (p.site_id !== expect.siteId || p.kind !== expect.kind || p.family !== expect.family)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro acquisto');
  return p;
}
export async function payCapex(tx: Tx, companyId: string, eventId: string, at: Date, amount: Decimal, description: string) {
  const avail = await lockOwnCash(tx, companyId);
  if (avail.lt(amount)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: money(amount), available: money(avail) });
  await postEntry(tx, { companyId, eventId, postingKey: 'capex', effectiveAt: at, description, lines: [{ accountCode: MACHINE_ASSET_ACCOUNT, debit: money(amount) }, { accountCode: ACCOUNT.CASH, credit: money(amount) }] });
}

/** Pagamento di un acquisto industriale immediato, in contanti o con finanziamento strumentale (garanzia: il bene acquistato). */
/** MIG-DISC-35 (mondi 3.5.22.11): vita finanziabile della macchina dalle ore residue e dall'utilizzo storico della famiglia. */
async function machineLifeFor(q: Queryable, w: WorldV3522, companyId: string, family: string, usedH: string): Promise<{ assetLifeAnnate: number | null; assetLifeNote: string | null }> {
  if (!m09s02Active(w)) return { assetLifeAnnate: null, assetLifeNote: null };
  const ml = await machineFinanceableLife(q, w, companyId, family, usedH); return { assetLifeAnnate: ml.annate, assetLifeNote: ml.note };
}
export async function payCapexFinanced(tx: Tx, worldId: string, companyId: string, assetId: string, at: Date, amount: Decimal, description: string, financing: FinancingRequest | undefined, f: { purpose: string; assetLifeAnnate: number | null; assetLifeNote?: string | null }) {
  if (!financing) return payCapex(tx, companyId, `ind-asset:${assetId}`, at, amount, description);
  await commitFinancing(tx, worldId, companyId, { purpose: f.purpose, assetAccount: MACHINE_ASSET_ACCOUNT, sourceType: 'ind_asset', sourceRef: assetId, assetPriceEur: money(amount), assetLifeAnnate: f.assetLifeAnnate, assetLifeNote: f.assetLifeNote ?? null,
    collateral: { kind: 'ind_asset', assetRef: assetId, componentRef: assetId, owned: true, starterConcession: false, onRentedProperty: false, bookValueEur: null } }, financing, at);
  const pay = await settlePurchase(tx, { companyId, sourceType: 'ind_asset', sourceRef: assetId, totalEur: money(amount), at, cash: null, verify: { owned: true } });
  await postEntry(tx, { companyId, eventId: `ind-asset:${assetId}`, postingKey: 'capex', effectiveAt: at, description: `${description} con finanziamento strumentale`, lines: [{ accountCode: MACHINE_ASSET_ACCOUNT, debit: money(amount) }, ...pay.lines] });
}

/** Acquisto NPC di una macchina (OE-018): livelli diretti sbloccati, slot, limite d'edificio, area; prezzo tecnico × premio storico. */
export async function buyIndustrialMachine(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; siteId: string; family: string; level: number; idempotencyKey: string; now: Date; expectedTotalEur?: string; financing?: FinancingRequest }) {
  const micro=i.family==='MF';
  if(micro){
    if(i.level!==1||i.financing||i.expectedTotalEur!=='30000.00')throw new DomainError('VALIDATION_ERROR','Microfrantoio disponibile solo a 30.000 € in contanti');
    i={...i,family:'FR'};
  }
  return withTx(pool, async (tx) => {
    const p = await prevAsset(tx, i.companyId, i.idempotencyKey, { siteId: i.siteId, kind: 'machine', family: i.family, level: i.level });
    if (p) return { created: false, assetId: p.id };
    const w = await loadWorldV3522(tx, i.worldId); const s = await siteFor(tx, i.worldId, i.companyId, i.siteId, true);
    if (!(MACHINE_FAMILIES as readonly string[]).includes(i.family)) throw new DomainError('VALIDATION_ERROR', 'Famiglia inesistente');
    await lockOwnCash(tx, i.companyId);
    const pl = await playerLevel(tx, i.companyId); const assets = await siteAssets(tx, s.id);
    const free = siteUsableM2(w, s).minus((await footprint(tx, s.id)).surfaceM2);
    const g = machineBuyGate(w, s, i.family, i.level, pl, assets, free);
    if (g) throw blockedError(g.code, g.reason);
    const qte = micro?{technicalEur:D(30000),totalEur:D(30000),premiumFactor:D(1)}:machinePurchaseQuote(w.reg, i.family, i.level, await historicalCapacity(tx, i.companyId, i.family));
    if (i.expectedTotalEur && i.expectedTotalEur !== money(qte.totalEur)) throw new DomainError('QUOTE_EXPIRED', 'Prezzo cambiato: ricalcolato, conferma di nuovo');
    const installH = npcOffer(w.reg, i.level, pl).installH!;
    const readyAt = installH > 0 ? new Date(i.now.getTime() + installH * H_MS) : null;
    const a = await insertAsset(tx, w, { companyId: i.companyId, siteId: s.id, kind: 'machine', family: i.family, level: i.level, areaM2: machineArea(w.reg, i.family, i.level), status: readyAt ? 'installing' : 'active',
      readyAt, capacityCounted: D(micro?250:machineNominal(w.reg, i.family, i.level)), technical: qte.technicalEur, capex: qte.totalEur, premium: qte.premiumFactor, now: i.now, idempotencyKey: i.idempotencyKey });
    await payCapexFinanced(tx, i.worldId, i.companyId, a.id, i.now, qte.totalEur, `Acquisto macchina ${i.family}${i.level} (premio storico ×${qte.premiumFactor.toFixed(4)})`, i.financing,
      { purpose: 'new_machine', ...(await machineLifeFor(tx, w, i.companyId, i.family, '0')) });
    if (readyAt) await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_ASSET_READY', ...eventSpec('IND_ASSET_READY'), executeAt: readyAt, payload: { assetId: a.id }, idempotencyKey: `ind-asset-ready:${a.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_MACHINE_BOUGHT', aggregateType: 'ind_asset', aggregateId: a.id, payload: { family: i.family, level: i.level, totalEur: money(qte.totalEur) }, actor: `user:${i.userId}` });
    return { created: true, assetId: a.id, totalEur: money(qte.totalEur), readyAt: readyAt?.toISOString() ?? null };
  });
}
export async function assetReady(tx: Tx, assetId: string, _at: Date): Promise<boolean> {
  const r = await tx.query(`UPDATE ind_assets SET status = 'active', ready_at = NULL, version = version + 1 WHERE id = $1 AND status = 'installing'`, [assetId]);
  return (r.rowCount ?? 0) > 0;
}

export async function createTanks(tx: Tx, w: WorldV3522, companyId: string, assetId: string, kind: 'silo_block' | 'inox', level: number, underground: boolean, districtId: string) {
  if (kind === 'inox') {
    const t = inoxSpec(w.reg, level);
    await tx.query(`INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, district_code, asset_ref) VALUES ($1,$2,'inox_tank',$3,$4,'oil','l',$5,$6)`,
      [w.id, companyId, `Inox ${level}`, t.capacityL.toString(), districtId, assetId]);
    return;
  }
  const b = siloBlockSpec(w.reg, level, underground);
  const site = await one<{ site_id: string; n: string }>(tx, `SELECT a.site_id, (SELECT count(*) FROM ind_silo_tanks t WHERE t.site_id = a.site_id)::text AS n FROM ind_assets a WHERE a.id = $1`, [assetId]);
  for (let n = 1; n <= b.tanks; n++) {
    const loc = await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, district_code, asset_ref) VALUES ($1,$2,'mensa_silo',$3,$4,'table','kg',$5,$6) RETURNING id`,
      [w.id, companyId, `Silo ${n}`, b.tankKg.toString(), districtId, assetId]);
    await tx.query(`INSERT INTO ind_silo_tanks(location_id, company_id, site_id, block_asset_id, ord) VALUES ($1,$2,$3,$4,$5)`, [loc.id, companyId, site.site_id, assetId, Number(site.n) + n]);
  }
}
/** Blocco silos (sei vasche neutre) o serbatoio inox: solo area effettiva, nessuno slot macchina; interrato con predisposizione. */
export async function buyTank(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; siteId: string; kind: 'silo_block' | 'inox'; level: number; underground?: boolean; idempotencyKey: string; now: Date; expectedTotalEur?: string; financing?: FinancingRequest }) {
  return withTx(pool, async (tx) => {
    const p = await prevAsset(tx, i.companyId, i.idempotencyKey, { siteId: i.siteId, kind: i.kind, family: null, level: i.level });
    if (p) return { created: false, assetId: p.id };
    const w = await loadWorldV3522(tx, i.worldId); const s = await siteFor(tx, i.worldId, i.companyId, i.siteId, true);
    if (s.site_kind === "oil_depot" && i.kind !== "inox") throw blockedError("SITE_KIND", "Deposito olio: solo serbatoi inox");
    if (!Number.isInteger(i.level) || i.level < 1 || i.level > w.reg.param<number>('industry.level_count')) throw new DomainError('VALIDATION_ERROR', 'Livello inesistente');
    await lockOwnCash(tx, i.companyId);
    const fp = await footprint(tx, s.id); const free = siteUsableM2(w, s).minus(fp.surfaceM2);
    const ug = i.kind === 'silo_block' && !!i.underground;
    const spec = i.kind === 'silo_block' ? siloBlockSpec(w.reg, i.level, ug) : null; const inox = i.kind === 'inox' ? inoxSpec(w.reg, i.level) : null;
    const area = spec ? spec.surfaceM2 : inox!.areaM2;
    if (ug) {
      const g = undergroundGate(w.reg, { owned: s.tenure === 'owned', playerLevel: await playerLevel(tx, i.companyId), productionLevel: s.production_level });
      if (g) throw blockedError('LOCKED', g);
      if (spec!.undergroundM2.plus(fp.undergroundM2).gt(s.underground_prepared_m2)) throw blockedError('NO_SPACE', 'Superficie interrata predisposta insufficiente (predisposizione con ampliamento della produzione)');
    }
    if (area.gt(free)) throw blockedError('NO_SPACE', `Area libera insufficiente (${free.toFixed(1)} m² liberi, servono ${area.toFixed(1)})`);
    const capex = spec ? spec.capexEur : inox!.capexEur; const technical = spec ? spec.technicalEur : inox!.capexEur;
    if (i.expectedTotalEur && i.expectedTotalEur !== money(capex)) throw new DomainError('QUOTE_EXPIRED', 'Prezzo cambiato: ricalcolato, conferma di nuovo');
    const a = await insertAsset(tx, w, { companyId: i.companyId, siteId: s.id, kind: i.kind, family: null, level: i.level, underground: ug, areaM2: area, undergroundM2: spec?.undergroundM2 ?? D(0), status: 'active', readyAt: null,
      capacityCounted: D(0), technical, capex, premium: D(1), now: i.now, idempotencyKey: i.idempotencyKey });
    if (i.financing && i.kind === 'inox') throw blockedError('NOT_FINANCEABLE', 'Serbatoio inox: nessuna finalità di credito nel registro (finance.ltv)');
    await payCapexFinanced(tx, i.worldId, i.companyId, a.id, i.now, capex, i.kind === 'inox' ? `Serbatoio inox livello ${i.level}` : `Blocco silos livello ${i.level}${ug ? ' interrato' : ''}`, i.financing,
      { purpose: 'silo', assetLifeAnnate: w.reg.param<number>('industry.silo.life_annate') });
    await createTanks(tx, w, i.companyId, a.id, i.kind, i.level, ug, s.district_id);
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_TANK_BOUGHT', aggregateType: 'ind_asset', aggregateId: a.id, payload: { kind: i.kind, level: i.level, totalEur: money(capex) }, actor: `user:${i.userId}` });
    return { created: true, assetId: a.id, totalEur: money(capex) };
  });
}

/** Upgrade di macchina (a differenza) o di serbatoio (solo vuoto): area nuova riservata, cassa prenotata, attivo al completamento. */
export async function startAssetUpgrade(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; assetId: string; idempotencyKey: string; now: Date; expectedCostEur?: string; financing?: FinancingRequest }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; asset_id: string }>(tx, 'SELECT id, asset_id FROM ind_upgrades WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.asset_id !== i.assetId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, upgradeId: prev.id }; }
    if (!/^[0-9a-f-]{36}$/i.test(i.assetId)) throw new DomainError('NOT_FOUND', 'Asset inesistente');
    const a = await maybeOne<AssetRow>(tx, `SELECT ${ASSET_COLS} FROM ind_assets WHERE id = $1 AND company_id = $2 AND world_id = $3 FOR UPDATE`, [i.assetId, i.companyId, i.worldId]);
    if (!a || a.status === 'retired') throw new DomainError('NOT_FOUND', 'Asset inesistente');
    const w = await loadWorldV3522(tx, i.worldId); const s = await siteFor(tx, i.worldId, i.companyId, a.site_id, true);
    if (a.status === 'end_of_life') throw blockedError('END_OF_LIFE', 'Fine vita: arresto obbligatorio, nessun upgrade; solo dismissione o sostituzione (OE-073)');
    if (a.status !== 'active') throw blockedError('BUSY', 'Asset non operativo: installazione o upgrade in corso');
    if(a.kind==='machine'&&await maybeOne(tx,`SELECT 1 FROM ind_jobs WHERE site_id=$1 AND kind='secondary' AND status IN ('queued','running') AND EXISTS (SELECT 1 FROM jsonb_array_elements(detail->'secondary'->'steps') st WHERE st->'machineIds' ? $2)`,[a.site_id,a.id]))throw blockedError('BUSY','Macchina prenotata da lavorazioni in corso o in coda');
    const to = a.level + 1;
    if (to > w.reg.param<number>('industry.level_count')) throw blockedError('MAX_LEVEL', 'Livello massimo raggiunto');
    const free = siteUsableM2(w, s).minus((await footprint(tx, s.id)).surfaceM2);
    let cost: Decimal; let area: Decimal; let durationH: number;
    if (a.kind === 'machine') {
      if (to > slotLimits(w.reg, s.production_level).maxMachineLevel) throw blockedError('BUILDING_CAP', 'Limite dell’edificio di produzione');
      cost = machineUpgradeCost(w.reg, a.family!, to).plus(isMicro(a)?70000:0); area = machineArea(w.reg, a.family!, to); durationH = upgradeDurationH(w.reg, to);
    } else {
      if (!(await tankEmpty(tx, a.id))) throw blockedError('NOT_EMPTY', 'Upgrade solo a serbatoio interamente vuoto');
      const u = a.kind === 'silo_block' ? siloUpgradeQuote(w.reg, a.level, to, a.underground) : inoxUpgradeQuote(w.reg, a.level, to);
      cost = u.costEur; durationH = u.durationH;
      area = a.kind === 'silo_block' ? (u as ReturnType<typeof siloUpgradeQuote>).to.surfaceM2 : (u as ReturnType<typeof inoxUpgradeQuote>).to.areaM2;
    }
    if (area.minus(a.area_m2).gt(free)) throw blockedError('NO_SPACE', 'Area libera insufficiente per il nuovo ingombro');
    if (i.expectedCostEur && i.expectedCostEur !== money(cost)) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const readyAt = new Date(i.now.getTime() + durationH * H_MS);
    const u = await one<{ id: string }>(tx, `INSERT INTO ind_upgrades(world_id, company_id, asset_id, from_level, to_level, cost_eur, area_after_m2, started_at, ready_at, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [i.worldId, i.companyId, a.id, a.level, to, money(cost), area.toString(), i.now, readyAt, i.idempotencyKey]);
    if (i.financing) { // M08-S03: finanziamento strumentale dell'upgrade (garanzia: il solo upgrade, nessun rifinanziamento del bene già posseduto)
      const ml = a.kind === 'machine' ? await machineLifeFor(tx, w, i.companyId, a.family!, a.structural_used_h) : null;
      const life = ml ? ml.assetLifeAnnate : Math.max(0, w.reg.param<number>(a.kind === 'silo_block' ? 'industry.silo.life_annate' : 'industry.inox.life_annate') - (seasonPosition(w.clock, w.epoch, i.now).season - a.acquired_season_no));
      await commitFinancing(tx, i.worldId, i.companyId, { purpose: 'upgrade', assetAccount: MACHINE_ASSET_ACCOUNT, sourceType: SRC.upgrade, sourceRef: u.id, assetPriceEur: money(cost), assetLifeAnnate: life, assetLifeNote: ml?.assetLifeNote ?? null,
        collateral: { kind: 'asset_upgrade', assetRef: a.id, componentRef: u.id, owned: true, starterConcession: false, onRentedProperty: false, bookValueEur: null } }, i.financing, i.now);
    } else {
      const res = await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: SRC.upgrade, sourceId: u.id, amount: money(cost) });
      await tx.query('UPDATE ind_upgrades SET cash_reservation_id = $2 WHERE id = $1', [u.id, res]);
    }
    await tx.query(`UPDATE ind_assets SET status = 'upgrading', ready_at = $2, version = version + 1 WHERE id = $1`, [a.id, readyAt]);
    if (durationH === 0) await completeAssetUpgrade(tx, u.id, i.now);
    else await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_UPGRADE_COMPLETE', ...eventSpec('IND_UPGRADE_COMPLETE'), executeAt: readyAt, payload: { upgradeId: u.id }, idempotencyKey: `ind-upgrade:${u.id}` });
    return { created: true, upgradeId: u.id, readyAt: readyAt.toISOString(), costEur: money(cost) };
  });
}
/** Completamento upgrade: nuovo livello, ingombro e costo tecnico; P0-06 usura strutturale × 0,80 (macchine); età invariata. */
export async function completeAssetUpgrade(tx: Tx, upgradeId: string, at: Date): Promise<boolean> {
  const u = await maybeOne<{ company_id: string; world_id: string; asset_id: string; to_level: number; cost_eur: string; area_after_m2: string; status: string }>(tx,
    'SELECT company_id, world_id, asset_id, to_level, cost_eur::text, area_after_m2::text, status FROM ind_upgrades WHERE id = $1 FOR UPDATE', [upgradeId]);
  if (!u || u.status === 'completed') return false;
  const a = await one<AssetRow>(tx, `SELECT ${ASSET_COLS} FROM ind_assets WHERE id = $1 FOR UPDATE`, [u.asset_id]);
  const w = await loadWorldV3522(tx, u.world_id);
  await lockOwnCash(tx, u.company_id);
  const pay = await settlePurchase(tx, { companyId: u.company_id, sourceType: SRC.upgrade, sourceRef: upgradeId, totalEur: u.cost_eur, at, cash: { sourceType: SRC.upgrade, sourceId: upgradeId }, verify: { owned: true } });
  await postEntry(tx, { companyId: u.company_id, eventId: `ind-upgrade:${upgradeId}`, postingKey: 'capex', effectiveAt: at, description: `Upgrade ${a.family ?? a.kind} al livello ${u.to_level}${pay.loanId ? ' con finanziamento strumentale' : ''}`,
    lines: [{ accountCode: MACHINE_ASSET_ACCOUNT, debit: u.cost_eur }, ...pay.lines] });
  const technical = a.kind === 'machine' ? machineTechnicalCost(w.reg, a.family!, u.to_level) : a.kind === 'silo_block' ? siloBlockSpec(w.reg, u.to_level, a.underground).technicalEur : inoxSpec(w.reg, u.to_level).capexEur;
  const usedAfter = a.kind === 'machine' ? structuralAfterUpgrade(w.reg, a.structural_used_h) : D(a.structural_used_h);
  const ug = a.kind === 'silo_block' ? siloBlockSpec(w.reg, u.to_level, a.underground).undergroundM2 : D(a.underground_m2);
  await tx.query(`UPDATE ind_assets SET level = $2, area_m2 = $3, underground_m2 = $4, technical_eur = $5, capex_eur = capex_eur + $6, structural_used_h = $7, status = 'active', ready_at = NULL, version = version + 1 WHERE id = $1`,
    [a.id, u.to_level, u.area_after_m2, ug.toString(), money(technical), u.cost_eur, usedAfter.toString()]);
  if (a.kind !== 'machine') {
    const cap = a.kind === 'inox' ? inoxSpec(w.reg, u.to_level).capacityL : siloBlockSpec(w.reg, u.to_level, a.underground).tankKg;
    await tx.query('UPDATE storage_locations SET capacity = $2 WHERE asset_ref = $1', [a.id, cap.toString()]);
  }
  await tx.query(`UPDATE ind_upgrades SET status = 'completed', structural_before_h = $2, structural_after_h = $3 WHERE id = $1`, [upgradeId, a.structural_used_h, usedAfter.toString()]);
  return true;
}

/** Revisione strutturale (P0-07/P0-23): al livello massimo, una volta per asset, costo capitalizzato, recupero del 25% del consumato. */
export async function reviseAsset(pool: pg.Pool, i: { worldId: string; companyId: string; userId: string; assetId: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ asset_id: string }>(tx, 'SELECT asset_id FROM ind_asset_revisions WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.asset_id !== i.assetId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false }; }
    if (!/^[0-9a-f-]{36}$/i.test(i.assetId)) throw new DomainError('NOT_FOUND', 'Asset inesistente');
    const a = await maybeOne<AssetRow>(tx, `SELECT ${ASSET_COLS} FROM ind_assets WHERE id = $1 AND company_id = $2 AND world_id = $3 FOR UPDATE`, [i.assetId, i.companyId, i.worldId]);
    if (!a || a.status === 'retired') throw new DomainError('NOT_FOUND', 'Asset inesistente');
    if (a.kind !== 'machine') throw new DomainError('VALIDATION_ERROR', 'Revisione strutturale solo per macchine');
    if (a.status === 'end_of_life') throw blockedError('END_OF_LIFE', 'Asset a fine vita: arresto obbligatorio, nessun ringiovanimento');
    if (a.status !== 'active') throw blockedError('BUSY', 'Macchina non operativa');
    const w = await loadWorldV3522(tx, i.worldId);
    const q = revisionQuote(w.reg, { family: a.family!, level: a.level, usedH: a.structural_used_h, revisions: a.revisions });
    if (q.blocked) throw blockedError('REVISION_BLOCKED', q.blocked);
    await payCapex(tx, i.companyId, `ind-revision:${a.id}`, i.now, q.costEur, `Revisione strutturale ${a.family}${a.level}`);
    await tx.query(`INSERT INTO ind_asset_revisions(asset_id, company_id, cost_eur, used_before_h, used_after_h, revised_at, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [a.id, i.companyId, money(q.costEur), a.structural_used_h, q.usedAfterH.toString(), i.now, i.idempotencyKey]);
    await tx.query(`UPDATE ind_assets SET structural_used_h = $2, revisions = revisions + 1, capex_eur = capex_eur + $3, version = version + 1 WHERE id = $1`, [a.id, q.usedAfterH.toString(), money(q.costEur)]);
    return { created: true, costEur: money(q.costEur), usedAfterH: q.usedAfterH.toNumber() };
  });
}

/**
 * Chiusura d'annata dei cespiti industriali: edifici di proprietà (quota costante su `life_building_annate`, manutenzione
 * `maintenance_building`), silos e inox (vita in annate, manutenzione automatica dei punti di condizione persi), macchine
 * (ammortamento per uso effettivo: nessuna quota senza ore di lavoro). Idempotente per (cespite, annata).
 */
export async function chargeIndustryForSeason(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<number> {
  const w = await loadWorldV3522(tx, worldId); let n = 0;
  // M11-S02: aziende in vacanza — nessun ammortamento né manutenzione; età degli impianti congelata (un'annata in più all'acquisizione)
  const vac = await vacationCompanyIds(tx, worldId, at);
  if (vac.size) await tx.query('UPDATE ind_assets SET acquired_season_no = acquired_season_no + 1 WHERE company_id = ANY($1::uuid[]) AND acquired_season_no IS NOT NULL', [[...vac]]);
  const charge = async (type: string, id: string, companyId: string, dep: Decimal, maint: Decimal, label: string, update: string) => {
    if (vac.has(companyId)) return;
    const ins = await maybeOne<{ asset_id: string }>(tx, `INSERT INTO ind_season_charges(asset_type, asset_id, season_no, company_id, depreciation_eur, maintenance_eur) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING asset_id`,
      [type, id, seasonNo, companyId, money(dep), money(maint)]);
    if (!ins) return; n++;
    const ev = `ind-season:${type}:${id}:${seasonNo}`;
    if (dep.gt(0)) {
      await postEntry(tx, { companyId, eventId: ev, postingKey: 'depreciation', effectiveAt: at, description: `Ammortamento ${label} annata ${seasonNo}`, lines: [{ accountCode: DEPRECIATION_ACCOUNT, debit: money(dep) }, { accountCode: ACCUMULATED_DEPRECIATION_ACCOUNT, credit: money(dep) }] });
      await tx.query(update, [id, money(dep)]);
    }
    if (maint.gt(0)) {
      await coverWithRevolving(tx, { companyId, use: 'ordinary_maintenance', amountEur: maint, ref: `maint:${type}:${id}:${seasonNo}`, at });
      const cash = await lockOwnCash(tx, companyId);
      await postEntry(tx, { companyId, eventId: ev, postingKey: 'maintenance', effectiveAt: at, description: `Manutenzione ${label} annata ${seasonNo}`,
        lines: [{ accountCode: DIRECT_COST_ACCOUNT, debit: money(maint) }, { accountCode: cash.gte(maint) ? ACCOUNT.CASH : SUPPLIER_PAYABLE_ACCOUNT, credit: money(maint) }] });
      if (!cash.gte(maint)) await openPayable(tx, { worldId, companyId, origin: 'industry_maintenance', sourceRef: `${type}:${id}:${seasonNo}`, description: `Manutenzione ${label} annata ${seasonNo} non pagata`, amount: money(maint), at });
    }
  };
  for (const s of await many<SiteRow>(tx, `SELECT ${SITE_COLS} FROM ind_sites WHERE world_id = $1 AND status = 'active' AND tenure = 'owned' AND acquired_season_no <= $2 ORDER BY id`, [worldId, seasonNo])) {
    const c = buildingSeasonCharges(w.reg, s.building_eur);
    const residual = D(s.building_eur).minus(s.depreciated_eur);
    await charge('building', s.id, s.company_id, c.depreciationEur.lt(residual) ? c.depreciationEur : residual, c.maintenanceEur, 'edifici industriali', 'UPDATE ind_sites SET depreciated_eur = depreciated_eur + $2 WHERE id = $1');
  }
  for (const a of await many<AssetRow>(tx, `SELECT ${ASSET_COLS} FROM ind_assets WHERE world_id = $1 AND status <> 'retired' AND acquired_season_no <= $2 ORDER BY id`, [worldId, seasonNo])) {
    const residual = D(a.capex_eur).minus(a.depreciated_eur);
    if (a.kind === 'machine') {
      const due = machineUsageDepreciation(w.reg, a.family!, a.capex_eur, a.work_h).minus(a.depreciated_eur);
      const lost = D(100).minus(a.condition); // DEC-037 provvisoria: manutenzione ordinaria automatica dei punti persi
      const maint = lost.gt(0) ? machineMaintenanceCost(w.reg, a.family!, a.technical_eur, lost) : D(0);
      await charge('machine', a.id, a.company_id, due.gt(residual) ? residual : due.gt(0) ? due : D(0), maint, `macchina ${a.family}${a.level}`, 'UPDATE ind_assets SET depreciated_eur = depreciated_eur + $2 WHERE id = $1');
      if (lost.gt(0) && await maybeOne(tx, `SELECT 1 FROM ind_season_charges WHERE asset_type = 'machine' AND asset_id = $1 AND season_no = $2 AND maintenance_eur = $3`, [a.id, seasonNo, money(maint)])) {
        await tx.query('UPDATE ind_assets SET condition = 100 WHERE id = $1 AND status IN (\'active\',\'end_of_life\',\'installing\',\'upgrading\')', [a.id]);
        await logMaintenance(tx, a, at, { seasonNo, pointsRestored: lost.toNumber(), costEur: money(maint) });
      }
    } else {
      const c = tankSeasonCharges(w.reg, a.kind === 'inox' ? 'inox' : 'silo', a.technical_eur, a.capex_eur);
      await charge(a.kind, a.id, a.company_id, c.depreciationEur.lt(residual) ? c.depreciationEur : residual, c.maintenanceEur, a.kind === 'inox' ? 'serbatoio inox' : 'blocco silos', 'UPDATE ind_assets SET depreciated_eur = depreciated_eur + $2 WHERE id = $1');
    }
  }
  n += await checkTanksEndOfLife(tx, worldId, seasonNo, at);
  return n;
}

/** Ubicazione della coda d'ingresso della sede (creata con la sede, mai nelle letture). */
export async function createIntakeLocation(tx: Tx, siteId: string): Promise<void> {
  await tx.query(`INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, district_code)
    SELECT s.world_id, s.company_id, 'intake_queue', 'Coda ' || s.id, 1000000000000, 'fresh', 'kg', s.district_id FROM ind_sites s
     WHERE s.id = $1 AND NOT EXISTS (SELECT 1 FROM storage_locations l WHERE l.company_id = s.company_id AND l.type = 'intake_queue' AND l.name = 'Coda ' || s.id)`, [siteId]);
}
// Integrazione M03 (destinazione «stabilimento proprio» e coda automatica): `industry-pipeline.ts`.

function isMicro(a:{family:string|null;level:number;technical_eur:string}){return a.family==='FR'&&a.level===1&&Number(a.technical_eur)===30000}
