import {describe,it,expect} from 'vitest';
import {buildBasket,basketValue,basketMinimum,type BasketCandidate} from '../../packages/database/src/services/v3522/basket-rules';
import {firstOrderAt,alignedOrderWindow} from '../../packages/database/src/services/v3522/commercial-start';
import {followupSlot,followupProbability,followupStage} from '../../packages/database/src/services/v3522/followup-rules';
const c=(referenceKey:string,extra:Partial<BasketCandidate>={}):BasketCandidate=>({referenceKey,price:5,wtp:6,p:.5,net:1,perPallet:100,perCollo:1,product:'table',family:'mensa',drum:false,readyFrom:null,...extra});
describe('11D.1',()=>{
 it('first order at second season boundary',()=>{const t=firstOrderAt(0,604800);expect(t).toBe(604800000);expect(alignedOrderWindow(t,0,24)).toBe(t);expect(alignedOrderWindow(t,t+1,24)).toBe(t+86400000);});
 it('HoReCa basket minimum and shared demand',()=>{const b=buildBasket([c('a'),c('b')],{oil:0,table:60},10,'horeca',()=>.99);expect(b.length).toBe(2);expect(basketMinimum('horeca',b)).toBe(true);expect(b.reduce((s,l)=>s+l.units,0)).toBeLessThanOrEqual(60);expect(buildBasket([c('a'),c('b')],{oil:0,table:49},10,'horeca',()=>.99)).toEqual([]);});
 it('mixed pallet minimum',()=>{const b=buildBasket([c('a'),c('b',{perPallet:50})],{oil:0,table:100},10,'packaged',()=>.99);expect(b.length).toBe(2);expect(basketMinimum('packaged',b)).toBe(true);});
 it('mixed drums minimum and demand limit',()=>{const refs=[c('a',{net:150,drum:true}),c('b',{net:150,drum:true})];const b=buildBasket(refs,{oil:0,table:7500},10,'drums',()=>.99);expect(b.length).toBe(2);expect(b.reduce((s,l)=>s+l.units,0)).toBe(50);expect(buildBasket(refs,{oil:0,table:7499},10,'drums',()=>.99)).toEqual([]);});
 it('frozen line prices',()=>expect(basketValue([{units:30,unitPriceEur:'4.2'},{units:24,unitPriceEur:'4.5'},{units:12,unitPriceEur:'8.5'}])).toBe(336));
 it('followup allocation and permanent KO',()=>{expect(Array.from({length:80},(_,i)=>followupSlot(i,50)).filter(Boolean).length).toBe(40);expect(followupSlot(1,0)).toBe(false);expect(followupProbability(.15,2)).toBe(.25);expect(followupStage(false,1)).toBe('lead');expect(followupStage(false,2)).toBe('lost');expect(followupStage(true,2)).toBe('client');});
});
