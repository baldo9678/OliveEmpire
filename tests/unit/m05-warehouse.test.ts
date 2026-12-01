import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { clockModel, fifoCost, finishedPlaces, isContainerFormat, pkgOrderQuote, pkgPlaces, pkgPlacesDelta, tableExpiry } from '@olive/simulation/v3522';

/** M05-S01/S02 — funzioni pure del magazzino (Balance 3.5.22.4). */
const reg = loadBalance();
const clock = clockModel(reg);

describe('acquisto packaging (OE-068)', () => {
  it('sconto per SKU interpolato sulla quantità dell’ordine, fascia fornitore, nessuno sconto sotto il primo nodo', () => {
    const q = pkgOrderQuote(reg, 'PK06', 1200, 'regionale'); if ('blocked' in q) throw new Error(q.blocked);
    expect(q.discount).toBeCloseTo(0.0025, 9);
    expect(q.totalEur.toFixed(2)).toBe((0.55 * 1200 * (1 - 0.0025)).toFixed(2));
    const small = pkgOrderQuote(reg, 'carton', 500, 'locale'); if ('blocked' in small) throw new Error(small.blocked);
    expect([small.discount, small.totalEur.toFixed(2)]).toEqual([0, (0.2 * 500 * 1.15).toFixed(2)]);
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
    expect(pkgPlaces(reg, 'carton', 1000)).toBe(1);
    expect(pkgPlaces(reg, 'pallet', 16)).toBe(2);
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
