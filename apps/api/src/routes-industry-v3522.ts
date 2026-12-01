import { v3522, type Pool } from '@olive/database';
import { DomainError } from '@olive/shared';
import type { Clock } from '@olive/simulation';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

/**
 * M04-S01/S02/S03 — Rotte industriali del motore 3.5.22: sedi, affitto, ampliamenti, layout, macchinari, silos, inox,
 * revisione, laboratorio blend e preventivo di confezionamento. Ogni comando economico richiede Idempotency-Key e accetta
 * l'importo atteso del preventivo (ricalcolo obbligatorio se cambiato). Il server resta autoritativo.
 */
export interface IndustryRouteDeps {
  pool: Pool; clock: Clock; worldId: string;
  requireOnboarded: (req: FastifyRequest) => Promise<{ user: { id: string }; companyId: string }>;
  idem: (req: FastifyRequest) => string;
}
const Money = z.string().regex(/^\d+\.\d{2}$/);
const Uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
const Level = z.number().int().min(1).max(10);
const District = z.string().min(3).max(40);
const Recipe = z.array(z.object({ cultivar: z.string().min(2).max(40), sharePct: z.number().positive().max(100) })).min(1).max(5);
const BlendBody = z.object({ recipe: Recipe, lotIds: z.array(Uuid).min(1).max(30), inputL: z.number().positive().max(1e7).optional(), targetLocationId: Uuid.optional(), recipeId: Uuid.optional(), expectedTotalEur: Money.optional() });
const uuidOr404 = (id: string, what: string) => { if (!/^[0-9a-f-]{36}$/i.test(id)) throw new DomainError('NOT_FOUND', `${what} inesistente`); };

export function registerIndustryRoutes(app: FastifyInstance, d: IndustryRouteDeps): void {
  const { pool, clock, worldId } = d;
  const created = <T extends { created: boolean }>(reply: { code: (n: number) => { send: (b: T) => unknown } }, r: T) => reply.code(r.created ? 201 : 200).send(r);

  // OE-003 / OE-016 / OE-058
  app.get('/api/v1/industry/sites', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.industryOverview(pool, worldId, companyId, clock.now()); });
  app.get('/api/v1/industry/property/offers', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.propertyOffers(pool, worldId, companyId); });
  app.post('/api/v1/industry/sites/purchase', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req);
    const b = z.object({ districtId: District, level: Level, expectedTotalEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.buySite(pool, { worldId, companyId, userId: user.id, districtId: b.districtId, level: b.level, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });
  app.post('/api/v1/industry/sites/rent', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req);
    const b = z.object({ districtId: District, level: Level, expectedUpfrontEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.rentSite(pool, { worldId, companyId, userId: user.id, districtId: b.districtId, level: b.level, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedUpfrontEur ? { expectedUpfrontEur: b.expectedUpfrontEur } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/lease/notice', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.giveLeaseNotice(pool, { worldId, companyId, siteId: req.params.id, now: clock.now() });
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/expansions', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ building: z.enum(['production', 'warehouse', 'office']), undergroundPrepM2: z.number().min(0).max(1e6).optional(), expectedTotalEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.startExpansion(pool, { worldId, companyId, userId: user.id, siteId: req.params.id, building: b.building, idempotencyKey: d.idem(req), now: clock.now(),
      ...(b.undergroundPrepM2 ? { undergroundPrepM2: b.undergroundPrepM2 } : {}), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });

  // OE-017 / OE-018 / OE-019
  app.get<{ Params: { id: string } }>('/api/v1/industry/sites/:id/layout', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.siteLayout(pool, worldId, companyId, req.params.id, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/machines', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ family: z.string().length(2), level: Level, expectedTotalEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.buyIndustrialMachine(pool, { worldId, companyId, userId: user.id, siteId: req.params.id, family: b.family, level: b.level, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/tanks', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ kind: z.enum(['silo_block', 'inox']), level: Level, underground: z.boolean().optional(), expectedTotalEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.buyTank(pool, { worldId, companyId, userId: user.id, siteId: req.params.id, kind: b.kind, level: b.level, underground: !!b.underground, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/assets/:id/upgrade', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asset');
    const b = z.object({ expectedCostEur: Money.optional() }).parse(req.body ?? {});
    return created(reply, await v3522.startAssetUpgrade(pool, { worldId, companyId, userId: user.id, assetId: req.params.id, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedCostEur ? { expectedCostEur: b.expectedCostEur } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/assets/:id/revision', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asset');
    return created(reply, await v3522.reviseAsset(pool, { worldId, companyId, userId: user.id, assetId: req.params.id, idempotencyKey: d.idem(req), now: clock.now() }));
  });

  // OE-020 / OE-021 / OE-022
  app.get<{ Params: { id: string } }>('/api/v1/industry/sites/:id/tanks', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.tanksView(pool, worldId, companyId, req.params.id, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/blend/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = BlendBody.parse(req.body);
    return v3522.previewBlend(pool, worldId, companyId, { siteId: req.params.id, recipe: b.recipe, lotIds: b.lotIds, ...(b.inputL ? { inputL: b.inputL } : {}), ...(b.targetLocationId ? { targetLocationId: b.targetLocationId } : {}) }, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/blend', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = BlendBody.parse(req.body);
    return created(reply, await v3522.startBlend(pool, { worldId, companyId, userId: user.id, idempotencyKey: d.idem(req), now: clock.now(),
      request: { siteId: req.params.id, recipe: b.recipe, lotIds: b.lotIds, ...(b.inputL ? { inputL: b.inputL } : {}), ...(b.targetLocationId ? { targetLocationId: b.targetLocationId } : {}) },
      ...(b.recipeId ? { recipeId: b.recipeId } : {}), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });
  app.get('/api/v1/industry/blend/recipes', async (req) => { const { companyId } = await d.requireOnboarded(req); return { recipes: await v3522.blendRecipes(pool, companyId) }; });
  app.post('/api/v1/industry/blend/recipes', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ name: z.string().trim().min(3).max(60), shares: Recipe }).parse(req.body);
    return reply.code(201).send(await v3522.saveBlendRecipe(pool, { worldId, companyId, name: b.name, shares: b.shares, now: clock.now() }));
  });
  app.get<{ Params: { id: string } }>('/api/v1/industry/lots/:id/genealogy', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Lotto');
    return v3522.lotGenealogy(pool, companyId, req.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/packaging/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ formatId: z.string().regex(/^PK\d{2}$/), netQty: z.number().positive().max(1e7), lotId: Uuid.optional() }).parse(req.body);
    return v3522.packagingPreview(pool, worldId, companyId, { siteId: req.params.id, formatId: b.formatId, netQty: b.netQty, ...(b.lotId ? { lotId: b.lotId } : {}) }, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/packaging', async (req) => {
    await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    throw new DomainError('ACTION_BLOCKED', 'Produzione definitiva di confezionamento non autorizzabile: posti pallet, riserva di spazio, acquisto packaging (M05) e tara dei formati (packaging.tare_kg_by_format) mancanti', { reason: 'MODULE' });
  });
}
