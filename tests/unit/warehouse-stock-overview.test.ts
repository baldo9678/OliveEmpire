import {describe,it,expect} from 'vitest';
import {summarizeStock,physicalStockKey,physicalVesselKey,vesselAmounts,type OverviewLot,type OverviewSite} from '../../apps/web/src/features/pages/warehouse/stock-overview';
const lot=(id:string,extra:Partial<OverviewLot>={}):OverviewLot=>({id,location:{type:'mensa_silo',name:'Silo'},product:'TABLE_OLIVES',category:'SV',method:'SV',productName:'intere',cultivar:'Nocellara',unit:'kg',quantity:100,available:100,reserved:0,inProcess:0,formatId:null,containerId:null,...extra});
const site=(id:string,lots:OverviewLot[],extra:Partial<OverviewSite>={}):OverviewSite=>({siteId:id,districtId:id,lots,...extra});
describe('stock overview',()=>{
 it('aggregates across sites and storage kinds without double counting',()=>{
  const result=summarizeStock([site('a',[lot('a',{quantity:1000,available:900,reserved:100}),lot('b',{quantity:150,available:150,location:{type:'container',name:'Fusto'},formatId:'PK04',containerId:'drum',netPerUnit:150}),lot('c',{quantity:50,available:40,reserved:10,location:{type:'site_warehouse',name:'Magazzino'},formatId:'PK01',netPerUnit:.5})]),site('b',[lot('d',{quantity:600,available:0,inProcess:600}),lot('a',{quantity:1000})])]);
  const r=result.products[0]!;expect(result.products.length).toBe(1);expect(r.total).toBe(1800);expect(r.free).toBe(1090);expect(r.reserved).toBe(110);expect(r.processing).toBe(600);expect([r.loose,r.container,r.packaged]).toEqual([900,150,40]);expect(result.formats.map(x=>x.wholeFree).sort((a,b)=>a-b)).toEqual([1,80]);
 });
 it('separates transformations and can aggregate or split by cultivar',()=>{
  const s=[site('a',[lot('a'),lot('b',{cultivar:'Giarraffa'}),lot('c',{category:'SV:denocciolate',productName:'denocciolate'}),lot('d',{product:'OIL',method:null,category:'evo',unit:'l',productName:null})])];
  expect(summarizeStock(s,true).products.length).toBe(4);expect(summarizeStock(s,false).products.length).toBe(3);expect(summarizeStock(s,false).products.find(x=>x.label.includes('intere'))?.total).toBe(200);
 });
 it('counts current net mass, not historic units, and never combines incomplete packaging',()=>{
  const loc={type:'site_warehouse',name:'Magazzino'};
  const r=summarizeStock([site('a',[lot('a',{location:loc,formatId:'PK01',netPerUnit:.5,quantity:1,available:.5,reserved:.5}),lot('b',{location:loc,formatId:'PK01',netPerUnit:.5,quantity:.3,available:.3}),lot('c',{location:loc,formatId:'PK01',netPerUnit:.5,quantity:.3,available:.3})])]).formats[0]!;
  expect(r.wholeTotal).toBe(2);expect(r.wholeFree).toBe(1);
 });
 it('packaging free, reserved, reusable status and incoming are distinct',()=>{
  const r=summarizeStock([site('a',[lot('pkg',{product:'PACKAGING',category:'PK01',unit:'unit',quantity:1000,available:900,reserved:100}),lot('accounting',{product:'CONTAINER',category:'PK04',unit:'unit',quantity:12,available:12})],{packagingCatalog:[{sku:'PK01',label:'Vasetti'},{sku:'PK04',label:'Fusti'},{sku:'PK02',label:'Vasetti 1kg'}],containerCounts:[{formatId:'PK04',status:'empty',count:3},{formatId:'PK04',status:'clean',count:2},{formatId:'PK04',status:'full',count:4},{formatId:'PK04',status:'dirty',count:1},{formatId:'PK04',status:'returning',count:2},{formatId:'PK04',status:'retired',count:1}],inTransit:[{orderId:'x',sku:'PK01',units:300},{orderId:'y',sku:'PK04',units:10}]})]);
  const jars=r.packaging.find(x=>x.key==='PK01')!;expect([jars.free,jars.reserved,jars.incoming]).toEqual([900,100,300]);const drums=r.packaging.find(x=>x.key==='PK04')!;expect([drums.free,drums.full,drums.cleaning,drums.away,drums.incoming,drums.total]).toEqual([5,4,1,2,10,12]);expect(r.packaging.find(x=>x.key==='PK02')?.free).toBe(0);
 });
 it('unavailable mass remains visible, and unknown net is not guessed',()=>{
  const r=summarizeStock([site('a',[lot('a',{quantity:100,available:0,location:{type:'site_warehouse',name:'Magazzino'},formatId:'PK99'})])]);
  expect(r.products[0]?.unavailable).toBe(100);expect(r.formats[0]?.unknownCounts).toBe(true);
 });
});

describe('physical warehouse vessel grouping',()=>{
 it('251 accounting lots across seven physical vessels produce exactly seven visible vessel keys',()=>{
  const rows=Array.from({length:251},(_,i)=>lot('lot-'+i,{
   location:{id:'vasca-'+i%7,type:'mensa_silo',name:'Vasca '+(i%7+1)},
   productName:i%2?'intere':'denocciolate', blend:i%3===0,
   cultivar:'cultivar-'+i, maturity:{table:'green',oil:'early'},
   quantity:100,available:80,reserved:10,inProcess:10
  }));
  const groups=new Map<string,OverviewLot[]>();
  for(const l of rows){const k=physicalStockKey(l);const g=groups.get(k)??[];g.push(l);groups.set(k,g);}
  expect(groups.size).toBe(7);
  const a=[...groups.values()].flatMap(vesselAmounts);
  expect(a.reduce((s,x)=>s+x.total,0)).toBe(25100);
  expect(a.reduce((s,x)=>s+x.free,0)).toBe(20080);
  expect(a.reduce((s,x)=>s+x.reserved,0)).toBe(2510);
  expect(a.reduce((s,x)=>s+x.processing,0)).toBe(2510);
 });
 it('never merges different vessel IDs, types, packaged products or units',()=>{
  const a=lot('a',{location:{id:'v1',name:'Vasca',type:'mensa_silo'}});
  const b=lot('b',{location:{id:'v2',name:'Vasca',type:'mensa_silo'}});
  expect(physicalStockKey(a)).not.toBe(physicalStockKey(b));
  expect(physicalVesselKey({...a,location:{...a.location,type:'inox_tank'}})).not.toBe(physicalVesselKey(a));
  expect(physicalVesselKey({...a,location:{type:'site_warehouse',name:'Magazzino'}})).toBeNull();
  expect(vesselAmounts([a,{...b,unit:'l'}]).map(x=>x.unit)).toEqual(['kg','l']);
 });
});
