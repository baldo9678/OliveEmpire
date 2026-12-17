/** Limite quantitativo UI: usa la disponibilità restituita dal server e multipli esatti.
 * Non è un preventivo di fattibilità: il server deve ancora verificare tutti i vincoli. */
function decimalParts(n: number): { digits: bigint; scale: number } {
  const [mantissa = '', exponent = '0'] = String(n).toLowerCase().split('e');
  const [whole = '0', fraction = ''] = mantissa.split('.');
  const digits = BigInt(whole + fraction);
  const scale = fraction.length - Number(exponent);
  return scale < 0 ? { digits: digits * 10n ** BigInt(-scale), scale: 0 } : { digits, scale };
}
export function maxStepQuantity(available: number, step: number, apiLimit = 1e9): string {
  if (![available, step, apiLimit].every(Number.isFinite) || available <= 0 || step <= 0 || apiLimit <= 0) return '0';
  const a = decimalParts(Math.min(available, apiLimit)), b = decimalParts(step);
  const scale = Math.max(a.scale, b.scale);
  const x = a.digits * 10n ** BigInt(scale - a.scale), y = b.digits * 10n ** BigInt(scale - b.scale);
  if (y === 0n) return '0';
  const value = (x / y * y).toString().padStart(scale + 1, '0');
  if (!scale) return value;
  return `${value.slice(0, -scale)}.${value.slice(-scale)}`.replace(/0+$/, '').replace(/\.$/, '');
}
