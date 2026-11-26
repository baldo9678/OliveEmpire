import { TABLE_ELIGIBLE_CALIBRES, cultivarTraits, decayPerHour, farmOperations, freshCategoryOf, freshMarket, harvestQuality, officialMarket } from '@olive/balance';
import { DomainError } from '@olive/shared';
import {
  D, calibreMassShares, fruitWeightModifier, nEffective, waterTerm, normalizedQuantity, officialPrice, roundCent, roundQty, seasonAt,
  smoothPrice, toMoneyString,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { formationAverages, ORCHARD_SELECT, ensureSeasonClimate, rainfallMultiplier, waterBalanceFor, type CropStateRow, type OrchardRow } from './agriculture';
import { assertFunds, loadWorldCtx, type WorldCtx } from './context';
import { bufferForPlot, currentQuality, locationUsageKg, oilQualityOf, takeFromLot, type LotRow } from './inventory';
import { releaseContainerWithGoods } from './containers';
import { recordRevenue } from './finance';
import { postEntry } from './ledger';
import { writeOutbox } from './outbox';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** v3.5.1 §6.5 — due sole categorie del fresco: mensa e olio. */
const FRESH = freshMarket.categories;

/** Quota della massa idonea alla mensa di un lotto non crivellato (calibri Super Mammouth…Large). */
export const tableEligibleShare = (shares: Record<string, number>) =>
  Object.entries(shares).reduce((s, [code, v]) => s + (TABLE_ELIGIBLE_CALIBRES.includes(code) ? v : 0), 0);

/** Distribuzione latente deterministica dei calibri delle olive da mensa fornite dal sistema. */
export const systemLotShares = () => calibreMassShares(Number(freshMarket.systemLot.medianFruitWeightG), Number(freshMarket.systemLot.fruitWeightSigma));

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
  let n: number;
  if (existing) n = existing.n_effective;
  else {
    await ensureSeasonClimate(tx, ctx, season);
    const active = await activeHumanCompanies(tx, ctx.id);
    const history = await many<{ active_human_companies: number }>(
      tx, `SELECT active_human_companies FROM season_activity WHERE world_id = $1 AND season_no < $2 ORDER BY season_no DESC LIMIT $3`,
      [ctx.id, season, officialMarket.activeAverageSeasons - 1],
    );
    n = nEffective([active, ...history.map((h) => h.active_human_companies)]);
    await tx.query(
      `INSERT INTO season_activity(world_id, season_no, active_human_companies, n_effective) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [ctx.id, season, active, n],
    );
  }
  // Pool delle due categorie: idempotente anche per i mondi aggiornati a metà annata (v3.5.1 §12).
  const npc = await npcFactor(tx, ctx.id, season);
  const start = ctx.epoch.getTime() + (season - 1) * 7 * DAY;
  for (const c of FRESH) {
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
  for (const c of FRESH) out.set(c.code, c.referenceTonsPer1000 * 1000 * (n / 1000) * npc);
  const add = (code: string, kg: number) => { const k = freshCategoryOf(code); out.set(k, (out.get(k) ?? 0) + kg); };
  const harvested = await many<{ category_code: string; kg: string }>(
    q, `SELECT category_code, sum(harvested_kg)::text AS kg FROM global_crop_production WHERE world_id = $1 AND season_no = $2 GROUP BY 1`, [worldId, season],
  );
  // Biomassa primaria contata una volta: i calibri raccolti confluiscono nella loro categoria (§6.5).
  for (const h of harvested) add(h.category_code, Number(h.kg));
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
      for (const [code, share] of Object.entries(calibreMassShares(w, Number(cultivarTraits[st.cultivar_code]?.fruitWeightSigma ?? 0.35)))) add(code, remaining * share);
    } else {
      add('oil', remaining);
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
  for (const c of FRESH) {
    const refKg = String(c.referenceTonsPer1000 * 1000);
    const serverKg = production.get(c.code) ?? 0;
    const normalized = normalizedQuantity(serverKg.toFixed(6), n);
    const target = officialPrice({ basePrice: c.basePrice, referenceKg: refKg, normalizedKg: normalized.toFixed(6) });
    const prev = await maybeOne<{ price: string; base_price: string }>(tx,
      'SELECT price, base_price FROM official_olive_prices WHERE world_id = $1 AND category_code = $2 AND quote_time < $3 ORDER BY quote_time DESC LIMIT 1',
      [worldId, c.code, at]);
    // Cambio di listino (es. olio 0,90 → 1,30 in v3.5.1): nessuno smussamento dal vecchio prezzo base.
    const price = smoothPrice(prev && D(prev.base_price).eq(c.basePrice) ? prev.price : null, target);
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
  for (const c of FRESH) {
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
  const cat = FRESH.find((c) => c.code === categoryCode);
  if (!cat) throw new DomainError('VALIDATION_ERROR', 'Categoria sconosciuta: il fresco si quota come «table» (mensa) o «oil» (olio)');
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

/** Quotazione corrente valida di una categoria (per la quota olio di un lotto misto venduto o comprato da mensa). */
async function currentQuote(tx: Tx, worldId: string, categoryCode: string, at: Date) {
  const q = await maybeOne<{ id: string; price: string; season_no: number; valid_until: Date }>(
    tx, `SELECT id, price, season_no, valid_until FROM official_olive_prices WHERE world_id = $1 AND category_code = $2 AND quote_time <= $3
         ORDER BY quote_time DESC LIMIT 1`, [worldId, categoryCode, at],
  );
  if (!q) throw new DomainError('QUOTE_EXPIRED', 'Nessuna quotazione disponibile per le olive da olio');
  return q;
}

async function lockPool(tx: Tx, worldId: string, season: number, category: string) {
  const pool = await maybeOne<{ buy_budget_kg: string; bought_kg: string; sell_stock_kg: string; sold_kg: string; available_from: Date }>(
    tx, 'SELECT * FROM official_market_pools WHERE world_id = $1 AND season_no = $2 AND category_code = $3 FOR UPDATE', [worldId, season, category],
  );
  if (!pool) throw new DomainError('NO_CAPACITY', 'Mercato ufficiale non ancora aperto per questa annata');
  return pool;
}

/**
 * Vendita al sistema al prezzo ufficiale (v3.5.1 §5.1/§6.5): due sole categorie, mensa e olio, prezzo
 * per kg effettivo indipendente da calibro e qualità; la qualità decide l'idoneità (Q mensa per la
 * mensa, Q olio per l'olio). Un lotto da mensa non crivellato venduto «mensa» viene classificato dal
 * compratore: la quota idonea è pagata al prezzo mensa, il sottocrivello al prezzo olio corrente.
 * Superior e Small crivellati sono solo olio. Inventario, contabilità e pool in un'unica transazione;
 * il costo logistico è esplicito e separato.
 */
export async function sellToOfficialMarket(
  tx: Tx, i: { worldId: string; companyId: string; lotId: string; quantityKg: number; categoryCode: string; quoteId: string; at: Date },
) {
  const lot = await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE id = $1 AND company_id = $2 AND status = 'available' FOR UPDATE`, [i.lotId, i.companyId]);
  if (!lot) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
  if (lot.product_code !== 'olive_fresh') throw new DomainError('VALIDATION_ERROR', 'Il mercato ufficiale tratta solo olive fresche');
  if (lot.attributes.consignment) throw new DomainError('CONTRACT_INELIGIBLE', 'Olive in conferimento: non sono ancora tue, crivellale o restituiscile al produttore');
  const { quote } = await lockCurrentQuote(tx, i.worldId, i.categoryCode, i.quoteId, i.at);
  const kg = roundQty(i.quantityKg);
  if (!(kg > 0)) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
  const qOil = oilQualityOf(lot, i.at);
  let tableKg = 0;
  if (i.categoryCode === 'table') {
    if (lot.category_code === 'oil') throw new DomainError('CONTRACT_INELIGIBLE', 'Olive raccolte da olio: vendibili solo come olive da olio');
    if (lot.category_code !== null && !TABLE_ELIGIBLE_CALIBRES.includes(lot.category_code)) {
      throw new DomainError('CONTRACT_INELIGIBLE', 'Superior e Small non sono idonei alla mensa: vendibili come olive da olio');
    }
    const qTable = currentQuality(lot, i.at);
    if (qTable < harvestQuality.tableMinQuality) throw new DomainError('CONTRACT_INELIGIBLE', `Qualità da mensa ${qTable.toFixed(0)} sotto il minimo (${harvestQuality.tableMinQuality}): vendibili solo come olive da olio`);
    const shares = lot.attributes.calibreShares as Record<string, number> | undefined;
    tableKg = lot.category_code !== null ? kg : shares ? roundQty(kg * tableEligibleShare(shares)) : 0;
    if (lot.category_code === null && !shares) throw new DomainError('CONTRACT_INELIGIBLE', 'Lotto senza classificazione dei calibri: vendibile solo come olive da olio');
  }
  const oilKg = roundQty(kg - tableKg);
  if (oilKg > 1e-9 && qOil < harvestQuality.oilMinQuality) {
    throw new DomainError('CONTRACT_INELIGIBLE', `Qualità olearia ${qOil.toFixed(0)} sotto il minimo per olive da olio (${harvestQuality.oilMinQuality}): non commercializzabili`);
  }
  const oilQuote = i.categoryCode === 'oil' ? quote : oilKg > 1e-9 ? await currentQuote(tx, i.worldId, 'oil', i.at) : null;
  const parts = [
    ...(tableKg > 0 ? [{ code: 'table', kg: tableKg, quote }] : []),
    ...(oilKg > 1e-9 ? [{ code: 'oil', kg: oilKg, quote: oilQuote! }] : []),
  ];
  for (const p of parts) {
    const pool = await lockPool(tx, i.worldId, p.quote.season_no, p.code);
    const room = Number(pool.buy_budget_kg) - Number(pool.bought_kg);
    if (p.kg > room + 1e-6) throw new DomainError('NO_CAPACITY', `Il sistema ha esaurito la capacità di assorbimento delle olive da ${p.code === 'table' ? 'mensa' : 'olio'}`, { availableKg: roundQty(Math.max(0, room)) });
  }
  const eventId = `official-sell:${lot.id}:${i.at.getTime()}`;
  const taken = await takeFromLot(tx, lot, kg, i.at, 'sale', eventId);
  // v3.1 §2.2: un fusto svuotato dalla vendita esce con la merce.
  await releaseContainerWithGoods(tx, { lotId: lot.id, companyId: i.companyId, at: i.at, eventId });
  let gross = D(0);
  for (const p of parts) gross = gross.plus(roundCent(D(p.quote.price).times(p.kg)));
  const unitPrice = gross.div(kg);
  const fee = roundCent(D(officialMarket.transportPerKg).times(kg));
  const lines = [
    { accountCode: '1000', debit: toMoneyString(gross) },
    { accountCode: '4000', credit: toMoneyString(gross) },
  ];
  if (D(taken.value).gt(0)) lines.push({ accountCode: '5000', debit: taken.value }, { accountCode: '1200', credit: taken.value });
  if (fee.gt(0)) lines.push({ accountCode: '5400', debit: toMoneyString(fee) }, { accountCode: '1000', credit: toMoneyString(fee) });
  const detail = parts.map((p) => `${p.kg} kg ${p.code === 'table' ? 'mensa' : 'olio'} a € ${D(p.quote.price).toFixed(2)}`).join(' + ');
  await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'sale', effectiveAt: i.at,
    description: `Vendita ${kg} kg olive al mercato ufficiale (${detail})`, lines: lines as never });
  await recordRevenue(tx, { companyId: i.companyId, worldId: i.worldId, amount: gross, at: i.at, eventId });
  for (const p of parts) {
    await tx.query('UPDATE official_market_pools SET bought_kg = bought_kg + $4 WHERE world_id = $1 AND season_no = $2 AND category_code = $3',
      [i.worldId, p.quote.season_no, p.code, p.kg]);
    const partFee = parts.length === 1 ? fee : roundCent(D(officialMarket.transportPerKg).times(p.kg));
    await tx.query(
      `INSERT INTO official_market_trades(world_id, company_id, season_no, category_code, side, quantity_kg, price, quote_id, lot_id, gross, transport_fee, created_at)
       VALUES ($1,$2,$3,$4,'sell',$5,$6,$7,$8,$9,$10,$11)`,
      [i.worldId, i.companyId, p.quote.season_no, p.code, p.kg, D(p.quote.price).toFixed(4), p.quote.id, lot.id,
       toMoneyString(roundCent(D(p.quote.price).times(p.kg))), toMoneyString(partFee), i.at],
    );
  }
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'OFFICIAL_SALE', aggregateType: 'lot', aggregateId: lot.id,
    payload: { kg, tableKg, oilKg, price: unitPrice.toFixed(4), gross: toMoneyString(gross), fee: toMoneyString(fee) }, actor: `company:${i.companyId}` });
  return { kg, tableKg, oilKg, price: unitPrice.toFixed(4), quotation: D(quote.price).toFixed(2),
    oilQuotation: oilQuote ? D(oilQuote.price).toFixed(2) : null, gross: toMoneyString(gross), transportFee: toMoneyString(fee), cogs: taken.value,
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
  // v3.5.1 §5.1: le olive da mensa arrivano non crivellate con distribuzione latente dei calibri; il
  // sottocrivello (Superior/Small) si paga al prezzo olio, la parte idonea al prezzo mensa.
  const shares = i.categoryCode === 'table' ? systemLotShares() : null;
  const tableKg = shares ? roundQty(kg * tableEligibleShare(shares)) : 0;
  const oilKg = roundQty(kg - tableKg);
  const oilPrice = i.categoryCode === 'oil' ? D(quote.price) : oilKg > 1e-9 ? D((await currentQuote(tx, i.worldId, 'oil', i.at)).price) : D(0);
  const gross = i.categoryCode === 'oil' ? roundCent(D(quote.price).times(kg)) : roundCent(D(quote.price).times(tableKg)).plus(roundCent(oilPrice.times(oilKg)));
  const fee = roundCent(D(officialMarket.transportPerKg).times(kg));
  const total = gross.plus(fee);
  await assertFunds(tx, i.companyId, total);
  const q = officialMarket.marketLotQuality;
  const lot = await one<{ id: string }>(
    tx,
    `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
       last_quality_at, decay_per_hour, attributes, origin_region_id, harvest_season, produced_at)
     VALUES ($1,$2,$3,'olive_fresh',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$8) RETURNING id`,
    [i.worldId, i.companyId, buffer.id, shares ? null : 'oil', kg, toMoneyString(total), q, i.at, decayPerHour.freshOrdinary,
     JSON.stringify({ origin: 'mercato_ufficiale', quoteId: quote.id, tableQuality: q, oilQuality: q, ...(shares ? { calibreShares: shares, destination: 'table' } : { destination: 'oil' }) }),
     plot.region_id, quote.season_no],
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
    [i.worldId, i.companyId, quote.season_no, i.categoryCode, kg, gross.div(kg).toFixed(4), quote.id, lot.id, toMoneyString(gross), toMoneyString(fee), i.at],
  );
  return { lotId: lot.id, kg, tableKg, oilKg, price: gross.div(kg).toFixed(4), gross: toMoneyString(gross), transportFee: toMoneyString(fee), total: toMoneyString(total) };
}
