import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { ALPHA_NPC_SCENARIOS, alphaPbase, freshQualityMultiplier, npcDemandTotal, npcSupplyTotal } from '@olive/simulation/v3522';

/** M12-B01 — prezzi del mercato NPC sperimentale: formule normative, nessun arbitraggio, additività. */
const reg = loadBalance(); const pb = D(1);
describe('Mercato NPC sperimentale (alpha)', () => {
  it('scenari: base approvato e alternativi documentati', () => {
    expect(ALPHA_NPC_SCENARIOS.base).toEqual({ k: 1, f: 0.1, m: 1, lambda: 1, lambdaSemi: 1, scenario: 'base' });
    expect(Object.keys(ALPHA_NPC_SCENARIOS)).toEqual(['base', 'offerta_bassa', 'offerta_alta', 'domanda_bassa', 'domanda_alta', 'b05_v1', 'b07_v1', 'b09_v1', 'b10_v1', 'm13_v1']);
  });
  it('Pbase dal registro: fresco con nodi di qualità (1 a Q85), sfuso = ancora seed_bulk_Q90 della cultivar (DEC-242, M12-B02)', () => {
    expect(freshQualityMultiplier(reg, 85)).toBeCloseTo(1, 9);
    expect(alphaPbase(reg, 'fresh_oil', 'Coratina', 85)!.toNumber()).toBeCloseTo(0.795, 9);
    expect(alphaPbase(reg, 'fresh_table', 'Coratina', 85)).toBeNull(); // cultivar senza prezzo da mensa
    expect(alphaPbase(reg, 'bulk_oil', 'Coratina')!.toNumber()).toBeCloseTo(5.2077, 9); // M12-B02: ancora seed_bulk_Q90 (DEC-242)
  });
  it('offerta: ≥ Pbase, crescente col consumo, alla guardia superiore a riserva quasi esaurita', () => {
    const t1 = npcSupplyTotal(reg, 'fresh_oil', pb, 10000, 10000, 1000).toNumber();
    const t2 = npcSupplyTotal(reg, 'fresh_oil', pb, 10000, 5000, 1000).toNumber();
    expect(t1).toBeGreaterThanOrEqual(1000); expect(t2).toBeGreaterThan(t1);
    expect(npcSupplyTotal(reg, 'fresh_oil', pb, 10000, 10, 10).toNumber()).toBeCloseTo(10 * 2.5, 2);
  });
  it('domanda: ≤ Pbase, decrescente col consumo, alla guardia inferiore a domanda quasi esaurita', () => {
    const v1 = npcDemandTotal(reg, 'fresh_oil', pb, 10000, 10000, 1000).toNumber();
    const v2 = npcDemandTotal(reg, 'fresh_oil', pb, 10000, 5000, 1000).toNumber();
    expect(v1).toBeLessThanOrEqual(1000); expect(v2).toBeLessThan(v1);
    expect(npcDemandTotal(reg, 'fresh_oil', pb, 10000, 10, 10).toNumber()).toBeCloseTo(10 * 0.45, 2);
  });
  it('additività: frazionare non cambia il totale (oltre l’arrotondamento al centesimo)', () => {
    const whole = npcSupplyTotal(reg, 'fresh_oil', D(0.8), 20000, 20000, 4000).toNumber();
    let split = 0; for (let r = 20000; r > 16000; r -= 1000) split += npcSupplyTotal(reg, 'fresh_oil', D(0.8), 20000, r, 1000).toNumber();
    expect(Math.abs(whole - split)).toBeLessThanOrEqual(0.04);
    const w2 = npcDemandTotal(reg, 'bulk_oil', D(7), 5000, 5000, 2000).toNumber();
    let s2 = 0; for (let r = 5000; r > 3000; r -= 500) s2 += npcDemandTotal(reg, 'bulk_oil', D(7), 5000, r, 500).toNumber();
    expect(Math.abs(w2 - s2)).toBeLessThanOrEqual(0.04);
  });
  it('nessun arbitraggio: per gli stessi beni il prezzo d’acquisto NPC non supera mai quello di vendita NPC', () => {
    for (const r of [1, 100, 5000, 10000]) expect(npcDemandTotal(reg, 'fresh_oil', pb, 10000, r, Math.min(r, 1)).toNumber()).toBeLessThanOrEqual(npcSupplyTotal(reg, 'fresh_oil', pb, 10000, r, Math.min(r, 1)).toNumber());
  });
});
