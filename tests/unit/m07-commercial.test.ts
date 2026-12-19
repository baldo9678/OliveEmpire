import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { campaignPreview, districtDemandBounds, oilSegments, purchaseProbability, segmentEligibility, wtpMedianEurL } from '@olive/simulation/v3522';

/** M07-S01: formule del registro (Master §9–§10), nessun parametro inventato. */
const reg = loadBalance();
const seg = (n: string) => oilSegments(reg).find((s) => s.name === n)!;

describe('M07-S01 — fondamenta commerciali', () => {
  it('domanda solo come intervallo dal bacino e dai fabbisogni del registro', () => {
    const b = districtDemandBounds(reg);
    expect(b.find((x) => x.type === 'GDO')).toMatchObject({ prospects: 10, oilL: { small: 20000, large: 500000, minTotal: 200000, maxTotal: 5000000 } });
    expect(b.reduce((s, x) => s + x.prospects, 0)).toBe(20000 + 150 + 300 + 200 + 75 + 30 + 15 + 10 + 5);
  });
  it('idoneità ai segmenti: Q, reputazione, brand; Premium e Luxury solo EVO', () => {
    expect(segmentEligibility(seg('Standard'), { q: 70, cls: 'vergine', rep: 50, brand: 0 })).toEqual([]);
    expect(segmentEligibility(seg('Premium'), { q: 90, cls: 'vergine', rep: 70, brand: 30 })).toEqual(['richiede EVO']);
    expect(segmentEligibility(seg('Economy'), { q: 59.9, cls: 'EVO', rep: 39, brand: 0 })).toHaveLength(2);
  });
  it('WTP mediano e probabilità d’acquisto', () => {
    const w = wtpMedianEurL(reg, seg('Standard'), 'HoReCa', { q: 75, rep: 50, brand: 0 });
    expect(w.toNumber()).toBeCloseTo(11 * 0.65 * 0.9 * 0.85, 6);
    expect(purchaseProbability(reg, w, w)).toBeCloseTo(0.5, 6); // al mediano metà dei prospect
    expect(purchaseProbability(reg, w.times(2), w)).toBeCloseTo(1 / (1 + 2 ** 6), 6);
    // clamp della qualità
    expect(wtpMedianEurL(reg, seg('Economy'), 'diretta', { q: 200, rep: 0, brand: 0 }).toNumber()).toBeCloseTo(8 * 0.8 * 1.15, 6);
  });
  it('campagne: spesa = integrale del CPC marginale, mai oltre il budget né oltre il bacino', () => {
    const p = campaignPreview(reg, { kind: 'social', budgetEur: 1000, poolProspects: 20000, geoFactor: 1, awareness: 0, rep: 50 });
    const x = p.reachFraction; const closed = 20000 * 0.35 * (x + 2 * x ** 2.5 / 2.5);
    expect(p.spendEur).toBeCloseTo(closed, 1);
    expect(p.spendEur).toBeLessThanOrEqual(1000);
    expect(p.conversionRate).toBeCloseTo(0.025 * (0.5 + 0.5), 9);
    const s = campaignPreview(reg, { kind: 'search', budgetEur: 1e9, poolProspects: 20000, geoFactor: 2, awareness: 0, rep: 50 });
    expect(s).toMatchObject({ poolProspects: 5000, reachFraction: 1, clicks: 5000, saturated: true });
    expect(campaignPreview(reg, { kind: 'social', budgetEur: 0, poolProspects: 20000, geoFactor: 1, awareness: 0, rep: 50 }).clicks).toBe(0);
  });
});

describe('M07-S02 — riproducibilità senza eliminare la casualità', async () => {
  const { syntheticSeasonClimate } = await import('@olive/simulation/v3522');
  const { loadBalance: lb } = await import('@olive/balance/v3522');
  const r = lb();
  it('stesso seed e annata → clima identico; seed o annata diversi → realizzazioni diverse', () => {
    const a = syntheticSeasonClimate(r, 'sim5', 4); const b = syntheticSeasonClimate(r, 'sim5', 4);
    expect(b).toEqual(a);
    const sig = (x: typeof a) => x.map((d) => d.annualRainMm.toFixed(3)).join('|');
    expect(sig(syntheticSeasonClimate(r, 'sim6', 4))).not.toBe(sig(a));
    expect(sig(syntheticSeasonClimate(r, 'sim5', 3))).not.toBe(sig(a));
  });
});

describe('M07-S02 — funzioni pure CRM, B2B, retail', async () => {
  const s = await import('@olive/simulation/v3522');
  const { loadBalance: lb } = await import('@olive/balance/v3522');
  const r = lb();
  it('capienza ufficio, organico agenti, penalità a scaglioni non sommate', () => {
    expect(s.officeCrmCapacity(r, 2)).toEqual({ clients: 100, prospects: 250 });
    expect(() => s.officeCrmCapacity(r, 0)).toThrow();
    const p = s.agentPlan(r, [{ type: 'Locale', count: 2 }, { type: 'Regionale', count: 1 }], { prospectCapacity: 250, prospectsInCrm: 100 });
    expect(p).toMatchObject({ fixedEurAnnata: 4500, prospectsAnnata: 140, prospectCapacityFree: 150, withinCapacity: true });
    expect(p.expectedConversions).toBeCloseTo(60 * 0.15 + 80 * 0.12, 9);
    expect([0, 5.9, 6, 23.9, 24, 500].map((h) => s.b2bPenaltyFraction(r, h))).toEqual([0, 0, 0.02, 0.02, 0.05, 0.05]);
    expect(s.b2bPenaltyFraction(r, 3, true)).toBe(0.1);
  });
  it('allocazione B2B per priorità, compatibilità, confezioni intere, senza superare il libero', () => {
    const out = s.allocateB2B([
      { id: 'b', priority: 2, referenceKey: 'R', units: 5, netPerUnit: 0.75, qMin: null, dueAt: 100 },
      { id: 'a', priority: 1, referenceKey: 'R', units: 3, netPerUnit: 0.75, qMin: 90, dueAt: 100 },
      { id: 'x', priority: 3, referenceKey: 'S', units: 1, netPerUnit: 1, qMin: null, dueAt: 100 },
    ], [{ id: 'l1', referenceKey: 'R', free: 2.0, quality: 95, expiresAt: null }, { id: 'l2', referenceKey: 'R', free: 3.0, quality: 80, expiresAt: null }, { id: 'l3', referenceKey: 'R', free: 9, quality: 99, expiresAt: 50 }]);
    expect(out.coverage).toEqual({ a: 2, b: 4, x: 0 }); // l1: 2 confezioni intere ad a (Qmin 90); l2: 4 a b; l3 scade prima della consegna
    expect(out.assignments.reduce((acc, x) => acc + x.quantity, 0)).toBeCloseTo(4.5, 9);
  });
  it('retail: moltiplicatore di domanda e ripartizione con riporto senza arretrato', () => {
    expect(s.retailDemandMultiplier(r, 10, 10)).toBe(1);
    expect(s.retailDemandMultiplier(r, 5, 10)).toBe(1.5); // min(1,5; 0,5^-1,5 = 2,83)
    expect(s.retailDemandMultiplier(r, 12, 10)).toBeCloseTo(1.2 ** -2.5, 12);
    expect(() => s.retailDemandMultiplier(r, 0, 10)).toThrow();
    const t = s.retailTickAllocation([{ sku: 'A', demandUnits: 3, stockUnits: 10, carry: 0.6 }, { sku: 'B', demandUnits: 1, stockUnits: 0, carry: 0.9 }], 2);
    expect(t).toEqual([{ sku: 'A', sold: 2, carry: expect.closeTo(0.6, 9) }, { sku: 'B', sold: 0, carry: 0 }]);
    expect(s.retailLevels(r)[0]).toEqual({ level: 1, areaM2: 25, capexEur: 15000, stockPallet: 5, throughputPalletAnnata: 25, opexEurAnnata: 1000 });
  });
});

describe('M07-S02 — rumore analitico dell’olio riproducibile per seed', async () => {
  const rng = await import('../../packages/simulation/src/rng');
  it('stessa chiave (seed del mondo + ordinale di molitura) → stesso valore; seed diverso → valore diverso', () => {
    expect(rng.lognormalMeanOne('sim5:mill:1:phenols', 0.2)).toBe(rng.lognormalMeanOne('sim5:mill:1:phenols', 0.2));
    expect(rng.lognormalMeanOne('sim6:mill:1:phenols', 0.2)).not.toBe(rng.lognormalMeanOne('sim5:mill:1:phenols', 0.2));
    expect(rng.lognormalMeanOne('sim5:mill:2:phenols', 0.2)).not.toBe(rng.lognormalMeanOne('sim5:mill:1:phenols', 0.2));
  });
});

describe('M07-S03 — funzioni pure fiere e certificazioni', async () => {
  const s = await import('@olive/simulation/v3522');
  const { loadBalance: lb } = await import('@olive/balance/v3522');
  const r = lb();
  it('stand, BIO, DOP e certificazioni astratte dal registro', () => {
    expect(s.fairQuote(r, 'HoReCa', 3)).toMatchObject({ standEur: 15000, prospectFactor: 4, conversionRelative: 0.1, prospects: { min: 55, max: 55, planned: 55 } }); // M12-B09 F4: 30 + (80 − 30) × (4 − 1)/6 = 55 (prima: intervallo × fattore)
    expect(() => s.fairQuote(r, 'HoReCa', 5)).toThrow();
    expect(s.bioQuote(r, 25)).toEqual({ conversionAnnate: 3, initialEur: 1750, annualEur: 1050 });
    const ok = s.dopCheck(r, { productiveAnnate: 5, qualityLookback: [92, 91, 95], rep: 80, blend: false, ha: 10 });
    expect(ok.reasons).toEqual([]);
    expect(s.dopCheck(r, { productiveAnnate: 5, qualityLookback: [92, 89, 95], rep: 80, blend: true, ha: 10 }).reasons).toEqual(['Blend esclusi dalla DOP', 'Qualità sotto 90 in almeno un’annata dello storico']);
    expect(s.abstractCertifications(r).map((c) => c.name)).toContain('Standard export');
  });
  it('3.5.22.9: taglie con resti maggiori, termini d’incasso convertiti una volta, vita del centro vendita', () => {
    expect(s.sizeCounts(r, 'Gastronomia', 150)).toEqual({ small: 75, medium: 53, large: 22 });
    expect(s.sizeCounts(r, 'Private label', 5)).toEqual({ small: 2, medium: 2, large: 1 });
    expect(s.paymentTermRealH(r, 'GDO')).toBeCloseTo(60 * 168 / 365, 12);
    expect(s.paymentTermRealH(r, 'diretta')).toBe(0);
    expect(s.retailLifeAnnate(r, 'rented', { endSeasonNo: 5 }, 2)).toBe(4);
    expect(s.retailLifeAnnate(r, 'owned', null, 2)).toBe(30);
    expect(s.districtPoolTotals(r)).toMatchObject({ customers: 20785, oilL: 7099600, tableKg: 4517800 });
  });
});


it('HoReCa può riservare le scorte del negozio soltanto nel proprio distretto',async()=>{
 const s=await import('@olive/simulation/v3522');
 const base={referenceKey:'ref',units:3,netPerUnit:1,qMin:null,dueAt:10};
 const lot={referenceKey:'ref',quality:90,expiresAt:null};
 const r=s.allocateB2B([{...base,id:'gdo',priority:1},{...base,id:'foreign',priority:2,retailDistrict:'other'},{...base,id:'local',priority:3,retailDistrict:'d'}],[{...lot,id:'wh',free:1},{...lot,id:'shop',free:5,retailDistrict:'d'}]);
 expect(r.coverage).toEqual({gdo:1,foreign:0,local:3});
 expect(r.assignments.map(x=>[x.orderId,x.lotId,x.units])).toEqual([['gdo','wh',1],['local','shop',3]]);
});
