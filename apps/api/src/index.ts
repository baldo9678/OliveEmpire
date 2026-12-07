import { createPool, loadEnv, requireEnv } from '@olive/database';
import { offsetClock, systemClock } from '@olive/simulation';
import { buildApp } from './app';
import { configFromEnv } from './config';

export { buildApp } from './app';
export { configFromEnv } from './config';

if (import.meta.url === `file://${process.argv[1]}`) {
  loadEnv();
  const config = configFromEnv();
  const pool = createPool(requireEnv('DATABASE_URL'), 10);
  // L'API usa il clock di sistema: l'orologio del browser non ha effetti sul mondo. Offset solo per prove locali.
  const clock = config.clockOffsetH === null ? systemClock : offsetClock(config.clockOffsetH, { allowVirtual: true });
  if (config.clockOffsetH !== null) console.log(`[api] orologio di prova: sistema + ${config.clockOffsetH} h`);
  const { app } = await buildApp({ pool, clock, config });
  await app.listen({ host: config.host, port: config.port });
  console.log(`[api] in ascolto su http://${config.host}:${config.port}`);
  const shutdown = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
