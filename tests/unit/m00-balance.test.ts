import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as legacy from '@olive/balance';
import {
  BalanceValidationError, DEFAULT_BALANCE_PATH, LEGACY_CULTIVAR_TO_V3522, LEGACY_LINE_FAMILY_TO_V3522, NotApplicableParameterError,
  PendingParameterError, REQUIRED_SECTIONS, UnknownParameterError, canonicalJson, createRegistry, loadBalance, mapLegacyLandCategory,
  mappingIssues,
} from '@olive/balance/v3522';

/** M00 — Balance v3.5.22: caricamento, validazione, versionamento, parametri pending, adattatori legacy. */
const raw = () => JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8')) as Record<string, any>;
const reg = loadBalance();

const rejects = (mutate: (d: Record<string, any>) => void, pattern: RegExp) => {
  const d = raw();
  mutate(d);
  let err: unknown;
  try { createRegistry(d); } catch (e) { err = e; }
  expect(err, `atteso rifiuto ${pattern}`).toBeInstanceOf(BalanceValidationError);
  expect((err as BalanceValidationError).message).toMatch(pattern);
};

describe('M00: caricamento e identità del Balance v3.5.22', () => {
  it('il JSON normativo è valido, versione 3.5.22.17 schema 1, tutte le sezioni presenti', () => {
    expect(reg.version).toBe('3.5.22.17');
    expect(reg.schemaVersion).toBe(1);
    for (const s of REQUIRED_SECTIONS) expect(reg.document).toHaveProperty(s);
    expect(reg.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(reg.fileSha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('hash canonico stabile e indipendente dall\'ordine delle chiavi', () => {
    expect(loadBalance().hash).toBe(reg.hash);
    const d = raw();
    const reordered = Object.fromEntries(Object.entries(d).reverse());
    expect(createRegistry(reordered).hash).toBe(reg.hash);
    expect(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}');
  });
  it('una modifica a un valore cambia l\'hash (nuova versione obbligatoria)', () => {
    const d = raw();
    d.land.fee = d.land.fee / 2;
    expect(createRegistry(d).hash).not.toBe(reg.hash);
  });
  it('il documento è congelato: nessuna mutazione a runtime', () => {
    expect(Object.isFrozen(reg.document)).toBe(true);
    expect(Object.isFrozen(reg.document.land.catalog[0])).toBe(true);
    expect(() => { (reg.document.land as any).fee = 0; }).toThrow(TypeError);
  });
});

describe('M00: rifiuto di configurazioni incompatibili', () => {
  it('versione o schema diversi', () => {
    rejects((d) => { d.meta.version = '3.5.21'; }, /meta\.version 3\.5\.21 non supportata/);
    rejects((d) => { d.meta.schema_version = 2; }, /schema_version 2 non supportato/);
    rejects((d) => { d.meta.currency = 'USD'; }, /meta\.currency/);
  });
  it('sezione mancante o tipo errato', () => {
    rejects((d) => { delete d.consortium; }, /sezione obbligatoria assente: consortium/);
    rejects((d) => { d.land.fee = '0.02'; }, /land\.fee/);
    rejects((d) => { d.land.fee = 1.5; }, /frazione fuori/);
    rejects((d) => { d.clock.season_real_h = 0; }, /clock\.season_real_h/);
  });
  it('parametro pending con valore: incoerente con meta.pending_notes', () => {
    // 3.5.22.3: revision_cost non è più pending (P0-07); esempio su un pending ancora aperto
    // 3.5.22.5: tare, pulizia e ora del reso approvate (P0-18…P0-20); esempio su un pending ancora aperto
    rejects((d) => { d.logistics.distance_matrix_km = {}; }, /pending "logistics\.distance_matrix_km" ha un valore/);
  });
  it('catalogo fondiario: SKU duplicato, incoerente o su sistema non acquistabile; distretto con cultivar ignota', () => {
    rejects((d) => { d.land.catalog.push({ ...d.land.catalog[0] }); }, /SKU duplicato/);
    rejects((d) => { d.land.catalog[0].ha = 7; }, /incoerente con i campi/);
    rejects((d) => { const c = d.land.catalog.find((x: any) => x.cultivar === 'Arbequina'); c.tecnologia = 'I'; c.sku = c.sku.replace('-S-', '-I-'); }, /non acquistabile per Arbequina/);
    rejects((d) => { d.land.districts[0].cultivar = 'Ogliarola'; }, /cultivar Ogliarola assente/);
  });
  it('livelli industriali: cardinalità, monotonia, area e costo esclusivi', () => {
    rejects((d) => { d.industry.machines.FR.nominal_capacity.pop(); }, /FR\.nominal_capacity: 9 livelli invece di 10/);
    rejects((d) => { d.industry.machines.FR.nominal_capacity[3] = 1; }, /non strettamente crescente/);
    rejects((d) => { d.industry.machines.SC.area_m2 = d.industry.machines.FR.area_m2; }, /esattamente uno tra area_m2 e area_anchors/);
    rejects((d) => { d.industry.machines.SC.reference_process_eur = null; }, /esattamente uno tra process_eur_per_input/);
    rejects((d) => { d.clock.industrial_regular_shift_by_level.push(24); }, /11 livelli invece di 10/);
  });
  it('curve d\'età non crescenti e JSON non interpretabile', () => {
    rejects((d) => { d.agriculture.tech.T.age_curve[2][0] = 0; }, /age_curve: età non strettamente crescenti/);
    expect(() => createRegistry(null)).toThrow(BalanceValidationError);
  });
});

describe('M00: parametri pending espliciti e bloccanti, nessun fallback', () => {
  it('8 parametri pending (P0-02 risolto con la 3.5.22.1, P0-26 con la 3.5.22.2, P0-03…P0-08 e P0-23 con la 3.5.22.3, P0-18…P0-20 con la 3.5.22.5, P0-13 con la 3.5.22.6, P0-15…P0-17 con la 3.5.22.9, P0-21 con la 3.5.22.10, P0-10 con la 3.5.22.11, P0-24 e soglia di saturazione con la 3.5.22.12, regole di voto e termini del piano con la 3.5.22.13, scelta della durata con la 3.5.22.14; aggiunte le regole di liquidazione), ciascuno bloccante con errore esplicito', () => {
    expect(reg.pending.length).toBe(8);
    expect(reg.isPending('agriculture.irrigation.installation_h')).toBe(false);
    for (const p of reg.pending) {
      expect(reg.isPending(p.key)).toBe(true);
      expect(() => reg.param(p.key)).toThrow(PendingParameterError);
      expect(() => reg.optional(p.key)).toThrow(PendingParameterError);
    }
  });
  it('una sezione che contiene un pending non è leggibile in blocco; i campi calibrati sì', () => {
    // 3.5.22.3: industry.wear è interamente calibrata (P0-06…P0-08, P0-23); esempio su una sezione con pending aperti
    expect(() => reg.param('logistics')).toThrow(/logistics\.distance_matrix_km/);
    expect(reg.param<{ tare_kg_by_format: Record<string, number> }>('packaging').tare_kg_by_format.pallet).toBe(25);
    expect(reg.param<{ revision_max_per_asset: number }>('industry.wear').revision_max_per_asset).toBe(1);
    expect(reg.param<number>('industry.level_count')).toBe(reg.document.industry.level_count);
    expect(reg.blockers(['logistics.distance_matrix_km']).map((p) => p.key)).toEqual(['logistics.distance_matrix_km']);
    expect(reg.blockers(['land.fee'])).toEqual([]);
  });
  it('null non pending = non applicabile: param() lo rifiuta, optional() restituisce null', () => {
    expect(reg.notApplicable).toContain('cultivars.Coratina.fresh_table_eur_kg');
    expect(() => reg.param('cultivars.Coratina.fresh_table_eur_kg')).toThrow(NotApplicableParameterError);
    expect(reg.optional('cultivars.Coratina.fresh_table_eur_kg')).toBeNull();
    expect(reg.param<number>('cultivars.Nocellara.fresh_table_eur_kg')).toBe(reg.document.cultivars.Nocellara!.fresh_table_eur_kg);
  });
  it('percorso inesistente: errore, mai zero', () => {
    expect(() => reg.param('land.prezzo_magico')).toThrow(UnknownParameterError);
    expect(() => reg.param('industry.machines.FR.nominal_capacity[10]')).toThrow(UnknownParameterError);
    expect(reg.param<number>('industry.machines.FR.nominal_capacity[0]')).toBe(reg.document.industry.machines.FR!.nominal_capacity[0]);
  });
});

describe('M00: separazione tra motori', () => {
  it('il catalogo legacy non riesporta il registro v3.5.22 e viceversa', () => {
    expect('loadBalance' in legacy).toBe(false);
    expect('createRegistry' in legacy).toBe(false);
    expect(legacy.BALANCE_VERSION).not.toBe(reg.version);
  });
});

describe('M00: adattatori legacy → v3.5.22', () => {
  it('cultivar e famiglie puntano a chiavi esistenti del registro', () => {
    expect(mappingIssues(reg)).toEqual([]);
    expect(Object.values(LEGACY_CULTIVAR_TO_V3522).filter(Boolean).length).toBe(Object.keys(reg.document.cultivars).length);
    expect(LEGACY_CULTIVAR_TO_V3522.bella_cerignola).toBe('Cerignola');
    expect(LEGACY_CULTIVAR_TO_V3522.chemlali).toBeNull();
    for (const f of ['DO', 'SV', 'GR', 'CA', 'SS'] as const) expect(LEGACY_LINE_FAMILY_TO_V3522[f].target).toBeNull();
    expect(Object.values(LEGACY_LINE_FAMILY_TO_V3522).every((m) => m.level === 'richiede_mapping_approvato')).toBe(true);
  });
  it('categorie fondiarie: più vicina per età poi superficie, parità verso l\'inferiore', () => {
    const r = mapLegacyLandCategory('LAND:nocellara:T:10:S', reg); // età 10 equidistante da 5 e 15 → 5; 15 ha → 10
    expect(r).toMatchObject({ status: 'mapped', sku: 'NOCELLARA-T-5-10' });
    expect(mapLegacyLandCategory('LAND:nocellara:T:20:L', reg)).toMatchObject({ status: 'mapped', sku: 'NOCELLARA-T-15-25' });
  });
  it('tecnologie ritirate e cultivar solo legacy non vengono convertite', () => {
    expect(mapLegacyLandCategory('LAND:arbequina:I:3:M', reg).status).toBe('tecnologia_ritirata');
    expect(mapLegacyLandCategory('LAND:koroneiki:T:5:XS', reg).status).toBe('tecnologia_ritirata');
    expect(mapLegacyLandCategory('LAND:biancolilla:T:10:M', reg).status).toBe('cultivar_solo_legacy');
    expect(mapLegacyLandCategory('TERRA:x', reg).status).toBe('id_non_valido');
  });
  it('tutte le 420 categorie legacy hanno un esito; nessuna verso SKU inesistenti', () => {
    const skus = new Set(reg.document.land.catalog.map((c) => c.sku));
    const out = legacy.v355.landCategories.map((c) => mapLegacyLandCategory(c.id, reg));
    expect(out.length).toBe(420);
    for (const o of out) {
      expect(['mapped', 'tecnologia_ritirata']).toContain(o.status);
      if (o.status === 'mapped') expect(skus.has(o.sku)).toBe(true);
    }
  });
});
