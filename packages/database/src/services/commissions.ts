import { families, isTableFamily, networkLevels, npcDemand, packingFormats, penaltyTiers, products, segments, tableCommerce, type FamilyCode, type SegmentCode, OIL_ORIGINS, type OilOrigin } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, commercialClassOf, draftCommission, oilGrade, oilOriginOf, cappedOilGrade, penaltyRateFor, reliabilityAfter, roundCent, roundQty, toMoneyString, tradable } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds, loadWorldCtx, lockAvailableCash, seasonOf } from './context';
import { recordRevenue } from './finance';
import { currentQuality, type LotRow } from './inventory';
import { postEntry } from './ledger';
import { ensureSeasonMarket } from './market';
import { ensureNetworkRow, networkOf } from './marketing';
import { notify, writeOutbox } from './outbox';
import { scheduleEvent } from './scheduler';
import { commercialTransport, grossKgOf, locationRegion } from './secondary';
import { releaseContainerWithGoods } from './containers';

/**
 * Commesse NPC (§15, v2.9 §5–§6, catalogo v3.0): generate dal server da budget di domanda finiti per
 * annata, regione, famiglia e segmento (kg o litri di contenuto); prezzo dal listino del segmento con
 * fattori qualità, calibro, certificazione, mercato e sconto volume; accettazione atomica; consegne
 * parziali con verifica di conformità; costi commerciali in % dei ricavi; penale a scaglioni sul
 * valore mancante alla scadenza.
 */

const productOf = (code: string) => products.find((p) => p.code === code)!;
const massKg = (code: string, qty: number) => grossKgOf(code, qty);
/** Prodotti che possono comparire nelle commesse: sfusi delle famiglie e formati al dettaglio. */
const DEMAND_PRODUCTS = [...Object.values(families).map((f) => f.bulk), ...Object.keys(packingFormats)];
const budgetKey = (family: string, segment: string) => `${family}:${segment}`;

const CLIENTS: Record<string, string[]> = {
  negozio: ['Bottega', 'Emporio', 'Drogheria', 'Alimentari'],
  horeca: ['Trattoria', 'Ristorante', 'Hotel', 'Osteria'],
  gourmet: ['Enoteca', 'Gastronomia', 'Delicatessen'],
  grossisti: ['Grossista alimentare', 'Distributore Ho.Re.Ca.', 'Cash & carry'],
  gdo: ['Catena supermercati', 'Gruppo distributivo'],
  importatori: ['Importatore', 'Trading company'],
};

async function seasonBounds(q: Queryable, worldId: string, season: number) {
  return one<{ starts_at: Date; ends_at: Date }>(q, 'SELECT starts_at, ends_at FROM seasons WHERE world_id = $1 AND season_no = $2', [worldId, season]);
}

/**
 * Budget di domanda dell'annata (idempotente): domanda per 1.000 attivi × N_effective / 1.000,
 * divisa fra le regioni abilitate, per famiglia e segmento.
 */
export async function ensureDemandBudgets(tx: Tx, worldId: string, season: number) {
  const ctx = await loadWorldCtx(tx, worldId);
  const { nEffective } = await ensureSeasonMarket(tx, ctx, season);
  const regions = await many<{ id: string }>(tx, 'SELECT region_id AS id FROM world_regions WHERE world_id = $1 AND enabled', [worldId]);
  if (regions.length === 0) return;
  for (const r of regions) {
    for (const [family, bySeg] of Object.entries(npcDemand.per1000)) {
      for (const [segment, per1000] of Object.entries(bySeg)) {
        const budget = Math.round((per1000 ?? 0) * nEffective / 1000 / regions.length);
        await tx.query(`INSERT INTO npc_demand_budgets(world_id, season_no, region_id, product_code, budget) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
          [worldId, season, r.id, budgetKey(family, segment), budget]);
      }
    }
  }
}

/**
 * NPC_DEMAND_UPDATE (ogni ora): scadenza delle commesse non accettate (il budget torna disponibile)
 * e nuove commesse in proporzione al tempo trascorso dell'annata.
 */
export async function demandUpdate(tx: Tx, worldId: string, at: Date): Promise<number> {
  const ctx = await loadWorldCtx(tx, worldId);
  const season = seasonOf(ctx, at).seasonNo;
  if (season < 1) return 0;
  const expired = await many<{ id: string; region_id: string; family: string; segment: string; season_no: number; content_qty: string }>(tx,
    `UPDATE npc_purchase_orders SET status = 'expired', closed_at = $2 WHERE world_id = $1 AND status = 'open' AND accept_until <= $2
     RETURNING id, region_id, family, segment, season_no, content_qty`, [worldId, at]);
  for (const e of expired) {
    await tx.query(`UPDATE npc_demand_budgets SET released = GREATEST(0, released - $5) WHERE world_id = $1 AND season_no = $2 AND region_id = $3 AND product_code = $4`,
      [worldId, e.season_no, e.region_id, budgetKey(e.family, e.segment), e.content_qty ?? 0]);
  }
  // Al confine d'annata l'aggiornamento orario precede l'apertura: si riparte all'ora successiva.
  const open = await maybeOne(tx, `SELECT 1 FROM seasons WHERE world_id = $1 AND season_no = $2 AND status = 'open'`, [worldId, season]);
  if (!open) return 0;
  await ensureDemandBudgets(tx, worldId, season);
  const bounds = await seasonBounds(tx, worldId, season);
  const frac = Math.min(1, (at.getTime() - new Date(bounds.starts_at).getTime()) / (new Date(bounds.ends_at).getTime() - new Date(bounds.starts_at).getTime()));
  const macro = await one<{ demand_index: string }>(tx, 'SELECT demand_index FROM macro_states WHERE world_id = $1 AND season_no = $2', [worldId, season]);
  const hour = Math.floor((at.getTime() - ctx.epoch.getTime()) / 3600_000);
  let created = 0;
  const budgets = await many<{ region_id: string; region_name: string; product_code: string; budget: string; released: string }>(tx,
    `SELECT b.region_id, r.name AS region_name, b.product_code, b.budget, b.released FROM npc_demand_budgets b JOIN regions r ON r.id = b.region_id
      WHERE b.world_id = $1 AND b.season_no = $2 AND b.product_code LIKE '%:%' ORDER BY r.code, b.product_code FOR UPDATE OF b`, [worldId, season]);
  for (const b of budgets) {
    const [family, segment] = b.product_code.split(':') as [FamilyCode, SegmentCode];
    let released = Number(b.released);
    const budget = Number(b.budget);
    for (let k = 0; k < npcDemand.maxNewPerHour && released < budget * frac; k++) {
      const key = `${ctx.seed}:commission:${season}:${b.region_id}:${b.product_code}:${hour}:${k}`;
      const d = draftCommission(key, family, segment, budget - released, Number(macro.demand_index), networkLevels as unknown as Array<{ level: number; quantity: readonly number[] }>);
      if (!d) break;
      const names = CLIENTS[d.channel] ?? ['Cliente'];
      const client = `${names[(hour + k) % names.length]} ${b.region_name}`;
      const ins = await maybeOne(tx,
        `INSERT INTO npc_purchase_orders(world_id, region_id, season_no, rng_key, client_name, channel, segment, product_code, unit, oil_classes, categories,
           min_quality, min_design, min_awareness, min_network, quantity, unit_price, payment_hours, delivery_hours, penalty_rate, accept_until, created_at, certification,
           family, content_qty, volume_discount, min_reputation, oil_origin)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,$14,$15,$16,$17,$18,0,$19,$20,$21,$22,$23,$24,$25,$26) ON CONFLICT (rng_key) DO NOTHING RETURNING id`,
        [worldId, b.region_id, season, key, client, d.channel, d.segment, d.product, productOf(d.product).unit, d.oilClasses, d.categories,
         d.minQuality, d.minDesign, d.minNetwork, d.quantity, d.unitPrice.toFixed(4), d.paymentHours, d.deliveryHours,
         new Date(at.getTime() + d.acceptHours * 3600_000), at, d.certification, family, d.contentQty, d.discount.toFixed(6), d.minReputation, d.oilOrigin]);
      if (!ins) continue;
      released += d.contentQty;
      created++;
    }
    // Nessuna scrittura se l'ora non ha rilasciato commesse per questo budget.
    if (released !== Number(b.released)) {
      await tx.query(`UPDATE npc_demand_budgets SET released = $5 WHERE world_id = $1 AND season_no = $2 AND region_id = $3 AND product_code = $4`,
        [worldId, season, b.region_id, b.product_code, released]);
    }
  }
  if (created > 0) {
    await writeOutbox(tx, { worldId, type: 'COMMISSIONS_PUBLISHED', aggregateType: 'world', aggregateId: worldId, payload: { created }, actor: 'system:npc' });
  }
  return created;
}

/** Regioni in cui l'azienda è presente (sede, terreni, stabilimenti): la rete locale opera lì. */
async function presenceRegions(q: Queryable, companyId: string): Promise<string[]> {
  const rows = await many<{ region_id: string }>(q,
    `SELECT headquarters_region_id AS region_id FROM companies WHERE id = $1
     UNION SELECT region_id FROM land_plots WHERE company_id = $1 UNION SELECT region_id FROM facilities WHERE company_id = $1`, [companyId]);
  return rows.map((r) => r.region_id);
}
/** I — accesso geografico: regioni di presenza; con rete europea (livello 4) anche le altre regioni. */
const REGION_ACCESS_LEVEL = 4;
const commercialRate = (segment: string) => {
  const s2 = segments.find((x) => x.code === segment);
  return s2 ? Number(s2.commercial.marketing) + Number(s2.commercial.distribution) : 0;
};

interface PoRow {
  id: string; world_id: string; region_id: string; region_name?: string; client_name: string; channel: string; segment: string; product_code: string; unit: string;
  oil_classes: string[]; categories: string[]; min_quality: string; min_design: number; min_awareness: string; min_network: number; quantity: string;
  family: string | null; content_qty: string | null; volume_discount: string; min_reputation: number; oil_origin: string | null;
  unit_price: string; payment_hours: number; delivery_hours: number; penalty_rate: string; accept_until: Date; status: string; created_at: Date;
  certification: string | null; seller_company_id: string | null; accepted_at: Date | null; due_at: Date | null; delivered_qty: string; penalty_amount: string | null; closed_at: Date | null;
}

function toDto(o: PoRow) {
  const ch = npcDemand.channels.find((c) => c.code === o.channel);
  return {
    id: o.id, client: o.client_name, channel: o.channel, channelName: ch?.name ?? o.channel, segment: o.segment, regionName: o.region_name ?? null,
    productCode: o.product_code, productName: productOf(o.product_code).name, unit: o.unit, oilClasses: o.oil_classes, categories: o.categories,
    oilOrigin: o.oil_origin, oilOriginName: o.oil_origin ? OIL_ORIGINS[o.oil_origin as OilOrigin]?.name ?? o.oil_origin : null,
    minQuality: Number(o.min_quality), minDesign: o.min_design, minAwareness: Number(o.min_awareness), minNetwork: o.min_network,
    family: o.family, contentQty: Number(o.content_qty ?? o.quantity), volumeDiscount: Number(o.volume_discount), minReputation: o.min_reputation,
    // v3.5.1 §9: per olive da mensa e patè nessun segmento: si mostra la classe commerciale della riga.
    commercialClass: o.family && isTableFamily(o.family) ? commercialClassOf(o.categories[0] ?? null) : null,
    segmentName: o.family && isTableFamily(o.family)
      ? (o.categories.length ? `Classe ${tableCommerce.classes[commercialClassOf(o.categories[0]!) ?? '']?.name ?? ''}` : 'Senza calibro')
      : segments.find((x) => x.code === o.segment)?.name ?? o.segment,
    quantity: Number(o.quantity), unitPrice: D(o.unit_price).toFixed(4), gross: roundCent(D(o.unit_price).times(o.quantity)).toFixed(2),
    paymentHours: o.payment_hours, deliveryHours: o.delivery_hours, penaltyRate: Number(o.penalty_rate),
    /** v2.9 §5.3: penale per quota consegnata (quota minima, aliquota sul valore mancante). */
    penaltyTiers: penaltyTiers.map(([share, rate]) => ({ minShare: share, rate: Number(rate) })), acceptUntil: new Date(o.accept_until).toISOString(),
    status: o.status, acceptedAt: o.accepted_at ? new Date(o.accepted_at).toISOString() : null, dueAt: o.due_at ? new Date(o.due_at).toISOString() : null,
    delivered: Number(o.delivered_qty), penalty: o.penalty_amount, createdAt: new Date(o.created_at).toISOString(), certification: o.certification,
  };
}

/** Requisiti di un lotto rispetto alla commessa; null se conforme, altrimenti il motivo. */
async function lotIneligibility(q: Queryable, o: PoRow, lot: LotRow, at: Date): Promise<string | null> {
  if (lot.product_code !== o.product_code) return 'Prodotto o formato diverso da quello richiesto';
  if (lot.attributes.conforming === false) return 'Lotto non conforme';
  if (o.certification === 'bio' && lot.attributes.bio !== true) return 'Serve un lotto certificato BIO';
  if (o.certification === 'dop' && lot.attributes.dop !== true) return 'Serve un lotto certificato DOP';
  const quality = currentQuality(lot, at);
  // Premium richiede qualità strettamente > 85 (intero ≥ 86), Luxury ≥ 93 (v2.9 §7.1).
  if (Math.round(quality) < Number(o.min_quality)) return `Qualità ${quality.toFixed(1)} sotto il minimo ${Number(o.min_quality)}`;
  if (o.oil_classes.length && !o.oil_classes.includes(String(lot.attributes.oilClass ?? lot.category_code))) return 'Classe dell’olio non ammessa';
  if (o.oil_origin) {
    // Origine richiesta: stessa origine, o Nocellara per una commessa di olio italiano (vale di più, prezzo della commessa).
    const lo = oilOriginOf(lot.attributes);
    if (lo !== o.oil_origin && !(o.oil_origin === 'italiana' && lo === 'nocellara')) return `Serve olio di origine ${OIL_ORIGINS[o.oil_origin as OilOrigin]?.name ?? o.oil_origin}`;
  }
  if (o.segment === 'luxury' && cappedOilGrade(String(lot.attributes.oilClass), quality, oilOriginOf(lot.attributes)) !== 'evo_exceptional') return 'Il Luxury richiede EVO eccezionale da Nocellara';
  if (o.segment === 'premium' && o.family === 'oil' && !OIL_ORIGINS[oilOriginOf(lot.attributes)].premium) return 'Il Premium richiede olio da Nocellara';
  if (o.categories.length && !o.categories.includes(String(lot.category_code))) return 'Calibro non richiesto';
  if (o.min_design > 0 && Number(lot.attributes.design ?? 0) < o.min_design) return `Packaging sotto il design richiesto (${o.min_design}/100)`;
  if (Number(o.min_awareness) > 0) {
    const brandId = lot.attributes.brandId as string | undefined;
    const b = brandId ? await maybeOne<{ awareness: string }>(q, 'SELECT awareness FROM brands WHERE id = $1', [brandId]) : null;
    if (!b || Number(b.awareness) < Number(o.min_awareness)) return `Serve un marchio con notorietà ≥ ${Number(o.min_awareness)}`;
  }
  return null;
}

/** Opportunità visibili all'azienda, con requisiti bloccanti, stock idoneo e margine stimato. */
export async function listOpportunities(q: Queryable, companyId: string, at: Date) {
  const c = await one<{ world_id: string }>(q, 'SELECT world_id FROM companies WHERE id = $1', [companyId]);
  const net = await networkOf(q, companyId);
  const presence = await presenceRegions(q, companyId);
  const open = await many<PoRow>(q,
    `SELECT o.*, r.name AS region_name FROM npc_purchase_orders o JOIN regions r ON r.id = o.region_id
      WHERE o.world_id = $1 AND o.status = 'open' AND o.accept_until > $2 ORDER BY o.created_at DESC LIMIT 200`, [c.world_id, at]);
  const lots = await many<LotRow>(q, `SELECT * FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND quantity > reserved_quantity
                                       AND product_code = ANY($2::text[])`, [companyId, DEMAND_PRODUCTS]);
  const out = [];
  for (const o of open) {
    const locks: string[] = [];
    if (net.level < o.min_network) locks.push(`Serve la rete ${networkLevels.find((l) => l.level === o.min_network)!.name}`);
    if (!presence.includes(o.region_id) && net.level < REGION_ACCESS_LEVEL) locks.push('Fuori dalla tua area: serve presenza in regione o rete europea');
    if (Number(net.reliability) < o.min_reputation) locks.push(`Serve reputazione commerciale ≥ ${o.min_reputation} (hai ${Math.round(Number(net.reliability))})`);
    let eligibleQty = 0; let eligibleValue = 0; let fromLocation: string | null = null;
    for (const l of lots) {
      if (l.product_code !== o.product_code) continue;
      if (await lotIneligibility(q, o, l, at)) continue;
      const free = Number(l.quantity) - Number(l.reserved_quantity);
      eligibleQty += free; eligibleValue += Number(l.book_value) * free / Number(l.quantity);
      fromLocation ??= l.location_id;
    }
    const qty = Number(o.quantity);
    const avgCost = eligibleQty > 0 ? eligibleValue / eligibleQty : null;
    let estimate = null;
    if (avgCost !== null && fromLocation) {
      // Stima: costo medio dei lotti idonei, trasporto (tariffa dal primo magazzino idoneo, spedizione unica) e costi commerciali del segmento.
      const from = await locationRegion(q, fromLocation);
      const toCode = (await one<{ code: string }>(q, 'SELECT code FROM regions WHERE id = $1', [o.region_id])).code;
      // v3.5.3 §13: il trasporto è a carico del cliente anche nelle vendite NPC; resta visibile come informazione (prezzo consegnato).
      const buyerTransport = commercialTransport(o.product_code, qty, from.region_code, toCode);
      const transport = D(0);
      const commercial = Number(o.unit_price) * qty * commercialRate(o.segment);
      estimate = { unitCost: avgCost.toFixed(2), transport: transport.toFixed(2), buyerTransport: buyerTransport.cost.toFixed(2), buyerTransportMinutes: buyerTransport.minutes, commercial: commercial.toFixed(2),
        margin: ((Number(o.unit_price) - avgCost) * qty - Number(transport) - commercial).toFixed(2) };
    }
    out.push({ ...toDto(o), locked: locks, eligibleStock: roundQty(eligibleQty), estimate });
  }
  return { network: net, opportunities: out };
}

export async function companyContracts(q: Queryable, companyId: string) {
  const rows = await many<PoRow>(q, `SELECT o.*, r.name AS region_name FROM npc_purchase_orders o JOIN regions r ON r.id = o.region_id
                                      WHERE o.seller_company_id = $1 ORDER BY o.accepted_at DESC LIMIT 100`, [companyId]);
  const inv = await many<{ order_id: string; amount: string; due_at: Date; status: string; paid_at: Date | null }>(q,
    `SELECT order_id, amount, due_at, status, paid_at FROM invoices WHERE company_id = $1 ORDER BY issued_at`, [companyId]);
  return rows.map((o) => ({ ...toDto(o), invoices: inv.filter((i) => i.order_id === o.id).map((i) => ({ amount: i.amount, dueAt: new Date(i.due_at).toISOString(),
    status: i.status, paidAt: i.paid_at ? new Date(i.paid_at).toISOString() : null })) }));
}

/** Accettazione atomica: la prima che arriva vince, le altre ricevono un conflitto. */
export async function acceptCommission(tx: Tx, i: { worldId: string; companyId: string; orderId: string; at: Date }) {
  const o = await maybeOne<PoRow>(tx, 'SELECT * FROM npc_purchase_orders WHERE id = $1 AND world_id = $2 FOR UPDATE', [i.orderId, i.worldId]);
  if (!o) throw new DomainError('NOT_FOUND', 'Commessa inesistente');
  if (o.status !== 'open' || new Date(o.accept_until).getTime() <= i.at.getTime()) throw new DomainError('RESOURCE_BUSY', 'Commessa non più disponibile');
  const net = await ensureNetworkRow(tx, i.worldId, i.companyId);
  if (net.level < o.min_network) throw new DomainError('CONTRACT_INELIGIBLE', 'Rete commerciale insufficiente per questa commessa');
  const presence = await presenceRegions(tx, i.companyId);
  if (!presence.includes(o.region_id) && net.level < REGION_ACCESS_LEVEL) throw new DomainError('CONTRACT_INELIGIBLE', 'Commessa fuori dalla tua area commerciale');
  if (Number(net.reliability) < o.min_reputation) throw new DomainError('CONTRACT_INELIGIBLE', `Il segmento richiede reputazione commerciale ≥ ${o.min_reputation}`);
  const due = new Date(i.at.getTime() + o.delivery_hours * 3600_000);
  await tx.query(`UPDATE npc_purchase_orders SET status = 'accepted', seller_company_id = $2, accepted_at = $3, due_at = $4 WHERE id = $1`, [o.id, i.companyId, i.at, due]);
  await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'CONTRACT_DELIVERY', executeAt: due, payload: { orderId: o.id },
    idempotencyKey: `contract-due:${o.id}` });
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'CONTRACT_ACCEPTED', aggregateType: 'contract', aggregateId: o.id,
    payload: { quantity: o.quantity, unitPrice: o.unit_price, dueAt: due.toISOString() }, actor: `company:${i.companyId}` });
  return { orderId: o.id, dueAt: due.toISOString(), gross: roundCent(D(o.unit_price).times(o.quantity)).toFixed(2) };
}

/**
 * Consegna (anche parziale) da uno o più lotti conformi. Ricavi e credito maturano sulla quantità
 * accettata; la fattura si incassa alla scadenza di pagamento del canale (subito per il negozio).
 * v3.5.3 §13: il trasporto fino al cliente è a carico del cliente (non del venditore).
 */
export async function deliverCommission(tx: Tx, i: { worldId: string; companyId: string; orderId: string; lots: Array<{ lotId: string; quantity?: number }>; at: Date }) {
  const o = await maybeOne<PoRow>(tx, 'SELECT * FROM npc_purchase_orders WHERE id = $1 AND seller_company_id = $2 FOR UPDATE', [i.orderId, i.companyId]);
  if (!o) throw new DomainError('NOT_FOUND', 'Contratto inesistente');
  if (!['accepted', 'partially_delivered'].includes(o.status)) throw new DomainError('RESOURCE_BUSY', 'Contratto chiuso');
  if (new Date(o.due_at!).getTime() <= i.at.getTime()) throw new DomainError('RESOURCE_BUSY', 'Termine di consegna scaduto');
  let left = roundQty(Number(o.quantity) - Number(o.delivered_qty));
  const unit = productOf(o.product_code).unit;
  const results: Array<{ lotId: string; quantity: number; revenue: string }> = [];
  let totalRevenue = D(0);
  for (const sel of i.lots) {
    if (left <= 1e-9) break;
    const lot = await maybeOne<LotRow>(tx, `SELECT * FROM inventory_lots WHERE id = $1 AND company_id = $2 AND status = 'available' FOR UPDATE`, [sel.lotId, i.companyId]);
    if (!lot) throw new DomainError('NOT_FOUND', 'Lotto inesistente');
    const why = await lotIneligibility(tx, o, lot, i.at);
    if (why) throw new DomainError('CONTRACT_INELIGIBLE', why, { lotId: lot.id });
    const free = Number(lot.quantity) - Number(lot.reserved_quantity);
    let qty = Math.min(sel.quantity ?? free, free, left);
    qty = unit === 'unit' ? Math.floor(qty + 1e-9) : roundQty(qty);
    if (qty <= 0) continue;
    const quality = currentQuality(lot, i.at);
    const from = await locationRegion(tx, lot.location_id);
    const toCode = (await one<{ code: string }>(tx, 'SELECT code FROM regions WHERE id = $1', [o.region_id])).code;
    // v3.5.3 §13: spese di trasporto a carico dell'acquirente anche sulle vendite NPC (il venditore non paga la logistica).
    void from; void toCode;
    const transport = D(0);
    const total = Number(lot.quantity);
    const remaining = roundQty(total - qty);
    const value = remaining <= 1e-9 ? D(lot.book_value) : D(lot.book_value).times(qty).div(total).toDecimalPlaces(2);
    await tx.query(`UPDATE inventory_lots SET quantity = $2::numeric, book_value = book_value - $3::numeric, quality_score = $4, last_quality_at = $5,
                      status = CASE WHEN round($2::numeric, 6) <= 0 THEN 'depleted'::lot_status ELSE status END WHERE id = $1`,
      [lot.id, Math.max(0, remaining), value.toFixed(4), quality.toFixed(4), i.at]);
    const revenue = roundCent(D(o.unit_price).times(qty));
    const d = await one<{ id: string }>(tx, `INSERT INTO commission_deliveries(order_id, company_id, lot_id, quantity, quality, revenue, cogs, transport_cost, delivered_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [o.id, i.companyId, lot.id, qty, quality.toFixed(4), revenue.toFixed(2), value.toFixed(2), transport.toFixed(2), i.at]);
    const eventId = `delivery:${d.id}`;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
                    VALUES ($1,$2,$3,$4,'delivery',$5,$6,$7,$8)`, [i.worldId, i.companyId, eventId, lot.id, -qty, value.negated().toFixed(4), quality.toFixed(4), i.at]);
    // v3.1 §2.2: consegnato l'intero contenuto di un fusto, il fusto parte con la merce (costo del contenitore al venduto).
    await releaseContainerWithGoods(tx, { lotId: lot.id, companyId: i.companyId, at: i.at, eventId });
    const p = productOf(o.product_code);
    const revAcc = tradable(o.product_code)!.revenueAccount;
    const label = `${p.name} ${qty.toLocaleString('it-IT')} ${unit === 'unit' ? 'pz' : unit} a ${o.client_name}`;
    await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'revenue', effectiveAt: i.at, description: `Consegna commessa: ${label}`,
      lines: [{ accountCode: '1100', debit: revenue.toFixed(2) }, { accountCode: revAcc, credit: revenue.toFixed(2) }] });
    if (value.gt(0)) {
      await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'cogs', effectiveAt: i.at, description: `Costo del venduto: ${label}`,
        lines: [{ accountCode: '5000', debit: value.toFixed(2) }, { accountCode: p.account, credit: value.toFixed(2) }] });
    }
    if (transport.gt(0)) {
      await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'transport', effectiveAt: i.at, description: `Trasporto al cliente: ${label}`,
        lines: [{ accountCode: '5400', debit: transport.toFixed(2) }, { accountCode: '1000', credit: transport.toFixed(2) }] });
    }
    // Costi commerciali del segmento in % dei ricavi (v2.9 §8.2): marketing (5300) e distribuzione (5400), a debito.
    const seg = segments.find((x) => x.code === o.segment)!;
    const mkt = roundCent(revenue.times(seg.commercial.marketing));
    const dist = roundCent(revenue.times(seg.commercial.distribution));
    if (mkt.plus(dist).gt(0)) {
      await postEntry(tx, { companyId: i.companyId, eventId, postingKey: 'commercial', effectiveAt: i.at, description: `Costi commerciali ${seg.name}: ${label}`,
        lines: [...(mkt.gt(0) ? [{ accountCode: '5300', debit: mkt.toFixed(2) }] : []), ...(dist.gt(0) ? [{ accountCode: '5400', debit: dist.toFixed(2) }] : []),
          { accountCode: '2000', credit: mkt.plus(dist).toFixed(2) }] });
    }
    await recordRevenue(tx, { companyId: i.companyId, worldId: i.worldId, amount: revenue, at: i.at, eventId });
    const dueAt = new Date(i.at.getTime() + o.payment_hours * 3600_000);
    const inv = await one<{ id: string }>(tx, `INSERT INTO invoices(world_id, company_id, debtor_name, order_id, delivery_id, amount, issued_at, due_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [i.worldId, i.companyId, o.client_name, o.id, d.id, revenue.toFixed(2), i.at, dueAt]);
    if (o.payment_hours === 0) await settleInvoice(tx, inv.id, i.at);
    else await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'INVOICE_DUE', executeAt: dueAt, payload: { invoiceId: inv.id }, idempotencyKey: `invoice:${inv.id}` });
    left = roundQty(left - qty);
    totalRevenue = totalRevenue.plus(revenue);
    results.push({ lotId: lot.id, quantity: qty, revenue: revenue.toFixed(2) });
  }
  if (results.length === 0) throw new DomainError('NO_STOCK', 'Nessuna quantità consegnabile dai lotti scelti');
  const delivered = roundQty(Number(o.quantity) - left);
  const status = left <= 1e-9 ? 'fulfilled' : 'partially_delivered';
  await tx.query(`UPDATE npc_purchase_orders SET delivered_qty = $2, status = $3::commission_status, closed_at = CASE WHEN $3 = 'fulfilled' THEN $4::timestamptz ELSE NULL END WHERE id = $1`,
    [o.id, delivered, status, i.at]);
  if (status === 'fulfilled') await updateReliability(tx, i.worldId, i.companyId, 1);
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'CONTRACT_DELIVERED', aggregateType: 'contract', aggregateId: o.id,
    payload: { delivered, status, revenue: totalRevenue.toFixed(2) }, actor: `company:${i.companyId}` });
  return { status, delivered, remaining: left, revenue: totalRevenue.toFixed(2), deliveries: results };
}

/** INVOICE_DUE: incasso automatico del credito (nessun click richiesto, §4). */
export async function settleInvoice(tx: Tx, invoiceId: string, at: Date) {
  const inv = await maybeOne<{ id: string; world_id: string; company_id: string; amount: string; status: string; debtor_name: string }>(tx,
    'SELECT id, world_id, company_id, amount, status, debtor_name FROM invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
  if (!inv || inv.status === 'paid') return;
  await postEntry(tx, { companyId: inv.company_id, eventId: `invoice:${inv.id}`, postingKey: 'collection', effectiveAt: at, description: `Incasso fattura ${inv.debtor_name}`,
    lines: [{ accountCode: '1000', debit: inv.amount }, { accountCode: '1100', credit: inv.amount }] });
  await tx.query(`UPDATE invoices SET status = 'paid', paid_at = $2 WHERE id = $1`, [inv.id, at]);
  await notify(tx, { worldId: inv.world_id, companyId: inv.company_id, type: 'INVOICE_PAID', message: `Incassati € ${inv.amount.replace('.', ',')} da ${inv.debtor_name}.` });
  await writeOutbox(tx, { worldId: inv.world_id, companyId: inv.company_id, type: 'INVOICE_PAID', aggregateType: 'invoice', aggregateId: inv.id,
    payload: { amount: inv.amount }, actor: 'system:scheduler' });
}

/** CONTRACT_DELIVERY: alla scadenza, penale (10%) sul valore non consegnato; affidabilità aggiornata. */
export async function contractDeadline(tx: Tx, orderId: string, at: Date) {
  const o = await maybeOne<PoRow>(tx, 'SELECT * FROM npc_purchase_orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (!o || !['accepted', 'partially_delivered'].includes(o.status)) return;
  const undelivered = roundQty(Number(o.quantity) - Number(o.delivered_qty));
  // v2.9 §5.3: penale a scaglioni secondo la quota consegnata, sul solo valore mancante, una volta.
  const rate = penaltyRateFor(Number(o.delivered_qty) / Number(o.quantity));
  const penalty = roundCent(D(o.unit_price).times(undelivered).times(rate));
  await tx.query(`UPDATE npc_purchase_orders SET status = 'defaulted', penalty_amount = $2, penalty_rate = $4, closed_at = $3 WHERE id = $1`, [o.id, penalty.toFixed(2), at, rate.toFixed(6)]);
  const companyId = o.seller_company_id!;
  if (penalty.gt(0)) {
    const available = await lockAvailableCash(tx, companyId);
    const paid = available.gte(penalty) ? penalty : available.gt(0) ? available : D(0);
    const debt = penalty.minus(paid);
    await postEntry(tx, { companyId, eventId: `penalty:${o.id}`, postingKey: 'penalty', effectiveAt: at, description: `Penale ${rate.times(100).toFixed(0)}% sul non consegnato a ${o.client_name}`,
      lines: [{ accountCode: '5900', debit: penalty.toFixed(2) }, ...(paid.gt(0) ? [{ accountCode: '1000', credit: paid.toFixed(2) }] : []),
        ...(debt.gt(0) ? [{ accountCode: '2000', credit: debt.toFixed(2) }] : [])] });
  }
  await updateReliability(tx, o.world_id, companyId, Number(o.delivered_qty) / Number(o.quantity));
  await notify(tx, { worldId: o.world_id, companyId, type: 'CONTRACT_DEFAULTED',
    message: `Commessa ${o.client_name} scaduta con ${undelivered.toLocaleString('it-IT')} non consegnati: penale € ${penalty.toFixed(2).replace('.', ',')}.` });
  await writeOutbox(tx, { worldId: o.world_id, companyId, type: 'CONTRACT_DEFAULTED', aggregateType: 'contract', aggregateId: o.id,
    payload: { undelivered, penalty: penalty.toFixed(2) }, actor: 'system:scheduler' });
}

async function updateReliability(tx: Tx, worldId: string, companyId: string, share: number) {
  const n = await ensureNetworkRow(tx, worldId, companyId);
  await tx.query('UPDATE commercial_networks SET reliability = $2 WHERE company_id = $1', [companyId, reliabilityAfter(Number(n.reliability), share).toFixed(4)]);
}

/** Crediti aperti per scadenza (fatture non ancora incassate). */
export async function receivables(q: Queryable, companyId: string) {
  const rows = await many<{ id: string; debtor_name: string; amount: string; due_at: Date }>(q,
    `SELECT id, debtor_name, amount, due_at FROM invoices WHERE company_id = $1 AND status = 'issued' ORDER BY due_at`, [companyId]);
  return rows.map((r) => ({ id: r.id, debtor: r.debtor_name, amount: r.amount, dueAt: new Date(r.due_at).toISOString() }));
}
