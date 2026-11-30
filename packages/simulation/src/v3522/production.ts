import { D, type Decimal, type DecimalLike } from '../money';

/**
 * M01-c — Output progressivo dei job (Master §2: «Output progressivo ogni tick con ultimo intervallo parziale: non
 * arrotondare capacità al tick e non perdere l'output finale»). Funzioni pure; i ritmi arrivano già convertiti
 * in unità per ora reale da `effectiveRatePerRealH`.
 */

const MS_H = 3_600_000;

export interface ContinuousJob {
  startAt: Date;
  /** Unità per ora reale (già compressa e con frazione di turno). */
  ratePerRealH: DecimalLike;
  /** Quantità totale autorizzata (input da lavorare). */
  totalQty: DecimalLike;
}

/** Istante di fine, arrotondato per eccesso al secondo (timestamp autorevole al secondo). */
export function continuousEndAt(job: ContinuousJob): Date {
  const rate = D(job.ratePerRealH);
  if (rate.lte(0)) throw new Error('Ritmo nullo: il job non può terminare');
  const ms = D(job.totalQty).div(rate).times(MS_H);
  return new Date(job.startAt.getTime() + ms.div(1000).ceil().times(1000).toNumber());
}

/** Quantità cumulata all'istante `at`: min(totale, ritmo × ore trascorse); 0 prima dell'inizio. */
export function cumulativeOutput(job: ContinuousJob, at: Date): Decimal {
  const elapsed = at.getTime() - job.startAt.getTime();
  if (elapsed <= 0) return D(0);
  const q = D(job.ratePerRealH).times(elapsed).div(MS_H);
  return Decimal_min(q, D(job.totalQty));
}

function Decimal_min(a: Decimal, b: Decimal): Decimal {
  return a.lt(b) ? a : b;
}

/** Confini di tick tra `from` (escluso) e `to` (incluso), più l'ultimo istante parziale. */
export function tickBoundaries(startAt: Date, endAt: Date, tickMin: number): Date[] {
  if (!(tickMin > 0)) throw new Error('Tick non valido');
  const step = tickMin * 60_000;
  const out: Date[] = [];
  for (let t = startAt.getTime() + step; t < endAt.getTime(); t += step) out.push(new Date(t));
  out.push(endAt);
  return out;
}

/**
 * Delta da contabilizzare a un tick: cumulato(at) − già prodotto. Mai negativo; idempotente rispetto al
 * prodotto registrato (un replay allo stesso istante restituisce 0).
 */
export function tickDelta(job: ContinuousJob, at: Date, alreadyProduced: DecimalLike): Decimal {
  const d = cumulativeOutput(job, at).minus(alreadyProduced);
  return d.gt(0) ? d : D(0);
}

/**
 * Processi a lotti (es. ST, `industry.st_batch_work_h`): numero di lotti completi nelle ore operative
 * disponibili, anche più cicli dentro un tick, senza dividere due volte la portata (Master §6).
 */
export function completedBatches(availableWorkH: DecimalLike, batchWorkH: DecimalLike): number {
  const b = D(batchWorkH);
  if (b.lte(0)) throw new Error('Durata lotto non valida');
  const a = D(availableWorkH);
  return a.lte(0) ? 0 : a.div(b).floor().toNumber();
}
