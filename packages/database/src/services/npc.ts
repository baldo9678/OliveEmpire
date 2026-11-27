import { decayPerHour, fundamentalPricing, npcActors, packagingCatalog, packingFormats, products, regionVolumeBase, secondaryMarket, regionOilOrigin, OIL_LIST_ORIGIN } from '@olive/balance';
import {
  D, fundamentalPrice, referencePrice, roundCent, roundQty, specKeyOf, splitSpec, toMoneyString, tradable,
  splitOilSpec,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { loadWorldCtx, seasonOf } from './context';
import type { LotRow } from './inventory';
import { currentQuality } from './inventory';
import { ensureChartOfAccounts, postEntry } from './ledger';
import { ensureSeasonMarket } from './market';
import { writeOutbox } from './outbox';
import { amendOrder, cancelOrder, placeOrder } from './secondary';

/**
 * NPC commerciali (§16): aziende con bilancio, stock e cassa reali, regole deterministiche.
 * - Fornitore (oleificio): a inizio annata produce uno stock finito al costo fondamentale e lo
 *   offre sul mercato secondario a prezzo di riferimento + ricarico, per finestre di 3 ore.
 * - Grossista: con un budget finito per annata compra semilavorati sotto il riferimento e li
 *   rivende a clienti esterni al perimetro (sorgente di moneta dichiarata, §18).
 * Nessun NPC offre o compra quantità infinite.
 */

const productOf = (code: string) => products.find((p) => p.code === code)!;
/** Categoria del lotto NPC: classe dell'olio, calibro, oppure nessuna per il patè (spec «base»). */
const splitSpecCategory = (product: string, spec: string) => (tradable(product)?.specBy === 'fixed' ? null : splitOilSpec(spec).grade);
/** Decisione del 27/11/2026: gli NPC trattano l'olio tipico della loro regione (origine nella specifica). */
const isOilProduct = (product: string) => product === 'oil_bulk' || packingFormats[product]?.family === 'oil';
const localKey = (key: string, regionCode: string) => {
  const { product, spec } = splitSpec(key);
  return isOilProduct(product) && !spec.includes('@') ? `${product}:${spec}@${regionOilOrigin[regionCode] ?? OIL_LIST_ORIGIN}` : key;
};
async function regionCodes(q: Queryable, worldId: string): Promise<Map<string, string>> {
  const rows = await many<{ id: string; code: string }>(q, `SELECT r.id, r.code FROM regions r JOIN npc_profiles n ON n.region_id = r.id WHERE n.world_id = $1`, [worldId]);
  return new Map(rows.map((r) => [r.id, r.code]));
}
/** I — qualità dei lotti NPC: olio per grado, olive trattate Standard (sotto la soglia Premium). */
const NPC_QUALITY: Record<string, number> = { evo: 80, evo_premium: 89, evo_exceptional: 95, virgin: 58 };
/** I — costo di produzione NPC rispetto al prezzo di riferimento. */
const NPC_COST_SHARE = '0.85';

interface NpcRow { company_id: string; role: 'supplier' | 'wholesaler'; region_id: string; depot_id: string; world_id: string }

/** Crea gli NPC per ogni regione abilitata (idempotente). */
export async function ensureNpcs(tx: Tx, worldId: string, at: Date): Promise<void> {
  const regions = await many<{ id: string; code: string; name: string }>(tx,
    `SELECT r.id, r.code, r.name FROM regions r JOIN world_regions wr ON wr.region_id = r.id WHERE wr.world_id = $1 AND wr.enabled ORDER BY r.code`, [worldId]);
  for (const r of regions) {
    for (const a of npcActors) {
      const exists = await maybeOne(tx, 'SELECT 1 FROM npc_profiles WHERE world_id = $1 AND role = $2 AND region_id = $3', [worldId, a.role, r.id]);
      if (exists) continue;
      const c = await one<{ id: string }>(tx,
        `INSERT INTO companies(world_id, owner_user_id, name, headquarters_region_id, is_npc, is_initial, strategy, created_at)
         VALUES ($1, NULL, $2, $3, true, false, $4, $5) RETURNING id`, [worldId, `${a.name} ${r.name}`, r.id, a.role, at]);
      await ensureChartOfAccounts(tx, worldId, c.id);
      await postEntry(tx, { companyId: c.id, eventId: `npc-created:${c.id}`, postingKey: 'capital', effectiveAt: at, description: 'Capitale iniziale NPC',
        lines: [{ accountCode: '1000', debit: a.capital }, { accountCode: '3000', credit: a.capital }] });
      const depot = await one<{ id: string }>(tx,
        `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, unit, decay_class, region_id)
         VALUES ($1,$2,'npc_depot',$3,1000000000,'kg','ordinary',$4) RETURNING id`, [worldId, c.id, `Deposito ${a.name} ${r.name}`, r.id]);
      await tx.query(`INSERT INTO npc_profiles(company_id, world_id, role, region_id, depot_id) VALUES ($1,$2,$3,$4,$5)`, [c.id, worldId, a.role, r.id, depot.id]);
    }
  }
}

/**
 * I §2/§16 — quota regionale dei volumi: i volumi NPC e i budget di domanda del catalogo sono
 * tarati sul perimetro Alpha (2 regioni). Con più regioni abilitate si ripartiscono, così i totali
 * del mondo per N_effective restano quelli tarati (nessuna domanda o offerta aggiuntiva).
 */
export async function regionShare(q: Queryable, worldId: string): Promise<number> {
  const r = await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM world_regions WHERE world_id = $1 AND enabled', [worldId]);
  return r.n > 0 ? Math.min(1, regionVolumeBase / r.n) : 1;
}

async function npcs(q: Queryable, worldId: string): Promise<NpcRow[]> {
  return many<NpcRow>(q, 'SELECT company_id, role, region_id, depot_id, world_id FROM npc_profiles WHERE world_id = $1 ORDER BY role, region_id', [worldId]);
}

/**
 * Programma d'annata degli NPC (idempotente, chiamato all'apertura dell'annata): volumi scalati
 * su N_effective; i fornitori producono subito il loro stock pagandolo al costo fondamentale.
 */
export async function npcSeasonPlan(tx: Tx, worldId: string, season: number, at: Date): Promise<void> {
  await ensureNpcs(tx, worldId, at);
  const ctx = await loadWorldCtx(tx, worldId);
  const { nEffective } = await ensureSeasonMarket(tx, ctx, season);
  const scale = (nEffective / 100) * (await regionShare(tx, worldId));
  const codes = await regionCodes(tx, worldId);
  for (const n of await npcs(tx, worldId)) {
    const actor = npcActors.find((a) => a.role === n.role)!;
    if (n.role === 'supplier' && !(await maybeOne(tx, 'SELECT 1 FROM npc_season_volumes WHERE company_id = $1 AND season_no = $2 LIMIT 1', [n.company_id, season]))) {
      await supplierCarryOver(tx, n, season, at);
    }
    const rc = codes.get(n.region_id) ?? '';
    for (const [rawKey, base] of Object.entries(actor.volumes)) {
      const key = localKey(rawKey, rc);
      const planned = Math.round(base * scale);
      const ins = await maybeOne(tx, `INSERT INTO npc_season_volumes(company_id, season_no, spec_key, planned) VALUES ($1,$2,$3,$4)
                                      ON CONFLICT DO NOTHING RETURNING 1`, [n.company_id, season, key, planned]);
      if (!ins || n.role !== 'supplier' || planned <= 0) continue;
      // Produzione del fornitore: stock finito, pagato al costo (fondamentale ÷ ricarico).
      const { product, spec } = splitSpec(key);
      const p = productOf(product);
      const unitCost = fundamentalPrice(key).times(NPC_COST_SHARE);
      const value = roundCent(unitCost.times(planned));
      const fmt = packingFormats[product];
      const isOil = product === 'oil_bulk' || fmt?.family === 'oil';
      const grade = splitOilSpec(spec).grade;
      const quality = isOil ? NPC_QUALITY[grade] ?? 70 : 78;
      const pack = fmt ? packagingCatalog.find((x) => x.code === (fmt.packaging.find((c) => c.endsWith('_standard')) ?? fmt.packaging[0])) : null;
      // Confezioni NPC: packaging standard del formato (design 45).
      const packaged = pack ? { format: fmt!.format, packaging: pack.tier, packagingCode: pack.code, design: pack.design } : {};
      const attributes = isOil
        ? { oilClass: grade === 'virgin' ? 'virgin' : 'evo', acidityPct: grade === 'virgin' ? '1.20' : '0.45', supplier: 'NPC', conforming: true,
            oilOrigin: splitOilSpec(spec).origin ?? OIL_LIST_ORIGIN, ...packaged }
        : { supplier: 'NPC', conforming: true, process: product, ...packaged };
      const lot = await one<{ id: string }>(tx,
        `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
           decay_per_hour, attributes, origin_region_id, harvest_season, produced_at, output_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$10,$15) RETURNING id`,
        [worldId, n.company_id, n.depot_id, product, splitSpecCategory(product, spec), p.unit, planned, value.toFixed(4), quality, at,
         p.decay ? decayPerHour[p.decay as keyof typeof decayPerHour] : '0', JSON.stringify(attributes), n.region_id, season, `npc:${n.company_id}:${season}:${key}`]);
      const eventId = `npc-production:${n.company_id}:${season}:${key}`;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                      VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [worldId, n.company_id, eventId, lot.id, planned, value.toFixed(4), quality, at]);
      await postEntry(tx, { companyId: n.company_id, eventId, postingKey: 'production', effectiveAt: at, description: `Produzione NPC ${p.name} (${spec}), annata ${season}`,
        lines: [{ accountCode: p.account, debit: value.toFixed(2) }, { accountCode: '1000', credit: value.toFixed(2) }] });
    }
  }
}

/** Specifiche quotate dagli NPC: tutte quelle presenti nei loro programmi. */
const npcSpecs = (rows: NpcRow[], codes: Map<string, string>) => [...new Set(rows.flatMap((n) =>
  Object.keys(npcActors.find((a) => a.role === n.role)!.volumes).map((k) => localKey(k, codes.get(n.region_id) ?? ''))))].sort();

/**
 * NPC_DECISION (ogni 3 h): aggiorna i prezzi di riferimento con domanda e offerta del book,
 * poi i fornitori ripubblicano le offerte e i grossisti rivendono lo stock ai clienti esterni
 * e ripubblicano le richieste con il budget residuo.
 */
export async function npcDecision(tx: Tx, worldId: string, at: Date): Promise<void> {
  const ctx = await loadWorldCtx(tx, worldId);
  const season = Math.max(1, seasonOf(ctx, at).seasonNo);
  const exists = await maybeOne(tx, 'SELECT 1 FROM npc_profiles WHERE world_id = $1 LIMIT 1', [worldId]);
  if (!exists) await npcSeasonPlan(tx, worldId, season, at);
  const refs = new Map<string, string>();
  const { nEffective } = await ensureSeasonMarket(tx, ctx, season);
  const scale = (nEffective / 100) * (await regionShare(tx, worldId));
  const npcRows = await npcs(tx, worldId);
  const codes = await regionCodes(tx, worldId);
  // Una lettura per tutte le specifiche (ultimo riferimento e book dei giocatori), non due per specifica.
  const specs = npcSpecs(npcRows, codes);
  const prevRows = await many<{ spec_key: string; price: string }>(tx,
    `SELECT DISTINCT ON (spec_key) spec_key, price FROM npc_reference_prices WHERE world_id = $1 AND spec_key = ANY($2::text[])
      ORDER BY spec_key, quote_time DESC`, [worldId, specs]);
  const prevBy = new Map(prevRows.map((r) => [r.spec_key, r.price]));
  // Domanda e offerta dei giocatori (gli ordini NPC non spingono il proprio prezzo di riferimento).
  const bookRows = await many<{ spec_key: string; d: string; s: string }>(tx,
    `SELECT o.spec_key, coalesce(sum(o.remaining_quantity) FILTER (WHERE o.side = 'buy'),0)::text AS d,
            coalesce(sum(o.remaining_quantity) FILTER (WHERE o.side = 'sell'),0)::text AS s
       FROM market_orders o JOIN companies c ON c.id = o.company_id
      WHERE o.world_id = $1 AND o.spec_key = ANY($2::text[]) AND o.status IN ('open','partially_filled') AND o.expires_at > $3 AND NOT c.is_npc
      GROUP BY o.spec_key`, [worldId, specs, at]);
  const bookBy = new Map(bookRows.map((r) => [r.spec_key, r]));
  for (const key of specs) {
    const prev = prevBy.has(key) ? { price: prevBy.get(key)! } : null;
    const book = bookBy.get(key) ?? { d: '0', s: '0' };
    const fund = fundamentalPrice(key);
    // Scala di ε: volume NPC di una finestra per questa specifica (I).
    const window = npcRows.reduce((s, n) => {
      const a = npcActors.find((x) => x.role === n.role)!;
      const rc = codes.get(n.region_id) ?? '';
      const vol = Object.entries(a.volumes as Record<string, number>).reduce((t, [k, v]) => t + (localKey(k, rc) === key ? v : 0), 0);
      return s + vol * Number(a.windowShare);
    }, 0) * scale;
    const price = referencePrice(prev?.price ?? null, fund, Number(book.d), Number(book.s), Math.max(100, window));
    await tx.query(`INSERT INTO npc_reference_prices(world_id, spec_key, quote_time, price, fundamental, demand_qty, supply_qty) VALUES ($1,$2,$3,$4,$5,$6,$7)
                    ON CONFLICT DO NOTHING`, [worldId, key, at, price.toFixed(2), fund.toFixed(2), book.d, book.s]);
    refs.set(key, price.toFixed(2));
  }
  const windowEnd = 3 * 3600 + 300; // fino al prossimo aggiornamento, con 5 minuti di sovrapposizione
  for (const n of await npcs(tx, worldId)) {
    const actor = npcActors.find((a) => a.role === n.role)!;
    // Ordini della finestra precedente: aggiornati in place (prezzo, quantità, scadenza) quando la
    // stessa offerta resta valida; ritirati gli altri (rilascio di merce e cassa).
    const open = await many<{ id: string; side: string; lot_id: string | null; spec_key: string; remaining_quantity: string }>(tx,
      `SELECT id, side, lot_id, spec_key, remaining_quantity FROM market_orders WHERE company_id = $1 AND status IN ('open','partially_filled') AND expires_at > $2 ORDER BY seq`, [n.company_id, at]);
    const existing = new Map<string, string>();
    const ownReserved = new Map<string, number>();
    for (const o of open) {
      const k = o.side === 'sell' ? `sell:${o.lot_id}` : `buy:${o.spec_key}`;
      if (existing.has(k)) { await cancelOrder(tx, { companyId: n.company_id, orderId: o.id, at }); continue; }
      existing.set(k, o.id);
      if (o.side === 'sell' && o.lot_id) ownReserved.set(o.lot_id, Number(o.remaining_quantity));
    }
    const plannedRows = await many<{ spec_key: string; planned: string }>(tx,
      'SELECT spec_key, planned FROM npc_season_volumes WHERE company_id = $1 AND season_no = $2', [n.company_id, season]);
    const plannedBy = new Map(plannedRows.map((r) => [r.spec_key, r.planned]));
    const upsert = async (k: string, place: () => Promise<unknown>, amend: { quantity: number; limitPrice: string }) => {
      const id = existing.get(k);
      existing.delete(k);
      if (id) {
        const r = await amendOrder(tx, { companyId: n.company_id, orderId: id, ...amend, expiresInHours: windowEnd / 3600, at, actor: 'system:npc' });
        if (r) return;
        await cancelOrder(tx, { companyId: n.company_id, orderId: id, at });
      }
      await place();
    };
    if (n.role === 'supplier') {
      const lots = await many<LotRow>(tx, `SELECT * FROM inventory_lots WHERE company_id = $1 AND status = 'available'
        AND (quantity > reserved_quantity OR id = ANY($2::uuid[])) ORDER BY produced_at`, [n.company_id, [...ownReserved.keys()]]);
      for (const lot of lots) {
        const key = specKeyOf(lot, currentQuality(lot, at));
        if (!key || !refs.has(key)) continue;
        const window = Math.max(1, Number(plannedBy.get(key) ?? lot.quantity) * Number(actor.windowShare));
        const free = Number(lot.quantity) - Number(lot.reserved_quantity) + (ownReserved.get(lot.id) ?? 0);
        let qty = Math.min(free, window);
        qty = lot.unit === 'unit' ? Math.floor(qty) : roundQty(qty);
        if (qty <= 0) continue;
        const ask = D(refs.get(key)!).times(D(1).plus((actor as { askMarkup?: string }).askMarkup ?? '0')).toDecimalPlaces(2);
        // La merce già impegnata nell'ordine aperto torna disponibile per l'aggiornamento.
        await upsert(`sell:${lot.id}`, () => placeOrder(tx, { worldId, companyId: n.company_id, side: 'sell', lotId: lot.id, quantity: qty, limitPrice: ask.toFixed(2),
          expiresInHours: windowEnd / 3600, at, actor: 'system:npc' }), { quantity: qty, limitPrice: ask.toFixed(2) });
      }
    } else {
      await wholesalerResell(tx, n, refs, at);
      const boughtRows = await many<{ spec_key: string; q: string }>(tx,
        `SELECT t.spec_key, coalesce(sum(t.quantity),0)::text AS q FROM market_trades t JOIN seasons s ON s.world_id = t.world_id AND s.season_no = $2
          WHERE t.buyer_company_id = $1 AND t.executed_at >= s.starts_at AND t.executed_at < s.ends_at GROUP BY t.spec_key`, [n.company_id, season]);
      const boughtBy = new Map(boughtRows.map((r) => [r.spec_key, Number(r.q)]));
      for (const [rawKey, base] of Object.entries(actor.volumes)) {
        const key = localKey(rawKey, codes.get(n.region_id) ?? '');
        const planned = Number(plannedBy.get(key) ?? base);
        let qty = Math.min(planned - (boughtBy.get(key) ?? 0), planned * Number(actor.windowShare));
        qty = productOf(splitSpec(key).product).unit === 'unit' ? Math.floor(qty) : roundQty(qty);
        if (qty <= 0 || !refs.has(key)) continue;
        const bid = D(refs.get(key)!).times(D(1).minus((actor as { bidDiscount?: string }).bidDiscount ?? '0')).toDecimalPlaces(2);
        await upsert(`buy:${key}`, () => placeOrder(tx, { worldId, companyId: n.company_id, side: 'buy', specKey: key, quantity: qty, limitPrice: bid.toFixed(2),
          destinationLocationId: n.depot_id, minQuality: 60, expiresInHours: windowEnd / 3600, at, actor: 'system:npc' }), { quantity: qty, limitPrice: bid.toFixed(2) });
      }
    }
    for (const id of existing.values()) await cancelOrder(tx, { companyId: n.company_id, orderId: id, at });
  }
  await writeOutbox(tx, { worldId, type: 'NPC_REFERENCE_PRICES', aggregateType: 'world', aggregateId: worldId,
    payload: Object.fromEntries(refs), actor: 'system:npc' });
}

/**
 * Correzione (26/11/2026): il fornitore NPC ha uno stock finito per annata (§16). L'invenduto delle annate
 * precedenti esce dal perimetro al costo (neutro sul risultato) prima della nuova
 * produzione: prima si accumulava e veniva ripubblicato lotto per lotto ogni 3 ore, con offerta crescente di
 * annata in annata e NPC_DECISION sempre più lento (avanzamento della demo apparentemente bloccato).
 */
async function supplierCarryOver(tx: Tx, n: NpcRow, season: number, at: Date) {
  const open = await many<{ id: string }>(tx, `SELECT id FROM market_orders WHERE company_id = $1 AND status IN ('open','partially_filled')`, [n.company_id]);
  for (const o of open) await cancelOrder(tx, { companyId: n.company_id, orderId: o.id, at });
  const old = await many<LotRow>(tx, `SELECT * FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND quantity > 0
    AND coalesce(harvest_season, 0) < $2 FOR UPDATE`, [n.company_id, season]);
  if (!old.length) return;
  for (const lot of old) {
    // Uscita al costo (neutra sul risultato degli NPC: nessun ricavo, nessuna imposta, nessuna moneta creata).
    const qty = Number(lot.quantity);
    const eventId = `npc-carryover:${lot.id}:${season}`;
    const value = D(lot.book_value);
    const p = productOf(lot.product_code);
    await tx.query(`UPDATE inventory_lots SET quantity = 0, reserved_quantity = 0, book_value = 0, status = 'depleted', quality_score = $2, last_quality_at = $3 WHERE id = $1`,
      [lot.id, currentQuality(lot, at).toFixed(4), at]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                    VALUES ($1,$2,$3,$4,'sale',$5,$6,$7,$8)`, [n.world_id, n.company_id, eventId, lot.id, -qty, value.negated().toFixed(4), lot.quality_score, at]);
    if (value.gt(0)) {
      await postEntry(tx, { companyId: n.company_id, eventId, postingKey: 'carryover', effectiveAt: at, description: `Invenduto dell'annata precedente ceduto al costo fuori dal perimetro: ${p.name}`,
        lines: [{ accountCode: '1000', debit: value.toFixed(2) }, { accountCode: p.account, credit: value.toFixed(2) }] });
    }
  }
}

/** Il grossista rivende lo stock acquistato ai clienti esterni al prezzo di riferimento. */
async function wholesalerResell(tx: Tx, n: NpcRow, refs: Map<string, string>, at: Date) {
  const lots = await many<LotRow>(tx, `SELECT * FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND quantity > reserved_quantity`, [n.company_id]);
  for (const lot of lots) {
    const key = specKeyOf(lot, currentQuality(lot, at));
    const price = key ? refs.get(key) : undefined;
    const p = productOf(lot.product_code);
    const qty = Number(lot.quantity) - Number(lot.reserved_quantity);
    if (!price || qty <= 0) continue;
    const eventId = `npc-resell:${lot.id}:${at.getTime()}`;
    const revenue = roundCent(D(price).times(qty));
    const value = D(lot.book_value);
    await tx.query(`UPDATE inventory_lots SET quantity = 0, book_value = 0, status = 'depleted', quality_score = $2, last_quality_at = $3 WHERE id = $1`,
      [lot.id, currentQuality(lot, at).toFixed(4), at]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                    VALUES ($1,$2,$3,$4,'sale',$5,$6,$7,$8)`, [n.world_id, n.company_id, eventId, lot.id, -qty, value.negated().toFixed(4), lot.quality_score, at]);
    await postEntry(tx, { companyId: n.company_id, eventId, postingKey: 'resale', effectiveAt: at, description: `Rivendita a clienti esterni: ${p.name}`,
      lines: [{ accountCode: '1000', debit: revenue.toFixed(2) }, { accountCode: tradable(lot.product_code)!.revenueAccount, credit: revenue.toFixed(2) }] });
    if (value.gt(0)) {
      await postEntry(tx, { companyId: n.company_id, eventId, postingKey: 'cogs', effectiveAt: at, description: `Costo del venduto: ${p.name}`,
        lines: [{ accountCode: '5000', debit: value.toFixed(2) }, { accountCode: p.account, credit: value.toFixed(2) }] });
    }
  }
}

/** Ultimi prezzi di riferimento NPC per specifica (pubblici). */
export async function latestReferencePrices(q: Queryable, worldId: string) {
  const rows = await many<{ spec_key: string; price: string; fundamental: string; quote_time: Date; demand_qty: string; supply_qty: string }>(q,
    `SELECT DISTINCT ON (spec_key) spec_key, price, fundamental, quote_time, demand_qty, supply_qty FROM npc_reference_prices
      WHERE world_id = $1 ORDER BY spec_key, quote_time DESC`, [worldId]);
  return rows.map((r) => ({ specKey: r.spec_key, price: toMoneyString(r.price), fundamental: toMoneyString(r.fundamental),
    quoteTime: new Date(r.quote_time).toISOString(), demand: Number(r.demand_qty), supply: Number(r.supply_qty) }));
}

export const tradableSpecs = () => secondaryMarket.products.flatMap((p) =>
  p.specs.flatMap((s) => [`${p.code}:${s}`, `${p.code}:${s}${secondaryMarket.bioSuffix}`]));
