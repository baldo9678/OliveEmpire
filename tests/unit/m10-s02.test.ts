import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { contractDeadlineAt, contractDeadlineHours, councillorInactive, saturationReview, successionRules, tallySuccession, type SuccessionRules } from '@olive/simulation/v3522';

/** M10-S02 — funzioni pure (Balance 3.5.22.12): scadenze P0-24, decadenza, spoglio, saturazione del fido. */
const reg = loadBalance();
const H = 3_600_000; const t0 = new Date('2026-12-08T10:00:00Z');
/** Regole PROPOSTE (DEC-203), non approvate: solo per verificare lo spoglio. */
const R: SuccessionRules = { candidacy_h: 24, quorum_fraction: 0.5, majority: 'relative', tie_break: 'earliest_candidacy', electorate: 'active_members_at_opening', candidates: 'active_non_councillors' };
const cand = (id: string, h: number) => ({ companyId: id, at: new Date(t0.getTime() + h * H) });

describe('P0-24: scadenze e decadenza', () => {
  it('scadenze in ore reali dall’aggiudicazione, senza compressione', () => {
    expect(['fresh', 'bulk', 'pack'].map((k) => contractDeadlineHours(reg, k as 'fresh'))).toEqual([12, 48, 72]);
    for (const [k, h] of [['fresh', 12], ['bulk', 48], ['pack', 72]] as const) expect(contractDeadlineAt(reg, k, t0).getTime() - t0.getTime()).toBe(h * H);
  });
  it('decadenza esattamente a 168 h di inattività, non prima', () => {
    expect(councillorInactive(reg, t0, new Date(t0.getTime() + 168 * H - 1))).toBe(false);
    expect(councillorInactive(reg, t0, new Date(t0.getTime() + 168 * H))).toBe(true);
  });
  it('regole di voto pending nel registro: nessuna votazione attivabile', () => {
    expect(successionRules(reg)).toBeNull();
  });
});

describe('Spoglio della votazione straordinaria (regole proposte)', () => {
  it('nessun candidato, quorum, maggioranza relativa, parità alla candidatura più antica, maggioranza assoluta', () => {
    expect(tallySuccession(R, { electorate: 5, candidates: [], ballots: [] }).outcome).toBe('no_candidates');
    expect(tallySuccession(R, { electorate: 5, candidates: [cand('a', 0)], ballots: [{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'a' }] }).outcome).toBe('no_quorum'); // 2 < 3
    expect(tallySuccession(R, { electorate: 4, candidates: [cand('a', 0)], ballots: [{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'a' }] })).toMatchObject({ outcome: 'elected', winner: 'a', quorum: 2 });
    const tie = tallySuccession(R, { electorate: 4, candidates: [cand('b', 1), cand('a', 2)], ballots: [{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'b' }] });
    expect(tie).toMatchObject({ outcome: 'elected', winner: 'b', tie: true });
    const abs = tallySuccession({ ...R, majority: 'absolute' }, { electorate: 3, candidates: [cand('a', 0), cand('b', 0), cand('c', 0)], ballots: [{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'b' }, { voter: 'z', candidate: 'c' }] });
    expect(abs.outcome).toBe('no_majority');
    // deterministico e indipendente dall'ordine delle schede
    const b = [{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'b' }, { voter: 'z', candidate: 'b' }];
    expect(tallySuccession(R, { electorate: 3, candidates: [cand('a', 0), cand('b', 1)], ballots: b })).toEqual(tallySuccession(R, { electorate: 3, candidates: [cand('b', 1), cand('a', 0)], ballots: [...b].reverse() }));
  });
});

describe('Saturazione del fido (0,80)', () => {
  it('sotto, esattamente e sopra la soglia; nessun blocco immediato; persistenza e interruzione', () => {
    expect(saturationReview(reg, { usedEur: '7999.99', grantedEur: '10000', streak: 0 })).toMatchObject({ saturated: false, streak: 0, blockIncrease: false });
    expect(saturationReview(reg, { usedEur: '8000', grantedEur: '10000', streak: 0 })).toMatchObject({ saturation: 0.8, saturated: true, streak: 1, blockIncrease: false, planRequired: false });
    expect(saturationReview(reg, { usedEur: '9000', grantedEur: '10000', streak: 1 })).toMatchObject({ streak: 2, blockIncrease: true, planRequired: false });
    expect(saturationReview(reg, { usedEur: '9000', grantedEur: '10000', streak: 3 })).toMatchObject({ streak: 4, blockIncrease: true, planRequired: true });
    expect(saturationReview(reg, { usedEur: '7000', grantedEur: '10000', streak: 3 })).toMatchObject({ streak: 0, blockIncrease: false, planRequired: false });
    expect(saturationReview(reg, { usedEur: '0', grantedEur: '0', streak: 2 })).toMatchObject({ saturation: null, saturated: false, streak: 0 });
  });
});
