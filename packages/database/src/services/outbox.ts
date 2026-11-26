import type { Queryable } from '../db';

export interface OutboxInput {
  worldId: string;
  companyId?: string | null;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  actor: string;
}

/** Scrive l'evento nell'outbox nella stessa transazione del cambiamento di dominio (§19). */
export async function writeOutbox(q: Queryable, e: OutboxInput): Promise<void> {
  await q.query(
    `INSERT INTO outbox(world_id, company_id, type, aggregate_type, aggregate_id, payload, actor)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [e.worldId, e.companyId ?? null, e.type, e.aggregateType, e.aggregateId, JSON.stringify(e.payload), e.actor],
  );
}

export async function notify(
  q: Queryable,
  n: { worldId: string; companyId?: string | null; userId?: string | null; type: string; message: string; payload?: Record<string, unknown> },
): Promise<void> {
  await q.query(
    `INSERT INTO notifications(world_id, company_id, user_id, type, message, payload) VALUES ($1,$2,$3,$4,$5,$6)`,
    [n.worldId, n.companyId ?? null, n.userId ?? null, n.type, n.message, JSON.stringify(n.payload ?? {})],
  );
}
