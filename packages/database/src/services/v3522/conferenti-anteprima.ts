/** Anteprima interna non esposta via API: non crea contratti e non riserva spazio. */
import { limitaOffertaAllaCapienza } from '@olive/simulation/v3522';
import type { Queryable } from '../../db';
import { leggiCapienzaConferenti } from './conferenti-capienza-lettura';
import { anteprimaConferentiCore, type RichiestaAnteprima } from './conferenti-anteprima-core';
export async function anteprimaConferenti(q:Queryable,r:RichiestaAnteprima){
 return anteprimaConferentiCore(r,{leggi:(x)=>leggiCapienzaConferenti(q,x),limita:limitaOffertaAllaCapienza});
}
