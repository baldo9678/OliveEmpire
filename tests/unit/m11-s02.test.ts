import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { inactivityNoticesDue, vacationHoursIn, vacationLimits, vacationRequestCheck, eventSpec } from '@olive/simulation/v3522';

/** M11-S02 — regole pure dell'account (Balance 3.5.22.14). */
const reg = loadBalance();
const H = 3_600_000; const DAY = 24 * H;
const t0 = new Date('2027-01-01T00:00:00.000Z');
const at = (h: number) => new Date(t0.getTime() + h * H);

describe('Budget della vacanza in ore reali su finestra mobile', () => {
  const lim = vacationLimits(reg);
  it('limiti dal registro: 336 h consecutive, 672 h ogni 365 giorni', () => {
    expect(lim).toEqual({ maxH: 336, budgetH: 672, periodH: 365 * 24 });
  });
  it('nessun arrotondamento: frazioni di ora conteggiate esattamente', () => {
    expect(vacationHoursIn([{ start: at(0), end: at(1.25) }], at(-10), at(10))).toBeCloseTo(1.25, 9);
    expect(vacationHoursIn([{ start: at(0), end: at(10) }], at(2.5), at(3))).toBeCloseTo(0.5, 9);
  });
  it('massimo consecutivo e budget mobile', () => {
    expect(vacationRequestCheck(lim, [], at(0), 336).ok).toBe(true);
    expect(vacationRequestCheck(lim, [], at(0), 336.01).blocks.map((b) => b.code)).toEqual(['MAX_CONSECUTIVE']);
    const used = [{ start: at(0), end: at(336) }, { start: at(500), end: at(800) }]; // 636 h godute
    const c = vacationRequestCheck(lim, used, at(900), 40);
    expect(c.blocks.map((b) => b.code)).toEqual(['BUDGET']);
    expect(c.usedH).toBeCloseTo(636, 6);
    expect(c.maxNowH).toBeCloseTo(36, 6);
    expect(vacationRequestCheck(lim, used, at(900), 36).ok).toBe(true);
  });
  it('la finestra scorre: le ore uscite dalla finestra durante la nuova vacanza tornano disponibili', () => {
    const used = [{ start: at(0), end: at(336) }, { start: at(400), end: at(736) }]; // 672 h godute
    const now = 365 * 24 + 10; // usate nell'ultimo anno: 662 h; durante 336 h ne escono altre dalla finestra
    const c = vacationRequestCheck(lim, used, at(now), 336);
    expect(c.usedH).toBeCloseTo(662, 6);
    expect(c.ok).toBe(true); // [now+336−8760, now) contiene 326 h: 326 + 336 = 662 ≤ 672
    expect(c.maxNowH).toBeCloseTo(336, 6);
    expect(vacationRequestCheck(lim, used, at(800), 1).blocks.map((b) => b.code)).toEqual(['BUDGET']);
  });
  it('durata non valida', () => {
    expect(vacationRequestCheck(lim, [], at(0), 0).blocks.map((b) => b.code)).toContain('DURATION');
  });
});

describe('Avvisi d’inattività e sospensione degli eventi interni', () => {
  it('30, 60 e 83 giorni dal registro; prossimo avviso; nessun avviso oltre l’ultimo', () => {
    expect(inactivityNoticesDue(reg, t0, new Date(t0.getTime() + 29.99 * DAY))).toEqual({ due: [], next: new Date(t0.getTime() + 30 * DAY) });
    expect(inactivityNoticesDue(reg, t0, new Date(t0.getTime() + 61 * DAY))).toEqual({ due: [30, 60], next: new Date(t0.getTime() + 83 * DAY) });
    expect(inactivityNoticesDue(reg, t0, new Date(t0.getTime() + 90 * DAY))).toEqual({ due: [30, 60, 83], next: null });
  });
  it('classificazione: interni sospendibili, obblighi verso terzi no', () => {
    for (const t of ['AGRI_PASS_START', 'IND_JOB_COMPLETE', 'RETAIL_TICK', 'RD_STEP']) expect(eventSpec(t as never).suspendable, t).toBe(true);
    for (const t of ['RECEIVABLE_DUE', 'LOAN_PAYMENT', 'SEASON_CLOSE', 'VACATION_END', 'FIN_SATURATION_PLAN_DEADLINE', 'ACCOUNT_INACTIVITY_CHECK']) expect(eventSpec(t as never).suspendable, t).toBe(false);
  });
});
