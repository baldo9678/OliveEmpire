import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { VirtualClock } from '@olive/simulation';
import { frenchInstallment } from '@olive/simulation/v3522';
import { D } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M08-S01 su PostgreSQL isolato: panoramica finanziaria (liquidità contabile, prenotata, disponibile; credito
 * commerciale e bancario distinti), prospetti d'annata da istantanee di chiusura, rendiconto, riconciliazione, storico,
 * preventivo di credito bloccato, robustezza agronomica.
 * FIXTURE DI TEST dichiarate: offerta B2B su cliente reale del bacino, lotto confezionato con il suo conferimento
 * contabile (1220/3000), debito operativo verso fornitore con la sua registrazione (5100/2000), eventi agronomici
 * forzati in errore. Tutto il resto passa dai servizi reali (onboarding, acquisto e affitto sede, cantiere retail,
 * accettazione, fatturazione, incasso, chiusura d'annata dello scheduler).
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m08s01-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drainOnce = (h: number, worker: string) => drainDue(pool, v3522.handlersV3522({}), { workerId: worker, now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });
const drain = async (h: number) => { for (let i = 0; i < 400; i++) { const r = await drainOnce(h, 'w-m08'); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m08'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const code = (r: { json: () => unknown }) => (r.json() as { error?: { code: string } }).error?.code;
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const REF05 = 'Nocellara|IM|olio GDO|IM|PK05';
/** FIXTURE DI TEST: lotto confezionato nel magazzino della sede, con conferimento contabile coerente (1220/3000). */
async function packagedAtSite(c: string, siteId: string, units: number, npu = 0.5) {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, siteId);
    const value = (units * npu * 4).toFixed(2);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,88,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [worldId, c, loc, units * npu, value, clock.now(), JSON.stringify({ reference: REF05, formatId: 'PK05', netPerUnit: npu, units, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,88,$7)`, [worldId, c, `test-fixture:lot:${id}`, id, units * npu, value, clock.now()]);
    await postEntry(tx, { companyId: c, eventId: `test-fixture:lot:${id}`, postingKey: 'contribution', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: conferimento di prodotti finiti', lines: [{ accountCode: '1220', debit: value }, { accountCode: '3000', credit: value }] });
    return id;
  });
}
type Overview = { liquidity: { bookEur: string; reservedEur: string; availableEur: string; reservations: Array<{ source: string; amountEur: string }> }; equity: { bookEur: string; prudential: { equityEur: string } };
  receivables: { commercialGrossEur: string; commercialNetExpectedEur: string }; commercialCredit: { status: string }; bankCredit: { rating: string; ratingDynamic: boolean; globalCapEur: string; financialDebtEur: string; products: Array<{ key: string; status: string }> };
  schedule: Array<{ kind: string; amountEur: string; grossEur: string; direction: string; dueAt: string | null }>; forecast: { inEur: string; outEur: string } };
type Statements = { seasonNo: number; status: string; baseline: string; balanceSheet: { balanced: boolean; assets: Record<string, string>; liabilities: Record<string, string>; equity: Record<string, string> };
  openingBalanceSheet: Record<string, unknown>; incomeStatement: Record<string, string>; cashFlow: { rows: Array<{ category: string; amount: string }>; investing: string; financing: string; operating: string; opening: string; closing: string; netChange: string; reconciled: boolean };
  indicators: { economic: Array<{ key: string; value: string | null }>; financial: Array<{ key: string; value: string | null }> }; closingChecks: { ok: boolean } | null };
const overview = async (p: P) => (await get(p, '/api/v1/finance/overview')).json() as Overview;
const statements = async (p: P, s = 'current') => { const r = await get(p, `/api/v1/finance/statements?season=${s}`); expect(r.statusCode, r.body).toBe(200); return r.json() as Statements; };
const cf = (s: Statements, c: string) => Number(s.cashFlow.rows.find((r) => r.category === c)!.amount);

let A: P; let B: P; let siteA: string; let siteB: string; let centerB: string;
beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 finanza M08', epochAt: epoch, seed: 'm08s01', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 finanza M08', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('Finanza A'); B = await player('Finanza B');
  await goTo(1);
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('OE-007 / OE-031 — annata corrente su dati reali', () => {
  it('liquidità contabile = disponibile senza prenotazioni; stato patrimoniale in quadratura; capitale iniziale nei flussi di finanziamento; riconciliazione completa', async () => {
    const o = await overview(A);
    const cash = await acct(A.companyId, '1000');
    expect(Number(o.liquidity.bookEur)).toBe(cash);
    expect(o.liquidity.reservedEur).toBe('0.00');
    expect(o.liquidity.availableEur).toBe(o.liquidity.bookEur);
    expect(o.bankCredit).toMatchObject({ rating: 'BBB', ratingDynamic: true, financialDebtEur: '0.00' }); // 3.5.22.10: startup BBB 65
    expect(Number(o.bankCredit.globalCapEur)).toBeCloseTo(Number(o.equity.prudential.equityEur) * 1, 2); // max(0, patrimonio prudenziale) × rating_cap[BBB]
    expect(o.bankCredit.products.map((p) => [p.key, p.status])).toEqual([['realestate', 'active'], ['equipment', 'active'], ['revolving', 'blocked']]);
    expect(o.commercialCredit.status).not.toBe('pending'); // credito fornitori (P0-13) distinto dal bancario
    const s = await statements(A);
    expect(s).toMatchObject({ status: 'current', seasonNo: 1, baseline: 'inception' });
    expect(s.balanceSheet.balanced).toBe(true);
    expect(Number(s.balanceSheet.assets.total)).toBeCloseTo(Number(s.balanceSheet.liabilities.total) + Number(s.balanceSheet.equity.total), 2);
    expect(s.cashFlow.reconciled).toBe(true);
    expect(cf(s, 'financing')).toBe(reg.param<number>('land.starter_cash')); // capitale iniziale approvato
    const rec = (await get(A, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean; detail: string }> };
    expect(rec.ok, JSON.stringify(rec.checks.filter((c) => !c.ok))).toBe(true);
  });
});

describe('Liquidità prenotata, investimenti, crediti e debiti nello scadenziario', () => {
  it('acquisto sede e cantiere retail: prenotazione integrale distinta dal contabile; pagamento al completamento come investimento', async () => {
    const r = await post(A, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 });
    expect(r.statusCode, r.body).toBe(201);
    siteA = (r.json() as { siteId: string }).siteId;
    const b = await post(A, '/api/v1/commercial/retail/centers', { siteId: siteA, level: 1, expectedCapexEur: '15000.00' });
    expect(b.statusCode, b.body).toBe(201);
    const o = await overview(A);
    expect(o.liquidity.reservedEur).toBe('15000.00');
    expect(Number(o.liquidity.availableEur)).toBeCloseTo(Number(o.liquidity.bookEur) - 15000, 2);
    expect(o.liquidity.reservations).toEqual([expect.objectContaining({ source: 'retail_build', amountEur: '15000.00' })]);
    await goTo(13.01);
    const o2 = await overview(A);
    expect(o2.liquidity.reservedEur).toBe('0.00');
    const s = await statements(A);
    const fixed = Number(s.balanceSheet.assets.fixedGross);
    expect(fixed).toBeCloseTo((await acct(A.companyId, '1500')) + (await acct(A.companyId, '1510')) + (await acct(A.companyId, '1520')) + (await acct(A.companyId, '1530')), 2);
    expect(cf(s, 'investing')).toBeCloseTo(-fixed, 2); // sede e centro pagati: uscite d'investimento
    expect(s.cashFlow.reconciled).toBe(true);
  });

  it('B2B: ricavo lordo, credito, commissione all’incasso e netto atteso nello scadenziario; debito verso fornitore', async () => {
    clock.set(at(20));
    const cu = await one<{ id: string }>(pool, `SELECT id FROM com_customers WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-01' AND customer_type = 'GDO' AND size_class = 'large' AND origin = 'world_seed' ORDER BY ordinal LIMIT 1`, [worldId])
      .catch(async () => { await withTx(pool, async (tx) => v3522.ensureDistrictPool(tx, await v3522.loadWorldV3522(tx, worldId), 'IT-NOCELLARA-01', clock.now())); return one<{ id: string }>(pool, `SELECT id FROM com_customers WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-01' AND customer_type = 'GDO' AND size_class = 'large' AND origin = 'world_seed' ORDER BY ordinal LIMIT 1`, [worldId]); });
    await packagedAtSite(A.companyId, siteA, 100);
    const o = (await one<{ id: string }>(pool, `INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, offered_at, due_at, origin)
      VALUES ($1,$2,$3,'GDO',$4,100,'6.5000',$5,$6,'test_fixture') RETURNING id`, [worldId, A.companyId, cu.id, REF05, clock.now(), at(70)])).id;
    expect((await post(A, `/api/v1/commercial/b2b/offers/${o}/accept`, {})).statusCode).toBe(201);
    await withTx(pool, (tx) => v3522.invoiceB2BOrder(tx, o, clock.now()));
    // FIXTURE DI TEST: debito operativo verso fornitore con la sua registrazione (sottoregistro riconciliato con 2000)
    await withTx(pool, async (tx) => {
      await postEntry(tx, { companyId: A.companyId, eventId: `test-fixture:payable:${A.companyId}`, postingKey: 'open', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: manutenzione non pagata', lines: [{ accountCode: '5100', debit: '300.00' }, { accountCode: '2000', credit: '300.00' }] });
      await v3522.openPayable(tx, { worldId, companyId: A.companyId, origin: 'retail_opex', sourceRef: `fixture:${A.companyId}`, description: 'FIXTURE DI TEST: manutenzione non pagata', amount: '300.00', at: clock.now() });
    });
    const ov = await overview(A);
    expect(ov.receivables).toMatchObject({ commercialGrossEur: '650.00', commercialNetExpectedEur: '640.25' });
    expect(ov.schedule.find((x) => x.kind === 'receivable')).toMatchObject({ amountEur: '640.25', grossEur: '650.00', direction: 'in' });
    expect(ov.schedule.find((x) => x.kind === 'payable')).toMatchObject({ amountEur: '300.00', direction: 'out', dueAt: null });
    const rec = (await get(A, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean }> };
    expect(rec.ok, JSON.stringify(rec.checks.filter((c) => !c.ok))).toBe(true);
  });

  it('B: affitto, cantiere e cessazione anticipata → minusvalenza su 5950 nel conto economico, nessun flusso di cassa', async () => {
    const rr = await post(B, '/api/v1/industry/sites/rent', { districtId: 'IT-NOCELLARA-01', level: 1 });
    expect(rr.statusCode, rr.body).toBe(201);
    siteB = (rr.json() as { siteId: string }).siteId;
    const s = await post(B, '/api/v1/commercial/retail/centers', { siteId: siteB, level: 1, expectedCapexEur: '15000.00' });
    centerB = (s.json() as { centerId: string }).centerId;
    await goTo(33);
    const before = await statements(B);
    await withTx(pool, (tx) => v3522.closeRetailForLeaseEnd(tx, siteB, clock.now()));
    const after = await statements(B);
    expect(Number(after.incomeStatement.disposalLosses) - Number(before.incomeStatement.disposalLosses)).toBeCloseTo(15000, 2);
    expect(Number(after.incomeStatement.ebit) - Number(before.incomeStatement.ebit)).toBeCloseTo(-15000, 2);
    expect(after.cashFlow.netChange).toBe(before.cashFlow.netChange); // la minusvalenza non muove cassa
    expect(after.balanceSheet.balanced).toBe(true);
    const l = (await get(B, '/api/v1/finance/ledger?account=5950')).json() as { total: number; entries: Array<{ id: string }> };
    expect(l.total).toBe(1);
    const e = (await get(B, `/api/v1/finance/ledger/${l.entries[0]!.id}`)).json() as { lines: Array<{ code: string; debitEur: string; creditEur: string }> };
    expect(e.lines).toEqual(expect.arrayContaining([expect.objectContaining({ code: '5950', debitEur: '15000.00' }), expect.objectContaining({ code: '1520', creditEur: '15000.00' })]));
    expect((await get(A, `/api/v1/finance/ledger/${l.entries[0]!.id}`)).statusCode).toBe(404); // scope azienda
    void centerB;
  });
});

describe('Chiusura e apertura d’annata', () => {
  it('istantanea per azienda alla chiusura (concorrenza tra worker), quadrature registrate, apertura = chiusura, ammortamenti e commissioni nel conto economico', async () => {
    // incasso del credito GDO (60 giorni simulati) prima della chiusura dell'annata 1
    const [r1, r2] = await Promise.all([drainOnce(SEASON + 1, 'w-a'), drainOnce(SEASON + 1, 'w-b')]);
    void r1; void r2;
    await goTo(SEASON + 1);
    const rows = await many<{ c: string; ok: boolean; checks: Array<{ key: string; ok: boolean; detail: string }> }>(pool, 'SELECT company_id AS c, ok, checks FROM fin_season_closings WHERE world_id = $1 AND season_no = 1 ORDER BY company_id', [worldId]);
    expect(rows.map((r) => r.c).sort()).toEqual([A.companyId, B.companyId].sort());
    for (const r of rows) expect(r.ok, JSON.stringify(r.checks.filter((c) => !c.ok))).toBe(true);
    const s1 = await statements(A, '1');
    expect(s1).toMatchObject({ status: 'closed', seasonNo: 1, closingChecks: { ok: true } });
    expect(s1.balanceSheet.balanced).toBe(true);
    expect(Number(s1.incomeStatement.commissions)).toBeCloseTo(9.75, 2); // DEC-124: commissione al momento dell'incasso
    expect(Number(s1.incomeStatement.operatingRevenue)).toBeCloseTo(650, 2);
    expect(cf(s1, 'op_sales')).toBeCloseTo(640.25, 2); // incasso netto
    expect(Number(s1.incomeStatement.depreciation)).toBeCloseTo(await one<{ d: string }>(pool, `SELECT coalesce(sum(l.debit - l.credit),0)::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id WHERE e.company_id = $1 AND a.code = '5600' AND e.effective_at <= $2`, [A.companyId, at(SEASON)]).then((x) => Number(x.d)), 2);
    expect(Number(s1.incomeStatement.depreciation)).toBeGreaterThan(0);
    expect(s1.cashFlow.reconciled).toBe(true);
    const s2 = await statements(A);
    expect(s2).toMatchObject({ status: 'current', seasonNo: 2, baseline: 'closing' });
    expect(s2.openingBalanceSheet).toEqual(s1.balanceSheet); // apertura = chiusura
    expect(s2.cashFlow.opening).toBe(s1.cashFlow.closing);
    // istantanea immutabile
    await expect(pool.query('UPDATE fin_season_closings SET ok = false WHERE company_id = $1 AND season_no = 1', [A.companyId])).rejects.toThrow();
    // ripetizione idempotente
    expect(await withTx(pool, (tx) => v3522.closeCompanyFinanceSeason(tx, worldId, A.companyId, 1, at(SEASON)))).toBe(false);
  });

  it('elaborazione offline di più annate: una istantanea per annata, catena di flussi coerente con la cassa, nessun doppione al ripasso', async () => {
    await goTo(3 * SEASON + 1);
    await drain(3 * SEASON + 1);
    const n = await many<{ s: number; n: number }>(pool, 'SELECT season_no AS s, count(*)::int AS n FROM fin_season_closings WHERE world_id = $1 GROUP BY 1 ORDER BY 1', [worldId]);
    expect(n).toEqual([{ s: 1, n: 2 }, { s: 2, n: 2 }, { s: 3, n: 2 }]);
    let total = D(0);
    for (const s of ['1', '2', '3']) { const st = await statements(A, s); expect(st.cashFlow.reconciled).toBe(true); expect(st.closingChecks?.ok).toBe(true); total = total.plus(st.cashFlow.netChange); }
    const s3 = await statements(A, '3');
    expect(total.toFixed(2)).toBe(s3.cashFlow.closing);
    expect(Number((await statements(A, '2')).incomeStatement.depreciation)).toBeGreaterThan(0); // ammortamento a ogni chiusura
    expect((await get(A, '/api/v1/finance/statements?season=9')).statusCode).toBe(404);
    // concorrenza: due chiusure parallele della stessa azienda e annata → una sola istantanea
    const both = await Promise.all([0, 1].map(() => withTx(pool, (tx) => v3522.closeCompanyFinanceSeason(tx, worldId, A.companyId, 50, at(50 * SEASON)))));
    expect(both.filter(Boolean)).toHaveLength(1);
    await pool.query('ALTER TABLE fin_season_closings DISABLE TRIGGER fin_season_closings_immutable');
    await pool.query('DELETE FROM fin_season_closings WHERE season_no = 50'); // pulizia della sola riga di prova
    await pool.query('ALTER TABLE fin_season_closings ENABLE TRIGGER fin_season_closings_immutable');
  });
});

describe('OE-030 — simulazione di finanziamento e fido (credito solo dall’acquisto)', () => {
  it('tasso, LTV, durata, rata francese e cap dai parametri approvati; conferma bloccata; fido con base startup', async () => {
    const pv = await post(A, '/api/v1/finance/loans/preview', { purpose: 'building', assetPriceEur: '200000.00', requestedEur: '150000.00', durationAnnate: 20 });
    expect(pv.statusCode, pv.body).toBe(200);
    const q = pv.json() as { product: string; rate: number; ltvMaxEur: string; installmentEur: string; ownShareEur: string; checks: Array<{ key: string; ok: boolean | null }>; blocks: Array<{ code: string }> };
    const rating = ((await get(A, '/api/v1/finance/overview')).json() as Overview).bankCredit.rating; // rating dinamico dopo le annate chiuse (±1 classe per annata)
    const rate = reg.param<Record<string, Record<string, number>>>('finance.rates').realestate![rating]!;
    expect(q).toMatchObject({ product: 'realestate', rate, ltvMaxEur: '160000.00', ownShareEur: '50000.00' });
    expect(q.installmentEur).toBe(frenchInstallment(D(150000), rate, 20).toFixed(2));
    expect(q.checks.find((c) => c.key === 'ltv')!.ok).toBe(true);
    expect(q.checks.find((c) => c.key === 'dscr')!.ok).not.toBeNull(); // 3.5.22.10: DSCR prospettico calcolato
    expect(q.checks.find((c) => c.key === 'collateral')!.ok).toBeNull(); // simulazione senza bene: garanzia verificata nell'acquisto
    expect(q.blocks).toEqual([]);
    const over = (await post(A, '/api/v1/finance/loans/preview', { purpose: 'used_machine', assetPriceEur: '10000.00', requestedEur: '7000.00', durationAnnate: 8 })).json() as { checks: Array<{ key: string; ok: boolean | null }> };
    expect(over.checks.find((c) => c.key === 'ltv')!.ok).toBe(false); // LTV 0,6
    expect(over.checks.find((c) => c.key === 'duration')!.ok).toBe(false); // 3–6 annate
    expect(code(await post(A, '/api/v1/finance/loans', {}))).toBe('ACTION_BLOCKED');
    expect(code(await post(A, '/api/v1/finance/revolving', {}))).toBe('ACTION_BLOCKED');
    expect(await acct(A.companyId, '2100')).toBe(0);
    const rv = (await get(A, '/api/v1/finance/revolving')).json() as { revenueBasis: string; annateUsed: number; dscrTermEur: string | null; blocks: Array<{ code: string }> };
    expect(rv).toMatchObject({ revenueBasis: 'average', annateUsed: 3 });
    expect(rv.blocks.map((b) => b.code)).not.toContain('MIG-DISC-31'); // 3.5.22.11: usi ammessi approvati (concessione da /finance/revolving/grant)
  });
});

describe('Robustezza — aggiornamenti agronomici falliti', () => {
  it('slot in dead-letter o in ripetizione blocca le operazioni dipendenti; il semplice ritardo del worker no', async () => {
    const s = 40; const t = at(40 * SEASON);
    const ins = (slot: number, status: string, attempts: number) => pool.query(`INSERT INTO scheduled_events(world_id, type, execute_at, priority, payload, idempotency_key, status, attempts, max_attempts)
      VALUES ($1,'AGRI_SLOT_UPDATE',$2,181,$3,$4,$5,$6,5)`, [worldId, new Date(t.getTime() - slot * H), JSON.stringify({ seasonNo: s, slot }), `test-fixture:agri-slot:${s}:${slot}`, status, attempts]);
    await ins(3, 'pending', 0); // dovuto ma mai tentato: ritardo del worker
    await expect(v3522.assertAgronomyComplete(pool, worldId, s, t)).resolves.toBeUndefined();
    await ins(2, 'pending', 1); // fallito, in ripetizione
    await expect(v3522.assertAgronomyComplete(pool, worldId, s, t)).rejects.toThrow(/ripetizione/);
    await ins(1, 'dead', 5);
    await expect(v3522.assertAgronomyComplete(pool, worldId, s, t)).rejects.toThrow(/fallito/);
    await expect(withTx(pool, (tx) => v3522.onSeasonCloseAgri(tx, worldId, s, t))).rejects.toThrow(/AGRONOM|agronomico/i);
    await expect(v3522.assertAgronomyComplete(pool, worldId, s + 1, t)).resolves.toBeUndefined(); // altre annate non toccate
    await pool.query(`UPDATE scheduled_events SET status = 'cancelled' WHERE idempotency_key LIKE 'test-fixture:agri-slot:%'`);
  });
});
