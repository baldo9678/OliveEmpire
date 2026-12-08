import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { clockModel, phaseStartsH, sandboxTarget, SANDBOX_SPEEDS } from '@olive/simulation/v3522';

/** M12-A02 — destinazioni del pannello temporale dell'alpha sandbox (nessuna durata normativa cambiata). */
const reg = loadBalance(); const cm = clockModel(reg); const H = 3_600_000;
const epoch = new Date('2026-12-07T00:00:00.000Z'); const at = (h: number) => new Date(epoch.getTime() + h * H);
const t = (step: Parameters<typeof sandboxTarget>[0], h: number, ne: Date | null = null) => sandboxTarget(step, { clock: cm, epoch, now: at(h), reg, nextEventAt: ne });

describe('Pannello temporale', () => {
  it('annata normativa invariata (168 h) e fasi dal registro', () => {
    expect(cm.seasonSeconds / 3600).toBe(reg.param<number>('clock.season_real_h'));
    expect(phaseStartsH(reg).map((p) => p.startH)).toEqual([0, 18, 42, 62, 80, 108]);
  });
  it('+1 h, +24 h, prossimo evento', () => {
    expect(t('hour', 5)!.at).toEqual(at(6));
    expect(t('day', 5)!.at).toEqual(at(29));
    expect(t('next_event', 5, at(7.5))!.at).toEqual(at(7.5));
    expect(t('next_event', 5, null)).toBeNull();
    expect(t('next_event', 5, at(4))).toBeNull();
  });
  it('prossima fase e prossima annata sui confini corretti', () => {
    expect(t('phase', 0.5)!.at).toEqual(at(18));
    expect(t('phase', 18)!.at).toEqual(at(42));
    expect(t('phase', 120)!.at).toEqual(at(168));
    expect(t('season', 200)!.at).toEqual(at(336));
  });
  it('velocità ammesse', () => { expect([...SANDBOX_SPEEDS]).toEqual([24, 168, 672]); });
});
