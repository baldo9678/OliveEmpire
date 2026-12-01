import type { BalanceRegistry } from '@olive/balance/v3522';
import { interpolate } from '../money';
import { lognormalMeanOne, standardNormal, uniform } from '../rng';

/**
 * M04-S02/S03 — Chimica dell'olio del motore 3.5.22 (Master §8; Balance `oil.*`): generazione deterministica del lotto,
 * punteggio Q, classe, conservazione per segmenti e laboratorio blend. Funzioni pure, nessun valore locale.
 * Il simulatore originale del blend (Olive_Empire_v3.5.19_Motore_Blend.zip) non è presente nel repository: la parità
 * numerica è verificata sulle formule del Master con casi calcolati a mano (tests/unit/m04-oil.test.ts).
 */
export interface OilAnalysis {
  phenols: number; oleic: number; linoleic: number; palmitic: number; fruity: number; bitter: number; pungent: number;
  acidity: number; pv: number; k232: number; k270: number; deltaK: number; defects: number;
  retentionPhenols: number; retentionAroma: number; harmony: number; oxidation: number;
}
export type OilClass = 'EVO' | 'vergine' | 'lampante';
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Profile { phenols_mg_kg: number; oleic_pct: number; linoleic_pct: number; palmitic_pct: number; fruitiness: number; bitterness: number; pungency: number }
interface Gen {
  mill_condition_floor: number; health_noise_sd: number; phenol_floor: number; fruitiness_floor: number; bitter_pungent_floor: number;
  acidity_base_pct: number; acidity_damage_pct: number; pv_base: number; pv_damage: number; k232_base: number; k232_damage: number; k270_base: number; k270_damage: number;
  deltaK_base: number; deltaK_damage: number; damage_power: number; defect_slope: number; defect_threshold: number;
  phenol_lognormal_sd: number; phenol_multiplier_bounds: [number, number]; fatty_acid_dirichlet_concentration: number; sensory_relative_noise_sd: number; sensory_multiplier_bounds: [number, number];
}

/** Gamma(k,1) deterministica (Marsaglia–Tsang, k ≥ 1) da chiave: serve alla Dirichlet degli acidi grassi. */
function gamma(key: string, k: number): number {
  const d = k - 1 / 3; const c = 1 / Math.sqrt(9 * d);
  for (let i = 0; i < 64; i++) {
    const x = standardNormal(`${key}#g${i}`); const v = Math.pow(1 + c * x, 3);
    if (v <= 0) continue;
    const u = Math.max(uniform(`${key}#u${i}`), 1e-12);
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
  return d;
}

/**
 * Generazione del lotto (Master §8): `h = clamp(health·exp(−k·damage·waiting_h)·(floor+(1−floor)·mill_condition))`,
 * `z = clamp(h + N(0, sd))` con RNG deterministico per id lotto; profilo cultivar, lognormale fenoli limitata, Dirichlet
 * sulle frazioni di acidi grassi, rumore sensoriale relativo limitato, effetto della maturazione una sola volta.
 */
export function generateOilLot(reg: BalanceRegistry, i: { lotKey: string; cultivar: string; health: number; freshDecayPerH: number; damageMultiplier: number; waitingH: number; millCondition: number; maturity: 'early' | 'optimal' | 'late' }): OilAnalysis {
  const G = reg.param<Gen>('oil.lot_generation');
  const p = reg.param<Record<string, Profile>>('oil.profile')[i.cultivar];
  if (!p) throw new Error(`Profilo olio non definito per ${i.cultivar}`);
  const m = reg.param<Record<string, { extraction: number; phenols: number; fruitiness: number; bitterness: number; pungency: number }>>('oil.maturity')[i.maturity]!;
  const h = clamp(i.health * Math.exp(-i.freshDecayPerH * i.damageMultiplier * i.waitingH) * (G.mill_condition_floor + (1 - G.mill_condition_floor) * i.millCondition), 0, 1);
  const z = clamp(h + standardNormal(`${i.lotKey}:z`) * G.health_noise_sd, 0, 1);
  const dmg = Math.pow(1 - z, G.damage_power);
  const pm = clamp(lognormalMeanOne(`${i.lotKey}:phenols`, G.phenol_lognormal_sd), ...G.phenol_multiplier_bounds);
  const sens = (k: string) => clamp(1 + standardNormal(`${i.lotKey}:${k}`) * G.sensory_relative_noise_sd, ...G.sensory_multiplier_bounds);
  const other = 100 - p.oleic_pct - p.linoleic_pct - p.palmitic_pct;
  const conc = G.fatty_acid_dirichlet_concentration;
  const g = [p.oleic_pct, p.linoleic_pct, p.palmitic_pct, other].map((x, j) => gamma(`${i.lotKey}:fa${j}`, conc * x / 100));
  const gs = g.reduce((a, b) => a + b, 0);
  const bp = G.bitter_pungent_floor + (1 - G.bitter_pungent_floor) * z;
  return {
    phenols: p.phenols_mg_kg * (G.phenol_floor + (1 - G.phenol_floor) * z) * pm * m.phenols,
    oleic: 100 * g[0]! / gs, linoleic: 100 * g[1]! / gs, palmitic: 100 * g[2]! / gs,
    fruity: p.fruitiness * (G.fruitiness_floor + (1 - G.fruitiness_floor) * z) * sens('f') * m.fruitiness,
    bitter: p.bitterness * bp * sens('b') * m.bitterness, pungent: p.pungency * bp * sens('p') * m.pungency,
    acidity: G.acidity_base_pct + G.acidity_damage_pct * dmg, pv: G.pv_base + G.pv_damage * dmg,
    k232: G.k232_base + G.k232_damage * dmg, k270: G.k270_base + G.k270_damage * dmg, deltaK: G.deltaK_base + G.deltaK_damage * dmg,
    defects: Math.max(0, G.defect_slope * (G.defect_threshold - z)),
    retentionPhenols: G.phenol_floor + (1 - G.phenol_floor) * z, retentionAroma: G.fruitiness_floor + (1 - G.fruitiness_floor) * z,
    harmony: G.bitter_pungent_floor + (1 - G.bitter_pungent_floor) * z, oxidation: 1 - z,
  };
}

interface ClassLimits { acidity_pct_max: number; pv_max: number; k232_max: number; k270_max: number; deltaK_max: number; defects_max: number; q_cap: number }
/** Classe: EVO se tutte le soglie e fruttato positivo; altrimenti vergine; altrimenti lampante. */
export function oilClass(reg: BalanceRegistry, a: OilAnalysis): OilClass {
  const C = reg.param<Record<string, ClassLimits>>('oil.classes');
  const ok = (c: ClassLimits) => a.acidity <= c.acidity_pct_max && a.pv <= c.pv_max && a.k232 <= c.k232_max && a.k270 <= c.k270_max && a.deltaK <= c.deltaK_max && a.defects <= c.defects_max && a.fruity > 0;
  return ok(C.EVO!) ? 'EVO' : ok(C.vergine!) ? 'vergine' : 'lampante';
}
const CLASS_RANK: Record<OilClass, number> = { EVO: 2, vergine: 1, lampante: 0 };
export const worseClass = (a: OilClass, b: OilClass): OilClass => (CLASS_RANK[a] <= CLASS_RANK[b] ? a : b);

interface QualityCfg {
  acidity_nodes: [number, number][]; pv_nodes: [number, number][]; k232_nodes: [number, number][]; k270_nodes: [number, number][];
  phenol_retention_points: number; phenol_absolute_points: number; phenol_target_mg_kg: number; fatty_acid_floor_points: number; fatty_acid_bonus_points: number;
  oleic_linoleic_ratio_target: number; defect_points_per_unit: number; weights: Record<string, number>;
}
const ip = (nodes: [number, number][], x: number) => interpolate(nodes.map(([a, b]) => ({ x: a, y: b })), x).toNumber();
/** Punteggio Q (Master §8): somma pesata dei sotto-punteggi, limitata al tetto della classe (`classLimit` per i blend). */
export function oilQuality(reg: BalanceRegistry, a: OilAnalysis, classLimit?: OilClass): { q: number; cls: OilClass; scores: Record<string, number> } {
  const Q = reg.param<QualityCfg>('oil.quality');
  const s232 = ip(Q.k232_nodes, a.k232); const s270 = ip(Q.k270_nodes, a.k270);
  const scores: Record<string, number> = {
    acidity: ip(Q.acidity_nodes, a.acidity), pv: ip(Q.pv_nodes, a.pv), uv: Math.min(s232, s270, 100 * (1 - a.oxidation)),
    phenols: Q.phenol_retention_points * a.retentionPhenols + Q.phenol_absolute_points * Math.min(1, a.phenols / Q.phenol_target_mg_kg),
    fatty_acid: Q.fatty_acid_floor_points + Q.fatty_acid_bonus_points * Math.min(1, (a.oleic / a.linoleic) / Q.oleic_linoleic_ratio_target),
    freshness: 100 * a.retentionAroma, harmony: 100 * a.harmony, no_defects: Math.max(0, 100 - Q.defect_points_per_unit * a.defects),
  };
  let cls = oilClass(reg, a);
  if (classLimit) cls = worseClass(cls, classLimit);
  const raw = Object.entries(Q.weights).reduce((s, [k, w]) => s + w * (scores[k] ?? 0), 0);
  return { q: clamp(raw, 0, reg.param<Record<string, { q_cap: number }>>('oil.classes')[cls]!.q_cap), cls, scores };
}

interface StorageCfg {
  stability_phenol_weight: number; stability_ratio_weight: number; stability_phenol_ref: number; stability_ratio_ref: number; stability_bounds: [number, number];
  modes: Record<string, { phenol_retention: number; aroma_retention: number; k270_per_dt: number; s: number }>;
  bitter_pungent_retention_exponent: number; acidity_pct_per_dt: number; deltaK_per_dt: number; k232_per_dt: number; pv_per_dt: number; oxidation_per_dt: number; defect_slope: number; defect_threshold: number;
}
export const STORAGE_MODES = ['inox_climate', 'inox_ordinary', 'drum_ibc', 'dark_bottle', 'tin'] as const;
export function stabilityIndex(reg: BalanceRegistry, a: OilAnalysis): number {
  const S = reg.param<StorageCfg>('oil.storage');
  return clamp(S.stability_phenol_weight * a.phenols / S.stability_phenol_ref + S.stability_ratio_weight * (a.oleic / a.linoleic) / S.stability_ratio_ref, ...S.stability_bounds);
}
/**
 * Conservazione per segmento (Master §8): dall'istantanea d'ingresso e dal tempo totale del segmento, deterministica;
 * `dt = elapsed_real_h / season_real_h / stabilità_istantanea`. Acidi grassi invariati, difetti mai in diminuzione.
 */
export function ageOil(reg: BalanceRegistry, a: OilAnalysis, elapsedRealH: number, mode: string): OilAnalysis {
  const S = reg.param<StorageCfg>('oil.storage'); const m = S.modes[mode];
  if (!m) throw new Error(`Modalità di conservazione ${mode} inesistente`);
  if (elapsedRealH <= 0) return { ...a };
  const dt = elapsedRealH / reg.param<number>('clock.season_real_h') / stabilityIndex(reg, a);
  const rP = Math.pow(m.phenol_retention, dt); const rF = Math.pow(m.aroma_retention, dt); const rB = Math.pow(m.phenol_retention, S.bitter_pungent_retention_exponent * dt);
  const ox = Math.min(1, a.oxidation + S.oxidation_per_dt * m.s * dt);
  return {
    ...a, phenols: a.phenols * rP, retentionPhenols: a.retentionPhenols * rP, fruity: a.fruity * rF, retentionAroma: a.retentionAroma * rF, bitter: a.bitter * rB, pungent: a.pungent * rB,
    acidity: a.acidity + S.acidity_pct_per_dt * m.s * dt, deltaK: a.deltaK + S.deltaK_per_dt * m.s * dt, k232: a.k232 + S.k232_per_dt * m.s * dt, pv: a.pv + S.pv_per_dt * m.s * dt,
    k270: a.k270 + m.k270_per_dt * dt, oxidation: ox, defects: Math.max(a.defects, S.defect_slope * Math.max(0, ox - S.defect_threshold)),
  };
}

// ------------------------------------------------------------------------------------------------ laboratorio blend
export interface BlendLotInput { lotId: string; cultivar: string; analysis: OilAnalysis; cls: OilClass; freeL: number; bookValueEur: number; quantityL: number; isBlend: boolean; blocked: boolean; expiresAt: Date | null }
interface BlendCfg { min_cultivars: number; max_cultivars: number; share_step_pct: number; fruitiness_power: number; bitterness_power: number; pungency_power: number; phenol_aroma_factor: number; pv_increment: number; oxidation_increment: number }
const LINEAR: Array<keyof OilAnalysis> = ['phenols', 'oleic', 'linoleic', 'palmitic', 'acidity', 'pv', 'k232', 'k270', 'deltaK', 'retentionPhenols', 'retentionAroma', 'harmony', 'oxidation'];
function weighted(parts: Array<{ w: number; a: OilAnalysis }>, powers: { fruity: number; bitter: number; pungent: number } | null): OilAnalysis {
  const tw = parts.reduce((s, p) => s + p.w, 0);
  const out = {} as OilAnalysis;
  for (const k of LINEAR) out[k] = parts.reduce((s, p) => s + p.w * p.a[k], 0) / tw;
  for (const k of ['fruity', 'bitter', 'pungent'] as const) {
    const pw = powers ? powers[k] : 1;
    out[k] = Math.pow(parts.reduce((s, p) => s + p.w * Math.pow(p.a[k], pw), 0) / tw, 1 / pw);
  }
  out.defects = Math.max(...parts.map((p) => p.a.defects));
  return out;
}
/**
 * Anteprima del blend (Master §8): quote di massa intere positive con somma 100, cultivar distinte nel numero ammesso;
 * lotti della stessa cultivar aggregati per massa (classe peggiore, difetti massimi); componenti chimiche ponderate per massa,
 * fruttato/amaro/piccante con media di potenza; difetti massimi; fenoli, fruttato e ritenzioni × fattore; PV e ossidazione
 * incrementati; Q ricalcolata (mai media delle Q); classe al massimo vergine se un input è vergine. Volumi con densità.
 */
export function blendPreview(reg: BalanceRegistry, recipe: Array<{ cultivar: string; sharePct: number }>, lots: BlendLotInput[], inputL?: number, now = new Date()) {
  const B = reg.param<BlendCfg>('oil.blend');
  const errors: string[] = [];
  const cults = recipe.map((r) => r.cultivar);
  if (new Set(cults).size !== cults.length) errors.push('Cultivar ripetute nella ricetta');
  if (recipe.length < B.min_cultivars || recipe.length > B.max_cultivars) errors.push(`Da ${B.min_cultivars} a ${B.max_cultivars} cultivar distinte`);
  if (recipe.some((r) => !Number.isInteger(r.sharePct / B.share_step_pct) || r.sharePct <= 0)) errors.push(`Quote intere positive a passi di ${B.share_step_pct}%`);
  if (recipe.reduce((s, r) => s + r.sharePct, 0) !== 100) errors.push('Le quote devono sommare 100%');
  for (const l of lots) {
    if (l.isBlend) errors.push(`Lotto ${l.lotId}: blend ricorsivi vietati`);
    if (l.blocked) errors.push(`Lotto ${l.lotId}: bloccato`);
    if (l.cls === 'lampante') errors.push(`Lotto ${l.lotId}: lampante, non ammesso`);
    if (l.expiresAt && l.expiresAt.getTime() <= now.getTime()) errors.push(`Lotto ${l.lotId}: scaduto`);
    if (!cults.includes(l.cultivar)) errors.push(`Lotto ${l.lotId}: cultivar ${l.cultivar} non in ricetta`);
  }
  const density = reg.param<number>('oil.density_kg_L');
  const comps = recipe.map((r) => {
    const ls = lots.filter((l) => l.cultivar === r.cultivar);
    if (!ls.length) errors.push(`Nessun lotto selezionato per ${r.cultivar}`);
    const freeL = ls.reduce((s, l) => s + l.freeL, 0);
    return { ...r, lots: ls, freeL, analysis: ls.length ? weighted(ls.map((l) => ({ w: Math.max(l.freeL, 1e-9), a: l.analysis })), null) : null,
      cls: ls.reduce<OilClass>((c, l) => worseClass(c, l.cls), 'EVO') };
  });
  if (errors.length || comps.some((c) => !c.analysis)) return { ok: false as const, errors };
  // volume_share_i = (m_i/ρ_i) / Σ(m_j/ρ_j): densità unica del registro
  const vol = comps.map((c) => c.sharePct / density); const vt = vol.reduce((s, v) => s + v, 0);
  const volumeShares = vol.map((v) => v / vt);
  const maxInputL = Math.min(...comps.map((c, i) => c.freeL / volumeShares[i]!));
  const loss = reg.param<number>('oil.blend_loss');
  const L = inputL ?? maxInputL;
  if (L <= 0 || L > maxInputL + 1e-9) return { ok: false as const, errors: [`Volume in ingresso fuori disponibilità (massimo ${maxInputL.toFixed(3)} L)`] };
  const a = weighted(comps.map((c) => ({ w: c.sharePct, a: c.analysis! })), { fruity: B.fruitiness_power, bitter: B.bitterness_power, pungent: B.pungency_power });
  a.phenols *= B.phenol_aroma_factor; a.fruity *= B.phenol_aroma_factor; a.retentionPhenols *= B.phenol_aroma_factor; a.retentionAroma *= B.phenol_aroma_factor;
  a.pv += B.pv_increment; a.oxidation = Math.min(1, a.oxidation + B.oxidation_increment);
  const limit = comps.some((c) => c.cls === 'vergine') ? 'vergine' : 'EVO';
  const q = oilQuality(reg, a, limit);
  // consumo per lotto: quota della cultivar ripartita sui lotti in proporzione al libero
  const consumption = comps.flatMap((c, i) => c.lots.map((l) => ({ lotId: l.lotId, liters: L * volumeShares[i]! * l.freeL / c.freeL, unitCost: l.bookValueEur / l.quantityL })));
  const inputCost = consumption.reduce((s, x) => s + x.liters * x.unitCost, 0);
  const service = L * reg.param<number>('oil.blend_service_eur_L');
  const minutes = Math.max(reg.param<number>('oil.blend_min_minutes'), L / 1000 * reg.param<number>('oil.blend_minute_per_1000L'));
  const expiries = lots.map((l) => l.expiresAt).filter((d): d is Date => !!d);
  return {
    ok: true as const, analysis: a, q: q.q, cls: q.cls, scores: q.scores, volumeShares, maxInputL, inputL: L, outputL: L * (1 - loss), lossL: L * loss,
    consumption, inputCostEur: inputCost, serviceEur: service, totalCostEur: inputCost + service, minutes,
    expiresAt: expiries.length ? new Date(Math.min(...expiries.map((d) => d.getTime()))) : null,
  };
}
