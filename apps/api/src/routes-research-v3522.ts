import { v3522 } from '@olive/database';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IndustryRouteDeps } from './routes-industry-v3522';

/**
 * M09-S01/S02 — Ricerca & Sviluppo (OE-008), Albero delle tecnologie (OE-033), Management (OE-032).
 * Avvio e ripresa di una ricerca: servizi completi con ammissibilità lato server (centro, slot, livello massimo,
 * prerequisiti, liquidità); oggi nessuna azienda ha un centro (P0-10), quindi l'avvio risponde con il blocco motivato.
 */
const Area = z.enum(['AG', 'BI', 'IN', 'PR', 'LG', 'CM', 'EN']);
export function registerResearchRoutes(app: FastifyInstance, d: IndustryRouteDeps & { worldId: string }) {
  const { pool, clock, worldId } = d;
  app.get('/api/v1/research', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.researchView(pool, worldId, companyId, clock.now()); });
  app.get('/api/v1/research/tree', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.researchTree(pool, worldId, companyId); });
  app.post('/api/v1/research/projects/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.researchQuote(pool, worldId, companyId, z.object({ area: Area }).parse(req.body).area, clock.now());
  });
  app.post('/api/v1/research/projects', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const r = await v3522.startResearch(pool, { worldId, companyId, area: z.object({ area: Area }).parse(req.body).area, idempotencyKey: d.idem(req), now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  app.post<{ Params: { id: string } }>('/api/v1/research/projects/:id/resume', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.resumeResearch(pool, { companyId, projectId: z.string().uuid().parse(req.params.id), now: clock.now() });
  });
  app.get('/api/v1/management', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.managementView(pool, worldId, companyId, clock.now()); });
  const code = (reply: { code: (n: number) => { send: (x: unknown) => unknown } }, r: { created?: boolean }) => reply.code(r.created === false ? 200 : 201).send(r);
  const Money = z.string().regex(/^\d+(\.\d{1,2})?$/);
  // ---------------------------------------------------------------- M09-S02: centro, retrofit IN, manager, progressione, fido
  app.post('/api/v1/research/center/works', async (req, reply) => {
    const { companyId, user } = await d.requireOnboarded(req);
    const b = z.object({ siteId: z.string().uuid(), expectedTotalEur: Money.optional() }).strict().parse(req.body);
    return code(reply, await v3522.startCenterWork(pool, { worldId, companyId, userId: user.id, siteId: b.siteId, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });
  app.get('/api/v1/research/retrofits', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.retrofitList(pool, worldId, companyId); });
  app.get<{ Params: { id: string } }>('/api/v1/industry/assets/:id/retrofit', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.retrofitQuoteFor(pool, worldId, companyId, req.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/assets/:id/retrofit', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ expectedCostEur: Money.optional() }).strict().parse(req.body ?? {});
    return code(reply, await v3522.startRetrofit(pool, { worldId, companyId, assetId: z.string().uuid().parse(req.params.id), idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedCostEur ? { expectedCostEur: b.expectedCostEur } : {}) }));
  });
  const Role = z.enum(['CEO', 'CFO', 'COO', 'CMO', 'CHRO']);
  app.post('/api/v1/management/hire/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ role: Role, level: z.number().int().min(1).max(6) }).strict().parse(req.body);
    return v3522.hireQuote(pool, worldId, companyId, b.role, b.level);
  });
  app.post('/api/v1/management/hire', async (req, reply) => {
    const { companyId, user } = await d.requireOnboarded(req);
    const b = z.object({ role: Role, level: z.number().int().min(1).max(6), expectedBonusEur: Money.optional() }).strict().parse(req.body);
    return code(reply, await v3522.hireManager(pool, { worldId, companyId, userId: user.id, role: b.role, level: b.level, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedBonusEur ? { expectedBonusEur: b.expectedBonusEur } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/management/contracts/:id/notice', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.giveManagerNotice(pool, { worldId, companyId, contractId: z.string().uuid().parse(req.params.id), now: clock.now() });
  });
  app.post<{ Params: { id: string } }>('/api/v1/management/contracts/:id/exit', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.earlyExitManager(pool, { worldId, companyId, contractId: z.string().uuid().parse(req.params.id), now: clock.now() });
  });
  app.get('/api/v1/progression', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.progressionView(pool, worldId, companyId, clock.now()); });
  app.get('/api/v1/finance/revolving/status', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.revolvingStatus(pool, worldId, companyId, clock.now()); });
  app.post('/api/v1/finance/revolving/grant', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ amountEur: Money }).strict().parse(req.body);
    return code(reply, await v3522.grantRevolving(pool, { worldId, companyId, amountEur: b.amountEur, idempotencyKey: d.idem(req), now: clock.now() }));
  });
}
