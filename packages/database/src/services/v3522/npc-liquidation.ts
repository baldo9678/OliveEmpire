import { D, type Decimal } from '@olive/simulation';
import { customerNeeds, sizeCounts } from '@olive/simulation/v3522';
import { many, one, type Queryable, type Tx } from '../../db';
import { consumeDemand, ensureDistrictPool } from './customers';
import { blockedError } from './industry';
import type { WorldV3522 } from './context';
import { NPC_SEMI_DISTRICT_SHARE, NPC_SEMI_LIMIT_KG, npcSemiInterval, npcSemiMarginalFactor, npcSemiRemaining } from './npc-liquidation-curve';

const TYPES = ['Grossista', 'Distributore'] as const;
const SOURCE = 'npc_liquidation_semi';
const BASIS = 'industrial_liquidation_5pct';
// All persisted demand quantities are in kg with three decimal places.
const down = (x: number) => D(x).toDecimalPlaces(3, 1).toNumber();
export const npcSemiQuotaKg = (x:number) => D(x).toDecimalPlaces(3,0 /* ROUND_UP */).toNumber();
const min = (...x: number[]) => Math.max(0, Math.min(...x));
type Buyer = { id: string; annual: string; remaining: string; used: string };
type Allowance = { id: string; cap: number; left: number };
const buyerCap = (annual: string | number) => D(annual).times(NPC_SEMI_DISTRICT_SHARE).toDecimalPlaces(3, 1).toNumber();

/** Transaction lock across sites and districts (also before reading the idempotency key). */
export async function lockNpcLiquidationCompany(tx: Tx, worldId: string, companyId: string) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`olive:npc-liquidation:company:${worldId}:${companyId}`]);
}
export async function npcSemiCompanyView(q: Queryable, worldId: string, companyId: string, season: number) {
  const r = await one<{ kg: string }>(q, `SELECT coalesce(sum(coalesce((detail->'liquidation'->>'quotaKg')::numeric,quantity)),0)::text AS kg FROM alpha_npc_trades
    WHERE world_id=$1 AND company_id=$2 AND season_no=$3 AND side='sell' AND product='table_semi'`, [worldId, companyId, season]);
  const soldKg = Number(r.kg);
  return { limitKg: NPC_SEMI_LIMIT_KG, soldKg, remainingKg: down(npcSemiRemaining(soldKg)), marginalFactor: npcSemiMarginalFactor(soldKg) };
}
async function buyerRows(q: Queryable, w: WorldV3522, district: string, season: number): Promise<Buyer[]> {
  return many<Buyer>(q, `SELECT c.id, (coalesce(c.table_kg_annata,0)*c.headcount)::text AS annual,
      coalesce(s.table_kg_remaining,coalesce(c.table_kg_annata,0)*c.headcount)::text AS remaining,
      coalesce(u.used,0)::text AS used
    FROM com_customers c LEFT JOIN com_customer_season s ON s.customer_id=c.id AND s.season_no=$3
    LEFT JOIN (SELECT customer_id,sum(quantity) AS used FROM com_demand_consumptions
      WHERE world_id=$1 AND season_no=$3 AND source_type=$5 AND product='table' GROUP BY customer_id) u ON u.customer_id=c.id
    WHERE c.world_id=$1 AND c.district_id=$2 AND c.origin='world_seed' AND c.customer_type=ANY($4::text[])
    ORDER BY c.id`, [w.id, district, season, [...TYPES], SOURCE]);
}
function fallbackCap(w: WorldV3522): number {
  const pool = w.reg.param<Record<string, number>>('commercial.pool_per_district');
  return TYPES.reduce((total, type) => {
    const counts = sizeCounts(w.reg, type, pool[type] ?? 0);
    return total + (['small','medium','large'] as const).reduce((a,s) => a + counts[s] * buyerCap(customerNeeds(w.reg, type, s).tableKg ?? 0), 0);
  }, 0);
}
function allowances(rows: Buyer[]): Allowance[] {
  return rows.map(r => { const cap = buyerCap(r.annual); return { id:r.id, cap, left:down(min(cap-Number(r.used), Number(r.remaining))) }; });
}
async function districtSold(q: Queryable, w: WorldV3522, district: string, season: number) {
  const r = await one<{ kg: string }>(q, `SELECT coalesce(sum(coalesce((detail->'liquidation'->>'quotaKg')::numeric,quantity)),0)::text AS kg FROM alpha_npc_trades
    WHERE world_id=$1 AND district_id=$2 AND season_no=$3 AND side='sell' AND product='table_semi'`, [w.id, district, season]);
  return Number(r.kg);
}
function districtState(rows: Buyer[], used: number, fallback: number) {
  const buyers = allowances(rows);
  const cap = rows.length ? buyers.reduce((s,r)=>s+r.cap,0) : fallback;
  const customerLeft = rows.length ? buyers.reduce((s,r)=>s+r.left,0) : cap;
  // Historical alpha sales count against the new district cap even if they had no customer allocation.
  return { capKg: down(cap), remainingKg: down(min(cap-used,customerLeft)), soldKg: used, buyers };
}
/** Read-only snapshot. An unseeded district uses the registry's deterministic size distribution. */
export async function npcSemiDistrictView(q: Queryable, w: WorldV3522, district: string, season: number) {
  const state = districtState(await buyerRows(q,w,district,season), await districtSold(q,w,district,season), fallbackCap(w));
  return { capKg:state.capKg, remainingKg:state.remainingKg, soldKg:state.soldKg };
}
/** Lock the district and the real customer demand rows before a preview/commit. */
export async function npcSemiSaleState(tx: Tx, w: WorldV3522, companyId: string, district: string, season: number, at: Date) {
  await lockNpcLiquidationCompany(tx,w.id,companyId);
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`olive:npc-liquidation:district:${w.id}:${district}:${season}`]);
  await ensureDistrictPool(tx,w,district,at);
  // Same annual rows and row locks used by customers.seasonRow; set based for large batches.
  await tx.query(`INSERT INTO com_customer_season(customer_id,season_no,oil_l_remaining,table_kg_remaining)
    SELECT id,$3,coalesce(oil_l_annata,0)*headcount,coalesce(table_kg_annata,0)*headcount
    FROM com_customers WHERE world_id=$1 AND district_id=$2 AND origin='world_seed' AND customer_type=ANY($4::text[])
    ORDER BY id ON CONFLICT DO NOTHING`, [w.id,district,season,[...TYPES]]);
  await tx.query(`SELECT s.customer_id FROM com_customer_season s JOIN com_customers c ON c.id=s.customer_id
    WHERE c.world_id=$1 AND c.district_id=$2 AND s.season_no=$3 AND c.origin='world_seed' AND c.customer_type=ANY($4::text[])
    ORDER BY s.customer_id FOR UPDATE OF s`, [w.id,district,season,[...TYPES]]);
  const state = districtState(await buyerRows(tx,w,district,season), await districtSold(tx,w,district,season), 0);
  const company = await npcSemiCompanyView(tx,w.id,companyId,season);
  return { company, district:state, maxKg:down(min(company.remainingKg,state.remainingKg)) };
}
export type NpcSemiSaleState = Awaited<ReturnType<typeof npcSemiSaleState>>;
export function assertNpcSemiQuantity(s: NpcSemiSaleState, quantity: number) {
  if (npcSemiQuotaKg(quantity) > s.maxKg + 1e-8) throw blockedError('NPC_LIQUIDATION_LIMIT', `NPC semilavorati: puoi vendere al massimo ${s.maxKg.toFixed(3)} kg (residuo azienda ${s.company.remainingKg.toFixed(3)} kg; residuo distretto ${s.district.remainingKg.toFixed(3)} kg). Riduci la quantità.`);
  if (npcSemiQuotaKg(quantity)<=0) throw blockedError('QUANTITY_TOO_SMALL','Quantità inferiore alla precisione del mercato NPC');
}
/** Decimal euro amounts, rounded at cumulative endpoints: splitting a trade cannot improve price at constant Pbase. */
export function npcSemiSalePrice(pBase: Decimal, soldKg: number, qtyKg: number): Decimal {
  const interval = npcSemiInterval(soldKg,qtyKg);
  return pBase.times(D(interval.after).toDecimalPlaces(9)).toDecimalPlaces(2)
    .minus(pBase.times(D(interval.before).toDecimalPlaces(9)).toDecimalPlaces(2));
}
/** Anonymous liquidation consumes the real, finite customer need, not a second independent demand pool. */
export async function consumeNpcSemiDemand(tx: Tx, w: WorldV3522, i: { companyId:string; district:string; cultivar:string; season:number; quantity:number; at:Date; tradeId:string }, state:NpcSemiSaleState) {
  let left=D(npcSemiQuotaKg(i.quantity));
  for (const b of state.district.buyers) {
    if (left.lte(0)) break;
    const take=D(b.left).lt(left)?D(b.left):left;
    if (take.lte(0)) continue;
    const consumed=await consumeDemand(tx,w,{customerId:b.id,companyId:i.companyId,product:'table',quantity:take.toFixed(3),sourceType:SOURCE,sourceId:i.tradeId,at:i.at,exact:true});
    left=left.minus(consumed);
  }
  if (left.gt(0)) throw blockedError('NPC_DEMAND_EXHAUSTED','Fabbisogno industriale residuo insufficiente');
  const remaining=D(state.district.remainingKg).minus(npcSemiQuotaKg(i.quantity));
  await tx.query(`INSERT INTO alpha_npc_demand_pools(world_id,district_id,product,season_no,cultivar,unit,d0,remaining,created_at,basis)
    VALUES ($1,$2,'table_semi',$3,$4,'kg',$5,$6,$7,$8)
    ON CONFLICT (world_id,district_id,product,season_no) DO UPDATE SET d0=EXCLUDED.d0,remaining=EXCLUDED.remaining,basis=EXCLUDED.basis`,
    [w.id,i.district,i.season,i.cultivar,state.district.capKg.toFixed(3),(remaining.gt(0)?remaining:D(0)).toFixed(3),i.at,BASIS]);
}
