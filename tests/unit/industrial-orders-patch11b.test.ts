import {describe,it,expect} from 'vitest';
import {minimumOrderUnits,orderUnitsWithMinimum} from '../../packages/database/src/services/v3522/industrial-order-rules';
describe('Patch 11B - minimi commerciali',()=>{
  it('distributori e grossisti: almeno 50 fusti da 150 kg',()=>{
    for(const ch of ['grossista','distributore']){
      expect(minimumOrderUnits(ch,400)).toBe(50);
      expect(orderUnitsWithMinimum(7499.999,150,1,ch,400)).toBe(0);
      expect(orderUnitsWithMinimum(7500,150,1,ch,400)).toBe(50);
      expect(orderUnitsWithMinimum(12000,150,70,ch,400)).toBe(70);
    }
  });
  it('HoReCa: prezzo per unità a 4 decimali, totale almeno 250 euro',()=>{
    expect(minimumOrderUnits('HoReCa',25)).toBe(10);
    expect(minimumOrderUnits('HoReCa',24.9999)).toBe(11);
    expect(minimumOrderUnits('HoReCa',250)).toBe(1);
    expect(minimumOrderUnits('HoReCa',0)).toBe(Infinity);
    expect(orderUnitsWithMinimum(9.9,1,1,'HoReCa',25)).toBe(0);
    expect(orderUnitsWithMinimum(10,1,1,'HoReCa',25)).toBe(10);
    expect(orderUnitsWithMinimum(100,1,30,'HoReCa',25)).toBe(30);
  });
});
