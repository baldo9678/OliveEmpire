import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { contractDeadlineAt, contractDeadlineHours, councillorInactive, saturationReview, successionRules, tallySuccession, type SuccessionRules } from '@olive/simulation/v3522';

/** M10-S02 — funzioni pure (Balance 3.5.22.12, regole del voto approvate in 3.5.22.13): scadenze P0-24, decadenza, spoglio, saturazione del fido. */
const reg = loadBalance();
const H = 3_600_000; const t0 = new Date('2026-12-08T10:00:00Z');
/** Regole approvate (DEC-203, 3.5.22.13) lette dal registro. */
const R: SuccessionRules = successionRules(reg)!;
const cand = (id: string, h: number, admittedH = 0) => ({ companyId: id, at: new Date(t0.getTime() + h * H), admittedAt: new Date(t0.getTime() - 1000 * H + admittedH * H) });
const tally = (ballots: Array<{ voter: string; candidate: string }>) => { const v: Record<string, number> = {}; for (const b of ballots) v[b.candidate] = (v[b.candidate] ?? 0) + 1; return { voters: new Set(ballots.map((b) => b.voter)).size, votes: v }; };

describe('P0-24: scadenze e decadenza', () => {
  it('scadenze in ore reali dall’aggiudicazione, senza compressione', () => {
    expect(['fresh', 'bulk', 'pack'].map((k) => contractDeadlineHours(reg, k as 'fresh'))).toEqual([12, 48, 72]);
    for (const [k, h] of [['fresh', 12], ['bulk', 48], ['pack', 72]] as const) expect(contractDeadlineAt(reg, k, t0).getTime() - t0.getTime()).toBe(h * H);
  });
  it('decadenza esattamente a 168 h di inattività, non prima', () => {
    expect(councillorInactive(reg, t0, new Date(t0.getTime() + 168 * H - 1))).toBe(false);
    expect(councillorInactive(reg, t0, new Date(t0.getTime() + 168 * H))).toBe(true);
  });
  it('regole di voto approvate nel registro 3.5.22.13: 24 h + 24 h, quorum 50%, relativa, parità per anzianità poi candidatura', () => {
    expect(R).toMatchObject({ candidacy_h: 24, voting_h: 24, quorum_fraction: 0.5, majority: 'relative', tie_break: ['longest_membership', 'earliest_candidacy'], votes_per_company: 1, secret: true, immutable: true });
    expect(R.candidacy_h + R.voting_h).toBe(reg.param<number>('consortium.succession_vote_h'));
  });
});

describe('Spoglio della votazione straordinaria (regole approvate)', () => {
  it('nessun candidato, quorum, maggioranza relativa, parità per anzianità di adesione e poi ordine di candidatura, maggioranza assoluta', () => {
    expect(tallySuccession(R, { electorate: 5, candidates: [], ...tally([]) }).outcome).toBe('no_candidates');
    expect(tallySuccession(R, { electorate: 5, candidates: [cand('a', 0)], ...tally([{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'a' }]) }).outcome).toBe('no_quorum'); // 2 < 3
    expect(tallySuccession(R, { electorate: 4, candidates: [cand('a', 0)], ...tally([{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'a' }]) })).toMatchObject({ outcome: 'elected', winner: 'a', quorum: 2 });
    // parità: prevale la maggiore anzianità di adesione anche se candidato dopo
    const senior = tallySuccession(R, { electorate: 4, candidates: [cand('b', 1, 50), cand('a', 2, 10)], ...tally([{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'b' }]) });
    expect(senior).toMatchObject({ outcome: 'elected', winner: 'a', tie: true, tieBreak: 'longest_membership' });
    // stessa anzianità: prevale l'ordine di candidatura
    const order = tallySuccession(R, { electorate: 4, candidates: [cand('b', 1, 10), cand('a', 2, 10)], ...tally([{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'b' }]) });
    expect(order).toMatchObject({ outcome: 'elected', winner: 'b', tie: true, tieBreak: 'earliest_candidacy' });
    const abs = tallySuccession({ ...R, majority: 'absolute' }, { electorate: 3, candidates: [cand('a', 0), cand('b', 0), cand('c', 0)], ...tally([{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'b' }, { voter: 'z', candidate: 'c' }]) });
    expect(abs.outcome).toBe('no_majority');
    // deterministico e indipendente dall'ordine dei candidati
    const b = tally([{ voter: 'x', candidate: 'a' }, { voter: 'y', candidate: 'b' }, { voter: 'z', candidate: 'b' }]);
    expect(tallySuccession(R, { electorate: 3, candidates: [cand('a', 0), cand('b', 1)], ...b })).toEqual(tallySuccession(R, { electorate: 3, candidates: [cand('b', 1), cand('a', 0)], ...b }));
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
