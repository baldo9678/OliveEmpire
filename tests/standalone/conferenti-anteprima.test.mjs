import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anteprimaConferentiCore } from '../../packages/database/src/services/v3522/conferenti-anteprima-core.ts';
import { limitaOffertaAllaCapienza } from '../../packages/simulation/src/v3522/conferenti-capienza.ts';
const request=()=>({worldId:'w',companyId:'c',siteId:'s',cultivar:'Nocellara',maturity:'green',season:3,tech:'T',frazioniGrammi:{table_large:500000,table_medium:500000,table_small:0,oil:0,reject:0},scelte:{table_large:true,table_medium:true,table_small:false,oil:false},resaMicrolitriPerKg:200000});
test('la capacità letta limita il preventivo senza riservare',async()=>{
 let reads=0;const r=await anteprimaConferentiCore(request(),{leggi:async()=>{reads++;return {vasche:[{id:'a',liberaGrammi:200000,calibro:null},{id:'b',liberaGrammi:200000,calibro:null}],inoxLiberiMicrolitri:0}},limita:limitaOffertaAllaCapienza});
 assert.equal(reads,1);assert.equal(r.riservato,false);assert.equal(r.informativo,true);assert.equal(r.risultato.frazioniGrammi.table_large,200000);assert.equal(r.risultato.frazioniGrammi.table_medium,200000);
});
test('fallisce se la lettura delle capacità fallisce',async()=>{
 let called=false;await assert.rejects(anteprimaConferentiCore(request(),{leggi:async()=>{throw new Error('sede')},limita:()=>{called=true}}));assert.equal(called,false);
});
test('la richiesta non cambia durante la lettura asincrona',async()=>{
 const req=request();let end;const pending=new Promise(resolve=>{end=resolve});
 const op=anteprimaConferentiCore(req,{leggi:()=>pending,limita:limitaOffertaAllaCapienza});req.frazioniGrammi.table_large=0;req.scelte.table_large=false;
 end({vasche:[{id:'a',liberaGrammi:500000,calibro:null},{id:'b',liberaGrammi:500000,calibro:null}],inoxLiberiMicrolitri:0});
 const result=await op;assert.equal(result.risultato.frazioniGrammi.table_large,500000);
});
