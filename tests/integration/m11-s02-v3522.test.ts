import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { cultivarOperationWindows } from '@olive/simulation/v3522';
import { D, VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M11-S02 su PostgreSQL isolato (Balance 3.5.22.14): vacanza reale (attivazione, sospensione degli eventi interni,
 * obblighi e incassi verso terzi alle scadenze originali, chiusura d'annata durante la vacanza, decadenza del consigliere,
 * rientro anticipato e automatico offline, passaggi slittati o falliti fuori finestra, perdita alimentare al costo
 * storico), budget in ore reali, comandi bloccati, avvisi d'inattività idempotenti, Premium amministrativo per test e
 * programmazione dell'annata successiva, conversione automatica del fido dopo 24 ore con rimborsi e concorrenza.
 * FIXTURE DI TEST dichiarate: apporti di capitale, ricavi documentati, lotti confezionati, cliente e crediti verso
 * clienti, prenotazioni di liquidità, revisioni del fido invocate all'istante corrente, ultimo accesso retrodatato.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m11s02-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const hOf = (d: Date) => (d.getTime() - epoch.getTime()) / H;
const drain = async (h: number) => { for (let i = 0; i < 2000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m11s02', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
let now = 2;
interface P { token: string; companyId: string; userId: string; email: string; plotId: string }
const PASS = 'password-sicura-123';
async function player(name: string): Promise<P> {
  const email = uniqueEmail('m11b');
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: PASS, displayName: `Giocatore ${name}`, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  const st = await app.inject({ method: "POST", url: "/api/v1/onboarding/starter", headers: auth(b.token), payload: { districtId: "IT-NOCELLARA-01", cultivar: "Nocellara", tech: "T" } }); expect(st.statusCode, r.body + st.body).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id;
  return { token: b.token, userId: b.user.id, email, companyId, plotId: (await one<{ id: string }>(pool, 'SELECT id FROM agri_plots WHERE company_id = $1 ORDER BY acquired_at LIMIT 1', [companyId])).id };
}
const post = (p: P, url: string, payload: unknown = {}, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const err = (r: { json: () => unknown }) => { const e = (r.json() as { error?: { code: string; message: string; details?: { reason?: string } } }).error; return e ? { code: e.details?.reason ?? e.code, message: e.message } : undefined; };
const row = <T>(sql: string, p: unknown[]) => one<T>(pool, sql, p);
const acct = async (c: string, a: string) => Number((await row<{ b: string }>('SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const free = async (c: string) => Number((await row<{ f: string }>(`SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [c])).f);
const recon = async (p: P) => ((await get(p, '/api/v1/finance/reconciliation')).json() as { checks: Array<{ key: string; ok: boolean }> }).checks.filter((c) => !c.ok);
const capitalIn = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:cap:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const revenueFixture = (c: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:ricavi:${c}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: ricavi documentati', lines: [{ accountCode: '1000', debit: '400000.00' }, { accountCode: '4200', credit: '400000.00' }] }));
const reserveAll = async (p: P) => { const f = await free(p.companyId); if (f > 0) await withTx(pool, (tx) => tx.query(`INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'test_fixture',$3,$4)`, [worldId, p.companyId, `blocco-${++seq}`, f.toFixed(2)])); };
let customer: string;
/** FIXTURE DI TEST: credito verso cliente già fatturato (1100/4200), incasso alla scadenza originale con l'evento ordinario. */
async function receivable(c: string, eur: string, dueH: number) {
  return withTx(pool, async (tx) => {
    const o = (await one<{ id: string }>(tx, `INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, offered_at, due_at, origin)
      VALUES ($1,$2,$3,'GDO','Nocellara|IM|olio GDO|IM|PK06',1,$4,$5,$6,'test_fixture') RETURNING id`, [worldId, c, customer, eur, clock.now(), at(dueH)])).id;
    const id = (await one<{ id: string }>(tx, `INSERT INTO com_receivables(world_id, company_id, order_id, customer_id, channel, amount_eur, issued_at, due_at, commission_rate, commission_eur, commission_accrued_at)
      VALUES ($1,$2,$3,$4,'GDO',$5,$6,$7,0,0,$6) RETURNING id`, [worldId, c, o, customer, eur, clock.now(), at(dueH)])).id;
    await postEntry(tx, { companyId: c, eventId: `test-fixture:rec:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: credito verso cliente', lines: [{ accountCode: '1100', debit: eur }, { accountCode: '4200', credit: eur }] });
    await tx.query(`INSERT INTO scheduled_events(world_id, type, execute_at, priority, payload, idempotency_key) VALUES ($1,'RECEIVABLE_DUE',$2,151,$3,$4)`, [worldId, at(dueH), JSON.stringify({ receivableId: id }), `receivable:${id}`]);
    return id;
  });
}
async function packagedAtSite(c: string, siteId: string, bottles: number) {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, siteId);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,88,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [worldId, c, loc, bottles, bottles * 4, clock.now(), JSON.stringify({ reference: 'Nocellara|IM|olio GDO|IM|PK06', formatId: 'PK06', netPerUnit: 1, units: bottles, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,88,$7)`, [worldId, c, `test-fixture:lot:${id}`, id, bottles, bottles * 4, clock.now()]);
    await postEntry(tx, { companyId: c, eventId: `test-fixture:lot-value:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto in natura', lines: [{ accountCode: '1200', debit: (bottles * 4).toFixed(2) }, { accountCode: '3000', credit: (bottles * 4).toFixed(2) }] });
    return id;
  });
}
const site = async (p: P) => { const r = await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 }); expect(r.statusCode, JSON.stringify(r.json())).toBe(201); return (r.json() as { siteId: string }).siteId; };
const order = async (p: P, sku: string, kg: number) => { const r = await post(p, '/api/v1/agronomy/materials/orders', { districtId: 'IT-NOCELLARA-01', sku, qtyKg: kg, supplierTier: 'locale' }); expect(r.statusCode, JSON.stringify(r.json())).toBe(201); };
const memberId = async (c: string) => (await row<{ id: string }>(`SELECT id FROM cons_members WHERE company_id = $1 AND status IN ('pending','active')`, [c])).id;
const vac = (p: P, hours: number, k: string | null = key()) => post(p, '/api/v1/account/vacation', { hours }, k);

let V1: P; let V2: P; let O: P; let F: P; let F2: P; let PR: P; let G: P;
let cons: string; let siteV2: string; let siteO: string;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo M11-S02', epochAt: epoch, seed: 'm11s02', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo M11-S02', sessionTtlHours: 24 * 400 }, disableOutboxPolling: true }));
  V1 = await player('V1'); V2 = await player('V2'); O = await player('O'); F = await player('F'); F2 = await player('F2'); PR = await player('PR'); G = await player('G');
  for (const p of [V1, V2, O, F, F2, PR, G]) await capitalIn(p.companyId, '300000.00');
  for (const p of [F, F2]) await revenueFixture(p.companyId);
  customer = (await one<{ id: string }>(pool, `INSERT INTO com_customers(world_id, district_id, customer_type, size_class, oil_l_annata, origin) VALUES ($1,'IT-NOCELLARA-01','GDO','medium',100000,'test_fixture') RETURNING id`, [worldId])).id;
  await goTo(now);
  const r = await post(V2, '/api/v1/consortium', { name: 'Consorzio M11-S02', districtId: 'IT-NOCELLARA-01', entryFeeEur: '1000.00', annualFeeEur: '500.00' });
  expect(r.statusCode, JSON.stringify(r.json())).toBe(201); cons = (r.json() as { consortiumId: string }).consortiumId;
  now += 0.01; await goTo(now);
  expect((await post(O, `/api/v1/consortium/${cons}/join`)).statusCode).toBe(201);
  expect((await post(V2, `/api/v1/consortium/requests/${await memberId(O.companyId)}/decision`, { accept: true }, null)).statusCode).toBe(200);
  siteV2 = await site(V2); siteO = await site(O);
  for (const sku of ['CO02', 'CO04']) await order(V1, sku, 3000);
  now += 1; await goTo(now); // consegne elaborate
}, 600_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Piano da saturazione: 24 ore per scegliere, poi conversione automatica in 12 annate', () => {
  /** FIXTURE DI TEST: quattro revisioni sature invocate all'istante corrente (review_at portato a ora). */
  const saturate = async (p: P, draw: string) => {
    const g = await post(p, '/api/v1/finance/revolving/grant', { amountEur: '10000.00' }); expect(g.statusCode, g.body).toBe(201);
    await reserveAll(p);
    expect((await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: p.companyId, use: 'packaging', amountEur: D(draw), ref: `draw-${p.companyId}`, at: clock.now() }))).toFixed(2)).toBe(draw);
    await reserveAll(p);
    for (const s of [2, 3, 4, 5]) {
      await pool.query(`UPDATE fin_revolving SET review_at = $2 WHERE company_id = $1 AND status = 'active'`, [p.companyId, clock.now()]);
      await withTx(pool, (tx) => v3522.reviewRevolvingForSeason(tx, worldId, s + 100, clock.now()));
    }
    return row<{ id: string; deadline: Date; req: boolean }>(`SELECT id, saturation_plan_deadline_at AS deadline, saturation_plan_required AS req FROM fin_revolving WHERE company_id = $1 AND status = 'active'`, [p.companyId]);
  };
  it('rimborso durante la finestra riduce il capitale; conversione automatica alla scadenza, offline e idempotente', async () => {
    // prima annata chiusa con ricavi documentati (FIXTURE); consiglieri attivi nel frattempo
    now = 100; await goTo(now); for (const p of [V2, O]) expect((await post(p, '/api/v1/presence', {}, null)).statusCode).toBe(200);
    now = SEASON + 2; await goTo(now);
    const r = await saturate(F, '9000.00');
    expect(r.req).toBe(true);
    expect((r.deadline.getTime() - clock.now().getTime()) / H).toBeCloseTo(24, 6);
    const pv = (await get(F, '/api/v1/finance/revolving/plan?annate=6')).json() as { deadlineAt: string; defaultAnnate: number };
    expect(pv).toMatchObject({ defaultAnnate: 12 });
    // incasso entro le 24 h: rimborso automatico del fido (liquidità del credito)
    await withTx(pool, (tx) => tx.query(`UPDATE cash_reservations SET state = 'released' WHERE company_id = $1 AND source_type = 'test_fixture'`, [F.companyId]));
    await receivable(F.companyId, '1500.00', now + 2);
    now += 3; await goTo(now);
    const used = Number((await row<{ u: string }>(`SELECT used_eur::text AS u FROM fin_revolving WHERE id = $1`, [r.id])).u);
    expect(used).toBeCloseTo(7500, 2);
    // dopo la scadenza la scelta non è più ammessa
    now = hOf(r.deadline) + 0.1; await goTo(now);
    const loan = await row<{ principal_eur: string; annate: number; purpose: string }>(`SELECT principal_eur::text, annate, purpose FROM fin_loans WHERE company_id = $1 AND product = 'restructuring'`, [F.companyId]);
    expect(loan).toMatchObject({ principal_eur: '7500.00', annate: 12 });
    expect(loan.purpose).toMatch(/revolving-plan:auto:/);
    expect(err(await post(F, '/api/v1/finance/revolving/plan', { annate: 6 }))!.code).toBe('ALREADY_CONVERTED');
    expect(await withTx(pool, (tx) => v3522.saturationPlanDeadline(tx, r.id, clock.now()))).toBeNull(); // idempotente
    expect((await many(pool, `SELECT 1 FROM fin_loan_installments i JOIN fin_loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND l.product = 'restructuring'`, [F.companyId])).length).toBe(12);
    expect(await recon(F)).toEqual([]);
  });
  it('scelta del giocatore entro la scadenza in concorrenza con un rimborso: un solo piano, nessuna duplicazione; la scadenza poi non converte di nuovo', async () => {
    const r = await saturate(F2, '9000.00');
    await withTx(pool, (tx) => tx.query(`UPDATE cash_reservations SET state = 'released' WHERE company_id = $1 AND source_type = 'test_fixture'`, [F2.companyId]));
    const recId = await receivable(F2.companyId, '1000.00', now + 1);
    const exp0 = await acct(F2.companyId, '2150') + await acct(F2.companyId, '2100');
    const [c] = await Promise.all([post(F2, '/api/v1/finance/revolving/plan', { annate: 6 }), withTx(pool, (tx) => v3522.collectReceivable(tx, recId, clock.now()))]);
    expect(c.statusCode, c.body).toBe(201);
    const loan = await row<{ principal_eur: string; annate: number }>(`SELECT principal_eur::text, annate FROM fin_loans WHERE company_id = $1 AND product = 'restructuring'`, [F2.companyId]);
    const rev = await row<{ used: string; due: string }>(`SELECT used_eur::text AS used, interest_due_eur::text AS due FROM fin_revolving WHERE id = $1`, [r.id]);
    expect(loan.annate).toBe(6);
    expect(Number(rev.used)).toBe(0);
    expect(Number(loan.principal_eur)).toBeGreaterThanOrEqual(8000); // 9000 meno l'eventuale rimborso già applicato
    // nessuna duplicazione: capitale del piano + rimborsi = utilizzato iniziale
    const repaid = Number((await row<{ r: string }>(`SELECT coalesce(sum(amount_eur),0)::text AS r FROM fin_revolving_moves WHERE revolving_id = $1 AND kind = 'repay'`, [r.id])).r);
    expect(Number(loan.principal_eur) + repaid).toBeCloseTo(9000, 2);
    expect(await acct(F2.companyId, '2150') + await acct(F2.companyId, '2100')).toBeCloseTo(exp0 - repaid + Number(rev.due) - (exp0 - 9000 - Number((await row<{ d: string }>(`SELECT interest_due_eur::text AS d FROM fin_revolving WHERE id = $1`, [r.id])).d)) + (exp0 - 9000) - (exp0 - 9000), 0);
    now = hOf(r.deadline) + 0.1; await goTo(now);
    expect((await many(pool, `SELECT 1 FROM fin_loans WHERE company_id = $1 AND product = 'restructuring'`, [F2.companyId])).length).toBe(1);
    expect(await recon(F2)).toEqual([]);
    expect(await maybeOne(pool, `SELECT 1 FROM fin_revolving WHERE id = $1 AND saturation_plan_required`, [r.id])).not.toBeNull();
  });
});

describe('Vacanza attraverso la chiusura d’annata: obblighi verso terzi, quote, incassi, decadenza, perdita alimentare', () => {
  it('sospende solo le attività interne; continuano incassi, quote consortili e decadenza del consigliere; rientro automatico con perdita al costo storico', async () => {
    const b = Math.ceil(now) + 1; now = b; await goTo(now);
    for (const p of [V2, O]) expect((await post(p, '/api/v1/presence', {}, null)).statusCode).toBe(200);
    const food = await packagedAtSite(V2.companyId, siteV2, 120);
    const recId = await receivable(V2.companyId, '2000.00', b + 50);
    const plotSeason0 = (await row<{ a: number }>('SELECT acquired_season_no AS a FROM agri_plots WHERE id = $1', [V2.plotId])).a;
    const elections0 = (await many(pool, `SELECT 1 FROM cons_elections WHERE consortium_id = $1`, [cons])).length;
    const r = await vac(V2, 200);
    expect(r.statusCode, JSON.stringify(r.json())).toBe(201);
    const start = now;
    // incasso alla scadenza originale durante la vacanza
    const t1 = b + 51; now = t1; await goTo(now);
    expect((await row<{ s: string }>('SELECT status AS s FROM com_receivables WHERE id = $1', [recId]))).toMatchObject({ s: 'collected' });
    expect(hOf((await row<{ c: Date }>('SELECT collected_at AS c FROM com_receivables WHERE id = $1', [recId])).c)).toBeCloseTo(b + 50, 6);
    // chiusura d'annata durante la vacanza: quote consortili dovute e pagate; nessun ammortamento né manutenzione; età congelata
    const closing = Math.floor(b / SEASON) + 1; const C = closing * SEASON;
    expect(C + 2).toBeLessThan(start + 199);
    now = Math.max(t1, C + 2); await goTo(now);
    expect((await many(pool, `SELECT 1 FROM cons_dues WHERE company_id = $1 AND season_no = $2`, [V2.companyId, closing])).length).toBe(1);
    expect((await many(pool, `SELECT 1 FROM ind_season_charges WHERE company_id = $1 AND season_no = $2`, [V2.companyId, closing])).length).toBe(0);
    expect((await many(pool, `SELECT 1 FROM ind_season_charges WHERE company_id = $1 AND season_no = $2`, [O.companyId, closing])).length).toBeGreaterThan(0);
    expect((await row<{ a: number }>('SELECT acquired_season_no AS a FROM agri_plots WHERE id = $1', [V2.plotId])).a).toBe(plotSeason0); // identità immutabile
    expect((await row<{ n: number }>('SELECT paused_annate AS n FROM agri_plot_state WHERE plot_id = $1', [V2.plotId])).n).toBe(1); // età congelata
    expect((await row<{ n: number }>('SELECT paused_annate AS n FROM agri_plot_state WHERE plot_id = $1', [O.plotId])).n).toBe(0);
    // il consigliere in vacanza decade dopo 168 h senza accesso effettivo; obblighi consortili intatti
    expect((await post(O, '/api/v1/presence', {}, null)).statusCode).toBe(200);
    now = Math.max(now, start + 169); await goTo(now);
    expect((await row<{ s: boolean; st: string }>(`SELECT board_seat AS s, status AS st FROM cons_members WHERE company_id = $1 AND status = 'active'`, [V2.companyId]))).toEqual({ s: false, st: 'active' });
    expect((await many(pool, `SELECT 1 FROM cons_vacancies WHERE consortium_id = $1 AND reason = 'inactivity' AND vacated_company_id = $2 AND at > $3`, [cons, V2.companyId, at(start)])).length).toBe(1);
    expect((await many(pool, `SELECT 1 FROM cons_vacancies WHERE consortium_id = $1 AND vacated_company_id = $2 AND at <= $3`, [cons, V2.companyId, at(start)])).length).toBe(0);
    expect((await many(pool, `SELECT 1 FROM cons_elections WHERE consortium_id = $1`, [cons])).length).toBe(elections0 + 1);
    // nessun beneficio: nessuna crescita sull'annata in corso, lotto alimentare ancora presente fino al rientro
    expect((await row<{ s: string }>('SELECT status::text AS s FROM inventory_lots WHERE id = $1', [food])).s).toBe('available');
    const loss0 = await acct(V2.companyId, '5800');
    now = start + 200 + 1; await goTo(now); // rientro automatico offline
    const v = await row<{ status: string; end_kind: string; outcome: { foodWriteOffEur: string; foodLots: number } }>(`SELECT status, end_kind, outcome FROM acct_vacations WHERE company_id = $1`, [V2.companyId]);
    expect(v).toMatchObject({ status: 'ended', end_kind: 'auto', outcome: { foodWriteOffEur: '480.00', foodLots: 1 } });
    expect((await row<{ s: string; q: string }>('SELECT status::text AS s, quantity::text AS q FROM inventory_lots WHERE id = $1', [food]))).toEqual({ s: 'scrapped', q: '0.000000' });
    expect(await acct(V2.companyId, '5800') - loss0).toBeCloseTo(480, 2);
    expect((await many(pool, `SELECT 1 FROM notifications WHERE company_id = $1 AND type = 'VACATION_ENDED'`, [V2.companyId])).length).toBe(1);
    // budget: 200 h usate, una nuova vacanza da 500 h supera le 672 h della finestra mobile
    const bu = (await get(V2, '/api/v1/account/vacation/budget?hours=500')).json() as { usedH: number; maxNowH: number; blocks: Array<{ code: string }> };
    expect(bu.usedH).toBeCloseTo(200, 6);
    expect(bu.maxNowH).toBeCloseTo(336, 6);
    expect(bu.blocks.map((b) => b.code)).toEqual(expect.arrayContaining(['MAX_CONSECUTIVE', 'BUDGET']));
    expect((await post(V2, '/api/v1/account/vacation/ack', {}, null)).json()).toEqual({ acknowledged: true });
    expect(await recon(V2)).toEqual([]);
    expect(await recon(O)).toEqual([]);
  });
});

describe('Budget e attivazione', () => {
  it('ore reali senza arrotondamento, massimo 336 h, idempotenza, concorrenza, comandi bloccati in vacanza', async () => {
    const b = (await get(V1, '/api/v1/account/vacation/budget?hours=337')).json() as { maxConsecutiveH: number; budgetH: number; maxNowH: number; usedH: number; blocks: Array<{ code: string }> };
    expect(b).toMatchObject({ maxConsecutiveH: 336, budgetH: 672, maxNowH: 336, usedH: 0 });
    expect(b.blocks.map((x) => x.code)).toEqual(['MAX_CONSECUTIVE']);
    // passaggi CT autorizzati nell'annata corrente prima della vacanza
    const request = { districtId: 'IT-NOCELLARA-01', plotIds: [V1.plotId], mode: 'ct', ctTier: 'M', passes: [{ passId: 'CO02_B' }, { passId: 'CO04_B' }] };
    const qr = (await post(V1, '/api/v1/agronomy/operations/quote', { kind: 'treatment', request }, null)).json() as { quote: { quoteToken: string; blocked: unknown; passes: Array<{ status: string }> } };
    expect(qr.quote.blocked).toBeNull();
    expect((await post(V1, '/api/v1/agronomy/operations', { kind: 'treatment', request, quoteToken: qr.quote.quoteToken, acceptPartial: true })).statusCode).toBe(201);
    const segs0 = new Map((await many<{ id: string; segments: Array<{ from: string; to: string }> }>(pool, `SELECT id, segments FROM agri_passes WHERE company_id = $1 AND status = 'authorized'`, [V1.companyId])).map((p) => [p.id, p.segments]));
    const n = segs0.size; expect(n).toBeGreaterThanOrEqual(1);
    // due attivazioni concorrenti con chiavi diverse: una sola vacanza
    const rs = await Promise.all([vac(V1, 2.5), vac(V1, 2.5)]);
    expect(rs.map((x) => (x.statusCode === 201 ? 'ok' : err(x)!.code)).sort()).toEqual(['VACATION_ACTIVE', 'ok']);
    const k = key(); expect((await vac(V1, 99, k)).statusCode).toBe(409); // già attiva
    const v = await row<{ id: string; requested_h: string; planned_end_at: Date }>(`SELECT id, requested_h::text, planned_end_at FROM acct_vacations WHERE company_id = $1 AND status = 'active'`, [V1.companyId]);
    expect(Number(v.requested_h)).toBe(2.5);
    expect(hOf(v.planned_end_at) - now).toBeCloseTo(2.5, 6);
    // eventi interni sospesi; comandi rifiutati, letture e rientro ammessi
    expect((await many(pool, `SELECT 1 FROM scheduled_events WHERE company_id = $1 AND type = 'AGRI_PASS_START' AND held_by = $2`, [V1.companyId, v.id])).length).toBe(n);
    expect(err(await post(V1, '/api/v1/agronomy/materials/orders', { districtId: 'IT-NOCELLARA-01', sku: 'CO01', qtyKg: 10, supplierTier: 'locale' }))!.code).toBe('VACATION_ACTIVE');
    expect((await get(V1, '/api/v1/land/plots')).statusCode).toBe(200);
    // rientro anticipato dopo 1,25 h: lavori slittati della durata effettiva, nessuno fuori finestra
    now += 1.25; await goTo(now);
    const r = (await post(V1, '/api/v1/account/vacation/return', {}, null)).json() as { returned: boolean; outcome: { usedH: number; shiftedPasses: number; failedPasses: number; endKind: string } };
    expect(r).toMatchObject({ returned: true, outcome: { usedH: 1.25, shiftedPasses: n, failedPasses: 0, endKind: 'early' } });
    expect(((await post(V1, '/api/v1/account/vacation/return', {}, null)).json() as { returned: boolean }).returned).toBe(false); // idempotente
    for (const p of await many<{ id: string; segments: Array<{ from: string }> }>(pool, `SELECT id, segments FROM agri_passes WHERE company_id = $1 AND status = 'authorized'`, [V1.companyId]))
      expect(Date.parse(p.segments[0]!.from) - Date.parse(segs0.get(p.id)![0]!.from)).toBe(1.25 * H);
    expect((await many(pool, `SELECT 1 FROM scheduled_events WHERE held_by IS NOT NULL`)).length).toBe(0);
    const bu = (await get(V1, '/api/v1/account/vacation/budget')).json() as { usedH: number; remainingH: number };
    expect(bu).toMatchObject({ usedH: 1.25, remainingH: 670.75 }); // frazioni non arrotondate
  });

  it('vacanza lunga: i passaggi che uscirebbero dalla finestra biologica non si eseguono; risorse e materiali rilasciati; rientro automatico offline', async () => {
    const passes = await many<{ id: string; window_end: Date; segments: Array<{ to: string }> }>(pool, `SELECT id, window_end, segments FROM agri_passes WHERE company_id = $1 AND status = 'authorized'`, [V1.companyId]);
    const lastEnd = Math.max(...passes.map((p) => Date.parse(p.segments[p.segments.length - 1]!.to)));
    const slack = Math.max(...passes.map((p) => p.window_end.getTime())) - lastEnd;
    const hours = Math.min(336, Math.ceil(slack / H) + 30);
    const start = now;
    expect((await vac(V1, hours)).statusCode).toBe(201);
    const reservedBefore = Number((await row<{ r: string }>(`SELECT coalesce(sum(amount),0)::text AS r FROM cash_reservations WHERE company_id = $1 AND state = 'active'`, [V1.companyId])).r);
    expect(reservedBefore).toBeGreaterThan(0);
    // nessun avvio durante la vacanza anche se l'orario originale è passato
    now = start + hours - 0.5; await goTo(now);
    expect((await many(pool, `SELECT 1 FROM agri_passes WHERE company_id = $1 AND status IN ('running','completed')`, [V1.companyId])).length).toBe(0);
    now = start + hours + 0.5; await goTo(now); // rientro automatico all'istante previsto, elaborato offline
    const v = await row<{ status: string; end_kind: string; used_h: string; outcome: { failedPasses: number } }>(`SELECT status, end_kind, used_h::text, outcome FROM acct_vacations WHERE company_id = $1 ORDER BY started_at DESC LIMIT 1`, [V1.companyId]);
    expect(v).toMatchObject({ status: 'ended', end_kind: 'auto' });
    expect(Number(v.used_h)).toBeCloseTo(hours, 6);
    expect(v.outcome.failedPasses).toBe(passes.length);
    expect((await many<{ s: string; r: string }>(pool, `SELECT status AS s, block_reason AS r FROM agri_passes WHERE company_id = $1 AND id = ANY($2::uuid[])`, [V1.companyId, passes.map((p) => p.id)])).every((p) => p.s === 'failed' && /Finestra biologica/.test(p.r))).toBe(true);
    expect((await many(pool, `SELECT 1 FROM resource_bookings WHERE company_id = $1 AND state = 'active'`, [V1.companyId])).length).toBe(0);
    expect((await many(pool, `SELECT 1 FROM inventory_reservations WHERE company_id = $1 AND state = 'active'`, [V1.companyId])).length).toBe(0);
    expect((await many(pool, `SELECT 1 FROM scheduled_events WHERE company_id = $1 AND type LIKE 'AGRI_%' AND status = 'pending'`, [V1.companyId])).length).toBe(0);
    // bilancio idrico riallineato senza crescita retroattiva; concimi conservati
    expect(((await get(V1, '/api/v1/account/vacation')).json() as { lastReturn: { outcome: { retained: Array<{ product: string }> } } }).lastReturn.outcome.retained.map((x) => x.product)).toEqual(expect.arrayContaining(['CO02', 'CO04']));
    expect(await recon(V1)).toEqual([]);
  });
});

describe('Avvisi d’inattività', () => {
  it('in app a 30, 60 e 83 giorni, idempotenti nel periodo; un accesso effettivo apre un nuovo periodo; nessuna eliminazione', async () => {
    const back = new Date(clock.now().getTime() - 61 * 24 * H); // FIXTURE: ultimo accesso retrodatato
    await pool.query('UPDATE users SET last_active_at = $2 WHERE id = $1', [G.userId, back]);
    await v3522.scheduleAccountInactivityCheck(pool, G.userId, back);
    await goTo(now);
    const n1 = await many<{ day: number }>(pool, `SELECT day FROM acct_inactivity_notices WHERE user_id = $1 AND period_start = $2 ORDER BY day`, [G.userId, back]);
    expect(n1.map((x) => x.day)).toEqual([30, 60]);
    expect((await many(pool, `SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'ACCOUNT_INACTIVITY'`, [G.userId])).length).toBe(2);
    await withTx(pool, (tx) => v3522.inactivityCheck(tx, worldId, G.userId, back, clock.now())); // ripetuto: idempotente
    expect((await many(pool, `SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'ACCOUNT_INACTIVITY'`, [G.userId])).length).toBe(2);
    // il prossimo controllo del periodo è all'83° giorno
    const nx = await row<{ e: Date }>(`SELECT execute_at AS e FROM scheduled_events WHERE type = 'ACCOUNT_INACTIVITY_CHECK' AND status = 'pending' AND payload->>'userId' = $1`, [G.userId]);
    expect((nx.e.getTime() - back.getTime()) / (24 * H)).toBeCloseTo(83, 6);
    // accesso effettivo: nuovo periodo, il controllo precedente è annullato
    expect((await post(G, '/api/v1/presence', {}, null)).statusCode).toBe(200);
    const pend = await many<{ p: string }>(pool, `SELECT payload->>'periodStart' AS p FROM scheduled_events WHERE type = 'ACCOUNT_INACTIVITY_CHECK' AND status = 'pending' AND payload->>'userId' = $1`, [G.userId]);
    expect(pend).toHaveLength(1);
    expect(Date.parse(pend[0]!.p)).toBe(clock.now().getTime());
    const prof = (await get(G, '/api/v1/account')).json() as { inactivity: { noticesSent: unknown[]; deletion: { active: boolean } } };
    expect(prof.inactivity).toMatchObject({ noticesSent: [], deletion: { active: false } });
    expect((await row<{ s: string }>('SELECT status::text AS s FROM companies WHERE id = $1', [G.companyId])).s).toBe('operating');
  });
});

describe('Premium: attivazione amministrativa per test e programmazione dell’annata successiva', () => {
  it('nessuna attivazione dall’utente o dalle API; con Premium si programma l’annata successiva entro l’orizzonte a pari costo; la revoca non altera quanto autorizzato', async () => {
    const curSeason = Math.floor((clock.now().getTime() - epoch.getTime()) / (SEASON * H)) + 1;
    const req = (s?: number) => ({ districtId: 'IT-NOCELLARA-01', plotIds: [PR.plotId], mode: 'ct', ctTier: 'M', passes: [{ passId: 'TR_1' }], ...(s ? { seasonNo: s } : {}) });
    expect(err(await post(PR, '/api/v1/agronomy/operations/quote', { kind: 'treatment', request: req(curSeason + 1) }, null))!.code).toBe('PREMIUM_REQUIRED');
    for (const [m, u] of [['POST', '/api/v1/account/subscription'], ['POST', '/api/v1/account/premium'], ['PATCH', '/api/v1/account'], ['POST', '/api/v1/admin/premium']] as const)
      expect((await app.inject({ method: m, url: u, headers: auth(PR.token), payload: { plan: 'premium' } })).statusCode).toBe(404);
    await expect(withTx(pool, (tx) => v3522.adminSetPremium(tx, { actor: `user:${PR.userId}`, userId: PR.userId, validFrom: clock.now(), validUntil: null, reason: 'x', at: clock.now() }))).rejects.toThrow(/amministrazione/);
    await withTx(pool, (tx) => v3522.adminSetPremium(tx, { actor: 'admin:test-m11s02', userId: PR.userId, validFrom: clock.now(), validUntil: null, reason: 'Prova M11-S02 su database isolato', at: clock.now() }));
    expect((await row<{ n: number }>(`SELECT count(*)::int AS n FROM admin_audit_log WHERE action = 'premium_activate_test' AND target = $1`, [PR.userId])).n).toBe(1);
    expect(((await get(PR, '/api/v1/account')).json() as { plan: { current: string } }).plan.current).toBe('premium');
    expect(((await get(O, '/api/v1/account')).json() as { plan: { current: string } }).plan.current).toBe('base'); // isolamento
    const cal = (await get(PR, '/api/v1/agronomy/agenda/premium')).json() as { entitlement: { status: string }; plannableSeasons: number[] };
    expect(cal.entitlement.status).toBe('active');
    expect(cal.plannableSeasons).toContain(curSeason + 1);
    expect(err(await post(PR, '/api/v1/agronomy/operations/quote', { kind: 'treatment', request: req(curSeason + 3) }, null))!.code).toBe('BEYOND_HORIZON');
    const qf = (await post(PR, '/api/v1/agronomy/operations/quote', { kind: 'treatment', request: req(curSeason + 1) }, null)).json() as { quote: { quoteToken: string; blocked: unknown; seasonNo: number; totalCostEur: string; passes: Array<{ status: string; costEur: string; segments: Array<{ from: string }> }> } };
    expect(qf.quote.blocked).toBeNull();
    expect(qf.quote.seasonNo).toBe(curSeason + 1);
    expect(qf.quote.passes[0]!.status).toBe('planned');
    expect(Date.parse(qf.quote.passes[0]!.segments[0]!.from)).toBeGreaterThanOrEqual(at(curSeason * SEASON).getTime());
    // nessun vantaggio economico: stessa tariffa CT dell'annata corrente (se ancora pianificabile)
    const qc = (await post(PR, '/api/v1/agronomy/operations/quote', { kind: 'treatment', request: req() }, null)).json() as { quote: { passes: Array<{ status: string; costEur: string }> } };
    if (qc.quote.passes[0]!.status === 'planned') expect(qc.quote.passes[0]!.costEur).toBe(qf.quote.passes[0]!.costEur);
    const a = await post(PR, '/api/v1/agronomy/operations', { kind: 'treatment', request: req(curSeason + 1), quoteToken: qf.quote.quoteToken });
    expect(a.statusCode, a.body).toBe(201);
    // revoca: quanto autorizzato resta; nuove programmazioni future rifiutate
    now += 0.01; await goTo(now);
    await withTx(pool, (tx) => v3522.adminSetPremium(tx, { actor: 'admin:test-m11s02', userId: PR.userId, validFrom: clock.now(), validUntil: null, reason: 'Fine prova', revoke: true, at: clock.now() }));
    now += 0.01; await goTo(now);
    expect(((await get(PR, '/api/v1/account')).json() as { plan: { current: string } }).plan.current).toBe('base');
    expect((await many(pool, `SELECT 1 FROM agri_passes WHERE company_id = $1 AND season_no = $2 AND status = 'authorized'`, [PR.companyId, curSeason + 1])).length).toBe(1);
    expect(err(await post(PR, '/api/v1/agronomy/operations/quote', { kind: 'treatment', request: req(curSeason + 1) }, null))!.code).toBe('PREMIUM_REQUIRED');
    expect(await recon(PR)).toEqual([]);
  });
});

describe('Regole e vista dei passaggi agricoli', () => {
  it('finestre CO02_B e CO04_B definite dal registro (base del test di slittamento)', () => {
    const w = cultivarOperationWindows(reg, 'Nocellara').filter((x) => ['CO02_B', 'CO04_B'].includes(x.passId));
    expect(w).toHaveLength(2);
    for (const x of w) expect(x.endH).toBeGreaterThan(x.startH);
  });
});
