import { v3522 } from '@olive/database';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IndustryRouteDeps } from './routes-industry-v3522';

/** M07-S01 — Commerciale (OE-006), Catalogo commerciale (OE-025), Campagne marketing (OE-026, solo preventivo). */
const Price = z.string().regex(/^\d+(\.\d{1,4})?$/);
export function registerCommercialRoutes(app: FastifyInstance, d: IndustryRouteDeps & { worldId: string }) {
  const { pool, clock, worldId } = d;
  app.get('/api/v1/commercial/overview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.commercialOverview(pool, worldId, companyId); });
  app.get<{ Querystring: { product?: string; onlyReal?: string } }>('/api/v1/commercial/catalog', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const product = req.query.product === 'oil' || req.query.product === 'table' ? req.query.product : undefined;
    return v3522.catalogView(pool, worldId, companyId, { ...(product ? { product } : {}), onlyReal: req.query.onlyReal === '1' });
  });
  const ItemBody = z.object({ referenceKey: z.string().min(5).max(120), status: z.enum(['active', 'inactive']), unitPriceEur: Price, channels: z.array(z.string().min(2).max(30)).min(1).max(10), expectedVersion: z.number().int().min(1).optional() });
  app.post('/api/v1/commercial/catalog/items', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = ItemBody.parse(req.body);
    const r = await v3522.upsertCatalogItem(pool, { worldId, companyId, request: { referenceKey: b.referenceKey, status: b.status, unitPriceEur: b.unitPriceEur, channels: b.channels, ...(b.expectedVersion !== undefined ? { expectedVersion: b.expectedVersion } : {}) }, now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  const CampBody = z.object({ kind: z.enum(['social', 'search']), budgetEur: z.number().min(0).max(1e8), district: z.string().min(3).max(40), geoIndex: z.number().int().min(0).max(20) });
  app.post('/api/v1/commercial/campaigns/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.campaignPlan(pool, worldId, companyId, CampBody.parse(req.body)); });
}
