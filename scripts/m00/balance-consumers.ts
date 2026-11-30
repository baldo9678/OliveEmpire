/**
 * M00 — Censimento dei consumatori del catalogo legacy `@olive/balance` (costanti TS v1/v353/v355).
 * Uso: `pnpm m00:census` → riscrive docs/Balance_Legacy_Consumers.csv. Sola lettura del codice.
 * Il modulo di roadmap assegnato è quello in cui il file verrà adeguato al registro v3.5.22.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

const ROOT = resolve(import.meta.dirname, '../..');
const SCAN = ['packages', 'apps', 'tests', 'scripts'];
const EXT = /\.(ts|tsx|mts)$/;

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (EXT.test(name)) yield p;
  }
}

/** Modulo di roadmap per file (Development_Roadmap M01–M12). Ordine: prima corrispondenza. */
const RULES: Array<[RegExp, string, string]> = [
  [/^packages\/balance\//, 'M00', 'catalogo legacy: resta per i mondi legacy; nessun nuovo consumatore'],
  [/services\/(scheduler|recurring|seasons|context|companies|worlds|idempotency|ledger)\.ts$|\/seed\.ts$|simulation\/src\/(clock|ledger)\.ts$/, 'M01', 'fondazioni'],
  [/services\/(tutorial|tutorial-content|guide|encyclopedia)\.ts$/, 'M02', 'tutorial e guida'],
  [/services\/(land|land-market|land-reserve|agriculture|operations|farm-equipment|farm-queries|growers|calendar)\.ts$|simulation\/src\/(agriculture|water|dosing|operations|v355)\.ts$|routes-farm\.ts$/, 'M03', 'agricoltura e terreni'],
  [/services\/(industry|machines|containers|production-orders|milling-queue|blend|lot-ops)\.ts$|simulation\/src\/(industry|machines|lifecycle)\.ts$/, 'M04', 'industria e olio'],
  [/services\/(inventory|shipments)\.ts$|simulation\/src\/logistics\.ts$/, 'M05', 'magazzino e logistica'],
  [/services\/(market|secondary|npc|structural-market|farmers|used-machines)\.ts$|simulation\/src\/(market|pricing)\.ts$/, 'M06', 'mercati'],
  [/services\/(marketing|commissions|certifications)\.ts$|simulation\/src\/commerce\.ts$|routes-commerce\.ts$/, 'M07', 'commerciale'],
  [/services\/(finance|credit|overdraft|statements)\.ts$|simulation\/src\/finance\.ts$/, 'M08', 'finanza'],
  [/services\/achievements\.ts$/, 'M09', 'progressione'],
  [/^apps\/web\//, 'M02', 'interfaccia'],
  [/^packages\/simulation\/q\.ts$/, 'M12', 'script di debug non referenziato: candidato REMOVE, previa approvazione'],
  [/^apps\/demo\/|^scripts\/sim\/|simulation\/src\/(startup|v352gate|v353)\.ts$|^tests\/qa\//, 'M12', 'demo, simulazioni e QA legacy'],
];

const rows: string[][] = [];
for (const base of SCAN) {
  for (const abs of files(join(ROOT, base))) {
    const rel = relative(ROOT, abs);
    const sf = ts.createSourceFile(rel, readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true);
    const symbols = new Set<string>();
    let hit = false;
    sf.forEachChild((n) => {
      if (!ts.isImportDeclaration(n) && !ts.isExportDeclaration(n)) return;
      const spec = n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '';
      if (spec !== '@olive/balance') return;
      hit = true;
      const clause = ts.isImportDeclaration(n) ? n.importClause : undefined;
      if (clause?.name) symbols.add(clause.name.text);
      const b = clause?.namedBindings ?? (ts.isExportDeclaration(n) ? n.exportClause : undefined);
      if (b && ts.isNamespaceImport(b)) symbols.add(`* as ${b.name.text}`);
      if (b && (ts.isNamedImports(b) || ts.isNamedExports(b))) for (const e of b.elements) symbols.add((e.propertyName ?? e.name).text);
    });
    if (!hit) continue;
    const kind = rel.startsWith('tests/') ? 'test' : rel.startsWith('scripts/') ? 'script' : 'produzione';
    const rule = RULES.find(([re]) => re.test(rel));
    const modulo = rule?.[1] ?? 'M12';
    const area = rule?.[2] ?? (kind === 'produzione' ? 'da assegnare' : 'test o script legacy');
    const strategy = kind === 'test'
      ? 'test legacy: conservare finché il motore legacy è attivo; i test v3.5.22 usano @olive/balance/v3522'
      : 'nessuna modifica ora; sostituire con @olive/balance/v3522 nella slice del modulo, solo per i mondi engine_version 3.5.22';
    rows.push([rel, kind, modulo, area, String(symbols.size), [...symbols].sort().join(' '), strategy]);
  }
}
rows.sort((a, b) => a[2]!.localeCompare(b[2]!) || a[0]!.localeCompare(b[0]!));
const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const header = ['file', 'tipo', 'modulo', 'area', 'n_simboli', 'simboli', 'strategia'];
writeFileSync(join(ROOT, 'docs/Balance_Legacy_Consumers.csv'), `﻿${[header, ...rows].map((r) => r.map(q).join(',')).join('\n')}\n`);
const by = (k: string) => rows.filter((r) => r[1] === k).length;
console.log(`[m00:census] ${rows.length} file (produzione ${by('produzione')}, test ${by('test')}, script ${by('script')})`);
