import { many, type Queryable } from '../../db';
import type { WorldV3522 } from './context';
import { npcLiquidationActive } from './npc-liquidation-curve';
import { tableSemiPrice, palletEquivalents, packFormat } from '@olive/simulation/v3522';
import { DRUM_KG } from './industrial-order-rules';
export const drumPallets=(w:WorldV3522,units:number)=>palletEquivalents(w.reg,{drums:units});
export const INDUSTRIAL_TYPES = ['Grossista', 'Distributore'] as const;
export const industrialB2bActive = (w: WorldV3522) => npcLiquidationActive(String(w.alpha?.scenario ?? '')) && Number(w.alpha?.b2b ?? 0) === 1;
export function drumReferences(w: WorldV3522) {
  if (!industrialB2bActive(w) || packFormat(w.reg,'PK04')?.netto!==DRUM_KG) return [];
  return w.reg.param<Array<{ cultivar:string; method:string; product:string; line:string }>>('mensa.reference_prices')
    .filter(x => x.product === 'intere sfuse' && ['GR','DO','SS','SV'].includes(x.method))
    .map(x => ({ ...x, key: `${x.cultivar}|${x.method}|${x.product}|${x.line}|PK04` }));
}
export const isDrumReference = (w: WorldV3522, key:string) => drumReferences(w).some(x => x.key === key);
/** WTP alpha: riferimento semilavorato, commissione 2%, premio commerciale netto 8%. Non è un costo industriale. */
export function drumBenchmark(w:WorldV3522,key:string):number|null {
  if (!isDrumReference(w,key)) return null;
  const [cv,method] = key.split('|');
  const p = tableSemiPrice(w.reg,cv!,method!,'intere');
  const fee = w.reg.param<Record<string,number>>('packaging.commission').distributore ?? 0.02;
  return p && fee < 0.92 ? p.pRefEurKg.times(DRUM_KG).div(1-fee-0.08).toNumber() : null;
}
export async function drumLots(q:Queryable,w:WorldV3522,companyId:string,now?:Date) {
  if (!industrialB2bActive(w)) return [];
  const refs = drumReferences(w);
  const rows = await many<{id:string; cultivar_code:string; method:string; free:string; quality:string; expires_at:Date|null; district:string}>(q,`SELECT l.id,l.cultivar_code,l.attributes->>'method' AS method,(l.quantity-l.reserved_quantity)::text AS free,l.quality_score::text AS quality,l.expires_at,s.district_id AS district
    FROM inventory_lots l JOIN pkg_containers c ON c.location_id=l.location_id AND c.company_id=l.company_id AND c.world_id=l.world_id JOIN ind_sites s ON s.id=c.site_id
    WHERE l.company_id=$1 AND l.world_id=$2 AND l.status='available' AND l.product_code='TABLE_OLIVES' AND l.unit='kg' AND l.quantity=150 AND c.format_id='PK04' AND c.status='full' AND s.status='active'
      AND l.attributes->>'formatId'='PK04' AND l.attributes->>'packaged'='direct_transfer' AND l.attributes->>'product' IN ('intere','intere sfuse')
      AND coalesce(l.attributes->>'wip','false')='false' AND coalesce(l.attributes->>'blocked','false')='false' AND ($3::timestamptz IS NULL OR l.expires_at IS NULL OR l.expires_at>$3)
      ORDER BY l.expires_at NULLS LAST,l.produced_at,l.created_at,l.id`,[companyId,w.id,now??null]);
  return rows.flatMap(x=>{const ref=refs.find(y=>y.cultivar===x.cultivar_code&&y.method===x.method);return ref?[{...x,ref:ref.key}]:[]});
}
