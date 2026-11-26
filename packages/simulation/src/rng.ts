import { createHash } from 'node:crypto';

/**
 * RNG deterministico basato su chiave (§7: seed mondo/annata/regione/appezzamento/tipo).
 * Stessa chiave → stesso numero, su qualsiasi worker e in qualsiasi replay.
 * Il risultato va comunque salvato (rng_key) per audit e replay.
 */
export function uniform(key: string): number {
  const h = createHash('sha256').update(key).digest();
  // 53 bit di mantissa: [0, 1)
  const hi = h.readUInt32BE(0) >>> 5; // 27 bit
  const lo = h.readUInt32BE(4) >>> 6; // 26 bit
  return (hi * 67108864 + lo) / 9007199254740992;
}

/** Normale standard via Box–Muller da due uniformi indipendenti derivate dalla chiave. */
export function standardNormal(key: string): number {
  const u1 = Math.max(uniform(`${key}#u1`), 1e-12);
  const u2 = uniform(`${key}#u2`);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Lognormale con media 1 e deviazione log `sigma`. */
export function lognormalMeanOne(key: string, sigma: number): number {
  return Math.exp(sigma * standardNormal(key) - (sigma * sigma) / 2);
}

/** Uniforme in [min, max]. */
export function uniformBetween(key: string, min: number, max: number): number {
  return min + (max - min) * uniform(key);
}
