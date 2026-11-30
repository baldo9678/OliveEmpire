import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE_PATH, createRegistry, loadBalance } from '@olive/balance/v3522';
import { assertBalanceSnapshot, assertWorldsOnCurrentBalance, many, one, reconcile, registerBalanceVersion, type Pool } from '@olive/database';
import { freshDatabase } from './helpers';

/** M00 — versionamento del Balance v3.5.22 in balance_versions, senza effetti sui mondi legacy. PostgreSQL isolato. */
let pool: Pool;
let worldId: string;
beforeAll(async () => { ({ pool, worldId } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false })); });
afterAll(async () => pool?.end());

describe('M00: snapshot del Balance v3.5.22', () => {
  const reg = loadBalance();

  it('registrazione idempotente con hash del contenuto', async () => {
    const a = await registerBalanceVersion(pool, reg);
    const b = await registerBalanceVersion(pool, reg);
    expect(a.created).toBe(true);
    expect(b).toEqual({ id: a.id, created: false });
    const row = await one<{ version: string; config_hash: string }>(pool, 'SELECT version, config_hash FROM balance_versions WHERE id = $1', [a.id]);
    expect(row).toEqual({ version: '3.5.22', config_hash: reg.hash });
    await assertBalanceSnapshot(pool, reg);
  });

  it('lo snapshot salvato in jsonb ricostruisce lo stesso registro (stesso hash)', async () => {
    const row = await one<{ config: unknown }>(pool, `SELECT config FROM balance_versions WHERE version = '3.5.22'`);
    expect(createRegistry(row.config).hash).toBe(reg.hash);
  });

  it('stessa versione con contenuto diverso: rifiutata (versioni immutabili)', async () => {
    const d = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    d.land.fee = d.land.fee / 2;
    const altered = createRegistry(d);
    await expect(registerBalanceVersion(pool, altered)).rejects.toThrow(/hash diverso/);
    await expect(assertBalanceSnapshot(pool, altered)).rejects.toThrow(/diverso/);
    const n = await many(pool, `SELECT 1 FROM balance_versions WHERE version = '3.5.22'`);
    expect(n.length).toBe(1);
  });

  it('registrazioni concorrenti producono una sola riga', async () => {
    await pool.query(`DELETE FROM balance_versions WHERE version = '3.5.22'`);
    const r = await Promise.all([registerBalanceVersion(pool, reg), registerBalanceVersion(pool, reg), registerBalanceVersion(pool, reg)]);
    expect(r.filter((x) => x.created).length).toBe(1);
    expect(new Set(r.map((x) => x.id)).size).toBe(1);
  });

  it('i mondi legacy restano sul proprio catalogo e in quadratura', async () => {
    await assertWorldsOnCurrentBalance(pool);
    const w = await one<{ version: string; engine_version: string }>(pool,
      'SELECT b.version, w.engine_version FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.id = $1', [worldId]);
    expect(w.engine_version).toBe('legacy');
    expect(w.version).not.toBe('3.5.22');
    const companies = await many<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1', [worldId]);
    for (const c of companies) expect((await reconcile(pool, c.id)).ok).toBe(true);
  });
});
