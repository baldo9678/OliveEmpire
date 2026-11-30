import { buildApp, configFromEnv } from '@olive/api';
import type { BuiltApp } from '@olive/api/src/app';
import { assertTestDatabase, createPool, ensureWorld, migrate, resetSchema, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/olive_test';
export const WORLD_NAME = 'Test World';
export const ALPHA_REGIONS = ['sicilia', 'andalusia'];

/** Schema pulito + mondo di test. Ogni file di test parte da zero (i file girano in serie). */
export async function freshDatabase(
  epochIso = '2026-11-23T00:00:00.000Z',
  opts: { recurring?: boolean; now?: Date; regions?: string[] | 'all'; starterKit?: boolean } = {},
): Promise<{ pool: Pool; worldId: string; epoch: Date }> {
  assertTestDatabase(TEST_DB); // M01-a: anche se il file gira senza global-setup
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
type InjectLike = { statusCode: number; body: string; json: () => Record<string, any> };
/**
 * v3.5.5 §0.1: terra nuda, vivaio e listino storico degli uliveti non si comprano più dall'API. I test che ne hanno bisogno
 * come fixture (un salvataggio legacy) usano il servizio storico nella stessa transazione e con la stessa contabilità; la
 * risposta ha la forma di `app.inject`.
 */
async function legacyService(built: BuiltApp, pool: Pool, token: string, fn: (tx: any, me: { worldId: string; companyId: string }) => Promise<unknown>): Promise<InjectLike> {
  const { withTx } = await import('@olive/database');
  const me = (await built.app.inject({ method: 'GET', url: '/api/v1/me', headers: auth(token) })).json();
  try {
    const r = await withTx(pool, (tx) => fn(tx, { worldId: me.worldId, companyId: me.company.id }));
    return { statusCode: 201, body: JSON.stringify(r), json: () => r as Record<string, any> };
  } catch (e) {
    const err = e as { code?: string; message: string; httpStatus?: number };
    const payload = { error: { code: err.code ?? 'INTERNAL_ERROR', message: err.message } };
    return { statusCode: err.httpStatus ?? 500, body: JSON.stringify(payload), json: () => payload as Record<string, any> };
  }
}
export async function legacyBareLand(built: BuiltApp, pool: Pool, token: string, body: { templateId: string; hectares: number; name?: string }, at: Date) {
  const { purchaseEmptyLand } = await import('@olive/database');
  return legacyService(built, pool, token, (tx, me) => purchaseEmptyLand(tx, { ...me, ...body, at }));
}
export async function legacyRootedOrchard(built: BuiltApp, pool: Pool, token: string,
  body: { templateId: string; hectares: number; cultivarCode: string; systemCode: string; age: number; name?: string }, at: Date) {
  const { purchaseRootedOrchard } = await import('@olive/database');
  return legacyService(built, pool, token, (tx, me) => purchaseRootedOrchard(tx, { ...me, ...body, at }));
}
export async function legacyNursery(built: BuiltApp, pool: Pool, token: string,
  body: { plotId: string; cultivarCode: string; systemCode: string; age: number }, at: Date) {
  const { plantNursery } = await import('@olive/database');
  return legacyService(built, pool, token, (tx, me) => plantNursery(tx, { ...me, ...body, at }));
}
