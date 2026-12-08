import { barrierEventTypes, eventPriorities, type EventType } from '@olive/balance';
import { CODE_ENGINE_VERSION } from '../guards';
import type pg from 'pg';
import { maybeOne, withTx, type Queryable, type Tx } from '../db';
import { writeOutbox } from './outbox';

export interface ScheduledEventRow {
  id: string;
  world_id: string;
  company_id: string | null;
  type: EventType | (string & {});
  execute_at: Date;
  priority: number;
  is_barrier: boolean;
  payload: Record<string, unknown>;
  status: 'pending' | 'running' | 'completed' | 'dead' | 'cancelled';
  attempts: number;
  max_attempts: number;
  locked_by: string | null;
  locked_until: Date | null;
  idempotency_key: string;
}

export interface ScheduleInput {
  worldId: string;
  companyId?: string | null;
  type: EventType | (string & {});
  executeAt: Date;
  payload?: Record<string, unknown>;
  /** Chiave univoca per mondo: schedulare due volte lo stesso fatto è un no-op. */
  idempotencyKey: string;
  maxAttempts?: number;
  /**
   * Ordine e barriera espliciti (motore v3.5.22: `eventSpec` di @olive/simulation/v3522). Senza, si usano
   * priorità e barriere del catalogo legacy. Non mescolare i due schemi nello stesso mondo.
   */
  priority?: number;
  isBarrier?: boolean;
  /** Evento interno sospendibile durante la vacanza dell'azienda (3.5.22.14). */
  suspendable?: boolean;
}

/** Programma un evento. Idempotente su (world_id, idempotency_key). Restituisce l'id. */
export async function scheduleEvent(q: Queryable, e: ScheduleInput): Promise<string> {
  const priority = e.priority ?? eventPriorities[e.type as EventType];
  if (priority === undefined) throw new Error(`Tipo evento sconosciuto: ${e.type}`);
  const isBarrier = e.isBarrier ?? barrierEventTypes.includes(e.type as EventType);
  // M11-S02: un evento interno di un'azienda in vacanza nasce sospeso (riprogrammato al rientro).
  const heldBy = e.companyId && e.suspendable
    ? (await maybeOne<{ id: string }>(q, `SELECT id FROM acct_vacations WHERE company_id = $1 AND status = 'active'`, [e.companyId]))?.id ?? null : null;
  const inserted = await maybeOne<{ id: string }>(
    q,
    `INSERT INTO scheduled_events(world_id, company_id, type, execute_at, priority, is_barrier, payload, idempotency_key, max_attempts, held_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (world_id, idempotency_key) DO NOTHING
     RETURNING id`,
    [e.worldId, e.companyId ?? null, e.type, e.executeAt, priority, isBarrier,
     JSON.stringify(e.payload ?? {}), e.idempotencyKey, e.maxAttempts ?? 5, heldBy],
  );
  if (inserted) return inserted.id;
  const existing = await maybeOne<{ id: string }>(
    q,
    'SELECT id FROM scheduled_events WHERE world_id = $1 AND idempotency_key = $2',
    [e.worldId, e.idempotencyKey],
  );
  return existing!.id;
}

export interface HandlerContext {
  tx: Tx;
  event: ScheduledEventRow;
  /** Clock logico = execute_at dell'evento, mai il wall clock (§3). */
  logicalNow: Date;
  workerId: string;
}
export type EventHandler = (ctx: HandlerContext) => Promise<void>;
export type HandlerRegistry = Partial<Record<EventType | (string & {}), EventHandler>>;

/**
 * Riprende i lease scaduti (worker crashato o bloccato). Gli eventi tornano pending
 * senza perdere l'ordine logico; se i tentativi sono esauriti vanno in dead-letter.
 */
export async function reclaimExpiredLeases(pool: pg.Pool, now: Date, worldId?: string, engineVersion: string = CODE_ENGINE_VERSION): Promise<number> {
  // Con un mondo indicato (tutorial a clock virtuale) si toccano solo i suoi eventi: un clock virtuale
  // avanti nel tempo non deve mai riprendere i lease del mondo pubblico, né il contrario.
  // M01-a: solo mondi della versione di motore del processo.
  const r = await pool.query(
    `UPDATE scheduled_events
        SET status = CASE WHEN attempts >= max_attempts THEN 'dead'::event_status ELSE 'pending'::event_status END,
            locked_by = NULL, locked_until = NULL,
            last_error = coalesce(last_error, '') || ' | lease scaduto ' || $1::text
      WHERE status = 'running' AND locked_until < $1
        AND world_id IN (SELECT id FROM worlds WHERE engine_version = $2)
        AND ${worldId ? 'world_id = $3' : `world_id NOT IN (SELECT id FROM worlds WHERE kind = 'tutorial')`}`,
    worldId ? [now, engineVersion, worldId] : [now, engineVersion],
  );
  return r.rowCount ?? 0;
}

/**
 * Solo per un processo unico per database (demo a turni): gli eventi rimasti «in esecuzione» sono di una
 * simulazione interrotta (riavvio, sospensione, chiusura brusca). Il loro lease scade a un istante di gioco
 * futuro, quindi fermerebbero le barriere (prezzi, chiusura e apertura dell'annata): tornano subito in coda.
 * L'handler e il completamento sono nella stessa transazione, quindi nessun effetto viene duplicato.
 */
export async function requeueOrphanedEvents(pool: pg.Pool, engineVersion: string = CODE_ENGINE_VERSION): Promise<number> {
  const r = await pool.query(`UPDATE scheduled_events SET status = 'pending', locked_by = NULL, locked_until = NULL
    WHERE status = 'running' AND world_id IN (SELECT id FROM worlds WHERE engine_version = $1)`, [engineVersion]);
  return r.rowCount ?? 0;
}

/**
 * Prende in carico il prossimo evento dovuto in ordine (execute_at, priority, seq): a parità di istante e priorità vale l'ordine di programmazione
 * (sequenza monotona, migrazione 0047), non l'UUID casuale — riproducibilità a parità di seed e decisioni.
 * Barriere per mondo: un evento globale (chiusura/apertura annata, prezzi) non parte
 * finché esistono eventi precedenti dello stesso mondo non conclusi, e nessun evento
 * successivo parte prima di una barriera precedente (§21).
 */
export async function claimNext(
  pool: pg.Pool,
  opts: { workerId: string; now: Date; leaseSeconds: number; worldId?: string; engineVersion?: string },
): Promise<ScheduledEventRow | null> {
  const engine = opts.engineVersion ?? CODE_ENGINE_VERSION;
  return withTx(pool, async (tx) => {
    return maybeOne<ScheduledEventRow>(
      tx,
      `WITH cand AS (
         SELECT e.id
           FROM scheduled_events e
          WHERE e.status = 'pending'
            AND e.execute_at <= $1
            AND e.available_at <= $1
            AND e.held_by IS NULL
            AND e.world_id IN (SELECT id FROM worlds WHERE engine_version = $4)
            AND ${opts.worldId ? 'e.world_id = $5' : `e.world_id NOT IN (SELECT id FROM worlds WHERE kind = 'tutorial')`}
            AND NOT EXISTS (
              SELECT 1 FROM scheduled_events b
               WHERE b.world_id = e.world_id
                 AND b.status IN ('pending','running')
                 AND b.held_by IS NULL
                 AND (b.is_barrier OR e.is_barrier)
                 AND (b.execute_at, b.priority, b.seq) < (e.execute_at, e.priority, e.seq)
            )
          ORDER BY e.execute_at, e.priority, e.seq
          LIMIT 1
          FOR UPDATE SKIP LOCKED
       )
       UPDATE scheduled_events s
          SET status = 'running', attempts = s.attempts + 1, locked_by = $2,
              locked_until = $1::timestamptz + make_interval(secs => $3)
         FROM cand
        WHERE s.id = cand.id
       RETURNING s.*`,
      opts.worldId ? [opts.now, opts.workerId, opts.leaseSeconds, engine, opts.worldId] : [opts.now, opts.workerId, opts.leaseSeconds, engine],
    );
  });
}

export type ExecutionResult = 'completed' | 'retry' | 'dead' | 'lease_lost';

/**
 * Esegue un evento preso in carico: handler + completamento nella stessa transazione,
 * quindi un crash dopo il commit non può duplicare effetti, e un crash prima del commit
 * lascia l'evento recuperabile alla scadenza del lease.
 */
export async function executeClaimed(
  pool: pg.Pool,
  claimed: ScheduledEventRow,
  handlers: HandlerRegistry,
  opts: { workerId: string; now: Date },
): Promise<ExecutionResult> {
  try {
    const ok = await withTx(pool, async (tx) => {
      const ev = await maybeOne<ScheduledEventRow>(
        tx,
        `SELECT * FROM scheduled_events WHERE id = $1 AND status = 'running' AND locked_by = $2 FOR UPDATE`,
        [claimed.id, opts.workerId],
      );
      if (!ev) return false;
      const handler = handlers[ev.type];
      if (!handler) throw new Error(`Nessun handler registrato per ${ev.type}`);
      await handler({ tx, event: ev, logicalNow: new Date(ev.execute_at), workerId: opts.workerId });
      await tx.query(
        `UPDATE scheduled_events SET status = 'completed', completed_at = $2, locked_by = NULL, locked_until = NULL, last_error = NULL
          WHERE id = $1`,
        [ev.id, opts.now],
      );
      return true;
    });
    return ok ? 'completed' : 'lease_lost';
  } catch (err) {
    const message = (err as Error).message ?? String(err);
    return withTx(pool, async (tx) => {
      const ev = await maybeOne<ScheduledEventRow>(
        tx,
        `SELECT * FROM scheduled_events WHERE id = $1 AND status = 'running' AND locked_by = $2 FOR UPDATE`,
        [claimed.id, opts.workerId],
      );
      if (!ev) return 'lease_lost' as const;
      await tx.query(
        `INSERT INTO scheduler_failures(event_id, attempt, worker_id, error) VALUES ($1,$2,$3,$4)`,
        [ev.id, ev.attempts, opts.workerId, message.slice(0, 4000)],
      );
      const dead = ev.attempts >= ev.max_attempts;
      // Backoff esponenziale sul solo available_at: execute_at (ordine logico) resta invariato.
      const backoffSeconds = Math.min(300, 2 ** ev.attempts * 5);
      await tx.query(
        `UPDATE scheduled_events
            SET status = $2::event_status, locked_by = NULL, locked_until = NULL, last_error = $3,
                available_at = $4::timestamptz + make_interval(secs => $5)
          WHERE id = $1`,
        [ev.id, dead ? 'dead' : 'pending', message.slice(0, 4000), opts.now, backoffSeconds],
      );
      if (dead) {
        await writeOutbox(tx, {
          worldId: ev.world_id,
          companyId: ev.company_id,
          type: 'SCHEDULER_DEAD_LETTER',
          aggregateType: 'scheduled_event',
          aggregateId: ev.id,
          payload: { eventType: ev.type, attempts: ev.attempts, error: message.slice(0, 500) },
          actor: `worker:${opts.workerId}`,
        });
      }
      return dead ? ('dead' as const) : ('retry' as const);
    });
  }
}

/**
 * Elabora tutti gli eventi dovuti a `now`, in ordine. Usato dal worker e dai test con clock virtuale.
 */
export async function drainDue(
  pool: pg.Pool,
  handlers: HandlerRegistry,
  /** worldId: solo gli eventi di quel mondo (tutorial isolato). Senza, i mondi tutorial sono esclusi. */
  opts: { workerId: string; now: Date; leaseSeconds: number; maxEvents?: number; worldId?: string; engineVersion?: string },
): Promise<{ processed: number; results: Record<ExecutionResult, number> }> {
  await reclaimExpiredLeases(pool, opts.now, opts.worldId, opts.engineVersion ?? CODE_ENGINE_VERSION);
  const results: Record<ExecutionResult, number> = { completed: 0, retry: 0, dead: 0, lease_lost: 0 };
  let processed = 0;
  const max = opts.maxEvents ?? 10_000;
  while (processed < max) {
    const ev = await claimNext(pool, opts);
    if (!ev) break;
    const r = await executeClaimed(pool, ev, handlers, opts);
    results[r]++;
    processed++;
  }
  return { processed, results };
}

/** Stato sintetico dello scheduler per monitoraggio/healthcheck. */
export async function schedulerStats(q: Queryable, now: Date) {
  const r = await q.query<{ status: string; n: string; overdue: string }>(
    `SELECT status, count(*)::text AS n, count(*) FILTER (WHERE execute_at < $1)::text AS overdue
       FROM scheduled_events GROUP BY status`,
    [now],
  );
  return Object.fromEntries(r.rows.map((x) => [x.status, { total: Number(x.n), overdue: Number(x.overdue) }]));
}
