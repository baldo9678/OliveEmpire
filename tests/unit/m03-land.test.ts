import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import {
  ageHealthBand, biologicalAge, cultivarTechCombinations, districtById, districts, landCatalog, matureKg, plantsPerHa, potentialKg, quoteLand, skuById,
} from '@olive/simulation/v3522';

const reg = loadBalance();
const sku = (id: string) => skuById(reg, id)!;

describe('M03-S01 — integrità dei cataloghi fondiari (Master §3, Balance land.*)', () => {
  it('100 SKU univoci, 48 distretti, 12 cultivar, 16 combinazioni cultivar/tecnologia', () => {
    const cat = landCatalog(reg);
    expect(cat).toHaveLength(100);
    expect(new Set(cat.map((s) => s.sku)).size).toBe(100);
    expect(districts(reg)).toHaveLength(48);
    expect(new Set(districts(reg).map((d) => d.districtId)).size).toBe(48);
    expect(Object.keys(reg.document.cultivars)).toHaveLength(12);
    expect(cultivarTechCombinations(reg)).toHaveLength(16);
  });

  it('ogni SKU ha cultivar, tecnologia e superficie coerenti; il nome dello SKU riflette i campi', () => {
    for (const s of landCatalog(reg)) {
      expect(reg.optional(`cultivars.${s.cultivar}`), s.sku).not.toBeNull();
      expect(['T', 'I', 'S']).toContain(s.tech);
      expect(s.sku).toBe(`${s.cultivar.toUpperCase()}-${s.tech}-${s.purchaseAge}-${s.ha}`);
      expect(s.basePricePerHa).toBeGreaterThan(0);
    }
  });

  it('ogni distretto ha una cultivar valida e almeno uno SKU acquistabile; ogni cultivar ha almeno un distretto', () => {
    const cat = landCatalog(reg);
    for (const d of districts(reg)) {
      expect(d.nominalHa, d.districtId).toBeGreaterThan(0);
      expect(cat.some((s) => s.cultivar === d.cultivar && s.purchasable), d.districtId).toBe(true);
      expect(['IT', 'ES', 'GR']).toContain(d.country);
    }
    for (const c of Object.keys(reg.document.cultivars)) expect(districts(reg).some((d) => d.cultivar === c), c).toBe(true);
  });

  it('Arbequina I e Koroneiki T (solo legacy) non hanno SKU acquistabili né compaiono nel catalogo nuovo', () => {
    const cat = landCatalog(reg);
    expect(cat.some((s) => s.cultivar === 'Arbequina' && s.tech === 'I')).toBe(false);
    expect(cat.some((s) => s.cultivar === 'Koroneiki' && s.tech === 'T')).toBe(false);
    expect(cat.every((s) => s.purchasable)).toBe(true);
  });

  it('nessuna categoria fondiaria legacy è usata come fonte', () => {
    expect(JSON.stringify(landCatalog(reg))).not.toMatch(/categoryId|small|medium|large/i);
  });
});

describe('M03-S01 — prezzo marginale, saturazione e limiti', () => {
  const base = { controlledHaBefore: 0, companyHaBefore: 0, nominalHa: 117150 };
  const noc = () => sku('NOCELLARA-T-5-10');

  it('primo acquisto lontano dalla soglia: prezzo = base lotto, fee una sola volta', () => {
    const q = quoteLand(reg, { sku: noc(), countBefore: 0, ...base });
    expect(q.baseLot.toFixed(2)).toBe('145000.00');
    expect(q.countFactor.toFixed(6)).toBe('1.000000');
    expect(q.districtFactor.toFixed(6)).toBe('1.000000');
    expect(q.price.toFixed(2)).toBe('145000.00');
    expect(q.fee.toFixed(2)).toBe('2900.00');
    expect(q.total.toFixed(2)).toBe('147900.00');
  });

  it('prezzo crescente con il contatore personale, secondo exp(c·count^e)', () => {
    let prev = 0;
    for (const count of [0, 1, 2, 3, 5, 8]) {
      const q = quoteLand(reg, { sku: noc(), countBefore: count, ...base });
      const expected = 145000 * Math.exp(0.06 * Math.pow(count, 2.5));
      expect(Number(q.price.toFixed(2))).toBeCloseTo(expected, 0);
      expect(Number(q.price)).toBeGreaterThanOrEqual(prev);
      prev = Number(q.price);
    }
    expect(quoteLand(reg, { sku: noc(), countBefore: 4, ...base }).countFactor.toFixed(6)).toBe(Math.exp(0.06 * 32).toFixed(6));
  });

  it('saturazione: nessun effetto sotto soglia, effetto quadratico sopra, S può superare 1', () => {
    const nominal = 1000;
    const below = quoteLand(reg, { sku: noc(), countBefore: 0, controlledHaBefore: 480, companyHaBefore: 0, nominalHa: nominal });
    expect(below.saturationAfter.toFixed(2)).toBe('0.49');
    expect(below.districtFactor.toFixed(6)).toBe('1.000000');
    const above = quoteLand(reg, { sku: noc(), countBefore: 0, controlledHaBefore: 590, companyHaBefore: 0, nominalHa: nominal });
    expect(above.saturationAfter.toFixed(2)).toBe('0.60');
    expect(Number(above.districtFactor.toFixed(6))).toBeCloseTo(Math.exp(8 * 0.1 ** 2), 5);
    const over = quoteLand(reg, { sku: noc(), countBefore: 0, controlledHaBefore: 1500, companyHaBefore: 0, nominalHa: nominal });
    expect(over.saturationAfter.gt(1)).toBe(true);
    expect(over.price.gt(above.price)).toBe(true);
  });

  it('limite antitrust aziendale: quota dell’area nominale ≤ company_area_cap', () => {
    const cap = reg.param<number>('land.company_area_cap');
    const nominal = 1000;
    const ok = quoteLand(reg, { sku: sku('NOCELLARA-T-5-10'), countBefore: 0, controlledHaBefore: 0, companyHaBefore: nominal * cap - 10, nominalHa: nominal });
    expect(ok.withinCompanyAreaCap).toBe(true);
    const ko = quoteLand(reg, { sku: sku('NOCELLARA-T-5-10'), countBefore: 0, controlledHaBefore: 0, companyHaBefore: nominal * cap - 9, nominalHa: nominal });
    expect(ko.withinCompanyAreaCap).toBe(false);
    expect(ko.companyAreaCap.toFixed(2)).toBe(String(cap.toFixed(2)));
  });
});

describe('M03-S01 — età, piante e potenziale', () => {
  it('piante = ettari × densità; età biologica distinta dal contatore e dall’età di acquisto', () => {
    expect(plantsPerHa(reg, 'T')).toBe(150);
    expect(plantsPerHa(reg, 'S')).toBe(1600);
    expect(biologicalAge(5, 3, 3)).toBe(5);
    expect(biologicalAge(5, 3, 7)).toBe(9);
    expect(biologicalAge(5, 3, 1)).toBe(5);
  });

  it('potenziale = ha × yield_T × yield_factor × curva (valori calcolati dal Balance)', () => {
    expect(potentialKg(reg, { cultivar: 'Cerignola', tech: 'T', ha: 10, age: 15 }).toFixed(0)).toBe('60000');
    expect(potentialKg(reg, { cultivar: 'Cerignola', tech: 'T', ha: 10, age: 5 }).toFixed(0)).toBe('15000');
    expect(potentialKg(reg, { cultivar: 'Coratina', tech: 'I', ha: 10, age: 5 }).toFixed(1)).toBe('61262.5');
    expect(matureKg(reg, { cultivar: 'Cerignola', tech: 'T', ha: 10 }).toFixed(0)).toBe('60000');
    expect(potentialKg(reg, { cultivar: 'Nocellara', tech: 'T', ha: 10, age: 1 }).toFixed(0)).toBe('0');
  });

  it('la curva interpola e mantiene l’estremo finale oltre la coda', () => {
    const at = (age: number) => potentialKg(reg, { cultivar: 'Nocellara', tech: 'T', ha: 1, age });
    expect(at(12.5).gt(at(10))).toBe(true);
    expect(at(80).toFixed(2)).toBe(at(79).toFixed(2));
    expect(at(150).toFixed(2)).toBe(at(100).toFixed(2));
  });

  it('fascia sanitaria per età: ultima soglia ≤ età', () => {
    expect(ageHealthBand(reg, 1)).toEqual({ fromAge: 1, multiplier: 1 });
    expect(ageHealthBand(reg, 6).multiplier).toBe(0.85);
    expect(ageHealthBand(reg, 30).multiplier).toBe(1);
    expect(ageHealthBand(reg, 120).multiplier).toBe(3);
    expect(districtById(reg, 'IT-NOCELLARA-01')?.locality).toBe('Castelvetrano');
  });
});
