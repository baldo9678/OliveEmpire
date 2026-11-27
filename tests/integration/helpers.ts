import { buildApp, configFromEnv } from '@olive/api';
import type { BuiltApp } from '@olive/api/src/app';
import { createPool, ensureWorld, migrate, resetSchema, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/olive_test';
export const WORLD_NAME = 'Test World';
export const ALPHA_REGIONS = ['sicilia', 'andalusia'];

/** Schema pulito + mondo di test. Ogni file di test parte da zero (i file girano in serie). */
export async function freshDatabase(
  epochIso = '2026-11-23T00:00:00.000Z',
  opts: { recurring?: boolean; now?: Date; regions?: string[] | 'all'; starterKit?: boolean } = {},
): Promise<{ pool: Pool; worldId: string; epoch: Date }> {
  const pool = createPool(TEST_DB, 10);
  await resetSchema(pool);
  await migrate(pool, () => undefined);
  const epoch = new Date(epochIso);
  const worldId = await ensureWorld(pool, {
    name: WORLD_NAME, epochAt: epoch, seed: 'test-seed', now: opts.now ?? epoch, clockMode: 'virtual', scheduleRecurring: opts.recurring ?? true,
    // I test storici girano sul perimetro Alpha (più veloce); i test Beta chiedono tutte le regioni.
    regionCodes: opts.regions === 'all' ? undefined : opts.regions ?? ALPHA_REGIONS,
    // I test storici partono dal solo capitale; la dotazione iniziale ha un test dedicato.
    starterKit: opts.starterKit ?? false,
  });
  return { pool, worldId, epoch };
}

export function testClock(start: Date): VirtualClock {
  return new VirtualClock(start, { allowVirtual: true });
}

export async function testApp(pool: Pool, clock: VirtualClock): Promise<BuiltApp> {
  const config = { ...configFromEnv({ NODE_ENV: 'test' }), defaultWorldName: WORLD_NAME, sessionTtlHours: 24 * 365 };
  return buildApp({ pool, clock, config, disableOutboxPolling: true });
}

let n = 0;
export function uniqueEmail(prefix = 'player'): string {
  n++;
  return `${prefix}${n}.${Date.now()}@example.test`;
}

export async function registerAndLogin(app: BuiltApp['app'], displayName = 'Giocatore'): Promise<{ token: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: uniqueEmail(), password: 'password-sicura-123', displayName, timezone: 'Europe/Rome' },
  });
  if (res.statusCode !== 201) throw new Error(`register failed ${res.statusCode} ${res.body}`);
  const body = res.json() as { token: string; user: { id: string } };
  return { token: body.token, userId: body.user.id };
}

export const auth = (token: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${token}`, ...extra });

/**
 * v3.5.5 §0.1: la terra nuda non si compra più dall'API. Alcuni test (superficie finita, certificazioni, irrigazione,
 * compatibilità cultivar) hanno bisogno di un appezzamento nudo come quello di un salvataggio legacy: lo crea il servizio
 * storico, nella stessa transazione e con la stessa contabilità, e risponde con la forma di `app.inject`.
 */
export async function legacyBareLand(built: BuiltApp, pool: Pool, token: string, body: { templateId: string; hectares: number; name?: string }, at: Date) {
  const { purchaseEmptyLand, withTx } = await import('@olive/database');
  const me = (await built.app.inject({ method: 'GET', url: '/api/v1/me', headers: auth(token) })).json();
  try {
    const r = await withTx(pool, (tx) => purchaseEmptyLand(tx, { worldId: me.worldId, companyId: me.company.id, ...body, at }));
    return { statusCode: 201, body: JSON.stringify(r), json: () => r as Record<string, any> };
  } catch (e) {
    const err = e as { code?: string; message: string; httpStatus?: number };
    const payload = { error: { code: err.code ?? 'INTERNAL_ERROR', message: err.message } };
    return { statusCode: err.httpStatus ?? 500, body: JSON.stringify(payload), json: () => payload as Record<string, any> };
  }
}
