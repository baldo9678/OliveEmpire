/** Patch 11B: alpha commerciale. Quantità intere, importi a quattro decimali. */
export const DRUM_KG = 150;
export const MIN_DRUMS = 50;
export const MIN_HORECA_EUR = 250;
export function minimumOrderUnits(channel: string, priceEur: number): number {
  if (!Number.isFinite(priceEur) || priceEur <= 0) return Infinity;
  if (channel === 'grossista' || channel === 'distributore') return MIN_DRUMS;
  if (channel !== 'HoReCa') return 1;
  const priceTicks = Math.round(priceEur * 10000);
  return priceTicks > 0 ? Math.ceil(MIN_HORECA_EUR * 10000 / priceTicks) : Infinity;
}
export function packagedWholesaleUnits(remaining:number,net:number,normalUnits:number,perPallet:number):number {
  if(!Number.isFinite(remaining)||!(net>0)||!Number.isSafeInteger(perPallet)||perPallet<=0)return 0;
  const cap=Math.floor((remaining/net+1e-9)/perPallet)*perPallet;
  return cap>=perPallet ? Math.min(cap,Math.max(perPallet,Math.floor(normalUnits/perPallet)*perPallet)):0;
}
export function orderUnitsWithMinimum(remaining: number, net: number, normalUnits: number, channel: string, price: number): number {
  if (!Number.isFinite(remaining) || !(net > 0)) return 0;
  const units = Math.max(normalUnits, minimumOrderUnits(channel, price));
  return Number.isSafeInteger(units) && units > 0 && units <= Math.floor(remaining / net) ? units : 0;
}
