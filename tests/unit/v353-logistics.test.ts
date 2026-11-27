import { describe, expect, it } from 'vitest';
import { logistics } from '@olive/balance';
import {
  agriculturalTariff, carrierPlan, commercialMinutes, palletPrice, palletsOf, regionDistanceKm, shipmentKind, shipmentQuote, supplierOffer,
} from '@olive/simulation';

/** v3.5.3 consolidato §13 — test di accettazione del motore logistico (A41–A46, parte pura). */
describe('v3.5.3 §13 — logistica (motore)', () => {
  it('A41: own orchard in the plant zone → internal_local, free, 1 minute; farm_direct uses the agricultural table, never the pallet times', () => {
    expect(shipmentKind({ km: 0, freshOlives: true, ownGoods: true })).toBe('internal_local');
    expect(shipmentQuote({ km: 0, kind: 'internal_local', quantity: 1400, massKg: 1400, palletCapacity: 480 })).toMatchObject({ cost: 0, minutes: 1, pallets: 0 });
    // Conferimento agricolo locale (non proprio o fuori zona entro 200 km): €/kg e minuti della fascia.
    expect(shipmentKind({ km: 25, freshOlives: true, ownGoods: false })).toBe('farm_direct');
    expect(agriculturalTariff(10)).toEqual({ perKg: 0.005, minutes: 2 });
    expect(agriculturalTariff(11)).toEqual({ perKg: 0.010, minutes: 5 });
    expect(agriculturalTariff(200)).toEqual({ perKg: 0.045, minutes: 20 });
    expect(agriculturalTariff(201)).toBeNull();
    expect(shipmentQuote({ km: 45, kind: 'farm_direct', quantity: 10_000, massKg: 10_000, palletCapacity: 480 })).toMatchObject({ cost: 200, minutes: 10 });
    // Oltre 200 km il fresco usa il preventivo commerciale (nessuna classificazione artificiosa).
    expect(shipmentKind({ km: 250, freshOlives: true, ownGoods: true })).toBe('commercial');
    // Il mercato secondario è sempre commerciale.
    expect(shipmentKind({ km: 0, freshOlives: false, ownGoods: false })).toBe('commercial');
  });

  it('A42: local/regional purchases arrive in 2/5/10 minutes by distance, independent of the 20-minute tick', () => {
    expect(commercialMinutes(0)).toBe(2);
    expect(commercialMinutes(50)).toBe(2);
    expect(commercialMinutes(120)).toBe(5);
    expect(commercialMinutes(250)).toBe(10);
    expect(commercialMinutes(800)).toBe(60);
    expect(commercialMinutes(4000)).toBe(360);
    for (const m of [2, 5, 10]) expect(m % 20).not.toBe(0);
    // Distanze di gioco deterministiche fra gli hub regionali (stessa regione = zona dello stabilimento).
    expect(regionDistanceKm('sicilia', 'sicilia')).toBe(0);
    expect(regionDistanceKm('sicilia', 'puglia')).toBe(regionDistanceKm('puglia', 'sicilia'));
    expect(regionDistanceKm('sicilia', 'andalusia')).toBeGreaterThan(1000);
  });

  it('A43: 10.000 l in IBC at 50 km and 2.500 km → 10 pallets, transport € 150 / € 1.500, delivered cost 85.150 / 85.500', () => {
    expect(palletsOf('oil_ibc_1000000', 'unit', 10)).toBe(10);
    expect(palletsOf('oil_bulk', 'l', 10_000)).toBe(10);
    expect(palletPrice(50)).toBe(15);
    expect(palletPrice(2500)).toBe(150);
    expect(palletPrice(100)).toBeCloseTo(20, 6); // interpolazione ai nodi
    expect(palletPrice(9000)).toBe(200); // tariffa continentale
    const near = shipmentQuote({ km: 50, kind: 'commercial', quantity: 10_000, massKg: 9150, palletCapacity: 1000 });
    const far = shipmentQuote({ km: 2500, kind: 'commercial', quantity: 10_000, massKg: 9150, palletCapacity: 1000 });
    expect(near).toMatchObject({ pallets: 10, cost: 150, minutes: 2 });
    expect(far).toMatchObject({ pallets: 10, cost: 1500, minutes: 240 });
    expect(8.5 * 10_000 + near.cost).toBe(85_150);
    expect(8.4 * 10_000 + far.cost).toBe(85_500);
    // Formati della tabella: bottiglie 600 l, latte 800 l, vasetti 500 g 480 kg, secchielli 5 kg 500 kg, fusti rossi 600 kg, cassoni 480 kg.
    expect(palletsOf('oil_bottle_750', 'unit', 800)).toBe(1); // 600 l
    expect(palletsOf('oil_bottle_750', 'unit', 801)).toBe(2);
    expect(palletsOf('oil_tin_5000', 'unit', 160)).toBe(1); // 800 l
    expect(palletsOf('sivigliana_jar_500', 'unit', 960)).toBe(1); // 480 kg netti
    expect(palletsOf('sivigliana_bucket_5', 'unit', 100)).toBe(1); // 500 kg
    expect(palletsOf('sivigliana_drum_150', 'unit', 4)).toBe(1); // 4 × 150 kg
    expect(palletsOf('olive_fresh', 'kg', 481)).toBe(2);
    expect(palletsOf('pkg_oil_500_standard', 'unit', 1200)).toBe(1); // bottiglie vuote, esempio non universale
    expect(palletsOf('pkg_carton_m', 'unit', 501)).toBe(2);
    // Pallet intero minimo per il B2B; refrigerato +30%.
    expect(palletsOf('oil_bottle_500', 'unit', 1)).toBe(1);
    expect(shipmentQuote({ km: 50, kind: 'commercial', quantity: 1, massKg: 1, palletCapacity: 600, refrigerated: true }).cost).toBeCloseTo(15 * 1.3, 6);
  });

  it('A44: supplier portal — delivered price and ETA visible for every tier, volume discount applied once', () => {
    const units = 10_000; const list = 0.85; const discount = 0.10;
    const offers = Object.keys(logistics.supplierTiers).map((tier) => supplierOffer({ tier, listUnitPrice: list, units, volumeDiscount: discount, palletCapacity: 1200 }));
    const regional = offers.find((o) => o.tier === 'regional')!;
    expect(regional.goods).toBeCloseTo(list * units * (1 - discount), 2); // una sola volta
    expect(regional.pallets).toBe(9);
    expect(regional.transport).toBeCloseTo(9 * palletPrice(logistics.supplierTiers.regional!.km), 2);
    expect(regional.delivered).toBeCloseTo(regional.goods + regional.transport, 2);
    expect(regional.unitDelivered).toBeCloseTo(regional.delivered / units, 8);
    const local = offers.find((o) => o.tier === 'local')!;
    const intl = offers.find((o) => o.tier === 'international')!;
    expect(local.goods).toBeCloseTo(regional.goods * 1.15, 2);
    expect(intl.goods).toBeCloseTo(regional.goods * 0.85, 2);
    expect(local.etaMinutes).toBe(2);
    expect(regional.etaMinutes).toBe(5);
    expect(intl.etaMinutes).toBeGreaterThan(regional.etaMinutes);
  });

  it('A46: own vehicle unavailable — overflow to the contractor only if authorized; no duplicated capacity', () => {
    const base = { pallets: 30, contractorCost: 30 * 40 };
    expect(carrierPlan({ ...base, vehicleCapacity: null, vehicleFree: true, allowOverflow: false })).toEqual({ ok: false, reason: 'NO_VEHICLE' });
    expect(carrierPlan({ ...base, vehicleCapacity: 24, vehicleFree: false, allowOverflow: false })).toEqual({ ok: false, reason: 'VEHICLE_BUSY' });
    expect(carrierPlan({ ...base, vehicleCapacity: 24, vehicleFree: false, allowOverflow: true })).toEqual({ ok: true, ownPallets: 0, contractorPallets: 30, cost: 1200 });
    expect(carrierPlan({ ...base, vehicleCapacity: 24, vehicleFree: true, allowOverflow: false })).toEqual({ ok: false, reason: 'OVER_CAPACITY' });
    // 24 pallet col mezzo proprio al 50% del conto terzi, 6 al conto terzi: risparmio solo sui costi che si sarebbero sostenuti.
    const p = carrierPlan({ ...base, vehicleCapacity: 24, vehicleFree: true, allowOverflow: true });
    expect(p).toEqual({ ok: true, ownPallets: 24, contractorPallets: 6, cost: 24 * 40 * 0.5 + 6 * 40 });
    expect(carrierPlan({ pallets: 0, contractorCost: 0, vehicleCapacity: 24, vehicleFree: true, allowOverflow: false })).toMatchObject({ ok: true, cost: 0 });
  });
});
