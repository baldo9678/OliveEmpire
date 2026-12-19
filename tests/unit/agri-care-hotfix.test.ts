import { describe,it,expect } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { slotsPerSeason } from '@olive/simulation/v3522';
import { diseaseExposure,tillageFactor } from '../../packages/database/src/services/v3522/agri-care';
const reg=loadBalance();
const rain=Array(slotsPerSeason(reg)).fill(20);
const cultivar='Nocellara';
const run=(seed:string,protections:Parameters<typeof diseaseExposure>[5]=[],slot=rain.length-1)=>diseaseExposure(reg,cultivar,seed,rain,slot,protections);
describe('AGRI01 effetti agricoli',()=>{
  it('trinciatura: effetto solo dopo completamento, decade, non si somma',()=>{
    expect(tillageFactor([],0,1)).toBe(1);
    expect(tillageFactor([2],0,1)).toBe(1);
    expect(tillageFactor([0],0,1)).toBeLessThan(.89);
    expect(tillageFactor([0,0],0,1)).toEqual(tillageFactor([0],0,1));
    expect(tillageFactor([0],42,43)).toBe(1);
    expect(tillageFactor([.5],0,1)).toBeGreaterThan(tillageFactor([0],0,1));
  });
  it('prevenzione specifica, niente protezione futura, sovrapposizione non cumulativa',()=>{
    const raw=run('test'), p={sku:'FT01',from:0,to:168,efficacy:.7}, shield=run('test',[p]);
    const fly=(r:typeof raw)=>r.risks.find(x=>x.name==='Mosca olivo')!;
    const fungus=(r:typeof raw)=>r.risks.find(x=>x.name==='Occhio di pavone')!;
    expect(fungus(shield).probability).toBeLessThan(fungus(raw).probability);
    expect(fly(shield)).toEqual(fly(raw));
    expect(run('test',[p,p])).toEqual(shield);
    expect(run('test',[{...p,from:170,to:190}])).toEqual(raw);
    expect(run('test',[],0).damage).toBe(0);
    expect(run('test')).toEqual(raw);
  });
  it('proteggere riduce le perdite effettive su più annate, senza creare resa',()=>{
    let raw=0, protectedLoss=0;
    for(let i=0;i<100;i++){
      const seed='test-'+i;
      const a=run(seed),b=run(seed,['FT01','FT02'].map(sku=>({sku,from:0,to:168,efficacy:.75})));
      expect(b.damage).toBeLessThanOrEqual(a.damage);
      raw+=a.damage;protectedLoss+=b.damage;
    }
    expect(protectedLoss).toBeLessThan(raw);
  });
});
