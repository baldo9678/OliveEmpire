import { afterAll, beforeAll, expect, it } from 'vitest';
import { many, one, postEntry, v3522, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';
import { loadWorldV3522 } from '../../packages/database/src/services/v3522/context';
import { ensureDistrictPool } from '../../packages/database/src/services/v3522/customers';
import { b2bOrderWindow } from '../../packages/database/src/services/v3522/b2b-pipeline';
import { orderDraw } from '@olive/simulation/v3522';
const epoch=new Date('2026-11-30T00:00:00Z');
const clock=new VirtualClock(new Date(epoch.getTime()+900000),{allowVirtual:true});
let pool:Pool; let worldId:string; let companyId:string; let token:string;
const district='ES-ARBEQUINA-01';
let app:Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
beforeAll(async()=>{
  ({pool}=await freshDatabase('2026-11-23T00:00:00.000Z',{recurring:false}));
  worldId=await v3522.createWorldV3522(pool,{name:'oil02',epochAt:epoch,seed:'oil02',clockMode:'virtual',climateMode:'synthetic_test'});
  await v3522.enableAlphaMarket(pool,worldId,'m13_v1');
  const {configFromEnv,buildApp}=await import('@olive/api');
  ({app}=await buildApp({pool,clock,config:{...configFromEnv({NODE_ENV:'test',API_ENGINE:'3.5.22'}),defaultWorldName:'oil02'},disableOutboxPolling:true}));
  const r=(await app.inject({method:'POST',url:'/api/v1/auth/register',payload:{email:uniqueEmail('p11a'),password:'password-sicura-123',displayName:'Patch11B',timezone:'Europe/Rome'}})).json() as {token:string;user:{id:string}};
  await app.inject({method:'POST',url:'/api/v1/companies',headers:auth(r.token),payload:{name:'Patch11B'}});
  expect((await app.inject({method:'POST',url:'/api/v1/onboarding/starter',headers:auth(r.token),payload:{districtId:'ES-ARBEQUINA-01',cultivar:'Arbequina',tech:'S'}})).statusCode).toBe(201);
  token=r.token;
  companyId=(await one<{id:string}>(pool,'SELECT company_id AS id FROM company_members WHERE user_id=$1',[r.user.id])).id;
  await withTx(pool,tx=>postEntry(tx,{companyId,eventId:'fixture:cash:11b',postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture capitale',lines:[{accountCode:'1000',debit:'120000.00'},{accountCode:'3000',credit:'120000.00'}]}));
  const rent=await app.inject({method:'POST',url:'/api/v1/industry/sites/rent',headers:auth(token,{'idempotency-key':'rent-oil02-horeca-test'}),payload:{districtId:district,level:1}});
  expect(rent.statusCode,rent.body).toBe(201);
},300000);
afterAll(async()=>{await app?.close();await pool?.end();});
it('una sola latta di Arbequina accede alla quota HoReCa completa senza raddoppiare ordini al replay',async()=>{
 const w=await loadWorldV3522(pool,worldId);
 const ref='Arbequina|IM|olio GDO|IM|PK07';
 const at=new Date(epoch.getTime()+w.clock.seasonSeconds*1000);
 await withTx(pool,async tx=>{
   await ensureDistrictPool(tx,w,district,clock.now());
   await tx.query(`INSERT INTO com_catalog_items(world_id,company_id,reference_key,status,unit_price_eur,horeca_price_eur,channels,created_at,updated_at)
    VALUES($1,$2,$3,'active',40,40,ARRAY['HoReCa'],$4,$4)`,[worldId,companyId,ref,clock.now()]);
   const rows=await many<{id:string}>(tx,"SELECT id FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type='Ristorante' AND oil_l_annata>=150",[worldId,district]);
   const seed=(await one<{seed:string}>(tx,'select seed from worlds where id=$1',[worldId])).seed;
   const targets=rows.filter(c=>{
     const x=orderDraw(JSON.stringify([seed,'catalog-opportunity']),companyId,c.id,at.toISOString());
     return x>0.12 && x<0.6 && orderDraw(seed,companyId,c.id,at.toISOString())<0.3;
   }).slice(0,4);
   expect(targets.length).toBe(4);
   for(const c of targets)await tx.query(`INSERT INTO com_crm_entries(world_id,company_id,customer_id,stage,first_channel,first_season_no,created_at) VALUES($1,$2,$3,'client','agent',1,$4)`,[worldId,companyId,c.id,clock.now()]);
 });
 const run=(time:Date)=>withTx(pool,tx=>b2bOrderWindow(tx,w,companyId,time));
 expect((await run(clock.now())).orders).toBe(0);
 expect((await run(at)).orders).toBe(2);
 expect((await run(at)).orders).toBe(0);
 const orders=await many<{units:number;need:string}>(pool,`select o.units,c.oil_l_annata::text need from com_b2b_orders o join com_customers c on c.id=o.customer_id where o.company_id=$1 and o.reference_key=$2`,[companyId,ref]);
 expect(orders).toHaveLength(2);
 for(const o of orders){expect(o.units%4).toBe(0);expect(o.units*5).toBeLessThanOrEqual(Number(o.need))}
});

it('RAC04 retail: max conferibile e spedizione HoReCa con scorte di magazzino e negozio',async()=>{
 const ref='Arbequina|IM|olio GDO|IM|PK06';
 const site=(await one<{id:string}>(pool,'SELECT id FROM ind_sites WHERE company_id=$1',[companyId])).id;
 const headers=(k:string)=>auth(token,{'idempotency-key':'rac04-shop-'+k});
 const send=(url:string,payload:Record<string,unknown>,k:string)=>app.inject({method:'POST',url,headers:headers(k),payload});
 const build=await send('/api/v1/commercial/retail/centers',{siteId:site,level:1,expectedCapexEur:'15000.00'},'build');
 expect(build.statusCode,build.body).toBe(201);
 const {centerId,readyAt}=build.json();
 await withTx(pool,tx=>v3522.completeRetailBuild(tx,centerId,new Date(readyAt)));
 clock.set(new Date(readyAt));
 const lot=await withTx(pool,async tx=>{
   const loc=await v3522.siteWarehouseLocation(tx,site);
   const id=(await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,cultivar_code,harvest_season,attributes)
     VALUES($1,$2,$3,'OIL','EVO','l',3012,12048,90,$4,0,$4,'Arbequina',1,$5) RETURNING id`,[worldId,companyId,loc,clock.now(),JSON.stringify({reference:ref,formatId:'PK06',netPerUnit:1,units:3012,cls:'EVO',pack:true})])).id;
   await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'produce',3012,12048,90,$5)`,[worldId,companyId,'fixture:'+id,id,clock.now()]);
   await postEntry(tx,{companyId,eventId:'fixture:'+id,postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture RAC04 olio confezionato',lines:[{accountCode:'1200',debit:'12048.00'},{accountCode:'3000',credit:'12048.00'}]});
   await v3522.reserveLot(tx,{worldId,companyId,lotId:id,sourceType:'fixture',sourceId:'shop-test',quantity:6});
   return id;
 });
 const url=`/api/v1/commercial/retail/centers/${centerId}`;
 const available=async()=>{const r=await app.inject({method:'GET',url:url+'/warehouse-lots',headers:auth(token)});expect(r.statusCode,r.body).toBe(200);return r.json().lots.find((l:{id:string})=>l.id===lot);};
 expect(await available()).toMatchObject({units:3006,maxUnits:3000});
 expect((await send(url+'/transfer',{lotId:lot,units:3001},'oversize')).statusCode).toBe(409);
 const tr=await send(url+'/transfer',{lotId:lot,units:3000},'max');expect(tr.statusCode,tr.body).toBe(201);
 const shopLot=tr.json().lotId as string;
 expect(await available()).toMatchObject({units:6,maxUnits:0});
 await withTx(pool,tx=>v3522.releaseLotReservation(tx,companyId,lot,'fixture','shop-test'));
 const customer=await one<{id:string}>(pool,`INSERT INTO com_customers(world_id,district_id,customer_type,size_class,oil_l_annata,origin) VALUES($1,$2,'Ristorante','medium',1000,'test_fixture') RETURNING id`,[worldId,district]);
 const offer=await one<{id:string}>(pool,`INSERT INTO com_b2b_orders(world_id,company_id,customer_id,channel,reference_key,units,unit_price_eur,offered_at,due_at,origin) VALUES($1,$2,$3,'HoReCa',$4,36,10,$5,$6,'test_fixture') RETURNING id`,[worldId,companyId,customer.id,ref,clock.now(),new Date(clock.now().getTime()+3600000)]);
 const view=await app.inject({method:'GET',url:'/api/v1/commercial/b2b',headers:auth(token)});expect(view.statusCode,view.body).toBe(200);
 expect(view.json().offers.find((o:{id:string})=>o.id===offer.id)).toMatchObject({freeUnits:3012});
 const accepted=await send(`/api/v1/commercial/b2b/offers/${offer.id}/accept`,{},'accept');expect(accepted.statusCode,accepted.body).toBe(201);
 expect((await one<{status:string}>(pool,'SELECT status FROM com_b2b_orders WHERE id=$1',[offer.id])).status).toBe('dispatched');
 const left=await many<{id:string;q:string;r:string}>(pool,'SELECT id,quantity::text q,reserved_quantity::text r FROM inventory_lots WHERE id=ANY($1::uuid[])',[[lot,shopLot]]);
 expect(Number(left.find(l=>l.id===lot)!.q)).toBe(0);
 expect(Number(left.find(l=>l.id===shopLot)!.q)).toBe(2976);
 expect(left.every(l=>Number(l.r)===0)).toBe(true);
 expect(await withTx(pool,tx=>v3522.inventoryInvariantViolations(tx,companyId))).toEqual([]);
 expect((await one<{n:string}>(pool,'SELECT count(*)::text n FROM com_receivables WHERE order_id=$1',[offer.id])).n).toBe('1');
 expect((await one<{n:string}>(pool,'SELECT count(*)::text n FROM com_retail_sales WHERE center_id=$1',[centerId])).n).toBe('0');
});
