import { D } from '@olive/simulation';
import { packFormat } from '@olive/simulation/v3522';
import { DomainError } from '@olive/shared';
import { many, type Queryable } from '../../db';
import type {WorldV3522} from './context';
import {isIbc,isDrumReference,drumPallets} from './industrial-b2b';
import {basketMinimum,type BasketKind,type BasketLine,type CandidateLine} from './basket-rules';
export interface OrderHead {reference_key:string;units:number;unit_price_eur:string;basket_lines?:BasketLine[]|null}
export const linesOf=(o:OrderHead):BasketLine[]=>o.basket_lines??[{referenceKey:o.reference_key,units:o.units,unitPriceEur:o.unit_price_eur}];
export const orderValue=(o:OrderHead)=>linesOf(o).reduce((a,l)=>a.plus(D(l.unitPriceEur).times(l.units)),D(0));
export const lineProduct=(key:string):'oil'|'table'=>key.split('|')[3]==='IM'?'oil':'table';
export const lineNet=(w:WorldV3522,key:string)=>{const f=packFormat(w.reg,key.split('|')[4]!);if(!f||!(f.netto>0))throw new DomainError('VALIDATION_ERROR','Formato non valido');return f.netto;};
export async function orderLines(q:Queryable,id:string):Promise<BasketLine[]>{return (await many<{reference_key:string;units:number;unit_price_eur:string}>(q,'SELECT reference_key,units,unit_price_eur::text FROM com_b2b_order_lines_v WHERE order_id=$1 ORDER BY line_no',[id])).map(l=>({referenceKey:l.reference_key,units:l.units,unitPriceEur:l.unit_price_eur}));}
export function basketPallets(w:WorldV3522,lines:BasketLine[]):number {
 if(lines.length===1&&isIbc(w,lines[0]!.referenceKey))return lines[0]!.units;
 const drums=lines.filter(l=>isDrumReference(w,l.referenceKey)).reduce((a,l)=>a+l.units,0);
 const fam=new Map<string,number>();
 for(const l of lines.filter(l=>!isDrumReference(w,l.referenceKey))){const f=packFormat(w.reg,l.referenceKey.split('|')[4]!);if(!f||!(f.unita_pallet>0))throw new DomainError('VALIDATION_ERROR','Pallet non definito');fam.set(f.famiglia,(fam.get(f.famiglia)??0)+l.units/f.unita_pallet);}
 return (drums?drumPallets(w,drums):0)+[...fam.values()].reduce((a,n)=>a+Math.max(1,Math.ceil(n-1e-9)),0);
}
// Acceptance validates existing contractual minima without retroactively changing old offers.
export function assertBasket(w:WorldV3522,channel:string,lines:BasketLine[]) {
 if(!lines.length||new Set(lines.map(l=>l.referenceKey)).size!==lines.length||lines.some(l=>!Number.isSafeInteger(l.units)||l.units<=0||!D(l.unitPriceEur).gt(0)))throw new DomainError('VALIDATION_ERROR','Righe ordine non valide');
 if(lines.some(l=>isIbc(w,l.referenceKey))){
  if(lines.length!==1||!['distributore','grossista'].includes(channel))throw new DomainError('ACTION_BLOCKED','IBC interi solo per grossisti e distributori');
  return;
 }
 const candidates:CandidateLine[]=lines.map(l=>{const f=packFormat(w.reg,l.referenceKey.split('|')[4]!);if(!f)throw new DomainError('VALIDATION_ERROR','Formato non valido');const drum=isDrumReference(w,l.referenceKey);const allowed=drum?['distributore']:w.reg.param<Record<string,string[]>>('packaging.allowed_channels_by_reference')[l.referenceKey];if(!allowed?.includes(channel==='grossista'?'distributore':channel))throw new DomainError('ACTION_BLOCKED','Canale non ammesso per una referenza');return {referenceKey:l.referenceKey,units:l.units,price:Number(l.unitPriceEur),wtp:1,p:1,net:f.netto,perPallet:f.unita_pallet??0,perCollo:1,product:lineProduct(l.referenceKey),family:f.famiglia,drum,readyFrom:null};});
 const kind:BasketKind=channel==='HoReCa'?'horeca':candidates.every(l=>l.drum)?'drums':'packaged';
 if((kind==='horeca'&&candidates.some(l=>l.drum))||(kind==='packaged'&&(candidates.some(l=>l.drum||l.perPallet<=0)||new Set(candidates.map(l=>l.family)).size>1))||!basketMinimum(kind,candidates))throw new DomainError('ACTION_BLOCKED',kind==='horeca'?'Minimo 250 € per ordine':kind==='drums'?'Minimo 50 fusti per ordine':'Minimo un pallet completo di formati compatibili',{reason:'MINIMUM_ORDER'});
}
