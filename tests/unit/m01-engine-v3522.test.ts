import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE_PATH, PendingParameterError, createRegistry, loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import {
  BARRIER_EVENTS_V3522, EVENT_ORDER_V3522, HOURS_PER_DAY, agriWorkHPerDay, clockModel, completedBatches, continuousEndAt, cultivarCalendar,
  cumulativeOutput, effectiveRatePerRealH, emptyReturnSchedule, eventSpec, industrialShiftHPerDay, inWindow, openFertilizerPasses,
  operationalWindows, phaseAt, realHToWorkH, referenceCampaignOutput, seasonBounds, seasonPosition, shiftFraction, tickBoundaries, tickDelta,
  workHToRealH,
} from '@olive/simulation/v3522';

/**
 * M01-c — motore temporale v3.5.22 (Master §2). I valori attesi sono derivati dal registro con le formule del
 * Master, non copiati: se il Balance cambia, i test verificano ancora le regole.
 */
const reg = loadBalance();
const clock = clockModel(reg);
const epoch = new Date('2026-11-30T00:00:00.000Z'); // lunedì
const H = 3_600_000;
const p = <T>(path: string) => reg.param<T>(path);

describe('M01-c: annata e orologio server UTC', () => {
  it('compressione unica = biological_days × 24 / season_real_h; mese simulato = annata / 12', () => {
    expect(clock.seasonSeconds).toBe(p<number>('clock.season_real_h') * 3600);
    expect(clock.compression.eq(D(p<number>('clock.biological_days')).times(24).div(p<number>('clock.season_real_h')))).toBe(true);
    expect(clock.monthRealH.times(12).eq(p<number>('clock.season_real_h'))).toBe(true);
  });
  it('annata = floor((now − epoch)/season_seconds) + 1, con ore trascorse frazionarie', () => {
    const at = new Date(epoch.getTime() + 1.5 * clock.seasonSeconds * 1000);
    const pos = seasonPosition(clock, epoch, at);
    expect(pos.season).toBe(2);
    expect(pos.elapsedH.eq(D(clock.seasonRealH).div(2))).toBe(true);
    expect(pos.startsAt).toEqual(seasonBounds(clock, epoch, 2).startsAt);
    expect(seasonPosition(clock, epoch, seasonBounds(clock, epoch, 3).startsAt).season).toBe(3);
  });
  it('epoch non lunedì 00:00 UTC o istante precedente: errore esplicito', () => {
    expect(() => seasonPosition(clock, new Date('2026-12-01T00:00:00Z'), epoch)).toThrow(/lunedì/);
    expect(() => seasonPosition(clock, epoch, new Date(epoch.getTime() - 1))).toThrow(/precedente/);
    expect(() => seasonBounds(clock, epoch, 0)).toThrow();
  });
});

describe('M01-c: capacità e conversione tra ore operative e reali (una sola volta)', () => {
  it('capacità per ora reale = nominale × compressione × ore operative/24', () => {
    const work = agriWorkHPerDay(reg, 'agriculture');
    expect(work).toBe(p('clock.agri_work_h_day'));
    expect(agriWorkHPerDay(reg, 'harvest')).toBe(p('clock.harvest_work_h_day'));
    const r = effectiveRatePerRealH(clock, 1000, work);
    expect(r.eq(D(1000).times(clock.compression).times(work).div(HOURS_PER_DAY))).toBe(true);
    expect(effectiveRatePerRealH(clock, 1000, work, '0.5').eq(r.div(2))).toBe(true);
  });
  it('ore operative ↔ ore reali sono inverse: nessuna doppia compressione', () => {
    const work = p<number>('clock.harvest_work_h_day');
    for (const w of ['1', '37.5', '1200']) expect(realHToWorkH(clock, workHToRealH(clock, w, work), work).toDecimalPlaces(18).eq(w)).toBe(true);
    // Output in T ore reali = capacità effettiva × T = nominale × ore operative disponibili in T.
    const T = 10;
    expect(effectiveRatePerRealH(clock, 500, work).times(T).toDecimalPlaces(18).eq(realHToWorkH(clock, T, work).times(500).toDecimalPlaces(18))).toBe(true);
  });
  it('giornata operativa fuori dominio: errore', () => {
    expect(() => shiftFraction(0)).toThrow();
    expect(() => shiftFraction(25)).toThrow();
    expect(shiftFraction(24).eq(1)).toBe(true);
  });
  it('turni industriali: FR/CR stagionali per livello, altre famiglie ordinari (indice livello − 1)', () => {
    const L = p<number>('industry.level_count');
    for (let lv = 1; lv <= L; lv++) {
      expect(industrialShiftHPerDay(reg, 'FR', lv)).toBe(p(`clock.industrial_campaign_shift_by_level[${lv - 1}]`));
      expect(industrialShiftHPerDay(reg, 'CR', lv)).toBe(p(`clock.industrial_campaign_shift_by_level[${lv - 1}]`));
      expect(industrialShiftHPerDay(reg, 'IM', lv)).toBe(p(`clock.industrial_regular_shift_by_level[${lv - 1}]`));
    }
    expect(() => industrialShiftHPerDay(reg, 'FR', 0)).toThrow();
    expect(() => industrialShiftHPerDay(reg, 'FR', L + 1)).toThrow();
    expect(() => industrialShiftHPerDay(reg, 'XX', 1)).toThrow(/inesistente/);
  });
  it('campagna di riferimento: ritmo per ora reale × industrial_campaign_h (solo preventivi)', () => {
    const rate = effectiveRatePerRealH(clock, p<number>('industry.machines.FR.nominal_capacity[0]'), industrialShiftHPerDay(reg, 'FR', 1));
    expect(referenceCampaignOutput(reg, clock, rate).eq(rate.times(p<number>('clock.industrial_campaign_h')))).toBe(true);
  });
  it('resi vuoti: giovedì 20:00 UTC (P0-20, 3.5.22.5)', () => {
    expect(emptyReturnSchedule(reg)).toEqual({ weekday: 'Thursday', utcHour: 20 });
  });
});

describe('M01-c: calendario fenologico per cultivar (DEC-011: offset fioritura/raccolta recuperati)', () => {
  const base = (k: string) => p<[number, number]>(`agriculture.phenology.${k}`);
  it('cultivar con offset nullo: finestre identiche al calendario di base', () => {
    const cal = cultivarCalendar(reg, 'Nocellara');
    expect(cal.offset).toEqual({ flowerH: 0, harvestH: 0 });
    expect([cal.phases.flower.startH.toNumber(), cal.phases.flower.endH.toNumber()]).toEqual(base('flower_h'));
    expect([cal.harvest.oil.startH.toNumber(), cal.harvest.oil.endH.toNumber()]).toEqual(base('harvest_oil_h'));
    expect(cal.harvest.table).not.toBeNull();
  });
  it('ogni cultivar del registro: raccolta traslata dell\'offset raccolta e troncata; fasi biologiche invariate', () => {
    for (const c of Object.keys(reg.document.cultivars)) {
      const [, r] = p<[number, number]>(`agriculture.phenology_offsets.${c}`);
      const cal = cultivarCalendar(reg, c);
      expect(cal.harvest.oil.startH.toNumber()).toBe(Math.max(0, base('harvest_oil_h')[0] + r));
      expect(cal.harvest.oil.endH.toNumber()).toBe(Math.min(clock.seasonRealH, base('harvest_oil_h')[1] + r));
      expect([cal.phases.flower.startH.toNumber(), cal.phases.flower.endH.toNumber()]).toEqual(base('flower_h'));
      expect(cal.phases.mature.endH.gt(cal.phases.mature.startH)).toBe(true);
      // Finestra mensa solo per cultivar con uso mensa nel registro.
      expect(cal.harvest.table === null).toBe(reg.optional(`cultivars.${c}.q_table`) === null);
    }
  });
  it('finestre oltre la fine annata: troncate a season_real_h e segnalate, mai riportate (fonte agri_jobs.shift_window)', () => {
    const cal = cultivarCalendar(reg, 'Coratina');
    expect([cal.harvest.oil.startH.toNumber(), cal.harvest.oil.endH.toNumber()]).toEqual([128, 168]);
    expect([cal.harvest.table, cal.truncatedAtSeasonEnd]).toEqual([null, ['harvest_oil']]);
  });
  it('fase alla data e finestre [inizio, fine)', () => {
    const cal = cultivarCalendar(reg, 'Nocellara');
    const [fs, fe] = base('flower_h');
    expect(phaseAt(cal, fs)).toBe('flower');
    expect(phaseAt(cal, D(fe).minus('0.001'))).toBe('flower');
    expect(phaseAt(cal, fe)).not.toBe('flower');
    expect(inWindow(cal.harvest.oil, base('harvest_oil_h')[1])).toBe(false);
  });
  it('offset che invertono una finestra: errore esplicito', () => {
    const d = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    d.agriculture.phenology_offsets.Nocellara = [0, 200];
    expect(() => cultivarCalendar(createRegistry(d), 'Nocellara')).toThrow(/vuota o invertita/);
    expect(() => cultivarCalendar(reg, 'Ogliarola')).toThrow(/inesistente/);
  });
});

describe('M01-c: finestre operative agricole', () => {
  const ow = operationalWindows(reg);
  it('fitosanitari, lavorazioni e passaggi di concimazione dal registro (non traslati)', () => {
    expect(ow.phytosanitary.length).toBe(p<unknown[]>('agriculture.phenology.fito_h').length);
    expect(ow.tillage.length).toBe(p<unknown[]>('agriculture.phenology.till_h').length);
    expect(ow.fertilizerPasses.length).toBe(p<unknown[]>('agriculture.fertilizer_passes').length);
  });
  it('quote annue per concime sommano a 1; passaggi aperti ordinati per scadenza', () => {
    const skus = new Set(ow.fertilizerPasses.map((x) => x.sku));
    for (const s of skus) expect(ow.fertilizerPasses.filter((x) => x.sku === s).reduce((a, x) => a.plus(x.annualShare), D(0)).eq(1)).toBe(true);
    for (let h = 0; h < clock.seasonRealH; h += 1) {
      const open = openFertilizerPasses(ow, h);
      for (let i = 1; i < open.length; i++) expect(open[i]!.window.endH.gte(open[i - 1]!.window.endH)).toBe(true);
      for (const x of open) expect(inWindow(x.window, h)).toBe(true);
    }
  });
});

describe('M01-c: output progressivo e tick', () => {
  const tick = p<number>('clock.production_tick_min');
  const job = { startAt: epoch, ratePerRealH: D('1234.5678'), totalQty: D('10000') };
  it('fine al secondo per eccesso; cumulato limitato al totale; zero prima dell\'inizio', () => {
    const end = continuousEndAt(job);
    expect(end.getTime() % 1000).toBe(0);
    expect(cumulativeOutput(job, end).eq(job.totalQty)).toBe(true);
    expect(cumulativeOutput(job, new Date(end.getTime() - 1000)).lt(job.totalQty)).toBe(true);
    expect(cumulativeOutput(job, new Date(epoch.getTime() - 1)).eq(0)).toBe(true);
  });
  it('tick ogni production_tick_min con ultimo intervallo parziale; somma dei delta = totale esatto', () => {
    const end = continuousEndAt(job);
    const ticks = tickBoundaries(epoch, end, tick);
    expect(ticks[ticks.length - 1]).toEqual(end);
    expect(ticks.length).toBe(Math.ceil((end.getTime() - epoch.getTime()) / (tick * 60_000)));
    let produced = D(0);
    for (const t of ticks) produced = produced.plus(tickDelta(job, t, produced));
    expect(produced.eq(job.totalQty)).toBe(true);
    // Replay allo stesso istante: nessun output aggiuntivo.
    expect(tickDelta(job, end, produced).eq(0)).toBe(true);
  });
  it('ritmo nullo o tick non valido: errore', () => {
    expect(() => continuousEndAt({ ...job, ratePerRealH: 0 })).toThrow();
    expect(() => tickBoundaries(epoch, new Date(epoch.getTime() + H), 0)).toThrow();
  });
  it('lotti discreti (ST): solo lotti completi, più cicli nello stesso intervallo', () => {
    const b = p<number>('industry.st_batch_work_h');
    expect(completedBatches(D(b).times(3).plus('0.1'), b)).toBe(3);
    expect(completedBatches(D(b).minus('0.1'), b)).toBe(0);
    expect(completedBatches(0, b)).toBe(0);
  });
});

describe('M01-c: ordine degli eventi a parità di istante (Master §2)', () => {
  it('output e completamenti < pagamenti < chiusura annata < apertura < nuove partenze', () => {
    const o = EVENT_ORDER_V3522;
    for (const t of ['OPERATION_OUTPUT_TICK', 'OPERATION_COMPLETE', 'FERMENTATION_COMPLETE', 'CONTRACT_DELIVERY', 'CONTAINER_RETURN'] as const) {
      expect(o[t]).toBeLessThan(o.INVOICE_DUE);
    }
    expect(o.OPERATION_OUTPUT_TICK).toBeLessThan(o.OPERATION_COMPLETE);
    expect(Math.max(o.INVOICE_DUE, o.LOAN_PAYMENT, o.AUCTION_CLOSE)).toBeLessThan(o.SEASON_CLOSE);
    expect(o.SEASON_CLOSE).toBeLessThan(o.SEASON_OPEN);
    expect(o.SEASON_OPEN).toBeLessThan(o.SCHEDULED_START);
    expect(BARRIER_EVENTS_V3522).toEqual(['SEASON_CLOSE', 'SEASON_OPEN']);
    expect(eventSpec('SEASON_CLOSE')).toEqual({ priority: o.SEASON_CLOSE, isBarrier: true, suspendable: false });
  });
  it('tutti i tipi elencati dal Master §2 sono presenti', () => {
    for (const t of ['AGRICULTURE_UPDATE', 'WEATHER_UPDATE', 'OPERATION_OUTPUT_TICK', 'OPERATION_COMPLETE', 'FERMENTATION_COMPLETE', 'MARKET_PRICE_UPDATE',
      'NPC_DECISION', 'NPC_DEMAND_UPDATE', 'CONTRACT_DELIVERY', 'INVOICE_DUE', 'LOAN_PAYMENT', 'SEASON_CLOSE', 'SCHEDULED_START', 'AUCTION_CLOSE',
      'VACATION_START', 'VACATION_END', 'CONTAINER_RETURN']) expect(EVENT_ORDER_V3522).toHaveProperty(t);
  });
});
