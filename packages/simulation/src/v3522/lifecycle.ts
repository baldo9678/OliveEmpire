import type { BalanceRegistry } from '@olive/balance/v3522';
import { D, roundCent, type Decimal, type DecimalLike } from '../money';
import type { ClockModel } from './time';
import { inoxSpec, machineArea, machineSpec, machineTechnicalCost, packFormat, siloBlockSpec, warehousePallets } from './industry';
import { normalWorkHPerSeason, workHForRealH } from './pipeline';

/**
 * M04-S07/S08 — distinta pallet, saturazione del magazzino, fine vita e sostituzione (Master §7 «Magazzino condiviso»,
 * «Formati e confezionamento»; §16). Funzioni pure: nessun accesso al database, nessun parametro fuori dal Balance.
 * Pesi lordi: `warehouse.ts` con le tare approvate (P0-18, 3.5.22.5); costi logistici pending (P0-09): non sono calcolati qui.
 */

// ------------------------------------------------------------------------------------------------ OE-069 distinta pallet
export interface PalletBom {
  formatId: string; netPerUnit: number; units: Decimal; cartons: Decimal; pallets: Decimal; fullPallets: Decimal; partialUnits: Decimal;
  materials: { packEur: Decimal; cartonEur: Decimal; palletEur: Decimal; totalEur: Decimal; perNetEur: Decimal };
  /** Posti pallet dei finiti: `ceil(unità/unità per pallet)`; il residuo occupa un posto reale (Master §7). */
  finishedPlaces: number;
  /** Posti delle confezioni vuote, dei cartoni e dei pallet vuoti consumati (`property.empty_pack_per_pallet`). */
  emptyPackPlaces: { pack: number; cartons: number; pallets: number; total: number };
}
/**
 * Distinta reale per `netQty` (kg o L netti): unità acquistate effettive, cartoni e pallet aggiunti una volta, materiali al
 * prezzo base (`prezzo_imballo`, `packaging.carton_eur`, `packaging.pallet_eur`) senza sconti presunti. Fusti e IBC
 * (`unita_pallet` = 0) non hanno distinta pallet: travaso diretto.
 */
export function palletBom(reg: BalanceRegistry, formatId: string, netQty: DecimalLike): PalletBom | { blocked: string } {
  const f = packFormat(reg, formatId);
  if (!f) return { blocked: `Formato ${formatId} inesistente` };
  if (f.unita_pallet === 0) return { blocked: `${f.id} (${f.formato}) è un contenitore autonomo: nessuna distinta pallet, travaso diretto (OE-067)` };
  const net = D(netQty);
  if (net.lte(0)) return { blocked: 'Quantità netta nulla' };
  const units = net.div(f.netto).ceil();
  const cartons = f.unita_cartone > 0 ? units.div(f.unita_cartone).ceil() : D(0);
  const pallets = units.div(f.unita_pallet).ceil();
  const packEur = roundCent(units.times(f.prezzo_imballo));
  const cartonEur = roundCent(cartons.times(reg.param<number>('packaging.carton_eur')));
  const palletEur = roundCent(pallets.times(reg.param<number>('packaging.pallet_eur')));
  const total = packEur.plus(cartonEur).plus(palletEur);
  const empty = reg.param<Record<string, number>>('property.empty_pack_per_pallet');
  const per = (n: Decimal, k: string) => (n.gt(0) && empty[k] ? n.div(empty[k]!).ceil().toNumber() : 0);
  const pack = per(units, f.id); const ct = per(cartons, 'carton'); const pl = per(pallets, 'pallet');
  return { formatId: f.id, netPerUnit: f.netto, units, cartons, pallets, fullPallets: units.div(f.unita_pallet).floor(), partialUnits: units.mod(f.unita_pallet),
    materials: { packEur, cartonEur, palletEur, totalEur: total, perNetEur: total.div(net) }, finishedPlaces: pallets.toNumber(), emptyPackPlaces: { pack, cartons: ct, pallets: pl, total: pack + ct + pl } };
}

// ------------------------------------------------------------------------------------------------ OE-070 saturazione del magazzino
export interface WarehouseSpace { capacity: number; occupied: number; reserved: number; free: number }
/** Posti pallet del magazzino al livello (Master §6); occupati e riservati arrivano dallo stato persistente. */
export function warehouseSpace(reg: BalanceRegistry, level: number, occupied: number, reserved: number): WarehouseSpace {
  const capacity = warehousePallets(reg, level);
  return { capacity, occupied, reserved, free: Math.max(0, capacity - occupied - reserved) };
}
/**
 * Fabbisogno netto di un lavoro di confezionamento: posti dei finiti meno i posti liberati dal packaging consumato nella
 * stessa transazione (niente doppia prenotazione input/output). Deficit = netto − libero, mai capacità negativa.
 */
export function warehouseNeed(space: WarehouseSpace, outputPlaces: number, freedByConsumedPackaging: number) {
  const net = Math.max(0, outputPlaces - Math.max(0, freedByConsumedPackaging));
  const deficit = Math.max(0, net - space.free);
  return { outputPlaces, freedPlaces: Math.max(0, freedByConsumedPackaging), netPlaces: net, deficit, fits: deficit === 0 };
}

// ------------------------------------------------------------------------------------------------ OE-072 vita e manutenzione
/** Vita strutturale residua di una macchina in ore operative; 0 = fine vita (arresto obbligatorio). */
export function residualWorkH(reg: BalanceRegistry, family: string, usedH: DecimalLike): Decimal {
  const r = D(machineSpec(reg, family).life_work_h).minus(usedH);
  return r.gt(0) ? r : D(0);
}
export const isEndOfLife = (reg: BalanceRegistry, family: string, usedH: DecimalLike): boolean => residualWorkH(reg, family, usedH).lte(0);
/** Un lavoro di `realH` ore reali può concludersi entro la vita residua della macchina? (Master §16: niente batch oltre la vita). */
export function jobFitsResidualLife(reg: BalanceRegistry, clock: ClockModel, m: { family: string; level: number; usedH: DecimalLike }, realH: DecimalLike): boolean {
  return workHForRealH(reg, clock, m.family, m.level, realH).lte(residualWorkH(reg, m.family, m.usedH));
}
/** Previsione d'arresto: annate di uso normale residue (DEC-037 provvisoria) e ore reali di lavoro continuo residue. */
export function stopForecast(reg: BalanceRegistry, clock: ClockModel, m: { family: string; level: number; usedH: DecimalLike }) {
  const res = residualWorkH(reg, m.family, m.usedH);
  const perRealH = workHForRealH(reg, clock, m.family, m.level, 1);
  return { residualWorkH: res, continuousRealH: res.div(perRealH), normalAnnate: res.div(normalWorkHPerSeason(reg, clock, m.family, m.level)) };
}
/** Serbatoi: vita in annate (`industry.silo|inox.life_annate`), contate dall'annata d'acquisto inclusa. */
export function tankAgeAnnate(acquiredSeasonNo: number, seasonNo: number): number { return Math.max(0, seasonNo - acquiredSeasonNo + 1); }
export const tankLifeAnnate = (reg: BalanceRegistry, kind: 'silo_block' | 'inox'): number => reg.param<number>(`industry.${kind === 'inox' ? 'inox' : 'silo'}.life_annate`);

// ------------------------------------------------------------------------------------------------ OE-073 sostituzione
export interface ReplacementQuote { costEur: Decimal; areaM2: Decimal; undergroundM2: Decimal; installH: number; scrapEur: Decimal; nominal: number | null }
/**
 * Sostituzione con diritto monouso (Master §16): stesso modello, famiglia, livello, capacità e slot; prezzo nuovo
 * equivalente = costo tecnico cumulativo al livello **senza premio storico**; installazione `replacement_install_h` ore reali
 * senza nuova compressione; rottamazione `scrap_fraction` del costo tecnico (0 nel Balance 3.5.22.3).
 */
export function replacementQuote(reg: BalanceRegistry, a: { kind: 'machine' | 'silo_block' | 'inox'; family: string | null; level: number; underground: boolean; technicalEur: DecimalLike }): ReplacementQuote {
  const installH = reg.param<number>('industry.wear.replacement_install_h');
  const scrapEur = roundCent(D(a.technicalEur).times(reg.param<number>('industry.wear.scrap_fraction')));
  if (a.kind === 'machine') return { costEur: machineTechnicalCost(reg, a.family!, a.level), areaM2: machineArea(reg, a.family!, a.level), undergroundM2: D(0), installH, scrapEur, nominal: machineSpec(reg, a.family!).nominal_capacity[a.level - 1]! };
  if (a.kind === 'silo_block') { const s = siloBlockSpec(reg, a.level, a.underground); return { costEur: s.capexEur, areaM2: s.surfaceM2, undergroundM2: s.undergroundM2, installH, scrapEur, nominal: null }; }
  const t = inoxSpec(reg, a.level);
  return { costEur: t.capexEur, areaM2: t.areaM2, undergroundM2: D(0), installH, scrapEur, nominal: null };
}
/** Svalutazione alla dismissione: il valore contabile residuo va a costo una sola volta; il valore non si «recupera» con la sostituzione. */
export const disposalWriteOff = (capexEur: DecimalLike, depreciatedEur: DecimalLike, scrapEur: DecimalLike): Decimal => {
  const r = D(capexEur).minus(depreciatedEur).minus(scrapEur);
  return r.gt(0) ? roundCent(r) : D(0);
};
