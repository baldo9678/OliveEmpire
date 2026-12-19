import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { caPipelineRealH, clockModel, containerCleaningEur, containerUseCharge, fifoCost, finishedPlaces, grossWeight, isContainerFormat, nextEmptyReturnAt, packReference, packagedOilMode, packagedTableExpiry, pkgOrderQuote, pkgPlaces, pkgPlacesDelta, tableExpiry, verifyTares } from '@olive/simulation/v3522';

/** M05 — funzioni pure del magazzino (Balance 3.5.22.5: tare P0-18, pulizia P0-19, reso P0-20). */
const reg = loadBalance();
const clock = clockModel(reg);

describe('acquisto packaging (OE-068)', () => {
  it('sconto per SKU interpolato sulla quantità dell’ordine, fascia fornitore, nessuno sconto sotto il primo nodo', () => {
    const q = pkgOrderQuote(reg, 'PK06', 1200, 'regionale'); if ('blocked' in q) throw new Error(q.blocked);
    expect(q.discount).toBeCloseTo(0.0025, 9);
    expect(q.totalEur.toFixed(2)).toBe((0.55 * 1200 * (1 - 0.0025)).toFixed(2));
    const small = pkgOrderQuote(reg, 'PK06', 500, 'locale'); if ('blocked' in small) throw new Error(small.blocked);
    expect([small.discount, small.totalEur.toFixed(2)]).toEqual([0, (0.55 * 500 * 1.15).toFixed(2)]);
    const cap = pkgOrderQuote(reg, 'PK01', 900000, 'regionale'); if ('blocked' in cap) throw new Error(cap.blocked);
    expect(cap.discount).toBe(0.35); // massimo dei nodi
  });
  it('fusti e IBC: contenitori autonomi senza sconto e senza posti pallet', () => {
    expect([isContainerFormat(reg, 'PK04'), isContainerFormat(reg, 'PK08'), isContainerFormat(reg, 'PK06')]).toEqual([true, true, false]);
    const q = pkgOrderQuote(reg, 'PK08', 100000, 'regionale'); if ('blocked' in q) throw new Error(q.blocked);
    expect(q.discount).toBe(0);
    expect(pkgPlaces(reg, 'PK08', 50)).toBe(0);
  });
  it('quantità non intere o SKU inesistenti rifiutati', () => {
    expect(pkgOrderQuote(reg, 'PK06', 1.5, 'regionale')).toHaveProperty('blocked');
    expect(pkgOrderQuote(reg, 'PK99', 1, 'regionale')).toHaveProperty('blocked');
    expect(pkgOrderQuote(reg, 'PK06', 1, 'nessuno')).toHaveProperty('blocked');
  });
});

describe('posti pallet (Master §7)', () => {
  it('ceil per SKU, residui su posto reale, delta di un ingresso dato stock e arrivi', () => {
    expect(pkgPlaces(reg, 'PK06', 900)).toBe(1);
    expect(pkgPlaces(reg, 'PK06', 901)).toBe(2);
    expect(pkgPlaces(reg, 'carton', 1000)).toBe(0);
    expect(pkgPlaces(reg, 'pallet', 16)).toBe(0); // scorte storiche, senza ingombro
    expect(pkgOrderQuote(reg, 'carton', 1, 'regionale')).toHaveProperty('blocked');
    expect(pkgOrderQuote(reg, 'pallet', 1, 'regionale')).toHaveProperty('blocked');
    expect(pkgPlacesDelta(reg, 'PK06', 600, 200, 100)).toBe(0); // 900 → 1 posto già occupato
    expect(pkgPlacesDelta(reg, 'PK06', 600, 200, 101)).toBe(1);
    expect(finishedPlaces(reg, 'PK01', 961)).toBe(2);
  });
});

describe('costo storico FIFO', () => {
  it('consuma prima i lotti più vecchi, proporzionale al costo di ciascun lotto, segnala le mancanze', () => {
    const f = fifoCost([{ id: 'a', quantity: 100, bookValue: 50 }, { id: 'b', quantity: 100, bookValue: 80 }], 150);
    expect(f.costEur.toFixed(2)).toBe('90.00');
    expect(f.picks.map((p) => [p.id, p.units.toNumber()])).toEqual([['a', 100], ['b', 50]]);
    expect(fifoCost([{ id: 'a', quantity: 10, bookValue: 5 }], 25).shortUnits.toNumber()).toBe(15);
  });
});

describe('scadenze mensa (OE-071)', () => {
  it('sconto per mese (anche iniziato) oltre la soglia del metodo; scadenza blocca', () => {
    const monthH = clock.monthRealH.toNumber(); const t0 = new Date('2026-12-01T00:00:00Z');
    const gr = reg.param<{ discount_from_month: number; expiry_month: number }>('mensa.methods.GR');
    const exp = new Date(t0.getTime() + gr.expiry_month * monthH * 3_600_000);
    const at = (m: number) => new Date(t0.getTime() + m * monthH * 3_600_000);
    expect(tableExpiry(reg, clock, 'GR', t0, exp, at(gr.discount_from_month)).state).toBe('ok');
    expect(tableExpiry(reg, clock, 'GR', t0, exp, at(gr.discount_from_month + 0.2))).toMatchObject({ state: 'discount', discount: 0.1 });
    expect(tableExpiry(reg, clock, 'GR', t0, exp, at(gr.discount_from_month + 1.5)).discount).toBeCloseTo(0.2, 9);
    expect(tableExpiry(reg, clock, 'GR', t0, exp, at(gr.expiry_month))).toMatchObject({ state: 'expired', discount: 1 });
  });
});

describe('P0-18 — tare definitive e peso lordo', () => {
  it('peso lordo = contenuto (olio × densità) + tare di unità, cartoni e pallet; netti olio come nel riferimento storico', () => {
    expect(grossWeight(reg, 'PK06', { units: 600, cartons: 100, pallets: 1 }).contentKg.toNumber()).toBeCloseTo(549.6, 9); // 549,6 kg per pallet bottiglie (v3.5.21)
    expect(grossWeight(reg, 'PK07', { units: 160 }).contentKg.toNumber()).toBeCloseTo(732.8, 9); // 732,8 kg per pallet latte
    expect(grossWeight(reg, 'PK08', { units: 1 }).grossKg.toNumber()).toBeCloseTo(916 + 60, 9);
    expect(grossWeight(reg, 'PK04', { units: 1 }).grossKg.toNumber()).toBe(158);
    expect(grossWeight(reg, 'PK09', { units: 2880, cartons: 240, pallets: 1 }).grossKg.toNumber()).toBeCloseTo(2880 * 0.33 + 240 * 0.3 + 25, 9);
  });
  it('verifica: tutti i controlli superati; ciò che il registro non definisce è dichiarato', () => {
    const v = verifyTares(reg);
    expect(v.ok).toBe(true);
    expect(v.checks.filter((c) => !c.ok)).toEqual([]);
    expect(v.rows).toHaveLength(10);
    expect(v.equivalents).toMatchObject({ drumEquivGrossKg: 632, ibcEquivGrossKg: 976 });
    expect(v.notDefined.join(' ')).toMatch(/Salamoia.*Capacità volumetrica.*Limiti di carico/s);
  });
});

describe('P0-18 — referenze, conservazione e scadenze del confezionato', () => {
  it('compatibilità formato/referenza dal catalogo; CA solo PK01/PK02 su ST; contenitori autonomi esclusi', () => {
    expect(packReference(reg, { formatId: 'PK06', oil: true, cultivar: 'Nocellara' })).toEqual({ line: 'IM', key: 'Nocellara|IM|olio GDO|IM|PK06' });
    expect('blocked' in packReference(reg, { formatId: 'PK01', oil: true, cultivar: 'Nocellara' })).toBe(true);
    expect('blocked' in packReference(reg, { formatId: 'PK08', oil: true, cultivar: 'Nocellara' })).toBe(true);
    expect(packReference(reg, { formatId: 'PK01', oil: false, cultivar: 'Cerignola', method: 'CA', product: 'intere' })).toMatchObject({ line: 'ST' });
    expect('blocked' in packReference(reg, { formatId: 'PK03', oil: false, cultivar: 'Cerignola', method: 'CA', product: 'intere' })).toBe(true);
    expect([packagedOilMode('PK05'), packagedOilMode('PK07'), packagedOilMode('PK08')]).toEqual(['dark_bottle', 'tin', 'drum_ibc']);
  });
  it('scadenza: limite più breve tra metodo e formato, mai rinnovata', () => {
    const monthMs = clock.monthRealH.toNumber() * 3_600_000; const t0 = new Date('2026-12-01T00:00:00Z');
    const exp = (m: string) => new Date(t0.getTime() + reg.param<number>(`mensa.methods.${m}.expiry_month`) * monthMs);
    const bucket = packagedTableExpiry(reg, clock, { method: 'DO', product: 'intere', formatId: 'PK03', lotExpiresAt: exp('DO') });
    expect([bucket.formatKey, bucket.expiresAt!.getTime()]).toEqual(['DO_bucket', t0.getTime() + 6 * monthMs]);
    const jarSv = packagedTableExpiry(reg, clock, { method: 'SV', product: 'intere', formatId: 'PK01', lotExpiresAt: exp('SV') });
    expect(jarSv.expiresAt!.getTime()).toBe(exp('SV').getTime()); // formato 24 mesi > metodo: vale il metodo
    const gr = packagedTableExpiry(reg, clock, { method: 'GR', product: 'intere', formatId: 'PK02', lotExpiresAt: exp('GR') });
    expect([gr.formatKey, gr.expiresAt!.getTime()]).toEqual([null, exp('GR').getTime()]);
  });
  it('PK03 can pack aged but valid bulk and never exceed original expiry',()=>{
    const t0=new Date('2026-12-01T00:00:00Z');const monthMs=clock.monthRealH.toNumber()*3600000;
    const exp=new Date(t0.getTime()+reg.param<number>('mensa.methods.DO.expiry_month')*monthMs);
    const packedAt=new Date(t0.getTime()+7*monthMs);
    const e=packagedTableExpiry(reg,clock,{method:'DO',product:'intere',formatId:'PK03',lotExpiresAt:exp,packagedAt:packedAt});
    expect(e.expiresAt!.getTime()).toBe(Math.min(exp.getTime(),packedAt.getTime()+6*monthMs));
    expect(e.expiresAt!.getTime()).toBeGreaterThan(packedAt.getTime());
    const expired=packagedTableExpiry(reg,clock,{method:'DO',product:'intere',formatId:'PK03',lotExpiresAt:exp,packagedAt:new Date(exp.getTime()+1)});
    expect(expired.expiresAt!.getTime()).toBe(exp.getTime());
  });
  it('Californiana: CF e ST in parallelo per tranche, output dopo l’ultimo batch', () => {
    // 3 batch da 100 kg, 2 h ciascuno; CF 50 kg/h su 250 kg → pronti a 2, 4, 5 h; ST finisce a 4, 6, 8 h
    expect(caPipelineRealH(50, 250, { batches: 3, batchKg: 100, realH: 6 }).toNumber()).toBe(8);
    // CF lenta: ST attende la tranche
    expect(caPipelineRealH(10, 200, { batches: 2, batchKg: 100, realH: 2 }).toNumber()).toBe(21);
  });
});

describe('P0-19 — pulizia e quota d’uso dei contenitori; P0-20 — slot del reso', () => {
  it('pulizia per ciclo; quota d’uso = acquisto / usi di riferimento + pulizia del ciclo, mai oltre il residuo', () => {
    expect([containerCleaningEur(reg, 'PK04').toNumber(), containerCleaningEur(reg, 'PK08').toNumber()]).toEqual([5, 15]);
    expect(containerUseCharge(reg, { purchaseEur: 150, bookValueEur: 150, pendingCleaningEur: 0 }).toNumber()).toBe(15);
    expect(containerUseCharge(reg, { purchaseEur: 150, bookValueEur: 150, pendingCleaningEur: 15 }).toNumber()).toBe(30);
    expect(containerUseCharge(reg, { purchaseEur: 150, bookValueEur: D(4), pendingCleaningEur: 0 }).toNumber()).toBe(4);
  });
  it('giovedì 20:00 UTC, fisso in UTC anche al cambio dell’ora legale', () => {
    expect(nextEmptyReturnAt(reg, new Date('2026-11-30T00:00:00Z')).toISOString()).toBe('2026-12-03T20:00:00.000Z');
    expect(nextEmptyReturnAt(reg, new Date('2026-12-03T21:00:00Z')).toISOString()).toBe('2026-12-10T20:00:00.000Z');
    expect(nextEmptyReturnAt(reg, new Date('2027-03-25T20:00:00Z')).toISOString()).toBe('2027-03-25T20:00:00.000Z');
    expect(nextEmptyReturnAt(reg, new Date('2027-10-28T19:59:59Z')).toISOString()).toBe('2027-10-28T20:00:00.000Z');
  });
});
