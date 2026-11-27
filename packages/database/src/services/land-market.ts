import { v355 } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, landQuote, renewalQuote, roundCent, toMoneyString, type Decimal } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds, loadWorldCtx, seasonOf, type WorldCtx } from './context';
import { createPlot, initialCropState, midSeasonCare, type TemplateRow } from './land';
import { ensureChartOfAccounts, postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';

/**
 * v3.5.5 D2 — mercato degli appezzamenti per categoria (§3–§5) sul registro fisico dei distretti (§9).
 *
 * - Una categoria `LAND:{cultivar}:{T/I/S}:{età}:{taglia}` è un template: si compra solo se in un distretto una coorte NPC
 *   della stessa cultivar, tecnologia ed età ha gli ettari liberi. L'acquisto trasferisce, non crea superficie.
 * - Prezzo NPC = prezzo fisico × exp(0,06 · n^2,5) sul contatore dell'azienda per la categoria; onere 2%. Multi-acquisto in
 *   sequenza, ognuno al proprio prezzo marginale. Il contatore si aggiorna solo ad acquisto concluso, nella stessa transazione.
 * - Il premio è costo storico non recuperabile: conto 1515, svalutato subito (5960/1595), fuori da garanzie e patrimonio
 *   prudenziale. Tetto antitrust: 20% della superficie fisica del distretto per azienda (§9).
 * - Pool starter (v3.5.9 §4): parte delle coorti mature resta riservata ai futuri ingressi e non si vende per espansione.
 */
type Tech = v355.Tech;
const techs: Tech[] = ['traditional', 'intensive', 'superintensive'];
const starterOf = (cultivar: string) => v355.starterPool.starter[cultivar] ?? v355.starterPool.defaultStarter;
const isMatureStarter = (cultivar: string, tech: Tech, age: number): boolean =>
  starterOf(cultivar).tech === tech && age >= v355.starterPool.matureAge[tech];

interface DistrictRow { district_id: string; region_code: string; cultivar_code: string; total_ha: string; npc_reserve_ha: string; player_owned_ha: string;
  starter_reserved_ha: string; seeded_season: number; last_growth_season: number }

/** Inizializzazione lazy del registro per i distretti delle regioni abilitate del mondo (anche nei mondi esistenti, senza reset). */
export async function ensureDistrictLand(tx: Tx, worldId: string, at: Date) {
  const ctx = await loadWorldCtx(tx, worldId);
  const season = seasonOf(ctx, at).seasonNo;
  const enabled = new Set((await many<{ code: string }>(tx, `SELECT r.code FROM world_regions wr JOIN regions r ON r.id = wr.region_id
    WHERE wr.world_id = $1 AND wr.enabled`, [worldId])).map((r) => r.code));
  const have = new Set((await many<{ district_id: string }>(tx, 'SELECT district_id FROM world_district_land WHERE world_id = $1', [worldId])).map((r) => r.district_id));
  for (const d of v355.districts) {
    const region = v355.districtRegion(d.id);
    if (have.has(d.id) || !enabled.has(region)) continue;
    const shares = v355.districtLedger.initialTechShare[d.cultivar] ?? { traditional: 1 };
    const ins = await tx.query(`INSERT INTO world_district_land(world_id, district_id, region_code, cultivar_code, total_ha, npc_reserve_ha, seeded_season, last_growth_season)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$7) ON CONFLICT DO NOTHING`, [worldId, d.id, region, d.cultivar, d.totalHa, d.reserveHa, season]);
    if (!ins.rowCount) continue;
    for (const tech of techs) {
      const share = shares[tech] ?? 0;
      if (!share) continue;
      const maxAge = v355.districtLedger.maxAge[tech];
      const perAge = (d.productiveHa * share) / maxAge;
      for (let age = 1; age <= maxAge; age++) {
        await tx.query(`INSERT INTO npc_land_cohorts(world_id, district_id, technology, birth_season, area_ha) VALUES ($1,$2,$3,$4,$5)`,
          [worldId, d.id, tech, season - age, perAge.toFixed(4)]);
      }
    }
    // La riserva non piantata chiude esattamente il bilancio del distretto (arrotondamenti delle coorti e del §9.1).
    await tx.query(`UPDATE world_district_land w SET npc_reserve_ha = w.total_ha - coalesce((SELECT sum(area_ha) FROM npc_land_cohorts c
      WHERE c.world_id = w.world_id AND c.district_id = w.district_id), 0) WHERE w.world_id = $1 AND w.district_id = $2`, [worldId, d.id]);
    await refreshStarterReserve(tx, worldId, d.id, season);
  }
}

/** Ettari maturi della tecnologia della dotazione iniziale (quelli protetti dal pool starter). */
async function matureStarterHa(q: Queryable, worldId: string, d: { district_id: string; cultivar_code: string }, season: number) {
  const st = starterOf(d.cultivar_code);
  const r = await one<{ ha: string }>(q, `SELECT coalesce(sum(area_ha),0)::text AS ha FROM npc_land_cohorts
    WHERE world_id = $1 AND district_id = $2 AND technology = $3 AND $4 - birth_season >= $5`,
  [worldId, d.district_id, st.tech, season, v355.starterPool.matureAge[st.tech]]);
  return Number(r.ha);
}

/** Riserva per i futuri ingressi: max(minimo, ingressi medi delle ultime 4 annate × peso × copertura) × 10 ha, entro le coorti mature. */
export async function refreshStarterReserve(tx: Tx, worldId: string, districtId: string, season: number) {
  const d = await one<DistrictRow>(tx, 'SELECT * FROM world_district_land WHERE world_id = $1 AND district_id = $2 FOR UPDATE', [worldId, districtId]);
  const cat = v355.districtById.get(districtId)!;
  const entries = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM companies c JOIN worlds w ON w.id = c.world_id
    WHERE c.world_id = $1 AND NOT EXISTS (SELECT 1 FROM npc_profiles p WHERE p.company_id = c.id)
      AND c.created_at >= w.epoch_at + (greatest(0, $2::int - 5) * interval '168 hours')`, [worldId, season]);
  const p = v355.starterPool;
  const perSeason = entries.n / p.coverageSeasons / v355.cultivarTable.length;
  const target = Math.max(p.minEntrantsPerDistrict, Math.ceil(perSeason * cat.weight * p.coverageSeasons)) * p.haPerEntrant;
  const mature = await matureStarterHa(tx, worldId, d, season);
  await tx.query('UPDATE world_district_land SET starter_reserved_ha = $3 WHERE world_id = $1 AND district_id = $2', [worldId, districtId, Math.min(target, mature).toFixed(4)]);
}

/**
 * Apertura d'annata: crescita strutturale NPC (0,3% della superficie produttiva iniziale, piantata a età 1 sulla riserva
 * fisica), rinnovo NPC delle coorti oltre l'età massima (ripartono da 1), ricostituzione del pool starter. Idempotente per annata.
 */
export async function districtSeasonOpen(tx: Tx, worldId: string, at: Date) {
  const ctx = await loadWorldCtx(tx, worldId);
  const season = seasonOf(ctx, at).seasonNo;
  const rows = await many<DistrictRow>(tx, 'SELECT * FROM world_district_land WHERE world_id = $1 AND last_growth_season < $2 ORDER BY district_id FOR UPDATE', [worldId, season]);
  for (const d of rows) {
    const cat = v355.districtById.get(d.district_id)!;
    const shares = v355.districtLedger.initialTechShare[d.cultivar_code] ?? { traditional: 1 };
    for (let s = d.last_growth_season + 1; s <= season; s++) {
      for (const tech of techs) {
        const maxAge = v355.districtLedger.maxAge[tech];
        // rinnovo NPC: le coorti oltre l'età massima ripartono da 1 sulla stessa superficie
        const old = await many<{ ha: string }>(tx, `DELETE FROM npc_land_cohorts WHERE world_id = $1 AND district_id = $2 AND technology = $3 AND $4::int - birth_season > $5
          RETURNING area_ha::text AS ha`, [worldId, d.district_id, tech, s, maxAge]);
        const renewed = old.reduce((t, x) => t + Number(x.ha), 0);
        const growth = Math.min(Number(d.npc_reserve_ha), cat.productiveHa * v355.demand.growthPerSeason * (shares[tech] ?? 0));
        if (growth > 0) d.npc_reserve_ha = (Number(d.npc_reserve_ha) - growth).toFixed(4);
        const add = renewed + growth;
        if (add > 0) {
          await tx.query(`INSERT INTO npc_land_cohorts(world_id, district_id, technology, birth_season, area_ha) VALUES ($1,$2,$3,$4,$5)
            ON CONFLICT (world_id, district_id, technology, birth_season) DO UPDATE SET area_ha = npc_land_cohorts.area_ha + EXCLUDED.area_ha`,
          [worldId, d.district_id, tech, s - 1, add.toFixed(4)]);
        }
      }
    }
    await tx.query('UPDATE world_district_land SET npc_reserve_ha = $3, last_growth_season = $4 WHERE world_id = $1 AND district_id = $2',
      [worldId, d.district_id, d.npc_reserve_ha, season]);
    await refreshStarterReserve(tx, worldId, d.district_id, season);
  }
}

/** Ettari NPC vendibili per espansione di una coorte (cultivar del distretto, tecnologia, età): la riserva starter resta intatta. */
async function sellableHa(q: Queryable, worldId: string, d: DistrictRow, tech: Tech, age: number, season: number) {
  const c = await maybeOne<{ area_ha: string }>(q, `SELECT area_ha FROM npc_land_cohorts WHERE world_id = $1 AND district_id = $2 AND technology = $3 AND birth_season = $4`,
    [worldId, d.district_id, tech, season - age]);
  const area = Number(c?.area_ha ?? 0);
  if (!isMatureStarter(d.cultivar_code, tech, age)) return area;
  const free = (await matureStarterHa(q, worldId, d, season)) - Number(d.starter_reserved_ha);
  return Math.max(0, Math.min(area, free));
}

const ownedInDistrict = async (q: Queryable, companyId: string, districtId: string) =>
  Number((await one<{ ha: string }>(q, `SELECT coalesce(sum(area_ha),0)::text AS ha FROM land_plots WHERE company_id = $1 AND district_id = $2`, [companyId, districtId])).ha);

async function counterOf(q: Queryable, companyId: string, key: string) {
  const r = await maybeOne<{ completed_count: number }>(q, 'SELECT completed_count FROM company_asset_counters WHERE company_id = $1 AND counter_key = $2', [companyId, key]);
  return r?.completed_count ?? 0;
}

/** Catalogo filtrabile (§14 UI): per categoria, distretti con disponibilità reale, prezzo base e marginale, contatore. */
export async function landMarketView(q: Queryable, i: { worldId: string; companyId: string; at: Date; cultivar?: string; tech?: Tech; size?: string }) {
  const ctx = await loadWorldCtx(q, i.worldId);
  const season = seasonOf(ctx, i.at).seasonNo;
  const districts = await many<DistrictRow>(q, 'SELECT * FROM world_district_land WHERE world_id = $1 ORDER BY district_id', [i.worldId]);
  const cohorts = await many<{ district_id: string; technology: Tech; birth_season: number; area_ha: string }>(q,
    'SELECT district_id, technology, birth_season, area_ha FROM npc_land_cohorts WHERE world_id = $1', [i.worldId]);
  const counters = new Map((await many<{ counter_key: string; completed_count: number }>(q,
    `SELECT counter_key, completed_count FROM company_asset_counters WHERE company_id = $1 AND counter_key LIKE 'LAND:%'`, [i.companyId])).map((c) => [c.counter_key, c.completed_count]));
  const owned = new Map((await many<{ district_id: string; ha: string }>(q, `SELECT district_id, sum(area_ha)::text AS ha FROM land_plots
    WHERE company_id = $1 AND district_id IS NOT NULL GROUP BY district_id`, [i.companyId])).map((r) => [r.district_id, Number(r.ha)]));
  const out = [];
  for (const c of v355.landCategories) {
    if (i.cultivar && c.cultivar !== i.cultivar) continue;
    if (i.tech && c.tech !== i.tech) continue;
    if (i.size && c.size !== i.size) continue;
    const count = counters.get(c.id) ?? 0;
    const q0 = landQuote(c.id, count);
    const offers = [];
    for (const d of districts.filter((x) => x.cultivar_code === c.cultivar)) {
      const co = cohorts.find((x) => x.district_id === d.district_id && x.technology === c.tech && x.birth_season === season - c.initialAge);
      let avail = Number(co?.area_ha ?? 0);
      if (isMatureStarter(c.cultivar, c.tech, c.initialAge)) {
        const mature = cohorts.filter((x) => x.district_id === d.district_id && x.technology === c.tech && season - x.birth_season >= v355.starterPool.matureAge[c.tech])
          .reduce((s, x) => s + Number(x.area_ha), 0);
        avail = Math.max(0, Math.min(avail, mature - Number(d.starter_reserved_ha)));
      }
      const capLeft = Number(d.total_ha) * v355.antitrust.landShare - (owned.get(d.district_id) ?? 0);
      const name = v355.districtById.get(d.district_id)?.name ?? d.district_id;
      offers.push({ districtId: d.district_id, name, regionCode: d.region_code, lots: Math.floor(avail / c.areaHa), availableHa: Math.round(avail * 1000) / 1000,
        antitrustLeftHa: Math.round(capLeft * 1000) / 1000 });
    }
    if (!offers.length) continue;
    out.push({ categoryId: c.id, cultivar: c.cultivar, tech: c.tech, age: c.initialAge, size: c.size, areaHa: c.areaHa, basePerHa: c.basePricePerHa,
      baseTotal: toMoneyString(c.baseTotal), counter: count, marginalPrice: toMoneyString(q0.npcPrice), multiplier: Number(q0.multiplier.toFixed(6)),
      fee: toMoneyString(q0.fee), total: toMoneyString(q0.total), offers });
  }
  return { season, categories: out };
}

/** Preventivo con scadenza: ogni unità al prezzo marginale del proprio contatore (contatore fotografato). */
export async function quoteLandPurchase(tx: Tx, i: { worldId: string; companyId: string; categoryId: string; districtId: string; units: number; at: Date }) {
  await ensureDistrictLand(tx, i.worldId, i.at);
  const cat = v355.landCategoryById.get(i.categoryId);
  if (!cat) throw new DomainError('VALIDATION_ERROR', 'Categoria di appezzamento inesistente');
  if (!Number.isInteger(i.units) || i.units < 1 || i.units > 20) throw new DomainError('VALIDATION_ERROR', 'Da 1 a 20 lotti per preventivo');
  const d = await maybeOne<DistrictRow>(tx, 'SELECT * FROM world_district_land WHERE world_id = $1 AND district_id = $2', [i.worldId, i.districtId]);
  if (!d || d.cultivar_code !== cat.cultivar) throw new DomainError('VALIDATION_ERROR', 'Il distretto non offre questa cultivar');
  const ctx = await loadWorldCtx(tx, i.worldId);
  const season = seasonOf(ctx, i.at).seasonNo;
  const avail = await sellableHa(tx, i.worldId, d, cat.tech, cat.initialAge, season);
  const ha = cat.areaHa * i.units;
  const warnings: string[] = [];
  if (avail < ha) warnings.push(`Nel distretto ci sono ${Math.floor(avail / cat.areaHa)} lotti disponibili di questa categoria`);
  const capLeft = Number(d.total_ha) * v355.antitrust.landShare - await ownedInDistrict(tx, i.companyId, i.districtId);
  if (capLeft < ha) warnings.push(`Oltre il tetto del 20% del distretto: restano ${Math.max(0, Math.floor(capLeft))} ha`);
  const count = await counterOf(tx, i.companyId, cat.id);
  const lines = Array.from({ length: i.units }, (_, k) => landQuote(cat.id, count + k));
  const total = lines.reduce((s, l) => s.plus(l.total), D(0));
  const wage = (await one<{ w: string }>(tx, 'SELECT wage_index AS w FROM regions WHERE code = $1 AND balance_version_id = $2', [d.region_code, ctx.balanceVersionId])).w;
  const care = midSeasonCare(ctx, i.at, ha, wage);
  const expires = new Date(i.at.getTime() + v355.districtLedger.quoteMinutes * 60_000);
  const row = await one<{ id: string }>(tx, `INSERT INTO land_quotes(world_id, company_id, category_id, district_id, units, counter_from, lines, total, created_at, expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
  [i.worldId, i.companyId, cat.id, i.districtId, i.units, count, JSON.stringify(lines.map((l) => ({ count: l.count, physical: toMoneyString(l.physical),
    multiplier: l.multiplier.toFixed(8), premium: toMoneyString(l.premium), npcPrice: toMoneyString(l.npcPrice), fee: toMoneyString(l.fee), total: toMoneyString(l.total) }))),
  toMoneyString(total), i.at, expires]);
  return { quoteId: row.id, categoryId: cat.id, districtId: i.districtId, units: i.units, counterFrom: count, expiresAt: expires.toISOString(),
    lines: lines.map((l) => ({ count: l.count, physical: toMoneyString(l.physical), multiplier: Number(l.multiplier.toFixed(6)), premium: toMoneyString(l.premium),
      npcPrice: toMoneyString(l.npcPrice), fee: toMoneyString(l.fee), total: toMoneyString(l.total) })),
    total: toMoneyString(total), careEstimate: toMoneyString(care.cost), availableHa: avail, antitrustLeftHa: Math.max(0, capLeft), warnings };
}

async function standardTemplate(q: Queryable, ctx: WorldCtx, regionCode: string): Promise<TemplateRow> {
  return one<TemplateRow>(q, `SELECT p.id, p.region_id, r.code AS region_code, r.wage_index, p.fertility, p.water_access, p.slope
      FROM property_catalog p JOIN regions r ON r.id = p.region_id
     WHERE r.code = $1 AND p.balance_version_id = $2 AND p.land_type = 'empty' AND p.fertility = 'medium' AND p.water_access = 'medium' AND p.slope = 'flat' LIMIT 1`,
  [regionCode, ctx.balanceVersionId]);
}

/**
 * Crea l'appezzamento e l'uliveto radicato di una categoria, trasferendo gli ettari dalla coorte NPC. Contabilità: terreno
 * fisico (7.500 €/ha) a 1500, piante a 1510, premio a 1515 svalutato subito (5960/1595), onere ripartito; lavorazioni
 * standard già eseguite a 1240 (decisione del proprietario sugli uliveti comprati ad annata avviata).
 */
async function materializeLot(tx: Tx, ctx: WorldCtx, i: { companyId: string; d: DistrictRow; cat: v355.LandCategory; age: number; physical: Decimal; premium: Decimal;
  fee: Decimal; at: Date; eventKey: string; name?: string; inKind?: boolean }) {
  const season = seasonOf(ctx, i.at).seasonNo;
  const moved = await tx.query(`UPDATE npc_land_cohorts SET area_ha = area_ha - $5 WHERE world_id = $1 AND district_id = $2 AND technology = $3 AND birth_season = $4 AND area_ha >= $5`,
    [ctx.id, i.d.district_id, i.cat.tech, season - i.age, i.cat.areaHa]);
  if (!moved.rowCount) throw new DomainError('NO_CAPACITY', 'Coorte NPC esaurita: nessun lotto disponibile di questa categoria nel distretto');
  await tx.query('UPDATE world_district_land SET player_owned_ha = player_owned_ha + $3 WHERE world_id = $1 AND district_id = $2', [ctx.id, i.d.district_id, i.cat.areaHa]);
  const tpl = await standardTemplate(tx, ctx, i.d.region_code);
  const ha = i.cat.areaHa;
  const landPart = roundCent(D(v355.landMarket.physicalLandPerHa).times(ha));
  const treesPart = i.physical.minus(landPart);
  const base = i.physical.plus(i.premium);
  const feeLand = base.gt(0) ? roundCent(i.fee.times(landPart).div(base)) : D(0);
  const feePremium = base.gt(0) ? roundCent(i.fee.times(i.premium).div(base)) : D(0);
  const feeTrees = i.fee.minus(feeLand).minus(feePremium);
  const districtName = v355.districtById.get(i.d.district_id)?.name ?? i.d.district_id;
  const plotId = await createPlot(tx, ctx, i.companyId, tpl, ha, { landValue: landPart } as never, toMoneyString(feeLand), i.at, i.name ?? `${districtName} ${i.cat.size}`);
  await tx.query('UPDATE land_plots SET district_id = $2 WHERE id = $1', [plotId, i.d.district_id]);
  const ids = await one<{ c: string; s: string }>(tx, `SELECT c.id AS c, s.id AS s FROM cultivars c, planting_systems s
    WHERE c.balance_version_id = $1 AND c.code = $2 AND s.balance_version_id = $1 AND s.code = $3`, [ctx.balanceVersionId, i.cat.cultivar, i.cat.tech]);
  const trees = Math.floor(ha * v355.techProfile[i.cat.tech].treesPerHa);
  const care = midSeasonCare(ctx, i.at, ha, tpl.wage_index);
  const orchard = await one<{ id: string }>(tx, `INSERT INTO orchards(world_id, company_id, plot_id, cultivar_id, planting_system_id, origin, tree_count, age_at_planting,
      planted_season, last_pruning_season, trees_value, care_cost, care_ops, created_at, land_category_id)
    VALUES ($1,$2,$3,$4,$5,'rooted',$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
  [ctx.id, i.companyId, plotId, ids.c, ids.s, trees, i.age, season, season - 2, toMoneyString(treesPart.plus(feeTrees)), toMoneyString(care.cost),
    JSON.stringify(care.ops), i.at, i.inKind ? null : i.cat.id]);
  await initialCropState(tx, ctx, { orchardId: orchard.id, companyId: i.companyId, regionId: tpl.region_id, regionCode: tpl.region_code, at: i.at, careCost: care.cost, origin: 'rooted' });
  const total = i.physical.plus(i.premium).plus(i.fee).plus(care.cost);
  await ensureChartOfAccounts(tx, ctx.id, i.companyId);
  const lines = [
    { accountCode: '1500', debit: toMoneyString(landPart.plus(feeLand)) },
    { accountCode: '1510', debit: toMoneyString(treesPart.plus(feeTrees)) },
    ...(i.premium.plus(feePremium).gt(0) ? [{ accountCode: '1515', debit: toMoneyString(i.premium.plus(feePremium)) }] : []),
    ...(care.cost.gt(0) ? [{ accountCode: '1240', debit: toMoneyString(care.cost) }] : []),
    { accountCode: i.inKind ? '3000' : '1000', credit: toMoneyString(total) },
  ];
  await postEntry(tx, { companyId: i.companyId, eventId: `land-category:${i.eventKey}`, postingKey: 'purchase', effectiveAt: i.at,
    description: `${i.inKind ? 'Dotazione iniziale' : 'Acquisto'} ${i.cat.id} a ${districtName}`, lines });
  if (i.premium.plus(feePremium).gt(0)) {
    await postEntry(tx, { companyId: i.companyId, eventId: `land-category:${i.eventKey}`, postingKey: 'premium_impairment', effectiveAt: i.at,
      description: `Svalutazione del premio d'espansione ${i.cat.id} (non recuperabile, §5)`,
      lines: [{ accountCode: '5960', debit: toMoneyString(i.premium.plus(feePremium)) }, { accountCode: '1595', credit: toMoneyString(i.premium.plus(feePremium)) }] });
  }
  return { plotId, orchardId: orchard.id, total, careCost: care.cost };
}

/** Conferma atomica: preventivo valido, contatore invariato, disponibilità fisica, tetto 20%, fondi; poi trasferimento e contatore. */
export async function acceptLandQuote(tx: Tx, i: { worldId: string; companyId: string; quoteId: string; at: Date }) {
  const qt = await maybeOne<{ id: string; category_id: string; district_id: string; units: number; counter_from: number; lines: Array<Record<string, string>>;
    total: string; status: string; expires_at: Date; company_id: string }>(tx, 'SELECT * FROM land_quotes WHERE id = $1 AND world_id = $2 FOR UPDATE', [i.quoteId, i.worldId]);
  if (!qt || qt.company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Preventivo inesistente');
  if (qt.status !== 'open') throw new DomainError('QUOTE_EXPIRED', 'Preventivo già usato o scaduto');
  if (new Date(qt.expires_at).getTime() < i.at.getTime()) {
    await tx.query(`UPDATE land_quotes SET status = 'expired' WHERE id = $1`, [qt.id]);
    throw new DomainError('QUOTE_EXPIRED', 'Preventivo scaduto: chiedine uno nuovo');
  }
  const cat = v355.landCategoryById.get(qt.category_id)!;
  await tx.query(`INSERT INTO company_asset_counters(company_id, counter_key, updated_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [i.companyId, cat.id, i.at]);
  const counter = await one<{ completed_count: number }>(tx, 'SELECT completed_count FROM company_asset_counters WHERE company_id = $1 AND counter_key = $2 FOR UPDATE', [i.companyId, cat.id]);
  if (counter.completed_count !== qt.counter_from) {
    throw new DomainError('QUOTE_EXPIRED', 'Il contatore della categoria è cambiato dopo il preventivo: chiedine uno nuovo', { counter: counter.completed_count });
  }
  const d = await one<DistrictRow>(tx, 'SELECT * FROM world_district_land WHERE world_id = $1 AND district_id = $2 FOR UPDATE', [i.worldId, qt.district_id]);
  const ctx = await loadWorldCtx(tx, i.worldId);
  const season = seasonOf(ctx, i.at).seasonNo;
  const ha = cat.areaHa * qt.units;
  if (await sellableHa(tx, i.worldId, d, cat.tech, cat.initialAge, season) < ha - 1e-9) {
    throw new DomainError('NO_CAPACITY', 'Non ci sono abbastanza ettari NPC di questa categoria nel distretto (la riserva per i nuovi ingressi non si vende)');
  }
  const owned = await ownedInDistrict(tx, i.companyId, qt.district_id);
  if (owned + ha > Number(d.total_ha) * v355.antitrust.landShare + 1e-9) {
    throw new DomainError('CONTRACT_INELIGIBLE', `Tetto antitrust: un'azienda controlla al massimo il 20% della superficie del distretto (${Math.floor(Number(d.total_ha) * v355.antitrust.landShare)} ha)`);
  }
  const wage = (await one<{ w: string }>(tx, 'SELECT wage_index AS w FROM regions WHERE code = $1 AND balance_version_id = $2', [d.region_code, ctx.balanceVersionId])).w;
  const care = midSeasonCare(ctx, i.at, ha, wage);
  await assertFunds(tx, i.companyId, D(qt.total).plus(care.cost));
  const plots = [];
  for (const [k, l] of qt.lines.entries()) {
    const r = await materializeLot(tx, ctx, { companyId: i.companyId, d, cat, age: cat.initialAge, physical: D(l.physical!), premium: D(l.premium!), fee: D(l.fee!),
      at: i.at, eventKey: `${qt.id}:${k}` });
    plots.push({ plotId: r.plotId, orchardId: r.orchardId, total: toMoneyString(r.total), counter: qt.counter_from + k });
  }
  await tx.query('UPDATE company_asset_counters SET completed_count = completed_count + $3, updated_at = $4, version = version + 1 WHERE company_id = $1 AND counter_key = $2',
    [i.companyId, cat.id, qt.units, i.at]);
  await tx.query(`UPDATE land_quotes SET status = 'accepted' WHERE id = $1`, [qt.id]);
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'LAND_PURCHASED', aggregateType: 'land_quote', aggregateId: qt.id,
    payload: { categoryId: cat.id, districtId: qt.district_id, units: qt.units, total: qt.total }, actor: `company:${i.companyId}` });
  await notify(tx, { worldId: i.worldId, companyId: i.companyId, type: 'LAND_PURCHASED',
    message: `Acquistati ${qt.units} lotti ${cat.id} a ${v355.districtById.get(qt.district_id)?.name ?? qt.district_id} per € ${qt.total}` });
  return { quoteId: qt.id, categoryId: cat.id, plots, counter: qt.counter_from + qt.units, total: qt.total };
}

/**
 * Dotazione iniziale (v3.5.9 §4): 10 ha maturi dal pool starter di un distretto della cultivar, conferiti in natura al prezzo
 * fisico della categoria XS (nessun premio, nessun onere, nessun contatore). Se il mondo non ha distretti per la cultivar
 * restituisce null e si usa la dotazione storica.
 */
export async function grantStarterOrchard(tx: Tx, i: { worldId: string; companyId: string; regionCode: string; cultivar: string; at: Date; name?: string }) {
  await ensureDistrictLand(tx, i.worldId, i.at);
  const ctx = await loadWorldCtx(tx, i.worldId);
  const season = seasonOf(ctx, i.at).seasonNo;
  const st = starterOf(i.cultivar);
  const ha = v355.starterPool.haPerEntrant;
  const ds = await many<DistrictRow>(tx, `SELECT * FROM world_district_land WHERE world_id = $1 AND cultivar_code = $2
    ORDER BY (region_code = $3) DESC, district_id FOR UPDATE`, [i.worldId, i.cultivar, i.regionCode]);
  for (const d of ds) {
    const cohorts = await many<{ birth_season: number; area_ha: string }>(tx, `SELECT birth_season, area_ha FROM npc_land_cohorts WHERE world_id = $1 AND district_id = $2
      AND technology = $3 AND $4 - birth_season >= $5 AND area_ha >= $6`, [i.worldId, d.district_id, st.tech, season, v355.starterPool.matureAge[st.tech], ha]);
    if (!cohorts.length) continue;
    const pick = cohorts.sort((a, b) => Math.abs(season - a.birth_season - st.age) - Math.abs(season - b.birth_season - st.age) || b.birth_season - a.birth_season)[0]!;
    const age = season - pick.birth_season;
    const catAge = v355.landAges[st.tech].reduce((best, a) => (Math.abs(a - age) < Math.abs(best - age) ? a : best));
    const cat = v355.landCategoryById.get(v355.landCategoryId(i.cultivar, st.tech, catAge, 'XS'))!;
    const r = await materializeLot(tx, ctx, { companyId: i.companyId, d, cat: { ...cat, areaHa: ha }, age, physical: D(cat.baseTotal), premium: D(0), fee: D(0),
      at: i.at, eventKey: `starter:${i.companyId}`, name: i.name, inKind: true });
    await tx.query('UPDATE world_district_land SET starter_reserved_ha = greatest(0, starter_reserved_ha - $3) WHERE world_id = $1 AND district_id = $2',
      [i.worldId, d.district_id, ha]);
    return { ...r, districtId: d.district_id, categoryId: cat.id, age };
  }
  return null;
}

/**
 * §3 Rinnovo integrato sugli ettari posseduti: nuova posa a età 1 della stessa cultivar e tecnologia (o completamento di un
 * terreno nudo legacy con una combinazione ammessa), €/ha × fattore varietale, uliveto indisponibile 2 h ogni 10 ha.
 * Nessun terreno nuovo, nessun contatore, irrigazione esistente conservata. Le piante vecchie escono dal bilancio al netto
 * dell'ammortamento (residuo a 5900).
 */
export async function renewOrchard(tx: Tx, i: { worldId: string; companyId: string; plotId: string; cultivarCode?: string; technology?: Tech; at: Date; preview?: boolean }) {
  const ctx = await loadWorldCtx(tx, i.worldId);
  const plot = await maybeOne<{ id: string; area_ha: string; region_id: string; region_code: string }>(tx, `SELECT p.id, p.area_ha, p.region_id, r.code AS region_code
    FROM land_plots p JOIN regions r ON r.id = p.region_id WHERE p.id = $1 AND p.company_id = $2 FOR UPDATE OF p`, [i.plotId, i.companyId]);
  if (!plot) throw new DomainError('NOT_FOUND', 'Appezzamento inesistente');
  const old = await maybeOne<{ id: string; cultivar: string; tech: Tech; trees_value: string; setup_value: string }>(tx, `SELECT o.id, c.code AS cultivar, s.code AS tech,
      o.trees_value, o.setup_value FROM orchards o JOIN cultivars c ON c.id = o.cultivar_id JOIN planting_systems s ON s.id = o.planting_system_id
     WHERE o.plot_id = $1 AND o.status = 'active' FOR UPDATE OF o`, [plot.id]);
  const cultivar = old?.cultivar ?? i.cultivarCode;
  const tech = old?.tech ?? i.technology;
  if (!cultivar || !tech) throw new DomainError('VALIDATION_ERROR', 'Per completare un terreno nudo scegli cultivar e tecnologia');
  if (old && ((i.cultivarCode && i.cultivarCode !== cultivar) || (i.technology && i.technology !== tech))) {
    throw new DomainError('RULE_RETIRED', 'Il rinnovo non cambia cultivar né tecnologia (conversione non ammessa in questo aggiornamento)');
  }
  if (!v355.combinations.some((c) => c.cultivar === cultivar && c.tech === tech)) {
    throw new DomainError('VALIDATION_ERROR', `Combinazione non ammessa nel catalogo v3.5.5: ${cultivar} ${tech}`);
  }
  if (old && await maybeOne(tx, `SELECT 1 FROM operations WHERE orchard_id = $1 AND status IN ('running','blocked','paused','queued')`, [old.id])) {
    throw new DomainError('RESOURCE_BUSY', 'Sull’uliveto è in corso una lavorazione');
  }
  const ha = Number(plot.area_ha);
  const r = renewalQuote(cultivar, tech, ha);
  const until = new Date(i.at.getTime() + r.hours * 3_600_000);
  const summary = { plotId: plot.id, cultivar, technology: tech, hectares: ha, perHa: toMoneyString(r.perHa), cost: toMoneyString(r.total), hours: r.hours,
    availableAt: until.toISOString(), restartAge: r.restartAge, replaces: old?.id ?? null };
  if (i.preview) return summary;
  await assertFunds(tx, i.companyId, r.total);
  const season = seasonOf(ctx, i.at).seasonNo;
  if (old) {
    const basis = D(old.trees_value).plus(old.setup_value);
    const acc = D((await one<{ s: string }>(tx, `SELECT coalesce(sum(amount),0)::text AS s FROM depreciation_entries WHERE company_id = $1 AND asset_kind = 'orchard' AND asset_ref = $2`,
      [i.companyId, old.id])).s);
    await tx.query(`UPDATE orchards SET status = 'removed' WHERE id = $1`, [old.id]);
    if (basis.gt(0)) {
      const residual = basis.minus(acc);
      await postEntry(tx, { companyId: i.companyId, eventId: `renewal-writeoff:${old.id}`, postingKey: 'writeoff', effectiveAt: i.at,
        description: 'Estirpo delle piante sostituite dal rinnovo (valore residuo)',
        lines: [...(acc.gt(0) ? [{ accountCode: '1590', debit: toMoneyString(acc) }] : []), ...(residual.gt(0) ? [{ accountCode: '5900', debit: toMoneyString(residual) }] : []),
          { accountCode: '1510', credit: toMoneyString(basis) }] });
    }
  }
  const ids = await one<{ c: string; s: string }>(tx, `SELECT c.id AS c, s.id AS s FROM cultivars c, planting_systems s
    WHERE c.balance_version_id = $1 AND c.code = $2 AND s.balance_version_id = $1 AND s.code = $3`, [ctx.balanceVersionId, cultivar, tech]);
  const orchard = await one<{ id: string }>(tx, `INSERT INTO orchards(world_id, company_id, plot_id, cultivar_id, planting_system_id, origin, tree_count, age_at_planting,
      planted_season, last_pruning_season, trees_value, created_at, renewal_until)
    VALUES ($1,$2,$3,$4,$5,'renewal',$6,$7,$8,$8,$9,$10,$11) RETURNING id`,
  [ctx.id, i.companyId, plot.id, ids.c, ids.s, Math.floor(ha * v355.techProfile[tech].treesPerHa), r.restartAge, season, toMoneyString(r.total), i.at, until]);
  await initialCropState(tx, ctx, { orchardId: orchard.id, companyId: i.companyId, regionId: plot.region_id, regionCode: plot.region_code, at: i.at, careCost: D(0), origin: 'nursery' });
  await postEntry(tx, { companyId: i.companyId, eventId: `renewal:${orchard.id}`, postingKey: 'purchase', effectiveAt: i.at,
    description: `Rinnovo dell'impianto ${cultivar} ${tech} su ${ha} ha`, lines: [{ accountCode: '1510', debit: toMoneyString(r.total) }, { accountCode: '1000', credit: toMoneyString(r.total) }] });
  await notify(tx, { worldId: i.worldId, companyId: i.companyId, type: 'ORCHARD_RENEWED', message: `Rinnovo avviato su ${ha} ha: € ${toMoneyString(r.total)}, pronto alle ${until.toISOString().slice(11, 16)} UTC` });
  return { ...summary, orchardId: orchard.id };
}

/** Invariante del registro: riserva + coorti + giocatori = totale, per ogni distretto (test e osservatorio). */
export async function districtLedgerCheck(q: Queryable, worldId: string) {
  return many<{ district_id: string; total: string; sum: string }>(q, `SELECT d.district_id, d.total_ha::text AS total,
      (d.npc_reserve_ha + d.player_owned_ha + coalesce((SELECT sum(area_ha) FROM npc_land_cohorts c WHERE c.world_id = d.world_id AND c.district_id = d.district_id), 0))::text AS sum
    FROM world_district_land d WHERE d.world_id = $1 ORDER BY d.district_id`, [worldId]);
}
