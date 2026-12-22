import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitaOffertaAllaCapienza } from '../../packages/simulation/src/v3522/conferenti-capienza.ts';
const req=()=>({frazioniGrammi:{table_large:500000,table_medium:500000,table_small:0,oil:0,reject:0},scelte:{table_large:true,table_medium:true,table_small:true,oil:false},vasche:[],inoxLiberiMicrolitri:0,resaMicrolitriPerKg:200000});
test('una vasca vuota non viene contata per due calibri',()=>{
 const x=req();x.vasche=[{id:'a',liberaGrammi:1000000,calibro:null}];const r=limitaOffertaAllaCapienza(x);
 assert.equal(r.totaleOffertoGrammi,0); // nessuna frazione selezionata può occupare la vasca
 assert.equal(r.frazioniGrammi.table_large,0);
});
test('le vasche distinte limitano proporzionalmente la massa',()=>{
 const x=req();x.vasche=[{id:'a',liberaGrammi:200000,calibro:null},{id:'b',liberaGrammi:200000,calibro:null}];
 const r=limitaOffertaAllaCapienza(x);assert.equal(r.frazioniGrammi.table_large,200000);assert.equal(r.frazioniGrammi.table_medium,200000);assert.equal(r.limitata,true);
});
test('la scelta di un solo calibro non impegna vasche per gli altri',()=>{
 const x=req();x.scelte.table_medium=false;x.vasche=[{id:'a',liberaGrammi:500000,calibro:'table_large'}];
 assert.equal(limitaOffertaAllaCapienza(x).totaleOffertoGrammi,1000000);
});
test('la frazione olio richiede spazio inox in base alla resa',()=>{
 const x=req();x.frazioniGrammi={table_large:0,table_medium:0,table_small:0,oil:1000000,reject:0};x.scelte.oil=true;x.inoxLiberiMicrolitri=100000000;
 assert.equal(limitaOffertaAllaCapienza(x).totaleOffertoGrammi,500000);
});
test('input non validi non aumentano la capacità',()=>{
 const x=req();x.vasche=[{id:'a',liberaGrammi:100,calibro:null},{id:'a',liberaGrammi:100,calibro:null}];assert.throws(()=>limitaOffertaAllaCapienza(x));
});
