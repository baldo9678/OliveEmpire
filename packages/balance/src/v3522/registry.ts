import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BalanceValidationError, NotApplicableParameterError, PendingParameterError, UnknownParameterError,
} from './errors';
import {
  REQUIRED_SECTIONS, SUPPORTED_SCHEMA_VERSION, SUPPORTED_VERSION, HISTORICAL_VERSIONS, balanceSchema, type BalanceDocument,
} from './schema';

/**
 * M00 — Registro Balance v3.5.22: unica fonte dei parametri numerici delle meccaniche v3.5.22 (Master §1).
 * Il JSON normativo è letto a runtime da `docs/Olive_Empire_Balance_v3.5.22.json` (o OLIVE_BALANCE_PATH), validato,
 * congelato e identificato da un hash canonico. Nessun valore viene copiato in costanti TypeScript.
 */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
export const DEFAULT_BALANCE_PATH = resolve(REPO_ROOT, 'docs/Olive_Empire_Balance_v3.5.22.json');

/** JSON con chiavi ordinate: hash indipendente da formattazione e ordine delle chiavi. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v as Record<string, unknown>)) deepFreeze(x);
  }
  return v;
}

const MISSING = Symbol('missing');
function resolvePath(root: unknown, path: string): unknown | typeof MISSING {
  let cur: unknown = root;
  for (const seg of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return MISSING;
    const parts = seg.match(/^([^[\]]+)((?:\[\d+\])*)$/);
    if (!parts) return MISSING;
    const o = cur as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(o, parts[1]!)) return MISSING;
    cur = o[parts[1]!];
    for (const idx of parts[2]!.match(/\d+/g) ?? []) {
      if (!Array.isArray(cur) || Number(idx) >= cur.length) return MISSING;
      cur = cur[Number(idx)];
    }
  }
  return cur;
}

/** Percorsi `null` nel registro (esclusi `meta`): pending oppure non applicabili. */
function nullPaths(v: unknown, p: string, out: string[]): string[] {
  if (v === null) out.push(p);
  else if (Array.isArray(v)) v.forEach((x, i) => nullPaths(x, `${p}[${i}]`, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) nullPaths(x, p ? `${p}.${k}` : k, out);
  return out;
}

const isPrefix = (prefix: string, path: string) => path === prefix || path.startsWith(`${prefix}.`) || path.startsWith(`${prefix}[`);

/** Sistemi attivi (acquistabili) di una cultivar: lettere prima della nota legacy. "S (I legacy)" → ['S']. */
export function activeSystems(systems: string): string[] {
  return systems.split(' ')[0]!.split('');
}
/** Sistemi legacy di una cultivar: "IS (T legacy)" → ['T']. */
export function legacySystems(systems: string): string[] {
  const m = systems.match(/\(([TIS]) legacy\)/);
  return m ? [m[1]!] : [];
}

/** Controlli semantici oltre lo schema (Master §1: unità, domini, monotonie, cardinalità livelli, riferimenti). */
export function semanticIssues(doc: BalanceDocument, allowHistorical = false): string[] {
  const issues: string[] = [];
  const { meta } = doc;
  const historical = allowHistorical && HISTORICAL_VERSIONS.includes(meta.version);
  if (meta.version !== SUPPORTED_VERSION && !historical) issues.push(`meta.version ${meta.version} non supportata (atteso ${SUPPORTED_VERSION})`);
  if (meta.schema_version !== SUPPORTED_SCHEMA_VERSION) issues.push(`meta.schema_version ${meta.schema_version} non supportato (atteso ${SUPPORTED_SCHEMA_VERSION})`);

  if (meta.version === "3.5.22.17" && !doc.agriculture.harvest_maturity) {
    issues.push("agriculture.harvest_maturity: obbligatorio dalla versione 3.5.22.17");
  }

  // Pending: se il percorso esiste deve valere null (un valore calibrato va tolto da pending_notes con una nuova versione).
  for (const key of Object.keys(meta.pending_notes)) {
    const v = resolvePath(doc, key);
    if (v !== MISSING && v !== null) issues.push(`pending "${key}" ha un valore nel registro: incoerente con meta.pending_notes`);
  }

  // Numeri finiti ovunque.
  const walk = (v: unknown, p: string) => {
    if (typeof v === 'number' && !Number.isFinite(v)) issues.push(`${p}: numero non finito`);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k);
  };
  walk(doc, '');

  // Cultivar e tecnologie.
  const cultivars = doc.cultivars;
  const techs = Object.keys(doc.agriculture.tech);
  for (const [t, prof] of Object.entries(doc.agriculture.tech)) {
    const ages = prof.age_curve.map(([a]) => a);
    if (ages.some((a, i) => i > 0 && a <= ages[i - 1]!)) issues.push(`agriculture.tech.${t}.age_curve: età non strettamente crescenti`);
  }

  // Catalogo fondiario (§3): SKU univoci, coerenti con i campi, cultivar e sistema acquistabile.
  const skus = new Set<string>();
  for (const [i, c] of doc.land.catalog.entries()) {
    const at = `land.catalog[${i}]`;
    if (skus.has(c.sku)) issues.push(`${at}: SKU duplicato ${c.sku}`);
    skus.add(c.sku);
    const expected = `${c.cultivar.toUpperCase()}-${c.tecnologia}-${c.eta_acquisto}-${c.ha}`;
    if (c.sku !== expected) issues.push(`${at}: SKU ${c.sku} incoerente con i campi (${expected})`);
    const cv = cultivars[c.cultivar];
    if (!cv) issues.push(`${at}: cultivar ${c.cultivar} assente`);
    else if (!activeSystems(cv.systems).includes(c.tecnologia)) issues.push(`${at}: sistema ${c.tecnologia} non acquistabile per ${c.cultivar} (${cv.systems})`);
    if (!techs.includes(c.tecnologia)) issues.push(`${at}: tecnologia ${c.tecnologia} assente in agriculture.tech`);
  }
  const districts = new Set<string>();
  for (const [i, d] of doc.land.districts.entries()) {
    if (districts.has(d.district_id)) issues.push(`land.districts[${i}]: distretto duplicato ${d.district_id}`);
    districts.add(d.district_id);
    if (!cultivars[d.cultivar]) issues.push(`land.districts[${i}]: cultivar ${d.cultivar} assente`);
  }
  // Starter (§3, DEC-012, MIG-DISC-07): dalla 3.5.22.1 età per ogni tecnologia; le concessioni dal registro riferiscono combinazioni reali.
  if (!historical) {
    const ages = doc.land.starter_age_by_tech;
    const grants = doc.land.starter_registry_grants;
    if (!ages) issues.push('land.starter_age_by_tech: obbligatorio dalla 3.5.22.1');
    if (!grants) issues.push('land.starter_registry_grants: obbligatorio dalla 3.5.22.1');
    for (const t of techs) if (ages && !(t in ages)) issues.push(`land.starter_age_by_tech.${t}: età iniziale assente`);
    for (const t of Object.keys(ages ?? {})) if (!techs.includes(t)) issues.push(`land.starter_age_by_tech.${t}: tecnologia assente`);
    for (const [i, g] of (grants ?? []).entries()) {
      const cv = cultivars[g.cultivar];
      if (!cv) issues.push(`land.starter_registry_grants[${i}]: cultivar ${g.cultivar} assente`);
      else if (!activeSystems(cv.systems).includes(g.tech)) issues.push(`land.starter_registry_grants[${i}]: sistema ${g.tech} non acquistabile per ${g.cultivar}`);
    }
  }
  for (const t of Object.keys(doc.land.renewal_eur_ha)) if (!techs.includes(t)) issues.push(`land.renewal_eur_ha.${t}: tecnologia assente`);
  for (const c of Object.keys(doc.land.renewal_factor)) if (!cultivars[c]) issues.push(`land.renewal_factor.${c}: cultivar assente`);

  // Livelli industriali (§6): cardinalità = level_count; capacità crescente; area tabellata XOR anchor; costo array XOR riferimento.
  const L = doc.industry.level_count;
  const byLevel: Array<[string, unknown[]]> = [
    ['clock.industrial_campaign_shift_by_level', doc.clock.industrial_campaign_shift_by_level],
    ['clock.industrial_regular_shift_by_level', doc.clock.industrial_regular_shift_by_level],
    ['industry.upgrade_duration_real_h', doc.industry.upgrade_duration_real_h],
    ['industry.secondary_cost_factor', doc.industry.secondary_cost_factor],
    ['industry.silo.capacity_t_each', doc.industry.silo.capacity_t_each],
    ['industry.silo.cumulative_eur', doc.industry.silo.cumulative_eur],
  ];
  for (const [fam, m] of Object.entries(doc.industry.machines)) {
    const at = `industry.machines.${fam}`;
    byLevel.push([`${at}.nominal_capacity`, m.nominal_capacity]);
    if (m.area_m2) byLevel.push([`${at}.area_m2`, m.area_m2]);
    if (m.process_eur_per_input) byLevel.push([`${at}.process_eur_per_input`, m.process_eur_per_input]);
    if ((m.area_m2 === null) === (m.area_anchors === null)) issues.push(`${at}: serve esattamente uno tra area_m2 e area_anchors`);
    if ((m.process_eur_per_input === null) === (m.reference_process_eur === null)) issues.push(`${at}: serve esattamente uno tra process_eur_per_input e reference_process_eur`);
    if (m.area_anchors) {
      const lv = Object.keys(m.area_anchors).map(Number).sort((a, b) => a - b);
      if (lv[0] !== 1 || lv[lv.length - 1] !== L || lv.some((x) => x < 1 || x > L)) issues.push(`${at}.area_anchors: livelli devono coprire 1…${L}`);
    }
    if (m.nominal_capacity.some((x, i) => i > 0 && x <= m.nominal_capacity[i - 1]!)) issues.push(`${at}.nominal_capacity: non strettamente crescente`);
  }
  for (const [p, arr] of byLevel) if (arr.length !== L) issues.push(`${p}: ${arr.length} livelli invece di ${L}`);
  return issues;
}

/**
 * Avvertenze non bloccanti: voci `provisional_values` che descrivono regole provvisorie e non un percorso numerico
 * (es. progression.phase_VA_allocation). Restano visibili nel report di validazione.
 */
export function semanticWarnings(doc: BalanceDocument): string[] {
  return Object.keys(doc.meta.provisional_values)
    .filter((key) => resolvePath(doc, key.replace(/\[\d+\]$/, '')) === MISSING)
    .map((key) => `provisional_values "${key}" descrive una regola provvisoria senza percorso numerico nel registro`);
}

export interface PendingParameter { key: string; note: string; present: boolean }

export interface BalanceRegistry {
  readonly version: string;
  readonly schemaVersion: number;
  /** sha256 del JSON canonico (chiavi ordinate): identità del contenuto. */
  readonly hash: string;
  /** sha256 dei byte del file letto. */
  readonly fileSha256: string;
  readonly source: string;
  /** Documento validato e congelato. Preferire param()/optional() che applicano i blocchi pending. */
  readonly document: Readonly<BalanceDocument>;
  readonly pending: readonly PendingParameter[];
  /** Percorsi null non pending: non applicabili alla variante (es. prezzo mensa di cultivar solo olio). */
  readonly notApplicable: readonly string[];
  /** Avvertenze non bloccanti della validazione. */
  readonly warnings: readonly string[];
  isPending(path: string): boolean;
  /** Parametro obbligatorio: errore se pending, null (non applicabile) o inesistente. */
  param<T = unknown>(path: string): T;
  /** Parametro facoltativo per la variante: null se non applicabile; errore se pending o inesistente. */
  optional<T = unknown>(path: string): T | null;
  /** Elenco dei pending che bloccano un'azione che dipende dai percorsi indicati. */
  blockers(paths: readonly string[]): PendingParameter[];
}

/** Valida un documento già interpretato e costruisce il registro. Errore esplicito al primo contratto violato. */
export function createRegistry(raw: unknown, source = '(in memoria)', fileSha256 = '', options: { allowHistorical?: boolean } = {}): BalanceRegistry {
  if (!raw || typeof raw !== 'object') throw new BalanceValidationError(['documento non è un oggetto JSON']);
  const missing = REQUIRED_SECTIONS.filter((s) => !(s in (raw as Record<string, unknown>)));
  if (missing.length) throw new BalanceValidationError(missing.map((s) => `sezione obbligatoria assente: ${s}`));
  const parsed = balanceSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BalanceValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || '(radice)'}: ${i.message}`));
  }
  const doc = raw as BalanceDocument; // conservare il documento originale (lo schema non toglie né aggiunge chiavi)
  const issues = semanticIssues(doc, options.allowHistorical === true);
  if (issues.length) throw new BalanceValidationError(issues);

  const canonical = canonicalJson(doc);
  const pendingEntries = Object.entries(doc.meta.pending_notes);
  const pending: PendingParameter[] = pendingEntries.map(([key, note]) => ({ key, note, present: resolvePath(doc, key) !== MISSING }));
  const pendingFor = (path: string) => pending.find((p) => isPrefix(p.key, path) || isPrefix(path, p.key));
  const { meta: _meta, ...gameData } = doc;
  const notApplicable = nullPaths(gameData, '', []).filter((p) => !pending.some((x) => isPrefix(x.key, p)));
  const frozen = deepFreeze(doc);

  const read = (path: string): unknown => {
    const hit = pending.find((p) => isPrefix(p.key, path) || isPrefix(path, p.key));
    if (hit) throw new PendingParameterError(path, hit.key, hit.note);
    const v = resolvePath(frozen, path);
    if (v === MISSING) throw new UnknownParameterError(path);
    return v;
  };

  return Object.freeze({
    version: doc.meta.version,
    schemaVersion: doc.meta.schema_version,
    hash: sha256(canonical),
    fileSha256,
    source,
    document: frozen,
    pending: Object.freeze(pending),
    notApplicable: Object.freeze(notApplicable),
    warnings: Object.freeze(semanticWarnings(doc)),
    isPending: (path: string) => pendingFor(path) !== undefined,
    param<T>(path: string): T {
      const v = read(path);
      if (v === null) throw new NotApplicableParameterError(path);
      return v as T;
    },
    optional<T>(path: string): T | null {
      return read(path) as T | null;
    },
    blockers: (paths: readonly string[]) => pending.filter((p) => paths.some((x) => isPrefix(p.key, x) || isPrefix(x, p.key))),
  });
}

/** Legge, valida e congela il Balance v3.5.22 dal file normativo. */
export function loadBalance(path: string = process.env.OLIVE_BALANCE_PATH || DEFAULT_BALANCE_PATH): BalanceRegistry {
  const bytes = readFileSync(path);
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch (e) {
    throw new BalanceValidationError([`JSON non interpretabile (${path}): ${(e as Error).message}`]);
  }
  return createRegistry(raw, path, createHash('sha256').update(bytes).digest('hex'));
}

let cached: BalanceRegistry | null = null;
/** Registro del processo (caricato una volta). I mondi useranno lo snapshot registrato in balance_versions. */
export function balance(): BalanceRegistry {
  cached ??= loadBalance();
  return cached;
}
