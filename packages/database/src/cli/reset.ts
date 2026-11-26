import { createPool } from '../db';
import { migrate, resetSchema } from '../migrate';
import { loadEnv, requireEnv } from './env';

loadEnv();
const pool = createPool(requireEnv('DATABASE_URL'), 2);
resetSchema(pool)
  .then(() => migrate(pool))
  .then(() => console.log('[reset] schema ricreato; eseguire pnpm db:seed'))
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => pool.end());
