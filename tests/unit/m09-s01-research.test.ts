import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { adminBaseCost, earlyExitIndemnity, inefficiencyRate, managerTerms, maxManagerLevel, researchAdmissibility, researchBenefit, researchCenterSpec, researchLevelSpec, researchSchedule } from '@olive/simulation/v3522';

/** M09-S01: funzioni pure di ricerca e management sui soli parametri del Balance 3.5.22.10. */
const reg = loadBalance();

describe('Ricerca', () => {
  it('costo e durata dal registro; rata per annata, l’ultima riconcilia i centesimi', () => {
    expect(researchLevelSpec(reg, 1)).toEqual({ level: 1, costEur: '5000.00', durationAnnate: 1, tranchesEur: ['5000.00'] });
    expect(researchLevelSpec(reg, 2).tranchesEur).toEqual(['10000.00', '10000.00']);
    const l3 = researchLevelSpec(reg, 3);
    expect(l3).toMatchObject({ costEur: '75000.00', durationAnnate: 3, tranchesEur: ['25000.00', '25000.00', '25000.00'] });
    const l6 = researchLevelSpec(reg, 6); // 1.000.000 € / 7 annate
    expect(l6.tranchesEur.slice(0, 6).every((t) => t === '142857.14')).toBe(true);
    expect(l6.tranchesEur[6]).toBe('142857.16');
    expect(l6.tranchesEur.reduce((a, t) => a.plus(t), D(0)).toFixed(2)).toBe('1000000.00');
    expect(() => researchLevelSpec(reg, 11)).toThrow();
  });
  it('beneficio del solo livello corrente, mai cumulato; livello 0 senza beneficio', () => {
    expect(researchBenefit(reg, 'AG', 0)).toBeNull();
    expect(researchBenefit(reg, 'AG', 3)).toMatchObject({ L: 3, 'Riduz. costi controllabili': 0.035 });
    expect(researchBenefit(reg, 'IN', 10)).toMatchObject({ 'Retrofit incrementale % CAPEX base': 0.06 });
  });
  it('centro: capex, opex, livello massimo, slot, superficie e terreno dal registro (P0-10 approvato 3.5.22.11)', () => {
    expect(researchCenterSpec(reg, 2)).toEqual({ level: 2, capexEur: '75000.00', opexEur: '15000.00', maxResearchLevel: 4, slots: 2, areaM2: 60, landM2: 90 });
  });
  it('ammissibilità: sequenziale, un progetto per area, senza centro nessuno slot, livello massimo e slot del centro', () => {
    const c = (o: Partial<Parameters<typeof researchAdmissibility>[1]> = {}) => researchAdmissibility(reg, { area: 'AG', currentLevel: 0, projectActiveInArea: false, center: { level: 1 }, slotsUsed: 0, ...o });
    expect(c()).toEqual({ nextLevel: 1, ok: true, blocks: [] });
    expect(c({ center: null }).blocks.map((b) => b.code)).toEqual(['NO_CENTER']);
    expect(c({ currentLevel: 2 }).blocks.map((b) => b.code)).toEqual(['CENTER_MAX_LEVEL']); // centro 1: massimo 2
    expect(c({ slotsUsed: 1 }).blocks.map((b) => b.code)).toEqual(['NO_SLOT']);
    expect(c({ projectActiveInArea: true }).blocks.map((b) => b.code)).toEqual(['PROJECT_ACTIVE']);
    expect(c({ currentLevel: 10 })).toMatchObject({ nextLevel: null, ok: false });
  });
  it('calendario: uno step per annata reale; riduzione CEO limitata dal tetto (oggi 0)', () => {
    const s = researchSchedule(reg, new Date(0), 3, 0);
    expect(s.steps.map((d) => d.getTime() / 3_600_000)).toEqual([0, 168, 336]);
    expect(s.completesAt.getTime() / 3_600_000).toBe(504);
    expect(researchSchedule(reg, new Date(0), 1, 0.5).reduction).toBe(0.1); // tetto rd_duration_reduction_cap
  });
});

describe('Management', () => {
  it('condizioni contrattuali dal registro', () => {
    expect(managerTerms(reg, 'COO', 2)).toMatchObject({ salaryEur: '15000.00', hiringBonusEur: '3750.00', contractAnnate: 6, noticeAnnate: 1, mitigation: 0.35 });
    expect(managerTerms(reg, 'CFO', 6).benefits).toEqual([{ key: 'cfo_rate_discount_pp', label: 'Sconto tasso nuovi debiti (pp)', value: 0.75 }, { key: 'cfo_working_capital', label: 'Riduzione circolante ottimizzabile', value: 0.12 }]);
    expect(earlyExitIndemnity(reg, 3, 5)).toBe('50000.00'); // min(25% × 5 × 40.000, 2 × 40.000)
    expect(earlyExitIndemnity(reg, 3, 20)).toBe('80000.00');
  });
  it('livello massimo dalla HQ (ufficio); senza HQ nessun manager', () => {
    expect([maxManagerLevel(reg, null), maxManagerLevel(reg, 1), maxManagerLevel(reg, 4), maxManagerLevel(reg, 9)]).toEqual([0, 1, 4, 6]);
  });
  it('costo amministrativo: fasce marginali, non l’aliquota dell’ultima fascia su tutto', () => {
    const a = adminBaseCost(reg, { averageRevenueEur: D(10_000_000), sites: 2, extraCountries: 1 });
    expect(a.variableEur).toBe('145000.00'); // 1M×0,5% + 4M×1% + 5M×2%
    expect(a.fixedEur).toBe('18500.00');     // 500 + 2×1.500 + 15.000
    expect(adminBaseCost(reg, { averageRevenueEur: D(0), sites: 0, extraCountries: 0 }).totalEur).toBe('500.00');
    expect(a.byRole.reduce((s, r) => s + Number(r.variableEur), 0)).toBeCloseTo(145000, 2);
  });
  it('inefficienza: CEO a scaglioni per sedi, altri ruoli interpolati fra soglie', () => {
    expect([1, 2, 4, 9, 20].map((n) => inefficiencyRate(reg, 'CEO', n))).toEqual([0, 0.03, 0.06, 0.2, 0.2]);
    expect(inefficiencyRate(reg, 'CFO', 1_250_000)).toBeCloseTo(0.045, 10);
    expect(inefficiencyRate(reg, 'CFO', 0)).toBe(0);
  });
});
