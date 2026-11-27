import {
  buildFacility, buyDrums, buyPackaging, machineSaleQuote, sellMachine, usedOffers, buyFarmEquipment, one, blendOils, packagingSupplierQuotes, shipmentsOf, companyForUser, conferFromGrowers, growerOffer, returnConsignment, industryCatalog, installMachine, listFacilities, maintainMachine, maintenanceOptions, many, quoteProcess, runIdempotent, startProcess, withTx,
  type Pool,
  listProductionOrders, quoteProductionOrder, resumeProductionOrder, startProductionOrder,
  enqueueMilling, cancelQueued, listMillingQueue, listAchievements,
  bookFarmer, searchFarmers, marketObservatory, cancelBooking, confermentSchedule, listFarmers, payPayable, addToRoster, removeFromRoster, renewRoster, quoteBookings, cashForecast,
} from '@olive/database';
import { MillingQueueRequest, DomainError, DrumPurchaseRequest, FacilityRequest, GrowerDeliveryRequest, InstallMachineRequest, MaintenanceRequest, PackagingRequest, ProcessRequestSchema, ProductionOrderSchema, FarmerBookingSchema, FarmerQuoteSchema, type UserDto } from '@olive/shared';
import { quoteFacility, requiredAreaM2, toMoneyString, type Clock } from '@olive/simulation';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** Endpoint industriali (§21): stabilimenti, macchine, packaging, processi. */
export function registerIndustryRoutes(app: FastifyInstance, deps: { pool: Pool; clock: Clock; world: () => string }) {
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

  app.get('/api/v1/catalog/industry', async (req) => { await requireCompany(req); return industryCatalog(); });

  app.post('/api/v1/facilities/quote', async (req) => {
    await requireCompany(req);
    const b = FacilityRequest.parse(req.body);
    const q = quoteFacility(b);
    return { ...q, buildingCost: toMoneyString(q.buildingCost), landCost: toMoneyString(q.landCost), total: toMoneyString(q.total) };
  });

  app.get('/api/v1/facilities', async (req) => {
    const { companyId } = await requireCompany(req);
    return { facilities: await listFacilities(pool, companyId, clock.now()), serverNow: clock.now().toISOString() };
  });

  app.post('/api/v1/facilities', async (req, reply) => {
    const body = FacilityRequest.parse(req.body);
    return command(req, reply, 'facility.build', body, (tx, c) => buildFacility(tx, { worldId: W(), companyId: c.companyId, ...body, at: c.at }));
  });

  app.post<{ Params: { id: string } }>('/api/v1/facilities/:id/machines', async (req, reply) => {
    const body = InstallMachineRequest.parse(req.body);
    const facilityId = req.params.id;
    return command(req, reply, 'facility.machine', { ...body, facilityId }, (tx, c) =>
      installMachine(tx, { worldId: W(), companyId: c.companyId, facilityId, machineCode: body.machineCode, size: body.size, at: c.at }));
  });

  // Conferimento dai produttori della zona (decisione del proprietario 26/11/2026).
  app.get('/api/v1/growers/offer', async (req) => {
    await requireCompany(req);
    return growerOffer(pool, W(), clock.now());
  });

  app.post('/api/v1/growers/deliveries', async (req, reply) => {
    const body = GrowerDeliveryRequest.parse(req.body);
    return command(req, reply, 'growers.delivery', body, (tx, c) =>
      conferFromGrowers(tx, { worldId: W(), companyId: c.companyId, facilityId: body.facilityId, quantityKg: body.quantityKg, at: c.at }));
  });

  app.post<{ Params: { id: string } }>('/api/v1/growers/deliveries/:id/return', async (req, reply) => {
    const lotId = req.params.id;
    return command(req, reply, 'growers.return', { lotId }, (tx, c) => returnConsignment(tx, { worldId: W(), companyId: c.companyId, lotId, at: c.at }));
  });

  // Manutenzione delle macchine (manuale v1.2 §8, catalogo v3.0 §5): opzioni con costo e stato risultante.
  app.get<{ Params: { id: string } }>('/api/v1/machines/:id/maintenance', async (req) => {
    const { companyId } = await requireCompany(req);
    const r = await maintenanceOptions(pool, companyId, req.params.id, clock.now());
    return { assetId: r.asset.id, serial: r.asset.serial, condition: r.condition, ageSeasons: r.age, structuralLimit: r.structuralLimit, options: r.options,
      category: r.category, wShare: r.wShare, lifeRemaining: r.lifeRemaining, lifeWarning: r.lifeWarning, qMalus: r.qMalus };
  });

  // v3.5.3 §9: usato — cessione al rivenditore NPC e acquisto dalle sue offerte (storico, seriale, condizione e vita invariati).
  app.get<{ Params: { id: string } }>('/api/v1/machines/:id/sale-quote', async (req) => {
    const { companyId } = await requireCompany(req);
    const s = await machineSaleQuote(pool, companyId, req.params.id, clock.now());
    return { assetId: s.asset.id, serial: s.asset.serial, offer: toMoneyString(s.offer), resale: toMoneyString(s.resale), book: toMoneyString(s.book),
      wShare: Number(s.wShare.toFixed(4)), ageSeasons: s.ageSeasons, scrapOnly: s.scrapOnly };
  });
  app.post<{ Params: { id: string } }>('/api/v1/machines/:id/sell', async (req, reply) => {
    const assetId = req.params.id;
    return command(req, reply, 'machine.sell', { assetId }, (tx, c) => sellMachine(tx, { worldId: W(), companyId: c.companyId, assetId, at: c.at }));
  });
  // v3.5.3 §3: blend di oli sfusi dei propri silos (anteprima e conferma).
  app.post('/api/v1/blends/preview', async (req) => {
    const c = await requireCompany(req);
    const body = req.body as { lots: Array<{ lotId: string; litres?: number }>; destinationSiloId: string };
    return withTx(pool, (tx) => blendOils(tx, { worldId: W(), companyId: c.companyId, lots: body.lots ?? [], destinationSiloId: body.destinationSiloId, at: clock.now(), preview: true }));
  });
  app.post('/api/v1/blends', async (req, reply) => {
    const body = req.body as { lots: Array<{ lotId: string; litres?: number }>; destinationSiloId: string };
    return command(req, reply, 'oil.blend', body, (tx, c) => blendOils(tx, { worldId: W(), companyId: c.companyId, lots: body.lots ?? [], destinationSiloId: body.destinationSiloId, at: c.at }));
  });
  app.get('/api/v1/used-machines', async (req) => { await requireCompany(req); return { offers: await usedOffers(pool, W()) }; });
  app.post<{ Params: { id: string }; Body: { facilityId?: string; regionCode?: string } }>('/api/v1/used-machines/:id/buy', async (req, reply) => {
    const offerId = req.params.id;
    const body = (req.body ?? {}) as { facilityId?: string; regionCode?: string };
    return command(req, reply, 'used.buy', { offerId, ...body }, async (tx, c) => {
      const o = await one<{ kind: string; asset_code: string }>(tx, 'SELECT kind, asset_code FROM used_machine_offers WHERE id = $1', [offerId]);
      if (o.kind === 'farm') {
        if (!body.regionCode) throw new DomainError('VALIDATION_ERROR', 'Scegli la regione di ricovero del mezzo');
        return buyFarmEquipment(tx, { worldId: W(), companyId: c.companyId, code: o.asset_code, regionCode: body.regionCode, at: c.at, usedOfferId: offerId });
      }
      if (!body.facilityId) throw new DomainError('VALIDATION_ERROR', 'Scegli lo stabilimento in cui installare la macchina');
      return installMachine(tx, { worldId: W(), companyId: c.companyId, facilityId: body.facilityId, machineCode: o.asset_code, at: c.at, usedOfferId: offerId });
    });
  });

  app.post<{ Params: { id: string } }>('/api/v1/machines/:id/maintenance', async (req, reply) => {
    const body = MaintenanceRequest.parse(req.body);
    const assetId = req.params.id;
    return command(req, reply, 'machine.maintenance', { ...body, assetId }, (tx, c) =>
      maintainMachine(tx, { worldId: W(), companyId: c.companyId, assetId, code: body.code, at: c.at }));
  });

  app.post<{ Params: { id: string } }>('/api/v1/facilities/:id/packaging', async (req, reply) => {
    const body = PackagingRequest.parse(req.body);
    const facilityId = req.params.id;
    return command(req, reply, 'facility.packaging', { ...body, facilityId }, (tx, c) =>
      buyPackaging(tx, { worldId: W(), companyId: c.companyId, facilityId, code: body.code, units: body.units, supplier: body.supplier, at: c.at }));
  });
  // v3.5.3 §13: preventivi del portale fornitori (prezzo merce, sconto, pallet, trasporto, consegnato, unitario, ETA).
  app.get<{ Querystring: { code?: string; units?: string } }>('/api/v1/suppliers/packaging/quotes', async (req) => {
    await requireCompany(req);
    return { quotes: packagingSupplierQuotes(String(req.query.code ?? ''), Number(req.query.units ?? 0)) };
  });
  app.get('/api/v1/shipments', async (req) => {
    const c = await requireCompany(req);
    return { shipments: await shipmentsOf(pool, c.companyId) };
  });

  // v3.1 §2.2: fusti alimentari riutilizzabili, acquistati in quantità (ognuno è un contenitore).
  // v3.5.3 §2: coda di molitura dei lotti già presenti e autorizzati (anche Base).
  app.post<{ Params: { id: string } }>('/api/v1/facilities/:id/milling-queue', async (req, reply) => {
    const body = MillingQueueRequest.parse(req.body);
    const facilityId = req.params.id;
    return command(req, reply, 'milling.enqueue', { ...body, facilityId }, (tx, c) =>
      enqueueMilling(tx, { worldId: W(), companyId: c.companyId, userId: c.userId, facilityId, lotIds: body.lotIds, priorityMode: body.priorityMode, at: c.at }));
  });
  app.get('/api/v1/achievements', async (req) => {
    const { companyId } = await requireCompany(req);
    return { achievements: await listAchievements(pool, companyId) };
  });
  app.get('/api/v1/milling-queue', async (req) => {
    const { companyId } = await requireCompany(req);
    return { queue: await listMillingQueue(pool, companyId, clock.now()) };
  });
  app.post<{ Params: { id: string } }>('/api/v1/milling-queue/:id/cancel', async (req, reply) =>
    command(req, reply, 'milling.cancel', { id: req.params.id }, (tx, c) => cancelQueued(tx, { companyId: c.companyId, queueId: req.params.id, at: c.at })));
  app.post<{ Params: { id: string } }>('/api/v1/facilities/:id/drums', async (req, reply) => {
    const body = DrumPurchaseRequest.parse(req.body);
    const facilityId = req.params.id;
    return command(req, reply, 'facility.drums', { ...body, facilityId }, (tx, c) =>
      buyDrums(tx, { worldId: W(), companyId: c.companyId, facilityId, nominal: body.nominal, count: body.count, at: c.at }));
  });

  app.post('/api/v1/processes/quote', async (req) => {
    const { companyId } = await requireCompany(req);
    const body = ProcessRequestSchema.parse(req.body);
    return quoteProcess(pool, companyId, body, clock.now());
  });

  app.post('/api/v1/processes', async (req, reply) => {
    const body = ProcessRequestSchema.parse(req.body);
    return command(req, reply, 'process.start', body, (tx, c) => startProcess(tx, { ...body, worldId: W(), companyId: c.companyId, userId: c.userId, at: c.at }));
  });

  // v3.5.1 §6: rete di agricoltori, conferimenti del sabato e scadenzario dei saldi.
  app.get('/api/v1/farmers', async (req) => {
    const { companyId } = await requireCompany(req);
    return withTx(pool, (tx) => listFarmers(tx, W(), companyId, clock.now()));
  });
  app.post<{ Params: { id: string } }>('/api/v1/farmers/:id/bookings', async (req, reply) => {
    const body = FarmerBookingSchema.parse(req.body);
    return command(req, reply, 'farmer.book', { ...body, farmerId: req.params.id }, (tx, c) =>
      bookFarmer(tx, { ...body, farmerId: req.params.id, worldId: W(), companyId: c.companyId, at: c.at }));
  });
  // Rosa personale (§6.2): aggiunta entro il limite della rete, rimozione, rinnovo annuo esplicito.
  app.post<{ Params: { id: string } }>('/api/v1/farmers/:id/roster', async (req, reply) =>
    command(req, reply, 'farmer.roster.add', { farmerId: req.params.id }, (tx, c) => addToRoster(tx, { worldId: W(), companyId: c.companyId, farmerId: req.params.id, at: c.at })));
  app.post<{ Params: { id: string } }>('/api/v1/farmers/:id/roster/remove', async (req, reply) =>
    command(req, reply, 'farmer.roster.remove', { farmerId: req.params.id }, (tx, c) => removeFromRoster(tx, { worldId: W(), companyId: c.companyId, farmerId: req.params.id, at: c.at })));
  app.post<{ Body: { regionCode?: string } }>('/api/v1/farmers/search', async (req, reply) => {
    const regionCode = String(req.body?.regionCode ?? '');
    return command(req, reply, 'farmer.search', { regionCode }, (tx, c) => searchFarmers(tx, { worldId: W(), companyId: c.companyId, regionCode, at: c.at }));
  });
  app.get('/api/v1/market/observatory', async (req) => {
    await requireCompany(req);
    return withTx(pool, (tx) => marketObservatory(tx, W(), clock.now()));
  });
  app.post('/api/v1/farmers/roster/renew', async (req, reply) =>
    command(req, reply, 'farmer.roster.renew', {}, (tx, c) => renewRoster(tx, { worldId: W(), companyId: c.companyId, at: c.at })));
  // Preventivo della convocazione (stesso calcolo della conferma, nessun effetto): fattura, anticipo, saldo, avvisi T36.
  app.post('/api/v1/farmers/quote', async (req) => {
    const { companyId } = await requireCompany(req);
    const body = FarmerQuoteSchema.parse(req.body);
    return withTx(pool, (tx) => quoteBookings(tx, { ...body, worldId: W(), companyId, at: clock.now() }));
  });
  app.get('/api/v1/cash/forecast', async (req) => {
    const { companyId } = await requireCompany(req);
    return cashForecast(pool, W(), companyId, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/conferments/:id/cancel', async (req, reply) =>
    command(req, reply, 'farmer.cancel', { id: req.params.id }, (tx, c) => cancelBooking(tx, { companyId: c.companyId, bookingId: req.params.id })));
  app.get('/api/v1/conferments', async (req) => {
    const { companyId } = await requireCompany(req);
    return confermentSchedule(pool, companyId);
  });
  app.post<{ Params: { id: string } }>('/api/v1/payables/:id/pay', async (req, reply) =>
    command(req, reply, 'payable.pay', { id: req.params.id }, (tx, c) => payPayable(tx, { companyId: c.companyId, payableId: req.params.id, at: c.at })));

  // v3.5.1 §8.4: ordini commerciali di produzione (un avvio, sottofasi orchestrate dal server).
  app.post('/api/v1/production-orders/quote', async (req) => {
    const { companyId } = await requireCompany(req);
    return quoteProductionOrder(pool, companyId, ProductionOrderSchema.parse(req.body), clock.now());
  });
  app.post('/api/v1/production-orders', async (req, reply) => {
    const body = ProductionOrderSchema.parse(req.body);
    return command(req, reply, 'production_order.start', body, (tx, c) => startProductionOrder(tx, { ...body, worldId: W(), companyId: c.companyId, userId: c.userId, at: c.at }));
  });
  app.get('/api/v1/production-orders', async (req) => {
    const { companyId } = await requireCompany(req);
    return { orders: await listProductionOrders(pool, companyId) };
  });
  app.post<{ Params: { id: string } }>('/api/v1/production-orders/:id/resume', async (req, reply) =>
    command(req, reply, 'production_order.resume', { id: req.params.id }, (tx, c) => resumeProductionOrder(tx, { companyId: c.companyId, orderId: req.params.id, at: c.at })));

  /** Ubicazioni dell'azienda con spazio libero (destinazioni di trasporto e uscite). */
  app.get('/api/v1/storage-locations', async (req) => {
    const { companyId } = await requireCompany(req);
    const rows = await many<{ id: string; type: string; name: string; capacity: string; unit: string; owner_name: string | null; status: string | null }>(pool,
      `SELECT s.id, s.type, s.name, s.capacity, s.unit, coalesce(f.name, p.name) AS owner_name, f.status::text AS status
         FROM storage_locations s LEFT JOIN facilities f ON f.id = s.facility_id LEFT JOIN land_plots p ON p.id = s.plot_id
        WHERE s.company_id = $1 AND s.type <> 'container' ORDER BY s.type, owner_name`, [companyId]);
    return { locations: rows.map((r) => ({ id: r.id, type: r.type, name: r.name, ownerName: r.owner_name, capacity: Number(r.capacity), unit: r.unit,
      operational: r.status === null || r.status === 'operational' })) };
  });

  app.get('/api/v1/facilities/area-check', async (req) => {
    await requireCompany(req);
    const q = req.query as { machines?: string; storageM2?: string };
    return { requiredM2: requiredAreaM2((q.machines ?? '').split(',').filter(Boolean), Number(q.storageM2 ?? 0)) };
  });
}
