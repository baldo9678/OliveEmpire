import { landSizes, type LandSize } from '../v355';
import { activeSystems, legacySystems, type BalanceRegistry } from './registry';

/**
 * M00 — Adattatori di identità legacy → v3.5.22. Contengono solo identificativi (codici, chiavi), nessun valore
 * di gioco: prezzi, aree e capacità si leggono sempre dal registro. Con la strategia dati A (approvata il
 * 2026-11-30) non convertono salvataggi: servono a leggere lo storico legacy e a preparare un'eventuale opzione B.
 */

/** Codici cultivar legacy (catalogo TS v1/v355) → chiavi `cultivars` del Balance v3.5.22. null = solo legacy. */
export const LEGACY_CULTIVAR_TO_V3522: Readonly<Record<string, string | null>> = Object.freeze({
  nocellara: 'Nocellara',
  bella_cerignola: 'Cerignola',
  coratina: 'Coratina',
  leccino: 'Leccino',
  picual: 'Picual',
  arbequina: 'Arbequina',
  hojiblanca: 'Hojiblanca',
  manzanilla: 'Manzanilla',
  koroneiki: 'Koroneiki',
  tsounati: 'Tsounati',
  kalamon: 'Kalamon',
  chalkidiki: 'Chalkidiki',
  // Cultivar legacy senza equivalente v3.5.22: proprietà storiche leggibili, nessun nuovo acquisto.
  biancolilla: null,
  lecciana: null,
  chemlali: null,
});

export type LegacyLineFamily = 'FR' | 'DO' | 'SV' | 'GR' | 'CA' | 'SS' | 'SC' | 'DN' | 'AF' | 'RI' | 'CO' | 'PT' | 'IM' | 'CF' | 'ST';

export interface MachineFamilyMapping {
  /** Famiglia v3.5.22 (industry.machines) o null se la lavorazione non è più una famiglia di macchine. */
  target: string | null;
  /** Le taglie legacy S/M/L/XL non hanno un livello equivalente approvato: nessuna conversione automatica. */
  level: 'richiede_mapping_approvato';
  note: string;
}

const MENSA_METHOD = 'Metodo mensa: in v3.5.22 è un metodo dei silos di maturazione (Master §6–7), non una famiglia di macchine';

/** Famiglie di linee legacy (15) → famiglie v3.5.22 (11: FR CR SC DN AF RI CO PT IM CF ST). */
export const LEGACY_LINE_FAMILY_TO_V3522: Readonly<Record<LegacyLineFamily, MachineFamilyMapping>> = Object.freeze({
  FR: { target: 'FR', level: 'richiede_mapping_approvato', note: 'Frantoio' },
  DO: { target: null, level: 'richiede_mapping_approvato', note: MENSA_METHOD },
  SV: { target: null, level: 'richiede_mapping_approvato', note: MENSA_METHOD },
  GR: { target: null, level: 'richiede_mapping_approvato', note: MENSA_METHOD },
  CA: { target: null, level: 'richiede_mapping_approvato', note: MENSA_METHOD },
  SS: { target: null, level: 'richiede_mapping_approvato', note: MENSA_METHOD },
  SC: { target: 'SC', level: 'richiede_mapping_approvato', note: 'Schiacciatura' },
  DN: { target: 'DN', level: 'richiede_mapping_approvato', note: 'Denocciolatura' },
  AF: { target: 'AF', level: 'richiede_mapping_approvato', note: 'Affettatura' },
  RI: { target: 'RI', level: 'richiede_mapping_approvato', note: 'Riempimento' },
  CO: { target: 'CO', level: 'richiede_mapping_approvato', note: 'Condimento' },
  PT: { target: 'PT', level: 'richiede_mapping_approvato', note: 'Paté' },
  IM: { target: 'IM', level: 'richiede_mapping_approvato', note: 'Imbottigliamento olio' },
  CF: { target: 'CF', level: 'richiede_mapping_approvato', note: 'Confezionamento mensa' },
  ST: { target: 'ST', level: 'richiede_mapping_approvato', note: 'Sterilizzazione' },
});

export type LandMappingResult =
  | { status: 'mapped'; legacyId: string; sku: string; cultivar: string; tech: string; legacyAge: number; legacyHa: number; age: number; ha: number }
  | { status: 'cultivar_solo_legacy' | 'tecnologia_ritirata' | 'nessun_equivalente' | 'id_non_valido'; legacyId: string; reason: string };

/**
 * Categoria fondiaria legacy `LAND:{cultivar}:{T|I|S}:{età}:{XS|S|M|L|XL}` → SKU v3.5.22 (Master §3: «categoria
 * conservata più vicina per età/superficie; in parità scegliere inferiore»). Ordine di confronto: prima età poi
 * superficie (scelta implementativa registrata in Implementation_Status, DEC-008, da confermare). Le tecnologie
 * ritirate (Arbequina I, Koroneiki T) restano con storico separato: nessuna conversione.
 */
export function mapLegacyLandCategory(legacyId: string, reg: BalanceRegistry): LandMappingResult {
  const m = legacyId.match(/^LAND:([a-z_]+):([TIS]):(\d+):(XS|S|M|L|XL)$/);
  if (!m) return { status: 'id_non_valido', legacyId, reason: 'formato atteso LAND:{cultivar}:{T|I|S}:{età}:{taglia}' };
  const [, legacyCultivar, tech, ageS, size] = m as unknown as [string, string, string, string, LandSize];
  const legacyAge = Number(ageS);
  const legacyHa = landSizes[size];
  const cultivar = LEGACY_CULTIVAR_TO_V3522[legacyCultivar];
  if (cultivar === undefined) return { status: 'id_non_valido', legacyId, reason: `cultivar legacy sconosciuta: ${legacyCultivar}` };
  if (cultivar === null) return { status: 'cultivar_solo_legacy', legacyId, reason: `${legacyCultivar} non esiste nel Balance v3.5.22` };
  const systems = reg.param<string>(`cultivars.${cultivar}.systems`);
  if (!activeSystems(systems).includes(tech)) {
    const retired = legacySystems(systems).includes(tech);
    return { status: retired ? 'tecnologia_ritirata' : 'nessun_equivalente', legacyId,
      reason: retired ? `${cultivar} ${tech} è solo legacy: proprietà e produzione preservate, storico separato` : `${cultivar} non prevede il sistema ${tech}` };
  }
  const candidates = reg.document.land.catalog.filter((c) => c.cultivar === cultivar && c.tecnologia === tech);
  if (!candidates.length) return { status: 'nessun_equivalente', legacyId, reason: `nessuno SKU ${cultivar}-${tech}` };
  const nearest = (values: number[], target: number) =>
    [...new Set(values)].sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b)[0]!;
  const age = nearest(candidates.map((c) => c.eta_acquisto), legacyAge);
  const byAge = candidates.filter((c) => c.eta_acquisto === age);
  const ha = nearest(byAge.map((c) => c.ha), legacyHa);
  const hit = byAge.find((c) => c.ha === ha)!;
  return { status: 'mapped', legacyId, sku: hit.sku, cultivar, tech, legacyAge, legacyHa, age, ha };
}

/** Verifica che gli adattatori puntino a chiavi esistenti del registro (fallisce in modo esplicito). */
export function mappingIssues(reg: BalanceRegistry): string[] {
  const issues: string[] = [];
  const cultivars = Object.keys(reg.document.cultivars);
  const mapped = Object.values(LEGACY_CULTIVAR_TO_V3522).filter((x): x is string => x !== null);
  for (const c of mapped) if (!cultivars.includes(c)) issues.push(`cultivar ${c} assente nel registro`);
  for (const c of cultivars) if (!mapped.includes(c)) issues.push(`cultivar ${c} del registro senza origine legacy`);
  const families = Object.keys(reg.document.industry.machines);
  for (const [f, m] of Object.entries(LEGACY_LINE_FAMILY_TO_V3522)) if (m.target && !families.includes(m.target)) issues.push(`famiglia ${f}→${m.target} assente`);
  return issues;
}
