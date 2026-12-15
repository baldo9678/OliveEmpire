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

/**
 * k, f, m: approvati per l'alpha (2026-12-08). lambda (DEC-246 B) e lambdaSemi (DEC-244): SPERIMENTALI, non definitivi,
 * proposti in M12-B02 in attesa della calibrazione P0-12; valore neutro 1 = domanda pari al tetto NPC già approvato (f).
 */
export interface AlphaNpcParams {
  k: number; f: number; m: number; lambda?: number; lambdaSemi?: number; scenario: string;
  /** DEC-254 (M12-B05-B): base della domanda del fresco = λ × potenziale NPC (bacino unico fresco da olio + mensa); m non usato. */
  freshBasis?: 'players' | 'npc';
  /** DEC-255: sconto sul bid NPC dello sfuso (chiave autonoma `market.npc_alpha.bulk_bid_discount`). */
  bulkBidDiscount?: number;
  /** DEC-247-NF: domanda non alimentare del lampante = λ_NF × domanda di riferimento dello sfuso. */
  lambdaNF?: number;
  /** DEC-256: offerta NPC di sfuso (1 = attiva). */
  bulkOffer?: number;
  /** P0-09: diagonale intradistrettuale in prima fascia (1 = attiva). */
  intraDistrictBand?: number;
  /** DEC-258: centro vendita solo per i privati acquisiti con campagne (1 = attiva). */
  privateAcquisition?: number;
  /** DEC-261 (a) lead non convertito libera la capienza; (c) pallet misto HoReCa (1 = attive). */
  leadLostFrees?: number; mixedPallet?: number;
  /** M13: gruppo HoReCa incompleto spedito alla chiusura della finestra, tariffa minima a carico del compratore (1 = attiva). */
  partialPallet?: number;
  /** DEC-253 e DEC-260 (ordini HoReCa, partenza e arrivo nel distretto) e DEC-251 (riferimento al consumo). */
  b2b?: number; cref?: number;
  /** M12-B07-B N6: fasce qualitative dello sfuso NPC (1 = attive) e quote del tetto unico (Standard/Selezione/Premium). */
  bulkBands?: number; bandStandard?: number; bandSelezione?: number; bandPremium?: number;
  /** M12-B07-B N8: quota e-commerce del fabbisogno annuo acquisito (0,30). */
  ecommerceShare?: number;
  /** M12-B07-B N1/N1-bis/N10: soddisfazione, reputazione, retention e penali (1 = attive); scadenza di spedizione HoReCa (72 h). */
  satisfaction?: number; b2bShipDeadlineH?: number; b2bFailureAfterH?: number;
  /** M12-B07-B N9: gare e contratti GDO/PL (1 = attivi), consegne per annata (4) e intervallo (42 h). */
  gdoContracts?: number; gdoDeliveries?: number; gdoDeliveryIntervalH?: number;
  /** M12-B09 N11-A/N11-F: agenti e fiere (1 = attivi) e calendario sperimentale delle fiere (ore dall'inizio dell'annata). */
  agents?: number; fairs?: number; fairWindows?: Record<string, [number, number]>;
  /** M12-B10: punteggio prezzo con tetto sul riferimento di canale, commissione max(canale, agente), regioni amministrative, capacità commerciale estesa. */
  tenderPriceRef?: number; commissionMax?: number; regions?: number; commercialCapacity?: number;
}
/** Valori approvati per l'alpha privata (2026-12-08) e scenari alternativi documentati (A01/A02). */
export const ALPHA_NPC_SCENARIOS: Record<string, AlphaNpcParams> = {
  base: { k: 1.0, f: 0.10, m: 1.0, lambda: 1, lambdaSemi: 1, scenario: 'base' },
  offerta_bassa: { k: 0.5, f: 0.05, m: 1.0, lambda: 1, lambdaSemi: 1, scenario: 'offerta_bassa' },
  offerta_alta: { k: 1.5, f: 0.20, m: 1.0, lambda: 1, lambdaSemi: 1, scenario: 'offerta_alta' },
  domanda_bassa: { k: 1.0, f: 0.10, m: 0.8, lambda: 0.5, lambdaSemi: 0.5, scenario: 'domanda_bassa' },
  domanda_alta: { k: 1.0, f: 0.10, m: 1.2, lambda: 2, lambdaSemi: 2, scenario: 'domanda_alta' },
  /** M12-B05-B, parametri sperimentali della sandbox approvati dal proprietario (versione 1; non bilanciamento multiplayer). */
  b05_v1: { k: 1.0, f: 0.10, m: 1.0, lambda: 0.25, lambdaSemi: 0.25, freshBasis: 'npc', bulkBidDiscount: 0.05, lambdaNF: 0.02, bulkOffer: 1, intraDistrictBand: 1, privateAcquisition: 1, leadLostFrees: 1, mixedPallet: 1, b2b: 1, cref: 1, scenario: 'b05_v1' },
  /** M12-B07-B: b05_v1 + deliberazioni B07-A approvate (N1, N1-bis, N6, N8, N9, N10); sperimentali, solo sandbox. */
  b07_v1: { k: 1.0, f: 0.10, m: 1.0, lambda: 0.25, lambdaSemi: 0.25, freshBasis: 'npc', bulkBidDiscount: 0.05, lambdaNF: 0.02, bulkOffer: 1, intraDistrictBand: 1, privateAcquisition: 1, leadLostFrees: 1, mixedPallet: 1, b2b: 1, cref: 1,
    bulkBands: 1, bandStandard: 0.40, bandSelezione: 0.45, bandPremium: 0.15, ecommerceShare: 0.30, satisfaction: 1, b2bShipDeadlineH: 72, b2bFailureAfterH: 48, gdoContracts: 1, gdoDeliveries: 4, gdoDeliveryIntervalH: 42, scenario: 'b07_v1' },
  /** M12-B09: b07_v1 + N11-A agenti e N11-F fiere (calendario F1 sperimentale); solo sandbox. */
  b09_v1: { k: 1.0, f: 0.10, m: 1.0, lambda: 0.25, lambdaSemi: 0.25, freshBasis: 'npc', bulkBidDiscount: 0.05, lambdaNF: 0.02, bulkOffer: 1, intraDistrictBand: 1, privateAcquisition: 1, leadLostFrees: 1, mixedPallet: 1, b2b: 1, cref: 1,
    bulkBands: 1, bandStandard: 0.40, bandSelezione: 0.45, bandPremium: 0.15, ecommerceShare: 0.30, satisfaction: 1, b2bShipDeadlineH: 72, b2bFailureAfterH: 48, gdoContracts: 1, gdoDeliveries: 4, gdoDeliveryIntervalH: 42,
    agents: 1, fairs: 1, fairWindows: { Regionale: [12, 36], HoReCa: [36, 60], 'Agroalimentare nazionale': [60, 84], 'Salone EVO': [84, 108], 'Private Label': [108, 132], Internazionale: [132, 156], 'Expo globale': [132, 156] }, scenario: 'b09_v1' },
};
/** M12-B10: b09_v1 + deliberazioni B10 (gare, commissioni, regioni, capacità commerciale); solo sandbox. */
ALPHA_NPC_SCENARIOS.b10_v1 = { ...ALPHA_NPC_SCENARIOS.b09_v1!, tenderPriceRef: 1, commissionMax: 1, regions: 1, commercialCapacity: 1 };
export type AlphaNpcProduct = 'fresh_oil' | 'fresh_table' | 'bulk_oil' | 'table_semi' | 'lampante_nf';
/**
 * Segmento d'elasticità (DEC-243, solo segmenti già nel registro `market.elasticity`): materia prima da olio = industria,
 * fresco da mensa e semilavorati da mensa = standard_mensa, sfuso EVO monocultivar = mono, sfuso vergine = vergine.
 */
export const ALPHA_SEGMENT: Record<AlphaNpcProduct, string> = { fresh_oil: 'industria', fresh_table: 'standard_mensa', bulk_oil: 'mono', table_semi: 'standard_mensa', lampante_nf: 'industria' };
export const BULK_SEGMENT: Record<'EVO' | 'vergine', string> = { EVO: 'mono', vergine: 'vergine' };

const base = (reg: BalanceRegistry, cultivar: string) => reg.param<Record<string, { fresh_table_eur_kg: number | null; fresh_oil_eur_kg: number; oil_mass_fraction: number }>>('market.reference_pass_through.baseline_cultivar')[cultivar];
/** Moltiplicatore di qualità del fresco (nodi del registro), 1 alla qualità di riferimento. */
export function freshQualityMultiplier(reg: BalanceRegistry, q: number): number {
  return interp(reg.param<Array<[number, number]>>('market.fresh_quality_nodes'), q) / interp(reg.param<Array<[number, number]>>('market.fresh_quality_nodes'), reg.param<number>('market.fresh_reference_Q'));
}
/** Moltiplicatore di qualità dell'olio (`oil.quality.price_nodes`), 1 all'ancora `oil.quality_ref` (Q90). */
export function oilQualityMultiplier(reg: BalanceRegistry, q: number): number {
  const nodes = reg.param<Array<[number, number]>>('oil.quality.price_nodes');
  return interp(nodes, q) / interp(nodes, reg.param<number>('oil.quality_ref'));
}
export interface BulkPriceBreakdown { anchorEurL: number; deltaInputEurL: number; deltaProcessEurL: number; refEurL: number; qualityFactor: number; pBaseEurL: Decimal }
/**
 * DEC-242 (M12-B02, conforme al Master §9 «Prezzi a valle»): ancora cultivar `oil.profile.<c>.seed_bulk_Q90_eur_L`,
 * pass-through di materia prima e molitura per litro (kg di olive per L = densità / resa massica) rispetto ai valori seed
 * `market.reference_pass_through`, poi qualità una sola volta con `oil.quality.price_nodes` normalizzati a Q90.
 * La classe agisce solo tramite il tetto di Q (`oil.classes.*.q_cap`): nessun fattore di classe aggiuntivo (DEC-247).
 * `freshNowEurKg` e `frNowEurKg` sono le quotazioni correnti SENZA moltiplicatore di qualità del fresco (premio non
 * duplicato); in assenza di quotazione corrente valgono i seed (delta nullo).
 */
export function bulkOilPrice(reg: BalanceRegistry, cultivar: string, quality: number, quotes: { freshNowEurKg?: number; frNowEurKg?: number } = {}): BulkPriceBreakdown | null {
  const b = base(reg, cultivar); const anchor = reg.optional<number>(`oil.profile.${cultivar}.seed_bulk_Q90_eur_L`);
  if (!b || anchor === null) return null;
  const rp = reg.param<{ input_coefficient: number; process_coefficient: number; baseline_FR_eur_kg: number; baseline_oil_density: number }>('market.reference_pass_through');
  const kgPerL = rp.baseline_oil_density / b.oil_mass_fraction;
  const dIn = rp.input_coefficient * ((quotes.freshNowEurKg ?? b.fresh_oil_eur_kg) - b.fresh_oil_eur_kg) * kgPerL;
  const dPr = rp.process_coefficient * ((quotes.frNowEurKg ?? rp.baseline_FR_eur_kg) - rp.baseline_FR_eur_kg) * kgPerL;
  const ref = anchor + dIn + dPr; const qf = oilQualityMultiplier(reg, quality);
  return { anchorEurL: anchor, deltaInputEurL: dIn, deltaProcessEurL: dPr, refEurL: ref, qualityFactor: qf, pBaseEurL: D(ref).times(qf) };
}
/** Formula sperimentale di M12-B01, NON conforme al Master (ritirata in M12-B02): conservata solo per il confronto documentale. */
export function retiredB01BulkPbase(reg: BalanceRegistry, cultivar: string): Decimal | null {
  const b = base(reg, cultivar); if (!b) return null;
  const rp = reg.param<{ baseline_FR_eur_kg: number; baseline_oil_density: number }>('market.reference_pass_through');
  return D(b.fresh_oil_eur_kg).plus(rp.baseline_FR_eur_kg).times(rp.baseline_oil_density).div(b.oil_mass_fraction);
}
export interface MensaRefRow { cultivar: string; method: string; product: string; line: string; seed_input_eur_kg: number; seed_yield: number; seed_output_eur_kg: number }
/**
 * DEC-244 (prezzo, Master §9): P_ref = P_seed + coeff_input·Δinput, Δinput = (quotazione corrente del fresco da mensa −
 * seed_input)/seed_yield per kg di output; Δprocess nullo finché il processo di riferimento è quello seed. Nessun
 * correttivo di qualità (non definito per i semilavorati: resta aperto, DEC-244-Q). Prodotto «intere» = «intere sfuse».
 */
export function tableSemiPrice(reg: BalanceRegistry, cultivar: string, method: string, product: string, quotes: { freshTableNowEurKg?: number } = {}): { row: MensaRefRow; pRefEurKg: Decimal } | null {
  const name = product === 'intere' ? 'intere sfuse' : product;
  const row = reg.param<MensaRefRow[]>('mensa.reference_prices').find((r) => r.cultivar === cultivar && r.method === method && r.product === name);
  if (!row) return null;
  const k = reg.param<number>('market.reference_pass_through.input_coefficient');
  const dIn = ((quotes.freshTableNowEurKg ?? row.seed_input_eur_kg) - row.seed_input_eur_kg) / row.seed_yield;
  return { row, pRefEurKg: D(row.seed_output_eur_kg).plus(D(k).times(dIn)) };
}
/** Pbase per unità del fresco (€/kg) e dello sfuso EVO a Q90 (€/L). `null` se il registro non definisce il prezzo. */
export function alphaPbase(reg: BalanceRegistry, product: AlphaNpcProduct, cultivar: string, quality?: number): Decimal | null {
  if (product === 'bulk_oil') return bulkOilPrice(reg, cultivar, quality ?? reg.param<number>('oil.quality_ref'))?.pBaseEurL ?? null;
  if (product === 'table_semi') return null; // prezzo per metodo e prodotto: tableSemiPrice
  const b = base(reg, cultivar); if (!b) return null;
  const p = product === 'fresh_oil' ? b.fresh_oil_eur_kg : b.fresh_table_eur_kg;
  if (p === null || p === undefined) return null;
  return D(p).times(quality === undefined ? 1 : freshQualityMultiplier(reg, quality));
}
/** Elasticità dal prodotto (segmento predefinito) o direttamente dal nome di un segmento del registro. */
const eps = (reg: BalanceRegistry, p: AlphaNpcProduct | string) => { const seg = (ALPHA_SEGMENT as Record<string, string>)[p] ?? p; const e = reg.param<Record<string, number>>('market.elasticity')[seg]; if (!e) throw new Error(`Elasticità mancante per ${seg}`); return e; };
/** ∫ x^(−a) dx tra lo e hi (x > 0). */
const powInt = (a: number, lo: number, hi: number) => (Math.abs(a - 1) < 1e-12 ? Math.log(hi / lo) : (Math.pow(hi, 1 - a) - Math.pow(lo, 1 - a)) / (1 - a));
/**
 * Totale pagato dal giocatore per comprare `qty` dalla riserva NPC residua `remaining` (iniziale `o0`):
 * Pbase × ∫ clamp((o0/O)^(1/ε), 1, guardia_sup) dO su [remaining − qty, remaining]. Sempre ≥ Pbase × qty.
 */
export function npcSupplyTotal(reg: BalanceRegistry, product: AlphaNpcProduct | string, pBase: Decimal, o0: number, remaining: number, qty: number): Decimal {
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
export function npcDemandTotal(reg: BalanceRegistry, product: AlphaNpcProduct | string, pBase: Decimal, d0: number, remaining: number, qty: number): Decimal {
  if (!(qty > 0) || qty > remaining + 1e-9 || !(d0 > 0)) throw new Error('Quantità oltre la domanda');
  const a = 1 / eps(reg, product); const lo = reg.param<[number, number]>('market.price_guard')[0];
  const xFloor = d0 * Math.pow(lo, 1 / a); // sotto xFloor il rapporto è alla guardia inferiore
  const from = Math.max(0, remaining - qty); const to = Math.min(remaining, d0);
  const floorPart = Math.max(0, Math.min(to, xFloor) - from) * lo;
  const l2 = Math.max(from, xFloor); const curvePart = to > l2 ? Math.pow(d0, -a) * (Math.pow(to, 1 + a) - Math.pow(l2, 1 + a)) / (1 + a) : 0;
  return roundCent(pBase.times(floorPart + curvePart));
}

/** DEC-247-NF: prezzo di riferimento del lampante non alimentare = ancora Q90 × nodo minimo di `oil.quality.price_nodes`
 *  (normalizzato a Q90), nessun fattore di classe né di qualità aggiuntivo; la curva e la guardia si applicano dopo, una volta. */
export function lampanteNfPrice(reg: BalanceRegistry, cultivar: string): Decimal | null {
  const anchor = reg.optional<number>(`oil.profile.${cultivar}.seed_bulk_Q90_eur_L`); if (anchor === null) return null;
  const nodes = reg.param<Array<[number, number]>>('oil.quality.price_nodes');
  return D(anchor).times(oilQualityMultiplier(reg, nodes[0]![0]));
}
/** DEC-244-Q: P = P_ref × n(Q)/n(85), nodi del fresco da mensa; una sola volta (il pass-through usa la quotazione senza qualità). */
export function tableSemiQualityFactor(reg: BalanceRegistry, q: number): number { return freshQualityMultiplier(reg, q); }

/** M13-PLAYABLE: b10_v1 + spedizione dei gruppi HoReCa sotto pallet (tariffa minima a carico del compratore); solo sandbox. */
ALPHA_NPC_SCENARIOS.m13_v1 = { ...ALPHA_NPC_SCENARIOS.b10_v1!, partialPallet: 1, scenario: 'm13_v1' };
