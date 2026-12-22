/** Transizioni della custodia; la persistenza e le scritture contabili sono a carico del servizio transazionale. */
import type { QuantitaFrazioni } from './conferenti-custodia';
type Stato='offered'|'processing'|'sorted'|'closed'|'expired';
export type Conferimento={id:string;status:Stato;version:number;inputGrammi:number;deadlineMs:number;frazioni:QuantitaFrazioni|null};
export type Evento=
 | {type:'avvia';nowMs:number;expectedVersion:number}
 | {type:'crivellato';nowMs:number;expectedVersion:number;frazioni:QuantitaFrazioni}
 | {type:'concludi';nowMs:number;expectedVersion:number;acquistate:QuantitaFrazioni}
 | {type:'scade';nowMs:number;expectedVersion:number};
const frazioni=['table_large','table_medium','table_small','oil','reject'] as const;
function quantita(q:QuantitaFrazioni,label:string):bigint{
 let n=0n;for(const f of frazioni){if(!Number.isSafeInteger(q[f])||q[f]<0)throw new Error(`${label}: quantità non valida`);n+=BigInt(q[f]);}return n;
}
function valida(s:Conferimento){
 if(!s.id||!Number.isSafeInteger(s.version)||s.version<0||!Number.isSafeInteger(s.inputGrammi)||s.inputGrammi<=0||!Number.isSafeInteger(s.deadlineMs))throw new Error('Conferimento non valido');
 if(!['offered','processing','sorted','closed','expired'].includes(s.status))throw new Error('Stato non valido');
 if(s.status==='sorted' && (!s.frazioni || quantita(s.frazioni,'Frazioni')!==BigInt(s.inputGrammi)))throw new Error('Frazioni non quadrano');
 if((s.status==='offered'||s.status==='processing')&&s.frazioni!==null)throw new Error('Frazioni premature');
}
/** Da chiamare dopo aver bloccato la riga; la conferma economica richiede un'unica transazione DB. */
export function transizioneConferimento(s:Conferimento,e:Evento):{conferimento:Conferimento;daRestituire:QuantitaFrazioni|null}{
 valida(s);
 if(!Number.isSafeInteger(e.nowMs)||e.expectedVersion!==s.version)throw new Error('Stato cambiato');
 if(e.type==='avvia'){
  if(s.status!=='offered'||e.nowMs>=s.deadlineMs)throw new Error('Offerta non avviabile');
  return {conferimento:{...s,status:'processing',version:s.version+1},daRestituire:null};
 }
 if(e.type==='crivellato'){
  if(s.status!=='processing'||quantita(e.frazioni,'Frazioni')!==BigInt(s.inputGrammi))throw new Error('Esito non valido: la massa deve quadrare');
  return {conferimento:{...s,status:'sorted',version:s.version+1,frazioni:{...e.frazioni}},daRestituire:null};
 }
 if(e.type==='concludi'){
  if(s.status!=='sorted'||!s.frazioni||e.nowMs>=s.deadlineMs)throw new Error('Decisione non disponibile');
  quantita(e.acquistate,'Acquistate');
  if(e.acquistate.reject!==0)throw new Error('Scarti non acquistabili');
  const restanti={} as QuantitaFrazioni;
  for(const f of frazioni){if(e.acquistate[f]>s.frazioni[f])throw new Error('Quantità superiore alla disponibilità');restanti[f]=s.frazioni[f]-e.acquistate[f];}
  return {conferimento:{...s,status:'closed',version:s.version+1,frazioni:{...s.frazioni}},daRestituire:restanti};
 }
 if(e.type==='scade'){
  if((s.status!=='offered'&&s.status!=='sorted')||e.nowMs<s.deadlineMs)throw new Error('Conferimento non scadibile');
  return {conferimento:{...s,status:'expired',version:s.version+1,frazioni:s.frazioni?{...s.frazioni}:null},daRestituire:s.frazioni?{...s.frazioni}:null};
 }
 throw new Error('Evento non valido');
}
