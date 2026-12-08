import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { D, VirtualClock } from '@olive/simulation';
import { FERTILIZER_SKUS, cfoRate, machineTechnicalCost, retrofitQuote } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M09-S02 su PostgreSQL isolato (Balance/Master 3.5.22.11): centro di ricerca costruito con le API ordinarie, ricerca
 * reale, retrofit IN con costo cumulato, manager (assunzione, unicità, preavviso, uscita, costi alla chiusura, CFO, CEO),
 * XP da VA senza duplicazioni, procedura startup, vita finanziabile a ore, fido (concessione, utilizzo per uso ammesso,
 * esclusioni, rientro dagli incassi, prenotazioni protette), cessione di un bene gravato con estinzione contestuale.
 * FIXTURE DI TEST dichiarate: ricavi dell'annata 1 (flussi documentati), prelievi/apporti dei soci, livello IN della
 * ricerca impostato direttamente (10 annate di ricerca reale non simulate qui; la ricerca reale è verificata su AG),
 * un evento d'incasso per il rientro del fido, un lotto acquistato per il costo esterno.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m09s02-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drainOnce = (h: number) => drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m09s02', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });
const drain = async (h: number) => { for (let i = 0; i < 800; i++) { const r = await drainOnce(h); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m92'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown = {}, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const err = (r: { json: () => unknown }) => (r.json() as { error?: { code: string; message: string } }).error;
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const free = async (c: string) => Number((await one<{ f: string }>(pool, `SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [c])).f);
const recon = async (p: P) => (await get(p, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean; detail: string }> };
const fixture = (c: string, id: string, h: number, lines: Array<{ accountCode: string; debit?: string; credit?: string }>) =>
  withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: at(h), description: `FIXTURE DI TEST: ${id}`, lines }));
const withdrawTo = async (c: string, id: string, h: number, leave: number) => { const f = await free(c); if (f - leave > 0) await fixture(c, id, h, [{ accountCode: '3000', debit: (f - leave).toFixed(2) }, { accountCode: '1000', credit: (f - leave).toFixed(2) }]); };

let A: P; let S: P; let B: P; let siteA: string; let machineA: string;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22.11 M09-S02', epochAt: epoch, seed: 'm09s02', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22.11 M09-S02', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('M92 A'); S = await player('M92 S'); B = await player('M92 B');
  await fixture(A.companyId, 'apporto-a', 1, [{ accountCode: '1000', debit: '3000000.00' }, { accountCode: '3000', credit: '3000000.00' }]); // FIXTURE DI TEST: apporto dei soci
  await goTo(2);
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Snapshot corrente (≥ 3.5.22.11)', () => {
  it('il mondo nuovo registra lo snapshot corrente (3.5.22.13, che include le regole 3.5.22.11 e 3.5.22.12)', async () => {
    expect((await one<{ v: string }>(pool, 'SELECT b.version AS v FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.id = $1', [worldId])).v).toBe('3.5.22.13');
  });

  it('startup senza flussi contrattuali: cap 50% del patrimonio prudenziale e richiesta respinta', async () => {
    const q = (await post(B, '/api/v1/finance/loans/preview', { purpose: 'land', requestedEur: '10000.00', durationAnnate: 5, assetPriceEur: '20000.00' }, null));
    expect(q.statusCode).toBe(200);
    const j = q.json() as { startup: boolean; checks: Array<{ key: string; ok: boolean | null; detail: string }> };
    expect(j.startup).toBe(true);
    expect(j.checks.find((c) => c.key === 'cap')!.detail).toMatch(/cap startup/);
    expect(j.checks.find((c) => c.key === 'dscr')!.ok).toBe(false);
  });
});

describe('Centro di ricerca (P0-10) e ricerca reale', () => {
  it('costruzione del livello 1 con le API ordinarie: terreno occupato, nessun SAL, idempotenza e concorrenza', async () => {
    const r = await post(A, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 });
    expect(r.statusCode, JSON.stringify(r.json())).toBe(201); siteA = (r.json() as { siteId: string }).siteId;
    const v = (await get(A, '/api/v1/research')).json() as { centerConstruction: { blocked: boolean; quote: { totalEur: string; capexEur: string; landEur: string; landM2: number; durationH: number; areaM2: number }; sites: Array<{ siteId: string }> } };
    expect(v.centerConstruction.blocked).toBe(false);
    const q = v.centerConstruction.quote;
    expect(q).toMatchObject({ capexEur: '15000.00', areaM2: 25, landM2: 37.5, durationH: 0 });
    expect(Number(q.landEur)).toBeCloseTo(37.5 * reg.param<number>('property.land_eur_m2'), 2);
    const land0 = Number((await one<{ v: string }>(pool, 'SELECT land_eur::text AS v FROM ind_sites WHERE id = $1', [siteA])).v);
    const cash0 = await acct(A.companyId, '1000'); const b0 = await acct(A.companyId, '1520');
    const k = key();
    const rs = await Promise.all([post(A, '/api/v1/research/center/works', { siteId: siteA, expectedTotalEur: q.totalEur }, k), post(A, '/api/v1/research/center/works', { siteId: siteA, expectedTotalEur: q.totalEur }, key())]); // stesso preventivo: il secondo trova il centro già costruito (preventivo cambiato)
    expect(rs.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    expect((await post(A, '/api/v1/research/center/works', { siteId: siteA }, k)).statusCode).toBeLessThan(300); // replay: stesso esito, nessun secondo pagamento
    expect(await acct(A.companyId, '1000')).toBeCloseTo(cash0 - Number(q.totalEur), 2);
    expect(await acct(A.companyId, '1520')).toBeCloseTo(b0 + 15000, 2);
    const c = await one<{ level: number; area_m2: string; land_m2: string; capex_eur: string }>(pool, 'SELECT level, area_m2::text, land_m2::text, capex_eur::text FROM rd_centers WHERE company_id = $1', [A.companyId]);
    expect([c.level, Number(c.area_m2), Number(c.land_m2), Number(c.capex_eur)]).toEqual([1, 25, 37.5, 15000]);
    expect(Number((await one<{ v: string }>(pool, 'SELECT land_eur::text AS v FROM ind_sites WHERE id = $1', [siteA])).v)).toBeCloseTo(land0 + Number(q.landEur), 2);
    expect(await maybeOne(pool, `SELECT 1 FROM cash_reservations WHERE company_id = $1 AND source_type = 'rd_center_work' AND state = 'active'`, [A.companyId])).toBeNull();
    // il centro non sottrae area utile alla produzione
    const lay = (await get(A, `/api/v1/industry/sites/${siteA}/layout`)).json() as Record<string, unknown>;
    expect(JSON.stringify(lay)).not.toMatch(/rd_center/);
  });
  it('ampliamento al livello 2: durata degli uffici, prenotazione integrale fino al completamento (recupero offline)', async () => {
    clock.set(at(3));
    const v = (await get(A, '/api/v1/research')).json() as { centerConstruction: { quote: { totalEur: string; capexEur: string; durationH: number; areaM2: number } } };
    expect(v.centerConstruction.quote).toMatchObject({ capexEur: '60000.00', durationH: 12, areaM2: 60 });
    const f0 = await free(A.companyId); const c0 = await acct(A.companyId, '1000');
    const r = await post(A, '/api/v1/research/center/works', { siteId: siteA, expectedTotalEur: v.centerConstruction.quote.totalEur });
    expect(r.statusCode, JSON.stringify(r.json())).toBe(201);
    expect(await acct(A.companyId, '1000')).toBe(c0); // nessun pagamento all'avvio (no SAL)
    expect(await free(A.companyId)).toBeCloseTo(f0 - Number(v.centerConstruction.quote.totalEur), 2);
    expect(err(await post(A, '/api/v1/research/center/works', { siteId: siteA }))!.code).toBe('ACTION_BLOCKED');
    await goTo(16);
    const c = await one<{ level: number; area_m2: string }>(pool, 'SELECT level, area_m2::text FROM rd_centers WHERE company_id = $1', [A.companyId]);
    expect([c.level, Number(c.area_m2)]).toEqual([2, 60]);
    expect(await acct(A.companyId, '1000')).toBeCloseTo(c0 - Number(v.centerConstruction.quote.totalEur), 2);
  });
  it('ricerca reale AG 1 dall’API ordinaria: rata su 5700, completamento alla fine dell’annata', async () => {
    clock.set(at(17));
    const r = await post(A, '/api/v1/research/projects', { area: 'AG' });
    expect(r.statusCode, JSON.stringify(r.json())).toBe(201);
    await goTo(17 + SEASON + 1);
    expect((await one<{ level: number }>(pool, `SELECT level FROM rd_levels WHERE company_id = $1 AND area = 'AG'`, [A.companyId])).level).toBe(1);
    // ammortamento e gestione del centro alla chiusura, una volta
    const ch = await many<{ season_no: number }>(pool, 'SELECT season_no FROM rd_center_season_charges ch JOIN rd_centers c ON c.id = ch.center_id WHERE c.company_id = $1', [A.companyId]);
    expect(ch.map((x) => x.season_no)).toEqual([1]);
  });
});

describe('Retrofit IN (P0-11 componente IN)', () => {
  it('nessun livello IN: retrofit bloccato con motivo', async () => {
    clock.set(at(SEASON + 20));
    const m = await post(A, `/api/v1/industry/sites/${siteA}/machines`, { family: 'CR', level: 1 });
    expect(m.statusCode, JSON.stringify(m.json())).toBe(201); machineA = (m.json() as { assetId: string }).assetId;
    await goTo(SEASON + 60); // installazione
    const q = (await get(A, `/api/v1/industry/assets/${machineA}/retrofit`)).json() as { ok: boolean; blocks: Array<{ code: string }> };
    expect(q.ok).toBe(false); expect(q.blocks.map((b) => b.code)).toContain('NO_NEW_LEVEL');
  });
  it('costo cumulato: L0→L4 1%, L4→L10 19%, totale 20% del costo tecnico (non 20% per livello); ore e usura invariate', async () => {
    const fx = await one<{ id: string }>(pool, `INSERT INTO rd_projects(world_id, company_id, area, level, cost_eur, duration_annate, step_h, status, started_at, completed_at, idempotency_key)
      VALUES ($1,$2,'IN',4,1,1,1,'completed',$3,$3,'test-fixture:in') RETURNING id`, [worldId, A.companyId, at(SEASON + 60)]); // FIXTURE DI TEST: livello IN completato (10 annate di ricerca non simulate)
    await pool.query(`INSERT INTO rd_levels(company_id, area, level, completed_at, project_id) VALUES ($1,'IN',4,$2,$3)`, [A.companyId, at(SEASON + 60), fx.id]);
    const tech = machineTechnicalCost(reg, 'CR', 1);
    const a0 = await one<{ structural_used_h: string; work_h: string; capex_eur: string; acquired_at: Date }>(pool, 'SELECT structural_used_h::text, work_h::text, capex_eur::text, acquired_at FROM ind_assets WHERE id = $1', [machineA]);
    const q1 = (await get(A, `/api/v1/industry/assets/${machineA}/retrofit`)).json() as { ok: boolean; quote: { costEur: string; fraction: number; durationH: number } };
    expect(q1.ok).toBe(true); expect(q1.quote.fraction).toBeCloseTo(0.01, 10); expect(q1.quote.costEur).toBe(tech.times(0.01).toFixed(2));
    const m1 = await acct(A.companyId, '1530');
    const r1 = await post(A, `/api/v1/industry/assets/${machineA}/retrofit`, { expectedCostEur: q1.quote.costEur });
    expect(r1.statusCode, JSON.stringify(r1.json())).toBe(201);
    await goTo(SEASON + 61);
    await pool.query(`UPDATE rd_levels SET level = 10 WHERE company_id = $1 AND area = 'IN'`, [A.companyId]); // FIXTURE DI TEST
    const q2 = (await get(A, `/api/v1/industry/assets/${machineA}/retrofit`)).json() as { quote: { costEur: string; fraction: number } };
    expect(q2.quote.fraction).toBeCloseTo(0.19, 10);
    expect(await post(A, `/api/v1/industry/assets/${machineA}/retrofit`, { expectedCostEur: q2.quote.costEur }).then((x) => x.statusCode)).toBe(201);
    await goTo(SEASON + 62);
    const total = Number(q1.quote.costEur) + Number(q2.quote.costEur);
    expect(total).toBeCloseTo(tech.times(0.2).toNumber(), 1);
    expect(retrofitQuote(reg, { fromLevel: 0, toLevel: 10, machineTechnicalEur: tech, machineLevel: 1 }).fraction).toBeCloseTo(0.2, 10);
    expect(await acct(A.companyId, '1530')).toBeCloseTo(m1 + total, 2);
    const a1 = await one<{ structural_used_h: string; work_h: string; capex_eur: string; acquired_at: Date; in_level: number; status: string }>(pool, 'SELECT structural_used_h::text, work_h::text, capex_eur::text, acquired_at, in_level, status FROM ind_assets WHERE id = $1', [machineA]);
    expect([a1.structural_used_h, a1.work_h, a1.acquired_at.getTime(), a1.in_level, a1.status]).toEqual([a0.structural_used_h, a0.work_h, a0.acquired_at.getTime(), 10, 'active']);
    expect(Number(a1.capex_eur)).toBeCloseTo(Number(a0.capex_eur) + total, 2);
    // benefici dopo il completamento: capacità della macchina retrofittata
    const lay = (await get(A, `/api/v1/industry/sites/${siteA}/layout`)).json() as { assets?: Array<{ id: string; inLevel?: number; inBenefit?: { capacity: number } }> };
    const flat = JSON.stringify(lay); expect(flat).toContain('"inLevel":10');
    expect((await get(A, `/api/v1/industry/assets/${machineA}/retrofit`)).json()).toMatchObject({ ok: false, blocks: [{ code: 'NO_NEW_LEVEL' }] });
  });
});

describe('Management', () => {
  it('assunzione nella HQ: bonus su 5300, unicità del ruolo anche in concorrenza, livello limitato dall’ufficio', async () => {
    const pv = (await post(A, '/api/v1/management/hire/preview', { role: 'CEO', level: 1 }, null)).json() as { ok: boolean; terms: { hiringBonusEur: string; salaryEur: string } };
    expect(pv.ok, JSON.stringify(pv)).toBe(true);
    const adm0 = await acct(A.companyId, '5300');
    const rs = await Promise.all([post(A, '/api/v1/management/hire', { role: 'CEO', level: 1 }), post(A, '/api/v1/management/hire', { role: 'CEO', level: 1 })]);
    expect(rs.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    expect(await acct(A.companyId, '5300')).toBeCloseTo(adm0 + Number(pv.terms.hiringBonusEur), 2);
    expect(err(await post(A, '/api/v1/management/hire', { role: 'CFO', level: 2 }))!.message).toMatch(/ufficio HQ/i);
    expect((await post(A, '/api/v1/management/hire', { role: 'CFO', level: 1 })).statusCode).toBe(201);
    expect(err(await post(B, '/api/v1/management/hire', { role: 'CEO', level: 1 }))!.message).toMatch(/HQ/);
    expect((await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM mgr_contracts WHERE company_id = $1 AND status = 'active'`, [A.companyId])).n).toBe(2);
  });
  it('CEO: la nuova ricerca dura meno (snapshot all’avvio); CFO: sconto sul tasso dei soli nuovi contratti con pavimento', async () => {
    const pv = (await post(A, '/api/v1/research/projects/preview', { area: 'BI' })).json() as { schedule: { ceoReduction: number; completesAt: string } };
    expect(pv.schedule.ceoReduction).toBe(Math.min(reg.param<number[]>('management.ceo_rd_time')[0]!, reg.param<number>('management.rd_duration_reduction_cap')));
    const lq = (await post(A, '/api/v1/finance/loans/preview', { purpose: 'land', requestedEur: '10000.00', durationAnnate: 5, assetPriceEur: '20000.00' }, null));
    expect(lq.statusCode).toBe(200); {
      const j = lq.json() as { classRate: number | null; rate: number | null; cfoDiscountPp: number };
      expect(j.cfoDiscountPp).toBe(reg.param<number[]>('management.cfo_rate_discount_pp')[0]);
      if (j.classRate !== null) expect(j.rate).toBeCloseTo(Math.max(reg.param<number>('management.cfo_rate_floor'), j.classRate - j.cfoDiscountPp / 100), 6);
    }
    expect(cfoRate(reg, 0.05, 0.75)).toBeCloseTo(0.0425, 10);
    expect(cfoRate(reg, 0.016, 0.75)).toBe(reg.param<number>('management.cfo_rate_floor'));
    expect(cfoRate(reg, 0.01, 0.75)).toBe(0.01);
  });
  it('chiusura: stipendi pro rata, costo amministrativo e diseconomie nette una sola volta; preavviso e uscita anticipata', async () => {
    await goTo(2 * SEASON + 1);
    const ch = await many<{ season_no: number; admin_eur: string; salaries_eur: string }>(pool, 'SELECT season_no, admin_eur::text, salaries_eur::text FROM mgr_season_charges WHERE company_id = $1 ORDER BY season_no', [A.companyId]);
    expect(ch.map((x) => x.season_no)).toEqual([1, 2]);
    expect(Number(ch[1]!.salaries_eur)).toBeGreaterThan(0);
    expect(Number(ch[0]!.admin_eur)).toBeGreaterThanOrEqual(500);
    expect((await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM journal_entries WHERE company_id = $1 AND event_id = $2`, [A.companyId, `mgr-admin:${A.companyId}:2`])).n).toBe(1);
    const cfo = await one<{ id: string }>(pool, `SELECT id FROM mgr_contracts WHERE company_id = $1 AND role = 'CFO' AND status = 'active'`, [A.companyId]);
    const ex = (await post(A, `/api/v1/management/contracts/${cfo.id}/exit`, {}, null)).json() as { ended: boolean; indemnityEur: string };
    expect(ex.ended).toBe(true); expect(Number(ex.indemnityEur)).toBeGreaterThan(0);
    expect(((await post(A, `/api/v1/management/contracts/${cfo.id}/exit`, {}, null)).json() as { ended: boolean }).ended).toBe(false);
    const ceo = await one<{ id: string }>(pool, `SELECT id FROM mgr_contracts WHERE company_id = $1 AND role = 'CEO' AND status = 'active'`, [A.companyId]);
    expect(((await post(A, `/api/v1/management/contracts/${ceo.id}/notice`, {}, null)).json() as { changed: boolean }).changed).toBe(true);
    const m = (await get(A, '/api/v1/management')).json() as { roles: Array<{ role: string; hired: { status: string } | null }>; history: unknown[] };
    expect(m.roles.find((r) => r.role === 'CEO')!.hired!.status).toBe('notice');
    expect(m.roles.find((r) => r.role === 'CFO')!.hired).toBeNull();
    expect(m.history.length).toBe(2);
    expect(JSON.stringify((await recon(A)).checks.filter((c) => !c.ok))).toBe('[]');
  });
});

describe('Progressione (XP da VA realizzato)', () => {
  it('costo esterno per lotto: acquisto al valore, genealogia nella stessa azienda, riduzioni proporzionali', async () => {
    // FIXTURE DI TEST (azienda B, fuori dalla quadratura verificata): lotto acquistato (100 kg a 250 €) e lotto derivato nella stessa azienda per genealogia
    const mk = (q: number, book: number) => withTx(pool, async (tx) => {
      const loc = await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit) VALUES ($1,$2,'container',$3,1000000,'none','kg') RETURNING id`, [worldId, B.companyId, `fixture-ext-${q}`]);
      return one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'TABLE_OLIVES','GR','kg',$4,$5,80,$6,0,$6,'Nocellara',1,'{"fixture":true}') RETURNING id`, [worldId, B.companyId, loc.id, q, book, at(2 * SEASON + 2)]);
    });
    const lot = await mk(100, 250);
    await pool.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,'test-fixture:ext',$3,'purchase',100,250,80,$4)`, [worldId, B.companyId, lot.id, at(2 * SEASON + 2)]);
    const l1 = await one<{ ext_cost_eur: string; ext_unit_eur: string }>(pool, 'SELECT ext_cost_eur::text, ext_unit_eur::text FROM inventory_lots WHERE id = $1', [lot.id]);
    expect([Number(l1.ext_cost_eur), Number(l1.ext_unit_eur)]).toEqual([250, 2.5]);
    await pool.query('UPDATE inventory_lots SET quantity = 40 WHERE id = $1', [lot.id]);
    expect(Number((await one<{ e: string }>(pool, 'SELECT ext_cost_eur::text AS e FROM inventory_lots WHERE id = $1', [lot.id])).e)).toBe(100);
    const child = await mk(30, 0); // derivato: 30 kg prelevati dal lotto acquistato
    await pool.query('INSERT INTO lot_lineage(parent_lot_id, child_lot_id, consumed_quantity, unit) VALUES ($1,$2,30,$3)', [lot.id, child.id, 'kg']);
    expect(Number((await one<{ e: string }>(pool, 'SELECT ext_cost_eur::text AS e FROM inventory_lots WHERE id = $1', [child.id])).e)).toBe(75);
    expect(Number((await v3522.extCostOf(pool, child.id, '10')).toFixed(2))).toBe(25);
  });
  it('XP: VA × coefficiente, idempotente per consegna, livello mai in discesa, premio una sola volta, niente P2P', async () => {
    const r = await withTx(pool, (tx) => v3522.awardXp(tx, { worldId, companyId: S.companyId, eventId: 'test-fixture:delivery-1', source: 'b2b', revenueNetEur: D('1000000'), extCostEur: D('100000'), at: at(2 * SEASON + 2) }));
    expect(r).toMatchObject({ va: '900000.00', level: expect.any(Number) });
    const lv = r!.level;
    expect(lv).toBeGreaterThan(1);
    expect(await withTx(pool, (tx) => v3522.awardXp(tx, { worldId, companyId: S.companyId, eventId: 'test-fixture:delivery-1', source: 'b2b', revenueNetEur: D('1000000'), extCostEur: D('0'), at: at(2 * SEASON + 3) }))).toBeNull();
    await withTx(pool, (tx) => v3522.awardXp(tx, { worldId, companyId: S.companyId, eventId: 'test-fixture:delivery-neg', source: 'retail', revenueNetEur: D('0'), extCostEur: D('500000'), at: at(2 * SEASON + 4) }));
    expect((await one<{ player_level: number }>(pool, 'SELECT player_level FROM companies WHERE id = $1', [S.companyId])).player_level).toBe(lv);
    const rewards = await many<{ level: number }>(pool, 'SELECT level FROM prog_level_rewards WHERE company_id = $1', [S.companyId]);
    const paid = (await many<{ n: number }>(pool, `SELECT count(*)::int AS n FROM journal_entries WHERE company_id = $1 AND event_id LIKE 'prog-reward:%' GROUP BY event_id`, [S.companyId]));
    expect(paid.every((x) => x.n === 1)).toBe(true); expect(paid.length).toBe(rewards.length);
    const v = (await get(S, '/api/v1/progression')).json() as { level: number; p2p: { xp: boolean }; events: unknown[] };
    expect(v.level).toBe(lv); expect(v.p2p.xp).toBe(false); expect(v.events.length).toBe(2);
    expect((await recon(S)).ok).toBe(true);
  });
});

describe('Finanza 3.5.22.11', () => {
  it('vita finanziabile a ore: senza storico vale la durata del prodotto; con storico ⌊ore residue / massimo utilizzo⌋', async () => {
    const w = await v3522.loadWorldV3522(pool, worldId);
    const none = await v3522.machineFinanceableLife(pool, w, B.companyId, 'CR', '0');
    expect(none.annate).toBeNull();
    await pool.query(`INSERT INTO ind_machine_season_hours(company_id, asset_id, family, season_no, work_h_cum) VALUES ($1,$2,'CR',1,0),($1,$2,'CR',2,500)`, [B.companyId, machineA]); // FIXTURE DI TEST
    const life = reg.param<number>('industry.machines.CR.life_work_h');
    const ml = await v3522.machineFinanceableLife(pool, w, B.companyId, 'CR', '1000');
    expect(ml.annate).toBe(Math.floor((life - 1000) / 500));
    await pool.query(`INSERT INTO ind_machine_season_hours(company_id, asset_id, family, season_no, work_h_cum) VALUES ($1,$2,'FR',5,10),($1,$2,'FR',6,10)`, [B.companyId, machineA]); // FIXTURE DI TEST: utilizzo nullo
    expect((await v3522.machineFinanceableLife(pool, w, B.companyId, 'FR', '0')).note).toMatch(/utilizzo storico nullo/);
  });
  it('fido: concessione dopo un’annata documentata, utilizzo per uso ammesso, nessun utilizzo per uso escluso, rientro dagli incassi senza toccare le prenotazioni', async () => {
    // A ha chiuso due annate; FIXTURE DI TEST: ricavi documentati dell'annata 3 e chiusura
    await fixture(A.companyId, 'ricavi-3', 2 * SEASON + 5, [{ accountCode: '1000', debit: '400000.00' }, { accountCode: '4200', credit: '400000.00' }]);
    await goTo(3 * SEASON + 1);
    const st = (await get(A, '/api/v1/finance/revolving/status')).json() as { terms: { upperBoundEur: string; blocks: Array<{ code: string }> } };
    expect(st.terms.blocks, JSON.stringify(st.terms)).toEqual([]);
    const amt = Math.min(20000, Math.floor(Number(st.terms.upperBoundEur)));
    expect(amt).toBeGreaterThan(0);
    const g = await post(A, '/api/v1/finance/revolving/grant', { amountEur: `${amt}.00` });
    expect(g.statusCode, JSON.stringify(g.json())).toBe(201);
    // liquidità libera a 100 €: ordine di fitofarmaci (uso ammesso) coperto dal fido
    await withdrawTo(A.companyId, 'prelievo-fido', 3 * SEASON + 1, 100);
    const qm = (await post(A, '/api/v1/agronomy/materials/quote', { districtId: 'IT-NOCELLARA-01', sku: FERTILIZER_SKUS[0], qtyKg: 1000, supplierTier: 'regionale', useSupplierCredit: false }, null)).json() as { quote: { totalEur: string } };
    const o = await post(A, '/api/v1/agronomy/materials/orders', { districtId: 'IT-NOCELLARA-01', sku: FERTILIZER_SKUS[0], qtyKg: 1000, supplierTier: 'regionale', useSupplierCredit: false });
    expect(o.statusCode, JSON.stringify(o.json())).toBe(201);
    const used = await acct(A.companyId, '2150');
    expect(Number((await one<{ u: string }>(pool, `SELECT used_eur::text AS u FROM fin_revolving WHERE company_id = $1`, [A.companyId])).u)).toBeCloseTo(Number(qm.quote.totalEur) - 100, 1);
    // uso escluso (ricerca): nessun utilizzo del fido
    expect(err(await post(A, '/api/v1/research/projects', { area: 'BI' }))!.code).toBe('INSUFFICIENT_FUNDS');
    expect(await acct(A.companyId, '2150')).toBe(used);
    // incasso: rientro automatico min(utilizzato, incasso, liquidità libera), prenotazioni intatte
    const reserved0 = Number((await one<{ r: string }>(pool, `SELECT coalesce(sum(amount),0)::text AS r FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [A.companyId])).r);
    await withTx(pool, async (tx) => {
      await postEntry(tx, { companyId: A.companyId, eventId: 'test-fixture:incasso-1', postingKey: 'fixture', effectiveAt: at(3 * SEASON + 2), description: 'FIXTURE DI TEST: incasso', lines: [{ accountCode: '1000', debit: '1000.00' }, { accountCode: '4200', credit: '1000.00' }] });
      await v3522.repayFromCollection(tx, { companyId: A.companyId, collectedEur: D('1000'), ref: 'test-incasso-1', at: at(3 * SEASON + 2) });
    });
    const rv = await one<{ used: string; due: string }>(pool, `SELECT used_eur::text AS used, interest_due_eur::text AS due FROM fin_revolving WHERE company_id = $1 AND status = 'active'`, [A.companyId]);
    expect(Number(rv.used)).toBeCloseTo(Math.max(0, Number((used - Number(rv.due)).toFixed(2)) - 1000), 2); // rientro del solo utilizzato
    expect(await acct(A.companyId, '2150')).toBeCloseTo(Number(rv.used) + Number(rv.due), 2); // 2150 = utilizzato + interessi dovuti (pagati alla chiusura)
    expect(Number((await one<{ r: string }>(pool, `SELECT coalesce(sum(amount),0)::text AS r FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [A.companyId])).r)).toBe(reserved0);
    expect(await free(A.companyId)).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify((await recon(A)).checks.filter((c) => !c.ok))).toBe('[]');
  });
});

describe('Cessione di un bene gravato con estinzione contestuale (MIG-DISC-36)', () => {
  it('asta del terreno finanziato: integrazione prenotata, estinzione, liberazione e trasferimento nella stessa operazione', async () => {
    const S1 = await player('M92 Seller');
    await fixture(S1.companyId, 'ricavi-s1', 3 * SEASON + 3, [{ accountCode: '1000', debit: '150000.00' }, { accountCode: '4200', credit: '150000.00' }]);
    await goTo(4 * SEASON + 1);
    await fixture(S1.companyId, 'apporto-s1', 4 * SEASON + 1, [{ accountCode: '1000', debit: '300000.00' }, { accountCode: '3000', credit: '300000.00' }]);
    const land = await post(S1, '/api/v1/land/purchases', { districtId: 'IT-CORATINA-01', sku: 'CORATINA-I-3-10', financing: { principalEur: '100000.00', annate: 10 } });
    expect(land.statusCode, land.body).toBe(201);
    const site = (land.json() as { plotId: string }).plotId;
    const loan = await maybeOne<{ id: string }>(pool, `SELECT l.id FROM fin_loans l JOIN fin_collateral c ON c.loan_id = l.id WHERE c.asset_ref = $1 AND l.status = 'active'`, [site]);
    expect(loan).not.toBeNull(); if (!loan) return;
    const pub = await post(S1, '/api/v1/market/auctions', { assetType: 'agri_plot', assetId: site, startPriceEur: '50000.00' });
    expect(pub.statusCode, JSON.stringify(pub.json())).toBe(201);
    const aid = (pub.json() as { auctionId: string }).auctionId;
    expect(await maybeOne(pool, `SELECT 1 FROM cash_reservations WHERE company_id = $1 AND source_type = 'auction_payoff' AND source_id = $2 AND state = 'active'`, [S1.companyId, aid])).not.toBeNull();
    const bid = await post(B, `/api/v1/market/auctions/${aid}/bid`, { amountEur: '60000.00' });
    expect(bid.statusCode).toBeLessThan(300);
    const ends = (await one<{ e: Date }>(pool, 'SELECT ends_at AS e FROM mkt_auctions WHERE id = $1', [aid])).e;
    await goTo((ends.getTime() - epoch.getTime()) / H + 1);
    const a = await one<{ status: string; result: Record<string, unknown> }>(pool, 'SELECT status, result FROM mkt_auctions WHERE id = $1', [aid]);
    expect(a.status).toBe('sold');
    expect((await one<{ status: string }>(pool, 'SELECT status FROM fin_loans WHERE id = $1', [loan.id])).status).toBe('early_repaid');
    expect(await maybeOne(pool, `SELECT 1 FROM fin_collateral WHERE asset_ref = $1 AND status <> 'released'`, [site])).toBeNull();
    expect((await one<{ c: string }>(pool, 'SELECT company_id AS c FROM agri_plots WHERE id = $1', [site])).c).toBe(B.companyId);
    expect(await maybeOne(pool, `SELECT 1 FROM cash_reservations WHERE source_type = 'auction_payoff' AND source_id = $1 AND state = 'active'`, [aid])).toBeNull();
    expect((await recon(S1)).checks.filter((c) => !c.ok)).toEqual([]);
  });
});
