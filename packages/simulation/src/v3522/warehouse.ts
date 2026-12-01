import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, roundCent, type Decimal, type DecimalLike } from '../money';
import { interp } from './agri-ops';
import { packFormat } from './industry';
import { methodCfg } from './pipeline';
import type { ClockModel } from './time';

/**
 * M05-S01/S02 — magazzino, packaging, contenitori e scadenze (Master §7 «Fusti, IBC e magazzino unico», «Formati e
 * confezionamento», «Conservazione mensa»; §9 «Fornitori e trasporti»). Funzioni pure, valori solo dal Balance.
 * Distanze (P0-09), tare (P0-18), pulizia (P0-19) e ora dei resi (P0-20) non sono usate: le azioni che ne dipendono
 * restano bloccate dal servizio.
 */
export type PkgSku = string; // 'PK01'…'PK10', 'carton', 'pallet'
export const isContainerFormat = (reg: BalanceRegistry, sku: PkgSku): boolean => { const f = packFormat(reg, sku); return !!f && f.unita_pallet === 0; };

/** Prezzo unitario base dal registro: confezioni `prezzo_imballo`, cartoni `packaging.carton_eur`, pallet `packaging.pallet_eur`. */
export function pkgUnitBase(reg: BalanceRegistry, sku: PkgSku): number | null {
  if (sku === 'carton') return reg.param<number>('packaging.carton_eur');
  if (sku === 'pallet') return reg.param<number>('packaging.pallet_eur');
  return packFormat(reg, sku)?.prezzo_imballo ?? null;
}
/**
 * Preventivo d'acquisto packaging (OE-068): prezzo base × fattore della fascia fornitore × (1 − sconto per SKU e quantità
 * dell'ordine, interpolato e limitato al massimo dei nodi). Fusti e IBC: nessuno sconto (contenitori autonomi, interi).
 */
export function pkgOrderQuote(reg: BalanceRegistry, sku: PkgSku, units: number, tier: string) {
  const base = pkgUnitBase(reg, sku);
  if (base === null) return { blocked: `Materiale ${sku} inesistente nel catalogo` } as const;
  if (!Number.isInteger(units) || units <= 0) return { blocked: 'Quantità: numero intero positivo di unità' } as const;
  const t = reg.param<Array<{ tier: string; price_factor: number; delivery_h: number }>>('market.supplier_tiers').find((x) => x.tier === tier);
  if (!t) return { blocked: `Fascia fornitore ${tier} inesistente` } as const;
  const container = isContainerFormat(reg, sku);
  const nodes = reg.param<Array<[number, number]>>('packaging.discount_nodes');
  const discount = container ? 0 : units < nodes[0]![0] ? 0 : interp(nodes, units);
  const unitEur = D(base).times(t.price_factor).times(1 - discount);
  return { sku, units, tier, unitBaseEur: base, tierFactor: t.price_factor, discount, container, unitEur, totalEur: roundCent(unitEur.times(units)), deliveryRealH: t.delivery_h };
}
/**
 * Posti pallet fisici di uno SKU di packaging vuoto: `ceil(unità / unità per posto)` (`property.empty_pack_per_pallet`);
 * residui su posto reale, nessuna frazione. Fusti e IBC stanno all'esterno implicito: 0 posti (Master §7).
 */
export function pkgPlaces(reg: BalanceRegistry, sku: PkgSku, units: DecimalLike): number {
  if (isContainerFormat(reg, sku)) return 0;
  const per = reg.param<Record<string, number>>('property.empty_pack_per_pallet')[sku];
  if (!per) throw new Error(`Ingombro del packaging ${sku} non definito`);
  const u = D(units);
  return u.lte(0) ? 0 : u.div(per).ceil().toNumber();
}
/** Posti dei finiti confezionati: `ceil(unità / unità per pallet del formato)`. */
export function finishedPlaces(reg: BalanceRegistry, formatId: string, units: DecimalLike): number {
  const f = packFormat(reg, formatId);
  if (!f || f.unita_pallet === 0) return 0;
  const u = D(units);
  return u.lte(0) ? 0 : u.div(f.unita_pallet).ceil().toNumber();
}
/** Posti aggiuntivi che un ingresso di `add` unità richiede, dato lo stock presente e quello già in arrivo dello stesso SKU. */
export function pkgPlacesDelta(reg: BalanceRegistry, sku: PkgSku, present: DecimalLike, incoming: DecimalLike, add: DecimalLike): number {
  const base = D(present).plus(incoming);
  return pkgPlaces(reg, sku, base.plus(add)) - pkgPlaces(reg, sku, base);
}

/** Costo storico FIFO di `units` unità da lotti ordinati per ingresso (nessun prezzo corrente, nessuna media inventata). */
export function fifoCost(lots: ReadonlyArray<{ id: string; quantity: DecimalLike; bookValue: DecimalLike }>, units: DecimalLike): { costEur: Decimal; picks: Array<{ id: string; units: Decimal; costEur: Decimal }>; shortUnits: Decimal } {
  let need = D(units); let cost = D(0); const picks: Array<{ id: string; units: Decimal; costEur: Decimal }> = [];
  for (const l of lots) {
    if (need.lte(0)) break;
    const q = D(l.quantity); if (q.lte(0)) continue;
    const take = q.lt(need) ? q : need;
    const c = D(l.bookValue).times(take).div(q).toDecimalPlaces(4);
    picks.push({ id: l.id, units: take, costEur: c }); cost = cost.plus(c); need = need.minus(take);
  }
  return { costEur: roundCent(cost), picks, shortUnits: need.gt(0) ? need : D(0) };
}

// ------------------------------------------------------------------------------------------------ OE-071 scadenze
export type ExpiryState = 'ok' | 'discount' | 'expired' | 'no_expiry';
/**
 * Mensa trattata (Master §7 «Conservazione mensa»): sconto `overage_discount_month` per mese oltre `discount_from_month`
 * del metodo dalla data di trattamento; la scadenza blocca vendita e uso. Nessun reset con travaso o confezionamento.
 */
export function tableExpiry(reg: BalanceRegistry, clock: ClockModel, method: string, treatedAt: Date, expiresAt: Date | null, now: Date) {
  const c = methodCfg(reg, method);
  const monthH = clock.monthRealH.toNumber();
  const ageMonths = Math.max(0, (now.getTime() - treatedAt.getTime()) / 3_600_000 / monthH);
  const over = ageMonths > c.discount_from_month ? Math.ceil(ageMonths - c.discount_from_month) : 0; // mesi (anche iniziati) oltre la soglia
  const discount = Math.min(1, over * reg.param<number>('mensa.overage_discount_month'));
  const expired = expiresAt ? now.getTime() >= expiresAt.getTime() : false;
  const state: ExpiryState = expired ? 'expired' : discount > 0 ? 'discount' : expiresAt ? 'ok' : 'no_expiry';
  return { ageMonths, discountFromMonth: c.discount_from_month, expiryMonth: c.expiry_month, discount: expired ? 1 : discount, state };
}
