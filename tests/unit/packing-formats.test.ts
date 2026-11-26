import { describe, expect, it } from 'vitest';
import { bulkReferences, cartonSizes, npcDemand, packagingCatalog, packingFormats } from '@olive/balance';
import { draftCommission, fundamentalPrice } from '@olive/simulation';

const levels = [{ level: 1, quantity: [10, 500] }, { level: 2, quantity: [50, 2000] }, { level: 3, quantity: [200, 8000] }, { level: 4, quantity: [500, 20000] }];

describe('formati di confezionamento (catalogo 2.6.0)', () => {
  it('keeps the historical codes of bottles, tin and jars and their packaging', () => {
    for (const code of ['oil_bottle_500', 'oil_tin_5000', 'sivigliana_jar_300', 'pate_jar_180']) expect(packingFormats[code]).toBeDefined();
    expect(packingFormats.oil_bottle_500!.packaging).toContain('pkg_oil_500_standard');
    expect(packingFormats.sivigliana_jar_300!.packaging).toContain('pkg_olive_300_standard');
  });

  it('every packaging code exists in the catalogue; only retail products up to 1 kg or 1 l go in S/M/L cartons', () => {
    const codes = new Set(packagingCatalog.map((p) => p.code));
    for (const [code, f] of Object.entries(packingFormats)) {
      // v3.1 §2.2: i fusti di olive si riempiono con fusti riutilizzabili (contenitori), non con imballaggi a perdere.
      for (const p of f.packaging) expect(f.drumNominal ? p === `drum_${f.drumNominal}` : codes.has(p), `${code}: ${p}`).toBe(true);
      expect(f.carton, code).toBe(['bottle', 'jar', 'tray'].includes(f.container) && Number(f.perUnit) <= 1);
    }
    expect(Object.values(cartonSizes).map((c) => [c.per, c.price])).toEqual([[16, '0.35'], [32, '0.50'], [48, '0.60']]);
    for (const c of Object.values(cartonSizes)) expect(codes.has(c.code)).toBe(true);
    // Secchielli solo Economy/Standard, fusti e IBC una sola fascia (v2.1 §3).
    expect(packingFormats.sivigliana_bucket_5!.packaging).toEqual(['pkg_olive_bucket_5_economy', 'pkg_olive_bucket_5_standard']);
    expect(packingFormats.oil_ibc_1000000!.packaging).toEqual(['pkg_oil_ibc_1000_economy']);
  });

  it('olive drums: drained content is 70% of the nominal weight; filled with reusable drums and also by hand (non-retail)', () => {
    expect(packingFormats.condite_drum_250!.perUnit).toBe('175');
    expect(packingFormats.condite_drum_50!.perUnit).toBe('35');
    expect(packingFormats.sivigliana_drum_200!).toMatchObject({ packaging: ['drum_200'], drumNominal: 200, manualAllowed: true });
    expect(packingFormats.sivigliana_bucket_15!.manualAllowed).toBe(true);
    // v3.1 §5: retail solo industriale.
    for (const f of Object.values(packingFormats)) if (f.channel === 'retail') expect(f.manualAllowed).toBe(false);
    expect(packagingCatalog.some((p) => p.code.startsWith('pkg_olive_drum_'))).toBe(false);
  });

  it('foodservice and industrial formats are priced on the bulk references, not on the retail list', () => {
    // Fusto da 200 l di EVO = 200 × riferimento industriale.
    expect(fundamentalPrice('oil_drum_200000:evo').toNumber()).toBeCloseTo(200 * Number(bulkReferences.oil_bulk.evo), 2);
    // Secchiello 10 kg di sivigliana: riferimento Ho.Re.Ca. × calibro (giants = fattore del calibro, come lo sfuso).
    const bulk = fundamentalPrice('olive_sivigliana:giants').toNumber() / Number(bulkReferences.olive_sivigliana.industrial);
    expect(fundamentalPrice('sivigliana_bucket_10:giants').toNumber()).toBeCloseTo(10 * Number(bulkReferences.olive_sivigliana.horeca) * bulk, 1);
  });

  it('commissions only use the format classes of their channel', () => {
    const byChannel = new Map<string, Set<string>>();
    for (let k = 0; k < 3000; k++) {
      for (const family of ['oil', 'sivigliana', 'denocciolate'] as const) {
        const d = draftCommission(`test:${k}:${family}`, family, k % 2 ? 'economy' : 'standard', 1_000_000, 100, levels);
        if (!d || !packingFormats[d.product]) continue;
        const set = byChannel.get(d.channel) ?? new Set<string>();
        set.add(packingFormats[d.product]!.channel);
        byChannel.set(d.channel, set);
      }
    }
    for (const ch of npcDemand.channels) {
      const seen = byChannel.get(ch.code);
      if (!seen) continue;
      for (const cls of seen) expect(ch.formats as readonly string[], `${ch.code} → ${cls}`).toContain(cls);
    }
    expect(byChannel.get('negozio')).toEqual(new Set(['retail']));
    expect([...(byChannel.get('grossisti') ?? [])].every((c) => c !== 'retail')).toBe(true);
  });
});
