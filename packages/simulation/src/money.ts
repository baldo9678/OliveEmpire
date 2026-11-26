import DecimalBase from 'decimal.js';

/**
 * Istanza Decimal isolata per il dominio: precisione elevata, arrotondamento
 * half-up (commerciale) ai confini contabili. Mai float JS per importi (§17).
 */
export const Decimal = DecimalBase.clone({ precision: 40, rounding: DecimalBase.ROUND_HALF_UP });
export type Decimal = InstanceType<typeof Decimal>;
export type DecimalLike = Decimal | string | number;

export const D = (v: DecimalLike): Decimal => new Decimal(v);
export const ZERO = new Decimal(0);

/** Arrotonda al centesimo (contabilità, §17). */
export function roundCent(v: DecimalLike): Decimal {
  return new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Formato canonico per NUMERIC(18,2): stringa con esattamente 2 decimali. */
export function toMoneyString(v: DecimalLike): string {
  return roundCent(v).toFixed(2);
}

export function clamp(v: Decimal, min: DecimalLike, max: DecimalLike): Decimal {
  return Decimal.min(Decimal.max(v, min), max);
}

/** Interpolazione lineare a tratti su punti (x crescente). Estremi: valore costante. */
export function interpolate(points: ReadonlyArray<{ x: DecimalLike; y: DecimalLike }>, x: DecimalLike): Decimal {
  if (points.length === 0) throw new Error('interpolate: nessun punto');
  const xv = D(x);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (xv.lte(first.x)) return D(first.y);
  if (xv.gte(last.x)) return D(last.y);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (xv.lte(b.x)) {
      const t = xv.minus(a.x).div(D(b.x).minus(a.x));
      return D(a.y).plus(D(b.y).minus(a.y).times(t));
    }
  }
  return D(last.y);
}
