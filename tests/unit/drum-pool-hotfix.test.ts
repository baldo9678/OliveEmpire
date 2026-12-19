import { describe, expect, it } from 'vitest';
import { drumPoolKey, drumSitePoolKey, planWholeDrums } from '../../packages/database/src/services/v3522/drum-pool';

describe('PK04 pooled residuals',()=>{
  it('uses 150 of 200 kg from three compatible tanks, keeps 50 kg',()=>{
    const base={id:'a',location_id:'tank1',site_id:'site1',product_code:'TABLE_OLIVES',category_code:'DO:denocciolate',unit:'kg',cultivar_code:'Nocellara',harvest_season:1,origin_region_id:'r1',attributes:{method:'DO',product:'denocciolate',calibre:'large',qSnapshot:91,treatedAt:'2026-01-01',secondaryJobId:'a'}};
    const b={...base,id:'b',location_id:'tank2',attributes:{...base.attributes,qSnapshot:88,secondaryJobId:'b'}};
    const c={...base,id:'c',location_id:'tank3'};
    expect(drumSitePoolKey(base)).toBe(drumSitePoolKey(b));expect(drumSitePoolKey(b)).toBe(drumSitePoolKey(c));
    expect(drumPoolKey(base)).not.toBe(drumPoolKey(b));
    expect(drumSitePoolKey({...c,site_id:'site2'})).not.toBe(drumSitePoolKey(base));
    expect(drumSitePoolKey({...c,harvest_season:2})).not.toBe(drumSitePoolKey(base));
    expect(drumSitePoolKey({...c,attributes:{...c.attributes,product:'schiacciate'}})).not.toBe(drumSitePoolKey(base));
    expect(planWholeDrums([{id:'a',free:'70'},{id:'b',free:'60'},{id:'c',free:'70'}],'150',200)).toEqual([[{lotId:'a',quantity:'70.000000'},{lotId:'b',quantity:'60.000000'},{lotId:'c',quantity:'20.000000'}]]);
  });
  it('ignores P2P and NPC logistics, preserves technical material and NPC resale provenance',()=>{
    const a={id:'a',location_id:'tank1',product_code:'TABLE_OLIVES',category_code:'SV',unit:'kg',cultivar_code:'Nocellara',harvest_season:1,origin_region_id:'r1',attributes:{method:'SV',product:'intere',maturity:'green',p2pContractId:'x',purchasedFrom:'A',freightEur:'15',status:'delivered',deliveredAt:'2026-01-01',wip:false}};
    const b={...a,id:'b',attributes:{...a.attributes,p2pContractId:'y',purchasedFrom:'B',freightEur:'30',deliveredAt:'2026-01-02'}};
    expect(drumPoolKey(a)).toBe(drumPoolKey(b));
    const npc={...a,attributes:{...a.attributes,origin:'npc_purchase',alphaNpc:true,drums:1,container:'fusti PK04 NPC travasati al ritiro'}};
    expect(drumPoolKey(npc)).toBe(drumPoolKey({...npc,attributes:{...npc.attributes,drums:30}}));
    expect(drumPoolKey(npc)).not.toBe(drumPoolKey(a));
    expect(drumPoolKey(npc)).not.toBe(drumPoolKey({...npc,attributes:{...npc.attributes,origin:'npc_transformed'}}));
    expect(drumPoolKey(a)).not.toBe(drumPoolKey({...a,origin_region_id:'r2'}));
  });
  it('fills one drum from 80 and 90 kg, with 20 kg remaining',()=>{
    expect(planWholeDrums([{id:'a',free:'80.000000'},{id:'b',free:'90.000000'}],'150',200)).toEqual([[{lotId:'a',quantity:'80.000000'},{lotId:'b',quantity:'70.000000'}]]);
  });
  it('uses the remainder of the previous lot in the following drum',()=>{
    expect(planWholeDrums([{id:'a',free:'180'},{id:'b',free:'120'}],'150',200)).toEqual([[{lotId:'a',quantity:'150.000000'}],[{lotId:'a',quantity:'30.000000'},{lotId:'b',quantity:'120.000000'}]]);
  });
  it('never makes partial drums and respects max count',()=>{
    expect(planWholeDrums([{id:'a',free:'149.999999'}],'150',200)).toEqual([]);
    expect(planWholeDrums([{id:'a',free:'600'}],'150',2)).toHaveLength(2);
  });
  it('works with 800 small lots and exact six-place quantities',()=>{
    const rows=Array.from({length:800},(_,i)=>({id:String(i),free:'0.188000'}));
    const r=planWholeDrums(rows,'150',200);
    expect(r).toHaveLength(1);
    expect(r[0]).toHaveLength(798);
    expect(r[0]!.at(-1)).toEqual({lotId:'797',quantity:'0.164000'});
    expect(rows[0]!.free).toBe('0.188000');
  });
  it('ignores technical time and quality snapshots but not product identity or origin',()=>{
    const a={id:'a',location_id:'tank1',product_code:'TABLE_OLIVES',category_code:'DO',unit:'kg',cultivar_code:'Nocellara',harvest_season:1,origin_region_id:'r1',attributes:{method:'DO',product:'intere',calibre:'large',qSnapshot:91,treatedAt:'2026-01-01',campaignId:'c1',wasteKg:1}};
    const b={...a,id:'b',attributes:{...a.attributes,qSnapshot:88,treatedAt:'2026-01-02',campaignId:'c2',wasteKg:2}};
    expect(drumPoolKey(a)).toBe(drumPoolKey(b));
    for(const incompatible of [{...b,location_id:'tank2'},{...b,harvest_season:2},{...b,origin_region_id:'r2'},{...b,attributes:{...b.attributes,product:'denocciolate'}},{...b,attributes:{...b.attributes,certification:'bio'}}])expect(drumPoolKey(incompatible)).not.toBe(drumPoolKey(a));
  });
});
