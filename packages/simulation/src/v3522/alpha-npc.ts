/**
 * M12-B01 — Mercato NPC SPERIMENTALE dell'alpha sandbox (P0-12 approvato dal proprietario solo per l'alpha privata:
 * k = 1,0, f = 0,10, m = 1,0). Regole separate dal Balance ufficiale: nessuna chiave del registro è aggiunta o
 * modificata; i soli numeri nuovi sono k, f, m (e i loro scenari alternativi documentati).
 *
 * Formule di prezzo già normative (Master §9, Balance `market`):
 *  - curva di domanda D(P)=D0·(P/Pbase)^(−ε) ed equilibrio P* = Pbase·(D0/O)^(1/ε), guardia `market.price_guard`,
 *    elasticità per segmento `market.elasticity`; moltiplicatore di qualità del fresco `market.fresh_quality_nodes`
 *    normalizzato a `market.fresh_reference_Q`;
 *  - Pbase del fresco = `market.reference_pass_through.baseline_cultivar[c].fresh_oil_eur_kg | fresh_table_eur_kg`;
 *  - Pbase dello sfuso (interpretazione, DEC-242): materia prima per litro + molitura di riferimento, all'ancora Q90
 *    (`oil.quality_ref`), cioè (fresh_oil_eur_kg + baseline_FR_eur_kg) × baseline_oil_density / oil_mass_fraction.
 * Prezzi integrati lungo la riserva (additivi: frazionare un acquisto o una vendita non cambia il totale):
 *  - NPC fornitore (giocatore compra) a P*(O) ≥ Pbase, con O la riserva residua;
 *  - NPC acquirente (giocatore vende) a Pbase·(R/D0)^(1/ε) ≤ Pbase, con R la domanda residua, mai sotto guardia·Pbase.
 */
import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, roundCent, type Decimal } from '../money';
import { interp } from './agri-ops';

export interface AlphaNpcParams { k: number; f: number; m: number; scenario: string }
/** Valori approvati per l'alpha privata (2026-12-08) e scenari alternativi documentati (A01/A02). */
export const ALPHA_NPC_SCENARIOS: Record<string, AlphaNpcParams> = {
  base: { k: 1.0, f: 0.10, m: 1.0, scenario: 'base' },
  offerta_bassa: { k: 0.5, f: 0.05, m: 1.0, scenario: 'offerta_bassa' },
  offerta_alta: { k: 1.5, f: 0.20, m: 1.0, scenario: 'offerta_alta' },
  domanda_bassa: { k: 1.0, f: 0.10, m: 0.8, scenario: 'domanda_bassa' },
  domanda_alta: { k: 1.0, f: 0.10, m: 1.2, scenario: 'domanda_alta' },
};
export type AlphaNpcProduct = 'fresh_oil' | 'fresh_table' | 'bulk_oil';
/** Segmento d'elasticità per prodotto (interpretazione, DEC-243): materia prima da olio = industria, mensa = standard, sfuso EVO monocultivar = mono. */
export const ALPHA_SEGMENT: Record<AlphaNpcProduct, string> = { fresh_oil: 'industria', fresh_table: 'standard_mensa', bulk_oil: 'mono' };

const base = (reg: BalanceRegistry, cultivar: string) => reg.param<Record<string, { fresh_table_eur_kg: number | null; fresh_oil_eur_kg: number; oil_mass_fraction: number }>>('market.reference_pass_through.baseline_cultivar')[cultivar];
/** Moltiplicatore di qualità del fresco (nodi del registro), 1 alla qualità di riferimento. */
export function freshQualityMultiplier(reg: BalanceRegistry, q: number): number {
  return interp(reg.param<Array<[number, number]>>('market.fresh_quality_nodes'), q) / interp(reg.param<Array<[number, number]>>('market.fresh_quality_nodes'), reg.param<number>('market.fresh_reference_Q'));
}
/** Pbase per unità (€/kg per il fresco, €/L per lo sfuso EVO). `null` se il registro non definisce il prezzo (es. mensa per cultivar da olio). */
export function alphaPbase(reg: BalanceRegistry, product: AlphaNpcProduct, cultivar: string, quality?: number): Decimal | null {
  const b = base(reg, cultivar); if (!b) return null;
  if (product === 'bulk_oil') {
    const rp = reg.param<{ baseline_FR_eur_kg: number; baseline_oil_density: number }>('market.reference_pass_through');
    return D(b.fresh_oil_eur_kg).plus(rp.baseline_FR_eur_kg).times(rp.baseline_oil_density).div(b.oil_mass_fraction);
  }
  const p = product === 'fresh_oil' ? b.fresh_oil_eur_kg : b.fresh_table_eur_kg;
  if (p === null || p === undefined) return null;
  return D(p).times(quality === undefined ? 1 : freshQualityMultiplier(reg, quality));
}
const eps = (reg: BalanceRegistry, p: AlphaNpcProduct) => { const e = reg.param<Record<string, number>>('market.elasticity')[ALPHA_SEGMENT[p]]; if (!e) throw new Error(`Elasticità mancante per ${ALPHA_SEGMENT[p]}`); return e; };
/** ∫ x^(−a) dx tra lo e hi (x > 0). */
const powInt = (a: number, lo: number, hi: number) => (Math.abs(a - 1) < 1e-12 ? Math.log(hi / lo) : (Math.pow(hi, 1 - a) - Math.pow(lo, 1 - a)) / (1 - a));
/**
 * Totale pagato dal giocatore per comprare `qty` dalla riserva NPC residua `remaining` (iniziale `o0`):
 * Pbase × ∫ clamp((o0/O)^(1/ε), 1, guardia_sup) dO su [remaining − qty, remaining]. Sempre ≥ Pbase × qty.
 */
export function npcSupplyTotal(reg: BalanceRegistry, product: AlphaNpcProduct, pBase: Decimal, o0: number, remaining: number, qty: number): Decimal {
  if (!(qty > 0) || qty > remaining + 1e-9 || !(o0 > 0)) throw new Error('Quantità oltre la riserva');
  const a = 1 / eps(reg, product); const hi = reg.param<[number, number]>('market.price_guard')[1];
  const xCap = o0 * Math.pow(hi, -1 / a); // sotto xCap il rapporto è alla guardia superiore
  const from = Math.max(0, remaining - qty); const to = remaining;
  const capPart = Math.max(0, Math.min(to, xCap) - from) * hi;
  const lo = Math.max(from, xCap); const curvePart = to > lo ? Math.pow(o0, a) * powInt(a, lo, to) : 0;
  return roundCent(pBase.times(capPart + curvePart));
}
/**
 * Totale incassato dal giocatore vendendo `qty` alla domanda NPC residua `remaining` (iniziale `d0`):
 * Pbase × ∫ clamp((R/d0)^(1/ε), guardia_inf, 1) dR su [remaining − qty, remaining]. Sempre ≤ Pbase × qty.
 */
export function npcDemandTotal(reg: BalanceRegistry, product: AlphaNpcProduct, pBase: Decimal, d0: number, remaining: number, qty: number): Decimal {
  if (!(qty > 0) || qty > remaining + 1e-9 || !(d0 > 0)) throw new Error('Quantità oltre la domanda');
  const a = 1 / eps(reg, product); const lo = reg.param<[number, number]>('market.price_guard')[0];
  const xFloor = d0 * Math.pow(lo, 1 / a); // sotto xFloor il rapporto è alla guardia inferiore
  const from = Math.max(0, remaining - qty); const to = Math.min(remaining, d0);
  const floorPart = Math.max(0, Math.min(to, xFloor) - from) * lo;
  const l2 = Math.max(from, xFloor); const curvePart = to > l2 ? Math.pow(d0, -a) * (Math.pow(to, 1 + a) - Math.pow(l2, 1 + a)) / (1 + a) : 0;
  return roundCent(pBase.times(floorPart + curvePart));
}
