import { afterAll, beforeAll, expect, it } from 'vitest';
import { many, one, postEntry, v3522, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';
import { loadWorldV3522 } from '../../packages/database/src/services/v3522/context';
import { ensureDistrictPool, consumeDemand } from '../../packages/database/src/services/v3522/customers';
import { b2bOrderWindow, expireB2BOffer } from '../../packages/database/src/services/v3522/b2b-pipeline';
import { drumReferences, drumBenchmark } from '../../packages/database/src/services/v3522/industrial-b2b';
import { acceptanceProbability, orderDraw } from '@olive/simulation/v3522';
const epoch=new Date('2026-11-30T00:00:00Z');
const clock=new VirtualClock(new Date(epoch.getTime()+900000),{allowVirtual:true});
let pool:Pool; let worldId:string; let companyId:string; let token:string; let siteId:string;
const district='IT-NOCELLARA-01';
let app:Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
beforeAll(async()=>{
  ({pool}=await freshDatabase('2026-11-23T00:00:00.000Z',{recurring:false}));
  worldId=await v3522.createWorldV3522(pool,{name:'patch11d',epochAt:epoch,seed:'patch11d',clockMode:'virtual',climateMode:'synthetic_test'});
  await v3522.enableAlphaMarket(pool,worldId,'m13_v1');
  const {configFromEnv,buildApp}=await import('@olive/api');
  ({app}=await buildApp({pool,clock,config:{...configFromEnv({NODE_ENV:'test',API_ENGINE:'3.5.22'}),defaultWorldName:'patch11d'},disableOutboxPolling:true}));
  const r=(await app.inject({method:'POST',url:'/api/v1/auth/register',payload:{email:uniqueEmail('p11a'),password:'password-sicura-123',displayName:'Patch11D',timezone:'Europe/Rome'}})).json() as {token:string;user:{id:string}};
  await app.inject({method:'POST',url:'/api/v1/companies',headers:auth(r.token),payload:{name:'Patch11D'}});
  expect((await app.inject({method:'POST',url:'/api/v1/onboarding/starter',headers:auth(r.token),payload:{districtId:'IT-NOCELLARA-01',cultivar:'Nocellara',tech:'T'}})).statusCode).toBe(201);
  token=r.token;
  companyId=(await one<{id:string}>(pool,'SELECT company_id AS id FROM company_members WHERE user_id=$1',[r.user.id])).id;
  await withTx(pool,tx=>postEntry(tx,{companyId,eventId:'fixture:cash:11d',postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture capitale',lines:[{accountCode:'1000',debit:'120000.00'},{accountCode:'3000',credit:'120000.00'}]}));
  const rent=await app.inject({method:'POST',url:'/api/v1/industry/sites/rent',headers:auth(token,{'idempotency-key':'rent11d'}),payload:{districtId:district,level:1}});
  expect(rent.statusCode,rent.body).toBe(201);siteId=(rent.json() as {siteId:string}).siteId;
  // Fixture declared: enough warehouse space, no level unlock bypass in normal game.
  await pool.query('UPDATE ind_sites SET warehouse_level=2 WHERE id=$1',[siteId]);
},300000);
afterAll(async()=>{await app?.close();await pool?.end();});

import { b2bShipCheck } from '../../packages/database/src/services/v3522/satisfaction';
const H=3600000;
it('first harvest: future promise frozen on offer, expiry without penalties and late failure only after agreed deadline',async()=>{
 const w=await loadWorldV3522(pool,worldId); const now=clock.now();
 const ready=new Date(now.getTime()+120*H); const ref=drumReferences(w).find(x=>x.cultivar==='Nocellara'&&x.method==='GR')!.key;
 const customers=await withTx(pool,async tx=>{
  await ensureDistrictPool(tx,w,district,now);
  const candidates=await many<{id:string;kg:string}>(tx,`SELECT id,table_kg_annata::text AS kg FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type='Distributore' AND table_kg_annata>=7500 ORDER BY id`,[worldId,district]);
  const seed=(await one<{seed:string}>(tx,'SELECT seed FROM worlds WHERE id=$1',[worldId])).seed;
  candidates.sort((a,b)=>orderDraw(seed,companyId,a.id,now.toISOString())-orderDraw(seed,companyId,b.id,now.toISOString()));
  const selected=candidates.slice(0,2);expect(selected.length).toBe(2);
  for(const c of selected){const used=Number(c.kg)-7500;if(used>0)await consumeDemand(tx,w,{customerId:c.id,companyId,product:'table',quantity:used.toFixed(3),sourceType:'test_fixture',sourceId:`prior:${c.id}`,at:now,exact:true});await tx.query(`INSERT INTO com_crm_entries(world_id,company_id,customer_id,stage,first_channel,first_season_no,created_at) VALUES($1,$2,$3,'client','agent',1,$4) ON CONFLICT(company_id,customer_id) DO NOTHING`,[worldId,companyId,c.id,now]);}
  let price=drumBenchmark(w,ref)!*.8;while(selected.some(c=>acceptanceProbability(w.reg,Number(price.toFixed(4)),drumBenchmark(w,ref)!)<=orderDraw(seed,companyId,c.id,now.toISOString())))price/=2;
  return {selected,price:price.toFixed(4)};
 });
 const catalog=await app.inject({method:'POST',url:'/api/v1/commercial/catalog/items',headers:auth(token),payload:{referenceKey:ref,status:'active',unitPriceEur:customers.price,channels:['distributore'],b2bReadyFrom:ready.toISOString()}});expect(catalog.statusCode,catalog.body).toBeLessThan(300);
 await withTx(pool,tx=>b2bOrderWindow(tx,w,companyId,now));
 const rows=await many<{id:string;customer_id:string;due_at:Date;ready_from_at:Date;timing_version:number;units:number}>(pool,`SELECT id,customer_id,due_at,ready_from_at,timing_version,units FROM com_b2b_orders WHERE company_id=$1 AND reference_key=$2 AND status='offered' ORDER BY id`,[companyId,ref]);expect(rows.length).toBe(2);
 for(const row of rows){expect(row.units).toBe(50);expect(row.timing_version).toBe(1);expect(row.due_at.getTime()).toBe(now.getTime()+48*H);expect(row.ready_from_at.getTime()).toBe(ready.getTime());}
 const [a,b]=[rows[0]!,rows[1]!];
 const view=await app.inject({method:'GET',url:'/api/v1/commercial/b2b',headers:auth(token)});expect(view.statusCode,view.body).toBe(200);const offer=view.json().offers.find((o:{id:string})=>o.id===a.id);expect(offer.freeUnits).toBe(0);expect(offer.previewShipDeadlineAt).toBe(new Date(ready.getTime()+48*H).toISOString());
 const change=await app.inject({method:'POST',url:'/api/v1/commercial/catalog/items',headers:auth(token),payload:{referenceKey:ref,status:'active',unitPriceEur:customers.price,channels:['distributore'],b2bReadyFrom:null}});expect(change.statusCode,change.body).toBeLessThan(300);
 const accept=await app.inject({method:'POST',url:`/api/v1/commercial/b2b/offers/${a.id}/accept`,headers:auth(token,{'idempotency-key':'11d-accept'}),payload:{}});expect(accept.statusCode,accept.body).toBeLessThan(300);
 const accepted=await one<{status:string;ship_deadline_at:Date;fail_at:Date;offer_expires_at:Date}>(pool,'SELECT status,ship_deadline_at,fail_at,offer_expires_at FROM com_b2b_orders WHERE id=$1',[a.id]);expect(accepted.status).toBe('accepted');expect(accepted.ship_deadline_at.getTime()).toBe(ready.getTime()+48*H);expect(accepted.fail_at.getTime()).toBe(ready.getTime()+72*H);expect(accepted.offer_expires_at.getTime()).toBe(now.getTime()+48*H);
 await withTx(pool,async tx=>{expect(await expireB2BOffer(tx,a.id,b.due_at)).toBe(false);expect(await expireB2BOffer(tx,b.id,new Date(b.due_at.getTime()-1))).toBe(false);expect(await expireB2BOffer(tx,b.id,b.due_at)).toBe(true);expect(await expireB2BOffer(tx,b.id,b.due_at)).toBe(false);expect(await b2bShipCheck(tx,a.id,new Date(accepted.fail_at.getTime()-1))).toBe(false);});
 const expired=await one<{status:string;penalty_eur:string|null;satisfaction:string|null}>(pool,'SELECT status,penalty_eur::text,satisfaction::text FROM com_b2b_orders WHERE id=$1',[b.id]);expect(expired.status).toBe('cancelled');expect(expired.penalty_eur).toBeNull();expect(expired.satisfaction).toBeNull();
 // The test deliberately does not move the virtual clock or fabricate a next season for the real failure event.
},240000);
