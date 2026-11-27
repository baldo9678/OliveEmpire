import { describe, expect, it } from 'vitest';
import { v355 } from '@olive/balance';
import {
  adminCost, adminVariable, effectiveCount, landQuote, lineEquivalentTonsPerHour, lineQuote, packagingNetRate, renewalQuote, sequentialLandQuote,
  sequentialLineQuote, yieldFraction,
} from '@olive/simulation';

/** v3.5.5 §16.1 — cataloghi versionati e motore puro (D1). I test sul database (A05–A10) arrivano col mercato fondiario (D2). */
describe('v3.5.5 — catalogo fondiario (A01)', () => {
  it('A01: 420 unique SKUs, 18 combinations, 84 age profiles; no Picual T / Arbequina T; nursery and bare land retired', () => {
    expect(v355.landCategories).toHaveLength(420);
    expect(new Set(v355.landCategories.map((c) => c.id)).size).toBe(420);
    expect(v355.combinations).toHaveLength(18);
    expect(new Set(v355.landCategories.map((c) => `${c.cultivar}:${c.tech}:${c.initialAge}`)).size).toBe(84);
    expect(v355.landCategories.filter((c) => c.tech === 'traditional')).toHaveLength(300);
    expect(v355.landCategories.filter((c) => c.tech === 'intensive')).toHaveLength(90);
    expect(v355.landCategories.filter((c) => c.tech === 'superintensive')).toHaveLength(30);
    for (const bad of ['picual', 'arbequina']) expect(v355.landCategories.some((c) => c.cultivar === bad && c.tech === 'traditional')).toBe(false);
    expect(v355.retired).toMatchObject({ nurseryPurchase: true, bareLandPurchase: true });
    expect(v355.landCategoryById.get('LAND:nocellara:T:15:M')).toMatchObject({ areaHa: 25, basePricePerHa: 29000, baseTotal: 725000 });
  });

  it('seed integrity: every lot total equals €/ha × hectares as printed in §4, and respects the planting minimums', () => {
    const sizes = Object.values(v355.landSizes);
    for (const p of v355.landPriceTable) {
      expect(p.totals).toEqual(sizes.map((ha) => p.perHa * ha));
      const min = p.tech === 'traditional' ? (p.age === 5 ? 12500 : p.age === 10 ? 17000 : 21000)
        : p.tech === 'intensive' ? ({ 1: 12000, 3: 15000, 5: 18000 } as Record<number, number>)[p.age]! : ({ 1: 15500, 3: 19500, 5: 23000 } as Record<number, number>)[p.age]!;
      expect(p.perHa).toBeGreaterThanOrEqual(min);
    }
    expect(v355.cultivarTable).toHaveLength(12);
    expect(v355.cultivarTable.find((c) => c.code === 'nocellara')).toMatchObject({ freshTablePerKg: 1.846, freshOilPerKg: 1.17, oilYield: 0.16, traditionalKgHa: 7000 });
  });
});

describe('v3.5.5 — prezzo marginale fondiario (§5, A02–A04 sul motore)', () => {
  const cat = 'LAND:picual:I:5:M';
  it('A02: first Picual I5 M at base 525k, fee 10.5k', () => {
    const q = landQuote(cat, 0);
    expect(q.npcPrice.toFixed(2)).toBe('525000.00');
    expect(q.fee.toFixed(2)).toBe('10500.00');
    expect(q.premium.toFixed(2)).toBe('0.00');
  });
  it('A03: second = 525k × exp(0.06), the third increment is larger in % than the second; table of §5', () => {
    const s = sequentialLandQuote(cat, 0, 8);
    const p = s.lines.map((l) => Number(l.npcPrice));
    expect(p[1]).toBeCloseTo(525000 * Math.exp(0.06), 1);
    expect(Number(s.lines[1]!.fee)).toBeCloseTo(p[1]! * 0.02, 1);
    expect(p[2]! / p[1]! - 1).toBeGreaterThan(p[1]! / p[0]! - 1);
    // §5 tabella d'esempio (arrotondata all'euro nel documento).
    [525000, 557464, 737163, 1337698, 3581003, 15025443, 104223833, 1254072881].forEach((doc, i) => expect(Math.abs(p[i]! - doc)).toBeLessThanOrEqual(1));
    expect(s.endCount).toBe(8);
    // nessun plafond né overflow anche molto oltre
    expect(landQuote(cat, 40).npcPrice.isFinite()).toBe(true);
  });
  it('A04: another age or size of the same cultivar/tech starts from its own counter', () => {
    expect(landQuote('LAND:picual:I:5:L', 0).npcPrice.toFixed(2)).toBe('735000.00');
    expect(landQuote('LAND:picual:I:3:M', 0).npcPrice.toFixed(2)).toBe('412500.00');
  });
  it('A08 (costo): renewal S on owned hectares — no land, no counter, cost × varietal factor, 2 h per 10 ha', () => {
    const r = renewalQuote('arbequina', 'superintensive', 25);
    expect(r.perHa.toNumber()).toBeCloseTo(10800, 6);
    expect(r.total.toFixed(2)).toBe('270000.00');
    expect(r.hours).toBe(6);
    expect(r.restartAge).toBe(1);
    expect(() => renewalQuote('picual', 'traditional', 10)).toThrow(/non ammessa/);
  });
  it('yield curves: T full at 15, I at 9, S at 5; S declines after 15', () => {
    expect(yieldFraction('traditional', 15)).toBe(1);
    expect(yieldFraction('traditional', 12.5)).toBeCloseTo(0.67 + (1 - 0.67) * 0.5, 9);
    expect(yieldFraction('intensive', 9)).toBe(1);
    expect(yieldFraction('superintensive', 20)).toBeCloseTo(0.80, 9);
    expect(yieldFraction('superintensive', 40)).toBeCloseTo(0.60, 9);
  });
});

describe('v3.5.5 — 60 linee (I01, I05, I13 sul motore)', () => {
  it('I01: 60 SKUs, 15 families, four sizes each, all parameters defined', () => {
    expect(v355.lineCatalog).toHaveLength(60);
    const fams = new Set(v355.lineCatalog.map((l) => l.family));
    expect(fams.size).toBe(15);
    for (const f of fams) expect(v355.lineCatalog.filter((l) => l.family === f).map((l) => l.size)).toEqual(['S', 'M', 'L', 'XL']);
    for (const l of v355.lineCatalog) {
      expect(l.price).toBeGreaterThan(0); expect(l.capacity).toBeGreaterThan(0); expect(l.m2).toBeGreaterThan(0);
      expect(l.installHours).toBe({ S: 2, M: 6, L: 12, XL: 24 }[l.size]);
      expect(l.setup).toBe({ S: 5, M: 15, L: 40, XL: 90 }[l.size]);
      expect(v355.lineFamilies[l.family]).toBeDefined();
      if (v355.lineFamilies[l.family].kind === 'batch') expect(l.cycleHours).toBeGreaterThan(0);
    }
    expect(v355.lineBySku.get('LINE:FR:M')).toMatchObject({ capacity: 6000, price: 185000, m2: 110 });
    expect(v355.lineBySku.get('LINE:GR:M')).toMatchObject({ capacity: 448000, cycleHours: 112 });
  });
  it('I05 / §6.3 hierarchy: primaries > secondaries, packaging above in the same size; SC-M 1.5 < DO-M 4 < CF-M 9 t/h', () => {
    expect(lineEquivalentTonsPerHour('LINE:SC:M')).toBeCloseTo(1.5, 9);
    expect(lineEquivalentTonsPerHour('LINE:DO:M')).toBeCloseTo(4, 9);
    expect(lineEquivalentTonsPerHour('LINE:CF:M')).toBeCloseTo(9, 9);
    for (const size of ['S', 'M', 'L', 'XL']) {
      const fastestSecondary = Math.max(...['SC', 'DN', 'AF', 'RI', 'CO', 'PT'].map((f) => lineEquivalentTonsPerHour(`LINE:${f}:${size}`)));
      for (const p of ['DO', 'SV', 'GR', 'CA', 'SS']) expect(lineEquivalentTonsPerHour(`LINE:${p}:${size}`)).toBeGreaterThan(fastestSecondary);
      expect(lineEquivalentTonsPerHour(`LINE:ST:${size}`)).toBeGreaterThan(fastestSecondary);
      expect(lineEquivalentTonsPerHour(`LINE:ST:${size}`)).toBeLessThan(lineEquivalentTonsPerHour(`LINE:CF:${size}`));
    }
    // I06: CF-M vasetto 0,5 kg → 4,5 t/h; secchiello 10 kg resta al limite 9 t/h
    expect(packagingNetRate(9000, 0.5)).toBe(4500);
    expect(packagingNetRate(9000, 10)).toBe(9000);
  });
  it('I13: industrial premium on family-equivalent capacity, no bypass by size', () => {
    expect(lineQuote('LINE:FR:M', 0).price.toFixed(2)).toBe('185000.00');
    const two = sequentialLineQuote('LINE:FR:M', 0, 2);
    expect(Number(two.lines[1]!.price)).toBeCloseTo(185000 * Math.exp(0.015), 1);
    expect(two.cumulativeAfter).toBe(12000);
    const xl = lineQuote('LINE:FR:XL', 12000);
    expect(xl.effectiveCount).toBeCloseTo(0.3, 9);
    expect(Number(xl.price)).toBeCloseTo(850000 * Math.exp(0.015 * 0.3 ** 1.6), 1);
    expect(effectiveCount(40000 + 12000, 2000)).toBe(26); // S dopo XL: contatore alto
    expect(lineQuote('LINE:FR:S', 52000).multiplier.toNumber()).toBeGreaterThan(xl.multiplier.toNumber());
  });
});

describe('v3.5.5 — mensa, domanda, distretti, amministrazione', () => {
  it('E02 seed: table demand sums to 900 kt with the §7.2 method split; whitelist and methods per §7', () => {
    const tot = v355.tableDemand.reduce((s, d) => s + d.tons, 0);
    expect(tot).toBeCloseTo(900000, 3);
    for (const [m, share] of Object.entries(v355.demand.methodShare)) {
      expect(v355.tableDemand.filter((d) => d.method === m).reduce((s, d) => s + d.tons, 0)).toBeCloseTo(900000 * share, 3);
    }
    expect(v355.tableMethods.map((m) => [m.code, m.hours, m.yield])).toEqual([['DO', 21, 0.9], ['SV', 49, 0.85], ['GR', 112, 0.9], ['CA', 28, 0.85], ['SS', 42, 0.65]]);
    expect(v355.methodWhitelist.nocellara).toEqual(['DO', 'SV', 'GR', 'SS']);
    expect(v355.methodWhitelist.kalamon).toEqual(['GR', 'SS']);
    expect(v355.tablePrices).toHaveLength(54);
  });
  it('48 districts, 4 per cultivar, productive + reserve = total, weights sum to 1', () => {
    expect(v355.districts).toHaveLength(48);
    for (const c of v355.cultivarTable) {
      const ds = v355.districts.filter((d) => d.cultivar === c.code);
      expect(ds).toHaveLength(4);
      expect(ds.reduce((s, d) => s + d.weight, 0)).toBeCloseTo(1, 9);
    }
    for (const d of v355.districts) expect(Math.abs(d.productiveHa + d.reserveHa - d.totalHa)).toBeLessThanOrEqual(0.0015);
    expect(v355.districts.reduce((s, d) => s + d.totalHa, 0)).toBeCloseTo(4_000_000, -1);
  });
  it('E07: admin at 100M = 2.745M variable; CFO Senior saves 30% of its 20% bucket, salary added', () => {
    expect(adminVariable(100_000_000)).toBeCloseTo(2_745_000, 4);
    expect(adminVariable(50_000_000)).toBeCloseTo(1_245_000, 4);
    expect(adminVariable(1_000_000_000)).toBeCloseTo(38_745_000, 4);
    const base = adminCost({ revenue: 100_000_000, sites: 1, extraCountries: 0 });
    const cfo = adminCost({ revenue: 100_000_000, sites: 1, extraCountries: 0, executives: { CFO: 'senior' } });
    expect(cfo.savings).toBeCloseTo(164_700, 4);
    expect(base.total - cfo.total).toBeCloseTo(64_700, 4);
    expect(base.fixed).toBe(2000);
  });
});

describe('v3.5.9 P0 — capacità annua unica e riconciliazione delle ricette', () => {
  it('§2: batch lines are limited by receiving 45 h, not by cycles × 168/ciclo; ST in kg/h equivalent', async () => {
    const { lineAnnualCapacity } = await import('@olive/simulation');
    for (const f of ['DO', 'SV', 'GR', 'CA', 'SS']) {
      const c = lineAnnualCapacity(`LINE:${f}:XL`);
      expect(c.operational).toBeCloseTo(1_170_000, 3); // tabella v3.5.9 §2
      expect(c.limitedBy).toBe('receiving');
    }
    expect(lineAnnualCapacity('LINE:ST:XL').operational).toBeCloseTo(3_510_000, 3);
    // cicli interi: SV-S 74 t × 3 cicli (49 h) = 222 t < ricevimento 2 t/h × 45 h = 90 t → ricevimento
    expect(lineAnnualCapacity('LINE:SV:S').physical).toBe(90_000);
    // utilizzo applicato una sola volta
    const fr = lineAnnualCapacity('LINE:FR:M');
    expect(fr.operational / fr.physical).toBeCloseTo(0.65, 12);
  });

  it('§2 paté and §7.2: every demand row is the exact backward recipe from the line yields (no free mass)', () => {
    const primary = Object.fromEntries(v355.tableMethods.map((m) => [m.code, m.yield]));
    const s = v355.lineCosts.secondary;
    const factor: Record<string, number> = {
      intere: 1, schiacciate: s.SC!.yield, denocciolate: s.DN!.yield, affettate: s.DN!.yield * s.AF!.yield,
      condite: s.DN!.yield * s.CO!.yield, marinate: s.CO!.yield, ripiene: s.DN!.yield * s.RI!.yield, pate: s.DN!.yield * s.PT!.yield,
    };
    expect(s.PT!.yield).toBeCloseTo(s.PT!.pulpKgPerKg! + s.PT!.evoLPerKg! * v355.oilDensity, 12); // 0,96 + 0,0916 = 1,0516
    for (const d of v355.tableDemand) {
      const net = primary[d.method]! * factor[d.product]!;
      expect(d.selectedPerFinal).toBeCloseTo(1 / net, 6);
      const oil = d.product === 'pate' ? s.PT!.evoLPerKg! / s.PT!.yield : ['condite', 'marinate'].includes(d.product) ? s.CO!.oilLPerKg! : 0;
      expect(d.oilLPerKg).toBeCloseTo(oil, 6);
      expect(d.fillingPerKg).toBeCloseTo(d.product === 'ripiene' ? s.RI!.fillingKgPerKg! / s.RI!.yield : 0, 6);
    }
  });
});

describe('v3.5.5 §2.3 — curve del motore agricolo', () => {
  it('the engine age factor equals the v3.5.5 nodes for T, I and S (S holds 60% after 25)', async () => {
    const { ageFactor } = await import('@olive/simulation');
    for (const tech of ['traditional', 'intensive', 'superintensive'] as const) {
      for (let age = 0; age <= 80; age += 0.5) expect(ageFactor(tech, age)).toBeCloseTo(yieldFraction(tech, age), 9);
    }
    expect(ageFactor('superintensive', 90)).toBeCloseTo(0.60, 9);
  });
});
