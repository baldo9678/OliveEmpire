import {describe,it,expect} from 'vitest';
import {productPool,stockCoverage,type StockSource,type StockDemand} from '../../packages/database/src/services/v3522/order-stock-coverage';
const key='Nocellara|SV|intere sfuse|CF|PK04';
const pool=productPool(key);
const source=(x:Partial<StockSource>={}):StockSource=>({id:'s',district:'d',pool,reference:null,net:7000,quality:90,expiresAt:null,...x});
const demand=(id:string,x:Partial<StockDemand>={}):StockDemand=>({id,district:'d',pool,reference:key,netPerUnit:150,requiredNet:5000,reservedNet:0,qMin:80,deadline:100,...x});
describe('stock coverage without double counting',()=>{
 it('15 t requested with 7 t available',()=>{const r=stockCoverage([source()],[demand('a'),demand('b'),demand('c')],[[demand('d')]]);expect(['a','b','c'].map(k=>r.get(k)?.missingNet)).toEqual([0,3000,5000]);expect(r.get('d')?.availableNet).toBe(0);expect(r.get('d')?.otherCommittedNet).toBe(15000);});
 it('different formats share one bulk inventory',()=>{const k2='Nocellara|SV|intere GDO|CF|PK01';const r=stockCoverage([source()],[demand('a')],[[demand('b',{reference:k2,pool:productPool(k2)})]]);expect(r.get('b')?.availableNet).toBe(2000);});
 it('reserved stock not allocated again',()=>{const r=stockCoverage([source({net:2000,totalNet:7000})],[demand('a',{reservedNet:5000})],[[demand('b')]]);expect(r.get('a')?.missingNet).toBe(0);expect(r.get('b')?.availableNet).toBe(2000);expect(r.get('b')?.physicalNet).toBe(7000);});
 it('wrong quality, product, district or expiry does not count',()=>{const r=stockCoverage([source({id:'q',quality:70}),source({id:'d',district:'other'}),source({id:'e',expiresAt:99}),source({id:'p',pool:'different'})],[],[[demand('a')]]);expect(r.get('a')?.missingNet).toBe(5000);});
 it('separate offers are hypothetical, multiproduct baskets share balances',()=>{const r=stockCoverage([source()],[],[[demand('a'),demand('b')],[demand('c')]]);expect(r.get('b')?.missingNet).toBe(3000);expect(r.get('c')?.missingNet).toBe(0);});
});

it('negozio disponibile solo per HoReCa, senza doppio conteggio tra commesse',()=>{
 const shop=source({id:'shop',reference:key,net:4000,retailOnly:true});
 const wh=source({id:'wh',reference:key,net:1000});
 const r=stockCoverage([wh,shop],[demand('gdo'),demand('horeca',{allowRetail:true})],[[demand('later',{allowRetail:true})]]);
 expect(r.get('gdo')?.missingNet).toBe(4000);
 expect(r.get('horeca')?.missingNet).toBe(1000);
 expect(r.get('later')?.readyNet).toBe(5000);
 expect(r.get('later')?.availableNet).toBe(0);
});
