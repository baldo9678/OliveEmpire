import { type Decimal } from '@olive/simulation';
import { localFreshFreight, palletFreight } from '@olive/simulation/v3522';
import type { WorldV3522 } from './context';

/**
 * Preventivo di trasporto per contratti e resi (Master §9 «Fornitori e trasporti»). Logistica sempre esternalizzata, a
 * carico di chi compra. Unica tratta quotabile oggi senza matrice: fresco nello stesso distretto (`market.local_fresh_*`).
 * Ogni altra tratta richiede `logistics.distance_matrix_km` (P0-09, pending): preventivo non disponibile, nessuna distanza
 * stimata. I test di integrazione possono sostituire il risolutore con uno stub dichiarato (mai in esecuzione normale).
 */
export interface FreightRequest { kind: 'fresh' | 'pallets' | 'containers'; fromDistrict: string; toDistrict: string; kg?: Decimal; palletEq?: number; purpose: 'sale' | 'return' }
export type FreightQuote = { ok: true; eur: Decimal; minutes: number; basis: string } | { ok: false; reason: string; key: string };
type Resolver = (w: WorldV3522, r: FreightRequest) => FreightQuote;
let stub: Resolver | null = null;

/** SOLO TEST: installa uno stub di trasporto (rifiutato fuori da vitest). `null` ripristina il risolutore reale. */
export function setFreightStubForTests(fn: Resolver | null): void {
  if (!process.env.VITEST) throw new Error('Lo stub di trasporto è ammesso solo nei test');
  stub = fn;
}

export function freightQuote(w: WorldV3522, r: FreightRequest): FreightQuote {
  if (stub) return stub(w, r);
  if (r.kind === 'fresh' && r.fromDistrict === r.toDistrict && r.kg) {
    const f = localFreshFreight(w.reg, r.kg);
    return { ok: true, eur: f.eur, minutes: f.minutes, basis: `Fresco locale nello stesso distretto: ${w.reg.param<number>('market.local_fresh_eur_kg')} €/kg, ${f.minutes} minuti` };
  }
  if (w.reg.isPending('logistics.distance_matrix_km')) {
    return { ok: false, key: 'logistics.distance_matrix_km', reason: r.kind === 'fresh' ? 'Fresco tra distretti: preventivo di trasporto non disponibile senza matrice delle distanze (P0-09)' : 'Preventivo di trasporto non disponibile: matrice delle distanze non approvata (P0-09)' };
  }
  const m = w.reg.param<Record<string, Record<string, number>>>('logistics.distance_matrix_km');
  const km = m[r.fromDistrict]?.[r.toDistrict];
  if (km === undefined) return { ok: false, key: 'logistics.distance_matrix_km', reason: `Tratta ${r.fromDistrict} → ${r.toDistrict} assente dalla matrice` };
  // fresco tra distretti: equivalenza `logistics.fresh_interdistrict_kg_equiv` kg per pallet (Master §9)
  const eq = r.kind === 'fresh' && r.kg ? Math.ceil(r.kg.div(w.reg.param<number>('logistics.fresh_interdistrict_kg_equiv')).toNumber() - 1e-9) : r.palletEq ?? 0;
  if (eq <= 0) return { ok: false, key: 'logistics', reason: 'Nessuna unità logistica da spedire' };
  const f = palletFreight(w.reg, km, eq);
  return { ok: true, eur: f.eur, minutes: f.minutes, basis: `${km} km, ${eq} pallet equivalenti, sconto ${(f.discount * 100).toFixed(1)}%` };
}
