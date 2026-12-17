/** Alpha 11D: real hours, promised availability is fixed on the offer. */
export const HOUR = 3600000;
export const ORDER_TIMING_VERSION = 1;
export function b2bTiming(channel: string) {
  const h = channel === 'HoReCa' ? 24 : channel === 'grossista' ? 36 : 48;
  return { acceptH: h, shipH: h, graceH: 24 };
}
export function promisedDeadline(acceptedAt: Date, readyFrom: Date | null, shipH: number): Date {
  return new Date(Math.max(acceptedAt.getTime(), readyFrom?.getTime() ?? 0) + shipH * HOUR);
}
export function spotLateRate(lateH: number): number { return lateH > 12 ? .05 : lateH > 6 ? .02 : 0; }
export function validReadyDate(date: Date, now: Date, horizonH: number): boolean {
  return Number.isFinite(date.getTime()) && date.getTime() <= now.getTime() + horizonH * HOUR;
}
