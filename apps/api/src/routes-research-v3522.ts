import { v3522 } from '@olive/database';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IndustryRouteDeps } from './routes-industry-v3522';

/**
 * M09-S01 — Ricerca & Sviluppo (OE-008), Albero delle tecnologie (OE-033), Management (OE-032).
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
}
