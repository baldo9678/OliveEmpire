/**
 * P0-01 — Importazione e validazione della serie climatica giornaliera (formato di importa_clima.py:
 * district_id,date,rain_mm,tmax_c,tmin_c,et0_mm). Uso:
 *   npx tsx scripts/m03/import-climate.ts <file.csv> --source "ERA5 Open-Meteo 1991-2020"            (solo validazione)
 *   npx tsx scripts/m03/import-climate.ts <file.csv> --source "..." --database-url postgres://…/olive_dev --import
 * Il database deve essere locale (localhost) salvo OLIVE_DB_AUTHORIZED=1: mai Neon senza autorizzazione esplicita.
 * L'importazione non chiude P0-01: serve la decisione del proprietario e il rilascio del Balance con la fonte approvata.
 * Dati sintetici: solo con --provenance synthetic_test e mai usati come osservati (i mondi `historical` li ignorano).
 */
import { readFileSync } from 'node:fs';
import { loadBalance } from '@olive/balance/v3522';
import { createPool, v3522 } from '@olive/database';

const args = process.argv.slice(2);
const file = args[0];
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
if (!file) { console.error('Uso: import-climate.ts <file.csv> --source <descrizione> [--database-url URL --import] [--provenance observed_reanalysis|synthetic_test]'); process.exit(2); }
const reg = loadBalance();
const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/);
const head = lines.shift()!.split(',').map((x) => x.trim());
const need = ['district_id', 'date', 'rain_mm', 'tmax_c', 'tmin_c', 'et0_mm'];
for (const n of need) if (!head.includes(n)) { console.error(`Colonna mancante: ${n}`); process.exit(1); }
const ix = Object.fromEntries(need.map((n) => [n, head.indexOf(n)]));
const rows = lines.map((l) => { const c = l.split(','); return { district_id: c[ix.district_id!]!, date: c[ix.date!]!.slice(0, 10), rain_mm: Number(c[ix.rain_mm!]), tmax_c: Number(c[ix.tmax_c!]), tmin_c: Number(c[ix.tmin_c!]), et0_mm: Number(c[ix.et0_mm!]) }; });
const errs = v3522.validateDailyClimate(reg, rows);
if (errs.length) { console.error(`Dataset NON valido: ${errs.length} errori (primi 20)\n${errs.slice(0, 20).join('\n')}`); process.exit(1); }
console.log(`Dataset valido: ${rows.length} righe, ${new Set(rows.map((r) => r.district_id)).size} distretti, periodo ${reg.param<number[]>('agriculture.climate.historical_period').join('–')}`);
if (!args.includes('--import')) process.exit(0);
const url = opt('--database-url');
if (!url) { console.error('--database-url obbligatorio con --import'); process.exit(2); }
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url) && process.env.OLIVE_DB_AUTHORIZED !== '1') { console.error('Database non locale: serve OLIVE_DB_AUTHORIZED=1 (autorizzazione esplicita del proprietario)'); process.exit(2); }
const pool = createPool(url, 2);
const provenance = (opt('--provenance') ?? 'observed_reanalysis') as 'observed_reanalysis' | 'synthetic_test';
v3522.importClimateDataset(pool, reg, rows, { source: opt('--source') ?? 'non indicata', provenance })
  .then((r) => { console.log(r.created ? `Importato dataset ${r.id}` : `Dataset già presente ${r.id}`); return pool.end(); })
  .catch(async (e) => { console.error(e); await pool.end(); process.exit(1); });
