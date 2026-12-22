import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { ALPHA_NPC_SCENARIOS, alphaPbase, campaignPreview } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
let nowH = 0.25;
const goTo = async (h: number) => { for (let i = 0; i < 6000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b05b', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; };
type P = { token: string; companyId: string; siteId: string };
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const recon = async (p: P) => ((await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(p.token) })).json() as { checks: Array<{ ok: boolean; name?: string }> }).checks.filter((x) => !x.ok);

async function player(district: string, cultivar: string, site: Array<[string, unknown]> = [], cash = 0): Promise<P> {
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b05b'), password: 'password-sicura-123', displayName: 'B05B', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B05B ${randomUUID().slice(0, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar, tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { token: r.token, companyId, siteId: '' };
  if (cash > 0) await withTx(pool, (tx) => postEntry(tx, { companyId, eventId: `test-fixture:cash:${companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: cash.toFixed(2) }, { accountCode: '3000', credit: cash.toFixed(2) }] }));
  const s = await post(p, '/api/v1/industry/sites/rent', { districtId: 'IT-NOCELLARA-01', level: 1 }); p.siteId = (s.json() as { siteId: string }).siteId;
  for (const [k, b] of site) expect((await post(p, `/api/v1/industry/sites/${p.siteId}/${k}`, b)).statusCode).toBe(201);
  return p;
}

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b05b', epochAt: epoch, seed: 'b05b', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'm13_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b05b',sessionTtlHours:2160 }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => { await app?.close(); await pool?.end(); });

const fresh = (p: P, district: string, cultivar: string, category: string, kg: number, maturity: { table: 'green' | 'turning' | 'black'; oil: 'early' | 'optimal' | 'late' } = { table: 'turning', oil: 'optimal' }) =>
  withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: p.companyId, districtId: district, cultivar, category, kg, bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity, at: clock.now() }));
it('OIL01 dal raccolto alla vendita • servizi, costi, prezzo e ritorno', async()=>{
 const district='IT-NOCELLARA-01'
 const A=await player('IT-NOCELLARA-02','Nocellara',[],150000)
 const B=await player(district,'Nocellara',[],150000)
 const get=async(p:P,path:string)=>{const r=await app.inject({method:'GET',url:'/api/v1/'+path,headers:auth(p.token)}); expect(r.statusCode,r.body.slice(0,350)).toBe(200);return r.json()}
 const add=async(p:P,path:string,b:object)=>{const r=await post(p,'/api/v1/'+path,b);expect(r.statusCode,r.body.slice(0,350)).toBeLessThan(300);return r.json()}
 const site=(p:P)=>'industry/sites/'+p.siteId+'/'
 const center=(await add(A,'commercial/retail/centers',{siteId:A.siteId,level:1,expectedCapexEur:'15000.00'})).centerId
 const url='commercial/retail/centers/'+center+'/'
 for(const p of [A,B]){
  await add(p,site(p)+'tanks',{kind:'inox',level:1})
  await add(p,site(p)+'intake-policy',{policy:p===A?'both':'oil',oilFilter:false})
 }
 await add(B,site(B)+'machines',{family:'MF',level:1,expectedTotalEur:'30000.00'})
 await add(A,site(A)+'machines',{family:'IM',level:1})
 await add(A,'warehouse/sites/'+A.siteId+'/packaging',{sku:'PK06',units:600,supplierTier:'regionale',useSupplierCredit:false})
 // Secondo distretto del test per ordini online da fuori sede.
 await goTo(14)
 await add(A,url+'ecommerce',{enabled:true})
 const remote={district:'IT-NOCELLARA-02',kind:'social',budgetEur:1500}
 const plan=await add(A,'commercial/campaigns/private/preview',remote)
 await add(A,'commercial/campaigns/private',{...remote,expectedSpendEur:plan.preview.spendEur.toFixed(2)})
 await goTo(181)
 for(const p of [A,B]){
 const lot=await fresh(p,district,'Nocellara','oil',10000)
 await add(p,'agronomy/harvest/deliveries',{destination:'own_facility',lotIds:[lot]})
 const q=await get(p,site(p)+'queue')
 const f=q.families.find((x:any)=>x.family==='FR')
 console.log('rate',f)
 expect(f.outsourced).toBe(p===A)
 await goTo(nowH+10000/f.ratePerRealH+0.1)
 const oil=await one<{id:string;book_value:string}>(pool,"select id,book_value from inventory_lots where company_id=$1 and product_code='OIL'",[p.companyId])
 expect(Number(oil.book_value)).toBeCloseTo(p===A?7500:6800,2)
 if(p===A)await add(A,site(A)+'packaging',{formatId:'PK06',units:600,lotId:oil.id})
 }
 await goTo(nowH+6)
 const bottle=await one<{id:string}>(pool,"select id from inventory_lots where company_id=$1 and attributes->>'formatId'='PK06' and product_code='OIL'",[A.companyId])
 await add(A,url+'transfer',{lotId:bottle.id,units:600})
 const view=async()=> (await get(A,'commercial/retail')).centers[0].oil
 console.log(await view())
 expect((await view()).offers[0].reason).toMatch(/prezzo/)
 await pool.query("delete from scheduled_events where type='RETAIL_TICK' and status='pending' and payload->>'centerId'=$1",[center])
 expect((await view()).status).toMatch(/Evento assente/)
 const price=()=>app.inject({method:'PUT',url:'/api/v1/'+url+'prices',headers:auth(A.token),payload:{referenceKey:'Nocellara|IM|olio GDO|IM|PK06',unitPriceEur:'19.00',active:true}})
 expect((await price()).statusCode).toBeLessThan(300)
 expect((await view()).next).toBeTruthy()
 const online=await app.inject({method:'PUT',url:'/api/v1/'+url+'ecommerce-prices',headers:auth(A.token),payload:{referenceKey:'Nocellara|IM|olio GDO|IM|PK06',unitPriceEur:'17.00',active:true}})
 expect(online.statusCode,online.body).toBe(200)
 await goTo(nowH+24)
 const web=await get(A,url+'ecommerce')
 expect(web.totals.units).toBeGreaterThan(0)
 expect(web.orders.some((o:any)=>Date.parse(o.arriveAt)-Date.parse(o.dispatchedAt)===6*H)).toBe(true)
 const organic=await view()
 console.log('organico',organic)
 expect(organic.sold).toBeGreaterThan(0)
 for(let n=0;n<2;n++){
 const req={district,kind:'social',budgetEur:5000}
 const pv=await add(A,'commercial/campaigns/private/preview',req)
 await add(A,'commercial/campaigns/private',{...req,expectedSpendEur:pv.preview.spendEur.toFixed(2)})
 }
 await goTo(nowH+72)
 const paid=await view()
 console.log('social',paid)
 expect(paid.spend).toBe(10000)
 expect(paid.sold).toBeGreaterThan(organic.sold)
 expect(paid.sold+(await get(A,url+'ecommerce')).totals.units+paid.available).toBe(600)
 expect(paid.revenue).toBe(paid.sold*19)
 await goTo(337)
 expect((await view()).repeat).toBeGreaterThan(0)
 expect(await withTx(pool,tx=>v3522.inventoryInvariantViolations(tx,A.companyId))).toEqual([])
},180000)
