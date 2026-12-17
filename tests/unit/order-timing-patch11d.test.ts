import {describe,it,expect} from 'vitest';
import {b2bTiming,promisedDeadline,spotLateRate,validReadyDate,HOUR} from '../../packages/database/src/services/v3522/order-timing';
describe('11D order timing',()=>{
 it('separates acceptance and shipping windows by channel',()=>{expect(b2bTiming('HoReCa')).toEqual({acceptH:24,shipH:24,graceH:24});expect(b2bTiming('grossista').shipH).toBe(36);expect(b2bTiming('distributore').shipH).toBe(48);});
 it('future harvest does not start the shipping clock until agreed readiness',()=>{const t=new Date('2026-01-01T00:00:00Z');const ready=new Date(t.getTime()+120*HOUR);expect(promisedDeadline(t,ready,48).getTime()).toBe(t.getTime()+168*HOUR);expect(promisedDeadline(ready,t,24).getTime()).toBe(t.getTime()+144*HOUR);expect(promisedDeadline(t,null,24).getTime()).toBe(t.getTime()+24*HOUR);});
 it('penalty steps are non-cumulative, reachable within the 24h grace',()=>{expect([0,6,6.01,12,12.01,23.99].map(spotLateRate)).toEqual([0,0,.02,.02,.05,.05]);});
 it('bounds promised dates and rejects invalid timestamps',()=>{const t=new Date(0);expect(validReadyDate(new Date(336*HOUR),t,336)).toBe(true);expect(validReadyDate(new Date(337*HOUR),t,336)).toBe(false);expect(validReadyDate(new Date(NaN),t,336)).toBe(false);});
});
