import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { many, one, reconcile, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, legacyBareLand, registerAndLogin, testApp, testClock } from './helpers';

/**
 * v3.5.5 D1 sul database — cataloghi versionati seminati per la versione di bilanciamento del mondo (A01), terra nuda non
 * più acquistabile dall'API, beni legacy intatti e completabili, contatori d'espansione vuoti per i beni preesistenti.
 */
const DAY = 86_400_000;
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let P: { token: string; companyId: string }; let n = 0;
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(P.token, method === 'GET' ? {} : { 'idempotency-key': `d1-${++n}-key` }), payload: payload as object });
const cash = async () => Number((await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [P.companyId])).balance);
const templateId = async () => (await one<{ id: string }>(pool, `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id
  JOIN worlds w ON w.balance_version_id = p.balance_version_id AND w.id = $1 WHERE r.code = 'sicilia' AND p.land_type = 'empty' ORDER BY p.id LIMIT 1`, [worldId])).id;

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false, starterKit: true }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  const p = await registerAndLogin(built.app, 'Catalogo');
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': 'd1-company-0001' }), payload: { name: 'Uliveti Nuovi', regionCode: 'sicilia' } });
  expect(c.statusCode, c.body).toBe(201);
  P = { token: p.token, companyId: c.json().id };
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.5 D1', () => {
  it('A01 (seed): the world balance version holds 420 land categories, 60 lines, 48 districts, with the §4 totals', async () => {
    const bv = (await one<{ balance_version_id: string }>(pool, 'SELECT balance_version_id FROM worlds WHERE id = $1', [worldId])).balance_version_id;
    const cats = await many<{ id: string; technology: string; cultivar_code: string; total: string }>(pool,
      `SELECT id, technology, cultivar_code, (area_ha * base_price_per_ha)::text AS total FROM land_categories WHERE balance_version_id = $1`, [bv]);
    expect(cats).toHaveLength(420);
    expect(cats.some((c) => c.technology === 'traditional' && ['picual', 'arbequina'].includes(c.cultivar_code))).toBe(false);
    expect(Number(cats.find((c) => c.id === 'LAND:picual:I:5:M')!.total)).toBe(525000);
    const lines = await one<{ n: number; fam: number }>(pool, 'SELECT count(*)::int AS n, count(DISTINCT family)::int AS fam FROM line_skus WHERE balance_version_id = $1', [bv]);
    expect(lines).toEqual({ n: 60, fam: 15 });
    const d = await one<{ n: number; total: string }>(pool, 'SELECT count(*)::int AS n, sum(total_ha)::text AS total FROM districts WHERE balance_version_id = $1', [bv]);
    expect(d.n).toBe(48);
    expect(Number(d.total)).toBeCloseTo(4_000_000, -1);
  });

  it('bare land is no longer sold by the API (RULE_RETIRED, nothing created, cash unchanged)', async () => {
    const c0 = await cash();
    const plots0 = (await many(pool, 'SELECT 1 FROM land_plots WHERE company_id = $1', [P.companyId])).length;
    const r = await call('POST', '/api/v1/land/purchase', { templateId: await templateId(), hectares: 2 });
    expect(r.statusCode).toBe(410);
    expect(r.json().error.code).toBe('RULE_RETIRED');
    expect(await cash()).toBe(c0);
    expect(await many(pool, 'SELECT 1 FROM land_plots WHERE company_id = $1', [P.companyId])).toHaveLength(plots0);
  });

  it('legacy assets are untouched: starter orchard without category, no expansion counters; a legacy bare plot can still be completed', async () => {
    const o = await many<{ land_category_id: string | null }>(pool, 'SELECT land_category_id FROM orchards WHERE company_id = $1', [P.companyId]);
    expect(o.length).toBeGreaterThan(0);
    expect(o.every((x) => x.land_category_id === null)).toBe(true);
    expect(await many(pool, 'SELECT 1 FROM company_asset_counters WHERE company_id = $1', [P.companyId])).toHaveLength(0);
    // un terreno nudo di un salvataggio precedente
    const legacy = await legacyBareLand(built, pool, P.token, { templateId: await templateId(), hectares: 1 }, clock.now());
    expect(legacy.statusCode, legacy.body).toBe(201);
    // v3.5.5 D2: completamento con il servizio d'impianto (il vivaio è ritirato)
    const plant = await call('POST', `/api/v1/plots/${legacy.json().plotId}/renewal`, { cultivarCode: 'nocellara', technology: 'traditional' });
    expect(plant.statusCode, plant.body).toBe(201);
    expect((await reconcile(pool, P.companyId)).ok).toBe(true);
  });
});
