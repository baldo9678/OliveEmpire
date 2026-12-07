import { seasonPhases, worldRules } from '@olive/balance';

/**
 * Orologio iniettabile (§19: clock e RNG passati come dipendenze).
 * Il tempo autorevole è UTC del server: il tempo del browser non ha alcun effetto.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/**
 * Orologio di sistema spostato in avanti di un offset fisso (solo prove locali su un mondo appena creato: le fixture
 * e2e possono così collocare le date di prova dopo la creazione del mondo invece che prima). Stessi vincoli del
 * VirtualClock: ammesso solo con ALLOW_VIRTUAL_CLOCK=true fuori produzione; offset ≥ 0, scorre col tempo reale.
 */
export function offsetClock(offsetHours: number, opts: { allowVirtual: boolean }): Clock {
  if (!opts.allowVirtual) throw new Error('Orologio con offset non ammesso in questo ambiente');
  if (!Number.isFinite(offsetHours) || offsetHours < 0) throw new Error('Offset dell’orologio non valido');
  const ms = offsetHours * 3_600_000;
  return { now: () => new Date(Date.now() + ms) };
}

/**
 * Clock virtuale per test e simulazioni isolate (§3). Va creato esplicitamente
 * con `allowVirtual: true`, che l'applicazione concede solo se ALLOW_VIRTUAL_CLOCK=true
 * e NODE_ENV !== 'production'. Mai nei mondi pubblici.
 */
export class VirtualClock implements Clock {
  private current: number;
  constructor(start: Date, opts: { allowVirtual: boolean }) {
    if (!opts.allowVirtual) {
      throw new Error('VirtualClock non ammesso in questo ambiente');
    }
    this.current = start.getTime();
  }
  now(): Date {
    return new Date(this.current);
  }
  set(d: Date): void {
    this.current = d.getTime();
  }
  advanceSeconds(s: number): Date {
    this.current += s * 1000;
    return this.now();
  }
}

const SEASON_MS = worldRules.seasonSeconds * 1000;
const DAY_MS = 86_400_000;

/** I §3: epoch allineata a lunedì 00:00:00.000 UTC. */
export function isValidEpoch(epoch: Date): boolean {
  return (
    epoch.getUTCDay() === worldRules.epochWeekday &&
    epoch.getUTCHours() === 0 &&
    epoch.getUTCMinutes() === 0 &&
    epoch.getUTCSeconds() === 0 &&
    epoch.getUTCMilliseconds() === 0
  );
}

/** Lunedì 00:00 UTC della settimana che contiene `d`. */
export function mondayUtcOnOrBefore(d: Date): Date {
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dow = new Date(midnight).getUTCDay(); // 0 = domenica
  const back = (dow + 6) % 7; // giorni trascorsi da lunedì
  return new Date(midnight - back * DAY_MS);
}

export interface SeasonPosition {
  /** Annata corrente (1-based). 0 se il mondo non è ancora iniziato. */
  seasonNo: number;
  started: boolean;
  startsAt: Date;
  endsAt: Date;
  elapsedSeconds: number;
  /** 0 = lunedì … 6 = domenica (giorno server). */
  serverDay: number;
  /** Giorni trascorsi dall'inizio annata, frazionari (per finestre B §3). */
  dayFraction: number;
  phase: (typeof seasonPhases)[number];
  /** Giorno biologico dell'anno 0–365 (1 h reale ≈ 2,17 giorni biologici). */
  biologicalDayOfYear: number;
}

/**
 * season = floor((now − epoch)/604800) + 1; season_elapsed = (now − epoch) mod 604800 (§3).
 * Aritmetica intera in millisecondi: nessun drift da ora legale.
 */
export function seasonAt(epoch: Date, now: Date): SeasonPosition {
  const delta = now.getTime() - epoch.getTime();
  if (delta < 0) {
    return {
      seasonNo: 0,
      started: false,
      startsAt: epoch,
      endsAt: epoch,
      elapsedSeconds: 0,
      serverDay: 0,
      dayFraction: 0,
      phase: seasonPhases[0],
      biologicalDayOfYear: 0,
    };
  }
  const idx = Math.floor(delta / SEASON_MS);
  const elapsedMs = delta - idx * SEASON_MS;
  const startsAt = new Date(epoch.getTime() + idx * SEASON_MS);
  const endsAt = new Date(startsAt.getTime() + SEASON_MS);
  const serverDay = Math.floor(elapsedMs / DAY_MS);
  return {
    seasonNo: idx + 1,
    started: true,
    startsAt,
    endsAt,
    elapsedSeconds: Math.floor(elapsedMs / 1000),
    serverDay,
    dayFraction: elapsedMs / DAY_MS,
    phase: seasonPhases[serverDay]!,
    biologicalDayOfYear: (elapsedMs / SEASON_MS) * 365,
  };
}

/** Istante di inizio dell'annata `seasonNo` (1-based). */
export function seasonStart(epoch: Date, seasonNo: number): Date {
  if (!Number.isInteger(seasonNo) || seasonNo < 1) throw new Error('seasonNo non valido');
  return new Date(epoch.getTime() + (seasonNo - 1) * SEASON_MS);
}

export function seasonEnd(epoch: Date, seasonNo: number): Date {
  return new Date(seasonStart(epoch, seasonNo).getTime() + SEASON_MS);
}
