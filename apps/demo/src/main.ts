/**
 * Olive Empire — demo a turni (locale, un solo comando).
 *
 * Lo stesso codice del gioco (API, motore, scheduler, interfaccia) con due differenze:
 * - il tempo di gioco è fermo e avanza solo quando il giocatore preme «Avanza»: lo scheduler
 *   elabora in ordine tutti gli eventi fino al nuovo istante, come farebbe il worker in tempo reale;
 * - PostgreSQL è incorporato (nessuna installazione): i dati vivono nella cartella `.demo`.
 *
 * Mai su mondi pubblici: il clock virtuale è ammesso solo qui, con NODE_ENV diverso da production.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import EmbeddedPostgres from 'embedded-postgres';
import { buildApp, configFromEnv } from '@olive/api';
import { assertMayResetSchema, assertWorldsOnCurrentBalance, createPool, drainDue, ensureWorld, migrate, migrationStatus, requeueOrphanedEvents, seasonHandlers, simulationHandlers, upgradeWorldsToCurrentBalance } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { BALANCE_VERSION, balanceConfigHash } from '@olive/balance';

// Render (e simili) impostano NODE_ENV=production da soli: la demo ospitata è ammessa solo con consenso
// esplicito (DEMO_ALLOW_HOSTED=true, già nel blueprint; su Render basta la variabile RENDER che imposta lui) e su un database proprio, mai su un mondo pubblico.
if (process.env.NODE_ENV === 'production') {
  if (process.env.DEMO_ALLOW_HOSTED !== 'true' && process.env.RENDER !== 'true') throw new Error('La demo non gira in produzione (per la demo ospitata imposta DEMO_ALLOW_HOSTED=true)');
  process.env.NODE_ENV = 'development';
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const DATA = resolve(process.env.DEMO_DIR ?? join(ROOT, '.demo'));
const WEB_DIST = join(ROOT, 'apps/web/dist');
/**
 * Due modi: locale (PostgreSQL incorporato nella cartella `.demo`) oppure ospitato (Render o simili):
 * con DATABASE_URL usa un PostgreSQL esterno (es. Neon) e ascolta su PORT da tutte le interfacce.
 */
const EXTERNAL_DB = process.env.DATABASE_URL;
const PORT = Number(process.env.DEMO_PORT ?? process.env.PORT ?? 4000);
const HOST = process.env.DEMO_HOST ?? (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const PUBLIC_URL = process.env.PUBLIC_URL ?? process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${PORT}`;
const PG_PORT = Number(process.env.DEMO_PG_PORT ?? 54329);
const WORLD = 'Demo Mediterraneo';
const CLOCK_FILE = join(DATA, 'clock.json');
const DAY = 86_400_000;
/** Passi consentiti: al massimo una settimana (un'annata intera) per richiesta. */
const MAX_ADVANCE_MS = 7 * DAY + 60_000;
/** Timeout delle istruzioni e delle risposte del database nella demo (ms). */
const DEMO_POOL = { statementTimeoutMs: 120_000, queryTimeoutMs: 180_000 };
/** Un passo di 6 ore elabora poche centinaia di eventi: oltre questa soglia c'è un ciclo di eventi, non lavoro. */
const MAX_EVENTS_PER_STEP = 25_000;

// Prima di toccare i dati: se c'è già una demo accesa (per esempio quella avviata all'apertura del
// Codespace) non si cancella nulla sotto i suoi piedi.
await assertPortFree(PORT);

const CATALOG_FILE = join(DATA, 'catalog.json');
let reset = process.argv.includes('--reset');
// M01-a: l'aggiornamento del catalogo dei mondi è esplicito (flag), mai automatico all'avvio.
const upgradeWorlds = process.argv.includes('--upgrade-worlds');
if (!EXTERNAL_DB) {
// v3.5.1: nessun reset dei progressi. Un catalogo cambiato non cancella la partita; dal M01-a il mondo passa alla
// nuova versione solo con --upgrade-worlds (upgradeWorldsToCurrentBalance). Si riparte da zero solo con --reset esplicito.
if (reset && existsSync(DATA)) {
  await stopStalePostgres(join(DATA, 'pg'));
  rmSync(DATA, { recursive: true, force: true });
}
mkdirSync(DATA, { recursive: true });
writeFileSync(CATALOG_FILE, JSON.stringify({ version: BALANCE_VERSION, hash: balanceConfigHash() }));
// Da root PostgreSQL gira con un utente dedicato: la cartella dei dati deve essergli accessibile.
if (process.getuid?.() === 0) chmodSync(DATA, 0o777);
}

if (!existsSync(join(WEB_DIST, 'index.html'))) {
  console.error('[demo] Interfaccia non compilata: esegui prima `pnpm build:web` (lo fa già `pnpm demo`).');
  process.exit(1);
}

// ---------------------------------------------------------------- database
let pg: EmbeddedPostgres | null = null;
let pool: ReturnType<typeof createPool>;
if (EXTERNAL_DB) {
  // Database remoto: una connessione persa in silenzio (Neon in pausa, proxy) diventa un errore, mai un'attesa infinita.
  pool = createPool(EXTERNAL_DB, 5, DEMO_POOL);
  await pool.query('CREATE TABLE IF NOT EXISTS demo_meta (key text PRIMARY KEY, value jsonb NOT NULL)');
  if (reset) {
    // M01-a: su un database esterno il reset richiede OLIVE_DB_AUTHORIZED e OLIVE_DB_RESET_AUTHORIZED.
    assertMayResetSchema(EXTERNAL_DB);
    console.log('[demo] Ripartenza richiesta esplicitamente (--reset): la partita di prova riparte da zero.');
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await pool.query('CREATE TABLE demo_meta (key text PRIMARY KEY, value jsonb NOT NULL)');
  }
  await pool.query(`INSERT INTO demo_meta(key, value) VALUES ('catalog', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ version: BALANCE_VERSION, hash: balanceConfigHash() })]);
} else {
  const pgDir = join(DATA, 'pg');
  const firstRun = !existsSync(join(pgDir, 'PG_VERSION'));
  pg = new EmbeddedPostgres({ databaseDir: pgDir, user: 'postgres', password: 'demo', port: PG_PORT, persistent: true, onLog: () => undefined,
    // Dati di prova: commit asincrono (al peggio si perde l'ultimo istante prima di un crash, mai la coerenza).
    postgresFlags: ['-c', 'synchronous_commit=off', '-c', 'shared_buffers=128MB'] });
  await stopStalePostgres(pgDir);
  if (firstRun) {
    console.log('[demo] Preparo il database (solo la prima volta)…');
    await pg.initialise();
  }
  await pg.start();
  if (firstRun) await pg.createDatabase('olive_demo');
  pool = createPool(`postgres://postgres:demo@127.0.0.1:${PG_PORT}/olive_demo`, 5, DEMO_POOL);
  await pool.query('CREATE TABLE IF NOT EXISTS demo_meta (key text PRIMARY KEY, value jsonb NOT NULL)');
}
// M01-a: si migra solo se ci sono migrazioni in sospeso; su un database esterno serve OLIVE_DB_AUTHORIZED
// (la guardia di migrate() rifiuta altrimenti, con un messaggio che nomina il database).
{
  const st = await migrationStatus(pool);
  if (st.modified.length) throw new Error(`[demo] Migrazioni applicate modificate: ${st.modified.join(', ')}`);
  if (st.pending.length) {
    console.log(`[demo] Migrazioni in sospeso: ${st.pending.join(', ')}`);
    await migrate(pool, (m) => console.log(`[demo] ${m}`));
  }
}
// Una sola demo per database: gli eventi rimasti «in esecuzione» sono di una simulazione interrotta (riavvio di
// Render, sospensione, chiusura brusca). Il loro lease scade solo a un istante di gioco futuro: tornano subito in coda,
// altrimenti fermano le barriere (chiusura/apertura dell'annata) e il tempo sembra bloccato.
{
  const n = await requeueOrphanedEvents(pool);
  if (n) console.log(`[demo] ${n} eventi di una simulazione interrotta rimessi in coda.`);
}

// ---------------------------------------------------------------- mondo e tempo di gioco
// L'annata 1 si apre il lunedì 00:00 UTC della settimana corrente; il tempo di gioco parte da lì.
const epoch = mondayUtc(new Date());
// L'istante di gioco è salvato nel database (sopravvive ai riavvii anche dove il disco non è persistente).
const savedDb = (await pool.query<{ value: { now: string; epoch: string } }>(`SELECT value FROM demo_meta WHERE key = 'clock'`)).rows[0]?.value;
const saved = savedDb ?? (!EXTERNAL_DB && existsSync(CLOCK_FILE) ? JSON.parse(readFileSync(CLOCK_FILE, 'utf8')) as { now: string; epoch: string } : null);
const worldEpoch = saved ? new Date(saved.epoch) : epoch;
await ensureWorld(pool, { name: WORLD, epochAt: worldEpoch, seed: `demo-${worldEpoch.toISOString().slice(0, 10)}`, now: worldEpoch, clockMode: 'virtual' });
// Catalogo cambiato dopo un aggiornamento del codice: con --upgrade-worlds il mondo passa alla nuova versione, partita conservata;
// senza flag l'avvio si ferma con un messaggio esplicito (M01-a).
if (upgradeWorlds) await upgradeWorldsToCurrentBalance(pool, (m) => console.log(`[demo] ${m}`));
await assertWorldsOnCurrentBalance(pool);
const clock = new VirtualClock(saved ? new Date(saved.now) : new Date(worldEpoch.getTime() + 60_000), { allowVirtual: true });
const saveClock = async () => {
  await pool.query(`INSERT INTO demo_meta(key, value) VALUES ('clock', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ now: clock.now().toISOString(), epoch: worldEpoch.toISOString() })]);
};
await saveClock();

const baseHandlers = { ...seasonHandlers, ...simulationHandlers } as Record<string, (...a: never[]) => Promise<unknown>>;
// DEMO_PROFILE=1: tempo cumulato per tipo di evento, stampato dopo ogni avanzamento.
const profile: Record<string, { n: number; ms: number }> = {};
const handlers = (process.env.DEMO_PROFILE ? Object.fromEntries(Object.entries(baseHandlers).map(([k, f]) => [k, async (...a: never[]) => {
  const t = performance.now();
  try { return await f(...a); } finally { const p = (profile[k] ??= { n: 0, ms: 0 }); p.n++; p.ms += performance.now() - t; }
}])) : baseHandlers) as typeof seasonHandlers & typeof simulationHandlers;
// Eventi già dovuti all'istante salvato (per esempio l'apertura dell'annata alla prima partenza).
await drainDue(pool, handlers, { workerId: 'demo', now: clock.now(), leaseSeconds: 600, maxEvents: 1_000_000 });

// ---------------------------------------------------------------- server
const config = { ...configFromEnv({ NODE_ENV: 'development' }), port: PORT, host: HOST, defaultWorldName: WORLD, webOrigin: PUBLIC_URL, sessionTtlHours: 24 * 365 };
// Niente diffusione in tempo reale: dopo ogni avanzamento l'interfaccia ricarica lo stato dal server.
const { app } = await buildApp({ pool, clock, config, disableOutboxPolling: true });

// L'avanzamento gira in background: la richiesta torna subito e l'interfaccia segue l'avanzamento con GET /demo.
// Così una simulazione lunga (database remoto, molti eventi) non viene interrotta dai timeout del browser o del proxy.
let busy = false;
let run: { from: string; target: string; current: string; events: number; startedAt: number } | null = null;
let last: { from: string; to: string; events: number; seconds: number; error: string | null } | null = null;
const demoState = () => ({ demo: true, now: clock.now().toISOString(), epoch: worldEpoch.toISOString(), busy, run, last });
app.get('/api/v1/demo', async () => demoState());
// Mentre il mondo avanza nessun comando può modificarlo (le letture restano libere).
app.addHook('onRequest', async (req, reply) => {
  if (busy && req.method !== 'GET' && !req.url.startsWith('/api/v1/demo') && !req.url.startsWith('/api/v1/auth')) {
    return reply.code(409).send({ error: { code: 'RESOURCE_BUSY', message: 'Il mondo sta avanzando: attendi la fine della simulazione' } });
  }
});

async function runAdvance(from: Date, target: Date) {
  const t0 = Date.now();
  let processed = 0;
  let error: string | null = null;
  run = { from: from.toISOString(), target: target.toISOString(), current: from.toISOString(), events: 0, startedAt: t0 };
  try {
    // A passi di 6 ore: stessa sequenza cronologica del worker, memoria contenuta.
    for (let t = from.getTime(); t < target.getTime();) {
      t = Math.min(target.getTime(), t + 6 * 3600_000);
      clock.set(new Date(t));
      const r = await drainDue(pool, handlers, { workerId: 'demo', now: clock.now(), leaseSeconds: 600, maxEvents: MAX_EVENTS_PER_STEP });
      processed += r.results.completed;
      run = { ...run, current: clock.now().toISOString(), events: processed };
      if (r.results.dead > 0) console.warn(`[demo] ${r.results.dead} eventi falliti: vedi scheduler_failures`);
      if (r.processed >= MAX_EVENTS_PER_STEP) {
        // Ciclo di eventi: si ferma con un messaggio leggibile invece di girare all'infinito.
        const top = (await pool.query<{ type: string; n: string }>(`SELECT type, count(*)::text AS n FROM scheduled_events WHERE status = 'completed'
          AND execute_at > $1 AND execute_at <= $2 GROUP BY 1 ORDER BY 2 DESC LIMIT 3`, [new Date(t - 6 * 3600_000), clock.now()])).rows;
        throw new Error(`troppi eventi in 6 ore di gioco (${r.processed}): ${top.map((x) => `${x.type} ${x.n}`).join(', ')}`);
      }
      await saveClock();
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    console.error('[demo] avanzamento interrotto', e);
  } finally {
    await saveClock().catch((e) => console.error('[demo] salvataggio dell’istante di gioco non riuscito', e));
    last = { from: from.toISOString(), to: clock.now().toISOString(), events: processed, seconds: Math.round((Date.now() - t0) / 100) / 10, error };
    run = null;
    busy = false;
    if (process.env.DEMO_PROFILE) console.log('[demo] profilo', JSON.stringify(Object.fromEntries(Object.entries(profile).map(([k, v]) => [k, `${v.n}× ${Math.round(v.ms / v.n)} ms`]))));
  }
}

app.post<{ Body: { minutes?: number; until?: string } }>('/api/v1/demo/advance', async (req, reply) => {
  if (busy) return reply.code(409).send({ error: { code: 'RESOURCE_BUSY', message: 'Simulazione già in corso: attendi che finisca' } });
  const from = clock.now();
  let target: Date;
  if (req.body?.until) {
    target = new Date(req.body.until);
    if (Number.isNaN(target.getTime())) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Istante non valido' } });
  } else {
    const minutes = Number(req.body?.minutes);
    if (!(minutes > 0)) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Indica di quanti minuti avanzare' } });
    target = new Date(from.getTime() + minutes * 60_000);
  }
  if (target.getTime() <= from.getTime()) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Quell’istante è già passato: ricarica la pagina e riprova' } });
  if (target.getTime() - from.getTime() > MAX_ADVANCE_MS) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Al massimo un’annata (7 giorni) per volta' } });
  busy = true;
  void runAdvance(from, target);
  return reply.code(202).send(demoState());
});

// Solo demo: attiva o disattiva il premium dell'account (calendario a 14 giorni) senza un fornitore di pagamenti.
app.post<{ Body: { premium?: boolean } }>('/api/v1/demo/premium', async (req, reply) => {
  const user = (req as unknown as { user?: { id: string } }).user;
  if (!user) return reply.code(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Accedi prima' } });
  const now = clock.now();
  await pool.query(`UPDATE subscriptions SET valid_until = $2 WHERE user_id = $1 AND (valid_until IS NULL OR valid_until > $2)`, [user.id, now]);
  if (req.body?.premium) await pool.query(`INSERT INTO subscriptions(user_id, plan, valid_from, provider_ref) VALUES ($1, 'premium', $2, 'demo')`, [user.id, new Date(now.getTime() - 1000)]);
  return { premium: !!req.body?.premium };
});

await app.register(fastifyStatic, { root: WEB_DIST, wildcard: false });
app.setNotFoundHandler((req, reply) => {
  if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Risorsa inesistente' } });
});

await app.listen({ host: HOST, port: PORT });
console.log('');
console.log('  Olive Empire — demo a turni');
console.log(`  Apri ${PUBLIC_URL} nel browser e registrati${EXTERNAL_DB ? '' : ' (l\'account resta in questa cartella)'}.`);
console.log(`  Tempo di gioco: ${clock.now().toISOString().replace('T', ' ').slice(0, 16)} UTC. Avanza con la barra in alto.`);
console.log('  Per ricominciare da zero: pnpm demo:reset. Per uscire: Ctrl+C.');
console.log('');

const shutdown = async () => {
  await app.close().catch(() => undefined);
  await pool.end().catch(() => undefined);
  await pg?.stop().catch(() => undefined);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

function mondayUtc(d: Date): Date {
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
}

function assertPortFree(port: number): Promise<void> {
  return new Promise((ok) => {
    const s = createServer();
    s.once('error', async () => {
      let ours = false;
      try { ours = (await (await fetch(`http://127.0.0.1:${port}/api/v1/demo`)).json() as { demo?: boolean }).demo === true; } catch { /* non è la demo */ }
      console.error(ours
        ? `[demo] C'è già una demo accesa sulla porta ${port} (di solito quella partita all'apertura del Codespace).\n` +
          '       Chiudila con Ctrl+C nel suo terminale, oppure esegui: pnpm demo:stop — poi di nuovo: pnpm demo'
        : `[demo] La porta ${port} è occupata da un altro programma: chiudilo o avvia con DEMO_PORT=4100 pnpm demo.`);
      process.exit(1);
    });
    s.once('listening', () => s.close(() => ok()));
    s.listen(port, HOST);
  });
}

/** Un database rimasto acceso da una chiusura brusca (terminale chiuso senza Ctrl+C) viene fermato prima di ripartire. */
async function stopStalePostgres(dir: string): Promise<void> {
  const pidFile = join(dir, 'postmaster.pid');
  if (!existsSync(pidFile)) return;
  const pid = Number(readFileSync(pidFile, 'utf8').split('\n')[0]);
  if (pid > 0) {
    try { process.kill(pid, 'SIGINT'); } catch { /* processo già terminato */ }
  }
  for (let i = 0; i < 50 && existsSync(pidFile); i++) {
    try { if (pid > 0) process.kill(pid, 0); } catch { break; }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (existsSync(pidFile)) rmSync(pidFile, { force: true });
}
