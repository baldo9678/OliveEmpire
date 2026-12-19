import { DomainError } from '@olive/shared';
import { D } from '@olive/simulation';
import { seasonPosition } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { loadWorldV3522, type WorldV3522 } from './context';
import { commercialV11C } from './commercial-policy';
import { awarenessPurchase, decayedAwareness, BRAND_POINTS, type AwarenessCurve, type BrandKind, type MarketingKind } from './retail-marketing-rules';
export async function retailMarketingState(q: Queryable,w:WorldV3522,companyId:string,at?:Date) {
  const active=commercialV11C(w);
  const rows=await many<{kind:MarketingKind;points_after:string;season_no:number}>(q,`SELECT kind,points_after::text,season_no FROM com_retail_marketing_investments WHERE world_id=$1 AND company_id=$2 AND ($3::timestamptz IS NULL OR at<=$3) ORDER BY season_no DESC,at DESC,points_after DESC,id DESC`,[w.id,companyId,at??null]);
  const latest=rows.find(x=>x.kind==='awareness');
  const season=at ? seasonPosition(w.clock,w.epoch,at).season : latest?.season_no??1;
  const completed=rows.filter(x=>x.kind!=='awareness').map(x=>x.kind as BrandKind);
  const brand=completed.reduce((sum,k)=>sum+BRAND_POINTS[k],0);
  const awareness=latest ? decayedAwareness(Number(latest.points_after),season-latest.season_no,w.reg.param<number>('commercial.awareness_inactive_decay_annate')) : 0;
  return {active,brand,awareness,completed,season};
}
const brandCost=(costs:Record<BrandKind,[number,number]>,kind:BrandKind)=>costs[kind][kind==='rebrand'?1:0];
export async function retailMarketingView(q:Queryable,worldId:string,companyId:string,now:Date) {
  const w=await loadWorldV3522(q,worldId); const state=await retailMarketingState(q,w,companyId,now);
  const costs=w.reg.param<Record<BrandKind,[number,number]>>('commercial.branding_cost_range');
  return {...state,label:await oilLabel(q,companyId),brandPremium:state.brand*w.reg.param<number>('oil.blend.wtp_brand_per_point'),minAwarenessBudget:w.reg.param<Record<string,{min_budget:number}>>('commercial.campaign_types').brand_awareness!.min_budget,
    actions:(Object.keys(BRAND_POINTS) as BrandKind[]).map(kind=>({kind,points:BRAND_POINTS[kind],costEur:brandCost(costs,kind),completed:state.completed.includes(kind)}))};
}
export async function retailMarketingInvestment(pool:pg.Pool,i:{worldId:string;companyId:string;kind:MarketingKind;budgetEur:number;now:Date;commit:boolean;idempotencyKey:string;expectedSpendEur?:string;expectedPointsAfter?:number}) {
  return withTx(pool,async tx=>{
    const w=await loadWorldV3522(tx,i.worldId);
    if(i.kind==='awareness'&&!commercialV11C(w)) throw new DomainError('ACTION_BLOCKED','Marketing 11C non attivo nel mondo');
    const avail=i.commit ? await lockOwnCash(tx,i.companyId) : null;
    if(i.commit){const prev=await maybeOne<{id:string}>(tx,'SELECT id FROM com_retail_marketing_investments WHERE company_id=$1 AND idempotency_key=$2',[i.companyId,i.idempotencyKey]);if(prev)return {created:false,investmentId:prev.id};}
    const state=await retailMarketingState(tx,w,i.companyId,i.now); let spend:number; let pointsAfter:number;
    const blocked:string[]=[];
    if(i.kind==='awareness'){
      const min=w.reg.param<Record<string,{min_budget:number}>>('commercial.campaign_types').brand_awareness!.min_budget;
      if(i.budgetEur<min)blocked.push(`Budget minimo ${min} €`);
      const p=awarenessPurchase(w.reg.param<AwarenessCurve>('commercial.awareness_cost_curve_eur'),state.awareness,i.budgetEur);spend=p.spend;pointsAfter=p.pointsAfter;
      if(spend<=0)blocked.push('Awareness già al massimo');
    }else{
      spend=brandCost(w.reg.param<Record<BrandKind,[number,number]>>('commercial.branding_cost_range'),i.kind);
      if(i.kind==='rebrand'&&(!state.completed.includes('visual_identity')||!state.completed.includes('design_packaging')))blocked.push('Completa prima identità visiva e design packaging');
      pointsAfter=state.brand+BRAND_POINTS[i.kind];
      if(state.completed.includes(i.kind))blocked.push('Intervento già completato');
    }
    const preview={kind:i.kind,spendEur:spend.toFixed(2),pointsAfter:Number(pointsAfter.toFixed(6)),blocked};
    if(!i.commit)return {preview};
    if(blocked.length)throw new DomainError('ACTION_BLOCKED',blocked.join('; '));
    if(i.expectedSpendEur!==preview.spendEur||i.expectedPointsAfter!==preview.pointsAfter)throw new DomainError('QUOTE_EXPIRED','Preventivo cambiato: ricalcolare');
    if(avail!.lt(spend))throw new DomainError('INSUFFICIENT_FUNDS','Liquidità propria insufficiente');
    const row=await one<{id:string}>(tx,`INSERT INTO com_retail_marketing_investments(world_id,company_id,kind,spend_eur,points_after,season_no,at,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[w.id,i.companyId,i.kind,preview.spendEur,preview.pointsAfter,state.season,i.now,i.idempotencyKey]);
    await postEntry(tx,{companyId:i.companyId,eventId:`retail-marketing:${row.id}`,postingKey:'spend',effectiveAt:i.now,description:`Marketing retail: ${i.kind}`,lines:[{accountCode:'5400',debit:D(spend).toFixed(2)},{accountCode:'1000',credit:D(spend).toFixed(2)}]});
    return {created:true,investmentId:row.id,preview};
  });
}
/** Brand affects willingness to pay, not chemistry, industrial reference or customer count. */
export async function retailBrandFactor(q:Queryable,w:WorldV3522,companyId:string,at:Date):Promise<number>{
  const {brand}=await retailMarketingState(q,w,companyId,at);
  return 1+brand*w.reg.param<number>('oil.blend.wtp_brand_per_point');
}

type OilLabel={name:string;style:'estate'|'signature'|'family'};
export async function oilLabel(q:Queryable,company:string){
 return maybeOne<OilLabel>(q,'SELECT name,style FROM com_oil_labels WHERE company_id=$1',[company]);
}
export async function saveOilLabel(pool:pg.Pool,i:OilLabel&{companyId:string;worldId:string;now:Date}){
 return withTx(pool,async tx=>{
  const w=await loadWorldV3522(tx,i.worldId);
  await lockOwnCash(tx,i.companyId);
  const state=await retailMarketingState(tx,w,i.companyId,i.now);
  if(!state.completed.includes('design_packaging'))throw new DomainError('ACTION_BLOCKED','Completa il design etichetta');
  const prev=await oilLabel(tx,i.companyId);
  if(prev?.style===i.style&&prev.name===i.name)return prev;
  const last=await maybeOne<{updated_at:Date}>(tx,'SELECT updated_at FROM com_oil_labels WHERE company_id=$1',[i.companyId]);
  if(last&&last.updated_at>=seasonPosition(w.clock,w.epoch,i.now).startsAt)throw new DomainError('ACTION_BLOCKED','Etichetta già scelta per questa annata');
  await tx.query('INSERT INTO com_oil_labels(company_id,name,style,updated_at) VALUES($1,$2,$3,$4) ON CONFLICT(company_id) DO UPDATE SET name=excluded.name,style=excluded.style,updated_at=excluded.updated_at',[i.companyId,i.name,i.style,i.now]);
  return {name:i.name,style:i.style};
 });
}
export function oilLabelFactor(label:OilLabel|null|undefined,key:string){
 const [, , ,step,pack]=key.split('|');
 if(!label||step!=='IM')return 1;
 return ({signature:'PK05',estate:'PK06',family:'PK07'}[label.style]===pack)?1.06:1;
}
