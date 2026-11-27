import { tableDestinationAllowed } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import {
  cropRisks, cultivarTraits, farmOperations, harvestMethods, harvestQuality, pruningCooldownSeasons, pruningCostSplit,
  certifications, pruningTypes, slopeOrder, treatments, waterCostPerM3, water as waterParams,
  fertilizerResponse, standardCare, harvestCrew, agriculturalDieselPerLitre, ownApplicationLaborHa,
} from '@olive/balance';
import { DomainError } from '@olive/shared';
import {
  D, calibreMassShares, computeTick, estimatedDurationSeconds, fruitWeightModifier, harvestQualityScore,
  pruningAllowed, roundCent, roundQty, seasonAt, toMoneyString, waterTerm, type Decimal, type WaterBalance,
  applicationCostPerHa, doseForDensity, equivalentDose, fertilizerExcessFactor, fertilizerGain, fertilizerOf, maxTreatmentDose,
  modeOf, totalExposure, manualHarvestCrew, maxHarvestCrew, assistedHarvestCrew, maxAssistedCrew, treatmentEfficacy, treatmentResiduePenalty, type ApplicationKind,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { forecastFor, formationAverages, harvestOutlook, ORCHARD_SELECT, rainfallMultiplier, waterBalanceFor, type CropStateRow, type OrchardRow } from './agriculture';
import { plotBio, plotDop, revokeForTreatment } from './certifications';
import { consumeReservation, loadWorldCtx, releaseReservation, reserveCash, type WorldCtx } from './context';
import { addHarvestToLot, bufferForPlot, locationUsageKg } from './inventory';
import { postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';
import { scheduleTick } from './op-schedule';
import { executeIndustrialTick, isIndustrial, stopIndustrial, type IndustrialOpRow } from './industry';
import type { ScheduledEventRow } from './scheduler';
import { farmEquipmentOf, pickOwnEquipment, type FarmEquipmentRow, type OwnEquipmentPick } from './farm-equipment';
import { wearMachines } from './machines';

export const FARM_TASK_TYPES = ['pruning', 'fertilization', 'treatment', 'mulching', 'irrigation', 'monitoring', 'harvest'] as const;
export type FarmTaskType = (typeof FARM_TASK_TYPES)[number];

export interface FarmTaskInput {
  orchardId: string;
  type: FarmTaskType;
  /** ha per le lavorazioni a superficie, kg per la raccolta. Default: tutto il possibile. */
  quantity?: number;
  pruningType?: string;
  treatmentCode?: string;
  m3PerHa?: number;
  method?: string;
  destination?: 'table' | 'oil';
  /** Concimazione: codice del concime (catalogo v3.0 §7). */
  productCode?: string;
  /** Concimazione (kg) e trattamento (unità equivalenti): dose per pianta. */
  dosePerTree?: number;
  /** Modalità di somministrazione: manual | contractor | own. */
  mode?: string;
  /** Raccolta manuale: persone della squadra (decisione del proprietario 26/11/2026). */
  crewSize?: number;
}
/** Lavorazioni che si possono fare con mezzi agricoli propri (catalogo v3.0 «Farm Asset»). */
const OWN_CAPABLE = ['pruning', 'mulching', 'fertilization', 'treatment', 'harvest'];

export interface DosingParams {
  productCode: string;
  dosePerTree: number;
  /** Dose per pianta equivalente al riferimento di catalogo per il sesto dell'uliveto. */
  suggestedDose: number;
  maxDose: number;
  /** Dose equivalente per pianta tradizionale (base della risposta biologica). */
  equivalentDose: number;
  mode: string;
  trees: number;
  /** Quantità totale di prodotto sulla superficie indicata (kg o unità). */
  productQuantity: number;
  productUnit: 'kg' | 'unità';
  productCostHa: string;
  applicationCostHa: string;
  /** Concimazione: nutrizione attuale, punti attesi e fattore di eccesso dopo l'intervento. */
  nutritionNow?: number;
  nutritionGain?: number;
  excessFactor?: number;
  /** Trattamento: efficacia preventiva attesa e punti di qualità persi per residui. */
  efficacy?: number;
  residuePenalty?: number;
}

export interface FarmTaskQuote {
  type: FarmTaskType;
  unit: 'ha' | 'kg';
  quantity: number;
  maxQuantity: number;
  unitCost: string;
  estimate: string;
  breakdown: { labor: string; materials: string; machinery: string };
  capacityPerHour: number;
  setupSeconds: number;
  durationSeconds: number;
  expectedEndAt: string;
  windowLabel: string;
  /** Parametri risolti dal server (es. volume d'irrigazione calcolato sul fabbisogno). */
  params: { m3PerHa?: number; dosing?: DosingParams;
    equipment?: { implementId: string; implement: string; tractorId: string | null; tractor: string | null; condition: number };
    /** Con quali mezzi si può eseguire: contoterzi sempre, mezzi propri se l'azienda li ha nella regione. */
    own?: { possible: boolean; reason: string | null };
    crew?: { size: number; min: number; max: number; standard: number; capacityKgH: number; laborPerKg: string; adminCost: string };
    tableWindow?: { inWindowKg: number; outsideKg: number; share: number } };
  /** Motivo bloccante (codice errore §19) se l'avvio non è possibile adesso. */
  blocking: { code: string; message: string } | null;
  warnings: string[];
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const wage = (labor: string, wageIndex: string) => D(labor).times(wageIndex).div(100);

interface Loaded {
  ctx: WorldCtx;
  o: OrchardRow;
  s: CropStateRow | null;
  season: number;
  day: number;
  wageIndex: string;
  /** Bilancio idrico stagionale corrente (null se lo stato colturale non esiste ancora). */
  water: WaterBalance | null;
  /** Certificazione BIO attiva o in conversione sull'appezzamento. */
  bioActive: boolean;
  /** Mezzi agricoli propri dell'azienda. */
  equipment: FarmEquipmentRow[];
}

async function loadOrchard(q: Queryable, worldId: string, companyId: string, orchardId: string, at: Date, lock = false): Promise<Loaded> {
  const ctx = await loadWorldCtx(q, worldId);
  const o = await maybeOne<OrchardRow & { wage_index: string }>(
    q, `${ORCHARD_SELECT.replace('co.is_npc', 'co.is_npc, r.wage_index')} WHERE o.id = $1 AND o.company_id = $2 AND o.status = 'active'${lock ? ' FOR UPDATE OF o' : ''}`,
    [orchardId, companyId],
  );
  if (!o) throw new DomainError('NOT_FOUND', 'Uliveto inesistente');
  const pos = seasonAt(ctx.epoch, at);
  const s = await maybeOne<CropStateRow>(q, `SELECT * FROM crop_states WHERE orchard_id = $1 AND season_no = $2${lock ? ' FOR UPDATE' : ''}`, [o.id, pos.seasonNo]);
  const water = s ? waterBalanceFor(o, s, await rainfallMultiplier(q, worldId, pos.seasonNo, o.region_id), pos.dayFraction) : null;
  const bioActive = !!(await maybeOne(q, `SELECT 1 FROM certifications WHERE plot_id = $1 AND status IN ('converting','certified')`, [o.plot_id]));
  // Mezzi propri usabili su tutti gli uliveti dell'azienda (decisione del proprietario).
  const equipment = await farmEquipmentOf(q, companyId);
  return { ctx, o, s, season: pos.seasonNo, day: pos.dayFraction, wageIndex: o.wage_index, water, bioActive, equipment };
}

function windowCheck(day: number, w: readonly [string, string], label: string) {
  const [a, b] = w.map(Number) as [number, number];
  const names = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
  const fmt = (d: number) => `${names[Math.min(6, Math.floor(d))]} ${String(Math.floor((d % 1) * 24)).padStart(2, '0')}:${String(Math.round((((d % 1) * 24) % 1) * 60)).padStart(2, '0')}`;
  const text = `${label}: da ${fmt(a)} a ${b >= 7 ? 'fine annata' : fmt(b)} (ora server UTC)`;
  return { open: day >= a && day < b, text, endDay: b };
}

function resolveMode(kind: ApplicationKind, code: string | undefined, block: (c: string, m: string) => void) {
  let m;
  try { m = modeOf(kind, code ?? standardCare.mode); } catch { throw new DomainError('VALIDATION_ERROR', 'Modalità di somministrazione sconosciuta'); }
  void block; // i mezzi propri si verificano nel preventivo (attrezzo e trattore disponibili nella regione)
  return m;
}

const treesPerHaOf = (o: OrchardRow) => Number(o.tree_count) / Math.max(1e-9, Number(o.area_ha));

/** Preventivo di una lavorazione (§8): costi già comprensivi di manodopera, nessuno stipendio fisso. */
export function buildQuote(l: Loaded, i: FarmTaskInput, at: Date): FarmTaskQuote {
  const area = Number(l.o.area_ha);
  const warnings: string[] = [];
  let blocking: FarmTaskQuote['blocking'] = null;
  const block = (code: string, message: string) => { blocking ??= { code, message }; };
  let unit: 'ha' | 'kg' = 'ha';
  let labor = D(0), materials = D(0), machinery = D(0);
  let capacity = 0;
  let setup = 0;
  let maxQuantity = area;
  let win: ReturnType<typeof windowCheck>;
  const params: FarmTaskQuote['params'] = {};
  // Mezzi propri: per concimi e trattamenti è la modalità «own», per potatura, trinciatura e raccolta il modo «own».
  const wantsOwn = i.mode === 'own' && OWN_CAPABLE.includes(i.type) && !(i.type === 'harvest' && (i.method ?? 'manual') === 'manual');
  let own: OwnEquipmentPick | null = null;
  if (OWN_CAPABLE.includes(i.type) && !(i.type === 'harvest' && (i.method ?? 'manual') === 'manual')) {
    const pick = pickOwnEquipment(l.equipment, i.type, i.type === 'harvest' ? (i.method ?? 'manual') : undefined, at);
    params.own = { possible: !('missing' in pick), reason: 'missing' in pick ? pick.missing : null };
    if (wantsOwn) {
      if ('missing' in pick) block('VALIDATION_ERROR', pick.missing);
      else {
        own = pick;
        params.equipment = { implementId: pick.implement.id, implement: pick.implement.name, tractorId: pick.tractor?.id ?? null, tractor: pick.tractor?.name ?? null,
          condition: pick.implement.condition };
        if (pick.implement.condition < 60) warnings.push(`${pick.implement.name} al ${Math.round(pick.implement.condition)}%: lavora più lento e rischia guasti. Valuta una manutenzione.`);
      }
    }
  }
  // Mezzi propri: al posto della quota mezzi del contoterzista si paga solo il carburante per unità lavorata.
  const ownFuel = () => (own && own.implement.capacity > 0 ? D(own.fuelLph).times(agriculturalDieselPerLitre).div(own.implement.capacity) : D(0));

  switch (i.type) {
    case 'pruning': {
      const t = pruningTypes.find((p) => p.code === (i.pruningType ?? 'ordinary'));
      if (!t) throw new DomainError('VALIDATION_ERROR', 'Tipo di potatura sconosciuto');
      labor = wage(D(t.costHa).times(pruningCostSplit.labor).toFixed(6), l.wageIndex);
      materials = D(t.costHa).times(pruningCostSplit.materials);
      machinery = D(t.costHa).times(pruningCostSplit.machinery);
      capacity = Number(farmOperations.pruning.capacityPerHour);
      setup = farmOperations.pruning.setupSeconds;
      if (own) { machinery = ownFuel(); capacity = own.implement.capacity; }
      win = windowCheck(l.day, farmOperations.pruning.window, 'Finestra potatura');
      if (!pruningAllowed(l.season, l.o.last_pruning_season)) {
        block('PRUNING_COOLDOWN', `Potatura possibile una volta ogni ${pruningCooldownSeasons} annate: prossima dall’annata ${(l.o.last_pruning_season ?? 0) + pruningCooldownSeasons}`);
      }
      break;
    }
    case 'fertilization': {
      const f = farmOperations.fertilization;
      let fert;
      try { fert = fertilizerOf(i.productCode ?? standardCare.fertilizer); } catch { throw new DomainError('VALIDATION_ERROR', 'Concime sconosciuto'); }
      const mode = resolveMode('fertilization', i.mode, block);
      const tph = treesPerHaOf(l.o);
      const suggested = doseForDensity(Number(standardCare.doseKgPerTraditionalTree), tph);
      const maxDose = doseForDensity(Number(fertilizerResponse.maxDosePerApplication), tph);
      const dose = i.dosePerTree ?? Number(suggested.toFixed(3));
      if (!(dose > 0)) throw new DomainError('VALIDATION_ERROR', 'Dose non valida');
      if (dose > maxDose + 1e-9) block('VALIDATION_ERROR', `Dose oltre il limite di sicurezza: massimo ${maxDose.toFixed(2)} kg per pianta`);
      const c = applicationCostPerHa({ kind: 'fertilization', mode: mode.code, treesPerHa: tph, dosePerTree: dose, unitPrice: fert.pricePerKg });
      labor = c.application; materials = c.product;
      if (own) { labor = wage(ownApplicationLaborHa.fertilization, l.wageIndex); machinery = ownFuel(); }
      capacity = own ? own.implement.capacity : Number(mode.capacityPerHour); setup = f.setupSeconds;
      win = windowCheck(l.day, f.window, 'Finestra concimazione');
      const eq = equivalentDose(dose, tph);
      const exp = l.s?.fert_exposure ?? {};
      const before = Number(exp[fert.code] ?? 0);
      const share = Math.min(1, (i.quantity ?? maxQuantity) / Math.max(1e-9, Number(l.o.area_ha)));
      const gain = fertilizerGain(fert.code, before, before + eq * share, l.day);
      const excess = fertilizerExcessFactor(totalExposure(exp) + eq * share);
      params.dosing = { productCode: fert.code, dosePerTree: dose, suggestedDose: Number(suggested.toFixed(3)), maxDose: Number(maxDose.toFixed(3)),
        equivalentDose: Number(eq.toFixed(3)), mode: mode.code, trees: Number(l.o.tree_count),
        productQuantity: 0, productUnit: 'kg', productCostHa: toMoneyString(c.product), applicationCostHa: toMoneyString(own ? labor.plus(machinery) : c.application),
        nutritionNow: l.s ? Number(Number(l.s.nutrition).toFixed(1)) : undefined, nutritionGain: Number(gain.toFixed(1)), excessFactor: Number(excess.toFixed(3)) };
      const [wa, wb] = fert.window.map(Number) as [number, number];
      if (l.day < wa || l.day > wb) warnings.push(`${fert.name} fuori dalla sua finestra ottimale: effetto ridotto al ${Math.round(Number(fertilizerResponse.offWindowShare) * 100)}%.`);
      if (l.s && Number(l.s.nutrition) >= 95) warnings.push('Nutrizione già al massimo: l’eccesso non aumenta la resa.');
      if (excess < 0.999) warnings.push(`Concimazione eccessiva: la resa dell’annata scende al ${(excess * 100).toFixed(1)}%.`);
      if (!fert.bio && l.bioActive) warnings.push('Concime non ammesso in agricoltura biologica: revoca la certificazione BIO dell’appezzamento.');
      break;
    }
    case 'treatment': {
      const f = farmOperations.treatment;
      const t = treatments.find((x) => x.code === i.treatmentCode);
      if (!t) throw new DomainError('VALIDATION_ERROR', 'Indicare un trattamento specifico');
      const mode = resolveMode('treatment', i.mode, block);
      const tph = treesPerHaOf(l.o);
      const suggested = doseForDensity(Number(t.labelDose), tph);
      const maxDose = doseForDensity(maxTreatmentDose(t.code), tph);
      const dose = i.dosePerTree ?? Number(suggested.toFixed(5));
      if (!(dose > 0)) throw new DomainError('VALIDATION_ERROR', 'Dose non valida');
      if (dose > maxDose * (1 + 1e-6)) block('VALIDATION_ERROR', `Dose oltre il limite di sicurezza: massimo ${maxDose.toFixed(4)} unità per pianta`);
      const c = applicationCostPerHa({ kind: 'treatment', mode: mode.code, treesPerHa: tph, dosePerTree: dose, unitPrice: t.pricePerUnit });
      labor = c.application; materials = c.product;
      if (own) { labor = wage(ownApplicationLaborHa.treatment, l.wageIndex); machinery = ownFuel(); }
      capacity = own ? own.implement.capacity : Number(mode.capacityPerHour); setup = f.setupSeconds;
      win = windowCheck(l.day, f.window, 'Finestra trattamenti');
      const eq = equivalentDose(dose, tph);
      const efficacy = treatmentEfficacy(t.code, eq);
      const residue = treatmentResiduePenalty(t.code, eq);
      params.dosing = { productCode: t.code, dosePerTree: dose, suggestedDose: Number(suggested.toFixed(5)), maxDose: Number(maxDose.toFixed(5)),
        equivalentDose: Number(eq.toFixed(5)), mode: mode.code, trees: Number(l.o.tree_count),
        productQuantity: 0, productUnit: 'unità', productCostHa: toMoneyString(c.product), applicationCostHa: toMoneyString(own ? labor.plus(machinery) : c.application),
        efficacy: Number(efficacy.toFixed(3)), residuePenalty: Number(residue.toFixed(2)) };
      if (residue > 0) warnings.push(`Dose elevata: residui sul raccolto, qualità −${residue.toFixed(1)} punti.`);
      if (eq < Number(t.labelDose) * 0.5) warnings.push(`Dose bassa: efficacia preventiva ${Math.round(efficacy * 100)}%.`);
      if ((certifications.bio.forbiddenTreatments as readonly string[]).includes(t.code) && l.bioActive) {
        warnings.push('Prodotto non ammesso in agricoltura biologica: il trattamento revoca la certificazione BIO dell’appezzamento.');
      }
      break;
    }
    case 'mulching': {
      const f = farmOperations.mulching;
      labor = wage(f.labor, l.wageIndex); materials = D(f.materials); machinery = D(f.machinery);
      capacity = Number(f.capacityPerHour); setup = f.setupSeconds;
      if (own) { machinery = ownFuel(); capacity = own.implement.capacity; }
      win = windowCheck(l.day, f.window, 'Finestra trinciatura');
      break;
    }
    case 'irrigation': {
      const f = farmOperations.irrigation;
      // Default: quanto manca per coprire il fabbisogno (arrotondato a 50 m³/ha), almeno il minimo.
      const gapM3 = l.water ? Math.ceil((l.water.irrigationNeededMm * waterParams.m3PerMmHa) / 50) * 50 : 0;
      const m3 = i.m3PerHa ?? Math.max(f.minM3PerHa, gapM3);
      params.m3PerHa = m3;
      if (!(m3 >= f.minM3PerHa && m3 <= f.maxM3PerHa)) throw new DomainError('VALIDATION_ERROR', `Volume ammesso ${f.minM3PerHa}–${f.maxM3PerHa} m³/ha`);
      labor = wage(f.labor, l.wageIndex); materials = D(m3).times(waterCostPerM3); machinery = D(f.machinery);
      capacity = Number(f.capacityPerHour); setup = f.setupSeconds;
      win = windowCheck(l.day, f.window, 'Finestra irrigazione');
      if (!l.o.irrigation_installed) block('VALIDATION_ERROR', 'Serve un impianto irriguo sull’appezzamento');
      if (l.water) {
        const neededM3 = l.water.irrigationNeededMm * waterParams.m3PerMmHa;
        if (neededM3 <= 0) warnings.push('Con la pioggia prevista il fabbisogno è già coperto: altra acqua non aumenta la resa.');
        else if (m3 >= neededM3 + 50) warnings.push( // oltre l'arrotondamento a 50 m³/ha del volume consigliato
          `Oltre il fabbisogno: bastano circa ${Math.ceil(neededM3).toLocaleString('it-IT')} m³/ha, l’eccesso non aumenta la resa.`);
      }
      break;
    }
    case 'monitoring': {
      const f = farmOperations.monitoring;
      labor = wage(f.labor, l.wageIndex); materials = D(f.materials); machinery = D(f.machinery);
      capacity = Number(f.capacityPerHour); setup = f.setupSeconds;
      win = windowCheck(l.day, f.window, 'Sopralluogo');
      break;
    }
    case 'harvest': {
      unit = 'kg';
      const m = harvestMethods.find((x) => x.code === (i.method ?? 'manual'));
      if (!m) throw new DomainError('VALIDATION_ERROR', 'Metodo di raccolta sconosciuto');
      labor = wage(m.labor, l.wageIndex); materials = D(m.materials); machinery = D(m.machinery);
      capacity = m.capacityKgH; setup = farmOperations.harvest.setupSeconds;
      if (own) { machinery = ownFuel(); capacity = own.implement.capacity; }
      win = windowCheck(l.day, farmOperations.harvest.window, 'Finestra raccolta');
      if (!(m.systems as readonly string[]).includes(l.o.system_code)) block('VALIDATION_ERROR', `${m.name} non compatibile con l’impianto`);
      if (slopeOrder.indexOf(l.o.slope as never) > slopeOrder.indexOf(m.maxSlope as never)) block('VALIDATION_ERROR', `${m.name} non utilizzabile su pendenza ${l.o.slope === 'steep' ? 'elevata' : 'moderata'}`);
      const available = l.s && l.s.crop_available && !l.s.closed ? Math.max(0, Number(l.s.crop_load_kg) - Number(l.s.harvested_kg)) : 0;
      maxQuantity = Math.floor(available * 1000) / 1000;
      if (m.code === 'manual') {
        // Squadra scelta dal giocatore: più addetti = più veloce, con un piccolo costo amministrativo per addetto.
        const c = harvestCrew.manual;
        const max = maxHarvestCrew(Number(l.o.area_ha));
        const crew = i.crewSize ?? Math.min(c.standardCrew, max);
        if (!Number.isInteger(crew) || crew < c.minCrew) throw new DomainError('VALIDATION_ERROR', `Squadra minima ${c.minCrew} addetto`);
        if (crew > max) block('VALIDATION_ERROR', `Al massimo ${max} addetti su ${Number(l.o.area_ha).toLocaleString('it-IT')} ha (${c.maxPerHa} per ettaro)`);
        const r = manualHarvestCrew(crew);
        capacity = r.capacityKgH;
        // Costi amministrativi per addetto, ripartiti sui kg autorizzati (addebitati con il lavoro svolto).
        const qty = Math.max(1, i.quantity ?? maxQuantity);
        params.crew = { size: crew, min: c.minCrew, max, standard: c.standardCrew, capacityKgH: r.capacityKgH, laborPerKg: labor.toFixed(4),
          adminCost: r.adminCost.toFixed(2) };
        labor = labor.plus(D(r.adminCost).div(qty));
      }
      if (m.code === 'assisted' && !own) {
        // Squadra di abbacchiatori del contoterzista: N × 1.050 kg/h, costo fisso per abbacchiatore.
        const c = harvestCrew.assisted;
        const max = maxAssistedCrew(Number(l.o.area_ha));
        const crew = i.crewSize ?? Math.min(c.standardCrew, max);
        if (!Number.isInteger(crew) || crew < c.minCrew) throw new DomainError('VALIDATION_ERROR', `Squadra minima ${c.minCrew} abbacchiatore`);
        if (crew > max) block('VALIDATION_ERROR', `Al massimo ${max} abbacchiatori su ${Number(l.o.area_ha).toLocaleString('it-IT')} ha (${c.maxPerHa} per ettaro)`);
        const r = assistedHarvestCrew(crew);
        capacity = r.capacityKgH;
        const qty = Math.max(1, i.quantity ?? maxQuantity);
        params.crew = { size: crew, min: c.minCrew, max, standard: c.standardCrew, capacityKgH: r.capacityKgH, laborPerKg: labor.toFixed(4),
          adminCost: r.fixedCost.toFixed(2) };
        machinery = machinery.plus(D(r.fixedCost).div(qty));
      }
      if (available <= 0) block('NO_STOCK', l.s && !l.s.crop_available ? 'Piante messe a dimora in quest’annata: il primo raccolto arriva dall’annata successiva' : 'Nessun frutto da raccogliere');
      if (i.destination === 'table') {
        const tw = windowCheck(l.day, farmOperations.harvest.windowTable, 'Raccolta da mensa');
        if (!cultivarTraits[l.o.cultivar_code]?.tableSuitable) block('VALIDATION_ERROR', 'Cultivar non idonea alla mensa: raccogliere per olio');
        // v3.5.3 §8 R: intensivo e superintensivo esclusivamente olio.
        if (!tableDestinationAllowed(l.o.system_code)) block('VALIDATION_ERROR', 'Gli impianti intensivi e superintensivi producono solo olive da olio');
        else if (!tw.open) block('INVALID_SEASON', `${tw.text}. Dopo la finestra le olive sono idonee solo all’olio.`);
      }
      break;
    }
    default:
      throw new DomainError('VALIDATION_ERROR', 'Lavorazione sconosciuta');
  }
  if (!win.open) block('INVALID_SEASON', `Fuori finestra. ${win.text}.`);
  if (!l.s || l.s.closed) block('INVALID_SEASON', 'Stato colturale dell’annata non ancora disponibile: riprova tra poco');

  const quantity = i.quantity === undefined ? maxQuantity : i.quantity;
  if (!(quantity > 0)) block('VALIDATION_ERROR', 'Quantità non valida');
  if (quantity > maxQuantity + 1e-9) block(unit === 'kg' ? 'NO_STOCK' : 'VALIDATION_ERROR', `Massimo ${maxQuantity.toLocaleString('it-IT')} ${unit}`);
  const unitCost = labor.plus(materials).plus(machinery);
  const estimate = roundCent(unitCost.times(Math.max(0, quantity)));
  if (params.dosing) {
    const d = params.dosing;
    d.productQuantity = Number((d.dosePerTree * treesPerHaOf(l.o) * Math.max(0, quantity)).toFixed(d.productUnit === 'kg' ? 1 : 3));
  }
  const duration = quantity > 0 ? estimatedDurationSeconds(quantity, capacity, setup) : setup;
  const endDay = l.day + duration / 86400;
  if (win.open && endDay > win.endDay) warnings.push('La durata stimata supera la fine della finestra: valuta di suddividere il lavoro.');
  if (i.type === 'harvest' && i.destination === 'table' && quantity > 0) {
    // Quanto resta fuori dalla finestra mensa con questa capacità (decisione del 27/11/2026: si dice prima di confermare).
    const tEnd = Number(farmOperations.harvest.windowTable[1]);
    const hoursLeft = Math.max(0, (tEnd - l.day) * 24 - setup / 3600);
    const inWindow = Math.min(quantity, hoursLeft * capacity);
    if (inWindow < quantity - 1e-6) {
      params.tableWindow = { inWindowKg: roundQty(inWindow), outsideKg: roundQty(quantity - inWindow), share: Number((inWindow / quantity).toFixed(4)) };
      warnings.push(`Con ${capacity.toLocaleString('it-IT')} kg/h solo ${Math.round(inWindow).toLocaleString('it-IT')} kg su ${Math.round(quantity).toLocaleString('it-IT')} (${Math.round(inWindow / quantity * 100)}%) si raccolgono entro la finestra mensa; il resto sarà idoneo solo all’olio. Aumenta la squadra o cambia metodo.`);
    }
  }
  return {
    type: i.type, unit, quantity: roundQty(Math.max(0, quantity)), maxQuantity: roundQty(maxQuantity),
    unitCost: unitCost.toFixed(6), estimate: toMoneyString(estimate),
    breakdown: { labor: toMoneyString(labor.times(quantity)), materials: toMoneyString(materials.times(quantity)), machinery: toMoneyString(machinery.times(quantity)) },
    capacityPerHour: capacity, setupSeconds: setup, durationSeconds: duration,
    expectedEndAt: new Date(at.getTime() + duration * 1000).toISOString(), windowLabel: win.text, params, blocking, warnings,
  };
}

export async function quoteFarmTask(q: Queryable, worldId: string, companyId: string, i: FarmTaskInput, at: Date) {
  return buildQuote(await loadOrchard(q, worldId, companyId, i.orchardId, at), i, at);
}

/**
 * Avvio manuale di una lavorazione (utente base, §4). Preventivo, prenotazione della cassa,
 * nessun avvio automatico delle fasi successive. L'operazione continua a browser chiuso.
 */
export async function startFarmTask(tx: Tx, i: FarmTaskInput & { worldId: string; companyId: string; userId: string; at: Date }) {
  const l = await loadOrchard(tx, i.worldId, i.companyId, i.orchardId, i.at, true);
  const busy = await maybeOne<{ type: string }>(tx, `SELECT type FROM operations WHERE orchard_id = $1 AND status IN ('running','blocked','paused','queued')`, [l.o.id]);
  if (busy) throw new DomainError('RESOURCE_BUSY', `Sull’uliveto è già attiva un’operazione (${busy.type})`);
  // v3.5.5 §3: durante il rinnovo l'uliveto non è lavorabile.
  const ren = await maybeOne<{ until: Date }>(tx, `SELECT renewal_until AS until FROM orchards WHERE id = $1 AND renewal_until > $2`, [l.o.id, i.at]);
  if (ren) throw new DomainError('RESOURCE_BUSY', `Uliveto in rinnovo fino alle ${new Date(ren.until).toISOString().slice(11, 16)} UTC`);
  const q = buildQuote(l, i, i.at);
  if (q.blocking) throw new DomainError(q.blocking.code as never, q.blocking.message, { quote: q });
  if (q.params.equipment) {
    // Attrezzo e trattore bloccati per la transazione: un trattore traina un attrezzo alla volta.
    await tx.query('SELECT id FROM company_assets WHERE id = ANY($1::uuid[]) FOR UPDATE', [[q.params.equipment.implementId, q.params.equipment.tractorId].filter(Boolean)]);
    if (q.params.equipment.tractorId && await maybeOne(tx, `SELECT 1 FROM operations WHERE status IN ('running','blocked','paused','queued')
        AND (machine_id = $1 OR payload->'lineMachineIds' ? $1::text)`, [q.params.equipment.tractorId])) {
      throw new DomainError('RESOURCE_BUSY', 'Il trattore sta già lavorando con un altro attrezzo');
    }
  }
  const id = randomUUID();
  await reserveCash(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'operation', sourceId: id, amount: q.estimate });
  const payload = {
    pruningType: i.type === 'pruning' ? (i.pruningType ?? 'ordinary') : undefined,
    treatmentCode: i.treatmentCode, m3PerHa: i.type === 'irrigation' ? q.params.m3PerHa : undefined,
    productCode: q.params.dosing?.productCode, dosePerTree: q.params.dosing?.dosePerTree, mode: q.params.dosing?.mode,
    equivalentDose: q.params.dosing?.equivalentDose,
    method: i.type === 'harvest' ? (i.method ?? 'manual') : undefined,
    crewSize: q.params.crew?.size,
    ownEquipment: q.params.equipment ? true : undefined,
    lineMachineIds: q.params.equipment?.tractorId ? [q.params.equipment.tractorId] : undefined,
    destination: i.type === 'harvest' ? (i.destination ?? 'oil') : undefined,
    breakdown: q.breakdown,
  };
  const op = await one<{ id: string; world_id: string; company_id: string; anchor_at: Date; expected_end_at: Date; anchor_interval: number }>(
    tx,
    `INSERT INTO operations(id, world_id, company_id, type, orchard_id, plot_id, season_no, unit, authorized_quantity, capacity_per_hour,
       setup_seconds, unit_cost, cost_estimate, status, anchor_at, work_from, started_at, expected_end_at, payload, started_by, machine_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'running',$14,$15,$14,$16,$17,$18,$19)
     RETURNING id, world_id, company_id, anchor_at, expected_end_at, anchor_interval`,
    [id, i.worldId, i.companyId, i.type, l.o.id, l.o.plot_id, l.season, q.unit, q.quantity, q.capacityPerHour, q.setupSeconds,
     q.unitCost, q.estimate, i.at, new Date(i.at.getTime() + q.setupSeconds * 1000), q.expectedEndAt, JSON.stringify(payload), i.userId,
     q.params.equipment?.implementId ?? null],
  ).catch((e: { code?: string; constraint?: string }) => {
    if (e.code === '23505') throw new DomainError('RESOURCE_BUSY', e.constraint === 'operations_active_machine_uq' ? 'Il mezzo agricolo sta già lavorando' : 'Sull’uliveto è già attiva un’operazione');
    throw e;
  });
  await scheduleTick(tx, op, 1);
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'OPERATION_STARTED', aggregateType: 'operation', aggregateId: id,
    payload: { type: i.type, orchardId: l.o.id, quantity: q.quantity, unit: q.unit, estimate: q.estimate }, actor: `user:${i.userId}` });
  return { operationId: id, quote: q };
}

interface OperationRow {
  id: string;
  world_id: string;
  company_id: string;
  type: FarmTaskType;
  orchard_id: string;
  plot_id: string;
  season_no: number;
  unit: 'ha' | 'kg';
  authorized_quantity: string;
  processed_quantity: string;
  capacity_per_hour: string;
  unit_cost: string;
  cost_estimate: string;
  cost_accrued: string;
  status: string;
  anchor_at: Date;
  work_from: Date;
  next_interval: number;
  anchor_interval: number;
  expected_end_at: Date;
  payload: { pruningType?: string; treatmentCode?: string; m3PerHa?: number; method?: string; destination?: 'table' | 'oil';
    productCode?: string; dosePerTree?: number; mode?: string; equivalentDose?: number; lineMachineIds?: string[] };
  machine_id: string | null;
}

/** Esegue un tick di output (§21 pseudocodice). Idempotente: (operazione, intervallo) unico. */
export async function executeOutputTick(tx: Tx, event: ScheduledEventRow, at: Date): Promise<void> {
  const p = event.payload as { operationId: string; anchorMs: number; interval: number };
  const op = await maybeOne<OperationRow>(tx, 'SELECT * FROM operations WHERE id = $1 FOR UPDATE', [p.operationId]);
  if (!op) return;
  // Evento superato (ripresa con nuova ancora, arresto, tick già elaborato): nessun effetto.
  if (op.status !== 'running' || new Date(op.anchor_at).getTime() !== p.anchorMs || op.next_interval !== p.interval) return;
  const done = await maybeOne(tx, 'SELECT 1 FROM production_ticks WHERE operation_id = $1 AND interval_index = $2', [op.id, p.interval]);
  if (done) return;
  if (isIndustrial(op.type)) return executeIndustrialTick(tx, op as unknown as IndustrialOpRow, p, at);

  const o = await one<OrchardRow>(tx, `${ORCHARD_SELECT} WHERE o.id = $1`, [op.orchard_id]);
  const s = await maybeOne<CropStateRow>(tx, 'SELECT * FROM crop_states WHERE orchard_id = $1 AND season_no = $2 FOR UPDATE', [o.id, op.season_no]);
  const area = Number(o.area_ha);
  const remaining = Number(op.authorized_quantity) - Number(op.processed_quantity);
  const limits: Array<{ code: string; max: number }> = [];
  let availableCrop = 0;
  let buffer: { id: string; free: number } | null = null;
  if (op.type === 'harvest') {
    availableCrop = s && s.crop_available && !s.closed ? Math.max(0, Number(s.crop_load_kg) - Number(s.harvested_kg)) : 0;
    const b = await bufferForPlot(tx, o.plot_id);
    const free = Math.max(0, Number(b.capacity) - (await locationUsageKg(tx, b.id)));
    buffer = { id: b.id, free };
    limits.push({ code: 'crop', max: availableCrop }, { code: 'buffer', max: free });
  }
  const tick = computeTick({
    workFrom: Math.max(new Date(op.work_from).getTime(), new Date(op.anchor_at).getTime()),
    tickAt: at.getTime(), capacityPerHour: Number(op.capacity_per_hour), remainingAuthorized: remaining, limits,
  });
  const processed = tick.processable;
  const processedTotal = roundQty(Number(op.processed_quantity) + processed);
  // Costo al centesimo sul cumulato: i residui di arrotondamento non si perdono fra tick.
  const accruedTarget = Decimal_min(roundCent(D(op.unit_cost).times(processedTotal)), D(op.cost_estimate));
  const cost = accruedTarget.minus(op.cost_accrued);
  const eventId = `tick:${op.id}:${p.anchorMs}:${p.interval}`;
  const outputs: unknown[] = [];

  if (processed > 0 && op.type !== 'harvest' && s) {
    const share = processed / area;
    if (op.type === 'fertilization') {
      // Risposta sull'esposizione cumulata dell'annata (v3.0 §7): G(E_dopo) − G(E_prima).
      const code = op.payload.productCode ?? standardCare.fertilizer;
      const eq = op.payload.equivalentDose ?? Number(standardCare.doseKgPerTraditionalTree);
      const before = Number(s.fert_exposure?.[code] ?? 0);
      const after = before + eq * share;
      const ctx = await loadWorldCtx(tx, op.world_id);
      const gain = fertilizerGain(code, before, after, seasonAt(ctx.epoch, at).dayFraction);
      await tx.query(
        `UPDATE crop_states SET nutrition = LEAST(100, nutrition + $3), fert_exposure = fert_exposure || jsonb_build_object($4::text, $5::numeric)
          WHERE orchard_id = $1 AND season_no = $2`,
        [o.id, op.season_no, gain.toFixed(4), code, after.toFixed(6)]);
      s.fert_exposure = { ...(s.fert_exposure ?? {}), [code]: after };
      if (!fertilizerOf(code).bio) await revokeForTreatment(tx, { plotId: o.plot_id, treatmentCode: code, at });
      outputs.push({ nutritionGain: Number(gain.toFixed(2)) });
    } else if (op.type === 'mulching') {
      await tx.query('UPDATE crop_states SET vegetative_balance = LEAST(100, vegetative_balance + $3) WHERE orchard_id = $1 AND season_no = $2',
        [o.id, op.season_no, (farmOperations.mulching.vegetativeGain * share).toFixed(4)]);
    } else if (op.type === 'irrigation') {
      // L'acqua distribuita si somma al bilancio stagionale dell'uliveto (mm medi sull'intera superficie).
      const mm = (op.payload.m3PerHa! / waterParams.m3PerMmHa) * share;
      await tx.query('UPDATE crop_states SET irrigation_mm = irrigation_mm + $3 WHERE orchard_id = $1 AND season_no = $2', [o.id, op.season_no, mm.toFixed(4)]);
      outputs.push({ irrigationMm: Number(mm.toFixed(3)), m3: Number((processed * op.payload.m3PerHa!).toFixed(1)) });
    }
  }

  if (processed > 0 && op.type === 'harvest' && s && buffer) {
    await harvestTick(tx, { op, o, s, processed, availableBefore: availableCrop, cost, eventId, at, bufferId: buffer.id, outputs });
  } else if (cost.gt(0)) {
    // Costi colturali capitalizzati come coltura in corso (§17).
    await postEntry(tx, { companyId: op.company_id, eventId, postingKey: 'cost', effectiveAt: at,
      description: `Lavorazione ${op.type} (${o.plot_name})`,
      lines: [{ accountCode: '1240', debit: toMoneyString(cost) }, { accountCode: '1000', credit: toMoneyString(cost) }] });
    await tx.query(
      `INSERT INTO crop_cost_pools(orchard_id, season_no, company_id, capitalized) VALUES ($1,$2,$3,$4)
       ON CONFLICT (orchard_id, season_no) DO UPDATE SET capitalized = crop_cost_pools.capitalized + EXCLUDED.capitalized`,
      [o.id, op.season_no, op.company_id, toMoneyString(cost)],
    );
  }
  await consumeReservation(tx, op.company_id, 'operation', op.id, cost);
  await tx.query(
    `INSERT INTO production_ticks(operation_id, interval_index, execute_at, work_hours, processed_quantity, cost, outputs, binding_limit)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [op.id, p.interval, at, tick.workHours.toFixed(6), processed, toMoneyString(cost), JSON.stringify(outputs), tick.bindingLimit],
  );

  const left = roundQty(Number(op.authorized_quantity) - processedTotal);
  const cropLeft = op.type === 'harvest' ? roundQty(availableCrop - processed) : Infinity;
  // Mezzi propri: usura per le ore di lavoro effettivo e possibili guasti (manuale v1.2 §8).
  let breakdown: Awaited<ReturnType<typeof wearMachines>> = null;
  if (op.machine_id && processed > 0) {
    const finishing = left <= 1e-6 || (op.type === 'harvest' && cropLeft <= 1e-6);
    breakdown = await wearMachines(tx, { assetIds: [op.machine_id, ...(op.payload.lineMachineIds ?? [])], operationId: op.id,
      hours: processed / Math.max(1e-9, Number(op.capacity_per_hour)), at, tickKey: eventId, failures: !finishing });
  }
  let status: 'running' | 'completed' | 'blocked' = 'running';
  let reason: string | null = null;
  if (left <= 1e-6) status = 'completed';
  else if (op.type === 'harvest' && cropLeft <= 1e-6) { status = 'completed'; reason = 'Frutti esauriti'; }
  else if (breakdown) { status = 'blocked'; reason = 'MACHINE_BREAKDOWN'; }
  else if (tick.bindingLimit === 'buffer' && processed <= 0) { status = 'blocked'; reason = 'NO_CAPACITY'; }

  const workFrom = new Date(Math.max(at.getTime(), new Date(op.work_from).getTime()));
  if (status === 'running') {
    let expectedEnd = new Date(op.expected_end_at);
    if (at.getTime() >= expectedEnd.getTime()) {
      // Lavoro rallentato da un vincolo: si estende la fine stimata, senza capacità fittizia.
      expectedEnd = new Date(at.getTime() + Math.ceil((left / Number(op.capacity_per_hour)) * 3600) * 1000);
    }
    await tx.query(
      `UPDATE operations SET processed_quantity = $2, cost_accrued = $3, work_from = $4, next_interval = next_interval + 1,
         expected_end_at = $5, version = version + 1 WHERE id = $1`,
      [op.id, processedTotal, toMoneyString(accruedTarget), workFrom, expectedEnd],
    );
    await scheduleTick(tx, { ...op, expected_end_at: expectedEnd }, p.interval + 1);
  } else {
    await tx.query(
      `UPDATE operations SET processed_quantity = $2, cost_accrued = $3, work_from = $4, status = $5::operation_status,
         blocked_reason = $6, next_interval = next_interval + 1, ended_at = CASE WHEN $5 = 'completed' THEN $7::timestamptz ELSE NULL END, version = version + 1 WHERE id = $1`,
      [op.id, processedTotal, toMoneyString(accruedTarget), workFrom, status, reason, at],
    );
    if (status === 'completed') {
      await finishOperation(tx, { ...op, processed_quantity: String(processedTotal) }, o, at, 'completed');
    } else if (reason === 'MACHINE_BREAKDOWN') {
      // La notifica del guasto è già partita; la lavorazione riprende da sola a riparazione finita.
    } else {
      await notify(tx, { worldId: op.world_id, companyId: op.company_id, type: 'OPERATION_BLOCKED',
        message: `Raccolta ferma su ${o.plot_name}: cassoni pieni. Vendi o trasferisci le olive e riprendi l’operazione.` });
    }
  }
  await writeOutbox(tx, { worldId: op.world_id, companyId: op.company_id, type: 'OPERATION_TICK', aggregateType: 'operation', aggregateId: op.id,
    payload: { interval: p.interval, processed, processedTotal, status, cost: toMoneyString(cost), outputs }, actor: 'system:scheduler' });
}

const Decimal_min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);

async function harvestTick(
  tx: Tx,
  i: { op: OperationRow; o: OrchardRow; s: CropStateRow; processed: number; availableBefore: number; cost: Decimal; eventId: string; at: Date; bufferId: string; outputs: unknown[] },
) {
  const { op, o, s, processed, at } = i;
  const ctx = await loadWorldCtx(tx, op.world_id);
  const day = seasonAt(ctx.epoch, at).dayFraction;
  const health = Number(s.tree_health);
  const method = harvestMethods.find((m) => m.code === op.payload.method)!;
  const maturity = Number(s.maturity) / 100;
  const wb = waterBalanceFor(o, s, await rainfallMultiplier(tx, op.world_id, op.season_no, o.region_id), day);
  const traits = cultivarTraits[o.cultivar_code]!;
  // v3.5.1 §5.2: il metodo di raccolta penalizza la sola qualità da mensa (stessa funzione della cartella dell'uliveto).
  const outlook = harvestOutlook(o, s, wb, op.season_no, day);
  const medianWeight = outlook.medianWeightG;
  const tableQuality = outlook.tableQualityFor(method.tableQualityDelta);
  const oilQuality = outlook.oilQualityFor(method.oilQualityDelta);
  // Classificazione al momento della raccolta, una sola volta per kg (§7).
  const tableOk = op.payload.destination === 'table' && traits.tableSuitable === true && tableDestinationAllowed(o.system_code) &&
    day < Number(farmOperations.harvest.windowTable[1]) && health >= harvestQuality.tableMinHealth && tableQuality >= harvestQuality.tableMinQuality;
  const quality = tableOk ? tableQuality : oilQuality;
  const split: Array<{ code: string; kg: number }> = [];
  if (tableOk) {
    const shares = outlook.shares;
    let assigned = 0;
    const codes = Object.keys(shares);
    codes.forEach((code, idx) => {
      const kg = idx === codes.length - 1 ? roundQty(processed - assigned) : roundQty(processed * shares[code]!);
      assigned = roundQty(assigned + kg);
      if (kg > 0) split.push({ code, kg });
    });
  } else {
    split.push({ code: 'oil', kg: processed });
  }

  // Quota dei costi colturali capitalizzati trasferita al raccolto (§17).
  const pool = await one<{ capitalized: string; transferred: string; written_off: string }>(
    tx, `INSERT INTO crop_cost_pools(orchard_id, season_no, company_id) VALUES ($1,$2,$3)
         ON CONFLICT (orchard_id, season_no) DO UPDATE SET company_id = EXCLUDED.company_id
         RETURNING capitalized, transferred, written_off`, [o.id, op.season_no, op.company_id],
  );
  const poolLeft = D(pool.capitalized).minus(pool.transferred).minus(pool.written_off);
  const transfer = poolLeft.lte(0) ? D(0)
    : processed >= i.availableBefore - 1e-6 ? poolLeft : roundCent(poolLeft.times(processed).div(i.availableBefore));
  if (transfer.gt(0)) {
    await tx.query('UPDATE crop_cost_pools SET transferred = transferred + $3 WHERE orchard_id = $1 AND season_no = $2', [o.id, op.season_no, toMoneyString(transfer)]);
  }
  const lines = [{ accountCode: '1200', debit: toMoneyString(i.cost.plus(transfer)) }];
  const credits: Array<{ accountCode: string; credit: string }> = [];
  if (i.cost.gt(0)) credits.push({ accountCode: '1000', credit: toMoneyString(i.cost) });
  if (transfer.gt(0)) credits.push({ accountCode: '1240', credit: toMoneyString(transfer) });
  if (credits.length) {
    await postEntry(tx, { companyId: op.company_id, eventId: i.eventId, postingKey: 'harvest', effectiveAt: at,
      description: `Raccolta ${processed.toFixed(1)} kg (${o.plot_name})`, lines: [...lines, ...credits] });
  }
  const totalValue = i.cost.plus(transfer);
  const expectedOil = outlook.expectedOilYield;
  const attributes: Record<string, unknown> = { maturity: Math.round(maturity * 100), medianFruitWeightG: Number(medianWeight.toFixed(2)),
    cultivar: o.cultivar_code, oilQuality: Number(oilQuality.toFixed(2)), tableQuality: Number(tableQuality.toFixed(2)),
    expectedOilYield: Number(expectedOil.toFixed(4)), method: method.code, destination: op.payload.destination, plotId: o.plot_id, plotName: o.plot_name,
    bio: await plotBio(tx, o.plot_id), dop: await plotDop(tx, o.plot_id, o.cultivar_code) };
  if (tableOk) {
    // Olive da mensa: un lotto "da calibrare". Le quote di calibro sono fissate ora (classificazione una sola
    // volta, §7); la crivellatura le separa fisicamente in lotti per calibro senza cambiare la massa.
    attributes.calibreShares = Object.fromEntries(split.map((p) => [p.code, p.kg / processed]));
    await addHarvestToLot(tx, {
      worldId: op.world_id, companyId: op.company_id, locationId: i.bufferId, operationId: op.id, eventId: `${i.eventId}:table`,
      categoryCode: null, kg: processed, value: totalValue.toFixed(4), quality, at, regionId: o.region_id, cultivarCode: o.cultivar_code,
      season: op.season_no, attributes,
    });
  } else {
    await addHarvestToLot(tx, {
      worldId: op.world_id, companyId: op.company_id, locationId: i.bufferId, operationId: op.id, eventId: `${i.eventId}:oil`,
      categoryCode: 'oil', kg: processed, value: totalValue.toFixed(4), quality, at, regionId: o.region_id, cultivarCode: o.cultivar_code,
      season: op.season_no, attributes,
    });
  }
  // Produzione mondiale: ogni kg conta una sola volta, per categoria (§12).
  for (const part of split) {
    await tx.query(
      `INSERT INTO global_crop_production(world_id, season_no, category_code, company_id, harvested_kg, source_event, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (source_event, category_code) DO NOTHING`,
      [op.world_id, op.season_no, part.code, op.company_id, part.kg, i.eventId, at],
    );
    i.outputs.push({ category: part.code, kg: part.kg, quality: Number(quality.toFixed(2)) });
  }
  await tx.query('UPDATE crop_states SET harvested_kg = harvested_kg + $3, crop_frozen = true WHERE orchard_id = $1 AND season_no = $2',
    [o.id, op.season_no, processed]);
}

/** Effetti di fine lavorazione proporzionali alla superficie lavorata (potatura, trattamento, sopralluogo). */
async function finishOperation(tx: Tx, op: OperationRow, o: OrchardRow, at: Date, how: 'completed' | 'cancelled') {
  await releaseReservation(tx, op.company_id, 'operation', op.id);
  const share = Math.min(1, Number(op.processed_quantity) / Number(o.area_ha));
  if (share > 0 && op.type === 'pruning') {
    await tx.query('UPDATE orchards SET last_pruning_season = $2, last_pruning_type = $3, last_pruned_share = $4 WHERE id = $1',
      [o.id, op.season_no, op.payload.pruningType, share.toFixed(6)]);
    await tx.query(
      `INSERT INTO orchard_pruning_history(orchard_id, season_no, pruning_type, pruned_share, operation_id, created_at) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (orchard_id, season_no) DO NOTHING`, [o.id, op.season_no, op.payload.pruningType, share.toFixed(6), op.id, at]);
  }
  if (share > 0 && op.type === 'treatment') {
    const t = treatments.find((x) => x.code === op.payload.treatmentCode)!;
    await revokeForTreatment(tx, { plotId: o.plot_id, treatmentCode: t.code, at });
    const until = new Date(at.getTime() + t.durationHours * HOUR).toISOString();
    const eq = op.payload.equivalentDose ?? Number(t.labelDose);
    const efficacy = treatmentEfficacy(t.code, eq);
    const patch = Object.fromEntries(t.targets.map((code) => [code, { efficacy: Number((efficacy * share).toFixed(4)), until }]));
    await tx.query(
      'UPDATE crop_states SET prevention = prevention || $3::jsonb, treatment_residue = treatment_residue + $4 WHERE orchard_id = $1 AND season_no = $2',
      [o.id, op.season_no, JSON.stringify(patch), (treatmentResiduePenalty(t.code, eq) * share).toFixed(4)]);
    // Contenimento dei focolai in corso delle malattie bersaglio, se l'intera superficie è trattata.
    if (share >= 0.999) {
      await tx.query(
        `UPDATE crop_events SET state = 'contained', contained_at = $3
          WHERE orchard_id = $1 AND season_no = $2 AND type = ANY($4::text[]) AND state IN ('incubating','detected','progressing')`,
        [o.id, op.season_no, at, t.targets as unknown as string[]],
      );
    }
  }
  if (share > 0 && op.type === 'monitoring') {
    await tx.query('UPDATE crop_states SET last_monitoring_at = $3 WHERE orchard_id = $1 AND season_no = $2', [o.id, op.season_no, at]);
    if (share >= 0.999) {
      await tx.query(`UPDATE crop_events SET detected_at = coalesce(detected_at, $3) WHERE orchard_id = $1 AND season_no = $2 AND state = 'incubating'`,
        [o.id, op.season_no, at]);
    }
  }
  const labels: Record<string, string> = { pruning: 'Potatura', fertilization: 'Concimazione', treatment: 'Trattamento', mulching: 'Trinciatura',
    irrigation: 'Irrigazione', monitoring: 'Sopralluogo', harvest: 'Raccolta' };
  await notify(tx, { worldId: op.world_id, companyId: op.company_id, type: how === 'completed' ? 'OPERATION_COMPLETED' : 'OPERATION_STOPPED',
    message: `${labels[op.type]} ${how === 'completed' ? 'completata' : 'interrotta'} su ${o.plot_name}: ${Number(op.processed_quantity).toLocaleString('it-IT', { maximumFractionDigits: 2 })} ${op.unit}` });
}

/** Arresto manuale: libera la cassa non consumata; output e costi già maturati restano (§4). */
export async function stopOperation(tx: Tx, i: { companyId: string; operationId: string; at: Date }) {
  const op = await maybeOne<OperationRow>(tx, 'SELECT * FROM operations WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.operationId, i.companyId]);
  if (!op) throw new DomainError('NOT_FOUND', 'Operazione inesistente');
  if (!['running', 'blocked', 'paused', 'queued'].includes(op.status)) throw new DomainError('RESOURCE_BUSY', 'Operazione già conclusa');
  if (isIndustrial(op.type)) return stopIndustrial(tx, op as unknown as IndustrialOpRow, i.at);
  await tx.query(`UPDATE operations SET status = 'cancelled', ended_at = $2, version = version + 1 WHERE id = $1`, [op.id, i.at]);
  const o = await one<OrchardRow>(tx, `${ORCHARD_SELECT} WHERE o.id = $1`, [op.orchard_id]);
  await finishOperation(tx, op, o, i.at, 'cancelled');
  await writeOutbox(tx, { worldId: op.world_id, companyId: op.company_id, type: 'OPERATION_STOPPED', aggregateType: 'operation', aggregateId: op.id,
    payload: { processed: op.processed_quantity }, actor: `company:${i.companyId}` });
  return { status: 'cancelled', processed: op.processed_quantity, costAccrued: op.cost_accrued };
}

/** Ripresa manuale di un'operazione bloccata (base, §4). La capacità riparte dalla ripresa. */
export async function resumeOperation(tx: Tx, i: { companyId: string; operationId: string; at: Date }) {
  const op = await maybeOne<OperationRow>(tx, 'SELECT * FROM operations WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.operationId, i.companyId]);
  if (!op) throw new DomainError('NOT_FOUND', 'Operazione inesistente');
  if (op.status !== 'blocked') throw new DomainError('RESOURCE_BUSY', 'Solo un’operazione bloccata può essere ripresa');
  if (op.type === 'harvest') {
    const b = await bufferForPlot(tx, op.plot_id);
    if (Number(b.capacity) - (await locationUsageKg(tx, b.id)) <= 0) {
      throw new DomainError('NO_CAPACITY', 'I cassoni sono ancora pieni: libera spazio prima di riprendere');
    }
  }
  const left = Number(op.authorized_quantity) - Number(op.processed_quantity);
  const expectedEnd = new Date(i.at.getTime() + Math.ceil((left / Number(op.capacity_per_hour)) * 3600) * 1000);
  const row = await one<{ id: string; world_id: string; company_id: string; anchor_at: Date; expected_end_at: Date; anchor_interval: number; next_interval: number }>(
    tx,
    `UPDATE operations SET status = 'running', blocked_reason = NULL, anchor_at = $2, work_from = $2, anchor_interval = next_interval - 1,
       expected_end_at = $3, version = version + 1 WHERE id = $1
     RETURNING id, world_id, company_id, anchor_at, expected_end_at, anchor_interval, next_interval`,
    [op.id, i.at, expectedEnd],
  );
  await scheduleTick(tx, row, row.next_interval);
  return { status: 'running', expectedEndAt: expectedEnd.toISOString() };
}

export interface OperationDto {
  id: string;
  type: string;
  status: string;
  blockedReason: string | null;
  orchardId: string;
  plotName: string;
  unit: string;
  authorized: string;
  processed: string;
  costEstimate: string;
  costAccrued: string;
  startedAt: string;
  expectedEndAt: string;
  endedAt: string | null;
  nextTickAt: string | null;
  payload: Record<string, unknown>;
  lastOutputs: unknown[];
}

export async function listOperations(q: Queryable, companyId: string, opts: { activeOnly?: boolean; limit?: number } = {}): Promise<OperationDto[]> {
  const rows = await many<OperationRow & { target_name: string; started_at: Date; ended_at: Date | null; blocked_reason: string | null; next_tick: Date | null; last_outputs: unknown[] | null }>(
    q,
    `SELECT op.*, coalesce(p.name, f.name, 'Trasporto') AS target_name,
            (SELECT min(e.execute_at) FROM scheduled_events e WHERE e.type = 'OPERATION_OUTPUT_TICK' AND e.status IN ('pending','running')
               AND e.payload->>'operationId' = op.id::text) AS next_tick,
            (SELECT t.outputs FROM production_ticks t WHERE t.operation_id = op.id ORDER BY t.execute_at DESC LIMIT 1) AS last_outputs
       FROM operations op LEFT JOIN land_plots p ON p.id = op.plot_id LEFT JOIN facilities f ON f.id = op.facility_id
      WHERE op.company_id = $1 ${opts.activeOnly ? `AND op.status IN ('running','blocked','paused','queued')` : ''}
      ORDER BY op.started_at DESC LIMIT $2`,
    [companyId, opts.limit ?? 50],
  );
  return rows.map((r) => ({
    id: r.id, type: r.type, status: r.status, blockedReason: r.blocked_reason, orchardId: r.orchard_id, plotName: r.target_name, unit: r.unit,
    authorized: D(r.authorized_quantity).toFixed(3), processed: D(r.processed_quantity).toFixed(3),
    costEstimate: D(r.cost_estimate).toFixed(2), costAccrued: D(r.cost_accrued).toFixed(2),
    startedAt: new Date(r.started_at).toISOString(), expectedEndAt: new Date(r.expected_end_at).toISOString(),
    endedAt: r.ended_at ? new Date(r.ended_at).toISOString() : null, nextTickAt: r.next_tick ? new Date(r.next_tick).toISOString() : null,
    payload: r.payload as Record<string, unknown>, lastOutputs: r.last_outputs ?? [],
  }));
}

export { cropRisks };
