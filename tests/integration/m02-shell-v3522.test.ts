import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { many, one, v3522, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M02 — API di shell, dashboard e onboarding del motore 3.5.22 su PostgreSQL isolato: autenticazione e guardie,
 * azienda unica e liquidità iniziale una sola volta, catalogo starter reale, scelta starter definitiva con terreno
 * bloccato (DEC-012), tutorial, dati del dashboard senza valori inventati, isolamento tra motori.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z');
let pool: Pool;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
let worldId: string;
const clock = new VirtualClock(new Date('2026-12-01T10:00:00.000Z'), { allowVirtual: true });

async function register(name: string): Promise<{ token: string; userId: string }> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m02'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  expect(res.statusCode).toBe(201);
  const b = res.json() as { token: string; user: { id: string } };
  return { token: b.token, userId: b.user.id };
}

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M02', epochAt: epoch, seed: 'm02', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  const config = { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M02', sessionTtlHours: 24 };
  ({ app } = await buildApp({ pool, clock, config, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M02 — API 3.5.22', () => {
  it('serve solo il motore 3.5.22 e lo dichiara; rotte legacy assenti', async () => {
    const h = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(h.json()).toMatchObject({ status: 'ok', engine: '3.5.22' });
    const t = await register('Legacy-probe');
    for (const url of ['/api/v1/tutorial', '/api/v1/farm/catalog', '/api/v1/catalog/land?regionCode=sicilia&hectares=5']) {
      expect((await app.inject({ method: 'GET', url, headers: auth(t.token) })).statusCode).toBe(404);
    }
  });

  it('un’API legacy rifiuta il mondo 3.5.22 e viceversa (isolamento dei motori)', async () => {
    const { configFromEnv, buildApp } = await import('@olive/api');
    await expect(buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test' }), defaultWorldName: 'Mondo 3.5.22 M02' }, disableOutboxPolling: true })).rejects.toThrow(/motore 3\.5\.22/);
    await expect(buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Test World' }, disableOutboxPolling: true })).rejects.toThrow(/motore legacy/);
  });

  it('richiede autenticazione su ogni rotta di dominio', async () => {
    for (const [m, u] of [['GET', '/api/v1/me'], ['GET', '/api/v1/shell'], ['GET', '/api/v1/dashboard'], ['GET', '/api/v1/notifications'], ['GET', '/api/v1/catalog/starter'], ['POST', '/api/v1/companies'], ['POST', '/api/v1/onboarding/starter']] as const) {
      const r = await app.inject({ method: m, url: u });
      expect(r.statusCode, `${m} ${u}`).toBe(401);
    }
  });

  it('catalogo starter: dati reali dal Balance, Arbequina S da concessione dal registro, terreno assegnato con la scelta', async () => {
    const t = await register('Catalogo');
    const r = await app.inject({ method: 'GET', url: '/api/v1/catalog/starter', headers: auth(t.token) });
    expect(r.statusCode).toBe(200);
    const c = r.json() as v3522.StarterCatalog;
    expect(c.starterCash).toBe('250000.00');
    expect(c.starterHa).toBe(reg.param<number>('land.starter_ha'));
    expect(c.landAssignment.status).toBe('on_choice');
    const districts = c.countries.flatMap((x) => x.districts);
    expect(districts).toHaveLength(reg.document.land.districts.length);
    expect(c.countries.map((x) => x.code).sort()).toEqual(['ES', 'GR', 'IT']);
    const noc = districts.find((d) => d.districtId === 'IT-NOCELLARA-01')!;
    expect(noc.available).toBe(true);
    const tOpt = noc.options.find((o) => o.tech === 'T')!;
    expect(tOpt.densityPerHa).toBe(reg.param<number>('agriculture.tech.T.density_ha'));
    expect(tOpt.plantsOnStarterArea).toBe(tOpt.densityPerHa! * c.starterHa);
    expect(tOpt).toMatchObject({ kind: 'catalog_sku', initialAge: 15, skus: ['NOCELLARA-T-15-10'] });
    // MIG-DISC-07 (approvata): Arbequina S è una concessione dal registro, età 5, non uno SKU del catalogo
    const arb = districts.filter((d) => d.cultivar === 'Arbequina');
    expect(arb.length).toBeGreaterThan(0);
    expect(arb.every((d) => d.available && d.options.length === 1 && d.options[0]!.tech === 'S' && d.options[0]!.kind === 'registry_grant' && d.options[0]!.initialAge === 5 && d.options[0]!.skus.length === 0)).toBe(true);
  });

  it('guardie di onboarding e azienda unica con liquidità iniziale una sola volta', async () => {
    const t = await register('Giocatore uno');
    const me0 = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: auth(t.token) })).json() as { company: unknown; nextRoute: string };
    expect(me0.company).toBeNull();
    expect(me0.nextRoute).toBe('/onboarding/azienda');
    // senza azienda: area autenticata e passi successivi vietati
    expect((await app.inject({ method: 'GET', url: '/api/v1/dashboard', headers: auth(t.token) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(t.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(404);
    // nome non valido
    expect((await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(t.token), payload: { name: 'x' } })).statusCode).toBe(422);

    const c1 = await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(t.token), payload: { name: 'Frantoio Aurora' } });
    expect(c1.statusCode).toBe(201);
    const c2 = await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(t.token), payload: { name: 'Frantoio Aurora' } });
    expect(c2.statusCode).toBe(200);
    const id = (c1.json() as { companyId: string }).companyId;
    expect((c2.json() as { companyId: string }).companyId).toBe(id);
    expect((c1.json() as { starterCash: string }).starterCash).toBe('250000.00');
    // liquidità concessa una sola volta
    const entries = await many<{ n: string }>(pool, `SELECT count(*) AS n FROM journal_entries WHERE company_id = $1`, [id]);
    expect(Number(entries[0]!.n)).toBe(1);
    const cash = await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [id]);
    expect(cash.balance).toBe('250000.00');

    // onboarding incompleto: shell e dashboard rifiutati dal server con il passo da completare
    const blocked = await app.inject({ method: 'GET', url: '/api/v1/shell', headers: auth(t.token) });
    expect(blocked.statusCode).toBe(403);
    expect((blocked.json() as { error: { details: { nextStep: string } } }).error.details.nextStep).toBe('OE-041');
    // tutorial non ammesso prima dello starter
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/tutorial/finish', headers: auth(t.token), payload: { outcome: 'skipped' } })).statusCode).toBe(403);

    // nome già usato da un altro utente
    const other = await register('Giocatore due');
    const dup = await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(other.token), payload: { name: 'frantoio aurora' } });
    expect(dup.statusCode).toBe(409);
    expect((dup.json() as { error: { code: string } }).error.code).toBe('COMPANY_NAME_TAKEN');
  });

  it('scelta starter definitiva, terreno non assegnato, tutorial e dashboard con dati reali', async () => {
    const t = await register('Giocatore tre');
    const created = (await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(t.token), payload: { name: 'Oleificio Tre' } })).json() as { companyId: string };
    // combinazione fuori catalogo e opzione senza starter
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(t.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Arbequina', tech: 'T' } })).statusCode).toBe(422);
    const arbDistrict = reg.document.land.districts.find((d) => d.cultivar === 'Arbequina')!;
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(t.token), payload: { districtId: arbDistrict.district_id, cultivar: 'Arbequina', tech: 'T' } })).statusCode).toBe(422);

    const choice = { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' };
    const s1 = await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(t.token), payload: choice });
    expect(s1.statusCode).toBe(201);
    const b1 = s1.json() as { onboarding: { starterLandStatus: string; nextStep: string }; landAssignment: { status: string; grant: { kind: string; sku: string; initialAge: number; ha: string } | null }; nextRoute: string };
    // DEC-012 (approvata): la scelta assegna subito il terreno gratuito, SKU esistente, età iniziale T = 15
    expect(b1.onboarding.starterLandStatus).toBe('assigned');
    expect(b1.landAssignment.status).toBe('assigned');
    expect(b1.landAssignment.grant).toMatchObject({ kind: 'catalog_sku', sku: 'NOCELLARA-T-15-10', initialAge: 15, ha: '10.0000' });
    expect(b1.nextRoute).toBe('/onboarding/tutorial');
    // stessa scelta: idempotente; scelta diversa: definitiva
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(t.token), payload: choice })).statusCode).toBe(200);
    const other = reg.document.land.districts.find((d) => d.cultivar !== 'Nocellara' && d.cultivar !== 'Arbequina')!;
    const otherOpt = v3522.starterLandOptions(reg).find((o) => o.districtId === other.district_id)!;
    const again = await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(t.token), payload: { districtId: otherOpt.districtId, cultivar: otherOpt.cultivar, tech: otherOpt.tech } });
    expect(again.statusCode).toBe(409);
    expect((again.json() as { error: { code: string } }).error.code).toBe('STARTER_ALREADY_CHOSEN');
    // il database rifiuta comunque la modifica
    await expect(pool.query(`UPDATE company_onboarding SET starter_district_id = 'X' WHERE company_id = $1`, [created.companyId])).rejects.toThrow(/definitiva/);

    // con lo starter scelto la dashboard è leggibile anche durante il tutorial (che si svolge su di essa); il flusso resta guidato
    expect((await app.inject({ method: 'GET', url: '/api/v1/dashboard', headers: auth(t.token) })).statusCode).toBe(200);
    expect(((await app.inject({ method: 'GET', url: '/api/v1/me', headers: auth(t.token) })).json() as { nextRoute: string }).nextRoute).toBe('/onboarding/tutorial');
    expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/tutorial/step', headers: auth(t.token), payload: { step: 2 } })).statusCode).toBe(200);
    const fin = await app.inject({ method: 'POST', url: '/api/v1/onboarding/tutorial/finish', headers: auth(t.token), payload: { outcome: 'skipped' } });
    expect((fin.json() as { nextRoute: string }).nextRoute).toBe('/dashboard');

    const dash = (await app.inject({ method: 'GET', url: '/api/v1/dashboard', headers: auth(t.token) })).json() as v3522.DashboardV3522;
    expect(dash.summary.cash).toEqual({ ledger: '250000.00', reserved: '0.00', available: '250000.00' });
    expect(dash.summary.credit.status).toBe('unavailable');
    expect(dash.summary.season.number).toBe(1);
    expect(dash.summary.serverNow).toBe(new Date('2026-12-01T10:00:00.000Z').toISOString());
    expect(dash.kpis.netWorth).toEqual({ status: 'available', value: '250000.00' });
    for (const k of ['revenue', 'profit', 'xp'] as const) expect(dash.kpis[k].status).toBe('unavailable');
    expect(dash.activities).toEqual([]);
    expect(dash.pendingParameters).toBe(reg.pending.length);
    expect(dash.onboarding.nextStep).toBeNull();
    // nessun appezzamento v3.5.22 viene simulato
    const lands = await many(pool, `SELECT 1 FROM land_plots WHERE company_id = $1`, [created.companyId]);
    expect(lands).toHaveLength(0);
  });

  it('notifiche: elenco, lettura, e isolamento tra aziende', async () => {
    const a = await register('Notifiche A');
    const b = await register('Notifiche B');
    const ca = (await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(a.token), payload: { name: 'Azienda Notifiche A' } })).json() as { companyId: string };
    await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: 'Azienda Notifiche B' } });
    for (const tk of [a.token, b.token]) {
      await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(tk), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } });
      await app.inject({ method: 'POST', url: '/api/v1/onboarding/tutorial/finish', headers: auth(tk), payload: { outcome: 'completed' } });
    }
    const n = await one<{ id: string }>(pool, `INSERT INTO notifications(world_id, company_id, type, message) VALUES ($1,$2,'TEST','Messaggio di prova') RETURNING id`, [worldId, ca.companyId]);
    const list = (await app.inject({ method: 'GET', url: '/api/v1/notifications', headers: auth(a.token) })).json() as { notifications: { id: string; readAt: string | null }[] };
    expect(list.notifications.map((x) => x.id)).toContain(n.id);
    expect(((await app.inject({ method: 'GET', url: '/api/v1/notifications', headers: auth(b.token) })).json() as { notifications: unknown[] }).notifications).toHaveLength(0);
    // B non può leggere la notifica di A
    expect((await app.inject({ method: 'POST', url: `/api/v1/notifications/${n.id}/read`, headers: auth(b.token) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/shell', headers: auth(a.token) })).json()).toMatchObject({ unreadNotifications: 1 });
    expect((await app.inject({ method: 'POST', url: `/api/v1/notifications/${n.id}/read`, headers: auth(a.token) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/shell', headers: auth(a.token) })).json()).toMatchObject({ unreadNotifications: 0 });
  });
});
