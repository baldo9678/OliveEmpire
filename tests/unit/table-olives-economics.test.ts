import { describe, expect, it } from 'vitest';
import { drumSpec, freshMarket, machineSpec, manualWork, processes, washing } from '@olive/balance';
import {
  cleaningCost, containerOperatingFactor, containerPhaseCost, fundamentalPrice, loadCostPerKg, manualPackingCost, manualPackingRate, pittedYield, schiacciateYield,
  tableOliveYield, installationOf,
} from '@olive/simulation';

/**
 * v3.1 §9 test 10 — simulazione di 20 annate su domanda condivisa con tre profili: piccoli produttori
 * manuali (fusti + banco), trasformatori industriali (silos + riempitrice), integratori commerciali
 * (silos + vaschette retail). Modello di costo puro sul catalogo 2.9.0: investimenti, costi unitari,
 * saturazione, patrimonio e margini. Nessun bilanciamento è dichiarato qui: si verificano solo i
 * principi del §1 (ingresso facilitato dal manuale, industriale conveniente a grandi volumi).
 */
const WAGE = 100;
const SEASON_HOURS = 168;
/** Cicli per annata di un contenitore: carico + 2 h + 24 h + conservazione e prelievo (proposta del modello: un ciclo al giorno). */
const CYCLES = 6;
const n = (x: { toNumber(): number } | number) => (typeof x === 'number' ? x : x.toNumber());

interface Profile { name: string; freshKgPerSeason: number; kind: 'manual' | 'industrial' | 'integrator' }
function simulate(p: Profile) {
  const fresh = p.freshKgPerSeason;
  const whole = fresh * tableOliveYield();
  const tankSize = p.kind === 'manual' ? null : fresh / CYCLES > 10000 ? 'L' : fresh / CYCLES > 2000 ? 'M' : 'S';
  const tank = tankSize ? machineSpec('fiberglass_tank', tankSize)! : null;
  const drum = drumSpec(200)!;
  // Contenitori per ciclo e investimento iniziale (prezzo + installazione).
  const capex: Record<string, number> = {};
  let containers = 0;
  if (tank) {
    containers = Math.ceil(fresh / CYCLES / tank.capacity);
    capex.silos = containers * (Number(tank.price) + Number(installationOf(tank.code, tank.kind, tank.size, tank.price).cost));
  } else {
    containers = Math.ceil(fresh / CYCLES / drum.usefulKg);
    capex.fusti = containers * Number(drum.price);
  }
  const factor = tank ? containerOperatingFactor('tank', tankSize!) : containerOperatingFactor('drum', '200');
  // Fasi: carico (lavaggio una volta + movimentazione), deamarizzazione, maturazione nello stesso contenitore, pulizia.
  const load = n(loadCostPerKg({ fresh: true, factor, wageIndex: WAGE }).total) * fresh;
  const deb = n(containerPhaseCost('debittering', { freshBasisKg: fresh, factor, wageIndex: WAGE }).total);
  const fer = n(containerPhaseCost('fermentation', { freshBasisKg: fresh, factor, wageIndex: WAGE }).total);
  const clean = n(cleaningCost(tank ? 'tank' : 'drum', tank ? tankSize! : '200', WAGE).total) * containers * CYCLES;
  const calibration = fresh * (Number(processes.calibration.labor) + Number(processes.calibration.other));
  // Vendita in fusti da 200 kg (140 kg sgocciolati): il fusto parte con la merce.
  const drumsSold = Math.floor(whole / drum.usefulKg);
  const drumCost = drumsSold * Number(drum.price);
  let packing = 0; let stationHours = 0;
  if (p.kind === 'manual') {
    const rate = manualPackingRate('drum', 200)!;
    const c = manualPackingCost(drumsSold, rate.unitsPerHour, WAGE);
    packing = n(c.labor); stationHours = c.hours;
    capex.banchi = Math.max(1, Math.ceil(stationHours / SEASON_HOURS)) * Number(machineSpec('manual_bulk_station')!.price);
  } else {
    const filler = machineSpec('olive_drum_filler', whole / SEASON_HOURS > 2500 ? 'M' : 'S')!;
    capex.riempitrice = Number(filler.price) * (1 + Number(installationOf(filler.code, filler.kind, filler.size, filler.price).cost) / Number(filler.price));
    packing = drumsSold * (Number(processes.olive_drumming.labor) + Number(processes.olive_drumming.other)) * Number(filler.costFactor) + CYCLES * Number(filler.startupCost);
    if (p.kind === 'integrator') {
      const sealer = machineSpec('retail_tray_sealer', 'M')!;
      capex.vaschette = Number(sealer.price) * 1.08;
    }
  }
  const depreciation = (capex.silos ?? 0) / 15 + (capex.riempitrice ?? 0) / 12 + (capex.vaschette ?? 0) / 12 + (capex.banchi ?? 0) / 12;
  const processing = calibration + load + deb + fer + clean + packing;
  const unitCostPerKg = (processing + depreciation) / whole;
  // v3.5.1 §6.1: il fresco da mensa ha un solo prezzo primario, indipendente dal calibro.
  const olives = fresh * Number(freshMarket.categories.find((c) => c.code === 'table')!.basePrice);
  return { capex: Object.values(capex).reduce((s, x) => s + x, 0), capexBy: capex, processing, depreciation, drumCost, olives, whole, drumsSold, unitCostPerKg,
    saturation: p.kind === 'manual' ? stationHours / (SEASON_HOURS * Math.max(1, Math.ceil(stationHours / SEASON_HOURS))) : fresh / (CYCLES * containers * tank!.capacity) };
}

describe('v3.1 test 10 — 20 annate di produttori manuali, trasformatori industriali e integratori su domanda condivisa', () => {
  it('the treatment chain keeps the documented yields and the €170/t historic reference on the M tank', () => {
    expect(1000 * tableOliveYield()).toBeCloseTo(850, 6);
    expect(1000 * schiacciateYield()).toBeCloseTo(833, 6);
    expect(1000 * pittedYield()).toBeCloseTo(697, 6);
    const m = containerOperatingFactor('tank', 'M');
    const total = 1000 * (Number(processes.calibration.labor) + Number(processes.calibration.other))
      + 1000 * (Number(washing.labor) + Number(washing.other))
      + n(containerPhaseCost('debittering', { freshBasisKg: 1000, factor: m, wageIndex: 100 }).total)
      + n(containerPhaseCost('fermentation', { freshBasisKg: 1000, factor: m, wageIndex: 100 }).total);
    expect(total).toBeCloseTo(170, 6);
    // Banco manuale: 20 secchielli da 15 kg = 20/35 h, €11,43 (§9 test 6).
    expect(n(manualPackingCost(20, manualPackingRate('bucket', 15)!.unitsPerHour, 100).labor)).toBeCloseTo(11.43, 2);
    expect(Number(manualWork.hourlyRate)).toBe(20);
  });

  it('manual entry needs far less capital and is cheaper at small volumes; industrial processing wins at large volumes; shared demand is never exceeded', () => {
    const demandKg = 600_000; // sgocciolato richiesto dal mercato in un'annata (domanda condivisa, ipotesi del modello)
    const profiles: Profile[] = [
      ...Array.from({ length: 10 }, (_, i) => ({ name: `artigiano ${i + 1}`, freshKgPerSeason: 5_000, kind: 'manual' as const })),
      { name: 'trasformatore', freshKgPerSeason: 400_000, kind: 'industrial' },
      { name: 'integratore', freshKgPerSeason: 200_000, kind: 'integrator' },
    ];
    const price = fundamentalPrice('olive_sivigliana:giants').toNumber();
    const rows = profiles.map((p) => ({ p, s: simulate(p) }));
    const supply = rows.reduce((t, r) => t + r.s.whole, 0);
    const share = Math.min(1, demandKg / supply); // domanda condivisa ripartita sull'offerta
    const report: Array<Record<string, string | number>> = [];
    for (const { p, s } of rows) {
      let equity = 100_000 - s.capex;
      let cumulative = 0;
      for (let season = 1; season <= 20; season++) {
        const revenue = s.whole * share * price;
        const margin = revenue - s.processing * share - s.olives * share - s.drumCost * share - s.depreciation;
        cumulative += margin;
        equity += margin + s.depreciation; // ammortamento: costo non monetario, il valore resta nei cespiti fino a fine vita
      }
      if (!p.name.startsWith('artigiano') || p.name === 'artigiano 1') {
        report.push({ profilo: p.name, investimento: Math.round(s.capex), 'costo €/kg': s.unitCostPerKg.toFixed(3), saturazione: `${Math.round(s.saturation * 100)}%`,
          'margine 20 annate': Math.round(cumulative), patrimonio: Math.round(equity) });
      }
      expect(Number.isFinite(equity)).toBe(true);
    }
    console.table(report);
    const small = simulate({ name: 'piccolo manuale', freshKgPerSeason: 5_000, kind: 'manual' });
    const smallIndustrial = simulate({ name: 'piccolo industriale', freshKgPerSeason: 5_000, kind: 'industrial' });
    const big = simulate({ name: 'grande industriale', freshKgPerSeason: 400_000, kind: 'industrial' });
    const bigManual = simulate({ name: 'grande manuale', freshKgPerSeason: 400_000, kind: 'manual' });
    // Ingresso: il manuale richiede meno capitale e costa meno per kg a piccoli volumi.
    expect(small.capex).toBeLessThan(smallIndustrial.capex);
    expect(small.unitCostPerKg).toBeLessThan(smallIndustrial.unitCostPerKg);
    // Scala: l'industriale (silos grandi, riempitrice) ha costo unitario più basso del manuale a grandi volumi.
    expect(big.unitCostPerKg).toBeLessThan(bigManual.unitCostPerKg);
    expect(share).toBeLessThanOrEqual(1);
    expect(supply * share).toBeLessThanOrEqual(demandKg + 1e-6);
  });
});
