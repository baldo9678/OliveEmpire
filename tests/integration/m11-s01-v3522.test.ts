import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { D, VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M11-S01 su PostgreSQL isolato (Balance 3.5.22.13): attività valida (solo accesso effettivo), profilo, sessioni e
 * isolamento (OE-038), guardie e anteprima della vacanza con attivazione bloccata lato server (OE-096 in anteprima),
 * inattività senza eliminazione, piano di rientro da saturazione del fido (conversione atomica e idempotente),
 * fattibilità delle commesse consortili (nessuna sovrastima nella generazione simultanea).
 * FIXTURE DI TEST dichiarate: apporti di capitale, ricavi documentati, lotti confezionati, prenotazioni di liquidità,
 * commessa `test_fixture`, revisioni annuali del fido invocate all'istante di revisione.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m11s01-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drain = async (h: number) => { for (let i = 0; i < 800; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m11s01', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
let now = 2;
interface P { token: string; companyId: string; userId: string; email: string }
const PASS = 'password-sicura-123';
async function player(name: string): Promise<P> {
  const email = uniqueEmail('m11');
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: PASS, displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, userId: b.user.id, email, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown = {}, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const err = (r: { json: () => unknown }) => { const e = (r.json() as { error?: { code: string; message: string; details?: { reason?: string } } }).error; return e ? { code: e.details?.reason ?? e.code, message: e.message } : undefined; };
const row = <T>(sql: string, p: unknown[]) => one<T>(pool, sql, p);
const acct = async (c: string, a: string) => Number((await row<{ b: string }>('SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const free = async (c: string) => Number((await row<{ f: string }>(`SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [c])).f);
const recon = async (p: P) => (await get(p, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean }> };
const lastActive = async (p: P) => (await row<{ t: Date | null }>('SELECT last_active_at AS t FROM users WHERE id = $1', [p.userId])).t;
const capitalIn = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:cap:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const revenueFixture = (c: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:ricavi:${c}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: ricavi documentati', lines: [{ accountCode: '1000', debit: '400000.00' }, { accountCode: '4200', credit: '400000.00' }] }));
/** FIXTURE DI TEST: pagamento degli interessi dovuti del fido (2150 / 1000), per isolare il blocco del piano. */
const payInterest = async (p: P) => withTx(pool, async (tx) => {
  const r = await one<{ id: string; due: string }>(tx, `SELECT id, interest_due_eur::text AS due FROM fin_revolving WHERE company_id = $1 AND status = 'active'`, [p.companyId]);
  if (Number(r.due) <= 0) return;
  await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:int:${r.id}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: interessi del fido pagati', lines: [{ accountCode: '2150', debit: r.due }, { accountCode: '1000', credit: r.due }] });
  await tx.query('UPDATE fin_revolving SET interest_due_eur = 0 WHERE id = $1', [r.id]);
  // la liquidità usata esce dalla prenotazione di prova (nessuna riserva oltre la cassa)
  await tx.query(`UPDATE cash_reservations SET amount = amount - $2 WHERE id = (SELECT id FROM cash_reservations WHERE company_id = $1 AND source_type = 'test_fixture' AND state = 'active' AND amount > $2 ORDER BY amount DESC LIMIT 1)`, [p.companyId, r.due]);
});
const reserveAll = async (p: P) => { const f = await free(p.companyId); if (f > 0) await withTx(pool, (tx) => tx.query(`INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'test_fixture',$3,$4)`, [worldId, p.companyId, `blocco-${++seq}`, f.toFixed(2)])); };
const REF = 'Nocellara|IM|olio GDO|IM|PK06'; const PALLET = 600;
async function packagedAtSite(c: string, siteId: string, bottles: number, expiresAt: Date | null = null) {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, siteId);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,88,$6,0,$6,$7,'Nocellara',1,$8) RETURNING id`, [worldId, c, loc, bottles, bottles * 4, clock.now(), expiresAt, JSON.stringify({ reference: REF, formatId: 'PK06', netPerUnit: 1, units: bottles, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,88,$7)`, [worldId, c, `test-fixture:lot:${id}`, id, bottles, bottles * 4, clock.now()]);
    await postEntry(tx, { companyId: c, eventId: `test-fixture:lot-value:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto in natura', lines: [{ accountCode: '1200', debit: (bottles * 4).toFixed(2) }, { accountCode: '3000', credit: (bottles * 4).toFixed(2) }] });
    return id;
  });
}
const site = async (p: P) => { const r = await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 }); expect(r.statusCode, JSON.stringify(r.json())).toBe(201); return (r.json() as { siteId: string }).siteId; };
const memberId = async (c: string) => (await row<{ id: string }>(`SELECT id FROM cons_members WHERE company_id = $1 AND status IN ('pending','active')`, [c])).id;

let A: P; let B: P; let C: P; let E: P; let F: P;
let cons: string; let siteB: string;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo M11-S01', epochAt: epoch, seed: 'm11s01', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo M11-S01', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('M11 A'); B = await player('M11 B'); C = await player('M11 C'); E = await player('M11 E'); F = await player('M11 F');
  for (const p of [A, B, C, E, F]) await capitalIn(p.companyId, '300000.00');
  await revenueFixture(F.companyId);
  await goTo(now);
  const r = await post(A, '/api/v1/consortium', { name: 'Consorzio M11', districtId: 'IT-NOCELLARA-01', entryFeeEur: '1000.00', annualFeeEur: '0' });
  expect(r.statusCode).toBe(201); cons = (r.json() as { consortiumId: string }).consortiumId;
  for (const p of [B, C]) { now += 0.01; await goTo(now); expect((await post(p, `/api/v1/consortium/${cons}/join`)).statusCode).toBe(201); expect((await post(A, `/api/v1/consortium/requests/${await memberId(p.companyId)}/decision`, { accept: true }, null)).statusCode).toBe(200); }
  siteB = await site(B);
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Attività valida: solo l’accesso effettivo autenticato', () => {
  it('letture GET (polling), scheduler ed elaborazioni automatiche non contano; presenza esplicita, comandi e login sì', async () => {
    await pool.query('UPDATE users SET last_active_at = NULL WHERE id = $1', [E.userId]);
    for (const u of ['/api/v1/me', '/api/v1/account', '/api/v1/consortium', '/api/v1/dashboard', '/api/v1/finance/revolving/status']) await get(E, u);
    now += 1; await goTo(now); // eventi dello scheduler elaborati
    expect(await lastActive(E)).toBeNull();
    expect((await post(E, '/api/v1/presence', {}, null)).statusCode).toBe(200);
    expect((await lastActive(E))!.getTime()).toBe(clock.now().getTime());
    const t1 = clock.now().getTime();
    now += 2 / 60; await goTo(now); // 2 minuti: nessuna nuova scrittura (al più ogni 5 minuti)
    expect((await post(E, '/api/v1/presence', {}, null)).statusCode).toBe(200);
    expect((await lastActive(E))!.getTime()).toBe(t1);
    now += 10 / 60; await goTo(now); await get(E, '/api/v1/consortium'); // polling dopo 10 minuti: invariato
    expect((await lastActive(E))!.getTime()).toBe(t1);
    expect((await post(E, '/api/v1/consortium/donations/preview', { amountEur: '1.00' }, null)).statusCode).toBe(200); // comando esplicito
    expect((await lastActive(E))!.getTime()).toBe(clock.now().getTime());
    now += 1; await goTo(now);
    const l = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: E.email, password: PASS } });
    expect(l.statusCode).toBe(200);
    expect((await lastActive(E))!.getTime()).toBe(clock.now().getTime());
    // senza sessione nessuna attività
    await app.inject({ method: 'POST', url: '/api/v1/presence', payload: {} });
    expect((await lastActive(E))!.getTime()).toBe(clock.now().getTime());
  });
});

describe('OE-038 profilo, sessioni e isolamento', () => {
  it('profilo dell’azienda dell’utente, piano Base senza pagamenti né vantaggi, inattività senza eliminazione', async () => {
    const r = await get(A, '/api/v1/account'); expect(r.statusCode).toBe(200);
    const v = r.json() as { company: { name: string; sites: unknown[] }; user: { email: string }; plan: { current: string; premium: { purchasable: boolean } ; monthEur: number; trialDays: number };
      inactivity: { thresholdDays: number; noticeDays: number[]; deletion: { active: boolean }; noticeChannel: { active: boolean } }; sessions: Array<{ current: boolean; active: boolean }> };
    expect(v.company.name).toMatch(/^Az M11 A/);
    expect(v.user.email).toBe(A.email);
    expect(v.plan).toMatchObject({ current: 'base', premium: { purchasable: false }, monthEur: reg.param<number>('account.premium_month_eur'), trialDays: reg.param<number>('account.premium_trial_days') });
    expect(v.inactivity).toMatchObject({ thresholdDays: 90, noticeDays: [30, 60, 83], deletion: { active: false }, noticeChannel: { active: true } }); // avvisi in app dalla 3.5.22.14
    expect(v.sessions.filter((s) => s.current)).toHaveLength(1);
    // isolamento: B vede solo la propria azienda
    expect(((await get(B, '/api/v1/account')).json() as { company: { name: string } }).company.name).toMatch(/^Az M11 B/);
    expect(JSON.stringify((await get(B, '/api/v1/account')).json())).not.toContain(A.email);
    // nessun abbonamento a pagamento esiste e l'anonimo non accede
    expect((await many(pool, 'SELECT 1 FROM subscriptions')).length).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/api/v1/account' })).statusCode).toBe(401);
  });
  it('revoca delle proprie sessioni soltanto; la sessione revocata non autentica più', async () => {
    const l = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: A.email, password: PASS } });
    const second = (l.json() as { token: string }).token;
    const ss = ((await get(A, '/api/v1/account')).json() as { sessions: Array<{ id: string; current: boolean; active: boolean }> }).sessions;
    const other = ss.find((s) => !s.current && s.active)!;
    expect(err(await post(B, `/api/v1/account/sessions/${other.id}/revoke`, {}, null))!.code).toBe('NOT_FOUND'); // sessione di un altro utente
    expect((await app.inject({ method: 'GET', url: '/api/v1/account', headers: auth(second) })).statusCode).toBe(200);
    expect(((await post(A, `/api/v1/account/sessions/${other.id}/revoke`, {}, null)).json() as { revoked: boolean }).revoked).toBe(true);
    expect(((await post(A, `/api/v1/account/sessions/${other.id}/revoke`, {}, null)).json() as { revoked: boolean }).revoked).toBe(false); // idempotente
    expect((await app.inject({ method: 'GET', url: '/api/v1/account', headers: auth(second) })).statusCode).toBe(401);
    expect((await get(A, '/api/v1/account')).statusCode).toBe(200);
  });
});

describe('Modalità vacanza: guardie e anteprima del rientro (attivazione reale in M11-S02)', () => {
  it('fornitura in consegna blocca l’attivazione; anteprima senza effetti economici', async () => {
    const o = await post(C, '/api/v1/agronomy/materials/orders', { districtId: 'IT-NOCELLARA-01', sku: 'CO01', qtyKg: 100, supplierTier: 'locale' });
    expect(o.statusCode, JSON.stringify(o.json())).toBe(201);
    const v1 = (await get(C, '/api/v1/account/vacation')).json() as { guards: Array<{ code: string; ok: boolean }>; eligible: boolean; activation: { allowed: boolean; blocks: Array<{ code: string }> }; budget: { maxConsecutiveH: number; budgetH: number; periodDays: number; remainingH: number } };
    expect(v1.budget).toMatchObject({ maxConsecutiveH: 336, budgetH: 672, periodDays: 365, remainingH: 672 });
    expect(v1.guards.find((g) => g.code === 'INBOUND_DELIVERIES')!.ok).toBe(false);
    expect(v1.activation).toMatchObject({ allowed: false });
    expect(v1.activation.blocks.map((b) => b.code)).toEqual(['INBOUND_DELIVERIES']);
    expect(err(await post(C, '/api/v1/account/vacation', { hours: 337 }))!.code).toBe('MAX_CONSECUTIVE');
    expect(err(await post(C, '/api/v1/account/vacation', { hours: 7 }))!.code).toBe('INBOUND_DELIVERIES');
    now += 1; await goTo(now); // consegna elaborata offline
    const food = await packagedAtSite(B.companyId, siteB, 120);
    const j0 = (await row<{ n: number }>('SELECT count(*)::int AS n FROM journal_entries WHERE company_id = ANY($1)', [[B.companyId, C.companyId]])).n;
    const v2 = (await get(C, '/api/v1/account/vacation')).json() as { guards: Array<{ ok: boolean }>; eligible: boolean; returnPreview: { retained: Array<{ product: string }>; foodWriteOffEur: string } };
    expect(v2.eligible).toBe(true);
    expect(v2.returnPreview.retained.map((x) => x.product)).toContain('CO01'); // concimi conservati
    expect(((await get(C, '/api/v1/account/vacation')).json() as { activation: { allowed: boolean } }).activation.allowed).toBe(true);
    // anteprima OE-096 per B: olio al costo storico; il lotto resta intatto
    const pb = (await get(B, '/api/v1/account/vacation')).json() as { councillor: string | null; returnPreview: { foodWriteOff: Array<{ product: string; historicalCostEur: string }>; foodWriteOffEur: string } };
    expect(pb.returnPreview.foodWriteOffEur).toBe('480.00');
    expect(pb.returnPreview.foodWriteOff).toEqual([expect.objectContaining({ product: 'OIL', historicalCostEur: '480.00' })]);
    expect(pb.councillor).toMatch(/168 h/); // B consigliere: nessuna eccezione durante la vacanza
    expect((await row<{ q: string; s: string }>('SELECT quantity::text AS q, status AS s FROM inventory_lots WHERE id = $1', [food]))).toEqual({ q: '120.000000', s: 'available' });
    expect((await row<{ n: number }>('SELECT count(*)::int AS n FROM journal_entries WHERE company_id = ANY($1)', [[B.companyId, C.companyId]])).n).toBe(j0);
    for (const p of [B, C]) expect(JSON.stringify((await recon(p)).checks.filter((c) => !c.ok))).toBe('[]');
  });
  it('inventario dell’eliminazione per inattività in sola lettura: debiti, crediti, consorzio, storia contabile', async () => {
    const imp = await v3522.inactivityDeletionImpact(pool, B.companyId);
    expect(imp.items.consortiumMembership!.count).toBe(1);
    expect(imp.items.consortiumSeat!.count).toBe(1);
    expect(imp.items.sites!.count).toBe(1);
    expect(imp.items.journalEntries!.count).toBeGreaterThan(0);
    expect(imp.items.counterparties!.count).toBe(2); // A e C, membri dello stesso consorzio
    expect(imp.missingRules.length).toBeGreaterThan(0);
    expect((await row<{ s: string }>('SELECT status::text AS s FROM companies WHERE id = $1', [B.companyId])).s).toBe('operating');
  });
});

describe('Piano di rientro da saturazione del fido (3.5.22.13)', () => {
  it('dopo 4 revisioni sature: utilizzi bloccati, conversione atomica e idempotente dell’utilizzato, esposizione invariata, interessi non capitalizzati', async () => {
    // prima annata chiusa con ricavi documentati (FIXTURE), consiglieri attivi nel frattempo
    now = 100; await goTo(now); for (const p of [A, B, C]) expect((await post(p, '/api/v1/presence', {}, null)).statusCode).toBe(200);
    now = reg.param<number>('clock.season_real_h') + 2; await goTo(now);
    const g = await post(F, '/api/v1/finance/revolving/grant', { amountEur: '10000.00' }); expect(g.statusCode, JSON.stringify(g.json())).toBe(201);
    await reserveAll(F);
    expect((await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: F.companyId, use: 'packaging', amountEur: D('9000.00'), ref: 'test-draw-f', at: clock.now() }))).toFixed(2)).toBe('9000.00');
    await reserveAll(F);
    for (const s of [2, 3, 4, 5]) {
      const rv = await row<{ r: Date }>(`SELECT review_at AS r FROM fin_revolving WHERE company_id = $1 AND status = 'active'`, [F.companyId]);
      await withTx(pool, (tx) => v3522.reviewRevolvingForSeason(tx, worldId, s, new Date(rv.r.getTime() + 1000)));
    }
    const st = (await get(F, '/api/v1/finance/revolving/status')).json() as { saturation: { streak: number; planRequired: boolean; planNote: string } };
    expect(st.saturation).toMatchObject({ streak: 4, planRequired: true });
    expect(st.saturation.planNote).toMatch(/Piano di rientro dovuto/);
    expect((st.saturation as unknown as { planDeadlineAt: string | null }).planDeadlineAt).not.toBeNull(); // 24 h per scegliere (3.5.22.14)
    // dall'innesco nessun nuovo utilizzo (anche con disponibile residuo)
    await payInterest(F); // FIXTURE: interessi pagati, per isolare il blocco del piano
    expect((await withTx(pool, (tx) => v3522.revolvingDrawable(tx, { companyId: F.companyId, use: 'packaging', at: clock.now() }))).toFixed(2)).toBe('0.00');
    expect((await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: F.companyId, use: 'packaging', amountEur: D('100.00'), ref: 'test-draw-f2', at: clock.now() }))).toFixed(2)).toBe('0.00');
    // anteprima: durata fuori intervallo, poi 6 annate alla francese al 6%
    expect(((await get(F, '/api/v1/finance/revolving/plan?annate=3')).json() as { blocks: Array<{ code: string }> }).blocks.map((b) => b.code)).toEqual(['DURATION']);
    const pv = (await get(F, '/api/v1/finance/revolving/plan?annate=6')).json() as { ok: boolean; principalEur: string; rate: number; plan: Array<{ principalEur: string; installmentEur: string }>; durationChoice: string };
    expect(pv).toMatchObject({ ok: true, principalEur: '9000.00', rate: 0.06, durationChoice: 'company_within_window' });
    expect(pv.plan).toHaveLength(6);
    expect(pv.plan.reduce((a, r) => a + Number(r.principalEur), 0)).toBeCloseTo(9000, 2);
    expect(new Set(pv.plan.slice(0, 5).map((r) => r.installmentEur)).size).toBe(1); // rata costante
    now += 2; await goTo(now);
    const exp0 = await acct(F.companyId, '2150') + await acct(F.companyId, '2100'); const cash0 = await acct(F.companyId, '1000');
    // due conversioni simultanee con la stessa chiave: un solo piano
    const k = key();
    const rs = await Promise.all([post(F, '/api/v1/finance/revolving/plan', { annate: 6 }, k), post(F, '/api/v1/finance/revolving/plan', { annate: 6 }, k)]);
    expect(rs.map((x) => x.statusCode).sort()).toEqual([200, 201]);
    expect(err(await post(F, '/api/v1/finance/revolving/plan', { annate: 6 }))!.code).toBe('ALREADY_CONVERTED');
    const loans = await many<{ id: string; principal_eur: string; annate: number; rate: string }>(pool, `SELECT id, principal_eur::text, annate, rate::text FROM fin_loans WHERE company_id = $1 AND product = 'restructuring'`, [F.companyId]);
    expect(loans).toHaveLength(1);
    expect(loans[0]).toMatchObject({ principal_eur: '9000.00', annate: 6 }); expect(Number(loans[0]!.rate)).toBe(0.06);
    expect((await many(pool, 'SELECT 1 FROM fin_loan_installments WHERE loan_id = $1', [loans[0]!.id])).length).toBe(6);
    const rev = await row<{ used: string; due: string }>(`SELECT used_eur::text AS used, interest_due_eur::text AS due FROM fin_revolving WHERE company_id = $1 AND status = 'active'`, [F.companyId]);
    expect(rev.used).toBe('0.00');
    expect(await acct(F.companyId, '2150')).toBeCloseTo(Number(rev.due), 2); // interessi maturati fino alla conversione: restano dovuti sul fido, non nel piano
    // esposizione invariata salvo gli interessi maturati (nessuna liquidità nuova)
    expect(await acct(F.companyId, '2150') + await acct(F.companyId, '2100')).toBeCloseTo(exp0 + Number(rev.due), 2);
    expect(await acct(F.companyId, '2100')).toBeCloseTo(9000, 2);
    expect(await acct(F.companyId, '1000')).toBeCloseTo(cash0, 2);
    // durante il piano: nessun nuovo utilizzo, nessun aumento, stato di ristrutturazione; la revisione non sblocca
    await payInterest(F);
    expect((await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: F.companyId, use: 'packaging', amountEur: D('100.00'), ref: 'test-draw-f3', at: clock.now() }))).toFixed(2)).toBe('0.00');
    expect(err(await post(F, '/api/v1/finance/revolving/grant', { amountEur: '12000.00' }))).toBeDefined();
    const rv = await row<{ r: Date }>(`SELECT review_at AS r FROM fin_revolving WHERE company_id = $1 AND status = 'active'`, [F.companyId]);
    await withTx(pool, (tx) => v3522.reviewRevolvingForSeason(tx, worldId, 6, new Date(rv.r.getTime() + 1000)));
    expect(((await get(F, '/api/v1/finance/revolving/status')).json() as { saturation: { planRequired: boolean; planLoanId: string } }).saturation).toMatchObject({ planRequired: true, planLoanId: loans[0]!.id });
    expect((await withTx(pool, (tx) => v3522.repayFromCollection(tx, { companyId: F.companyId, collectedEur: D('500.00'), ref: 'test-incasso-f', at: clock.now() }))).toFixed(2)).toBe('0.00'); // utilizzato già convertito
    expect(JSON.stringify((await recon(F)).checks.filter((c) => !c.ok))).toBe('[]');
  });
});

describe('Fattibilità delle commesse consortili (3.5.22.13)', () => {
  const spec = (k: string, units: number, deadlineH = 80) => ({ key: k, cultivar: 'Nocellara', league: 1, product: 'OIL' as const, kind: 'pack' as const, formatId: 'PK06', minQ: 80, unitSize: String(PALLET), unitLabel: 'pallet', units, deadlineAt: new Date(clock.now().getTime() + deadlineH * H) });
  it('solo scorte esistenti, libere, compatibili e valide alla scadenza; nessuna sovrastima nella generazione simultanea', async () => {
    // nessuna scorta: le piante e la capacità futura non contano
    const r0 = await v3522.contractFeasibility(pool, worldId, [spec('k0', 1)], clock.now());
    expect(r0.specs[0]).toMatchObject({ feasible: false, availableUnits: 0 });
    expect(r0.generationBlocks.map((b) => b.code)).toEqual(['P0-12', 'P0-09']);
    const l1 = await packagedAtSite(B.companyId, siteB, 600); await packagedAtSite(B.companyId, siteB, 600);
    await packagedAtSite(B.companyId, siteB, 600, new Date(clock.now().getTime() + 10 * H)); // scade prima della consegna: escluso
    // generazione simultanea: la prima commessa da 2 unità consuma le scorte, la seconda non è generabile
    const r1 = await v3522.contractFeasibility(pool, worldId, [spec('a', 2), spec('b', 2), spec('c', 1)], clock.now());
    expect(r1.specs.map((s) => [s.key, s.feasible])).toEqual([['a', true], ['b', false], ['c', false]]);
    expect(r1.specs[0]!.consortiumId).toBe(cons);
    // una commessa già aperta in asta impegna prudenzialmente le stesse scorte
    await withTx(pool, (tx) => v3522.createFixtureContract(tx, { worldId, marker: 'test_fixture', cultivar: 'Nocellara', league: 1, product: 'OIL', kind: 'pack', formatId: 'PK06', unitSize: String(PALLET), unitLabel: 'pallet', minQ: 80, units: 1, vbaseEur: '10000.00', reserveDiscount: 0.02, now: clock.now() }));
    const r2 = await v3522.contractFeasibility(pool, worldId, [spec('a', 2), spec('c', 1)], clock.now());
    expect(r2.openContracts).toBe(1);
    expect(r2.specs.map((s) => [s.key, s.feasible, s.availableUnits])).toEqual([['a', false, 1], ['c', true, 1]]);
    // merce riservata: non disponibile
    await withTx(pool, (tx) => tx.query(`UPDATE inventory_lots SET reserved_quantity = quantity WHERE id = $1`, [l1])); // FIXTURE: riserva di un altro impegno
    const r3 = await v3522.contractFeasibility(pool, worldId, [spec('c', 1)], clock.now());
    expect(r3.specs[0]!.feasible).toBe(false);
    await withTx(pool, (tx) => tx.query(`UPDATE inventory_lots SET reserved_quantity = 0 WHERE id = $1`, [l1]));
    // qualità minima: commessa con requisito superiore alla merce disponibile
    const r4 = await v3522.contractFeasibility(pool, worldId, [{ ...spec('q', 1), minQ: 95 }], clock.now());
    expect(r4.specs[0]!.feasible).toBe(false);
    // sola lettura: nessuna riserva creata
    expect((await many(pool, `SELECT 1 FROM inventory_lots WHERE company_id = $1 AND reserved_quantity > 0`, [B.companyId])).length).toBe(0);
  });
});
