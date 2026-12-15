import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { eventSpec, finishedPlaces, packFormat, palletEquivalents } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError } from './industry';
import { closeWarehouseReservation, reserveWarehousePlaces, warehouseState } from './industry-lifecycle';
import { consumeReservedLot, reserveLot } from './reservations';
import { freightQuote } from './freight';
import { siteWarehouseLocation } from './warehouse';

/**
 * M12-B06 (N12) — Trasferimento di confezionati fra sedi della stessa azienda, applicando la prima fascia P0-09 già approvata
 * (diagonale intradistrettuale, sandbox). Master §9: logistica esternalizzata a carico di chi riceve (qui l'azienda stessa),
 * trasporto capitalizzato nel costo storico; stato spedizione che riserva output e capacità di destinazione; partenza e
 * arrivo atomici e idempotenti; nessuna ricomparsa di merce in viaggio. Master §7: la merce in viaggio non è nel magazzino
 * d'origine né disponibile; la conservazione prosegue (istantanee e date invariate, nessun reset).
 * Fra distretti diversi: bloccato finché manca la matrice delle distanze validata (nessuna distanza inventata).
 */
export interface SiteTransferRequest { fromSiteId: string; toSiteId: string; lotId: string; units: number }
const MIN = 60_000;

async function transitLocation(tx: Tx, worldId: string, companyId: string): Promise<string> {
  const x = await maybeOne<{ id: string }>(tx, `SELECT id FROM storage_locations WHERE company_id = $1 AND type = 'transit' AND name = 'In viaggio'`, [companyId]);
  if (x) return x.id;
  return (await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit) VALUES ($1,$2,'transit','In viaggio',1000000000000,'none','unit') RETURNING id`, [worldId, companyId])).id;
}

async function plan(q: Queryable, w: WorldV3522, companyId: string, r: SiteTransferRequest) {
  const blocked: Array<{ reason: string; message: string }> = []; const b = (reason: string, message: string) => blocked.push({ reason, message });
  const sites = await many<{ id: string; district_id: string; status: string; company_id: string }>(q, 'SELECT id, district_id, status, company_id FROM ind_sites WHERE id = ANY($1::uuid[])', [[r.fromSiteId, r.toSiteId]]);
  const from = sites.find((s) => s.id === r.fromSiteId); const to = sites.find((s) => s.id === r.toSiteId);
  if (!from || from.company_id !== companyId || !to || to.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Sede inesistente o di un’altra azienda');
  if (from.id === to.id) b('SAME_SITE', 'Origine e destinazione coincidono');
  if (to.status !== 'active') b('DESTINATION', 'Sede di destinazione non attiva');
  const l = await maybeOne<{ id: string; location_id: string; quantity: string; reserved_quantity: string; book_value: string; status: string; product_code: string; attributes: Record<string, unknown>; loc_type: string; site_ref: string | null }>(q,
    `SELECT l.id, l.location_id, l.quantity::text, l.reserved_quantity::text, l.book_value::text, l.status::text, l.product_code, l.attributes, s.type::text AS loc_type, s.site_ref FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.id = $1 AND l.company_id = $2`, [r.lotId, companyId]);
  if (!l) throw new DomainError('NOT_FOUND', 'Lotto inesistente o di un’altra azienda');
  if (l.status !== 'available') b('LOT', 'Lotto non disponibile');
  if (!l.attributes.pack) b('NOT_PACKAGED', 'Qui si trasferiscono i confezionati pallettizzati; sfuso e semilavorati viaggiano nei contenitori propri (IBC e fusti, trasferimento contenitori T1)');
  if (l.loc_type !== 'site_warehouse' || l.site_ref !== from.id) b('SOURCE', 'Il lotto non è nel magazzino della sede d’origine');
  const fmt = packFormat(w.reg, String(l.attributes.formatId ?? ''));
  const net = Number(l.attributes.netPerUnit ?? fmt?.netto ?? 0);
  if (!fmt || !(net > 0) || !(fmt.unita_pallet > 0)) b('FORMAT', 'Formato del lotto senza dati pallet nel registro');
  if (!Number.isInteger(r.units) || r.units <= 0) b('UNITS', 'Numero di confezioni non valido');
  const freeUnits = net > 0 ? Math.floor(D(l.quantity).minus(l.reserved_quantity).div(net).toNumber() + 1e-9) : 0;
  if (r.units > freeUnits) b('UNITS', `Confezioni disponibili ${freeUnits}`);
  const qty = D(r.units).times(net);
  const pallets = fmt && fmt.unita_pallet > 0 ? r.units / fmt.unita_pallet : 0;
  const palletEq = Math.max(1, palletEquivalents(w.reg, { pallets }));
  const places = fmt ? finishedPlaces(w.reg, fmt.id, r.units) : 0;
  const fq = freightQuote(w, { kind: 'pallets', fromDistrict: from.district_id, toDistrict: to.district_id, palletEq, purpose: 'sale' });
  if (!fq.ok) b('FREIGHT', from.district_id === to.district_id ? fq.reason : 'Trasferimento fra distretti: matrice delle distanze non approvata (P0-09); nessuna distanza stimata');
  if (to.status === 'active' && places > 0) {
    const sp = await warehouseState(q, w, to.id);
    if (places > sp.free) b('NO_WAREHOUSE_SPACE', `Spazio di magazzino insufficiente nella destinazione: servono ${places} posti, liberi ${sp.free}`);
  }
  return { l, from, to, qty, net, palletEq, places, fq, blocked, freeUnits };
}

export async function siteTransferPreview(q: Queryable, worldId: string, companyId: string, r: SiteTransferRequest) {
  const w = await loadWorldV3522(q, worldId); const p = await plan(q, w, companyId, r);
  return { units: r.units, quantity: p.qty.toNumber(), freeUnits: p.freeUnits, palletEq: p.palletEq, destinationPlaces: p.places,
    freight: p.fq.ok ? { available: true, eur: toMoneyString(p.fq.eur), minutes: p.fq.minutes, basis: p.fq.basis } : { available: false, reason: p.fq.reason },
    blocked: p.blocked,
    rules: ['Trasporto esternalizzato a carico dell’azienda (capitalizzato nel costo del lotto); prima fascia P0-09 solo nello stesso distretto.', 'Alla conferma: posti di destinazione riservati, merce in viaggio non disponibile né vendibile; arrivo dopo il tempo della fascia.', 'Data di produzione, scadenza e qualità invariate: il trasferimento non rinnova la conservazione.'] };
}

export async function startSiteTransfer(pool: pg.Pool, i: { worldId: string; companyId: string; request: SiteTransferRequest; idempotencyKey: string; now: Date; expectedFreightEur?: string }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; arrive_at: Date }>(tx, 'SELECT id, arrive_at FROM ind_site_transfers WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) return { created: false, transferId: prev.id, arriveAt: prev.arrive_at.toISOString() };
    const w = await loadWorldV3522(tx, i.worldId);
    await lockOwnCash(tx, i.companyId);
    await tx.query('SELECT 1 FROM inventory_lots WHERE id = $1 FOR UPDATE', [i.request.lotId]);
    const p = await plan(tx, w, i.companyId, i.request);
    if (p.blocked.length) throw blockedError(p.blocked[0]!.reason, p.blocked.map((x) => x.message).join('; '));
    if (!p.fq.ok) throw blockedError('FREIGHT', p.fq.reason);
    const freight = p.fq.eur;
    if (i.expectedFreightEur !== undefined && i.expectedFreightEur !== toMoneyString(freight)) throw blockedError('QUOTE_CHANGED', `Il trasporto è cambiato: ${toMoneyString(freight)} €`);
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(freight)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente per il trasporto', { required: toMoneyString(freight), available: toMoneyString(avail) });
    const arrive = new Date(i.now.getTime() + Math.ceil(p.fq.minutes * MIN));
    const t = await one<{ id: string }>(tx, `INSERT INTO ind_site_transfers(world_id, company_id, from_site_id, to_site_id, source_lot_id, units, quantity, pallet_eq, places, freight_eur, minutes, departed_at, arrive_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, [i.worldId, i.companyId, p.from.id, p.to.id, p.l.id, i.request.units, p.qty.toFixed(6), p.palletEq, p.places, toMoneyString(freight), Math.ceil(p.fq.minutes), i.now, arrive, i.idempotencyKey]);
    if (p.places > 0) await reserveWarehousePlaces(tx, { worldId: i.worldId, companyId: i.companyId, siteId: p.to.id, refType: 'site_transfer', refId: t.id, places: p.places, at: i.now });
    const ev = `site-transfer:${t.id}`;
    await reserveLot(tx, { worldId: i.worldId, companyId: i.companyId, lotId: p.l.id, sourceType: 'site_transfer', sourceId: t.id, quantity: p.qty.toFixed(6) });
    const c = await consumeReservedLot(tx, { companyId: i.companyId, lotId: p.l.id, sourceType: 'site_transfer', sourceId: t.id, quantity: p.qty.toFixed(6), eventId: ev, at: i.now });
    if (freight.gt(0)) await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'freight', effectiveAt: i.now, description: 'Trasferimento fra sedi: trasporto capitalizzato (P0-09 prima fascia)', lines: [{ accountCode: INVENTORY_ACCOUNT, debit: toMoneyString(freight) }, { accountCode: '1000', credit: toMoneyString(freight) }] });
    const src = await one<{ product_code: string; category_code: string; unit: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; produced_at: Date; expires_at: Date | null; cultivar_code: string | null; harvest_season: number | null; attributes: Record<string, unknown> }>(tx,
      'SELECT product_code, category_code, unit, quality_score::text, last_quality_at, decay_per_hour::text, produced_at, expires_at, cultivar_code, harvest_season, attributes FROM inventory_lots WHERE id = $1', [p.l.id]);
    const value = D(c.value).plus(freight).toDecimalPlaces(4);
    const units = Number(src.attributes.units ?? 0) > 0 ? i.request.units : undefined;
    const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [i.worldId, i.companyId, await transitLocation(tx, i.worldId, i.companyId), src.product_code, src.category_code, src.unit, p.qty.toFixed(6), value.toString(), src.quality_score, src.last_quality_at, src.decay_per_hour, src.produced_at, src.expires_at, src.cultivar_code, src.harvest_season,
        JSON.stringify({ ...src.attributes, ...(units ? { units } : {}), status: 'in_transit', siteTransferId: t.id, freightEur: toMoneyString(freight) })]);
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'transfer_in',$5,$6,$7,$8)`,
      [i.worldId, i.companyId, ev, lot.id, p.qty.toFixed(6), value.toString(), Math.max(0, Math.min(100, Number(src.quality_score))).toFixed(4), i.now]);
    await tx.query(`INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,$3,$4)`, [p.l.id, lot.id, p.qty.toFixed(6), src.unit]);
    await tx.query('UPDATE ind_site_transfers SET transit_lot_id = $2 WHERE id = $1', [t.id, lot.id]);
    await scheduleEvent(tx, { worldId: i.worldId, type: 'SITE_TRANSFER_ARRIVAL', ...eventSpec('SITE_TRANSFER_ARRIVAL'), executeAt: arrive, payload: { transferId: t.id }, idempotencyKey: `site-transfer-arrival:${t.id}` });
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'SITE_TRANSFER_DEPARTED', aggregateType: 'ind_site_transfer', aggregateId: t.id, payload: { units: i.request.units, arriveAt: arrive.toISOString() }, actor: 'engine:3.5.22' });
    return { created: true, transferId: t.id, transitLotId: lot.id, freightEur: toMoneyString(freight), arriveAt: arrive.toISOString() };
  });
}

/** Arrivo (evento, idempotente): il lotto entra nel magazzino di destinazione e consuma i posti riservati. */
export async function siteTransferArrival(tx: Tx, transferId: string, at: Date): Promise<boolean> {
  const t = await maybeOne<{ id: string; world_id: string; company_id: string; to_site_id: string; transit_lot_id: string | null; status: string; places: number }>(tx,
    'SELECT id, world_id, company_id, to_site_id, transit_lot_id, status, places FROM ind_site_transfers WHERE id = $1 FOR UPDATE', [transferId]);
  if (!t || t.status !== 'in_transit' || !t.transit_lot_id) return false;
  const lot = await one<{ id: string; quantity: string; book_value: string; quality_score: string }>(tx, 'SELECT id, quantity::text, book_value::text, quality_score::text FROM inventory_lots WHERE id = $1 FOR UPDATE', [t.transit_lot_id]);
  const ev = `site-transfer-arrival:${t.id}`; const dest = await siteWarehouseLocation(tx, t.to_site_id);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'transfer_out',$5,$6,$7,$8), ($1,$2,$3,$4,'transfer_in',$9,$10,$7,$8)`,
    [t.world_id, t.company_id, ev, lot.id, D(lot.quantity).neg().toString(), D(lot.book_value).neg().toString(), Math.max(0, Math.min(100, Number(lot.quality_score))).toFixed(4), at, lot.quantity, lot.book_value]);
  await tx.query('UPDATE inventory_lots SET location_id = $2, attributes = attributes || $3::jsonb WHERE id = $1', [lot.id, dest, JSON.stringify({ status: 'delivered', deliveredAt: at.toISOString() })]);
  if (t.places > 0) await closeWarehouseReservation(tx, { siteId: t.to_site_id, refType: 'site_transfer', refId: t.id, state: 'consumed', at });
  await tx.query(`UPDATE ind_site_transfers SET status = 'delivered', delivered_at = $2 WHERE id = $1`, [t.id, at]);
  await writeOutbox(tx, { worldId: t.world_id, companyId: t.company_id, type: 'SITE_TRANSFER_DELIVERED', aggregateType: 'ind_site_transfer', aggregateId: t.id, payload: { lotId: lot.id }, actor: 'engine:3.5.22' });
  return true;
}

export async function siteTransfersView(q: Queryable, worldId: string, companyId: string) {
  const rows = await many<{ id: string; from_site_id: string; to_site_id: string; units: number; quantity: string; pallet_eq: number; places: number; freight_eur: string; minutes: number; status: string; departed_at: Date; arrive_at: Date; delivered_at: Date | null; reference: string | null }>(q,
    `SELECT t.id, t.from_site_id, t.to_site_id, t.units, t.quantity::text, t.pallet_eq, t.places, t.freight_eur::text, t.minutes, t.status, t.departed_at, t.arrive_at, t.delivered_at, l.attributes->>'reference' AS reference
       FROM ind_site_transfers t LEFT JOIN inventory_lots l ON l.id = t.source_lot_id WHERE t.company_id = $1 AND t.world_id = $2 ORDER BY t.departed_at DESC LIMIT 100`, [companyId, worldId]);
  return { transfers: rows.map((r) => ({ id: r.id, fromSiteId: r.from_site_id, toSiteId: r.to_site_id, reference: r.reference, units: r.units, quantity: Number(r.quantity), palletEq: r.pallet_eq, places: r.places, freightEur: r.freight_eur, minutes: r.minutes,
    status: r.status, statusLabel: r.status === 'in_transit' ? 'in viaggio' : 'consegnato', departedAt: r.departed_at.toISOString(), arriveAt: r.arrive_at.toISOString(), deliveredAt: r.delivered_at?.toISOString() ?? null })) };
}
