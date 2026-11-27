import { DomainError } from '@olive/shared';
import { many, maybeOne, one, type Tx, type Queryable } from '../db';
import { currentQuality } from './inventory';
import { startProcess } from './industry';

/**
 * v3.5.3 §2 R — coda di molitura. Una linea molisce un lotto per volta; più linee in parallelo. Il giocatore
 * (anche Base) autorizza lotti già presenti nel magazzino dello stabilimento; quando una linea e un silos vuoto
 * sono liberi il server avvia il lotto successivo anche offline. Priorità manuale, FEFO (qualità che scade
 * prima) o qualità. Nessun acquisto, nessun lotto futuro implicito; il lotto in attesa continua a decadere.
 */
const MILL_CODES = ['micro_mill', 'decanter'];

export async function enqueueMilling(tx: Tx, i: { worldId: string; companyId: string; userId: string; facilityId: string; lotIds: string[]; priorityMode?: 'manual' | 'fefo' | 'quality'; at: Date }) {
  const fac = await maybeOne<{ id: string }>(tx, 'SELECT id FROM facilities WHERE id = $1 AND company_id = $2', [i.facilityId, i.companyId]);
  if (!fac) throw new DomainError('NOT_FOUND', 'Stabilimento inesistente');
  const mills = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM company_assets WHERE facility_id = $1 AND status = 'installed' AND asset_code = ANY($2::text[])`, [i.facilityId, MILL_CODES]);
  if (mills.n === 0) throw new DomainError('VALIDATION_ERROR', 'Nello stabilimento non c’è un frantoio (microfrantoio o decanter)');
  const pos = await one<{ p: number }>(tx, `SELECT coalesce(max(position), 0)::int AS p FROM milling_queue WHERE facility_id = $1 AND status = 'queued'`, [i.facilityId]);
  let p = pos.p; const ids: string[] = [];
  for (const lotId of i.lotIds) {
    const lot = await maybeOne<{ id: string; product_code: string; facility_id: string | null }>(tx, `SELECT l.id, l.product_code, s.facility_id FROM inventory_lots l
      JOIN storage_locations s ON s.id = l.location_id WHERE l.id = $1 AND l.company_id = $2 AND l.status = 'available' AND l.quantity > l.reserved_quantity`, [lotId, i.companyId]);
    if (!lot) throw new DomainError('NOT_FOUND', 'Lotto non disponibile');
    if (lot.product_code !== 'olive_fresh') throw new DomainError('VALIDATION_ERROR', 'In coda al frantoio vanno solo olive fresche');
    if (lot.facility_id !== i.facilityId) throw new DomainError('VALIDATION_ERROR', 'Il lotto deve essere già nel magazzino di questo stabilimento');
    const r = await tx.query<{ id: string }>(`INSERT INTO milling_queue(world_id, company_id, facility_id, lot_id, position, priority_mode, authorized_by, authorized_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) ON CONFLICT DO NOTHING RETURNING id`, [i.worldId, i.companyId, i.facilityId, lotId, ++p, i.priorityMode ?? 'manual', i.userId, i.at]);
    if (!r.rows[0]) throw new DomainError('RESOURCE_BUSY', 'Il lotto è già in coda');
    ids.push(r.rows[0].id);
  }
  const started = await dispatchMillingQueue(tx, i.worldId, i.at, i.facilityId);
  return { queued: ids, started };
}

export async function cancelQueued(tx: Tx, i: { companyId: string; queueId: string; at: Date }) {
  const r = await tx.query(`UPDATE milling_queue SET status = 'cancelled', updated_at = $3 WHERE id = $1 AND company_id = $2 AND status = 'queued'`, [i.queueId, i.companyId, i.at]);
  if (!r.rowCount) throw new DomainError('NOT_FOUND', 'Voce di coda inesistente o già avviata');
  return { cancelled: true };
}

/** Avvia i lotti in coda sulle linee libere (idempotente: un lotto avviato esce dalla coda; nessun doppio avvio). */
export async function dispatchMillingQueue(tx: Tx, worldId: string, at: Date, facilityId?: string) {
  const facs = await many<{ facility_id: string }>(tx, `SELECT DISTINCT facility_id FROM milling_queue WHERE world_id = $1 AND status = 'queued' ${facilityId ? 'AND facility_id = $2' : ''}`,
    facilityId ? [worldId, facilityId] : [worldId]);
  let started = 0;
  for (const f of facs) {
    await tx.query('SELECT id FROM facilities WHERE id = $1 FOR UPDATE', [f.facility_id]);
    const lines = await many<{ id: string }>(tx, `SELECT a.id FROM company_assets a WHERE a.facility_id = $1 AND a.status = 'installed' AND a.asset_code = ANY($2::text[])
      AND NOT EXISTS (SELECT 1 FROM operations o WHERE o.machine_id = a.id AND o.status IN ('running','blocked','paused','queued')) ORDER BY a.acquired_at, a.id`, [f.facility_id, MILL_CODES]);
    if (!lines.length) continue;
    const queue = await many<{ id: string; lot_id: string; position: number; priority_mode: string; authorized_by: string; company_id: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; quantity: string; reserved_quantity: string; status: string }>(tx,
      `SELECT q.id, q.lot_id, q.position, q.priority_mode, q.authorized_by, q.company_id, l.quality_score, l.last_quality_at, l.decay_per_hour, l.quantity, l.reserved_quantity, l.status
         FROM milling_queue q JOIN inventory_lots l ON l.id = q.lot_id WHERE q.facility_id = $1 AND q.status = 'queued' ORDER BY q.position FOR UPDATE OF q`, [f.facility_id]);
    const mode = queue[0]?.priority_mode ?? 'manual';
    const ordered = [...queue];
    // FEFO: prima i lotti che perdono qualità più in fretta; qualità: prima i migliori. Manuale: ordine di autorizzazione.
    if (mode === 'fefo') ordered.sort((a, b) => Number(b.decay_per_hour) - Number(a.decay_per_hour) || a.position - b.position);
    if (mode === 'quality') ordered.sort((a, b) => currentQuality(b, at) - currentQuality(a, at) || a.position - b.position);
    for (const line of lines) {
      let launched = false;
      while (!launched && ordered.length) {
        const q = ordered.shift()!;
        if (q.status !== 'available' || Number(q.quantity) <= Number(q.reserved_quantity)) {
          await tx.query(`UPDATE milling_queue SET status = 'dropped', last_reason = 'lotto non più disponibile', updated_at = $2 WHERE id = $1`, [q.id, at]);
          continue;
        }
        const silo = await maybeOne<{ id: string }>(tx, `SELECT s.id FROM storage_locations s WHERE s.facility_id = $1 AND s.type = 'silo'
          AND NOT EXISTS (SELECT 1 FROM inventory_lots l WHERE l.location_id = s.id AND l.status = 'available')
          AND NOT EXISTS (SELECT 1 FROM operations o WHERE o.output_location_id = s.id AND o.status IN ('running','blocked','paused','queued'))
          ORDER BY s.capacity DESC LIMIT 1`, [f.facility_id]);
        if (!silo) {
          await tx.query(`UPDATE milling_queue SET last_reason = 'nessun silos vuoto', updated_at = $2 WHERE id = $1`, [q.id, at]);
          ordered.unshift(q); break;
        }
        await tx.query('SAVEPOINT mill_queue');
        try {
          const r = await startProcess(tx, { process: 'milling', lotIds: [q.lot_id], machineId: line.id, outputLocationId: silo.id, worldId, companyId: q.company_id, userId: q.authorized_by, at });
          await tx.query('RELEASE SAVEPOINT mill_queue');
          await tx.query(`UPDATE milling_queue SET status = 'started', operation_id = $2, last_reason = null, updated_at = $3 WHERE id = $1`, [q.id, r.operationId, at]);
          started++; launched = true;
        } catch (e) {
          await tx.query('ROLLBACK TO SAVEPOINT mill_queue');
          if (!(e instanceof DomainError)) throw e;
          await tx.query(`UPDATE milling_queue SET last_reason = $2, updated_at = $3 WHERE id = $1`, [q.id, e.message.slice(0, 300), at]);
          // Errori del lotto (qualità, idoneità): fuori coda; risorse (cassa, macchina): resta in coda.
          if (e.code === 'CONTRACT_INELIGIBLE' || e.code === 'VALIDATION_ERROR') await tx.query(`UPDATE milling_queue SET status = 'dropped' WHERE id = $1`, [q.id]);
          else break;
        }
      }
    }
  }
  return started;
}

export async function listMillingQueue(q: Queryable, companyId: string, at: Date) {
  const rows = await many<{ id: string; facility_id: string; lot_id: string; position: number; priority_mode: string; status: string; last_reason: string | null; operation_id: string | null;
    quantity: string; quality_score: string; last_quality_at: Date; decay_per_hour: string; cultivar_code: string | null; authorized_at: Date }>(q,
    `SELECT q.*, l.quantity, l.quality_score, l.last_quality_at, l.decay_per_hour, l.cultivar_code FROM milling_queue q JOIN inventory_lots l ON l.id = q.lot_id
      WHERE q.company_id = $1 AND (q.status = 'queued' OR q.updated_at > $2::timestamptz - interval '24 hours') ORDER BY q.status DESC, q.position`, [companyId, at]);
  return rows.map((r) => ({ id: r.id, facilityId: r.facility_id, lotId: r.lot_id, position: r.position, priorityMode: r.priority_mode, status: r.status, reason: r.last_reason,
    operationId: r.operation_id, quantityKg: r.quantity, quality: Math.round(currentQuality(r, at) * 10) / 10, cultivarCode: r.cultivar_code, authorizedAt: new Date(r.authorized_at).toISOString() }));
}
