import { v3522 } from '@olive/database';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IndustryRouteDeps } from './routes-industry-v3522';

/**
 * M10-S01 — Consorzi (OE-009), aste consortili (OE-034), conferimenti (OE-035). Tutte le mutazioni verificano lato
 * server adesione, ruolo (consigliere), ambito e stato; preventivo e conferma separati, chiave d'idempotenza.
 * Nessuna rotta crea commesse: la generazione è bloccata (P0-12, P0-24, P0-09).
 */
const Money = z.string().regex(/^\d+(\.\d{1,2})?$/);
export function registerConsortiumRoutes(app: FastifyInstance, d: IndustryRouteDeps & { worldId: string }) {
  const { pool, clock, worldId } = d;
  const code = (reply: { code: (n: number) => { send: (x: unknown) => unknown } }, r: { created?: boolean }) => reply.code(r.created === false ? 200 : 201).send(r);
  app.get('/api/v1/consortium', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.consortiumView(pool, worldId, companyId, clock.now()); });
  app.get('/api/v1/consortium/list', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.consortiumList(pool, worldId, companyId, clock.now()); });
  const Create = z.object({ name: z.string().min(1).max(80), districtId: z.string().min(1).max(40), entryFeeEur: Money, annualFeeEur: Money }).strict();
  app.post('/api/v1/consortium/create/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.consortiumCreateQuote(pool, worldId, companyId, Create.parse(req.body), clock.now());
  });
  app.post('/api/v1/consortium', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    return code(reply, await v3522.createConsortium(pool, { worldId, companyId, ...Create.parse(req.body), idempotencyKey: d.idem(req), now: clock.now() }));
  });
  app.get<{ Params: { id: string } }>('/api/v1/consortium/:id/join', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.consortiumJoinQuote(pool, worldId, companyId, z.string().uuid().parse(req.params.id), clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/consortium/:id/join', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    return code(reply, await v3522.requestJoin(pool, { worldId, companyId, consortiumId: z.string().uuid().parse(req.params.id), idempotencyKey: d.idem(req), now: clock.now() }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/consortium/requests/:id/withdraw', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.withdrawJoin(pool, { companyId, memberId: z.string().uuid().parse(req.params.id), now: clock.now() });
  });
  app.post<{ Params: { id: string } }>('/api/v1/consortium/requests/:id/decision', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ accept: z.boolean() }).strict().parse(req.body);
    return v3522.decideJoin(pool, { worldId, companyId, memberId: z.string().uuid().parse(req.params.id), accept: b.accept, now: clock.now() });
  });
  app.post('/api/v1/consortium/leave', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.leaveConsortium(pool, { worldId, companyId, now: clock.now() }); });
  app.post('/api/v1/consortium/dues/pay', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.payDues(pool, { worldId, companyId, now: clock.now() }); });
  // ---------------------------------------------------------------- M10-S02: donazioni (OE-093), governo, licenze (OE-036)
  app.post('/api/v1/consortium/donations/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ amountEur: Money.optional() }).strict().parse(req.body ?? {});
    return v3522.donationQuote(pool, worldId, companyId, b.amountEur ?? null);
  });
  app.post('/api/v1/consortium/donations', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ amountEur: Money }).strict().parse(req.body);
    return code(reply, await v3522.donate(pool, { worldId, companyId, amountEur: b.amountEur, idempotencyKey: d.idem(req), now: clock.now() }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/consortium/elections/:id/candidacy', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    return code(reply, await v3522.standCandidate(pool, { companyId, electionId: z.string().uuid().parse(req.params.id), now: clock.now() }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/consortium/elections/:id/ballot', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ candidateCompanyId: z.string().uuid() }).strict().parse(req.body);
    return code(reply, await v3522.castBallot(pool, { companyId, electionId: z.string().uuid().parse(req.params.id), candidateCompanyId: b.candidateCompanyId, now: clock.now() }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/consortium/vacancies/:id/election', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    return reply.code(201).send(await v3522.requestElection(pool, { worldId, companyId, vacancyId: z.string().uuid().parse(req.params.id), now: clock.now() }));
  });
  app.get('/api/v1/consortium/licenses', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.licensesView(pool, worldId, companyId); });
  // ---------------------------------------------------------------- commesse, aste, conferimenti
  app.get('/api/v1/consortium/contracts', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.consortiumContractsView(pool, worldId, companyId, clock.now()); });
  app.get<{ Params: { id: string } }>('/api/v1/consortium/contracts/:id', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    return v3522.consortiumContractDetail(pool, worldId, companyId, z.string().uuid().parse(req.params.id), clock.now());
  });
  const Discount = z.number().gt(0).lt(1);
  app.post<{ Params: { id: string } }>('/api/v1/consortium/contracts/:id/bid/preview', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ discount: Discount.optional() }).strict().parse(req.body ?? {});
    return v3522.consortiumBidQuote(pool, worldId, companyId, z.string().uuid().parse(req.params.id), b.discount ?? null, clock.now());
  });
  app.post<{ Params: { id: string } }>('/api/v1/consortium/contracts/:id/bid', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ discount: Discount, expectedGuaranteeEur: Money.optional() }).strict().parse(req.body);
    return code(reply, await v3522.placeConsortiumBid(pool, { worldId, companyId, contractId: z.string().uuid().parse(req.params.id), discount: b.discount, idempotencyKey: d.idem(req), now: clock.now(),
      ...(b.expectedGuaranteeEur ? { expectedGuaranteeEur: b.expectedGuaranteeEur } : {}) }));
  });
  app.post<{ Params: { id: string } }>('/api/v1/consortium/contracts/:id/contributions', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = z.object({ lotId: z.string().uuid(), units: z.number().int().positive() }).strict().parse(req.body);
    return code(reply, await v3522.contributeToContract(pool, { worldId, companyId, contractId: z.string().uuid().parse(req.params.id), lotId: b.lotId, units: b.units, idempotencyKey: d.idem(req), now: clock.now() }));
  });
}
