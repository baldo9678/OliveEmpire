/**
 * v3.5.3 consolidato §9 — ciclo di vita delle macchine (motore puro): condizione C riparabile (0–100) e vita strutturale W
 * irreversibile (quota della vita nominale consumata). La manutenzione riporta C a 100 e non tocca W. Parametri B in
 * `@olive/balance` (`maintenance`).
 */
import { farmEquipment, machineSpec, maintenance } from '@olive/balance';
import { conditionEffect, structuralEffect, usedValue } from './v353';

export const machineCategoryOf = (code: string): string =>
  maintenance.machineCategory[code] ?? (farmEquipment.some((e) => e.code === code) ? 'agricultural' : 'none');

/** Punti di condizione persi per ora di lavoro effettivo: usura annua a uso normale ÷ ore normali dell'annata. */
export function wearPerWorkHour(code: string) {
  const cat = maintenance.categories[machineCategoryOf(code)];
  return cat ? cat.wearPerSeason / maintenance.normalHoursPerSeason : 0;
}

/**
 * Vita nominale nella grandezza in cui si conta W. Frantoio: tonnellate (capacità oraria × ore equivalenti; per il decanter
 * la capacità del §9); altre macchine a ore: ore equivalenti; contenitori, mezzi e celle: annate.
 */
export function nominalLife(code: string, size: string): { unit: 'tons' | 'hours' | 'seasons'; value: number } | null {
  const cat = maintenance.categories[machineCategoryOf(code)];
  if (!cat) return null;
  if (cat.life.seasons) return { unit: 'seasons', value: cat.life.seasons };
  const hours = cat.life.hours!;
  if (machineCategoryOf(code) === 'mill') {
    const kgH = code === 'decanter' ? (maintenance.decanterKgH[size] ?? machineSpec(code, size)?.capacity ?? 0) : (machineSpec(code, size)?.capacity ?? 0);
    return { unit: 'tons', value: kgH * hours / 1000 };
  }
  return { unit: 'hours', value: hours };
}

/** Incremento di W per un tick: quantità realmente lavorata (kg, frantoio) o ore di lavoro, mai l'inattività. */
export function wIncrement(code: string, size: string, i: { processedKg?: number; hours: number }) {
  const life = nominalLife(code, size);
  if (!life || life.value <= 0 || life.unit === 'seasons') return 0;
  if (life.unit === 'tons') return Math.max(0, i.processedKg ?? 0) / 1000 / life.value;
  return Math.max(0, i.hours) / life.value;
}

/** W effettivo: per i beni a vita in annate dipende dall'età; per gli altri è il contatore salvato. */
export function wShareOf(code: string, size: string, storedW: number, ageSeasons: number) {
  const life = nominalLife(code, size);
  if (life?.unit === 'seasons') return Math.max(0, ageSeasons) / life.value;
  return Math.max(0, storedW);
}

/**
 * Effetti combinati di C e W: capacità relativa (condizione × strutturale), sovracosto di lavorazione, fermo, malus Q
 * strutturale (solo macchine di estrazione dell'olio) e avviso di fine vita.
 */
export function machineEffects(code: string, condition: number, wShare: number) {
  const c = conditionEffect(condition);
  const s = structuralEffect(wShare);
  const extraction = maintenance.extractionMachines.includes(code);
  return {
    capacity: c.stopped || s.stopped ? 0 : c.capacity * s.capacity,
    surcharge: c.surcharge ?? 0,
    stopped: c.stopped || s.stopped,
    stopReason: c.stopped ? 'condition' as const : s.stopped ? 'structural' as const : null,
    qMalus: extraction && !s.stopped ? s.qMalus ?? 0 : 0,
    warn: wShare >= maintenance.warnAt,
    lifeRemaining: Math.max(0, 1 - wShare),
  };
}

/** Ripristino a C 100: costo proporzionale ai punti mancanti sulla quota annua della categoria; W invariato. */
export function restoreCost(code: string, newPrice: number, condition: number) {
  const cat = maintenance.categories[machineCategoryOf(code)];
  if (!cat) return 0;
  return newPrice * cat.restoreCostPerSeasonShare * Math.max(0, 100 - condition) / cat.wearPerSeason;
}

/**
 * Usato (§9 B): valore = nuovo corrente × curva(W) × C/100 × 0,99^età. Il ritiro NPC paga una quota prudenziale; il rivenditore
 * rivende al valore pieno, così vendere e ricomprare costa sempre qualcosa. Oltre il 120% di W solo rottamazione.
 */
export function usedQuote(i: { newPrice: number; wShare: number; condition: number; ageSeasons: number }) {
  const value = i.wShare >= 1.2 ? 0 : usedValue(i.newPrice, i.wShare, i.condition, i.ageSeasons);
  return { value, npcBuys: value * maintenance.npcBuyBackShare, resale: value, scrapOnly: i.wShare >= 1.2 };
}
