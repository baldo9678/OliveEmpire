import { randomUUID } from 'node:crypto';
import { assertMember, v3522, withTx, type Pool } from '@olive/database';
import { DomainError, type UserDto } from '@olive/shared';
import { D, type Clock } from '@olive/simulation';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Financing, registerIndustryRoutes } from './routes-industry-v3522';
import { registerMarketRoutes } from './routes-market-v3522';
import { registerCommercialRoutes } from './routes-commercial-v3522';
import { registerFinanceRoutes } from './routes-finance-v3522';
import { registerResearchRoutes } from './routes-research-v3522';
import { registerConsortiumRoutes } from './routes-consortium-v3522';
import { registerAccountRoutes } from './routes-account-v3522';
import { cultivarHarvestWindows, cultivarOperationWindows, seasonPosition, cultivarCalendar, phaseAt, PHENOLOGY_PHASES } from '@olive/simulation/v3522';

/**
 * M02 — Rotte del motore 3.5.22 (shell, dashboard, onboarding). Il server è autoritativo: la UI non calcola
 * né simula nulla. I comandi qui sono idempotenti per natura (stessa azienda, stessa scelta starter) e non
 * richiedono preventivo: nessuna operazione economica oltre alla liquidità iniziale, concessa una sola volta.
 */
export interface V3522RouteDeps {
  pool: Pool;
  clock: Clock;
  worldId: string;
  requireUser: (req: FastifyRequest) => UserDto;
}

const CompanyName = z.object({
  name: z.string().trim().min(3).max(60).regex(/^[\p{L}\p{N} .,'&-]+$/u, 'caratteri non ammessi'),
});
const StarterChoice = z.object({ districtId: z.string().min(3).max(40), cultivar: z.string().min(2).max(40), tech: z.string().min(1).max(3) });
const TutorialStep = z.object({ step: z.number().int().min(0).max(50) });
const TutorialFinish = z.object({ outcome: z.enum(['completed', 'skipped']), step: z.number().int().min(0).max(50).optional() });

/** Route canonica successiva secondo Navigation.json `onboarding.sequence` (OE-039 → 040 → 041 → 042 → 001). */
export function nextRouteFor(hasCompany: boolean, nextStep: 'OE-041' | 'OE-042' | null): string {
  if (!hasCompany) return '/onboarding/azienda';
  if (nextStep === 'OE-041') return '/onboarding/distretto';
  if (nextStep === 'OE-042') return '/onboarding/tutorial';
  return '/dashboard';
}

export function registerV3522Routes(app: FastifyInstance, d: V3522RouteDeps): void {
  const { pool, clock, worldId } = d;
  const world = () => v3522.loadWorldV3522(pool, worldId);

  async function myCompany(req: FastifyRequest): Promise<{ user: UserDto; companyId: string | null }> {
    const user = d.requireUser(req);
    // M11-S01: nessuna registrazione d'attività dalle letture (vedi hook onRequest in app.ts e POST /api/v1/presence).
    return { user, companyId: await v3522.companyForUser3522(pool, worldId, user.id) };
  }
  async function requireCompany(req: FastifyRequest): Promise<{ user: UserDto; companyId: string }> {
    const { user, companyId } = await myCompany(req);
    if (!companyId) throw new DomainError('NOT_FOUND', 'Azienda non ancora creata');
    await assertMember(pool, companyId, user.id);
    // M11-S02: azienda in vacanza — comandi rifiutati lato server salvo rientro e funzioni d'account
    await v3522.assertNotOnVacation(pool, companyId, req.method, req.url);
    return { user, companyId };
  }
  /**
   * Guardia di onboarding lato server: l'area autenticata richiede azienda e starter scelto. Il tutorial (OE-042) è
   * saltabile e si svolge sulla dashboard reale, quindi le letture sono ammesse mentre è ancora in corso.
   */
  async function requireOnboarded(req: FastifyRequest) {
    const c = await requireCompany(req);
    const state = await v3522.onboardingState(pool, worldId, c.companyId);
    if (state.nextStep === 'OE-041') throw new DomainError('FORBIDDEN', 'Onboarding incompleto: scegliere distretto e cultivar iniziali', { nextStep: state.nextStep });
    return { ...c, state };
  }

  app.get('/api/v1/me', async (req) => {
    const { user, companyId } = await myCompany(req);
    const state = companyId ? await v3522.onboardingState(pool, worldId, companyId) : null;
    const company = companyId ? await pool.query<{ id: string; name: string }>('SELECT id, name FROM companies WHERE id = $1', [companyId]).then((r) => r.rows[0] ?? null) : null;
    return { user, engine: '3.5.22', worldId, company, onboarding: state, nextRoute: nextRouteFor(!!companyId, state?.nextStep ?? null) };
  });

  app.get('/api/v1/world/state', async () => {
    const w = await world();
    const { seasonPosition } = await import('@olive/simulation/v3522');
    const now = clock.now();
    const p = seasonPosition(w.clock, w.epoch, now);
    return { engine: '3.5.22', serverNow: now.toISOString(), season: { number: p.season, startsAt: p.startsAt.toISOString(), endsAt: p.endsAt.toISOString() }, balanceVersion: w.reg.version };
  });

  app.post('/api/v1/companies', async (req, reply) => {
    const user = d.requireUser(req);
    const body = CompanyName.parse(req.body);
    try {
      const r = await v3522.createCompanyV3522(pool, { worldId, userId: user.id, name: body.name, now: clock.now() });
      return reply.status(r.created ? 201 : 200).send({
        companyId: r.companyId, created: r.created, starterCash: r.starterCash,
        onboarding: await v3522.onboardingState(pool, worldId, r.companyId),
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505' && String((e as { constraint?: string }).constraint).includes('companies_world_name')) {
        throw new DomainError('COMPANY_NAME_TAKEN', 'Esiste già un’azienda con questo nome');
      }
      throw e;
    }
  });

  app.get('/api/v1/catalog/starter', async (req) => {
    d.requireUser(req);
    return v3522.starterCatalog(await world());
  });

  app.get('/api/v1/onboarding', async (req) => {
    const { companyId } = await requireCompany(req);
    const state = await v3522.onboardingState(pool, worldId, companyId);
    return { onboarding: state, nextRoute: nextRouteFor(true, state.nextStep), landAssignment: await v3522.starterLandStatus(pool, companyId) };
  });

  app.post('/api/v1/onboarding/starter', async (req, reply) => {
    const { user, companyId } = await requireCompany(req);
    const choice = StarterChoice.parse(req.body);
    const r = await v3522.recordStarterChoice(pool, { worldId, companyId, userId: user.id, now: clock.now(), choice });
    return reply.status(r.created ? 201 : 200).send({
      onboarding: r.state, nextRoute: nextRouteFor(true, r.state.nextStep),
      landAssignment: await v3522.starterLandStatus(pool, companyId),
    });
  });

  app.post('/api/v1/onboarding/tutorial/step', async (req) => {
    const { companyId } = await requireCompany(req);
    const b = TutorialStep.parse(req.body);
    return { onboarding: await v3522.setTutorialStep(pool, { worldId, companyId, step: b.step }) };
  });

  app.post('/api/v1/onboarding/tutorial/finish', async (req) => {
    const { companyId } = await requireCompany(req);
    const b = TutorialFinish.parse(req.body);
    const state = await v3522.finishTutorial(pool, { worldId, companyId, now: clock.now(), outcome: b.outcome, ...(b.step !== undefined ? { step: b.step } : {}) });
    return { onboarding: state, nextRoute: nextRouteFor(true, state.nextStep) };
  });

  app.get('/api/v1/shell', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return v3522.shellSummary(pool, await world(), companyId, clock.now());
  });

  app.get('/api/v1/dashboard', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return v3522.dashboard(pool, await world(), companyId, clock.now());
  });

  app.get('/api/v1/notifications', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return { notifications: await v3522.listNotifications(pool, companyId, 100) };
  });

  app.post<{ Params: { id: string } }>('/api/v1/notifications/:id/read', async (req) => {
    const { companyId } = await requireOnboarded(req);
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw new DomainError('NOT_FOUND', 'Notifica inesistente');
    const done = await withTx(pool, (tx) => v3522.markNotificationRead(tx, companyId, req.params.id, clock.now()));
    if (!done) throw new DomainError('NOT_FOUND', 'Notifica inesistente');
    return { ok: true };
  });

  // ---------------------------------------------------------------------------------------------- M03-S01 terreni
  const Ids = z.object({ districtId: z.string().min(3).max(40), sku: z.string().min(3).max(60) });
  const PurchaseBody = Ids.extend({ expectedTotalEur: z.string().regex(/^\d+\.\d{2}$/).optional(), quoteToken: z.string().min(8).max(64).optional(), financing: Financing.optional() });
  const uuidOr404 = (id: string, what: string) => { if (!/^[0-9a-f-]{36}$/i.test(id)) throw new DomainError('NOT_FOUND', `${what} inesistente`); };

  app.get('/api/v1/land/plots', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const q = z.object({ districtId: z.string().max(40).optional() }).parse(req.query);
    const plots = await v3522.listPlots(pool, worldId, companyId, clock.now(), q.districtId ? { districtId: q.districtId } : undefined);
    return { plots, summary: await v3522.ownedPlotsSummary(pool, worldId, companyId), starterLand: await v3522.starterLandStatus(pool, companyId) };
  });

  app.get('/api/v1/land/districts', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return { districts: await v3522.listDistricts(pool, worldId, companyId) };
  });

  app.get<{ Params: { id: string } }>('/api/v1/land/districts/:id/catalog', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return v3522.districtCatalog(pool, worldId, companyId, req.params.id);
  });

  app.post('/api/v1/land/quote', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const b = Ids.parse(req.body);
    return { quote: await v3522.quoteLandPurchase(pool, { worldId, companyId, districtId: b.districtId, sku: b.sku }) };
  });

  app.post('/api/v1/land/purchases', async (req, reply) => {
    const { user, companyId } = await requireOnboarded(req);
    const k = req.headers['idempotency-key'];
    if (typeof k !== 'string' || k.length < 8 || k.length > 128) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key obbligatorio');
    const b = PurchaseBody.parse(req.body);
    const r = await v3522.purchaseLand(pool, { worldId, companyId, userId: user.id, districtId: b.districtId, sku: b.sku, idempotencyKey: k, now: clock.now(),
      ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}), ...(b.quoteToken ? { expectedToken: b.quoteToken } : {}), ...(b.financing ? { financing: b.financing } : {}) });
    return reply.code(r.created ? 201 : 200).send(r);
  });

  app.get('/api/v1/land/purchases', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return { purchases: await v3522.listPurchases(pool, companyId) };
  });

  // ------------------------------------------------------------------------------------------ M03-S02 agronomia
  app.get<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id', async (req) => {
    const { companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    return v3522.agronomyFolder(pool, worldId, companyId, req.params.id, clock.now());
  });

  app.get<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id/irrigation/quote', async (req) => {
    const { companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    return { quote: await v3522.irrigationQuote(pool, worldId, companyId, req.params.id, clock.now()) };
  });

  app.post<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id/irrigation', async (req, reply) => {
    const { user, companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    const k = req.headers['idempotency-key'];
    if (typeof k !== 'string' || k.length < 8 || k.length > 128) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key obbligatorio');
    const b = z.object({ expectedCapexEur: z.string().regex(/^\d+\.\d{2}$/).optional(), quoteToken: z.string().min(8).max(64).optional() }).parse(req.body ?? {});
    const r = await v3522.installIrrigation(pool, { worldId, companyId, userId: user.id, plotId: req.params.id, idempotencyKey: k, now: clock.now(),
      ...(b.expectedCapexEur ? { expectedCapexEur: b.expectedCapexEur } : {}), ...(b.quoteToken ? { expectedToken: b.quoteToken } : {}) });
    return reply.code(r.created ? 201 : 200).send(r);
  });

  app.get('/api/v1/agronomy/treatments', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return v3522.treatmentsOverview(pool, worldId, companyId, clock.now());
  });

  app.get('/api/v1/agronomy/machines', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const park = v3522.machinePark((await world()).reg);
    return { ...park, owned: await v3522.ownedMachines(pool, companyId), view: await v3522.machinesView(pool, worldId, companyId) };
  });

  // ------------------------------------------------------------------------------------------ M03-S03/S04/S05
  const idem = (req: FastifyRequest) => {
    const k = req.headers['idempotency-key'];
    if (typeof k !== 'string' || k.length < 8 || k.length > 128) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key obbligatorio');
    return k;
  };
  const Uuid = z.string().regex(/^[0-9a-f-]{36}$/i);
  const Money = z.string().regex(/^\d+\.\d{2}$/);
  const Tier = z.enum(['S', 'M', 'L']);
  const Pair = z.object({ tractorId: Uuid, attachmentId: Uuid });
  const Treatment = z.object({
    districtId: z.string().min(3).max(40), plotIds: z.array(Uuid).min(1).max(50), mode: z.enum(['own', 'ct']), ctTier: Tier.optional(), seasonNo: z.number().int().min(1).max(100_000).optional(),
    fleet: z.object({ concime: z.array(Pair).max(10).optional(), fito: z.array(Pair).max(10).optional(), trincia: z.array(Pair).max(10).optional() }).optional(),
    passes: z.array(z.object({ passId: z.string().min(3).max(12), sku: z.string().max(8).optional(), doseFraction: z.number().min(0).max(2).optional() })).min(1).max(20),
  });
  const Pruning = z.object({ districtId: z.string().min(3).max(40), plotIds: z.array(Uuid).min(1).max(50), intensity: z.enum(['light', 'ordinary', 'intense', 'reform']), mode: z.enum(['own', 'ct']), seasonNo: z.number().int().min(1).max(100_000).optional(),
    kitIds: z.array(Uuid).max(20).optional(), tractorId: Uuid.optional(), trailerId: Uuid.optional(), prunerId: Uuid.optional() });
  const Harvest = z.object({ districtId: z.string().min(3).max(40), plotIds: z.array(Uuid).min(1).max(50), method: z.enum(['manual', 'electric', 'shaker', 'overrow']), destination: z.enum(['table', 'oil']),
    mode: z.enum(['own', 'ct']), workers: z.number().int().min(0).max(500).optional(), operators: z.number().int().min(0).max(500).optional(), helpers: z.number().int().min(0).max(500).optional(),
    rentedTools: z.number().int().min(0).max(500).optional(), ownToolIds: z.array(Uuid).max(100).optional(), machineIds: z.array(Uuid).max(20).optional() });
  const OpBody = z.object({ kind: z.enum(['treatment', 'pruning', 'harvest']), request: z.unknown(), quoteToken: z.string().min(8).max(64).optional(), acceptPartial: z.boolean().optional() });
  const parseReq = (kind: 'treatment' | 'pruning' | 'harvest', r: unknown) => (kind === 'treatment' ? Treatment : kind === 'pruning' ? Pruning : Harvest).parse(r);

  app.post('/api/v1/agronomy/machines/purchase', async (req, reply) => {
    const { user, companyId } = await requireOnboarded(req);
    const b = z.object({ districtId: z.string().min(3).max(40), machineId: z.string().min(3).max(60), expectedCapexEur: Money.optional() }).parse(req.body);
    const r = await v3522.buyMachine(pool, { worldId, companyId, userId: user.id, districtId: b.districtId, machineId: b.machineId, idempotencyKey: idem(req), now: clock.now(), ...(b.expectedCapexEur ? { expectedCapexEur: b.expectedCapexEur } : {}) });
    return reply.code(r.created ? 201 : 200).send(r);
  });

  app.get('/api/v1/agronomy/materials', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const q = z.object({ districtId: z.string().max(40).optional() }).parse(req.query);
    const reg = (await world()).reg;
    return { ...(await v3522.materialStock(pool, companyId, q.districtId)), suppliers: reg.param<unknown[]>('market.supplier_tiers'), skus: v3522.MATERIAL_SKUS };
  });
  const MaterialBody = z.object({ districtId: z.string().min(3).max(40), sku: z.string().min(4).max(8), qtyKg: z.number().positive().max(10_000_000), supplierTier: z.string().min(3).max(20), expectedTotalEur: Money.optional(), useSupplierCredit: z.boolean().optional(), expectedCreditEur: Money.optional() });
  app.post('/api/v1/agronomy/materials/quote', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const b = MaterialBody.parse(req.body);
    const w = await world();
    const quote = v3522.materialQuoteDto(w.reg, b.sku, b.qtyKg, b.supplierTier);
    const plan = await v3522.supplierPaymentPlan(pool, w, companyId, D(quote.totalEur), b.useSupplierCredit !== false);
    return { quote: { ...quote, payment: v3522.paymentDto(plan) } };
  });
  app.post('/api/v1/agronomy/materials/orders', async (req, reply) => {
    const { user, companyId } = await requireOnboarded(req);
    const b = MaterialBody.parse(req.body);
    const r = await v3522.orderMaterial(pool, { worldId, companyId, userId: user.id, districtId: b.districtId, sku: b.sku, qtyKg: b.qtyKg, supplierTier: b.supplierTier, idempotencyKey: idem(req), now: clock.now(), ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}),
      ...(b.useSupplierCredit !== undefined ? { useSupplierCredit: b.useSupplierCredit } : {}), ...(b.expectedCreditEur ? { expectedCreditEur: b.expectedCreditEur } : {}) });
    return reply.code(r.created ? 201 : 200).send(r);
  });

  const MaterialBatchBody = z.object({districtId:z.string().min(3).max(40),supplierTier:z.string().min(3).max(20),useSupplierCredit:z.boolean(),items:z.array(z.object({sku:z.string().min(4).max(8),qtyKg:z.number().positive().max(10_000_000)})).min(1).max(7)});
  app.post('/api/v1/agronomy/materials/batch/quote', async req=>{
    const {user,companyId}=await requireOnboarded(req); const b=MaterialBatchBody.parse(req.body);
    return v3522.materialBatch(pool,{...b,worldId,companyId,userId:user.id,now:clock.now(),idempotencyKey: `preview:${randomUUID()}`},false);
  });
  app.post('/api/v1/agronomy/materials/batch', async(req,reply)=>{
    const {user,companyId}=await requireOnboarded(req); const b=MaterialBatchBody.extend({expectedToken:z.string().regex(/^[0-9a-f]{64}$/)}).parse(req.body);
    const r=await v3522.materialBatch(pool,{...b,worldId,companyId,userId:user.id,now:clock.now(),idempotencyKey:idem(req)},true);
    return reply.code(r.created?201:200).send(r);
  });

  app.post('/api/v1/agronomy/operations/quote', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const b = OpBody.parse(req.body);
    const r = parseReq(b.kind, b.request);
    // preventivo: lettura in transazione annullata, nessun commit (Master §5 «preview server»)
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const tx = client as unknown as Parameters<typeof v3522.treatmentQuote>[0];
      const quote = b.kind === 'treatment' ? await v3522.treatmentQuote(tx, worldId, companyId, r as v3522.TreatmentRequest, clock.now())
        : b.kind === 'pruning' ? await v3522.pruningQuote(tx, worldId, companyId, r as v3522.PruningRequest, clock.now())
        : await v3522.harvestQuote(tx, worldId, companyId, r as v3522.HarvestRequest, clock.now());
      return { quote };
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
  app.post('/api/v1/agronomy/operations', async (req, reply) => {
    const { user, companyId } = await requireOnboarded(req);
    const b = OpBody.parse(req.body);
    const r = await v3522.authorizeOperation(pool, b.kind, parseReq(b.kind, b.request) as v3522.TreatmentRequest, { worldId, companyId, userId: user.id, idempotencyKey: idem(req), now: clock.now(),
      ...(b.quoteToken ? { quoteToken: b.quoteToken } : {}), ...(b.acceptPartial ? { acceptPartial: true } : {}) });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  app.get('/api/v1/agronomy/operations', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return { operations: await v3522.listOperations(pool, companyId) };
  });
  app.get<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id/windows', async (req) => {
    const { companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    const w = await world();
    const p = await pool.query('SELECT cultivar FROM agri_plots WHERE id = $1 AND company_id = $2', [req.params.id, companyId]);
    if (!p.rowCount) throw new DomainError('NOT_FOUND', 'Terreno inesistente');
    const sp = seasonPosition(w.clock, w.epoch, clock.now());
    const cal = cultivarCalendar(w.reg, p.rows[0].cultivar);
    return { seasonNo: sp.season, elapsedH: sp.elapsedH.toNumber(), startsAt: sp.startsAt.toISOString(), seasonRealH: w.clock.seasonRealH, biologicalDays: w.clock.biologicalDays, cultivar: cal.cultivar, currentPhase: phaseAt(cal, sp.elapsedH), phases: PHENOLOGY_PHASES.map(key => ({ key, startH: cal.phases[key].startH.toNumber(), endH: cal.phases[key].endH.toNumber() })), operations: cultivarOperationWindows(w.reg, p.rows[0].cultivar), harvest: cultivarHarvestWindows(w.reg, p.rows[0].cultivar),
      pruning: w.reg.param<[number, number]>('agriculture.pruning.window_h') };
  });

  app.get<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id/irrigation/policy', async (req) => {
    const { companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    return v3522.irrigationPolicyView(pool, worldId, companyId, req.params.id, clock.now());
  });
  app.put<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id/irrigation/policy', async (req) => {
    const { user, companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    const b = z.object({ policy: z.enum(['none', 'saving', 'balanced', 'quality']), budgetEurSeason: z.string().regex(/^\d+(\.\d{1,2})?$/) }).parse(req.body);
    return v3522.setIrrigationPolicy(pool, { worldId, companyId, userId: user.id, plotId: req.params.id, policy: b.policy, budgetEurSeason: b.budgetEurSeason });
  });
  app.get<{ Params: { id: string } }>('/api/v1/agronomy/districts/:id/climate', async (req) => {
    await requireOnboarded(req);
    return v3522.districtClimateView(pool, worldId, req.params.id, clock.now());
  });
  // ------------------------------------------------------------------------------------------ M03-S06/S07/S08
  const readTx = async <T,>(fn: (tx: Parameters<typeof v3522.treatmentQuote>[0]) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    try { await client.query('BEGIN'); return await fn(client as unknown as Parameters<typeof v3522.treatmentQuote>[0]); } finally { await client.query('ROLLBACK'); client.release(); }
  };
  app.post('/api/v1/agronomy/operations/compare', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const r = Treatment.parse((req.body as { request?: unknown })?.request);
    return { alternatives: await readTx((tx) => v3522.compareTreatment(tx, worldId, companyId, r as v3522.TreatmentRequest, clock.now())) };
  });
  app.get('/api/v1/agronomy/agenda', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const q = z.object({ districtId: z.string().max(40).optional() }).parse(req.query);
    return v3522.agriAgenda(pool, worldId, companyId, clock.now(), q.districtId);
  });
  app.get('/api/v1/agronomy/agenda/premium', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return v3522.premiumCalendar(pool, worldId, companyId, clock.now());
  });
  app.get<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id/history', async (req) => {
    const { companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    return v3522.plotHistory(pool, worldId, companyId, req.params.id);
  });
  app.get<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id/renewal/quote', async (req) => {
    const { companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    return { quote: await readTx((tx) => v3522.renewalQuote(tx, worldId, companyId, req.params.id, clock.now())) };
  });
  app.post<{ Params: { id: string } }>('/api/v1/agronomy/plots/:id/renewal', async (req, reply) => {
    const { user, companyId } = await requireOnboarded(req);
    uuidOr404(req.params.id, 'Terreno');
    const b = z.object({ expectedCostEur: Money.optional(), financing: Financing.optional() }).parse(req.body ?? {});
    const r = await v3522.startRenewal(pool, { worldId, companyId, userId: user.id, plotId: req.params.id, idempotencyKey: idem(req), now: clock.now(), ...(b.expectedCostEur ? { expectedCostEur: b.expectedCostEur } : {}), ...(b.financing ? { financing: b.financing } : {}) });
    return reply.code(r.created ? 201 : 200).send(r);
  });
  app.get('/api/v1/agronomy/harvest/fresh', async (req) => {
    const { companyId } = await requireOnboarded(req);
    return v3522.freshHarvest(pool, companyId, clock.now());
  });
  const FreshGroupBody=z.object({lotIds:z.array(Uuid).min(1).max(1000),kg:z.number().int().positive().max(1e9).optional()});
  app.post('/api/v1/agronomy/harvest/deliveries/group/preview',async req=>{const {user,companyId}=await requireOnboarded(req);const b=FreshGroupBody.parse(req.body);return v3522.deliverFreshGroup(pool,{companyId,userId:user.id,lotIds:b.lotIds,now:clock.now(),preview:true,...(b.kg!==undefined?{kg:b.kg}:{})});});
  app.post('/api/v1/agronomy/harvest/deliveries/group',async req=>{const {user,companyId}=await requireOnboarded(req);const b=FreshGroupBody.extend({kg:z.number().int().positive().max(1e9)}).parse(req.body);return v3522.deliverFreshGroup(pool,{companyId,userId:user.id,lotIds:b.lotIds,kg:b.kg,now:clock.now(),preview:false,idempotencyKey:idem(req)});});
  app.post('/api/v1/agronomy/harvest/deliveries', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const b = z.object({ destination: z.string().min(2).max(40), lotIds: z.array(Uuid).min(1).max(200) }).parse(req.body);
    return v3522.deliverFreshLots(pool, { companyId, destination: b.destination, lotIds: b.lotIds, now: clock.now() });
  });

  app.get('/api/v1/agronomy/phytosanitary', async (req) => {
    const { companyId } = await requireOnboarded(req);
    const reg = (await world()).reg;
    const prot = await pool.query(`SELECT p.plot_id, p.sku, p.efficacy::text, p.protected_until, p.applied_at FROM agri_protections p JOIN agri_plots a ON a.id = p.plot_id WHERE a.company_id = $1 ORDER BY p.applied_at DESC LIMIT 100`, [companyId]);
    return {
      status: 'inactive', reason: 'Patologie non attive: rischio regionale, suscettibilità per cultivar, incubazione e associazione evento → prodotto non definiti nelle fonti (parametri mancanti, vedi docs/M03_Fitopatie_Parametri.md). I trattamenti fitosanitari registrano la protezione ma oggi NON hanno effetti sulla produzione.',
      productionEffect: 'none',
      events: reg.param<Array<{ event: string; annual_probability: number; loss_range: [number, number] | null }>>('agriculture.disease_events').map((e) => ({ ...e, status: 'not_active' })),
      products: Object.entries(reg.param<Record<string, { eur_kg: number; dose_kg_ha: number; protection_h: number; efficacy: number }>>('agriculture.phytosanitary')).map(([sku, f]) => ({ sku, ...f })),
      protections: prot.rows.map((r) => ({ plotId: r.plot_id, sku: r.sku, efficacy: r.efficacy, protectedUntil: r.protected_until.toISOString(), appliedAt: r.applied_at.toISOString(), active: r.protected_until.getTime() > clock.now().getTime() })),
    };
  });

  registerIndustryRoutes(app, { pool, clock, worldId, requireOnboarded, idem });
  registerMarketRoutes(app, { pool, clock, worldId, requireOnboarded, idem });
  registerCommercialRoutes(app, { pool, clock, worldId, requireOnboarded, idem });
  registerFinanceRoutes(app, { pool, clock, worldId, requireOnboarded, idem });
  registerResearchRoutes(app, { pool, clock, worldId, requireOnboarded, idem });
  registerConsortiumRoutes(app, { pool, clock, worldId, requireOnboarded, idem });
  registerAccountRoutes(app, { pool, clock, worldId, requireOnboarded, idem, requireUser: d.requireUser });
}
