import { createPool } from '../db';
import { migrate } from '../migrate';
import { describeDatabaseUrl } from '../guards';
import { loadEnv, requireEnv } from './env';

loadEnv();
const target = describeDatabaseUrl(requireEnv('DATABASE_URL'));
console.log(`[migrate] database «${target.database}» su ${target.host}${target.local ? ' (locale)' : ' (remoto: richiede OLIVE_DB_AUTHORIZED)'}`);
const pool = createPool(requireEnv('DATABASE_URL'), 2);
migrate(pool)
  .then((applied) => console.log(applied.length ? `[migrate] ${applied.length} migrazioni applicate` : '[migrate] schema aggiornato'))
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => pool.end());
