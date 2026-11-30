import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, type Decimal, type DecimalLike } from '../money';

/**
 * M01-c — Calendario fenologico per cultivar e finestre operative (Master §2, §4, §5).
 * Le finestre sono intervalli [inizio, fine) in ore reali dall'inizio dell'annata (`balance.agriculture.phenology`),
 * corrette per cultivar con `balance.agriculture.phenology_offsets`.
 *
 * Interpretazione degli offset (DEC-011, da confermare): il registro fornisce per cultivar una coppia
 * [Δinizio, Δfine] in ore reali; si applica Δinizio all'inizio e Δfine alla fine di ogni fase fenologica e
 * finestra di raccolta. Le finestre operative (fitosanitari, lavorazioni del suolo, passaggi di concimazione)
 * non vengono traslate. L'interpretazione è isolata in `applyOffset` e verificata dai test.
 */

export const PHENOLOGY_PHASES = ['rest', 'vegetative', 'flower', 'set', 'growth', 'mature'] as const;
export type PhenologyPhase = (typeof PHENOLOGY_PHASES)[number];
export const HARVEST_WINDOWS = ['harvest_table', 'harvest_oil'] as const;
export type HarvestWindow = (typeof HARVEST_WINDOWS)[number];

export interface Window {
  startH: Decimal;
  endH: Decimal;
}

export interface CultivarCalendar {
  cultivar: string;
  offset: { startH: number; endH: number };
  phases: Record<PhenologyPhase, Window>;
  /** Finestra mensa solo se la cultivar ha un uso mensa nel registro (q_table non null). */
  harvest: { table: Window | null; oil: Window };
  /** Finestre che oltrepassano la fine dell'annata (Master §2: nessun trasferimento artificiale alla successiva). */
  crossesSeasonEnd: string[];
}

function pair(v: unknown, path: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number')) throw new Error(`${path}: atteso [inizio, fine]`);
  return [v[0] as number, v[1] as number];
}

function window(start: DecimalLike, end: DecimalLike, path: string): Window {
  const w = { startH: D(start), endH: D(end) };
  if (w.endH.lte(w.startH)) throw new Error(`${path}: finestra vuota o invertita (${w.startH}–${w.endH})`);
  return w;
}

export function applyOffset(base: [number, number], offset: { startH: number; endH: number }, path: string): Window {
  return window(D(base[0]).plus(offset.startH), D(base[1]).plus(offset.endH), path);
}

export function cultivarCalendar(reg: BalanceRegistry, cultivar: string): CultivarCalendar {
  if (reg.optional(`cultivars.${cultivar}`) === null) throw new Error(`Cultivar ${cultivar} inesistente`);
  const [os, oe] = pair(reg.param(`agriculture.phenology_offsets.${cultivar}`), `phenology_offsets.${cultivar}`);
  const offset = { startH: os, endH: oe };
  const seasonH = reg.param<number>('clock.season_real_h');
  const phases = {} as Record<PhenologyPhase, Window>;
  const crosses: string[] = [];
  for (const p of PHENOLOGY_PHASES) {
    const path = `agriculture.phenology.${p}_h`;
    phases[p] = applyOffset(pair(reg.param(path), path), offset, path);
    if (phases[p].endH.gt(seasonH)) crosses.push(p);
  }
  const oilPath = 'agriculture.phenology.harvest_oil_h';
  const oil = applyOffset(pair(reg.param(oilPath), oilPath), offset, oilPath);
  if (oil.endH.gt(seasonH)) crosses.push('harvest_oil');
  let table: Window | null = null;
  if (reg.optional(`cultivars.${cultivar}.q_table`) !== null) {
    const tablePath = 'agriculture.phenology.harvest_table_h';
    table = applyOffset(pair(reg.param(tablePath), tablePath), offset, tablePath);
    if (table.endH.gt(seasonH)) crosses.push('harvest_table');
  }
  return { cultivar, offset, phases, harvest: { table, oil }, crossesSeasonEnd: crosses };
}

/** Fase fenologica alla data (ore reali dall'inizio annata). Fuori da ogni fase: 'rest'. */
export function phaseAt(cal: CultivarCalendar, elapsedH: DecimalLike): PhenologyPhase {
  const h = D(elapsedH);
  for (const p of PHENOLOGY_PHASES) if (inWindow(cal.phases[p], h)) return p;
  return 'rest';
}

export const inWindow = (w: Window, h: DecimalLike): boolean => D(h).gte(w.startH) && D(h).lt(w.endH);

/** Ore reali alla chiusura della finestra (negativo se chiusa), utile per scadenze e ordinamento dei passaggi. */
export const hoursToClose = (w: Window, h: DecimalLike): Decimal => w.endH.minus(h);

export interface OperationalWindows {
  /** Trattamenti fitosanitari: più finestre per annata. */
  phytosanitary: Window[];
  /** Lavorazioni del suolo. */
  tillage: Window[];
  /** Passaggi di concimazione per SKU (Master §5: un passaggio per prodotto, ordinati per scadenza). */
  fertilizerPasses: Array<{ sku: string; passId: string; annualShare: Decimal; window: Window }>;
}

export function operationalWindows(reg: BalanceRegistry): OperationalWindows {
  const list = (path: string) => {
    const v = reg.param<unknown[]>(path);
    return v.map((x, i) => { const [a, b] = pair(x, `${path}[${i}]`); return window(a, b, `${path}[${i}]`); });
  };
  const passes = reg.param<Array<{ sku: string; pass_id: string; annual_share: number; start_h: number; end_h: number }>>('agriculture.fertilizer_passes');
  const fertilizerPasses = passes.map((p, i) => ({
    sku: p.sku, passId: p.pass_id, annualShare: D(p.annual_share), window: window(p.start_h, p.end_h, `agriculture.fertilizer_passes[${i}]`),
  }));
  // Le quote annuali di ciascun concime devono sommare a 1 (la stessa dose annua ripartita sui passaggi).
  const bySku = new Map<string, Decimal>();
  for (const p of fertilizerPasses) bySku.set(p.sku, (bySku.get(p.sku) ?? D(0)).plus(p.annualShare));
  for (const [sku, s] of bySku) if (!s.eq(1)) throw new Error(`agriculture.fertilizer_passes: quote di ${sku} sommano a ${s}`);
  return { phytosanitary: list('agriculture.phenology.fito_h'), tillage: list('agriculture.phenology.till_h'), fertilizerPasses };
}

/** Passaggi ammessi all'ora indicata, ordinati per scadenza più vicina (Master §5). */
export function openFertilizerPasses(ow: OperationalWindows, elapsedH: DecimalLike) {
  return ow.fertilizerPasses.filter((p) => inWindow(p.window, elapsedH))
    .sort((a, b) => a.window.endH.comparedTo(b.window.endH) || a.passId.localeCompare(b.passId));
}
