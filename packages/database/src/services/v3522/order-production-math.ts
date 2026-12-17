/** Copertura reale e pianificata restano separate: i lavori non sono merce finita. */
export function productionGap(required: number, reserved: number, planned: number) {
  if (![required, reserved, planned].every(n => Number.isSafeInteger(n) && n >= 0)) throw new RangeError('Quantità di commessa non valida');
  const uncovered = Math.max(0, required - reserved);
  return { uncovered, unplanned: Math.max(0, uncovered - planned) };
}

/** Stima prudenziale: la coda intera, senza scontare lavoro già svolto.
 * Non certifica la spedizione: guasti, priorità commerciali e logistica restano nel motore.
 */
export function productionFinish(now: number, queueH: number, workH: number) {
  if (![now, queueH, workH].every(Number.isFinite) || queueH < 0 || workH < 0) throw new RangeError('Durata di produzione non valida');
  return now + Math.ceil(queueH * 3_600_000) + Math.ceil(workH * 3_600_000);
}
