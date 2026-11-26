/**
 * Formattazione italiana (€, virgola decimale). I valori arrivano come stringhe decimali
 * dall'API: si formattano senza mai passare per aritmetica float.
 */
export function formatEuro(decimal: string, opts: { cents?: boolean } = {}): string {
  const negative = decimal.startsWith('-');
  const [intPart = '0', frac = ''] = (negative ? decimal.slice(1) : decimal).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const cents = (frac + '00').slice(0, 2);
  const showCents = opts.cents ?? cents !== '00';
  return `${negative ? '−' : ''}€ ${grouped}${showCents ? `,${cents}` : ''}`;
}

export function formatDecimal(decimal: string, digits = 2): string {
  const n = Number(decimal);
  return n.toLocaleString('it-IT', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatPercent(decimalRate: string, digits = 1): string {
  return `${(Number(decimalRate) * 100).toLocaleString('it-IT', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

export function formatDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('it-IT', {
    timeZone, weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso));
}

export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} g ${h} h ${m.toString().padStart(2, '0')} min`;
  return `${h} h ${m.toString().padStart(2, '0')} min ${(s % 60).toString().padStart(2, '0')} s`;
}

export function tzAbbrev(timeZone: string, at = new Date()): string {
  const part = new Intl.DateTimeFormat('it-IT', { timeZone, timeZoneName: 'short' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName');
  return part?.value ?? timeZone;
}

export const LAND_LABELS: Record<string, Record<string, string>> = {
  fertility: { low: 'Bassa', medium: 'Media', high: 'Alta', excellent: 'Eccellente' },
  water: { none: 'Assente', medium: 'Media', high: 'Elevata' },
  slope: { steep: 'Elevata', moderate: 'Moderata', flat: 'Pianeggiante' },
};

/** Sottrazione di importi decimali in centesimi interi (BigInt): niente float sui soldi. */
export function subtractMoney(a: string, b: string): string {
  const cents = (s: string) => {
    const neg = s.startsWith('-');
    const [i = '0', f = ''] = (neg ? s.slice(1) : s).split('.');
    const v = BigInt(i) * 100n + BigInt((f + '00').slice(0, 2));
    return neg ? -v : v;
  };
  const r = cents(a) - cents(b);
  const abs = r < 0n ? -r : r;
  return `${r < 0n ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export function formatKg(kg: number | string, digits = 0): string {
  const n = Number(kg);
  if (n >= 10_000) return `${(n / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} t`;
  return `${n.toLocaleString('it-IT', { maximumFractionDigits: digits, minimumFractionDigits: 0 })} kg`;
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h > 0 ? `${h} h ${m.toString().padStart(2, '0')} min` : `${m} min`;
}

/** Classi di calibro v2.1 (frutti/kg) e destinazione molitura: etichette brevi. */
export const CATEGORY_SHORT: Record<string, string> = {
  super_mammouth: 'Super Mammouth ≤100/kg', mammouth: 'Mammouth 101–110/kg', super_colossal: 'Super Colossal 111–120/kg', colossal: 'Colossal 121–140/kg',
  giants: 'Giants 141–160/kg', extra_jumbo: 'Extra Jumbo 161–180/kg', jumbo: 'Jumbo 181–200/kg', extra_large: 'Extra Large 201–230/kg',
  large: 'Large 231–260/kg', medium: 'Medium 261–320/kg', small: 'Small >320/kg', oil: 'Da olio',
};

export const TASK_LABELS: Record<string, string> = {
  pruning: 'Potatura', fertilization: 'Concimazione', treatment: 'Trattamento', mulching: 'Trinciatura',
  irrigation: 'Irrigazione', monitoring: 'Sopralluogo', harvest: 'Raccolta',
  calibration: 'Crivellatura', milling: 'Molitura', table_load: 'Carico nei contenitori', debittering: 'Deamarizzazione', fermentation: 'Salamoia e maturazione', treatment_do: 'Dolcificata (fusti rossi)', treatment_sv: 'Sivigliana (silos PRFV)', container_cleaning: 'Pulizia contenitori', bottling: 'Imbottigliamento', transfer: 'Trasporto',
  crushing: 'Schiacciatura', pitting: 'Denocciolatura', pate: 'Patè', seasoning: 'Condimento', jarring: 'Invasettamento', traying: 'Vaschette', bucketing: 'Secchielli', olive_drumming: 'Fusti di olive', oil_drumming: 'Fusti e taniche d’olio', ibc_filling: 'IBC d’olio',
};

/** Quantità nell'unità del prodotto: kg, litri o unità (bottiglie). */
export function formatQty(v: number | string, unit: string, digits = 1): string {
  const n = Number(v);
  if (unit === 'unit') return `${Math.floor(n + 1e-9).toLocaleString('it-IT')} pz`;
  if (unit === 'l') return `${n.toLocaleString('it-IT', { maximumFractionDigits: digits })} l`;
  if (unit === 'ha') return `${n.toLocaleString('it-IT', { maximumFractionDigits: 2 })} ha`;
  return formatKg(n, digits);
}

export const STATUS_LABELS: Record<string, string> = {
  running: 'In corso', blocked: 'Bloccata', paused: 'In pausa', queued: 'In coda', completed: 'Completata', cancelled: 'Interrotta', failed: 'Fallita',
};

/** Nomi brevi dei prodotti sfusi negoziabili; i formati confezionati si leggono dal codice (catalogo v3.0). */
const BULK_NAMES: Record<string, string> = {
  oil_bulk: 'Olio sfuso', olive_sivigliana: 'Olive alla sivigliana', olive_debittered: 'Olive deamarizzate', olive_schiacciate: 'Olive schiacciate',
  olive_pitted: 'Olive denocciolate', olive_condite: 'Olive condite', pate_base: 'Base patè',
};
const FAMILY_NAMES: Record<string, string> = { sivigliana: 'Sivigliana', schiacciate: 'Schiacciate', denocciolate: 'Denocciolate', condite: 'Condite', pate: 'Patè' };
function packedName(code: string): string | undefined {
  const oil = /^oil_(bottle|tin)_(\d+)$/.exec(code);
  if (oil) {
    const ml = Number(oil[2]);
    return `Olio in ${oil[1] === 'tin' ? 'lattina' : 'bottiglia'} ${ml >= 1000 ? `${(ml / 1000).toLocaleString('it-IT')} l` : `${ml} ml`}`;
  }
  const jar = /^([a-z]+)_jar_(\d+)$/.exec(code);
  if (jar && FAMILY_NAMES[jar[1]!]) return `${FAMILY_NAMES[jar[1]!]} in vasetto ${jar[2]} g`;
  return undefined;
}
export const PRODUCT_NAMES: Record<string, string> = new Proxy(BULK_NAMES, {
  get: (t, k: string) => t[k] ?? packedName(k),
});
const SPEC_VALUE: Record<string, string> = { evo: 'extravergine', evo_premium: 'EVO premium', evo_exceptional: 'EVO eccezionale', virgin: 'vergine', base: 'standard' };
/** Etichetta leggibile di una specifica del mercato secondario (prodotto + grado o calibro, eventuali BIO e DOP). */
export function specLabel(key: string): string {
  const [p = '', raw = ''] = key.split(':');
  let s = raw;
  const dop = s.endsWith('_dop'); if (dop) s = s.slice(0, -4);
  const bio = s.endsWith('_bio'); if (bio) s = s.slice(0, -4);
  return `${PRODUCT_NAMES[p] ?? p}, ${SPEC_VALUE[s] ?? CATEGORY_SHORT[s] ?? s}${bio ? ', BIO' : ''}${dop ? ', DOP' : ''}`;
}
export const unitShort = (u: string) => (u === 'unit' ? 'pz' : u);
export const SEGMENT_LABELS: Record<string, string> = { economy: 'Economy', standard: 'Standard', premium: 'Premium', luxury: 'Luxury' };
