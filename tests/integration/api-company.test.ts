import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { many, type Pool } from '@olive/database';
import { auth, freshDatabase, registerAndLogin, testApp, testClock, uniqueEmail } from './helpers';

let pool: Pool;
let built: BuiltApp;
let epoch: Date;

beforeAll(async () => {
  ({ pool, epoch } = await freshDatabase());
  built = await testApp(pool, testClock(new Date(epoch.getTime() + 2 * 86400_000 + 3600_000)));
});
afterAll(async () => {
  await built.app.close();
  await pool.end();
});

const createCompany = (token: string, key: string, payload: Record<string, unknown>) =>
  built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(token, { 'idempotency-key': key }), payload });

describe('auth (verified server-side)', () => {
  it('register → me; wrong password and missing token are rejected', async () => {
    const email = uniqueEmail();
    const reg = await built.app.inject({ method: 'POST', url: '/api/v1/auth/register',
      payload: { email, password: 'password-sicura-123', displayName: 'Baldo', timezone: 'Europe/Rome' } });
    expect(reg.statusCode).toBe(201);
    expect(reg.headers['set-cookie']).toMatch(/oe_session=.*HttpOnly/i);
    const { token } = reg.json();

    const me = await built.app.inject({ method: 'GET', url: '/api/v1/me', headers: auth(token) });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ user: { email, plan: 'base' }, company: null });

    const dup = await built.app.inject({ method: 'POST', url: '/api/v1/auth/register',
      payload: { email, password: 'password-sicura-123', displayName: 'Altro', timezone: 'Europe/Rome' } });
    expect(dup.json().error.code).toBe('EMAIL_TAKEN');

    const bad = await built.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: 'sbagliata-000' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('INVALID_CREDENTIALS');

    const anon = await built.app.inject({ method: 'GET', url: '/api/v1/me' });
    expect(anon.statusCode).toBe(401);
    const forged = await built.app.inject({ method: 'GET', url: '/api/v1/me', headers: auth('token-inventato') });
    expect(forged.statusCode).toBe(401);
  });

  it('cookie session works and logout revokes it server-side', async () => {
    const email = uniqueEmail();
    await built.app.inject({ method: 'POST', url: '/api/v1/auth/register',
      payload: { email, password: 'password-sicura-123', displayName: 'Cookie', timezone: 'Europe/Rome' } });
    const login = await built.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: 'password-sicura-123' } });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    expect((await built.app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } })).statusCode).toBe(200);
    await built.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie } });
    expect((await built.app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('rejects an invalid timezone', async () => {
    const r = await built.app.inject({ method: 'POST', url: '/api/v1/auth/register',
      payload: { email: uniqueEmail(), password: 'password-sicura-123', displayName: 'Tz', timezone: 'Marte/Olympus' } });
    expect(r.json().error.code).toBe('VALIDATION_ERROR');
  });
});

describe('initial company and capital (§1, §23)', () => {
  it('creates exactly one company with €250.000, even with retries and different keys', async () => {
    const { token } = await registerAndLogin(built.app, 'Fondatore');
    const payload = { name: 'Azienda Agricola Belice', regionCode: 'sicilia' };

    const first = await createCompany(token, 'key-company-0001', payload);
    expect(first.statusCode).toBe(201);
    const company = first.json();
    expect(company).toMatchObject({ name: payload.name, regionCode: 'sicilia', cash: { ledger: '250000.00', reserved: '0.00', available: '250000.00' } });

    const replay = await createCompany(token, 'key-company-0001', payload);
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json().id).toBe(company.id);

    const otherKey = await createCompany(token, 'key-company-0002', payload);
    expect(otherKey.statusCode).toBe(409);
    expect(otherKey.json().error.code).toBe('COMPANY_ALREADY_EXISTS');

    const reusedKey = await createCompany(token, 'key-company-0001', { ...payload, name: 'Un Altro Nome' });
    expect(reusedKey.statusCode).toBe(409);
    expect(reusedKey.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const entries = await many<{ n: string }>(pool, `SELECT count(*)::text n FROM journal_entries WHERE company_id = $1`, [company.id]);
    expect(entries[0]!.n).toBe('1');

    const accounts = await built.app.inject({ method: 'GET', url: `/api/v1/companies/${company.id}/accounts`, headers: auth(token) });
    const byCode = Object.fromEntries(accounts.json().accounts.map((a: { code: string; balance: string }) => [a.code, a.balance]));
    expect(byCode['1000']).toBe('250000.00');
    expect(byCode['3000']).toBe('250000.00');
    // Nessun terreno, albero, impianto, scorta o contratto.
    for (const code of ['1200', '1210', '1220', '1230', '1240', '1500', '1510', '1520', '1530', '2000', '2100']) {
      expect(byCode[code]).toBe('0.00');
    }
    const rec = await built.app.inject({ method: 'GET', url: `/api/v1/companies/${company.id}/reconciliation`, headers: auth(token) });
    expect(rec.json().ok).toBe(true);
  });

  it('concurrent creation requests with distinct keys yield a single company', async () => {
    const { token, userId } = await registerAndLogin(built.app, 'Concorrente');
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => createCompany(token, `parallel-key-${i}-xyz`, { name: 'Oleificio Parallelo', regionCode: 'andalusia' })),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(5);
    const rows = await many<{ n: string }>(pool, `SELECT count(*)::text n FROM companies WHERE owner_user_id = $1`, [userId]);
    expect(rows[0]!.n).toBe('1');
  });

  it('validates region, name uniqueness and the idempotency header', async () => {
    const { token } = await registerAndLogin(built.app, 'Validatore');
    const nonAlpha = await createCompany(token, 'key-region-0001', { name: 'Masseria Puglia', regionCode: 'puglia' });
    expect(nonAlpha.json().error.code).toBe('REGION_NOT_AVAILABLE');
    const taken = await createCompany(token, 'key-region-0002', { name: 'azienda agricola belice', regionCode: 'sicilia' });
    expect(taken.json().error.code).toBe('COMPANY_NAME_TAKEN');
    const noKey = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(token), payload: { name: 'Senza Chiave', regionCode: 'sicilia' } });
    expect(noKey.json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const badName = await createCompany(token, 'key-region-0003', { name: '<script>', regionCode: 'sicilia' });
    expect(badName.statusCode).toBe(422);
  });

  it('user B cannot read user A’s private company data', async () => {
    const a = await registerAndLogin(built.app, 'Proprietario');
    const b = await registerAndLogin(built.app, 'Curioso');
    const c = (await createCompany(a.token, 'key-private-0001', { name: 'Riservata Srl', regionCode: 'sicilia' })).json();
    for (const path of ['', '/accounts', '/journal', '/reconciliation', '/notifications']) {
      const r = await built.app.inject({ method: 'GET', url: `/api/v1/companies/${c.id}${path}`, headers: auth(b.token) });
      expect(r.statusCode, path).toBe(403);
    }
  });
});

describe('world state and catalog', () => {
  it('world state reports server clock, season and phase from the server, not the client', async () => {
    const r = await built.app.inject({ method: 'GET', url: '/api/v1/world/state', headers: { date: 'Mon, 01 Jan 2001 00:00:00 GMT' } });
    const s = r.json();
    expect(s.clock.seasonNo).toBe(1);
    expect(s.clock.serverDay).toBe(2);
    expect(s.clock.phaseCode).toBe('flowering');
    expect(s.macro).toMatchObject({ seasonNo: 1, baseRate: '0.030000' });
    expect(s.regions.filter((x: { alphaEnabled: boolean }) => x.alphaEnabled).map((x: { code: string }) => x.code).sort()).toEqual(['andalusia', 'sicilia']);
  });

  it('two users get the identical standard land quote: 5 ha high/high/flat = €61.875', async () => {
    const a = await registerAndLogin(built.app, 'Compratore A');
    const b = await registerAndLogin(built.app, 'Compratore B');
    const get = (t: string, region: string) =>
      built.app.inject({ method: 'GET', url: `/api/v1/catalog/land?regionCode=${region}&hectares=5`, headers: auth(t) });
    const qa = (await get(a.token, 'sicilia')).json().quotes;
    const qb = (await get(b.token, 'sicilia')).json().quotes;
    expect(qa).toHaveLength(36);
    expect(qa).toEqual(qb);
    const target = qa.find((q: { fertility: string; water: string; slope: string }) => q.fertility === 'high' && q.water === 'high' && q.slope === 'flat');
    expect(target).toMatchObject({ landValue: '61875.00', acquisitionFee: '1237.50', total: '63112.50' });
    // Prezzo base unico, non regionale (§5).
    const qs = (await get(a.token, 'andalusia')).json().quotes;
    expect(qs.find((q: { templateId: string; fertility: string; water: string; slope: string }) =>
      q.fertility === 'high' && q.water === 'high' && q.slope === 'flat').landValue).toBe('61875.00');
    const out = await built.app.inject({ method: 'GET', url: `/api/v1/catalog/land?regionCode=sicilia&hectares=31`, headers: auth(a.token) });
    expect(out.statusCode).toBe(422);
  });
});

describe('outbox → live events', () => {
  it('company creation produces a committed outbox event delivered by the hub', async () => {
    await built.hub.poll(); // inizializza la watermark
    const { token } = await registerAndLogin(built.app, 'Live');
    await createCompany(token, 'key-live-000001', { name: 'Live Olive', regionCode: 'andalusia' });
    const delivered = await built.hub.poll();
    expect(delivered.map((e) => e.type)).toContain('COMPANY_CREATED');
    expect(await built.hub.poll()).toEqual([]); // nessun doppio invio
  });
});
