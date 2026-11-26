import { createHash } from 'node:crypto';
import { stableStringify } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { maybeOne, one, type Tx } from '../db';

export function requestHash(body: unknown): string {
  return createHash('sha256').update(stableStringify(body ?? null)).digest('hex');
}

export interface IdempotentResult<T> {
  statusCode: number;
  body: T;
  replayed: boolean;
}

/**
 * Esegue un comando mutante al più una volta per (actor, command, key), nella stessa
 * transazione del comando (§19). Una richiesta concorrente con la stessa chiave attende
 * il commit della prima e ne restituisce il risultato. Stessa chiave con payload diverso → 409.
 */
export async function runIdempotent<T>(
  tx: Tx,
  input: { actorId: string; command: string; key: string; body: unknown },
  fn: () => Promise<{ statusCode: number; body: T }>,
): Promise<IdempotentResult<T>> {
  const hash = requestHash(input.body);
  const claimed = await maybeOne<{ id: string }>(
    tx,
    `INSERT INTO idempotency_requests(actor_id, command, key, request_hash)
     VALUES ($1,$2,$3,$4) ON CONFLICT (actor_id, command, key) DO NOTHING RETURNING id`,
    [input.actorId, input.command, input.key, hash],
  );
  if (!claimed) {
    const prev = await one<{ request_hash: string; status_code: number | null; response: T | null }>(
      tx,
      `SELECT request_hash, status_code, response FROM idempotency_requests
        WHERE actor_id = $1 AND command = $2 AND key = $3 FOR UPDATE`,
      [input.actorId, input.command, input.key],
    );
    if (prev.request_hash !== hash) {
      throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave di idempotenza già usata con una richiesta diversa');
    }
    if (prev.status_code === null) {
      throw new DomainError('RESOURCE_BUSY', 'Richiesta con la stessa chiave ancora in elaborazione');
    }
    return { statusCode: prev.status_code, body: prev.response as T, replayed: true };
  }
  const result = await fn();
  await tx.query(`UPDATE idempotency_requests SET status_code = $2, response = $3 WHERE id = $1`, [
    claimed.id,
    result.statusCode,
    JSON.stringify(result.body),
  ]);
  return { ...result, replayed: false };
}
