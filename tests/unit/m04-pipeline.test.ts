import { readFileSync } from "node:fs";
import { describe, expect, it } from 'vitest';
import { loadBalance, createRegistry } from '@olive/balance/v3522';
import {
  PROVISIONAL, campaignBlock, campaignQuote, clockModel, complexValue, conditionLoss, constructionQuote, crCost, frCost, harvestMaturity, harvestMaturityThresholds, cultivarHarvestWindows, compatibleTableMethods, machineMaintenanceCost,
  normalWorkHPerSeason, oilYield, recipePath, secondaryChain, stQuote, tableQualityNow, workHForRealH,
} from '@olive/simulation/v3522';

/** M04-S04/S05/S06 — pipeline pure: valori calcolati a mano da Master §6–§8 e Balance 3.5.22.3. */
const reg = loadBalance(); const clock = clockModel(reg);
const n = (d: { toNumber(): number }) => d.toNumber();
const C = clock.compression.toNumber();

describe('M04-S04 costruzione (3.5.22.4, senza SAL)', () => {
  it('valore del complesso ai livelli scelti, durata = massimo dei cantieri, nessuna tranche', () => {
    const l = { production: 5, warehouse: 5, office: 5 };
    const q = constructionQuote(reg, l);
    expect(n(q.totalEur)).toBe(n(complexValue(reg, l).totalEur));
    expect(q.durationH).toBe(Math.max(120, 96, 120));
    expect(q).not.toHaveProperty('tranches');
    expect(() => reg.param('property.construction_SAL')).toThrow(/inesistente/);
  });
});

describe('M04-S05 crivellatura, maturazione, campagne, secondarie', () => {
  it('maturazione alla raccolta da agriculture.phenology.mature_h [108,144]', () => {
    expect(harvestMaturity(reg, 100)).toEqual({ table: 'green', oil: 'early' });
    expect(harvestMaturity(reg, 110)).toEqual({ table: 'turning', oil: 'optimal' });
    expect(harvestMaturity(reg, 150)).toEqual({ table: 'black', oil: 'late' });
  });
  it('crivellatura: solo costo della calibratrice, senza lavaggio', () => {
    const c = crCost(reg, 1, 10000);
    expect([n(c.crEur), n(c.washEur), n(c.totalEur)]).toEqual([250, 0, 250]);
  });
  it('il costo del trattamento resta quello del Balance senza addebiti aggiuntivi per lavaggio', () => {
    for (const [method, expected] of [['DO', 240], ['SV', 300], ['GR', 230], ['CA', 340], ['SS', 270]] as const) {
      expect(n(campaignQuote(reg, method, 1000).costEur)).toBe(expected);
    }
  });
  it('compatibilità cultivar/metodo/maturazione dal registro', () => {
    expect(campaignBlock(reg, { method: 'GR', cultivar: 'Nocellara', maturity: 'turning' })).toBeNull();
    expect(campaignBlock(reg, { method: 'CA', cultivar: 'Nocellara', maturity: 'green' })).toMatch(/non ammesso/);
    expect(campaignBlock(reg, { method: 'DO', cultivar: 'Nocellara', maturity: 'black' })).toMatch(/nere/);
    expect(campaignBlock(reg, { method: 'SV', cultivar: 'Hojiblanca', maturity: 'green', tech: 'S' })).toMatch(/tradizionale/);
    expect(campaignBlock(reg, { method: 'GR', cultivar: 'Coratina', maturity: 'green' })).toMatch(/non è una cultivar da mensa/);
  });
  it('campagna GR: resa 0,90 sull’input, costo una volta sul kg effettivo, 70 h reali non ricompresse; Q con ritenzione', () => {
    const q = campaignQuote(reg, 'GR', 5000);
    expect([n(q.outputKg), n(q.wasteKg), n(q.costEur), q.durationH]).toEqual([4500, 500, 1150, 70]);
    expect(tableQualityNow(reg, 'GR', 90, 168)).toBeCloseTo(90 * 0.94, 12);
  });
  it('catene secondarie: DN 0,82 (noccioli), RI +15% con ingrediente, CO olio per kg senza massa aggiunta, PT polpa + olio con densità', () => {
    expect('steps' in recipePath(reg, 'SV', 'ripiene', 'Nocellara') ? 'ok' : 'blocked').toBe('blocked');
    const dn = secondaryChain(reg, clock, [{ family: 'DN', level: 1 }], 1000);
    expect([n(dn.outKg), n(dn.wasteKg), n(dn.processEur)]).toEqual([820, 180, 150]);
    expect(n(dn.realH)).toBeCloseTo(1000 / 100 * 24 / (C * 8), 9);
    const ri = secondaryChain(reg, clock, [{ family: 'DN', level: 1 }, { family: 'RI', level: 1 }], 1000);
    expect(n(ri.outKg)).toBeCloseTo(820 * 1.15, 9);
    expect(n(ri.ingredientEur)).toBeCloseTo(820 * 0.15 * 3, 2);
    const co = secondaryChain(reg, clock, [{ family: 'CO', level: 1 }], 1000);
    expect([n(co.outKg), n(co.oilL)]).toEqual([1000, 20]);
    const pt = secondaryChain(reg, clock, [{ family: 'DN', level: 1 }, { family: 'PT', level: 1 }], 1000);
    expect(n(pt.oilL)).toBeCloseTo(82, 9);
    expect(n(pt.outKg)).toBeCloseTo(Math.floor(820 * 0.96 + 82 * 0.916), 9);
  });
});

describe('M04-S06 molitura, ST e usura provvisoria', () => {
  it('resa in olio = oil_mass_fraction × estrazione della maturazione (limiti), litri con densità; costo FR per livello e filtro', () => {
    const y = oilYield(reg, 'Coratina', 'optimal', 10000);
    const f = reg.param<number>('cultivars.Coratina.oil_mass_fraction');
    expect(y.massFraction).toBeCloseTo(f, 12);
    expect(n(y.liters)).toBeCloseTo(10000 * f / 0.916, 6);
    expect(oilYield(reg, 'Coratina', 'late', 1000).massFraction).toBeCloseTo(Math.min(0.28, f * 1.08), 12);
    const c = frCost(reg, 1, 10000, 2000, true);
    expect([n(c.frEur), n(c.filterEur)]).toEqual([1400, 80]);
  });
  it('ST: batch discreti completi (200 kg L1), 2 ore operative per batch, costo per kg', () => {
    const s = stQuote(reg, clock, 1, 450);
    expect([s.batches, n(s.workH), n(s.costEur)]).toEqual([3, 6, 108]);
  });
  it('DEC-037 provvisoria: utilizzo normale 50% delle ore teoriche; perdita di condizione proporzionale; manutenzione per punti', () => {
    expect(PROVISIONAL.normalUseFraction).toBe(0.5);
    const crNormal = n(normalWorkHPerSeason(reg, clock, 'CR', 1));
    expect(crNormal).toBeCloseTo(45 * C * 16 / 24 * 0.5, 6);
    expect(n(normalWorkHPerSeason(reg, clock, 'DN', 1))).toBeCloseTo(168 * C * 8 / 24 * 0.5, 6);
    expect(n(conditionLoss(reg, clock, 'CR', 1, crNormal))).toBeCloseTo(4, 9);
    expect(n(workHForRealH(reg, clock, 'FR', 1, 1))).toBeCloseTo(C * 16 / 24, 9);
    expect(n(machineMaintenanceCost(reg, 'CR', 15000, 4))).toBe(225);
  });
});


describe("Balance 3.5.22.17 - maturazione per cultivar", () => {
  const cultivars = Object.keys(reg.document.cultivars);
  it("verifica tutte le 12 cultivar", () => {
    expect(cultivars).toHaveLength(12);
  });
  for (const cultivar of cultivars) {
    it(`${cultivar}: maturazione olio 25/50/25`, () => {
      const [a,b] = cultivarHarvestWindows(reg,cultivar).oil;
      const t = harvestMaturityThresholds(reg,cultivar).oil;
      expect(t[0]).toBeCloseTo(a+(b-a)*0.25,9);
      expect(t[1]).toBeCloseTo(a+(b-a)*0.75,9);
      expect(harvestMaturity(reg,a,cultivar).oil).toBe("early");
      expect(harvestMaturity(reg,t[0]-0.000001,cultivar).oil).toBe("early");
      expect(harvestMaturity(reg,t[0],cultivar).oil).toBe("optimal");
      expect(harvestMaturity(reg,t[1]-0.000001,cultivar).oil).toBe("optimal");
      expect(harvestMaturity(reg,t[1],cultivar).oil).toBe("late");
      expect(harvestMaturity(reg,b,cultivar).oil).toBe("late");
    });
    it(`${cultivar}: maturazione e compatibilita mensa`, () => {
      const w = cultivarHarvestWindows(reg,cultivar).table;
      if (!w) {
        expect(compatibleTableMethods(reg,cultivar,"green")).toEqual([]);
        return;
      }
      const [a,b] = w;
      const t = harvestMaturityThresholds(reg,cultivar).table;
      expect(t[0]).toBeCloseTo(a+(b-a)*0.50,9);
      expect(t[1]).toBeCloseTo(a+(b-a)*0.80,9);
      expect(harvestMaturity(reg,a,cultivar).table).toBe("green");
      expect(harvestMaturity(reg,t[0]-0.000001,cultivar).table).toBe("green");
      expect(harvestMaturity(reg,t[0],cultivar).table).toBe("turning");
      expect(harvestMaturity(reg,t[1]-0.000001,cultivar).table).toBe("turning");
      expect(harvestMaturity(reg,t[1],cultivar).table).toBe("black");
      expect(harvestMaturity(reg,b,cultivar).table).toBe("black");
      for (const maturity of ["green","turning","black"] as const) {
        const expected = ["DO","SV","GR","CA","SS"].filter(method => campaignBlock(reg,{method,cultivar,maturity}) === null);
        expect(compatibleTableMethods(reg,cultivar,maturity)).toEqual(expected);
      }
    });
  }
});


describe("Retrocompatibilita Balance storico 3.5.22.14", () => {
  const historical = createRegistry(JSON.parse(readFileSync("docs/balance-history/Olive_Empire_Balance_v3.5.22.14.sha256-f7db45ab.json", "utf8")), "historical-test", "", { allowHistorical: true });
  for (const cultivar of Object.keys(historical.document.cultivars)) {
    it(`${cultivar}: conserva le soglie storiche`, () => {
      expect(harvestMaturity(historical,107,cultivar)).toEqual({table:"green",oil:"early"});
      expect(harvestMaturity(historical,108,cultivar)).toEqual({table:"turning",oil:"optimal"});
      expect(harvestMaturity(historical,144,cultivar)).toEqual({table:"turning",oil:"optimal"});
      expect(harvestMaturity(historical,145,cultivar)).toEqual({table:"black",oil:"late"});
      expect(harvestMaturityThresholds(historical,cultivar)).toEqual({table:[108,144],oil:[108,144]});
    });
  }
});
