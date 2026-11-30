import { assertWorldsOnCurrentBalance, CODE_ENGINE_VERSION, createPool, loadEnv, requireEnv } from '@olive/database';
import { systemClock } from '@olive/simulation';
import { Worker } from './worker';

export { Worker, defaultHandlers } from './worker';

if (import.meta.url === `file://${process.argv[1]}`) {
  loadEnv();
  const pool = createPool(requireEnv('DATABASE_URL'), 5);
  // M01-a: nessun aggiornamento automatico dei mondi all'avvio; il worker elabora solo i mondi del proprio motore.
  await assertWorldsOnCurrentBalance(pool);
  // I mondi pubblici usano sempre il clock di sistema: il clock virtuale esiste solo nei test.
  const worker = new Worker({
    pool,
    clock: systemClock,
    workerId: process.env.WORKER_ID ?? `worker-${process.pid}`,
    pollMs: Number(process.env.WORKER_POLL_MS ?? 1000),
    leaseSeconds: Number(process.env.WORKER_LEASE_SECONDS ?? 60),
    log: (m) => console.log(new Date().toISOString(), m),
  });
  worker.start();
  console.log(`[worker] avviato (${process.env.WORKER_ID ?? process.pid}), motore ${CODE_ENGINE_VERSION}`);
  const shutdown = async () => {
    console.log('[worker] arresto…');
    await worker.stop();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
