/** Formattazione it-IT senza passare da float per i valori contabili (Design System §6). */
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Decimale testuale `-1234.5` → `-1.234,5`. Non arrotonda: mostra le cifre ricevute (o `minFraction` zeri). */
export function formatDecimal(value: string, minFraction = 0): string {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) return value;
  const frac = (m[3] ?? '').padEnd(minFraction, '0');
  return `${m[1] ?? ''}${group(m[2]!)}${frac ? `,${frac}` : ''}`;
}

/** EUR con simbolo e due decimali minimi: `250000.00` → `€ 250.000,00`. Segno davanti al simbolo. */
export function formatMoney(value: string): string {
  const neg = value.trim().startsWith('-');
  const body = formatDecimal(neg ? value.trim().slice(1) : value, 2);
  return `${neg ? '−' : ''}€ ${body}`;
}

export const UNIT_LABEL: Record<string, string> = { kg: 'kg', L: 'L', ha: 'ha', m2: 'm²', pallet: 'pallet', pieces: 'pezzi', t: 't' };

export function formatQuantity(value: string, unit: keyof typeof UNIT_LABEL | string): string {
  return `${formatDecimal(value)} ${UNIT_LABEL[unit] ?? unit}`;
}

const TIME = new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
/** Istante del server con fuso esplicito (UTC), come richiesto dal Design System §6. */
export const formatServerTime = (iso: string): string => `${TIME.format(new Date(iso))} UTC`;
const DATE = new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const formatDateTimeUtc = (iso: string): string => `${DATE.format(new Date(iso))} UTC`;

/** Durata reale: `2h 15m`, `45s`. Mai ore operative o annate (tempi reali, operativi e annate restano distinti). */
export function formatRealDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (d > 0) return `${d}g ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(r).padStart(2, '0')}s`;
  return `${r}s`;
}
