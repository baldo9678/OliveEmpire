import { cropDynamics, fieldBufferKgPerHa, irrigationSetupCostHa } from '@olive/balance';
import { allocateLand } from './land-reserve';
import { DomainError } from '@olive/shared';
import {
  D, careCostPerHa, catalogCareState, quoteEmptyLand, quoteNursery, quoteRootedOrchard, rainBetween, roundCent, toMoneyString,
  type Decimal, type LandQuote,
} from '@olive/simulation';
import { ensureSeasonClimate, rainfallMultiplier } from './agriculture';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds, loadWorldCtx, seasonOf, type WorldCtx } from './context';
import { postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';

const MAP_COLUMNS = 24;

export interface TemplateRow {
  id: string;
  region_id: string;
  region_code: string;
  wage_index: string;
  fertility: string;
  water_access: string;
  slope: string;
}

async function loadTemplate(q: Queryable, ctx: WorldCtx, templateId: string): Promise<TemplateRow> {
  const t = await maybeOne<TemplateRow>(
    q,
    `SELECT p.id, p.region_id, r.code AS region_code, r.wage_index, p.fertility, p.water_access, p.slope
       FROM property_catalog p
       JOIN regions r ON r.id = p.region_id
       JOIN world_regions wr ON wr.region_id = r.id AND wr.world_id = $1 AND wr.enabled
      WHERE p.id = $2 AND p.balance_version_id = $3 AND p.land_type = 'empty'`,
    [ctx.id, templateId, ctx.balanceVersionId],
  );
  if (!t) throw new DomainError('NOT_FOUND', 'Offerta di catalogo inesistente o regione non disponibile');
  return t;
}

/** Lato in celle di un appezzamento sulla mappa. */
export const plotSide = (hectares: number) => Math.max(2, Math.ceil(Math.sqrt(hectares * 4)));

/** Posizione sulla mappa: impaccamento a scaffali con una cella di margine fra appezzamenti e stabilimenti. */
export async function allocateGrid(tx: Tx, companyId: string, side: number): Promise<{ x: number; y: number; w: number; h: number }> {
  const plots = await many<{ grid_x: number; grid_y: number; grid_w: number; grid_h: number }>(
    tx, `SELECT grid_x, grid_y, grid_w, grid_h FROM land_plots WHERE company_id = $1
         UNION ALL SELECT grid_x, grid_y, grid_w, grid_h FROM facilities WHERE company_id = $1`, [companyId],
  );
  const overlaps = (x: number, y: number) =>
    plots.some((p) => x < p.grid_x + p.grid_w + 1 && x + side + 1 > p.grid_x && y < p.grid_y + p.grid_h + 1 && y + side + 1 > p.grid_y);
  for (let y = 1; y < 500; y++) {
    for (let x = 1; x + side <= MAP_COLUMNS - 1; x++) {
      if (!overlaps(x, y)) return { x, y, w: side, h: side };
    }
  }
  throw new Error('Mappa aziendale piena');
}

export async function createPlot(
  tx: Tx, ctx: WorldCtx, companyId: string, t: TemplateRow, hectares: number, q: LandQuote, fee: string, at: Date, name?: string,
): Promise<string> {
  const season = seasonOf(ctx, at).seasonNo;
  // v3.5.3 §1: la superficie viene dalla riserva fisica della regione (trasferimento di proprietà, nessuna superficie creata).
  await allocateLand(tx, { worldId: ctx.id, regionCode: t.region_code, hectares, to: 'player' });
  const g = await allocateGrid(tx, companyId, plotSide(hectares));
  const count = await one<{ n: number }>(tx, 'SELECT count(*)::int AS n FROM land_plots WHERE company_id = $1', [companyId]);
  const plot = await one<{ id: string }>(
    tx,
    `INSERT INTO land_plots(world_id, company_id, region_id, catalog_template_id, name, area_ha, fertility, water_access, slope,
       soil_fertility_score, grid_x, grid_y, grid_w, grid_h, land_value, acquisition_fee, purchased_at, purchased_season)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
    [ctx.id, companyId, t.region_id, t.id, name?.trim() || `Appezzamento ${count.n + 1}`, hectares, t.fertility, t.water_access, t.slope,
     cropDynamics.soilFertilityScore[t.fertility] ?? 70, g.x, g.y, g.w, g.h, toMoneyString(q.landValue), fee, at, season],
  );
  await tx.query(
    `INSERT INTO storage_locations(world_id, company_id, plot_id, type, name, capacity, decay_class)
     VALUES ($1,$2,$3,'field_buffer',$4,$5,'freshOrdinary')`,
    [ctx.id, companyId, plot.id, 'Cassoni a bordo campo', hectares * fieldBufferKgPerHa],
  );
  return plot.id;
}

/** Acquisto di terreno vuoto dal catalogo di sistema (R §5): stesso prezzo per tutti, nessuna scarsità di prezzo; superficie dalla riserva regionale (v3.5.3). */
export async function purchaseEmptyLand(
  tx: Tx, i: { worldId: string; companyId: string; templateId: string; hectares: number; name?: string; at: Date },
) {
  const ctx = await loadWorldCtx(tx, i.worldId);
  const t = await loadTemplate(tx, ctx, i.templateId);
  const q = quoteEmptyLand({ hectares: i.hectares, fertility: t.fertility as never, water: t.water_access as never, slope: t.slope as never });
  await assertFunds(tx, i.companyId, q.total);
  const plotId = await createPlot(tx, ctx, i.companyId, t, i.hectares, q, toMoneyString(q.acquisitionFee), i.at, i.name);
  // I: gli oneri di acquisizione sono capitalizzati nel costo del terreno.
  await postEntry(tx, {
    companyId: i.companyId, eventId: `land-purchase:${plotId}`, postingKey: 'purchase', effectiveAt: i.at,
    description: `Acquisto terreno ${i.hectares} ha (${t.region_code}) con oneri`,
    lines: [{ accountCode: '1500', debit: toMoneyString(q.total) }, { accountCode: '1000', credit: toMoneyString(q.total) }],
  });
  await writeOutbox(tx, { worldId: ctx.id, companyId: i.companyId, type: 'LAND_PURCHASED', aggregateType: 'plot', aggregateId: plotId,
    payload: { hectares: i.hectares, total: toMoneyString(q.total) }, actor: `company:${i.companyId}` });
  await notify(tx, { worldId: ctx.id, companyId: i.companyId, type: 'LAND_PURCHASED',
    message: `Acquistato terreno di ${i.hectares} ha per € ${toMoneyString(q.total)}` });
  return { plotId, total: toMoneyString(q.total), landValue: toMoneyString(q.landValue), acquisitionFee: toMoneyString(q.acquisitionFee) };
}

interface RefRow { id: string; code: string }

async function cultivarAndSystem(q: Queryable, ctx: WorldCtx, cultivarCode: string, systemCode: string) {
  const c = await maybeOne<RefRow & { alpha_enabled: boolean }>(q, 'SELECT id, code, alpha_enabled FROM cultivars WHERE balance_version_id = $1 AND code = $2', [ctx.balanceVersionId, cultivarCode]);
  if (!c || !c.alpha_enabled) throw new DomainError('VALIDATION_ERROR', 'Cultivar non disponibile in questa fase del gioco');
  const s = await maybeOne<RefRow>(q, 'SELECT id, code FROM planting_systems WHERE balance_version_id = $1 AND code = $2', [ctx.balanceVersionId, systemCode]);
  if (!s) throw new DomainError('VALIDATION_ERROR', 'Sistema d’impianto sconosciuto');
  return { cultivarId: c.id, systemId: s.id };
}

export interface MidSeasonCare {
  cost: Decimal;
  ops: Array<{ code: string; treatmentCode?: string; day: string; costPerHa: string }>;
}

/**
 * Lavorazioni standard già eseguite dal sistema nell'annata fino a `at` (decisione del proprietario):
 * il compratore le paga a tariffa contoterzi della regione.
 */
export function midSeasonCare(ctx: WorldCtx, at: Date, hectares: number, wageIndex: string): MidSeasonCare {
  const day = seasonOf(ctx, at).dayFraction;
  const care = catalogCareState(day);
  let cost = D(0);
  const ops = care.done.map((op) => {
    const perHa = careCostPerHa(op, wageIndex);
    cost = cost.plus(roundCent(perHa.times(hectares)));
    return { code: op.code, ...('treatmentCode' in op ? { treatmentCode: op.treatmentCode } : {}), day: op.day, costPerHa: toMoneyString(perHa) };
  });
  return { cost, ops };
}

/**
 * Crea lo stato colturale coerente con le lavorazioni standard e con la pioggia già caduta
 * nell'annata. L'impianto fruttifica nell'annata come tutti gli altri.
 */
export async function initialCropState(
  tx: Tx, ctx: WorldCtx,
  i: { orchardId: string; companyId: string; regionId: string; regionCode: string; at: Date; careCost: Decimal; origin: 'rooted' | 'nursery' },
): Promise<void> {
  const pos = seasonOf(ctx, i.at);
  await ensureSeasonClimate(tx, ctx, pos.seasonNo);
  const mult = await rainfallMultiplier(tx, ctx.id, pos.seasonNo, i.regionId);
  // Uliveto di catalogo: stato prodotto dalle lavorazioni standard. Piante da vivaio: appena messe a
  // dimora, valori iniziali e nessun frutto nell'annata d'impianto (decisione del proprietario).
  const care = i.origin === 'rooted' ? catalogCareState(pos.dayFraction) : {
    nutrition: cropDynamics.initial.nutrition, vegetativeBalance: cropDynamics.initial.vegetativeBalance,
    nutritionIntegral: 0, vegetativeIntegral: 0, formationHours: 0, prevention: {} as Record<string, { efficacy: number; untilDay: number }>,
    fertExposure: {} as Record<string, number>,
  };
  const rain = rainBetween(i.regionCode, mult, 0, pos.dayFraction);
  const prevention = Object.fromEntries(Object.entries(care.prevention)
    .map(([k, v]) => [k, { efficacy: v.efficacy, until: new Date(pos.startsAt.getTime() + v.untilDay * 86_400_000).toISOString() }])
    .filter(([, v]) => new Date((v as { until: string }).until).getTime() > i.at.getTime()));
  await tx.query(
    `INSERT INTO crop_states(orchard_id, season_no, world_id, company_id, nutrition, tree_health, vegetative_balance, energy_reserves,
       nutrition_integral, vegetative_integral, formation_hours, rain_mm, prevention, crop_available, last_update_at, fert_exposure)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$15,$14,$16)`,
    [i.orchardId, pos.seasonNo, ctx.id, i.companyId, care.nutrition.toFixed(4), cropDynamics.initial.health, care.vegetativeBalance.toFixed(4),
     cropDynamics.initial.energyReserves, care.nutritionIntegral.toFixed(6), care.vegetativeIntegral.toFixed(6), care.formationHours.toFixed(4),
     rain.toFixed(4), JSON.stringify(prevention), i.at, i.origin === 'rooted', JSON.stringify(care.fertExposure)],
  );
  // Le lavorazioni pagate sono colture in corso: passeranno al raccolto (§17).
  await tx.query(`INSERT INTO crop_cost_pools(orchard_id, season_no, company_id, capitalized) VALUES ($1,$2,$3,$4)`,
    [i.orchardId, pos.seasonNo, i.companyId, toMoneyString(i.careCost)]);
}

/** Acquisto di terreno con ulivi radicati (età 10–80): valore terreno + piante, nessun doppio acquisto delle piante. */
export async function purchaseRootedOrchard(
  tx: Tx,
  i: { worldId: string; companyId: string; templateId: string; hectares: number; cultivarCode: string; systemCode: string; age: number; name?: string; at: Date },
) {
  const ctx = await loadWorldCtx(tx, i.worldId);
  const t = await loadTemplate(tx, ctx, i.templateId);
  const { cultivarId, systemId } = await cultivarAndSystem(tx, ctx, i.cultivarCode, i.systemCode);
  const q = quoteRootedOrchard({ hectares: i.hectares, fertility: t.fertility as never, water: t.water_access as never, slope: t.slope as never,
    cultivarCode: i.cultivarCode, systemCode: i.systemCode, age: i.age });
  const care = midSeasonCare(ctx, i.at, i.hectares, t.wage_index);
  const total = q.total.plus(care.cost);
  await assertFunds(tx, i.companyId, total);
  // Ripartizione proporzionale degli oneri fra terreno e piante.
  const feeLand = roundCent(q.acquisitionFee.times(q.land.landValue).div(q.land.landValue.plus(q.treesValue)));
  const feeTrees = q.acquisitionFee.minus(feeLand);
  const plotId = await createPlot(tx, ctx, i.companyId, t, i.hectares, q.land, toMoneyString(feeLand), i.at, i.name);
  const season = seasonOf(ctx, i.at).seasonNo;
  const orchard = await one<{ id: string }>(
    tx,
    `INSERT INTO orchards(world_id, company_id, plot_id, cultivar_id, planting_system_id, origin, tree_count, age_at_planting,
       planted_season, last_pruning_season, trees_value, care_cost, care_ops, created_at)
     VALUES ($1,$2,$3,$4,$5,'rooted',$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    // I: gli uliveti di catalogo sono consegnati in stato ordinario (fattore potatura 1,00, potabili subito).
    [ctx.id, i.companyId, plotId, cultivarId, systemId, q.trees, i.age, season, season - 2, toMoneyString(q.treesValue.plus(feeTrees)),
     toMoneyString(care.cost), JSON.stringify(care.ops), i.at],
  );
  await initialCropState(tx, ctx, { orchardId: orchard.id, companyId: i.companyId, regionId: t.region_id, regionCode: t.region_code, at: i.at, careCost: care.cost, origin: 'rooted' });
  await postEntry(tx, {
    companyId: i.companyId, eventId: `orchard-purchase:${orchard.id}`, postingKey: 'purchase', effectiveAt: i.at,
    description: `Acquisto uliveto ${i.cultivarCode} ${i.age} anni, ${i.hectares} ha`,
    lines: [
      { accountCode: '1500', debit: toMoneyString(q.land.landValue.plus(feeLand)) },
      { accountCode: '1510', debit: toMoneyString(q.treesValue.plus(feeTrees)) },
      ...(care.cost.gt(0) ? [{ accountCode: '1240', debit: toMoneyString(care.cost) }] : []),
      { accountCode: '1000', credit: toMoneyString(total) },
    ],
  });
  await writeOutbox(tx, { worldId: ctx.id, companyId: i.companyId, type: 'ORCHARD_PURCHASED', aggregateType: 'orchard', aggregateId: orchard.id,
    payload: { plotId, trees: q.trees, total: toMoneyString(total) }, actor: `company:${i.companyId}` });
  await notify(tx, { worldId: ctx.id, companyId: i.companyId, type: 'ORCHARD_PURCHASED',
    message: `Acquistato uliveto di ${i.hectares} ha (${q.trees} piante) per € ${toMoneyString(total)}` });
  return { plotId, orchardId: orchard.id, trees: q.trees, landAndTrees: toMoneyString(q.total), careCost: toMoneyString(care.cost),
    careOps: care.ops, total: toMoneyString(total), cropThisSeason: true };
}

async function lockOwnedPlot(tx: Tx, companyId: string, plotId: string) {
  const p = await maybeOne<{ id: string; area_ha: string; water_access: string; irrigation_installed: boolean; world_id: string; region_id: string; region_code: string; wage_index: string }>(
    tx, `SELECT p.id, p.area_ha, p.water_access, p.irrigation_installed, p.world_id, p.region_id, r.code AS region_code, r.wage_index
           FROM land_plots p JOIN regions r ON r.id = p.region_id WHERE p.id = $1 AND p.company_id = $2 FOR UPDATE OF p`,
    [plotId, companyId],
  );
  if (!p) throw new DomainError('NOT_FOUND', 'Appezzamento inesistente');
  return p;
}

/** Messa a dimora da vivaio (§6) su un appezzamento proprio e vuoto. */
export async function plantNursery(
  tx: Tx, i: { worldId: string; companyId: string; plotId: string; cultivarCode: string; systemCode: string; age: number; at: Date },
) {
  const ctx = await loadWorldCtx(tx, i.worldId);
  const plot = await lockOwnedPlot(tx, i.companyId, i.plotId);
  const existing = await maybeOne(tx, `SELECT 1 FROM orchards WHERE plot_id = $1 AND status = 'active'`, [plot.id]);
  if (existing) throw new DomainError('RESOURCE_BUSY', 'L’appezzamento è già piantato: estirpare prima di reimpiantare');
  const { cultivarId, systemId } = await cultivarAndSystem(tx, ctx, i.cultivarCode, i.systemCode);
  const q = quoteNursery({ hectares: Number(plot.area_ha), cultivarCode: i.cultivarCode, systemCode: i.systemCode, age: i.age });
  // Decisione del proprietario: le piante da vivaio non fruttificano nell'annata d'impianto,
  // quindi non si pagano lavorazioni standard (fruttificano dall'annata successiva).
  const care: MidSeasonCare = { cost: D(0), ops: [] };
  const total = q.total;
  await assertFunds(tx, i.companyId, total);
  const season = seasonOf(ctx, i.at).seasonNo;
  const orchard = await one<{ id: string }>(
    tx,
    `INSERT INTO orchards(world_id, company_id, plot_id, cultivar_id, planting_system_id, origin, tree_count, age_at_planting,
       planted_season, transplant_season, last_pruning_season, trees_value, setup_value, care_cost, care_ops, created_at)
     VALUES ($1,$2,$3,$4,$5,'nursery',$6,$7,$8,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [ctx.id, i.companyId, plot.id, cultivarId, systemId, q.trees, i.age, season, season - 2,
     toMoneyString(q.treesCost), toMoneyString(q.setupCost), toMoneyString(care.cost), JSON.stringify(care.ops), i.at],
  );
  await initialCropState(tx, ctx, { orchardId: orchard.id, companyId: i.companyId, regionId: plot.region_id, regionCode: plot.region_code, at: i.at, careCost: care.cost, origin: 'nursery' });
  await postEntry(tx, {
    companyId: i.companyId, eventId: `nursery-planting:${orchard.id}`, postingKey: 'planting', effectiveAt: i.at,
    description: `Messa a dimora ${q.trees} piante ${i.cultivarCode} età ${i.age}`,
    lines: [
      { accountCode: '1510', debit: toMoneyString(q.total) },
      ...(care.cost.gt(0) ? [{ accountCode: '1240', debit: toMoneyString(care.cost) }] : []),
      { accountCode: '1000', credit: toMoneyString(total) },
    ],
  });
  await writeOutbox(tx, { worldId: ctx.id, companyId: i.companyId, type: 'ORCHARD_PLANTED', aggregateType: 'orchard', aggregateId: orchard.id,
    payload: { plotId: plot.id, trees: q.trees, total: toMoneyString(total) }, actor: `company:${i.companyId}` });
  return { orchardId: orchard.id, trees: q.trees, treesCost: toMoneyString(q.treesCost), setupCost: toMoneyString(q.setupCost),
    total: toMoneyString(total), cropThisSeason: false, firstCropSeason: season + 1 };
}

/** Impianto irriguo (§6: €3.500/ha separato). Non installabile senza risorsa idrica (§5). */
export async function installIrrigation(tx: Tx, i: { worldId: string; companyId: string; plotId: string; at: Date }) {
  const plot = await lockOwnedPlot(tx, i.companyId, i.plotId);
  if (plot.water_access === 'none') {
    throw new DomainError('VALIDATION_ERROR', 'Terreno senza risorsa idrica: l’impianto irriguo non è installabile');
  }
  if (plot.irrigation_installed) throw new DomainError('RESOURCE_BUSY', 'Impianto irriguo già presente');
  const cost = roundCent(D(irrigationSetupCostHa).times(plot.area_ha));
  await assertFunds(tx, i.companyId, cost);
  await tx.query('UPDATE land_plots SET irrigation_installed = true, irrigation_installed_at = $2 WHERE id = $1', [plot.id, i.at]);
  await postEntry(tx, {
    companyId: i.companyId, eventId: `irrigation-install:${plot.id}`, postingKey: 'install', effectiveAt: i.at,
    description: `Impianto irriguo ${plot.area_ha} ha`,
    lines: [{ accountCode: '1510', debit: toMoneyString(cost) }, { accountCode: '1000', credit: toMoneyString(cost) }],
  });
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IRRIGATION_INSTALLED', aggregateType: 'plot', aggregateId: plot.id,
    payload: { cost: toMoneyString(cost) }, actor: `company:${i.companyId}` });
  return { cost: toMoneyString(cost) };
}
