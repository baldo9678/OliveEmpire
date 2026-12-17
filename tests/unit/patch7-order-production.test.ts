import { describe, expect, it } from 'vitest';
import { productionGap, productionFinish } from '../../packages/database/src/services/v3522/order-production-math';

describe('Patch 7 D — fabbisogno di produzione (non è copertura)',()=>{
  it('nessuna scorta e nessun lavoro',()=>expect(productionGap(600,0,0)).toEqual({uncovered:600,unplanned:600}));
  it('separa il riservato da ciò che è soltanto pianificato',()=>expect(productionGap(600,150,100)).toEqual({uncovered:450,unplanned:350}));
  it('non autorizza ulteriore quantità se tutti i pezzi mancanti sono pianificati',()=>expect(productionGap(100,30,70)).toEqual({uncovered:70,unplanned:0}));
  it('eccedenza di produzione o di riserve: non crea fabbisogno negativo',()=>{
    expect(productionGap(100,80,40)).toEqual({uncovered:20,unplanned:0});
    expect(productionGap(100,120,0)).toEqual({uncovered:0,unplanned:0});
  });
  it('rifiuta input negativi, frazionari o non finiti',()=>{
    for(const args of [[-1,0,0],[1,0.5,0],[1,0,Infinity],[1,NaN,0]] as const)expect(()=>productionGap(args[0],args[1],args[2])).toThrow(RangeError);
  });
  it('fine stimata in ore reali, include la coda e arrotonda per eccesso',()=>{
    expect(productionFinish(1000,3,2.5)).toBe(1000+5.5*3_600_000);
    expect(productionFinish(0,0.00000001,0.00000001)).toBe(2);
    expect(()=>productionFinish(0,-1,1)).toThrow(RangeError);
  });
});
