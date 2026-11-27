import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { V353_CONFIG_VERSION, activeCultivars, bank, cultivarHomeRegions, cultivarRules, cultivars, regions } from '@olive/balance';
import {
  achievementPayouts, activeCombinations, aggregateHeadroom, cultivarMarketShares, regionDistanceKm, startRegionFor, blend, bulkOilValuePerLitre, committedCredit, counterOfferOutcome, decayFresh, decayFreshSegments, drawFairContacts,
  feasibility, fidoGrantable, fidoProductLimit, landAvailable, maintain, newCreditAllowed, nominalLifeTons, npcSegmentStep, offersFromResidualDemand, segmentPriceFactor, structuralRequirement,
  parallelThroughput, partialRepayment, paymentDueAt, personalNetworks, plantingAllowed, potentialKgHa, scheduleMilling, scoreTender, securedAssetSale,
  simpleInterest, structuralDisbursement, structuralEffect, tableAgeDiscount, tableDestinationAllowed, traditionalOrchardPricePerHa,
  transferUsed, usedValue, workingCapitalExpiry,
} from '@olive/simulation';

/**
 * Test di accettazione v3.5.3 consolidato §20 (A01–A70) sul motore puro e sulla configurazione versionata.
 * I test che richiedono il database (persistenza, eventi, ledger) sono in tests/integration/v353-*.test.ts.
 */
describe(`v3.5.3 accettazione — motore (${V353_CONFIG_VERSION})`, () => {
  it('A01 reti personali: due player con gli stessi tipi di agricoltore non si bloccano, nessuna massa duplicata', () => {
    const r = personalNetworks([{ id: 'a', npcIds: ['a1', 'a2'] }, { id: 'b', npcIds: ['b1', 'b2'] }], { a1: 30000, a2: 20000, b1: 30000, b2: 20000 });
    expect(r.perCompany).toEqual({ a: 50000, b: 50000 });
    expect(r.macro).toBe(100000);
    expect(() => personalNetworks([{ id: 'a', npcIds: ['x'] }, { id: 'b', npcIds: ['x'] }], { x: 1 })).toThrow(/due reti/);
  });
  it('A02 popolazione 1.000 → 10.000: nessun cap, mercato strutturale invariato, NPC adeguati senza duplicazione', () => {
    const need = structuralRequirement().find((r) => r.cultivar === 'nocellara')!.oilFreshT + structuralRequirement().find((r) => r.cultivar === 'nocellara')!.tableHarvestT;
    expect(JSON.stringify(structuralRequirement())).toBe(JSON.stringify(structuralRequirement())); // nessun input di popolazione
    // 1.000 player × 10 ha di Nocellara = 70.000 t; 10.000 player = 700.000 t (oltre il fabbisogno del segmento).
    let npc: number | undefined; const hist: number[] = [];
    for (const [players, seasons] of [[1000, 12], [10000, 12]] as const) {
      for (let y = 0; y < seasons; y++) {
        hist.push(players * 10 * 7);
        const st = npcSegmentStep({ need, playerSupplyHistory: hist, prevNpc: npc });
        expect(st.npc).toBeGreaterThanOrEqual(0);
        if (npc !== undefined) expect(Math.abs(st.npc - npc)).toBeLessThanOrEqual(0.25 * need + 1e-6);
        expect(st.capacity).toBeCloseTo(st.npc * 1.15, 6);
        npc = st.npc;
      }
      if (players === 1000) expect(npc! + 70_000).toBeCloseTo(need, 3); // NPC coprono solo il deficit
    }
    expect(npc).toBe(0); // offerta player oltre il fabbisogno: NPC a zero, senza distruggere asset (solo meno immesso)
  });
  it('A03 fiere ripetute: contatti deduplicati, saturazione del bacino, nessun reroll', () => {
    const pool = Array.from({ length: 30 }, (_, i) => `c${i}`); const seen = new Set<string>();
    const a = drawFairContacts({ companyId: 'x', eventCode: 'regional_oil', season: 3, pool, alreadyContacted: seen, n: 20 });
    expect(a.contacts).toEqual(drawFairContacts({ companyId: 'x', eventCode: 'regional_oil', season: 3, pool, alreadyContacted: new Set(), n: 20 }).contacts);
    a.contacts.forEach((c) => seen.add(c));
    const b = drawFairContacts({ companyId: 'x', eventCode: 'regional_oil', season: 4, pool, alreadyContacted: seen, n: 20 });
    expect(b.contacts).toHaveLength(10);
    expect(b.contacts.some((c) => seen.has(c))).toBe(false);
    expect(b.remainingPool).toBe(0);
  });
  it('A04 gara internazionale: requisiti rigidi prima del punteggio, spareggio del server e non del primo clic', () => {
    const bids = [
      { company: 'p', price: 8, quality: 90, reliability: 80, capacity: 100, solidity: 50, meetsHard: true, submittedAt: 1 },
      { company: 'q', price: 8, quality: 90, reliability: 80, capacity: 100, solidity: 50, meetsHard: true, submittedAt: 2 },
      { company: 'r', price: 5, quality: 99, reliability: 99, capacity: 999, solidity: 99, meetsHard: false, submittedAt: 0 },
    ];
    const s1 = scoreTender({ tenderId: 't1', bids }); const s2 = scoreTender({ tenderId: 't1', bids: [...bids].reverse() });
    expect(s1.map((x) => x.company)).not.toContain('r');
    expect(s1.map((x) => x.company)).toEqual(s2.map((x) => x.company));
  });
  it('A05 Q96 manuale 24 h: ordinario 75,52, cella 93,72', () => {
    expect(decayFresh(96, 24, 'ordinary')).toBeCloseTo(75.52, 2);
    expect(decayFresh(96, 24, 'refrigerated')).toBeCloseTo(93.72, 2);
  });
  it('A06 lotto in cella dopo 6 h: decadimento segmentato, nessun recupero', () => {
    const q6 = decayFresh(96, 6, 'ordinary');
    const seg = decayFreshSegments(96, [{ hours: 6, env: 'ordinary' }, { hours: 18, env: 'refrigerated' }]);
    expect(seg).toBeCloseTo(q6 * Math.exp(-0.001 * 18), 10);
    expect(seg).toBeLessThan(q6);
    expect(decayFresh(70, 6, 'ordinary', 'mechanical')).toBeCloseTo(70 * Math.exp(-0.01 * 1.75 * 6), 10);
  });
  it('A07 due linee, tre lotti: due in parallelo, il terzo in coda, stock unico', () => {
    const r = scheduleMilling([{ id: 'L1', kgH: 5000 }, { id: 'L2', kgH: 5000 }], [{ id: 'a', kg: 10000, q: 90, authorizedAt: 0 }, { id: 'b', kg: 10000, q: 85, authorizedAt: 0 }, { id: 'c', kg: 5000, q: 80, authorizedAt: 0 }], 0);
    expect(r.running.map((x) => x.lot).sort()).toEqual(['a', 'b']);
    expect(r.waiting).toEqual(['c']);
  });
  it('A08 blend 40% Q96 + 60% Q80: Q 86,4, nessun bonus, prezzo dalla composizione', () => {
    const b = blend([
      { lotId: 'n', litres: 400, q: 96, cost: 4000, composition: { nocellara: 1 }, vintages: { '7': 1 } },
      { lotId: 'a', litres: 600, q: 80, cost: 3600, composition: { arbequina: 1 }, vintages: { '7': 1 } },
    ]);
    expect(b.q).toBeCloseTo(86.4, 10);
    expect(b.q).toBeLessThanOrEqual(96);
    expect(b.composition).toEqual({ nocellara: 0.4, arbequina: 0.6 });
    const base = 0.4 * 10.5 + 0.6 * 6.8; const f = 0.95 + (86.4 - 85) / 5 * 0.05;
    expect(bulkOilValuePerLitre(b.composition, b.q)).toBeCloseTo(base * f, 10);
    expect(bulkOilValuePerLitre({ nocellara: 1 }, 45)).toBeNull();
  });
  it('A09 blend di annate diverse e blend di blend: lineage e date delle componenti conservati', () => {
    const b1 = blend([
      { lotId: 'x', litres: 100, q: 90, cost: 900, composition: { coratina: 1 }, vintages: { '6': 1 } },
      { lotId: 'y', litres: 100, q: 92, cost: 1000, composition: { coratina: 1 }, vintages: { '7': 1 } },
    ]);
    const b2 = blend([{ lotId: 'b1', litres: b1.litres, q: b1.q, cost: b1.cost, composition: b1.composition, vintages: b1.vintages, components: b1.components },
      { lotId: 'z', litres: 200, q: 88, cost: 1700, composition: { leccino: 1 }, vintages: { '7': 1 } }]);
    expect(b2.vintages).toEqual({ '6': 0.25, '7': 0.75 });
    expect(b2.components).toEqual(['b1', 'x', 'y', 'z']);
    expect(b2.cost).toBe(3600);
  });
  it('A10 DO mese 13, SV mese 15: sconto 10%, senza reset al confezionamento', () => {
    expect(tableAgeDiscount('do', 12 * 14)).toBeCloseTo(0.10, 10);
    expect(tableAgeDiscount('sv', 14 * 14)).toBeCloseTo(0.10, 10);
    expect(tableAgeDiscount('do', 16 * 14)).toBeCloseTo(0.50, 10);
    expect(tableAgeDiscount('sv', 19 * 14)).toBeCloseTo(0.60, 10);
    // il clock è dall'inizio del trattamento: un confezionamento al mese 10 non lo sposta
    expect(tableAgeDiscount('do', 12 * 14 + 1)).toBe(tableAgeDiscount('do', 12 * 14));
  });
  it('A11 DO mese 18, SV mese 21: non vendibili', () => {
    expect(tableAgeDiscount('do', 17 * 14)).toBeNull();
    expect(tableAgeDiscount('sv', 20 * 14)).toBeNull();
    expect(tableAgeDiscount('do', 5 * 14, 6)).toBeNull(); // il formato più breve prevale
  });
  it('A12 BBB, E 250k, mutuo 120k: headroom aggregato 5k, non 125k aggiuntivi', () => {
    expect(aggregateHeadroom('BBB', 250000, { structuralResidual: 0, fidoGranted: 0, restructured: 0, reservedDisbursements: 0 })).toBe(125000);
    expect(aggregateHeadroom('BBB', 250000, { structuralResidual: 120000, fidoGranted: 0, restructured: 0, reservedDisbursements: 0 })).toBe(5000);
    const formula = fidoProductLimit({ machinesNet: 50000, buildingsNet: 50000, avgRevenue4: 0, equity: 250000, rating: 'BBB' });
    expect(formula).toBe(40000);
    expect(fidoGrantable(formula, 5000)).toBe(5000);
    expect(bank.aggregateCap.AAA).toBe(0.70);
  });
  it('A13 fido accordato 50k, utilizzato 10k: 50k impegnati, interessi solo su 10k', () => {
    expect(committedCredit({ structuralResidual: 0, fidoGranted: 50000, restructured: 0, reservedDisbursements: 0 })).toBe(50000);
    expect(simpleInterest(10000, 0.07, 604800)).toBeCloseTo(700, 10);
    expect(simpleInterest(185000, 0.07, 72 * 3600)).toBeCloseTo(185000 * 0.07 * 72 / 168, 6);
  });
  it('A14 mutuo per terreno: accredito al venditore, nessuna cassa libera', () => {
    const d = structuralDisbursement({ assetKind: 'land_orchard', price: 100000, prudentValue: 100000, requested: 90000, ownCash: 50000 });
    expect(d).toMatchObject({ ok: true, loan: 80000, downPayment: 20000, toSeller: 100000, playerCashDelta: -20000, freeCashFromLoan: 0 });
    expect(structuralDisbursement({ assetKind: 'land_orchard', price: 100000, prudentValue: 100000, requested: 80000, ownCash: 10000 })).toMatchObject({ ok: false });
  });
  it('A15 vendita bene 180k con debito 120k e penale 5%: netto 54k prima di altri costi', () => {
    const r = securedAssetSale({ salePrice: 180000, debt: 120000, elapsedShare: 0.1, durationSeasons: 15 });
    expect(r.penalty).toBe(6000);
    expect(r.toSeller).toBe(54000);
  });
  it('A16 rimborso parziale: penale solo sul capitale anticipato, durata originaria invariata', () => {
    const r = partialRepayment({ residual: 100000, prepaid: 20000, originalSeasons: 10, elapsedSeasons: 3, rate: 0.04, mode: 'installment' });
    expect(r.penalty).toBe(20000 * 0.02);
    expect(r.originalSeasons).toBe(10);
    expect(r.remainingSeasons).toBe(7);
    const d = partialRepayment({ residual: 100000, prepaid: 20000, originalSeasons: 10, elapsedSeasons: 3, rate: 0.04, mode: 'duration' });
    expect(d.remainingSeasons).toBeLessThan(7);
    expect(d.originalSeasons).toBe(10);
  });
  it('A17 il patrimonio cala e il debito supera il tetto: stop al nuovo credito, i mutui restano a scadenza', () => {
    const book = { structuralResidual: 150000, fidoGranted: 0, restructured: 0, reservedDisbursements: 0 };
    expect(newCreditAllowed('BBB', 400000, book)).toBe(true);
    expect(newCreditAllowed('BBB', 250000, book)).toBe(false);
    expect(book.structuralResidual).toBe(150000);
  });
  it('A18 fido scaduto e riavvio: un solo evento, nessun rinnovo né interessi sugli interessi', () => {
    const s1 = workingCapitalExpiry({ principal: 30000, accrued: 2100, expiredEventApplied: false });
    expect(s1).toMatchObject({ due: 32100, applied: true });
    const s2 = workingCapitalExpiry({ principal: s1.principal, accrued: s1.accrued, expiredEventApplied: true });
    expect(s2).toMatchObject({ due: 0, applied: false });
    expect(simpleInterest(30000, 0.07, 604800)).toBe(30000 * 0.07); // interessi solo sul capitale
  });
  it('A19 GDO partito venerdì: incasso lunedì (+72 h)', () => {
    const fri = Date.UTC(2026, 10, 27, 9); // venerdì
    const due = new Date(paymentDueAt(fri, 'gdo'));
    expect(due.getUTCDay()).toBe(1);
    expect(due.getTime() - fri).toBe(72 * 3600_000);
  });
  it('A20 cliente normale: incasso alla partenza', () => {
    const t = Date.UTC(2026, 10, 27, 9);
    for (const ch of ['horeca', 'negozio', 'grossisti', 'importatori', 'gourmet']) expect(paymentDueAt(t, ch)).toBe(t);
  });
  it('A21 riduzione del prezzo dei finiti: più probabilità entro la domanda finita, nessuna duplicazione', () => {
    const cands = Array.from({ length: 40 }, () => 100);
    const full = offersFromResidualDemand({ residualKg: 1000, priceIndex: 1, baseProbability: 0.2, candidateOrders: cands });
    const cut = offersFromResidualDemand({ residualKg: 1000, priceIndex: 0.85, baseProbability: 0.2, candidateOrders: cands });
    expect(cut.probability).toBeGreaterThan(full.probability);
    expect(cut.orders.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1000);
    const again = offersFromResidualDemand({ residualKg: cut.residualKg, priceIndex: 0.7, baseProbability: 0.2, candidateOrders: cands });
    expect(cut.orders.reduce((a, b) => a + b, 0) + again.orders.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1000);
  });
  it('A22 controproposta ripetuta o reload: esito persistente, al massimo una', () => {
    const store = new Map<string, { accepted: boolean }>();
    const a = counterOfferOutcome(store, 'off-1', 70, 1.05);
    const b = counterOfferOutcome(store, 'off-1', 100, 0.5);
    expect(b.accepted).toBe(a.accepted);
    expect(b.repeated).toBe(true);
  });
  it('A23 ordini oltre capacità: avviso e riserve, nessuna doppia disponibilità', () => {
    const f1 = feasibility({ freeStock: 1000, reserved: 0, orderQty: 800, futureCapacity: 0 });
    const f2 = feasibility({ freeStock: 1000, reserved: f1.reserveFromStock, orderQty: 800, futureCapacity: 300 });
    expect(f1).toMatchObject({ reserveFromStock: 800, warning: null });
    expect(f2).toMatchObject({ reserveFromStock: 200, needsProduction: 600, warning: 'OLTRE_CAPACITA' });
  });
  it('A24 Nocellara I o S rifiutate, Koroneiki S ammessa solo olio', () => {
    expect(plantingAllowed('nocellara', 'intensive').ok).toBe(false);
    expect(plantingAllowed('nocellara', 'superintensive').ok).toBe(false);
    expect(plantingAllowed('koroneiki', 'superintensive').ok).toBe(true);
    expect(plantingAllowed('lecciana', 'superintensive')).toEqual({ ok: false, reason: 'CULTIVAR_LEGACY' });
    expect(tableDestinationAllowed('superintensive')).toBe(false);
    expect(tableDestinationAllowed('traditional')).toBe(true);
  });
  it('A25 catalogo terreni: adulto tradizionale standard 30k, nessun I/S acquistabile', () => {
    expect(traditionalOrchardPricePerHa(30)).toBe(30000);
    expect(traditionalOrchardPricePerHa(4)).toBeCloseTo(18500, 6);
    expect(cultivarRules.npcOrchardSystems).toEqual(['traditional']);
  });
  it('A26 vivaio Koroneiki S all\'anno 5: piena resa potenziale 13 t/ha, non garantita', () => {
    expect(potentialKgHa(6500, 'koroneiki', 'superintensive', 5)).toBe(13000);
    expect(potentialKgHa(6500, 'koroneiki', 'superintensive', 3)).toBeCloseTo(6500 * 2 * 0.55, 6);
    expect(potentialKgHa(6500, 'koroneiki', 'superintensive', 2)).toBeCloseTo(2600, 6);
    expect(potentialKgHa(6500, 'koroneiki', 'superintensive', 4)).toBeCloseTo(6500 * 2 * 0.775, 6);
  });
  it('A27 Chemlali, Biancolilla e Lecciana legacy: nessuna nuova generazione, nessun cambio di nome', () => {
    for (const cv of ['chemlali', 'biancolilla', 'lecciana']) {
      for (const sys of ['traditional', 'intensive', 'superintensive']) expect(plantingAllowed(cv, sys)).toEqual({ ok: false, reason: 'CULTIVAR_LEGACY' });
      expect(cultivars.find((c) => c.code === cv)).toMatchObject({ legacy: true, allowedSystems: [] });
      expect(startRegionFor(cv, { open: regions.map((r) => r.code) })).toEqual({ ok: false, reason: 'CULTIVAR_LEGACY' });
    }
    expect(cultivarRules.prices.chemlali).toBeUndefined();
    expect(Object.keys(cultivarMarketShares('oil'))).not.toContain('lecciana');
  });
  it('A28 frantoio M: 32k t → 80% malus 0; 40k t → 100% malus 7', () => {
    const life = nominalLifeTons(5000, 8000);
    expect(life).toBe(40000);
    expect(structuralEffect(32000 / life)).toMatchObject({ qMalus: 0, capacity: 1 });
    expect(structuralEffect(40000 / life)).toMatchObject({ qMalus: 7, capacity: 0.9 });
    expect(structuralEffect(1.2).stopped).toBe(true);
  });
  it('A29 manutenzione con W 95%: C ripristinata, W e malus strutturale invariati', () => {
    const m = maintain({ condition: 72, wTons: 38000, newPrice: 40000, category: 'mill' });
    expect(m.condition).toBe(100);
    expect(m.wTons).toBe(38000);
    expect(m.cost).toBeCloseTo(40000 * 0.015 * 28 / 4, 6);
    expect(structuralEffect(m.wTons / 40000).qMalus).toBeCloseTo(4, 6);
  });
  it('A30 due linee M + lavatrice condivisa 7,5 t/h: throughput ≤ 7,5 t/h', () => {
    expect(parallelThroughput([5000, 5000], [7500])).toBe(7500);
  });
  it('A31 usato trasferito: seriale, C, W ed età invariati; nessun profitto circolare', () => {
    const m = { serial: 'MILL-0001', condition: 80, wTons: 8000, ageSeasons: 4, owner: 'a' };
    const t = transferUsed(m, 'b');
    expect({ ...t, owner: 'a' }).toEqual(m);
    const v = usedValue(40000, 0.2, 80, 4);
    expect(v).toBeCloseTo(40000 * 0.75 * 0.8 * 0.99 ** 4, 6);
    expect(v).toBeLessThan(40000);
  });
  it('A32 premio raggiunto e job ripetuto: un solo pagamento', () => {
    const paid = new Set<string>();
    expect(achievementPayouts('revenue', 600000, paid)).toEqual([{ key: 'revenue:100000', prize: 2500 }, { key: 'revenue:500000', prize: 7500 }]);
    expect(achievementPayouts('revenue', 600000, paid)).toEqual([]);
  });
  it('A33 Base offline con coda autorizzata: il lotto successivo parte senza login, nessun ordine implicito', () => {
    const queue = [{ id: 'a', kg: 5000, q: 90, authorizedAt: 0 }, { id: 'b', kg: 5000, q: 85, authorizedAt: 0 }];
    const r = scheduleMilling([{ id: 'L1', kgH: 5000 }], queue, 0);
    expect(r.running).toHaveLength(1);
    expect(r.waiting).toEqual(['b']);
    const later = scheduleMilling([{ id: 'L1', kgH: 5000 }], queue.slice(1), 1);
    expect(later.running.map((x) => x.lot)).toEqual(['b']);
    expect(later.running.length + later.waiting.length).toBe(1);
  });
  it('A34 TIR 20 combinazioni: report riproducibile con flussi e ipotesi, identico alla fixture Python', async () => {
    const { tirTable, tirReport } = await import('../../scripts/sim/v353-tir');
    const rows = tirTable();
    expect(rows).toHaveLength(1782);
    expect(JSON.stringify(rows)).toBe(JSON.stringify(tirTable()));
    expect(tirReport().best).toHaveLength(20);
    const csv = readFileSync(join(__dirname, '../../docs/simulations/v3.5.3-consolidato/Olive_Empire_12cultivar_TIR.csv'), 'utf8').trim().split('\n');
    const head = csv[0]!.split(',');
    expect(csv.length - 1).toBe(rows.length);
    const name = (c: string) => cultivars.find((x) => x.code === c)!.name.replace('Bella di ', '').replace(' del Belice', '');
    const sys = { traditional: 'T', intensive: 'I', superintensive: 'S', adult: 'adult' } as const;
    csv.slice(1).forEach((line, i) => {
      const f = Object.fromEntries(line.split(',').map((v, k) => [head[k]!, v]));
      const r = rows[i]!;
      expect([name(r.cultivar), sys[r.system], r.age, r.horizon, r.scenario]).toEqual([f.cultivar, f.system, Number(f.age), Number(f.horizon), f.scenario]);
      expect(r.cap).toBeCloseTo(Number(f.cap), 6);
      expect(r.van).toBeCloseTo(Number(f.van), 4);
      expect(r.working).toBeCloseTo(Number(f.working), 4);
      expect(r.residual).toBeCloseTo(Number(f.residual), 4);
      if (f.tir === '' || f.tir === 'nan') expect(r.tir).toBeNull(); else expect(r.tir!).toBeCloseTo(Number(f.tir), 6);
      expect(r.payback).toBe(f.payback === '' ? null : Number(f.payback));
      expect(r.flows).toHaveLength(r.horizon + 1);
    });
  });
  it('A37 quote logaritmiche: somma 1 per settore, Italia × 1,30, dodici cultivar e venti combinazioni', () => {
    const csv = readFileSync(join(__dirname, '../../docs/simulations/v3.5.3-consolidato/Olive_Empire_12cultivar_catalogo.csv'), 'utf8').trim().split('\n');
    const head = csv[0]!.split(',');
    for (const sector of ['table', 'oil'] as const) {
      const sh = cultivarMarketShares(sector);
      expect(Object.keys(sh)).toHaveLength(12);
      expect(Object.values(sh).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    }
    expect(cultivarMarketShares('oil').nocellara! / cultivarMarketShares('oil').manzanilla!).toBeCloseTo(1.3 * Math.log1p(0.5) / Math.log1p(1), 12);
    const code = (n: string) => cultivars.find((c) => !c.legacy && c.name.replace('Bella di ', '').replace(' del Belice', '') === n)!.code;
    for (const line of csv.slice(1)) {
      const cells = line.match(/("[^"]*"|[^,]+|(?<=,)(?=,))/g)!;
      const f = Object.fromEntries(cells.map((v, k) => [head[k]!, v]));
      expect(cultivarMarketShares('table')[code(f.cultivar!)]).toBeCloseTo(Number(f.share_m), 12);
      expect(cultivarMarketShares('oil')[code(f.cultivar!)]).toBeCloseTo(Number(f.share_o), 12);
      expect(cultivars.find((c) => c.code === code(f.cultivar!))!.yieldKgHa).toBe(Number(f.yield_T));
    }
    expect(activeCombinations()).toHaveLength(20);
    expect(activeCultivars().map((c) => c.country).sort()).toEqual(['ES', 'ES', 'ES', 'ES', 'GR', 'GR', 'GR', 'GR', 'IT', 'IT', 'IT', 'IT']);
  });
  it('A35 tutti i player coltivano Nocellara: gli NPC coprono le altre cultivar, nessun trasferimento di domanda né impennata', () => {
    const req = structuralRequirement();
    const before = Object.fromEntries(req.map((r) => [r.cultivar, r.oilL + r.tableFinishedT]));
    const playerTons: Record<string, number> = { nocellara: 3 * (req.find((r) => r.cultivar === 'nocellara')!.oilFreshT + req.find((r) => r.cultivar === 'nocellara')!.tableHarvestT) };
    for (const r of req) {
      const need = r.oilFreshT + r.tableHarvestT;
      const st = npcSegmentStep({ need, playerSupplyHistory: [playerTons[r.cultivar] ?? 0] });
      const offer = st.npc + (playerTons[r.cultivar] ?? 0);
      if (r.cultivar === 'nocellara') { expect(st.npc).toBe(0); expect(segmentPriceFactor(need, offer)).toBeLessThan(1); }
      else { expect(st.npc).toBeCloseTo(need, 6); expect(segmentPriceFactor(need, offer)).toBeCloseTo(1, 12); }
    }
    // La domanda specifica (es. Manzanilla) non dipende dalle scelte dei player.
    expect(Object.fromEntries(structuralRequirement().map((r) => [r.cultivar, r.oilL + r.tableFinishedT]))).toEqual(before);
    expect(segmentPriceFactor(100, 0)).toBe(2.5);
    expect(segmentPriceFactor(100, 1e9)).toBe(0.45);
  });
  it('A36 player oltre la domanda accessibile: NPC calano con gradualità, invenduto e prezzi in calo possibili', () => {
    const need = 100_000; let npc: number | undefined = need; const hist: number[] = [];
    const path: number[] = [];
    for (let y = 0; y < 8; y++) { hist.push(150_000); const st = npcSegmentStep({ need, playerSupplyHistory: hist, prevNpc: npc }); path.push(st.npc); npc = st.npc; }
    expect(path[0]).toBe(75_000); // −25% del fabbisogno per annata
    expect(path.at(-1)).toBe(0);
    for (let k = 1; k < path.length; k++) expect(path[k]!).toBeLessThanOrEqual(path[k - 1]!);
    const offer = 150_000 + path.at(-1)!;
    expect(offer).toBeGreaterThan(need); // invenduto possibile, nessun acquisto NPC illimitato
    expect(segmentPriceFactor(need, offer)).toBeCloseTo((100 / 150) ** 0.65, 12);
  });
  it('A38 raccolto mensa con olive da olio: massa e domanda finale non duplicate, scarti conformi usati una volta', () => {
    const csv = readFileSync(join(__dirname, '../../docs/simulations/v3.5.3-consolidato/Olive_Empire_12cultivar_catalogo.csv'), 'utf8').trim().split('\n');
    const head = csv[0]!.split(',');
    const req = structuralRequirement();
    const code = (n: string) => cultivars.find((c) => !c.legacy && c.name.replace('Bella di ', '').replace(' del Belice', '') === n)!.code;
    for (const line of csv.slice(1)) {
      const cells = line.match(/("[^"]*"|[^,]+|(?<=,)(?=,))/g)!;
      const f = Object.fromEntries(cells.map((v, k) => [head[k]!, v]));
      const r = req.find((x) => x.cultivar === code(f.cultivar!))!;
      expect(r.tableHarvestT).toBeCloseTo(Number(f.table_harvest_t), 4);
      expect(r.cullT).toBeCloseTo(Number(f.cull_t), 4);
      expect(r.cullL).toBeCloseTo(Number(f.cull_L), 2);
      expect(r.dedicatedOilL).toBeCloseTo(Number(f.dedicated_oil_L), 1);
      expect(r.oilFreshT).toBeCloseTo(Number(f.oil_fresh_t), 4);
      expect(r.equivHa).toBeCloseTo(Number(f.equiv_ha), 4);
    }
    // Bilancio dell'olio: dedicato + scarti = domanda totale (2,25 mld L), nessun litro contato due volte.
    const oil = req.reduce((a, r) => a + r.dedicatedOilL + r.cullL, 0);
    expect(oil).toBeCloseTo(2_250_000_000, 0);
    const ha = req.reduce((a, r) => a + r.equivHa, 0);
    expect(ha).toBeCloseTo(1_661_989, -2); // §8: ≈ 1,662 mln ha tradizionali equivalenti
    expect(landAvailable({ totalHa: 100, playerHa: 60, networkHa: 30 })).toBe(10);
  });
  it('Partenza: sede in una regione dove la cultivar è predominante (hub per le distanze)', () => {
    const open = regions.filter((r) => !r.retired).map((r) => r.code);
    for (const c of activeCultivars()) {
      const r = startRegionFor(c.code, { open });
      expect(r.ok).toBe(true);
      if (r.ok) expect(cultivarHomeRegions[c.code]).toContain(r.region);
    }
    expect(startRegionFor('arbequina', { open, requested: 'alentejo' })).toEqual({ ok: true, region: 'alentejo' });
    expect(startRegionFor('nocellara', { open, requested: 'andalusia' })).toEqual({ ok: false, reason: 'REGIONE_NON_VOCATA' });
    expect(regionDistanceKm('sicilia', 'sicilia')).toBe(0);
    expect(regionDistanceKm('sicilia', 'puglia')).toBe(regionDistanceKm('puglia', 'sicilia'));
    const d = regionDistanceKm('sicilia', 'macedonia');
    expect(d).toBeGreaterThan(1000); expect(d).toBeLessThan(1600);
  });
});
