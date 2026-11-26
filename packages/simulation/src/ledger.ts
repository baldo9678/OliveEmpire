import { debitNormalTypes, type AccountType } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, Decimal, ZERO, type DecimalLike } from './money';

/**
 * Regole pure di partita doppia (§17). La persistenza applica le stesse
 * regole anche a livello DB (trigger deferred), questa è la prima linea di difesa.
 */
export interface PostingLine {
  accountCode: string;
  debit?: DecimalLike;
  credit?: DecimalLike;
}

export interface PostingDraft {
  companyId: string;
  /** Identificatore dell'evento di business che genera la registrazione. */
  eventId: string;
  /** Distingue più registrazioni per lo stesso evento (unique company+event+key). */
  postingKey: string;
  effectiveAt: Date;
  description: string;
  lines: PostingLine[];
}

export interface NormalizedLine {
  accountCode: string;
  debit: string;
  credit: string;
}

/**
 * Valida e normalizza: ogni riga ha un solo lato positivo, al centesimo esatto,
 * almeno due righe, Dare = Avere. Lancia UNBALANCED_ENTRY altrimenti.
 */
export function normalizePosting(draft: PostingDraft): NormalizedLine[] {
  if (draft.lines.length < 2) {
    throw new DomainError('UNBALANCED_ENTRY', 'Una registrazione richiede almeno due righe');
  }
  let totalDebit = ZERO;
  let totalCredit = ZERO;
  const out: NormalizedLine[] = draft.lines.map((l, i) => {
    const debit = l.debit === undefined ? ZERO : D(l.debit);
    const credit = l.credit === undefined ? ZERO : D(l.credit);
    if (debit.decimalPlaces() > 2 || credit.decimalPlaces() > 2) {
      throw new DomainError('UNBALANCED_ENTRY', `Riga ${i}: importi contabili ammessi solo al centesimo`);
    }
    const oneSide = (debit.gt(0) && credit.eq(0)) || (credit.gt(0) && debit.eq(0));
    if (!oneSide) {
      throw new DomainError('UNBALANCED_ENTRY', `Riga ${i}: esattamente un lato positivo richiesto`);
    }
    totalDebit = totalDebit.plus(debit);
    totalCredit = totalCredit.plus(credit);
    return { accountCode: l.accountCode, debit: debit.toFixed(2), credit: credit.toFixed(2) };
  });
  if (!totalDebit.eq(totalCredit)) {
    throw new DomainError('UNBALANCED_ENTRY', 'Dare ≠ Avere', {
      debit: totalDebit.toFixed(2),
      credit: totalCredit.toFixed(2),
    });
  }
  return out;
}

/** Saldo con segno naturale del conto: Dare−Avere per attivo/costi, Avere−Dare per gli altri. */
export function signedBalance(type: AccountType, debitTotal: DecimalLike, creditTotal: DecimalLike): Decimal {
  const d = D(debitTotal);
  const c = D(creditTotal);
  return debitNormalTypes.includes(type) ? d.minus(c) : c.minus(d);
}

/** available_cash = ledger_cash − reservations (§17). */
export function availableCash(ledgerCash: DecimalLike, reserved: DecimalLike): Decimal {
  return D(ledgerCash).minus(reserved);
}
