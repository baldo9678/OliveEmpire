/** Physical stock forecast; no reservation, new production or harvest is invented. */
export type StockSource={id:string;district:string;pool:string;reference:string|null;net:number;totalNet?:number;quality:number;expiresAt:number|null;retailOnly?:boolean};
export type StockDemand={id:string;district:string;pool:string;reference:string;netPerUnit:number;requiredNet:number;reservedNet:number;qMin:number|null;deadline:number;allowRetail?:boolean};
export function productPool(reference:string):string {
  const [cv,method,product]=reference.split('|');
  return [cv,method,(product??'').replace(/ (GDO|sfuse)$/,'')].join('|');
}
const clean=(n:number)=>Math.round(Math.max(0,n)*1e6)/1e6;
export function stockCoverage(sources:readonly StockSource[], commitments:readonly StockDemand[], offers:readonly StockDemand[][]) {
  const balances=new Map(sources.map(s=>[s.id,s.net]));
  const view=(d:StockDemand, left:Map<string,number>)=>{
    const suitable=sources.filter(s=>(!s.retailOnly||d.allowRetail===true)&&s.district===d.district&&s.pool===d.pool&&(d.qMin===null||s.quality>=d.qMin)&&(s.expiresAt===null||s.expiresAt>d.deadline));
    const exact=suitable.filter(s=>s.reference===d.reference);
    const bulk=suitable.filter(s=>s.reference===null);
    const sum=(rows:StockSource[],b:Map<string,number>)=>rows.reduce((n,s)=>n+(b.get(s.id)??0),0);
    const physicalNet=clean([...exact,...bulk].reduce((n,s)=>n+(s.totalNet??s.net),0));
    const readyNet=clean(sum(exact,balancesOriginal));const bulkNet=clean(sum(bulk,balancesOriginal));
    const readyAfter=clean(sum(exact,left));const bulkAfter=clean(sum(bulk,left));
    const outstanding=clean(d.requiredNet-d.reservedNet);
    let remaining=outstanding;
    for(const s of [...exact,...bulk]){
      const free=left.get(s.id)??0;const take=Math.min(free,remaining);
      left.set(s.id,clean(free-take));remaining=clean(remaining-take);
      if(remaining===0)break;
    }
    const availableNet=clean(readyAfter+bulkAfter);
    const otherCommittedNet=clean(commitments.filter(x=>x.id!==d.id&&x.district===d.district&&x.pool===d.pool).reduce((n,x)=>n+Math.max(0,x.requiredNet-x.reservedNet),0));
    return {requiredNet:d.requiredNet,reservedNet:d.reservedNet,physicalNet,readyNet,bulkNet,availableNet,committedNet:clean(readyNet+bulkNet-availableNet),otherCommittedNet,missingNet:remaining};
  };
  const balancesOriginal=new Map(balances);
  const open=new Map(commitments.map(d=>[d.id,view(d,balances)]));
  const pending=new Map<string,ReturnType<typeof view>>();
  for(const basket of offers){const copy=new Map(balances);for(const d of basket)pending.set(d.id,view(d,copy));}
  return new Map([...open,...pending]);
}
