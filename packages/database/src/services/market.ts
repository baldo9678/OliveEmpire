import { cultivarTraits, decayPerHour, farmOperations, harvestQuality, officialMarket, officialOliveCategories, qualityClassOf } from '@olive/balance';
import { DomainError } from '@olive/shared';
import {
  D, calibreMassShares, fruitWeightModifier, nEffective, waterTerm, normalizedQuantity, officialPrice, roundCent, roundQty, seasonAt,
  smoothPrice, toMoneyString,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { formationAverages, ORCHARD_SELECT, ensureSeasonClimate, rainfallMultiplier, waterBalanceFor, type CropStateRow, type OrchardRow } from './agriculture';
import { assertFunds, loadWorldCtx, type WorldCtx } from './context';
import { bufferForPlot, currentQuality, locationUsageKg, takeFromLot, type LotRow } from './inventory';
import { releaseContainerWithGoods } from './containers';
import { recordRevenue } from './finance';
import { postEntry } from './ledger';
import { writeOutbox } from './outbox';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Category = (typeof officialOliveCategories)[number];

/**
 * Attivi per N_effective (I §12): aziende umane economicamente attive = con almeno un appezzamento.
 * Account senza attività non contano; NPC esclusi.
 */
async function activeHumanCompanies(q: Queryable, worldId: string): Promise<number> {
  const r = await one<{ n: number }>(
    q, `SELECT count(DISTINCT c.id)::int AS n FROM companies c JOIN land_plots p ON p.company_id = c.id WHERE c.world_id = $1 AND NOT c.is_npc`, [worldId],
  );
  return r.n;
}

/** Setup di mercato dell'annata (idempotente): attivi, N_effective, pool di domanda e stock di sistema. */
export async function ensureSeasonMarket(tx: Tx, ctx: WorldCtx, season: number): Promise<{ nEffective: number }> {
  const existing = await maybeOne<{ n_effective: number }>(tx, 'SELECT n_effective FROM season_activity WHERE world_id = $1 AND season_no = $2', [ctx.id, season]);
  if (existing) return { nEffective: existing.n_effective };
  await ensureSeasonClimate(tx, ctx, season);
  const active = await activeHumanCompanies(tx, ctx.id);
  const history = await many<{ active_human_companies: number }>(
    tx, `SELECT active_human_companies FROM season_activity WHERE world_id = $1 AND season_no < $2 ORDER BY season_no DESC LIMIT $3`,
    [ctx.id, season, officialMarket.activeAverageSeasons - 1],
  );
  const n = nEffective([active, ...history.map((h) => h.active_human_companies)]);
  await tx.query(
    `INSERT INTO season_activity(world_id, season_no, active_human_companies, n_effective) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [ctx.id, season, active, n],
  );
  const npc = await npcFactor(tx, ctx.id, season);
  const start = ctx.epoch.getTime() + (season - 1) * 7 * DAY;
  for (const c of officialOliveCategories) {
    const scaledRefKg = D(c.referenceTonsPer1000).times(1000).times(n).div(1000);
    const fromDay = Number(c.code === 'oil' ? farmOperations.harvest.windowOil[0] : farmOperations.harvest.windowTable[0]);
    await tx.query(
      `INSERT INTO official_market_pools(world_id, season_no, category_code, buy_budget_kg, sell_stock_kg, available_from)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
      [ctx.id, season, c.code, roundQty(scaledRefKg.times(officialMarket.buyBudgetShare).toNumber()),
       roundQty(scaledRefKg.times(officialMarket.sellStockShare).times(npc).toNumber()), new Date(start + fromDay * DAY)],
    );
  }
  return { nEffective: n };
}

async function npcFactor(q: Queryable, worldId: string, season: number): Promise<number> {
  const r = await one<{ f: string | null }>(q, 'SELECT avg(npc_production_factor)::text AS f FROM season_regional_climate WHERE world_id = $1 AND season_no = $2', [worldId, season]);
  return Number(r.f ?? 1);
}

/**
 * Produzione dell'annata per categoria (kg): NPC produttori aggregati (scalati su N_effective)
 * + raccolto umano effettivo + raccolto umano residuo previsto. Durante l'annata si usa la
 * previsione complessiva, non il solo cumulato (§12), così a inizio annata il prezzo non
 * schizza al massimo.
 */
export async function seasonProductionForecast(q: Queryable, worldId: string, season: number, n: number, dayFraction: number): Promise<Map<string, number>> {
  const npc = await npcFactor(q, worldId, season);
  const out = new Map<string, number>();
  for (const c of officialOliveCategories) out.set(c.code, c.referenceTonsPer1000 * 1000 * (n / 1000) * npc);
  const harvested = await many<{ category_code: string; kg: string }>(
    q, `SELECT category_code, sum(harvested_kg)::text AS kg FROM global_crop_production WHERE world_id = $1 AND season_no = $2 GROUP BY 1`, [worldId, season],
  );
  for (const h of harvested) out.set(h.category_code, (out.get(h.category_code) ?? 0) + Number(h.kg));
  const states = await many<OrchardRow & CropStateRow>(
    q, `${ORCHARD_SELECT.replace('SELECT o.id,', 'SELECT cs.*, o.id,')} JOIN crop_states cs ON cs.orchard_id = o.id AND cs.season_no = $2
        WHERE o.world_id = $1 AND o.status = 'active' AND NOT co.is_npc AND cs.crop_available AND NOT cs.closed`, [worldId, season],
  );
  for (const st of states) {
    const remaining = Math.max(0, Number(st.crop_load_kg) - Number(st.harvested_kg));
    if (remaining <= 0) continue;
    if (cultivarTraits[st.cultivar_code]?.tableSuitable) {
      const avg = formationAverages(st, st);
      const wb = waterBalanceFor(st, st, await rainfallMultiplier(q, worldId, season, st.region_id), dayFraction);
      const w = Number(st.mean_fruit_weight_g) * fruitWeightModifier({ water: waterTerm(wb.ratio, Number(cultivarTraits[st.cultivar_code]?.droughtTolerance ?? 0)), nutrition: avg.nutrition, loadRatio: 0.75, maturity: Number(st.maturity) / 100 });
      for (const [code, share] of Object.entries(calibreMassShares(w, Number(cultivarTraits[st.cultivar_code]?.fruitWeightSigma ?? 0.35)))) out.set(code, (out.get(code) ?? 0) + remaining * share);
    } else {
      out.set('oil', (out.get('oil') ?? 0) + remaining);
    }
  }
  return out;
}

/** MARKET_PRICE_UPDATE (3 h): nuova quotazione per categoria, uguale per tutto il server. */
export async function updateOfficialPrices(tx: Tx, worldId: string, at: Date): Promise<number> {
  const ctx = await loadWorldCtx(tx, worldId);
  const pos = seasonAt(ctx.epoch, at);
  const season = pos.seasonNo;
  if (season < 1) return 0;
  const { nEffective: n } = await ensureSeasonMarket(tx, ctx, season);
  const production = await seasonProductionForecast(tx, worldId, season, n, pos.dayFraction);
  let count = 0;
  for (const c of officialOliveCategories) {
    const refKg = String(c.referenceTonsPer1000 * 1000);
    const serverKg = production.get(c.code) ?? 0;
    const normalized = normalizedQuantity(serverKg.toFixed(6), n);
    const target = officialPrice({ basePrice: c.basePrice, referenceKg: refKg, normalizedKg: normalized.toFixed(6) });
    const prev = await maybeOne<{ price: string }>(tx,
      'SELECT price FROM official_olive_prices WHERE world_id = $1 AND category_code = $2 AND quote_time < $3 ORDER BY quote_time DESC LIMIT 1',
      [worldId, c.code, at]);
    const price = smoothPrice(prev?.price ?? null, target);
    const r = await tx.query(
      `INSERT INTO official_olive_prices(world_id, season_no, category_code, quote_time, valid_until, base_price, reference_kg, server_kg,
         normalized_kg, n_effective, target_price, price, balance_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (world_id, category_code, quote_time) DO NOTHING`,
      [worldId, season, c.code, at, new Date(at.getTime() + officialMarket.updateHours * HOUR), c.basePrice, refKg, serverKg.toFixed(6),
       normalized.toFixed(6), n, target.toFixed(2), price.toFixed(2), ctx.balanceVersion],
    );
    count += r.rowCount ?? 0;
  }
  if (count > 0) {
    await writeOutbox(tx, { worldId, type: 'OFFICIAL_PRICES_UPDATED', aggregateType: 'market', aggregateId: `${worldId}:official`,
      payload: { season, quoteTime: at.toISOString() }, actor: 'system:market' });
  }
  return count;
}

export interface OfficialQuoteDto {
  quoteId: string;
  categoryCode: string;
  categoryName: string;
  price: string;
  basePrice: string;
  previousPrice: string | null;
  quoteTime: string;
  validUntil: string;
  seasonNo: number;
  nEffective: number;
  productionTonsPer1000: string;
  referenceTonsPer1000: number;
  pool: { buyBudgetKg: string; boughtKg: string; sellStockKg: string; soldKg: string; availableFrom: string } | null;
}

export async function latestOfficialQuotes(q: Queryable, worldId: string): Promise<OfficialQuoteDto[]> {
  const rows = await many<{
    id: string; category_code: string; price: string; base_price: string; quote_time: Date; valid_until: Date; season_no: number;
    n_effective: number; normalized_kg: string; prev: string | null;
  }>(
    q,
    `SELECT DISTINCT ON (p.category_code) p.*, (SELECT x.price FROM official_olive_prices x WHERE x.world_id = p.world_id
         AND x.category_code = p.category_code AND x.quote_time < p.quote_time ORDER BY x.quote_time DESC LIMIT 1) AS prev
       FROM official_olive_prices p WHERE p.world_id = $1 ORDER BY p.category_code, p.quote_time DESC`,
    [worldId],
  );
  const out: OfficialQuoteDto[] = [];
  for (const c of officialOliveCategories) {
    const r = rows.find((x) => x.category_code === c.code);
    if (!r) continue;
    const pool = await maybeOne<{ buy_budget_kg: string; bought_kg: string; sell_stock_kg: string; sold_kg: string; available_from: Date }>(
      q, 'SELECT * FROM official_market_pools WHERE world_id = $1 AND season_no = $2 AND category_code = $3', [worldId, r.season_no, c.code],
    );
    out.push({
      quoteId: r.id, categoryCode: c.code, categoryName: c.name, price: D(r.price).toFixed(2), basePrice: D(r.base_price).toFixed(2),
      previousPrice: r.prev ? D(r.prev).toFixed(2) : null, quoteTime: new Date(r.quote_time).toISOString(),
      validUntil: new Date(r.valid_until).toISOString(), seasonNo: r.season_no, nEffective: r.n_effective,
      productionTonsPer1000: D(r.normalized_kg).div(1000).toFixed(1), referenceTonsPer1000: c.referenceTonsPer1000,
      pool: pool ? { buyBudgetKg: D(pool.buy_budget_kg).toFixed(0), boughtKg: D(pool.bought_kg).toFixed(0), sellStockKg: D(pool.sell_stock_kg).toFixed(0),
        soldKg: D(pool.sold_kg).toFixed(0), availableFrom: new Date(pool.available_from).toISOString() } : null,
    });
  }
  return out;
}

async function lockCurrentQuote(tx: Tx, worldId: string, categoryCode: string, quoteId: string, at: Date) {
  const cat = officialOliveCategories.find((c) => c.code === categoryCode);
  if (!cat) throw new DomainError('VALIDATION_ERROR', 'Categoria sconosciuta');
  const latest = await maybeOne<{ id: string; price: string; season_no: number; valid_until: Date }>(
    tx, `SELECT id, price, season_no, valid_until FROM official_olive_prices WHERE world_id = $1 AND category_code = $2 AND quote_time <= $3
         ORDER BY quote_time DESC LIMIT 1`, [worldId, categoryCode, at],
  );
  if (!latest) throw new DomainError('QUOTE_EXPIRED', 'Nessuna quotazione disponibile per questa categoria');
  if (latest.id !== quoteId || new Date(latest.valid_until).getTime() <= at.getTime()) {
    throw new DomainError('QUOTE_EXPIRED', 'La quotazione è cambiata: conferma il nuovo prezzo', { quoteId: latest.id, price: D(latest.price).toFixed(2) });
  }
  return { cat, quote: latest };
}

async function lockPool(tx: Tx, worldId: string, season: number, category: string) {
  const pool = await maybeOne<{ buy_budget_kg: string; bought_kg: string; sell_stock_kg: string; sold_kg: string; available_from: Date }>(
    tx, 'SELECT * FROM official_market_pools WHERE world_id = $1 AND season_no = $2 AND category_code = $3 FOR UPDATE', [worldId, season, category],
  );
  if (!pool) throw new DomainError('NO_CAPACITY', 'Mercato ufficiale non ancora aperto per questa annata');
  return pool;
}

/**
 * Vendita al sistema al prezzo ufficiale (§12): inventario, contabilità e pool aggiornati in
 * un'unica transazione. La qualità determina l'ammissibilità (mensa ≥ soglia; altrimenti solo
 * "da olio"), non maggiorazioni di prezzo. Il costo logistico è esplicito e separato.
 */
export async function sellToOfficialMarket(
  tx: Tx, i: { worldId: string; companyId: string; lotId: string; quantityKg: number; categoryCode: string; quoteId: string; at: Date },
) {
  const lot = await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE id = $1 AND company_id = $2 AND status = 'available' FOR UPDATE`, [i.lotId, i.companyId]);
  if (!lot) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
  if (lot.product_code !== 'olive_fresh') throw new DomainError('VALIDATION_ERROR', 'Il mercato ufficiale tratta solo olive fresche');
  if (lot.attributes.consignment) throw new DomainError('CONTRACT_INELIGIBLE', 'Olive in conferimento: non sono ancora tue, crivellale o restituiscile al produttore');
  const { quote } = await lockCurrentQuote(tx, i.worldId, i.categoryCode, i.quoteId, i.at);
  // Destinazione molitura: conta la qualità oleogenica del lotto, se registrata alla raccolta.
  // Scarto oleogenico − mensa fissato alla raccolta, applicato alla qualità corrente (robusto a fusioni e crivellatura).
  const q0 = currentQuality(lot, i.at);
  const quality = i.categoryCode === 'oil' && lot.attributes.oilQuality !== undefined && lot.attributes.tableQuality !== undefined
    && lot.category_code !== 'oil' ? Math.max(1, Math.min(100, q0 + Number(lot.attributes.oilQuality) - Number(lot.attributes.tableQuality))) : q0;
  if (i.categoryCode === 'oil') {
    if (quality < harvestQuality.oilMinQuality) throw new DomainError('CONTRACT_INELIGIBLE', `Qualità ${quality.toFixed(0)} sotto il minimo per olive da olio (${harvestQuality.oilMinQuality}): non commercializzabili`);
  } else {
    if (lot.category_code !== i.categoryCode) throw new DomainError('CONTRACT_INELIGIBLE', 'Il lotto appartiene a un’altra categoria di calibro');
    if (quality < harvestQuality.tableMinQuality) throw new DomainError('CONTRACT_INELIGIBLE', `Qualità ${quality.toFixed(0)} sotto il minimo per la mensa (${harvestQuality.tableMinQuality}): vendibile solo come olive da olio`);
  }
  // v2.9 §8.1: prezzo del fresco = quotazione del calibro × fattore della classe di qualità.
  const qFactor = qualityClassOf(quality).freshFactor;
  if (!qFactor) throw new DomainError('CONTRACT_INELIGIBLE', 'Qualità non commercializzabile');
  const kg = roundQty(i.quantityKg);
  const pool = await lockPool(tx, i.worldId, quote.season_no, i.categoryCode);
  const room = Number(pool.buy_budget_kg) - Number(pool.bought_kg);
  if (kg > room + 1e-6) throw new DomainError('NO_CAPACITY', 'Il sistema ha esaurito la capacità di assorbimento per questa categoria', { availableKg: roundQty(Math.max(0, room)) });
  const eventId = `official-sell:${lot.id}:${i.at.getTime()}`;
  const taken = await takeFromLot(tx, lot, kg, i.at, 'sale', eventId);
  // v3.1 §2.2: un fusto svuotato dalla vendita esce con la merce.
  await releaseContainerWithGoods(tx, { lotId: lot.id, companyId: i.companyId, at: i.at, eventId });
  const unitPrice = D(quote.price).times(qFactor);
  const gross = roundCent(unitPrice.times(kg));
  const fee = roundCent(D(officialMarket.transportPerKg).times(kg));
  const lines = [
    { accountCode: '1000', debit: toMoneyString(gross) },
    { accountCode: '4000', credit: toMoneyString(gross) },
  ];
  if (D(taken.value).gt(0)) lines.push({ accountCode: '5000', debit: taken.value }, { accountCode: '1200', credit: taken.value });
  if (fee.gt(0)) lines.push({ accountCode: '5400', debit: toMoneyString(fee) }, { accountCode: '1000', credit: toMoneyString(fee) });
  await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'sale', effectiveAt: i.at,
    description: `Vendita ${kg} kg olive (${i.categoryCode}) al mercato ufficiale a € ${unitPrice.toFixed(4)}/kg (quotazione € ${D(quote.price).toFixed(2)} × qualità ${qFactor})`, lines: lines as never });
  await recordRevenue(tx, { companyId: i.companyId, worldId: i.worldId, amount: gross, at: i.at, eventId });
  await tx.query('UPDATE official_market_pools SET bought_kg = bought_kg + $4 WHERE world_id = $1 AND season_no = $2 AND category_code = $3',
    [i.worldId, quote.season_no, i.categoryCode, kg]);
  await tx.query(
    `INSERT INTO official_market_trades(world_id, company_id, season_no, category_code, side, quantity_kg, price, quote_id, lot_id, gross, transport_fee, created_at)
     VALUES ($1,$2,$3,$4,'sell',$5,$6,$7,$8,$9,$10,$11)`,
    [i.worldId, i.companyId, quote.season_no, i.categoryCode, kg, unitPrice.toFixed(4), quote.id, lot.id, toMoneyString(gross), toMoneyString(fee), i.at],
  );
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'OFFICIAL_SALE', aggregateType: 'lot', aggregateId: lot.id,
    payload: { kg, price: D(quote.price).toFixed(2), gross: toMoneyString(gross), fee: toMoneyString(fee) }, actor: `company:${i.companyId}` });
  return { kg, price: unitPrice.toFixed(4), quotation: D(quote.price).toFixed(2), qualityFactor: qFactor, gross: toMoneyString(gross), transportFee: toMoneyString(fee), cogs: taken.value,
    net: toMoneyString(gross.minus(fee)) };
}

/** Acquisto dal sistema (stock finito degli NPC produttori) con consegna nei cassoni di un appezzamento. */
export async function buyFromOfficialMarket(
  tx: Tx, i: { worldId: string; companyId: string; plotId: string; quantityKg: number; categoryCode: string; quoteId: string; at: Date },
) {
  const plot = await maybeOne<{ id: string; region_id: string }>(tx, 'SELECT id, region_id FROM land_plots WHERE id = $1 AND company_id = $2', [i.plotId, i.companyId]);
  if (!plot) throw new DomainError('NOT_FOUND', 'Appezzamento di consegna inesistente');
  const { quote } = await lockCurrentQuote(tx, i.worldId, i.categoryCode, i.quoteId, i.at);
  const kg = roundQty(i.quantityKg);
  if (!(kg > 0)) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
  const pool = await lockPool(tx, i.worldId, quote.season_no, i.categoryCode);
  if (new Date(pool.available_from).getTime() > i.at.getTime()) {
    throw new DomainError('NO_STOCK', 'Stock di sistema disponibile solo dall’inizio della raccolta', { availableFrom: new Date(pool.available_from).toISOString() });
  }
  const stock = Number(pool.sell_stock_kg) - Number(pool.sold_kg);
  if (kg > stock + 1e-6) throw new DomainError('NO_STOCK', 'Stock di sistema insufficiente', { availableKg: roundQty(Math.max(0, stock)) });
  const buffer = await bufferForPlot(tx, plot.id);
  await tx.query('SELECT id FROM storage_locations WHERE id = $1 FOR UPDATE', [buffer.id]);
  const free = Number(buffer.capacity) - (await locationUsageKg(tx, buffer.id));
  if (kg > free + 1e-6) throw new DomainError('NO_CAPACITY', 'Spazio insufficiente nei cassoni dell’appezzamento', { freeKg: roundQty(Math.max(0, free)) });
  const gross = roundCent(D(quote.price).times(kg));
  const fee = roundCent(D(officialMarket.transportPerKg).times(kg));
  const total = gross.plus(fee);
  await assertFunds(tx, i.companyId, total);
  const lot = await one<{ id: string }>(
    tx,
    `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
       last_quality_at, decay_per_hour, attributes, origin_region_id, harvest_season, produced_at)
     VALUES ($1,$2,$3,'olive_fresh',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$8) RETURNING id`,
    [i.worldId, i.companyId, buffer.id, i.categoryCode, kg, toMoneyString(total), officialMarket.marketLotQuality, i.at, decayPerHour.freshOrdinary,
     JSON.stringify({ origin: 'mercato_ufficiale', quoteId: quote.id }), plot.region_id, quote.season_no],
  );
  const eventId = `official-buy:${lot.id}`;
  await tx.query(
    `INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
     VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`,
    [i.worldId, i.companyId, eventId, lot.id, kg, toMoneyString(total), officialMarket.marketLotQuality, i.at],
  );
  await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'purchase', effectiveAt: i.at,
    description: `Acquisto ${kg} kg olive (${i.categoryCode}) dal mercato ufficiale`,
    lines: [{ accountCode: '1200', debit: toMoneyString(total) }, { accountCode: '1000', credit: toMoneyString(total) }] });
  await tx.query('UPDATE official_market_pools SET sold_kg = sold_kg + $4 WHERE world_id = $1 AND season_no = $2 AND category_code = $3',
    [i.worldId, quote.season_no, i.categoryCode, kg]);
  await tx.query(
    `INSERT INTO official_market_trades(world_id, company_id, season_no, category_code, side, quantity_kg, price, quote_id, lot_id, gross, transport_fee, created_at)
     VALUES ($1,$2,$3,$4,'buy',$5,$6,$7,$8,$9,$10,$11)`,
    [i.worldId, i.companyId, quote.season_no, i.categoryCode, kg, quote.price, quote.id, lot.id, toMoneyString(gross), toMoneyString(fee), i.at],
  );
  return { lotId: lot.id, kg, price: D(quote.price).toFixed(2), gross: toMoneyString(gross), transportFee: toMoneyString(fee), total: toMoneyString(total) };
}
