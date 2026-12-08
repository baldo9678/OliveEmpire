/**
 * M09-S01 — Ricerca e management, funzioni pure (Master §15; Balance 3.5.22.10 `research`, `management`,
 * `property.office_area_m2`, `progression.hq_unlock`). Nessun parametro inventato: ciò che manca nel registro blocca.
 *
 * Ricerca: sette aree, dieci livelli sequenziali per area (un livello richiede il precedente completato), un progetto
 * per area, progetti paralleli entro gli slot del centro, livello massimo del centro. Costo e durata comuni per livello
 * (`research.cost_eur`, `research.duration_annate`). Costo rateizzato per annata di ricerca: una rata a inizio di ogni
 * annata di ricerca, importo = costo / annate, l'ultima rata chiude i centesimi. Nessun beneficio prima del
 * completamento; vale il beneficio del livello corrente, non la somma delle righe precedenti.
 *
 * Management: cinque ruoli, sei livelli; contratto, bonus d'assunzione, preavviso e uscita anticipata dal registro;
 * costo amministrativo di base = fisso + per sede + per paese ulteriore + aliquote marginali per fascia sul fatturato
 * medio delle ultime `admin_rolling_annate` annate (mai l'aliquota dell'ultima fascia su tutto).
 */
import { D, type Decimal, type DecimalLike } from '../money';
import type { BalanceRegistry } from '@olive/balance/v3522';

export const RESEARCH_AREAS = ['AG', 'BI', 'IN', 'PR', 'LG', 'CM', 'EN'] as const;
export type ResearchArea = (typeof RESEARCH_AREAS)[number];
export const RESEARCH_AREA_LABEL: Record<ResearchArea, string> = { AG: 'Agronomia', BI: 'Biologia', IN: 'Industriale', PR: 'Conservazione', LG: 'Logistica', CM: 'Commerciale', EN: 'Energia' };
const m2 = (d: Decimal) => d.toFixed(2);

export function researchLevels(reg: BalanceRegistry): number { return reg.param<number[]>('research.cost_eur').length; }

/** Specifiche di un livello: costo, durata in annate, rate per annata (l'ultima riconcilia i centesimi). */
export function researchLevelSpec(reg: BalanceRegistry, level: number) {
  const costs = reg.param<number[]>('research.cost_eur'); const durs = reg.param<number[]>('research.duration_annate');
  if (!Number.isInteger(level) || level < 1 || level > costs.length) throw new Error(`Livello di ricerca ${level} inesistente`);
  const cost = D(costs[level - 1]!); const n = durs[level - 1]!;
  const each = cost.div(n).toDecimalPlaces(2, 1); // arrotondamento per difetto; l'ultima rata riconcilia
  const tranches = Array.from({ length: n }, (_, i) => (i < n - 1 ? each : cost.minus(each.times(n - 1))));
  return { level, costEur: m2(cost), durationAnnate: n, tranchesEur: tranches.map(m2) };
}
/** Beneficio del livello (riga del registro); livello 0 → nessun beneficio. */
export function researchBenefit(reg: BalanceRegistry, area: ResearchArea, level: number): Record<string, unknown> | null {
  if (level <= 0) return null;
  const rows = reg.param<Array<Record<string, unknown>>>(`research.benefits.${area}`);
  return rows.find((r) => r.L === level) ?? null;
}

// ------------------------------------------------------------------------------------------------ centro
/** Livello del centro (1…5): capex, opex per annata, livello massimo di ricerca, slot, superficie e terreno occupato (3.5.22.11, P0-10). */
export function researchCenterSpec(reg: BalanceRegistry, level: number) {
  const capex = reg.param<number[]>('research.center_capex');
  if (!Number.isInteger(level) || level < 1 || level > capex.length) throw new Error(`Livello del centro ${level} inesistente`);
  const area = reg.param<number[]>('research.center_area_m2')[level - 1]!;
  return { level, capexEur: m2(D(capex[level - 1]!)), opexEur: m2(D(reg.param<number[]>('research.center_opex')[level - 1]!)),
    maxResearchLevel: reg.param<number[]>('research.center_max_level')[level - 1]!, slots: reg.param<number[]>('research.center_slots')[level - 1]!, areaM2: area,
    landM2: D(area).times(reg.param<number>('research.center_land_to_cover')).toNumber() };
}
/**
 * Costruzione (da 0) o ampliamento di un livello del centro (3.5.22.11): capex = differenza di `center_capex`
 * (upgrade a differenza di capex), terreno aggiuntivo occupato = Δsuperficie × `center_land_to_cover` × `property.land_eur_m2`,
 * durata `center_new_h` (costruzione) o `center_expand_h` (ampliamento) del livello d'arrivo. Nessun SAL.
 */
export function researchCenterWorkQuote(reg: BalanceRegistry, fromLevel: number, toLevel: number) {
  const n = researchCenterLevels(reg);
  if (!Number.isInteger(toLevel) || toLevel < 1 || toLevel > n || toLevel !== fromLevel + 1) throw new Error(`Lavori del centro ${fromLevel}→${toLevel} non ammessi: un livello per volta fino a ${n}`);
  const capex = reg.param<number[]>('research.center_capex'); const area = reg.param<number[]>('research.center_area_m2');
  const capexEur = D(capex[toLevel - 1]!).minus(fromLevel > 0 ? capex[fromLevel - 1]! : 0);
  const areaDelta = D(area[toLevel - 1]!).minus(fromLevel > 0 ? area[fromLevel - 1]! : 0);
  const landM2 = areaDelta.times(reg.param<number>('research.center_land_to_cover'));
  const landEur = landM2.times(reg.param<number>('property.land_eur_m2')).toDecimalPlaces(2);
  const durationH = reg.param<number[]>(fromLevel === 0 ? 'research.center_new_h' : 'research.center_expand_h')[toLevel - 1]!;
  return { fromLevel, toLevel, kind: fromLevel === 0 ? 'build' as const : 'expand' as const, capexEur: m2(capexEur), landM2: landM2.toNumber(), landEur: m2(landEur),
    totalEur: m2(capexEur.plus(landEur)), areaM2: area[toLevel - 1]!, durationH };
}
export function researchCenterLevels(reg: BalanceRegistry): number { return reg.param<number[]>('research.center_capex').length; }

// ------------------------------------------------------------------------------------------------ ammissibilità
export interface ResearchBlock { code: string; reason: string }
/**
 * Prossimo livello ammissibile di un'area: sequenziale (livello corrente + 1), un progetto per area, centro proprio con
 * slot libero e livello massimo sufficiente. Senza centro non esistono slot: la ricerca non si avvia (Master §15:
 * centro con livello massimo e slot; P0-10 blocca la costruzione).
 */
export function researchAdmissibility(reg: BalanceRegistry, i: { area: ResearchArea; currentLevel: number; projectActiveInArea: boolean; center: { level: number } | null; slotsUsed: number }) {
  const max = researchLevels(reg); const next = i.currentLevel + 1;
  const blocks: ResearchBlock[] = [];
  if (i.currentLevel >= max) return { nextLevel: null, ok: false, blocks: [{ code: 'LEVEL_MAX', reason: `Livello massimo ${max} raggiunto` }] };
  if (i.projectActiveInArea) blocks.push({ code: 'PROJECT_ACTIVE', reason: 'Un solo progetto per area: progetto già in corso' });
  if (!i.center) blocks.push({ code: 'NO_CENTER', reason: 'Nessun centro di ricerca proprio: costruisci il centro per avere slot di ricerca' });
  else {
    const c = researchCenterSpec(reg, i.center.level);
    if (next > c.maxResearchLevel) blocks.push({ code: 'CENTER_MAX_LEVEL', reason: `Il centro di livello ${c.level} consente ricerche fino al livello ${c.maxResearchLevel}` });
    if (i.slotsUsed >= c.slots) blocks.push({ code: 'NO_SLOT', reason: `Slot del centro occupati (${i.slotsUsed}/${c.slots})` });
  }
  return { nextLevel: next, ok: blocks.length === 0, blocks };
}
/**
 * Calendario degli step di ricerca: step k (0-based) inizia a start + k × annata; completamento a start + annate ×
 * annata. Riduzione CEO della durata (snapshot all'avvio, `management.ceo_rd_time`, tetto `rd_duration_reduction_cap`),
 * mai retroattiva sui progetti già avviati.
 */
export function researchSchedule(reg: BalanceRegistry, start: Date, durationAnnate: number, ceoReduction = 0) {
  const cap = reg.param<number>('management.rd_duration_reduction_cap');
  const red = Math.min(Math.max(0, ceoReduction), cap);
  const stepMs = reg.param<number>('clock.season_real_h') * 3_600_000 * (1 - red);
  return { reduction: red, stepH: stepMs / 3_600_000, steps: Array.from({ length: durationAnnate }, (_, k) => new Date(start.getTime() + k * stepMs)), completesAt: new Date(start.getTime() + durationAnnate * stepMs) };
}

// ------------------------------------------------------------------------------------------------ management
export const MANAGER_ROLES = ['CEO', 'CFO', 'COO', 'CMO', 'CHRO'] as const;
export type ManagerRole = (typeof MANAGER_ROLES)[number];
export const MANAGER_LEVEL_LABEL = ['Junior', 'Professional', 'Senior', 'Executive', 'Elite', 'World Class'] as const;
const ROLE_BENEFITS: Record<ManagerRole, Array<[string, string]>> = {
  CEO: [['ceo_synergy', 'Sinergia sugli altri C-Level'], ['ceo_rd_time', 'Riduzione durata R&D']],
  CFO: [['cfo_rate_discount_pp', 'Sconto tasso nuovi debiti (pp)'], ['cfo_working_capital', 'Riduzione circolante ottimizzabile']],
  COO: [['coo_direct_cost', 'Riduzione costi diretti'], ['coo_downtime', 'Riduzione inattività evitabile']],
  CMO: [['cmo_conversion', '+conversione'], ['cmo_awareness', '+efficacia awareness']],
  CHRO: [['chro_labor', 'Riduzione costo lavoro'], ['chro_inefficiency', 'Riduzione inefficienze']],
};
/** Condizioni contrattuali e benefici tabellari di un livello (1…6). Nessun calcolo di convenienza sui costi idonei qui. */
export function managerTerms(reg: BalanceRegistry, role: ManagerRole, level: number) {
  const g = (k: string) => reg.param<number[]>(`management.${k}`)[level - 1]!;
  const salary = D(g('salary'));
  return { role, level, label: MANAGER_LEVEL_LABEL[level - 1] ?? `L${level}`, salaryEur: m2(salary), hiringBonusEur: m2(salary.times(reg.param<number>('management.hiring_bonus_fraction'))),
    contractAnnate: g('contract_annate'), noticeAnnate: g('notice_annate'), mitigation: g('mitigation'),
    benefits: ROLE_BENEFITS[role].map(([k, label]) => ({ key: k, label, value: g(k) })) };
}
/** Indennità di uscita anticipata: min(frazione × stipendi residui, tetto × stipendio annuo). */
export function earlyExitIndemnity(reg: BalanceRegistry, level: number, remainingAnnate: number): string {
  const salary = D(reg.param<number[]>('management.salary')[level - 1]!);
  const a = salary.times(Math.max(0, remainingAnnate)).times(reg.param<number>('management.early_exit_remaining_fraction'));
  const b = salary.times(reg.param<number>('management.early_exit_cap_salary_years'));
  return m2(a.lt(b) ? a : b);
}
/** Livello massimo di C-Level compatibile con il livello d'ufficio della sede HQ (sei livelli ↔ sei livelli d'ufficio). */
export function maxManagerLevel(reg: BalanceRegistry, hqOfficeLevel: number | null): number {
  if (!hqOfficeLevel || hqOfficeLevel < 1) return 0;
  return Math.min(hqOfficeLevel, reg.param<number[]>('management.salary').length);
}
/**
 * Costo amministrativo di base (Master §15): fisso + per sede operativa + per paese ulteriore + aliquote marginali per
 * fascia sul fatturato esterno medio delle ultime `admin_rolling_annate` annate; ripartizione per ruolo con
 * `admin_role_weights`. Mai l'aliquota dell'ultima fascia su tutto il fatturato.
 */
export function adminBaseCost(reg: BalanceRegistry, i: { averageRevenueEur: Decimal; sites: number; extraCountries: number }) {
  const th = reg.param<number[]>('management.admin_marginal_thresholds'); const rates = reg.param<number[]>('management.admin_marginal_rates');
  let variable = D(0);
  const brackets = th.map((lo, k) => {
    const hi = th[k + 1] ?? null;
    const base = i.averageRevenueEur.gt(lo) ? (hi === null ? i.averageRevenueEur.minus(lo) : Decimal_min(i.averageRevenueEur, D(hi)).minus(lo)) : D(0);
    const eur = base.times(rates[k]!); variable = variable.plus(eur);
    return { from: lo, to: hi, rate: rates[k]!, baseEur: m2(base), eur: m2(eur) };
  });
  const fixed = D(reg.param<number>('management.admin_base_fixed_eur')).plus(D(reg.param<number>('management.admin_per_site_eur')).times(i.sites)).plus(D(reg.param<number>('management.admin_per_extra_country_eur')).times(i.extraCountries));
  const w = reg.param<number[]>('management.admin_role_weights');
  return { fixedEur: m2(fixed), variableEur: m2(variable), totalEur: m2(fixed.plus(variable)), brackets,
    byRole: MANAGER_ROLES.map((r, k) => ({ role: r, weight: w[k]!, variableEur: m2(variable.times(w[k]!)) })) };
}
function Decimal_min(a: Decimal, b: Decimal) { return a.lt(b) ? a : b; }
/**
 * Inefficienza di scala per ruolo: curva interpolata fra le soglie monetarie (`management.thresholds[ruolo]` →
 * `management.inefficiency`); per il CEO scaglioni per numero di siti (nessuna interpolazione).
 */
export function inefficiencyRate(reg: BalanceRegistry, role: ManagerRole, metric: number): number {
  const th = reg.param<number[]>(`management.thresholds.${role}`); const ineff = reg.param<number[]>('management.inefficiency');
  if (role === 'CEO') { let r = 0; th.forEach((t, k) => { if (metric >= t) r = ineff[k]!; }); return r; }
  if (metric <= th[0]!) return ineff[0]!;
  for (let k = 1; k < th.length; k++) if (metric <= th[k]!) return ineff[k - 1]! + ((ineff[k]! - ineff[k - 1]!) * (metric - th[k - 1]!)) / (th[k]! - th[k - 1]!);
  return ineff[ineff.length - 1]!;
}

// ------------------------------------------------------------------------------------------------ retrofit IN (3.5.22.11, P0-11)
/** Frazione incrementale di retrofit del livello IN `L` sul costo tecnico della macchina (colonna del registro). */
export function retrofitFraction(reg: BalanceRegistry, level: number): number {
  const col = reg.param<string>('research.retrofit_prices.IN.incremental_fraction_column');
  const row = reg.param<Array<Record<string, unknown>>>('research.benefits.IN').find((r) => r.L === level);
  if (!row) throw new Error(`Livello IN ${level} inesistente`);
  return Number(row[col]);
}
/**
 * Preventivo del retrofit IN di una macchina dal livello installato `from` al livello di ricerca `to` (salto ammesso:
 * si pagano tutti i livelli intermedi). Costo = Σ frazioni incrementali (from, to] × costo tecnico della macchina
 * (cumulato L10 = 20%, mai 20% per livello). Durata = `industry.upgrade_duration_real_h` del livello della macchina.
 * Nessun recupero di ore di lavoro, età o usura.
 */
export function retrofitQuote(reg: BalanceRegistry, i: { fromLevel: number; toLevel: number; machineTechnicalEur: DecimalLike; machineLevel: number }) {
  if (!Number.isInteger(i.toLevel) || i.toLevel <= i.fromLevel || i.toLevel > researchLevels(reg)) throw new Error('Livello di retrofit non valido');
  let f = D(0); for (let L = i.fromLevel + 1; L <= i.toLevel; L++) f = f.plus(retrofitFraction(reg, L));
  const cost = D(i.machineTechnicalEur).times(f).toDecimalPlaces(2);
  const durationH = reg.param<number[]>('industry.upgrade_duration_real_h')[i.machineLevel - 1]!;
  return { fromLevel: i.fromLevel, toLevel: i.toLevel, fraction: f.toNumber(), costEur: m2(cost), durationH };
}
/**
 * Benefici IN della macchina retrofittata al livello installato `L` (riga corrente, non sommata): +capacità,
 * riduzione dei costi diretti di lavorazione, riduzione dell'usura sull'incremento. Macchina non retrofittata: nessuno.
 */
export function machineInBenefit(reg: BalanceRegistry, installedLevel: number) {
  const b = installedLevel > 0 ? researchBenefit(reg, 'IN', installedLevel) : null;
  return { level: installedLevel, capacity: b ? Number(b['+capacità']) : 0, directCost: b ? Number(b['Riduz. costi diretti']) : 0, wear: b ? Number(b['Riduz. usura']) : 0 };
}

/** Ultimo livello IN senza componente fisica (frazioni cumulate nulle): i suoi benefici non richiedono retrofit (decisione 4). */
export function freeInLevel(reg: BalanceRegistry): number {
  let L = 0; while (L < researchLevels(reg) && retrofitFraction(reg, L + 1) === 0) L++;
  return L;
}
/**
 * Macchinari compatibili con i benefici IN (DEC-182 confermata 2026-12-08): le sole macchine industriali del registro
 * `industry.machines` (frangitore, frantoio, linee di trasformazione e confezionamento, sterilizzatrice). Silos, inox,
 * contenitori, attrezzature agricole e uffici non ricevono benefici IN.
 */
export function inCompatibleFamily(reg: BalanceRegistry, family: string): boolean {
  return Object.prototype.hasOwnProperty.call(reg.param<Record<string, unknown>>('industry.machines'), family);
}
/** Livello IN efficace di una macchina di famiglia `family`: 0 se incompatibile, altrimenti `effectiveInLevel`. */
export function machineEffectiveInLevel(reg: BalanceRegistry, family: string, installed: number, companyLevel: number): number {
  return inCompatibleFamily(reg, family) ? effectiveInLevel(reg, installed, companyLevel) : 0;
}
/** Livello IN efficace di una macchina: installato con retrofit, o i livelli senza componente fisica già raggiunti dall'azienda. */
export function effectiveInLevel(reg: BalanceRegistry, installed: number, companyLevel: number): number {
  return Math.max(installed, Math.min(companyLevel, freeInLevel(reg)));
}
