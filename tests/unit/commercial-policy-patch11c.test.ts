import {describe,it,expect} from 'vitest';
import {agentSegment,fairSegment} from '@olive/simulation/v3522';
import {awarenessPurchase,decayedAwareness,BRAND_POINTS} from '../../packages/database/src/services/v3522/retail-marketing-rules';
import {packagedWholesaleUnits,orderUnitsWithMinimum} from '../../packages/database/src/services/v3522/industrial-order-rules';
const curve:Array<[number,number]>=[[0,0],[10,5000],[20,20000],[30,75000],[100,100000000]];
describe('11C',()=>{
 it('separa ruoli senza modificare gli scenari storici',()=>{
  expect(agentSegment('Locale',true).kind).toBe('horeca_dist');expect(agentSegment('Regionale',true).kind).toBe('horeca_dist');
  expect(agentSegment('Nazionale',true).customerTypes).toEqual(['GDO','Private label']);expect(agentSegment('Nazionale').kind).toBe('horeca_dist');
  expect(agentSegment('Export manager',true).kind).toBe('foreign');
 });
 it('fiere con target distinti',()=>{expect(fairSegment('Agroalimentare nazionale',true)?.customerTypes).toEqual(['Grossista','Distributore']);expect(fairSegment('HoReCa',true)?.customerTypes).toEqual(['Ristorante','Bar','Hotel']);expect(fairSegment('Private Label',true)?.customerTypes).toEqual(['Private label']);});
 it('awareness: costo marginale, decadimento e cap',()=>{
  expect(awarenessPurchase(curve,0,5000)).toEqual({spend:5000,pointsAfter:10});expect(awarenessPurchase(curve,10,15000).pointsAfter).toBe(20);
  expect(awarenessPurchase(curve,0,20000).pointsAfter).toBe(20);expect(decayedAwareness(20,1,.02)).toBeCloseTo(19.6);expect(awarenessPurchase(curve,100,1000).spend).toBe(0);
  expect(Object.values(BRAND_POINTS).reduce((a,b)=>a+b,0)).toBe(70);
 });
 it('pallet completi, 50 fusti, 250 euro',()=>{expect(packagedWholesaleUnits(100,.5,1,100)).toBe(100);expect(packagedWholesaleUnits(49.99,.5,100,100)).toBe(0);expect(packagedWholesaleUnits(250,.5,250,100)).toBe(200);expect(orderUnitsWithMinimum(7500,150,1,'distributore',500)).toBe(50);expect(orderUnitsWithMinimum(7499,150,1,'distributore',500)).toBe(0);expect(orderUnitsWithMinimum(1000,1,1,'HoReCa',12.5)).toBe(20);});
});
