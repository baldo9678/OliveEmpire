import { officialPriceParams } from '@olive/balance';
import { D, Decimal, roundCent } from './money';

/**
 * Prezzo ufficiale delle olive fresche (§12), uguale per tutto il server:
 *   Qnorm = Q_server × 1000 / N_effective
 *   P = round_cent(Pbase × clamp((Qref / max(Qnorm, ε))^0,65, 0,45, 2,50)),  ε = 1% Qref.
 * Qref e Qnorm nella stessa unità (kg).
 */
export function officialPrice(i: { basePrice: string; referenceKg: string; normalizedKg: string }): Decimal {
  const qRef = D(i.referenceKg);
  const eps = qRef.times(officialPriceParams.epsilonShareOfRef);
  const qNorm = Decimal.max(D(i.normalizedKg), eps);
  const ratio = qRef.div(qNorm).pow(officialPriceParams.elasticityExponent);
  const f = Decimal.min(Decimal.max(ratio, officialPriceParams.clampMin), officialPriceParams.clampMax);
  return roundCent(D(i.basePrice).times(f));
}

export function normalizedQuantity(serverKg: string, nEffective: number): Decimal {
  return D(serverKg).times(1000).div(nEffective);
}

/** Smussamento B: variazione massima per aggiornamento rispetto alla quotazione precedente. */
export function smoothPrice(previous: string | null, target: Decimal, maxChange: string = officialPriceParams.maxChangePerUpdate): Decimal {
  if (previous === null) return target;
  const prev = D(previous);
  const up = roundCent(prev.times(D(1).plus(maxChange)));
  const down = roundCent(prev.times(D(1).minus(maxChange)));
  return Decimal.min(Decimal.max(target, down), up);
}

/** I §12: N_effective = max(minimo, media mobile degli attivi), mai zero. */
export function nEffective(activeCounts: number[], min: number = officialPriceParams.minEffectivePlayers): number {
  if (activeCounts.length === 0) return min;
  const avg = activeCounts.reduce((a, b) => a + b, 0) / activeCounts.length;
  return Math.max(min, Math.round(avg));
}
