import { createPool } from '../db';
import { describeDatabaseUrl } from '../guards';
import { upgradeWorldsToCurrentBalance } from '../seed';
import { loadEnv, requireEnv } from './env';

/**
 * M01-a — Aggiornamento esplicito del catalogo dei mondi legacy alla versione del codice (ex automatico all'avvio).
 * Su database remoti richiede OLIVE_DB_AUTHORIZED=<nome database>.
 */
loadEnv();
const url = requireEnv('DATABASE_URL');
const t = describeDatabaseUrl(url);
console.log(`[upgrade-worlds] database «${t.database}» su ${t.host}${t.local ? ' (locale)' : ' (remoto)'}`);
const pool = createPool(url, 2);
upgradeWorldsToCurrentBalance(pool, (m) => console.log(`[upgrade-worlds] ${m}`))
  .then((n) => console.log(`[upgrade-worlds] ${n} mondi aggiornati`))
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => pool.end());
