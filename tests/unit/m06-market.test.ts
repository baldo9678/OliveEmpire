import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { clockModel, containerUseCharge, localFreshFreight, npcEquilibriumPrice, p2pGoodsQuote, p2pSellableUnit, packagedTableExpiry, palletEquivalents, palletFreight } from '@olive/simulation/v3522';

/** M06 prima tranche — funzioni pure del mercato (Balance 3.5.22.5) e verifiche delle decisioni M05 DEC-070/DEC-071. */
const reg = loadBalance();
const clock = clockModel(reg);

describe('P2P: unità vendibile e preventivo merce (Master §11)', () => {
  it('kg per il fresco dal campo, contenitore intero per lo sfuso, pallet intero per il confezionato, unità per il packaging', () => {
    expect(p2pSellableUnit(reg, { product: 'FRESH_OLIVES', locationType: 'field_buffer', quantity: '1234.7', unit: 'kg', attributes: {} })).toMatchObject({ kind: 'fresh', maxQty: D(1234) });
    expect('blocked' in p2pSellableUnit(reg, { product: 'FRESH_OLIVES', locationType: 'intake_queue', quantity: 10, unit: 'kg', attributes: {} })).toBe(true);
    expect('blocked' in p2pSellableUnit(reg, { product: 'OIL', locationType: 'inox_tank', quantity: 5000, unit: 'l', attributes: {} })).toBe(true);
    const ibc = p2pSellableUnit(reg, { product: 'OIL', locationType: 'container', quantity: 1000, unit: 'l', attributes: {} });
    expect(ibc).toMatchObject({ kind: 'bulk_container', step: D(1000) });
    const pk = p2pSellableUnit(reg, { product: 'OIL', locationType: 'site_warehouse', quantity: 1000, unit: 'l', attributes: { formatId: 'PK07' } });
    expect(pk).toMatchObject({ kind: 'packaged', step: D(800), maxQty: D(800) }); // 160 latte da 5 L; 40 sciolte non vendibili come pallet
    expect('blocked' in p2pSellableUnit(reg, { product: 'OIL', locationType: 'site_warehouse', quantity: 500, unit: 'l', attributes: { formatId: 'PK07' } })).toBe(true);
    expect(p2pSellableUnit(reg, { product: 'PACKAGING', locationType: 'site_warehouse', quantity: 600, unit: 'unit', attributes: {} })).toMatchObject({ kind: 'packaging', step: D(1) });
  });
  it('quantità multipla dell’unità; commissione merci dal registro una volta', () => {
    expect('blocked' in p2pGoodsQuote(reg, { unitPriceEur: '4', quantity: 500, step: 1000 })).toBe(true);
    const q = p2pGoodsQuote(reg, { unitPriceEur: '4.2', quantity: 4000, step: 1000 }); if ('blocked' in q) throw new Error(q.blocked);
    expect([q.goodsEur.toFixed(2), q.feeRate, q.feeEur.toFixed(2), q.units]).toEqual(['16800.00', reg.param<number>('market.p2p_fee_goods'), '0.00', 4]);
  });
});

describe('trasporto (Master §9): fresco locale dal registro; tariffe a pallet pronte per la matrice (P0-09)', () => {
  it('fresco nello stesso distretto: €/kg e minuti approvati', () => {
    expect(localFreshFreight(reg, 1500)).toEqual({ eur: D('7.50'), minutes: 5 });
  });
  it('pallet equivalenti: fusti 4 e IBC 1 per equivalente, arrotondati all’intero', () => {
    expect([palletEquivalents(reg, { drums: 5 }), palletEquivalents(reg, { ibcs: 2 }), palletEquivalents(reg, { pallets: 3, drums: 1 })]).toEqual([2, 2, 4]);
  });
  it('tariffa per pallet interpolata ai nodi, tempo della fascia, sconto per pallet della spedizione (la distanza è un input, mai stimata)', () => {
    expect(palletFreight(reg, 30, 1)).toMatchObject({ perPalletEur: 15, minutes: 2, discount: 0 });
    expect(palletFreight(reg, 100, 1)).toMatchObject({ perPalletEur: 20, minutes: 5 });
    expect(palletFreight(reg, 3000, 10)).toMatchObject({ perPalletEur: 200, minutes: 360, discount: 0.2 });
    expect(palletFreight(reg, 100, 10).eur.toFixed(2)).toBe((20 * 10 * 0.8).toFixed(2));
  });
});

describe('prezzo NPC di equilibrio (Master §9), non attivato finché manca il seed P0-12', () => {
  it('formula, guardia, smoothing geometrico, offerta nulla', () => {
    const r = npcEquilibriumPrice(reg, { segment: 'mono', pBase: 5, demand: 100, offer: 100 });
    expect(r.price.toNumber()).toBeCloseTo(5, 9);
    const scarce = npcEquilibriumPrice(reg, { segment: 'mono', pBase: 5, demand: 120, offer: 100 });
    expect(scarce.ratio).toBeCloseTo(Math.pow(1.2, 1 / 0.45), 9);
    expect(npcEquilibriumPrice(reg, { segment: 'mono', pBase: 5, demand: 1000, offer: 1 }).ratio).toBe(2.5);
    expect(npcEquilibriumPrice(reg, { segment: 'mono', pBase: 5, demand: 100, offer: 0 })).toMatchObject({ ratio: 2.5, noOffer: true });
    const sm = npcEquilibriumPrice(reg, { segment: 'mono', pBase: 5, demand: 120, offer: 100, previous: 5 });
    expect(sm.price.toNumber()).toBeCloseTo(Math.exp(0.35 * Math.log(5) + 0.65 * Math.log(scarce.target.toNumber())), 9);
  });
});

describe('M05 DEC-070 — scadenza del confezionato: decorrenza dal trattamento, limite più breve, mai rinnovata', () => {
  it('la vita residua non si azzera arbitrariamente: il limite del formato decorre dall’inizio del trattamento', () => {
    const monthMs = clock.monthRealH.toNumber() * 3_600_000; const t0 = new Date('2026-12-01T00:00:00Z');
    const exp = new Date(t0.getTime() + reg.param<number>('mensa.methods.DO.expiry_month') * monthMs);
    const e = packagedTableExpiry(reg, clock, { method: 'DO', product: 'intere', formatId: 'PK03', lotExpiresAt: exp });
    expect(e.expiresAt!.getTime()).toBe(t0.getTime() + 6 * monthMs); // secchiello DO: 6 mesi dall'inizio del trattamento, non dal confezionamento
    // un lotto di 7 mesi confezionato in PK03 risulterebbe già scaduto: il servizio blocca il formato (FORMAT_EXPIRY)
    expect(e.expiresAt!.getTime()).toBeLessThan(t0.getTime() + 7 * monthMs);
    const jar = packagedTableExpiry(reg, clock, { method: 'DO', product: 'intere', formatId: 'PK01', lotExpiresAt: exp });
    expect(jar.expiresAt!.getTime()).toBe(t0.getTime() + 12 * monthMs);
    expect(jar.expiresAt!.getTime()).toBeLessThanOrEqual(exp.getTime());
  });
});

describe('M05 DEC-071 — costo del contenitore ripartito sui 10 usi di riferimento, pulizia solo quando eseguita', () => {
  it('12 riempimenti: quota d’uso cumulata = costo d’acquisto, mai oltre; ogni pulizia addebitata una volta al riempimento successivo', () => {
    const mn = (a: ReturnType<typeof D>, b: ReturnType<typeof D>) => (a.lt(b) ? a : b);
    let book = D(150); let pending = D(0); let amortized = D(0); let cleaningCharged = D(0); let cleaningPaid = D(0);
    for (let use = 1; use <= 12; use++) {
      const charge = containerUseCharge(reg, { purchaseEur: 150, bookValueEur: book, pendingCleaningEur: pending });
      cleaningCharged = cleaningCharged.plus(mn(charge, pending)); amortized = amortized.plus(charge.minus(mn(charge, pending)));
      book = book.minus(charge); pending = D(0);
      if (use < 12) { pending = D(15); book = book.plus(15); cleaningPaid = cleaningPaid.plus(15); } // svuotato, pulito (pagato), capitalizzato
    }
    expect(amortized.toNumber()).toBe(150);
    expect(cleaningCharged.toNumber()).toBe(cleaningPaid.toNumber());
    expect(book.toNumber()).toBe(0);
  });
});
