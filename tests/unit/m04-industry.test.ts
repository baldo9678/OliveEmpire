import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import {
  ageOil, blendPreview, buildingCost, clockModel, complexValue, expansionQuote, generateOilLot, historicalPremium, inoxSpec, machineArea, machinePurchaseQuote,
  machineRatePerRealH, machineTechnicalCost, machineUpgradeCost, maxSites, npcOffer, oilClass, oilQuality, packProcessCostPerNet, packagingQuote, rentQuote,
  revisionQuote, siloBlockSpec, siloUpgradeQuote, slotLimits, structuralAfterUpgrade, structuralCapacityFactor, transferProcessCost, undergroundGate,
  undergroundPrepCost, unlockedLevels, warehousePallets, type BlendLotInput, type OilAnalysis,
} from '@olive/simulation/v3522';

/** M04-S01/S02/S03 — dominio industriale puro: valori calcolati a mano dalle formule del Master e dal Balance 3.5.22.3. */
const reg = loadBalance();
const clock = clockModel(reg);
const n = (d: { toNumber(): number }) => d.toNumber();

describe('M04-S01 immobili (Master §6)', () => {
  it('costi degli edifici al livello 1: produzione, magazzino, ufficio e complesso', () => {
    // produzione 250·450 + 250·1,5·25 = 112.500 + 9.375; magazzino 50·350 + 50·2·25 + 2.200; ufficio 25·(900 + 1,5·25 + 200)
    expect(n(buildingCost(reg, 'production', 1).totalEur)).toBe(121875);
    expect(n(buildingCost(reg, 'warehouse', 1).totalEur)).toBe(22200);
    expect(n(buildingCost(reg, 'office', 1).totalEur)).toBe(28437.5);
    const c = complexValue(reg, { production: 1, warehouse: 1, office: 1 });
    expect(n(c.totalEur)).toBe(172512.5);
    expect(n(c.landEur)).toBe(9375 + 2500 + 937.5); // terreno e piazzale: non ammortizzati
    expect(n(c.depreciableEur)).toBe(172512.5 - 12812.5);
  });
  it('capacità: posti pallet L1 12 e L3 124, ufficio, sedi massime', () => {
    expect([warehousePallets(reg, 1), warehousePallets(reg, 3)]).toEqual([12, 124]);
    expect(maxSites(reg, 1, 1)).toBe(1);
    expect(maxSites(reg, 1, 3)).toBe(1); // HQ limitato dal livello giocatore
    expect(maxSites(reg, 20, 3)).toBe(3);
    expect(unlockedLevels(reg, 1)).toEqual({ production: 1, warehouse: 1, office: 1 });
    expect(unlockedLevels(reg, 12)).toEqual({ production: 3, warehouse: 3, office: 2 });
  });
  it('affitto: canone 6% del valore completo, deposito 25% del canone, minimo 4 annate, preavviso 1', () => {
    const r = rentQuote(reg, 1);
    expect([n(r.rentEurSeason), n(r.depositEur), n(r.upfrontEur), r.minAnnate, r.noticeAnnate]).toEqual([10350.75, 2587.69, 12938.44, 4, 1]);
  });
  it('ampliamento: premio × differenza (costruzione + terreno) + differenza allestimento, un livello, ore reali dal registro', () => {
    const q = expansionQuote(reg, 'production', 1, 2);
    expect([n(q.landEur), n(q.buildingEur), n(q.totalEur), q.durationH]).toEqual([11250, 135000, 146250, 24]);
    const w = expansionQuote(reg, 'warehouse', 1, 2); // Δcostruzione 17.500 + Δterreno 2.500 → ×1,2; Δallestimento 5.800
    expect(n(w.totalEur)).toBe(24000 + 5800);
    expect(() => expansionQuote(reg, 'production', 1, 3)).toThrow(/un livello/);
  });
});

describe('M04-S02 macchinari, silos, inox, usura (Master §6, §16; P0-05…P0-07, P0-23)', () => {
  it('costo fisico cumulativo, upgrade a differenza, nessun secondo moltiplicatore', () => {
    expect(n(machineTechnicalCost(reg, 'FR', 1))).toBe(100000);
    expect(n(machineTechnicalCost(reg, 'FR', 2))).toBe(235000);
    expect(n(machineUpgradeCost(reg, 'FR', 2))).toBe(135000);
    expect(n(machineTechnicalCost(reg, 'FR', 3))).toBeCloseTo(100000 * (1 + 1.35 + 1.35 ** 2), 2);
  });
  it('ingombri: FR tabellato, secondarie interpolate tra anchor', () => {
    expect(n(machineArea(reg, 'FR', 4))).toBe(200);
    expect(n(machineArea(reg, 'ST', 2))).toBeCloseTo(10 + 40 / 3, 9);
    expect(n(machineArea(reg, 'IM', 1))).toBe(5);
  });
  it('premio storico exp(0,025·count^1,6); primo acquisto senza premio; NPC 1/4/7/10 con sblocchi', () => {
    expect(n(historicalPremium(reg, 0, 500))).toBe(1);
    expect(n(historicalPremium(reg, 500, 500))).toBeCloseTo(Math.exp(0.025), 12);
    expect(n(machinePurchaseQuote(reg, 'FR', 1, 1000).totalEur)).toBeCloseTo(100000 * Math.exp(0.025 * 2 ** 1.6), 2);
    expect(npcOffer(reg, 1, 1)).toEqual({ direct: true, unlocked: true, requiredPlayerLevel: 1, installH: 0 });
    expect(npcOffer(reg, 4, 9)).toMatchObject({ direct: true, unlocked: false, requiredPlayerLevel: 10, installH: 8 });
    expect(npcOffer(reg, 2, 50).direct).toBe(false);
    expect(slotLimits(reg, 1)).toEqual({ perFamily: 1, maxMachineLevel: 2 });
  });
  it('capacità operativa per ora reale: nominale × compressione × turno/24; condizione e struttura riducono', () => {
    const full = machineRatePerRealH(reg, clock, 'FR', 1);
    expect(n(full)).toBeCloseTo(500 * clock.compression.toNumber() * 16 / 24, 6);
    expect(n(machineRatePerRealH(reg, clock, 'FR', 1, 20))).toBeCloseTo(n(full) * 0.5, 6);
    expect(n(structuralCapacityFactor(reg, 1))).toBe(0);
    expect(n(structuralCapacityFactor(reg, 0.9))).toBeCloseTo(0.98, 12);
  });
  it('P0-06: upgrade moltiplica l\'usura strutturale per 0,80 (non −20 punti)', () => {
    expect(n(structuralAfterUpgrade(reg, 1000))).toBe(800);
    expect(n(structuralAfterUpgrade(reg, structuralAfterUpgrade(reg, 1000)))).toBe(640);
  });
  it('P0-07/P0-23: revisione al livello massimo, costo 30% del tecnico, recupero 25% del consumato, una sola volta', () => {
    const q = revisionQuote(reg, { family: 'FR', level: 10, usedH: 20000, revisions: 0 });
    expect(q.blocked).toBeNull();
    expect(n(q.costEur)).toBeCloseTo(n(machineTechnicalCost(reg, 'FR', 10)) * 0.3, 2);
    expect(n(q.usedAfterH)).toBe(15000);
    expect(revisionQuote(reg, { family: 'FR', level: 10, usedH: 15000, revisions: 1 }).blocked).toMatch(/massimo 1/);
    expect(revisionQuote(reg, { family: 'FR', level: 9, usedH: 15000, revisions: 0 }).blocked).toMatch(/livello massimo/);
    expect(revisionQuote(reg, { family: 'FR', level: 10, usedH: 40000, revisions: 0 }).blocked).toMatch(/fine vita/);
  });
  it('silos: blocco di 6 vasche neutre, interrato con fattore e quota d\'accesso; upgrade a differenza; predisposizione 200 €/m²', () => {
    const b = siloBlockSpec(reg, 4);
    expect([b.tanks, n(b.totalKg), n(b.capexEur), n(b.surfaceM2), n(b.undergroundM2)]).toEqual([6, 48000, 42000, 122, 0]);
    const u = siloBlockSpec(reg, 4, true);
    expect([n(u.capexEur), n(u.surfaceM2), n(u.undergroundM2)]).toEqual([63000, 24.4, 55]);
    expect(n(siloUpgradeQuote(reg, 1, 2, false).costEur)).toBe(5000);
    expect(n(undergroundPrepCost(reg, 55))).toBe(11000);
    expect(undergroundGate(reg, { owned: true, playerLevel: 1, productionLevel: 1 })).toMatch(/livello giocatore 30/);
    expect(undergroundGate(reg, { owned: true, playerLevel: 30, productionLevel: 5 })).toMatch(/5000 m²/);
    expect(undergroundGate(reg, { owned: true, playerLevel: 30, productionLevel: 6 })).toBeNull();
    expect(undergroundGate(reg, { owned: false, playerLevel: 50, productionLevel: 10 })).toMatch(/proprietà/);
  });
  it('inox: capacità, costo e area dal livello', () => {
    const t = inoxSpec(reg, 3);
    expect([n(t.capacityL), n(t.capexEur), n(t.areaM2)]).toEqual([25000, 15000, 21]);
  });
});

describe('M04-S03 confezionamento e travaso (P0-03, P0-04)', () => {
  it('ripartizione 40% tempo / 60% massa: raddoppio della velocità → 80% del costo di processo', () => {
    expect(n(packProcessCostPerNet(reg, 1, 1))).toBe(1);
    expect(n(packProcessCostPerNet(reg, 1, 2))).toBeCloseTo(0.8, 12);
    expect(n(packProcessCostPerNet(reg, 1, 0.5))).toBeCloseTo(1.4, 12);
  });
  it('preventivo PK05 su IM1: materiali senza sconti presunti, processo, capacità, pallet fisici; la riduzione non tocca i materiali', () => {
    const q = packagingQuote(reg, clock, { formatId: 'PK05', netQty: 6000, family: 'IM', level: 1 });
    if (q.blocked) throw new Error(q.blocked);
    expect([n(q.units), n(q.cartons), n(q.pallets), n(q.fullPallets), n(q.partialUnits)]).toEqual([12000, 1000, 10, 10, 0]);
    expect([n(q.materials.packEur), n(q.materials.cartonEur), n(q.materials.palletEur)]).toEqual([4200, 200, 50]);
    // c_level IM1 = 0,12 × 1; speed 0,5 → 0,12·(0,6 + 0,4/0,5) = 0,168 €/L
    expect(n(q.process.perNet)).toBeCloseTo(0.168, 12);
    expect(n(q.process.totalEur)).toBe(1008);
    expect(n(q.ratePerRealH)).toBeCloseTo(100 * 0.5 * clock.compression.toNumber() * 8 / 24, 6);
    expect(packagingQuote(reg, clock, { formatId: 'PK08', netQty: 1000, family: 'IM', level: 1 }).blocked).toMatch(/travaso diretto/);
    expect(packagingQuote(reg, clock, { formatId: 'PK01', netQty: 100, family: 'IM', level: 1 }).blocked).toMatch(/CF/);
  });
  it('travaso diretto 0,01 €/kg olive e 0,01 €/L olio sulla quantità trasferita', () => {
    expect(n(transferProcessCost(reg, 'olives', 12345))).toBe(123.45);
    expect(n(transferProcessCost(reg, 'oil', 1000))).toBe(10);
  });
});

const base: OilAnalysis = { phenols: 400, oleic: 76, linoleic: 8, palmitic: 12, fruity: 6, bitter: 4, pungent: 5, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.13, deltaK: 0.004,
  defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
describe('M04 chimica dell\'olio e blend (Master §8)', () => {
  it('Q: sotto-punteggi e pesi calcolati a mano; classi EVO / vergine / lampante con tetti', () => {
    const r = oilQuality(reg, base);
    // acidity 98, pv 96 (interp 5→98, 8→94: 6 → 96,667), uv min(95, 95, 90) = 90, fenoli 70·0,9+30·400/600 = 83, acidi 85+15·(9,5/12)
    const exp = 0.15 * 98 + 0.1 * (98 - 4 / 3) + 0.15 * 90 + 0.1 * 83 + 0.1 * (85 + 15 * (76 / 8) / 12) + 0.15 * 90 + 0.15 * 90 + 0.1 * 100;
    expect(r.cls).toBe('EVO');
    expect(r.q).toBeCloseTo(exp, 9);
    expect(oilClass(reg, { ...base, acidity: 1.5 })).toBe('vergine');
    expect(oilQuality(reg, { ...base, acidity: 1.5 }).q).toBeLessThanOrEqual(79);
    expect(oilClass(reg, { ...base, acidity: 3 })).toBe('lampante');
    expect(oilClass(reg, { ...base, fruity: 0 })).toBe('lampante');
  });
  it('generazione del lotto deterministica per chiave; acidi grassi a somma 100', () => {
    const i = { lotKey: 'lot-1', cultivar: 'Coratina', health: 0.95, freshDecayPerH: 0.01, damageMultiplier: 1, waitingH: 6, millCondition: 1, maturity: 'optimal' as const };
    const a = generateOilLot(reg, i); const b = generateOilLot(reg, i);
    expect(a).toEqual(b);
    expect(a.oleic + a.linoleic + a.palmitic).toBeLessThan(100);
    expect(generateOilLot(reg, { ...i, lotKey: 'lot-2' })).not.toEqual(a);
    expect(generateOilLot(reg, { ...i, waitingH: 200 }).acidity).toBeGreaterThan(a.acidity);
  });
  it('conservazione: segmento deterministico, nessun cambiamento a tempo zero, ossidazione e difetti mai in calo', () => {
    expect(ageOil(reg, base, 0, 'inox_ordinary')).toEqual(base);
    const a = ageOil(reg, base, 168, 'inox_ordinary');
    expect(a.phenols).toBeLessThan(base.phenols);
    expect(a.oleic).toBe(base.oleic);
    expect(a.oxidation).toBeGreaterThan(base.oxidation);
    expect(ageOil(reg, base, 168, 'inox_climate').phenols).toBeGreaterThan(a.phenols);
  });
  const lot = (id: string, cultivar: string, a: OilAnalysis, cls: 'EVO' | 'vergine' = 'EVO', freeL = 1000): BlendLotInput =>
    ({ lotId: id, cultivar, analysis: a, cls, freeL, bookValueEur: freeL * 5, quantityL: freeL, isBlend: false, blocked: false, expiresAt: null });
  it('blend: media di massa, media di potenza su F/A/P, difetti massimi, fattore e incrementi, Q ricalcolata', () => {
    const b = { ...base, fruity: 4, bitter: 2, pungent: 3, defects: 0.2, phenols: 200 };
    const r = blendPreview(reg, [{ cultivar: 'Coratina', sharePct: 60 }, { cultivar: 'Leccino', sharePct: 40 }], [lot('a', 'Coratina', base), lot('b', 'Leccino', b)], 1000);
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.analysis.phenols).toBeCloseTo((0.6 * 400 + 0.4 * 200) * 0.99, 9);
    expect(r.analysis.fruity).toBeCloseTo(Math.pow(0.6 * 6 ** 1.15 + 0.4 * 4 ** 1.15, 1 / 1.15) * 0.99, 9);
    expect(r.analysis.bitter).toBeCloseTo(Math.pow(0.6 * 4 ** 1.35 + 0.4 * 2 ** 1.35, 1 / 1.35), 9);
    expect(r.analysis.defects).toBe(0.2);
    expect(r.analysis.pv).toBeCloseTo(6 + 0.15, 12);
    expect(r.analysis.oxidation).toBeCloseTo(0.105, 12);
    expect(r.q).toBeCloseTo(oilQuality(reg, r.analysis).q, 12); // mai media delle Q
    expect([r.outputL, r.lossL, r.serviceEur]).toEqual([998, 2, 30]);
    expect(r.consumption.map((c) => [c.lotId, c.liters])).toEqual([['a', 600], ['b', 400]]);
    expect(r.maxInputL).toBeCloseTo(1000 / 0.6, 9);
    expect(r.totalCostEur).toBeCloseTo(600 * 5 + 400 * 5 + 30, 9);
  });
  it('blend: un input vergine limita la classe; quote, numero di cultivar, ricorsione e lampante rifiutati', () => {
    const r = blendPreview(reg, [{ cultivar: 'Coratina', sharePct: 50 }, { cultivar: 'Leccino', sharePct: 50 }], [lot('a', 'Coratina', base), lot('b', 'Leccino', base, 'vergine')], 100);
    expect(r.ok && r.cls).toBe('vergine');
    const bad = (rec: Array<{ cultivar: string; sharePct: number }>, lots: BlendLotInput[]) => { const x = blendPreview(reg, rec, lots); return x.ok ? [] : x.errors.join(' | '); };
    expect(bad([{ cultivar: 'Coratina', sharePct: 100 }], [lot('a', 'Coratina', base)])).toMatch(/Da 2 a 3/);
    expect(bad([{ cultivar: 'Coratina', sharePct: 60 }, { cultivar: 'Leccino', sharePct: 30 }], [lot('a', 'Coratina', base), lot('b', 'Leccino', base)])).toMatch(/sommare 100/);
    expect(bad([{ cultivar: 'Coratina', sharePct: 60.5 }, { cultivar: 'Leccino', sharePct: 39.5 }], [lot('a', 'Coratina', base), lot('b', 'Leccino', base)])).toMatch(/intere/);
    expect(bad([{ cultivar: 'Coratina', sharePct: 60 }, { cultivar: 'Leccino', sharePct: 40 }], [lot('a', 'Coratina', base), { ...lot('b', 'Leccino', base), isBlend: true }])).toMatch(/ricorsivi/);
    expect(bad([{ cultivar: 'Coratina', sharePct: 60 }, { cultivar: 'Leccino', sharePct: 40 }], [lot('a', 'Coratina', base), { ...lot('b', 'Leccino', base), cls: 'lampante' }])).toMatch(/lampante/);
    expect(blendPreview(reg, [{ cultivar: 'Coratina', sharePct: 60 }, { cultivar: 'Leccino', sharePct: 40 }], [lot('a', 'Coratina', base), lot('b', 'Leccino', base)], 5000).ok).toBe(false);
  });
});
