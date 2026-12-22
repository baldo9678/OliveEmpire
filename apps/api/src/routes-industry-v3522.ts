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

/** M08-S03: finanziamento richiesto con l'acquisto (importo e durata; verifiche e garanzia lato server). */
export const Financing = z.object({ principalEur: z.string().regex(/^\d+(\.\d{1,2})?$/), annate: z.number().int().min(1).max(40) });
export function registerIndustryRoutes(app: FastifyInstance, d: IndustryRouteDeps): void {
  const { pool, clock, worldId } = d;
  const choice=z.object({payment:z.enum(['cash','half','oil']),buy:z.number().int().min(0).max(100)});
  const millUrl='/api/v1/industry/sites/:id/mill-service';
  app.post(millUrl+'/preview',async req=>{
    const {companyId}=await d.requireOnboarded(req);
    return v3522.millView(pool,{worldId,companyId,siteId:z.object({id:Uuid}).parse(req.params).id,now:clock.now(),...choice.parse(req.body)});
  });
  app.post(millUrl+'/refund',async req=>{
    const {companyId}=await d.requireOnboarded(req);
    d.idem(req);
    return v3522.millRefund(pool,{worldId,companyId,siteId:z.object({id:Uuid}).parse(req.params).id,now:clock.now()});
  });
  app.post(millUrl,async req=>{
    const {companyId}=await d.requireOnboarded(req);
    return v3522.millStart(pool,{worldId,companyId,siteId:z.object({id:Uuid}).parse(req.params).id,now:clock.now(),idem:d.idem(req),...choice.extend({quote:z.string().regex(/^[0-9a-f]{64}$/)}).parse(req.body)});
  });
  const sortingUrl='/api/v1/industry/sites/:id/sorting-service';
  const sortingParams=z.object({id:Uuid,consignmentId:Uuid});
  const selection=z.object({table_large:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),table_medium:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),table_small:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),oil:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)});
  app.get(sortingUrl,async req=>{const {companyId}=await d.requireOnboarded(req);return v3522.conferenteBoard(pool,{worldId,companyId,siteId:z.object({id:Uuid}).parse(req.params).id,now:clock.now()});});
  app.post(sortingUrl+'/start',async req=>{const {companyId}=await d.requireOnboarded(req);d.idem(req);const b=z.object({key:z.string().min(1).max(160),expectedGrams:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),expectedCostEur:Money}).parse(req.body);return v3522.acceptConferenteOffer(pool,{worldId,companyId,siteId:z.object({id:Uuid}).parse(req.params).id,now:clock.now(),...b});});
  app.post(sortingUrl+'/:consignmentId/decline',async req=>{const {companyId}=await d.requireOnboarded(req);d.idem(req);const p=sortingParams.parse(req.params);return v3522.declineConferenteFractions(pool,{worldId,companyId,siteId:p.id,consignmentId:p.consignmentId,now:clock.now()});});
  app.post(sortingUrl+'/:consignmentId/quote',async req=>{const {companyId}=await d.requireOnboarded(req);const p=sortingParams.parse(req.params),b=z.object({selection}).parse(req.body);return v3522.buyConferenteFractions(pool,{worldId,companyId,siteId:p.id,consignmentId:p.consignmentId,now:clock.now(),selection:b.selection,idem:'preview',expectedTotalEur:'0.00',preview:true});});
  app.post(sortingUrl+'/:consignmentId/buy',async req=>{const {companyId}=await d.requireOnboarded(req);const p=sortingParams.parse(req.params),b=z.object({selection,expectedTotalEur:Money}).parse(req.body);return v3522.buyConferenteFractions(pool,{worldId,companyId,siteId:p.id,consignmentId:p.consignmentId,now:clock.now(),...b,idem:d.idem(req)});});
  app.post('/api/v1/commercial/oil-label',async req=>{
    const {companyId}=await d.requireOnboarded(req);
    return v3522.saveOilLabel(pool,{worldId,companyId,now:clock.now(),...z.object({name:z.string().trim().min(2).max(48),style:z.enum(['estate','signature','family'])}).parse(req.body)});
  });
  const created = <T extends { created: boolean }>(reply: { code: (n: number) => { send: (b: T) => unknown } }, r: T) => reply.code(r.created ? 201 : 200).send(r);

  // OE-003 / OE-016 / OE-058
  app.get('/api/v1/industry/sites', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.industryOverview(pool, worldId, companyId, clock.now()); });
  app.get('/api/v1/industry/property/offers', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.propertyOffers(pool, worldId, companyId); });
  app.post('/api/v1/industry/sites/purchase', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req);
    const b = z.object({ districtId: District, level: Level, expectedTotalEur: Money.optional(), financing: Financing.optional() }).parse(req.body);
    return created(reply, await v3522.buySite(pool, { worldId, companyId, userId: user.id, districtId: b.districtId, level: b.level, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}), ...(b.financing ? { financing: b.financing } : {}) }));
  });
  app.post('/api/v1/industry/sites/rent', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req);
    const b = z.object({ districtId: District, level: Level, siteKind: z.enum(["industrial","oil_depot"]).optional(), expectedUpfrontEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.rentSite(pool, { worldId, companyId, userId: user.id, districtId: b.districtId, level: b.level, idempotencyKey: d.idem(req), now: clock.now(), ...(b.siteKind ? { siteKind: b.siteKind } : {}), ...(b.expectedUpfrontEur ? { expectedUpfrontEur: b.expectedUpfrontEur } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/lease/notice', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.giveLeaseNotice(pool, { worldId, companyId, siteId: req.params.id, now: clock.now() });
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/expansions', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ building: z.enum(['production', 'warehouse', 'office']), undergroundPrepM2: z.number().min(0).max(1e6).optional(), expectedTotalEur: Money.optional(), financing: Financing.optional() }).parse(req.body);
    return created(reply, await v3522.startExpansion(pool, { worldId, companyId, userId: user.id, siteId: req.params.id, building: b.building, idempotencyKey: d.idem(req), now: clock.now(),
      ...(b.undergroundPrepM2 ? { undergroundPrepM2: b.undergroundPrepM2 } : {}), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}), ...(b.financing ? { financing: b.financing } : {}) }));
  });

  // OE-017 / OE-018 / OE-019
  app.get<{ Params: { id: string } }>('/api/v1/industry/sites/:id/layout', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.siteLayout(pool, worldId, companyId, req.params.id, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/machines', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ family: z.string().length(2), level: Level, expectedTotalEur: Money.optional(), financing: Financing.optional() }).parse(req.body);
    return created(reply, await v3522.buyIndustrialMachine(pool, { worldId, companyId, userId: user.id, siteId: req.params.id, family: b.family, level: b.level, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}), ...(b.financing ? { financing: b.financing } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/tanks', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ kind: z.enum(['silo_block', 'inox']), level: Level, underground: z.boolean().optional(), expectedTotalEur: Money.optional(), financing: Financing.optional() }).parse(req.body);
    return created(reply, await v3522.buyTank(pool, { worldId, companyId, userId: user.id, siteId: req.params.id, kind: b.kind, level: b.level, underground: !!b.underground, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}), ...(b.financing ? { financing: b.financing } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/assets/:id/upgrade', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asset');
    const b = z.object({ expectedCostEur: Money.optional(), financing: Financing.optional() }).parse(req.body ?? {});
    return created(reply, await v3522.startAssetUpgrade(pool, { worldId, companyId, userId: user.id, assetId: req.params.id, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedCostEur ? { expectedCostEur: b.expectedCostEur } : {}), ...(b.financing ? { financing: b.financing } : {}) }));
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
  app.post<{Params:{id:string;locationId:string}}>('/api/v1/industry/sites/:id/tanks/:locationId/homogenize',async req=>{
    const {companyId}=await d.requireOnboarded(req); uuidOr404(req.params.id,'Sede'); uuidOr404(req.params.locationId,'Cisterna');
    return v3522.homogenizeOilTank(pool,{worldId,companyId,siteId:req.params.id,locationId:req.params.locationId,now:clock.now()});
  });
  // M05 (P0-18, 3.5.22.5): confezionamento definitivo IM/CF (Californiana CF→ST) con packaging reale, posti pallet e cassa
  const PackBody = z.object({ formatId: z.string().regex(/^PK\d{2}$/), units: z.number().int().positive().max(10_000_000).optional(), netQty: z.number().positive().max(1e7).optional(), lotId: Uuid.optional() });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/packaging/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = PackBody.parse(req.body);
    return v3522.packPreview(pool, worldId, companyId, { siteId: req.params.id, formatId: b.formatId, ...(b.units ? { units: b.units } : {}), ...(b.netQty ? { netQty: b.netQty } : {}), ...(b.lotId ? { lotId: b.lotId } : {}) }, clock.now());
  });
  const PackBatchBody=PackBody.extend({crossTank:z.boolean().optional(),lotId:Uuid,units:z.number().int().positive().max(10_000_000),expectedToken:z.string().optional(),containerLotIds:z.array(Uuid).min(1).max(200).optional(),formats:z.array(z.object({formatId:z.string().regex(/^PK\d{2}$/),units:z.number().int().positive().max(10_000_000)})).min(1).max(10).optional()});
  app.post<{Params:{id:string}}>('/api/v1/industry/sites/:id/packaging/batch/preview',async req=>{
    const {user,companyId}=await d.requireOnboarded(req);uuidOr404(req.params.id,'Sede');const b=PackBatchBody.parse(req.body);
    return v3522.packBatch(pool,{worldId,companyId,userId:user.id,request:{siteId:req.params.id,lotId:b.lotId,formatId:b.formatId,units:b.units},idempotencyKey:'preview',now:clock.now()},false,undefined,b.formats,b.containerLotIds,b.crossTank??false);
  });
  app.post<{Params:{id:string}}>('/api/v1/industry/sites/:id/packaging/batch/max',async req=>{
    const {user,companyId}=await d.requireOnboarded(req);uuidOr404(req.params.id,'Sede');
    const b=PackBody.extend({crossTank:z.boolean().optional(),lotId:Uuid,containerLotIds:z.array(Uuid).min(1).max(200).optional()}).parse(req.body);
    return v3522.packBatchMax(pool,{worldId,companyId,userId:user.id,request:{siteId:req.params.id,lotId:b.lotId,formatId:b.formatId},idempotencyKey:'preview',now:clock.now()},b.containerLotIds,b.crossTank??false);
  });
  app.post<{Params:{id:string}}>('/api/v1/industry/sites/:id/packaging/batch',async(req,reply)=>{
    const {user,companyId}=await d.requireOnboarded(req);uuidOr404(req.params.id,'Sede');const b=PackBatchBody.extend({expectedToken:z.string()}).parse(req.body);
    return created(reply,await v3522.packBatch(pool,{worldId,companyId,userId:user.id,request:{siteId:req.params.id,lotId:b.lotId,formatId:b.formatId,units:b.units},idempotencyKey:d.idem(req),now:clock.now()},true,b.expectedToken,b.formats,b.containerLotIds,b.crossTank??false));
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/packaging/max', async req => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = PackBody.extend({ lotId: Uuid }).parse(req.body);
    return v3522.packMaxPreview(pool, worldId, companyId, { siteId: req.params.id, formatId: b.formatId, lotId: b.lotId }, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/packaging', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = PackBody.extend({ lotId: Uuid, expectedCashEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.startPack(pool, { worldId, companyId, userId: user.id, request: { siteId: req.params.id, formatId: b.formatId, ...(b.units ? { units: b.units } : {}), ...(b.netQty ? { netQty: b.netQty } : {}), lotId: b.lotId }, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedCashEur ? { expectedCashEur: b.expectedCashEur } : {}) }));
  });
  app.get<{ Params: { id: string } }>('/api/v1/industry/sites/:id/packaging/jobs', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.packJobs(pool, worldId, companyId, req.params.id);
  });
  app.get<{ Params: { id: string } }>('/api/v1/industry/sites/:id/packaging/sources', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.packSources(pool, worldId, companyId, req.params.id, clock.now());
  });
  // M04-S04: OE-059 (ampliamento magazzino: stesso endpoint), OE-060 costruzione, OE-061 coda
  const LevelsBody = z.object({ production: Level, warehouse: Level, office: Level });
  app.post('/api/v1/industry/construction/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.constructionPreview(pool, worldId, companyId, LevelsBody.parse(req.body));
  });
  app.post('/api/v1/industry/construction', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req);
    const b = z.object({ districtId: District, levels: LevelsBody, expectedTotalEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.startConstruction(pool, { worldId, companyId, userId: user.id, districtId: b.districtId, levels: b.levels, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });
  app.get('/api/v1/industry/construction', async (req) => { const { companyId } = await d.requireOnboarded(req); return { constructions: await v3522.constructionsView(pool, companyId, clock.now()) }; });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/construction/resume', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.resumeConstruction(pool, { worldId, companyId, siteId: req.params.id, now: clock.now() });
  });
  app.get<{ Params: { id: string } }>('/api/v1/industry/sites/:id/queue', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.queueView(pool, worldId, companyId, req.params.id, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/queue/resume', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.resumeQueue(pool, { worldId, companyId, siteId: req.params.id, now: clock.now() });
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/intake-policy', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ policy: z.enum(['table', 'oil', 'both']), oilFilter: z.boolean().optional() }).parse(req.body);
    return v3522.setIntakePolicy(pool, { worldId, companyId, siteId: req.params.id, policy: b.policy, ...(b.oilFilter !== undefined ? { oilFilter: b.oilFilter } : {}) });
  });

  // M04-S05: OE-062 smistamento (matrice vasche), OE-063 campagne, OE-064 secondarie
  app.get<{ Params: { id: string } }>('/api/v1/industry/sites/:id/silos', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.siloMatrix(pool, worldId, companyId, req.params.id, clock.now());
  });
  const CampaignBody = z.object({ method: z.enum(['DO', 'SV', 'GR', 'CA', 'SS']), cultivar: z.string().min(2).max(40), calibre: z.enum(['large', 'medium', 'small']), tankCount: z.number().int().min(1).max(500), expectedCostEur: Money.optional() });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/campaigns/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = CampaignBody.parse(req.body);
    return v3522.previewCampaign(pool, worldId, companyId, { siteId: req.params.id, method: b.method, cultivar: b.cultivar, calibre: b.calibre, tankCount: b.tankCount }, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/campaigns', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = CampaignBody.parse(req.body);
    return created(reply, await v3522.startCampaign(pool, { worldId, companyId, userId: user.id, idempotencyKey: d.idem(req), now: clock.now(), request: { siteId: req.params.id, method: b.method, cultivar: b.cultivar, calibre: b.calibre, tankCount: b.tankCount }, ...(b.expectedCostEur ? { expectedCostEur: b.expectedCostEur } : {}) }));
  });
  const SecondaryBody = z.object({ lotId: Uuid, product: z.string().min(3).max(30), kg: z.number().positive().max(1e8).optional(), expectedCashEur: Money.optional(), formats:z.array(z.object({formatId:z.enum(["PK01","PK02","PK03","PK04","PK09","PK10"]),units:z.number().int().positive().max(10000000)})).max(6).optional() });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/secondary/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = SecondaryBody.parse(req.body);
    return v3522.previewSecondary(pool, worldId, companyId, { siteId: req.params.id, lotId: b.lotId, product: b.product, ...(b.formats ? {formats:b.formats}:{}), ...(b.kg ? { kg: b.kg } : {}) }, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/secondary', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = SecondaryBody.parse(req.body);
    return created(reply, await v3522.startSecondary(pool, { worldId, companyId, userId: user.id, idempotencyKey: d.idem(req), now: clock.now(), request: { siteId: req.params.id, lotId: b.lotId, product: b.product, ...(b.formats ? {formats:b.formats}:{}), ...(b.kg ? { kg: b.kg } : {}) }, ...(b.expectedCashEur ? { expectedCashEur: b.expectedCashEur } : {}) }));
  });

  // M04-S06: OE-065 Californiana/ST, OE-066 analisi, OE-067 travaso
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/california/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ lotId: Uuid, formatId: z.string().regex(/^PK\d{2}$/) }).parse(req.body);
    return v3522.previewCaliforniaSt(pool, worldId, companyId, { siteId: req.params.id, lotId: b.lotId, formatId: b.formatId });
  });
  app.get<{ Params: { id: string } }>('/api/v1/industry/lots/:id/analysis', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Lotto');
    return v3522.oilLotAnalysis(pool, worldId, companyId, req.params.id, clock.now());
  });
  const TransferBody = z.object({ lotId: Uuid, quantity: z.number().positive().max(1e8), targetLocationId: Uuid });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/transfer/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = TransferBody.parse(req.body);
    return v3522.previewTransfer(pool, worldId, companyId, { siteId: req.params.id, ...b });
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/transfer', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = TransferBody.parse(req.body);
    return created(reply, await v3522.transferBulk(pool, { worldId, companyId, userId: user.id, idempotencyKey: d.idem(req), now: clock.now(), request: { siteId: req.params.id, ...b } }));
  });
  // M12-B06 (N12): trasferimento di confezionati fra sedi dello stesso distretto (prima fascia P0-09, sandbox)
  const SiteTransferBody = z.object({ fromSiteId: Uuid, toSiteId: Uuid, lotId: Uuid, units: z.number().int().positive().max(1e7), expectedFreightEur: z.string().optional() });
  app.get('/api/v1/industry/site-transfers', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.siteTransfersView(pool, worldId, companyId); });
  app.post('/api/v1/industry/site-transfers/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); const { expectedFreightEur: _x, ...b } = SiteTransferBody.parse(req.body);
    return v3522.siteTransferPreview(pool, worldId, companyId, b);
  });
  app.post('/api/v1/industry/site-transfers', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); const { expectedFreightEur, ...b } = SiteTransferBody.parse(req.body);
    return created(reply, await v3522.startSiteTransfer(pool, { worldId, companyId, request: b, idempotencyKey: d.idem(req), now: clock.now(), ...(expectedFreightEur ? { expectedFreightEur } : {}) }));
  });
  // M12-B09 (T1): sfuso e semilavorati fra sedi proprie con contenitori propri pieni, travaso a destinazione e reso del vuoto
  const ContainerTransferBody = z.object({ fromSiteId: Uuid, toSiteId: Uuid, containerIds: z.array(Uuid).min(1).max(200), targetLocationId: Uuid, expectedFreightEur: z.string().optional() });
  app.get('/api/v1/industry/container-transfers', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.containerTransfersView(pool, worldId, companyId); });
  app.post('/api/v1/industry/container-transfers/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); const { expectedFreightEur: _x, ...b } = ContainerTransferBody.parse(req.body);
    return v3522.containerTransferPreview(pool, worldId, companyId, b, clock.now());
  });
  app.post('/api/v1/industry/container-transfers/max',async req=>{
    const {companyId}=await d.requireOnboarded(req);const {expectedFreightEur:_x,...b}=ContainerTransferBody.parse(req.body);
    return v3522.containerTransferMax(pool,worldId,companyId,b,clock.now());
  });
  app.post('/api/v1/industry/container-transfers', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); const { expectedFreightEur, ...b } = ContainerTransferBody.parse(req.body);
    return created(reply, await v3522.startContainerTransfer(pool, { worldId, companyId, request: b, idempotencyKey: d.idem(req), now: clock.now(), ...(expectedFreightEur ? { expectedFreightEur } : {}) }));
  });
  // ---------------------------------------------------------------------------------------------- M04-S07/S08
  app.post<{ Params: { id: string } }>('/api/v1/industry/sites/:id/packaging/bom', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = z.object({ formatId: z.string().regex(/^PK\d{2}$/), netQty: z.number().positive().max(1e9) }).parse(req.body);
    return v3522.palletBomView(pool, worldId, companyId, { siteId: req.params.id, formatId: b.formatId, netQty: b.netQty });
  });
  app.get<{ Params: { id: string } }>('/api/v1/industry/sites/:id/saturation', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.siteSaturation(pool, worldId, companyId, req.params.id);
  });
  app.get<{ Params: { id: string; assetId: string } }>('/api/v1/industry/sites/:id/assets/:assetId/condition', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede'); uuidOr404(req.params.assetId, 'Asset');
    return v3522.assetCondition(pool, worldId, companyId, req.params.id, req.params.assetId, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/assets/:id/dispose', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asset');
    return v3522.disposeAsset(pool, { worldId, companyId, assetId: req.params.id, now: clock.now() });
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/assets/:id/replacement/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asset');
    return v3522.replacementPreview(pool, worldId, companyId, req.params.id, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/industry/assets/:id/replacement', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asset');
    const b = z.object({ expectedTotalEur: Money.optional() }).parse(req.body ?? {});
    return created(reply, await v3522.replaceAsset(pool, { worldId, companyId, userId: user.id, assetId: req.params.id, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });
  // ---------------------------------------------------------------------------------------------- M05-S01/S02 magazzino
  const PkgBody = z.object({ sku: z.string().regex(/^(PK\d{2}|carton|pallet)$/), units: z.number().int().positive().max(10_000_000), supplierTier: z.string().min(1).max(40), useSupplierCredit: z.boolean().optional() });
  app.post<{ Params: { id: string } }>('/api/v1/warehouse/sites/:id/consolidate',async req=>{const {companyId}=await d.requireOnboarded(req);uuidOr404(req.params.id,'Sede');return v3522.consolidateMatureStock(pool,worldId,companyId,req.params.id,clock.now());});
  app.get<{ Params: { id: string } }>('/api/v1/warehouse/sites/:id/inventory' , async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.siteInventory(pool, worldId, companyId, req.params.id, clock.now());
  });
  app.get('/api/v1/industry/assistant', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.industrialAssistant(pool, worldId, companyId, clock.now()); });
  app.get('/api/v1/warehouse/central', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.centralWarehouse(pool, worldId, companyId, clock.now()); });
  app.post<{ Params: { id: string } }>('/api/v1/warehouse/sites/:id/packaging/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.pkgOrderPreview(pool, worldId, companyId, { siteId: req.params.id, ...PkgBody.parse(req.body) });
  });
  app.post<{ Params: { id: string } }>('/api/v1/warehouse/sites/:id/packaging', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    const b = PkgBody.extend({ expectedTotalEur: Money.optional(), expectedCreditEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.orderPackaging(pool, { worldId, companyId, userId: user.id, request: { siteId: req.params.id, sku: b.sku, units: b.units, supplierTier: b.supplierTier, ...(b.useSupplierCredit !== undefined ? { useSupplierCredit: b.useSupplierCredit } : {}) }, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}), ...(b.expectedCreditEur ? { expectedCreditEur: b.expectedCreditEur } : {}) }));
  });
  const FillBody = z.object({ sourceLotId: z.string().uuid(), formatId: z.enum(['PK04', 'PK08']), count: z.number().int().min(1).max(200).optional() });
  app.post<{ Params: { id: string } }>('/api/v1/warehouse/sites/:id/fill/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return v3522.previewFill(pool, worldId, companyId, { siteId: req.params.id, ...FillBody.parse(req.body) }, clock.now());
  });
  app.post<{Params:{id:string}}>('/api/v1/warehouse/sites/:id/fill/group/preview',async req=>{
    const {user,companyId}=await d.requireOnboarded(req);uuidOr404(req.params.id,'Sede');const b=FillBody.parse(req.body);
    return v3522.fillGroup(pool,{worldId,companyId,userId:user.id,request:{siteId:req.params.id,...b},idempotencyKey:'preview',now:clock.now(),preview:true});
  });
  app.post<{Params:{id:string}}>('/api/v1/warehouse/sites/:id/fill/group',async(req,reply)=>{
    const {user,companyId}=await d.requireOnboarded(req);uuidOr404(req.params.id,'Sede');const {expectedToken,...b}=FillBody.extend({count:z.number().int().min(1).max(200),expectedToken:z.string()}).parse(req.body);
    return created(reply,await v3522.fillGroup(pool,{worldId,companyId,userId:user.id,request:{siteId:req.params.id,...b},idempotencyKey:d.idem(req),now:clock.now(),preview:false,expectedToken}));
  });
  app.post<{ Params: { id: string } }>('/api/v1/warehouse/sites/:id/fill', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Sede');
    return created(reply, await v3522.fillContainer(pool, { worldId, companyId, request: { siteId: req.params.id, ...FillBody.parse(req.body) }, idempotencyKey: d.idem(req), now: clock.now() }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/warehouse/locations/:id/empty-oil', async req => {
    const {companyId}=await d.requireOnboarded(req); uuidOr404(req.params.id,'Ubicazione');
    const b=z.object({expectedToken:z.string().optional()}).parse(req.body??{});
    return v3522.emptyOilVessel(pool,{worldId,companyId,locationId:req.params.id,now:clock.now(),...b});
  });
  app.get<{ Params: { id: string } }>('/api/v1/warehouse/lots/:id/expiry', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Lotto');
    return v3522.lotExpiry(pool, worldId, companyId, req.params.id, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/warehouse/lots/:id/scrap', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Lotto');
    const b = z.object({ technicalOnly: z.boolean().optional(), expectedQuantity: z.number().positive().optional() }).parse(req.body ?? {});
    return v3522.scrapExpiredLot(pool, { worldId, companyId, lotId: req.params.id, now: clock.now(), ...(b.technicalOnly === true ? { technicalOnly: true } : {}), ...(b.expectedQuantity !== undefined ? { expectedQuantity: b.expectedQuantity } : {}) });
  });
  app.get('/api/v1/warehouse/transit', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.transitView(pool, worldId, companyId); });
  app.get('/api/v1/warehouse/containers', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.containersView(pool, worldId, companyId, clock.now()); });
  app.post('/api/v1/warehouse/containers/cleaning-batch', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ containers: z.array(z.object({ id: Uuid, cycle: z.number().int().nonnegative() })).min(1).max(200), expectedTotalEur: Money }).parse(req.body);
    return created(reply, await v3522.startCleaningBatch(pool, { worldId, companyId, now: clock.now(), containers: b.containers, expectedTotalEur: b.expectedTotalEur }));
  });
  // P0-19: pulizia dei contenitori riutilizzabili, una per ciclo
  app.get<{ Params: { id: string } }>('/api/v1/warehouse/containers/:id/cleaning', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Contenitore');
    return v3522.cleaningPreview(pool, worldId, companyId, req.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/v1/warehouse/containers/:id/cleaning', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Contenitore');
    return created(reply, await v3522.startCleaning(pool, { worldId, companyId, containerId: req.params.id, now: clock.now() }));
  });
}
