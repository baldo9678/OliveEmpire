import { D, type Decimal } from '@olive/simulation';
import { npcSupplyTotal, type AlphaNpcProduct } from '@olive/simulation/v3522';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import type { WorldV3522 } from './context';

/**
 * M12-B07-B — N3 approvata (alternativa B, capacità attiva). Offerta NPC sperimentale senza riserve persistenti:
 *  - limite individuale `L_i = k × Σ portate compatibili ATTIVE × clock.industrial_campaign_h` (ricalcolato a ogni operazione);
 *  - acquistato cumulato `P_i` = somma degli acquisti confermati dell'annata (alpha_npc_trades): non si azzera con vendite,
 *    sostituzioni o upgrade degli impianti né con il cambio di fascia qualitativa;
 *  - tetto distrettuale unico `C_d` in kg di olive equivalenti; `U_d` = consumo dei soli acquisti effettivi;
 *  - quantità ammessa `q ≤ min(L_i − P_i, (C_d − U_d)/kgEq)`; curva individuale `npcSupplyTotal(Pbase, L_i, L_i − P_i, q)`;
 *  - preventivo senza effetti; commit atomico (lock della riga del tetto: pagamento, consumo, contatore e lotto nella stessa
 *    transazione); acquisto fallito → rollback, nessun residuo.
 * Migrazione delle riserve B01…B06: alla prima lettura dell'annata il consumo `allocated_kg` (che comprendeva riserve non
 * usate) è ricalcolato dagli acquisti effettivi (`consumption_basis = 'purchases'`): nessuna disponibilità duplicata, nessun
 * acquisto cancellato.
 */
export interface SupplyKey { companyId: string; districtId: string; product: AlphaNpcProduct; season: number }
export interface SupplyState { capKg: number; usedKg: number; limit: number; purchased: number; individualLeft: number; districtLeft: number; maxQty: number; kgEq: number }

/** kg di olive equivalenti per unità acquistata di ciascun acquisto registrato (per il ricalcolo del consumo). */
export type KgEqOf = (t: { product: string; cultivar: string | null; detail: Record<string, unknown> | null }) => number;

async function ensureCap(tx: Tx, w: WorldV3522, districtId: string, season: number, capKg: () => Promise<Decimal>, kgEqOf: KgEqOf, lock: boolean) {
  await tx.query(`INSERT INTO alpha_npc_district_caps(world_id, district_id, season_no, cap_kg) VALUES ($1,$2,$3,0) ON CONFLICT DO NOTHING`, [w.id, districtId, season]);
  const row = await one<{ cap: string; used: string; basis: string | null }>(tx, `SELECT cap_kg::text AS cap, allocated_kg::text AS used, consumption_basis AS basis FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2 AND season_no = $3 ${lock ? 'FOR UPDATE' : ''}`, [w.id, districtId, season]);
  let cap = Number(row.cap); let used = Number(row.used);
  if (cap === 0) { cap = (await capKg()).toNumber(); await tx.query(`UPDATE alpha_npc_district_caps SET cap_kg = $4 WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [w.id, districtId, season, cap.toFixed(3)]); }
  if (row.basis !== 'purchases') { // migrazione: dal vecchio «riservato» al consumo effettivo
    const tr = await many<{ product: string; cultivar: string | null; quantity: string; detail: Record<string, unknown> | null }>(tx,
      `SELECT product, cultivar, quantity::text, detail FROM alpha_npc_trades WHERE world_id = $1 AND district_id = $2 AND season_no = $3 AND side = 'buy'`, [w.id, districtId, season]);
    used = tr.reduce((a, t) => a + Number(t.quantity) * kgEqOf(t), 0);
    await tx.query(`UPDATE alpha_npc_district_caps SET allocated_kg = $4, consumption_basis = 'purchases' WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [w.id, districtId, season, used.toFixed(3)]);
  }
  return { cap, used };
}

export async function supplyState(tx: Tx, w: WorldV3522, k: SupplyKey, o: { k: number; capacityUnits: number; kgEq: number; capKg: () => Promise<Decimal>; kgEqOf: KgEqOf; lock: boolean; bandShare?: { band: string; share: number } }): Promise<SupplyState> {
  const c = await ensureCap(tx, w, k.districtId, k.season, o.capKg, o.kgEqOf, o.lock);
  const p = await one<{ q: string }>(tx, `SELECT coalesce(sum(quantity),0)::text AS q FROM alpha_npc_trades WHERE company_id = $1 AND district_id = $2 AND product = $3 AND season_no = $4 AND side = 'buy'`, [k.companyId, k.districtId, k.product, k.season]);
  const limit = Math.max(0, o.k * o.capacityUnits); const purchased = Number(p.q);
  const individualLeft = Math.max(0, limit - purchased);
  let districtLeft = Math.max(0, c.cap - c.used) / o.kgEq;
  if (o.bandShare) { // N6: la fascia ha una quota del tetto unico, mai un tetto aggiuntivo
    const b = await one<{ q: string }>(tx, `SELECT coalesce(sum(quantity),0)::text AS q FROM alpha_npc_trades WHERE world_id = $1 AND district_id = $2 AND season_no = $3 AND side = 'buy' AND product = $4 AND detail->>'band' = $5`, [w.id, k.districtId, k.season, k.product, o.bandShare.band]);
    districtLeft = Math.min(districtLeft, Math.max(0, o.bandShare.share * c.cap / o.kgEq - Number(b.q)));
  }
  return { capKg: c.cap, usedKg: c.used, limit, purchased, individualLeft, districtLeft, maxQty: Math.min(individualLeft, districtLeft), kgEq: o.kgEq };
}

/** Prezzo della quantità sulla curva individuale cumulata (≥ Pbase). */
export function supplyPrice(reg: WorldV3522['reg'], product: AlphaNpcProduct, pBase: Decimal, s: SupplyState, qty: number): Decimal {
  return npcSupplyTotal(reg, product, pBase, s.limit, s.individualLeft, qty);
}

/** Consumo atomico all'acquisto (dentro la transazione che ha bloccato la riga del tetto) e riga di stato informativa. */
export async function consumeSupply(tx: Tx, w: WorldV3522, k: SupplyKey, s: SupplyState, qty: number, cultivar: string, at: Date) {
  await tx.query(`UPDATE alpha_npc_district_caps SET allocated_kg = allocated_kg + $4 WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [w.id, k.districtId, k.season, (qty * s.kgEq).toFixed(3)]);
  await tx.query(`INSERT INTO alpha_npc_offer_pools(world_id, company_id, district_id, product, season_no, cultivar, capacity_kg, o0_kg, remaining_kg, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9)
    ON CONFLICT (company_id, district_id, product, season_no) DO UPDATE SET capacity_kg = EXCLUDED.capacity_kg, o0_kg = EXCLUDED.o0_kg, remaining_kg = EXCLUDED.remaining_kg`,
    [w.id, k.companyId, k.districtId, k.product, k.season, cultivar, s.limit.toFixed(3), Math.max(0, s.individualLeft - qty).toFixed(3), at]);
}

/** Vista: stato dell'offerta senza alcun effetto. */
export async function supplyStateRO(q: Queryable, w: WorldV3522, k: SupplyKey, o: { k: number; capacityUnits: number; kgEq: number }) {
  const c = await maybeOne<{ cap: string; used: string }>(q, `SELECT cap_kg::text AS cap, allocated_kg::text AS used FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [w.id, k.districtId, k.season]);
  const p = await one<{ q: string }>(q, `SELECT coalesce(sum(quantity),0)::text AS q FROM alpha_npc_trades WHERE company_id = $1 AND district_id = $2 AND product = $3 AND season_no = $4 AND side = 'buy'`, [k.companyId, k.districtId, k.product, k.season]);
  const limit = o.k * o.capacityUnits;
  return { limit, purchased: Number(p.q), individualLeft: Math.max(0, limit - Number(p.q)), districtLeft: c ? Math.max(0, Number(c.cap) - Number(c.used)) / o.kgEq : null };
}
export const dOf = (x: number) => D(x);
