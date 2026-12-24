import { v3522, withTx } from '@olive/database';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IndustryRouteDeps } from './routes-industry-v3522';

/**
 * M08-S01 — Finanza (OE-007), Bilancio (OE-031), Richiesta finanziamenti e fido (OE-030, solo preventivo).
 * Sola lettura e preventivi: nessuna scrittura contabile da queste rotte; le conferme di credito sono bloccate.
 */
const Money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const Iso = z.string().datetime({ offset: true });
export function registerFinanceRoutes(app: FastifyInstance, d: IndustryRouteDeps & { worldId: string }) {
  const { pool, clock, worldId } = d;
  app.get('/api/v1/finance/overview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.financeOverview(pool, worldId, companyId, clock.now()); });
  app.get<{ Querystring: { season?: string } }>('/api/v1/finance/statements', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const season = req.query.season === undefined || req.query.season === 'current' ? null : z.coerce.number().int().min(1).parse(req.query.season);
    return v3522.financialStatements(pool, await v3522.loadWorldV3522(pool, worldId), companyId, season, clock.now());
  });
  const LedgerQ = z.object({ from: Iso.optional(), to: Iso.optional(), account: z.string().regex(/^\d{4}$/).optional(), text: z.string().max(80).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(), offset: z.coerce.number().int().min(0).max(1_000_000).optional() });
  app.get('/api/v1/finance/ledger', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const q = LedgerQ.parse(req.query);
    return v3522.ledgerHistory(pool, companyId, { ...(q.from ? { from: new Date(q.from) } : {}), ...(q.to ? { to: new Date(q.to) } : {}), ...(q.account ? { account: q.account } : {}),
      ...(q.text ? { text: q.text } : {}), ...(q.limit ? { limit: q.limit } : {}), ...(q.offset ? { offset: q.offset } : {}) });
  });
  app.get<{ Params: { id: string } }>('/api/v1/finance/ledger/:id', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.ledgerEntry(pool, companyId, z.string().uuid().parse(req.params.id)); });
  app.get('/api/v1/finance/reconciliation', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.financeReconciliation(pool, companyId); });
  const LoanBody = z.object({ purpose: z.string().min(2).max(30), assetPriceEur: Money, requestedEur: Money, durationAnnate: z.number().int().min(1).max(40) });
  app.post('/api/v1/finance/loans/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.loanPreview(pool, worldId, companyId, LoanBody.parse(req.body), clock.now()); });
  app.get('/api/v1/finance/revolving', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.revolvingView(pool, worldId, companyId, clock.now()); });
  // M08-S02 — OE-088 piano, OE-089 previsione, OE-081 riconciliazione, imposte
  const Id = z.string().uuid();
  app.get('/api/v1/finance/nrv-adjustments', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.nrvAdjustmentsView(pool, worldId, companyId); }); // M12-B06: svalutazioni DEC-248-NRV
  app.get('/api/v1/finance/forecast', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.liquidityForecast(pool, worldId, companyId, clock.now()); });
  app.get('/api/v1/finance/loans', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.loansView(pool, companyId); });
  app.get<{ Params: { id: string } }>('/api/v1/finance/loans/:id', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.loanDetail(pool, companyId, Id.parse(req.params.id), clock.now()); });
  app.post<{ Params: { id: string } }>('/api/v1/finance/loans/:id/early-repayment/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.earlyRepaymentPreview(pool, companyId, Id.parse(req.params.id), clock.now()); });
  app.post<{ Params: { id: string } }>('/api/v1/finance/loans/:id/early-repayment', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); d.idem(req);
    const r = await withTx(pool, (tx) => v3522.earlyRepay(tx, companyId, Id.parse(req.params.id), clock.now()));
    return reply.code(r.created ? 201 : 200).send(r);
  });
  app.post<{ Params: { id: string; n: string } }>('/api/v1/finance/loans/:id/installments/:n/pay', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); d.idem(req);
    const id = Id.parse(req.params.id); const n = z.coerce.number().int().min(1).parse(req.params.n);
    await v3522.loanDetail(pool, companyId, id, clock.now()); // scope azienda
    const r = await withTx(pool, (tx) => v3522.payInstallment(tx, id, n, clock.now(), 'manual'));
    return reply.code(r === 'paid' ? 201 : 200).send({ loanId: id, n, result: r });
  });
  app.get('/api/v1/finance/taxes', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.taxView(pool, worldId, companyId); });
  app.post<{ Params: { season: string } }>('/api/v1/finance/taxes/:season/pay', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); d.idem(req);
    const r = await withTx(pool, (tx) => v3522.payTax(tx, companyId, z.coerce.number().int().min(1).parse(req.params.season), clock.now(), 'manual'));
    return reply.code(r === 'paid' ? 201 : 200).send({ result: r });
  });
  app.get('/api/v1/finance/supplier-credit/reconciliation', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.supplierCreditReconciliation(pool, companyId); });
  // M08-S03 — rating, stato del credito, piano di rientro (OE-090), preventivo del finanziamento di un acquisto
  app.get('/api/v1/finance/credit-status', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const w = await v3522.loadWorldV3522(pool, worldId);
    return { active: v3522.creditRulesActive(w), status: v3522.creditRulesActive(w) ? await v3522.creditStatusView(pool, w, companyId, clock.now()) : null,
      rating: await v3522.currentRating(pool, w, companyId), loans: (await v3522.loansView(pool, companyId)).loans };
  });
  const Annate = z.object({ annate: z.number().int().min(1).max(40) });
  app.post('/api/v1/finance/restructuring/preview', async (req) => { const { companyId } = await d.requireOnboarded(req); return v3522.restructuringPreview(pool, worldId, companyId, Annate.parse(req.body).annate, clock.now()); });
  app.post('/api/v1/finance/restructuring', async (req, reply) => {
    const { companyId } = await d.requireOnboarded(req); const key = d.idem(req);
    const r = await withTx(pool, (tx) => v3522.restructure(tx, worldId, companyId, Annate.parse(req.body).annate, key, clock.now()));
    return reply.code(r.created ? 201 : 200).send(r);
  });
  const Target = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('land'), districtId: z.string().min(1).max(40), sku: z.string().min(1).max(60) }),
    z.object({ kind: z.literal('site'), districtId: z.string().min(1).max(40), level: z.number().int().min(1).max(20) }),
    z.object({ kind: z.literal('expansion'), siteId: Id, building: z.enum(['production', 'warehouse', 'office']), undergroundPrepM2: Money.optional() }),
    z.object({ kind: z.literal('machine'), siteId: Id, family: z.string().min(2).max(4), level: z.number().int().min(1).max(20) }),
    z.object({ kind: z.literal('silo'), siteId: Id, level: z.number().int().min(1).max(20), underground: z.boolean().optional() }),
    z.object({ kind: z.literal('upgrade'), assetId: Id }),
    z.object({ kind: z.literal('renewal'), plotId: Id }),
  ]);
  // importo e durata facoltativi: senza, il preventivo parte dall'offerta predefinita (massimo finanziabile, durata più lunga ammessa)
  const FinQuote = z.object({ target: Target, principalEur: Money.optional(), annate: z.number().int().min(1).max(40).optional() });
  app.post('/api/v1/finance/financing/quote', async (req) => {
    const { companyId } = await d.requireOnboarded(req);
    const b = FinQuote.parse(req.body);
    return v3522.purchaseFinancingQuote(pool, worldId, companyId, b.target, { ...(b.principalEur !== undefined ? { principalEur: b.principalEur } : {}), ...(b.annate !== undefined ? { annate: b.annate } : {}) }, clock.now());
  });
  app.post('/api/v1/finance/loans', async (req) => { await d.requireOnboarded(req); return v3522.creditConfirmationBlocked('loan'); });
  app.post('/api/v1/finance/revolving', async (req) => { await d.requireOnboarded(req); return v3522.creditConfirmationBlocked('revolving'); });
}
