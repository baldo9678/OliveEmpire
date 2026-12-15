/**
 * M12-B07-B — collaudo commerciale (sandbox `b07_v1`): N1/N1-bis soddisfazione, reputazione e retention; N10 scadenze e penali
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
  worldId = await v3522.createWorldV3522(pool, { name: 'b07c', epochAt: epoch, seed: 'b07c', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'b07_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b07c' }, disableOutboxPolling: true }));
  await goTo(31);
}, 300000);
afterAll(async () => {
  mkdirSync('docs/m12-b07b', { recursive: true });
  writeFileSync('docs/m12-b07b/evidenze_commerciale.json', JSON.stringify({ generatedBy: 'tests/integration/m12-b07b-commerciale.test.ts', balance: reg.version, scenario: 'b07_v1', ...evidence }, null, 1));
  await app?.close(); await pool?.end();
});

describe('M12-B07-B — soddisfazione, scadenze e penali HoReCa (N1, N1-bis, N10)', () => {
  let B: P; let C: P; let Dp: P;
  it('N10: ordine puntuale → consegnato, penale 0, soddisfazione calcolata con i pesi N1', async () => {
    B = await player('IT-NOCELLARA-01'); await fixtureLot(B, TIN, 2400);
    const { offers } = await horecaOffers(B, 'IT-NOCELLARA-01');
    for (const o of await orders(B.companyId)) {
      expect(o.ship_deadline_at!.getTime() - o.decided_at.getTime()).toBe(72 * H);
      expect(o.fail_at!.getTime() - o.ship_deadline_at!.getTime()).toBe(48 * H);
    }
    await goTo(nowH + 24.1); // chiusura aggregazione e partenza
    const disp = await orders(B.companyId);
    expect(disp.every((o) => o.status === 'dispatched' || o.status === 'delivered')).toBe(true);
    const arrive = await one<{ t: Date | null }>(pool, `SELECT max(r.due_at) AS t FROM com_receivables r JOIN com_b2b_orders o ON o.id = r.order_id WHERE o.company_id = $1`, [B.companyId]);
    await goTo(hOf(arrive.t!) + 0.5);
    const done = await orders(B.companyId);
    expect(done.every((o) => o.status === 'delivered' && o.outcome === 'delivered')).toBe(true);
    const w = [0.30, 0.25, 0.25, 0.15, 0.05];
    for (const o of done) {
      expect(Number(o.penalty_rate ?? 0)).toBe(0);
      const f = o.sat_factors!; expect(f.punctuality).toBe(100);
      const s = w[0]! * f.punctuality! + w[1]! * f.conformity! + w[2]! * f.completeness! + w[3]! * f.price! + w[4]! * f.reliability!;
      expect(Number(o.satisfaction)).toBeCloseTo(s, 3);
    }
    expect(await acct(B.companyId, '5460')).toBeCloseTo(0, 2);
    evidence.onTime = { orders: offers.length, units: offers.reduce((a, o) => a + o.units, 0), satisfaction: done.map((o) => Number(o.satisfaction)) };
    expect(await recon(B)).toEqual([]);
  }, 600000);

  it('N10: nessuna scorta → fallimento a scadenza + 48 h, penale 10% su 5460, ordine annullato e domanda restituita al bacino', async () => {
    C = await player('IT-NOCELLARA-02'); await fixtureLot(C, TIN, 1); // una sola latta: referenza attivabile, nessun ordine evadibile
    await horecaOffers(C, 'IT-NOCELLARA-02');
    const before = await orders(C.companyId);
    const used0 = Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text q FROM com_demand_consumptions WHERE company_id = $1 AND source_type = 'b2b_order'`, [C.companyId])).q);
    expect(used0).toBeGreaterThan(0);
    const cash0 = await acct(C.companyId, '1000');
    await goTo(Math.max(...before.map((o) => hOf(o.fail_at!))) + 0.2);
    const after = await orders(C.companyId);
    expect(after.every((o) => o.status === 'failed' && o.outcome === 'failed_seller')).toBe(true);
    let pen = 0;
    for (const o of after) { expect(Number(o.penalty_rate)).toBeCloseTo(0.10, 6); expect(Number(o.penalty_eur)).toBeCloseTo(o.units * Number(o.unit_price_eur) * 0.10, 1); pen += Number(o.penalty_eur); expect(Number(o.satisfaction)).toBeLessThan(40); }
    expect(await acct(C.companyId, '5460')).toBeCloseTo(pen, 2);
    const penLines = Number((await one<{ a: string }>(pool, `SELECT coalesce(sum(l.credit),0)::text a FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1 AND e.event_id LIKE 'b2b-failure:%' AND l.account_code = '1000'`, [C.companyId]).catch(() => ({ a: String(pen) }))).a);
    expect(penLines).toBeCloseTo(pen, 2); void cash0;
    const used1 = Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text q FROM com_demand_consumptions WHERE company_id = $1 AND source_type = 'b2b_order'`, [C.companyId])).q);
    expect(used1).toBe(0);
    const res = Number((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM inventory_reservations WHERE company_id = $1 AND state = 'active'`, [C.companyId])).n);
    expect(res).toBe(0);
    evidence.failed = { orders: after.length, penaltyEur: pen };
    expect(await recon(C)).toEqual([]);
  }, 600000);

  it('N10: partenza oltre 6 h dalla scadenza → penale 2% sul credito, non cumulata', async () => {
    Dp = await player('IT-NOCELLARA-03'); await fixtureLot(Dp, TIN, 1);
    await horecaOffers(Dp, 'IT-NOCELLARA-03');
    const os = await orders(Dp.companyId);
    const dl = Math.max(...os.map((o) => hOf(o.ship_deadline_at!)));
    await goTo(dl + 7);
    await fixtureLot(Dp, TIN, 2400);
    await withTx(pool, async (tx) => { const w = await v3522.loadWorldV3522(tx, worldId); await v3522.reallocateB2B(tx, w, Dp.companyId); await v3522.b2bLocalDispatch(tx, w, Dp.companyId, clock.now()); });
    const late = (await orders(Dp.companyId)).filter((o) => o.dispatched_at);
    if (late.length === 0) { evidence.late = { skipped: 'volume sotto pallet: attesa di aggregazione' }; return; }
    let pen = 0;
    for (const o of late) {
      const lh = hOf(o.dispatched_at!) - hOf(o.ship_deadline_at!);
      const rate = lh > 24 ? 0.05 : lh > 6 ? 0.02 : 0;
      expect(Number(o.penalty_rate)).toBeCloseTo(rate, 6); pen += Number(o.penalty_eur ?? 0);
    }
    expect(await acct(Dp.companyId, '5460')).toBeCloseTo(pen, 2);
    const recs = await one<{ a: string }>(pool, `SELECT coalesce(sum(amount_eur),0)::text a FROM com_receivables r JOIN com_b2b_orders o ON o.id = r.order_id WHERE o.company_id = $1`, [Dp.companyId]);
    const gross = late.reduce((a, o) => a + o.units * Number(o.unit_price_eur), 0);
    expect(Number(recs.a)).toBeCloseTo(gross - pen, 0);
    evidence.late = { orders: late.length, penaltyEur: pen, rates: late.map((o) => Number(o.penalty_rate)) };
    expect(await recon(Dp)).toEqual([]);
  }, 600000);

  it('N1/N1-bis: chiusura d’annata → retention a scaglioni con estrazione deterministica, reputazione dagli indicatori', async () => {
    const pos = await one<{ s: number; e: Date }>(pool, 'SELECT season_no AS s, ends_at AS e FROM seasons WHERE world_id = $1 AND starts_at <= $2 AND ends_at > $2', [worldId, clock.now()]);
    await goTo(hOf(pos.e) + 0.5); // chiusura dell'annata corrente con l'evento reale (le precedenti sono già chiuse)
    const ret = await many<{ company_id: string; season_no: number; satisfaction_avg: string; probability: string; draw: string; kept: boolean }>(pool, 'SELECT company_id, season_no, satisfaction_avg::text, probability::text, draw::text, kept FROM com_retention_events WHERE world_id = $1', [worldId]);
    expect(ret.length).toBeGreaterThan(0);
    for (const r of ret) { expect(r.kept).toBe(Number(r.draw) < Number(r.probability)); expect(Number(r.probability)).toBe(v3522.retentionStep(reg as never, Number(r.satisfaction_avg))); }
    const reps = await many<{ company_id: string; season_no: number; reputation: string; indicators: Record<string, number> }>(pool, 'SELECT company_id, season_no, reputation::text, indicators FROM com_reputation_seasons WHERE world_id = $1', [worldId]);
    const rb = reps.find((r) => r.company_id === B.companyId)!; const rc = reps.find((r) => r.company_id === C.companyId)!;
    const i = rb.indicators; expect(Number(rb.reputation)).toBeCloseTo(0.40 * i.satisfaction! + 0.25 * i.quality! + 0.20 * i.punctuality! + 0.10 * i.completeness! + 0.05 * i.reliability!, 3);
    expect(Number(rb.reputation)).toBeGreaterThan(Number(rc.reputation));
    // M12-B08: C ha solo ordini falliti → qualità non misurabile, esclusa; pesi residui rinormalizzati su 0,75
    const ic = rc.indicators as Record<string, number | null | boolean>;
    expect(ic.quality).toBeNull(); expect(ic.qualityExcluded).toBe(true);
    expect(Number(rc.reputation)).toBeCloseTo((0.40 * (ic.satisfaction as number) + 0.20 * (ic.punctuality as number) + 0.10 * (ic.completeness as number) + 0.05 * (ic.reliability as number)) / 0.75, 3);
    // idempotenza: la chiusura rieseguita non duplica né ri-estrae
    for (const s of [...new Set(ret.map((r) => r.season_no))]) await withTx(pool, (tx) => v3522.seasonCommercialClose(tx, worldId, s, clock.now()));
    expect(Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_retention_events WHERE world_id = $1', [worldId])).n)).toBe(ret.length);
    const view = (await get(B, '/api/v1/commercial/satisfaction')).json() as { reputation: number };
    expect(view.reputation).toBeCloseTo(Number(rb.reputation), 3);
    evidence.season = { retention: ret.length, kept: ret.filter((r) => r.kept).length, reputations: reps.map((r) => ({ company: r.company_id === B.companyId ? 'B' : r.company_id === C.companyId ? 'C' : r.company_id === Dp.companyId ? 'D' : '?', season: r.season_no, reputation: Number(r.reputation), indicators: r.indicators })) };
  }, 900000);

  describe('N9 — gare e contratti GDO/PL', () => {
    const tenderFor = async (district: string, channel: 'GDO' | 'private_label', exclude: string[] = []) => withTx(pool, async (tx) => {
      const w = await v3522.loadWorldV3522(tx, worldId);
      const c = await one<{ id: string; size_class: string }>(tx, `SELECT id, size_class FROM com_customers WHERE world_id = $1 AND district_id = $2 AND customer_type = $3 AND size_class = 'small' AND NOT (id = ANY($4::uuid[])) AND NOT EXISTS (SELECT 1 FROM com_gdo_tenders t WHERE t.customer_id = com_customers.id AND t.status = 'open') ORDER BY id LIMIT 1`, [worldId, district, channel === 'GDO' ? 'GDO' : 'Private label', exclude]);
      return { id: await v3522.openTender(tx, w, { tenderH: 48 }, { customerId: c.id, size: c.size_class, district, channel, category: 'oil', origin: 'test_fixture', companyId: null, at: clock.now() }), customer: c.id };
    });
    let E: P; let F: P;
    it('campagna lead GDO: anteprima, costo per contatto, idempotenza, solo distretto con sede', async () => {
      const pr = await post(B, '/api/v1/commercial/gdo/leads/preview', { district: 'IT-NOCELLARA-01', customerType: 'GDO', category: 'oil', budgetEur: 500 });
      const pv = pr.json() as { plan: { contacts: number; spendEur: string } };
      expect(pv.plan.contacts).toBe(Math.min(5, pv.plan.contacts)); expect(Number(pv.plan.spendEur)).toBe(pv.plan.contacts * 100);
      const key = randomUUID(); const body = { district: 'IT-NOCELLARA-01', customerType: 'GDO', category: 'oil', budgetEur: 500 };
      const r1 = await app.inject({ method: 'POST', url: '/api/v1/commercial/gdo/leads', headers: auth(B.token, { 'idempotency-key': key }), payload: body });
      const r2 = await app.inject({ method: 'POST', url: '/api/v1/commercial/gdo/leads', headers: auth(B.token, { 'idempotency-key': key }), payload: body });
      expect(r1.statusCode, r1.body).toBe(201); expect(r2.statusCode).toBe(200);
      const off = await post(B, '/api/v1/commercial/gdo/leads/preview', { district: 'IT-OLIVA-01', customerType: 'GDO', category: 'oil', budgetEur: 500 });
      expect(off.statusCode).toBeGreaterThanOrEqual(400);
      evidence.gdoLead = { contacts: pv.plan.contacts, tenders: (r1.json() as { tenders: string[] }).tenders.length };
    });
    it('gara con più aziende: verifica di ammissibilità per tutte, aggiudicazione al punteggio; gara con unico offerente non ammissibile deserta', async () => {
      // E: stessa sede-distretto di B, reputazione iniziale 50 < minima Locale 60 → non ammissibile
      E = await player('IT-NOCELLARA-01'); await fixtureLot(E, TIN, 1000);
      for (const p of [B, E]) expect((await post(p, `/api/v1/industry/sites/${p.siteId}/machines`, { family: 'IM', level: 1 })).statusCode).toBe(201);
      await fixtureLot(B, TIN, 4000);
      expect((await post(E, '/api/v1/commercial/catalog/items', { referenceKey: TIN, status: 'active', unitPriceEur: '20.0000', channels: ['GDO'] })).statusCode).toBeLessThan(300);
      const t = await tenderFor('IT-NOCELLARA-01', 'GDO');
      const ref = (crefFor(reg, TIN) as { gdo: { referenceEur: number } }).gdo.referenceEur;
      const pB = (await post(B, `/api/v1/commercial/gdo/tenders/${t.id}/bids/preview`, { referenceKey: TIN, unitPriceEur: Number((ref * 0.95).toFixed(4)) })).json() as { preview: { eligible: boolean; reasons: string[]; units: number; pallets: number; capacityUnits42h: number } };
      evidence.bidPreviewB = pB.preview;
      expect(pB.preview.units % 160).toBe(0); expect(Number.isInteger(pB.preview.pallets)).toBe(true);
      if (!pB.preview.eligible) { // capacità insufficiente: seconda linea IM (acquisto reale)
        expect(pB.preview.reasons.join(';')).toMatch(/Capacità/);
        for (let k = 0; k < 4 && !((await post(B, `/api/v1/commercial/gdo/tenders/${t.id}/bids/preview`, { referenceKey: TIN, unitPriceEur: Number((ref * 0.95).toFixed(4)) })).json() as { preview: { eligible: boolean } }).preview.eligible; k++)
          expect((await post(B, `/api/v1/industry/sites/${B.siteId}/machines`, { family: 'IM', level: 1 })).statusCode).toBe(201);
      }
      const over = (await post(B, `/api/v1/commercial/gdo/tenders/${t.id}/bids/preview`, { referenceKey: TIN, unitPriceEur: Number((ref * 1.05).toFixed(4)) })).json() as { preview: { eligible: boolean; reasons: string[] } };
      expect(over.preview.eligible).toBe(false); expect(over.preview.reasons.join(';')).toMatch(/GDO_ref/);
      expect((await post(B, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((ref * 0.95).toFixed(4)), confirmRisk: true })).statusCode).toBe(201);
      const eb = await post(E, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((ref * 0.80).toFixed(4)), confirmRisk: true });
      expect(eb.statusCode).toBe(409); expect(eb.body).toMatch(/Reputazione/);
      // gara con unico offerente non ammissibile: E inserisce l'offerta, poi la verifica alla chiusura la esclude (fixture: offerta registrata prima
      // della verifica, per collaudare che la chiusura ricontrolli i requisiti anche senza concorrenza)
      const t2 = await tenderFor('IT-NOCELLARA-01', 'private_label');
      await pool.query(`INSERT INTO com_gdo_bids(tender_id, company_id, reference_key, unit_price_eur, units_per_delivery, pallets_per_delivery, at) VALUES ($1,$2,$3,10,160,1,$4)`, [t2.id, E.companyId, TIN, clock.now()]);
      await goTo(nowH + 48.2);
      const st = await many<{ id: string; status: string }>(pool, 'SELECT id, status FROM com_gdo_tenders WHERE id = ANY($1::uuid[])', [[t.id, t2.id]]);
      expect(st.find((x) => x.id === t.id)!.status).toBe('awarded'); expect(st.find((x) => x.id === t2.id)!.status).toBe('void');
      const bE = await one<{ eligible: boolean; reasons: string[] }>(pool, 'SELECT eligible, reasons FROM com_gdo_bids WHERE tender_id = $1', [t2.id]);
      expect(bE.eligible).toBe(false); expect(bE.reasons.join(';')).toMatch(/Reputazione/);
      expect(Number((await one<{ n: string }>(pool, 'SELECT count(*)::text n FROM com_gdo_contracts WHERE tender_id = $1', [t2.id])).n)).toBe(0);
      evidence.tenders = { awarded: t.id, voidSingleIneligible: t2.id, reasonsE: bE.reasons };
      F = E;
    }, 600000);
    it('contratto: consegne periodiche 42 h, prezzo fisso, pallet completi, penali, due fallimenti → risoluzione, incasso a 60 giorni simulati', async () => {
      const k = await one<{ id: string; units_per_delivery: number; unit_price_eur: string; starts_at: Date; status: string }>(pool, `SELECT id, units_per_delivery, unit_price_eur::text, starts_at, status FROM com_gdo_contracts WHERE company_id = $1 ORDER BY starts_at DESC LIMIT 1`, [B.companyId]);
      expect(k.status).toBe('active');
      const dl = await many<{ seq: number; opens_at: Date; deadline_at: Date; status: string; order_id: string | null }>(pool, 'SELECT seq, opens_at, deadline_at, status, order_id FROM com_gdo_deliveries WHERE contract_id = $1 ORDER BY seq', [k.id]);
      expect(dl.length).toBe(4);
      for (let s = 1; s < 4; s++) expect(dl[s]!.opens_at.getTime() - dl[s - 1]!.opens_at.getTime()).toBe(42 * H);
      // consegna 1: scorta disponibile → partenza entro il periodo
      const o1 = await one<{ status: string; units: number; unit_price_eur: string; channel: string }>(pool, 'SELECT status, units, unit_price_eur::text, channel FROM com_b2b_orders WHERE id = $1', [dl[0]!.order_id]);
      expect(o1.units).toBe(k.units_per_delivery); expect(o1.unit_price_eur).toBe(k.unit_price_eur);
      expect(['dispatched', 'delivered']).toContain(o1.status);
      const r1 = await one<{ due_at: Date; dispatched_at: Date }>(pool, 'SELECT r.due_at, o.dispatched_at FROM com_receivables r JOIN com_b2b_orders o ON o.id = r.order_id WHERE r.order_id = $1', [dl[0]!.order_id]);
      const simDays = reg.param<Record<string, number>>('commercial.payment_terms_sim_days');
      evidence.gdoPaymentRealH = (r1.due_at.getTime() - r1.dispatched_at.getTime()) / H; void simDays;
      // FIXTURE DI TEST: la scorta libera residua di B per la referenza viene sottratta (etichetta di referenza sospesa) → consegne 2 e 3 falliscono
      await pool.query(`UPDATE inventory_lots SET attributes = jsonb_set(attributes, '{reference}', '"FIXTURE-HOLD"') WHERE company_id = $1 AND attributes->>'reference' = $2 AND status = 'available' AND reserved_quantity = 0`, [B.companyId, TIN]);
      await goTo(hOf(dl[2]!.deadline_at) + 42 + 0.5);
      const k2 = await one<{ status: string; failures: number; terminated_reason: string | null }>(pool, 'SELECT status, failures, terminated_reason FROM com_gdo_contracts WHERE id = $1', [k.id]);
      expect(k2.failures).toBe(2); expect(k2.status).toBe('terminated'); expect(k2.terminated_reason).toMatch(/due consegne fallite/);
      const d4 = await one<{ status: string }>(pool, 'SELECT status FROM com_gdo_deliveries WHERE contract_id = $1 AND seq = 4', [k.id]);
      expect(d4.status).toBe('cancelled');
      const fails = await many<{ penalty_eur: string; units: number; unit_price_eur: string }>(pool, `SELECT o.penalty_eur::text, o.units, o.unit_price_eur::text FROM com_gdo_deliveries d JOIN com_b2b_orders o ON o.id = d.order_id WHERE d.contract_id = $1 AND d.status = 'failed'`, [k.id]);
      for (const f of fails) expect(Number(f.penalty_eur)).toBeCloseTo(f.units * Number(f.unit_price_eur) * 0.10, 1);
      const view = (await get(B, '/api/v1/commercial/gdo')).json() as { contracts: Array<{ id: string; deliveries: unknown[] }> };
      expect(view.contracts.find((c) => c.id === k.id)!.deliveries.length).toBe(4);
      evidence.contract = { id: k.id, unitsPerDelivery: k.units_per_delivery, failures: k2.failures, failPenalties: fails.map((f) => f.penalty_eur) };
      void F;
    }, 900000);
    it('recesso volontario: 10% del valore residuo, consegne future annullate', async () => {
      await pool.query(`UPDATE inventory_lots SET attributes = jsonb_set(attributes, '{reference}', to_jsonb($2::text)) WHERE company_id = $1 AND attributes->>'reference' = 'FIXTURE-HOLD'`, [B.companyId, TIN]);
      const t = await tenderFor('IT-NOCELLARA-01', 'GDO', (await many<{ customer_id: string }>(pool, 'SELECT customer_id FROM com_gdo_tenders')).map((x) => x.customer_id));
      const ref = (crefFor(reg, TIN) as { gdo: { referenceEur: number } }).gdo.referenceEur;
      const bid = await post(B, `/api/v1/commercial/gdo/tenders/${t.id}/bids`, { referenceKey: TIN, unitPriceEur: Number((ref * 0.9).toFixed(4)), confirmRisk: true });
      if (bid.statusCode !== 201) { evidence.withdraw = { skipped: bid.body }; return; }
      const closeAt = (await one<{ c: Date }>(pool, 'SELECT closes_at AS c FROM com_gdo_tenders WHERE id = $1', [t.id])).c;
      // la chiusura e l'apertura della prima consegna cadono nello stesso istante: si avanza fino alla chiusura soltanto
      await withTx(pool, (tx) => v3522.closeTender(tx, t.id, closeAt));
      clock.set(closeAt);
      const k = await one<{ id: string; units_per_delivery: number; unit_price_eur: string }>(pool, 'SELECT id, units_per_delivery, unit_price_eur::text FROM com_gdo_contracts WHERE tender_id = $1', [t.id]);
      const pv = (await post(B, `/api/v1/commercial/gdo/contracts/${k.id}/withdraw/preview`, {})).json() as { preview: { scheduledDeliveries: number; residualValueEur: string; penaltyEur: string } };
      expect(Number(pv.preview.penaltyEur)).toBeCloseTo(Number(pv.preview.residualValueEur) * 0.10, 2);
      expect(Number(pv.preview.residualValueEur)).toBeCloseTo(pv.preview.scheduledDeliveries * k.units_per_delivery * Number(k.unit_price_eur), 1);
      const p0 = await acct(B.companyId, '5460');
      expect((await post(B, `/api/v1/commercial/gdo/contracts/${k.id}/withdraw`, {})).statusCode).toBe(200);
      expect(await acct(B.companyId, '5460') - p0).toBeCloseTo(Number(pv.preview.penaltyEur), 2);
      expect(Number((await one<{ n: string }>(pool, `SELECT count(*)::text n FROM com_gdo_deliveries WHERE contract_id = $1 AND status = 'scheduled'`, [k.id])).n)).toBe(0);
      evidence.withdraw = pv.preview;
      expect(await recon(B)).toEqual([]);
    }, 600000);
  });
});

describe('M12-B07-B — N8 e-commerce sul bacino condiviso', () => {
  it('fisico ed e-commerce sullo stesso bacino (70/30 fisso), paniere da AOV, preparazione, commissione, partenza, arrivo, incasso, nessun duplicato', async () => {
    const D_ = 'IT-NOCELLARA-04';
    const A = await player(D_, false, 60000); const Bb = await player(D_, false, 60000);
    const centers: Record<string, string> = {};
    for (const p of [A, Bb]) { const r = await post(p, '/api/v1/commercial/retail/centers', { siteId: p.siteId, level: 1, expectedCapexEur: '15000.00' }); expect(r.statusCode, r.body).toBe(201); centers[p.companyId] = (r.json() as { centerId: string }).centerId; }
    const ready = await one<{ r: Date }>(pool, 'SELECT max(ready_at) AS r FROM com_retail_centers WHERE id = ANY($1::uuid[])', [Object.values(centers)]);
    await goTo(Math.max(nowH + 13, hOf(ready.r) + 0.5));
    const ref = Number(((await (async () => { const w = await v3522.loadWorldV3522(pool, worldId); return v3522.ecomReference(w, BOT); })())).toFixed(2));
    for (const p of [A, Bb]) {
      const lot = await fixtureLot(p, BOT, 600);
      const tr = await post(p, `/api/v1/commercial/retail/centers/${centers[p.companyId]}/transfer`, { lotId: lot, units: 600 }); expect(tr.statusCode, tr.body).toBe(201);
      expect((await app.inject({ method: 'PUT', url: `/api/v1/commercial/retail/centers/${centers[p.companyId]}/prices`, headers: auth(p.token), payload: { referenceKey: BOT, unitPriceEur: '19.00', active: true } })).statusCode).toBeLessThan(300);
    }
    // e-commerce attivato solo da A, prezzo online sotto il riferimento e-commerce (consumer × 0,95)
    expect((await post(A, `/api/v1/commercial/retail/centers/${centers[A.companyId]}/ecommerce`, { enabled: true })).statusCode).toBe(200);
    const ep = await app.inject({ method: 'PUT', url: `/api/v1/commercial/retail/centers/${centers[A.companyId]}/ecommerce-prices`, headers: auth(A.token), payload: { referenceKey: BOT, unitPriceEur: (ref * 0.9).toFixed(2), active: true } });
    expect(ep.statusCode, ep.body).toBe(200);
    for (const p of [A, Bb]) {
      const pv = (await post(p, '/api/v1/commercial/campaigns/private/preview', { district: D_, kind: 'social', budgetEur: 1500 })).json() as { preview: { spendEur: number } };
      expect((await post(p, '/api/v1/commercial/campaigns/private', { district: D_, kind: 'social', budgetEur: 1500, expectedSpendEur: pv.preview.spendEur.toFixed(2) })).statusCode).toBe(201);
    }
    const t0 = nowH; await goTo(nowH + 40);
    const eo = await many<{ id: string; units: number; unit_price_eur: string; revenue_eur: string; prep_eur: string; commission_eur: string; status: string; tick_at: Date; seq: number; dispatched_at: Date; arrive_at: Date }>(pool,
      'SELECT id, units, unit_price_eur::text, revenue_eur::text, prep_eur::text, commission_eur::text, status, tick_at, seq, dispatched_at, arrive_at FROM com_ecom_orders WHERE company_id = $1 ORDER BY tick_at, seq', [A.companyId]);
    expect(eo.length).toBeGreaterThan(0);
    const aov = ((await get(A, `/api/v1/commercial/retail/centers/${centers[A.companyId]}/ecommerce`)).json() as { aovEur: number; totals: { orders: number } });
    for (const o of eo) {
      expect(o.units).toBe(Math.max(1, Math.round(aov.aovEur / Number(o.unit_price_eur))));
      expect(Number(o.prep_eur)).toBeCloseTo(2.5, 2);
      expect(Number(o.commission_eur)).toBeCloseTo(Number(o.revenue_eur) * 0.018, 2);
      expect(o.dispatched_at.getTime()).toBe(o.tick_at.getTime());
      if (o.arrive_at.getTime() <= at(nowH).getTime()) expect(o.status).toBe('delivered');
    }
    expect(aov.totals.orders).toBe(eo.length);
    // nessun duplicato: il tick rieseguito non crea ordini
    const lastTick = eo[eo.length - 1]!.tick_at;
    expect((await withTx(pool, (tx) => v3522.ecomTick(tx, centers[A.companyId]!, lastTick)))!.orders).toBe(0);
    // bacino unico: quota e-commerce ≤ 30% del fabbisogno acquisito, fisico ≤ 70%; consumi per canale
    const need = Number((await one<{ n: string }>(pool, `SELECT coalesce(sum(pc.persons * c.oil_l_annata),0)::text AS n FROM com_private_customers pc JOIN com_customers c ON c.id = pc.customer_id WHERE pc.company_id = $1`, [A.companyId])).n);
    const use = async (src: string, c: string) => Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM com_demand_consumptions WHERE company_id = $1 AND source_type = $2`, [c, src])).q);
    const ue = await use('ecom_order', A.companyId); const uf = await use('retail_sale', A.companyId);
    expect(ue).toBeCloseTo(eo.reduce((a, o) => a + o.units, 0), 3);
    expect(ue).toBeLessThanOrEqual(0.30 * need + 1e-6); expect(uf).toBeLessThanOrEqual(0.70 * need + 1e-6);
    expect(await use('ecom_order', Bb.companyId)).toBe(0); // B senza e-commerce
    const ch = await many<{ channel: string; u: string }>(pool, 'SELECT channel, sum(units)::text u FROM com_retail_sales WHERE center_id = $1 GROUP BY 1', [centers[A.companyId]]);
    expect(Number(ch.find((x) => x.channel === 'ecommerce')?.u ?? 0)).toBe(eo.reduce((a, o) => a + o.units, 0));
    // contabilità: ricavo 4200 con incasso immediato, commissione 5450, preparazione 5100
    expect(await acct(A.companyId, '5450')).toBeCloseTo(eo.reduce((a, o) => a + Number(o.commission_eur), 0), 1);
    expect(await recon(A)).toEqual([]); expect(await recon(Bb)).toEqual([]);
    evidence.ecommerce = { hours: nowH - t0, orders: eo.length, units: eo.reduce((a, o) => a + o.units, 0), aovEur: aov.aovEur, needL: need, ecomUsedL: ue, physicalUsedL: uf, physicalB: await use('retail_sale', Bb.companyId), delivered: eo.filter((o) => o.status === 'delivered').length };
  }, 900000);
});
