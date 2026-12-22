import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preventivoConferente, confermaConferente } from '../../packages/simulation/src/v3522/conferenti-custodia.ts';
const stock = () => ({ id:'offerta-1', revisione:0, scadenzaMs:1000, stato:'in_attesa', disponibilitaGrammi:{table_large:10000,table_medium:5000,table_small:2000,oil:6000,reject:1000}, prezziMicroEurKg:{table_large:2500000,table_medium:2000000,table_small:1500000,oil:750000} });
const scelta = () => ({table_large:3000,table_medium:0,table_small:0,oil:2000,reject:0});
test('acquisto conserva la merce del conferente e calcola il prezzo',()=>{
 const s=stock(); const p=preventivoConferente(s,scelta(),500); assert.equal(p.totaleCentesimi,900);
 const x=confermaConferente(s,p,500); assert.equal(x.stato.disponibilitaGrammi.table_large,7000);assert.equal(x.stato.disponibilitaGrammi.oil,4000);assert.equal(x.stato.disponibilitaGrammi.reject,1000);assert.equal(s.disponibilitaGrammi.oil,6000);
});
test('nessun sovra-acquisto, scarto, dato non valido o offerta scaduta',()=>{
 for(const c of [{...scelta(),oil:6001},{...scelta(),reject:1},{...scelta(),oil:-1},{...scelta(),oil:NaN},{...scelta(),oil:1.5}]) assert.throws(()=>preventivoConferente(stock(),c,500));
 assert.throws(()=>preventivoConferente(stock(),scelta(),1000));
});
test('conferma rifiuta preventivi non aggiornati o manipolati',()=>{
 const s=stock(), p=preventivoConferente(s,scelta(),500), x=confermaConferente(s,p,500);
 assert.throws(()=>confermaConferente(x.stato,p,500));
 assert.throws(()=>confermaConferente(s,{...p,totaleCentesimi:1},500));
 assert.throws(()=>confermaConferente(s,p,1000));
});
test('prezzi piccoli arrotondati soltanto sul totale',()=>{
 const s=stock();s.prezziMicroEurKg.oil=5000;
 assert.equal(preventivoConferente(s,{...scelta(),table_large:0,oil:1000},500).totaleCentesimi,1);
});
