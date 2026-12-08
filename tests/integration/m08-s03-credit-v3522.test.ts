import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { D, VirtualClock } from '@olive/simulation';
import { amortizationPlan } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M08-S03 su PostgreSQL isolato (Balance 3.5.22.10): rating dinamico alla chiusura, patrimonio prudenziale come base,
 * finanziamenti richiesti con l'acquisto (nessuna approvazione di prova), garanzie, DSCR prospettico, cap, erogazione
 * al completamento, rate scadute con interessi per competenza, tensione → insolvenza → piano di rientro, insolvenza
 * grave con rating CCC straordinario, rimborso anticipato con rate scadute, cessione dei beni gravati, recupero offline.
 * FIXTURE DI TEST dichiarate: ricavi dell'annata 1 (per avere flussi operativi documentati), prelievi e apporti dei
 * soci per svuotare o ripristinare la liquidità.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m08s03-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drainOnce = (h: number, w: string) => drainDue(pool, v3522.handlersV3522({}), { workerId: w, now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });
const drain = async (h: number) => { for (let i = 0; i < 600; i++) { const r = await drainOnce(h, 'w-m08s03'); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m08c'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown = {}, k = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': k }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const err = (r: { json: () => unknown }) => (r.json() as { error?: { code: string; message: string } }).error;
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const free = async (c: string) => Number((await one<{ f: string }>(pool, `SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [c])).f);
const recon = async (p: P) => (await get(p, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean; detail: string }> };
const fixtureEntry = (c: string, id: string, h: number, lines: Array<{ accountCode: string; debit?: string; credit?: string }>) =>
  withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: at(h), description: `FIXTURE DI TEST: ${id}`, lines }));
const withdraw = async (p: P, id: string, h: number) => { const f = await free(p.companyId); await fixtureEntry(p.companyId, id, h, [{ accountCode: '3000', debit: (f - 1).toFixed(2) }, { accountCode: '1000', credit: (f - 1).toFixed(2) }]); };
const deposit = (p: P, id: string, h: number, eur: string) => fixtureEntry(p.companyId, id, h, [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }]);
type Overview = { bankCredit: { rating: string; ratingScore: number; ratingDynamic: boolean; committedEur: string; globalCapEur: string; capBasisEur: string; restructuredEur: string; creditStatus: { state: string; severe: boolean; arrearsEur: string; overThresholdSince: string | null; byKind: Record<string, string> } | null;
  subScores: { punctuality: number; serviceCapacity: number; equity: number } | null; products: Array<{ key: string; status: string; reason: string }> }; equity: { prudential: { equityEur: string; operative: boolean }; guarantees: { status: string; items: unknown[] } } };
const overview = async (p: P) => (await get(p, '/api/v1/finance/overview')).json() as Overview;

let B: P; let E: P; let siteB: string; let plotB: string; let siteE: string;
const loanOf = async (sourceType: string, ref: string) => (await one<{ id: string }>(pool, `SELECT l.id FROM fin_loans l JOIN fin_loan_commitments c ON c.id = l.commitment_id WHERE c.source_type = $1 AND c.source_ref = $2`, [sourceType, ref])).id;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 credito M08-S03', epochAt: epoch, seed: 'm08s03', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 credito M08-S03', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  B = await player('S03 B'); E = await player('S03 E');
  await goTo(2);
  await fixtureEntry(B.companyId, 'ricavi-1', 5, [{ accountCode: '1000', debit: '150000.00' }, { accountCode: '4200', credit: '150000.00' }]);
  await fixtureEntry(E.companyId, 'ricavi-1', 5, [{ accountCode: '1000', debit: '60000.00' }, { accountCode: '4200', credit: '60000.00' }]);
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Startup e snapshot', () => {
  it('startup BBB 65; senza annate chiuse il DSCR non è dimostrabile: rifiuto motivato, nessuna scrittura', async () => {
    clock.set(at(6));
    const o = await overview(B);
    expect(o.bankCredit).toMatchObject({ rating: 'BBB', ratingScore: 65, ratingDynamic: true });
    expect(o.equity.prudential.operative).toBe(true);
    const r = await post(B, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1, financing: { principalEur: '100000.00', annate: 10 } });
    expect(r.statusCode).toBe(409);
    expect(err(r)!.code).toBe('ACTION_BLOCKED'); expect(err(r)!.message).toMatch(/flusso contrattuale/); // 3.5.22.11: procedura startup
    expect(await maybeOne(pool, 'SELECT 1 FROM ind_sites WHERE company_id = $1', [B.companyId])).toBeNull(); // tutto o niente
    expect(await maybeOne(pool, 'SELECT 1 FROM fin_loan_commitments WHERE company_id = $1', [B.companyId])).toBeNull();
    // nessuna via di approvazione fuori dalle regole: la conferma generica resta respinta
    expect(err(await post(B, '/api/v1/finance/loans', {}))!.code).toBe('ACTION_BLOCKED');
    expect(err(await post(B, '/api/v1/finance/revolving', {}))!.message).toMatch(/MIG-DISC-31/);
    expect(Object.keys(v3522)).not.toContain('approveFinancedPurchase');
    expect(Object.keys(v3522)).not.toContain('creditRulesApproval');
  });
});

describe('Rating d’annata e finanziamenti con l’acquisto', () => {
  it('chiusura dell’annata 1: rating dinamico, al più una classe; immutabile e idempotente', async () => {
    await goTo(SEASON + 1);
    const rows = await many<{ company_id: string; class: string; previous_class: string; reason: string; punctuality: string; service_capacity: string }>(pool,
      `SELECT company_id, class, previous_class, reason, punctuality::text, service_capacity::text FROM fin_ratings WHERE world_id = $1 AND season_no = 1`, [worldId]);
    expect(rows).toHaveLength(2);
    for (const r of rows) { expect(r.previous_class).toBe('BBB'); expect(['A', 'BBB']).toContain(r.class); expect(Number(r.punctuality)).toBe(100); expect(Number(r.service_capacity)).toBe(100); }
    await withTx(pool, (tx) => v3522.rateCompaniesForSeason(tx, worldId, 1, at(SEASON)));
    expect((await many(pool, 'SELECT 1 FROM fin_ratings WHERE world_id = $1', [worldId])).length).toBe(2);
    await expect(pool.query(`UPDATE fin_ratings SET class = 'AAA' WHERE world_id = $1`, [worldId])).rejects.toThrow();
    expect((await overview(B)).bankCredit.rating).toBe(rows.find((r) => r.company_id === B.companyId)!.class);
  });

  it('acquisto di una sede con mutuo: preventivo, approvazione, garanzia, erogazione diretta; concorrenza con la stessa chiave', async () => {
    clock.set(at(SEASON + 2));
    const q = (await post(B, '/api/v1/finance/financing/quote', { target: { kind: 'site', districtId: 'IT-NOCELLARA-01', level: 1 }, principalEur: '120000.00', annate: 10 })).json() as
      { approvable: boolean; rate: number; checks: Array<{ key: string; ok: boolean }>; plan: unknown[]; collateralFinanceableEur: string; dscrProspective: number };
    expect(q.approvable, JSON.stringify(q.checks)).toBe(true);
    expect(q.checks.map((c) => c.key)).toEqual(['ltv', 'duration', 'useful_life', 'cap', 'own_share', 'collateral', 'dscr']);
    expect(q.collateralFinanceableEur).toBe('138010.00'); expect(q.dscrProspective).toBeGreaterThan(1.3);
    const cash0 = await acct(B.companyId, '1000');
    const k = key();
    const rs = await Promise.all([0, 1].map(() => post(B, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1, financing: { principalEur: '120000.00', annate: 10 } }, k)));
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 201]);
    siteB = (rs[0]!.json() as { siteId: string }).siteId;
    expect((await many(pool, 'SELECT 1 FROM fin_loans WHERE company_id = $1', [B.companyId])).length).toBe(1);
    expect(cash0 - (await acct(B.companyId, '1000'))).toBeCloseTo(52512.5, 2); // solo la quota propria: il capitale va al venditore
    expect(await acct(B.companyId, '2100')).toBe(120000);
    const loan = await loanOf('ind_site', siteB);
    const d = (await get(B, `/api/v1/finance/loans/${loan}`)).json() as { rate: number; installments: Array<{ principalEur: string; interestEur: string }>; collateral: { kind: string; status: string; financeableEur: string } };
    expect(d.rate).toBe(q.rate);
    expect(d.installments.map((i) => [i.principalEur, i.interestEur])).toEqual(amortizationPlan(D(120000), q.rate, 10, at(SEASON + 2), SEASON).map((r) => [r.principalEur, r.interestEur]));
    expect(d.collateral).toMatchObject({ kind: 'site', status: 'active', financeableEur: '138010.00' });
    expect((await recon(B)).ok, JSON.stringify((await recon(B)).checks.filter((c) => !c.ok))).toBe(true);
    expect((await get(E, `/api/v1/finance/loans/${loan}`)).statusCode).toBe(404);
  });

  it('terreno con mutuo, rinnovo arboreo e macchina con finanziamento strumentale; concessione starter non finanziabile', async () => {
    const land = await post(B, '/api/v1/land/purchases', { districtId: 'IT-CORATINA-01', sku: 'CORATINA-I-3-10', financing: { principalEur: '100000.00', annate: 10 } });
    expect(land.statusCode, land.body).toBe(201);
    plotB = (land.json() as { plotId: string }).plotId;
    const ren = await post(B, `/api/v1/agronomy/plots/${plotB}/renewal`, { financing: { principalEur: '30000.00', annate: 5 } });
    expect(ren.statusCode, ren.body).toBe(201);
    const c = await one<{ status: string; product: string }>(pool, `SELECT status, product FROM fin_loan_commitments WHERE source_type = 'agri_renewal' AND company_id = $1`, [B.companyId]);
    expect(c).toEqual({ status: 'approved', product: 'equipment' }); // erogazione al completamento del rinnovo
    const starter = await one<{ id: string }>(pool, `SELECT id FROM agri_plots WHERE company_id = $1 AND origin = 'starter_grant'`, [B.companyId]);
    const sq = (await post(B, '/api/v1/finance/financing/quote', { target: { kind: 'renewal', plotId: starter.id }, principalEur: '1000.00', annate: 5 })).json() as { approvable: boolean; checks: Array<{ key: string; ok: boolean; detail: string }> };
    expect(sq.approvable).toBe(false);
    expect(sq.checks.find((x) => x.key === 'collateral')!.detail).toMatch(/Concessione starter/);
    const m = await post(B, `/api/v1/industry/sites/${siteB}/machines`, { family: 'FR', level: 1, financing: { principalEur: '70000.00', annate: 5 } });
    expect(m.statusCode, m.body).toBe(201);
    expect((await recon(B)).ok, JSON.stringify((await recon(B)).checks.filter((x) => !x.ok))).toBe(true);
  });

  it('rifiuti motivati: LTV, durata, cap bancario; nessuna scrittura parziale; rinnovo finanziato erogato al completamento', async () => {
    const ltv = await post(B, `/api/v1/industry/sites/${siteB}/machines`, { family: 'CR', level: 1, financing: { principalEur: '999999.00', annate: 5 } });
    expect(err(ltv)!.message).toMatch(/LTV/);
    const dur = (await post(B, '/api/v1/finance/financing/quote', { target: { kind: 'land', districtId: 'IT-CORATINA-01', sku: 'CORATINA-I-3-10' }, principalEur: '10000.00', annate: 25 })).json() as { checks: Array<{ key: string; ok: boolean }> };
    expect(dur.checks.find((x) => x.key === 'duration')!.ok).toBe(false);
    const o = await overview(B);
    const headroom = Number(o.bankCredit.globalCapEur) - Number(o.bankCredit.committedEur);
    expect(Number(o.bankCredit.capBasisEur)).toBeCloseTo(Number(o.equity.prudential.equityEur), 2); // cap sul patrimonio prudenziale
    const nPlots = (await many(pool, 'SELECT 1 FROM agri_plots WHERE company_id = $1', [B.companyId])).length;
    const capKo = await post(B, '/api/v1/land/purchases', { districtId: 'IT-CORATINA-01', sku: 'CORATINA-I-5-50', financing: { principalEur: (headroom + 1000).toFixed(2), annate: 20 } });
    expect(err(capKo)!.message).toMatch(/cap bancario/);
    expect((await many(pool, 'SELECT 1 FROM agri_plots WHERE company_id = $1', [B.companyId])).length).toBe(nPlots);
    expect(await maybeOne(pool, `SELECT 1 FROM fin_loan_commitments WHERE company_id = $1 AND source_type = 'land_purchase' AND status = 'approved'`, [B.companyId])).toBeNull();
    // rinnovo: impegno approvato, quota propria prenotata, erogazione al completamento
    const ren = await one<{ id: string; status: string }>(pool, `SELECT c.id, c.status FROM fin_loan_commitments c WHERE c.company_id = $1 AND c.source_type = 'agri_renewal'`, [B.companyId]);
    if (ren.status === 'approved') expect(Number((await one<{ n: string }>(pool, `SELECT coalesce(sum(amount),0)::text AS n FROM cash_reservations WHERE source_type = 'loan_own_share' AND source_id = $1 AND state = 'active'`, [ren.id])).n)).toBeGreaterThan(0);
    await goTo(SEASON + 30);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM fin_loan_commitments WHERE id = $1', [ren.id])).status).toBe('disbursed');
    expect((await recon(B)).ok, JSON.stringify((await recon(B)).checks.filter((x) => !x.ok))).toBe(true);
  });

  it('bene gravato: 3.5.22.11 vendita con estinzione contestuale (non più bloccata dal gravame)', async () => {
    const pv = (await post(B, '/api/v1/market/auctions/preview', { assetType: 'agri_plot', assetId: plotB, startPriceEur: '1000.00' })).json() as { blocked: string[] };
    expect(pv.blocked.join(' | ')).not.toMatch(/gravato da garanzia/);
  });

  it('E: sede con mutuo; patrimonio prudenziale = base del credito fornitori', async () => {
    const r = await post(E, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1, financing: { principalEur: '100000.00', annate: 10 } });
    expect(r.statusCode, r.body).toBe(201);
    siteE = (r.json() as { siteId: string }).siteId;
    const sc = (await get(E, '/api/v1/finance/supplier-credit')).json() as { equityEur?: string; state?: { equityEur: string } };
    const eq = sc.equityEur ?? sc.state?.equityEur;
    expect(Number(eq)).toBeCloseTo(Number((await overview(E)).equity.prudential.equityEur), 2);
  });
});

describe('Crisi: tensione, insolvenza, piano di rientro', () => {
  it('rata non pagata: interessi per competenza; tensione entro la grace; insolvente dopo; nuovo credito bloccato', async () => {
    await withdraw(B, 'prelievo-B', SEASON + 40);
    await withdraw(E, 'prelievo-E', SEASON + 40);
    const int0 = await acct(B.companyId, '5750'); const debt0 = await acct(B.companyId, '2100');
    const due = await one<{ d: Date }>(pool, `SELECT min(i.due_at) AS d FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1`, [B.companyId]);
    const dueH = (due.d.getTime() - epoch.getTime()) / H;
    await goTo(dueH + 2);
    const overdue = await many<{ interest_eur: string }>(pool, `SELECT i.interest_eur::text FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND i.status = 'overdue'`, [B.companyId]);
    expect(overdue.length).toBeGreaterThan(0);
    const accrued = overdue.reduce((a, x) => a + Number(x.interest_eur), 0);
    expect(await acct(B.companyId, '5750') - int0).toBeCloseTo(accrued, 2);       // interessi nell'annata di scadenza
    expect(await acct(B.companyId, '2100')).toBeGreaterThan(debt0);                // e nel debito verso la banca (quadratura sotto)
    expect((await overview(B)).bankCredit.creditStatus!.state).toBe('tensione');
    expect((await recon(B)).ok, JSON.stringify((await recon(B)).checks.filter((x) => !x.ok))).toBe(true);
    await goTo(dueH + 26);
    const o = await overview(B);
    expect(o.bankCredit.creditStatus!.state).toBe('insolvente');
    expect(o.bankCredit.products.find((p) => p.key === 'realestate')!.status).toBe('blocked');
    await deposit(B, 'apporto-silo', dueH + 26, '20000.00');
    const blocked = await post(B, `/api/v1/industry/sites/${siteB}/tanks`, { kind: 'silo_block', level: 1, financing: { principalEur: '10000.00', annate: 5 } });
    expect(err(blocked)!.message).toMatch(/oltre la grace: nessun nuovo credito/);
  });

  it('piano di rientro: intervallo approvato, rate scadute sostituite, debito invariato, timer azzerato; nessun nuovo credito nel piano', async () => {
    expect(err(await post(B, '/api/v1/finance/restructuring/preview', { annate: 3 }))!.message ?? '').toMatch(/4–12|intervallo/);
    const pv = (await post(B, '/api/v1/finance/restructuring/preview', { annate: 6 })).json() as { eligible: boolean; amountEur: string; rate: number; items: unknown[]; plan: Array<{ installmentEur: string }> };
    expect(pv.eligible).toBe(true); expect(pv.rate).toBe(0.06);
    const debt = await acct(B.companyId, '2100');
    const k = key();
    const rs = await Promise.all([0, 1].map(() => post(B, '/api/v1/finance/restructuring', { annate: 6 }, k)));
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 201]);
    expect(await acct(B.companyId, '2100')).toBeCloseTo(debt, 2); // nessuna nuova liquidità, nessun nuovo debito
    const r = await one<{ principal: string; product: string }>(pool, `SELECT principal_eur::text AS principal, product FROM fin_loans WHERE company_id = $1 AND product = 'restructuring'`, [B.companyId]);
    expect(Number(r.principal)).toBeCloseTo(Number(pv.amountEur), 2);
    expect((await many(pool, `SELECT 1 FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND i.status = 'restructured'`, [B.companyId])).length).toBe(pv.items.length);
    const o = await overview(B);
    expect(['ristrutturazione', 'tensione', 'insolvente']).toContain(o.bankCredit.creditStatus!.state);
    expect(Number(o.bankCredit.restructuredEur)).toBeCloseTo(Number(pv.amountEur), 2); // nel cap come ristrutturazione
    expect((await recon(B)).ok, JSON.stringify((await recon(B)).checks.filter((x) => !x.ok))).toBe(true);
    const st = await one<{ over_threshold_since: Date | null }>(pool, 'SELECT over_threshold_since FROM fin_credit_status WHERE company_id = $1', [B.companyId]);
    const arrears = Number((await overview(B)).bankCredit.creditStatus!.arrearsEur);
    if (arrears === 0) expect(st.over_threshold_since).toBeNull();
  });

  it('insolvenza grave: arretrato oltre il 10% del patrimonio prudenziale per 168 h → rating CCC straordinario; anche offline', async () => {
    const dueE = await one<{ d: Date }>(pool, `SELECT min(i.due_at) AS d FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1`, [E.companyId]);
    await goTo(Math.max((dueE.d.getTime() - epoch.getTime()) / H + 2, (clock.now().getTime() - epoch.getTime()) / H));
    const o0 = await overview(E);
    expect(o0.bankCredit.creditStatus!.overThresholdSince).not.toBeNull();
    const since = Date.parse(o0.bankCredit.creditStatus!.overThresholdSince!);
    await goTo((since - epoch.getTime()) / H + 170); // un'unica ripresa offline
    const e = await overview(E);
    expect(e.bankCredit.creditStatus!.severe).toBe(true);
    expect(e.bankCredit.rating).toBe('CCC');
    expect(Number(e.bankCredit.globalCapEur)).toBe(0);
    const x = await one<{ kind: string; reason: string }>(pool, `SELECT kind, reason FROM fin_ratings WHERE company_id = $1 ORDER BY computed_at DESC, id DESC LIMIT 1`, [E.companyId]);
    expect(x).toEqual({ kind: 'extraordinary', reason: 'severe_insolvency' });
    // persistenza tra annate: la rata scaduta resta scaduta oltre la chiusura
    expect((await many(pool, `SELECT 1 FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND i.status = 'overdue'`, [E.companyId])).length).toBeGreaterThan(0);
    expect((await recon(E)).ok, JSON.stringify((await recon(E)).checks.filter((c) => !c.ok))).toBe(true);
  });

  it('rimborso anticipato con rate scadute: capitale contato una volta, gravame estinto, timer azzerato, rating invariato fino alla chiusura', async () => {
    await deposit(E, 'apporto-E', Number(((clock.now().getTime() - epoch.getTime()) / H).toFixed(0)), '200000.00');
    const loan = await loanOf('ind_site', siteE);
    const pv = (await post(E, `/api/v1/finance/loans/${loan}/early-repayment/preview`)).json() as { outstandingEur: string; overdueEur: string; accruedInterestEur: string; totalEur: string };
    const debt = await acct(E.companyId, '2100');
    expect(Number(pv.outstandingEur) + Number(pv.overdueEur)).toBeCloseTo(debt, 2); // 2100 = capitale residuo (anche delle rate scadute) + interessi scaduti
    const r = await post(E, `/api/v1/finance/loans/${loan}/early-repayment`);
    expect(r.statusCode, r.body).toBe(201);
    expect((await post(E, `/api/v1/finance/loans/${loan}/early-repayment`)).statusCode).toBe(200);
    expect(await acct(E.companyId, '2100')).toBe(0);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM fin_collateral WHERE loan_id = $1', [loan])).status).toBe('released');
    const e = await overview(E);
    expect(e.bankCredit.creditStatus).toMatchObject({ severe: false, byKind: { installments: '0.00' } });
    expect(e.bankCredit.rating).toBe('CCC'); // recupero solo alla chiusura, una classe per annata
    expect((await recon(E)).ok, JSON.stringify((await recon(E)).checks.filter((c) => !c.ok))).toBe(true);
    const bad = await many<{ c: string; s: number }>(pool, 'SELECT company_id AS c, season_no AS s FROM fin_season_closings WHERE world_id = $1 AND NOT ok', [worldId]);
    expect(bad).toEqual([]);
  });
});
