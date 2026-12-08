import { AsyncLocalStorage } from 'node:async_hooks';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import {
  accountBalances, assertMember, authenticate, companyForUser, createInitialCompany, getCompany,
  assertWorldsOnCurrentBalance, getWorldByName, journal, landQuotes, login, logout, many, reconcile, registerUser, runIdempotent,
  schedulerStats, withTx, worldState, v3522, type Pool,
  tutorialScope, tutorialStatus, startTutorial, advanceTutorial, closeTutorial, completeLesson, skipLesson, encyclopedia, contextualGuide, seasonHandlers, simulationHandlers,
} from '@olive/database';
import {
  CreateCompanyRequest, DomainError, LandQuoteQuery, LoginRequest, RegisterRequest, TutorialAdvanceSchema, TutorialStartSchema,
  type ApiErrorBody, type UserDto,
} from '@olive/shared';
import type { Clock } from '@olive/simulation';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { ApiConfig } from './config';
import { OutboxHub } from './outbox-hub';
import { registerFarmRoutes } from './routes-farm';
import { registerIndustryRoutes } from './routes-industry';
import { registerCommerceRoutes } from './routes-commerce';
import { registerV3522Routes } from './routes-v3522';

export const SESSION_COOKIE = 'oe_session';
/** Header con cui il client chiede di operare nel proprio tutorial isolato (v3.5.1 §11). */
export const SCOPE_HEADER = 'x-olive-scope';

declare module 'fastify' {
  interface FastifyRequest {
    user: UserDto | null;
    sessionToken: string | null;
    olScope: { worldId: string; now: Date; tutorial: true } | null;
  }
}

export interface AppDeps {
  pool: Pool;
  clock: Clock;
  config: ApiConfig;
  /** Disattiva il polling dell'outbox (test). */
  disableOutboxPolling?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  hub: OutboxHub;
  worldId: string;
}

export async function buildApp(deps: AppDeps): Promise<BuiltApp> {
  const { pool, clock, config } = deps;
  const app = Fastify({ logger: config.production ? { level: 'info' } : false, trustProxy: true });

  // M01-a: nessun aggiornamento automatico del catalogo dei mondi all'avvio (solo `pnpm db:upgrade-worlds`).
  // Se un mondo legacy è su un catalogo diverso dal codice, l'avvio si ferma con un messaggio esplicito.
  await assertWorldsOnCurrentBalance(pool);
  const world = await getWorldByName(pool, config.defaultWorldName);
  if (!world) throw new Error(`Mondo "${config.defaultWorldName}" inesistente: eseguire pnpm db:seed`);
  if (world.engine_version !== config.engine) {
    throw new Error(`Il mondo "${world.name}" appartiene al motore ${world.engine_version}: questa API serve solo il motore ${config.engine}`);
  }
  const worldId = world.id;
  /**
   * Scope della richiesta (v3.5.1 §11): mondo pubblico, oppure il mondo isolato del tutorial dell'utente con
   * il suo clock virtuale. Stesso motore e stesse rotte: cambiano solo mondo e istante logico.
   */
  const scope = new AsyncLocalStorage<{ worldId: string; now: Date; tutorial: true }>();
  const W = () => scope.getStore()?.worldId ?? worldId;
  const scopedClock: Clock = { now: () => scope.getStore()?.now ?? clock.now() };
  const handlers = { ...seasonHandlers, ...simulationHandlers };

  await app.register(cookie);
  await app.register(cors, { origin: config.webOrigin, credentials: true });
  await app.register(websocket);

  const hub = new OutboxHub(pool, worldId);
  if (!deps.disableOutboxPolling) hub.start();
  app.addHook('onClose', async () => hub.stop());

  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);
  app.decorateRequest('olScope', null);

  // Autenticazione verificata server-side a ogni richiesta (cookie httpOnly o Bearer).
  app.addHook('onRequest', async (req) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies[SESSION_COOKIE];
    if (token) {
      req.user = await authenticate(pool, token, clock.now());
      req.sessionToken = req.user ? token : null;
      // M11-S01 (3.5.22.13, consortium.board_inactivity_activity): solo i comandi espliciti dell'utente contano come accesso
      // effettivo; letture GET (polling, refresh in background) mai. La presenza esplicita passa da POST /api/v1/presence.
      if (req.user && v3522.isUserCommand(req.method)) await v3522.touchUserActivity(pool, req.user.id, clock.now());
    }
    if (req.headers[SCOPE_HEADER] === 'tutorial' && !req.url.startsWith('/api/v1/tutorial') && req.user) {
      const t = await tutorialScope(pool, req.user.id, clock.now());
      if (!t) throw new DomainError('NOT_FOUND', 'Nessun tutorial attivo: avvia un percorso o torna al mondo pubblico');
      req.olScope = { worldId: t.worldId, now: t.now, tutorial: true };
    }
  });
  // Il resto del ciclo della richiesta (hook successivi e handler) gira dentro lo scope: callback esplicita,
  // così il contesto asincrono si propaga con certezza.
  app.addHook('preHandler', (req, _reply, done) => {
    if (req.olScope) scope.run(req.olScope, done);
    else done();
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof DomainError) {
      return reply.status(err.httpStatus).send({ error: { code: err.code, message: err.message, details: err.details } } satisfies ApiErrorBody);
    }
    if (err instanceof ZodError) {
      return reply.status(422).send({
        error: { code: 'VALIDATION_ERROR', message: 'Dati non validi', details: { issues: err.issues } },
      } satisfies ApiErrorBody);
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.status(status).send({ error: { code: 'VALIDATION_ERROR', message: (err as Error).message } } satisfies ApiErrorBody);
    }
    req.log.error(err);
    if (!config.production) console.error(err);
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Errore interno' } } satisfies ApiErrorBody);
  });

  const requireUser = (req: FastifyRequest): UserDto => {
    if (!req.user) throw new DomainError('UNAUTHENTICATED', 'Autenticazione richiesta');
    return req.user;
  };
  const idempotencyKey = (req: FastifyRequest): string => {
    const k = req.headers['idempotency-key'];
    if (typeof k !== 'string' || k.length < 8 || k.length > 128) {
      throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key (8–128 caratteri) obbligatorio per i comandi');
    }
    return k;
  };
  const setSessionCookie = (reply: FastifyReply, token: string, expiresAt: Date) =>
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/', expires: expiresAt,
    });

  // ------------------------------------------------------------------ sistema
  app.get('/api/v1/health', async () => {
    const now = clock.now();
    await pool.query('SELECT 1');
    return { status: 'ok', engine: config.engine, serverNow: now.toISOString(), scheduler: await schedulerStats(pool, now) };
  });

  // ------------------------------------------------------------------ auth
  app.post('/api/v1/auth/register', async (req, reply) => {
    const body = RegisterRequest.parse(req.body);
    const user = await registerUser(pool, body, clock.now());
    const s = await login(pool, { email: body.email, password: body.password, userAgent: req.headers['user-agent'], ip: req.ip },
      { now: clock.now(), ttlHours: config.sessionTtlHours });
    await v3522.touchUserActivity(pool, user.id, clock.now());
    setSessionCookie(reply, s.token, s.expiresAt);
    return reply.status(201).send({ user, token: s.token });
  });

  app.post('/api/v1/auth/login', async (req, reply) => {
    const body = LoginRequest.parse(req.body);
    const s = await login(pool, { ...body, userAgent: req.headers['user-agent'], ip: req.ip },
      { now: clock.now(), ttlHours: config.sessionTtlHours });
    await v3522.touchUserActivity(pool, s.user.id, clock.now()); // login: accesso effettivo autenticato
    setSessionCookie(reply, s.token, s.expiresAt);
    return { user: s.user, token: s.token };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    if (req.sessionToken) await logout(pool, req.sessionToken, clock.now());
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // Motore 3.5.22 (M02): rotte proprie; nessuna rotta legacy (agricoltura, industria, mercato, tutorial legacy, live) è registrata.
  if (config.engine === '3.5.22') {
    registerV3522Routes(app, { pool, clock, worldId, requireUser });
    return { app, hub, worldId };
  }

  app.get('/api/v1/me', async (req) => {
    const user = requireUser(req);
    return { user, company: await companyForUser(pool, W(), user.id), worldId: W(), tutorial: !!scope.getStore() };
  });

  // ------------------------------------------------------------------ mondo e cataloghi
  app.get('/api/v1/world/state', async () => ({ ...(await worldState(pool, W(), scopedClock.now())), tutorial: !!scope.getStore() }));

  app.get('/api/v1/catalog/land', async (req) => {
    requireUser(req);
    const q = LandQuoteQuery.parse(req.query);
    return { quotes: await landQuotes(pool, W(), q.regionCode, q.hectares) };
  });

  // ------------------------------------------------------------------ aziende
  app.post('/api/v1/companies', async (req, reply) => {
    const user = requireUser(req);
    if (scope.getStore()) throw new DomainError('FORBIDDEN', 'Nel tutorial l’azienda didattica esiste già');
    const key = idempotencyKey(req);
    const body = CreateCompanyRequest.parse(req.body);
    const result = await withTx(pool, (tx) =>
      runIdempotent(tx, { actorId: user.id, command: 'company.create', key, body }, async () => ({
        statusCode: 201,
        body: await createInitialCompany(tx, { worldId, userId: user.id, name: body.name, ...(body.regionCode !== undefined ? { regionCode: body.regionCode } : {}), ...(body.cultivarCode !== undefined ? { cultivarCode: body.cultivarCode } : {}), now: clock.now() }),
      })),
    );
    if (result.replayed) reply.header('Idempotent-Replayed', 'true');
    // Il saldo è sempre letto fresco: la risposta memorizzata non deve mostrare cassa obsoleta.
    const fresh = await getCompany(pool, (result.body as { id: string }).id);
    return reply.status(result.statusCode).send(fresh);
  });

  const companyRoute = async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const user = requireUser(req);
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw new DomainError('NOT_FOUND', 'Azienda inesistente');
    await assertMember(pool, req.params.id, user.id);
    return req.params.id;
  };

  app.get<{ Params: { id: string } }>('/api/v1/companies/:id', async (req) => getCompany(pool, await companyRoute(req)));
  app.get<{ Params: { id: string } }>('/api/v1/companies/:id/accounts', async (req) => ({
    accounts: await accountBalances(pool, await companyRoute(req)),
  }));
  app.get<{ Params: { id: string } }>('/api/v1/companies/:id/journal', async (req) => ({
    entries: await journal(pool, await companyRoute(req)),
  }));
  app.get<{ Params: { id: string } }>('/api/v1/companies/:id/reconciliation', async (req) => reconcile(pool, await companyRoute(req)));
  app.get<{ Params: { id: string } }>('/api/v1/companies/:id/notifications', async (req) => {
    const id = await companyRoute(req);
    return {
      notifications: await many(pool,
        `SELECT id, type, message, payload, created_at AS "createdAt", read_at AS "readAt"
           FROM notifications WHERE company_id = $1 ORDER BY created_at DESC LIMIT 50`, [id]),
    };
  });

  registerFarmRoutes(app, { pool, clock: scopedClock, world: W });
  registerIndustryRoutes(app, { pool, clock: scopedClock, world: W });
  registerCommerceRoutes(app, { pool, clock: scopedClock, world: W });

  // ------------------------------------------------------------------ tutorial (v3.5.1 §11) ed enciclopedia (§11.7)
  // Le rotte del tutorial usano sempre il tempo reale: gestiscono la sessione, non il mondo di gioco.
  app.get('/api/v1/tutorial', async (req) => tutorialStatus(pool, requireUser(req).id, clock.now()));
  app.post('/api/v1/tutorial/sessions', async (req, reply) => {
    const user = requireUser(req);
    const body = TutorialStartSchema.parse(req.body ?? {});
    const s = await startTutorial(pool, handlers, { userId: user.id, path: body.path, restart: body.restart, realNow: clock.now() });
    return reply.status(201).send(s);
  });
  app.post('/api/v1/tutorial/advance', async (req) => {
    const user = requireUser(req);
    const body = TutorialAdvanceSchema.parse(req.body ?? {});
    return advanceTutorial(pool, handlers, { userId: user.id, ...body, realNow: clock.now() });
  });
  app.post('/api/v1/tutorial/close', async (req) => closeTutorial(pool, requireUser(req).id, clock.now()));
  app.post<{ Params: { id: string } }>('/api/v1/tutorial/lessons/:id/complete', async (req) =>
    completeLesson(pool, { userId: requireUser(req).id, lessonId: req.params.id, realNow: clock.now() }));
  app.post<{ Params: { id: string } }>('/api/v1/tutorial/lessons/:id/skip', async (req) =>
    skipLesson(pool, { userId: requireUser(req).id, lessonId: req.params.id, realNow: clock.now() }));
  // Guida contestuale (§11.1) sullo stato reale del mondo della richiesta: suggerisce, non avvia nulla.
  app.get('/api/v1/guide', async (req) => {
    const user = requireUser(req);
    const company = await companyForUser(pool, W(), user.id);
    if (!company) return { items: [] };
    return { items: await contextualGuide(pool, W(), company.id, user.id, scopedClock.now()) };
  });
  app.get<{ Querystring: { q?: string } }>('/api/v1/encyclopedia', async (req) => { requireUser(req); return encyclopedia(req.query.q); });

  // ------------------------------------------------------------------ live (WebSocket)
  app.get('/api/v1/ws', { websocket: true }, async (socket, req) => {
    if (!req.user) {
      socket.send(JSON.stringify({ type: 'error', code: 'UNAUTHENTICATED' }));
      socket.close(4401, 'unauthenticated');
      return;
    }
    const company = await companyForUser(pool, worldId, req.user.id); // il live riguarda solo il mondo pubblico
    hub.attach(socket, company?.id ?? null);
  });

  return { app, hub, worldId };
}
