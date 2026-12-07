/** Crea un mondo 3.5.22 nuovo (snapshot del Balance corrente) in un database isolato. Uso: DATABASE_URL=… npx tsx scripts/m08/create-world.ts "NOME" */
import pg from 'pg';
import { v3522 } from '@olive/database';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const mondayUtc = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; };
const name = process.argv[2] ?? 'Mediterraneo 3.5.22 (sviluppo)';
void (async () => {
  const id = await v3522.createWorldV3522(pool, { name, epochAt: mondayUtc(new Date()), seed: `dev-${Date.now()}`, clockMode: 'virtual' });
  console.log(JSON.stringify({ worldId: id, name }));
  await pool.end();
})();
