import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { cfoRate, loanQuote, machineInBenefit, machineTechnicalCost, researchCenterWorkQuote, retrofitFraction, retrofitQuote, revolvingTerms, type CreditContext } from '@olive/simulation/v3522';

/** M09-S02 (Balance 3.5.22.11): centro, retrofit IN, CFO, procedura startup, fido con usi approvati. */
const reg = loadBalance();
const ctx = (o: Partial<CreditContext> = {}): CreditContext => ({ rating: 'BBB', ratingDynamic: true, prudentialEquityEur: D(250000), committedEur: D(0), availableCashEur: D(100000),
  averageOperatingCashFlow: null, existingServiceEur: D(0), collateral: { kind: 'site', owned: true, starterConcession: false, onRentedProperty: false, alreadyEncumbered: false, priceEur: D(100000), bookValueEur: null },
  assetLifeAnnate: 30, stateBlocks: [], ...o });

describe('Centro di ricerca (P0-10)', () => {
  it('costruzione e ampliamenti: differenza di capex, terreno per Δsuperficie, durate degli uffici', () => {
    const land = reg.param<number>('property.land_eur_m2');
    expect(researchCenterWorkQuote(reg, 0, 1)).toMatchObject({ kind: 'build', capexEur: '15000.00', areaM2: 25, landM2: 37.5, durationH: 0, landEur: (37.5 * land).toFixed(2) });
    expect(researchCenterWorkQuote(reg, 4, 5)).toMatchObject({ kind: 'expand', capexEur: '12000000.00', areaM2: 750, landM2: 600, durationH: 72 });
    expect(() => researchCenterWorkQuote(reg, 1, 3)).toThrow();
    expect(() => researchCenterWorkQuote(reg, 5, 6)).toThrow();
  });
});

describe('Retrofit IN (P0-11 componente IN)', () => {
  it('frazioni incrementali dal registro, cumulato L10 = 20% (mai 20% per livello)', () => {
    const f = Array.from({ length: 10 }, (_, k) => retrofitFraction(reg, k + 1));
    expect(f.slice(0, 3)).toEqual([0, 0, 0]);
    expect(f.reduce((a, b) => a + b, 0)).toBeCloseTo(0.2, 12);
    expect(Math.max(...f)).toBeLessThan(0.2);
    const tech = machineTechnicalCost(reg, 'FR', 1);
    expect(retrofitQuote(reg, { fromLevel: 0, toLevel: 10, machineTechnicalEur: tech, machineLevel: 1 }).costEur).toBe(tech.times(0.2).toFixed(2));
    const a = retrofitQuote(reg, { fromLevel: 0, toLevel: 6, machineTechnicalEur: tech, machineLevel: 4 });
    const b = retrofitQuote(reg, { fromLevel: 6, toLevel: 10, machineTechnicalEur: tech, machineLevel: 4 });
    expect(D(a.costEur).plus(b.costEur).toFixed(2)).toBe(tech.times(0.2).toFixed(2)); // salto: livelli intermedi pagati una volta
    expect(a.durationH).toBe(reg.param<number[]>('industry.upgrade_duration_real_h')[3]);
    expect(() => retrofitQuote(reg, { fromLevel: 5, toLevel: 5, machineTechnicalEur: tech, machineLevel: 1 })).toThrow();
  });
  it('beneficio della sola riga installata, nessun beneficio senza retrofit', () => {
    expect(machineInBenefit(reg, 0)).toEqual({ level: 0, capacity: 0, directCost: 0, wear: 0 });
    expect(machineInBenefit(reg, 10)).toMatchObject({ capacity: 0.15, directCost: 0.2, wear: 0.25 });
  });
});

describe('CFO (decisione 6)', () => {
  it('sconto in punti percentuali, pavimento, nessuno sconto sotto il pavimento', () => {
    expect(cfoRate(reg, 0.05, 0.25)).toBeCloseTo(0.0475, 10);
    expect(cfoRate(reg, 0.016, 0.75)).toBe(0.015);
    expect(cfoRate(reg, 0.012, 0.75)).toBe(0.012);
    expect(cfoRate(reg, null, 0.75)).toBeNull();
    const base = loanQuote(reg, { purpose: 'building', assetPriceEur: D(100000), requestedEur: D(50000), durationAnnate: 10 }, ctx({ averageOperatingCashFlow: D(50000) }));
    const disc = loanQuote(reg, { purpose: 'building', assetPriceEur: D(100000), requestedEur: D(50000), durationAnnate: 10 }, ctx({ averageOperatingCashFlow: D(50000), cfoDiscountPp: 0.25 }));
    expect(disc.classRate).toBe(base.rate);
    expect(disc.rate).toBeCloseTo(cfoRate(reg, base.rate, 0.25)!, 10);
  });
});

describe('Procedura startup (MIG-DISC-34)', () => {
  const q = (o: Partial<CreditContext>, eur = 100000) => loanQuote(reg, { purpose: 'building', assetPriceEur: D(200000), requestedEur: D(eur), durationAnnate: 10 }, ctx(o));
  it('cap 50% del patrimonio prudenziale positivo; DSCR sui soli flussi contrattuali netti', () => {
    const none = q({ startup: { contractualNetFlowsEur: D(0), detail: 'nessuno' } });
    expect(none.startup).toBe(true);
    expect(none.globalCapEur).toBe('125000.00');
    expect(none.checks.find((c) => c.key === 'dscr')!.ok).toBe(false);
    const ok = q({ startup: { contractualNetFlowsEur: D(60000), detail: 'ordini' } });
    expect(ok.checks.find((c) => c.key === 'dscr')!.ok).toBe(true);
    expect(q({ startup: { contractualNetFlowsEur: D(60000), detail: 'ordini' } }, 130000).checks.find((c) => c.key === 'cap')!.ok).toBe(false);
    expect(q({ startup: { contractualNetFlowsEur: D(60000), detail: 'x' }, prudentialEquityEur: D(-1000) }).globalCapEur).toBe('0.00');
  });
  it('con annate chiuse vale il regime ordinario (nessun cap startup)', () => {
    const ord = q({ averageOperatingCashFlow: D(60000), startup: { contractualNetFlowsEur: D(0), detail: '' } });
    expect(ord.startup).toBe(false); expect(ord.globalCapEur).toBe('250000.00');
  });
});

describe('Fido (MIG-DISC-31)', () => {
  it('usi approvati: nessun blocco MIG-DISC-31; il fido già concesso non è contato due volte', () => {
    const base = { equityEur: D(250000), closedAnnateRevenue: [D(200000)], committedEur: D(20000), rating: 'BBB', averageOperatingCashFlow: D(80000), existingServiceEur: D(0), dynamic: true };
    const old = revolvingTerms(reg, base);
    expect(old.blocks.map((b) => b.code)).toContain('MIG-DISC-31');
    const t = revolvingTerms(reg, { ...base, usesApproved: true, grantedEur: D(20000) });
    expect(t.blocks).toEqual([]);
    expect(Number(t.capTermEur)).toBe(250000);
    const st = revolvingTerms(reg, { ...base, closedAnnateRevenue: [], averageOperatingCashFlow: null, usesApproved: true, startupContractFlowsEur: D(0) });
    expect(st.blocks.map((b) => b.code)).toContain('DSCR_NO_HISTORY');
  });
});
