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
import {cultivarHarvestWindows} from '@olive/simulation/v3522';
it('OIL03 • macinatina, conto misto, ritiro e brand',async()=>{
 const p=await player('IT-NOCELLARA-01','Nocellara',[],300000);
 const call=async(path:string,b:object)=>{const r=await post(p,'/api/v1/'+path,b);expect(r.statusCode,r.body.slice(0,400)).toBeLessThan(300);return r.json()};
 const u='industry/sites/'+p.siteId+'/',m=u+'mill-service';
 const choice={payment:'cash',buy:0};
 expect((await call(m+'/preview',choice)).offers).toHaveLength(0);
 await call(u+'machines',{family:'FR',level:1});
 const label={name:'Valle di Sicilia',style:'signature'};
 expect((await post(p,'/api/v1/commercial/oil-label',label)).statusCode).toBeGreaterThanOrEqual(400);
 const brand={kind:'design_packaging',budgetEur:0};
 const {preview}=await call('commercial/retail-marketing/preview',brand);
 await call('commercial/retail-marketing',{...brand,expectedPointsAfter:preview.pointsAfter,expectedSpendEur:preview.spendEur});
 await call('commercial/oil-label',label);
 expect(v3522.oilLabelFactor(await v3522.oilLabel(pool,p.companyId),'A|B|C|IM|PK05')).toBe(1.06);
 expect(v3522.oilLabelFactor(label as any,'A|B|C|CF|PK05')).toBe(1);
 for(const style of ['signature','estate','family'] as const) for(const format of ['PK05','PK06','PK07']) expect(v3522.oilLabelFactor({...label,style},`A|B|C|IM|${format}`)).toBe(1.06);
 expect(v3522.oilLabelFactor(null,'A|B|C|IM|PK06')).toBe(1);
 expect(v3522.oilLabelFactor(label as any,'A|B|C|IM|PK08')).toBe(1);
 await call(u+'machines',{family:'IM',level:1});
 await call('warehouse/sites/'+p.siteId+'/packaging',{sku:'PK06',units:60,supplierTier:'regionale',useSupplierCredit:false});
 const [start]=cultivarHarvestWindows(reg,'Nocellara').oil;
 await goTo(start+.1);
 for(const [idx,payment] of ['cash','half','oil'].entries()){
  const b={payment,buy:idx===1?25:0};
  const board=await call(m+'/preview',b);
  const c=board.offers[0];expect(c,JSON.stringify(board).slice(0,200)).toBeDefined();
  if(idx===1){
   expect((await post(p,'/api/v1/'+m,{...b,quote:c.quote})).statusCode).toBeGreaterThanOrEqual(400);
   await call(u+'tanks',{kind:'inox',level:1});
  }
  const cash=await acct(p.companyId,'1000'),book=await acct(p.companyId,'1200'),direct=await acct(p.companyId,'5100');
  expect(c.tariff).toBe(17);
  expect(+c.fee).toBeCloseTo(c.kg*.17,2);
  expect(+c.cost).toBeGreaterThanOrEqual(c.kg*.06-.01);
  expect(+c.cost).toBeCloseTo(c.kg*.085,2);
  expect(+c.margin).toBeCloseTo(c.kg*.085,2);
  expect(+c.reserve).toBeCloseTo(Math.max(0,+c.purchase+ +c.cost-Number(c.cash)),2);
  expect(+c.cashDelta).toBeCloseTo(+c.cash-Number(c.purchase)-Number(c.cost),2);
  if(payment==='cash')expect(+c.cashDelta).toBeGreaterThan(0);
  const {jobId,end}=await call(m,{...b,quote:c.quote});
  if(idx===0){
   expect(await many(pool,"SELECT id FROM cash_reservations WHERE source_id=$1 AND source_type='ind_job'",[jobId])).toHaveLength(0);
   // Contratto già in corso al cambio di versione.
   await withTx(pool,async tx=>{
    const id=await v3522.reserveCashV3522(tx,{worldId,companyId:p.companyId,sourceType:'ind_job',sourceId:jobId,amount:'5000.00'});
    await tx.query("UPDATE ind_jobs SET cash_reservation_id=$2,cost_eur=5000,detail=detail||$3::jsonb WHERE id=$1",[jobId,id,{contract:{...c,economicsVersion:undefined,depreciation:undefined,cost:'5000.00',reserve:'5000.00',cashDelta:c.cash,margin:c.fee}}]);
   });
  }
  expect((await call(m+'/preview',b)).offers.length).toBe(0);
  await goTo((Date.parse(end)-epoch.getTime())/H+.001);
  const j=await one<{status:string}>(pool,'SELECT status FROM ind_jobs WHERE id=$1',[jobId]);
  expect(j.status).toBe('completed');
  expect((await acct(p.companyId,'1000'))-cash).toBeCloseTo(idx===0?+c.cash:+c.cashDelta,2);
  expect((await acct(p.companyId,'5100'))-direct).toBeCloseTo(idx===0?0:+c.cost,2);
  expect((await call(m+'/preview',b)).refund).toBe('0.00');
  const operatingRows=await many(pool,"SELECT 1 FROM journal_entries WHERE company_id=$1 AND event_id=$2 AND posting_key='mill-opex-v1'",[p.companyId,'ind-job:'+jobId]);
  expect(operatingRows).toHaveLength(idx===0?0:1);
  expect((await acct(p.companyId,'1200'))-book).toBeCloseTo(+c.barter+ +c.purchase,2);
  expect(await many(pool,"SELECT id FROM cash_reservations WHERE source_id=$1 AND state='active'",[jobId])).toHaveLength(0);
  if(idx===0){
   const before=await acct(p.companyId,'1000');
   await withTx(pool,async tx=>{
    await postEntry(tx,{companyId:p.companyId,eventId:'ind-job:'+jobId,postingKey:'mill-cost',effectiveAt:clock.now(),description:'Addebito storico',lines:[{accountCode:'5100',debit:'5000.00'},{accountCode:'1000',credit:'5000.00'}]});
    await tx.query("UPDATE ind_jobs SET cost_eur=5000,detail=detail||$2::jsonb WHERE id=$1",[jobId,{contract:{...c,economicsVersion:undefined,depreciation:undefined,cost:'5000.00',reserve:'5000.00',cashDelta:c.cash,margin:c.fee}}]);
   });
   expect(+(await call(m+'/preview',b)).refund).toBe(5000);
   const refunds=await Promise.all([call(m+'/refund',{}),call(m+'/refund',{})]);
   expect(refunds.map(x=>+x.refunded).sort()).toEqual([0,5000]);
   expect(+(await call(m+'/preview',b)).refund).toBe(0);
   expect(await acct(p.companyId,'1000')).toBeCloseTo(before,2);
  }
  const stock=await one<{l:number}>(pool,"SELECT coalesce(sum(quantity),0)::float8 l FROM inventory_lots WHERE attributes->>'jobId'=$1",[jobId]);
  expect(stock.l).toBeCloseTo(c.keep,5);
  expect(c.keep+c.returned).toBeCloseTo(c.liters,5);
  expect((await post(p,'/api/v1/'+m,{...b,quote:c.quote})).statusCode).toBeGreaterThanOrEqual(400);
 }
 const lot=await one<{id:string}>(pool,"SELECT id FROM inventory_lots WHERE company_id=$1 AND product_code='OIL' ORDER BY quantity DESC LIMIT 1",[p.companyId]);
 await call(u+'packaging',{formatId:'PK06',units:6,lotId:lot.id});
 await goTo(nowH+6);
 expect((await many(pool,"SELECT 1 FROM inventory_lots WHERE company_id=$1 AND attributes->>'formatId'='PK06'",[p.companyId])).length).toBeGreaterThan(0);
 expect(await recon(p)).toEqual([]);
},120000);

it('MOL01 • bacino stagionale, ultimo conferimento, conto economico e lavori storici',async()=>{
 const p=await player('IT-NOCELLARA-01','Nocellara',[],300000);
 const call=async(path:string,b:object)=>{const r=await post(p,'/api/v1/'+path,b);expect(r.statusCode,r.body.slice(0,500)).toBeLessThan(300);return r.json()};
 const u='industry/sites/'+p.siteId+'/',m=u+'mill-service';
 const choice={payment:'cash',buy:0};
 await call(u+'machines',{family:'FR',level:1});
 await goTo(nowH+2);
 const initial=await call(m+'/preview',choice);
 expect(initial.demand).toMatchObject({quotaKg:125000,acceptedKg:0,completedKg:0,remainingKg:125000,tariffEurQ:17});
 expect(initial.offers.length).toBeGreaterThan(0);
 const historic=async(kg:number)=>{
  await pool.query("INSERT INTO ind_jobs(world_id,company_id,site_id,kind,family,quantity,status,queued_at,start_at,end_at,cost_eur,detail) VALUES($1,$2,$3,'fr','FR',$4,'completed',$5,$5,$5,0,$6)",[worldId,p.companyId,p.siteId,kg,clock.now(),{contract:{key:'historic-'+randomUUID(),kg,fee:'0.00',cash:'0.00',barter:'0.00',purchase:'0.00',keep:0,reserve:'0.00',cost:'0.00',margin:'0.00',cashDelta:'0.00'}}]);
 };
 await historic(124900);
 const near=await call(m+'/preview',choice);
 expect(near.demand).toMatchObject({quotaKg:125000,acceptedKg:124900,remainingKg:100});
 expect(near.offers.length).toBeGreaterThan(0);
 expect(near.offers.every((x:any)=>x.kg===100)).toBe(true);
 const c=near.offers[0];
 const cash=await acct(p.companyId,'1000'),cost=await acct(p.companyId,'5100'),revenue=await acct(p.companyId,'4100');
 const {jobId,end}=await call(m,{...choice,quote:c.quote});
 const running=await call(m+'/preview',choice);
 expect(running.demand).toMatchObject({acceptedKg:125000,completedKg:124900,remainingKg:0});
 expect(running.offers).toHaveLength(0);
 await goTo((Date.parse(end)-epoch.getTime())/H+.001);
 const done=await call(m+'/preview',choice);
 expect(done.demand).toMatchObject({acceptedKg:125000,completedKg:125000,remainingKg:0});
 expect(done.blocked).toContain('esaurita');
 expect(done.refund).toBe('0.00');
 expect((await acct(p.companyId,'1000'))-cash).toBeCloseTo(+c.cashDelta,2);
 expect((await acct(p.companyId,'5100'))-cost).toBeCloseTo(+c.cost,2);
 expect((await acct(p.companyId,'4100'))-revenue).toBeCloseTo(+c.fee,2);
 expect(await withTx(pool,tx=>v3522.completeIndustryJob(tx,jobId,clock.now()))).toBe(false);
 expect((await call(m+'/refund',{})).refunded).toBe('0.00');
 await historic(215000); // giocatore che ha gia' molito 340.000 kg prima del deploy
 const over=await call(m+'/preview',choice);
 expect(over.demand).toMatchObject({acceptedKg:340000,remainingKg:0});
 expect(over.offers).toHaveLength(0);
 const [harvestStart]=cultivarHarvestWindows(reg,'Nocellara').oil;
 const nextAt=at(reg.param<number>('clock.season_real_h')+harvestStart+.1);
 const next=await v3522.millView(pool,{worldId,companyId:p.companyId,siteId:p.siteId,now:nextAt,...{payment:'cash' as const,buy:0}});
 expect(next.demand).toMatchObject({quotaKg:125000,acceptedKg:0,remainingKg:125000});
 expect(next.offers.length).toBeGreaterThan(0);
 expect(await recon(p)).toEqual([]);
},120000);
