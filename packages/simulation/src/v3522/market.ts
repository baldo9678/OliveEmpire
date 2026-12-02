import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, roundCent, type Decimal, type DecimalLike } from '../money';
import { interp } from './agri-ops';
import { packFormat } from './industry';

/**
 * M06 prima tranche — mercato (Master §9 «Mercato NPC», «Fornitori e trasporti»; §11 «Marketplace P2P»). Funzioni pure,
 * valori solo dal Balance. Il seed dell'offerta NPC (`market.npc_offer_seed_required`, P0-12) e la matrice delle distanze
 * (`logistics.distance_matrix_km`, P0-09) sono pending: le funzioni che li richiedono ricevono i dati come argomenti e il
 * servizio non le attiva finché non sono approvati.
 */
export type GoodsKind = 'fresh' | 'bulk_container' | 'packaged' | 'packaging';
export interface SellableLot { product: string; locationType: string; quantity: DecimalLike; unit: string; attributes: Record<string, unknown> }

/**
 * Unità vendibile (Master §11): kg per il fresco, fusto/IBC intero per lo sfuso, pallet intero per il confezionato, unità
 * per il packaging. Lo sfuso in serbatoio o vasca non è vendibile se non travasato in fusti o IBC interi.
 */
export function p2pSellableUnit(reg: BalanceRegistry, l: SellableLot): { kind: GoodsKind; step: Decimal; maxQty: Decimal; unitLabel: string; stepLabel: string } | { blocked: string } {
  const q = D(l.quantity);
  if (l.product === 'FRESH_OLIVES') {
    if (l.locationType !== 'field_buffer') return { blocked: 'Olive fresche vendibili solo dal campo, prima del conferimento' };
    return { kind: 'fresh', step: D(1), maxQty: q.floor(), unitLabel: 'kg', stepLabel: '1 kg' };
  }
  if (l.product === 'PACKAGING') return { kind: 'packaging', step: D(1), maxQty: q.floor(), unitLabel: 'pz', stepLabel: '1 pz' };
  if ((l.product === 'OIL' || l.product === 'TABLE_OLIVES') && l.locationType === 'container') {
    return { kind: 'bulk_container', step: q, maxQty: q, unitLabel: l.unit === 'l' ? 'L' : 'kg', stepLabel: `contenitore intero (${q.toString()} ${l.unit === 'l' ? 'L' : 'kg'})` };
  }
  if ((l.product === 'OIL' || l.product === 'TABLE_OLIVES') && l.locationType === 'site_warehouse' && typeof l.attributes.formatId === 'string') {
    const f = packFormat(reg, l.attributes.formatId);
    if (!f || f.unita_pallet === 0) return { blocked: 'Formato non pallettizzato' };
    const step = D(f.unita_pallet).times(f.netto);
    const max = q.div(step).floor().times(step);
    if (max.lte(0)) return { blocked: `Meno di un pallet intero (${f.unita_pallet} confezioni): il residuo non è vendibile come pallet` };
    return { kind: 'packaged', step, maxQty: max, unitLabel: l.unit === 'l' ? 'L' : 'kg', stepLabel: `pallet intero (${f.unita_pallet} × ${f.formato})` };
  }
  if (l.product === 'OIL' || l.product === 'TABLE_OLIVES') return { blocked: 'Sfuso vendibile solo in fusti o IBC interi (travaso diretto, OE-067) o confezionato a pallet interi' };
  return { blocked: 'Prodotto non vendibile sul marketplace' };
}

/** Preventivo merce P2P: quantità multipla dell'unità vendibile, prezzo libero, commissione `market.p2p_fee_goods` una volta. */
export function p2pGoodsQuote(reg: BalanceRegistry, i: { unitPriceEur: DecimalLike; quantity: DecimalLike; step: DecimalLike }) {
  const q = D(i.quantity); const step = D(i.step);
  if (q.lte(0)) return { blocked: 'Quantità nulla' } as const;
  if (!q.div(step).isInteger()) return { blocked: `La quantità deve essere un multiplo intero dell'unità vendibile (${step.toString()})` } as const;
  const goodsEur = roundCent(q.times(i.unitPriceEur));
  const feeRate = reg.param<number>('market.p2p_fee_goods');
  return { goodsEur, feeRate, feeEur: roundCent(goodsEur.times(feeRate)), units: q.div(step).toNumber() };
}

/** Trasporto locale del fresco nello stesso distretto (Master §9): `market.local_fresh_eur_kg` €/kg, `local_fresh_delivery_min` minuti reali. */
export function localFreshFreight(reg: BalanceRegistry, kg: DecimalLike) {
  return { eur: roundCent(D(kg).times(reg.param<number>('market.local_fresh_eur_kg'))), minutes: reg.param<number>('market.local_fresh_delivery_min') };
}

/** Pallet equivalenti di una spedizione (Master §9): pallet fisici, fusti e IBC per equivalente; conteggio fisico invariato. */
export function palletEquivalents(reg: BalanceRegistry, i: { pallets?: number; drums?: number; ibcs?: number }): number {
  const eq = (i.pallets ?? 0) + (i.drums ?? 0) / reg.param<number>('logistics.drums_per_equiv_pallet') + (i.ibcs ?? 0) / reg.param<number>('logistics.ibc_per_equiv_pallet');
  return Math.ceil(eq - 1e-9);
}

/**
 * Tariffa per pallet a una distanza (Master §9, tariffe v3.5.3 mantenute): prezzo interpolato ai nodi delle fasce, tempo
 * della fascia, sconto interpolato per pallet equivalenti della singola spedizione. La distanza deve venire dalla matrice
 * validata (P0-09): questa funzione non la stima mai.
 */
export function palletFreight(reg: BalanceRegistry, km: number, palletEq: number) {
  if (!(km >= 0) || !Number.isFinite(km)) throw new Error('Distanza non valida');
  if (!Number.isInteger(palletEq) || palletEq <= 0) throw new Error('Pallet equivalenti non validi');
  const bands = reg.param<Array<number | null>>('logistics.distance_bands_km'); const eur = reg.param<number[]>('logistics.eur_per_pallet'); const mins = reg.param<number[]>('logistics.real_minutes');
  const idx = bands.findIndex((b) => b === null || km <= b);
  const nodes: Array<[number, number]> = bands.map((b, k) => [b ?? Number.POSITIVE_INFINITY, eur[k]!] as [number, number]).filter(([b]) => Number.isFinite(b));
  const perPallet = km <= nodes[0]![0] ? eur[0]! : idx === bands.length - 1 ? eur[eur.length - 1]! : interp(nodes, km);
  const discount = interp(reg.param<Array<[number, number]>>('logistics.discount_nodes'), palletEq);
  return { perPalletEur: perPallet, discount, eur: roundCent(D(perPallet).times(palletEq).times(1 - discount)), minutes: mins[idx]! };
}

/**
 * Prezzo NPC di equilibrio (Master §9): `P* = Pbase·(D0/O)^(1/ε)`, guardia `market.price_guard`, smoothing geometrico con
 * peso del nuovo `market.price_smoothing_new`. Offerta nulla → guardia superiore, nessuna transazione. D0 e O vengono dal
 * seed approvato (P0-12): finché manca, il servizio non chiama questa funzione.
 */
export function npcEquilibriumPrice(reg: BalanceRegistry, i: { segment: string; pBase: DecimalLike; demand: number; offer: number; previous?: DecimalLike }) {
  const eps = reg.param<Record<string, number>>('market.elasticity')[i.segment];
  if (eps === undefined) throw new Error(`Segmento ${i.segment} senza elasticità`);
  const [lo, hi] = reg.param<[number, number]>('market.price_guard');
  const ratio = i.offer > 0 ? Math.min(hi, Math.max(lo, Math.pow(i.demand / i.offer, 1 / eps))) : hi;
  const target = D(i.pBase).times(ratio);
  const w = reg.param<number>('market.price_smoothing_new');
  const price = i.previous === undefined ? target : D(Math.exp((1 - w) * Math.log(D(i.previous).toNumber()) + w * Math.log(target.toNumber())));
  return { ratio, target, price, noOffer: i.offer <= 0 };
}

// ------------------------------------------------------------------------------------------------ aste (M06-S03)
/**
 * Offerta minima ammessa (Master §11): la prima offerta parte dal prezzo del venditore; le successive superano la migliore
 * di almeno `market.auction_min_raise_fraction`, arrotondato per eccesso al centesimo.
 */
export function auctionMinNextBid(startPriceEur: DecimalLike, bestBidEur: DecimalLike | null, minRaiseFraction: DecimalLike): Decimal {
  if (bestBidEur === null) return D(startPriceEur).toDecimalPlaces(2, 0);
  return D(bestBidEur).times(D(1).plus(D(minRaiseFraction))).toDecimalPlaces(2, 0);
}
/** Commissione per tipo di asset (snapshot all'apertura) e liquidità vincolata dell'offerente = offerta + commissione. */
export function auctionBidReservation(bidEur: DecimalLike, feeRate: DecimalLike): { feeEur: Decimal; reservedEur: Decimal } {
  const fee = D(bidEur).times(D(feeRate)).toDecimalPlaces(2, 0);
  return { feeEur: fee, reservedEur: D(bidEur).plus(fee) };
}
