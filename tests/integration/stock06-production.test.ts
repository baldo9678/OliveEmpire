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
  const rent=await app.inject({method:'POST',url:'/api/v1/industry/sites/rent',headers:auth(token,{'idempotency-key':'rent11c-stock06'}),payload:{districtId:district,level:1}});
  expect(rent.statusCode,rent.body).toBe(201);siteId=(rent.json() as {siteId:string}).siteId;
  // Fixture declared: enough warehouse space, no level unlock bypass in normal game.
},300000);
afterAll(async()=>{await app?.close();await pool?.end();});

it('STOCK06: 200 kg three silos and direct DN → drums and buckets with reservations',async()=>{
 const act=(path:string,payload:unknown)=>app.inject({method:'POST',url:path,headers:auth(token,{'idempotency-key':'stock06-'+Math.random().toString(36).slice(2)}),payload:payload as Record<string,unknown>});
 const H=3600000;
 const {drainDue,V3522_ENGINE_VERSION}=await import('@olive/database');
 const advance=async(h:number)=>{const end=new Date(clock.now().getTime()+h*H);for(let n=0;n<200;n++){const x=await drainDue(pool,v3522.handlersV3522({}),{workerId:'stock06',now:end,leaseSeconds:60,engineVersion:V3522_ENGINE_VERSION});if(!x.processed)break;}clock.set(end);};
 await withTx(pool,tx=>postEntry(tx,{companyId,eventId:'stock06:cash',postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture capitale',lines:[{accountCode:'1000',debit:'300000.00'},{accountCode:'3000',credit:'300000.00'}]}));
 for(const family of ['DN','CF']){const a=await act(`/api/v1/industry/sites/${siteId}/machines`,{family,level:1});expect(a.statusCode,a.body).toBe(201);}
 const t=await act(`/api/v1/industry/sites/${siteId}/tanks`,{kind:'silo_block',level:1});expect(t.statusCode,t.body).toBe(201);
 const tanks=await many<{location_id:string}>(pool,'SELECT location_id FROM ind_silo_tanks WHERE site_id=$1 ORDER BY ord',[siteId]);
 expect(tanks.length).toBeGreaterThanOrEqual(3);
 const w=await loadWorldV3522(pool,worldId);
 expect(drumReferences(w).some(x=>x.cultivar==='Nocellara'&&x.method==='SV'&&x.product==='denocciolate')).toBe(true);
 const fixture=async(i:number,qty:number,product:string,method='SV')=>withTx(pool,async tx=>{
  const loc=tanks[i]!.location_id;
  await tx.query(`UPDATE ind_silo_tanks SET status='mature',cultivar='Nocellara',calibre='large',maturity='green',campaign_season=1 WHERE location_id=$1`,[loc]);
  const attrs={method,product,calibre:'large',maturity:{table:'green',oil:'early'},districtId:district,qSnapshot:90,treatedAt:clock.now().toISOString(),tech:'T',wip:false};
  const expires=new Date(clock.now().getTime()+120*H);
  const lot=await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,expires_at,cultivar_code,harvest_season,attributes) VALUES($1,$2,$3,'TABLE_OLIVES',$4,'kg',$5,0,90,$6,0,$6,$7,'Nocellara',1,$8) RETURNING id`,[worldId,companyId,loc,product==='intere'?method:`${method}:${product}`,qty,clock.now(),expires,JSON.stringify(attrs)]);
  await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'produce',$5,0,90,$6)`,[worldId,companyId,'fixture:'+lot.id,lot.id,qty,clock.now()]);return lot.id;
 });
 const ids=[await fixture(0,70,'denocciolate'),await fixture(1,60,'denocciolate'),await fixture(2,70,'denocciolate')];
 for(const [sku,units] of [['PK04',6],['PK03',26]] as const){const a=await act(`/api/v1/warehouse/sites/${siteId}/packaging`,{sku,units,supplierTier:'regionale'});expect(a.statusCode,a.body).toBe(201);}
 const noPallet=await act(`/api/v1/warehouse/sites/${siteId}/packaging`,{sku:'pallet',units:1,supplierTier:'regionale'});expect(noPallet.statusCode).toBe(409);
 const noCarton=await act(`/api/v1/warehouse/sites/${siteId}/packaging`,{sku:"carton",units:1,supplierTier:"regionale"});expect(noCarton.statusCode).toBe(409);
 await advance(2);
 const path=`/api/v1/warehouse/sites/${siteId}/fill/group`;const groupBody={sourceLotId:ids[0],formatId:'PK04',count:1};
 const fq=await act(path+'/preview',groupBody);expect(fq.statusCode,fq.body).toBe(200);expect(fq.json().quote.quantity).toBe(150);
 const filled=await act(path,{...groupBody,expectedToken:fq.json().quote.token});expect(filled.statusCode,filled.body).toBe(201);
 const left=await one<{kg:string;n:string}>(pool,`SELECT sum(quantity)::text AS kg,count(DISTINCT location_id)::text AS n FROM inventory_lots WHERE id=ANY($1::uuid[]) AND status='available'`,[ids]);
 expect([Number(left.kg),Number(left.n)]).toEqual([50,1]);
 const more=[await fixture(0,20,'denocciolate'),await fixture(1,20,'denocciolate')];
 const compact=await act(`/api/v1/warehouse/sites/${siteId}/consolidate`,{});expect(compact.statusCode,compact.body).toBe(200);
 const compacted=await one<{kg:string;n:string}>(pool,`SELECT sum(quantity)::text AS kg,count(DISTINCT location_id)::text AS n FROM inventory_lots WHERE id=ANY($1::uuid[]) AND status='available'`,[[...ids,...more]]);
 expect([Number(compacted.kg),Number(compacted.n)]).toEqual([90,1]);
 // 10 kg package from three physically different silos, each below one package.
 const pa=await fixture(0,4,'intere','DO'),pb=await fixture(1,3,'intere','DO'),pc=await fixture(2,3,'intere','DO');
 const packPath=`/api/v1/industry/sites/${siteId}/packaging/batch`;const packBody={lotId:pa,formatId:'PK03',units:1,formats:[{formatId:'PK03',units:1}]};
 const packPreview=await act(packPath+'/preview',packBody);expect(packPreview.statusCode,packPreview.body).toBe(200);
 const packStart=await act(packPath,{...packBody,expectedToken:packPreview.json().quote.token});expect(packStart.statusCode,packStart.body).toBe(201);
 const packSources=await many<{lot_id:string}>(pool,`SELECT lot_id FROM inventory_reservations WHERE source_id=$1 AND lot_id=ANY($2::uuid[]) AND state='active'`,[packStart.json().jobIds[0],[pa,pb,pc]]);expect(packSources).toHaveLength(3);
 await advance(1);
 const raw=await fixture(0,400,'intere');const raw2=await fixture(1,400,'intere');const raw3=await fixture(2,200,'intere');
 const secPath=`/api/v1/industry/sites/${siteId}/secondary`;const body={lotId:raw,product:'denocciolate',kg:1000,formats:[{formatId:'PK04',units:4},{formatId:'PK03',units:20}]};
 const short=await act(secPath+'/preview',{...body,formats:[{formatId:'PK03',units:26}]});expect(short.statusCode,short.body).toBe(200);expect(short.json().blocked).toContain('Secchiello 10 kg: richiesti 26, liberi in sede 25, mancanti 1 pz');
 const pv=await act(secPath+'/preview',body);expect(pv.statusCode,pv.body).toBe(200);expect(pv.json().blocked).toEqual([]);expect(pv.json().sourceLots).toBe(3);expect(pv.json().availableKg).toBe(1000);
 const started=await act(secPath,{...body,expectedCashEur:pv.json().chain.cashEur});expect(started.statusCode,started.body).toBe(201);
 expect(Number((await one<{n:string}>(pool,`SELECT count(*)::text AS n FROM inventory_reservations WHERE source_type='secondary_final' AND source_id=$1 AND state='active'`,[started.json().jobId])).n)).toBeGreaterThan(0);
 await advance(pv.json().chain.realH+10);
 const jobs=await many<{kind:string;status:string;blocked_reason:string|null}>(pool,`SELECT kind,status,blocked_reason FROM ind_jobs WHERE id=$1 OR idempotency_key LIKE $2`,[started.json().jobId,`secondary-destination:${started.json().jobId}:%`]);
 expect(jobs).toHaveLength(2);expect(jobs.every(x=>x.status==='completed'&&!x.blocked_reason)).toBe(true);
 const produced=await one<{n:string}>(pool,`SELECT jsonb_array_length(detail->'outputs')::text AS n FROM ind_jobs WHERE id=$1`,[started.json().jobId]);expect(Number(produced.n)).toBe(3);
 const drum=await one<{n:string}>(pool,`SELECT count(*)::text AS n FROM pkg_containers WHERE company_id=$1 AND status='full' AND format_id='PK04'`,[companyId]);expect(Number(drum.n)).toBe(5);
 // PALLET02: old orders leave immediately even before the former window closes.
 await pool.query(`UPDATE alpha_market_worlds SET params=params||'{"b2b":1,"intraDistrictBand":1,"partialPallet":0}'::jsonb WHERE world_id=$1`,[worldId]);
 const packed=await one<{ref:string}>(pool,`SELECT attributes->>'reference' AS ref FROM inventory_lots WHERE company_id=$1 AND attributes->>'formatId'='PK03' AND category_code='SV:denocciolate' AND status='available' LIMIT 1`,[companyId]);
 const orderId=await withTx(pool,async tx=>{
  await ensureDistrictPool(tx,await loadWorldV3522(tx,worldId),district,clock.now());
  const c=await one<{id:string}>(tx,`SELECT id FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type='Ristorante' LIMIT 1`,[worldId,district]);
  return (await one<{id:string}>(tx,`INSERT INTO com_b2b_orders(world_id,company_id,customer_id,channel,reference_key,units,unit_price_eur,offered_at,due_at,origin,status,priority,sub_pallet,aggregation_status,window_ends_at,decided_at) VALUES($1,$2,$3,'HoReCa',$4,5,50,$5,$6,'test_fixture','accepted',1,true,'open',$7,$5) RETURNING id`,[worldId,companyId,c.id,packed.ref,clock.now(),new Date(clock.now().getTime()+H*10),new Date(clock.now().getTime()+H*24)])).id;
 });
 const dispatched=await act('/api/v1/commercial/b2b/dispatch',{});expect(dispatched.statusCode,dispatched.body).toBe(200);expect(dispatched.json().dispatched).toBe(1);
 expect(await one<{status:string;aggregation_status:string|null}>(pool,'SELECT status,aggregation_status FROM com_b2b_orders WHERE id=$1',[orderId])).toMatchObject({status:'dispatched',aggregation_status:null});
 expect(Number((await one<{n:string}>(pool,'SELECT count(*)::text AS n FROM com_receivables WHERE order_id=$1',[orderId])).n)).toBe(1);
 const fresh=async(units:number,priority:number)=>withTx(pool,async tx=>{
  const c=await one<{id:string}>(tx,`SELECT id FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type='Ristorante' ORDER BY id LIMIT 1`,[worldId,district]);
  return (await one<{id:string}>(tx,`INSERT INTO com_b2b_orders(world_id,company_id,customer_id,channel,reference_key,units,unit_price_eur,offered_at,due_at,origin,status,priority,decided_at) VALUES($1,$2,$3,'HoReCa',$4,$5,50,$6,$7,'test_fixture','accepted',$8,$6) RETURNING id`,[worldId,companyId,c.id,packed.ref,units,clock.now(),new Date(clock.now().getTime()+H*10),priority])).id;
 });
 const ready=await fresh(5,1), missing=await fresh(50,2);
 const freshDispatch=await act('/api/v1/commercial/b2b/dispatch',{});expect(freshDispatch.statusCode,freshDispatch.body).toBe(200);expect(freshDispatch.json().dispatched).toBe(1);
 expect((await one<{status:string}>(pool,'SELECT status FROM com_b2b_orders WHERE id=$1',[ready])).status).toBe('dispatched');
 expect((await one<{status:string}>(pool,'SELECT status FROM com_b2b_orders WHERE id=$1',[missing])).status).toBe('accepted');
 expect(Number((await one<{n:string}>(pool,'SELECT count(*)::text AS n FROM com_receivables WHERE order_id=$1',[missing])).n)).toBe(0);

 expect((await act('/api/v1/commercial/b2b/dispatch',{})).json().dispatched).toBe(0);
 // QUEUE01: a single DN machine books consecutive jobs, with stock and final drums reserved.
 const scAsset=await act(`/api/v1/industry/sites/${siteId}/machines`,{family:'SC',level:1});expect(scAsset.statusCode,scAsset.body).toBe(201);
 const scRaw=await fixture(1,300,'intere','DO');
 const queueRaw=await fixture(0,800,'intere');
 const first=await act(secPath,{lotId:queueRaw,product:'denocciolate',kg:300});
 expect(first.statusCode,first.body).toBe(201);expect(first.json().status).toBe('running');
 const scJob=await act(secPath,{lotId:scRaw,product:'schiacciate',kg:300});
 expect(scJob.statusCode,scJob.body).toBe(201);expect(scJob.json().status).toBe('running');expect(scJob.json().startAt).toBe(first.json().startAt);

 const qb={lotId:queueRaw,product:'denocciolate',kg:300,formats:[{formatId:'PK04',units:1}]};
 const qp=await act(secPath+'/preview',qb);expect(qp.statusCode,qp.body).toBe(200);expect(qp.json().blocked).toEqual([]);expect(qp.json().queued).toBe(true);
 const second=await act(secPath,qb);expect(second.statusCode,second.body).toBe(201);expect(second.json().status).toBe('queued');expect(Date.parse(second.json().startAt)).toBeGreaterThan(Date.parse(first.json().endAt));
 const noDoubleDrum=await act(secPath+'/preview',{lotId:queueRaw,product:'denocciolate',kg:200,formats:[{formatId:'PK04',units:1}]});
 expect(noDoubleDrum.json().blocked.some((x:string)=>x.includes('liberi in sede 0'))).toBe(true);
 const third=await act(secPath,{lotId:queueRaw,product:'denocciolate',kg:200});expect(third.statusCode,third.body).toBe(201);expect(third.json().status).toBe('queued');expect(Date.parse(third.json().startAt)).toBeGreaterThan(Date.parse(second.json().endAt));
 const over=await act(secPath+'/preview',{lotId:queueRaw,product:'denocciolate',kg:1});expect(over.json().blocked.length).toBeGreaterThan(0);
 const matrix=await app.inject({method:'GET',url:`/api/v1/industry/sites/${siteId}/silos`,headers:auth(token)});
 expect(matrix.statusCode,matrix.body).toBe(200);expect(matrix.json().secondaryJobs.filter((x:any)=>x.status==='queued')).toHaveLength(2);
 expect(Number((await one<{n:string}>(pool,`SELECT reserved_quantity::text AS n FROM inventory_lots WHERE id=$1`,[queueRaw])).n)).toBe(800);
 const next=Date.parse(second.json().startAt)+10;
 await advance((next-clock.now().getTime())/H);
 expect((await one<{status:string}>(pool,'SELECT status FROM ind_jobs WHERE id=$1',[second.json().jobId])).status).toBe('running');
 expect((await one<{status:string}>(pool,'SELECT status FROM ind_jobs WHERE id=$1',[first.json().jobId])).status).toBe('completed');
 await advance((Date.parse(third.json().endAt)-clock.now().getTime())/H+0.01);
 const qjobs=await many<{status:string;blocked_reason:string|null}>(pool,'SELECT status,blocked_reason FROM ind_jobs WHERE id=ANY($1::uuid[])',[[first.json().jobId,second.json().jobId,third.json().jobId,scJob.json().jobId]]);
 expect(qjobs).toHaveLength(4);expect(qjobs.every(j=>j.status==='completed'&&!j.blocked_reason)).toBe(true);
 
 expect(await withTx(pool,tx=>inventoryInvariantViolations(tx,companyId))).toEqual([]);
},60000);

it('SILO01: clears six sub-kg mature tanks, preserves useful and reserved stock, no cash charge',async()=>{
 const asset=(await one<{block_asset_id:string}>(pool,'SELECT block_asset_id FROM ind_silo_tanks WHERE site_id=$1 LIMIT 1',[siteId])).block_asset_id;
 const fixture=async(quantities:number[],status='mature',reserved=false,extra:Record<string,unknown>={})=>withTx(pool,async tx=>{
  const loc=(await one<{id:string}>(tx,`INSERT INTO storage_locations(world_id,company_id,type,name,capacity,decay_class,unit,district_code,asset_ref) VALUES($1,$2,'mensa_silo','SILO01 fixture',3500,'table','kg',$3,$4) RETURNING id`,[worldId,companyId,district,asset])).id;
  await tx.query(`INSERT INTO ind_silo_tanks(location_id,company_id,site_id,block_asset_id,ord,cultivar,calibre,maturity,campaign_season,status) VALUES($1,$2,$3,$4,999,'Nocellara','large','green',1,$5)`,[loc,companyId,siteId,asset,status]);
  const ids:string[]=[];
  for(const qty of quantities){
   const attrs={method:'SV',product:'denocciolate',calibre:'large',wip:false,...extra};
   const lot=(await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,cultivar_code,harvest_season,attributes) VALUES($1,$2,$3,'TABLE_OLIVES','SV:denocciolate','kg',$4,1.25,90,$5,0,$5,'Nocellara',1,$6) RETURNING id`,[worldId,companyId,loc,qty,clock.now(),JSON.stringify(attrs)])).id;
   await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'produce',$5,1.25,90,$6)`,[worldId,companyId,'fixture:'+lot,lot,qty,clock.now()]);
   await postEntry(tx,{companyId,eventId:'fixture:'+lot,postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture residuo',lines:[{accountCode:'1200',debit:'1.25'},{accountCode:'3000',credit:'1.25'}]});
   if(reserved)await tx.query(`INSERT INTO inventory_reservations(world_id,company_id,lot_id,source_type,source_id,quantity) VALUES($1,$2,$3,'fixture','silo-reserved',$4)`,[worldId,companyId,lot,qty]);
   ids.push(lot);
  }
  return {loc,ids};
 });
 const small=[];for(let i=0;i<6;i++)small.push(await fixture(i===0?[0.23,0.23]:[0.46],'mature',false,{fixtureGroup:'isolated-'+i}));
 const exact=await fixture([1]);const useful=await fixture([0.6,0.6]);const reserved=await fixture([0.46],'mature',true);const maturing=await fixture([0.46],'maturing');
 // P2P logistics identify separate transactions, not different olives. Recover 1.2 kg before scrapping.
 const p2pa=await fixture([0.6],'mature',false,{fixtureGroup:'p2p',p2pContractId:'A',purchasedFrom:'seller-a',freightEur:'15.00',status:'delivered',deliveredAt:'2026-01-01'});
 const p2pb=await fixture([0.6],'mature',false,{fixtureGroup:'p2p',p2pContractId:'B',purchasedFrom:'seller-b',freightEur:'30.00',status:'delivered',deliveredAt:'2026-01-02'});
 const npca=await fixture([0.4],'mature',false,{fixtureGroup:'npc',origin:'npc_purchase',alphaNpc:true,drums:1,container:'fusti PK04 NPC travasati al ritiro'});
 const npcb=await fixture([0.7],'mature',false,{fixtureGroup:'npc',origin:'npc_purchase',alphaNpc:true,drums:12,container:'fusti PK04 NPC travasati al ritiro'});
 const protectedA=await fixture([0.7],'mature',false,{fixtureGroup:'protected'});
 const protectedB=await fixture([0.6],'mature',true,{fixtureGroup:'protected'});

 const balance=async(code:string)=>Number((await one<{balance:string}>(pool,'SELECT balance::text FROM accounts WHERE company_id=$1 AND code=$2',[companyId,code])).balance);
 const cash=await balance('1000'),cost=await balance('5100'),inventory=await balance('1200');
 await withTx(pool,tx=>v3522.scrapSmallOliveSilosWorldTx(tx,worldId,clock.now()));
 const states=await many<{status:string;campaign_season:number}>(pool,'SELECT status,campaign_season FROM ind_silo_tanks WHERE location_id=ANY($1::uuid[])',[small.map(x=>x.loc)]);
 expect(states).toHaveLength(6);expect(states.every(x=>x.status==='empty'&&x.campaign_season===1)).toBe(true);
 for(const group of [[p2pa,p2pb],[npca,npcb]]){
   const recovered=await many<{location_id:string;quantity:string;status:string}>(pool,'SELECT location_id,quantity::text,status FROM inventory_lots WHERE id=ANY($1::uuid[])',[group.flatMap(x=>x.ids)]);
   expect(recovered).toHaveLength(2);expect(recovered.every(x=>x.status==='available')).toBe(true);
   expect(new Set(recovered.map(x=>x.location_id)).size).toBe(1);
   expect(recovered.reduce((n,x)=>n+Number(x.quantity),0)).toBeGreaterThanOrEqual(1);
 }
 const protectedRows=await many<{status:string}>(pool,'SELECT status FROM inventory_lots WHERE id=ANY($1::uuid[])',[[...protectedA.ids,...protectedB.ids]]);
 expect(protectedRows.every(x=>x.status==='available')).toBe(true);

 const lots=await many<{status:string;quantity:string;book_value:string}>(pool,'SELECT status,quantity::text,book_value::text FROM inventory_lots WHERE id=ANY($1::uuid[])',[small.flatMap(x=>x.ids)]);
 expect(lots).toHaveLength(7);expect(lots.every(x=>x.status==='scrapped'&&Number(x.quantity)===0&&Number(x.book_value)===0)).toBe(true);
 const remaining=await many<{status:string;quantity:string}>(pool,'SELECT status,quantity::text FROM inventory_lots WHERE id=ANY($1::uuid[])',[[exact,useful,reserved,maturing].flatMap(x=>x.ids)]);
 expect(remaining).toHaveLength(5);expect(remaining.every(x=>x.status==='available')).toBe(true);
 expect(await balance('1000')).toBe(cash);
 expect(await balance('5100')-cost).toBeCloseTo(8.75,2);expect(inventory-await balance('1200')).toBeCloseTo(8.75,2);
 expect(await withTx(pool,tx=>v3522.scrapSmallOliveSilosTx(tx,worldId,companyId,siteId,clock.now()))).toEqual({freed:0,scrappedKg:0,writeOffEur:'0.00'});
 // Actual 1 kg package assembled from two individual sub-kg P2P lots.
 const act=(path:string,payload:unknown)=>app.inject({method:'POST',url:path,headers:auth(token,{'idempotency-key':'resid-'+Math.random().toString(36).slice(2)}),payload:payload as Record<string,unknown>});
 const buy=await act(`/api/v1/warehouse/sites/${siteId}/packaging`,{sku:'PK02',units:2,supplierTier:'regionale'});expect(buy.statusCode,buy.body).toBe(201);
 const {drainDue,V3522_ENGINE_VERSION}=await import('@olive/database');
 const advance=async(h:number)=>{const end=new Date(clock.now().getTime()+h*3600000);for(let n=0;n<200;n++){const x=await drainDue(pool,v3522.handlersV3522({}),{workerId:'p2presid',now:end,leaseSeconds:60,engineVersion:V3522_ENGINE_VERSION});if(!x.processed)break;}clock.set(end);};
 await advance(2);
 const request={siteId,lotId:p2pa.ids[0]!,formatId:'PK02',units:1};
 const pv=await v3522.packPreview(pool,worldId,companyId,request,clock.now());expect(pv.authorize.blocked).toEqual([]);
 const job=await v3522.startPack(pool,{worldId,companyId,userId:'engine:test',request,now:clock.now(),idempotencyKey:'p2p-resid-pkg'});
 await advance(2);
 const prod=await one<{status:string;detail:{outputs:Array<{lotId:string}>;inputs:Array<{lotId:string;qty:string}>}}>(pool,'SELECT status,detail FROM ind_jobs WHERE id=$1',[job.jobId]);expect(prod.status).toBe('completed');expect(prod.detail.inputs).toHaveLength(2);
 const lineage=await many<{parent_lot_id:string;qty:string}>(pool,`SELECT parent_lot_id,consumed_quantity::text AS qty FROM lot_lineage WHERE child_lot_id=$1 AND parent_lot_id=ANY($2::uuid[])`,[prod.detail.outputs[0]!.lotId,[...p2pa.ids,...p2pb.ids]]);
 expect(lineage).toHaveLength(2);expect(lineage.reduce((n,x)=>n+Number(x.qty),0)).toBeCloseTo(1,6);
 const batchInput={worldId,companyId,userId:'engine:test',request:{siteId,lotId:npca.ids[0]!,formatId:'PK02',units:1},now:clock.now(),idempotencyKey:'npc-resid-pkg'};
 const max=await v3522.packBatchMax(pool,batchInput);expect(max.maxUnits).toBe(1);
 const plan=await v3522.packBatch(pool,batchInput,false);expect(plan.quote.units).toBe(1);
 const confirm=await v3522.packBatch(pool,batchInput,true,plan.quote.token);expect(confirm.jobIds).toHaveLength(1);
 await advance(2);
 const done=await one<{status:string;detail:{inputs:Array<{lotId:string;qty:string}>}}>(pool,'SELECT status,detail FROM ind_jobs WHERE id=$1',[confirm.jobIds[0]]);
 expect(done.status).toBe('completed');expect(done.detail.inputs).toHaveLength(2);


 expect(await withTx(pool,tx=>inventoryInvariantViolations(tx,companyId))).toEqual([]);
},60000);

it('CREDIT02: a reserved wholesale order does not break drum and agricultural purchase quotes',async()=>{
 const act=(path:string,payload:Record<string,unknown>)=>app.inject({method:'POST',url:path,headers:auth(token,{'idempotency-key':'credit02-'+Math.random().toString(36).slice(2)}),payload});
 const w=await loadWorldV3522(pool,worldId);
 const lot=await one<{id:string}>(pool,`SELECT id FROM inventory_lots WHERE company_id=$1 AND product_code='TABLE_OLIVES' AND attributes->>'formatId'='PK04' AND status='available' AND quantity-reserved_quantity>=150 LIMIT 1`,[companyId]);
 const ref=drumReferences(w).find(x=>x.cultivar==='Nocellara'&&x.method==='SV'&&x.product==='denocciolate')!.key;
 const order=await withTx(pool,async tx=>{
  const c=await one<{id:string}>(tx,`SELECT id FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type='Grossista' LIMIT 1`,[worldId,district]);
  const o=await one<{id:string}>(tx,`INSERT INTO com_b2b_orders(world_id,company_id,customer_id,channel,reference_key,units,unit_price_eur,offered_at,due_at,origin,status,priority,decided_at) VALUES($1,$2,$3,'grossista',$4,50,500,$5,$6,'test_fixture','accepted',10,$5) RETURNING id`,[worldId,companyId,c.id,ref,clock.now(),new Date(clock.now().getTime()+36000000)]);
  const {reserveLot}=await import('../../packages/database/src/services/v3522/reservations');
  await reserveLot(tx,{worldId,companyId,lotId:lot.id,sourceType:'b2b_order',sourceId:o.id+'#0',quantity:150});
  return o.id;
 });
 const pkg=await act(`/api/v1/warehouse/sites/${siteId}/packaging/preview`,{sku:'PK04',units:300,supplierTier:'regionale'});
 expect(pkg.statusCode,pkg.body).toBe(200);
 expect(pkg.json().quote.totalEur).toBe('10500.00');
 for(const sku of ['FT01','CO01']){
  const body={districtId:district,sku,qtyKg:10,supplierTier:'regionale'};
  const r=await act('/api/v1/agronomy/materials/quote',body);expect(r.statusCode,r.body).toBe(200);
  expect(r.json().quote.payment).toBeDefined();
  const buy=await act('/api/v1/agronomy/materials/orders',{...body,expectedTotalEur:r.json().quote.totalEur,expectedCreditEur:r.json().quote.payment.creditEur});expect(buy.statusCode,buy.body).toBe(201);
 }
 const purchase=await act(`/api/v1/warehouse/sites/${siteId}/packaging`,{sku:'PK04',units:300,supplierTier:'regionale'});expect(purchase.statusCode,purchase.body).toBe(201);
 const f=await (await import('../../packages/database/src/services/v3522/credit')).startupContractualFlows(pool,w,companyId,clock.now());expect(f.eur.isFinite()).toBe(true);
 expect((await one<{status:string}>(pool,'SELECT status FROM com_b2b_orders WHERE id=$1',[order])).status).toBe('accepted');
 expect(await withTx(pool,tx=>inventoryInvariantViolations(tx,companyId))).toEqual([]);
},60000);

it('BALANCE01: actual alpha order windows enforce the rolling wholesale quota and preserve the first-season gate',async()=>{
 const w=await loadWorldV3522(pool,worldId);
 const first=new Date(w.epoch.getTime()+w.clock.seasonSeconds*1000);
 const windowH=w.reg.param<number>('commercial.b2b_aggregation_min_window_h');
 const H=3600000;
 const refs=drumReferences(w).filter(x=>x.cultivar==='Nocellara').slice(0,5);
 expect(refs.length).toBe(5);
 await withTx(pool,async tx=>{
  const clients=await many<{id:string}>(tx,`SELECT id FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type IN ('Distributore','Grossista') ORDER BY id LIMIT 30`,[worldId,district]);
  expect(clients.length).toBeGreaterThan(5);
  for(const c of clients){
   await tx.query(`UPDATE com_customers SET table_kg_annata=500000 WHERE id=$1`,[c.id]);
   await tx.query(`INSERT INTO com_crm_entries(world_id,company_id,customer_id,stage,first_channel,first_season_no,created_at) VALUES($1,$2,$3,'client','agent',1,$4) ON CONFLICT(company_id,customer_id) DO UPDATE SET stage='client'`,[worldId,companyId,c.id,w.epoch]);
  }
  for(const r of refs)await tx.query(`INSERT INTO com_catalog_items(world_id,company_id,reference_key,status,unit_price_eur,channels,created_at,updated_at) VALUES($1,$2,$3,'active',$4,ARRAY['distributore'],$5,$5) ON CONFLICT(company_id,reference_key) DO NOTHING`,[worldId,companyId,r.key,Math.max(1,drumBenchmark(w,r.key)!*.5),w.epoch]);
 });
 const before=await withTx(pool,tx=>b2bOrderWindow(tx,w,companyId,new Date(first.getTime()-H)));
 expect(before.orders).toBe(0);
 for(let h=0;h<72;h+=windowH)await withTx(pool,tx=>b2bOrderWindow(tx,w,companyId,new Date(first.getTime()+h*H)));
 const orders=await many<{offered_at:Date;units:string}>(pool,`SELECT o.offered_at,sum(l.units)::text AS units FROM com_b2b_orders o JOIN com_b2b_order_lines_v l ON l.order_id=o.id WHERE o.company_id=$1 AND o.origin='crm' AND o.channel IN ('distributore','grossista') AND o.offered_at>=$2 GROUP BY o.id ORDER BY o.offered_at`,[companyId,first]);
 expect(orders.length).toBeGreaterThan(0);
 expect(orders.length).toBeLessThanOrEqual(3);
 expect(orders.every(o=>Number(o.units)===50)).toBe(true);
 for(let i=1;i<orders.length;i++)expect(orders[i]!.offered_at.getTime()-orders[i-1]!.offered_at.getTime()).toBeGreaterThanOrEqual(24*H);
},60000);

it('AGENT TIERS: national table agent can acquire distributors, and new baskets scale with the CRM source',async()=>{
 const w=await loadWorldV3522(pool,worldId);
 const H=3600000;
 const first=new Date(w.epoch.getTime()+w.clock.seasonSeconds*1000);
 const step=w.reg.param<number>('commercial.b2b_aggregation_min_window_h');
 // National hire preview is still GDO/PL but adds distributors for table olives only.
 const preview=async(category:'table'|'oil')=>app.inject({method:'POST',url:'/api/v1/commercial/agents/hire/preview',headers:auth(token),payload:{type:'Nazionale',homeDistrict:district,category}});
 const table=await preview('table');expect(table.statusCode,table.body).toBe(200);
 expect(table.json().preview.customerTypes).toEqual(expect.arrayContaining(['GDO','Private label','Grossista','Distributore']));
 expect(table.json().preview.maxDrums).toBe(300);
 const oil=await preview('oil');expect(oil.statusCode,oil.body).toBe(200);expect(oil.json().preview.customerTypes).not.toContain('Distributore');
 const intl=await app.inject({method:'POST',url:'/api/v1/commercial/agents/hire/preview',headers:auth(token),payload:{type:'International Key Account',homeDistrict:district,category:'table'}});
 expect(intl.statusCode,intl.body).toBe(200);expect(intl.json().preview.blocked.length).toBeGreaterThan(0);
 // Create test agents without scheduling unrelated events; reassignment is a fixture only.
 for(const [type,cap,offset] of [['Locale',75,72],['Regionale',150,96],['Nazionale',300,120]] as const){
  const at=new Date(first.getTime()+offset*H);
  const a=await one<{id:string}>(pool,`INSERT INTO com_agents(world_id,company_id,agent_type,home_district,category,status,fixed_eur,commission,prospects_annata,conversion,period_started_at,period_ends_at,hired_at,idempotency_key)
    VALUES($1,$2,$3,$4,'table','active',0,0,20,1,$5,$6,$5,$7) RETURNING id`,[worldId,companyId,type,district,at,new Date(at.getTime()+24*H),'tier-'+type]);
  // Use only the corresponding client's agent attribution; all three fixture agents coexist in the CRM.
  await pool.query(`UPDATE com_crm_entries e SET agent_id=$2 FROM com_customers c WHERE e.company_id=$1 AND c.id=e.customer_id AND c.customer_type IN ('Distributore','Grossista')`,[companyId,a.id]);
  await pool.query(`UPDATE com_customer_season cs SET table_kg_remaining=50000000 FROM com_crm_entries e WHERE e.company_id=$1 AND cs.customer_id=e.customer_id AND cs.season_no=2`,[companyId]);
  for(let h=offset;h<offset+24;h+=step)await withTx(pool,tx=>b2bOrderWindow(tx,w,companyId,new Date(first.getTime()+h*H)));
  const orders=await many<{units:string}>(pool,`SELECT sum(l.units)::text AS units FROM com_b2b_orders o JOIN com_b2b_order_lines_v l ON l.order_id=o.id WHERE o.company_id=$1 AND o.origin='crm' AND o.channel IN ('distributore','grossista') AND o.offered_at>=$2 AND o.offered_at<$3 GROUP BY o.id`,[companyId,at,new Date(at.getTime()+24*H)]);
  expect(orders.length).toBeGreaterThan(0);
  expect(orders.every(o=>Number(o.units)===cap)).toBe(true);
  if(type==='Nazionale'){
   // Exercise the real prospect worker: wholesale slot, then ordinary GDO/PL slot.
   await withTx(pool,tx=>v3522.agentProspect(tx,{agentId:a.id,periodNo:1,idx:0},new Date(at.getTime()+4.2*H)));
   await withTx(pool,tx=>v3522.agentProspect(tx,{agentId:a.id,periodNo:1,idx:1},new Date(at.getTime()+12.6*H)));
   const contacts=await many<{idx:number;customer_type:string|null}>(pool,`SELECT p.idx,c.customer_type FROM com_agent_prospects p LEFT JOIN com_customers c ON c.id=p.customer_id WHERE p.agent_id=$1 ORDER BY p.idx`,[a.id]);
   expect(contacts).toHaveLength(2);
   expect(['Grossista','Distributore']).toContain(contacts[0]!.customer_type);
   expect(['GDO','Private label']).toContain(contacts[1]!.customer_type);
  }
 }
},60000);
