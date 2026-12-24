import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { one, postEntry, v3522, withTx, type Pool } from '@olive/database';
import { D, VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * Decisioni del proprietario 24/12/2026 su un mondo con lo scenario delle partite sandbox in corso (m13_v1):
 *  1. nessun nuovo pagamento dilazionato (credito fornitori): liquidità al 100%, debiti già aperti ancora saldabili;
 *  2. prestiti e fido fattibili per l'azienda startup (DSCR non valutabile non blocca; limiti dal Balance);
 *  3. offerta predefinita all'acquisto: importo massimo finanziabile e durata più lunga.
 */
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let pool: Pool; let worldId: string; let companyId: string; let token: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const key = (() => { let n = 0; return () => `fin24-${Date.now()}-${++n}-abcdef`; })();
const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, headers: auth(token, { 'idempotency-key': key() }), payload: payload as Record<string, unknown> });
const get = (url: string) => app.inject({ method: 'GET', url, headers: auth(token) });
const cash = async () => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId])).b);

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'finanza 24 dic', epochAt: epoch, seed: 'fin24', clockMode: 'virtual' });
  await v3522.enableAlphaMarket(pool, worldId, 'm13_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'finanza 24 dic', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('f24'), password: 'password-sicura-123', displayName: 'Finanza 24', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: 'Finanza24' } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  token = r.token; companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('1. pagamenti dilazionati eliminati', () => {
  it('il piano di pagamento è tutto in liquidità anche chiedendo il credito; l’interfaccia riceve "disabled"', async () => {
    const w = await v3522.loadWorldV3522(pool, worldId);
    const plan = await v3522.supplierPaymentPlan(pool, w, companyId, D('1000.00'), true);
    expect(plan.creditEur.toFixed(2)).toBe('0.00'); expect(plan.cashEur.toFixed(2)).toBe('1000.00');
    const dto = v3522.paymentDto(plan);
    expect(dto).toMatchObject({ creditStatus: 'disabled', creditEur: '0.00', cashEur: '1000.00', advance: null, balanceDay: null, creditAvailableEur: null, creditReason: null });
  });
  it('la prenotazione non crea impegni di credito (nessun debito futuro) e resta idempotente', async () => {
    const w = await v3522.loadWorldV3522(pool, worldId);
    const sid = '00000000-0000-4000-8000-0000000000f1';
    const a = await withTx(pool, (tx) => v3522.reserveSupplierCredit(tx, w, { companyId, sourceType: 'pkg_order', sourceId: sid, total: D('2500.00'), useCredit: true, at: clock.now() }));
    const b = await withTx(pool, (tx) => v3522.reserveSupplierCredit(tx, w, { companyId, sourceType: 'pkg_order', sourceId: sid, total: D('2500.00'), useCredit: true, at: clock.now() }));
    expect(a.creditEur.toFixed(2)).toBe('0.00'); expect(a.cashEur.toFixed(2)).toBe('2500.00'); expect(b.creditEur.toFixed(2)).toBe('0.00');
    expect((await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM supplier_credit_commitments WHERE company_id = $1`, [companyId])).n).toBe(0);
  });
});

describe('2-3. finanziamento e fido fattibili, offerta predefinita al massimo', () => {
  const target = { kind: 'site', districtId: 'IT-NOCELLARA-01', level: 1 };
  it('senza importo né durata: massimo finanziabile e durata più lunga, approvabile (DSCR startup non bloccante)', async () => {
    const r = await post('/api/v1/finance/financing/quote', { target });
    expect(r.statusCode, r.body).toBe(200);
    const q = r.json() as { approvable: boolean; requestedEur: string; maxFinanceableEur: string; durationAnnate: number; defaultAnnate: number; ownShareEur: string; assetPriceEur: string; blocks: unknown[]; checks: Array<{ key: string; ok: boolean | null; detail: string }>; plan: unknown[] | null };
    expect(q.approvable).toBe(true); expect(q.blocks).toHaveLength(0);
    // prezzo 172.512,50 €; cap startup = 50% di 250.000 € = 125.000 € (< LTV 80% = 138.010 €)
    expect(q.assetPriceEur).toBe('172512.50'); expect(q.maxFinanceableEur).toBe('125000.00'); expect(q.requestedEur).toBe('125000.00');
    expect(q.ownShareEur).toBe('47512.50'); expect(q.durationAnnate).toBe(25); expect(q.defaultAnnate).toBe(25);
    expect(q.checks.every((c) => c.ok === true)).toBe(true);
    expect(q.checks.find((c) => c.key === 'dscr')!.detail).toMatch(/Non applicabile/);
    expect(q.plan).toHaveLength(25);
  });
  it('un importo oltre il massimo resta rifiutato (cap startup dal Balance)', async () => {
    const r = await post('/api/v1/finance/financing/quote', { target, principalEur: '125000.01', annate: 25 });
    const q = r.json() as { approvable: boolean; checks: Array<{ key: string; ok: boolean | null }> };
    expect(q.approvable).toBe(false); expect(q.checks.find((c) => c.key === 'cap')!.ok).toBe(false);
  });
  it('importo e durata espliciti dell’utente sono rispettati', async () => {
    const q = (await post('/api/v1/finance/financing/quote', { target, principalEur: '50000.00', annate: 10 })).json() as { approvable: boolean; requestedEur: string; durationAnnate: number; maxFinanceableEur: string };
    expect(q.approvable).toBe(true); expect(q.requestedEur).toBe('50000.00'); expect(q.durationAnnate).toBe(10); expect(q.maxFinanceableEur).toBe('125000.00');
  });
  it('fido: nessun blocco DSCR per la startup; limite = minimo dei termini del Balance (50.000 €), senza ponte a valori fissi', async () => {
    const t = (await get('/api/v1/finance/revolving')).json() as { upperBoundEur: string; blocks: Array<{ code: string }>; startupBridge?: boolean };
    expect(t.blocks.map((b) => b.code)).not.toContain('DSCR_NO_HISTORY');
    expect(t.upperBoundEur).toBe('50000.00'); expect(t.startupBridge).toBeUndefined();
  });
  it('fido: la concessione dell’importo massimo va a buon fine e il contabile resta riconciliato', async () => {
    const g = await post('/api/v1/finance/revolving/grant', { amountEur: '50000.00' });
    expect(g.statusCode, g.body).toBeLessThan(300);
    const st = (await get('/api/v1/finance/revolving/status')).json() as { active?: boolean; revolving?: { grantedEur?: string } };
    expect(JSON.stringify(st)).toContain('50000.00');
    const rec = (await get('/api/v1/finance/reconciliation')).json() as { ok: boolean };
    expect(rec.ok).toBe(true);
  });
});

describe('4. compatibilità con le partite in corso', () => {
  it('un debito commerciale già aperto prima della decisione resta saldabile (partite in corso compatibili)', async () => {
    const before = await cash();
    const id = await withTx(pool, async (tx) => {
      await postEntry(tx, { companyId, eventId: 'test-fixture:legacy-trade', postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: debito commerciale preesistente',
        lines: [{ accountCode: '5400', debit: '800.00' }, { accountCode: '2000', credit: '800.00' }] });
      return v3522.openPayable(tx, { worldId, companyId, origin: 'trade_credit', sourceRef: 'legacy-1', description: 'Debito preesistente', amount: '800.00', at: clock.now() });
    });
    const r = await post(`/api/v1/finance/supplier-payables/${id}/pay`);
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect(before - (await cash())).toBeCloseTo(800, 2);
    expect(Number((await one<{ r: string }>(pool, 'SELECT residual_eur::text AS r FROM v3522_supplier_payables WHERE id = $1', [id])).r)).toBe(0);
    const rec = (await get('/api/v1/finance/supplier-credit/reconciliation')).json() as { ok?: boolean; diffEur?: string };
    expect(rec.diffEur ?? '0.00').toBe('0.00');
  });
});

describe('5. acquisto con l’offerta predefinita', () => {
  it('l’importo massimo proposto dal preventivo viene impegnato dall’acquisto senza ricalcoli lato client; ripetizione idempotente', async () => {
    const target = { kind: 'site', districtId: 'IT-NOCELLARA-01', level: 1 };
    const q = (await post('/api/v1/finance/financing/quote', { target })).json() as { approvable: boolean; requestedEur: string; durationAnnate: number; ownShareEur: string };
    expect(q.approvable).toBe(true);
    const k = key();
    const body = { districtId: 'IT-NOCELLARA-01', level: 1, financing: { principalEur: q.requestedEur, annate: q.durationAnnate } };
    const run = () => app.inject({ method: 'POST', url: '/api/v1/industry/sites/purchase', headers: auth(token, { 'idempotency-key': k }), payload: body });
    const a = await run(); expect(a.statusCode, a.body).toBeLessThan(300);
    const b = await run(); expect(b.statusCode, b.body).toBeLessThan(300);
    const c = await one<{ n: number; principal: string; own: string; status: string }>(pool, `SELECT count(*)::int AS n, max(principal_eur)::text AS principal, max(own_share_eur)::text AS own, max(status) AS status FROM fin_loan_commitments WHERE company_id = $1`, [companyId]);
    expect(c.n).toBe(1); expect(['approved', 'disbursed']).toContain(c.status); expect(Number(c.principal)).toBeCloseTo(Number(q.requestedEur), 2); expect(Number(c.own)).toBeCloseTo(Number(q.ownShareEur), 2);
    if (c.status === 'disbursed') {
      const l = await one<{ n: number; out: string; inst: number }>(pool, `SELECT count(*)::int AS n, max(outstanding_eur)::text AS out, (SELECT count(*)::int FROM fin_loan_installments WHERE loan_id = (SELECT id FROM fin_loans WHERE company_id = $1)) AS inst FROM fin_loans WHERE company_id = $1`, [companyId]);
      expect(l.n).toBe(1); expect(Number(l.out)).toBeCloseTo(Number(q.requestedEur), 2); expect(l.inst).toBe(q.durationAnnate);
    }
    const rec = (await get('/api/v1/finance/reconciliation')).json() as { ok: boolean };
    expect(rec.ok).toBe(true);
  });
});
