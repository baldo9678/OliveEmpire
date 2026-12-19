import {describe,it,expect} from 'vitest';
import {catalogCoverage,orderOpportunityProbability,wholesaleContactRate,wholesaleMaxDrums} from '../../packages/database/src/services/v3522/commercial-calibration';
const refs=Array.from({length:5},(_,i)=>`Nocellara|SV|prodotto${i}|CF|PK03`);
describe('proposta commerciale',()=>{
 it('un formato aggiuntivo non equivale a un prodotto aggiuntivo',()=>expect(catalogCoverage([refs[0]!,refs[0]!.replace('PK03','PK02')])).toBe(.2));
 it('il catalogo ampio aumenta le opportunità senza moltiplicare senza limite',()=>{expect(orderOpportunityProbability(refs.slice(0,2),true)).toBeLessThan(orderOpportunityProbability(refs,true));expect(catalogCoverage([...refs,...refs])).toBe(1);});
 it('le ipotesi all’ingrosso restano distinte dal canale horeca',()=>{expect(orderOpportunityProbability(refs,true)).toBeLessThan(orderOpportunityProbability(refs,false));expect(wholesaleContactRate).toBe(.25);expect(wholesaleMaxDrums).toBe(150);});
});
import { wholesaleContactSlot, wholesaleCompanyDailyLimit, horecaCompanyDailyLimit, wholesaleMaxPallets, catalogSpacingHours, wholesaleDrumLimit } from '../../packages/database/src/services/v3522/commercial-calibration';
import { buildBasket, basketMinimum, type BasketCandidate } from '../../packages/database/src/services/v3522/basket-rules';
import { loadBalance } from '@olive/balance/v3522';
import { campaignQuote, secondaryChain, clockModel } from '@olive/simulation/v3522';
describe('limiti operativi alpha',()=>{
 it('one wholesale contact every four slots; daily quotas scale with staff',()=>{
  expect(Array.from({length:80},(_,i)=>i).filter(wholesaleContactSlot)).toHaveLength(20);
  expect(wholesaleCompanyDailyLimit(2)).toBe(1);expect(wholesaleCompanyDailyLimit(3)).toBe(2);
  expect(horecaCompanyDailyLimit(2)).toBe(6);
  expect(catalogSpacingHours(refs.slice(0,2),1)).toBe(60);expect(catalogSpacingHours(refs,1)).toBe(24);
 });
 it('large demand respects 50–150 drums and 1–2 packaged pallets, including multi-SKU baskets',()=>{
  const refs=Array.from({length:3},(_,i):BasketCandidate=>({referenceKey:refsKey(i),price:100,wtp:120,p:.8,net:150,perPallet:4,perCollo:1,product:'table',family:'mensa',drum:true,readyFrom:null}));
  for(const kind of ['drums','packaged'] as const){
   for(const u of [.1,.85,.98]){
    const c=kind==='drums'?refs:refs.map(r=>({...r,drum:false,net:1,perPallet:100,perCollo:10}));
    const b=buildBasket(c,{oil:0,table:500000},1,kind,()=>u,true);
    expect(basketMinimum(kind,b)).toBe(true);
    expect(b.length).toBeGreaterThan(0);
    expect(b.reduce((n,x)=>n+(kind==='drums'?x.units:x.units/x.perPallet),0)).toBeLessThanOrEqual(kind==='drums'?wholesaleMaxDrums:wholesaleMaxPallets);
    if(kind==='drums')expect(b.reduce((n,x)=>n+x.units,0)).toBe(150);
   }
  }
 });
 it('agent-scoped wholesale limits apply to total mixed baskets, not each line',()=>{
  const refs=Array.from({length:3},(_,i):BasketCandidate=>({referenceKey:refsKey(i),price:100,wtp:120,p:.8,net:150,perPallet:4,perCollo:1,product:'table',family:'mensa',drum:true,readyFrom:null}));
  for(const [agent,limit] of [[null,50],['Locale',75],['Regionale',150],['Nazionale',300],['International Key Account',500],['Export manager',500],['unknown',50]] as const){
   expect(wholesaleDrumLimit(agent)).toBe(limit);
   const b=buildBasket(refs,{oil:0,table:500000},1,'drums',()=>.99,true,wholesaleDrumLimit(agent));
   expect(b.reduce((n,x)=>n+x.units,0)).toBe(limit);
   expect(b.length).toBe(3);
  }
 });
 it('round net output per tank, count the discarded fraction, do not round work input',()=>{
  const reg=loadBalance(); const q=campaignQuote(reg,'GR',2002,[1001,1001]);
  expect(q.outputKg.toNumber()).toBe(1800);expect(q.wasteKg.toNumber()).toBe(202);
  const dn=secondaryChain(reg,clockModel(reg),[{family:'DN',level:1}],1001);
  expect(dn.outKg.toNumber()).toBe(820);expect(dn.wasteKg.toNumber()).toBe(181);
 });
});
const refsKey=(i:number)=>'Nocellara|SV|prodotto'+i+'|CF|PK03';
