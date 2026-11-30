import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CODE_ENGINE_VERSION, V3522_ENGINE_VERSION, createInitialCompany, createPool, drainDue, ensureRecurringForAllWorlds, ensureWorld,
  many, migrate, migrationStatus, one, reconcile, registerUser, requeueOrphanedEvents, resetSchema, scheduleEvent,
  upgradeWorldsToCurrentBalance, withTx, type HandlerRegistry, type Pool,
} from '@olive/database';
import { Worker } from '@olive/worker';
import { WORLD_NAME, freshDatabase, testApp, testClock } from './helpers';

/**
 * M01-a — salvaguardie: migrazione 0029, isolamento dei mondi per versione di motore, guardie sui database,
 * nessuna regressione su idempotenza e quadratura dell'infrastruttura conservata. Solo PostgreSQL isolato.
 */
let pool: Pool;
let legacyWorld: string;
let newWorld: string;
let epoch: Date;
const NEW_NAME = 'Mondo v3.5.22 (isolamento)';

beforeAll(async () => {
  ({ pool, worldId: legacyWorld, epoch } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  // Mondo del nuovo motore creato a mano: in questa fase il codice v3.5.22 non ha ancora un proprio bootstrap.
  ({ id: newWorld } = await one<{ id: string }>(pool,
    `INSERT INTO worlds(name, epoch_at, tax_rate, balance_version_id, seed, clock_mode, kind, engine_version)
     SELECT $1, epoch_at, tax_rate, balance_version_id, 'iso', clock_mode, 'public', $2 FROM worlds WHERE id = $3 RETURNING id`,
    [NEW_NAME, V3522_ENGINE_VERSION, legacyWorld]));
});
afterAll(async () => pool?.end());

describe('M01-a: migrazione 0029 engine_version', () => {
  it('stato delle migrazioni: tutte applicate, nessuna in sospeso o modificata; rilancio idempotente', async () => {
    const st = await migrationStatus(pool);
    expect(st.pending).toEqual([]);
    expect(st.modified).toEqual([]);
    expect(st.applied.map((a) => a.name)).toContain('0029_engine_version.sql');
    expect(await migrate(pool, () => undefined)).toEqual([]);
  });
  it('i mondi creati dal codice legacy restano sul motore legacy', async () => {
    const w = await one<{ engine_version: string }>(pool, 'SELECT engine_version FROM worlds WHERE id = $1', [legacyWorld]);
    expect(w.engine_version).toBe(CODE_ENGINE_VERSION);
    expect(CODE_ENGINE_VERSION).toBe('legacy');
  });
  it('la versione di motore di un mondo non cambia per UPDATE e rispetta il formato', async () => {
    await expect(pool.query(`UPDATE worlds SET engine_version = '3.5.22' WHERE id = $1`, [legacyWorld])).rejects.toThrow(/non modificabile/);
    await expect(pool.query(`UPDATE worlds SET engine_version = 'legacy' WHERE id = $1`, [newWorld])).rejects.toThrow(/non modificabile/);
    await expect(pool.query(`INSERT INTO worlds(name, epoch_at, tax_rate, balance_version_id, seed, engine_version)
      SELECT 'x', epoch_at, tax_rate, balance_version_id, 'x', 'v3' FROM worlds WHERE id = $1`, [legacyWorld])).rejects.toThrow(/engine_version_format/);
  });
});

describe('M01-a: isolamento dei mondi per versione di motore', () => {
  const seen: string[] = [];
  const handlers: HandlerRegistry = { SCHEDULED_START: async ({ event }) => { seen.push(event.world_id); } };

  it('il worker legacy elabora solo i mondi legacy; quello del nuovo motore solo i propri', async () => {
    const at = new Date(epoch.getTime() + 60_000);
    for (const w of [legacyWorld, newWorld]) {
      await scheduleEvent(pool, { worldId: w, type: 'SCHEDULED_START', executeAt: at, idempotencyKey: `iso-${w}` });
    }
    const now = new Date(epoch.getTime() + 3600_000);
    await drainDue(pool, handlers, { workerId: 'legacy', now, leaseSeconds: 30 });
    expect(seen).toEqual([legacyWorld]);
    const pendingNew = await many(pool, `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND status = 'pending'`, [newWorld]);
    expect(pendingNew.length).toBe(1);
    await drainDue(pool, handlers, { workerId: 'v3522', now, leaseSeconds: 30, engineVersion: V3522_ENGINE_VERSION });
    expect(seen).toEqual([legacyWorld, newWorld]);
  });

  it('lease scaduti e eventi orfani di un altro motore non vengono ripresi', async () => {
    const at = new Date(epoch.getTime() + 120_000);
    const id = await scheduleEvent(pool, { worldId: newWorld, type: 'SCHEDULED_START', executeAt: at, idempotencyKey: 'iso-lease' });
    await pool.query(`UPDATE scheduled_events SET status = 'running', locked_by = 'v3522', locked_until = $2 WHERE id = $1`,
      [id, new Date(epoch.getTime() + 130_000)]);
    await drainDue(pool, handlers, { workerId: 'legacy', now: new Date(epoch.getTime() + 3600_000), leaseSeconds: 30 });
    expect(await requeueOrphanedEvents(pool)).toBe(0);
    const ev = await one<{ status: string; locked_by: string }>(pool, 'SELECT status, locked_by FROM scheduled_events WHERE id = $1', [id]);
    expect(ev).toEqual({ status: 'running', locked_by: 'v3522' });
  });

  it('le catene periodiche legacy non vengono create sui mondi del nuovo motore', async () => {
    await ensureRecurringForAllWorlds(pool, new Date(epoch.getTime() + 60_000));
    const legacyN = await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM scheduled_events WHERE world_id = $1 AND type <> 'SCHEDULED_START'`, [legacyWorld]);
    const newN = await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM scheduled_events WHERE world_id = $1 AND type <> 'SCHEDULED_START'`, [newWorld]);
    expect(legacyN.n).toBeGreaterThan(0);
    expect(newN.n).toBe(0);
  });

  it('il worker con handler legacy rifiuta di servire un altro motore', () => {
    const base = { pool, clock: testClock(epoch), workerId: 'w', pollMs: 10, leaseSeconds: 30 };
    expect(() => new Worker({ ...base, engineVersion: V3522_ENGINE_VERSION })).toThrow(/non può elaborare/);
    expect(() => new Worker(base)).not.toThrow();
  });

  it('ensureWorld legacy non adotta un mondo del nuovo motore; l\'API legacy non lo serve', async () => {
    await expect(ensureWorld(pool, { name: NEW_NAME, epochAt: epoch, seed: 'x', now: epoch })).rejects.toThrow(/motore 3\.5\.22/);
    const { configFromEnv, buildApp } = await import('@olive/api');
    const config = { ...configFromEnv({ NODE_ENV: 'test' }), defaultWorldName: NEW_NAME };
    await expect(buildApp({ pool, clock: testClock(epoch), config, disableOutboxPolling: true })).rejects.toThrow(/motore 3\.5\.22/);
  });

  it('l\'upgrade esplicito del catalogo ignora i mondi del nuovo motore e non avviene all\'avvio dell\'API', async () => {
    const before = await one<{ n: number }>(pool, 'SELECT count(*)::int AS n FROM world_balance_upgrades');
    const { app } = await testApp(pool, testClock(epoch));
    await app.close();
    expect(await upgradeWorldsToCurrentBalance(pool)).toBe(0);
    const after = await one<{ n: number }>(pool, 'SELECT count(*)::int AS n FROM world_balance_upgrades');
    expect(after.n).toBe(before.n);
  });
});

describe('M01-a: guardie sui database (nessuna connessione verso host remoti)', () => {
  const remote = createPool('postgresql://u:p@ep-guard-check.example.invalid/neondb', 1);
  afterAll(async () => remote.end());
  it('migrate, reset e upgrade rifiutano un database remoto non autorizzato prima di connettersi', async () => {
    await expect(migrate(remote, () => undefined)).rejects.toThrow(/OLIVE_DB_AUTHORIZED=neondb/);
    await expect(resetSchema(remote)).rejects.toThrow(/Reset rifiutato/);
    await expect(upgradeWorldsToCurrentBalance(remote)).rejects.toThrow(/OLIVE_DB_AUTHORIZED/);
    expect(remote.totalCount).toBe(0);
  });
});

describe('M01-a: infrastrutture conservate (regressione)', () => {
  it('idempotenza HTTP e quadratura contabile invariate nel mondo legacy', async () => {
    const { app } = await testApp(pool, testClock(new Date(epoch.getTime() + 60_000)));
    try {
      const reg = await app.inject({ method: 'POST', url: '/api/v1/auth/register',
        payload: { email: `m01a.${Date.now()}@example.test`, password: 'password-sicura-123', displayName: 'M01a', timezone: 'Europe/Rome' } });
      expect(reg.statusCode).toBe(201);
      const token = (reg.json() as { token: string }).token;
      const headers = { authorization: `Bearer ${token}`, 'idempotency-key': 'm01a-company-0001' };
      const payload = { name: 'Azienda M01a', regionCode: 'sicilia' };
      const first = await app.inject({ method: 'POST', url: '/api/v1/companies', headers, payload });
      const second = await app.inject({ method: 'POST', url: '/api/v1/companies', headers, payload });
      expect(first.statusCode).toBeLessThan(300);
      expect(second.statusCode).toBe(first.statusCode);
      expect(second.body).toBe(first.body);
      const companies = await many<{ id: string }>(pool, `SELECT c.id FROM companies c JOIN company_members m ON m.company_id = c.id
        JOIN users u ON u.id = m.user_id WHERE c.world_id = $1 AND u.display_name = 'M01a'`, [legacyWorld]);
      expect(companies.length).toBe(1);
      const rep = await reconcile(pool, companies[0]!.id);
      expect(rep).toMatchObject({ ok: true });
    } finally {
      await app.close();
    }
  });
  void createInitialCompany; void registerUser; void withTx; void WORLD_NAME;
});
