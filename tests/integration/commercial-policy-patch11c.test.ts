import { afterAll, beforeAll, expect, it } from 'vitest';
import { many, one, postEntry, v3522, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';
import { gdoParams,openTender } from '../../packages/database/src/services/v3522/gdo-contracts';
import { loadWorldV3522 } from '../../packages/database/src/services/v3522/context';
import { ensureDistrictPool, consumeDemand } from '../../packages/database/src/services/v3522/customers';
import { b2bOrderWindow } from '../../packages/database/src/services/v3522/b2b-pipeline';
import { drumReferences, drumBenchmark } from '../../packages/database/src/services/v3522/industrial-b2b';
import { acceptanceProbability, orderDraw } from '@olive/simulation/v3522';
import { collectReceivable } from '../../packages/database/src/services/v3522/receivables';
import { processContainerReturns } from '../../packages/database/src/services/v3522/warehouse';
import { inventoryInvariantViolations } from '../../packages/database/src/services/v3522/reservations';
const epoch=new Date('2026-11-30T00:00:00Z');
const clock=new VirtualClock(new Date(epoch.getTime()+900000),{allowVirtual:true});
let pool:Pool; let worldId:string; let companyId:string; let token:string; let siteId:string;
const district='IT-NOCELLARA-01';
let app:Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
beforeAll(async()=>{
  ({pool}=await freshDatabase('2026-11-23T00:00:00.000Z',{recurring:false}));
  worldId=await v3522.createWorldV3522(pool,{name:'patch11c',epochAt:epoch,seed:'patch11c',clockMode:'virtual',climateMode:'synthetic_test'});
  await v3522.enableAlphaMarket(pool,worldId,'m13_v1');
  const {configFromEnv,buildApp}=await import('@olive/api');
  ({app}=await buildApp({pool,clock,config:{...configFromEnv({NODE_ENV:'test',API_ENGINE:'3.5.22'}),defaultWorldName:'patch11c'},disableOutboxPolling:true}));
  const r=(await app.inject({method:'POST',url:'/api/v1/auth/register',payload:{email:uniqueEmail('p11a'),password:'password-sicura-123',displayName:'Patch11C',timezone:'Europe/Rome'}})).json() as {token:string;user:{id:string}};
  await app.inject({method:'POST',url:'/api/v1/companies',headers:auth(r.token),payload:{name:'Patch11C'}});
  expect((await app.inject({method:'POST',url:'/api/v1/onboarding/starter',headers:auth(r.token),payload:{districtId:'IT-NOCELLARA-01',cultivar:'Nocellara',tech:'T'}})).statusCode).toBe(201);
  token=r.token;
  companyId=(await one<{id:string}>(pool,'SELECT company_id AS id FROM company_members WHERE user_id=$1',[r.user.id])).id;
  await withTx(pool,tx=>postEntry(tx,{companyId,eventId:'fixture:cash:11c',postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture capitale',lines:[{accountCode:'1000',debit:'120000.00'},{accountCode:'3000',credit:'120000.00'}]}));
  const rent=await app.inject({method:'POST',url:'/api/v1/industry/sites/rent',headers:auth(token,{'idempotency-key':'rent11c'}),payload:{districtId:district,level:1}});
  expect(rent.statusCode,rent.body).toBe(201);siteId=(rent.json() as {siteId:string}).siteId;
  // Fixture declared: enough warehouse space, no level unlock bypass in normal game.
  await pool.query('UPDATE ind_sites SET warehouse_level=2 WHERE id=$1',[siteId]);
},300000);
afterAll(async()=>{await app?.close();await pool?.end();});

it('campagne professionali bloccate e awareness/branding persistenti e idempotenti',async()=>{
 const headers=auth(token,{'idempotency-key':'11c-block'});
 const lead=await app.inject({method:'POST',url:'/api/v1/commercial/campaigns/leads/preview',headers,payload:{district,budgetEur:1000}});
 expect(lead.statusCode,lead.body).toBe(200);expect(lead.json().plan.blocked.join(' ')).toContain('disattivate');
 const gdo=await app.inject({method:'POST',url:'/api/v1/commercial/gdo/leads/preview',headers,payload:{district,customerType:'GDO',category:'table',budgetEur:1000}});expect(gdo.statusCode).toBeGreaterThanOrEqual(400);
 const req={kind:'awareness',budgetEur:5000};
 const p=await app.inject({method:'POST',url:'/api/v1/commercial/retail-marketing/preview',headers,payload:req});expect(p.statusCode,p.body).toBe(200);const quote=p.json().preview;expect(quote.pointsAfter).toBe(10);expect(quote.spendEur).toBe('5000.00');
 const commit={...req,expectedSpendEur:quote.spendEur,expectedPointsAfter:quote.pointsAfter};
 const invest=()=>app.inject({method:'POST',url:'/api/v1/commercial/retail-marketing',headers:auth(token,{'idempotency-key':'11c-awareness'}),payload:commit});
 expect((await invest()).json().created).toBe(true);expect((await invest()).json().created).toBe(false);
 const brandReq={kind:'visual_identity',budgetEur:0};const bp=await app.inject({method:'POST',url:'/api/v1/commercial/retail-marketing/preview',headers,payload:brandReq});expect(bp.statusCode,bp.body).toBe(200);const bq=bp.json().preview;
 const bc=await app.inject({method:'POST',url:'/api/v1/commercial/retail-marketing',headers:auth(token,{'idempotency-key':'11c-brand'}),payload:{...brandReq,expectedSpendEur:bq.spendEur,expectedPointsAfter:bq.pointsAfter}});expect(bc.statusCode,bc.body).toBe(200);
 const state=await app.inject({method:'GET',url:'/api/v1/commercial/retail-marketing',headers});expect(state.statusCode,state.body).toBe(200);expect(state.json().awareness).toBe(10);expect(state.json().brand).toBe(10);
 const rows=await one<{n:string}>(pool,'SELECT count(*)::text AS n FROM com_retail_marketing_investments WHERE company_id=$1',[companyId]);expect(rows.n).toBe('2');
 const agents=await app.inject({method:'GET',url:'/api/v1/commercial/agents/b09',headers});expect(agents.statusCode,agents.body).toBe(200);expect(agents.json().types.find((x:{type:string})=>x.type==='Nazionale').segment).toBe('gdo_pl');
},60000);

it('GDO: gara esistente ma offerte bloccate senza agente nazionale; assunzione sblocca il preventivo',async()=>{
 const w=await loadWorldV3522(pool,worldId); const gp=await gdoParams(pool,worldId);expect(gp).not.toBeNull();
 const id=await withTx(pool,async tx=>{await ensureDistrictPool(tx,w,district,clock.now());const c=await one<{id:string;size_class:string}>(tx,`SELECT id,size_class FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type='GDO' ORDER BY id LIMIT 1`,[worldId,district]);return openTender(tx,w,gp!,{customerId:c.id,size:c.size_class,district,channel:'GDO',category:'table',origin:'test_fixture',companyId:null,at:clock.now()});});
 const referenceKey=Object.entries(w.reg.param<Record<string,string[]>>('packaging.allowed_channels_by_reference')).find(([k,c])=>k.split('|')[3]!=='IM'&&c.includes('GDO'))![0];
 const bid=()=>app.inject({method:'POST',url:`/api/v1/commercial/gdo/tenders/${id}/bids/preview`,headers:auth(token),payload:{referenceKey,unitPriceEur:1}});
 const no=await bid();expect(no.statusCode).toBeGreaterThanOrEqual(400);expect(no.body).toContain('agente nazionale');
 const hire=await app.inject({method:'POST',url:'/api/v1/commercial/agents/hire',headers:auth(token,{'idempotency-key':'11c-national'}),payload:{type:'Nazionale',homeDistrict:district,category:'table'}});expect(hire.statusCode,hire.body).toBe(201);
 const yes=await bid();expect(yes.statusCode,yes.body).toBe(200);expect(yes.json().preview).toBeDefined();
},60000);
