import pg from 'pg';

// NUMERIC (oid 1700) resta stringa: nessuna conversione implicita a float (§17, §20).
pg.types.setTypeParser(1700, (v) => v);
// BIGINT/BIGSERIAL come stringa per sicurezza (seq dell'outbox).
pg.types.setTypeParser(20, (v) => v);

export type Pool = pg.Pool;
export type Tx = pg.PoolClient;
export type Queryable = pg.Pool | pg.PoolClient;

export interface PoolOptions {
  /** Tempo massimo di una singola istruzione lato server (ms). */
  statementTimeoutMs?: number;
  /** Tempo massimo di attesa di una risposta lato client (ms): una connessione caduta senza errore non blocca per sempre. */
  queryTimeoutMs?: number;
}

export function createPool(connectionString: string, max = 10, opts: PoolOptions = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString, max,
    // Database remoti (Neon, proxy di Render): keep-alive TCP e attese limitate, così una connessione
    // persa in silenzio diventa un errore gestito invece di un'attesa infinita.
    keepAlive: true, keepAliveInitialDelayMillis: 10_000, connectionTimeoutMillis: 30_000, idleTimeoutMillis: 60_000,
    ...(opts.statementTimeoutMs ? { statement_timeout: opts.statementTimeoutMs, idle_in_transaction_session_timeout: opts.statementTimeoutMs * 2 } : {}),
    ...(opts.queryTimeoutMs ? { query_timeout: opts.queryTimeoutMs } : {}),
  });
  pool.on('error', (err) => {
    // Un client inattivo che fallisce non deve far cadere il processo.
    console.error('[db] idle client error', err.message);
  });
  return pool;
}

const RETRYABLE = new Set(['40001', '40P01']); // serialization_failure, deadlock_detected

/** Errori di connessione (rete, server chiuso, timeout del client): il client non è più riutilizzabile. */
export function isConnectionError(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  if (e?.code && (e.code.startsWith('08') || e.code === '57P01' || e.code === '57P02' || e.code === '57P03' || ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNREFUSED'].includes(e.code))) return true;
  return /Connection terminated|connection timeout|Query read timeout|Client has encountered a connection error|terminating connection/i.test(e?.message ?? '');
}

/**
 * Esegue `fn` in una transazione. Retry automatico su deadlock/serializzazione
 * (§21: "retry deadlock/serialization"). `fn` deve essere idempotente rispetto ai retry
 * perché ogni tentativo riparte da zero (rollback completo).
 */
export async function withTx<T>(
  pool: pg.Pool,
  fn: (tx: Tx) => Promise<T>,
  opts: { isolation?: 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE'; retries?: number } = {},
): Promise<T> {
  const retries = opts.retries ?? 3;
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    let broken: Error | undefined;
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${opts.isolation ?? 'READ COMMITTED'}`);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      const code = (err as { code?: string }).code;
      // Connessione persa o timeout del client: il client va distrutto, non rimesso nel pool.
      if (isConnectionError(err)) broken = err as Error;
      await client.query('ROLLBACK').catch((e: Error) => { broken ??= e; });
      if (code && RETRYABLE.has(code) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 20 * 2 ** attempt + Math.random() * 20));
        continue;
      }
      throw err;
    } finally {
      client.release(broken);
    }
  }
}

export async function one<T>(q: Queryable, sql: string, params: unknown[] = []): Promise<T> {
  const r = await q.query(sql, params);
  if (r.rowCount !== 1) throw new Error(`atteso 1 risultato, ottenuti ${r.rowCount}: ${sql.slice(0, 80)}`);
  return r.rows[0] as T;
}

export async function maybeOne<T>(q: Queryable, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await q.query(sql, params);
  return (r.rows[0] as T | undefined) ?? null;
}

export async function many<T>(q: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await q.query(sql, params);
  return r.rows as T[];
}
