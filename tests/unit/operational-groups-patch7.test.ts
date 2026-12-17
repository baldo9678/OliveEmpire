import { describe, it, expect } from 'vitest';
import { canonicalKey, operationalGroups, campaignConsolidationKey } from '../../packages/database/src/services/v3522/operational-groups';
const row = (id: string, key: unknown, quantity = '1.000001', available = '1.000001', value = '0.1234', quality = 90) => ({id,key,quantity,available,value,quality});
describe('Patch 7 A — gruppi operativi non distruttivi',()=>{
  it('conserva quantità e costo esatti, ID originari e intervallo qualità',()=>{
    const r=operationalGroups([row('a',['Nocellara',1]),row('b',['Nocellara',1],'2.000002','0.000000','0.4321',75)]);
    expect(r).toHaveLength(1); expect(r[0]).toMatchObject({lotIds:['a','b'],count:2,quantity:'3.000003',available:'1.000001',bookValueEur:'0.5555',minQ:75,maxQ:90});
  });
  it('distingue sede, annata, maturazione, trattamento, WIP, scadenza, chimica e riserva',()=>{
    const key=['silo1',1,'green','GR',false,'2027-01-01',{acid:0.2},false];
    const variants=['silo2',2,'black','SV',true,'2027-01-02',{acid:0.3},true].map((x,i)=>key.map((v,j)=>i===j?x:v));
    expect(operationalGroups([row('a',key),...variants.map((k,i)=>row(String(i),k))])).toHaveLength(9);
  });
  it('non dipende dall’ordine delle proprietà JSON',()=>expect(canonicalKey({a:1,b:2})).toBe(canonicalKey({b:2,a:1})));
  it('rifiuta duplicati e disponibilità superiore alla giacenza',()=>{
    expect(()=>operationalGroups([row('a',1),row('a',2)])).toThrow(/Duplicate/);
    expect(()=>operationalGroups([row('b',1,'1','2')])).toThrow(/Availability/);
  });
  it('non tronca un gruppo di 150 lotti',()=>{
    const r=operationalGroups(Array.from({length:150},(_,i)=>row(String(i),['CR',1],'1','0','0')));
    expect(r[0]).toMatchObject({count:150,quantity:'150.000000',available:'0.000000',bookValueEur:'0.0000'});
  });
});

const own = {lotId:'a',locationId:'tank1',cultivar:'Nocellara',harvestSeason:1,category:'table_large',originRegionId:null,method:'GR',qSnapshot:90,extCost:'0.0000',extUnitCost:'0.0000000000',attributes:{tech:'T',maturity:{table:'turning',oil:'optimal'},calibre:'large',districtId:'D',plotId:'P',passId:'H',method:'manual'}};
describe('Patch 7 A — chiave di consolidamento fisico conservativa',()=>{
  it('unisce solo output equivalenti e conserva la distinzione dei genitori',()=>{
    expect(campaignConsolidationKey(own)).toBe(campaignConsolidationKey({...own,lotId:'b',attributes:{...own.attributes,plotId:'P2',passId:'H2'}}));
    for (const change of [{qSnapshot:90.00000001},{locationId:'tank2'},{harvestSeason:2},{cultivar:'Cerignola'},{category:'table_medium'},{method:'SV'},{originRegionId:'R2'},{attributes:{...own.attributes,tech:'I'}},{attributes:{...own.attributes,maturity:{table:'green'}}},{attributes:{...own.attributes,districtId:'D2'}}]) {
      expect(campaignConsolidationKey({...own,...change,lotId:'b'})).not.toBe(campaignConsolidationKey(own));
    }
  });
  it('ignora solo metadati tecnici distinti di conferimento e CR, non la qualità o attributi materiali',()=>{
    const a={...own,attributes:{...own.attributes,lineage:'fresh-1',jobId:'cr-1',sortedAt:'2026-01-01T00:00:00Z',status:'in_silo',destination:'own_facility'}};
    const b={...a,lotId:'b',attributes:{...a.attributes,lineage:'fresh-2',jobId:'cr-2',sortedAt:'2026-01-01T01:00:00Z'}};
    expect(campaignConsolidationKey(a)).toBe(campaignConsolidationKey(b));
    expect(campaignConsolidationKey(a)).not.toBe(campaignConsolidationKey({...b,qSnapshot:89.9999}));
    expect(campaignConsolidationKey(a)).not.toBe(campaignConsolidationKey({...b,attributes:{...b.attributes,health:0.9}}));
  });
  it('esclude WIP, costo esterno, fixture e origine incompleta',()=>{
    for(const change of [{method:'CA'},{extCost:'0.0001'},{extUnitCost:'0.0000000001'},{attributes:{...own.attributes,fixture:'test'}},{attributes:{...own.attributes,passId:null}},{attributes:{...own.attributes,origin:'npc_purchase'}}]) {
      expect(campaignConsolidationKey({...own,...change,lotId:'a'})).not.toBe(campaignConsolidationKey({...own,...change,lotId:'b'}));
    }
  });
});

it('Patch 7 F: attributi ulteriori diversi impediscono accorpamenti impliciti',()=>{
  for(const extra of [{bio:true},{blocked:true},{wip:true},{analysis:{acidity:0.2}},{origin:'external'},{expiry:'2027-01-01'}]) {
    expect(campaignConsolidationKey({...own,lotId:'b',attributes:{...own.attributes,...extra}})).not.toBe(campaignConsolidationKey(own));
  }
});
