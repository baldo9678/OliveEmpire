import {test} from 'node:test';
import assert from 'node:assert/strict';
import {transizioneConferimento as step} from '../../packages/simulation/src/v3522/conferenti-flusso.ts';
const start=()=>({id:'c',status:'offered',version:0,inputGrammi:1000,deadlineMs:1000,frazioni:null});
const split={table_large:300,table_medium:200,table_small:100,oil:350,reject:50};
const buy={table_large:200,table_medium:0,table_small:100,oil:350,reject:0};
test('la crivellatura quadra e la parte non comprata resta al conferente',()=>{
 let s=step(start(),{type:'avvia',nowMs:1,expectedVersion:0}).conferimento;
 s=step(s,{type:'crivellato',nowMs:5,expectedVersion:1,frazioni:split}).conferimento;
 const r=step(s,{type:'concludi',nowMs:6,expectedVersion:2,acquistate:buy});
 assert.equal(r.conferimento.status,'closed');assert.deepEqual(r.daRestituire,{table_large:100,table_medium:200,table_small:0,oil:0,reject:50});
});
test('non si ammettono scarti acquistati, quantità eccessive e revisioni vecchie',()=>{
 let s=step(start(),{type:'avvia',nowMs:1,expectedVersion:0}).conferimento;
 assert.throws(()=>step(s,{type:'crivellato',nowMs:2,expectedVersion:1,frazioni:{...split,oil:351}}));
 s=step(s,{type:'crivellato',nowMs:2,expectedVersion:1,frazioni:split}).conferimento;
 assert.throws(()=>step(s,{type:'concludi',nowMs:3,expectedVersion:2,acquistate:{...buy,reject:1}}));
 assert.throws(()=>step(s,{type:'concludi',nowMs:3,expectedVersion:2,acquistate:{...buy,oil:351}}));
 assert.throws(()=>step(s,{type:'concludi',nowMs:3,expectedVersion:1,acquistate:buy}));
});
test('alla scadenza le frazioni tornano al conferente; una lavorazione attiva non scade automaticamente',()=>{
 const s=step(start(),{type:'avvia',nowMs:1,expectedVersion:0}).conferimento;
 assert.throws(()=>step(s,{type:'scade',nowMs:1001,expectedVersion:1}));
 const t=step(s,{type:'crivellato',nowMs:2,expectedVersion:1,frazioni:split}).conferimento;
 const r=step(t,{type:'scade',nowMs:1000,expectedVersion:2});assert.deepEqual(r.daRestituire,split);assert.equal(r.conferimento.status,'expired');
});
