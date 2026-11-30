import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE_PATH, createRegistry, loadBalance } from '@olive/balance/v3522';
import { cultivarOperationWindows, irrigationInstallPlan, RECOVERED_OFFSET_WEIGHTS, starterGrantOptions } from '@olive/simulation/v3522';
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
    expect(row).toEqual({ version: '3.5.22.2', config_hash: reg.hash });
    await assertBalanceSnapshot(pool, reg);
  });

  it('lo snapshot salvato in jsonb ricostruisce lo stesso registro (stesso hash)', async () => {
    const row = await one<{ config: unknown }>(pool, `SELECT config FROM balance_versions WHERE version = '3.5.22.2'`);
    expect(createRegistry(row.config).hash).toBe(reg.hash);
  });

  it('stessa versione con contenuto diverso: rifiutata (versioni immutabili)', async () => {
    const d = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    d.land.fee = d.land.fee / 2;
    const altered = createRegistry(d);
    await expect(registerBalanceVersion(pool, altered)).rejects.toThrow(/hash diverso/);
    await expect(assertBalanceSnapshot(pool, altered)).rejects.toThrow(/diverso/);
    const n = await many(pool, `SELECT 1 FROM balance_versions WHERE version = '3.5.22.2'`);
    expect(n.length).toBe(1);
  });

  it('registrazioni concorrenti producono una sola riga', async () => {
    await pool.query(`DELETE FROM balance_versions WHERE version = '3.5.22.2'`);
    const r = await Promise.all([registerBalanceVersion(pool, reg), registerBalanceVersion(pool, reg), registerBalanceVersion(pool, reg)]);
    expect(r.filter((x) => x.created).length).toBe(1);
    expect(new Set(r.map((x) => x.id)).size).toBe(1);
  });

  it('la release 3.5.22 archiviata resta immutabile, coesiste con la 3.5.22.1 e si carica solo come snapshot di un mondo', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.sha256-6f145661.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('6f145661763528aa23f4727c8ac67fdf69ba15f8154db3c293943c7e8ab9ed73');
    const raw = JSON.parse(bytes.toString('utf8'));
    // come registro corrente la versione storica è rifiutata; come snapshot di un mondo è leggibile
    expect(() => createRegistry(raw)).toThrow(/non supportata/);
    const old = createRegistry(raw, 'archivio', '', { allowHistorical: true });
    expect(old.version).toBe('3.5.22');
    expect(old.pending.length).toBe(26);
    expect(old.isPending('agriculture.irrigation.installation_h')).toBe(true);
    // lo snapshot storico non decide nulla di ciò che non conteneva: nessuna età inventata, nessun tempo inventato
    expect(starterGrantOptions(old)).toEqual([]);
    expect(() => irrigationInstallPlan(old, 10)).toThrow();
    await pool.query('DELETE FROM balance_versions WHERE version = $1', ['3.5.22']);
    await pool.query(`INSERT INTO balance_versions(version, effective_season, config_hash, config, changelog) VALUES ('3.5.22', 1, $1, $2::jsonb, 'archivio')`, [old.hash, JSON.stringify(raw)]);
    const current = await registerBalanceVersion(pool, reg);
    const rows = await many<{ version: string; config_hash: string }>(pool, `SELECT version, config_hash FROM balance_versions WHERE version IN ('3.5.22','3.5.22.2') ORDER BY version`);
    expect(rows).toEqual([{ version: '3.5.22', config_hash: old.hash }, { version: '3.5.22.2', config_hash: reg.hash }]);
    expect(old.hash).not.toBe(reg.hash);
    expect(current.id).toBeTruthy();
  });

  it('la release 3.5.22.1 archiviata resta immutabile; i pesi recuperati del 3.5.22.2 producono le stesse finestre (DEC-028)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.1.sha256-c82ae912.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('c82ae912bf9345e0519ddb59332dd8d5d702eaa96c02b863e59cc556780b179d');
    const old = createRegistry(JSON.parse(bytes.toString('utf8')), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, old.isPending('agriculture.cumulative_scheduler')]).toEqual(['3.5.22.1', 25, true]);
    expect(reg.isPending('agriculture.cumulative_scheduler')).toBe(false);
    for (const c of Object.keys(reg.document.cultivars)) expect(cultivarOperationWindows(old, c)).toEqual(cultivarOperationWindows(reg, c));
    expect(reg.param('agriculture.phenology_offset_weights.passes')).toEqual(RECOVERED_OFFSET_WEIGHTS);
  });

  it('i mondi legacy restano sul proprio catalogo e in quadratura', async () => {
    await assertWorldsOnCurrentBalance(pool);
    const w = await one<{ version: string; engine_version: string }>(pool,
      'SELECT b.version, w.engine_version FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.id = $1', [worldId]);
    expect(w.engine_version).toBe('legacy');
    expect(w.version).not.toBe('3.5.22.2');
    const companies = await many<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1', [worldId]);
    for (const c of companies) expect((await reconcile(pool, c.id)).ok).toBe(true);
  });
});
