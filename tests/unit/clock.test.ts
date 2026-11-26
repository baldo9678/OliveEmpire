import { describe, expect, it } from 'vitest';
import { VirtualClock, isValidEpoch, mondayUtcOnOrBefore, seasonAt, seasonEnd, seasonStart } from '@olive/simulation';

const epoch = new Date('2026-11-23T00:00:00.000Z'); // lunedì

describe('world clock (§3)', () => {
  it('accepts only Monday 00:00 UTC epochs', () => {
    expect(isValidEpoch(epoch)).toBe(true);
    expect(isValidEpoch(new Date('2026-11-24T00:00:00Z'))).toBe(false);
    expect(isValidEpoch(new Date('2026-11-23T00:00:01Z'))).toBe(false);
  });

  it('computes Monday on or before any instant', () => {
    expect(mondayUtcOnOrBefore(new Date('2026-11-29T23:59:59Z')).toISOString()).toBe(epoch.toISOString());
    expect(mondayUtcOnOrBefore(new Date('2026-11-23T00:00:00Z')).toISOString()).toBe(epoch.toISOString());
    expect(mondayUtcOnOrBefore(new Date('2026-11-30T00:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z');
  });

  it('season = floor((now-epoch)/604800)+1 and elapsed = mod', () => {
    const p = seasonAt(epoch, new Date('2026-11-25T19:13:00Z'));
    expect(p.seasonNo).toBe(1);
    expect(p.elapsedSeconds).toBe(2 * 86400 + 19 * 3600 + 13 * 60);
    expect(p.serverDay).toBe(2);
    expect(p.phase.code).toBe('flowering');

    const exactBoundary = seasonAt(epoch, new Date(epoch.getTime() + 604800_000));
    expect(exactBoundary.seasonNo).toBe(2);
    expect(exactBoundary.elapsedSeconds).toBe(0);
    expect(exactBoundary.phase.code).toBe('dormancy');

    const lastMs = seasonAt(epoch, new Date(epoch.getTime() + 604800_000 - 1));
    expect(lastMs.seasonNo).toBe(1);
    expect(lastMs.serverDay).toBe(6);
  });

  it('about 52 seasons per real year and one real hour ≈ 2.17 biological days', () => {
    const yearLater = seasonAt(epoch, new Date(epoch.getTime() + 365 * 86400_000));
    expect(yearLater.seasonNo).toBe(53); // 52 complete + current
    const oneHour = seasonAt(epoch, new Date(epoch.getTime() + 3600_000));
    expect(oneHour.biologicalDayOfYear).toBeCloseTo(365 / 168, 6);
  });

  it('ignores DST: a season spanning a European DST change is still exactly 168 h', () => {
    const e = new Date('2027-03-22T00:00:00Z'); // la settimana include il 28/03/2027
    expect(isValidEpoch(e)).toBe(true);
    expect(seasonEnd(e, 1).getTime() - seasonStart(e, 1).getTime()).toBe(168 * 3600_000);
  });

  it('reports not-started worlds', () => {
    expect(seasonAt(epoch, new Date('2026-11-22T12:00:00Z')).seasonNo).toBe(0);
  });

  it('virtual clock requires explicit permission', () => {
    expect(() => new VirtualClock(epoch, { allowVirtual: false })).toThrow();
    const c = new VirtualClock(epoch, { allowVirtual: true });
    c.advanceSeconds(1200);
    expect(c.now().toISOString()).toBe('2026-11-23T00:20:00.000Z');
  });
});
