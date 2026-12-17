/** Pure, deterministic generation. One residual demand budget per family, never per SKU. */
export type ProductNeed='oil'|'table';
export interface BasketCandidate {referenceKey:string; price:number;wtp:number;p:number;net:number;perPallet:number;product:ProductNeed;family:string;drum:boolean;readyFrom:Date|null}
export interface BasketLine {referenceKey:string;units:number;unitPriceEur:string;wtpEur?:number}
export interface CandidateLine extends BasketCandidate {units:number}
export type BasketKind='horeca'|'drums'|'packaged';
export const basketValue=(lines:readonly {units:number;unitPriceEur:string}[])=>lines.reduce((s,l)=>s+Math.round(Number(l.unitPriceEur)*10000)*l.units,0)/10000;
export const basketMinimum=(kind:BasketKind,lines:readonly CandidateLine[])=>kind==='horeca'?lines.reduce((s,l)=>s+Math.round(l.price*10000)*l.units,0)>=2500000:kind==='drums'?lines.reduce((s,l)=>s+l.units,0)>=50:lines.reduce((s,l)=>s+l.units/l.perPallet,0)>=1-1e-9;
const rank=(a:BasketCandidate,b:BasketCandidate)=>b.p-a.p||a.referenceKey.localeCompare(b.referenceKey);
/** Choose up to three distinct references. A distributor basket contains only drums or mutually compatible packaged formats (one family). */
export function buildBasket(candidates:readonly BasketCandidate[],remaining:Record<ProductNeed,number>,windows:number,kind:BasketKind):CandidateLine[] {
 const valid=candidates.filter(c=>c.net>0&&c.price>0&&c.wtp>0&&Number.isFinite(c.p)&&(kind==='drums'?c.drum:!c.drum)&&(kind!=='packaged'||c.perPallet>0));
 const sorted=[...valid].sort(rank);
 if(kind==='packaged'&&new Set(sorted.map(c=>c.family)).size>1)throw new Error('Famiglie pallet incompatibili');
 const left={oil:Math.max(0,remaining.oil),table:Math.max(0,remaining.table)};
 // Reserve one slot per product category if possible, then fill up to three best references.
 const chosen:BasketCandidate[]=[];
 for(const product of ['oil','table'] as const){const c=sorted.find(x=>x.product===product&&left[product]+1e-9>=x.net);if(c)chosen.push(c);}
 for(const c of sorted)if(chosen.length<3&&!chosen.some(x=>x.referenceKey===c.referenceKey)&&left[c.product]+1e-9>=c.net)chosen.push(c);
 const lines=chosen.sort(rank).map(c=>({...c,units:0}));
 const cap=(l:CandidateLine)=>Math.max(0,Math.floor((left[l.product]+1e-9)/l.net));
 const add=(l:CandidateLine,n:number)=>{const u=Math.max(0,Math.min(cap(l),Math.floor(n)));l.units+=u;left[l.product]=Math.max(0,left[l.product]-u*l.net);};
 for(const l of lines){const n=lines.filter(x=>x.product===l.product).length;add(l,Math.max(1,Math.floor(remaining[l.product]/Math.max(1,windows)/n/l.net+1e-9)));}
 // Top up only within annual residual. Divide missing minimum across available lines, not each line individually.
 for(let i=0;i<lines.length&&!basketMinimum(kind,lines);i++){
  const l=lines[i]!;const slots=Math.max(1,lines.slice(i).filter(x=>cap(x)>0).length);
  const gap=kind==='horeca'?Math.max(0,250-lines.reduce((s,x)=>s+x.price*x.units,0))/l.price:kind==='drums'?Math.max(0,50-lines.reduce((s,x)=>s+x.units,0)):Math.max(0,1-lines.reduce((s,x)=>s+x.units/x.perPallet,0))*l.perPallet;
  add(l,Math.ceil(gap/slots-1e-9));
 }
 // A final pass fills any residual caused by capacity limits or rounding.
 for(const l of lines){if(basketMinimum(kind,lines))break;const gap=kind==='horeca'?(250-lines.reduce((s,x)=>s+x.price*x.units,0))/l.price:kind==='drums'?50-lines.reduce((s,x)=>s+x.units,0):(1-lines.reduce((s,x)=>s+x.units/x.perPallet,0))*l.perPallet;add(l,Math.ceil(gap-1e-9));}
 const out=lines.filter(l=>l.units>0);return basketMinimum(kind,out)?out:[];
}
