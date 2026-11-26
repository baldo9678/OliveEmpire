import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import { one, reconcile, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/** Decisione del proprietario (26/11/2026): ogni giocatore parte con 10 ha di uliveto e un magazzino, oltre ai 250.000 di capitale. */
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date;

beforeAll(async () => {
  ({ pool, epoch } = await freshDatabase(undefined, { recurring: false, starterKit: true, regions: 'all' }));
  clock = testClock(new Date(epoch.getTime() + 0.02 * 86_400_000));
  built = await testApp(pool, clock);
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('dotazione iniziale', () => {
  it.each([['sicilia', 'nocellara'], ['puglia', 'coratina']])('%s: 10 ha of %s, an operational warehouse, cash still 250.000', async (region, cultivar) => {
    const p = await registerAndLogin(built.app, `Starter ${region}`);
    const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': `starter-${region}-01` }),
      payload: { name: `Azienda ${region}`, regionCode: region } });
    expect(c.statusCode, c.body).toBe(201);
    const id = c.json().id;
    const bal = async (code: string) => Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [id, code])).balance);
    expect(await bal('1000')).toBe(250000);
    const o = await one<{ area_ha: string; tree_count: number; code: string; system: string }>(pool,
      `SELECT p.area_ha, o.tree_count, cv.code, ps.code AS system FROM orchards o JOIN land_plots p ON p.id = o.plot_id
         JOIN cultivars cv ON cv.id = o.cultivar_id JOIN planting_systems ps ON ps.id = o.planting_system_id WHERE o.company_id = $1`, [id]);
    expect(Number(o.area_ha)).toBe(10);
    expect(o.code).toBe(cultivar);
    expect(o.system).toBe('traditional');
    const f = (await built.app.inject({ method: 'GET', url: '/api/v1/facilities', headers: auth(p.token) })).json().facilities;
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ status: 'operational', buildingCode: 'warehouse', storageM2: 180 });
    expect(f[0].warehouse.capacityKg).toBe(54000);
    // Capitale sociale = denaro + valore della dotazione conferita in natura.
    const assets = await bal('1500') + await bal('1510') + await bal('1520') + await bal('1240');
    expect(await bal('3000')).toBeCloseTo(250000 + assets, 2);
    expect((await reconcile(pool, id)).ok).toBe(true);
  });
});
