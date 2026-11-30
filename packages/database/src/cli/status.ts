import { createPool } from '../db';
import { describeDatabaseUrl } from '../guards';
import { migrationStatus } from '../migrate';
import { loadEnv, requireEnv } from './env';

/** M01-a — Stato delle migrazioni e dei motori dei mondi, in sola lettura. Nessuna scrittura. */
loadEnv();
const url = requireEnv('DATABASE_URL');
const t = describeDatabaseUrl(url);
const pool = createPool(url, 2);
async function main() {
  const st = await migrationStatus(pool);
  console.log(`[status] database «${t.database}» su ${t.host}${t.local ? ' (locale)' : ' (remoto)'}`);
  console.log(`[status] migrazioni applicate: ${st.applied.length}; in sospeso: ${st.pending.join(', ') || 'nessuna'}; modificate: ${st.modified.join(', ') || 'nessuna'}`);
  const hasEngine = (await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'worlds' AND column_name = 'engine_version'`)).rowCount;
  if (hasEngine) {
    const w = await pool.query<{ engine_version: string; kind: string; n: string }>(
      `SELECT engine_version, kind, count(*) AS n FROM worlds GROUP BY 1, 2 ORDER BY 1, 2`);
    for (const r of w.rows) console.log(`[status] mondi ${r.kind} motore ${r.engine_version}: ${r.n}`);
  }
}
main().catch((e) => { console.error((e as Error).message); process.exitCode = 1; }).finally(() => pool.end());
