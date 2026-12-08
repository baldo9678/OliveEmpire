import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { allocateFeasibility, restructuringPlan, type FeasibilitySpec } from '@olive/simulation/v3522';
import { D } from '@olive/simulation';

/** M11-S01 — funzioni pure (Balance 3.5.22.13): fattibilità delle commesse, termini del piano da saturazione. */
const reg = loadBalance();
const lot = (id: string, q: number, whole = false) => ({ lotId: id, freeQty: String(q), wholeContainer: whole });
const pack = (key: string, units: number, lots: ReturnType<typeof lot>[], mode: FeasibilitySpec['mode'] = 'first', cons = 'c1'): FeasibilitySpec => ({ key, units, unitSize: '600', mode, candidates: [{ consortiumId: cons, lots }] });

describe('Fattibilità della generazione: ogni unità assegnata una sola volta', () => {
  it('confezionato: unità intere per lotto, consumo sequenziale nella generazione simultanea', () => {
    const lots = [lot('l1', 1300), lot('l2', 500)]; // 2 unità + 0 unità
    const r = allocateFeasibility([pack('a', 2, lots), pack('b', 1, lots)]);
    expect(r.map((x) => [x.key, x.feasible, x.availableUnits])).toEqual([['a', true, 2], ['b', false, 0]]);
  });
  it('sfuso: solo contenitori pieni interi, mai frazioni', () => {
    const spec = (k: string, u: number, ls: ReturnType<typeof lot>[]): FeasibilitySpec => ({ key: k, units: u, unitSize: '150', mode: 'first', candidates: [{ consortiumId: 'c1', lots: ls }] });
    const ls = [lot('f1', 150, true), lot('f2', 120, true), lot('f3', 150, true)];
    expect(allocateFeasibility([spec('a', 2, ls), spec('b', 1, ls)]).map((x) => x.feasible)).toEqual([true, false]);
  });
  it('commesse aperte prima: in asta consumano in ogni consorzio idoneo, aggiudicate nel vincitore', () => {
    const l1 = [lot('x1', 1200)]; const l2 = [lot('y1', 600)];
    const open: FeasibilitySpec = { key: 'open', units: 1, unitSize: '600', mode: 'all', candidates: [{ consortiumId: 'c1', lots: l1 }, { consortiumId: 'c2', lots: l2 }] };
    const r = allocateFeasibility([open, { key: 'n', units: 1, unitSize: '600', mode: 'first', candidates: [{ consortiumId: 'c1', lots: l1 }, { consortiumId: 'c2', lots: l2 }] }]);
    expect(r[1]).toMatchObject({ feasible: true, consortiumId: 'c1', availableUnits: 1 });
    const won = allocateFeasibility([pack('w', 2, l1, 'winner'), pack('n', 1, l1)]);
    expect(won[1]!.feasible).toBe(false);
  });
  it('deterministica e senza scorte nessuna generazione; unità non valide rifiutate', () => {
    expect(allocateFeasibility([pack('z', 1, [])])[0]).toMatchObject({ feasible: false, availableUnits: 0 });
    const s = [pack('a', 1, [lot('l1', 600)]), pack('b', 1, [lot('l1', 600)])];
    expect(allocateFeasibility(s)).toEqual(allocateFeasibility(s));
    expect(() => allocateFeasibility([pack('bad', 0, [])])).toThrow();
  });
});

describe('Piano da saturazione: termini del registro', () => {
  it('capitale = utilizzato, durata 4–12, tasso fisso 6%, alla francese', () => {
    expect(reg.param('finance.revolving_saturation_plan_terms.amortization')).toBe('french');
    expect(reg.param('finance.revolving_saturation_plan_terms.revolving_draws_during_plan')).toBe(false);
    expect(reg.param('finance.revolving_saturation_plan_duration_choice.default_annate')).toBe(12);
    const p = restructuringPlan(reg, D('9000'), 6, new Date('2026-12-08T00:00:00Z'));
    expect([p.rate, p.plan.length]).toEqual([0.06, 6]);
    expect(p.plan.reduce((a, r) => a.plus(r.principalEur), D(0)).toFixed(2)).toBe('9000.00');
    expect(() => restructuringPlan(reg, D('9000'), 3, new Date())).toThrow(/4–12/);
    expect(() => restructuringPlan(reg, D('9000'), 13, new Date())).toThrow(/4–12/);
  });
});
