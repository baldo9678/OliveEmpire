import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verificaQuotaConferenti as verifica} from '../../packages/simulation/src/v3522/conferenti-quota.ts';
const base=()=>({mensaGrammi:2000,olioGrammi:1000,residuoMensaGrammi:5000,residuoOlioGrammi:5000,residuoDistrettoGrammi:3000});
test('la quota considera insieme le due frazioni',()=>{assert.equal(verifica(base()).ammissibile,true);assert.match(verifica({...base(),residuoDistrettoGrammi:2999}).motivi.join(),/condiviso/);});
test('rispetta anche il limite individuale di ciascuna linea',()=>{assert.equal(verifica({...base(),residuoMensaGrammi:1999}).ammissibile,false);assert.equal(verifica({...base(),residuoOlioGrammi:999}).ammissibile,false);});
test('non ammette quantità non valide o nessuna scelta',()=>{assert.throws(()=>verifica({...base(),olioGrammi:-1}));assert.throws(()=>verifica({...base(),olioGrammi:1.5}));assert.equal(verifica({...base(),mensaGrammi:0,olioGrammi:0}).ammissibile,false);});
test('la somma dei grammi non supera i limiti di interi sicuri',()=>{assert.equal(verifica({...base(),mensaGrammi:Number.MAX_SAFE_INTEGER,olioGrammi:1,residuoMensaGrammi:Number.MAX_SAFE_INTEGER,residuoDistrettoGrammi:Number.MAX_SAFE_INTEGER}).ammissibile,false);});
