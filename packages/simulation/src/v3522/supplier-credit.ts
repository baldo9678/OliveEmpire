import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, type Decimal, type DecimalLike } from '../money';

/**
 * Credito fornitori (Master §9, Balance 3.5.22.6, P0-13 approvato).
 * - Massimale unico per azienda, condiviso tra tutti i fornitori NPC:
 *   `disponibile = max(0, f × max(patrimonio_prudenziale, 0) − esposizione_aperta)`, f = `market.supplier_credit_cap.prudential_equity_fraction`.
 * - Anticipo minimo e giorno di saldo dal punteggio del fornitore (`market.supplier_credit`), invariati.
 * Funzioni pure: il patrimonio e l'esposizione arrivano dal ledger e dagli impegni (database/services/v3522/supplier-credit.ts).
 */

export interface SupplierCreditTerms { score: number; advance: Decimal; balanceDay: string }

/** Fascia del punteggio: la più alta con `score_min` ≤ punteggio. */
export function supplierCreditTerms(reg: BalanceRegistry, score: number): SupplierCreditTerms {
  const tiers = [...reg.param<Array<{ score_min: number; advance: number; balance_day: string }>>('market.supplier_credit')].sort((a, b) => a.score_min - b.score_min);
  const t = tiers.filter((x) => x.score_min <= score).pop();
  if (!t) throw new Error(`Nessuna fascia di credito fornitore per il punteggio ${score}`);
  return { score, advance: D(t.advance), balanceDay: t.balance_day };
}

/** Punteggio iniziale dell'affidabilità commerciale (`market.supplier_score_initial`). */
export const supplierScoreInitial = (reg: BalanceRegistry): number => reg.param<number>('market.supplier_score_initial');

/** Massimale lordo: f × max(patrimonio, 0). */
export function supplierCreditCeiling(reg: BalanceRegistry, prudentialEquity: DecimalLike): Decimal {
  const f = reg.param<{ prudential_equity_fraction: number }>('market.supplier_credit_cap').prudential_equity_fraction;
  return D(f).times(Decimal_max0(prudentialEquity)).toDecimalPlaces(2, 1);
}

/** Credito disponibile: max(0, massimale − esposizione aperta). */
export function supplierCreditAvailable(reg: BalanceRegistry, prudentialEquity: DecimalLike, exposure: DecimalLike): Decimal {
  const a = supplierCreditCeiling(reg, prudentialEquity).minus(D(exposure));
  return a.gt(0) ? a : D(0);
}

/**
 * Ripartizione dell'importo dell'ordine: l'anticipo è un minimo (si può pagare di più in liquidità).
 * credito = min(totale × (1 − anticipo), disponibile), arrotondato per difetto al centesimo; liquidità = totale − credito.
 */
export function supplierPaymentSplit(total: DecimalLike, advance: DecimalLike, available: DecimalLike): { creditEur: Decimal; cashEur: Decimal } {
  const t = D(total);
  const wanted = t.times(D(1).minus(D(advance))).toDecimalPlaces(2, 1);
  const credit = Decimal_max0(Decimal_min(wanted, D(available).toDecimalPlaces(2, 1)));
  return { creditEur: credit, cashEur: t.minus(credit) };
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/**
 * Scadenza del saldo: primo inizio del giorno `balanceDay` strettamente successivo a `after`, sul calendario del mondo
 * (epoch al lunedì 00:00 UTC, Master §2). Nessuna ora inventata: il giorno inizia al confine del calendario del mondo.
 */
export function supplierBalanceDue(epoch: Date, after: Date, balanceDay: string): Date {
  const idx = WEEKDAYS.indexOf(balanceDay);
  if (idx < 0) throw new Error(`Giorno di saldo non valido: ${balanceDay}`);
  const dayMs = 86_400_000; const weekMs = 7 * dayMs;
  const week = Math.floor((after.getTime() - epoch.getTime()) / weekMs);
  let due = epoch.getTime() + week * weekMs + idx * dayMs;
  while (due <= after.getTime()) due += weekMs;
  return new Date(due);
}

function Decimal_max0(x: DecimalLike): Decimal { const d = D(x); return d.gt(0) ? d : D(0); }
function Decimal_min(a: Decimal, b: Decimal): Decimal { return a.lt(b) ? a : b; }
