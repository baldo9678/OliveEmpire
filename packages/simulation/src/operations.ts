import { harvestCrew } from '@olive/balance';
import { OUTPUT_TICK_SECONDS } from '@olive/shared';

/**
 * Motore dell'output progressivo (§4). Puro: riceve istanti in ms e quantità, restituisce
 * quanto è lavorabile nell'intervallo. Non anticipa lavoro prima che gli input siano disponibili,
 * non accumula capacità durante i blocchi.
 */

/** Tolleranza di completamento: somma massima dei residui di arrotondamento fra tick. */
export const SNAP_TOLERANCE = 1e-4;

export interface TickWindow {
  /** Istante da cui è disponibile capacità di lavoro (fine setup, ultima ripresa o ultimo tick). */
  workFrom: number;
  /** Istante del tick. */
  tickAt: number;
}

export interface TickInput extends TickWindow {
  capacityPerHour: number;
  remainingAuthorized: number;
  /** Vincoli specifici (input disponibile, spazio di output in unità di input, fondi…). */
  limits: Array<{ code: string; max: number }>;
}

export interface TickResult {
  processable: number;
  workHours: number;
  /** Vincolo che ha limitato la quantità sotto la capacità, se presente. */
  bindingLimit: string | null;
}

/** processable = min(rimanente autorizzato, capacità × ore effettive, vincoli…) (algoritmo I §4). */
export function computeTick(i: TickInput): TickResult {
  const workHours = Math.max(0, i.tickAt - i.workFrom) / 3_600_000;
  let byCapacity = i.capacityPerHour * workHours;
  // I residui di arrotondamento (≤ 1e-6 per tick) non devono lasciare un "resto" artificiale:
  // se la capacità copre il rimanente a meno della tolleranza, si completa esattamente.
  if (byCapacity >= i.remainingAuthorized - SNAP_TOLERANCE) byCapacity = Math.max(byCapacity, i.remainingAuthorized);
  const candidates = [
    { code: 'capacity', max: byCapacity },
    { code: 'authorized', max: i.remainingAuthorized },
    ...i.limits,
  ];
  let best = candidates[0]!;
  for (const c of candidates) if (c.max < best.max) best = c;
  // Arrotondamento per difetto al confine di persistenza (salvo completamento esatto del rimanente).
  const processable = best.max === i.remainingAuthorized ? Math.max(0, best.max) : Math.max(0, Math.floor(best.max * 1e6) / 1e6);
  return { processable, workHours, bindingLimit: best.code === 'capacity' ? null : best.code };
}

/** Durata stimata in secondi: quantità/capacità + setup (§8). */
export function estimatedDurationSeconds(quantity: number, capacityPerHour: number, setupSeconds: number): number {
  if (capacityPerHour <= 0) throw new Error('capacità non valida');
  return Math.ceil((quantity / capacityPerHour) * 3600) + setupSeconds;
}

/**
 * Istante del prossimo tick: ogni 1.200 s dall'avvio (o dalla ripresa), con l'ultimo tick
 * parziale esattamente alla fine stimata.
 */
export function nextTickAt(anchorMs: number, intervalIndex: number, expectedEndMs: number): number {
  const regular = anchorMs + intervalIndex * OUTPUT_TICK_SECONDS * 1000;
  return Math.min(regular, expectedEndMs);
}

/**
 * Raccolta manuale a squadra variabile (decisioni del proprietario 26/11/2026): capacità lineare
 * negli addetti con la compressione del tempo di gioco; manodopera per kg invariata più un costo
 * amministrativo fisso per addetto assunto.
 */
export function manualHarvestCrew(crew: number) {
  const c = harvestCrew.manual;
  return {
    capacityKgH: crew * c.realKgPerWorkerHour * c.workHoursPerGameHour,
    adminCost: crew * Number(c.adminPerWorker),
  };
}

/** Squadra massima su una superficie: 15 persone per ettaro, al massimo 150. */
/** Squadra di abbacchiatori (decisione del 27/11/2026): capacità e costo fisso crescono con la squadra. */
export function assistedHarvestCrew(units: number) {
  const c = harvestCrew.assisted;
  return { capacityKgH: units * c.kgPerUnitHour, fixedCost: units * Number(c.fixedPerUnit) };
}
export function maxAssistedCrew(areaHa: number): number {
  const c = harvestCrew.assisted;
  return Math.max(c.minCrew, Math.min(c.maxCrew, Math.floor(c.maxPerHa * areaHa)));
}

export function maxHarvestCrew(areaHa: number): number {
  const c = harvestCrew.manual;
  return Math.max(c.minCrew, Math.min(c.maxCrew, Math.floor(c.maxPerHa * areaHa)));
}
