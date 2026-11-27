/**
 * v3.5.3 consolidato §13 — motore puro della logistica: tariffe agricole €/kg e commerciali €/pallet per distanza,
 * tempi reali per fascia, pallet per formato, tipo di spedizione, portale fornitori, mezzi propri e overflow.
 * Parametri B in `@olive/balance` (`logistics`).
 */
import { logistics } from '@olive/balance';

export type ShipmentKind = 'internal_local' | 'farm_direct' | 'commercial';

/** Tipo di spedizione (I §13): stessa zona → movimentazione locale; fresco agricolo entro 200 km → tariffa agricola; altrimenti commerciale. */
export function shipmentKind(i: { km: number; freshOlives: boolean; ownGoods: boolean }): ShipmentKind {
  if (i.km === 0 && i.ownGoods) return 'internal_local';
  if (i.freshOlives && i.km <= logistics.agriculturalMaxKm) return 'farm_direct';
  return 'commercial';
}

/** Tariffa agricola per la distanza: €/kg e minuti della fascia (oltre 200 km → null, serve il preventivo commerciale). */
export function agriculturalTariff(km: number): { perKg: number; minutes: number } | null {
  for (const [max, perKg, minutes] of logistics.agricultural) if (km <= max) return { perKg, minutes };
  return null;
}

/** Prezzo per pallet interpolato ai nodi di distanza; oltre l'ultimo nodo la tariffa continentale. */
export function palletPrice(km: number): number {
  const n = logistics.palletPriceNodes;
  if (km <= n[0]![0]) return n[0]![1];
  for (let i = 1; i < n.length; i++) {
    const [x1, y1] = n[i]!; const [x0, y0] = n[i - 1]!;
    if (km <= x1) return y0 + (y1 - y0) * (km - x0) / (x1 - x0);
  }
  return n[n.length - 1]![1];
}
export function commercialMinutes(km: number): number {
  for (const [max, minutes] of logistics.commercialMinutes) if (km <= max) return minutes;
  return logistics.commercialMinutes[logistics.commercialMinutes.length - 1]![1];
}
/** Pallet interi (minimo 1 pallet per B2B): ceil(quantità / capacità del formato). */
export function palletsFor(quantity: number, capacityPerPallet: number) {
  if (quantity <= 0) return 0;
  return Math.max(1, Math.ceil(quantity / capacityPerPallet - 1e-9));
}
/** Capacità per pallet di un prodotto/formato (B, con i default per unità). */
export function palletCapacityOf(code: string, unit: 'kg' | 'l' | 'unit', opts: { packaging?: boolean; carton?: boolean } = {}) {
  const c = logistics.palletCapacity;
  if (c[code] !== undefined) return c[code]!;
  if (code.startsWith('oil_bottle')) return c.oil_bottle!;
  if (opts.carton) return logistics.defaultPalletCapacity.cartons;
  if (opts.packaging) return logistics.defaultPalletCapacity.packagingUnits;
  return unit === 'l' ? logistics.defaultPalletCapacity.l : logistics.defaultPalletCapacity.kg;
}

/** Preventivo di trasporto: costo (arrotondato al centesimo) e minuti reali. */
export function shipmentQuote(i: { km: number; kind: ShipmentKind; quantity: number; massKg: number; palletCapacity: number; refrigerated?: boolean }) {
  let cost: number; let minutes: number; let pallets = 0;
  if (i.kind === 'internal_local') { cost = 0; minutes = 1; }
  else if (i.kind === 'farm_direct') {
    const t = agriculturalTariff(i.km)!;
    cost = t.perKg * i.massKg; minutes = t.minutes;
  } else {
    pallets = palletsFor(i.quantity, i.palletCapacity);
    cost = pallets * palletPrice(i.km); minutes = commercialMinutes(i.km);
  }
  if (i.refrigerated) cost *= 1 + logistics.refrigeratedSurcharge;
  return { kind: i.kind, km: i.km, pallets, cost: Math.round(cost * 100) / 100, minutes };
}

/**
 * Mezzo proprio (§13): costo 50% del conto terzi sulla parte trasportata, capacità in pallet per viaggio; la parte eccedente o un
 * mezzo occupato vanno al conto terzi solo se autorizzato (overflow), altrimenti la spedizione è rifiutata.
 */
export function carrierPlan(i: { pallets: number; contractorCost: number; vehicleCapacity: number | null; vehicleFree: boolean; allowOverflow: boolean }):
  { ok: true; ownPallets: number; contractorPallets: number; cost: number } | { ok: false; reason: 'NO_VEHICLE' | 'VEHICLE_BUSY' | 'OVER_CAPACITY' } {
  if (i.vehicleCapacity === null) return i.allowOverflow ? { ok: true, ownPallets: 0, contractorPallets: i.pallets, cost: i.contractorCost } : { ok: false, reason: 'NO_VEHICLE' };
  if (!i.vehicleFree) return i.allowOverflow ? { ok: true, ownPallets: 0, contractorPallets: i.pallets, cost: i.contractorCost } : { ok: false, reason: 'VEHICLE_BUSY' };
  const own = Math.min(i.pallets, i.vehicleCapacity);
  const rest = i.pallets - own;
  if (rest > 0 && !i.allowOverflow) return { ok: false, reason: 'OVER_CAPACITY' };
  const perPallet = i.pallets > 0 ? i.contractorCost / i.pallets : 0;
  return { ok: true, ownPallets: own, contractorPallets: rest, cost: Math.round((own * perPallet * logistics.ownVehicleCostShare + rest * perPallet) * 100) / 100 };
}

/**
 * Portale fornitori (§13): prezzo merce = listino × fattore del fornitore × (1 − sconto volume, applicato una sola volta),
 * trasporto a pallet per la distanza del fornitore, costo consegnato, unitario ed ETA. Il costo storico è merce + trasporto.
 */
export function supplierOffer(i: { tier: string; listUnitPrice: number; units: number; volumeDiscount: number; palletCapacity: number }) {
  const t = logistics.supplierTiers[i.tier];
  if (!t) throw new Error(`Fornitore sconosciuto: ${i.tier}`);
  const goods = Math.round(i.listUnitPrice * t.priceFactor * (1 - i.volumeDiscount) * i.units * 100) / 100;
  const ship = shipmentQuote({ km: t.km, kind: 'commercial', quantity: i.units, massKg: 0, palletCapacity: i.palletCapacity });
  const delivered = Math.round((goods + ship.cost) * 100) / 100;
  return { tier: i.tier, name: t.name, km: t.km, goods, transport: ship.cost, pallets: ship.pallets, delivered, unitDelivered: i.units > 0 ? delivered / i.units : 0, etaMinutes: ship.minutes };
}

/**
 * Quantità equivalente a pallet di un prodotto (tabella §13): litri per l'olio confezionato o sfuso, kg netti per olive e paté,
 * unità per il packaging vuoto. Restituisce la quantità nella grandezza del pallet e la capacità per pallet.
 */
export function palletLoad(code: string, unit: 'kg' | 'l' | 'unit', qty: number): { amount: number; capacity: number } {
  const c = logistics.palletCapacity; const d = logistics.defaultPalletCapacity;
  const size = Number(/_(\d+)(?:_[a-z]+)?$/.exec(code)?.[1] ?? NaN);
  if (unit !== 'unit') return { amount: qty, capacity: palletCapacityOf(code, unit) };
  if (code.startsWith('pkg_')) return { amount: qty, capacity: code.startsWith('pkg_carton') ? d.cartons : d.packagingUnits };
  if (code.startsWith('oil_')) {
    const litres = Number.isFinite(size) ? size / 1000 : 1;
    const cap = code.startsWith('oil_bottle') ? c.oil_bottle! : code.startsWith('oil_tin') ? c.oil_tin_5! : c.oil_ibc_1000!;
    return { amount: qty * litres, capacity: cap };
  }
  // Olive e paté: grammi (vasetti, vaschette) o kg (secchielli, fusti) netti per confezione.
  const netKg = !Number.isFinite(size) ? 1 : /_(jar|tray)_/.test(code) ? size / 1000 : size;
  const cap = /_jar_1000$/.test(code) ? c.jar_1000! : /_jar_/.test(code) ? c.jar_500! : /_bucket_5$/.test(code) ? c.bucket_5!
    : /_bucket_/.test(code) ? c.bucket_10! : /_drum_/.test(code) ? c.red_drum! : d.kg;
  return { amount: qty * netKg, capacity: cap };
}
/** Pallet interi di una spedizione di un prodotto. */
export const palletsOf = (code: string, unit: 'kg' | 'l' | 'unit', qty: number) => { const l = palletLoad(code, unit, qty); return palletsFor(l.amount, l.capacity); };
