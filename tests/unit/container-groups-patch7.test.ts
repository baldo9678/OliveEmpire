import { describe, expect, it } from 'vitest';
import { containerGroupKey, groupRows, CONTAINER_BATCH_LIMIT } from '../../apps/web/src/features/pages/warehouse/container-groups';
const base = { siteId:'site', formatId:'PK04', status:'full', product:'TABLE_OLIVES', cultivar:'Nocellara', category:'GR', harvestSeason:1, unit:'kg' };
describe('Patch 7 B: gruppi di contenitori',()=>{
  it('150 fusti, un gruppo, identità individuali e limite operativo',()=>{
    const rows=Array.from({length:150},(_,i)=>({...base,id:String(i)}));
    const groups=groupRows(rows,containerGroupKey);
    expect(groups.size).toBe(1); expect([...groups.values()][0]).toEqual(rows); expect(CONTAINER_BATCH_LIMIT).toBeGreaterThanOrEqual(150);
  });
  it('separa sede, stato, annata, formato, maturazione, scadenza e riserve',()=>{
    const row={...base,id:'a'};
    for(const delta of [{siteId:'b'},{status:'dirty'},{harvestSeason:2},{formatId:'PK08'},{maturity:'verde'},{expiresAt:'2027-01-01'},{reserved:1}]) expect(containerGroupKey({...row,...delta})).not.toBe(containerGroupKey(row));
  });
  it('non raggruppa blend distinti',()=>{expect(containerGroupKey({...base,id:'a',blend:true})).not.toBe(containerGroupKey({...base,id:'b',blend:true}));});
});
