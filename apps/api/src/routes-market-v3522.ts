import { v3522 } from '@olive/database';
import { DomainError } from '@olive/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IndustryRouteDeps } from './routes-industry-v3522';

/**
 * M06 prima tranche — mercato (OE-005), marketplace P2P (OE-023) e aste degli asset in consultazione (OE-024).
 * Comandi economici con Idempotency-Key; l'acquisto accetta il totale atteso del preventivo e il server ricalcola tutto
 * alla conferma (P0-22 pending: nessuna durata del preventivo).
 */
const Money = z.string().regex(/^\d+\.\d{2}$/);
const Price = z.string().regex(/^\d+(\.\d{1,4})?$/);
const Uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
const uuidOr404 = (id: string, what: string) => { if (!/^[0-9a-f-]{36}$/i.test(id)) throw new DomainError('NOT_FOUND', `${what} inesistente`); };

export function registerMarketRoutes(app: FastifyInstance, d: IndustryRouteDeps): void {
  const { pool, clock, worldId } = d;
  const created = <T extends { created: boolean }>(reply: { code: (n: number) => { send: (b: T) => unknown } }, r: T) => reply.code(r.created ? 201 : 200).send(r);
  app.get('/api/v1/market/overview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.marketOverview(pool, worldId, companyId, clock.now()); });
  app.get<{ Querystring: { product?: string; cultivar?: string; kind?: string } }>('/api/v1/market/p2p/listings', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const f = z.object({ product: z.enum(['FRESH_OLIVES', 'OIL', 'TABLE_OLIVES', 'PACKAGING']).optional(), cultivar: z.string().max(40).optional(), kind: z.enum(['fresh', 'bulk_container', 'packaged', 'packaging']).optional() }).parse(req.query ?? {});
    return v3522.listingsView(pool, worldId, companyId, f, clock.now());
  });
  const ListingBody = z.object({ lotId: Uuid, quantity: z.number().positive().max(1e9), unitPriceEur: Price, containerTerms: z.enum(['ceded', 'returnable']).optional() });
  app.post('/api/v1/market/p2p/listings/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.listingPreview(pool, worldId, companyId, ListingBody.parse(req.body), clock.now()); });
  app.post('/api/v1/market/p2p/listings', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    return created(reply, await v3522.createListing(pool, { worldId, companyId, request: ListingBody.parse(req.body), idempotencyKey: d.idem(req), now: clock.now() }));
  });
  const ListingBatchBody=z.object({requests:z.array(ListingBody).min(1).max(200)});
  app.post('/api/v1/market/p2p/listings/batch/preview',async req=>{const {user,companyId}=await d.requireOnboarded(req);const b=ListingBatchBody.parse(req.body);return v3522.publishListingBatch(pool,{worldId,companyId,userId:user.id,requests:b.requests,idempotencyKey:'preview',now:clock.now(),preview:true});});
  app.post('/api/v1/market/p2p/listings/batch',async(req,reply)=>{const {user,companyId}=await d.requireOnboarded(req);const b=ListingBatchBody.extend({expectedToken:z.string()}).parse(req.body);return created(reply,await v3522.publishListingBatch(pool,{worldId,companyId,userId:user.id,requests:b.requests,idempotencyKey:d.idem(req),now:clock.now(),preview:false,expectedToken:b.expectedToken}));});
  app.post<{ Params: { id: string } }>('/api/v1/market/p2p/listings/:id/price', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Inserzione');
    const b = z.object({ unitPriceEur: Price, expectedVersion: z.number().int().min(0).optional() }).parse(req.body);
    return v3522.updateListingPrice(pool, { companyId, listingId: req.params.id, unitPriceEur: b.unitPriceEur, now: clock.now(), ...(b.expectedVersion !== undefined ? { expectedVersion: b.expectedVersion } : {}) });
  });
  app.post<{ Params: { id: string } }>('/api/v1/market/p2p/listings/:id/withdraw', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Inserzione');
    return v3522.withdrawListing(pool, { companyId, listingId: req.params.id, now: clock.now() });
  });
  const BuyBody = z.object({ quantity: z.number().positive().max(1e9), destSiteId: Uuid });
  app.post<{ Params: { id: string } }>('/api/v1/market/p2p/listings/:id/quote', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Inserzione');
    return v3522.purchasePreview(pool, worldId, companyId, { listingId: req.params.id, ...BuyBody.parse(req.body) }, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/market/p2p/listings/:id/buy', async (req, reply) => {
    const { user, companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Inserzione');
    const b = BuyBody.extend({ expectedTotalEur: Money.optional() }).parse(req.body);
    return created(reply, await v3522.acceptListing(pool, { worldId, buyerId: companyId, userId: user.id, request: { listingId: req.params.id, quantity: b.quantity, destSiteId: b.destSiteId }, idempotencyKey: d.idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}) }));
  });
  app.get('/api/v1/market/contracts', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.contractsView(pool, worldId, companyId); });
  app.get('/api/v1/market/p2p/sellable-lots', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.sellableLotsView(pool, worldId, companyId, clock.now()); });
  // sottoregistro debiti verso fornitori (3.5.22.7): saldo su richiesta di qualsiasi obbligazione aperta
  app.post<{ Params: { id: string } }>('/api/v1/finance/supplier-payables/:id/pay', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Debito');
    d.idem(req);
    return created(reply, await v3522.payPayable(pool, { companyId, payableId: req.params.id, now: clock.now() }));
  });
  // M06-S03: aste degli asset (OE-024, OE-077, OE-078)
  app.get('/api/v1/market/auctions', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.auctionsView(pool, worldId, companyId, clock.now()); });
  const AuctionBody = z.object({ assetType: z.enum(['agri_machine', 'site', 'agri_plot']), assetId: Uuid, startPriceEur: Money });
  app.post('/api/v1/market/auctions/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.auctionPublishPreview(pool, worldId, companyId, AuctionBody.parse(req.body), clock.now()); });
  app.post('/api/v1/market/auctions', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    return created(reply, await v3522.publishAuction(pool, { worldId, companyId, request: AuctionBody.parse(req.body), idempotencyKey: d.idem(req), now: clock.now() }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/market/auctions/:id/cancel', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asta');
    return v3522.cancelAuction(pool, { companyId, auctionId: req.params.id, now: clock.now() });
  });
  app.post<{ Params: { id: string } }>('/api/v1/market/auctions/:id/bid/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asta');
    const b = z.object({ amountEur: Money.optional() }).parse(req.body ?? {});
    return v3522.bidPreview(pool, worldId, companyId, req.params.id, b.amountEur ?? null, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/market/auctions/:id/bid', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Asta');
    const b = z.object({ amountEur: Money }).parse(req.body);
    return created(reply, await v3522.placeBid(pool, { worldId, bidderId: companyId, auctionId: req.params.id, amountEur: b.amountEur, idempotencyKey: d.idem(req), now: clock.now() }));
  });
  // P0-13 (3.5.22.6): credito fornitori e scadenze (OE-081), separato dal fido bancario (M08)
  app.get('/api/v1/finance/supplier-credit', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.supplierCreditView(pool, worldId, companyId); });
  app.post<{ Params: { id: string } }>('/api/v1/finance/supplier-credit/:id/pay', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); uuidOr404(req.params.id, 'Debito');
    d.idem(req);
    return created(reply, await v3522.payPayableEarly(pool, { companyId, commitmentId: req.params.id, now: clock.now() }));
  });
}
