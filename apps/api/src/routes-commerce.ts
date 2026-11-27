import {
  acceptCommission, cancelOrder, cancelScheduled, companyContracts, companyForUser, companyOrders, createBrand, createSku, deliverCommission,
  financialStatements, latestReferencePrices, listCalendar, listOpportunities, loadWorldCtx, marketingOverview, orderBook, placeOrder, recentTrades,
  applyCertification, certificationCatalog, certificationQuote, listCertifications, withdrawCertification,
  applyLoan, financeOverview, loanQuote, repayLoan, restructure, runCampaign, runIdempotent, scheduleOperation, seasonOf, tradableSpecs, upgradeNetwork, withTx, type Pool,
} from '@olive/database';
import {
  BrandRequest, CalendarRequest, CertificationRequest, LoanRequest, RepayRequest, CampaignRequest, DeliveryRequest, DomainError, MarketOrderRequest, SkuRequest, type UserDto,
} from '@olive/shared';
import type { Clock } from '@olive/simulation';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** Endpoint commerciali (§13–§15, §4 calendario, §17 rendiconti). */
export function registerCommerceRoutes(app: FastifyInstance, deps: { pool: Pool; clock: Clock; world: () => string }) {
  const { pool, clock } = deps;
  /** Mondo della richiesta: pubblico, oppure il sandbox del tutorial (v3.5.1 §11) con il suo clock. */
  const W = deps.world;
  const requireCompany = async (req: FastifyRequest) => {
    const user = req.user as UserDto | null;
    if (!user) throw new DomainError('UNAUTHENTICATED', 'Autenticazione richiesta');
    const company = await companyForUser(pool, W(), user.id);
    if (!company) throw new DomainError('NOT_FOUND', 'Costituisci prima un’azienda');
    return { user, companyId: company.id };
  };
  const command = async <T>(req: FastifyRequest, reply: FastifyReply, name: string, body: unknown,
    fn: (tx: Parameters<Parameters<typeof withTx>[1]>[0], c: { userId: string; companyId: string; at: Date }) => Promise<T>) => {
    const { user, companyId } = await requireCompany(req);
    const k = req.headers['idempotency-key'];
    if (typeof k !== 'string' || k.length < 8 || k.length > 128) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key obbligatorio');
    const at = clock.now();
    const r = await withTx(pool, (tx) => runIdempotent(tx, { actorId: user.id, command: name, key: k, body }, async () => ({
      statusCode: 201, body: await fn(tx, { userId: user.id, companyId, at }) })));
    if (r.replayed) reply.header('Idempotent-Replayed', 'true');
    return reply.status(r.statusCode).send(r.body);
  };

  // ---- Mercato secondario
  app.get<{ Querystring: { spec?: string } }>('/api/v1/market/secondary/book', async (req) => {
    await requireCompany(req);
    return { orders: await orderBook(pool, W(), clock.now(), req.query.spec || undefined), serverNow: clock.now().toISOString() };
  });
  app.get('/api/v1/market/secondary/reference', async (req) => {
    await requireCompany(req);
    return { specs: tradableSpecs(), reference: await latestReferencePrices(pool, W()), trades: await recentTrades(pool, W(), null, 40) };
  });
  app.get('/api/v1/market/secondary/orders', async (req) => {
    const { companyId } = await requireCompany(req);
    return { orders: await companyOrders(pool, companyId), trades: await recentTrades(pool, W(), companyId, 50) };
  });
  app.post('/api/v1/market/secondary/orders', async (req, reply) => {
    const body = MarketOrderRequest.parse(req.body);
    return command(req, reply, 'market.order', body, (tx, c) => placeOrder(tx, { ...body, worldId: W(), companyId: c.companyId, at: c.at, actor: `user:${c.userId}` }));
  });
  app.delete<{ Params: { id: string } }>('/api/v1/market/secondary/orders/:id', async (req, reply) => {
    const orderId = req.params.id;
    return command(req, reply, 'market.cancel', { orderId }, (tx, c) => cancelOrder(tx, { companyId: c.companyId, orderId, at: c.at }));
  });

  // ---- Marketing e rete
  app.get('/api/v1/marketing', async (req) => {
    const { companyId } = await requireCompany(req);
    return marketingOverview(pool, companyId);
  });
  app.post('/api/v1/brands', async (req, reply) => {
    const body = BrandRequest.parse(req.body);
    return command(req, reply, 'brand.create', body, (tx, c) => createBrand(tx, { worldId: W(), companyId: c.companyId, name: body.name, at: c.at }));
  });
  app.post('/api/v1/skus', async (req, reply) => {
    const body = SkuRequest.parse(req.body);
    return command(req, reply, 'sku.create', body, (tx, c) => createSku(tx, { worldId: W(), companyId: c.companyId, ...body, at: c.at }));
  });
  app.post('/api/v1/campaigns', async (req, reply) => {
    const body = CampaignRequest.parse(req.body);
    return command(req, reply, 'campaign.run', body, async (tx, c) => {
      const ctx = await loadWorldCtx(tx, W());
      return runCampaign(tx, { worldId: W(), companyId: c.companyId, ...body, season: Math.max(1, seasonOf(ctx, c.at).seasonNo), at: c.at });
    });
  });
  app.post('/api/v1/networks/upgrade', async (req, reply) =>
    command(req, reply, 'network.upgrade', {}, (tx, c) => upgradeNetwork(tx, { worldId: W(), companyId: c.companyId, at: c.at })));

  // ---- Commesse
  app.get('/api/v1/contracts/opportunities', async (req) => {
    const { companyId } = await requireCompany(req);
    return { ...(await listOpportunities(pool, companyId, clock.now())), serverNow: clock.now().toISOString() };
  });
  app.get('/api/v1/contracts', async (req) => {
    const { companyId } = await requireCompany(req);
    return { contracts: await companyContracts(pool, companyId), serverNow: clock.now().toISOString() };
  });
  app.post<{ Params: { id: string } }>('/api/v1/contracts/:id/accept', async (req, reply) => {
    const orderId = req.params.id;
    return command(req, reply, 'contract.accept', { orderId }, (tx, c) => acceptCommission(tx, { worldId: W(), companyId: c.companyId, orderId, at: c.at }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/contracts/:id/deliver', async (req, reply) => {
    const body = DeliveryRequest.parse(req.body);
    const orderId = req.params.id;
    return command(req, reply, 'contract.deliver', { ...body, orderId }, (tx, c) => deliverCommission(tx, { worldId: W(), companyId: c.companyId, orderId, lots: body.lots, at: c.at }));
  });

  // ---- Calendario premium
  app.get('/api/v1/calendar/operations', async (req) => {
    const { companyId } = await requireCompany(req);
    return { scheduled: await listCalendar(pool, companyId), serverNow: clock.now().toISOString() };
  });
  app.post('/api/v1/calendar/operations', async (req, reply) => {
    const body = CalendarRequest.parse(req.body);
    return command(req, reply, 'calendar.schedule', body, (tx, c) =>
      scheduleOperation(tx, { worldId: W(), companyId: c.companyId, userId: c.userId, at: c.at, startAt: new Date(body.startAt), label: body.label,
        ...(body.kind === 'farm_task' ? { kind: 'farm_task' as const, request: body.request } : { kind: 'process' as const, request: body.request }) }));
  });
  app.delete<{ Params: { id: string } }>('/api/v1/calendar/operations/:id', async (req, reply) => {
    const id = req.params.id;
    return command(req, reply, 'calendar.cancel', { id }, (tx, c) => cancelScheduled(tx, { companyId: c.companyId, id, at: c.at }));
  });

  // ---- Finanza (M5): credito, imposte, chiusure d'annata, crisi
  app.get('/api/v1/finance/overview', async (req) => {
    const { companyId } = await requireCompany(req);
    return financeOverview(pool, W(), companyId, clock.now());
  });
  app.post('/api/v1/loans/quote', async (req) => {
    const { companyId } = await requireCompany(req);
    return loanQuote(pool, W(), companyId, LoanRequest.parse(req.body), clock.now());
  });
  app.post('/api/v1/loans/apply', async (req, reply) => {
    const body = LoanRequest.parse(req.body);
    return command(req, reply, 'loan.apply', body, (tx, c) => applyLoan(tx, { worldId: W(), companyId: c.companyId, ...body, at: c.at }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/loans/:id/repay', async (req, reply) => {
    const body = RepayRequest.parse(req.body);
    const loanId = req.params.id;
    return command(req, reply, 'loan.repay', { ...body, loanId }, (tx, c) => repayLoan(tx, { companyId: c.companyId, loanId, amount: body.amount, at: c.at }));
  });
  app.post('/api/v1/finance/restructure', async (req, reply) =>
    command(req, reply, 'finance.restructure', {}, (tx, c) => restructure(tx, { worldId: W(), companyId: c.companyId, at: c.at })));

  // ---- Rendiconti
  app.get('/api/v1/finance/statements', async (req) => {
    const { companyId } = await requireCompany(req);
    return financialStatements(pool, companyId, clock.now());
  });

  // ---- Certificazioni (M5, catalogo v3.0): BIO di appezzamenti e stabilimenti, DOP di appezzamenti
  app.get('/api/v1/certifications', async (req) => {
    const { companyId } = await requireCompany(req);
    return { certifications: await listCertifications(pool, companyId), catalog: certificationCatalog() };
  });
  app.post('/api/v1/certifications/quote', async (req) => {
    const { companyId } = await requireCompany(req);
    const body = CertificationRequest.parse(req.body);
    const q = await certificationQuote(pool, companyId, body.scope, body.targetId, body.scheme);
    return { ...q, application: q.application.toFixed(2), maintenance: q.maintenance.toFixed(2) };
  });
  app.post('/api/v1/certifications', async (req, reply) => {
    const body = CertificationRequest.parse(req.body);
    return command(req, reply, 'certification.apply', body, (tx, c) => applyCertification(tx, { worldId: W(), companyId: c.companyId, ...body, at: c.at }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/certifications/:id/withdraw', async (req, reply) => {
    const certificationId = req.params.id;
    return command(req, reply, 'certification.withdraw', { certificationId }, (tx, c) => withdrawCertification(tx, { companyId: c.companyId, certificationId, at: c.at }));
  });
}
