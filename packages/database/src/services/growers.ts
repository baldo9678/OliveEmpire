import { randomUUID } from 'node:crypto';
import { TABLE_ELIGIBLE_CALIBRES, decayPerHour, farmOperations, officialMarket, officialOliveCategories } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, roundCent, roundQty, seasonAt, toMoneyString, type Decimal } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { loadWorldCtx, releaseReservation, reserveCash } from './context';
import { locationUsageKg } from './inventory';
import { systemLotShares } from './market';
import { notify, writeOutbox } from './outbox';

/**
 * Decisione del proprietario (26/11/2026) — conferimento dai produttori della zona.
 * I contadini portano olive da mensa non calibrate nel magazzino dello stabilimento; il giocatore le
 * crivella (calibratrice propria o contoterzista) e le paga al produttore calibro per calibro, al
 * prezzo fissato alla consegna. Così chi trasforma ottiene tutte le pezzature senza essere
 * integrato in campo. Le olive vengono dallo stesso stock dei produttori NPC del mercato ufficiale
 * (nessuna offerta aggiuntiva): la miscela dei calibri segue lo stock residuo di ciascun calibro.
 * v3.5.1 §6.1 (transitorio fino alla rete NPC M1c): due soli prezzi, mensa per i calibri idonei e olio
 * per Superior/Small, senza moltiplicatori di calibro o qualità. Lo stock è quello della categoria
 * mensa del mercato ufficiale; la miscela dei calibri è la distribuzione latente deterministica.
 * La cassa è prenotata alla consegna e addebitata a ogni tick di crivellatura sui kg separati.
 */

export interface GrowerOffer {
  open: boolean;
  reason: string | null;
  quality: number;
  availableKg: number;
  avgPricePerKg: string;
  window: { from: string; to: string };
  calibres: Array<{ code: string; name: string; share: number; availableKg: number; quotation: string; price: string }>;
}

async function offerRows(q: Queryable, worldId: string, season: number, at: Date, lock: boolean) {
  const pool = await maybeOne<{ sell_stock_kg: string; sold_kg: string }>(q,
    `SELECT sell_stock_kg, sold_kg FROM official_market_pools WHERE world_id = $1 AND season_no = $2 AND category_code = 'table'${lock ? ' FOR UPDATE' : ''}`,
    [worldId, season]);
  const quote = async (code: string) => maybeOne<{ id: string; price: string }>(q,
    `SELECT id, price FROM official_olive_prices WHERE world_id = $1 AND category_code = $2 AND quote_time <= $3 ORDER BY quote_time DESC LIMIT 1`,
    [worldId, code, at]);
  const table = await quote('table'); const oil = await quote('oil');
  if (!pool || !table || !oil) return { stock: 0, rows: [] as Array<{ code: string; name: string; share: number; quotation: Decimal }> };
  const shares = systemLotShares();
  const rows = officialOliveCategories.filter((c) => c.code !== 'oil' && (shares[c.code] ?? 0) > 0).map((c) => ({
    code: c.code, name: c.name, share: shares[c.code]!, quotation: D(TABLE_ELIGIBLE_CALIBRES.includes(c.code) ? table.price : oil.price),
  }));
  return { stock: Math.max(0, Number(pool.sell_stock_kg) - Number(pool.sold_kg)), rows };
}

/** Offerta pubblica: ritirata (v3.5.1). La finestra storica resta solo per i lotti legacy. */
export async function growerOffer(q: Queryable, worldId: string, at: Date): Promise<GrowerOffer> {
  const o = await legacyGrowerWindow(q, worldId, at);
  return { ...o, open: false, reason: 'Ritirato (v3.5.1): convoca gli agricoltori della tua rosa per categorie intere dalla schermata Agricoltori' };
}

async function legacyGrowerWindow(q: Queryable, worldId: string, at: Date): Promise<GrowerOffer> {
  const ctx = await loadWorldCtx(q, worldId);
  const pos = seasonAt(ctx.epoch, at);
  const [from, to] = farmOperations.harvest.windowTable.map(Number) as [number, number];
  const start = ctx.epoch.getTime() + (pos.seasonNo - 1) * 7 * 86_400_000;
  const window = { from: new Date(start + from * 86_400_000).toISOString(), to: new Date(start + to * 86_400_000).toISOString() };
  const quality = officialMarket.marketLotQuality;
  const { stock: total, rows } = pos.seasonNo >= 1 ? await offerRows(q, worldId, pos.seasonNo, at, false) : { stock: 0, rows: [] };
  const open = pos.dayFraction >= from && pos.dayFraction < to && total > 0;
  const reason = pos.dayFraction < from ? 'I produttori conferiscono olive da mensa durante la raccolta da mensa'
    : pos.dayFraction >= to ? 'Raccolta da mensa finita: i produttori non conferiscono più olive da mensa in quest’annata'
    : total <= 0 ? 'I produttori della zona hanno già conferito tutto' : null;
  const calibres = rows.map((r) => ({ code: r.code, name: r.name, share: r.share, availableKg: Math.floor(total * r.share),
    quotation: r.quotation.toFixed(2), price: r.quotation.toFixed(4) }));
  const avg = calibres.reduce((s, c) => s.plus(D(c.price).times(c.share)), D(0));
  return { open, reason, quality, availableKg: Math.floor(total), avgPricePerKg: avg.toFixed(4), window, calibres };
}

/**
 * v3.5.1 §6.1/§12 — il conferimento per calibro dai «produttori della zona» è ritirato: niente nuove consegne.
 * I lotti già in conferimento restano legacy (si crivellano e si pagano per calibro, o si restituiscono).
 * Al suo posto: convocazione degli agricoltori della propria rosa per categorie intere (services/farmers).
 */
export async function conferFromGrowers(_tx: Tx, _i: { worldId: string; companyId: string; facilityId: string; quantityKg: number; at: Date }): Promise<never> {
  throw new DomainError('RULE_RETIRED', 'Il conferimento per calibro dai produttori della zona non è più disponibile: convoca gli agricoltori della tua rosa (mensa, olio o entrambe) dalla schermata Agricoltori');
}

/** Solo per i lotti legacy (fixture dei test e salvataggi esistenti): la vecchia consegna per calibro. */
export async function legacyConferFromGrowers(tx: Tx, i: { worldId: string; companyId: string; facilityId: string; quantityKg: number; at: Date }) {
  const f = await maybeOne<{ id: string; name: string; status: string; region_id: string }>(tx,
    'SELECT id, name, status, region_id FROM facilities WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.facilityId, i.companyId]);
  if (!f) throw new DomainError('NOT_FOUND', 'Stabilimento inesistente');
  if (f.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Stabilimento ancora in costruzione');
  const wh = await maybeOne<{ id: string; capacity: string }>(tx,
    `SELECT id, capacity FROM storage_locations WHERE facility_id = $1 AND type = 'facility_warehouse' FOR UPDATE`, [f.id]);
  if (!wh) throw new DomainError('NO_CAPACITY', 'Serve un magazzino nello stabilimento per ricevere le olive');
  const offer = await legacyGrowerWindow(tx, i.worldId, i.at);
  if (!offer.open) throw new DomainError('INVALID_SEASON', offer.reason ?? 'Conferimento non disponibile');
  const kg = roundQty(i.quantityKg);
  if (!(kg > 0)) throw new DomainError('VALIDATION_ERROR', 'Quantità non valida');
  const free = Number(wh.capacity) - (await locationUsageKg(tx, wh.id));
  if (kg > free + 1e-6) throw new DomainError('NO_CAPACITY', 'Spazio insufficiente nel magazzino dello stabilimento', { freeKg: roundQty(Math.max(0, free)) });
  const ctx = await loadWorldCtx(tx, i.worldId);
  const season = seasonAt(ctx.epoch, i.at).seasonNo;
  const { stock: total, rows } = await offerRows(tx, i.worldId, season, i.at, true);
  if (kg > total + 1e-6) throw new DomainError('NO_STOCK', 'I produttori della zona non hanno tutte queste olive', { availableKg: Math.floor(total) });
  const shares: Record<string, number> = {};
  const priceList: Record<string, string> = {};
  let amount = D(0);
  for (const r of rows) {
    shares[r.code] = r.share;
    priceList[r.code] = r.quotation.toFixed(4);
    amount = amount.plus(roundCent(r.quotation.times(roundQty(kg * r.share))));
  }
  await tx.query(`UPDATE official_market_pools SET sold_kg = sold_kg + $3 WHERE world_id = $1 AND season_no = $2 AND category_code = 'table'`,
    [i.worldId, season, kg]);
  const lotId = randomUUID();
  // Margine di un centesimo per calibro contro gli arrotondamenti dei tick; il residuo si rilascia a fine crivellatura.
  await reserveCash(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'consignment', sourceId: lotId,
    amount: amount.plus(D(rows.length).times('0.01')) });
  await tx.query(
    `INSERT INTO inventory_lots(id, world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
       last_quality_at, decay_per_hour, attributes, origin_region_id, harvest_season, produced_at)
     VALUES ($1,$2,$3,$4,'olive_fresh',NULL,'kg',$5,0,$6,$7,$8,$9,$10,$11,$7)`,
    [lotId, i.worldId, i.companyId, wh.id, kg, offer.quality, i.at, decayPerHour.freshOrdinary,
     JSON.stringify({ origin: 'conferimento', consignment: true, calibreShares: shares, priceList, tableQuality: offer.quality, oilQuality: offer.quality }),
     f.region_id, season]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
    VALUES ($1,$2,$3,$4,'purchase',$5,0,$6,$7)`, [i.worldId, i.companyId, `consignment:${lotId}`, lotId, kg, offer.quality, i.at]);
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'GROWER_DELIVERY', aggregateType: 'lot', aggregateId: lotId,
    payload: { kg, amount: toMoneyString(amount) }, actor: `company:${i.companyId}` });
  return { lotId, kg, facility: f.name, estimate: toMoneyString(amount), shares, priceList };
}

/**
 * Pagamento al produttore dei kg di un calibro appena separati (dal tick di crivellatura).
 * Restituisce l'importo, già capitalizzato sul lotto di calibro dal chiamante.
 */
export function consignmentPayment(lot: { attributes: Record<string, unknown> }, code: string, kg: number): Decimal {
  const list = lot.attributes.priceList as Record<string, string> | undefined;
  if (!lot.attributes.consignment || !list?.[code]) return D(0);
  return roundCent(D(list[code]!).times(kg));
}

/** Chiude la prenotazione quando il lotto in conferimento è esaurito (crivellato o restituito). */
export async function settleConsignmentIfDone(tx: Tx, companyId: string, lotId: string) {
  const l = await one<{ quantity: string; status: string }>(tx, 'SELECT quantity, status FROM inventory_lots WHERE id = $1', [lotId]);
  if (Number(l.quantity) <= 1e-9 || l.status !== 'available') await releaseReservation(tx, companyId, 'consignment', lotId);
}

/** Restituzione al produttore delle olive conferite e non ancora crivellate: nessun pagamento. */
export async function returnConsignment(tx: Tx, i: { worldId: string; companyId: string; lotId: string; at: Date }) {
  const lot = await maybeOne<{ id: string; quantity: string; reserved_quantity: string; attributes: Record<string, unknown> }>(tx,
    `SELECT id, quantity, reserved_quantity, attributes FROM inventory_lots WHERE id = $1 AND company_id = $2 AND status = 'available' FOR UPDATE`, [i.lotId, i.companyId]);
  if (!lot || !lot.attributes.consignment) throw new DomainError('NOT_FOUND', 'Lotto in conferimento inesistente');
  if (Number(lot.reserved_quantity) > 1e-9) throw new DomainError('RESOURCE_BUSY', 'Il lotto è in crivellatura: attendi la fine o interrompila');
  const kg = Number(lot.quantity);
  await tx.query(`UPDATE inventory_lots SET quantity = 0, status = 'depleted' WHERE id = $1`, [lot.id]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
    VALUES ($1,$2,$3,$4,'scrap',$5,0,0,$6)`, [i.worldId, i.companyId, `consignment-return:${lot.id}`, lot.id, -kg, i.at]);
  await releaseReservation(tx, i.companyId, 'consignment', lot.id);
  await notify(tx, { worldId: i.worldId, companyId: i.companyId, type: 'GROWER_RETURN', message: `Restituiti ${kg.toLocaleString('it-IT')} kg di olive al produttore: nessun pagamento dovuto.` });
  return { lotId: lot.id, returnedKg: kg };
}

export async function listConsignments(q: Queryable, companyId: string) {
  return many<{ id: string; quantity: string }>(q,
    `SELECT id, quantity FROM inventory_lots WHERE company_id = $1 AND status = 'available' AND (attributes->>'consignment')::boolean`, [companyId]);
}
