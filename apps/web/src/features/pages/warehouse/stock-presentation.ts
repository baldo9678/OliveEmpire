/** Nomi leggibili per i formati del catalogo 3.5.22; il codice resta nel dettaglio tecnico. */
const FORMATS:Record<string,string> = {PK01:'Vasetto 500 g',PK02:'Vasetto 1 kg',PK03:'Secchiello 10 kg',PK04:'Fusto 150 kg',PK05:'Bottiglia 500 ml',PK06:'Bottiglia 1 L',PK07:'Latta 5 L',PK08:'IBC 1.000 L',PK09:'Vasetto 180 g',PK10:'Vasetto 1 kg'};
const EMPTY:Record<string,string> = {PK01:'Vasetti vuoti da 500 g',PK02:'Vasetti vuoti da 1 kg',PK03:'Secchielli vuoti da 10 kg',PK04:'Fusti vuoti da 150 kg',PK05:'Bottiglie vuote da 500 ml',PK06:'Bottiglie vuote da 1 L',PK07:'Latte vuote da 5 L',PK08:'IBC vuoti da 1.000 L',PK09:'Vasetti vuoti da 180 g',PK10:'Vasetti vuoti da 1 kg'};
const PRODUCT:Record<string,string> = {intere:'Olive intere',schiacciate:'Olive schiacciate',denocciolate:'Olive denocciolate',condite:'Olive condite',marinate:'Olive marinate',ripiene:'Olive ripiene',affettate:'Olive affettate',pate:'Patè di olive'};
export type StockPresentation = {product:string;category:string;formatId:string|null;productName?:string|null;cls?:unknown;location:{type:string;name:string};netPerUnit?:number|null;available:number};
export const readableFormat=(id:string|null|undefined,fallback?:string|null) => id ? FORMATS[id]??(fallback&&!/^PK\d+$/i.test(fallback.trim())?fallback:'Formato non disponibile') : '';
export const emptyFormatName=(id:string,fallback?:string|null) => EMPTY[id]??(fallback&&!/^PK\d+$/i.test(fallback.trim())?`Imballaggi vuoti · ${fallback}`:'Imballaggi vuoti · formato non disponibile');
export function stockTitle(l:StockPresentation,catalogueLabel?:string|null):string {
 if(l.product==='PACKAGING')return emptyFormatName(l.category,catalogueLabel);
 if(l.product==='OIL')return ['Olio',typeof l.cls==='string'?l.cls:l.category,l.formatId?readableFormat(l.formatId,catalogueLabel):''].filter(Boolean).join(' · ');
 if(l.product==='TABLE_OLIVES')return [PRODUCT[l.productName??'']??'Olive trattate',l.formatId?readableFormat(l.formatId,catalogueLabel):''].filter(Boolean).join(' · ');
 if(l.product==='FRESH_OLIVES')return 'Olive fresche';
 return 'Altra merce';
}
export function wholeAvailable(rows:readonly StockPresentation[]):number|null {
 if(!rows.length||rows.some(l=>!l.netPerUnit||!Number.isFinite(l.netPerUnit)||l.netPerUnit<=0))return null;
 return rows.reduce((n,l)=>n+Math.floor((Math.max(0,l.available)+1e-8)/l.netPerUnit!),0);
}
export function packagingIllustration(format:string|null|undefined):string|null {
 if(format==='PK05'||format==='PK06')return 'pallet-bottiglie-vuote.webp';
 if(format==='PK07')return 'pallet-latte-vuote.webp';
 if(format==='PK01'||format==='PK02'||format==='PK09'||format==='PK10')return 'pallet-vasetti-vuoti.webp';
 if(format==='PK03')return 'pallet-secchielli-vuoti.webp';
 return null;
}

export const readableLocation=(location:{type:string;name:string}) => location.type==='site_warehouse'?'Magazzino della sede':location.type==='intake_queue'?'Area di ricezione':location.name;
