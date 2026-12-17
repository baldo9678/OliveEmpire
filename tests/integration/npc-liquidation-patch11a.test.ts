import { afterAll, beforeAll, expect, it } from 'vitest';
import { one, postEntry, v3522, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';
import { npcSemiCompanyView } from '../../packages/database/src/services/v3522/npc-liquidation';
const epoch=new Date('2026-11-30T00:00:00Z');
const clock=new VirtualClock(new Date(epoch.getTime()+900000),{allowVirtual:true});
let pool:Pool; let worldId:string; let companyId:string;
let app:Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
beforeAll(async()=>{
  ({pool}=await freshDatabase('2026-11-23T00:00:00.000Z',{recurring:false}));
  worldId=await v3522.createWorldV3522(pool,{name:'patch11a',epochAt:epoch,seed:'patch11a',clockMode:'virtual',climateMode:'synthetic_test'});
  await v3522.enableAlphaMarket(pool,worldId,'m13_v1');
  const {configFromEnv,buildApp}=await import('@olive/api');
  ({app}=await buildApp({pool,clock,config:{...configFromEnv({NODE_ENV:'test',API_ENGINE:'3.5.22'}),defaultWorldName:'patch11a'},disableOutboxPolling:true}));
  const r=(await app.inject({method:'POST',url:'/api/v1/auth/register',payload:{email:uniqueEmail('p11a'),password:'password-sicura-123',displayName:'Patch11A',timezone:'Europe/Rome'}})).json() as {token:string;user:{id:string}};
  await app.inject({method:'POST',url:'/api/v1/companies',headers:auth(r.token),payload:{name:'Patch11A'}});
  expect((await app.inject({method:'POST',url:'/api/v1/onboarding/starter',headers:auth(r.token),payload:{districtId:'IT-NOCELLARA-01',cultivar:'Nocellara',tech:'T'}})).statusCode).toBe(201);
  companyId=(await one<{id:string}>(pool,'SELECT company_id AS id FROM company_members WHERE user_id=$1',[r.user.id])).id;
},300000);
afterAll(async()=>{await app?.close();await pool?.end();});
// Declared fixture: finished semiproduct, two district storage locations and matching inventory accounting.
async function lot(district:string){return withTx(pool,async tx=>{
  const loc=(await one<{id:string}>(tx,`INSERT INTO storage_locations(world_id,company_id,type,name,capacity,decay_class,unit,district_code) VALUES($1,$2,'mensa_silo','Fixture patch11a',36000,'table','kg',$3) RETURNING id`,[worldId,companyId,district])).id;
  const id=(await one<{id:string}>(tx,`INSERT INTO inventory_lots(world_id,company_id,location_id,product_code,category_code,unit,quantity,book_value,quality_score,last_quality_at,decay_per_hour,produced_at,cultivar_code,harvest_season,attributes) VALUES($1,$2,$3,'TABLE_OLIVES','GR','kg',36000,108000,85,$4,0,$4,'Nocellara',1,$5) RETURNING id`,[worldId,companyId,loc,clock.now(),JSON.stringify({method:'GR',product:'intere',qSnapshot:85,treatedAt:clock.now().toISOString()})])).id;
  await tx.query(`INSERT INTO stock_movements(world_id,company_id,event_id,lot_id,movement_type,quantity,value,quality_at,created_at) VALUES($1,$2,$3,$4,'produce',36000,108000,85,$5)`,[worldId,companyId,`fixture:${id}`,id,clock.now()]);
  await postEntry(tx,{companyId,eventId:`fixture:${id}`,postingKey:'fixture',effectiveAt:clock.now(),description:'Fixture patch11a',lines:[{accountCode:'1200',debit:'108000.00'},{accountCode:'3000',credit:'108000.00'}]});return id;
});}
it('72 t: quota unica tra distretti, preventivo senza consumo, contabilizzazione e domanda condivisa',async()=>{
  const a=await lot('IT-NOCELLARA-01'),b=await lot('IT-NOCELLARA-02');
  const sell=(lotId:string,quantity:number,idempotencyKey:string,commit:boolean)=>v3522.npcSell(pool,{worldId,companyId,lotId,quantity,idempotencyKey,commit,now:clock.now()});
  await expect(sell(a,24001,'oversize',false)).rejects.toThrow(/massimo/);
  const q=await sell(a,6000,'preview',false) as {quote:{goodsEur:string;pBaseEur:string}};
  expect((await npcSemiCompanyView(pool,worldId,companyId,1)).soldKg).toBe(0);
  const first=await sell(a,6000,'first',true) as {goodsEur:string};
  expect(first.goodsEur).toBe(q.quote.goodsEur);
  const second=await sell(b,18000,'second',true) as {goodsEur:string};
  expect(Math.abs(Number(first.goodsEur)+Number(second.goodsEur)-Number(q.quote.pBaseEur)*18750)).toBeLessThan(1);
  const replay=await sell(b,18000,'second',true) as {replay:boolean};expect(replay.replay).toBe(true);
  await expect(sell(b,1,'exhausted',true)).rejects.toThrow(/massimo/);
  expect((await npcSemiCompanyView(pool,worldId,companyId,1)).remainingKg).toBe(0);
  expect((await npcSemiCompanyView(pool,worldId,companyId,2)).remainingKg).toBe(24000);
  const used=await one<{kg:string}>(pool,`SELECT sum(quantity)::text AS kg FROM com_demand_consumptions WHERE company_id=$1 AND source_type='npc_liquidation_semi'`,[companyId]);
  expect(Number(used.kg)).toBe(24000);
  const stock=await one<{kg:string}>(pool,`SELECT sum(quantity)::text AS kg FROM inventory_lots WHERE id=ANY($1::uuid[])`,[[a,b]]);expect(Number(stock.kg)).toBe(48000);
},180000);
