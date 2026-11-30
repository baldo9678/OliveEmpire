import type { BalanceRegistry } from '@olive/balance/v3522';
import { maybeOne, one, withTx, type Queryable } from '../db';
import type pg from 'pg';

/**
 * M00 — Versionamento del Balance v3.5.22 nel database. La versione è immutabile: una volta registrata con un hash,
 * lo stesso numero di versione con contenuto diverso viene rifiutato (Master §1: nuova versione, mai riscrittura).
 * Nessun mondo viene collegato qui: il bootstrap dei mondi v3.5.22 è una slice successiva (M01).
 */
export async function registerBalanceVersion(pool: pg.Pool, reg: BalanceRegistry): Promise<{ id: string; created: boolean }> {
  return withTx(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(727022)');
    const existing = await maybeOne<{ id: string; config_hash: string }>(tx, 'SELECT id, config_hash FROM balance_versions WHERE version = $1', [reg.version]);
    if (existing) {
      if (existing.config_hash !== reg.hash) {
        throw new Error(`Balance ${reg.version} già registrato con hash diverso: pubblicare una nuova versione, non riscrivere quella esistente`);
      }
      return { id: existing.id, created: false };
    }
    const row = await one<{ id: string }>(tx,
      `INSERT INTO balance_versions(version, effective_season, config_hash, config, changelog) VALUES ($1, 1, $2, $3::jsonb, $4) RETURNING id`,
      [reg.version, reg.hash, JSON.stringify(reg.document), `Balance v${reg.version} (schema ${reg.schemaVersion}) da ${reg.source.split('/').slice(-2).join('/')}; file sha256 ${reg.fileSha256}`]);
    return { id: row.id, created: true };
  });
}

/** Verifica che lo snapshot registrato coincida con il registro in uso (hash del contenuto). */
export async function assertBalanceSnapshot(q: Queryable, reg: BalanceRegistry): Promise<void> {
  const r = await maybeOne<{ config_hash: string }>(q, 'SELECT config_hash FROM balance_versions WHERE version = $1', [reg.version]);
  if (!r) throw new Error(`Balance ${reg.version} non registrato`);
  if (r.config_hash !== reg.hash) throw new Error(`Snapshot del Balance ${reg.version} diverso dal registro in uso`);
}
