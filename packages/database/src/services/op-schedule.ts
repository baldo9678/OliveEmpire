import { nextTickAt } from '@olive/simulation';
import type { Tx } from '../db';
import { scheduleEvent } from './scheduler';

export function tickKey(opId: string, anchorMs: number, interval: number) {
  return `op:${opId}:${anchorMs}:${interval}`;
}

/** Programma il tick `interval` di un'operazione: ogni 20 min dall'ancora, l'ultimo esattamente alla fine. */
export async function scheduleTick(
  tx: Tx, op: { id: string; world_id: string; company_id: string; anchor_at: Date; expected_end_at: Date; anchor_interval: number }, interval: number,
) {
  const anchor = new Date(op.anchor_at).getTime();
  const at = nextTickAt(anchor, interval - op.anchor_interval, new Date(op.expected_end_at).getTime());
  await scheduleEvent(tx, {
    worldId: op.world_id, companyId: op.company_id, type: 'OPERATION_OUTPUT_TICK', executeAt: new Date(at),
    payload: { operationId: op.id, anchorMs: anchor, interval }, idempotencyKey: tickKey(op.id, anchor, interval),
  });
}
