import { canonicalKey } from './operational-groups';

type PoolLot = { id: string; location_id: string; product_code: string; category_code: string; unit: string; cultivar_code: string|null; harvest_season: number|null; origin_region_id: string|null; attributes: Record<string,unknown> };

/** Same physical silo and material identity. Technical genealogy and snapshot times do not define a different product. */
export function drumPoolKey(l: PoolLot): string {
  const { qSnapshot, treatedAt, campaignId, wasteKg, consolidated, componentCount, campaignComponents, secondaryJobId, mixedSecondary, mixedDrum, sourceTreatmentDates, ...material } = l.attributes;
  // Purchase/transport references remain on each lot for traceability, but do not distinguish its physical material.
  if(l.product_code==='TABLE_OLIVES'){
    for(const k of ['p2pContractId','purchasedFrom','freightEur','deliveredAt','transferJobId','containerTransferId','fromContainerId'])delete material[k];
    if(material.status==='delivered')delete material.status;
    if(['npc_purchase','npc_transformed'].includes(String(material.origin))){
      delete material.drums;
      if(material.container==='fusti PK04 NPC travasati al ritiro')delete material.container;
    }
    // Both missing and explicit false represent ordinary, usable table olives.
    for(const k of ['wip','blocked','blend'])if(material[k]===false)delete material[k];
  }
  return canonicalKey([l.location_id,l.product_code,l.category_code,l.unit,l.cultivar_code,l.harvest_season,l.origin_region_id, l.attributes.blend?l.id:null,material]);
}

/** Same material, across physical silos of one site. Used by aggregate operations in the same site. */
export function drumSitePoolKey(l:PoolLot & {site_id:string|null}):string {
  // A transfer operation is lineage, not a different kind of olives.
  const {transferJobId,oilL, ...material}=l.attributes;
  return canonicalKey([l.site_id,drumPoolKey({...l,location_id:'',attributes:material})]);
}

export type DrumPick = { lotId: string; quantity: string };
function micro(v: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(v);
  if (!m) throw new Error('Invalid stock quantity: '+v);
  return BigInt(m[1]!)*1000000n + BigInt((m[2]??'').padEnd(6,'0'));
}
function fixed(v: bigint): string {return (v/1000000n).toString()+'.'+(v%1000000n).toString().padStart(6,'0');}

/** Ordered, free quantities only. Do not return an incomplete container or mutate input. */
export function planWholeDrums(rows: Array<{id:string;free:string}>, capacity: string, limit: number): DrumPick[][] {
  const size=micro(capacity);
  if(size<=0n || !Number.isInteger(limit) || limit<0 || limit>200) throw new Error('Invalid drum plan');
  const stock=rows.map(r=>({id:r.id,free:micro(r.free)}));
  const result: DrumPick[][]=[];
  let index=0;
  for(let n=0;n<limit;n++){
    let left=size; const picks:DrumPick[]=[];
    while(left>0n && index<stock.length){
      const r=stock[index]!;
      const take=r.free<left?r.free:left;
      if(take>0n){picks.push({lotId:r.id,quantity:fixed(take)});r.free-=take;left-=take;}
      if(r.free===0n)index++;
    }
    if(left>0n)break;
    result.push(picks);
  }
  return result;
}
