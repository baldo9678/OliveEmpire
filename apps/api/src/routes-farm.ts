import { TABLE_ELIGIBLE_CALIBRES, harvestQuality, v355 } from '@olive/balance';
import {
  buyFarmEquipment, buyFromOfficialMarket, careQuote, listFarmEquipment, companyForUser, farmCatalog, installIrrigation, landQuotes, latestOfficialQuotes, listLots, listOperations,
  listPlots, nurseryQuote, plantNursery, purchaseEmptyLand, purchaseRootedOrchard, quoteFarmTask, regionalEvents, resumeOperation,
  rootedQuote, runIdempotent, scrapLot, sellToOfficialMarket, startFarmTask, stopOperation, withTx, type Pool, inTransitLots, } from '@olive/database';
import {
  DomainError, FarmEquipmentPurchase, FarmTaskRequest, NurseryQuoteQuery, OfficialTradeRequest, OrchardQuoteQuery, PlantOrchardRequest, PurchaseLandRequest,
  PurchaseOrchardRequest, type UserDto,
} from '@olive/shared';
import type { Clock } from '@olive/simulation';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Endpoint della vertical slice agricola (§21). Ogni comando mutante: autenticazione, appartenenza,
 * idempotenza, validazione server-side; l'interfaccia invia solo intenti, mai rese o saldi.
 */
export function registerFarmRoutes(app: FastifyInstance, deps: { pool: Pool; clock: Clock; world: () => string }) {
  const { pool, clock } = deps;
  /** Mondo della richiesta: pubblico, oppure il sandbox del tutorial (v3.5.1 §11) con il suo clock. */
  const W = deps.world;

  const requireUser = (req: FastifyRequest): UserDto => {
    if (!req.user) throw new DomainError('UNAUTHENTICATED', 'Autenticazione richiesta');
    return req.user;
  };
  const requireCompany = async (req: FastifyRequest) => {
    const user = requireUser(req);
    const company = await companyForUser(pool, W(), user.id);
    if (!company) throw new DomainError('NOT_FOUND', 'Costituisci prima un’azienda');
    return { user, companyId: company.id };
  };
  const key = (req: FastifyRequest) => {
    const k = req.headers['idempotency-key'];
    if (typeof k !== 'string' || k.length < 8 || k.length > 128) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key obbligatorio');
    return k;
  };
  /** Esegue un comando idempotente in transazione e risponde con lo stato restituito. */
  const command = async <T>(req: FastifyRequest, reply: FastifyReply, name: string, body: unknown, fn: (tx: Parameters<Parameters<typeof withTx>[1]>[0], ctx: { userId: string; companyId: string; at: Date }) => Promise<T>) => {
    const { user, companyId } = await requireCompany(req);
    const k = key(req);
    const at = clock.now();
    const r = await withTx(pool, (tx) => runIdempotent(tx, { actorId: user.id, command: name, key: k, body }, async () => ({
      statusCode: 201, body: await fn(tx, { userId: user.id, companyId, at }),
    })));
    if (r.replayed) reply.header('Idempotent-Replayed', 'true');
    return reply.status(r.statusCode).send(r.body);
  };

  // ---------------------------------------------------------------- cataloghi
  app.get('/api/v1/catalog/farm', async (req) => { requireUser(req); return farmCatalog(); });

  app.get('/api/v1/catalog/orchards', async (req) => {
    requireUser(req);
    const q = OrchardQuoteQuery.parse(req.query);
    const lands = await landQuotes(pool, W(), q.regionCode, q.hectares);
    // Le lavorazioni già eseguite dipendono dal momento dell'annata: il preventivo vale ora.
    const care = await careQuote(pool, W(), q.regionCode, q.hectares, clock.now());
    return {
      quotedAt: clock.now().toISOString(),
      quotes: lands.map((l) => ({ templateId: l.templateId, fertility: l.fertility, water: l.water, slope: l.slope,
        ...rootedQuote({ hectares: q.hectares, fertility: l.fertility, water: l.water, slope: l.slope, cultivarCode: q.cultivarCode, systemCode: q.systemCode, age: q.age }, care) })),
    };
  });

  app.get('/api/v1/catalog/nursery', async (req) => {
    requireUser(req);
    const q = NurseryQuoteQuery.parse(req.query);
    return nurseryQuote(q.hectares, q.cultivarCode, q.systemCode, q.age);
  });

  // ---------------------------------------------------------------- terreni e impianti
  // v3.5.5 §0.1 R: niente terra nuda né vivaio per i nuovi acquisti; i terreni nudi già posseduti restano e si completano.
  app.post('/api/v1/land/purchase', async (req, reply) => {
    requireUser(req);
    const body = PurchaseLandRequest.parse(req.body);
    if (v355.retired.bareLandPurchase) {
      throw new DomainError('RULE_RETIRED', 'La terra nuda non si compra più: scegli un uliveto già radicato del catalogo (v3.5.5)');
    }
    return command(req, reply, 'land.purchase', body, (tx, c) => purchaseEmptyLand(tx, { worldId: W(), companyId: c.companyId, ...body, at: c.at }));
  });

  app.post('/api/v1/orchards/purchase', async (req, reply) => {
    const body = PurchaseOrchardRequest.parse(req.body);
    return command(req, reply, 'orchard.purchase', body, (tx, c) => purchaseRootedOrchard(tx, { worldId: W(), companyId: c.companyId, ...body, at: c.at }));
  });

  app.post('/api/v1/orchards/plant', async (req, reply) => {
    const body = PlantOrchardRequest.parse(req.body);
    return command(req, reply, 'orchard.plant', body, (tx, c) => plantNursery(tx, { worldId: W(), companyId: c.companyId, ...body, at: c.at }));
  });

  app.post<{ Params: { id: string } }>('/api/v1/plots/:id/irrigation', async (req, reply) => {
    const plotId = req.params.id;
    return command(req, reply, 'plot.irrigation', { plotId }, (tx, c) => installIrrigation(tx, { worldId: W(), companyId: c.companyId, plotId, at: c.at }));
  });

  app.get('/api/v1/plots', async (req) => {
    const { companyId } = await requireCompany(req);
    const at = clock.now();
    return { plots: await listPlots(pool, W(), companyId, at), regionalEvents: await regionalEvents(pool, W(), at) };
  });

  // ---------------------------------------------------------------- lavorazioni e operazioni
  app.post('/api/v1/farm/tasks/quote', async (req) => {
    const { companyId } = await requireCompany(req);
    const body = FarmTaskRequest.parse(req.body);
    return quoteFarmTask(pool, W(), companyId, body, clock.now());
  });

  app.post('/api/v1/farm/tasks', async (req, reply) => {
    const body = FarmTaskRequest.parse(req.body);
    return command(req, reply, 'farm.task', body, (tx, c) => startFarmTask(tx, { ...body, worldId: W(), companyId: c.companyId, userId: c.userId, at: c.at }));
  });

  // ---------------------------------------------------------------- mezzi agricoli propri
  app.get('/api/v1/farm/equipment', async (req) => {
    const { companyId } = await requireCompany(req);
    return listFarmEquipment(pool, companyId, clock.now());
  });
  app.post('/api/v1/farm/equipment', async (req, reply) => {
    const body = FarmEquipmentPurchase.parse(req.body);
    return command(req, reply, 'farm.equipment.buy', body, (tx, c) => buyFarmEquipment(tx, { ...body, worldId: W(), companyId: c.companyId, at: c.at }));
  });

  app.get<{ Querystring: { active?: string } }>('/api/v1/operations', async (req) => {
    const { companyId } = await requireCompany(req);
    return { operations: await listOperations(pool, companyId, { activeOnly: req.query.active === '1' }), serverNow: clock.now().toISOString() };
  });

  app.post<{ Params: { id: string } }>('/api/v1/operations/:id/stop', async (req, reply) => {
    const operationId = req.params.id;
    return command(req, reply, 'operation.stop', { operationId }, (tx, c) => stopOperation(tx, { companyId: c.companyId, operationId, at: c.at }));
  });

  app.post<{ Params: { id: string } }>('/api/v1/operations/:id/resume', async (req, reply) => {
    const operationId = req.params.id;
    return command(req, reply, 'operation.resume', { operationId }, (tx, c) => resumeOperation(tx, { companyId: c.companyId, operationId, at: c.at }));
  });

  // ---------------------------------------------------------------- inventario
  app.get('/api/v1/inventory', async (req) => {
    const { companyId } = await requireCompany(req);
    const at = clock.now();
    return { lots: await listLots(pool, companyId, at), inTransit: await inTransitLots(pool, companyId), serverNow: at.toISOString() };
  });

  app.post<{ Params: { id: string } }>('/api/v1/inventory/:id/scrap', async (req, reply) => {
    const lotId = req.params.id;
    return command(req, reply, 'lot.scrap', { lotId }, (tx, c) => scrapLot(tx, { companyId: c.companyId, lotId, at: c.at }));
  });

  // ---------------------------------------------------------------- mercato ufficiale
  // v3.5.1 §6.1/§7: regole di idoneità del fresco servite dal catalogo versionato (nessuna costante nel client).
  app.get('/api/v1/market/official/prices', async () => ({ quotes: await latestOfficialQuotes(pool, W()), serverNow: clock.now().toISOString(),
    rules: { tableEligibleCalibres: TABLE_ELIGIBLE_CALIBRES, tableMinQuality: harvestQuality.tableMinQuality, oilMinQuality: harvestQuality.oilMinQuality } }));

  app.post('/api/v1/market/official/trades', async (req, reply) => {
    const body = OfficialTradeRequest.parse(req.body);
    return command<Record<string, unknown>>(req, reply, 'official.trade', body, (tx, c) =>
      body.side === 'sell'
        ? sellToOfficialMarket(tx, { worldId: W(), companyId: c.companyId, lotId: body.lotId, quantityKg: body.quantityKg, categoryCode: body.categoryCode, quoteId: body.quoteId, at: c.at })
        : buyFromOfficialMarket(tx, { worldId: W(), companyId: c.companyId, plotId: body.plotId, quantityKg: body.quantityKg, categoryCode: body.categoryCode, quoteId: body.quoteId, at: c.at }));
  });
}
