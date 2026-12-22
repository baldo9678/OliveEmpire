/**
 * Limite prudenziale per un'offerta mista PRIMA di acquisirla.
 * Solo vasche attive e compatibili: il chiamante sottrae giacenze e prenotazioni
 * e applica i controlli reali di cultivar, annata, maturazione e tecnologia.
 * Le vasche vuote sono condivise tra calibri: ciascuna può riceverne solo uno.
 * Non prenota capacità; al commit l'assegnazione deve essere ricalcolata sotto lock.
 */
import type { FrazioneConferente, QuantitaFrazioni } from './conferenti-custodia';
type Mensa = 'table_large' | 'table_medium' | 'table_small';
type Scelta = Record<Exclude<FrazioneConferente, 'reject'>, boolean>;
export type VascaDisponibile = { id: string; liberaGrammi: number; calibro: Mensa | null };
export type CapienzaOfferta = {
  frazioniGrammi: QuantitaFrazioni;
  scelte: Scelta;
  vasche: VascaDisponibile[];
  inoxLiberiMicrolitri: number;
  resaMicrolitriPerKg: number;
};
const mensa: Mensa[] = ['table_large','table_medium','table_small'];
const permutazioni: Mensa[][] = [
 ['table_large','table_medium','table_small'], ['table_large','table_small','table_medium'],
 ['table_medium','table_large','table_small'], ['table_medium','table_small','table_large'],
 ['table_small','table_large','table_medium'], ['table_small','table_medium','table_large'],
];
function intero(n: number, label: string) {
 if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${label}: intero non negativo richiesto`);
}
function valida(x: CapienzaOfferta) {
 for (const f of [...mensa,'oil','reject'] as const) intero(x.frazioniGrammi[f],f);
 for (const f of [...mensa,'oil'] as const) if (typeof x.scelte[f] !== 'boolean') throw new Error('Scelta frazione non valida');
 intero(x.inoxLiberiMicrolitri,'Capienza inox'); intero(x.resaMicrolitriPerKg,'Resa');
 if (x.scelte.oil && x.frazioniGrammi.oil > 0 && !x.resaMicrolitriPerKg) throw new Error('La resa olio deve essere positiva');
 const ids=new Set<string>();
 for (const t of x.vasche) {
  if (!t.id || ids.has(t.id) || (t.calibro!==null && !mensa.includes(t.calibro))) throw new Error('Vasca non valida o duplicata');
  ids.add(t.id); intero(t.liberaGrammi,'Capienza vasca');
 }
}
/** Le capacità assegnate sono sempre realizzabili; l'euristica può sottostimare la capienza ottimale. */
function trovaPiano(x: CapienzaOfferta, richiesti: Record<Mensa,number>): boolean {
 const vuote=x.vasche.filter(t=>t.calibro===null && t.liberaGrammi>0).map(t=>t.liberaGrammi).sort((a,b)=>b-a);
 for(const ordine of permutazioni){
  const restanti=[...vuote]; let ok=true;
  for(const f of ordine){
   let residuo=BigInt(richiesti[f]);
   for(const t of x.vasche) if(t.calibro===f) residuo-=BigInt(t.liberaGrammi);
   if(residuo<=0n) continue;
   // La vasca più piccola sufficiente riduce la frammentazione; altrimenti usa la più grande.
   while(residuo>0n && restanti.length){
    let idx=-1;
    for(let i=restanti.length-1;i>=0;i--) if(BigInt(restanti[i]!)>=residuo){idx=i;break;}
    if(idx<0)idx=0;
    residuo-=BigInt(restanti.splice(idx,1)[0]!);
   }
   if(residuo>0n){ok=false;break;}
  }
  if(ok)return true;
 }
 return false;
}
/** Riduce proporzionalmente un conferimento campione senza inventare calibri o resa. */
export function limitaOffertaAllaCapienza(x: CapienzaOfferta): { totaleOffertoGrammi:number; frazioniGrammi:QuantitaFrazioni; limitata:boolean } {
 valida(x);
 const campione=Object.values(x.frazioniGrammi).reduce((a,b)=>a+BigInt(b),0n);
 if(campione>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('Massa oltre il limite consentito');
 const quantita=(n:number,f:FrazioneConferente)=>Number(BigInt(x.frazioniGrammi[f])*BigInt(n)/campione);
 if(campione===0n)return {totaleOffertoGrammi:0,frazioniGrammi:{...x.frazioniGrammi},limitata:false};
 function entra(n:number):boolean {
  const req={} as Record<Mensa,number>;
  for(const f of mensa)req[f]=x.scelte[f]?quantita(n,f):0;
  if(x.scelte.oil && BigInt(quantita(n,'oil'))*BigInt(x.resaMicrolitriPerKg)>BigInt(x.inoxLiberiMicrolitri)*1000n)return false;
  return trovaPiano(x,req);
 }
 let lo=0, hi=Number(campione);
 while(lo<hi){const mid=lo+Math.ceil((hi-lo)/2);if(entra(mid))lo=mid;else hi=mid-1;}
 const f={} as QuantitaFrazioni;
 for(const k of [...mensa,'oil','reject'] as const) f[k]=quantita(lo,k);
 const utile=[...mensa,'oil'] as const;
 if (!utile.some(k=>x.scelte[k] && f[k]>0) || utile.some(k=>x.scelte[k] && x.frazioniGrammi[k]>0 && f[k]===0)) return {totaleOffertoGrammi:0,frazioniGrammi:{table_large:0,table_medium:0,table_small:0,oil:0,reject:0},limitata:true};
 const totale=Object.values(f).reduce((a,b)=>a+b,0);
 return {totaleOffertoGrammi:totale,frazioniGrammi:f,limitata:totale<Number(campione)};
}
