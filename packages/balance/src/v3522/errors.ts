/** Errori del registro Balance v3.5.22 (M00). Nessun fallback: ogni lacuna diventa un errore esplicito. */

export class BalanceValidationError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Balance v3.5.22 non valido (${issues.length} problemi):\n- ${issues.slice(0, 30).join('\n- ')}${issues.length > 30 ? '\n- …' : ''}`);
    this.name = 'BalanceValidationError';
  }
}

/**
 * Parametro elencato in `meta.pending_notes`: non calibrato. L'azione che ne dipende resta non disponibile nel
 * prototipo (Master §1, §18) e il lancio pubblico è bloccato. Mai sostituirlo con zero o un valore inventato.
 */
export class PendingParameterError extends Error {
  readonly code = 'BALANCE_PARAMETER_PENDING';
  constructor(readonly path: string, readonly pendingKey: string, readonly note: string) {
    super(`Parametro "${path}" non disponibile: in attesa di calibrazione (${pendingKey}: ${note})`);
    this.name = 'PendingParameterError';
  }
}

/** Il percorso esiste ma vale `null` senza essere pending: non applicabile alla variante richiesta. */
export class NotApplicableParameterError extends Error {
  readonly code = 'BALANCE_PARAMETER_NOT_APPLICABLE';
  constructor(readonly path: string) {
    super(`Parametro "${path}" non applicabile (null nel registro): usare optional() se la variante lo prevede`);
    this.name = 'NotApplicableParameterError';
  }
}

/** Il percorso non esiste nel registro. */
export class UnknownParameterError extends Error {
  readonly code = 'BALANCE_PARAMETER_UNKNOWN';
  constructor(readonly path: string) {
    super(`Parametro "${path}" inesistente nel Balance v3.5.22`);
    this.name = 'UnknownParameterError';
  }
}
