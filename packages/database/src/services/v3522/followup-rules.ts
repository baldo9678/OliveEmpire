export function followupSlot(idx:number,pct:number):boolean { return Math.floor((idx+1)*pct/100)>Math.floor(idx*pct/100); }
export function followupProbability(base:number,attempt:number):number { return Math.max(0,Math.min(1,base+0.05*attempt)); }
export function followupStage(converted:boolean,attempt:number):'client'|'lead'|'lost' { return converted?'client':attempt>=2?'lost':'lead'; }
