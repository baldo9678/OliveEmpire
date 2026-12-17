import { afterAll, beforeAll, expect, it } from 'vitest';
import { many, one, postEntry, v3522, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';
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
  worldId=await v3522.createWorldV3522(pool,{name:'patch11b',epochAt:epoch,seed:'patch11b',clockMode:'virtual',climateMode:'synthetic_test'});
  await v3522.enableAlphaMarket(pool,worldId,'m13_v1');
  const {configFromEnv,buildApp}=await import('@olive/api');
  ({app}=await buildApp({pool,clock,config:{...configFromEnv({NODE_ENV:'test',API_ENGINE:'3.5.22'}),defaultWorldName:'patch11b'},disableOutboxPolling:true}));
  const r=(await app.inject({method:'POST',url:'/api/v1/auth/register',payload:{email:uniqueEmail('p11a'),password:'password-sicura-123',displayName:'Patch11B',timezone:'Europe/Rome'}})).json() as {token:string;user:{id:string}};
  await app.inject({method:'POST',url:'/api/v1/companies',headers:auth(r.token),payload:{name:'Patch11B'}});
  expect((await app.inject({method:'POST',url:'/api/v1/onboarding/starter',headers:auth(r.token),payload:{districtId:'IT-NOCELLARA-01',cultivar:'Nocellara',tech:'T'}})).statusCode).toBe(201);
  token=r.token;
  companyId=(await one<{id:string}>(pool,'SELECT company_id AS id FROM company_members WHERE user_id=$1',[r.user.id])).id;
  await withTx(pool,tx=>postEntry(tx,{companyId,eventId:'fixture:cash:11b',postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture capitale',lines:[{accountCode:'1000',debit:'120000.00'},{accountCode:'3000',credit:'120000.00'}]}));
  const rent=await app.inject({method:'POST',url:'/api/v1/industry/sites/rent',headers:auth(token,{'idempotency-key':'rent11b'}),payload:{districtId:district,level:1}});
  expect(rent.statusCode,rent.body).toBe(201);siteId=(rent.json() as {siteId:string}).siteId;
  // Fixture declared: enough warehouse space, no level unlock bypass in normal game.
  await pool.query('UPDATE ind_sites SET warehouse_level=2 WHERE id=$1',[siteId]);
},300000);
afterAll(async()=>{await app?.close();await pool?.end();});
// Filled container fixture: 150 kg, separate container asset, matching movements and ledger.
async function fillFixture(n:number){await withTx(pool,async tx=>{
  for(let k=0;k<n;k++){
    const loc=(await one<{id:string}>(tx,`INSERT INTO storage_locations(world_id,company_id,type,name,capacity,decay_class,unit,site_ref) VALUES($1,$2,'container',$3,150,'none','kg',$4) RETURNING id`,[worldId,companyId,`Fusto fixture ${k}`,siteId])).id;
    const c=(await one<{id:string}>(tx,`INSERT INTO pkg_containers(world_id,company_id,site_id,format_id,location_id,home_location_id,purchase_eur,book_value,status,acquired_at,uses) VALUES($1,$2,$3,'PK04',$4,$4,20,20,'full',$5,1) RETURNING id`,[worldId,companyId,siteId,loc,clock.now()])).id;
    for(const l of [{code:'CONTAINER',cat:'PK04',unit:'unit',qty:1,value:20,attributes:{containerId:c},cultivar:null},{code:'TABLE_OLIVES',cat:'GR',unit:'kg',qty:150,value:450,attributes:{containerId:c,formatId:'PK04',packaged:'direct_transfer',method:'GR',product:'intere',qSnapshot:85,treatedAt:clock.now().toISOString()},cultivar:'Nocellara'}]){
      const id=(await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,cultivar_code,attributes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,85,$9,0,$9,$10,$11) RETURNING id`,[worldId,companyId,loc,l.code,l.cat,l.unit,l.qty,l.value,clock.now(),l.cultivar,JSON.stringify(l.attributes)])).id;
      await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'produce',$5,$6,85,$7)`,[worldId,companyId,`fixture:${id}`,id,l.qty,l.value,clock.now()]);
      await postEntry(tx,{companyId,eventId:`fixture:${id}`,postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture fusto e contenuto',lines:[{accountCode:'1200',debit:l.value.toFixed(2)},{accountCode:'3000',credit:l.value.toFixed(2)}]});
    }
  }
});}
const accept=(id:string,key:string)=>app.inject({method:'POST',url:`/api/v1/commercial/b2b/offers/${id}/accept`,headers:auth(token,{'idempotency-key':key}),payload:{}});
it('50 fusti: offerta reale, domanda residua condivisa, spedizione, incasso e reso; minimi non aggirabili',async()=>{
  const w=await loadWorldV3522(pool,worldId);
  const ref=drumReferences(w).find(x=>x.cultivar==='Nocellara'&&x.method==='GR')!.key;
  expect(drumBenchmark(w,ref)).toBeGreaterThan(0);
  await fillFixture(50);
  const clients=await withTx(pool,async tx=>{
    await ensureDistrictPool(tx,w,district,clock.now());
    const candidates=await many<{id:string;kg:string}>(tx,`SELECT id,table_kg_annata::text AS kg FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type='Distributore' AND table_kg_annata>=7500 ORDER BY id`,[worldId,district]);
    const seed=(await one<{seed:string}>(tx,'SELECT seed FROM worlds WHERE id=$1',[worldId])).seed;
    candidates.sort((a,b)=>orderDraw(seed,companyId,a.id,clock.now().toISOString())-orderDraw(seed,companyId,b.id,clock.now().toISOString()));
    const good=candidates[0]!, low=candidates[1]!; expect(good).toBeTruthy();expect(low).toBeTruthy();
    // Prior demand consumed by another channel (declared fixture), then actual shared rows used by order engine.
    for(const [c,remaining] of [[good,7500],[low,7350]] as const){
      const used=Number(c.kg)-remaining;
      if(used>0) await consumeDemand(tx,w,{customerId:c.id,companyId,product:'table',quantity:used.toFixed(3),sourceType:'test_fixture',sourceId:`prior:${c.id}`,at:clock.now(),exact:true});
      await tx.query(`INSERT INTO com_crm_entries(world_id,company_id,customer_id,stage,first_channel,first_season_no,created_at) VALUES($1,$2,$3,'client','agent',1,$4) ON CONFLICT(company_id,customer_id) DO NOTHING`,[worldId,companyId,c.id,clock.now()]);
    }
    let price=drumBenchmark(w,ref)!*0.8;
    while(acceptanceProbability(w.reg,Number(price.toFixed(4)),drumBenchmark(w,ref)!)<=orderDraw(seed,companyId,good.id,clock.now().toISOString()))price/=2;
    return {good,low,price:price.toFixed(4)};
  });
  const catalog=await app.inject({method:'POST',url:'/api/v1/commercial/catalog/items',headers:auth(token),payload:{referenceKey:ref,status:'active',unitPriceEur:clients.price,channels:['distributore']}});
  expect(catalog.statusCode,catalog.body).toBeLessThan(300);
  await withTx(pool,tx=>b2bOrderWindow(tx,w,companyId,clock.now()));
  const orders=await many<{id:string;customer_id:string;units:number}>(pool,`SELECT id,customer_id,units FROM com_b2b_orders WHERE company_id=$1 AND reference_key=$2 AND status='offered'`,[companyId,ref]);
  const order=orders.find(o=>o.customer_id===clients.good.id)!;expect(order?.units).toBe(50);expect(orders.some(o=>o.customer_id===clients.low.id)).toBe(false);
  // Invalid offered rows are fixtures only; acceptance cannot bypass the rules.
  for(const [channel,units,price,key] of [['distributore',49,clients.price,'small-drum'],['HoReCa',1,'249.9999','small-horeca']] as const){
    const id=(await one<{id:string}>(pool,`INSERT INTO com_b2b_orders(world_id,company_id,customer_id,channel,reference_key,units,unit_price_eur,offered_at,due_at,origin) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'test_fixture') RETURNING id`,[worldId,companyId,clients.low.id,channel,channel==='HoReCa'?'Nocellara|IM|olio GDO|IM|PK07':ref,units,price,clock.now(),new Date(clock.now().getTime()+3600000)])).id;
    const fail=await accept(id,key);expect(fail.statusCode,fail.body).toBeGreaterThanOrEqual(400);expect(fail.body).toMatch(/Minimo/);
  }
  const ok=await accept(order.id,'valid50');expect(ok.statusCode,ok.body).toBeLessThan(300);
  expect((await one<{status:string}>(pool,'SELECT status FROM com_b2b_orders WHERE id=$1',[order.id])).status).toBe('dispatched');
  expect(Number((await one<{n:string}>(pool,`SELECT count(*)::text AS n FROM pkg_containers WHERE company_id=$1 AND status='at_counterparty'`,[companyId])).n)).toBe(50);
  expect(Number((await one<{q:string}>(pool,`SELECT table_kg_remaining::text AS q FROM com_customer_season WHERE customer_id=$1 AND season_no=1`,[clients.good.id])).q)).toBe(0);
  expect(Number((await one<{n:string}>(pool,`SELECT count(*)::text AS n FROM com_demand_consumptions WHERE source_type='b2b_order' AND source_id=$1`,[order.id])).n)).toBe(1);
  const replay=await accept(order.id,'valid50');expect(replay.statusCode,replay.body).toBeLessThan(300);
  const rec=await one<{id:string;due_at:Date;amount_eur:string}>(pool,'SELECT id,due_at,amount_eur::text FROM com_receivables WHERE order_id=$1',[order.id]);
  expect(Number(rec.amount_eur)).toBeCloseTo(Number(clients.price)*50,2);
  await withTx(pool,async tx=>{await collectReceivable(tx,rec.id,rec.due_at);await collectReceivable(tx,rec.id,rec.due_at);});
  const slot=(await one<{slot:Date}>(pool,'SELECT max(slot_at) AS slot FROM pkg_container_returns WHERE company_id=$1',[companyId])).slot;
  await withTx(pool,async tx=>{await processContainerReturns(tx,worldId,slot);expect(await inventoryInvariantViolations(tx,companyId)).toEqual([]);});
  expect(Number((await one<{n:string}>(pool,`SELECT count(*)::text AS n FROM pkg_containers WHERE company_id=$1 AND status='dirty'`,[companyId])).n)).toBe(50);
  expect(Number((await one<{n:string}>(pool,`SELECT count(*)::text AS n FROM com_receivables WHERE order_id=$1`,[order.id])).n)).toBe(1);
},240000);
