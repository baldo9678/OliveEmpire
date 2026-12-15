/** M12-B09 — funzioni pure di agenti (N11-A) e fiere (N11-F). */
import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { agentProspectAt, agentSegment, fairHeld, fairProspects, FAIR_SEGMENTS, ALPHA_NPC_SCENARIOS } from '@olive/simulation/v3522';

const reg = loadBalance();

describe('M12-B09 — funzioni pure', () => {
  it('A1: specializzazione degli agenti', () => {
    for (const t of ['Locale', 'Regionale', 'Nazionale']) expect(agentSegment(t).kind).toBe('horeca_dist');
    for (const t of ['Key Account GDO', 'Direttore grandi clienti']) expect(agentSegment(t).kind).toBe('gdo_pl');
    for (const t of ['Export manager', 'International Key Account']) expect(agentSegment(t).kind).toBe('foreign');
    expect(agentSegment('Locale').scope).toBe('district'); expect(agentSegment('Nazionale').scope).toBe('country');
  });
  it('A3: prospect uniformi nelle 168 h, mai sull’istante di fine periodo, nessuna generazione anticipata', () => {
    const n = 30; const H = 3_600_000; const ts = Array.from({ length: n }, (_, i) => agentProspectAt(0, 168, n, i));
    expect(ts[0]).toBeGreaterThan(0); expect(ts[n - 1]).toBeLessThan(168 * H);
    for (let i = 1; i < n; i++) expect(ts[i]! - ts[i - 1]!).toBeCloseTo((168 * H) / n, -1);
  });
  it('F4: prospect per stand = min + (max − min) × (fattore − 1)/6, interi entro i limiti del registro', () => {
    const f = reg.param<number[]>('commercial.stand_prospect_factor');
    const fairs = reg.param<Array<{ name: string; prospect_range: [number, number] | null }>>('commercial.fairs');
    for (const fr of fairs) {
      if (!fr.prospect_range) { expect(fr.name).toBe('Expo globale'); continue; }
      const v = f.map((x) => fairProspects(fr.prospect_range!, x));
      expect(v[0]).toBe(fr.prospect_range[0]); expect(v[3]).toBe(fr.prospect_range[1]);
      for (const x of v) { expect(Number.isInteger(x)).toBe(true); expect(x).toBeGreaterThanOrEqual(fr.prospect_range[0]); expect(x).toBeLessThanOrEqual(fr.prospect_range[1]); }
      for (let k = 1; k < v.length; k++) expect(v[k]!).toBeGreaterThanOrEqual(v[k - 1]!);
    }
  });
  it('F1/F3: periodicità preservate, segmenti dal documento decisionale, esteri bloccati', () => {
    expect([1, 2, 3, 4].map((s) => fairHeld(1, s))).toEqual([true, true, true, true]); // annate numerate da 1
    expect([1, 2, 3, 4].map((s) => fairHeld(2, s))).toEqual([false, true, false, true]);
    expect(FAIR_SEGMENTS['Private Label']!.customerTypes).toEqual(['Private label']);
    expect(FAIR_SEGMENTS.Internazionale!.base).toBe('foreign'); expect(FAIR_SEGMENTS['Expo globale']!.base).toBe('foreign');
  });
  it('scenario b09_v1: b07_v1 più agenti, fiere e calendario sperimentale', () => {
    const p = ALPHA_NPC_SCENARIOS.b09_v1!;
    expect(p.agents).toBe(1); expect(p.fairs).toBe(1); expect(p.fairWindows?.Regionale).toEqual([12, 36]);
    expect(p.fairWindows?.['Expo globale']).toEqual([132, 156]);
  });
});
