import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leggiCapienzaConferenti } from '../../packages/database/src/services/v3522/conferenti-capienza-lettura.ts';
const ctx={worldId:'w',companyId:'c',siteId:'s',cultivar:'Nocellara',maturity:'green',season:3,tech:'T'};
function mock(responses){const calls=[];return {calls,query:async(sql,values)=>{calls.push({sql,values});return {rows:responses.shift()};}};}
test('converte per difetto e restituisce le capacità disponibili',async()=>{
 const q=mock([[{id:'s'}],[{id:'a',status:'empty',calibre:null,free:'999.123999'},{id:'b',status:'filling',calibre:'medium',free:'2.400000'}],[{free:'0.500001'},{free:'2.001000'}]]);
 const r=await leggiCapienzaConferenti(q,ctx);
 assert.deepEqual(r,{vasche:[{id:'a',liberaGrammi:999123,calibro:null},{id:'b',liberaGrammi:2400,calibro:'table_medium'}],inoxLiberiMicrolitri:2501001});
 assert.deepEqual(q.calls[0].values,['s','c','w']);assert.equal(q.calls[1].values[5],3);
});
test('rifiuta una sede non autorizzata',async()=>{const q=mock([[]]);await assert.rejects(leggiCapienzaConferenti(q,ctx));assert.equal(q.calls.length,1);});
test('rifiuta valori non validi o non sicuri',async()=>{
 for(const free of ['-1','NaN','999999999999999999999999999999']){
  const q=mock([[{id:'s'}],[{id:'a',status:'empty',free}],[]]);await assert.rejects(leggiCapienzaConferenti(q,ctx));
 }
});
test('esclude vasche senza spazio e gestisce struttura vuota',async()=>{
 const q=mock([[{id:'s'}],[{id:'a',status:'empty',free:'0.0001'}],[]]);assert.deepEqual(await leggiCapienzaConferenti(q,ctx),{vasche:[],inoxLiberiMicrolitri:0});
});
