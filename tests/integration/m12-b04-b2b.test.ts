/**
 * M12-B04 — Ciclo B2B HoReCa: campagna lead (normata) → clienti del CRM → occasioni d'ordine (DEC-253, SPERIMENTALE,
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
const goTo = async (h: number) => { for (let i = 0; i < 4000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b04', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; };
type P = { token: string; companyId: string; siteId: string };
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const D_ = 'IT-NOCELLARA-01'; const REF = 'Nocellara|IM|olio GDO|IM|PK07';

async function player(): Promise<P> {
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b04'), password: 'password-sicura-123', displayName: 'B04', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B04 ${randomUUID().slice(0, 6)}` } });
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
  worldId = await v3522.createWorldV3522(pool, { name: 'b04-b2b', epochAt: epoch, seed: 'b04', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'base');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b04-b2b' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M12-B04 — pipeline B2B HoReCa', () => {
  it('campagna lead normata: lead = budget/CPL entro capienza, spesa reale su 5400, conversione con estrazione unica, bacino non duplicato', async () => {
    const A = await player();
    const pv = (await post(A, '/api/v1/commercial/campaigns/leads/preview', { district: D_, budgetEur: 2000 })).json() as { plan: { leads: number; spendEur: number; conversion: number; blocked: string[] }; crm: { freeProspects: number }; audience: number; ordersExperimental: boolean };
    expect(pv.ordersExperimental).toBe(false);
    expect(pv.audience).toBe(575); // 300 ristoranti + 200 bar + 75 hotel del bacino del distretto
    expect(pv.plan).toMatchObject(leadCampaignPlan(reg, { budgetEur: 2000, audience: 575, crmFree: pv.crm.freeProspects, rep: 50 }));
    expect(pv.plan.leads).toBe(Math.min(100, pv.crm.freeProspects));
    const cash0 = await acct(A.companyId, '1000');
    const key = randomUUID();
    const body = { district: D_, budgetEur: 2000, expectedSpendEur: pv.plan.spendEur.toFixed(2) };
    const r1 = await app.inject({ method: 'POST', url: '/api/v1/commercial/campaigns/leads', headers: auth(A.token, { 'idempotency-key': key }), payload: body });
    expect(r1.statusCode).toBe(201);
    const r2 = await app.inject({ method: 'POST', url: '/api/v1/commercial/campaigns/leads', headers: auth(A.token, { 'idempotency-key': key }), payload: body });
    expect(r2.statusCode).toBe(200); expect(r2.json()).toMatchObject({ created: false, campaignId: (r1.json() as { campaignId: string }).campaignId });
    const res = r1.json() as { leads: number; clients: number; spendEur: string };
    expect(await acct(A.companyId, '5400')).toBeCloseTo(Number(res.spendEur), 2);
    expect(cash0 - await acct(A.companyId, '1000')).toBeCloseTo(Number(res.spendEur), 2);
    const crm = await many<{ stage: string; d: string }>(pool, `SELECT stage, conversion_draw::text AS d FROM com_crm_entries WHERE company_id = $1`, [A.companyId]);
    expect(crm.length).toBe(res.leads);
    expect(crm.filter((x) => x.stage === 'client').length).toBe(res.clients);
    for (const x of crm) expect(x.stage === 'client').toBe(Number(x.d) < pv.plan.conversion);
    // nessun cliente creato: i prospect sono clienti esistenti del bacino del distretto
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM com_customers WHERE world_id = $1 AND district_id = $2`, [worldId, D_])).n).toBe(String(Object.values(reg.param<Record<string, number>>('commercial.pool_per_district')).reduce((a, b) => (b === 20000 ? a + 3 : a + b), 0)));
    // capienza: un secondo budget oltre la capienza libera è limitato o bloccato
    const pv2 = (await post(A, '/api/v1/commercial/campaigns/leads/preview', { district: D_, budgetEur: 10000 })).json() as { plan: { leads: number; limitedBy: string | null }; crm: { freeProspects: number } };
    expect(pv2.plan.leads).toBe(pv2.crm.freeProspects);
    // senza params.b2b nessuna occasione d'ordine
    const none = await withTx(pool, async (tx) => v3522.b2bOrderWindow(tx, await v3522.loadWorldV3522(tx, worldId), A.companyId, at(30)));
    expect(none).toEqual({ orders: 0, draws: 0 });
    const rec = ((await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(A.token) })).json() as { checks: Array<{ ok: boolean }> }).checks.filter((x) => !x.ok);
    expect(rec).toEqual([]);
  });

  it('DEC-253 sperimentale: ordini dai clienti acquisiti, accettazione, aggregazione, partenza nel distretto, credito e incasso', async () => {
    await pool.query(`UPDATE alpha_market_worlds SET params = params || '{"b2b":1}'::jsonb WHERE world_id = $1`, [worldId]);
    await goTo(Math.max(nowH, 31));
    const B = await player();
    // FIXTURE DI TEST: ufficio di livello 3 (1.000 prospect / 500 clienti). Un ufficio L1 in affitto (50 prospect) non è
    // ampliabile e porta in media 4 clienti per campagna: troppo pochi per un pallet HoReCa (analisi in M12_B04_Report).
    await pool.query('UPDATE ind_sites SET production_level = 3, warehouse_level = 3, office_level = 3 WHERE id = $1', [B.siteId]);
    await withTx(pool, (tx) => postEntry(tx, { companyId: B.companyId, eventId: `test-fixture:cash:${B.companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: '50000.00' }, { accountCode: '3000', credit: '50000.00' }] }));
    const lot = await fixtureTins(B, 1200);
    const cr = crefFor(reg, REF) as { consumer: { diretta: number } };
    const price = (cr.consumer.diretta * channelWtpFactor(reg, 'Ristorante')! * 0.8).toFixed(4);
    expect((await post(B, '/api/v1/commercial/catalog/items', { referenceKey: REF, status: 'active', unitPriceEur: price, channels: ['HoReCa'] })).statusCode).toBeLessThan(300);
    const pv = (await post(B, '/api/v1/commercial/campaigns/leads/preview', { district: D_, budgetEur: 20000 })).json() as { plan: { leads: number; spendEur: number }; ordersExperimental: boolean };
    expect(pv.ordersExperimental).toBe(true);
    const camp = (await post(B, '/api/v1/commercial/campaigns/leads', { district: D_, budgetEur: 20000, expectedSpendEur: pv.plan.spendEur.toFixed(2) })).json() as { clients: number; leads: number };
    expect(camp.clients).toBeGreaterThan(0);
    // prima finestra d'ordine dopo 24 h reali
    await goTo(nowH + 24.1);
    const draws = await many<{ outcome: string; units: number; probability: string | null; draw: string | null; order_id: string | null }>(pool, 'SELECT outcome, units, probability::text, draw::text, order_id FROM com_b2b_order_draws WHERE company_id = $1', [B.companyId]);
    expect(draws.length).toBe(camp.clients);
    for (const d of draws.filter((x) => x.probability)) expect(d.outcome === 'order').toBe(Number(d.draw) < Number(d.probability));
    const offers = await many<{ id: string; units: number; customer_id: string }>(pool, `SELECT id, units, customer_id FROM com_b2b_orders WHERE company_id = $1 AND status = 'offered'`, [B.companyId]);
    expect(offers.length).toBe(draws.filter((x) => x.outcome === 'order').length);
    expect(offers.length).toBeGreaterThan(0);
    // la finestra rieseguita non genera nuove estrazioni (idempotente)
    const again = await withTx(pool, async (tx) => v3522.b2bOrderWindow(tx, await v3522.loadWorldV3522(tx, worldId), B.companyId, (await one<{ w: Date }>(pool, 'SELECT max(window_at) AS w FROM com_b2b_order_draws WHERE company_id = $1', [B.companyId])).w));
    expect(again.draws).toBe(0);
    for (const o of offers) expect((await post(B, `/api/v1/commercial/b2b/offers/${o.id}/accept`, {})).statusCode).toBe(201);
    const used = await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text q FROM com_demand_consumptions WHERE company_id = $1 AND source_type = 'b2b_order'`, [B.companyId]);
    expect(Number(used.q)).toBeCloseTo(offers.reduce((a, o) => a + o.units * 5, 0), 3);
    // chiusura della finestra di aggregazione (24 h dalla prima accettazione)
    await goTo(nowH + 24.1);
    const st = await many<{ status: string; agg: string | null; sub: boolean; blocked_reason: string | null }>(pool, `SELECT status, aggregation_status AS agg, sub_pallet AS sub, blocked_reason FROM com_b2b_orders WHERE id = ANY($1::uuid[])`, [offers.map((o) => o.id)]);
    const units = offers.reduce((a, o) => a + o.units, 0);
    const dispatched = st.filter((x) => x.status === 'dispatched');
    expect(units).toBeGreaterThanOrEqual(160); // con 1.000 lead il volume della finestra supera un pallet di latte da 5 L
    if (units >= 160) {
      expect(dispatched.length).toBe(st.length);
      for (const x of dispatched) expect(x.blocked_reason).toMatch(/P0-09/);
      const recs = await many<{ amount: string; status: string; due_at: Date }>(pool, `SELECT amount_eur::text AS amount, status, due_at FROM com_receivables WHERE company_id = $1`, [B.companyId]);
      expect(recs.length).toBe(st.length);
      const gross = recs.reduce((a, r) => a + Number(r.amount), 0);
      expect(Math.abs(gross - units * Number(price))).toBeLessThan(0.01 * st.length); // arrotondamento al centesimo per ordine
      expect(Math.abs(await acct(B.companyId, '4200'))).toBeCloseTo(gross, 1);
      const cash1 = await acct(B.companyId, '1000');
      await goTo(Math.max(...recs.map((r) => (r.due_at.getTime() - epoch.getTime()) / H)) + 0.5);
      const after = await many<{ status: string; net: string }>(pool, `SELECT status, net_collected_eur::text AS net FROM com_receivables WHERE company_id = $1`, [B.companyId]);
      expect(after.every((r) => r.status === 'collected')).toBe(true);
      const net = after.reduce((a, r) => a + Number(r.net), 0);
      const comm = Number((await one<{ c: string }>(pool, 'SELECT coalesce(sum(commission_eur),0)::text c FROM com_receivables WHERE company_id = $1', [B.companyId])).c);
      expect(net).toBeCloseTo(gross - comm, 2); // commissione di canale del registro (HoReCa: nessuna voce → 0)
      void cash1;
      expect(await acct(B.companyId, '1100')).toBeCloseTo(0, 2);
    } else {
      // sotto pallet: in attesa senza penalità e senza partenza
      expect(dispatched.length).toBe(0);
      expect(st.every((x) => x.agg === 'below_pallet')).toBe(true);
    }
    void lot;
    const rec = ((await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(B.token) })).json() as { checks: Array<{ ok: boolean }> }).checks.filter((x) => !x.ok);
    expect(rec).toEqual([]);
    const view = (await app.inject({ method: 'GET', url: '/api/v1/commercial/b2b/pipeline', headers: auth(B.token) })).json() as { orderDraws: Record<string, number> };
    expect(Object.values(view.orderDraws).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(camp.clients);
    console.log('[b04] clienti', camp.clients, 'lead', camp.leads, 'ordini', offers.length, 'confezioni', units, 'esiti', JSON.stringify(view.orderDraws));
  });
});
