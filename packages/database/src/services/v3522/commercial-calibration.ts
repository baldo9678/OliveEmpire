/** Calibration for industrial alpha only. Time expressed in real game hours. */
export const wholesaleContactRate=0.25;
export const wholesaleOrderIntervalHours=24;
/** Maximum per order, based on the agent who acquired the customer, not the highest-ranked hire. */
export const wholesaleDrumsByAgent:Readonly<Record<string,number>>=Object.freeze({
  Locale:75, Regionale:150, Nazionale:300, 'Export manager':500, 'International Key Account':500,
});
export const wholesaleMaxDrums=wholesaleDrumsByAgent.Regionale!;
export function wholesaleDrumLimit(agentType:string|null|undefined):number {
  return typeof agentType==='string' && Object.hasOwn(wholesaleDrumsByAgent,agentType)?wholesaleDrumsByAgent[agentType]!:50;
}
export const wholesaleMaxPallets=2;
export const wholesaleContactSlot=(idx:number)=>idx%Math.round(1/wholesaleContactRate)===0;
export const horecaCompanyDailyLimit=(agents:number)=>2+2*Math.max(0,Math.floor(agents));
export const wholesaleCompanyDailyLimit=(dedicatedAgents:number)=>Math.max(1,Math.floor((dedicatedAgents+1)/2));
/** Count distinct products, not packaging sizes or multiple lines of the same product. */
export function catalogCoverage(keys:readonly string[]):number {
  const products=new Set(keys.map(k=>k.split('|')).filter(p=>p.length>=5).map(p=>JSON.stringify([p[0],p[1],p[2]==='intere sfuse'?'intere':p[2]])));
  // Diminishing returns after five genuine products; a narrow catalog remains viable.
  return Math.min(1,products.size/5);
}
export function orderOpportunityProbability(keys:readonly string[],wholesale:boolean):number {
  if(!wholesale && keys.some(isOilReference)) return 0.6;
  return catalogCoverage(keys)*(wholesale?0.25:0.6);
}

/** Catalog breadth also controls the sustainable company-level cadence, even with a saturated CRM. */
export function catalogSpacingHours(keys:readonly string[],dailyCapacity:number):number {return 24/(Math.max(1,dailyCapacity)*catalogCoverage(keys));}

export const isOilReference=(key:string)=>key.split('|')[3]==='IM';

/** A single draw per customer. A successful oil draw cannot unlock a narrow table range.
 * The daily agent ceiling is enforced separately by the order window. */
export function horecaSelection<T extends {product:'oil'|'table';referenceKey:string}>(
  items:readonly T[],draw:number,tableReady:boolean
):T[]{
  const table=items.filter(x=>x.product==='table');
  const acceptTable=tableReady && draw<orderOpportunityProbability(table.map(x=>x.referenceKey),false);
  return items.filter(x=>x.product==='oil'?draw<0.6:acceptTable);
}
