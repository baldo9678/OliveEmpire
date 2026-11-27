import { createHash } from 'node:crypto';
import * as v1 from './v1';
import * as v353 from './v353';
import * as v355 from './v355';

export * from './v1';
export * from './v353';
export * as v355 from './v355';

/** Snapshot serializzabile del catalogo corrente, usato per hash e per il seed. */
export function balanceSnapshot() {
  const { BALANCE_VERSION, ...rest } = v1;
  return { version: BALANCE_VERSION, ...rest, v353, v355 };
}

/** JSON con chiavi ordinate, per hash deterministici. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function balanceConfigHash(): string {
  return createHash('sha256').update(stableStringify(balanceSnapshot())).digest('hex');
}
