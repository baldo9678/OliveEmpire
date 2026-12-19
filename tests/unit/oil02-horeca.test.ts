import {describe,it,expect} from 'vitest';
import {horecaSelection,orderOpportunityProbability,horecaCompanyDailyLimit} from '../../packages/database/src/services/v3522/commercial-calibration';
const oil={referenceKey:'Arbequina|IM|olio GDO|IM|PK07',product:'oil' as const};
const table={referenceKey:'Nocellara|SV|intere|CF|PK03',product:'table' as const};
describe('OIL02A • domanda per filiera',()=>{
 it('una referenza olio equivale a cinque prodotti mensa per opportunità, indipendentemente da cultivar e formato',()=>{
  for(const name of ['Arbequina','Nocellara','Coratina'])for(const f of ['PK05','PK06','PK07']){
   const key=name+'|IM|olio GDO|IM|'+f;
   expect(orderOpportunityProbability([key],false)).toBe(.6);
   expect(orderOpportunityProbability([key,oil.referenceKey],false)).toBe(.6);
  }
  expect(orderOpportunityProbability([],false)).toBe(0);
  expect(orderOpportunityProbability([table.referenceKey],false)).toBe(.12);
  expect(orderOpportunityProbability([oil.referenceKey],true)).toBe(.05);
 });
 it('il catalogo misto conserva limiti separati',()=>{
  const list=[oil,table];
  expect(horecaSelection(list,.1,true)).toEqual(list);
  expect(horecaSelection(list,.1,false)).toEqual([oil]);
  expect(horecaSelection(list,.12,true)).toEqual([oil]);
  expect(horecaSelection(list,.6,true)).toEqual([]);
  expect(horecaSelection([table],.35,true)).toEqual([]);
  expect(horecaCompanyDailyLimit(2)).toBe(6);
 })
});
