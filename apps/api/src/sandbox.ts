/**
 * M12-A02 — Alpha sandbox: server locale per il playtest privato del motore 3.5.22 con pannello temporale.
 *
 * Stesso codice del gioco (buildApp, servizi, scheduler) con l'orologio virtuale persistito per mondo: il tempo avanza
 * solo dal pannello (passi o velocità 24×/168×/672×) e lo scheduler elabora in ordine tutti gli eventi intermedi, come
 * il worker. Nessuna durata normativa cambia. Ammesso solo con NODE_ENV ≠ production, ALLOW_VIRTUAL_CLOCK=true,
 * SANDBOX_TIME_CONTROL=true e database locale il cui nome termina in `_sandbox` o `_dev`; ascolta su 127.0.0.1.
 * Mai nei mondi multiplayer: non c'è nessun controllo temporale nell'API ordinaria (`index.ts`).
 *
 * Nuova partita e ripresa di una partita salvata: il mondo attivo è registrato in `sandbox_meta`; il cambio termina il
 * processo con codice 75 e `scripts/alpha/start.sh` lo riavvia sul nuovo mondo (ogni mondo conserva il suo istante).
 */
import { createPool, describeDatabaseUrl, drainDue, loadEnv, maybeOne, requireEnv, v3522, V3522_ENGINE_VERSION } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { clockModel, SANDBOX_SPEEDS, sandboxTarget, seasonPosition, type SandboxStep } from '@olive/simulation/v3522';
import { buildApp } from './app';
import { configFromEnv } from './config';
import { registerAlphaNpcRoutes } from './routes-alpha-npc';

loadEnv();
const env = process.env;
if (env.NODE_ENV === 'production') throw new Error('Sandbox vietata in produzione');
if (env.ALLOW_VIRTUAL_CLOCK !== 'true' || env.SANDBOX_TIME_CONTROL !== 'true') throw new Error('Sandbox: servono ALLOW_VIRTUAL_CLOCK=true e SANDBOX_TIME_CONTROL=true');
const url = requireEnv('DATABASE_URL'); const target = describeDatabaseUrl(url);
if (!target.local || !/_(sandbox|dev)$/.test(target.database)) throw new Error(`Sandbox rifiutata: ${target.host}/${target.database} non è un database locale *_sandbox o *_dev`);
// Clima: P0-01 sospeso. Il sandbox usa per default il seme sintetico di test (ammesso solo con orologio virtuale, provenienza
// dichiarata nell'interfaccia) perché senza clima non c'è raccolto; SANDBOX_CLIMATE=none lo disattiva.
const CLIMATE = (env.SANDBOX_CLIMATE ?? 'synthetic_test') as 'none' | 'synthetic_test';
if (!['none', 'synthetic_test'].includes(CLIMATE)) throw new Error('SANDBOX_CLIMATE: none o synthetic_test');
const RESTART = 75; const H = 3_600_000; const STEP_MS = 6 * H; const MAX_EVENTS_PER_STEP = 25_000;
const pool = createPool(url, 10);
await pool.query(`CREATE TABLE IF NOT EXISTS sandbox_meta (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
const meta = async <T>(k: string) => (await maybeOne<{ value: T }>(pool, 'SELECT value FROM sandbox_meta WHERE key = $1', [k]))?.value ?? null;
const setMeta = (k: string, v: unknown) => pool.query(`INSERT INTO sandbox_meta(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [k, JSON.stringify(v)]);
const mondayUtc = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; };
async function ensureWorld(name: string) {
  const w = await maybeOne<{ id: string; epoch_at: Date; engine_version: string }>(pool, 'SELECT id, epoch_at, engine_version FROM worlds WHERE name = $1', [name]);
  if (w) { if (w.engine_version !== V3522_ENGINE_VERSION) throw new Error(`Il mondo «${name}» non è 3.5.22`); return w; }
  const id = await v3522.createWorldV3522(pool, { name, epochAt: mondayUtc(new Date()), seed: `sandbox-${Date.now()}`, clockMode: 'virtual', climateMode: CLIMATE });
  return (await maybeOne<{ id: string; epoch_at: Date; engine_version: string }>(pool, 'SELECT id, epoch_at, engine_version FROM worlds WHERE id = $1', [id]))!;
}
const active = (await meta<{ name: string }>('active'))?.name ?? env.SANDBOX_WORLD ?? 'Alpha sandbox 1';
const world = await ensureWorld(active);
await setMeta('active', { name: active });
const saved = await meta<{ now: string }>(`clock:${world.id}`);
const clock = new VirtualClock(saved ? new Date(saved.now) : new Date(world.epoch_at.getTime() + 60_000), { allowVirtual: true });
const saveClock = () => setMeta(`clock:${world.id}`, { now: clock.now().toISOString(), world: active });
await saveClock();
const handlers = v3522.handlersV3522({});
const drainOpts = () => ({ workerId: 'sandbox', now: clock.now(), leaseSeconds: 600, maxEvents: MAX_EVENTS_PER_STEP, worldId: world.id, engineVersion: V3522_ENGINE_VERSION });
// Un solo drain per volta (comandi, passi e velocità condividono la coda).
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(f: () => Promise<T>) => { const p = chain.then(f, f); chain = p.catch(() => undefined); return p; };
const drainNow = () => serial(() => drainDue(pool, handlers, drainOpts()));
await drainNow();

const config = { ...configFromEnv({ ...env, API_ENGINE: '3.5.22', DEFAULT_WORLD_NAME: active }), host: '127.0.0.1', sessionTtlHours: 24 * 365 };
const { app } = await buildApp({ pool, clock, config, disableOutboxPolling: true });
const w = await v3522.loadWorldV3522(pool, world.id); const cm = clockModel(w.reg);
// M12-B01: mercato NPC sperimentale (P0-12 approvato solo per l'alpha; scenario da SANDBOX_NPC_SCENARIO, default «base»).
const npcEnabled = env.SANDBOX_NPC_MARKET !== 'false';
// M12-B03: parametri sperimentali di sensibilità (k, f, m, lambda, lambdaSemi) da SANDBOX_NPC_PARAMS (JSON); riferimento al
// consumo sperimentale della vendita diretta (DEC-251) attivo salvo SANDBOX_CREF=false
const npcOverride = env.SANDBOX_NPC_PARAMS ? JSON.parse(env.SANDBOX_NPC_PARAMS) as Record<string, number> : {};
if (npcEnabled) { const scen = env.SANDBOX_NPC_SCENARIO ?? 'm13_v1'; const p = await v3522.enableAlphaMarket(pool, world.id, scen, npcOverride); await pool.query(`UPDATE alpha_market_worlds SET params = params || $2::jsonb WHERE world_id = $1`, [world.id, JSON.stringify({ cref: env.SANDBOX_CREF === 'false' ? 0 : 1, b2b: env.SANDBOX_B2B === 'false' ? 0 : env.SANDBOX_B2B === 'true' || scen === 'b05_v1' || scen === 'b07_v1' || scen === 'b09_v1' || scen === 'b10_v1' || scen === 'm13_v1' ? 1 : 0 })]);
  console.log(`[sandbox] mercato NPC sperimentale: k=${p.k} f=${p.f} m=${p.m} λ=${p.lambda ?? 1} λ_semi=${p.lambdaSemi ?? 1} λ_NF=${p.lambdaNF ?? 0} bid sfuso −${(p.bulkBidDiscount ?? 0) * 100}% base fresco ${p.freshBasis ?? 'players'} offerta sfuso ${p.bulkOffer ? 'sì' : 'no'} diagonale ${p.intraDistrictBand ? 'prima fascia' : 'no'} privati acquisiti ${p.privateAcquisition ? 'sì' : 'no'} (${p.scenario}); riferimento al consumo sperimentale ${env.SANDBOX_CREF === 'false' ? 'disattivato' : 'attivo'}; ordini B2B DEC-253 e partenza nel distretto ${env.SANDBOX_B2B === 'false' ? 'disattivati' : env.SANDBOX_B2B === 'true' || scen === 'b05_v1' || scen === 'b07_v1' ? 'attivi' : 'disattivati (SANDBOX_B2B=true per attivarli)'}`); registerAlphaNpcRoutes(app, { pool, clock, worldId: world.id }); }

let busy = false; let speed: number | null = null;
let run: { from: string; target: string; current: string; events: number } | null = null;
let last: { from: string; to: string; label: string; events: number; seconds: number; dead: number; error: string | null } | null = null;
const nextEvent = () => maybeOne<{ type: string; execute_at: Date }>(pool, `SELECT type, execute_at FROM scheduled_events WHERE world_id = $1 AND status = 'pending' AND held_by IS NULL AND execute_at > $2 ORDER BY execute_at, priority, seq LIMIT 1`, [world.id, clock.now()]);
async function state() {
  const pos = seasonPosition(cm, world.epoch_at, clock.now()); const ne = await nextEvent();
  const targets = Object.fromEntries((['next_event', 'hour', 'day', 'phase', 'season'] as SandboxStep[]).map((s) => [s, sandboxTarget(s, { clock: cm, epoch: world.epoch_at, now: clock.now(), reg: w.reg, nextEventAt: ne?.execute_at ?? null })]));
  const worlds = (await pool.query<{ name: string; created_at: Date; now: string | null }>(`SELECT w.name, w.created_at, m.value->>'now' AS now FROM worlds w LEFT JOIN sandbox_meta m ON m.key = 'clock:' || w.id WHERE w.engine_version = $1 ORDER BY w.created_at`, [V3522_ENGINE_VERSION])).rows;
  return { sandbox: true, world: active, worlds: worlds.map((x) => ({ name: x.name, createdAt: x.created_at.toISOString(), now: x.now, active: x.name === active })),
    now: clock.now().toISOString(), epoch: world.epoch_at.toISOString(), season: pos.season, elapsedH: Number(pos.elapsedH.toFixed(2)), seasonRealH: cm.seasonSeconds / 3600,
    nextEvent: ne ? { type: ne.type, at: ne.execute_at.toISOString() } : null, climate: CLIMATE, npcMarket: npcEnabled, targets, speeds: SANDBOX_SPEEDS, speed, paused: speed === null, busy, run, last };
}
/** Avanza fino a `to` a passi di 6 ore: stessi eventi, stesso ordine del worker in tempo reale. */
async function advanceTo(to: Date, label: string) {
  const from = clock.now(); const t0 = Date.now(); let events = 0; let dead = 0; let error: string | null = null;
  run = { from: from.toISOString(), target: to.toISOString(), current: from.toISOString(), events: 0 };
  try {
    for (let t = from.getTime(); t < to.getTime();) {
      t = Math.min(to.getTime(), t + STEP_MS);
      clock.set(new Date(t));
      const r = await serial(() => drainDue(pool, handlers, drainOpts()));
      events += r.results.completed; dead += r.results.dead;
      run = { ...run, current: clock.now().toISOString(), events };
      if (r.processed >= MAX_EVENTS_PER_STEP) throw new Error(`troppi eventi in 6 ore di gioco (${r.processed}): avanzamento fermato`);
      await saveClock();
    }
  } catch (e) { error = e instanceof Error ? e.message : String(e); speed = null; }
  finally { await saveClock(); last = { from: from.toISOString(), to: clock.now().toISOString(), label, events, seconds: Math.round((Date.now() - t0) / 100) / 10, dead, error }; run = null; }
}
const err = (code: string, message: string) => ({ error: { code, message } });
app.get('/api/v1/sandbox', async () => state());
// Mentre il mondo avanza nessun comando di gioco lo modifica (letture libere).
app.addHook('onRequest', async (req, reply) => {
  if (busy && req.method !== 'GET' && !req.url.startsWith('/api/v1/sandbox') && !req.url.startsWith('/api/v1/auth')) return reply.code(409).send(err('RESOURCE_BUSY', 'Il mondo sta avanzando: attendi o metti in pausa'));
});
// Dopo un comando riuscito si elaborano gli eventi già dovuti all'istante corrente (come farebbe il worker), senza avanzare il tempo.
app.addHook('onResponse', async (req, reply) => {
  if (req.method !== 'GET' && reply.statusCode < 400 && !req.url.startsWith('/api/v1/sandbox')) await drainNow().catch((e) => console.error('[sandbox] drain', e));
});
app.post<{ Body: { step?: SandboxStep } }>('/api/v1/sandbox/advance', async (req, reply) => {
  if (busy || speed !== null) return reply.code(409).send(err('RESOURCE_BUSY', 'Metti in pausa o attendi la fine dell’avanzamento'));
  const step = req.body?.step;
  if (!step || !['next_event', 'hour', 'day', 'phase', 'season'].includes(step)) return reply.code(422).send(err('VALIDATION_ERROR', 'Passo non valido'));
  const ne = await nextEvent();
  const t = sandboxTarget(step, { clock: cm, epoch: world.epoch_at, now: clock.now(), reg: w.reg, nextEventAt: ne?.execute_at ?? null });
  if (!t) return reply.code(409).send(err('NO_EVENT', 'Nessun evento in coda'));
  busy = true;
  void advanceTo(t.at, t.label).finally(() => { busy = false; });
  return reply.code(202).send(await state());
});
// Velocità: ogni secondo reale avanza di `speed` secondi di gioco (24×, 168×, 672×).
let timer: NodeJS.Timeout | null = null;
app.post<{ Body: { speed?: number } }>('/api/v1/sandbox/play', async (req, reply) => {
  const s = Number(req.body?.speed);
  if (!(SANDBOX_SPEEDS as readonly number[]).includes(s)) return reply.code(422).send(err('VALIDATION_ERROR', `Velocità ammesse: ${SANDBOX_SPEEDS.join(', ')}×`));
  if (busy && speed === null) return reply.code(409).send(err('RESOURCE_BUSY', 'Avanzamento in corso'));
  speed = s;
  timer ??= setInterval(() => {
    if (speed === null || busy) return;
    busy = true;
    void advanceTo(new Date(clock.now().getTime() + speed * 1000), `${speed}×`).finally(() => { busy = false; });
  }, 1000);
  return state();
});
app.post('/api/v1/sandbox/pause', async () => { speed = null; if (timer) { clearInterval(timer); timer = null; } return state(); });
// Nuova partita (nuovo mondo) o ripresa di una partita salvata: conferma esplicita, poi riavvio sul mondo scelto.
app.post<{ Body: { name?: string; confirm?: string; resume?: boolean } }>('/api/v1/sandbox/world', async (req, reply) => {
  const name = (req.body?.name ?? '').trim();
  if (!/^[\p{L}\p{N} ._-]{3,60}$/u.test(name)) return reply.code(422).send(err('VALIDATION_ERROR', 'Nome del mondo non valido (3–60 caratteri)'));
  const exists = await maybeOne(pool, 'SELECT 1 FROM worlds WHERE name = $1 AND engine_version = $2', [name, V3522_ENGINE_VERSION]);
  if (req.body?.resume ? !exists : !!exists) return reply.code(409).send(err('VALIDATION_ERROR', req.body?.resume ? 'Mondo inesistente' : 'Esiste già un mondo con questo nome'));
  if (req.body?.confirm !== (req.body?.resume ? 'RIPRENDI' : 'NUOVA PARTITA')) return reply.code(422).send(err('CONFIRM_REQUIRED', req.body?.resume ? 'Scrivi RIPRENDI per confermare' : 'Scrivi NUOVA PARTITA per confermare'));
  speed = null; if (timer) clearInterval(timer);
  await chain; await saveClock(); await setMeta('active', { name });
  reply.code(202).send({ restarting: true, world: name });
  setTimeout(() => { void app.close().then(() => pool.end()).finally(() => process.exit(RESTART)); }, 200);
  return reply;
});
await app.listen({ host: config.host, port: config.port });
console.log(`[sandbox] mondo «${active}» · istante di gioco ${clock.now().toISOString()} · http://${config.host}:${config.port}`);
const shutdown = async () => { speed = null; await chain; await saveClock(); await app.close(); await pool.end(); process.exit(0); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
