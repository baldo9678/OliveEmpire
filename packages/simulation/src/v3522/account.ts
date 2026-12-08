/**
 * M11-S02 — funzioni pure dell'account (Balance 3.5.22.14): limiti e budget della vacanza in ore reali effettive su
 * finestra mobile UTC (nessun arrotondamento delle frazioni di giornata), avvisi d'inattività per periodo.
 */
import type { BalanceRegistry } from '@olive/balance/v3522';

const H = 3_600_000;
export interface VacationLimits { maxH: number; budgetH: number; periodH: number }
/** Limiti normativi invariati: `vacation_max_days` × 24 h consecutive, `vacation_budget_rolling_days` × 24 h ogni `vacation_budget_period_days` × 24 h. */
export function vacationLimits(reg: BalanceRegistry): VacationLimits {
  return { maxH: reg.param<number>('account.vacation_max_days') * 24, budgetH: reg.param<number>('account.vacation_budget_rolling_days') * 24, periodH: reg.param<number>('account.vacation_budget_period_days') * 24 };
}
export interface VacationSpan { start: Date; end: Date }
/** Ore di vacanza effettive comprese nell'intervallo [from, to). */
export function vacationHoursIn(spans: readonly VacationSpan[], from: Date, to: Date): number {
  let ms = 0;
  for (const s of spans) { const a = Math.max(s.start.getTime(), from.getTime()); const b = Math.min(s.end.getTime(), to.getTime()); if (b > a) ms += b - a; }
  return ms / H;
}
/**
 * Verifica di una nuova vacanza di `hours` ore dall'istante `at` contro le vacanze già godute (`spans`, quelle in corso
 * troncate ad `at`). Il vincolo più stretto della finestra mobile è quella che termina alla fine della nuova vacanza:
 * ore già godute in [fine − periodo, at) + hours ≤ budget. Restituisce anche il massimo ammissibile ora.
 */
export function vacationRequestCheck(lim: VacationLimits, spans: readonly VacationSpan[], at: Date, hours: number) {
  const blocks: Array<{ code: string; reason: string }> = [];
  if (!(hours > 0) || !Number.isFinite(hours)) blocks.push({ code: 'DURATION', reason: 'Durata non valida' });
  if (hours > lim.maxH + 1e-9) blocks.push({ code: 'MAX_CONSECUTIVE', reason: `Massimo ${lim.maxH} ore consecutive` });
  const usedBefore = (h: number) => vacationHoursIn(spans, new Date(at.getTime() + h * H - lim.periodH * H), at);
  if (hours > 0 && usedBefore(hours) + hours > lim.budgetH + 1e-9) blocks.push({ code: 'BUDGET', reason: `Budget di ${lim.budgetH} ore ogni ${lim.periodH / 24} giorni superato` });
  // massimo ammissibile adesso: ricerca binaria al minuto sul vincolo monotono
  let lo = 0; let hi = lim.maxH;
  if (usedBefore(hi) + hi <= lim.budgetH + 1e-9) lo = hi; else
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (usedBefore(mid) + mid <= lim.budgetH + 1e-9) lo = mid; else hi = mid; }
  const maxNowH = Math.floor(lo * 60 + 1e-6) / 60;
  const usedH = vacationHoursIn(spans, new Date(at.getTime() - lim.periodH * H), at);
  return { ok: blocks.length === 0, blocks, usedH: Number(usedH.toFixed(4)), remainingH: Number(Math.max(0, lim.budgetH - usedH).toFixed(4)), maxNowH };
}
/** Avvisi dovuti nel periodo d'inattività che inizia a `lastAccess` (giorni di `inactive_notice_days` già trascorsi). */
export function inactivityNoticesDue(reg: BalanceRegistry, lastAccess: Date, at: Date): { due: number[]; next: Date | null } {
  const days = reg.param<number[]>('account.inactive_notice_days');
  const el = (at.getTime() - lastAccess.getTime()) / (24 * H);
  const due = days.filter((d) => el + 1e-9 >= d);
  const nx = days.find((d) => el + 1e-9 < d);
  return { due, next: nx === undefined ? null : new Date(lastAccess.getTime() + nx * 24 * H) };
}
