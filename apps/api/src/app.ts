import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import {
  accountBalances, assertMember, authenticate, companyForUser, createInitialCompany, getCompany,
  assertWorldsOnCurrentBalance, upgradeWorldsToCurrentBalance, getWorldByName, journal, landQuotes, login, logout, many, reconcile, registerUser, runIdempotent,
  schedulerStats, withTx, worldState, type Pool,
} from '@olive/database';
import {
  CreateCompanyRequest, DomainError, LandQuoteQuery, LoginRequest, RegisterRequest,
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

export const SESSION_COOKIE = 'oe_session';

declare module 'fastify' {
  interface FastifyRequest {
    user: UserDto | null;
    sessionToken: string | null;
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

  await upgradeWorldsToCurrentBalance(pool, (m) => console.log(`[api] ${m}`));
  await assertWorldsOnCurrentBalance(pool);
  const world = await getWorldByName(pool, config.defaultWorldName);
  if (!world) throw new Error(`Mondo "${config.defaultWorldName}" inesistente: eseguire pnpm db:seed`);
  const worldId = world.id;

  await app.register(cookie);
  await app.register(cors, { origin: config.webOrigin, credentials: true });
  await app.register(websocket);

  const hub = new OutboxHub(pool, worldId);
  if (!deps.disableOutboxPolling) hub.start();
  app.addHook('onClose', async () => hub.stop());

  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  // Autenticazione verificata server-side a ogni richiesta (cookie httpOnly o Bearer).
  app.addHook('onRequest', async (req) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies[SESSION_COOKIE];
    if (token) {
      req.user = await authenticate(pool, token, clock.now());
      req.sessionToken = req.user ? token : null;
    }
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
    return { status: 'ok', serverNow: now.toISOString(), scheduler: await schedulerStats(pool, now) };
  });

  // ------------------------------------------------------------------ auth
  app.post('/api/v1/auth/register', async (req, reply) => {
    const body = RegisterRequest.parse(req.body);
    const user = await registerUser(pool, body, clock.now());
    const s = await login(pool, { email: body.email, password: body.password, userAgent: req.headers['user-agent'], ip: req.ip },
      { now: clock.now(), ttlHours: config.sessionTtlHours });
    setSessionCookie(reply, s.token, s.expiresAt);
    return reply.status(201).send({ user, token: s.token });
  });

  app.post('/api/v1/auth/login', async (req, reply) => {
    const body = LoginRequest.parse(req.body);
    const s = await login(pool, { ...body, userAgent: req.headers['user-agent'], ip: req.ip },
      { now: clock.now(), ttlHours: config.sessionTtlHours });
    setSessionCookie(reply, s.token, s.expiresAt);
    return { user: s.user, token: s.token };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    if (req.sessionToken) await logout(pool, req.sessionToken, clock.now());
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/v1/me', async (req) => {
    const user = requireUser(req);
    return { user, company: await companyForUser(pool, worldId, user.id), worldId };
  });

  // ------------------------------------------------------------------ mondo e cataloghi
  app.get('/api/v1/world/state', async () => worldState(pool, worldId, clock.now()));

  app.get('/api/v1/catalog/land', async (req) => {
    requireUser(req);
    const q = LandQuoteQuery.parse(req.query);
    return { quotes: await landQuotes(pool, worldId, q.regionCode, q.hectares) };
  });

  // ------------------------------------------------------------------ aziende
  app.post('/api/v1/companies', async (req, reply) => {
    const user = requireUser(req);
    const key = idempotencyKey(req);
    const body = CreateCompanyRequest.parse(req.body);
    const result = await withTx(pool, (tx) =>
      runIdempotent(tx, { actorId: user.id, command: 'company.create', key, body }, async () => ({
        statusCode: 201,
        body: await createInitialCompany(tx, { worldId, userId: user.id, name: body.name, regionCode: body.regionCode, now: clock.now() }),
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

  registerFarmRoutes(app, { pool, clock, worldId });
  registerIndustryRoutes(app, { pool, clock, worldId });
  registerCommerceRoutes(app, { pool, clock, worldId });

  // ------------------------------------------------------------------ live (WebSocket)
  app.get('/api/v1/ws', { websocket: true }, async (socket, req) => {
    if (!req.user) {
      socket.send(JSON.stringify({ type: 'error', code: 'UNAUTHENTICATED' }));
      socket.close(4401, 'unauthenticated');
      return;
    }
    const company = await companyForUser(pool, worldId, req.user.id);
    hub.attach(socket, company?.id ?? null);
  });

  return { app, hub, worldId };
}
