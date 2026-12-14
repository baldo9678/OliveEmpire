/**
 * M12-B03 — C_ref dei confezionati (Master §9) e riferimento al consumo sperimentale (DEC-251, solo alpha).
 * Contenuto all'ancora Q90 (qualità una volta), BOMref dagli imballi del registro, process_ref della linea; GDO =
 * max(ancora storica, floor); distributore e private label con tetto relativo GDO; prep_ref B2B aperto.
 */
import { describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { crefFor, crefTable, eventSpec } from '@olive/simulation/v3522';

const reg = loadBalance();
type Ok = Exclude<ReturnType<typeof crefFor>, { blocked: string }>;
const ok = (k: string) => { const r = crefFor(reg, k); if ('blocked' in r) throw new Error(r.blocked); return r as Ok; };

describe('M12-B03 — C_ref monocultivar', () => {
  it('Coratina PK06: contenuto + BOM + processo, nessuna duplicazione; GDO = max(ancora, floor)', () => {
    const r = ok('Coratina|IM|olio GDO|IM|PK06');
    expect(r.contentEur).toBeCloseTo(5.2077, 4);
    expect(r.bomEur).toBeCloseTo(0.55 + 0.2 / 6 + 5 / 600, 4);
    expect(r.processEur).toBeCloseTo(0.12, 6);
    expect(r.cref.diretta).toBeCloseTo(5.2077 + 0.55 + 0.2 / 6 + 5 / 600 + 0.12, 3);
    const floor = r.cref.b2bExPrep / (1 - 0.015 - 0.08);
    expect(r.gdo.floorExPrepEur).toBeCloseTo(floor, 3);
    expect(r.gdo.referenceEur).toBeCloseTo(Math.max(6.2602, floor), 3);
    expect(r.distributore!.priceEur).toBeLessThanOrEqual(0.99 * r.gdo.referenceEur! + 1e-4);
    expect(r.consumer.diretta).toBeCloseTo(r.cref.diretta / (1 - 0.4832), 3); // DEC-251 interpretazione (solo alpha)
    expect(r.prep.b2b).toBeNull(); expect(r.open.join(' ')).toMatch(/prep_ref/);
  });
  it('formato diverso: il contenuto scala con il netto, BOM e processo ricalcolati, nessun costo del contenuto duplicato', () => {
    const a = ok('Coratina|IM|olio GDO|IM|PK06'); const b = ok('Coratina|IM|olio GDO|IM|PK05');
    expect(b.contentEur).toBeCloseTo(a.contentEur / 2, 4);
    expect(b.processEur).toBeCloseTo(a.processEur / 2, 6);
    expect(b.bomEur).toBeCloseTo(0.35 + 0.2 / 12 + 5 / 1200, 4);
  });
  it('mensa: C_ref dal semilavorato P_ref; prezzo al consumo non definito (DEC-251)', () => {
    const r = ok('Nocellara|GR|intere GDO|CF|PK01');
    expect(r.contentEur).toBeCloseTo(3.8239 * 0.5, 4); expect(r.processEur).toBeCloseTo(0.15 * 0.5, 6);
    expect(r.consumer.diretta).toBeNull();
    expect(r.gdo.referenceEur).not.toBeNull();
  });
  it('registro: 172 referenze, 166 calcolabili; bloccate solo le Californiane «intere» (manca il P_ref del semilavorato)', () => {
    const t = crefTable(reg);
    expect(t).toHaveLength(172);
    const blocked = t.filter((x) => 'blocked' in x);
    expect(blocked).toHaveLength(6);
    for (const x of blocked) expect(x.key).toMatch(/\|CA\|intere GDO\|ST\|/);
  });
  it('evento di verifica dei lavori fermi: priorità definita, sospeso in vacanza', () => {
    expect(eventSpec('IND_QUEUE_RECHECK')).toMatchObject({ isBarrier: false, suspendable: true });
  });
});
