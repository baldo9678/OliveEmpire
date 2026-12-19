import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { clockModel } from '@olive/simulation/v3522';
import {
  disposalWriteOff, isEndOfLife, jobFitsResidualLife, machinePurchaseQuote, machineTechnicalCost, palletBom, replacementQuote, residualWorkH, siloBlockSpec,
  stopForecast, tankAgeAnnate, tankLifeAnnate, warehouseNeed, warehousePallets, warehouseSpace, workHForRealH,
} from '@olive/simulation/v3522';

/** M04-S07/S08 — funzioni pure: distinta pallet, saturazione del magazzino, fine vita e sostituzione (Balance 3.5.22.3). */
const reg = loadBalance();
const clock = clockModel(reg);

describe('OE-069 distinta pallet (Master §7)', () => {
  it('PK01: 480 kg → 960 confezioni, 80 cartoni, 1 pallet; materiali 672 (cartoni impliciti) € al prezzo base', () => {
    const b = palletBom(reg, 'PK01', 480);
    if ('blocked' in b) throw new Error(b.blocked);
    expect([b.units.toNumber(), b.cartons.toNumber(), b.pallets.toNumber(), b.fullPallets.toNumber(), b.partialUnits.toNumber()]).toEqual([960, 80, 1, 1, 0]);
    expect([b.materials.packEur.toFixed(2), b.materials.cartonEur.toFixed(2), b.materials.palletEur.toFixed(2), b.materials.totalEur.toFixed(2)]).toEqual(['672.00', '0.00', '0.00', '672.00']);
    expect(b.finishedPlaces).toBe(1);
    expect(b.emptyPackPlaces).toEqual({ pack: 1, cartons: 0, pallets: 0, total: 1 });
  });
  it('residuo: un pallet parziale occupa un posto reale; cartoni e pallet aggiunti una volta', () => {
    const b = palletBom(reg, 'PK01', 480.5);
    if ('blocked' in b) throw new Error(b.blocked);
    expect([b.units.toNumber(), b.pallets.toNumber(), b.partialUnits.toNumber(), b.finishedPlaces]).toEqual([961, 2, 1, 2]);
    expect(b.cartons.toNumber()).toBe(81);
  });
  it('fusti e IBC (unità per pallet 0) non hanno distinta: travaso diretto', () => {
    expect(palletBom(reg, 'PK04', 150)).toHaveProperty('blocked');
    expect(palletBom(reg, 'PK08', 1000)).toHaveProperty('blocked');
    expect(palletBom(reg, 'PK99', 1)).toHaveProperty('blocked');
  });
});

describe('OE-070 saturazione del magazzino', () => {
  it('posti pallet dal Balance; deficit senza capacità negativa; packaging consumato liberato senza doppia prenotazione', () => {
    expect(warehousePallets(reg, 1)).toBe(12);
    const sp = warehouseSpace(reg, 1, 0, 10);
    expect(sp).toEqual({ capacity: 12, occupied: 0, reserved: 10, free: 2 });
    expect(warehouseNeed(sp, 4, 0)).toMatchObject({ netPlaces: 4, deficit: 2, fits: false });
    expect(warehouseNeed(sp, 4, 3)).toMatchObject({ netPlaces: 1, deficit: 0, fits: true });
    expect(warehouseSpace(reg, 1, 12, 5).free).toBe(0);
  });
});

describe('OE-072 vita strutturale e previsione d’arresto (Master §16)', () => {
  it('vita residua mai negativa; fine vita al raggiungimento di life_work_h', () => {
    const life = reg.param<number>('industry.machines.FR.life_work_h');
    expect(residualWorkH(reg, 'FR', life - 100).toNumber()).toBe(100);
    expect(residualWorkH(reg, 'FR', life + 5).toNumber()).toBe(0);
    expect(isEndOfLife(reg, 'FR', life)).toBe(true);
    expect(isEndOfLife(reg, 'FR', life - 1)).toBe(false);
  });
  it('un lavoro si avvia solo se si conclude entro la vita residua', () => {
    const life = reg.param<number>('industry.machines.CR.life_work_h');
    const wh1 = workHForRealH(reg, clock, 'CR', 1, 1).toNumber();
    expect(jobFitsResidualLife(reg, clock, { family: 'CR', level: 1, usedH: life - wh1 * 2 }, 2)).toBe(true);
    expect(jobFitsResidualLife(reg, clock, { family: 'CR', level: 1, usedH: life - wh1 * 2 }, 2.01)).toBe(false);
    const f = stopForecast(reg, clock, { family: 'CR', level: 1, usedH: life - wh1 * 10 });
    expect(f.continuousRealH.toNumber()).toBeCloseTo(10, 6);
  });
  it('serbatoi: età in annate inclusa quella d’acquisto; vita dal Balance', () => {
    expect(tankAgeAnnate(3, 3)).toBe(1);
    expect(tankAgeAnnate(1, 40)).toBe(40);
    expect(tankLifeAnnate(reg, 'silo_block')).toBe(reg.param<number>('industry.silo.life_annate'));
    expect(tankLifeAnnate(reg, 'inox')).toBe(reg.param<number>('industry.inox.life_annate'));
  });
});

describe('OE-073 sostituzione con diritto monouso (P0-08)', () => {
  it('macchina: prezzo nuovo equivalente senza premio storico, stessa area, 24 h reali, rottamazione 0', () => {
    const q = replacementQuote(reg, { kind: 'machine', family: 'FR', level: 1, underground: false, technicalEur: '100000.00' });
    expect(q.costEur.toFixed(2)).toBe(machineTechnicalCost(reg, 'FR', 1).toFixed(2));
    const withPremium = machinePurchaseQuote(reg, 'FR', 1, 5000);
    expect(withPremium.totalEur.gt(q.costEur)).toBe(true);
    expect(q.installH).toBe(24);
    expect(q.scrapEur.toNumber()).toBe(0);
  });
  it('blocco silos interrato: stesso CAPEX tecnico con fattore interrato, nessuna nuova predisposizione', () => {
    const q = replacementQuote(reg, { kind: 'silo_block', family: null, level: 1, underground: true, technicalEur: '0' });
    const s = siloBlockSpec(reg, 1, true);
    expect(q.costEur.toFixed(2)).toBe(s.capexEur.toFixed(2));
    expect(q.undergroundM2.toNumber()).toBe(s.undergroundM2.toNumber());
  });
  it('dismissione: il residuo contabile va a costo una volta, mai negativo', () => {
    expect(disposalWriteOff('15000.00', '12000.00', 0).toFixed(2)).toBe('3000.00');
    expect(disposalWriteOff('15000.00', '15000.00', 0).toNumber()).toBe(0);
  });
});
