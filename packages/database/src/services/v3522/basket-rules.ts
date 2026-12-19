import {wholesaleMaxDrums,wholesaleMaxPallets} from './commercial-calibration';
/** Pure, deterministic generation. One residual demand budget per family, never per SKU. */
import {floorToCollo,ceilToCollo} from "./industrial-order-rules";
export type ProductNeed='oil'|'table';
export interface BasketCandidate {referenceKey:string; price:number;wtp:number;p:number;net:number;perPallet:number;perCollo:number;product:ProductNeed;family:string;drum:boolean;readyFrom:Date|null}
export interface BasketLine {referenceKey:string;units:number;unitPriceEur:string;wtpEur?:number}
export interface CandidateLine extends BasketCandidate {units:number}
export type BasketKind='horeca'|'drums'|'packaged';
export type BasketDraw=(key:string)=>number;
export const basketValue=(lines:readonly {units:number;unitPriceEur:string}[])=>lines.reduce((s,l)=>s+Math.round(Number(l.unitPriceEur)*10000)*l.units,0)/10000;
export const basketMinimum=(kind:BasketKind,lines:readonly CandidateLine[])=>lines.every(l=>l.units>0&&l.units%l.perCollo===0)&&(kind==='horeca'?lines.reduce((s,l)=>s+Math.round(l.price*10000)*l.units,0)>=2500000:kind==='drums'?lines.reduce((s,l)=>s+l.units,0)>=50:lines.reduce((s,l)=>s+l.units/l.perPallet,0)>=1-1e-9);
/** Cumulative thresholds; alpha balancing approved for B2B01. */
export const BASKET_THRESHOLDS:Readonly<Record<BasketKind,readonly [number,number]>>={drums:[.80,.95],packaged:[.50,.85],horeca:[.60,.90]};
export function basketSize(kind:BasketKind,u:number):1|2|3 {
 const [one,two]=BASKET_THRESHOLDS[kind];return u<one?1:u<two?2:3;
}
const fraction=(u:number)=>Math.max(0,Math.min(1-Number.EPSILON,u));
/** Weighted sampling without replacement (exponential race). Price affects preference but does not deterministically choose the top SKU. */
function weightedOrder(candidates:readonly BasketCandidate[],draw:BasketDraw) {
 return candidates.map(c=>({c,score:-Math.log(1-fraction(draw('sku:'+c.referenceKey)))/c.p}))
  .sort((a,b)=>a.score-b.score||a.c.referenceKey.localeCompare(b.c.referenceKey)).map(x=>x.c);
}
function allocate(chosen:readonly BasketCandidate[],remaining:Record<ProductNeed,number>,windows:number,kind:BasketKind,draw:BasketDraw,calibrated:boolean,drumLimit:number):CandidateLine[] {
 const left={oil:Math.max(0,remaining.oil),table:Math.max(0,remaining.table)};
 const lines=chosen.map(c=>({...c,units:0}));
 const cap=(l:CandidateLine)=>{
  const channelLeft=!calibrated||kind==='horeca'?Infinity:kind==='drums'?drumLimit-lines.reduce((n,x)=>n+x.units,0):(wholesaleMaxPallets-lines.reduce((n,x)=>n+x.units/x.perPallet,0))*l.perPallet;
  return Math.max(0,floorToCollo(Math.min(left[l.product]/l.net,channelLeft+1e-9),l.perCollo));
 };
 const add=(l:CandidateLine,n:number)=>{const u=Math.max(0,Math.min(cap(l),floorToCollo(n,l.perCollo)));l.units+=u;left[l.product]=Math.max(0,left[l.product]-u*l.net);};
 // Reserve one commercial collo per chosen SKU before distributing the rest.
 for(const l of lines){if(cap(l)<l.perCollo)return [];add(l,l.perCollo);}
 const weights=new Map(lines.map(l=>[l.referenceKey,.5+fraction(draw('qty:'+l.referenceKey))]));
 const share=(l:CandidateLine)=>weights.get(l.referenceKey)!/lines.filter(x=>x.product===l.product).reduce((s,x)=>s+weights.get(x.referenceKey)!,0);
 for(const l of lines){const target=Math.floor(Math.max(0,remaining[l.product])/Math.max(1,windows)*share(l)/l.net+1e-9);add(l,Math.max(0,target-l.units));}
 // Preserve existing minima; distribute any deficit only within annual residual demand.
 for(let i=0;i<lines.length&&!basketMinimum(kind,lines);i++){
  const l=lines[i]!;if(cap(l)===0)continue;const remainingWeight=lines.slice(i).filter(x=>cap(x)>0).reduce((sum,x)=>sum+weights.get(x.referenceKey)!,0);
  const gap=kind==='horeca'?Math.max(0,250-lines.reduce((s,x)=>s+x.price*x.units,0))/l.price:kind==='drums'?Math.max(0,50-lines.reduce((s,x)=>s+x.units,0)):Math.max(0,1-lines.reduce((s,x)=>s+x.units/x.perPallet,0))*l.perPallet;
  add(l,ceilToCollo(gap*weights.get(l.referenceKey)!/remainingWeight,l.perCollo));
 }
 for(const l of lines){if(basketMinimum(kind,lines))break;const gap=kind==='horeca'?(250-lines.reduce((s,x)=>s+x.price*x.units,0))/l.price:kind==='drums'?50-lines.reduce((s,x)=>s+x.units,0):(1-lines.reduce((s,x)=>s+x.units/x.perPallet,0))*l.perPallet;add(l,ceilToCollo(gap,l.perCollo));}
 return basketMinimum(kind,lines)?lines:[];
}
/** Draw an intended basket size, select eligible references without replacement, and try smaller feasible baskets if needed.
 *  Never inflate cardinality to reach a minimum. A customer with no feasible basket simply makes no offer this window.
 *  Random draws are supplied by the world's stable seed, separate from the price-acceptance draw.
 */
export function buildBasket(candidates:readonly BasketCandidate[],remaining:Record<ProductNeed,number>,windows:number,kind:BasketKind,draw:BasketDraw,calibrated=false,drumLimit=wholesaleMaxDrums):CandidateLine[] {
 const valid=candidates.filter(c=>Number.isFinite(c.net)&&c.net>0&&Number.isFinite(c.price)&&c.price>0&&Number.isFinite(c.wtp)&&c.wtp>0&&Number.isFinite(c.p)&&c.p>0&&(kind==='drums'?c.drum:!c.drum)&&(kind!=='packaged'||Number.isFinite(c.perPallet)&&c.perPallet>0)&&Number.isSafeInteger(c.perCollo)&&c.perCollo>0&&remaining[c.product]+1e-9>=c.net*c.perCollo);
 if(kind==='packaged'&&new Set(valid.map(c=>c.family)).size>1)throw new Error('Famiglie pallet incompatibili');
 const ordered=weightedOrder(valid,draw);
 const seen=new Set<string>();const sorted=ordered.filter(c=>{if(seen.has(c.referenceKey))return false;seen.add(c.referenceKey);return true;});
 // An unavailable or incompatible SKU may reduce the intended size, never increase it.
 const target=Math.min(basketSize(kind,draw('size')),sorted.length);
 for(let size=target;size>0;size--){
  for(let offset=0;offset<sorted.length;offset++){
   const choices=[...sorted.slice(offset),...sorted.slice(0,offset)];
   const left={oil:Math.max(0,remaining.oil),table:Math.max(0,remaining.table)};
   const chosen:BasketCandidate[]=[];
   for(const c of choices){if(chosen.length>=size)break;if(left[c.product]+1e-9<c.net*c.perCollo)continue;chosen.push(c);left[c.product]=Math.max(0,left[c.product]-c.net*c.perCollo);}
   if(chosen.length!==size)continue;
   const basket=allocate(chosen,remaining,windows,kind,draw,calibrated,drumLimit);
   if(basket.length===size)return basket;
  }
 }
 return [];
}
