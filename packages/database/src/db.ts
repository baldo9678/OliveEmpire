import pg from 'pg';

// NUMERIC (oid 1700) resta stringa: nessuna conversione implicita a float (§17, §20).
pg.types.setTypeParser(1700, (v) => v);
// BIGINT/BIGSERIAL come stringa per sicurezza (seq dell'outbox).
pg.types.setTypeParser(20, (v) => v);

export type Pool = pg.Pool;
export type Tx = pg.PoolClient;
export type Queryable = pg.Pool | pg.PoolClient;

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({ connectionString, max });
  pool.on('error', (err) => {
    // Un client inattivo che fallisce non deve far cadere il processo.
    console.error('[db] idle client error', err.message);
  });
  return pool;
}

const RETRYABLE = new Set(['40001', '40P01']); // serialization_failure, deadlock_detected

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
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${opts.isolation ?? 'READ COMMITTED'}`);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      const code = (err as { code?: string }).code;
      if (code && RETRYABLE.has(code) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 20 * 2 ** attempt + Math.random() * 20));
        continue;
      }
      throw err;
    } finally {
      client.release();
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
