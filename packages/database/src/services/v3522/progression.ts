/**
 * M09-S02 — Progressione (Master §14; decisioni 1–2 approvate 3.5.22.11): XP soltanto dal valore aggiunto realizzato
 * con consegne confermate dall'attivazione (nessun XP retroattivo sulle annate chiuse); nessun XP dalle vendite P2P
 * finché `progression.p2p_anti_wash` è pending (P0-25).
 *
 * VA = ricavo netto della merce (al netto delle commissioni di canale) − costo esterno storico dei beni incorporati
 * (`inventory_lots.ext_cost_eur`: materia acquistata, semilavorati, packaging; olive proprie zero). XP = VA ×
 * `progression.xp_per_eur_VA`, frazioni conservate; VA negativo riduce la maturazione futura senza retrocedere il
 * livello. Livello = massimo L con XP ≥ `xp_level_coefficient·(L−1)^xp_level_exponent` (≤ `max_level`), mai in discesa.
 * Premi di livello alle soglie `level_reward_levels`, una sola volta, su 4900 (premi, causale separata), senza XP.
 * Fonti: consegna B2B confermata (M10-S01, DEC-177 corretta: non la partenza), vendita diretta al tick, consegna consortile
 * confermata (quota del socio); i movimenti interni non generano XP.
 */
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { loadWorldV3522, type WorldV3522 } from './context';
import { m09s02Active } from './management';

const money = (d: Decimal | string) => toMoneyString(D(d));
/** Soglia di XP del livello L. */
export function xpThreshold(w: WorldV3522, level: number): number {
  return w.reg.param<number>('progression.xp_level_coefficient') * Math.pow(level - 1, w.reg.param<number>('progression.xp_level_exponent'));
}
export function levelForXp(w: WorldV3522, xp: number): number {
  const max = w.reg.param<number>('progression.max_level'); let L = 1;
  while (L < max && xp >= xpThreshold(w, L + 1)) L++;
  return L;
}
/** Costo esterno della quantità `qty` di un lotto (quota unitaria × quantità), letto prima del consumo. */
export async function extCostOf(q: Queryable, lotId: string, qty: Decimal | string): Promise<Decimal> {
  const r = await one<{ u: string }>(q, 'SELECT ext_unit_eur::text AS u FROM inventory_lots WHERE id = $1', [lotId]);
  return D(r.u).times(qty);
}
/** Assegna l'XP di una consegna confermata. Idempotente per evento; P2P esclusa per costruzione (nessuna chiamata). */
export async function awardXp(tx: Tx, i: { worldId: string; companyId: string; eventId: string; source: 'b2b' | 'retail' | 'consortium'; revenueNetEur: Decimal; extCostEur: Decimal; at: Date }) {
  const w = await loadWorldV3522(tx, i.worldId);
  if (!m09s02Active(w)) return null;
  if (await maybeOne(tx, 'SELECT 1 FROM prog_xp_events WHERE event_id = $1', [i.eventId])) return null;
  await tx.query('INSERT INTO prog_company(company_id, activated_at) VALUES ($1,$2) ON CONFLICT DO NOTHING', [i.companyId, i.at]);
  const pc = await one<{ xp: string }>(tx, 'SELECT xp::text FROM prog_company WHERE company_id = $1 FOR UPDATE', [i.companyId]);
  const va = i.revenueNetEur.minus(i.extCostEur).toDecimalPlaces(2);
  const xp = va.times(w.reg.param<number>('progression.xp_per_eur_VA'));
  const total = D(pc.xp).plus(xp);
  const co = await one<{ player_level: number }>(tx, 'SELECT player_level FROM companies WHERE id = $1 FOR UPDATE', [i.companyId]);
  const level = Math.max(co.player_level, levelForXp(w, Math.max(0, total.toNumber())));
  await tx.query('UPDATE prog_company SET xp = $2, va_eur = va_eur + $3 WHERE company_id = $1', [i.companyId, total.toFixed(6), va.toFixed(2)]);
  await tx.query(`INSERT INTO prog_xp_events(event_id, company_id, source, revenue_net_eur, ext_cost_eur, va_eur, xp, level_after, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [i.eventId, i.companyId, i.source, i.revenueNetEur.toFixed(2), i.extCostEur.toFixed(4), va.toFixed(2), xp.toFixed(6), level, i.at]);
  if (level > co.player_level) {
    await tx.query('UPDATE companies SET player_level = $2 WHERE id = $1', [i.companyId, level]);
    const levels = w.reg.param<number[]>('progression.level_reward_levels'); const eur = w.reg.param<number[]>('progression.level_reward_eur');
    for (const [k, L] of levels.entries()) {
      if (L > level || L <= co.player_level) continue;
      const ins = await maybeOne(tx, 'INSERT INTO prog_level_rewards(company_id, level, amount_eur, paid_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING level', [i.companyId, L, money(D(eur[k]!)), i.at]);
      if (ins) await postEntry(tx, { companyId: i.companyId, eventId: `prog-reward:${i.companyId}:${L}`, postingKey: 'reward', effectiveAt: i.at, description: `Premio di livello ${L} (nessun XP)`,
        lines: [{ accountCode: '1000', debit: money(D(eur[k]!)) }, { accountCode: '4900', credit: money(D(eur[k]!)) }] });
    }
  }
  return { va: money(va), xp: xp.toFixed(6), level };
}
/** OE-037: livello, XP, prossima soglia, premi, ultime consegne con VA; achievement non attivi in questa tranche. */
export async function progressionView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const pc = await maybeOne<{ xp: string; va_eur: string; activated_at: Date }>(q, 'SELECT xp::text, va_eur::text, activated_at FROM prog_company WHERE company_id = $1', [companyId]);
  const level = (await one<{ player_level: number }>(q, 'SELECT player_level FROM companies WHERE id = $1', [companyId])).player_level;
  const max = w.reg.param<number>('progression.max_level'); const xp = Number(pc?.xp ?? 0);
  const paid = await many<{ level: number; amount_eur: string; paid_at: Date }>(q, 'SELECT level, amount_eur::text, paid_at FROM prog_level_rewards WHERE company_id = $1 ORDER BY level', [companyId]);
  const events = await many<{ event_id: string; source: string; revenue_net_eur: string; ext_cost_eur: string; va_eur: string; xp: string; level_after: number; at: Date }>(q,
    'SELECT event_id, source, revenue_net_eur::text, ext_cost_eur::text, va_eur::text, xp::text, level_after, at FROM prog_xp_events WHERE company_id = $1 ORDER BY at DESC, event_id LIMIT 20', [companyId]);
  const rl = w.reg.param<number[]>('progression.level_reward_levels'); const re = w.reg.param<number[]>('progression.level_reward_eur');
  const unlocks = w.reg.param<Array<{ player_level: number; production_level: number; warehouse_level: number; office_level: number }>>('progression.unlocks');
  return { asOf: now.toISOString(), active: m09s02Active(w), level, maxLevel: max, xp: xp.toFixed(2), vaEur: money(D(pc?.va_eur ?? 0)),
    currentThreshold: xpThreshold(w, level), nextThreshold: level < max ? xpThreshold(w, level + 1) : null, xpPerEurVa: w.reg.param<number>('progression.xp_per_eur_VA'),
    activatedAt: pc?.activated_at.toISOString() ?? null,
    rewards: rl.map((L, k) => ({ level: L, amountEur: money(D(re[k]!)), paidAt: paid.find((p) => p.level === L)?.paid_at.toISOString() ?? null })),
    unlocks: unlocks.map((u) => ({ ...u, reached: level >= u.player_level })),
    events: events.map((e) => ({ eventId: e.event_id, source: e.source, revenueNetEur: e.revenue_net_eur, extCostEur: money(D(e.ext_cost_eur).toDecimalPlaces(2)), vaEur: e.va_eur, xp: Number(e.xp).toFixed(2), levelAfter: e.level_after, at: e.at.toISOString() })),
    p2p: { xp: false, reason: 'Nessun XP dalle vendite P2P finché la soglia anti-wash (P0-25) non è approvata' },
    achievements: { active: false, reason: 'Achievement non attivi in questa tranche: contatori per ramo e VA di fase da predisporre (nessun premio senza regole complete)' },
    rules: 'XP = VA realizzato × coefficiente del registro, solo a consegna confermata (consegna B2B confermata, vendita diretta, consegna consortile confermata); VA = ricavo netto − costo esterno dei beni incorporati; nessun XP retroattivo, dal P2P, dai movimenti interni o dai premi; il livello non scende.' };
}
