/** Anteprima interna del bacino NPC condiviso; non esegue né prenota acquisti. */
import type pg from 'pg';
import { verificaQuotaConferenti } from '@olive/simulation/v3522';
import { withTx, one } from '../../db';
import { alphaMarketParams, compatibleCapacityKg, kgEqOfTrade, npcPotentialKg } from './alpha-npc';
import { loadWorldV3522 } from './context';
import { supplyState } from './alpha-npc-supply';
import { seasonPosition } from '@olive/simulation/v3522';
import { DomainError } from '@olive/shared';

// La stessa convenzione a 3 decimali dei quantitativi del bacino NPC.
function grammiDaKg(n:number):number {
 if(!Number.isFinite(n)||n<0||n>Number.MAX_SAFE_INTEGER/1000)throw new Error('Quota non valida');
 return Math.floor(n*1000);
}
type Input={worldId:string;companyId:string;siteId:string;now:Date;mensaGrammi:number;olioGrammi:number};
class FineAnteprima extends Error {constructor(public readonly risultato:unknown){super('fine anteprima');}}
export async function anteprimaQuotaConferenti(pool:pg.Pool,i:Input){
 // Non affidarsi al chiamante: impedire overflow e valori che non possono essere registrati.
 for(const n of [i.mensaGrammi,i.olioGrammi])if(!Number.isSafeInteger(n)||n<0)throw new DomainError('VALIDATION_ERROR','Quantità non valida');
 try {
  // supplyState può inizializzare o riconciliare il tetto storico: il preventivo
  // esegue il rollback completo e non altera il database.
  return await withTx(pool,async tx=>{
   const params=await alphaMarketParams(tx,i.worldId);
   const w=await loadWorldV3522(tx,i.worldId);
   const s=await one<{district_id:string;intake_policy:'table'|'oil'|'both'}>(tx,`SELECT district_id,intake_policy FROM ind_sites WHERE id=$1 AND company_id=$2 AND world_id=$3 AND status='active'`,[i.siteId,i.companyId,i.worldId]);
   const season=seasonPosition(w.clock,w.epoch,i.now).season;
   const key={companyId:i.companyId,districtId:s.district_id,season};
   const opts={k:Number(params.k),kgEq:1,capKg:()=>npcPotentialKg(tx,w,params,s.district_id,season),kgEqOf:kgEqOfTrade(w),lock:false};
   const table=await supplyState(tx,w,{...key,product:'fresh_table'},{...opts,capacityUnits:(await compatibleCapacityKg(tx,w,i.companyId,s.district_id,'fresh_table')).toNumber()});
   const oil=await supplyState(tx,w,{...key,product:'fresh_oil'},{...opts,capacityUnits:(await compatibleCapacityKg(tx,w,i.companyId,s.district_id,'fresh_oil')).toNumber()});
   // I due prodotti attingono allo stesso residuo: non sommare mai i due massimali.
   const quota={mensaGrammi:i.mensaGrammi,olioGrammi:i.olioGrammi,
    residuoMensaGrammi:s.intake_policy==='oil'?0:grammiDaKg(table.individualLeft),
    residuoOlioGrammi:s.intake_policy==='table'?0:grammiDaKg(oil.individualLeft),
    residuoDistrettoGrammi:grammiDaKg(Math.min(table.districtLeft,oil.districtLeft))};
   throw new FineAnteprima({season,districtId:s.district_id,quota,...verificaQuotaConferenti(quota),riservato:false});
  },{retries:0});
 } catch(e) {if(e instanceof FineAnteprima)return e.risultato;throw e;}
}
