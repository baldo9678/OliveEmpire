/**
 * M12-B08 — collaudo commerciale MULTIPLAYER (sandbox `b07_v1`): più aziende nello stesso distretto in concorrenza sugli stessi
 * bacini (HoReCa, privati fisico/e-commerce) e sulla stessa gara GDO; invarianti di conservazione della domanda, unicità
 * delle gare e dei contratti, tetti NPC mai superati. Basato sugli helper di m12-b07b-commerciale.
 * Riferimento originario: M12-B07-B — collaudo commerciale (sandbox `b07_v1`): N1/N1-bis soddisfazione, reputazione e retention; N10 scadenze e penali
 * HoReCa (puntuale, in ritardo, fallito); N8 e-commerce sul bacino condiviso; N9 gare e contratti GDO/PL.
 * FIXTURE DI TEST dichiarate: apporto di capitale, lotti confezionati inseriti direttamente, ufficio di livello 3 (come in B04),
 * apertura diretta di gare GDO per clienti del mondo (`origin = 'test_fixture'`: sostituisce la sola estrazione di conversione della
 * campagna lead GDO, che resta testata a parte). Sedi, macchine, catalogo, campagne, accettazioni, offerte e recessi passano dalle API.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { crefFor, channelWtpFactor } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
const hOf = (d: Date) => (d.getTime() - epoch.getTime()) / H;
let nowH = 0.25;
const goTo = async (h: number) => { for (let i = 0; i < 8000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b07c', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; for (const p of players) if (p.email) await relogin(p); };
const players: P[] = [];
type P = { token: string; companyId: string; siteId: string; email?: string };
const relogin = async (p: P) => { p.token = ((await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: p.email, password: 'password-sicura-123' } })).json() as { token: string }).token; };
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const recon = async (p: P) => ((await get(p, '/api/v1/finance/reconciliation')).json() as { checks: Array<{ ok: boolean; name?: string }> }).checks.filter((x) => !x.ok);
const TIN = 'Nocellara|IM|olio GDO|IM|PK07'; const BOT = 'Nocellara|IM|olio GDO|IM|PK06';
const evidence: Record<string, unknown> = {};

async function player(district: string, office3 = true, cash = 80000): Promise<P> {
  const email = uniqueEmail('b07c');
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: 'password-sicura-123', displayName: 'B07C', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B07C ${randomUUID().slice(0, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { token: r.token, companyId, siteId: '', email }; players.push(p);
  const s = await post(p, '/api/v1/industry/sites/rent', { districtId: district, level: 1 }); expect(s.statusCode, s.body).toBe(201);
  p.siteId = (s.json() as { siteId: string }).siteId;
  if (office3) await pool.query('UPDATE ind_sites SET production_level = 3, warehouse_level = 3, office_level = 3 WHERE id = $1', [p.siteId]); // FIXTURE DI TEST (come B04)
  await withTx(pool, (tx) => postEntry(tx, { companyId, eventId: `test-fixture:cash:${companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: cash.toFixed(2) }, { accountCode: '3000', credit: cash.toFixed(2) }] }));
  return p;
}
async function fixtureLot(p: P, ref: string, units: number): Promise<string> {
  const fmt = ref.endsWith('PK07') ? { id: 'PK07', net: 5 } : { id: 'PK06', net: 1 };
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, p.siteId); const L = units * fmt.net; const v = (L * 9).toFixed(2);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','l',$4,$5,90,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [worldId, p.companyId, loc, L, v, clock.now(), JSON.stringify({ reference: ref, formatId: fmt.id, netPerUnit: fmt.net, units, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,90,$7)`, [worldId, p.companyId, `test-fixture:lot:${id}`, id, L, v, clock.now()]);
    await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto confezionato', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    return id;
  });
}
async function horecaOffers(p: P, district: string, priceFactor = 0.8) {
  const cr = crefFor(reg, TIN) as { consumer: { diretta: number } };
  const price = (cr.consumer.diretta * channelWtpFactor(reg, 'Ristorante')! * priceFactor).toFixed(4);
  const ci = await post(p, '/api/v1/commercial/catalog/items', { referenceKey: TIN, status: 'active', unitPriceEur: price, channels: ['HoReCa', 'GDO', 'private_label'] }); expect(ci.statusCode, ci.body).toBeLessThan(300);
  const pv = (await post(p, '/api/v1/commercial/campaigns/leads/preview', { district, budgetEur: 20000 })).json() as { plan: { spendEur: number } };
  const camp = (await post(p, '/api/v1/commercial/campaigns/leads', { district, budgetEur: 20000, expectedSpendEur: pv.plan.spendEur.toFixed(2) })).json() as { clients: number };
  expect(camp.clients).toBeGreaterThan(0);
  await goTo(nowH + 24.1);
  const offers = await many<{ id: string; units: number }>(pool, `SELECT id, units FROM com_b2b_orders WHERE company_id = $1 AND status = 'offered'`, [p.companyId]);
  expect(offers.length).toBeGreaterThan(0);
  for (const o of offers) expect((await post(p, `/api/v1/commercial/b2b/offers/${o.id}/accept`, {})).statusCode).toBe(201);
  return { offers, price: Number(price) };
}
type Ord = { id: string; status: string; outcome: string | null; decided_at: Date; ship_deadline_at: Date | null; fail_at: Date | null; dispatched_at: Date | null; late_h: string | null; penalty_rate: string | null; penalty_eur: string | null; satisfaction: string | null; sat_factors: Record<string, number> | null; units: number; unit_price_eur: string };
const orders = (c: string) => many<Ord>(pool, `SELECT id, status, outcome, decided_at, ship_deadline_at, fail_at, dispatched_at, late_h::text, penalty_rate::text, penalty_eur::text, satisfaction::text, sat_factors, units, unit_price_eur::text FROM com_b2b_orders WHERE company_id = $1 AND contract_delivery_id IS NULL AND ship_deadline_at IS NOT NULL ORDER BY id`, [c]);

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b08m', epochAt: epoch, seed: 'b08m', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'b07_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b08m' }, disableOutboxPolling: true }));
  await goTo(31);
}, 300000);
afterAll(async () => {
  mkdirSync('docs/m12-b08', { recursive: true });
  writeFileSync('docs/m12-b08/evidenze_multiplayer.json', JSON.stringify({ generatedBy: 'tests/integration/m12-b08-multiplayer.test.ts', balance: reg.version, scenario: 'b07_v1', ...evidence }, null, 1));
  await app?.close(); await pool?.end();
});


const conservation = async () => many<{ customer_id: string; season_no: number; need: string; used: string; left: string }>(pool, `
  SELECT s.customer_id, s.season_no, (coalesce(c.oil_l_annata,0) * c.headcount)::text AS need,
         coalesce((SELECT sum(d.quantity) FROM com_demand_consumptions d WHERE d.customer_id = s.customer_id AND d.season_no = s.season_no AND d.product = 'oil'), 0)::text AS used,
         s.oil_l_remaining::text AS left
    FROM com_customer_season s JOIN com_customers c ON c.id = s.customer_id WHERE c.world_id = $1`, [worldId]);

describe('M12-B08 — concorrenza commerciale fra aziende dello stesso distretto', () => {
  const D_ = 'IT-NOCELLARA-01';
  let A: P; let B: P; let C: P;
  it('HoReCa: tre aziende sullo stesso bacino; nessun cliente servito oltre il fabbisogno, conservazione per cliente e annata', async () => {
    A = await player(D_); B = await player(D_); C = await player(D_);
    for (const p of [A, B, C]) await fixtureLot(p, TIN, 2400);
    // campagne simultanee sullo stesso distretto (stessa ora)
    const cr = crefFor(reg, TIN) as { consumer: { diretta: number } };
    const price = (cr.consumer.diretta * channelWtpFactor(reg, 'Ristorante')! * 0.8).toFixed(4);
    for (const p of [A, B, C]) expect((await post(p, '/api/v1/commercial/catalog/items', { referenceKey: TIN, status: 'active', unitPriceEur: price, channels: ['HoReCa', 'GDO'] })).statusCode).toBeLessThan(300);
    const runs = await Promise.all([A, B, C].map(async (p) => { const pv = (await post(p, '/api/v1/commercial/campaigns/leads/preview', { district: D_, budgetEur: 20000 })).json() as { plan: { spendEur: number } };
      return post(p, '/api/v1/commercial/campaigns/leads', { district: D_, budgetEur: 20000, expectedSpendEur: pv.plan.spendEur.toFixed(2) }); }));
    for (const r of runs) expect(r.statusCode, r.body).toBe(201);
    await goTo(nowH + 24.1);
    const offers = await many<{ id: string; company_id: string }>(pool, `SELECT id, company_id FROM com_b2b_orders WHERE world_id = $1 AND status = 'offered' AND company_id = ANY($2::uuid[])`, [worldId, [A.companyId, B.companyId, C.companyId]]);
    const byCo = (c: string) => offers.filter((o) => o.company_id === c).length;
    evidence.horecaOffers = { A: byCo(A.companyId), B: byCo(B.companyId), C: byCo(C.companyId) };
    // accettazioni concorrenti di tutte le offerte
    await Promise.all(offers.map((o) => { const p = [A, B, C].find((x) => x.companyId === o.company_id)!; return post(p, `/api/v1/commercial/b2b/offers/${o.id}/accept`, {}); }));
    await goTo(nowH + 24.1);
    const cons = await conservation();
    for (const r of cons) { expect(Number(r.left)).toBeGreaterThanOrEqual(0); expect(Number(r.used) + Number(r.left)).toBeCloseTo(Number(r.need), 3); }
    // un cliente non riceve dalla stessa azienda due commesse sovrapposte oltre il fabbisogno: già garantito dalla conservazione
    const shared = await many<{ customer_id: string; n: string }>(pool, `SELECT customer_id, count(DISTINCT company_id)::text n FROM com_b2b_orders WHERE world_id = $1 AND status <> 'offered' GROUP BY 1 HAVING count(DISTINCT company_id) > 1`, [worldId]);
    evidence.horecaSharedCustomers = shared.length;
    evidence.horecaConservationRows = cons.length;
    for (const p of [A, B, C]) expect(await recon(p)).toEqual([]);
  }, 900000);

  it('GDO: due aziende ammissibili sulla stessa gara, offerte concorrenti, vince il punteggio più alto; una sola gara aperta e un solo contratto per cliente', async () => {
    // FIXTURE DI TEST dichiarata: reputazione d'annata di B e C sopra la minima della fascia Locale (60), al posto di un'annata intera di consegne
    for (const [p, rep] of [[B, 80], [C, 70]] as const) await pool.query(`INSERT INTO com_reputation_seasons(world_id, company_id, season_no, orders, indicators, reputation, at) VALUES ($1,$2,0,1,'{"fixture":true}',$3,$4)`, [worldId, p.companyId, rep, clock.now()]);
    for (const p of [B, C]) { expect((await post(p, `/api/v1/industry/sites/${p.siteId}/machines`, { family: 'IM', level: 1 })).statusCode).toBe(201); await fixtureLot(p, TIN, 2000); }
    const t = await withTx(pool, async (tx) => {
      const w = await v3522.loadWorldV3522(tx, worldId);
      const c = await one<{ id: string; size_class: string }>(tx, `SELECT id, size_class FROM com_customers WHERE world_id = $1 AND district_id = $2 AND customer_type = 'GDO' AND size_class = 'small' ORDER BY id LIMIT 1`, [worldId, D_]);
      const id = await v3522.openTender(tx, w, { tenderH: 48 }, { customerId: c.id, size: c.size_class, district: D_, channel: 'GDO', category: 'oil', origin: 'test_fixture', companyId: null, at: clock.now() });
      // una seconda gara aperta sullo stesso cliente è impossibile (indice unico)
      await expect(tx.query('SAVEPOINT s; ' + `INSERT INTO com_gdo_tenders(world_id, district_id, customer_id, channel, category, annual_need, tier, min_reputation, duration_annate, opens_at, closes_at, season_no, origin) SELECT world_id, district_id, customer_id, channel, category, annual_need, tier, min_reputation, duration_annate, opens_at, closes_at, season_no, origin FROM com_gdo_tenders WHERE id = '${id}'`)).rejects.toThrow();
      await tx.query('ROLLBACK TO SAVEPOINT s');
      return id;
    });
    const ref = (crefFor(reg, TIN) as { gdo: { referenceEur: number } }).gdo.referenceEur;
    const bids = await Promise.all([[B, 0.95], [C, 0.90]].map(([p, f]) => post(p as P, `/api/v1/commercial/gdo/tenders/${t}/bids`, { referenceKey: TIN, unitPriceEur: Number((ref * (f as number)).toFixed(4)), confirmRisk: true })));
    for (const b of bids) expect(b.statusCode, b.body).toBe(201);
    // offerta ripetuta della stessa azienda: sostituisce, non duplica
    expect((await post(C, `/api/v1/commercial/gdo/tenders/${t}/bids`, { referenceKey: TIN, unitPriceEur: Number((ref * 0.92).toFixed(4)), confirmRisk: true })).statusCode).toBe(201);
    expect(Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_gdo_bids WHERE tender_id = $1', [t])).n)).toBe(2);
    await goTo(nowH + 48.2);
    const sc = await many<{ company_id: string; score: string; components: Record<string, number>; eligible: boolean }>(pool, 'SELECT company_id, score::text, components, eligible FROM com_gdo_bids WHERE tender_id = $1', [t]);
    expect(sc.every((x) => x.eligible)).toBe(true);
    for (const x of sc) { const c = x.components; expect(Number(x.score)).toBeCloseTo(0.40 * c.price! + 0.25 * c.quality! + 0.20 * c.reputation! + 0.10 * c.capacity! + 0.05 * c.solidity!, 3); }
    const best = sc.reduce((a, b) => (Number(b.score) > Number(a.score) ? b : a));
    const k = await many<{ company_id: string }>(pool, 'SELECT company_id FROM com_gdo_contracts WHERE tender_id = $1', [t]);
    expect(k.map((x) => x.company_id)).toEqual([best.company_id]);
    evidence.gdoTender = sc.map((x) => ({ company: x.company_id === B.companyId ? 'B' : 'C', score: Number(x.score), components: x.components }));
    // conservazione anche con le consegne contrattuali
    for (const r of await conservation()) expect(Number(r.used) + Number(r.left)).toBeCloseTo(Number(r.need), 3);
  }, 900000);

  it('privati: due centri con e-commerce sullo stesso bacino; quote fisica/e-commerce rispettate per azienda e conservazione per cliente', async () => {
    const D2 = 'IT-NOCELLARA-04';
    const X = await player(D2, false, 60000); const Y = await player(D2, false, 60000);
    const centers: Record<string, string> = {};
    for (const p of [X, Y]) { const r = await post(p, '/api/v1/commercial/retail/centers', { siteId: p.siteId, level: 1, expectedCapexEur: '15000.00' }); expect(r.statusCode, r.body).toBe(201); centers[p.companyId] = (r.json() as { centerId: string }).centerId; }
    const ready = await one<{ r: Date }>(pool, 'SELECT max(ready_at) AS r FROM com_retail_centers WHERE id = ANY($1::uuid[])', [Object.values(centers)]);
    await goTo(Math.max(nowH + 13, hOf(ready.r) + 0.5));
    const eref = await (async () => { const w = await v3522.loadWorldV3522(pool, worldId); return v3522.ecomReference(w, BOT); })();
    for (const p of [X, Y]) {
      const lot = await fixtureLot(p, BOT, 600);
      const tr = await post(p, `/api/v1/commercial/retail/centers/${centers[p.companyId]}/transfer`, { lotId: lot, units: 600 }); expect(tr.statusCode, tr.body).toBe(201);
      expect((await app.inject({ method: 'PUT', url: `/api/v1/commercial/retail/centers/${centers[p.companyId]}/prices`, headers: auth(p.token), payload: { referenceKey: BOT, unitPriceEur: '19.00', active: true } })).statusCode).toBeLessThan(300);
      expect((await post(p, `/api/v1/commercial/retail/centers/${centers[p.companyId]}/ecommerce`, { enabled: true })).statusCode).toBe(200);
      expect((await app.inject({ method: 'PUT', url: `/api/v1/commercial/retail/centers/${centers[p.companyId]}/ecommerce-prices`, headers: auth(p.token), payload: { referenceKey: BOT, unitPriceEur: (Number(eref) * 0.9).toFixed(2), active: true } })).statusCode).toBe(200);
      const pv = (await post(p, '/api/v1/commercial/campaigns/private/preview', { district: D2, kind: 'social', budgetEur: 1500 })).json() as { preview: { spendEur: number } };
      expect((await post(p, '/api/v1/commercial/campaigns/private', { district: D2, kind: 'social', budgetEur: 1500, expectedSpendEur: pv.preview.spendEur.toFixed(2) })).statusCode).toBe(201);
    }
    await goTo(nowH + 30);
    const use = async (src: string, c: string) => Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM com_demand_consumptions WHERE company_id = $1 AND source_type = $2`, [c, src])).q);
    const out: Record<string, unknown> = {};
    for (const [n, p] of [['X', X], ['Y', Y]] as const) {
      const need = Number((await one<{ n: string }>(pool, `SELECT coalesce(sum(pc.persons * c.oil_l_annata),0)::text AS n FROM com_private_customers pc JOIN com_customers c ON c.id = pc.customer_id WHERE pc.company_id = $1`, [p.companyId])).n);
      const e = await use('ecom_order', p.companyId); const f = await use('retail_sale', p.companyId);
      expect(e).toBeLessThanOrEqual(0.30 * need + 1e-6); expect(f).toBeLessThanOrEqual(0.70 * need + 1e-6);
      out[n] = { needL: need, ecomL: e, physicalL: f };
      expect(await recon(p)).toEqual([]);
    }
    for (const r of await conservation()) { expect(Number(r.left)).toBeGreaterThanOrEqual(0); expect(Number(r.used) + Number(r.left)).toBeCloseTo(Number(r.need), 3); }
    // bacino finito: le persone acquisite da tutte le aziende non superano la popolazione del cliente
    const over = await many<{ customer_id: string; p: string; h: string }>(pool, `SELECT pc.customer_id, sum(pc.persons)::text p, max(c.headcount)::text h FROM com_private_customers pc JOIN com_customers c ON c.id = pc.customer_id WHERE c.world_id = $1 GROUP BY 1 HAVING sum(pc.persons) > max(c.headcount)`, [worldId]);
    out.overAcquired = over.length; out.acquiredBy = await many(pool, `SELECT pc.company_id = $1::uuid AS x, sum(pc.persons)::text persons FROM com_private_customers pc JOIN com_customers c ON c.id = pc.customer_id WHERE c.district_id = $2 GROUP BY 1`, [X.companyId, D2]);
    evidence.privati = out;
    expect(over).toEqual([]);
  }, 900000);

  it('tetti NPC del distretto mai superati e nessun residuo negativo nel mondo', async () => {
    const caps = await many<{ c: string; a: string }>(pool, 'SELECT cap_kg::text c, allocated_kg::text a FROM alpha_npc_district_caps WHERE world_id = $1', [worldId]);
    for (const x of caps) expect(Number(x.a)).toBeLessThanOrEqual(Number(x.c) + 1e-6);
    const neg = await many(pool, `SELECT 1 FROM inventory_lots WHERE world_id = $1 AND (quantity < 0 OR reserved_quantity < 0 OR reserved_quantity > quantity + 1e-9)`, [worldId]);
    expect(neg).toEqual([]);
    evidence.caps = caps.length;
  });
});
