import { MARKET_SCALE } from '@olive/balance';
import { describe, expect, it } from 'vitest';
import { NEUTRAL_DRAW, STRATEGIES, defaultStartupConfig, monteCarlo, npcFundingLimitKg, simulateSeason, specChecks } from '@olive/simulation';

describe('Fase 4 — simulazione della startup (v3.5.1 §6.4, §10.3)', () => {
  const cfg = defaultStartupConfig();

  it('ricalcola gli esempi della specifica con i valori del catalogo', () => {
    for (const c of specChecks()) expect(c.model, `${c.ref} ${c.item}`).toBeCloseTo(c.spec, 2);
    expect(npcFundingLimitKg(50000, 2.25, 0.3, 0.65)).toBe(37735);
  });

  it('è riproducibile: stesso seme, stessi risultati', () => {
    expect(monteCarlo(cfg, 'integrated_horeca', 50, 's')).toEqual(monteCarlo(cfg, 'integrated_horeca', 50, 's'));
  });

  it('conserva la massa: mensa idonea + categoria olio = raccolto; DO e SV dalle sole rese di trattamento', () => {
    for (const s of STRATEGIES) {
      const r = simulateSeason(cfg, s.code, NEUTRAL_DRAW);
      expect(r.massKg.tableEligible! + r.massKg.oilCategory!).toBeCloseTo(r.harvestKg, 1);
    }
    const b = simulateSeason(cfg, 'bases_stock');
    expect(b.massKg.doMature! / 0.9 + b.massKg.svMature! / 0.85).toBeCloseTo(b.massKg.tableEligible!, 0);
  });

  it('mondo simmetrico: il pool di sistema compra al massimo il 15% del riferimento per attivo', () => {
    const r = simulateSeason({ ...cfg, market: { mode: 'symmetric', activePlayers: 1000 } }, 'fresh');
    // 15% di 8.000 t × MARKET_SCALE (decisione del 27/11/2026) per 1.000 attivi = 12 t per attivo.
    expect(r.capacity.unsoldFreshTableKg).toBeCloseTo(r.massKg.tableEligible! - 1200 * MARKET_SCALE, 0);
    // Con i riferimenti ritarati la produzione dello starter kit resta sotto il riferimento: il prezzo non crolla al minimo.
    expect(r.capacity.freshTablePrice).toBeGreaterThanOrEqual(2.25);
    expect(r.netIncome).toBeGreaterThan(0);
  });

  it('segnala la finestra di raccolta mensa insufficiente con l’abbacchiatore', () => {
    const r = simulateSeason({ ...cfg, harvest: { method: 'assisted', crew: 0 } }, 'fresh');
    expect(r.warnings.join(' ')).toMatch(/finestra mensa/);
  });
});
