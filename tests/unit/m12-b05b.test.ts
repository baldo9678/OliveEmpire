import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { ALPHA_NPC_SCENARIOS, bulkOilPrice, campaignPreview, gdoReferenceFormat, lampanteNfPrice, npcDemandTotal, tableSemiQualityFactor } from '@olive/simulation/v3522';
import { D } from '@olive/simulation';

const reg = loadBalance();
describe('M12-B05-B — funzioni pure delle deliberazioni', () => {
  it('DEC-247-NF: ancora Q90 × nodo minimo (0,30), poi curva industria con guardia 0,45 applicata una sola volta', () => {
    const p = lampanteNfPrice(reg, 'Coratina')!;
    expect(p.toNumber()).toBeCloseTo(reg.param<number>('oil.profile.Coratina.seed_bulk_Q90_eur_L') * 0.3, 6);
    // domanda quasi esaurita: il prezzo unitario non scende sotto guardia × Pbase (nessun secondo nodo minimo)
    const g = reg.param<[number, number]>('market.price_guard')[0];
    expect(npcDemandTotal(reg, 'industria', p, 1000, 1, 1).toNumber()).toBeGreaterThanOrEqual(p.toNumber() * g - 0.01);
    expect(bulkOilPrice(reg, 'Coratina', 40)).not.toBeNull(); // la classe lampante è decisa dall'analisi, non dal prezzo
  });
  it('DEC-244-Q: nodi del fresco normalizzati a Q85, una sola volta', () => {
    expect(tableSemiQualityFactor(reg, 85)).toBeCloseTo(1, 9);
    expect(tableSemiQualityFactor(reg, 95)).toBeCloseTo(1.1, 9);
    expect(tableSemiQualityFactor(reg, 70)).toBeCloseTo(0.85, 9);
  });
  it('DEC-258: la saturazione raggiunta non si azzera (CPC marginale crescente)', () => {
    const a = campaignPreview(reg, { kind: 'social', budgetEur: 1000, poolProspects: 20000, geoFactor: 1, awareness: 0, rep: 50 });
    const b = campaignPreview(reg, { kind: 'social', budgetEur: 1000, poolProspects: 20000, geoFactor: 1, awareness: 0, rep: 50, reachFrom: a.reachFraction });
    const ab = campaignPreview(reg, { kind: 'social', budgetEur: 2000, poolProspects: 20000, geoFactor: 1, awareness: 0, rep: 50 });
    expect(b.clicks).toBeLessThan(a.clicks);
    expect(b.reachFraction).toBeCloseTo(ab.reachFraction, 6); // due campagne da 1.000 = una da 2.000
  });
  it('DEC-259: formati di riferimento delle ancore', () => {
    expect(gdoReferenceFormat('IM', 'olio GDO')).toBe('PK06'); expect(gdoReferenceFormat('CF', 'intere GDO')).toBe('PK02'); expect(gdoReferenceFormat('CF', 'patè GDO')).toBe('PK10'); // M12-B07-B (N4)
  });
  it('parametri sandbox b05_v1 versionati (non bilanciamento multiplayer)', () => {
    expect(ALPHA_NPC_SCENARIOS.b05_v1).toMatchObject({ k: 1, f: 0.1, lambda: 0.25, lambdaSemi: 0.25, freshBasis: 'npc', bulkBidDiscount: 0.05, lambdaNF: 0.02 });
    expect(D(1).toNumber()).toBe(1);
  });
});
