import { DomainError } from '@olive/shared';
import { D, toMoneyString, type DecimalLike } from '@olive/simulation';
import { many, maybeOne, one, type Tx } from '../../db';
import { lockOwnCash, consumeReservation, releaseReservation } from '../context';

/**
 * M01-d — Prenotazioni del motore 3.5.22: risorse nel tempo, cassa e lotti di inventario.
 * Riusa le primitive legacy conformi (cash_reservations, consume/release, lock del conto) e aggiunge i vincoli
 * di database della migrazione 0030 (nessuna sovrapposizione, una riserva per fonte, riservato ≤ giacenza).
 */

// --------------------------------------------------------------------------------------------- risorse nel tempo
export interface ResourceRequest { resourceKey: string; from: Date; to: Date }

/**
 * Prenota atomicamente tutte le risorse di un'operazione (appezzamento, trattore, attrezzo, squadra, macchina).
 * Tutto o niente: una sovrapposizione con prenotazioni attive annulla l'intera richiesta (Master §5 lock).
 * Idempotente sulla fonte: ripetere la stessa richiesta restituisce le stesse prenotazioni.
 */
export async function bookResources(tx: Tx, r: { worldId: string; companyId: string; sourceType: string; sourceId: string; resources: ResourceRequest[] }): Promise<string[]> {
  if (!r.resources.length) throw new DomainError('VALIDATION_ERROR', 'Nessuna risorsa da prenotare');
  const keys = new Set<string>();
  for (const x of r.resources) {
    if (!(x.to.getTime() > x.from.getTime())) throw new DomainError('VALIDATION_ERROR', `Intervallo non valido per ${x.resourceKey}`);
    if (keys.has(x.resourceKey)) throw new DomainError('VALIDATION_ERROR', `Risorsa ripetuta: ${x.resourceKey}`);
    keys.add(x.resourceKey);
  }
  const ids: string[] = [];
  await tx.query('SAVEPOINT book_resources');
  try {
    for (const x of r.resources) {
      const row = await maybeOne<{ id: string }>(tx,
        `INSERT INTO resource_bookings(world_id, company_id, resource_key, period, source_type, source_id)
         VALUES ($1,$2,$3,tstzrange($4,$5,'[)'),$6,$7)
         ON CONFLICT (company_id, resource_key, source_type, source_id) DO NOTHING RETURNING id`,
        [r.worldId, r.companyId, x.resourceKey, x.from, x.to, r.sourceType, r.sourceId]);
      ids.push(row?.id ?? (await one<{ id: string }>(tx,
        'SELECT id FROM resource_bookings WHERE company_id = $1 AND resource_key = $2 AND source_type = $3 AND source_id = $4',
        [r.companyId, x.resourceKey, r.sourceType, r.sourceId])).id);
    }
    await tx.query('RELEASE SAVEPOINT book_resources');
    return ids;
  } catch (e) {
    await tx.query('ROLLBACK TO SAVEPOINT book_resources');
    if ((e as { code?: string }).code === '23P01') {
      throw new DomainError('RESOURCE_BUSY', 'Risorsa già prenotata nell\'intervallo richiesto', { sourceType: r.sourceType, sourceId: r.sourceId });
    }
    throw e;
  }
}

/** Rilascia (o chiude) tutte le prenotazioni attive di una fonte. */
export async function releaseResources(tx: Tx, companyId: string, sourceType: string, sourceId: string, state: 'released' | 'completed' = 'released'): Promise<number> {
  const r = await tx.query(`UPDATE resource_bookings SET state = $4 WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`,
    [companyId, sourceType, sourceId, state]);
  return r.rowCount ?? 0;
}

// --------------------------------------------------------------------------------------------- cassa
/**
 * Prenota budget al commit (Master §5). Solo cassa propria: il fido del motore 3.5.22 appartiene a M08 e non è
 * ancora disponibile, quindi non viene sommato (nessun fallback al fido legacy). Idempotente sulla fonte.
 */
export async function reserveCashV3522(tx: Tx, r: { worldId: string; companyId: string; sourceType: string; sourceId: string; amount: DecimalLike }): Promise<string> {
  const amount = D(r.amount);
  if (amount.lte(0) || amount.decimalPlaces() > 2) throw new DomainError('VALIDATION_ERROR', 'Importo da prenotare non valido');
  const prev = await maybeOne<{ id: string; amount: string; state: string }>(tx,
    'SELECT id, amount, state FROM cash_reservations WHERE company_id = $1 AND source_type = $2 AND source_id = $3', [r.companyId, r.sourceType, r.sourceId]);
  if (prev) {
    if (prev.state === 'active' && D(prev.amount).eq(amount)) return prev.id;
    throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Prenotazione di cassa già presente con stato o importo diverso');
  }
  const available = await lockOwnCash(tx, r.companyId);
  if (available.lt(amount)) {
    throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: toMoneyString(amount), available: toMoneyString(available) });
  }
  return (await one<{ id: string }>(tx,
    'INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [r.worldId, r.companyId, r.sourceType, r.sourceId, toMoneyString(amount)])).id;
}
export { consumeReservation as consumeCashReservation, releaseReservation as releaseCashReservation };

// --------------------------------------------------------------------------------------------- inventario
interface LotRow { id: string; company_id: string; quantity: string; reserved_quantity: string; book_value: string; status: string; unit: string }

async function lockLot(tx: Tx, companyId: string, lotId: string): Promise<LotRow> {
  const lot = await maybeOne<LotRow>(tx,
    'SELECT id, company_id, quantity, reserved_quantity, book_value, status, unit FROM inventory_lots WHERE id = $1 FOR UPDATE', [lotId]);
  if (!lot || lot.company_id !== companyId) throw new DomainError('NOT_FOUND', 'Lotto inesistente o di un\'altra azienda');
  return lot;
}

/** Riserva una quantità del lotto per una fonte (riserva ≠ vendita). Errore se supera il disponibile. */
export async function reserveLot(tx: Tx, r: { worldId: string; companyId: string; lotId: string; sourceType: string; sourceId: string; quantity: DecimalLike }): Promise<string> {
  const q = D(r.quantity);
  if (q.lte(0)) throw new DomainError('VALIDATION_ERROR', 'Quantità da riservare non positiva');
  const lot = await lockLot(tx, r.companyId, r.lotId);
  if (lot.status !== 'available') throw new DomainError('NO_STOCK', 'Lotto non disponibile');
  const prev = await maybeOne<{ id: string; quantity: string; state: string }>(tx,
    'SELECT id, quantity, state FROM inventory_reservations WHERE lot_id = $1 AND source_type = $2 AND source_id = $3', [r.lotId, r.sourceType, r.sourceId]);
  if (prev) {
    if (prev.state === 'active' && D(prev.quantity).eq(q)) return prev.id;
    throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Riserva già presente con stato o quantità diversa');
  }
  const free = D(lot.quantity).minus(lot.reserved_quantity);
  if (free.lt(q)) throw new DomainError('NO_STOCK', 'Quantità disponibile insufficiente', { available: free.toString(), required: q.toString() });
  return (await one<{ id: string }>(tx,
    'INSERT INTO inventory_reservations(world_id, company_id, lot_id, source_type, source_id, quantity) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
    [r.worldId, r.companyId, r.lotId, r.sourceType, r.sourceId, q.toString()])).id;
}

export async function releaseLotReservation(tx: Tx, companyId: string, lotId: string, sourceType: string, sourceId: string): Promise<boolean> {
  await lockLot(tx, companyId, lotId);
  const r = await tx.query(`UPDATE inventory_reservations SET state = 'released' WHERE lot_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`,
    [lotId, sourceType, sourceId]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Consuma (tutta o parte de) la quantità riservata: movimento di stock immutabile, valore al costo medio del lotto
 * (costo storico, mai rivalutato), riserva ridotta o consumata, lotto esaurito se giacenza zero. Idempotente su eventId.
 */
export async function consumeReservedLot(tx: Tx, r: { companyId: string; lotId: string; sourceType: string; sourceId: string; quantity: DecimalLike; eventId: string; at: Date }): Promise<{ value: string; replay: boolean }> {
  const q = D(r.quantity);
  if (q.lte(0)) throw new DomainError('VALIDATION_ERROR', 'Quantità da consumare non positiva');
  const lot = await lockLot(tx, r.companyId, r.lotId);
  const done = await maybeOne<{ value: string }>(tx, `SELECT value FROM stock_movements WHERE event_id = $1 AND lot_id = $2 AND movement_type = 'consume'`, [r.eventId, r.lotId]);
  if (done) return { value: D(done.value).abs().toFixed(4), replay: true };
  const res = await maybeOne<{ id: string; quantity: string }>(tx,
    `SELECT id, quantity FROM inventory_reservations WHERE lot_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active' FOR UPDATE`,
    [r.lotId, r.sourceType, r.sourceId]);
  if (!res || D(res.quantity).lt(q)) throw new DomainError('NO_STOCK', 'Consumo superiore alla quantità riservata dalla fonte');
  const qty = D(lot.quantity);
  const value = D(lot.book_value).times(q).div(qty).toDecimalPlaces(4);
  const left = D(res.quantity).minus(q);
  await tx.query(left.gt(0) ? 'UPDATE inventory_reservations SET quantity = $2 WHERE id = $1' : `UPDATE inventory_reservations SET state = 'consumed' WHERE id = $1`,
    left.gt(0) ? [res.id, left.toString()] : [res.id]);
  const newQty = qty.minus(q);
  const newValue = D(lot.book_value).minus(value);
  await tx.query(`UPDATE inventory_lots SET quantity = $2, book_value = $3, status = CASE WHEN $2::numeric = 0 THEN 'depleted'::lot_status ELSE status END WHERE id = $1`,
    [r.lotId, newQty.toString(), (newQty.eq(0) ? D(0) : newValue).toString()]);
  const meta = await one<{ world_id: string; quality_score: string }>(tx, 'SELECT world_id, quality_score FROM inventory_lots WHERE id = $1', [r.lotId]);
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
    VALUES ($1,$2,$3,$4,'consume',$5,$6,$7,$8)`, [meta.world_id, r.companyId, r.eventId, r.lotId, q.neg().toString(), value.neg().toString(), meta.quality_score, r.at]);
  return { value: value.toFixed(4), replay: false };
}

/** Invarianti dell'inventario di un'azienda (per test e riconciliazione): elenco delle violazioni. */
export async function inventoryInvariantViolations(tx: Tx, companyId: string): Promise<string[]> {
  const rows = await many<{ id: string; quantity: string; reserved_quantity: string; active: string; moved: string | null }>(tx,
    `SELECT l.id, l.quantity, l.reserved_quantity,
            coalesce((SELECT sum(quantity) FROM inventory_reservations r WHERE r.lot_id = l.id AND r.state = 'active'), 0) AS active,
            (SELECT sum(quantity) FROM stock_movements m WHERE m.lot_id = l.id) AS moved
       FROM inventory_lots l WHERE l.company_id = $1`, [companyId]);
  const out: string[] = [];
  for (const r of rows) {
    if (D(r.quantity).lt(0)) out.push(`${r.id}: giacenza negativa`);
    if (!D(r.reserved_quantity).eq(r.active)) out.push(`${r.id}: riservato ${r.reserved_quantity} ≠ riserve attive ${r.active}`);
    if (D(r.reserved_quantity).gt(r.quantity)) out.push(`${r.id}: riservato oltre la giacenza`);
    if (r.moved !== null && !D(r.moved).eq(r.quantity)) out.push(`${r.id}: giacenza ${r.quantity} ≠ somma movimenti ${r.moved}`);
  }
  return out;
}
