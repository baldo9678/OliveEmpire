import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { v3522, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase } from './helpers';

/** M12-A02 — nessun controllo temporale nell'API ordinaria: le rotte del sandbox esistono solo in `apps/api/src/sandbox.ts`. */
let pool: Pool; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  await v3522.createWorldV3522(pool, { name: 'Mondo M12-A02', epochAt: new Date('2026-11-30T00:00:00.000Z'), seed: 'm12a02', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock: new VirtualClock(new Date('2026-11-30T01:00:00.000Z'), { allowVirtual: true }), config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo M12-A02' }, disableOutboxPolling: true }));
}, 120_000);
afterAll(async () => { await app?.close(); await pool?.end(); });
describe('Isolamento del pannello temporale', () => {
  it('le rotte /sandbox non esistono nell’API ordinaria', async () => {
    for (const [m, u] of [['GET', '/api/v1/sandbox'], ['POST', '/api/v1/sandbox/advance'], ['POST', '/api/v1/sandbox/play'], ['POST', '/api/v1/sandbox/world']] as const)
      expect((await app.inject({ method: m, url: u, payload: {} })).statusCode).toBe(404);
  });
  it('in produzione l’orologio virtuale è rifiutato', async () => {
    const { configFromEnv } = await import('@olive/api');
    expect(() => configFromEnv({ NODE_ENV: 'production', ALLOW_VIRTUAL_CLOCK: 'true', DATABASE_URL: 'postgres://x@y/z' } as NodeJS.ProcessEnv)).toThrow();
  });
});
