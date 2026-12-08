import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import {
  antiSnipe, bidGuarantee, consortiumLeague, consortiumLevel, consortiumMaxMembers, contractDispatchBlock, contractGenerationBlocks, effectiveInLevel, freeInLevel, fulfilledXp,
  inCompatibleFamily, machineEffectiveInLevel, minNextDiscount, revenueSplit, validateDiscount, validateFees,
} from '@olive/simulation/v3522';

/** M10-S01 — funzioni pure dei consorzi (Balance 3.5.22.11 `consortium`) e conferma DEC-182 (compatibilità IN). */
const reg = loadBalance();

describe('Livello, lega e membri', () => {
  it('livello dalle soglie XP del registro, lega dal livello minimo, membri massimi per livello', () => {
    const th = reg.param<number[]>('consortium.xp_threshold');
    expect(consortiumLevel(reg, 0)).toBe(1);
    expect(consortiumLevel(reg, th[1]! - 0.01)).toBe(1);
    expect(consortiumLevel(reg, th[1]!)).toBe(2);
    expect(consortiumLevel(reg, 10 ** 9)).toBe(th.length);
    expect([1, 3, 4, 6, 7, 9, 10].map((l) => consortiumLeague(reg, l).name)).toEqual(['Bronze', 'Bronze', 'Silver', 'Silver', 'Gold', 'Gold', 'Platinum']);
    expect(consortiumMaxMembers(reg, 1)).toBe(reg.param<number[]>('consortium.max_members')[0]);
    expect(consortiumMaxMembers(reg, 10)).toBe(12);
  });
  it('quote entro i massimi del registro', () => {
    expect(validateFees(reg, '10000', '5000')).toEqual([]);
    expect(validateFees(reg, '10000.01', '0')).toHaveLength(1);
    expect(validateFees(reg, '0', '5000.01')).toHaveLength(1);
    expect(validateFees(reg, '-1', '0.001')).toHaveLength(2);
  });
});

describe('Asta a sconto crescente e garanzia', () => {
  it('garanzia = Vbase × (sconto + penale aggiuntiva), al centesimo per eccesso', () => {
    expect(bidGuarantee(reg, '200000', 0.1).toFixed(2)).toBe('50000.00'); // esempio del registro UX (OE-009)
    expect(bidGuarantee(reg, '200000', 0.105).toFixed(2)).toBe('51000.00'); // OE-034: prossimo minimo 10,5%
    expect(bidGuarantee(reg, '33333.33', 0.0123).toFixed(2)).toBe(D('33333.33').times(0.1623).toDecimalPlaces(2, 0).toFixed(2));
  });
  it('passo minimo, sconto massimo e quattro decimali', () => {
    expect(minNextDiscount(reg, null)).toBe(0.005);
    expect(minNextDiscount(reg, 0.1)).toBe(0.105);
    expect(validateDiscount(reg, 0.105, 0.1)).toBeNull();
    expect(validateDiscount(reg, 0.104, 0.1)).toMatch(/minimo/);
    expect(validateDiscount(reg, 0.5, null)).toBeNull();
    expect(validateDiscount(reg, 0.5001, null)).toMatch(/massimo/);
    expect(validateDiscount(reg, 0.12345, null)).toMatch(/decimali/);
  });
  it('anti-snipe: proroga di anti_snipe_min minuti negli ultimi minuti, cumulata entro anti_snipe_max_min', () => {
    const end = new Date('2026-12-01T12:00:00Z'); const min = reg.param<number>('consortium.anti_snipe_min'); const max = reg.param<number>('consortium.anti_snipe_max_min');
    expect(antiSnipe(reg, { endsAt: end, now: new Date(end.getTime() - 10 * 60_000), extendedMin: 0 })).toEqual({ endsAt: end, extendedMin: 0 });
    const r = antiSnipe(reg, { endsAt: end, now: new Date(end.getTime() - 30_000), extendedMin: 0 });
    expect(r.endsAt.getTime()).toBe(end.getTime() - 30_000 + min * 60_000);
    let s = { endsAt: end, extendedMin: 0 };
    for (let i = 0; i < 100; i++) s = antiSnipe(reg, { ...s, now: new Date(s.endsAt.getTime() - 1000) });
    expect(s.extendedMin).toBeCloseTo(max, 6);
    expect(s.endsAt.getTime()).toBe(end.getTime() + max * 60_000);
  });
});

describe('Riparto del ricavo (Master §12)', () => {
  it('ricavo netto, quota fondo e quote dei soci sommano esattamente; deterministico', () => {
    const parts = [{ id: 'a', units: 1 }, { id: 'b', units: 1 }, { id: 'c', units: 1 }];
    const s = revenueSplit(reg, { vbaseEur: '200000', discount: 0.1, parts });
    expect(s.revenueEur.toFixed(2)).toBe('180000.00');
    expect(s.treasuryEur.toFixed(2)).toBe('9000.00'); // esempio OE-009: quota fondo 9.000 €
    const tot = s.shares.reduce((x, y) => x.plus(y.eur), D(0)).plus(s.treasuryEur);
    expect(tot.toFixed(2)).toBe('180000.00');
    const odd = revenueSplit(reg, { vbaseEur: '1000.01', discount: 0.0337, parts });
    expect(odd.shares.reduce((x, y) => x.plus(y.eur), D(0)).plus(odd.treasuryEur).toFixed(2)).toBe(odd.revenueEur.toFixed(2));
    expect(revenueSplit(reg, { vbaseEur: '1000.01', discount: 0.0337, parts })).toEqual(odd);
    const w = revenueSplit(reg, { vbaseEur: '30000', discount: 0.09, parts: [{ id: 'x', units: 2 }, { id: 'y', units: 1 }] });
    expect(w.shares[0]!.eur.toNumber()).toBeCloseTo(2 * w.shares[1]!.eur.toNumber(), 1);
    expect(fulfilledXp(reg, '180000')).toBeCloseTo(180000 * reg.param<number>('consortium.xp_per_fulfilled_eur'), 9);
  });
});

describe('Gate della generazione e della partenza', () => {
  it('P0-12, fattibilità (decisione 5) e P0-09 bloccano la generazione; P0-09 blocca la partenza', () => {
    expect(contractGenerationBlocks(reg).map((b) => b.code)).toEqual(['P0-12', 'P0-09']); // fattibilità approvata in 3.5.22.13
    expect(contractDispatchBlock(reg)).toMatch(/P0-09/);
  });
});

describe('DEC-182 confermata: benefici IN e compatibilità', () => {
  it('livelli senza componente fisica su tutte le macchine compatibili, mai su silos, inox o attrezzi; livelli fisici solo se installati', () => {
    const free = freeInLevel(reg);
    expect(free).toBe(3);
    for (const f of Object.keys(reg.param<Record<string, unknown>>('industry.machines'))) expect(inCompatibleFamily(reg, f)).toBe(true);
    for (const f of ['SILO', 'INOX', 'TRATTORE', 'PK04']) expect(inCompatibleFamily(reg, f)).toBe(false);
    expect(machineEffectiveInLevel(reg, 'FR', 0, 2)).toBe(2);
    expect(machineEffectiveInLevel(reg, 'FR', 0, 7)).toBe(3); // oltre L3 serve il retrofit fisico
    expect(machineEffectiveInLevel(reg, 'FR', 5, 7)).toBe(5); // installato, non cumulato oltre
    expect(machineEffectiveInLevel(reg, 'SILO', 0, 7)).toBe(0);
    expect(effectiveInLevel(reg, 0, 7)).toBe(3);
  });
});
