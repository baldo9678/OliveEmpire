import { many,one,type Queryable } from '../../db';
import { seasonPosition } from '@olive/simulation/v3522';
import type {WorldV3522} from './context';
import {companyReputation} from './satisfaction';

// One annual ceiling per company, district and cohort, shared by all shops.
// A returning buyer requires actual prior consumption (advertising alone is insufficient).
export async function oilAudience(q:Queryable,w:WorldV3522,company:string,district:string,at:Date){
 const season=seasonPosition(w.clock,w.epoch,at).season;
 const rep=Math.min(100,Math.max(0,await companyReputation(q,w,company)));
 const share=Number(w.alpha?.ecommerceShare??0);
 const split=share>0&&share<1;
 const fraction=split?1-share:1;
 const rows=await many<{id:string;n:number;per:number;paid:number;before:number;used:number;available:number}>(q,`
 SELECT c.id, c.headcount::float8 n, coalesce(c.oil_l_annata,0)::float8 per,
 least(c.headcount,coalesce(a.persons,0)+coalesce(launch.persons,0))::float8 paid,
 coalesce(sum(x.quantity) filter(where x.season_no=$4-1 and x.source_type='retail_sale'),0)::float8 as before,
 coalesce(sum(x.quantity) filter(where x.season_no=$4 and (not $5 or x.source_type='retail_sale')),0)::float8 used,
 coalesce(s.oil_l_remaining,c.oil_l_annata*c.headcount,0)::float8 available
 FROM com_customers c LEFT JOIN com_private_customers a ON a.customer_id=c.id AND a.company_id=$2 AND a.season_no=$4
 LEFT JOIN com_private_customers launch ON launch.customer_id=c.id AND launch.company_id=$2 AND launch.season_no=1 AND $4=2
 LEFT JOIN com_customer_season s ON s.customer_id=c.id AND s.season_no=$4
 LEFT JOIN com_demand_consumptions x ON x.customer_id=c.id AND x.company_id=$2 AND x.product='oil' AND x.season_no between $4::int-1 and $4
 WHERE c.world_id=$1 AND c.district_id=$3 AND c.customer_type='Privato' AND c.origin='world_seed'
 GROUP BY c.id,a.persons,launch.persons,s.oil_l_remaining ORDER BY c.ordinal`,[w.id,company,district,season,split]);
 const size=rows.reduce((s,r)=>s+r.n,0);
 let paid=0,organic=0,repeat=0,litres=0;
 const pool=rows.map(r=>{
   const spontaneous=Math.min(Math.max(0,r.n-r.paid),(12+rep*0.24)*r.n/Math.max(1,size));
   const returning=Math.min(Math.max(0,r.n-r.paid-spontaneous),r.per>0?r.before/(r.per*fraction)*(0.30+rep*0.003):0);
   const max=(r.paid+spontaneous+returning)*r.per*fraction;
   const left=Math.floor(Math.max(0,Math.min(r.available,max-r.used))*1000)/1000;
   paid+=r.paid;organic+=spontaneous;repeat+=returning;litres+=left;
   return {customerId:r.id,left:left.toFixed(3)};
 });
 return {pool,paid,organic,repeat,litres,season};
}
export async function oilStats(q:Queryable,w:WorldV3522,company:string,center:string,district:string,at:Date){
 const {paid,organic,repeat,litres,season}=await oilAudience(q,w,company,district,at);
 const start=new Date(w.epoch.getTime()+(season-1)*w.clock.seasonSeconds*1000);
 const sales=await many<{key:string;units:number;recent:number;revenue:number;margin:number}>(q,`SELECT reference_key key,sum(units)::float8 units,
 coalesce(sum(units) filter(where tick_at>$3::timestamptz-interval '24 hours'),0)::float8 recent,
 sum(revenue_eur)::float8 revenue,sum(revenue_eur-cogs_eur)::float8 margin
 FROM com_retail_sales WHERE center_id=$1 AND tick_at between $2 and $3 AND channel='diretta' AND split_part(reference_key,'|',4)='IM' GROUP BY reference_key`,[center,start,at]);
 const {spend}=await one<{spend:number}>(q,'SELECT coalesce(sum(spend_eur),0)::float8 spend FROM com_private_campaigns WHERE company_id=$1 AND district_id=$2 AND season_no=$3',[company,district,season]);
 const ev=await one<{next:Date|null;failed:boolean}>(q,`SELECT min(execute_at) filter(where status in ('pending','running')) as next, coalesce(bool_or(status='dead'),false) failed FROM scheduled_events WHERE world_id=$1 AND type='RETAIL_TICK' AND payload->>'centerId'=$2`,[w.id,center]);
 return {district,paid,organic,repeat,litres,season,spend,sales,...ev};
}
