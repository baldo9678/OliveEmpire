import { v3522 } from '@olive/database';
import { DomainError } from '@olive/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IndustryRouteDeps } from './routes-industry-v3522';

/**
 * M07-S01 — Commerciale (OE-006), Catalogo commerciale (OE-025), Campagne marketing (OE-026, solo preventivo).
 * M07-S02 — CRM e agenti (OE-027), commesse B2B e priorità (OE-028), centro vendita diretta (OE-029).
 */
const Price = z.string().regex(/^\d+(\.\d{1,4})?$/);
export function registerCommercialRoutes(app: FastifyInstance, d: IndustryRouteDeps & { worldId: string }) {
  const { pool, clock, worldId } = d;
  app.get('/api/v1/commercial/overview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.commercialOverview(pool, worldId, companyId,clock.now()); });
  app.get<{ Querystring: { product?: string; onlyReal?: string } }>('/api/v1/commercial/catalog', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const product = req.query.product === 'oil' || req.query.product === 'table' ? req.query.product : undefined;
    return v3522.catalogView(pool, worldId, companyId, { ...(product ? { product } : {}), onlyReal: req.query.onlyReal === '1' }, clock.now());
  });
  const ItemBody = z.object({ referenceKey: z.string().min(5).max(120), status: z.enum(['active', 'inactive']), unitPriceEur: Price, horecaPriceEur: Price.optional(), distributorPriceEur: Price.optional(), channels: z.array(z.string().min(2).max(30)).min(1).max(10), expectedVersion: z.number().int().min(1).optional(), b2bReadyFrom: z.string().datetime({offset:true}).nullable().optional() });
  app.post('/api/v1/commercial/catalog/items', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = ItemBody.parse(req.body);
    const r = await v3522.upsertCatalogItem(pool, { worldId, companyId, request: { referenceKey: b.referenceKey, status: b.status, unitPriceEur: b.unitPriceEur, ...(b.horecaPriceEur !== undefined ? {horecaPriceEur:b.horecaPriceEur}:{}), ...(b.distributorPriceEur !== undefined ? {distributorPriceEur:b.distributorPriceEur}:{}), channels: b.channels, ...(b.b2bReadyFrom !== undefined ? { b2bReadyFrom: b.b2bReadyFrom } : {}), ...(b.expectedVersion !== undefined ? { expectedVersion: b.expectedVersion } : {}) }, now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  const CampBody = z.object({ kind: z.enum(['social', 'search']), budgetEur: z.number().min(0).max(1e8), district: z.string().min(3).max(40), geoIndex: z.number().int().min(0).max(20) });
  app.post('/api/v1/commercial/campaigns/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.campaignPlan(pool, worldId, companyId, CampBody.parse(req.body),clock.now()); });
  const MarketingBody = z.object({kind:z.enum(['awareness','visual_identity','design_packaging','rebrand']),budgetEur:z.number().min(0).max(1e8)});
  app.get('/api/v1/commercial/retail-marketing',async req=>{const {companyId}=await d.requireOnboarded(req);return v3522.retailMarketingView(pool,worldId,companyId,clock.now());});
  app.post('/api/v1/commercial/retail-marketing/preview',async req=>{const {companyId}=await d.requireOnboarded(req);return v3522.retailMarketingInvestment(pool,{worldId,companyId,...MarketingBody.parse(req.body),now:clock.now(),commit:false,idempotencyKey:'preview'});});
  app.post('/api/v1/commercial/retail-marketing',async req=>{const {companyId}=await d.requireOnboarded(req);const b=MarketingBody.extend({expectedSpendEur:z.string().regex(/^\d+\.\d{2}$/),expectedPointsAfter:z.number().min(0).max(100)}).parse(req.body);return v3522.retailMarketingInvestment(pool,{worldId,companyId,...b,now:clock.now(),commit:true,idempotencyKey:d.idem(req)});});
  // ---------------------------------------------------------------------------------------------- M12-B04 acquisizione B2B
  const LeadBody = z.object({ district: z.string().min(3).max(40), budgetEur: z.number().min(0).max(1e8) });
  app.post('/api/v1/commercial/campaigns/leads/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); const b = LeadBody.parse(req.body); return v3522.leadCampaignPreview(pool, worldId, companyId, { ...b, now: clock.now() }); });
  app.post('/api/v1/commercial/campaigns/leads', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); const b = LeadBody.extend({ expectedSpendEur: z.string().regex(/^\d+(\.\d{1,2})?$/) }).parse(req.body);
    const r = await v3522.authorizeLeadCampaign(pool, { worldId, companyId, district: b.district, budgetEur: b.budgetEur, expectedSpendEur: b.expectedSpendEur, idempotencyKey: d.idem(req), now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  const PrivBody = z.object({ district: z.string().min(3).max(40), kind: z.enum(['social', 'search']), budgetEur: z.number().min(0).max(1e8) });
  app.post('/api/v1/commercial/campaigns/private/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); const b = PrivBody.parse(req.body); return v3522.privateCampaignPreview(pool, worldId, companyId, { ...b, now: clock.now() }); });
  app.post('/api/v1/commercial/campaigns/private', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); const b = PrivBody.extend({ expectedSpendEur: z.string().regex(/^\d+(\.\d{1,2})?$/) }).parse(req.body);
    const r = await v3522.authorizePrivateCampaign(pool, { worldId, companyId, ...b, idempotencyKey: d.idem(req), now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  // ------------------------------------------------------------------------------------------ M12-B07-B (N1, N8, N9)
  app.get('/api/v1/commercial/satisfaction', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.satisfactionView(pool, worldId, companyId); });
  app.get<{ Params: { id: string } }>('/api/v1/commercial/retail/centers/:id/ecommerce', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.ecommerceView(pool, worldId, companyId, z.string().uuid().parse(req.params.id), clock.now()); });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/retail/centers/:id/ecommerce', async (req) => { const { companyId } = await d.requireOnboarded(req); const b = z.object({ enabled: z.boolean() }).parse(req.body); return v3522.setEcommerce(pool, { worldId, companyId, centerId: z.string().uuid().parse(req.params.id), enabled: b.enabled }); });
  app.put<{ Params: { id: string } }>('/api/v1/commercial/retail/centers/:id/ecommerce-prices', async (req) => { const { companyId } = await d.requireOnboarded(req); const b = z.object({ referenceKey: z.string().min(5).max(120), unitPriceEur: Price, active: z.boolean() }).parse(req.body); return v3522.setEcomPrice(pool, { worldId, companyId, centerId: z.string().uuid().parse(req.params.id), ...b }); });
  app.get('/api/v1/commercial/distributors', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.distributorChannelView(pool, worldId, companyId); });
  // M12-B09: agenti (N11-A) e fiere (N11-F), sandbox b09_v1
  const AgentHire = z.object({ type: z.string().min(2).max(60), homeDistrict: z.string().min(3).max(40), category: z.enum(['oil', 'table']).nullable().optional() });
  app.get('/api/v1/commercial/agents/b09', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.agentsView(pool, worldId, companyId, clock.now()); });
  app.post('/api/v1/commercial/agents/hire/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.hireAgent(pool, { worldId, companyId, ...AgentHire.parse(req.body), idempotencyKey: 'preview', now: clock.now(), commit: false }); });
  app.post('/api/v1/commercial/agents/hire', async (req, reply) => { const { companyId } = await d.requireOnboarded(req); const r = await v3522.hireAgent(pool, { worldId, companyId, ...AgentHire.parse(req.body), idempotencyKey: d.idem(req), now: clock.now(), commit: true }); return reply.code('created' in r && r.created === false ? 200 : 201).send(r); });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/agents/:id/followup', async req=>{const {companyId}=await d.requireOnboarded(req);return v3522.setAgentFollowup(pool,{worldId,companyId,agentId:z.string().uuid().parse(req.params.id),pct:z.object({pct:z.number().int().min(0).max(100)}).parse(req.body).pct});});
  app.post<{ Params: { id: string } }>('/api/v1/commercial/crm/:id/ko', async req=>{const {companyId}=await d.requireOnboarded(req);return v3522.markLeadKo(pool,{worldId,companyId,entryId:z.string().uuid().parse(req.params.id)});});
  app.post<{ Params: { id: string } }>('/api/v1/commercial/agents/:id/renew', async req => {
    const {companyId}=await d.requireOnboarded(req);
    return v3522.renewAgent(pool,{worldId,companyId,agentId:z.string().uuid().parse(req.params.id),expectedPeriodNo:z.object({expectedPeriodNo:z.number().int().positive()}).parse(req.body).expectedPeriodNo,now:clock.now()});
  });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/agents/:id/dismiss', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.dismissAgent(pool, { worldId, companyId, agentId: z.string().uuid().parse(req.params.id), now: clock.now() }); });
  const FairReg = z.object({ fair: z.string().min(2).max(60), stand: z.number().int().min(1).max(4), category: z.enum(['oil', 'table']).nullable().optional() });
  app.get('/api/v1/commercial/fairs/b09', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.fairsB09View(pool, worldId, companyId, clock.now()); });
  app.post('/api/v1/commercial/fairs/register/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.registerFair(pool, { worldId, companyId, ...FairReg.parse(req.body), idempotencyKey: 'preview', now: clock.now(), commit: false }); });
  app.post('/api/v1/commercial/fairs/register', async (req, reply) => { const { companyId } = await d.requireOnboarded(req); const r = await v3522.registerFair(pool, { worldId, companyId, ...FairReg.parse(req.body), idempotencyKey: d.idem(req), now: clock.now(), commit: true }); return reply.code('created' in r && r.created === false ? 200 : 201).send(r); });
  app.get('/api/v1/commercial/gdo', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.gdoView(pool, worldId, companyId, clock.now()); });
  const GdoLead = z.object({ district: z.string().min(3).max(40), customerType: z.enum(['GDO', 'Private label']), category: z.enum(['oil', 'table']), budgetEur: z.number().min(0).max(1e8) });
  app.post('/api/v1/commercial/gdo/leads/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.gdoLeadCampaign(pool, { worldId, companyId, ...GdoLead.parse(req.body), idempotencyKey: 'preview', now: clock.now(), commit: false }); });
  app.post('/api/v1/commercial/gdo/leads', async (req, reply) => { const { companyId } = await d.requireOnboarded(req); const r = await v3522.gdoLeadCampaign(pool, { worldId, companyId, ...GdoLead.parse(req.body), idempotencyKey: d.idem(req), now: clock.now(), commit: true }); return reply.code('replay' in r && r.replay ? 200 : 201).send(r); });
  const GdoBid = z.object({ referenceKey: z.string().min(5).max(120), unitPriceEur: z.number().positive().max(1e6), confirmRisk: z.boolean().optional() });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/gdo/tenders/:id/bids/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.gdoBid(pool, { worldId, companyId, tenderId: z.string().uuid().parse(req.params.id), ...GdoBid.parse(req.body), now: clock.now(), commit: false }); });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/gdo/tenders/:id/bids', async (req, reply) => { const { companyId } = await d.requireOnboarded(req); return reply.code(201).send(await v3522.gdoBid(pool, { worldId, companyId, tenderId: z.string().uuid().parse(req.params.id), ...GdoBid.parse(req.body), now: clock.now(), commit: true })); });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/gdo/contracts/:id/withdraw/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.withdrawContract(pool, { worldId, companyId, contractId: z.string().uuid().parse(req.params.id), now: clock.now(), commit: false }); });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/gdo/contracts/:id/withdraw', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.withdrawContract(pool, { worldId, companyId, contractId: z.string().uuid().parse(req.params.id), now: clock.now(), commit: true }); });
  app.get('/api/v1/commercial/b2b/pipeline', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.b2bPipelineView(pool, worldId, companyId, clock.now()); });
  // ---------------------------------------------------------------------------------------------- M07-S02
  app.get('/api/v1/commercial/crm', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.crmView(pool, worldId, companyId); });
  const AgentsBody = z.object({ staff: z.array(z.object({ type: z.string().min(2).max(60), count: z.number().int().min(0).max(1000) })).max(20) });
  app.post('/api/v1/commercial/agents/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.agentsPreview(pool, worldId, companyId, AgentsBody.parse(req.body).staff); });
  app.post('/api/v1/commercial/agents', async (req) => {
    await d.requireOnboarded(req);
    throw new DomainError('ACTION_BLOCKED', v3522.COMMERCIAL_BLOCKS.agents.message, { reason: v3522.COMMERCIAL_BLOCKS.agents.reason, key: v3522.COMMERCIAL_BLOCKS.agents.key });
  });
  app.post('/api/v1/commercial/b2b/dispatch',async req=>{const {companyId}=await d.requireOnboarded(req);return v3522.retryB2BDispatch(pool,worldId,companyId,clock.now());});
  app.get('/api/v1/commercial/b2b', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.b2bView(pool, worldId, companyId, clock.now()); });
  const Id = z.string().uuid();
  for (const decision of ['accept', 'reject'] as const) {
    app.post<{ Params: { id: string } }>(`/api/v1/commercial/b2b/offers/:id/${decision}`, async (req, reply) => {
      const { companyId } = await d.requireOnboarded(req);
      const orderId = Id.parse(req.params.id);
      const fn = decision === 'accept' ? v3522.acceptB2BOffer : v3522.rejectB2BOffer;
      const r = await fn(pool, { worldId, companyId, orderId, idempotencyKey: d.idem(req), now: clock.now() });
      return reply.code(r.created ? 201 : 200).send(r);
    });
  }
  // Patch 7 D: pianificazione HoReCa, preventivo senza effetti e autorizzazione esplicita.
  const ProductionBody = z.object({ lineNo:z.number().int().min(0).max(2).optional(), siteId: Id, units: z.number().int().min(1).max(10_000_000) });
  app.get<{ Params: { id: string } }>('/api/v1/commercial/b2b/orders/:id/production', async req => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.orderProductionView(pool, worldId, companyId, Id.parse(req.params.id), clock.now(),z.coerce.number().int().min(0).max(2).default(0).parse((req.query as {lineNo?:unknown})?.lineNo));
  });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/b2b/orders/:id/production/preview', async req => {
    const { companyId, user } = await d.requireOnboarded(req); const b = ProductionBody.parse(req.body);
    return v3522.orderProduction(pool, { ...b, worldId, companyId, userId:user.id, orderId:Id.parse(req.params.id), now:clock.now(), idempotencyKey:'preview' }, false);
  });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/b2b/orders/:id/production', async (req,reply) => {
    const { companyId, user } = await d.requireOnboarded(req);
    const { expectedToken,...b } = ProductionBody.extend({ expectedToken:z.string().regex(/^[0-9a-f]{64}$/) }).parse(req.body);
    const result = await v3522.orderProduction(pool,{ ...b,worldId,companyId,userId:user.id,orderId:Id.parse(req.params.id),now:clock.now(),idempotencyKey:d.idem(req) },true,expectedToken);
    return reply.code(result.created?201:200).send(result);
  });
  const ReorderBody = z.object({ orderIds: z.array(Id).max(500), expectedVersion: z.number().int().min(1) });
  app.put('/api/v1/commercial/b2b/queue', async (req) => { const { companyId } = await d.requireOnboarded(req); const b = ReorderBody.parse(req.body); return v3522.reorderB2BQueue(pool, { worldId, companyId, orderIds: b.orderIds, expectedVersion: b.expectedVersion }); });
  app.get('/api/v1/commercial/retail', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.retailView(pool, worldId, companyId, clock.now()); });
  // ---------------------------------------------------------------------------------------------- 3.5.22.9 centro vendita
  const BuildBody = z.object({ siteId: Id, level: z.number().int().min(1).max(20), expectedCapexEur: z.string().regex(/^\d+(\.\d{1,2})?$/) });
  app.post('/api/v1/commercial/retail/centers', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); const b = BuildBody.parse(req.body);
    const r = await v3522.startRetailBuild(pool, { worldId, companyId, siteId: b.siteId, level: b.level, expectedCapexEur: b.expectedCapexEur, idempotencyKey: d.idem(req), now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  const RetailExpandBody=z.object({expectedLevel:z.number().int().min(1),expectedCostEur:z.string().regex(/^\d+(\.\d{1,2})?$/)});
  app.post<{Params:{id:string}}>('/api/v1/commercial/retail/centers/:id/expand',async(req,reply)=>{
    const {companyId}=await d.requireOnboarded(req);const b=RetailExpandBody.parse(req.body);
    const result=await v3522.startRetailExpansion(pool,{worldId,companyId,centerId:Id.parse(req.params.id),...b,idempotencyKey:d.idem(req),now:clock.now()});
    return reply.code(result.created?201:200).send(result);
  });
  const TransferBody = z.object({ lotId: Id, units: z.number().int().min(1).max(10_000_000) });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/retail/centers/:id/transfer', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); const b = TransferBody.parse(req.body);
    const r = await v3522.transferToRetail(pool, { worldId, companyId, centerId: Id.parse(req.params.id), lotId: b.lotId, units: b.units, idempotencyKey: d.idem(req), now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  const PriceBody = z.object({ referenceKey: z.string().min(5).max(200), unitPriceEur: z.string().regex(/^\d+(\.\d{1,4})?$/), active: z.boolean(), expectedVersion: z.number().int().min(1).optional() });
  app.put<{ Params: { id: string } }>('/api/v1/commercial/retail/centers/:id/prices', async (req) => {
    const { companyId } = await d.requireOnboarded(req); const b = PriceBody.parse(req.body);
    return v3522.setRetailPrice(pool, { now: clock.now(), worldId, companyId, centerId: Id.parse(req.params.id), referenceKey: b.referenceKey, unitPriceEur: b.unitPriceEur, active: b.active, ...(b.expectedVersion ? { expectedVersion: b.expectedVersion } : {}) });
  });
  app.post<{ Params: { id: string } }>('/api/v1/commercial/retail/centers/:id/collect', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const r = await v3522.collectRetail(pool, { worldId, companyId, centerId: Id.parse(req.params.id), idempotencyKey: d.idem(req), now: clock.now() });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  app.get<{ Params: { id: string } }>('/api/v1/commercial/retail/centers/:id/warehouse-lots', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return { lots: await v3522.retailTransferableLots(pool, worldId, companyId, Id.parse(req.params.id), clock.now()) };
  });
  // ---------------------------------------------------------------------------------------------- M07-S03
  app.get('/api/v1/commercial/fairs', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.fairsView(pool, worldId, companyId, clock.now()); });
  const FairBody = z.object({ fair: z.string().min(2).max(80), tier: z.number().int().min(1).max(10) });
  app.post('/api/v1/commercial/fairs/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.fairPreview(pool, worldId, companyId, FairBody.parse(req.body), clock.now()); });
  app.post('/api/v1/commercial/fairs/registrations', async (req) => {
    await d.requireOnboarded(req);
    throw new DomainError('ACTION_BLOCKED', v3522.S03_BLOCKS.fairs.message, { reason: v3522.S03_BLOCKS.fairs.reason, key: v3522.S03_BLOCKS.fairs.key });
  });
  app.get('/api/v1/commercial/certifications', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.certificationsView(pool, worldId, companyId, clock.now()); });
  app.post('/api/v1/commercial/certifications/applications', async (req) => {
    await d.requireOnboarded(req);
    const b = z.object({ scheme: z.enum(['bio', 'dop', 'abstract']) }).parse(req.body);
    const blk = b.scheme === 'bio' ? v3522.S03_BLOCKS.bio : b.scheme === 'dop' ? v3522.S03_BLOCKS.dop : v3522.COMMERCIAL_BLOCKS.acquisition;
    throw new DomainError('ACTION_BLOCKED', blk.message, { reason: blk.reason, key: blk.key });
  });
}
