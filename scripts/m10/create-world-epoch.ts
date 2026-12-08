/** Crea un mondo 3.5.22 con epoch fisso al 30/11/2026 per le regressioni con fixture retrodatate. Uso: DATABASE_URL=… npx tsx scripts/m10/create-world-epoch.ts "NOME" (solo DB locali di sviluppo). */
import pg from 'pg';
import { v3522 } from '@olive/database';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
void (async () => {
  const x = new Date(Date.UTC(2026, 10, 30)); // lunedì 30/11/2026: epoch anteriore alle retrodatazioni delle fixture M04–M06
  const id = await v3522.createWorldV3522(pool, { name: process.argv[2]!, epochAt: x, seed: `dev-${Date.now()}`, clockMode: 'virtual' });
  console.log(JSON.stringify({ worldId: id, epoch: x.toISOString() })); await pool.end();
})();
