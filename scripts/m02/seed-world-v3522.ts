/**
 * M02 — Prepara un database LOCALE ISOLATO con un mondo del motore 3.5.22 per sviluppo e screenshot.
 * Salvaguardie M01-a: `migrate` rifiuta database remoti senza OLIVE_DB_AUTHORIZED; qui si rifiuta in più
 * qualunque host non locale. Mai Neon, mai produzione.
 *   DATABASE_URL=postgres://postgres@localhost:55432/olive_m02_dev pnpm tsx scripts/m02/seed-world-v3522.ts
 */
import { createPool, describeDatabaseUrl, migrate, requireEnv, v3522 } from '@olive/database';

async function main() {
  const url = requireEnv('DATABASE_URL');
  const info = describeDatabaseUrl(url);
  if (!info.local) throw new Error(`Rifiutato: ${info.host}/${info.database} non è un database locale (script di sviluppo M02).`);
  const name = process.env.DEFAULT_WORLD_NAME || 'Mediterraneo 3.5.22 (sviluppo)';
  const pool = createPool(url, 4);
  await migrate(pool, (m) => console.log(`[migrate] ${m}`));
  // Epoch: lunedì 00:00 UTC della settimana corrente (Master §2).
  const now = new Date();
  const epoch = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  epoch.setUTCDate(epoch.getUTCDate() - ((epoch.getUTCDay() + 6) % 7));
  const id = await v3522.createWorldV3522(pool, { name, epochAt: epoch, seed: 'm02-dev' });
  console.log(`[world] ${name} (${id}) epoch ${epoch.toISOString()}`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
