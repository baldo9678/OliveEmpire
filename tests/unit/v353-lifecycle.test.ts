import { describe, expect, it } from 'vitest';
import { machineCategoryOf, machineEffects, nominalLife, restoreCost, usedQuote, wearPerWorkHour, wIncrement, wShareOf } from '@olive/simulation';

/** v3.5.3 consolidato §9 (confermato da v3.5.5 §6.6) — condizione C e vita strutturale W, motore puro. */
describe('ciclo di vita macchine (C4)', () => {
  it('categories and wear per work hour follow the season wear ÷ 60 normal hours', () => {
    expect(machineCategoryOf('decanter')).toBe('mill');
    expect(machineCategoryOf('calibrator')).toBe('table');
    expect(machineCategoryOf('bottler')).toBe('packaging');
    expect(machineCategoryOf('tractor_compact')).toBe('agricultural');
    expect(wearPerWorkHour('decanter')).toBeCloseTo(4 / 60, 9);
    expect(wearPerWorkHour('bottler')).toBeCloseTo(3 / 60, 9);
    expect(wearPerWorkHour('spreader')).toBeCloseTo(5 / 60, 9);
  });

  it('W counts processed tonnes on the mill, hours elsewhere, seasons for tanks/trucks/farm (A28)', () => {
    expect(nominalLife('decanter', 'M')).toEqual({ unit: 'tons', value: 5000 * 8000 / 1000 });
    expect(wIncrement('decanter', 'M', { processedKg: 40_000, hours: 8 })).toBeCloseTo(40 / 40_000, 9);
    expect(wIncrement('decanter', 'M', { hours: 8 })).toBe(0); // inattività o ore senza kg: W non cresce
    expect(wIncrement('calibrator', 'M', { hours: 10 })).toBeCloseTo(10 / 10_000, 9);
    expect(wIncrement('oil_silo', 'M', { hours: 10 })).toBe(0);
    expect(wShareOf('oil_silo', 'M', 0, 30)).toBeCloseTo(0.5, 9); // 60 annate
  });

  it('effects combine C and W; structural Q malus only on extraction machines; stop under 20% C or over 120% W (A29)', () => {
    expect(machineEffects('decanter', 100, 0)).toMatchObject({ capacity: 1, surcharge: 0, stopped: false, qMalus: 0, warn: false });
    const worn = machineEffects('decanter', 70, 1.0);
    expect(worn.capacity).toBeCloseTo(0.85 * 0.90, 9);
    expect(worn.surcharge).toBeCloseTo(0.10, 9);
    expect(worn.qMalus).toBeCloseTo(7, 9);
    expect(worn.warn).toBe(true);
    expect(machineEffects('malaxer', 100, 1.0).qMalus).toBe(0); // solo estrazione
    expect(machineEffects('decanter', 15, 0)).toMatchObject({ stopped: true, stopReason: 'condition', capacity: 0 });
    expect(machineEffects('decanter', 100, 1.2)).toMatchObject({ stopped: true, stopReason: 'structural', capacity: 0 });
  });

  it('restore cost is proportional to the missing points, W untouched; used value follows W, C and age (A30/A31)', () => {
    expect(restoreCost('decanter', 100_000, 60)).toBeCloseTo(100_000 * 0.015 * 40 / 4, 6);
    expect(restoreCost('decanter', 100_000, 100)).toBe(0);
    const q = usedQuote({ newPrice: 100_000, wShare: 0.2, condition: 90, ageSeasons: 3 });
    expect(q.value).toBeCloseTo(100_000 * 0.75 * 0.9 * 0.99 ** 3, 6);
    expect(q.npcBuys).toBeCloseTo(q.value * 0.8, 6);
    expect(q.resale).toBeGreaterThan(q.npcBuys); // vendere e ricomprare costa sempre qualcosa
    expect(usedQuote({ newPrice: 100_000, wShare: 1.25, condition: 90, ageSeasons: 3 })).toMatchObject({ value: 0, scrapOnly: true });
  });
});
