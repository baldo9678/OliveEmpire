/**
 * M12-B02 — prezzi del mercato NPC sperimentale conformi al Master §9.
 * DEC-242: sfuso = ancora `oil.profile.<c>.seed_bulk_Q90_eur_L` + pass-through (k_in, k_proc) rispetto ai seed, poi
 *          qualità una sola volta (`oil.quality.price_nodes`, 1 a Q90). Formula B01 ritirata.
 * DEC-243: solo segmenti del registro. DEC-247: nessun fattore di classe (vergine = stesso prezzo per Q, tetto 79).
 * DEC-244: semilavorati da mensa a P_ref = P_seed + k_in·Δinput (Δ nullo ai seed); nessun correttivo di qualità (aperto).
 */
import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { ALPHA_SEGMENT, BULK_SEGMENT, alphaPbase, bulkOilPrice, freshQualityMultiplier, oilQualityMultiplier, retiredB01BulkPbase, tableSemiPrice } from '@olive/simulation/v3522';

const reg = loadBalance();
const cultivars = Object.keys(reg.param<Record<string, unknown>>('oil.profile'));

describe('M12-B02 — DEC-242 sfuso conforme al Master', () => {
  it('le 12 cultivar hanno un’ancora seed_bulk_Q90 e a Q90 senza scostamenti il prezzo è l’ancora', () => {
    expect(cultivars).toHaveLength(12);
    for (const c of cultivars) {
      const a = reg.param<number>(`oil.profile.${c}.seed_bulk_Q90_eur_L`);
      const p = bulkOilPrice(reg, c, 90)!;
      expect(p.anchorEurL).toBe(a); expect(p.deltaInputEurL).toBe(0); expect(p.deltaProcessEurL).toBe(0); expect(p.qualityFactor).toBe(1);
      expect(p.pBaseEurL.toNumber()).toBeCloseTo(a, 12);
      expect(alphaPbase(reg, 'bulk_oil', c)!.toNumber()).toBeCloseTo(a, 12);
      expect(retiredB01BulkPbase(reg, c)!.toNumber()).toBeLessThan(a); // la formula ritirata sottostimava tutte le cultivar
    }
  });
  it('pass-through: +0,10 €/kg sul fresco → +0,10 × densità/resa massica €/L (k_in = 1); molitura idem (k_proc = 1)', () => {
    const rp = reg.param<{ baseline_cultivar: Record<string, { fresh_oil_eur_kg: number; oil_mass_fraction: number }>; baseline_oil_density: number; baseline_FR_eur_kg: number }>('market.reference_pass_through');
    const b = rp.baseline_cultivar.Coratina!; const kgPerL = rp.baseline_oil_density / b.oil_mass_fraction;
    const p = bulkOilPrice(reg, 'Coratina', 90, { freshNowEurKg: b.fresh_oil_eur_kg + 0.1, frNowEurKg: rp.baseline_FR_eur_kg + 0.01 })!;
    expect(p.deltaInputEurL).toBeCloseTo(0.1 * kgPerL, 10); expect(p.deltaProcessEurL).toBeCloseTo(0.01 * kgPerL, 10);
    expect(p.pBaseEurL.toNumber()).toBeCloseTo(5.2077 + 0.11 * kgPerL, 9);
  });
  it('qualità una sola volta: nodi dell’olio normalizzati a Q90; il premio del fresco non entra nel pass-through', () => {
    expect(oilQualityMultiplier(reg, 90)).toBe(1);
    expect(oilQualityMultiplier(reg, 95)).toBeCloseTo(1.1, 12);
    expect(oilQualityMultiplier(reg, 75)).toBeCloseTo(0.75, 12);
    expect(bulkOilPrice(reg, 'Coratina', 95)!.pBaseEurL.toNumber()).toBeCloseTo(5.2077 * 1.1, 9);
    // il fresco di qualità Q95 vale 1,10 × Pbase fresco, ma il pass-through dello sfuso usa la quotazione senza qualità
    expect(freshQualityMultiplier(reg, 95)).toBeGreaterThan(1);
    expect(bulkOilPrice(reg, 'Coratina', 95)!.deltaInputEurL).toBe(0);
  });
  it('DEC-247: nessun fattore di classe; il vergine si prezza per Q (tetto 79) senza salto alla soglia EVO', () => {
    expect(reg.param<{ q_cap: number }>('oil.classes.vergine').q_cap).toBe(79);
    const v79 = bulkOilPrice(reg, 'Coratina', 79)!.pBaseEurL.toNumber(); const e80 = bulkOilPrice(reg, 'Coratina', 80)!.pBaseEurL.toNumber();
    expect(e80 - v79).toBeCloseTo(5.2077 * 0.02, 9); // nodi 0,83 → 0,85: continuità
    expect(BULK_SEGMENT).toEqual({ EVO: 'mono', vergine: 'vergine' });
  });
});

describe('M12-B02 — DEC-243 segmenti del registro', () => {
  it('solo segmenti esistenti in market.elasticity', () => {
    const el = reg.param<Record<string, number>>('market.elasticity');
    for (const s of [...Object.values(ALPHA_SEGMENT), ...Object.values(BULK_SEGMENT)]) expect(el[s]).toBeGreaterThan(0);
  });
});

describe('M12-B02 — DEC-244 semilavorati da mensa', () => {
  it('P_ref = seed_output ai seed; «intere» = «intere sfuse»; nessun prezzo per righe assenti', () => {
    const t = tableSemiPrice(reg, 'Nocellara', 'DO', 'intere')!;
    expect(t.row.product).toBe('intere sfuse'); expect(t.pRefEurKg.toNumber()).toBe(3.4639);
    expect(tableSemiPrice(reg, 'Coratina', 'DO', 'intere')).toBeNull();
    const up = tableSemiPrice(reg, 'Nocellara', 'DO', 'intere', { freshTableNowEurKg: 1.846 + 0.09 })!;
    expect(up.pRefEurKg.toNumber()).toBeCloseTo(3.4639 + 0.09 / 0.9, 9);
    expect(alphaPbase(reg, 'table_semi', 'Nocellara')).toBeNull();
  });
});
