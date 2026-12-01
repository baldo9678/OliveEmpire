import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, type Decimal, type DecimalLike } from '../money';

/**
 * M01-c — Motore temporale v3.5.22 (Master §2). Funzioni pure: ogni grandezza viene dal registro `balance.clock`.
 * Tre scale distinte e mai confuse:
 *  - ore reali (`*_h`, `real_h`): tempo del server UTC;
 *  - ore operative simulate (`work_h`): capacità nominali e lavori;
 *  - annate: `season_real_h` ore reali ciascuna.
 * La compressione si applica una sola volta, qui; i processi già espressi in ore reali non si comprimono.
 */

const MS_H = 3_600_000;
/** Mesi dell'anno: costante di calendario (Master §2 «durata annata divisa per i mesi dell'anno»), non un parametro di gioco. */
export const MONTHS_PER_YEAR = 12;
/** Ore di un giorno: conversione dimensionale. */
export const HOURS_PER_DAY = 24;

export interface ClockModel {
  seasonRealH: number;
  seasonSeconds: number;
  biologicalDays: number;
  /** Ore simulate per ora reale = biological_days × 24 / season_real_h. */
  compression: Decimal;
  /** Ore reali di un mese simulato. */
  monthRealH: Decimal;
  productionTickMin: number;
}

export function clockModel(reg: BalanceRegistry): ClockModel {
  const seasonRealH = reg.param<number>('clock.season_real_h');
  const biologicalDays = reg.param<number>('clock.biological_days');
  return {
    seasonRealH,
    seasonSeconds: seasonRealH * 3600,
    biologicalDays,
    compression: D(biologicalDays).times(HOURS_PER_DAY).div(seasonRealH),
    monthRealH: D(seasonRealH).div(MONTHS_PER_YEAR),
    productionTickMin: reg.param<number>('clock.production_tick_min'),
  };
}

export interface SeasonPosition {
  /** Annata 1-based: floor((now − epoch)/season_seconds) + 1. */
  season: number;
  /** Ore reali trascorse dall'inizio dell'annata (frazionarie). */
  elapsedH: Decimal;
  startsAt: Date;
  endsAt: Date;
}

/** Epoch allineata al lunedì 00:00 UTC (Master §2). */
export function isMondayUtcMidnight(d: Date): boolean {
  return d.getUTCDay() === 1 && d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
}

export function seasonPosition(clock: ClockModel, epoch: Date, now: Date): SeasonPosition {
  if (!isMondayUtcMidnight(epoch)) throw new Error('Epoch non allineata al lunedì 00:00 UTC');
  const delta = now.getTime() - epoch.getTime();
  if (delta < 0) throw new Error('Istante precedente all\'epoch del mondo');
  const seasonMs = clock.seasonSeconds * 1000;
  const index = Math.floor(delta / seasonMs);
  const startsAt = new Date(epoch.getTime() + index * seasonMs);
  return { season: index + 1, elapsedH: D(delta - index * seasonMs).div(MS_H), startsAt, endsAt: new Date(startsAt.getTime() + seasonMs) };
}

export function seasonBounds(clock: ClockModel, epoch: Date, season: number): { startsAt: Date; endsAt: Date } {
  if (!Number.isInteger(season) || season < 1) throw new Error(`Annata non valida: ${season}`);
  const seasonMs = clock.seasonSeconds * 1000;
  const startsAt = new Date(epoch.getTime() + (season - 1) * seasonMs);
  return { startsAt, endsAt: new Date(startsAt.getTime() + seasonMs) };
}

/**
 * Frazione di giornata operativa: ore operative al giorno / 24. Le giornate configurate sono
 * `agri_work_h_day`, `harvest_work_h_day` o i turni industriali per livello.
 */
export function shiftFraction(workHPerDay: DecimalLike): Decimal {
  const w = D(workHPerDay);
  if (w.lte(0) || w.gt(HOURS_PER_DAY)) throw new Error(`Ore operative giornaliere fuori dominio: ${w.toString()}`);
  return w.div(HOURS_PER_DAY);
}

/**
 * Capacità effettiva per ora reale = capacità nominale per ora operativa simulata × compressione × ore operative/24
 * (Master §2). Vale per agricoltura e industria. Fattori di condizione/R&D sono moltiplicatori forniti dal chiamante.
 */
export function effectiveRatePerRealH(clock: ClockModel, nominalPerWorkH: DecimalLike, workHPerDay: DecimalLike, factor: DecimalLike = 1): Decimal {
  const n = D(nominalPerWorkH);
  if (n.lt(0)) throw new Error('Capacità nominale negativa');
  return n.times(clock.compression).times(shiftFraction(workHPerDay)).times(factor);
}

/** Ore reali necessarie per `workH` ore operative simulate con la giornata indicata. */
export function workHToRealH(clock: ClockModel, workH: DecimalLike, workHPerDay: DecimalLike): Decimal {
  return D(workH).div(clock.compression.times(shiftFraction(workHPerDay)));
}

/** Ore operative simulate disponibili in `realH` ore reali con la giornata indicata. */
export function realHToWorkH(clock: ClockModel, realH: DecimalLike, workHPerDay: DecimalLike): Decimal {
  return D(realH).times(clock.compression).times(shiftFraction(workHPerDay));
}

export type WorkDayKind = 'agriculture' | 'harvest';
/** Giornata operativa agricola o di raccolta dal registro. */
export function agriWorkHPerDay(reg: BalanceRegistry, kind: WorkDayKind): number {
  return reg.param<number>(kind === 'harvest' ? 'clock.harvest_work_h_day' : 'clock.agri_work_h_day');
}

/** Famiglie industriali a turni stagionali (Master §6: «FR/CR usano turni stagionali per livello»). */
export const SEASONAL_SHIFT_FAMILIES: readonly string[] = ['FR', 'CR'];

/**
 * Ore operative giornaliere di una macchina industriale al livello indicato (1-based, indice `level − 1`).
 * FR/CR: `industrial_campaign_shift_by_level`; secondarie e confezionamento: `industrial_regular_shift_by_level`.
 */
export function industrialShiftHPerDay(reg: BalanceRegistry, family: string, level: number): number {
  const max = reg.param<number>('industry.level_count');
  if (!Number.isInteger(level) || level < 1 || level > max) throw new Error(`Livello ${level} fuori da 1…${max}`);
  if (reg.optional(`industry.machines.${family}`) === null) throw new Error(`Famiglia ${family} inesistente`);
  const key = SEASONAL_SHIFT_FAMILIES.includes(family) ? 'clock.industrial_campaign_shift_by_level' : 'clock.industrial_regular_shift_by_level';
  return reg.param<number>(`${key}[${level - 1}]`);
}

/**
 * Output della campagna di riferimento (solo preventivi e stress, Master §6: «Campagna di riferimento solo per
 * preventivi/stress, non inventario»): ritmo effettivo per ora reale × `clock.industrial_campaign_h` ore reali.
 */
export function referenceCampaignOutput(reg: BalanceRegistry, clock: ClockModel, ratePerRealH: DecimalLike): Decimal {
  return D(ratePerRealH).times(reg.param<number>('clock.industrial_campaign_h'));
}

/** Weekday e ora UTC dei resi vuoti (3.5.22.5: giovedì 20:00 UTC; nei mondi su snapshot precedenti l'ora è pending e la funzione solleva PendingParameterError). */
export function emptyReturnSchedule(reg: BalanceRegistry): { weekday: string; utcHour: number } {
  return { weekday: reg.param<string>('clock.empty_return_weekday'), utcHour: reg.param<number>('clock.empty_return_utc_hour') };
}

export const hoursBetween = (a: Date, b: Date): Decimal => D(b.getTime() - a.getTime()).div(MS_H);
export const addRealHours = (d: Date, h: DecimalLike): Date => new Date(d.getTime() + D(h).times(MS_H).toDecimalPlaces(0).toNumber());
