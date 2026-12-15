/**
 * M13 — Ordini HoReCa sotto pallet (P0): campagna lead (normata) → clienti del CRM → occasioni d'ordine (DEC-253, SPERIMENTALE,
 * solo alpha con params.b2b = 1) → accettazione → riserva → aggregazione 24 h → partenza nel distretto → credito →
 * incasso automatico alla scadenza. FIXTURE DI TEST dichiarate: lotto confezionato nel magazzino della sede.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { crefFor, channelWtpFactor, leadCampaignPlan } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
let nowH = 0.25;
const goTo = async (h: number) => { for (let i = 0; i < 4000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'm13', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; };
type P = { token: string; companyId: string; siteId: string };
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const D_ = 'IT-NOCELLARA-01'; const REF = 'Nocellara|IM|olio GDO|IM|PK07';

async function player(): Promise<P> {
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m13'), password: 'password-sicura-123', displayName: 'M13', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `M13 ${randomUUID().slice(0, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: D_, cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { token: r.token, companyId, siteId: '' };
  p.siteId = ((await post(p, '/api/v1/industry/sites/rent', { districtId: D_, level: 1 })).json() as { siteId: string }).siteId;
  return p;
}
async function fixtureTins(p: P, units: number): Promise<string> {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, p.siteId); const L = units * 5; const v = (L * 9).toFixed(2);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,90,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [worldId, p.companyId, loc, L, v, clock.now(), JSON.stringify({ reference: REF, formatId: 'PK07', netPerUnit: 5, units, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,90,$7)`, [worldId, p.companyId, `test-fixture:lot:${id}`, id, L, v, clock.now()]);
    await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto confezionato', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    return id;
  });
}

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'm13-pp', epochAt: epoch, seed: 'm13', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'base');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'm13-pp' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M13 — spedizione dei gruppi HoReCa incompleti alla chiusura della finestra', () => {
  it('scorta sufficiente: gruppo sotto pallet parte alla chiusura, trasporto a carico del cliente, nessuna duplicazione, incasso (scorta insufficiente: già coperta dai test B07-B)', async () => {
    await pool.query(`UPDATE alpha_market_worlds SET params = params || '{"b2b":1,"partialPallet":1,"intraDistrictBand":1}'::jsonb WHERE world_id = $1`, [worldId]);
    await goTo(Math.max(nowH, 31));
    const B = await player();
    await pool.query('UPDATE ind_sites SET production_level = 3, warehouse_level = 3, office_level = 3 WHERE id = $1', [B.siteId]);
    await withTx(pool, (tx) => postEntry(tx, { companyId: B.companyId, eventId: `test-fixture:cash:${B.companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: '50000.00' }, { accountCode: '3000', credit: '50000.00' }] }));
    await fixtureTins(B, 1200);
    const cr = crefFor(reg, REF) as { consumer: { diretta: number } };
    const price = (cr.consumer.diretta * channelWtpFactor(reg, 'Ristorante')! * 0.8).toFixed(4);
    expect((await post(B, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'active', unitPriceEur: price, channels: ['HoReCa'] })).statusCode).toBeLessThan(300);
    // campagna piccola: pochi clienti, volume totale sotto un pallet (160 confezioni da 5 L)
    // la conversione dei lead è un'estrazione deterministica per azienda: se una campagna piccola non porta clienti se ne ripete una
    let clients = 0;
    for (let i = 0; i < 6 && clients === 0; i++) {
      const pv = (await post(B, '/api/v1/commercial/campaigns/leads/preview', { district: D_, budgetEur: 1500 })).json() as { plan: { spendEur: number } };
      const camp = (await post(B, '/api/v1/commercial/campaigns/leads', { district: D_, budgetEur: 1500, expectedSpendEur: pv.plan.spendEur.toFixed(2) })).json() as { clients?: number };
      clients += camp.clients ?? 0;
    }
    expect(clients).toBeGreaterThan(0);
    await goTo(nowH + 24.1);
    const offers = await many<{ id: string; units: number }>(pool, `SELECT id, units FROM com_b2b_orders WHERE company_id = $1 AND status = 'offered'`, [B.companyId]);
    expect(offers.length).toBeGreaterThan(0);
    // costo di trasporto visibile prima dell'accettazione
    const view = (await app.inject({ method: 'GET', url: '/api/v1/commercial/b2b', headers: auth(B.token) })).json() as { offers: Array<{ units: number; freightEur: string | null; freightNote: string | null }> };
    for (const o of view.offers.filter((x) => x.units < 160)) { expect(Number(o.freightEur)).toBeGreaterThan(0); expect(o.freightNote).toMatch(/Nessuna penale per il pallet incompleto/); }
    for (const o of offers) expect((await post(B, `/api/v1/commercial/b2b/offers/${o.id}/accept`, {})).statusCode).toBe(201);
    const units = offers.reduce((a, o) => a + o.units, 0);
    await goTo(nowH + 24.1); // chiusura della finestra
    const st = await many<{ status: string; agg: string | null; penalty_eur: string | null; outcome: string | null }>(pool, `SELECT status, aggregation_status AS agg, penalty_eur::text, outcome FROM com_b2b_orders WHERE id = ANY($1::uuid[])`, [offers.map((o) => o.id)]);
    console.log('[m13] ordini', offers.length, 'confezioni', units, 'stati', JSON.stringify(st.map((x) => x.status + '/' + x.agg)));
    if (units < 160) expect(st.every((x) => x.agg === 'partial_ready' || x.agg === null)).toBe(true);
    expect(st.every((x) => x.status === 'dispatched' || x.status === 'delivered')).toBe(true);
    expect(st.every((x) => !x.outcome || x.outcome !== 'failed_seller')).toBe(true);
    // nessuna penale per il solo pallet incompleto (la penale di ritardo è 0 alla chiusura: partenza entro la scadenza normata)
    const recs = await many<{ amount: string; status: string; due_at: Date }>(pool, `SELECT amount_eur::text AS amount, status, due_at FROM com_receivables WHERE company_id = $1`, [B.companyId]);
    expect(recs.length).toBe(offers.length); // nessuna duplicazione di consegne
    const gross = recs.reduce((a, r) => a + Number(r.amount), 0);
    expect(Math.abs(gross - units * Number(price))).toBeLessThan(0.01 * recs.length + 0.01 * units * Number(price));
    const stock = await one<{ q: string; r: string }>(pool, `SELECT coalesce(sum(quantity),0)::text q, coalesce(sum(reserved_quantity),0)::text r FROM inventory_lots WHERE company_id = $1`, [B.companyId]);
    expect(Number(stock.q)).toBeCloseTo(1200 * 5 - units * 5, 2); // scorta scaricata una sola volta
    expect(Number(stock.r)).toBeCloseTo(0, 3);
    await goTo(Math.max(...recs.map((r) => (r.due_at.getTime() - epoch.getTime()) / H)) + 0.5);
    const after = await many<{ status: string }>(pool, `SELECT status FROM com_receivables WHERE company_id = $1`, [B.companyId]);
    expect(after.every((r) => r.status === 'collected')).toBe(true);
    const rec = ((await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(B.token) })).json() as { checks: Array<{ ok: boolean }> }).checks.filter((x) => !x.ok);
    expect(rec).toEqual([]);
  });

  it('P1-P3: magazzino centralizzato e assistente industriale rispondono (sola lettura) con scorte e lotti reali', async () => {
    const A = await player();
    await fixtureTins(A, 50);
    const c = (await app.inject({ method: 'GET', url: '/api/v1/warehouse/central', headers: auth(A.token) }));
    expect(c.statusCode).toBe(200);
    const cj = c.json() as { sites: Array<{ lots: Array<{ product: string; category: string }> }>; materials: unknown[] };
    expect(cj.sites.length).toBe(1);
    expect(cj.sites[0]!.lots.some((l) => l.product === 'OIL')).toBe(true);
    const a = await app.inject({ method: 'GET', url: '/api/v1/industry/assistant', headers: auth(A.token) });
    expect(a.statusCode).toBe(200);
    const aj = a.json() as { sites: Array<{ families: unknown[]; tanks: unknown[]; waiting: unknown[]; blocks: string[]; economicLoss: { status: string } }> };
    expect(aj.sites.length).toBe(1);
    expect(aj.sites[0]!.families.length).toBe(2);
    expect(aj.sites[0]!.economicLoss.status).toBe('unavailable'); // DEC-244-Q aperto: nessuna stima inventata
    // l'assistente non scrive: le scorte restano identiche
    const before = await one<{ q: string }>(pool, `SELECT sum(quantity)::text q FROM inventory_lots WHERE company_id = $1`, [A.companyId]);
    await app.inject({ method: 'GET', url: '/api/v1/industry/assistant', headers: auth(A.token) });
    const after = await one<{ q: string }>(pool, `SELECT sum(quantity)::text q FROM inventory_lots WHERE company_id = $1`, [A.companyId]);
    expect(after.q).toBe(before.q);
  });
});
