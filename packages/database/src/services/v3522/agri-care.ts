import { cultivarOperationWindows, seededRng, seasonBounds, slotRealH } from '@olive/simulation/v3522';
import type { BalanceRegistry } from '@olive/balance/v3522';
import { many, one, type Queryable } from '../../db';
import type { WorldV3522 } from './context';

// Calibrazione alpha: finestre di esposizione legate alla fenologia; nessuna protezione retroattiva.
export const ACTIVE_DISEASES = ['Mosca olivo', 'Occhio di pavone', 'Lebbra'] as const;
type Protection = { sku: string; from: number; to: number; efficacy: number };
const H = 3_600_000;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export function tillageFactor(completedH: number[], startH: number, endH: number): number {
  // 12% di minore competizione idrica; effetto decrescente fino a 42 ore di gioco.
  const cuts = [startH, endH, ...completedH.flatMap(t => [t,t+42]).filter(t => t > startH && t < endH)].sort((a,b)=>a-b);
  let saving=0;
  for(let i=1;i<cuts.length;i++){
    const a=cuts[i-1]!, b=cuts[i]!, mid=(a+b)/2;
    const cover=Math.max(0,...completedH.filter(t=>t<=mid).map(t=>1-(mid-t)/42));
    saving+=(b-a)*0.12*cover;
  }
  return endH>startH ? 1-saving/(endH-startH) : 1;
}
export function diseaseExposure(reg: BalanceRegistry, cultivar: string, seed: string, rain: number[], completedSlot: number, protections: Protection[], acquiredH=0) {
  const wins=cultivarOperationWindows(reg,cultivar);
  const window=(id:string)=>wins.find(w=>w.passId===id)!;
  const spring=window('FT_1'), summer=window('FT_2'), autumn=window('FT_3');
  const endSeason=reg.param<number>('clock.season_real_h');
  const specs=[
    {name:'Occhio di pavone', from:spring.startH, to:spring.endH+16, skus:['FT01'], fungus:true},
    {name:'Mosca olivo', from:summer.startH, to:autumn.endH+18, skus:['FT02','FT03'], fungus:false},
    {name:'Lebbra', from:autumn.startH, to:autumn.endH+24, skus:['FT01'], fungus:true},
  ];
  const events=reg.param<Array<{event:string;annual_probability:number;loss_range:[number,number]|null}>>('agriculture.disease_events');
  const step=slotRealH(reg);
  const risks=specs.map(s=>{
    const e=events.find(e=>e.event===s.name)!;
    const stop=Math.min(endSeason,s.to), duration=stop-s.from;
    let hazard=0, raw=0;
    for(let i=0;i<=Math.min(completedSlot,rain.length-1);i++){
      const a=Math.max(i*step,s.from,acquiredH), b=Math.min((i+1)*step,stop);
      if(b<=a || duration<=0)continue;
      const wet=clamp(rain[i]!/20,0,1);
      const climate=s.fungus?0.65+0.7*wet:0.85+0.3*wet;
      const eligible=protections.filter(p=>s.skus.includes(p.sku)&&p.from<b&&p.to>a);
      const cuts=[a,b,...eligible.flatMap(p=>[p.from,p.to]).filter(t=>t>a&&t<b)].sort((x,y)=>x-y);
      const rate=-Math.log(1-e.annual_probability)*climate/duration;
      raw+=rate*(b-a);
      for(let j=1;j<cuts.length;j++){
        const x=cuts[j-1]!,y=cuts[j]!,mid=(x+y)/2;
        const efficacy=Math.max(0,...eligible.filter(p=>p.from<=mid&&p.to>mid).map(p=>clamp(p.efficacy,0,1)));
        hazard+=rate*(y-x)*(1-efficacy);
      }
    }
    const rng=seededRng(seed+':'+s.name);
    const probability=1-Math.exp(-hazard), unprotected=1-Math.exp(-raw);
    const threshold=rng(), severity=rng();
    const range=e.loss_range!;
    return {name:s.name,probability,unprotected,loss:threshold<probability?range[0]+severity*(range[1]-range[0]):0};
  });
  return {risks,damage:1-risks.reduce((ret,r)=>ret*(1-r.loss),1)};
}
export async function plotDisease(q: Queryable,w:WorldV3522,plotId:string,cultivar:string,season:number,completedSlot:number,rain:number[]) {
  const start=seasonBounds(w.clock,w.epoch,season).startsAt.getTime();
  const p=await one<{acquired_at:Date;seed:string}>(q,'SELECT p.acquired_at,w.seed FROM agri_plots p JOIN worlds w ON w.id=p.world_id WHERE p.id=$1',[plotId]);
  const rows=await many<{sku:string;applied_at:Date;protected_until:Date;efficacy:string}>(q,
    'SELECT p.sku,p.applied_at,p.protected_until,p.efficacy::text FROM agri_protections p JOIN agri_passes a ON a.id=p.pass_ref WHERE p.plot_id=$1 AND a.season_no=$2',[plotId,season]);
  const protections=rows.map(p=>({sku:p.sku,from:(p.applied_at.getTime()-start)/H,to:(p.protected_until.getTime()-start)/H,efficacy:Number(p.efficacy)}));
  return diseaseExposure(w.reg,cultivar,p.seed+':'+plotId+':'+season,rain,completedSlot,protections,Math.max(0,(p.acquired_at.getTime()-start)/H));
}
