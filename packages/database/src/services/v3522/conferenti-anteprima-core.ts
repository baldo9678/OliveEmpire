/** Composizione del preventivo: non crea offerte e non modifica scorte. */
import type { CapienzaConferenti } from './conferenti-capienza-lettura';
import type { QuantitaFrazioni } from '../../../../simulation/src/v3522/conferenti-custodia';
type Mensa='table_large'|'table_medium'|'table_small';
type Scelte=Record<Mensa|'oil',boolean>;
export type RichiestaAnteprima = {
 worldId:string; companyId:string; siteId:string; cultivar:string;
 maturity:'green'|'turning'|'black'; season:number; tech:string|null;
 frazioniGrammi:QuantitaFrazioni; scelte:Scelte; resaMicrolitriPerKg:number;
};
type Limite={totaleOffertoGrammi:number;frazioniGrammi:QuantitaFrazioni;limitata:boolean};
type Dipendenze={
 leggi:(r:RichiestaAnteprima)=>Promise<CapienzaConferenti>;
 limita:(r:{frazioniGrammi:QuantitaFrazioni;scelte:Scelte;vasche:CapienzaConferenti['vasche'];inoxLiberiMicrolitri:number;resaMicrolitriPerKg:number})=>Limite;
};
export async function anteprimaConferentiCore(r:RichiestaAnteprima,d:Dipendenze){
 // Copia i valori prima della lettura asincrona: la richiesta non deve cambiare
 // mentre si attendono le interrogazioni.
 const richiesta={...r,frazioniGrammi:{...r.frazioniGrammi},scelte:{...r.scelte}};
 const capienza=await d.leggi(richiesta);
 const risultato=d.limita({frazioniGrammi:richiesta.frazioniGrammi,scelte:richiesta.scelte,
  vasche:capienza.vasche,inoxLiberiMicrolitri:capienza.inoxLiberiMicrolitri,resaMicrolitriPerKg:richiesta.resaMicrolitriPerKg});
 return {siteId:richiesta.siteId,cultivar:richiesta.cultivar,season:richiesta.season,capienza,risultato,
  riservato:false as const,informativo:true as const};
}
