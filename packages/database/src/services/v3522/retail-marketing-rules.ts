export const BRAND_POINTS = { visual_identity: 10, design_packaging: 20, rebrand: 40 } as const;
export type BrandKind = keyof typeof BRAND_POINTS;
export type MarketingKind = BrandKind | 'awareness';
export type AwarenessCurve = Array<[number,number]>;
function interpolate(nodes: AwarenessCurve, x: number): number {
  if (!Number.isFinite(x) || !nodes.length) throw new RangeError('Curva awareness non valida');
  if (x <= nodes[0]![0]) return nodes[0]![1];
  for (let i=1;i<nodes.length;i++) {
    const [a,b]=nodes[i-1]!; const [c,d]=nodes[i]!;
    if (x<=c) return b+(d-b)*(x-a)/(c-a);
  }
  return nodes[nodes.length-1]![1];
}
export const awarenessCost = (curve: AwarenessCurve, points: number) => interpolate(curve,points);
export const awarenessFromCost = (curve: AwarenessCurve, cost: number) => interpolate(curve.map(([p,e]):[number,number]=>[e,p]),cost);
export const decayedAwareness = (points: number, elapsed: number, rate: number) => points * Math.pow(1-rate,Math.max(0,elapsed));
export function awarenessPurchase(curve: AwarenessCurve, current: number, budget: number) {
  if (!Number.isFinite(budget)||budget<0) throw new RangeError('Budget awareness non valido');
  const start=awarenessCost(curve,current); const cap=awarenessCost(curve,100);
  // Round down the affordable expenditure to cents, so never charge past the curve cap.
  const spend=Math.max(0,Math.floor((Math.min(budget,cap-start)+1e-8)*100)/100);
  return {spend,pointsAfter:awarenessFromCost(curve,start+spend)};
}
