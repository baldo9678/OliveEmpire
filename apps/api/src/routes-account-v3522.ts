import { createHash } from 'node:crypto';
import { v3522 } from '@olive/database';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { IndustryRouteDeps } from './routes-industry-v3522';

/**
 * M11-S01 — Profilo e account (OE-038), rientro dalla vacanza (OE-096), presenza, sessioni e piano da saturazione del fido.
 * Tutto è limitato all'utente autenticato e alla sua azienda: nessun identificativo di altre aziende o utenti è accettato.
 * L'attivazione della vacanza verifica le guardie lato server e resta bloccata finché il congelamento non è approvato.
 */
export function registerAccountRoutes(app: FastifyInstance, d: IndustryRouteDeps & { worldId: string; requireUser: (req: FastifyRequest) => { id: string } }) {
  const { pool, clock, worldId } = d;
  const tokenHash = (t: string | null | undefined) => (t ? createHash('sha256').update(t).digest('hex') : null);
  // Presenza esplicita: chiamata dall'applicazione all'apertura e alla navigazione dell'utente (mai da timer). Il
  // conteggio dell'accesso avviene nell'hook di autenticazione per ogni comando non GET.
  app.post('/api/v1/presence', async (req) => { d.requireUser(req); return { ok: true, at: clock.now().toISOString() }; });
  app.get('/api/v1/account', async (req) => {
    const { user, companyId } = await d.requireOnboarded(req);
    return v3522.accountProfile(pool, worldId, user.id, companyId, tokenHash((req as unknown as { sessionToken: string | null }).sessionToken), clock.now());
  });
  app.get('/api/v1/account/vacation', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.vacationView(pool, await v3522.loadWorldV3522(pool, worldId), companyId, clock.now());
  });
  app.post('/api/v1/account/vacation', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req);
    const b = z.object({ hours: z.number().positive().max(10_000) }).strict().parse(req.body);
    const r = await v3522.activateVacation(pool, { worldId, companyId, userId: user.id, hours: b.hours, idempotencyKey: d.idem(req), now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  app.get<{ Querystring: { hours?: string } }>('/api/v1/account/vacation/budget', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const h = req.query.hours === undefined ? null : z.coerce.number().positive().parse(req.query.hours);
    return v3522.vacationBudgetView(pool, await v3522.loadWorldV3522(pool, worldId), companyId, clock.now(), h);
  });
  app.post('/api/v1/account/vacation/return', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.returnEarly(pool, { companyId, now: clock.now() });
  });
  app.post('/api/v1/account/vacation/ack', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.acknowledgeReturn(pool, { companyId, now: clock.now() });
  });
  app.post<{ Params: { id: string } }>('/api/v1/account/sessions/:id/revoke', async (req) => {
    const user = d.requireUser(req);
    return v3522.revokeSession(pool, user.id, z.string().uuid().parse(req.params.id), clock.now());
  });
  // Piano di rientro da saturazione del fido (3.5.22.13): anteprima e conversione su scelta della durata.
  app.get<{ Querystring: { annate?: string } }>('/api/v1/finance/revolving/plan', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const a = req.query.annate === undefined ? null : z.coerce.number().int().parse(req.query.annate);
    return v3522.saturationPlanPreview(pool, worldId, companyId, a, clock.now());
  });
  app.post('/api/v1/finance/revolving/plan', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ annate: z.number().int() }).strict().parse(req.body);
    const r = await v3522.convertSaturationPlan(pool, { worldId, companyId, annate: b.annate, idempotencyKey: d.idem(req), now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
}
