import { DomainError } from '@olive/shared';
import { assignSizes, customerNeeds, seasonPosition, sizeCounts, type SizeClass } from '@olive/simulation/v3522';
import { D, toMoneyString, uniform, type Decimal } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { type WorldV3522 } from './context';

const money = (d: Decimal) => toMoneyString(d);

/**
 * P0-15 approvato (3.5.22.9): bacino clienti del distretto.
 * - Unico per distretto e mondo, condiviso da tutte le aziende, mai moltiplicato per aziende, SKU o campagne.
 * - Clienti B2B individuali persistenti; taglia assegnata una sola volta con il seed del mondo (permutazione stabile).
 * - Privati come tre coorti per taglia (`headcount`): stesso fabbisogno complessivo, condiviso tra vendita diretta
 *   ed e-commerce.
 * - Fabbisogno annuo finito per annata: la riga d'annata parte dal fabbisogno pieno e si consuma; nessun riporto della
 *   domanda residua; ogni consumo è registrato una volta per fonte (nessuna duplicazione del fabbisogno).
 */
export async function ensureDistrictPool(tx: Tx, w: WorldV3522, districtId: string, at: Date): Promise<number> {
  const pool = w.reg.param<Record<string, number>>('commercial.pool_per_district');
  const ins = await maybeOne<{ world_id: string }>(tx, `INSERT INTO com_district_pools(world_id, district_id, customers, generated_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING world_id`,
    [w.id, districtId, Object.values(pool).reduce((a, b) => a + b, 0), at]);
  if (!ins) return (await one<{ n: number }>(tx, 'SELECT customers AS n FROM com_district_pools WHERE world_id = $1 AND district_id = $2', [w.id, districtId])).n;
  const seed = (await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [w.id])).seed;
  const types: string[] = []; const sizes: string[] = []; const ords: number[] = []; const heads: number[] = []; const oil: Array<string | null> = []; const tab: Array<string | null> = [];
  const push = (type: string, size: SizeClass, ordinal: number, head: number) => {
    const n = customerNeeds(w.reg, type, size);
    types.push(type); sizes.push(size); ords.push(ordinal); heads.push(head); oil.push(n.oilL === null ? null : String(n.oilL)); tab.push(n.tableKg === null ? null : String(n.tableKg));
  };
  for (const [type, n] of Object.entries(pool)) {
    const counts = sizeCounts(w.reg, type, n);
    if (type === 'Privato') (['small', 'medium', 'large'] as const).forEach((s, k) => { if (counts[s] > 0) push(type, s, k, counts[s]); });
    else assignSizes(seed, districtId, type, counts, uniform).forEach((s, i) => push(type, s, i, 1));
  }
  await tx.query(`INSERT INTO com_customers(world_id, district_id, customer_type, size_class, oil_l_annata, table_kg_annata, origin, ordinal, headcount, created_at)
    SELECT $1, $2, t, s, o::numeric, k::numeric, 'world_seed', ord, h, $3 FROM unnest($4::text[], $5::text[], $6::text[], $7::text[], $8::int[], $9::int[]) AS x(t, s, o, k, ord, h)`,
    [w.id, districtId, at, types, sizes, oil, tab, ords, heads]);
  return Object.values(pool).reduce((a, b) => a + b, 0);
}

/** Riga d'annata del cliente (bloccata): fabbisogno pieno all'apertura, nessun riporto dall'annata precedente. */
export async function seasonRow(tx: Tx, customerId: string, seasonNo: number) {
  await tx.query(`INSERT INTO com_customer_season(customer_id, season_no, oil_l_remaining, table_kg_remaining)
    SELECT id, $2, coalesce(oil_l_annata, 0) * headcount, coalesce(table_kg_annata, 0) * headcount FROM com_customers WHERE id = $1 ON CONFLICT DO NOTHING`, [customerId, seasonNo]);
  return one<{ oil: string; tab: string }>(tx, 'SELECT oil_l_remaining::text AS oil, table_kg_remaining::text AS tab FROM com_customer_season WHERE customer_id = $1 AND season_no = $2 FOR UPDATE', [customerId, seasonNo]);
}

/**
 * Consumo del fabbisogno di un cliente (atomico, idempotente per fonte). `exact`: tutto o niente (commesse);
 * altrimenti fino al residuo (vendita passiva). Restituisce la quantità consumata.
 */
export async function consumeDemand(tx: Tx, w: WorldV3522, i: { customerId: string; companyId: string; product: 'oil' | 'table'; quantity: string; sourceType: string; sourceId: string; at: Date; exact: boolean }): Promise<string> {
  const prev = await maybeOne<{ q: string }>(tx, 'SELECT quantity::text AS q FROM com_demand_consumptions WHERE source_type = $1 AND source_id = $2 AND customer_id = $3 AND product = $4', [i.sourceType, i.sourceId, i.customerId, i.product]);
  if (prev) return prev.q;
  const season = seasonPosition(w.clock, w.epoch, i.at).season;
  const r = await seasonRow(tx, i.customerId, season);
  const left = D(i.product === 'oil' ? r.oil : r.tab); const want = D(i.quantity);
  if (want.lte(0)) throw new DomainError('VALIDATION_ERROR', 'Quantità di domanda non positiva');
  if (i.exact && left.lt(want)) throw new DomainError('ACTION_BLOCKED', `Fabbisogno annuo del cliente esaurito: residuo ${left.toFixed(1)} ${i.product === 'oil' ? 'L' : 'kg'}`, { reason: 'CUSTOMER_NEED_EXHAUSTED', remaining: left.toFixed(3) });
  const take = want.lt(left) ? want : left;
  if (take.lte(0)) return '0.000';
  await tx.query(`UPDATE com_customer_season SET ${i.product === 'oil' ? 'oil_l_remaining' : 'table_kg_remaining'} = ${i.product === 'oil' ? 'oil_l_remaining' : 'table_kg_remaining'} - $3 WHERE customer_id = $1 AND season_no = $2`, [i.customerId, season, take.toFixed(3)]);
  await tx.query(`INSERT INTO com_demand_consumptions(world_id, customer_id, season_no, company_id, product, quantity, source_type, source_id, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [w.id, i.customerId, season, i.companyId, i.product, take.toFixed(3), i.sourceType, i.sourceId, i.at]);
  return take.toFixed(3);
}

/** Domanda dei privati del distretto residua nell'annata (coorti), in L di olio o kg di olive. */
export async function privateDemandLeft(tx: Tx, w: WorldV3522, districtId: string, product: 'oil' | 'table', at: Date): Promise<Array<{ customerId: string; left: string }>> {
  await ensureDistrictPool(tx, w, districtId, at);
  const season = seasonPosition(w.clock, w.epoch, at).season;
  const out: Array<{ customerId: string; left: string }> = [];
  for (const c of await many<{ id: string }>(tx, `SELECT id FROM com_customers WHERE world_id = $1 AND district_id = $2 AND customer_type = 'Privato' AND origin = 'world_seed' ORDER BY ordinal`, [w.id, districtId])) {
    const r = await seasonRow(tx, c.id, season);
    out.push({ customerId: c.id, left: product === 'oil' ? r.oil : r.tab });
  }
  return out;
}

/** Riepilogo del bacino del distretto (fabbisogno annuo e residuo dell'annata) derivato dai clienti generati. */
export async function districtPoolView(q: Queryable, w: WorldV3522, districtId: string, at: Date) {
  const season = seasonPosition(w.clock, w.epoch, at).season;
  const rows = await many<{ t: string; s: string; n: string; oil: string; tab: string; oil_left: string; tab_left: string }>(q,
    `SELECT c.customer_type AS t, c.size_class AS s, sum(c.headcount)::text AS n,
            sum(coalesce(c.oil_l_annata,0) * c.headcount)::text AS oil, sum(coalesce(c.table_kg_annata,0) * c.headcount)::text AS tab,
            sum(coalesce(cs.oil_l_remaining, coalesce(c.oil_l_annata,0) * c.headcount))::text AS oil_left,
            sum(coalesce(cs.table_kg_remaining, coalesce(c.table_kg_annata,0) * c.headcount))::text AS tab_left
       FROM com_customers c LEFT JOIN com_customer_season cs ON cs.customer_id = c.id AND cs.season_no = $3
      WHERE c.world_id = $1 AND c.district_id = $2 AND c.origin = 'world_seed' GROUP BY 1, 2 ORDER BY 1, 2`, [w.id, districtId, season]);
  return { season, generated: rows.length > 0, rows: rows.map((r) => ({ type: r.t, size: r.s, customers: Number(r.n), oilL: money(D(r.oil)), tableKg: money(D(r.tab)), oilLeftL: money(D(r.oil_left)), tableLeftKg: money(D(r.tab_left)) })) };
}

/** Global, finite refill only when a company has exhausted the segment; one batch/annata/district/type for all companies. */
export async function refreshAudience(tx:Tx,w:WorldV3522,companyId:string,districts:string[],types:string[],at:Date):Promise<void>{
 const season=seasonPosition(w.clock,w.epoch,at).season;const pool=w.reg.param<Record<string,number>>('commercial.pool_per_district');
 for(const district of [...districts].sort()){await ensureDistrictPool(tx,w,district,at);for(const type of [...types].sort()){
  const n=pool[type]??0;if(type==='Privato'||n<=0)continue;
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`audience:${w.id}:${district}:${type}`]);
  if(await maybeOne(tx,`SELECT 1 FROM com_customers c WHERE c.world_id=$1 AND c.district_id=$2 AND c.customer_type=$3 AND c.origin='world_seed' AND NOT EXISTS(SELECT 1 FROM com_crm_entries e WHERE e.company_id=$4 AND e.customer_id=c.id) LIMIT 1`,[w.id,district,type,companyId]))continue;
  const add=Math.max(1,Math.floor(n*0.1));
  if(!await maybeOne(tx,`INSERT INTO com_audience_refresh(world_id,district_id,customer_type,season_no,added) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING added`,[w.id,district,type,season,add]))continue;
  const seed=(await one<{seed:string}>(tx,'SELECT seed FROM worlds WHERE id=$1',[w.id])).seed;
  const counts=sizeCounts(w.reg,type,add);const sizes=assignSizes(seed,`${district}:refresh:${season}`,type,counts,uniform);
  const next=await one<{n:number}>(tx,`SELECT coalesce(max(ordinal),-1)+1 AS n FROM com_customers WHERE world_id=$1 AND district_id=$2 AND customer_type=$3 AND origin='world_seed'`,[w.id,district,type]);
  for(const [idx,size] of sizes.entries()){const needs=customerNeeds(w.reg,type,size);await tx.query(`INSERT INTO com_customers(world_id,district_id,customer_type,size_class,oil_l_annata,table_kg_annata,origin,ordinal,headcount,created_at) VALUES ($1,$2,$3,$4,$5,$6,'world_seed',$7,1,$8)`,[w.id,district,type,size,needs.oilL,needs.tableKg,next.n+idx,at]);}
  await tx.query('UPDATE com_district_pools SET customers=customers+$3 WHERE world_id=$1 AND district_id=$2',[w.id,district,sizes.length]);
 }}
}
