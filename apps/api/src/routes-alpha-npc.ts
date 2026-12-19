import { v3522 } from '@olive/database';
import { DomainError } from '@olive/shared';
import type { Clock } from '@olive/simulation';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';

/**
 * M12-B01 — Rotte del mercato NPC SPERIMENTALE: registrate soltanto dal server sandbox (`sandbox.ts`), mai dall'API
 * ordinaria. Il servizio verifica comunque la registrazione del mondo e rifiuta la produzione.
 */
export function registerAlphaNpcRoutes(app: FastifyInstance, d: { pool: pg.Pool; clock: Clock; worldId: string }) {
  const { pool, clock, worldId } = d;
  async function company(req: FastifyRequest) {
    const user = (req as unknown as { user: { id: string } | null }).user;
    if (!user) throw new DomainError('UNAUTHENTICATED', 'Autenticazione richiesta');
    const companyId = await v3522.companyForUser3522(pool, worldId, user.id);
    if (!companyId) throw new DomainError('NOT_FOUND', 'Azienda non ancora creata');
    return companyId;
  }
  const key = (req: FastifyRequest) => { const k = req.headers['idempotency-key']; if (typeof k !== 'string' || k.length < 8) throw new DomainError('VALIDATION_ERROR', 'Header idempotency-key obbligatorio'); return k; };
  const Buy = z.object({ expectedMaturity: z.enum(["green", "turning", "black", "early", "optimal", "late"]).optional(), siteId: z.string().uuid(), product: z.enum(['fresh_oil', 'fresh_table']), category: z.string().optional(), kg: z.number().positive(), expectedTotalEur: z.string().optional() }).refine(b=>b.product!=='fresh_table'||['green','turning','black'].includes(b.expectedMaturity??''), {message:'Seleziona esplicitamente la maturazione delle olive da mensa',path:['expectedMaturity']});
  const Sell = z.object({ lotId: z.string().uuid(), quantity: z.number().positive(), expectedTotalEur: z.string().optional() });
  app.get('/api/v1/alpha/npc-market', async (req) => v3522.npcMarketView(pool, worldId, await company(req), clock.now()));
  app.post('/api/v1/alpha/npc-market/buy/quote', async (req) => { const b = Buy.parse(req.body); return v3522.npcBuy(pool, { worldId, companyId: await company(req), ...b, idempotencyKey: 'quote', now: clock.now(), commit: false }); });
  app.post('/api/v1/alpha/npc-market/buy', async (req, reply) => {
    const companyId = await company(req); await v3522.assertNotOnVacation(pool, companyId, req.method, req.url); const b = Buy.parse(req.body);
    const r = await v3522.npcBuy(pool, { worldId, companyId, ...b, idempotencyKey: key(req), now: clock.now(), commit: true }); return reply.code(r.replay ? 200 : 201).send(r);
  });
  const BuyBulk = z.object({ siteId: z.string().uuid(), liters: z.number().int().positive(), band: z.enum(['standard', 'selezione', 'premium']).optional(), expectedTotalEur: z.string().optional() });
  app.post('/api/v1/alpha/npc-market/buy-bulk/quote', async (req) => { const b = BuyBulk.parse(req.body); return v3522.npcBuyBulk(pool, { worldId, companyId: await company(req), ...b, idempotencyKey: 'quote', now: clock.now(), commit: false }); });
  app.post('/api/v1/alpha/npc-market/buy-bulk', async (req, reply) => {
    const companyId = await company(req); await v3522.assertNotOnVacation(pool, companyId, req.method, req.url); const b = BuyBulk.parse(req.body);
    const r = await v3522.npcBuyBulk(pool, { worldId, companyId, ...b, idempotencyKey: key(req), now: clock.now(), commit: true }); return reply.code(r.replay ? 200 : 201).send(r);
  });
  // M12-B06: DEC-256 parte B — semilavorati da mensa NPC in fusti interi travasati in vasca
  const BuySemi = z.object({ siteId: z.string().uuid(), method: z.string().min(2).max(3), drums: z.number().int().positive().max(100000), expectedTotalEur: z.string().optional() });
  app.post('/api/v1/alpha/npc-market/buy-semi/quote', async (req) => { const b = BuySemi.parse(req.body); return v3522.npcBuySemi(pool, { worldId, companyId: await company(req), ...b, idempotencyKey: 'quote', now: clock.now(), commit: false }); });
  app.post('/api/v1/alpha/npc-market/buy-semi', async (req, reply) => {
    const companyId = await company(req); await v3522.assertNotOnVacation(pool, companyId, req.method, req.url); const b = BuySemi.parse(req.body);
    const r = await v3522.npcBuySemi(pool, { worldId, companyId, ...b, idempotencyKey: key(req), now: clock.now(), commit: true }); return reply.code(r.replay ? 200 : 201).send(r);
  });
  app.post('/api/v1/alpha/npc-market/sell/quote', async (req) => { const b = Sell.parse(req.body); return v3522.npcSell(pool, { worldId, companyId: await company(req), ...b, idempotencyKey: 'quote', now: clock.now(), commit: false }); });
  app.post('/api/v1/alpha/npc-market/sell', async (req, reply) => {
    const companyId = await company(req); await v3522.assertNotOnVacation(pool, companyId, req.method, req.url); const b = Sell.parse(req.body);
    const r = await v3522.npcSell(pool, { worldId, companyId, ...b, idempotencyKey: key(req), now: clock.now(), commit: true }); return reply.code(r.replay ? 200 : 201).send(r);
  });
  // M12-B02: vendita massiva da un gruppo di lotti omogenei, quantità a scelta, allocazione automatica, esito per lotto
  const Batch = z.object({ groupKey: z.string().optional(), lotIds: z.array(z.string().uuid()).optional(), quantity: z.number().positive(), expectedTotalEur: z.string().optional() }).refine((x) => !!x.groupKey || !!x.lotIds?.length, 'groupKey o lotIds');
  app.post('/api/v1/alpha/npc-market/sell-batch/quote', async (req) => { const b = Batch.parse(req.body); return v3522.npcSellBatch(pool, { worldId, companyId: await company(req), ...b, idempotencyKey: 'quote', now: clock.now(), commit: false }); });
  app.post('/api/v1/alpha/npc-market/sell-batch', async (req, reply) => {
    const companyId = await company(req); await v3522.assertNotOnVacation(pool, companyId, req.method, req.url); const b = Batch.parse(req.body);
    const r = await v3522.npcSellBatch(pool, { worldId, companyId, ...b, idempotencyKey: key(req), now: clock.now(), commit: true }); return reply.code(201).send(r);
  });
}
