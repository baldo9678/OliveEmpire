/** Playable UX Alpha — NPC residual channel for table-olive semiproducts.
 * Quantity axis: cumulative kg sold by the company in the current annata.
 * The integral is a weighted quantity, not a euro amount. Monetary rounding is
 * performed once at the cumulative endpoints by the service with Decimal.
 */
export const NPC_SEMI_LIMIT_KG = 24_000;
export const NPC_SEMI_DISTRICT_SHARE = 0.05;
const BANDS = [
  { from: 0, to: 6000, start: 0.95, end: 0.95 },
  { from: 6000, to: 12000, start: 0.95, end: 0.85 },
  { from: 12000, to: 18000, start: 0.85, end: 0.65 },
  { from: 18000, to: 24000, start: 0.65, end: 0.40 },
] as const;

/** Only the current playable sandbox, not historic validation scenarios. */
export function npcLiquidationActive(scenario: string): boolean {
  return scenario === 'm13_v1' || scenario.startsWith('m13_v1+');
}
export function npcSemiRemaining(soldKg: number): number {
  if (!Number.isFinite(soldKg) || soldKg < 0) throw new RangeError('Cumulato NPC non valido');
  return Math.max(0, NPC_SEMI_LIMIT_KG - soldKg);
}
/** Factor on the next infinitesimal kg; 0 once the individual cap is exhausted. */
export function npcSemiMarginalFactor(soldKg: number): number {
  if (!Number.isFinite(soldKg) || soldKg < 0) throw new RangeError('Cumulato NPC non valido');
  if (soldKg >= NPC_SEMI_LIMIT_KG) return 0;
  const b = BANDS.find(x => soldKg < x.to)!;
  return b.start + (b.end - b.start) * (soldKg - b.from) / (b.to - b.from);
}
/** Exact trapezoid integration by segment, returning equivalent kg at Pbase. */
export function npcSemiIntegral(kg: number): number {
  if (!Number.isFinite(kg) || kg < 0 || kg > NPC_SEMI_LIMIT_KG + 1e-8) throw new RangeError('Quantità oltre il tetto NPC');
  return BANDS.reduce((total, b) => {
    const width = Math.max(0, Math.min(kg, b.to) - b.from);
    const last = b.start + (b.end - b.start) * width / (b.to - b.from);
    return total + width * (b.start + last) / 2;
  }, 0);
}
export function npcSemiInterval(soldKg: number, qtyKg: number): { before: number; after: number } {
  if (!Number.isFinite(qtyKg) || qtyKg <= 0 || qtyKg > npcSemiRemaining(soldKg) + 1e-8) throw new RangeError('Quantità oltre il residuo NPC');
  return { before: npcSemiIntegral(soldKg), after: npcSemiIntegral(Math.min(NPC_SEMI_LIMIT_KG, soldKg + qtyKg)) };
}
