import { assertWorldsOnCurrentBalance, CODE_ENGINE_VERSION, V3522_ENGINE_VERSION, createPool, loadEnv, requireEnv, v3522 } from '@olive/database';
import { systemClock } from '@olive/simulation';
import { Worker } from './worker';

export { Worker, defaultHandlers } from './worker';

if (import.meta.url === `file://${process.argv[1]}`) {
  loadEnv();
  const pool = createPool(requireEnv('DATABASE_URL'), 5);
  // M01-a: nessun aggiornamento automatico dei mondi all'avvio; il worker elabora solo i mondi del proprio motore.
  // M01: WORKER_ENGINE=3.5.22 avvia un worker del nuovo motore (annate e job; i tipi di job arrivano con M03/M04).
  const engine = process.env.WORKER_ENGINE === V3522_ENGINE_VERSION ? V3522_ENGINE_VERSION : CODE_ENGINE_VERSION;
  if (engine === CODE_ENGINE_VERSION) await assertWorldsOnCurrentBalance(pool);
  // I mondi pubblici usano sempre il clock di sistema: il clock virtuale esiste solo nei test.
  const worker = new Worker({
    pool,
    clock: systemClock,
    workerId: process.env.WORKER_ID ?? `worker-${process.pid}`,
    pollMs: Number(process.env.WORKER_POLL_MS ?? 1000),
    leaseSeconds: Number(process.env.WORKER_LEASE_SECONDS ?? 60),
    ...(engine === V3522_ENGINE_VERSION ? { engineVersion: engine, handlers: v3522.handlersV3522() } : {}),
    log: (m) => console.log(new Date().toISOString(), m),
  });
  worker.start();
  console.log(`[worker] avviato (${process.env.WORKER_ID ?? process.pid}), motore ${engine}`);
  const shutdown = async () => {
    console.log('[worker] arresto…');
    await worker.stop();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
