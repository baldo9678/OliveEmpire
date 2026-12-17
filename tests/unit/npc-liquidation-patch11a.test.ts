import { describe, expect, it } from 'vitest';
import { npcLiquidationActive, npcSemiIntegral, npcSemiInterval, npcSemiMarginalFactor, npcSemiRemaining } from '../../packages/database/src/services/v3522/npc-liquidation-curve';

describe('Patch 11A — liquidazione NPC', () => {
  it('rispetta tutti i nodi e il tetto aziendale', () => {
    expect([0,6000,12000,18000].map(npcSemiMarginalFactor)).toEqual([.95,.95,.85,.65]);
    expect(npcSemiMarginalFactor(23999.999)).toBeCloseTo(.40,6);
    expect(npcSemiMarginalFactor(24000)).toBe(0);
    expect(npcSemiRemaining(72000)).toBe(0);
    expect(() => npcSemiInterval(23000,1001)).toThrow();
  });
  it('integra le fasce senza vantaggio per vendite frazionate', () => {
    expect(npcSemiIntegral(24000)).toBeCloseTo(18750,8);
    let total=0;
    for(let i=0;i<160;i++){const x=npcSemiInterval(i*150,150);total+=x.after-x.before;}
    expect(total).toBeCloseTo(18750,8);
    const x=npcSemiInterval(5000,9000);
    expect(x.after-x.before).toBeCloseTo(npcSemiIntegral(14000)-npcSemiIntegral(5000),8);
  });
  it('limita la nuova regola allo scenario giocabile', () => {
    expect(npcLiquidationActive('m13_v1')).toBe(true);
    expect(npcLiquidationActive('m13_v1+k=1')).toBe(true);
    expect(npcLiquidationActive('b09_v1')).toBe(false);
  });
});
