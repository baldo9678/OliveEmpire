/** Read-only snapshot. An inventory lot contributes exactly once; a container is not extra product mass. */
export interface OverviewLot {
 id:string; location:{id?:string;type:string;name:string}; product:string; category:string; cultivar:string|null;
 unit:string; quantity:number; available:number; reserved:number; inProcess:number;
 formatId:string|null; containerId:string|null; productName?:string|null; netPerUnit?:number|null;
 method?:unknown; maturity?:unknown; calibre?:unknown; cls?:unknown; blend?:boolean;
}
export interface OverviewSite {
 siteId:string; districtId:string; lots:readonly OverviewLot[];
 packagingCatalog?:readonly {sku:string;label:string}[];
 containerCounts?:readonly {formatId:string;status:string;count:number}[];
 inTransit?:readonly {orderId:string;sku:string;units:number}[];
}
export interface Amount {
 total:number; free:number; reserved:number; processing:number; unavailable:number;
}
export interface ProductSummary extends Amount {
 key:string; label:string; unit:string;
 loose:number; container:number; packaged:number; other:number;
}
export interface FormatSummary extends Amount {
 key:string; label:string; unit:string; formatId:string; formatLabel:string;
 wholeFree:number; wholeTotal:number; unknownCounts:boolean;
}
export interface PackagingSummary extends Amount {
 key:string; label:string; isContainer:boolean; full:number; cleaning:number; away:number; incoming:number;
}
const METHOD:Record<string,string>={DO:'Dolcificazione',SV:'Sivigliana',GR:'Greca',CA:'Californiana',SS:'Sotto sale'};
const MATURITY:Record<string,string>={green:'Verdi',turning:'Invaiate',black:'Nere',early:'Precoci',optimal:'Ottimali',late:'Tardive'};
const CALIBRE:Record<string,string>={large:'grande',medium:'medio',small:'piccolo',table_large:'grande',table_medium:'medio',table_small:'piccolo'};
const CONTAINER_FORMATS=new Set(['PK04','PK08']);
const finite=(n:unknown):number=>typeof n==='number'&&Number.isFinite(n)?Math.max(0,n):0;
const blank=():Amount=>({total:0,free:0,reserved:0,processing:0,unavailable:0});
function amount(l:OverviewLot):Amount {
 const total=finite(l.quantity);const processing=Math.min(total,finite(l.inProcess));
 const reserved=Math.min(total-processing,finite(l.reserved));
 const free=Math.min(total-processing-reserved,finite(l.available));
 return {total,processing,reserved,free,unavailable:Math.max(0,Math.round((total-processing-reserved-free)*1e6)/1e6)};
}
function add(sum:Amount,a:Amount){sum.total+=a.total;sum.free+=a.free;sum.reserved+=a.reserved;sum.processing+=a.processing;sum.unavailable+=a.unavailable;}
function maturity(l:OverviewLot):string {
 const m=l.maturity;
 if(typeof m==='string')return MATURITY[m]??m;
 if(m&&typeof m==='object'){
  const v=(m as Record<string,unknown>)[l.category==='oil'?'oil':'table'];
  if(typeof v==='string')return MATURITY[v]??v;
 }
 return '';
}
function identity(l:OverviewLot,byCultivar:boolean) {
 const cv=byCultivar?(l.blend?[l.cultivar,'Blend'].filter(Boolean).join(' · '):(l.cultivar??'Cultivar non indicata')):(l.blend?'Blend':'');
 if(l.product==='TABLE_OLIVES'){
  const method=typeof l.method==='string'?l.method:l.category.split(':')[0]??'';
  const name=l.productName??l.category.split(':')[1]??(METHOD[method]?'intere':l.category);
  const normalized=name==='intere sfuse'||name==='intere GDO'?'intere':name;
  return {key:JSON.stringify([l.product,cv,method,normalized,l.unit]),label:[cv,METHOD[method]??method,normalized].filter(Boolean).join(' · ')};
 }
 if(l.product==='OIL'){
  const cls=typeof l.cls==='string'?l.cls:l.category;
  return {key:JSON.stringify([l.product,cv,cls,l.unit]),label:[cv,'Olio',cls].filter(Boolean).join(' · ')};
 }
 if(l.product==='FRESH_OLIVES'){
  const mat=maturity(l),cal=String(l.calibre??l.category),kind=l.category==='oil'?'da olio':'da mensa';
  return {key:JSON.stringify([l.product,cv,kind,mat,cal,l.unit]),label:[cv,'Fresche '+kind,mat,CALIBRE[cal]??(l.category==='oil'?'':cal)].filter(Boolean).join(' · ')};
 }
 return {key:JSON.stringify([l.product,cv,l.category,l.unit]),label:[cv,l.product,l.category].filter(Boolean).join(' · ')};
}
function whole(mass:number,net:number) {
 // Inventory has six decimal places; avoid undercount due to binary arithmetic, never merge partial packages across lots.
 return Math.floor((mass+1e-8)/net);
}
export function summarizeStock(sites:readonly OverviewSite[],byCultivar=true) {
 const products=new Map<string,ProductSummary>(),formats=new Map<string,FormatSummary>(),packaging=new Map<string,PackagingSummary>();
 const labels=new Map<string,string>();
 for(const s of sites)for(const p of s.packagingCatalog??[])labels.set(p.sku,p.label);
 const pkg=(sku:string)=>{
  let p=packaging.get(sku);
  if(!p){p={key:sku,label:labels.get(sku)??sku,isContainer:CONTAINER_FORMATS.has(sku),...blank(),full:0,cleaning:0,away:0,incoming:0};packaging.set(sku,p);}
  return p;
 };
 const seenLots=new Set<string>(),seenSites=new Set<string>(),seenOrders=new Set<string>();
 for(const s of sites){
  if(seenSites.has(s.siteId))continue;seenSites.add(s.siteId);
  for(const p of s.packagingCatalog??[])pkg(p.sku);
  for(const c of s.containerCounts??[]){
   const p=pkg(c.formatId);p.isContainer=true;
   const n=finite(c.count);
   // Containers ceded/retired are not part of stock owned/operated any more.
   if(['ceded','retired'].includes(c.status))continue;
   p.total+=n;
   if(['empty','clean'].includes(c.status))p.free+=n;
   else if(c.status==='full')p.full+=n;
   else if(['dirty','cleaning'].includes(c.status))p.cleaning+=n;
   else p.away+=n;
  }
  for(const o of s.inTransit??[]){if(seenOrders.has(o.orderId))continue;seenOrders.add(o.orderId);pkg(o.sku).incoming+=finite(o.units);}
  for(const l of s.lots){
   if(seenLots.has(l.id)||finite(l.quantity)<=0)continue;seenLots.add(l.id);
   if(l.product==='CONTAINER')continue; // physical reusable units come from containerCounts, not the accounting lot.
   const a=amount(l);
   if(l.product==='PACKAGING'){const p=pkg(l.category);if(!p.isContainer)add(p,a);continue;}
   const id=identity(l,byCultivar);
   const p=products.get(id.key)??{...id,unit:l.unit,...blank(),loose:0,container:0,packaged:0,other:0};
   add(p,a);
   if(l.location.type==='container')p.container+=a.free;
   else if(l.location.type==='site_warehouse'&&l.formatId)p.packaged+=a.free;
   else if(['mensa_silo','inox_tank','intake_queue'].includes(l.location.type))p.loose+=a.free;
   else p.other+=a.free;
   products.set(id.key,p);
   if(l.formatId&&['container','site_warehouse'].includes(l.location.type)){
    const key=JSON.stringify([id.key,l.formatId,l.location.type]);
    const f=formats.get(key)??{key,label:id.label,unit:l.unit,formatId:l.formatId,formatLabel:labels.get(l.formatId)??l.formatId,...blank(),wholeFree:0,wholeTotal:0,unknownCounts:false};
    add(f,a);
    const net=finite(l.netPerUnit);
    if(net>0){
     if(l.location.type==='container'){f.wholeTotal+=a.total+1e-8>=net?1:0;f.wholeFree+=a.free+1e-8>=net?1:0;}
     else {f.wholeTotal+=whole(a.total,net);f.wholeFree+=whole(a.free,net);}
    }else f.unknownCounts=true;
    formats.set(key,f);
   }
  }
 }
 const byLabel=<T extends {label:string;key:string}>(xs:Iterable<T>)=>[...xs].sort((a,b)=>a.label.localeCompare(b.label,'it')||a.key.localeCompare(b.key));
 return {products:byLabel(products.values()),formats:byLabel(formats.values()),packaging:[...packaging.values()].sort((a,b)=>a.key.localeCompare(b.key))};
}

/** Group by physical location and visible product identity, independent of genealogy and quality snapshots. */
export function visualStockKey(l:OverviewLot & {harvestSeason?:number|null}):string {
 const m = l.maturity;
 const maturity = m && typeof m==='object' && 'table' in m && l.product!=='OIL' ? m.table : m;
 return JSON.stringify([l.location.id??l.location.name,l.location.type,l.product,l.category,l.productName,l.cultivar,l.harvestSeason,l.method,maturity,l.calibre,l.cls,l.blend?l.id:null,l.unit,l.formatId]);
}

/** One occupied physical vessel, regardless of product metadata or genealogy. */
export function physicalVesselKey(l:OverviewLot):string|null {
 if(l.location.type!=='mensa_silo'&&l.location.type!=='inox_tank')return null;
 return JSON.stringify([l.location.type,l.location.id??l.location.name??l.id]);
}
export function physicalStockKey(l:OverviewLot & {harvestSeason?:number|null}):string {
 return physicalVesselKey(l)??visualStockKey(l);
}
/** Keep kg, litres and other units separate even if unexpected mixed data occur. */
export function vesselAmounts(rows:readonly OverviewLot[]):Array<Amount & {unit:string}> {
 const units=new Map<string,Amount & {unit:string}>();
 for(const l of rows){const a=units.get(l.unit)??{unit:l.unit,...blank()};add(a,amount(l));units.set(l.unit,a);}
 return [...units.values()];
}
