import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {basketSize,basketMinimum,buildBasket,type BasketCandidate,type BasketKind} from '../../packages/database/src/services/v3522/basket-rules';
const random=(seed:string)=>(key:string)=>createHash('sha256').update(JSON.stringify([seed,key])).digest().readUInt32BE(0)/2**32;
const c=(ref:string,extra:Partial<BasketCandidate>={}):BasketCandidate=>({referenceKey:ref,price:5,wtp:6,p:.5,net:1,perPallet:100,perCollo:1,product:'table',family:'mensa',drum:false,readyFrom:null,...extra});
const many=(kind:BasketKind)=>Array.from({length:6},(_,i)=>c('r'+i,kind==='drums'?{drum:true,net:150,price:200,wtp:250}:{ }));
describe('B2B01 realistic order baskets',()=>{
 it('exact threshold boundaries',()=>{
  expect([0,.799999,.8,.949999,.95,.99999].map(x=>basketSize('drums',x))).toEqual([1,1,2,2,3,3]);
  expect([.49,.50,.849,.85].map(x=>basketSize('packaged',x))).toEqual([1,2,2,3]);
  expect([.59,.60,.899,.90].map(x=>basketSize('horeca',x))).toEqual([1,2,2,3]);
 });
 it('sampled sizes match channel distributions on abundant demand',()=>{
  const targets={drums:[.80,.15,.05],packaged:[.50,.35,.15],horeca:[.60,.30,.10]};
  for(const kind of ['drums','packaged','horeca'] as const){
   const counts=[0,0,0];const refs=many(kind);
   for(let i=0;i<5000;i++){const b=buildBasket(refs,{oil:0,table:50000},10,kind,random('size'+i));expect(b.length).toBeGreaterThan(0);expect(basketMinimum(kind,b)).toBe(true);counts[b.length-1]=(counts[b.length-1]??0)+1;}
   counts.forEach((v,i)=>expect(Math.abs(v/5000-targets[kind][i]!)).toBeLessThan(.025));
  }
 });
 it('better prices favour but do not force a SKU',()=>{
  const refs=[c('competitive',{p:.8}),c('expensive',{p:.2})];let wins=0;
  for(let i=0;i<3000;i++){const r=random('price'+i);const b=buildBasket(refs,{oil:0,table:1000},10,'horeca',k=>k==='size'?0:r(k));if(b[0]?.referenceKey==='competitive')wins++;}
  expect(wins/3000).toBeGreaterThan(.75);expect(wins/3000).toBeLessThan(.85);
 });
 it('unequal line quantities even at the 50 drum minimum',()=>{
  const b=buildBasket([c('a',{drum:true,net:150}),c('b',{drum:true,net:150})],{oil:0,table:10000},100,'drums',k=>k==='size'?.9:k==='qty:a'?.02:k==='qty:b'?.98:.5);
  expect(b.length).toBe(2);expect(b[0]!.units).not.toBe(b[1]!.units);expect(b.reduce((s,x)=>s+x.units,0)).toBe(50);
 });
 it('one unit per SKU and no oversized or fabricated demand',()=>{
  const refs=[c('a',{net:3}),c('b',{net:7}),c('o',{product:'oil',net:.75})];
  for(let i=0;i<500;i++){const demand={oil:(i%20)*1.5,table:(i%80)*2};const b=buildBasket(refs,demand,10,'horeca',random(String(i)));for(const p of ['oil','table'] as const)expect(b.filter(x=>x.product===p).reduce((s,x)=>s+x.net*x.units,0)).toBeLessThanOrEqual(demand[p]+1e-8);expect(new Set(b.map(x=>x.referenceKey)).size).toBe(b.length);expect(b.every(x=>Number.isSafeInteger(x.units)&&x.units>0)).toBe(true);if(b.length)expect(basketMinimum('horeca',b)).toBe(true);}
 });
 it('repeatable and independent of catalog ordering',()=>{
  const refs=many('horeca');const r=random('same');expect(buildBasket(refs,{oil:0,table:10000},10,'horeca',r)).toEqual(buildBasket([...refs].reverse(),{oil:0,table:10000},10,'horeca',r));
 });
 it('falls back to available references without inventing small orders',()=>{
  expect(buildBasket([c('a')],{oil:0,table:1000},10,'horeca',()=>.99).length).toBe(1);
  expect(buildBasket([c('a',{drum:true,net:150})],{oil:0,table:7499},10,'drums',()=>.99)).toEqual([]);
  expect(buildBasket([c('a',{perPallet:100})],{oil:0,table:99},10,'packaged',()=>0)).toEqual([]);
  expect(buildBasket([c('a',{price:2}),c('b',{price:10})],{oil:0,table:30},10,'horeca',k=>k==='size'?0:k==='sku:a'?.01:.99)[0]?.referenceKey).toBe('b');
 });
 it('CARTON02: one whole collo per line, shared demand and channel minimums',()=>{
  const refs=[c('olive500',{net:.5,perCollo:12,perPallet:960,price:4}),c('olive1',{net:1,perCollo:6,perPallet:600,price:6}),c('secchiello',{net:10,perCollo:1,perPallet:60,price:50})];
  for(const kind of ['horeca','packaged'] as const)for(let i=0;i<1000;i++){
   const demand={oil:0,table:i*1.17};const b=buildBasket(refs,demand,12,kind,random('carton'+i));
   expect(b.reduce((s,l)=>s+l.units*l.net,0)).toBeLessThanOrEqual(demand.table+1e-8);
   expect(b.every(l=>l.units>=l.perCollo&&l.units%l.perCollo===0)).toBe(true);
   if(b.length)expect(basketMinimum(kind,b)).toBe(true);
  }
  const b=buildBasket(refs,{oil:0,table:5000},12,'packaged',()=>.99);
  expect(b.length).toBe(3);expect(b.every(l=>l.units%l.perCollo===0)).toBe(true);
  expect(buildBasket([c('small',{net:.5,perCollo:12,price:100})],{oil:0,table:5.99},1,'horeca',()=>0)).toEqual([]);
  const exact=buildBasket([c('small',{net:.5,perCollo:12,price:5})],{oil:0,table:30},100,'horeca',()=>0);
  expect(exact[0]?.units).toBe(60);
  expect(buildBasket([c('small',{net:.5,perCollo:12,price:5})],{oil:0,table:29.99},100,'horeca',()=>0)).toEqual([]);
 });
 it('rejects incompatible packaged families; does not blend drums into HoReCa',()=>{
  expect(()=>buildBasket([c('a'),c('b',{family:'other'})],{oil:0,table:1000},10,'packaged',()=>.5)).toThrow();
  expect(buildBasket([c('a',{drum:true,net:150})],{oil:0,table:10000},10,'horeca',()=>.5)).toEqual([]);
 });
});
