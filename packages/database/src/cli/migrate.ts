import { createPool } from '../db';
import { migrate } from '../migrate';
import { loadEnv, requireEnv } from './env';

loadEnv();
const pool = createPool(requireEnv('DATABASE_URL'), 2);
migrate(pool)
  .then((applied) => console.log(applied.length ? `[migrate] ${applied.length} migrazioni applicate` : '[migrate] schema aggiornato'))
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => pool.end());
