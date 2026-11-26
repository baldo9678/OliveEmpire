import { premiumCalendar } from '@olive/balance';
import { DomainError, type ErrorCode } from '@olive/shared';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { currentPlan } from './auth';
import { quoteProcess, startProcess, type ProcessRequest } from './industry';
import { notify, writeOutbox } from './outbox';
import { quoteFarmTask, startFarmTask } from './operations';
import { scheduleEvent } from './scheduler';

/**
 * Calendario premium (§4): stesse azioni del base, prenotate a data e ora entro 14 giorni reali.
 * All'avvio il server rivaluta fondi, spazio, input, macchine e abilitazioni; se manca qualcosa
 * l'avvio va in `blocked` senza consumi e con avviso, senza nuovi tentativi automatici.
 * Se il premium è scaduto prima dell'avvio, l'evento è sospeso (I del manuale, da confermare).
 */

type FarmRequest = Parameters<typeof quoteFarmTask>[3];
export interface LotSelector { locationId: string; productCode: string; categoryCodes?: string[] }
export type ScheduledRequest =
  | { kind: 'farm_task'; request: FarmRequest }
  | { kind: 'process'; request: Omit<ProcessRequest, 'lotIds'> & { lotIds?: string[]; lotSelector?: LotSelector } };

const LABELS: Record<string, string> = { pruning: 'Potatura', fertilization: 'Concimazione', treatment: 'Trattamento', mulching: 'Trinciatura', irrigation: 'Irrigazione', monitoring: 'Sopralluogo', harvest: 'Raccolta' };
const SOFT = new Set(['NO_STOCK', 'INSUFFICIENT_FUNDS', 'RESOURCE_BUSY', 'NO_CAPACITY']);

async function resolveLots(q: Queryable, companyId: string, r: { lotIds?: string[]; lotSelector?: LotSelector; containerIds?: string[]; process?: string }): Promise<string[]> {
  if (r.lotIds?.length) return r.lotIds;
  // v3.1: le fasi in contenitore lavorano i contenitori indicati (il contenuto si fotografa all'avvio).
  if (r.containerIds?.length && !r.lotSelector) return [];
  if (!r.lotSelector) throw new DomainError('VALIDATION_ERROR', 'Indica i lotti o l’ubicazione da cui prelevare');
  const s = r.lotSelector;
  const rows = await many<{ id: string }>(q,
    `SELECT id FROM inventory_lots WHERE company_id = $1 AND location_id = $2 AND product_code = $3 AND status = 'available' AND quantity > reserved_quantity
       ${s.categoryCodes?.length ? 'AND category_code = ANY($4::text[])' : ''} ORDER BY produced_at LIMIT 20`,
    s.categoryCodes?.length ? [companyId, s.locationId, s.productCode, s.categoryCodes] : [companyId, s.locationId, s.productCode]);
  if (rows.length === 0) throw new DomainError('NO_STOCK', 'Nessun lotto disponibile nell’ubicazione indicata');
  return rows.map((x) => x.id);
}

async function preview(q: Queryable, worldId: string, companyId: string, s: ScheduledRequest, startAt: Date) {
  if (s.kind === 'farm_task') {
    const qq = await quoteFarmTask(q, worldId, companyId, s.request, startAt);
    if (qq.blocking) throw new DomainError(qq.blocking.code as ErrorCode, qq.blocking.message);
    return { label: `${LABELS[qq.type] ?? qq.type} (${qq.quantity.toLocaleString('it-IT')} ${qq.unit})`, estimate: qq.estimate, durationSeconds: qq.durationSeconds, resource: `orchard:${s.request.orchardId}` };
  }
  const lotIds = await resolveLots(q, companyId, s.request);
  const qq = await quoteProcess(q, companyId, { ...s.request, lotIds }, startAt);
  return { label: `${qq.name} (${qq.quantity.toLocaleString('it-IT')} ${qq.unit === 'unit' ? 'pz' : qq.unit})`, estimate: qq.estimate, durationSeconds: qq.durationSeconds,
    resource: s.request.machineId ? `machine:${s.request.machineId}` : null };
}

export async function scheduleOperation(tx: Tx, i: { worldId: string; companyId: string; userId: string; at: Date; startAt: Date; label?: string } & ScheduledRequest) {
  if ((await currentPlan(tx, i.userId, i.at)) !== 'premium') throw new DomainError('PREMIUM_REQUIRED', 'La programmazione anticipata è riservata agli account premium');
  const horizon = i.at.getTime() + premiumCalendar.horizonDays * 86_400_000;
  if (i.startAt.getTime() <= i.at.getTime()) throw new DomainError('VALIDATION_ERROR', 'La data di avvio deve essere futura');
  if (i.startAt.getTime() > horizon) throw new DomainError('VALIDATION_ERROR', `Si programma al massimo ${premiumCalendar.horizonDays} giorni avanti`);
  const warnings: string[] = [];
  let pv: Awaited<ReturnType<typeof preview>> | null = null;
  try {
    pv = await preview(tx, i.worldId, i.companyId, i, i.startAt);
  } catch (e) {
    if (e instanceof DomainError && SOFT.has(e.code)) warnings.push(`Oggi non avviabile (${e.message}): il server ricontrolla all’avvio.`);
    else throw e;
  }
  // Conflitti: altre programmazioni sulla stessa risorsa nella stessa finestra, operazioni già attive.
  const resource = i.kind === 'farm_task' ? i.request.orchardId : i.request.machineId;
  if (resource) {
    const field = i.kind === 'farm_task' ? 'orchardId' : 'machineId';
    const others = await many<{ label: string; start_at: Date }>(tx,
      `SELECT label, start_at FROM scheduled_operations WHERE company_id = $1 AND status = 'scheduled' AND request->>'${field}' = $2
         AND start_at BETWEEN $3 AND $4`, [i.companyId, resource, new Date(i.startAt.getTime() - 12 * 3600_000), new Date(i.startAt.getTime() + 12 * 3600_000)]);
    for (const o of others) warnings.push(`Possibile conflitto con «${o.label}» programmata ${new Date(o.start_at).toISOString()}.`);
    const active = await maybeOne<{ expected_end_at: Date }>(tx,
      `SELECT expected_end_at FROM operations WHERE ${i.kind === 'farm_task' ? 'orchard_id' : 'machine_id'} = $1 AND status IN ('running','blocked') AND expected_end_at > $2 LIMIT 1`,
      [resource, i.startAt]);
    if (active) warnings.push(`La risorsa è impegnata fino a ${new Date(active.expected_end_at).toISOString()}: all’avvio risulterà occupata.`);
  }
  const label = i.label ?? pv?.label ?? (i.kind === 'farm_task' ? i.request.type : i.request.process);
  const row = await one<{ id: string }>(tx,
    `INSERT INTO scheduled_operations(world_id, company_id, user_id, kind, label, request, start_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
    [i.worldId, i.companyId, i.userId, i.kind, label, JSON.stringify(i.request), i.startAt, i.at]);
  await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'SCHEDULED_START', executeAt: i.startAt, payload: { scheduledId: row.id },
    idempotencyKey: `scheduled-start:${row.id}` });
  return { scheduledId: row.id, startAt: i.startAt.toISOString(), label, estimate: pv?.estimate ?? null, durationSeconds: pv?.durationSeconds ?? null, warnings };
}

export async function cancelScheduled(tx: Tx, i: { companyId: string; id: string; at: Date }) {
  const r = await maybeOne<{ id: string }>(tx, `UPDATE scheduled_operations SET status = 'cancelled', updated_at = $3 WHERE id = $1 AND company_id = $2 AND status = 'scheduled' RETURNING id`,
    [i.id, i.companyId, i.at]);
  if (!r) throw new DomainError('NOT_FOUND', 'Programmazione inesistente o già eseguita');
  return { status: 'cancelled' };
}

/** SCHEDULED_START: avvio programmato con validazione completa al momento dell'esecuzione. */
export async function runScheduledStart(tx: Tx, id: string, at: Date) {
  const s = await maybeOne<{ id: string; world_id: string; company_id: string; user_id: string; kind: 'farm_task' | 'process'; label: string; request: Record<string, unknown>; status: string }>(tx,
    'SELECT * FROM scheduled_operations WHERE id = $1 FOR UPDATE', [id]);
  if (!s || s.status !== 'scheduled') return;
  const set = async (status: string, reason: string | null, operationId: string | null = null) =>
    tx.query('UPDATE scheduled_operations SET status = $2::scheduled_op_status, blocked_reason = $3, operation_id = $4, updated_at = $5 WHERE id = $1', [id, status, reason, operationId, at]);
  if ((await currentPlan(tx, s.user_id, at)) !== 'premium') {
    await set('suspended', 'Premium scaduto prima dell’avvio');
    await notify(tx, { worldId: s.world_id, companyId: s.company_id, type: 'SCHEDULE_SUSPENDED', message: `Avvio programmato «${s.label}» sospeso: il premium non è più attivo.` });
    return;
  }
  await tx.query('SAVEPOINT scheduled_start');
  try {
    let operationId: string;
    if (s.kind === 'farm_task') {
      const r = await startFarmTask(tx, { ...(s.request as unknown as FarmRequest), worldId: s.world_id, companyId: s.company_id, userId: s.user_id, at });
      operationId = r.operationId;
    } else {
      const req = s.request as ScheduledRequest['request'] & { lotSelector?: LotSelector; lotIds?: string[] };
      const lotIds = await resolveLots(tx, s.company_id, req as { lotIds?: string[]; lotSelector?: LotSelector; containerIds?: string[] });
      const r = await startProcess(tx, { ...(req as Omit<ProcessRequest, 'lotIds'>), lotIds, worldId: s.world_id, companyId: s.company_id, userId: s.user_id, at });
      operationId = r.operationId;
    }
    await tx.query('RELEASE SAVEPOINT scheduled_start');
    await set('started', null, operationId);
    await writeOutbox(tx, { worldId: s.world_id, companyId: s.company_id, type: 'SCHEDULE_STARTED', aggregateType: 'scheduled_operation', aggregateId: id,
      payload: { operationId }, actor: `user:${s.user_id}` });
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    await tx.query('ROLLBACK TO SAVEPOINT scheduled_start');
    await set('blocked', `${e.code}: ${e.message}`);
    await notify(tx, { worldId: s.world_id, companyId: s.company_id, type: 'SCHEDULE_BLOCKED', message: `Avvio programmato «${s.label}» bloccato: ${e.message}. Nessun costo addebitato.` });
    await writeOutbox(tx, { worldId: s.world_id, companyId: s.company_id, type: 'SCHEDULE_BLOCKED', aggregateType: 'scheduled_operation', aggregateId: id,
      payload: { code: e.code, message: e.message }, actor: 'system:scheduler' });
  }
}

export async function listCalendar(q: Queryable, companyId: string) {
  const rows = await many<{ id: string; kind: string; label: string; request: Record<string, unknown>; start_at: Date; status: string; blocked_reason: string | null; operation_id: string | null }>(q,
    `SELECT id, kind, label, request, start_at, status, blocked_reason, operation_id FROM scheduled_operations WHERE company_id = $1 ORDER BY start_at DESC LIMIT 200`, [companyId]);
  return rows.map((r) => ({ id: r.id, kind: r.kind, label: r.label, request: r.request, startAt: new Date(r.start_at).toISOString(), status: r.status,
    blockedReason: r.blocked_reason, operationId: r.operation_id }));
}
