import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, type Decimal, type DecimalLike } from '../money';

/**
 * M07-S01 — fondamenta del dominio commerciale (Master §10, §9 «Prezzo e clientela»; Balance `commercial`, `oil.blend`,
 * `packaging.allowed_channels_by_reference`, `packaging.commission`). Funzioni pure: nessuna domanda inventata, nessun
 * cliente individuale qui: la distribuzione delle taglie (P0-15, 3.5.22.9) è in commercial-s02.ts.
 */

export type ClientType = 'Privato' | 'Gastronomia' | 'Ristorante' | 'Bar' | 'Hotel' | 'Grossista' | 'Distributore' | 'GDO' | 'Private label';
export interface ClientNeed { type: string; oil_L: [number, number, number] | null; table_kg: [number, number, number] | null }

/**
 * Bacino per distretto e tipo di cliente (`commercial.pool_per_district`) con i fabbisogni annui piccolo/medio/grande
 * (`commercial.client_needs`). Limiti teorici tutti piccoli → tutti grandi; il totale puntuale
 * deriva dalla distribuzione delle taglie (`districtPoolTotals`, P0-15). Mai un valore puntuale né un bacino moltiplicato per SKU, cultivar o sede.
 */
export function districtDemandBounds(reg: BalanceRegistry) {
  const pool = reg.param<Record<string, number>>('commercial.pool_per_district');
  const needs = reg.param<ClientNeed[]>('commercial.client_needs');
  return needs.map((n) => {
    const count = pool[n.type] ?? 0;
    const b = (r: [number, number, number] | null) => (r ? { small: r[0], medium: r[1], large: r[2], minTotal: count * r[0], maxTotal: count * r[2] } : null);
    return { type: n.type, prospects: count, oilL: b(n.oil_L), tableKg: b(n.table_kg) };
  });
}

// ------------------------------------------------------------------------------------------------ segmenti (olio)
export interface OilSegment { name: string; q_min: number; rep_min: number; brand_min: number; taste: [number, number, number]; wtp_eur_L: number; audience_fraction: number }
export function oilSegments(reg: BalanceRegistry): OilSegment[] {
  const s = reg.param<Record<string, Omit<OilSegment, 'name'>>>('oil.blend.segments');
  return Object.entries(s).map(([name, v]) => ({ name, ...v }));
}
/** Idoneità al segmento: Q, reputazione e brand minimi; Premium e Luxury richiedono EVO (Master §9). */
export function segmentEligibility(seg: OilSegment, a: { q: number; cls: string | null; rep: number; brand: number }): string[] {
  const out: string[] = [];
  if (a.q < seg.q_min) out.push(`Q ${a.q.toFixed(1).replace('.', ',')} < ${seg.q_min}`);
  if (a.rep < seg.rep_min) out.push(`reputazione ${a.rep} < ${seg.rep_min}`);
  if (a.brand < seg.brand_min) out.push(`brand ${a.brand} < ${seg.brand_min}`);
  if ((seg.name === 'Premium' || seg.name === 'Luxury') && a.cls !== 'EVO') out.push('richiede EVO');
  return out;
}
/** Canale del registro WTP (`oil.blend.wtp_channel_scale`) per un canale di vendita della referenza. */
export function wtpChannel(channel: string): string | null {
  const m: Record<string, string> = { diretta: 'diretta', ecommerce: 'ecommerce', HoReCa: 'HoReCa', GDO: 'GDO', distributore: 'distributore', private_label: 'distributore' };
  return m[channel] ?? null;
}
/**
 * `WTPmedian = WTPbase × channel_scale × (brand_rep_floor + brand_per_point·brand + rep_per_point·rep) × clamp(q_floor + q_per_point·(Q − q_ref), q_bounds)`
 * e `Pr(WTP ≥ prezzo) = 1/(1 + (prezzo/WTPmedian)^exponent)` (Master §9). €/L.
 */
export function wtpMedianEurL(reg: BalanceRegistry, seg: OilSegment, channel: string, a: { q: number; rep: number; brand: number }): Decimal {
  const p = (k: string) => reg.param<number>(`oil.blend.${k}`);
  const scale = reg.param<Record<string, number>>('oil.blend.wtp_channel_scale')[channel];
  if (scale === undefined) throw new Error(`Canale WTP non previsto: ${channel}`);
  const [lo, hi] = reg.param<[number, number]>('oil.blend.wtp_q_bounds');
  const qf = Math.min(hi, Math.max(lo, p('wtp_q_floor') + p('wtp_q_per_point') * (a.q - p('wtp_q_ref'))));
  const br = p('wtp_brand_rep_floor') + p('wtp_brand_per_point') * a.brand + p('wtp_rep_per_point') * a.rep;
  return D(seg.wtp_eur_L).times(scale).times(br).times(qf);
}
export function purchaseProbability(reg: BalanceRegistry, priceEurL: DecimalLike, wtpMedian: DecimalLike): number {
  const e = reg.param<number>('oil.blend.wtp_probability_exponent');
  const r = D(priceEurL).div(D(wtpMedian)).toNumber();
  return 1 / (1 + Math.pow(r, e));
}

// ------------------------------------------------------------------------------------------------ campagne (preventivo)
export interface CampaignPreview { kind: 'social' | 'search'; budgetEur: number; poolProspects: number; reachFraction: number; clicks: number; spendEur: number; avgCpcEur: number; marginalCpcEur: number; conversionRate: number; expectedConversions: number; saturated: boolean }
/**
 * Spesa cumulata integrando il CPC marginale sulla quota x del bacino raggiunta (Master §10):
 * `CPC(x) = cpc0·geo·(1 + sat·x^exp)/(1 + aw·A)` ⇒ `spesa(x) = N·cpc0·geo/(1+aw·A)·(x + sat·x^(exp+1)/(exp+1))`.
 * Conversione base del canale × (floor + rep/100), probabilità limitata a [0,1]. Search = sottoinsieme deterministico
 * del pubblico Social (`search_audience_share`). Nessun pubblico infinito: x ≤ 1.
 */
export function campaignPreview(reg: BalanceRegistry, i: { kind: 'social' | 'search'; budgetEur: number; poolProspects: number; geoFactor: number; awareness: number; rep: number; reachFrom?: number }): CampaignPreview {
  const c = (k: string) => reg.param<number>(`commercial.${k}`);
  const N = i.kind === 'search' ? Math.floor(i.poolProspects * c('search_audience_share')) : i.poolProspects;
  const cpc0 = i.kind === 'search' ? c('cpc_search') : c('cpc_social');
  const sat = c('cpc_saturation_factor'); const ex = c('cpc_saturation_exponent');
  const k = cpc0 * i.geoFactor / (1 + c('cpc_awareness_factor') * i.awareness);
  // M12-B05-B (DEC-258): la quota già raggiunta dall'azienda (`reachFrom`) non si azzera ripetendo la campagna
  const x0 = Math.min(1, Math.max(0, i.reachFrom ?? 0));
  const spend = (x: number) => N * k * (x + sat * Math.pow(x, ex + 1) / (ex + 1)) - (x0 > 0 ? N * k * (x0 + sat * Math.pow(x0, ex + 1) / (ex + 1)) : 0);
  let x = x0; let saturated = x0 >= 1;
  if (N > 0 && i.budgetEur > 0 && x0 < 1) {
    if (spend(1) <= i.budgetEur) { x = 1; saturated = true; } else {
      let a = x0, b = 1; for (let it = 0; it < 80; it++) { const m = (a + b) / 2; if (spend(m) <= i.budgetEur) a = m; else b = m; } x = a;
    }
  }
  const clicks = Math.floor(N * x) - Math.floor(N * x0);
  const conv = Math.min(1, Math.max(0, (i.kind === 'search' ? c('conversion_search') : c('conversion_social')) * (c('conversion_rep_floor') + i.rep / 100)));
  const sp = spend(x);
  return { kind: i.kind, budgetEur: i.budgetEur, poolProspects: N, reachFraction: x, clicks, spendEur: Math.round(sp * 100) / 100, avgCpcEur: clicks ? Math.round((sp / clicks) * 10000) / 10000 : 0,
    marginalCpcEur: Math.round(k * (1 + sat * Math.pow(x, ex)) * 10000) / 10000, conversionRate: conv, expectedConversions: clicks * conv, saturated };
}
