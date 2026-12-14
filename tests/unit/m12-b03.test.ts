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
    expect(r.prep.b2b).toBe(0); // DEC-252 (M12-B05-B): preparazione B2B compresa nel BOM secondario
  });
  it('DEC-259: ancora del formato = ancora netta × netto + delta BOM rispetto al formato di riferimento (PK06 / PK02)', () => {
    const a6 = ok('Coratina|IM|olio GDO|IM|PK06'); const a5 = ok('Coratina|IM|olio GDO|IM|PK05');
    expect(a6.gdo.referenceFormat).toBe('PK06'); expect(a6.gdo.anchorEur).toBeCloseTo(6.2602, 4); // al formato di riferimento nessun delta
    expect(a5.gdo.anchorEur).toBeCloseTo(6.2602 * 0.5 + (a5.bomEur - a6.bomEur * 0.5), 4);
    const s3 = ok('Nocellara|GR|intere GDO|CF|PK03'); const s2 = ok('Nocellara|GR|intere GDO|CF|PK02');
    expect(s3.gdo.referenceFormat).toBe('PK02');
    expect(s3.gdo.anchorEur).toBeCloseTo(4.953 * 10 + (s3.bomEur - s2.bomEur * 10), 3);
    expect(s3.gdo.referenceEur).toBeCloseTo(Math.max(s3.gdo.anchorEur!, s3.gdo.floorExPrepEur), 4); // regola del massimo invariata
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
  it('registro: 172 referenze tutte calcolabili (M12-B07-B: Californiane intere dal WIP ossidato CA del registro)', () => {
    const t = crefTable(reg);
    expect(t).toHaveLength(172);
    expect(t.filter((x) => 'blocked' in x)).toHaveLength(0);
    const ca = t.filter((x) => !('blocked' in x) && /\|CA\|intere GDO\|ST\|/.test(x.key)) as Array<{ contentEur: number; netto: number; key: string }>;
    expect(ca).toHaveLength(6);
    const wip = (c: string) => reg.param<Array<{ cultivar: string; method: string; product: string; seed_output_eur_kg: number }>>('mensa.reference_prices').find((r) => r.cultivar === c && r.method === 'CA' && r.product === 'WIP ossidato')!.seed_output_eur_kg;
    for (const x of ca) expect(x.contentEur).toBeCloseTo(wip(x.key.split('|')[0]!) * x.netto, 4);
  });
  it('evento di verifica dei lavori fermi: priorità definita, sospeso in vacanza', () => {
    expect(eventSpec('IND_QUEUE_RECHECK')).toMatchObject({ isBarrier: false, suspendable: true });
  });
});
