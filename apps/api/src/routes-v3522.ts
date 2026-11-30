import { assertMember, v3522, withTx, type Pool } from '@olive/database';
import { DomainError, type UserDto } from '@olive/shared';
import type { Clock } from '@olive/simulation';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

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
    return { user, companyId: await v3522.companyForUser3522(pool, worldId, user.id) };
  }
  async function requireCompany(req: FastifyRequest): Promise<{ user: UserDto; companyId: string }> {
    const { user, companyId } = await myCompany(req);
    if (!companyId) throw new DomainError('NOT_FOUND', 'Azienda non ancora creata');
    await assertMember(pool, companyId, user.id);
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
  const PurchaseBody = Ids.extend({ expectedTotalEur: z.string().regex(/^\d+\.\d{2}$/).optional(), quoteToken: z.string().min(8).max(64).optional() });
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
      ...(b.expectedTotalEur ? { expectedTotalEur: b.expectedTotalEur } : {}), ...(b.quoteToken ? { expectedToken: b.quoteToken } : {}) });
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

  app.post('/api/v1/agronomy/treatments', async (req) => {
    await requireOnboarded(req);
    return v3522.requestTreatmentChain(pool, worldId);
  });

  app.get('/api/v1/agronomy/machines', async (req) => {
    await requireOnboarded(req);
    return v3522.machinePark((await world()).reg);
  });
}
