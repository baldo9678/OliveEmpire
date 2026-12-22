/** Anteprima di un conferimento NPC: non crea offerte vincolanti né riserve.
 * I calibri sono stime del raccolto: l'esito diventa definitivo solo dopo CR.
 */
import type { QuantitaFrazioni } from './conferenti-custodia';
import type { CapienzaOfferta } from './conferenti-capienza';
export type StimaClassificatore={tableLarge:number;tableMedium:number;tableSmall:number;oil:number;reject:number};
type Input={key:string;oraH:number;finestra:[number,number]|null;lottoGrammi:number;
 capienza:Omit<CapienzaOfferta,'frazioniGrammi'>;
 quota:{mensaGrammi:number;olioGrammi:number;distrettoGrammi:number}};
type Limite={totaleOffertoGrammi:number;frazioniGrammi:QuantitaFrazioni;limitata:boolean};
type Servizi={classifica:(kg:number)=>StimaClassificatore;limita:(c:CapienzaOfferta)=>Limite};
const nomi=['table_large','table_medium','table_small','oil','reject'] as const;
export function ripartisciClassificazioneConferente(grammi:number,split:StimaClassificatore):QuantitaFrazioni {
 const v=[split.tableLarge,split.tableMedium,split.tableSmall,split.oil,split.reject];
 if(v.some(n=>!Number.isFinite(n)||n<0))throw new Error('Classificazione non valida');
 const somma=v.reduce((a,b)=>a+b,0);
 if(!(somma>0)||Math.abs(somma-grammi/1000)>Math.max(1e-6,grammi/1000*1e-8))throw new Error('Classificazione: massa non conservata');
 const parziali=v.map((n,i)=>{const esatto=n/somma*grammi;const base=Math.floor(esatto);return {i,base,resto:esatto-base};});
 let mancano=grammi-parziali.reduce((n,x)=>n+x.base,0);
 if(mancano<0||mancano>4)throw new Error('Arrotondamento non valido');
 for(const x of [...parziali].sort((a,b)=>b.resto-a.resto||a.i-b.i))if(mancano>0){x.base++;mancano--;}
 return Object.fromEntries(nomi.map((n,i)=>[n,parziali[i]!.base])) as QuantitaFrazioni;
}
function nonNeg(n:number){return Number.isSafeInteger(n)&&n>=0;}
export function preparaOffertaConferente(i:Input,s:Servizi){
 if(!i.key||!Number.isFinite(i.oraH)||!nonNeg(i.lottoGrammi)||i.lottoGrammi===0||Object.values(i.quota).some(n=>!nonNeg(n)))throw new Error('Parametri offerta non validi');
 if(i.finestra===null)return {disponibile:false as const,motivo:'Cultivar senza finestra mensa'};
 const [da,a]=i.finestra;if(!Number.isFinite(da)||!Number.isFinite(a)||a<=da)throw new Error('Finestra non valida');
 if(i.oraH<da||i.oraH>=a)return {disponibile:false as const,motivo:'Fuori dalla raccolta'};
 const iniziali=ripartisciClassificazioneConferente(i.lottoGrammi,s.classifica(i.lottoGrammi/1000));
 const fisico=s.limita({...i.capienza,frazioniGrammi:iniziali});
 // Applica prima la capienza fisica, poi i limiti aziendali e il bacino comune.
 // Le frazioni non selezionate restano nel conferimento ma non sono conteggiate come acquisto.
 const base=fisico.frazioniGrammi;
 const scala=(val:number,n:number,d:number)=>Number(BigInt(val)*BigInt(n)/BigInt(d));
 const conforme=(n:number)=>{
  const t=(i.capienza.scelte.table_large?scala(base.table_large,n,fisico.totaleOffertoGrammi):0)
   +(i.capienza.scelte.table_medium?scala(base.table_medium,n,fisico.totaleOffertoGrammi):0)
   +(i.capienza.scelte.table_small?scala(base.table_small,n,fisico.totaleOffertoGrammi):0);
  const o=i.capienza.scelte.oil?scala(base.oil,n,fisico.totaleOffertoGrammi):0;
  return t<=i.quota.mensaGrammi&&o<=i.quota.olioGrammi&&BigInt(t)+BigInt(o)<=BigInt(i.quota.distrettoGrammi);
 };
 if(fisico.totaleOffertoGrammi===0)return {disponibile:false as const,motivo:'Capienza insufficiente'};
 let lo=0,hi=fisico.totaleOffertoGrammi;
 while(lo<hi){const mid=lo+Math.ceil((hi-lo)/2);if(conforme(mid))lo=mid;else hi=mid-1;}
 const f={} as QuantitaFrazioni;for(const k of nomi)f[k]=scala(base[k],lo,fisico.totaleOffertoGrammi);
 const utile=(i.capienza.scelte.table_large?f.table_large:0)+(i.capienza.scelte.table_medium?f.table_medium:0)+(i.capienza.scelte.table_small?f.table_small:0)+(i.capienza.scelte.oil?f.oil:0);
 if(utile===0)return {disponibile:false as const,motivo:'Quota o capienza insufficiente'};
 return {disponibile:true as const,key:i.key,totaleGrammi:Object.values(f).reduce((a,b)=>a+b,0),stimaFrazioniGrammi:f,
  stima:true as const,riservato:false as const,limitata:fisico.limitata||lo<fisico.totaleOffertoGrammi};
}
