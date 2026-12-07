import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M08-S02 su PostgreSQL isolato: competenza delle commissioni (annata di fatturazione ≠ annata d'incasso), imposte
 * d'annata con riporto delle perdite e non retroattività, previsione della liquidità, riconciliazioni. I finanziamenti
 * (dal M08-S03 solo con le regole approvate, nessuna approvazione di prova) sono provati in m08-s03-credit-v3522.
 * FIXTURE DI TEST dichiarate: lotto confezionato con conferimento, offerta B2B, credito anteriore alla competenza,
 * premi e costi straordinari per generare utili e perdite fiscali.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m08s02-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drainOnce = (h: number, w: string) => drainDue(pool, v3522.handlersV3522({}), { workerId: w, now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });
const drain = async (h: number) => { for (let i = 0; i < 400; i++) { const r = await drainOnce(h, 'w-m08s02'); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m08b'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': key() }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const code = (r: { json: () => unknown }) => (r.json() as { error?: { code: string } }).error?.code;
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const recon = async (p: P) => (await get(p, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean; detail: string }> };
/** FIXTURE DI TEST: registrazione contabile diretta con causale dichiarata. */
const fixtureEntry = (c: string, id: string, h: number, lines: Array<{ accountCode: string; debit?: string; credit?: string }>) =>
  withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: at(h), description: `FIXTURE DI TEST: ${id}`, lines }));
const REF05 = 'Nocellara|IM|olio GDO|IM|PK05';

let A: P; let C: P; let siteA: string;
beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 finanza M08-S02', epochAt: epoch, seed: 'm08s02', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 finanza M08-S02', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('S02 A'); C = await player('S02 C');
  await goTo(1);
  siteA = ((await post(A, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Competenza delle commissioni a cavallo d’annata', () => {
  it('fattura nell’annata 1, incasso nell’annata 2: commissione nel conto economico dell’annata 1, nessun costo nell’annata 2', async () => {
    clock.set(at(160));
    await withTx(pool, async (tx) => v3522.ensureDistrictPool(tx, await v3522.loadWorldV3522(tx, worldId), 'IT-NOCELLARA-01', at(160)));
    const cu = await one<{ id: string }>(pool, `SELECT id FROM com_customers WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-01' AND customer_type = 'GDO' AND size_class = 'large' AND origin = 'world_seed' ORDER BY ordinal LIMIT 1`, [worldId]);
    await withTx(pool, async (tx) => {
      const loc = await v3522.siteWarehouseLocation(tx, siteA);
      const lot = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'OIL','EVO','kg',50,'200.00',88,$4,0,$4,'Nocellara',1,$5) RETURNING id`, [worldId, A.companyId, loc, at(160), JSON.stringify({ reference: REF05, formatId: 'PK05', netPerUnit: 0.5, units: 100, cls: 'EVO', pack: true })])).id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',50,'200.00',88,$5)`, [worldId, A.companyId, `test-fixture:lot:${lot}`, lot, at(160)]);
      await postEntry(tx, { companyId: A.companyId, eventId: `test-fixture:lot:${lot}`, postingKey: 'contribution', effectiveAt: at(160), description: 'FIXTURE DI TEST: conferimento', lines: [{ accountCode: '1220', debit: '200.00' }, { accountCode: '3000', credit: '200.00' }] });
    });
    const o = (await one<{ id: string }>(pool, `INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, offered_at, due_at, origin)
      VALUES ($1,$2,$3,'GDO',$4,100,'6.5000',$5,$6,'test_fixture') RETURNING id`, [worldId, A.companyId, cu.id, REF05, at(160), at(220)])).id;
    expect((await post(A, `/api/v1/commercial/b2b/offers/${o}/accept`)).statusCode).toBe(201);
    await withTx(pool, (tx) => v3522.invoiceB2BOrder(tx, o, at(160)));
    expect(await acct(A.companyId, '5450')).toBeCloseTo(9.75, 2); // competenza: con il ricavo
    expect(await acct(A.companyId, '2300')).toBeCloseTo(9.75, 2);
    // credito anteriore alla competenza (regime S01, FIXTURE): commissione registrata all'incasso
    await fixtureEntry(A.companyId, 'legacy-receivable', 160, [{ accountCode: '1100', debit: '1000.00' }, { accountCode: '4200', credit: '1000.00' }]);
    const o2 = (await one<{ id: string }>(pool, `INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, offered_at, due_at, origin)
      VALUES ($1,$2,$3,'distributore',$4,10,'100.0000',$5,$6,'test_fixture') RETURNING id`, [worldId, A.companyId, cu.id, REF05, at(160), at(220)])).id;
    const legacy = (await one<{ id: string }>(pool, `INSERT INTO com_receivables(world_id, company_id, order_id, customer_id, channel, amount_eur, issued_at, due_at)
      VALUES ($1,$2,$3,$4,'distributore','1000.00',$5,$6) RETURNING id`, [worldId, A.companyId, o2, cu.id, at(160), at(200)])).id;
    await goTo(SEASON + 1);
    const s1 = (await get(A, '/api/v1/finance/statements?season=1')).json() as { incomeStatement: { commissions: string; operatingRevenue: string }; balanceSheet: { liabilities: { commissionPayables: string } } };
    expect(Number(s1.incomeStatement.commissions)).toBeCloseTo(9.75, 2);
    expect(s1.balanceSheet.liabilities.commissionPayables).toBe('9.75'); // obbligazione aperta alla chiusura
    await goTo(SEASON + 40);
    expect(await withTx(pool, (tx) => v3522.collectReceivable(tx, legacy, at(200)))).toBe(true); // FIXTURE: credito senza evento di scadenza, incassato alla sua scadenza
    expect(await withTx(pool, (tx) => v3522.collectReceivable(tx, legacy, at(200)))).toBe(false); // idempotente
    expect(await acct(A.companyId, '2300')).toBe(0); // estinta all'incasso
    const s2 = (await get(A, '/api/v1/finance/statements?season=current')).json() as { seasonNo: number; incomeStatement: { commissions: string }; cashFlow: { rows: Array<{ category: string; amount: string }> } };
    expect(s2.seasonNo).toBe(2);
    expect(Number(s2.incomeStatement.commissions)).toBeCloseTo(20, 2); // solo il credito anteriore (2% di 1.000) nell'annata 2: nessun secondo costo per la GDO
    expect(Number(s2.cashFlow.rows.find((r) => r.category === 'op_sales')!.amount)).toBeCloseTo(640.25 + 980, 2);
    const l = await one<{ c: string; n: string }>(pool, 'SELECT commission_eur::text AS c, net_collected_eur::text AS n FROM com_receivables WHERE id = $1', [legacy]);
    expect(l).toEqual({ c: '20.00', n: '980.00' }); // aliquota dello snapshot, mai zero
    expect((await recon(A)).ok, JSON.stringify((await recon(A)).checks.filter((c) => !c.ok))).toBe(true);
  });
});

describe('Imposte d’annata', () => {
  it('utile tassato al 25%, perdita riportata e usata, pagamento a 24 h, nessuna annata anteriore al regime', async () => {
    await fixtureEntry(C.companyId, 'perdita-4', 3 * SEASON + 50, [{ accountCode: '5100', debit: '30000.00' }, { accountCode: '1000', credit: '30000.00' }]); // FIXTURE: costo straordinario → perdita fiscale dell'annata 4
    await goTo(6 * SEASON + 5);
    const t0 = (await get(C, '/api/v1/finance/taxes')).json() as { rate: number; regime: { firstSeason: number }; assessments: Array<{ seasonNo: number; status: string; taxEur: string; preTaxEur: string }> };
    expect(t0.rate).toBe(0.25); expect(t0.regime.firstSeason).toBe(1);
    // annate 1–6 già chiuse: C senza utili reali (solo costi d'annata) → perdite riportabili, imposta zero
    expect(t0.assessments.every((a) => a.taxEur === '0.00')).toBe(true);
    // FIXTURE: premio straordinario nell'annata 7 → utile
    await fixtureEntry(C.companyId, 'premio-7', 6 * SEASON + 10, [{ accountCode: '1000', debit: '100000.00' }, { accountCode: '4900', credit: '100000.00' }]);
    await goTo(7 * SEASON + 1);
    const a7 = await one<{ pre: string; used: string; tax: string; due: Date; status: string }>(pool, `SELECT pre_tax_eur::text AS pre, losses_used_eur::text AS used, tax_eur::text AS tax, due_at AS due, status FROM fin_tax_assessments WHERE company_id = $1 AND season_no = 7`, [C.companyId]);
    const carry = (await many<{ s: number; loss: string }>(pool, `SELECT season_no AS s, loss_eur::text AS loss FROM fin_tax_assessments WHERE company_id = $1 AND season_no BETWEEN 2 AND 6`, [C.companyId])).reduce((x, r) => x + Number(r.loss), 0);
    expect(Number(a7.used)).toBeCloseTo(Math.min(carry, Number(a7.pre)), 2); // riporto delle ultime 5 annate (2–6)
    expect(Number(a7.tax)).toBeCloseTo(0.25 * (Number(a7.pre) - Number(a7.used)), 2);
    expect(a7.due.getTime()).toBe(at(7 * SEASON).getTime() + 24 * H);
    expect(await acct(C.companyId, '2200')).toBeCloseTo(Number(a7.tax), 2);
    const s7 = (await get(C, '/api/v1/finance/statements?season=7')).json() as { incomeStatement: { taxes: string; netResult: string; preTax: string } };
    expect(Number(s7.incomeStatement.taxes)).toBeCloseTo(Number(a7.tax), 2); // imposta nell'annata di competenza
    await goTo(7 * SEASON + 25);
    expect(await acct(C.companyId, '2200')).toBe(0);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM fin_tax_assessments WHERE company_id = $1 AND season_no = 7', [C.companyId])).status).toBe('paid');
    // non retroattività: con il regime spostato in avanti nessuna annata viene valutata
    await pool.query('UPDATE fin_tax_regime SET first_season = 99 WHERE world_id = $1', [worldId]);
    await withTx(pool, (tx) => v3522.assessTaxesForSeason(tx, worldId, 8, at(8 * SEASON)));
    expect(await maybeOne(pool, 'SELECT 1 FROM fin_tax_assessments WHERE world_id = $1 AND season_no = 8', [worldId])).toBeNull();
    await pool.query('UPDATE fin_tax_regime SET first_season = 1 WHERE world_id = $1', [worldId]);
    // idempotenza: nessuna seconda valutazione
    expect(await withTx(pool, (tx) => v3522.assessCompanyTax(tx, worldId, C.companyId, 7, at(7 * SEASON)))).toBe('exists');
    expect((await recon(C)).ok, JSON.stringify((await recon(C)).checks.filter((c) => !c.ok))).toBe(true);
  });
});

describe('Riconciliazioni e previsione', () => {
  it('credito fornitori riconciliato; previsione senza merci invendute; istantanee di chiusura in quadratura con imposte e finanziamenti', async () => {
    for (const p of [A, C]) {
      const r = (await get(p, '/api/v1/finance/supplier-credit/reconciliation')).json() as { ok: boolean };
      expect(r.ok).toBe(true);
      const f = (await get(p, '/api/v1/finance/forecast')).json() as { excluded: string[]; timeline: Array<{ kind: string }>; revolving: { status: string } };
      expect(f.excluded).toContain('Merci invendute e ricavi ipotetici');
      expect(f.timeline.every((x) => ['receivable', 'payable', 'installment', 'tax', 'lease_rent', 'lease_deposit'].includes(x.kind))).toBe(true);
      expect(f.revolving.status).toBe('not_granted');
    }
    const bad = await many<{ c: string; s: number; checks: unknown }>(pool, 'SELECT company_id AS c, season_no AS s, checks FROM fin_season_closings WHERE world_id = $1 AND NOT ok', [worldId]);
    expect(bad, JSON.stringify(bad).slice(0, 1500)).toEqual([]);
  });
});
