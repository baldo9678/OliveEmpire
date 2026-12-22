/** Adattatore verso il Balance: nessun valore agronomico o bacino è inventato qui.
 * I dati del conferente devono provenire da una sorgente NPC verificata dal servizio.
 */
import type { BalanceRegistry } from '@olive/balance/v3522';
import { classifyHarvest } from './agri-bio';
import { cultivarHarvestWindows } from './agri-ops';
import { limitaOffertaAllaCapienza, type CapienzaOfferta } from './conferenti-capienza';
import { preparaOffertaConferente } from './conferenti-offerte';
type Dati={key:string;cultivar:string;oraH:number;lottoGrammi:number;weightG:number;health:number;water:number;methodPenaltyQ:number;
 capienza:Omit<CapienzaOfferta,'frazioniGrammi'>;quota:{mensaGrammi:number;olioGrammi:number;distrettoGrammi:number}};
export function preparaOffertaConBalance(reg:BalanceRegistry,i:Dati){
 if(!Number.isFinite(i.weightG)||i.weightG<=0||![i.health,i.water].every(v=>Number.isFinite(v)&&v>=0&&v<=1)||!Number.isFinite(i.methodPenaltyQ)||i.methodPenaltyQ<0)throw new Error('Dati agronomici non validi');
 const finestra=cultivarHarvestWindows(reg,i.cultivar).table;
 return preparaOffertaConferente({...i,finestra},{limita:limitaOffertaAllaCapienza,
  classifica:kg=>classifyHarvest(reg,{kg,cultivar:i.cultivar,weightG:i.weightG,h:i.health,ws:i.water,methodPenaltyQ:i.methodPenaltyQ,destination:'table'})});
}
