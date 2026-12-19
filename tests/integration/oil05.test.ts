import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; // lunedì
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m05p-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let now = 1;
const goTo = async (h: number) => { for (let i = 0; i < 400; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m05p', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); now = h; };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m05p'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c, code])).b);
const capital = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-capital:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const invariants = async (c: string) => expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, c))).toEqual([]);
const stockValueMatches = async (c: string) => {
  const lots = Number((await one<{ v: string }>(pool, `SELECT coalesce(sum(book_value),0)::text AS v FROM inventory_lots WHERE company_id = $1 AND status = 'available'`, [c])).v);
  expect(Math.abs(lots - (await acct(c, '1200')))).toBeLessThan(0.02);
};
const buySite = async (p: P) => ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
// acquisto del packaging tutto in liquidità (il credito fornitori P0-13 è verificato in p0-13-supplier-credit-v3522)
const order = (p: P, s: string, sku: string, units: number) => post(p, `/api/v1/warehouse/sites/${s}/packaging`, { sku, units, supplierTier: 'regionale', useSupplierCredit: false });
const ANALYSIS = { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
async function oilSite(p: P, liters: number, bookEur: string) {
  const s = await buySite(p);
  expect((await post(p, `/api/v1/industry/sites/${s}/tanks`, { kind: 'inox', level: 1 })).statusCode).toBe(201);
  expect((await post(p, `/api/v1/industry/sites/${s}/machines`, { family: 'IM', level: 1 })).statusCode).toBe(201);
  const loc = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank'`, [s])).id;
  const oil = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: p.companyId, locationId: loc, cultivar: 'Nocellara', liters, bookValueEur: bookEur, analysis: ANALYSIS, at: clock.now() }));
  return { s, oil };
}

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M05 P0', epochAt: epoch, seed: 'm05p', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M05 P0', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('OIL05 — riuso spazio a magazzino pieno', () => {
  for (const [sku, per, liters] of [['PK05',1500,0.5],['PK06',900,1],['PK07',220,5]] as const) {
    it(sku + ' in due lavorazioni, senza duplicare i posti', async () => {
      const p = await player('Olio'+sku);
      await capital(p.companyId,'1000000.00');
      const {s,oil} = await oilSite(p,2500,'7500.00');
      const wh = async () => (await get(p,'/api/v1/warehouse/sites/'+s+'/inventory')).json().warehouse;
      const cap = (await wh()).capacity;
      expect((await order(p,s,sku,cap*per)).statusCode).toBe(201);
      await goTo(now+1.01);
      const full = {occupied:cap,free:0,reserved:0};
      expect(await wh()).toMatchObject(full);
      const url = '/api/v1/industry/sites/'+s+'/packaging';
      const source = {formatId:sku,lotId:oil};
      const max = (await post(p,url+'/max',source,null)).json();
      expect(max.maxUnits).toBeGreaterThanOrEqual(per);
      for (const units of [20,per-20]) {
        const body = {...source,units};
        const pv = (await post(p,url+'/preview',body,null)).json();
        expect(pv.authorize.blocked).toEqual([]);
        expect(pv.need.netPlaces).toBe(0);
        const job = await post(p,url,{...body,expectedCashEur:pv.cost.processEur});
        expect(job.statusCode,job.body).toBe(201);
        expect(await wh()).toMatchObject(full);
      }
      await goTo(now+5);
      expect(await wh()).toMatchObject(full);
      const row = await one<{v:string}>(pool,`SELECT sum(quantity)::text AS v FROM inventory_lots WHERE company_id=$1 AND product_code='OIL' AND attributes->>'formatId'=$2 AND status='available'`,[p.companyId,sku]);
      expect(Number(row.v)).toBe(per*liters);
      expect((await order(p,s,sku,1)).statusCode).toBe(409);
      await invariants(p.companyId);
      await stockValueMatches(p.companyId);
    });
  }
});

it('deposito misto pieno, riempimento parziale e nuovo acquisto con vuoti e pieni presenti', async () => {
  const p = await player('OlioMisto');
  await capital(p.companyId,'1000000.00');
  const {s,oil} = await oilSite(p,1000,'3000.00');
  const wh = async () => (await get(p,'/api/v1/warehouse/sites/'+s+'/inventory')).json().warehouse;
  const cap = (await wh()).capacity;
  expect((await order(p,s,'PK06',900)).statusCode).toBe(201);
  expect((await order(p,s,'PK07',(cap-1)*220)).statusCode).toBe(201);
  await goTo(now+1.01);
  const url = '/api/v1/industry/sites/'+s+'/packaging';
  const body = {formatId:'PK06',units:300,lotId:oil};
  const pv = (await post(p,url+'/preview',body,null)).json();
  expect(pv.authorize.blocked).toEqual([]);
  expect((await post(p,url,{...body,expectedCashEur:pv.cost.processEur})).statusCode).toBe(201);
  await goTo(now+3);
  expect(await wh()).toMatchObject({occupied:cap,free:0,reserved:0});
  const quote = (await post(p,'/api/v1/warehouse/sites/'+s+'/packaging/preview',{sku:'PK06',units:1,supplierTier:'regionale'},null)).json();
  expect(quote.blocked).toContainEqual(expect.objectContaining({reason:'NO_WAREHOUSE_SPACE'}));
  const tooMany = (await post(p,url+'/preview',{...body,units:601},null)).json();
  expect(tooMany.authorize.blocked).toContainEqual(expect.objectContaining({reason:'NO_PACKAGING'}));
  await invariants(p.companyId);
  await stockValueMatches(p.companyId);
});
