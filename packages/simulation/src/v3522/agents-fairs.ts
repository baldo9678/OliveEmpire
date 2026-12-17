import type { BalanceRegistry } from '@olive/balance/v3522';

/**
 * M12-B09 — regole approvate N11-A (agenti) e N11-F (fiere). Funzioni pure; nessun parametro nuovo oltre al calendario
 * sperimentale F1 (scenario sandbox `b09_v1`). Costi, commissioni, prospect e conversioni restano quelli del registro.
 */
export const AGENT_HORECA_DIST = ['Ristorante', 'Bar', 'Hotel', 'Distributore'] as const;
export const AGENT_GDO_PL = ['GDO', 'Private label'] as const;
/** A1: specializzazione per tipo. `foreign` = clienti esteri, bloccati finché manca il mercato estero. */
export function agentSegment(type: string, reorganized = false): { kind: 'horeca_dist' | 'gdo_pl' | 'foreign'; customerTypes: readonly string[]; scope: 'district' | 'country' } {
  if (reorganized && type === 'Nazionale') return { kind: 'gdo_pl', customerTypes: AGENT_GDO_PL, scope: 'country' };
  if (type === 'Locale') return { kind: 'horeca_dist', customerTypes: AGENT_HORECA_DIST, scope: 'district' };
  if (type === 'Regionale' || type === 'Nazionale') return { kind: 'horeca_dist', customerTypes: AGENT_HORECA_DIST, scope: 'country' };
  if (type === 'Key Account GDO' || type === 'Direttore grandi clienti') return { kind: 'gdo_pl', customerTypes: AGENT_GDO_PL, scope: 'country' };
  return { kind: 'foreign', customerTypes: [], scope: 'country' };
}
export interface AgentRow { type: string; fixed_eur_annate: number; commission: number; prospects_annate: number; conversion: number }
export function agentRow(reg: BalanceRegistry, type: string): AgentRow {
  const a = reg.param<AgentRow[]>('commercial.agents').find((x) => x.type === type);
  if (!a) throw new Error(`Tipo di agente inesistente: ${type}`);
  return a;
}
/** A3: istante del prospect i (0…N−1) nel periodo di servizio di 168 h: distribuzione uniforme, l'ultimo alla fine del periodo. */
export function agentProspectAt(periodStartMs: number, seasonH: number, n: number, i: number): number {
  return periodStartMs + Math.round(((i + 0.5) * seasonH * 3_600_000) / n); // centro di ciascun sotto-intervallo: mai sull’istante di fine periodo
}
/** Master §10: conversione = base × (`conversion_rep_floor` + reputazione/100), limitata a [0, 1]. */
export function repConversion(reg: BalanceRegistry, base: number, rep: number): number {
  return Math.min(1, Math.max(0, base * (reg.param<number>('commercial.conversion_rep_floor') + rep / 100)));
}
/** Paese del distretto dal prefisso del codice (IT, ES, GR): il Balance non definisce regioni. */
export const districtCountry = (d: string) => d.split('-')[0]!;

// ------------------------------------------------------------------------------------------------ N11-F fiere
export interface FairRow { name: string; period_annate: number; prospect_range: [number, number] | null; stand_eur: number[] }
/** F3: segmenti raggiunti. `foreign` = bloccati; «GDO premium» non è definita dal registro: il Salone EVO raggiunge l'HoReCa. */
export const FAIR_SEGMENTS: Record<string, { customerTypes: readonly string[]; base: 'horeca' | 'gdo' | 'foreign'; note?: string }> = {
  Regionale: { customerTypes: ['Ristorante', 'Bar', 'Hotel'], base: 'horeca', note: 'distributori e grossisti: conversione base non definita dal registro, esclusi' },
  HoReCa: { customerTypes: ['Ristorante', 'Bar', 'Hotel'], base: 'horeca' },
  'Agroalimentare nazionale': { customerTypes: ['Ristorante', 'Bar', 'Hotel'], base: 'horeca', note: 'distributori e grossisti: conversione base non definita dal registro, esclusi' },
  'Salone EVO': { customerTypes: ['Ristorante', 'Bar', 'Hotel'], base: 'horeca', note: '«GDO premium» non definita dal registro: esclusa' },
  'Private Label': { customerTypes: ['Private label'], base: 'gdo' },
  Internazionale: { customerTypes: [], base: 'foreign' },
  'Expo globale': { customerTypes: [], base: 'foreign' },
};
/** F4: prospect = min + (max − min) × (fattore − 1)/6, arrotondamento al più vicino, nei limiti dell'intervallo. */
export function fairProspects(range: [number, number], factor: number): number {
  const [min, max] = range;
  return Math.min(max, Math.max(min, Math.round(min + ((max - min) * (factor - 1)) / 6)));
}
/** F6: conversione = base del segmento × (1 + bonus relativo dello stand) × fattore reputazionale, limitata a [0, 1]. */
export function fairConversion(reg: BalanceRegistry, segmentBase: number, standBonus: number, rep: number): number {
  return Math.min(1, Math.max(0, segmentBase * (1 + standBonus) * (reg.param<number>('commercial.conversion_rep_floor') + rep / 100)));
}
export function segmentBaseConversion(reg: BalanceRegistry, base: 'horeca' | 'gdo'): number {
  return reg.param<number>(base === 'horeca' ? 'commercial.lead_horeca_conversion' : 'commercial.lead_gdo_conversion');
}
/** F1: la fiera si tiene nelle annate multiple della periodicità, nella finestra [apertura, chiusura) ore dall'inizio dell'annata. */
export function fairHeld(periodAnnate: number, seasonNo: number): boolean { return seasonNo >= 1 && seasonNo % periodAnnate === 0; }

/** Alpha 11C: stand economics unchanged, target audiences explicitly separated. */
export function fairSegment(name: string, reorganized = false) {
  if (reorganized) {
    if (name === 'Regionale') return { customerTypes: ['Ristorante','Bar','Hotel','Grossista','Distributore'], base: 'horeca' as const, note: 'B2B regionale' };
    if (name === 'Agroalimentare nazionale') return { customerTypes: ['Grossista','Distributore'], base: 'horeca' as const, note: 'B2B distribuzione' };
    if (name === 'Salone EVO') return { customerTypes: ['Grossista','Distributore','Ristorante','Hotel'], base: 'horeca' as const, note: 'Operatori con domanda di olio' };
  }
  return FAIR_SEGMENTS[name];
}
