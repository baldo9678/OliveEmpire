import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, roundCent, type Decimal } from '../money';
import type { Tech } from './land';

/**
 * M03-S03/S04/S05 — Lavorazioni agricole del motore 3.5.22: dominio puro (nessun database).
 * Parametri numerici solo dal Balance. Le regole strutturali non scritte nel Balance sono recuperate dal simulatore
 * originale (`references/calibration/OE_agronomia_v3522/agri_jobs.py`, `motore.py`) e dal Master v3.5.21, come
 * documentato in `docs/M03_Recupero_Calibrazioni.md`; ogni costante recuperata riporta la fonte.
 * Aritmetica in virgola mobile per le grandezze fisiche (parità con il simulatore Python), Decimal per il denaro.
 */

export type Tier = 'S' | 'M' | 'L';
export const TIER_INDEX: Record<Tier, number> = { S: 0, M: 1, L: 2 };
export const TECH_INDEX: Record<Tech, number> = { T: 0, I: 1, S: 2 };
const EPS = 1e-9;

/** Interpolazione lineare su nodi [x, y] con estremi costanti (np.interp). */
export function interp(nodes: ReadonlyArray<readonly [number, number]>, x: number): number {
  if (!nodes.length) throw new Error('interp: nodi vuoti');
  if (x <= nodes[0]![0]) return nodes[0]![1];
  for (let i = 1; i < nodes.length; i++) {
    const [x1, y1] = nodes[i]!; const [x0, y0] = nodes[i - 1]!;
    if (x <= x1) return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return nodes[nodes.length - 1]![1];
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

// ------------------------------------------------------------------------------------------------ tempo operativo
/** Ore simulate per ora reale (`biological_days*24/season_real_h`). */
export function compression(reg: BalanceRegistry): number {
  return (reg.param<number>('clock.biological_days') * 24) / reg.param<number>('clock.season_real_h');
}
/** Ore operative per ora reale: compressione × turno/24 (agri 8 h → 17,380952; raccolta 16 h → 34,761905). */
export function workHPerRealH(reg: BalanceRegistry, kind: 'agriculture' | 'harvest'): number {
  const shift = reg.param<number>(kind === 'harvest' ? 'clock.harvest_work_h_day' : 'clock.agri_work_h_day');
  return (compression(reg) * shift) / 24;
}

// ------------------------------------------------------------------------------------------------ offset (DEC-011)
/**
 * Semantica recuperata (agri_jobs.py `OFFSETS`, `shift_window`, `harvest_window`, `make_tasks`; calendario_lavorazioni.csv):
 * la coppia `phenology_offsets[cultivar]` è (offset fioritura, offset raccolta) in ore reali; una finestra trasla
 * interamente di δ ed è troncata a [0, season_real_h].
 */
export function cultivarOffsets(reg: BalanceRegistry, cultivar: string): { flowerH: number; harvestH: number } {
  const v = reg.param<[number, number]>(`agriculture.phenology_offsets.${cultivar}`);
  if (!Array.isArray(v) || v.length !== 2) throw new Error(`phenology_offsets.${cultivar} non è una coppia`);
  return { flowerH: v[0], harvestH: v[1] };
}
export function shiftWindow(start: number, end: number, delta: number, seasonH: number): [number, number] {
  return [Math.max(0, start + delta), Math.min(seasonH, end + delta)];
}

/**
 * Pesi di traslazione delle finestre operative [peso fioritura, peso raccolta] (agri_jobs.py `make_tasks`).
 * Valori recuperati dal simulatore originale, recepiti nel Balance 3.5.22.2 (DEC-028 approvata): restano qui solo come
 * riferimento per gli snapshot storici che precedono la chiave e per il test di uguaglianza con il Balance.
 */
export const RECOVERED_OFFSET_WEIGHTS: Readonly<Record<string, readonly [number, number]>> = {
  CO01: [0, 0], CO02_A: [0.5, 0], CO02_B: [1, 0], CO03: [1, 0], CO04_A: [0.7, 0.3], CO04_B: [0.7, 0.3],
  FT_1: [0.5, 0], FT_2: [0, 0.5], FT_3: [0, 0.5], TR_1: [0, 0], TR_2: [0, 0],
};

/**
 * Pesi dal Balance (`agriculture.phenology_offset_weights.passes`, dalla 3.5.22.2, DEC-028). Gli snapshot storici
 * 3.5.22/3.5.22.1, registrati prima della chiave, usano gli stessi valori recuperati dalla fonte (nessuna differenza).
 */
export function offsetWeights(reg: BalanceRegistry): Readonly<Record<string, readonly [number, number]>> {
  // La chiave non esiste negli snapshot precedenti: `optional` la tratterebbe come parametro sconosciuto.
  const agri = (reg.document as { agriculture?: { phenology_offset_weights?: unknown } }).agriculture;
  if (!agri || agri.phenology_offset_weights === undefined) return RECOVERED_OFFSET_WEIGHTS;
  return reg.param<Record<string, [number, number]>>('agriculture.phenology_offset_weights.passes');
}

export type OpKind = 'fertilizer' | 'phytosanitary' | 'tillage';
export interface OpWindow { passId: string; kind: OpKind; sku: string | null; annualShare: number; startH: number; endH: number }

/** Finestre operative effettive per cultivar: concimi (Balance `fertilizer_passes`), fitosanitari e trinciature. */
export function cultivarOperationWindows(reg: BalanceRegistry, cultivar: string): OpWindow[] {
  const seasonH = reg.param<number>('clock.season_real_h');
  const { flowerH, harvestH } = cultivarOffsets(reg, cultivar);
  const weights = offsetWeights(reg);
  const shift = (passId: string, a: number, b: number) => {
    const w = weights[passId];
    if (!w) throw new Error(`Peso di traslazione non definito per ${passId}`);
    return shiftWindow(a, b, w[0] * flowerH + w[1] * harvestH, seasonH);
  };
  const out: OpWindow[] = [];
  for (const p of reg.param<Array<{ sku: string; pass_id: string; annual_share: number; start_h: number; end_h: number }>>('agriculture.fertilizer_passes')) {
    const [a, b] = shift(p.pass_id, p.start_h, p.end_h);
    out.push({ passId: p.pass_id, kind: 'fertilizer', sku: p.sku, annualShare: p.annual_share, startH: a, endH: b });
  }
  reg.param<Array<[number, number]>>('agriculture.phenology.fito_h').forEach(([a0, b0], i) => {
    const [a, b] = shift(`FT_${i + 1}`, a0, b0);
    out.push({ passId: `FT_${i + 1}`, kind: 'phytosanitary', sku: null, annualShare: 1, startH: a, endH: b });
  });
  reg.param<Array<[number, number]>>('agriculture.phenology.till_h').forEach(([a0, b0], i) => {
    const [a, b] = shift(`TR_${i + 1}`, a0, b0);
    out.push({ passId: `TR_${i + 1}`, kind: 'tillage', sku: null, annualShare: 1, startH: a, endH: b });
  });
  return out;
}

/** Finestre di raccolta effettive (offset raccolta, troncate). Mensa solo per cultivar con `q_table`. */
export function cultivarHarvestWindows(reg: BalanceRegistry, cultivar: string): { table: [number, number] | null; oil: [number, number] } {
  const seasonH = reg.param<number>('clock.season_real_h');
  const { harvestH } = cultivarOffsets(reg, cultivar);
  const [ta, tb] = reg.param<[number, number]>('agriculture.phenology.harvest_table_h');
  const [oa, ob] = reg.param<[number, number]>('agriculture.phenology.harvest_oil_h');
  const table = reg.optional(`cultivars.${cultivar}.q_table`) === null ? null : shiftWindow(ta, tb, harvestH, seasonH);
  return { table, oil: shiftWindow(oa, ob, harvestH, seasonH) };
}

/** Fattore temporale (agri_jobs.py `timing_factor`, nodi `timing_nodes` del Balance). Fase impossibile → errore. */
export function timingFactor(reg: BalanceRegistry, midpointH: number, startH: number, endH: number): number {
  const center = (startH + endH) / 2; const half = (endH - startH) / 2;
  if (half <= 0) throw new Error('EMPTY_WINDOW');
  return interp(reg.param<Array<[number, number]>>('agriculture.timing_nodes'), Math.abs(midpointH - center) / half);
}
export function doseResponse(reg: BalanceRegistry, fraction: number): number {
  return interp(reg.param<Array<[number, number]>>('agriculture.dose_response_nodes'), Math.max(0, fraction));
}

// ------------------------------------------------------------------------------------------------ mezzi
export interface AgriMachine {
  id: string; asset: string; tier: Tier | null; capex: number; capacityPerWorkH: number | null; unit: string | null;
  tractorMin: Tier | null; hourlyEur: number | null; lifeAnnate: number; tank: number | null; refillH: number | null; powerCv: number | null;
}
export function agriMachines(reg: BalanceRegistry): AgriMachine[] {
  return reg.param<Array<Record<string, unknown>>>('agriculture.machines').map((m) => ({
    id: String(m.id), asset: String(m.asset), tier: (['S', 'M', 'L'].includes(String(m.tier)) ? m.tier : null) as Tier | null,
    capex: Number(m.capex), capacityPerWorkH: (m.capacity_per_work_h as number | null) ?? null, unit: (m.unit as string | null) ?? null,
    tractorMin: (['S', 'M', 'L'].includes(String(m.tractor_min)) ? m.tractor_min : null) as Tier | null,
    hourlyEur: (m.hourly_eur as number | null) ?? null, lifeAnnate: Number(m.life_years), tank: (m.tank as number | null) ?? null,
    refillH: (m.refill_hours as number | null) ?? null, powerCv: (m.power_cv as number | undefined) ?? null,
  }));
}
export function machineById(reg: BalanceRegistry, id: string): AgriMachine | undefined { return agriMachines(reg).find((m) => m.id === id); }
export const isTractor = (m: AgriMachine) => m.asset.startsWith('Trattore');

export type NullStatus = 'not_applicable' | 'missing';
/**
 * Classificazione dei null del catalogo mezzi (recupero §3, §5): tutti i null attuali sono non applicabili per costruzione.
 * Un null non classificato è trattato come mancante e blocca solo la lavorazione che lo richiede, mai l'acquisto.
 */
export function machineNullFields(m: AgriMachine): Array<{ field: string; status: NullStatus; reason: string }> {
  const out: Array<{ field: string; status: NullStatus; reason: string }> = [];
  const na = (field: string, reason: string) => out.push({ field, status: 'not_applicable', reason });
  const fields: Array<[string, unknown]> = [['capacity_per_work_h', m.capacityPerWorkH], ['unit', m.unit], ['hourly_eur', m.hourlyEur], ['tank', m.tank], ['refill_hours', m.refillH]];
  for (const [f, v] of fields) {
    if (v !== null) continue;
    if (isTractor(m) && ['capacity_per_work_h', 'unit', 'tank', 'refill_hours'].includes(f)) na(f, 'Il trattore traina un attrezzo: portata e serbatoio sono dell\'attrezzo');
    else if (m.asset === 'abbacchiatore' && ['capacity_per_work_h', 'hourly_eur'].includes(f)) na(f, 'Attrezzo di squadra: produttività per carico e costo giornaliero in agriculture.harvest');
    else if (['tank', 'refill_hours'].includes(f) && !['concime', 'fito'].includes(m.asset)) na(f, 'Nessun materiale caricato: niente serbatoio né rifornimento');
    else out.push({ field: f, status: 'missing', reason: `agriculture.machines[${m.id}].${f} non definito` });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ ore di lavoro
export type AttachmentKind = 'concime' | 'fito' | 'trincia';
export const ATTACHMENT_OF: Record<OpKind, AttachmentKind> = { fertilizer: 'concime', phytosanitary: 'fito', tillage: 'trincia' };
export function speedFactor(reg: BalanceRegistry, kind: AttachmentKind | 'mechanical_pruning', tech: Tech): number | null {
  return reg.param<Array<number | null>>(`agriculture.speed_factor.${kind}`)[TECH_INDEX[tech]] ?? null;
}
export interface WorkPlot { plotId: string; ha: number; tech: Tech }
/**
 * Ore operative di un passaggio (agri_jobs.py `task_hours`, Master §5): campo = Σ ha/(portata×fattore tecnologia);
 * rifornimenti = flotta × max(0, ceil(materiale/flotta/serbatoio) − 1) × ore rifornimento; setup per mezzo assegnato.
 * Per l'atomizzatore il materiale è il volume vettore astratto `carrier_l_ha[tech] × ha`.
 */
export function passWorkHours(reg: BalanceRegistry, attachment: AgriMachine, plots: WorkPlot[], fleet: number, materialQty: number): { fieldH: number; refillH: number; setupH: number; totalH: number } {
  if (fleet < 1) throw new Error('NO_FLEET');
  const kind = attachment.asset as AttachmentKind;
  if (!['concime', 'fito', 'trincia'].includes(kind) || attachment.capacityPerWorkH === null) throw new Error(`Attrezzo ${attachment.id} non adatto ai passaggi`);
  let fieldH = 0;
  for (const p of plots) fieldH += p.ha / (attachment.capacityPerWorkH * speedFactor(reg, kind, p.tech)!);
  const refillH = attachment.tank && attachment.refillH && materialQty > 0 ? fleet * Math.max(0, Math.ceil(materialQty / fleet / attachment.tank) - 1) * attachment.refillH : 0;
  const setupH = fleet * reg.param<number>('agriculture.setup_work_h');
  return { fieldH, refillH, setupH, totalH: fieldH + refillH + setupH };
}
export function carrierLitres(reg: BalanceRegistry, plots: WorkPlot[]): number {
  return plots.reduce((s, p) => s + p.ha * reg.param<number>(`agriculture.carrier_l_ha.${p.tech}`), 0);
}
/** Tariffa contoterzista €/ha per tecnologia: `tariffa_T / speed_factor` (Master §5, agri_jobs `CT/SPEED`). */
export function ctTariffEurHa(reg: BalanceRegistry, kind: AttachmentKind, tier: Tier, tech: Tech): number {
  return reg.param<number[]>(`agriculture.ct_tariffs.${kind}`)[TIER_INDEX[tier]]! / speedFactor(reg, kind, tech)!;
}
/** Attrezzo equivalente del contoterzista (economico S, ordinario M, rapido L: stesse portate, Master §5). */
export function ctEquivalentAttachment(reg: BalanceRegistry, kind: AttachmentKind, tier: Tier): AgriMachine {
  const m = agriMachines(reg).find((x) => x.asset === kind && x.tier === tier);
  if (!m) throw new Error(`Nessun attrezzo ${kind} ${tier}`);
  return m;
}
export function tractorCompatible(tractor: AgriMachine, attachment: AgriMachine): boolean {
  if (!isTractor(tractor) || !tractor.tier) return false;
  if (!attachment.tractorMin) return true;
  return TIER_INDEX[tractor.tier] >= TIER_INDEX[attachment.tractorMin];
}

// ------------------------------------------------------------------------------------------------ EDF
export interface EdfTask { id: string; plotId: string; startH: number; endH: number; durationH: number }
export interface Interval { fromH: number; toH: number }
export interface EdfSegment { taskId: string; fromH: number; toH: number }
export interface EdfResult { feasible: boolean; segments: EdfSegment[]; missed: string | null }

/**
 * Earliest-deadline-first con preemption solo tra porzioni lavorate (agri_jobs.py `schedule`), su una coda di risorse
 * comune (la flotta lavora un passaggio alla volta: nessun appezzamento riceve due lavorazioni contemporanee).
 * Estensioni per il server (Master §5): rilascio non prima di `nowH`; intervalli occupati della risorsa e degli
 * appezzamenti già prenotati da altre autorizzazioni. L'attesa di una finestra non occupa la risorsa.
 */
export function edfSchedule(tasks: EdfTask[], opts: { nowH: number; resourceBusy?: Interval[]; plotBusy?: Record<string, Interval[]> } = { nowH: 0 }): EdfResult {
  if (!tasks.length) return { feasible: true, segments: [], missed: null };
  const rel = tasks.map((t) => Math.max(t.startH, opts.nowH));
  const left = tasks.map((t) => t.durationH);
  const rb = [...(opts.resourceBusy ?? [])].sort((a, b) => a.fromH - b.fromH);
  const busyAt = (list: Interval[] | undefined, h: number) => (list ?? []).find((b) => b.fromH <= h + EPS && h < b.toH - EPS);
  const nextStart = (list: Interval[] | undefined, h: number) => Math.min(Infinity, ...(list ?? []).filter((b) => b.fromH > h + EPS).map((b) => b.fromH));
  let now = Math.min(...rel);
  const segs: EdfSegment[] = [];
  let guard = 0;
  while (left.some((x) => x > EPS)) {
    if (++guard > 100000) throw new Error('EDF: iterazioni eccessive');
    const released = tasks.map((_, j) => j).filter((j) => rel[j]! <= now + EPS && left[j]! > EPS);
    const late = released.find((j) => now >= tasks[j]!.endH - EPS);
    if (late !== undefined) return { feasible: false, segments: segs, missed: tasks[late]!.id };
    const rBusy = busyAt(rb, now);
    const active = rBusy ? [] : released.filter((j) => !busyAt(opts.plotBusy?.[tasks[j]!.plotId], now));
    if (!active.length) {
      const cands = [
        ...tasks.map((_, j) => j).filter((j) => left[j]! > EPS && rel[j]! > now + EPS).map((j) => rel[j]!),
        ...(rBusy ? [rBusy.toH] : []),
        ...released.map((j) => busyAt(opts.plotBusy?.[tasks[j]!.plotId], now)?.toH ?? Infinity),
      ];
      const nxt = Math.min(Infinity, ...cands);
      if (!Number.isFinite(nxt)) return { feasible: false, segments: segs, missed: tasks[released[0] ?? 0]!.id };
      now = nxt; continue;
    }
    const j = active.reduce((a, b) => {
      const ta = tasks[a]!; const tb = tasks[b]!;
      return tb.endH < ta.endH - EPS || (Math.abs(tb.endH - ta.endH) <= EPS && (tb.startH < ta.startH - EPS || (Math.abs(tb.startH - ta.startH) <= EPS && b < a))) ? b : a;
    });
    const nxt = Math.min(
      ...tasks.map((_, k) => k).filter((k) => left[k]! > EPS && rel[k]! > now + EPS).map((k) => rel[k]!), Infinity,
      nextStart(rb, now), nextStart(opts.plotBusy?.[tasks[j]!.plotId], now));
    const span = Math.min(left[j]!, nxt - now, tasks[j]!.endH - now);
    if (span <= EPS) return { feasible: false, segments: segs, missed: tasks[j]!.id };
    segs.push({ taskId: tasks[j]!.id, fromH: now, toH: now + span });
    left[j] = left[j]! - span; now += span;
  }
  return { feasible: true, segments: segs, missed: null };
}

/**
 * Pianificazione con esclusione: se un passaggio non entra nella sua finestra viene escluso (con i passaggi che ne
 * dipendono) e la pianificazione è ripetuta sui restanti; nessun mezzo aggiunto automaticamente (Master §5).
 */
export function edfPlanWithExclusions(tasks: EdfTask[], dependents: (id: string) => string[], opts: Parameters<typeof edfSchedule>[1]): { segments: EdfSegment[]; excluded: Array<{ id: string; reason: 'window' | 'dependency'; cause: string }> } {
  let pool = [...tasks];
  const excluded: Array<{ id: string; reason: 'window' | 'dependency'; cause: string }> = [];
  for (;;) {
    const r = edfSchedule(pool, opts);
    if (r.feasible) return { segments: r.segments, excluded };
    const miss = r.missed!;
    excluded.push({ id: miss, reason: 'window', cause: miss });
    const deps = new Set(dependents(miss));
    for (const d of deps) if (pool.some((t) => t.id === d)) excluded.push({ id: d, reason: 'dependency', cause: miss });
    pool = pool.filter((t) => t.id !== miss && !deps.has(t.id));
  }
}

/**
 * Dipendenze tra passaggi di una stessa autorizzazione (proposta DEC-029): un passaggio dipende dai passaggi precedenti
 * sullo stesso appezzamento e dello stesso prodotto (dose annua ripartita). Gli altri sono indipendenti.
 */
export function passDependents<T extends { id: string; plotId: string; product: string; startH: number; endH: number }>(passes: T[], id: string): string[] {
  const p = passes.find((x) => x.id === id);
  if (!p) return [];
  return passes.filter((x) => x.id !== id && x.plotId === p.plotId && x.product === p.product && (x.endH > p.endH || (x.endH === p.endH && x.startH > p.startH))).map((x) => x.id);
}

// ------------------------------------------------------------------------------------------------ potatura
export type PruningIntensity = 'light' | 'ordinary' | 'intense' | 'reform';
export function pruningType(reg: BalanceRegistry, intensity: PruningIntensity): { ctEurHa: number; currentFactor: number; nextFactor: number } {
  const t = reg.param<[number, number, number]>(`agriculture.pruning.types.${intensity}`);
  return { ctEurHa: t[0], currentFactor: t[1], nextFactor: t[2] };
}
/** Potatura selettiva T con squadra propria (agri_jobs.py `operations`, Master §5): ore squadra, residui con trattore e rimorchio. */
export function selectivePruningOwn(reg: BalanceRegistry, ha: number, intensity: PruningIntensity, tractor: AgriMachine, trailer: AgriMachine) {
  const P = (k: string) => reg.param<number>(`agriculture.pruning.${k}`);
  const factor = reg.param<number>(`agriculture.pruning.own_intensity_work_factor.${intensity}`);
  const teamH = (ha / P('team_ha_h')) * factor;
  const teamEur = teamH * (P('team_eur_h') + P('tools_eur_h'));
  if (trailer.capacityPerWorkH === null) throw new Error('Rimorchio senza portata');
  const residueT = ha * P('residue_t_ha') * factor;
  const haulH = ha * P('residue_load_h_ha') * factor + (residueT / trailer.capacityPerWorkH) * P('residue_trip_work_h');
  const haulEur = haulH * (tractor.hourlyEur! + trailer.hourlyEur!);
  return { teamWorkH: teamH, haulWorkH: haulH, residueT, teamEur, haulEur, totalEur: teamEur + haulEur };
}
/** Potatrice su chioma bassa I/S (portata × moltiplicatore tecnologia; T non applicabile). */
export function mechanicalPruningOwn(reg: BalanceRegistry, ha: number, tech: Tech, tractor: AgriMachine, pruner: AgriMachine) {
  const sf = speedFactor(reg, 'mechanical_pruning', tech);
  if (sf === null) throw new Error('MECHANICAL_PRUNING_NOT_APPLICABLE');
  const workH = ha / (pruner.capacityPerWorkH! * sf);
  return { workH, eur: workH * (tractor.hourlyEur! + pruner.hourlyEur!) };
}
/**
 * Fattore di potatura dell'annata (proposta DEC-030): d = annate dall'ultima potatura; d=0 coefficiente anno corrente,
 * d=1 anno successivo, d≥2 `missed_year_factors[d−2]` poi `missed_floor`. Senza storia si conta dall'acquisizione + 2.
 */
export function pruningFactor(reg: BalanceRegistry, seasonsSince: number, lastIntensity: PruningIntensity | null): number {
  if (seasonsSince <= 1 && lastIntensity) {
    const t = pruningType(reg, lastIntensity);
    return seasonsSince === 0 ? t.currentFactor : t.nextFactor;
  }
  const list = reg.param<number[]>('agriculture.pruning.missed_year_factors');
  const k = seasonsSince - 2;
  return k < list.length ? list[Math.max(0, k)]! : reg.param<number>('agriculture.pruning.missed_floor');
}

// ------------------------------------------------------------------------------------------------ raccolta
export type HarvestMethod = 'manual' | 'electric' | 'shaker' | 'overrow';
export const METHOD_INDEX: Record<HarvestMethod, number> = { manual: 0, electric: 1, shaker: 2, overrow: 3 };
const H = (reg: BalanceRegistry, k: string) => reg.param<number>(`agriculture.harvest.${k}`);
const loadNodes = (reg: BalanceRegistry, ys: string) => {
  const xs = reg.param<number[]>('agriculture.harvest.load_kg_tree'); const y = reg.param<number[]>(`agriculture.harvest.${ys}`);
  return xs.map((x, i) => [x, y[i]!] as [number, number]);
};
/** Squadra manuale (Master §5): `E=1/(1+manual_congestion·max(0,N/H−1))`, `kg_day=N·p_manual(load)·E`. */
export function manualTeam(reg: BalanceRegistry, i: { workers: number; ha: number; loadKgTree: number }) {
  if (i.loadKgTree <= 0) return { kgDay: 0, dayEur: 0 };
  const E = 1 / (1 + H(reg, 'manual_congestion') * Math.max(0, i.workers / i.ha - 1));
  return { kgDay: i.workers * interp(loadNodes(reg, 'manual_kg_worker_day'), i.loadKgTree) * E, dayEur: i.workers * H(reg, 'manual_eur_day') };
}
/** Squadra con abbacchiatori: `active=min(operatori, per_helper·aiuti, attrezzi)`; attrezzi propri 8 €/giorno, noleggio 25. */
export function electricTeam(reg: BalanceRegistry, i: { operators: number; helpers: number; ownTools: number; rentedTools: number; ha: number; loadKgTree: number }) {
  const tools = i.ownTools + i.rentedTools;
  const N = i.operators + i.helpers;
  const E = 1 / (1 + H(reg, 'electric_congestion') * Math.max(0, N / i.ha - 1));
  const active = Math.min(i.operators, H(reg, 'electric_per_helper') * i.helpers, tools);
  const kgDay = i.loadKgTree <= 0 ? 0 : active * interp(loadNodes(reg, 'electric_kg_operator_day'), i.loadKgTree) * E;
  const dayEur = i.operators * H(reg, 'electric_operator_eur_day') + i.helpers * H(reg, 'support_eur_day') + i.ownTools * H(reg, 'electric_own_eur_day') + i.rentedTools * H(reg, 'electric_rent_eur_day');
  return { kgDay, dayEur, active };
}
/** Giornate (turni da `harvest_shift_work_h`) intere: ultima pagata per intero; durata reale sul turno raccolta. */
export function teamHarvestPlan(reg: BalanceRegistry, kg: number, team: { kgDay: number; dayEur: number }) {
  if (team.kgDay <= 0) throw new Error('HARVEST_ZERO_CAPACITY');
  const days = Math.ceil(kg / team.kgDay - 1e-9);
  return { days, eur: days * team.dayEur, realH: (days * H(reg, 'harvest_shift_work_h')) / workHPerRealH(reg, 'harvest') };
}
/**
 * Macchine (Master §5): portata per superficie e ore operative; proprie a costo orario completo, CT a tariffa per ettaro
 * con la portata della macchina di riferimento (v3.5.21 §5.2: 2 e 6 ha per giornata di 8 h = 0,25 e 0,75 ha/h).
 */
export function machineHarvestPlan(reg: BalanceRegistry, i: { method: 'shaker' | 'overrow'; ha: number; machine: AgriMachine; units: number; ct: boolean }) {
  const cap = i.machine.capacityPerWorkH!;
  const workH = i.ha / cap;
  const eur = i.ct ? i.ha * H(reg, i.method === 'shaker' ? 'shaker_CT_eur_ha' : 'overrow_CT_eur_ha') : workH * i.machine.hourlyEur!;
  return { workH, eur, realH: workH / (i.units * workHPerRealH(reg, 'harvest')) };
}
export function harvestCompatible(method: HarvestMethod, tech: Tech): boolean {
  if (method === 'overrow') return tech === 'S';
  if (method === 'shaker') return tech === 'T' || tech === 'I';
  return true;
}

// ------------------------------------------------------------------------------------------------ materiali
export const FERTILIZER_SKUS = ['CO01', 'CO02', 'CO03', 'CO04'] as const;
export const PHYTO_SKUS = ['FT01', 'FT02', 'FT03'] as const;
export interface MaterialQuote { sku: string; qtyKg: number; unitBaseEur: number; tierFactor: number; discount: number; discountStatus: 'applied' | 'not_calibrated'; totalEur: Decimal }
/**
 * Prezzo materiale (Master §5 «Fornitori agricoli»): base × fattore fornitore × (1 − sconto quantità). Concimi: nodi
 * `fertilizer_discount_nodes`. Fitofarmaci: soglie non calibrate («FT cap dal registro, soglie non ancora calibrate»),
 * nessuno sconto applicato e motivo esposto.
 */
export function materialQuote(reg: BalanceRegistry, sku: string, qtyKg: number, supplierTier: string): MaterialQuote {
  const tiers = reg.param<Array<{ tier: string; price_factor: number; delivery_h: number }>>('market.supplier_tiers');
  const t = tiers.find((x) => x.tier === supplierTier);
  if (!t) throw new Error(`Fornitore ${supplierTier} inesistente`);
  if (!(qtyKg > 0)) throw new Error('Quantità non positiva');
  const isFert = (FERTILIZER_SKUS as readonly string[]).includes(sku);
  const base = isFert ? reg.param<number>(`agriculture.fertilizer_eur_kg.${sku}`) : reg.param<number>(`agriculture.phytosanitary.${sku}.eur_kg`);
  const discount = isFert ? interp(reg.param<Array<[number, number]>>('agriculture.fertilizer_discount_nodes'), qtyKg) : 0;
  return { sku, qtyKg, unitBaseEur: base, tierFactor: t.price_factor, discount, discountStatus: isFert ? 'applied' : 'not_calibrated',
    totalEur: roundCent(D(qtyKg).times(base).times(t.price_factor).times(1 - discount)) };
}
