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
const ANALYSIS = { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
import {loadWorldV3522} from '../../packages/database/src/services/v3522/context';
import {ensureDistrictPool} from '../../packages/database/src/services/v3522/customers';
import {b2bOrderWindow} from '../../packages/database/src/services/v3522/b2b-pipeline';
import {orderDraw} from '@olive/simulation/v3522';
it('OIL04 • catalogo reale, latte e bottiglie HoReCa, IBC intero con spedizione e reso',async()=>{
 const district='IT-NOCELLARA-01',p=await player(district,'Nocellara',[],300000);
 const call=async(path:string,b:object)=>{const r=await post(p,'/api/v1/'+path,b);expect(r.statusCode,r.body.slice(0,400)).toBeLessThan(300);return r.json()};
 const catalog=async()=>{const r=await app.inject({method:'GET',url:'/api/v1/commercial/catalog?product=oil',headers:auth(p.token)});expect(r.statusCode,r.body.slice(0,300)).toBe(200);return r.json().references.filter((x:any)=>x.cultivar==='Nocellara')};
 const refs=await catalog();
 const ibc=refs.find((x:any)=>x.formatId==='PK08');
 expect(ibc.allowedChannels.map((x:any)=>x.id)).toEqual(['distributore']);
 const save=(referenceKey:string,channel:string,price:string)=>call('commercial/catalog/items',{referenceKey,channels:[channel],status:'active',unitPriceEur:price});
 await save(ibc.key,'distributore','4000.00');
 for(const sku of ['PK05','PK06','PK07']){
  const r=refs.find((x:any)=>x.formatId===sku);
  const median=r.referenceEstimate.rows.find((x:any)=>x.channel==='HoReCa').priceEur;
  expect(median).toBeGreaterThan(0);
  await save(r.key,'HoReCa',(median*.9).toFixed(2));
 }
 const u='warehouse/sites/'+p.siteId+'/';
 await call('industry/sites/'+p.siteId+'/tanks',{kind:'inox',level:1});
 await call(u+'packaging',{sku:'PK08',units:2,supplierTier:'regionale',useSupplierCredit:false});
 await goTo(167);
 const loc=await one<{id:string}>(pool,"SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id=st.asset_ref WHERE a.site_id=$1 AND st.type='inox_tank'",[p.siteId]);
 const oil=await withTx(pool,tx=>v3522.insertOilLotForTest(tx,{worldId,companyId:p.companyId,locationId:loc.id,cultivar:'Nocellara',liters:2500,bookValueEur:'6500.00',analysis:ANALYSIS,at:clock.now()}));
 const w=await loadWorldV3522(pool,worldId);
 const at=new Date(epoch.getTime()+168*H);
 await withTx(pool,async tx=>{
  await ensureDistrictPool(tx,w,district,at);
  const customers=await many<{id:string;customer_type:string}>(tx,"SELECT id,customer_type FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type IN ('Distributore','Grossista','Ristorante','Hotel') AND oil_l_annata>=150",[worldId,district]);
  for(const c of customers){
   const b=['Grossista','Distributore'].includes(c.customer_type);
   if(orderDraw(JSON.stringify(['b05b','catalog-opportunity']),p.companyId,c.id,at.toISOString())>=(b?.25:.6)||orderDraw('b05b',p.companyId,c.id,at.toISOString())>=.45)continue;
   await tx.query("INSERT INTO com_crm_entries(world_id,company_id,customer_id,stage,first_channel,first_season_no,created_at) VALUES($1,$2,$3,'client','agent',1,$4)",[worldId,p.companyId,c.id,at]);
  }
  expect((await many(tx,"SELECT id FROM scheduled_events WHERE type='B2B_ORDER_WINDOW' AND world_id=$1 AND status='pending'",[worldId]))).toHaveLength(1);
 });
 await goTo(168);
 const orders=await many<{id:string;reference_key:string;units:number;channel:string}>(pool,"SELECT id,reference_key,units,channel FROM com_b2b_orders WHERE company_id=$1",[p.companyId]);
 expect(orders.some(x=>x.channel==='HoReCa')).toBe(true);
 const o=orders.find(x=>x.reference_key===ibc.key);
 expect(o,JSON.stringify(orders)).toBeDefined();
 await call('commercial/b2b/offers/'+o!.id+'/accept',{});
 for(let n=0;n<o!.units;n++)await call(u+'fill',{sourceLotId:oil,formatId:'PK08'});
 const status=async()=>one<{status:string;blocked_reason:string}>(pool,'SELECT status,blocked_reason FROM com_b2b_orders WHERE id=$1',[o!.id]);
 const result=await status();expect(result.status,JSON.stringify(result)).toBe('dispatched');
 expect((await many(pool,"SELECT id FROM pkg_containers WHERE company_id=$1 AND status='at_counterparty'",[p.companyId]))).toHaveLength(o!.units);
 await goTo(172);
 expect((await status()).status).toBe('delivered');
 expect(await recon(p)).toEqual([]);
},120000);
