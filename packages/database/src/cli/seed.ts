import { mondayUtcOnOrBefore, systemClock } from '@olive/simulation';
import { createPool } from '../db';
import { ensureWorld, seedCatalog } from '../seed';
import { assertMayWriteSchema } from '../guards';
import { loadEnv, requireEnv } from './env';

loadEnv();
// M01-a: seed su database remoto solo con OLIVE_DB_AUTHORIZED=<nome database>.
assertMayWriteSchema(requireEnv('DATABASE_URL'), 'Seed');
const pool = createPool(requireEnv('DATABASE_URL'), 2);
async function main() {
  const bv = await seedCatalog(pool);
  console.log(`[seed] catalogo di bilanciamento pronto (${bv})`);
  const now = systemClock.now();
  const epoch = process.env.DEFAULT_WORLD_EPOCH ? new Date(process.env.DEFAULT_WORLD_EPOCH) : mondayUtcOnOrBefore(now);
  const name = process.env.DEFAULT_WORLD_NAME || 'Mediterraneo I';
  const worldId = await ensureWorld(pool, { name, epochAt: epoch, seed: `world:${name}`, now });
  console.log(`[seed] mondo "${name}" pronto (${worldId}), epoch ${epoch.toISOString()}`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
