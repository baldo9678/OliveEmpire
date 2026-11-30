import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { assertMayResetSchema, assertMayWriteSchema, poolConnectionString } from './guards';

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/**
 * Runner di migrazioni SQL riproducibili. Ogni file è applicato una volta, in ordine
 * lessicografico, dentro una transazione; il checksum impedisce modifiche silenziose
 * a migrazioni già applicate.
 */
export async function migrate(pool: pg.Pool, log: (m: string) => void = console.log): Promise<string[]> {
  // M01-a: nessuna migrazione su un database remoto senza autorizzazione esplicita (OLIVE_DB_AUTHORIZED).
  assertMayWriteSchema(poolConnectionString(pool), 'Migrazione');
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    // Lock advisory: due processi non migrano in parallelo.
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const done = new Map(
      (await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations')).rows.map(
        (r) => [r.name, r.checksum],
      ),
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const prev = done.get(file);
      if (prev) {
        if (prev !== checksum) throw new Error(`Migrazione ${file} modificata dopo l'applicazione`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(name, checksum) VALUES ($1,$2)', [file, checksum]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Migrazione ${file} fallita: ${(e as Error).message}`);
      }
      applied.push(file);
      log(`[migrate] applicata ${file}`);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => undefined);
    client.release();
  }
  return applied;
}

/** Elimina tutto lo schema pubblico. Solo sviluppo/test. */
export async function resetSchema(pool: pg.Pool): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('reset vietato in produzione');
  assertMayResetSchema(poolConnectionString(pool));
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
}

export interface MigrationStatus {
  applied: { name: string; checksum: string }[];
  pending: string[];
  /** Migrazioni applicate il cui file è cambiato (il runner si rifiuterebbe di procedere). */
  modified: string[];
}

/** Stato delle migrazioni in sola lettura: non crea tabelle e non applica nulla. */
export async function migrationStatus(pool: pg.Pool): Promise<MigrationStatus> {
  const exists = await pool.query<{ t: string | null }>(`SELECT to_regclass('public.schema_migrations')::text AS t`);
  const applied = exists.rows[0]?.t
    ? (await pool.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations ORDER BY name')).rows
    : [];
  const done = new Map(applied.map((r) => [r.name, r.checksum]));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const pending: string[] = [];
  const modified: string[] = [];
  for (const file of files) {
    const checksum = createHash('sha256').update(await readFile(join(MIGRATIONS_DIR, file), 'utf8')).digest('hex');
    const prev = done.get(file);
    if (!prev) pending.push(file);
    else if (prev !== checksum) modified.push(file);
  }
  return { applied, pending, modified };
}
