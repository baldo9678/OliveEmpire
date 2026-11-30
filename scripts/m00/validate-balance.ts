/**
 * M00 — Validazione del Balance v3.5.22 e report riproducibile.
 * Uso: `pnpm m00:validate` → valida il JSON normativo (fallisce con exit 1 se non valido) e riscrive
 * docs/Balance_Validation_Report.md. Sola lettura del registro; nessuna scrittura su database.
 */
import { writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { v355 } from '@olive/balance';
import {
  LEGACY_CULTIVAR_TO_V3522, LEGACY_LINE_FAMILY_TO_V3522, loadBalance, mapLegacyLandCategory, mappingIssues, type BalanceRegistry,
} from '@olive/balance/v3522';

const ROOT = resolve(import.meta.dirname, '../..');
let reg: BalanceRegistry;
try {
  reg = loadBalance();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const mIssues = mappingIssues(reg);
if (mIssues.length) {
  console.error(`Mapping incoerente con il registro:\n- ${mIssues.join('\n- ')}`);
  process.exit(1);
}

const section = (p: string) => p.split(/[.[]/)[0]!;
const naBySection = new Map<string, number>();
for (const p of reg.notApplicable) naBySection.set(section(p), (naBySection.get(section(p)) ?? 0) + 1);

// Mapping delle categorie fondiarie legacy (identificativi ricostruiti dal catalogo TS legacy, sola lettura).
const legacyIds = v355.landCategories.map((c) => c.id);
const results = legacyIds.map((id) => mapLegacyLandCategory(id, reg));
const byStatus = new Map<string, number>();
for (const r of results) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
const targets = new Set(results.flatMap((r) => (r.status === 'mapped' ? [r.sku] : [])));

const lines: string[] = [];
const L = (s = '') => lines.push(s);
L('# Balance v3.5.22 — report di validazione (M00)');
L();
L('Generato da `pnpm m00:validate` (scripts/m00/validate-balance.ts). Non modificare a mano: rigenerare.');
L();
L('| Campo | Valore |');
L('|---|---|');
L(`| File | \`${relative(ROOT, reg.source)}\` |`);
L(`| meta.version / schema_version | ${reg.version} / ${reg.schemaVersion} |`);
L(`| Hash canonico (sha256, chiavi ordinate) | \`${reg.hash}\` |`);
L(`| sha256 del file | \`${reg.fileSha256}\` |`);
L(`| Esito validazione schema + semantica | **valido** |`);
L(`| Parametri pending (bloccanti) | ${reg.pending.length} (${reg.pending.filter((p) => p.present).length} presenti come null, ${reg.pending.filter((p) => !p.present).length} assenti) |`);
L(`| Percorsi null non pending (non applicabili) | ${reg.notApplicable.length} |`);
L(`| Avvertenze non bloccanti | ${reg.warnings.length} |`);
L();
L('## Parametri pending — bloccano solo le azioni che ne dipendono');
L();
L('| # | Percorso | Nel JSON | Nota |');
L('|---:|---|---|---|');
reg.pending.forEach((p, i) => L(`| ${i + 1} | \`${p.key}\` | ${p.present ? 'null' : 'assente'} | ${p.note.replace(/\|/g, '/')} |`));
L();
L('`param()` e `optional()` sollevano `PendingParameterError` su questi percorsi e su ogni sezione che li contiene; nessun fallback numerico.');
L();
L('## Null non pending per sezione');
L();
L('Trattati come «non applicabile alla variante» (Master §1). `param()` li rifiuta, `optional()` restituisce null. Da confermare in ciascuna slice: un null che risultasse invece un dato mancante va aggiunto a `meta.pending_notes` con una nuova versione del Balance (decisione del proprietario).');
L();
L('| Sezione | Percorsi |');
L('|---|---:|');
for (const [s, n] of [...naBySection].sort()) L(`| ${s} | ${n} |`);
L();
L('Elenco completo:');
L();
L(reg.notApplicable.map((p) => `\`${p}\``).join(', '));
L();
L('## Avvertenze');
L();
for (const w of reg.warnings) L(`- ${w}`);
if (!reg.warnings.length) L('- nessuna');
L();
L('## Mapping legacy → v3.5.22 (solo identificativi; strategia dati A: nessuna conversione dei salvataggi)');
L();
L('### Cultivar');
L();
L('| Legacy | v3.5.22 |');
L('|---|---|');
for (const [k, v] of Object.entries(LEGACY_CULTIVAR_TO_V3522)) L(`| ${k} | ${v ?? '— (solo legacy)'} |`);
L();
L('### Famiglie di macchine');
L();
L('| Legacy | v3.5.22 | Livello | Nota |');
L('|---|---|---|---|');
for (const [k, v] of Object.entries(LEGACY_LINE_FAMILY_TO_V3522)) L(`| ${k} | ${v.target ?? '—'} | ${v.level} | ${v.note} |`);
L('| — | CR | — | Nuova famiglia v3.5.22 senza origine legacy |');
L();
L(`### Categorie fondiarie (${legacyIds.length} legacy → ${reg.document.land.catalog.length} SKU v3.5.22)`);
L();
L(`Taglie legacy (ha): ${Object.entries(v355.landSizes).map(([k, v]) => `${k}=${v}`).join(', ')}. Regola §3: categoria conservata più vicina per età, poi superficie; parità verso il valore inferiore (ordine età→superficie da confermare, DEC-008).`);
L();
L('| Esito | Categorie |');
L('|---|---:|');
for (const [s, n] of [...byStatus].sort()) L(`| ${s} | ${n} |`);
L(`| SKU v3.5.22 raggiunti | ${targets.size} |`);
L();
const sample = results.filter((r) => r.status !== 'mapped').map((r) => `\`${r.legacyId}\` → ${r.status}`);
L(`Categorie non convertibili: ${sample.length ? sample.join('; ') : 'nessuna'}.`);
L();
writeFileSync(join(ROOT, 'docs/Balance_Validation_Report.md'), `${lines.join('\n')}\n`);
console.log(`[m00:validate] Balance ${reg.version} valido — hash ${reg.hash}; pending ${reg.pending.length}; non applicabili ${reg.notApplicable.length}; categorie legacy ${legacyIds.length} (${[...byStatus].map(([s, n]) => `${s} ${n}`).join(', ')})`);
