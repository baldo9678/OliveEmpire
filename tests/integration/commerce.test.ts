import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '@olive/api/src/app';
import {
  cancelOrder, demandUpdate, drainDue, many, npcDecision, one, postEntry, reconcile, seasonHandlers, simulationHandlers, withTx, type Pool,
} from '@olive/database';
import { awarenessAfter, commercialMinutes, palletPrice, regionDistanceKm, type VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let n = 0;
interface Player { token: string; userId: string; companyId: string }
let A: Player; let B: Player; let C: Player;

const t = (days: number) => new Date(epoch.getTime() + days * DAY);
async function advanceTo(at: Date) {
  clock.set(at);
  const r = await drainDue(pool, handlers, { workerId: 'w', now: at, leaseSeconds: 300, maxEvents: 100_000 });
  expect(r.results.dead).toBe(0);
}
const call = (p: Player, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
  built.app.inject({ method, url, headers: auth(p.token, method === 'GET' ? {} : { 'idempotency-key': `com-${++n}-key` }), payload: payload as object });
const bal = async (companyId: string, code: string) =>
  Number((await one<{ balance: string }>(pool, 'SELECT balance FROM accounts WHERE company_id = $1 AND code = $2', [companyId, code])).balance);

async function newPlayer(name: string, region: string): Promise<Player> {
  const p = await registerAndLogin(built.app, name);
  const c = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(p.token, { 'idempotency-key': `co-${name}-0001` }), payload: { name, regionCode: region } });
  expect(c.statusCode, c.body).toBe(201);
  return { ...p, companyId: c.json().id };
}
async function facilityOf(p: Player) { return (await call(p, 'GET', '/api/v1/facilities')).json().facilities[0]; }
interface Lot { id: string; productCode: string; categoryCode: string | null; quantityKg: string; reservedKg: string; bookValue: string; quality: number; attributes: Record<string, unknown>; locationType: string }
/** v3.5.3 §13: trasporto commerciale a carico del compratore, pallet interi × prezzo per pallet alla distanza di gioco. */
const tariff = (from: string, to: string, pallets: number) => Math.round(palletPrice(regionDistanceKm(from, to)) * pallets * 100) / 100;
/** Attende l'arrivo della merce in viaggio (tempo reale della fascia di distanza). */
const waitTransit = async (from: string, to: string) => advanceTo(new Date(clock.now().getTime() + commercialMinutes(regionDistanceKm(from, to)) * 60_000 + 1000));
const lots = async (p: Player) => (await call(p, 'GET', '/api/v1/inventory')).json().lots as Lot[];
async function insertCommission(o: { region: string; product: string; unit: string; qty: number; price: string; minQuality: number; classes?: string[]; minDesign?: number;
  minAwareness?: number; minNetwork?: number; payHours?: number; deliveryHours?: number; key: string }) {
  const r = await one<{ id: string }>(pool,
    `INSERT INTO npc_purchase_orders(world_id, region_id, season_no, rng_key, client_name, channel, segment, product_code, unit, oil_classes, categories, min_quality,
       min_design, min_awareness, min_network, quantity, unit_price, payment_hours, delivery_hours, penalty_rate, accept_until, created_at)
     SELECT $1, r.id, 1, $2, 'Enoteca di prova', 'gourmet', 'premium', $3, $4, $5, '{}', $6, $7, $8, $9, $10, $11, $12, $13, 0.10, $14, $15
       FROM regions r WHERE r.code = $16 AND r.balance_version_id = (SELECT balance_version_id FROM worlds WHERE id = $1) RETURNING id`,
    [worldId, o.key, o.product, o.unit, o.classes ?? ['evo'], o.minQuality, o.minDesign ?? 0, o.minAwareness ?? 0, o.minNetwork ?? 1, o.qty, o.price,
     o.payHours ?? 24, o.deliveryHours ?? 48, new Date(clock.now().getTime() + 10 * HOUR), clock.now(), o.region]);
  return r.id;
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: false }));
  clock = testClock(t(0.02));
  built = await testApp(pool, clock);
  A = await newPlayer('Frantoio Alfa', 'sicilia');
  B = await newPlayer('Oleificio Beta', 'andalusia');
  C = await newPlayer('Commerciale Gamma', 'sicilia');
  const build = async (p: Player, region: string, covered: number, storage: number, machines: string[]) => {
    const f = await call(p, 'POST', '/api/v1/facilities', { regionCode: region, buildingCode: 'food_plant', coveredM2: covered, storageM2: storage });
    expect(f.statusCode, f.body).toBe(201);
    for (const m of machines) expect((await call(p, 'POST', `/api/v1/facilities/${f.json().facilityId}/machines`, { machineCode: m })).statusCode).toBe(201);
  };
  await build(A, 'sicilia', 120, 30, ['oil_silo', 'oil_silo', 'bottler', 'capper_labeler']);
  await build(B, 'andalusia', 60, 10, ['oil_silo']);
  await advanceTo(t(2.1));
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('M4 — NPC e mercato secondario (§13, §16)', () => {
  it('NPC with real balance sheets exist per Alpha region; suppliers hold finite stock produced at cost', async () => {
    const npcs = await many<{ role: string; code: string; company_id: string }>(pool,
      `SELECT p.role, r.code, p.company_id FROM npc_profiles p JOIN regions r ON r.id = p.region_id ORDER BY 1, 2`);
    expect(npcs.map((x) => `${x.role}:${x.code}`)).toEqual(['supplier:andalusia', 'supplier:sicilia', 'wholesaler:andalusia', 'wholesaler:sicilia']);
    const sup = npcs.find((x) => x.role === 'supplier' && x.code === 'sicilia')!;
    const stock = await one<{ l: string }>(pool, `SELECT sum(quantity)::text AS l FROM inventory_lots WHERE company_id = $1 AND product_code = 'oil_bulk' AND category_code = 'evo'`, [sup.company_id]);
    expect(Number(stock.l)).toBe(3000); // 3.000 l a N_effective = 100
    for (const x of npcs) expect((await reconcile(pool, x.company_id)).ok).toBe(true);
  });

  it('NPC_DECISION publishes reference prices and finite NPC offers/bids', async () => {
    await withTx(pool, (tx) => npcDecision(tx, worldId, clock.now()));
    const ref = (await call(A, 'GET', '/api/v1/market/secondary/reference')).json();
    const evo = ref.reference.find((r: { specKey: string }) => r.specKey === 'oil_bulk:evo@nocellara');
    expect(evo.fundamental).toBe('9.50'); // EVO sfuso da Nocellara (decisione del 27/11/2026)
    expect(Number(evo.price)).toBeGreaterThan(9.50 * 0.92 - 0.01);
    expect(Number(evo.price)).toBeLessThan(9.50 * 1.08 + 0.01);
    // Ogni regione offre il proprio olio: l'andaluso è un'altra specifica, a prezzo molto più basso.
    expect(ref.reference.find((r: { specKey: string }) => r.specKey === 'oil_bulk:evo@iberica').fundamental).toBe('4.70');
    const book = (await call(A, 'GET', '/api/v1/market/secondary/book?spec=oil_bulk:evo@nocellara')).json().orders;
    const asks = book.filter((o: { side: string; isNpc: boolean }) => o.side === 'sell' && o.isNpc);
    expect(asks).toHaveLength(1); // solo il fornitore siciliano vende olio da Nocellara
    expect(asks[0].remaining).toBe(750); // finestra = 25% del programma d'annata
    expect(book.some((o: { side: string; isNpc: boolean }) => o.side === 'buy' && o.isNpc)).toBe(true);
  });

  it('the next NPC window amends its orders in place: same ids, one expiry event each, reservations not doubled', async () => {
    const npcOrders = () => many<{ id: string; remaining_quantity: string; expires_at: Date }>(pool,
      `SELECT o.id, o.remaining_quantity, o.expires_at FROM market_orders o JOIN companies c ON c.id = o.company_id
        WHERE o.world_id = $1 AND c.is_npc AND o.status IN ('open','partially_filled') ORDER BY o.id`, [worldId]);
    const before = await npcOrders();
    const reserved = async () => Number((await one<{ r: string }>(pool, `SELECT coalesce(sum(l.reserved_quantity),0)::text AS r FROM inventory_lots l
      JOIN companies c ON c.id = l.company_id WHERE l.world_id = $1 AND c.is_npc`, [worldId])).r);
    const r0 = await reserved();
    const later = new Date(clock.now().getTime() + 60_000);
    await withTx(pool, (tx) => npcDecision(tx, worldId, later));
    const after = await npcOrders();
    expect(after.map((o) => o.id)).toEqual(before.map((o) => o.id));
    expect(await reserved()).toBeCloseTo(r0, 6);
    for (const o of after) {
      const ev = await many<{ execute_at: Date }>(pool, `SELECT execute_at FROM scheduled_events WHERE idempotency_key = $1 AND status = 'pending'`, [`order-expire:${o.id}`]);
      expect(ev).toHaveLength(1);
      expect(new Date(ev[0]!.execute_at).getTime()).toBe(new Date(o.expires_at).getTime());
      expect(new Date(o.expires_at).getTime()).toBeGreaterThan(new Date(before[0]!.expires_at).getTime());
    }
    for (const x of await many<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1 AND is_npc', [worldId])) {
      expect((await reconcile(pool, x.id)).ok).toBe(true);
    }
  });

  let ask: number;
  it('a player buys EVO oil from the NPC: executed at the resting price, delivered into an empty silo, fees and transport capitalized', async () => {
    const f = await facilityOf(A);
    const book = (await call(A, 'GET', '/api/v1/market/secondary/book?spec=oil_bulk:evo@nocellara')).json().orders;
    const sicilyAsk = book.find((o: { side: string; region: string; isNpc: boolean }) => o.side === 'sell' && o.isNpc && o.region === 'sicilia');
    ask = Number(sicilyAsk.price);
    const cashBefore = await bal(A.companyId, '1000');
    const r = await call(A, 'POST', '/api/v1/market/secondary/orders', { side: 'buy', specKey: 'oil_bulk:evo@nocellara', quantity: 500, limitPrice: (ask + 1).toFixed(2),
      destinationLocationId: f.silos[0].id, minQuality: 75 });
    expect(r.statusCode, r.body).toBe(201);
    const res = r.json();
    expect(res.status).toBe('filled');
    expect(res.trades).toHaveLength(1);
    expect(res.trades[0].price).toBe(ask.toFixed(2)); // prezzo dell'ordine già presente, non il limite del compratore
    const gross = Math.round(ask * 500 * 100) / 100;
    const fee = Math.round(gross * 0.005 * 100) / 100;
    // Priorità prezzo-tempo: a parità di prezzo vince l'offerta più vecchia, anche se in un'altra regione.
    const seller = await one<{ code: string }>(pool, `SELECT r.code FROM market_trades t JOIN npc_profiles p ON p.company_id = t.seller_company_id
      JOIN regions r ON r.id = p.region_id WHERE t.id = $1`, [res.trades[0].tradeId]);
    const transport = tariff(seller.code, 'sicilia', 1); // 500 l sfusi = 1 pallet (1.000 l)
    expect(Number(res.trades[0].transport)).toBeCloseTo(transport, 2);
    expect(res.trades[0]).toMatchObject({ pallets: 1 });
    expect(await bal(A.companyId, '1000')).toBeCloseTo(cashBefore - gross - fee - transport, 2);
    // In viaggio: nessun utilizzo prima dell'arrivo, spazio del silos già riservato.
    expect((await lots(A)).some((l) => l.productCode === 'oil_bulk')).toBe(false);
    const transit = (await call(A, 'GET', '/api/v1/inventory')).json().inTransit;
    expect(transit).toHaveLength(1);
    expect(transit[0]).toMatchObject({ kind: 'commercial', pallets: 1, quantity: 500 });
    await waitTransit(seller.code, 'sicilia');
    const oil = (await lots(A)).find((l) => l.productCode === 'oil_bulk')!;
    expect(Number(oil.quantityKg)).toBe(500);
    expect(Number(oil.bookValue)).toBeCloseTo(gross + fee + transport, 2);
    expect(oil.locationType).toBe('silo');
    expect(await many(pool, `SELECT 1 FROM cash_reservations WHERE company_id = $1 AND source_type = 'market_order' AND state = 'active'`, [A.companyId])).toEqual([]);
  });

  it('fresh olives cannot be listed; prices must be positive', async () => {
    // Olive fresche di prova conferite come capitale (registrazione bilanciata).
    await withTx(pool, async (tx) => {
      await tx.query(`INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at)
        SELECT $1, $2, s.id, 'olive_fresh', 'colossal', 'kg', 100, 100, 90, $3, 0.03, $3 FROM storage_locations s WHERE s.company_id = $2 AND s.type = 'facility_warehouse'`,
        [worldId, A.companyId, clock.now()]);
      await postEntry(tx, { companyId: A.companyId, eventId: 'test-olive', postingKey: 'x', effectiveAt: clock.now(), description: 'Test: olive di prova',
        lines: [{ accountCode: '1200', debit: '100.00' }, { accountCode: '3000', credit: '100.00' }] });
    });
    const fresh = (await lots(A)).find((l) => l.productCode === 'olive_fresh')!;
    const r = await call(A, 'POST', '/api/v1/market/secondary/orders', { side: 'sell', lotId: fresh.id, quantity: 10, limitPrice: '3.00' });
    expect(r.json().error.code).toBe('CONTRACT_INELIGIBLE');
    const oil = (await lots(A)).find((l) => l.productCode === 'oil_bulk')!;
    const bad = await call(A, 'POST', '/api/v1/market/secondary/orders', { side: 'sell', lotId: oil.id, quantity: 10, limitPrice: '0' });
    expect(bad.statusCode).toBe(422);
  });

  it('player-to-player: free price, partial fill, interregional transport, no self-trade, cancel releases the rest', async () => {
    // Si ritirano le offerte NPC della finestra per osservare solo gli scambi fra giocatori.
    await withTx(pool, async (tx) => {
      const open = await many<{ id: string; company_id: string }>(tx, `SELECT o.id, o.company_id FROM market_orders o JOIN companies c ON c.id = o.company_id
        WHERE c.is_npc AND o.status IN ('open','partially_filled')`);
      for (const o of open) await cancelOrder(tx, { companyId: o.company_id, orderId: o.id, at: clock.now() });
    });
    const oil = (await lots(A)).find((l) => l.productCode === 'oil_bulk')!;
    const sell = await call(A, 'POST', '/api/v1/market/secondary/orders', { side: 'sell', lotId: oil.id, quantity: 200, limitPrice: '9.50' });
    expect(sell.statusCode, sell.body).toBe(201);
    expect(sell.json().status).toBe('open'); // prezzo libero sopra il riferimento: nessun NPC lo compra
    expect(Number((await lots(A)).find((l) => l.id === oil.id)!.reservedKg)).toBe(200);
    // A non può comprare da sé stesso.
    const f = await facilityOf(A);
    const self = await call(A, 'POST', '/api/v1/market/secondary/orders', { side: 'buy', specKey: 'oil_bulk:evo@nocellara', quantity: 10, limitPrice: '9.50', destinationLocationId: f.silos[1].id });
    expect(self.json().trades).toEqual([]);
    await call(A, 'DELETE', `/api/v1/market/secondary/orders/${self.json().orderId}`);
    // B (Andalusia) compra 150 l: prezzo dell'offerta di A, trasporto interregionale.
    const fb = await facilityOf(B);
    const cashB = await bal(B.companyId, '1000');
    const cashA = await bal(A.companyId, '1000');
    const buy = await call(B, 'POST', '/api/v1/market/secondary/orders', { side: 'buy', specKey: 'oil_bulk:evo@nocellara', quantity: 150, limitPrice: '9.80', destinationLocationId: fb.silos[0].id });
    const tr = buy.json().trades[0];
    expect(tr).toMatchObject({ quantity: 150, price: '9.50', gross: '1425.00', buyerFee: '7.13', sellerFee: '7.13' });
    expect(Number(tr.transport)).toBeCloseTo(tariff('sicilia', 'andalusia', 1), 2);
    expect(new Date(tr.arriveAt).getTime() - clock.now().getTime()).toBe(commercialMinutes(regionDistanceKm('sicilia', 'andalusia')) * 60_000);
    expect(await bal(B.companyId, '1000')).toBeCloseTo(cashB - 1425 - 7.13 - Number(tr.transport), 2);
    expect(await bal(A.companyId, '1000')).toBeCloseTo(cashA + 1425 - 7.13, 2);
    expect(await bal(A.companyId, '5450')).toBeCloseTo(7.13, 2);
    const mine = (await call(A, 'GET', '/api/v1/market/secondary/orders')).json().orders.find((o: { id: string }) => o.id === sell.json().orderId);
    expect(mine).toMatchObject({ status: 'partially_filled', remaining: 50 });
    // Annullamento: le 50 l residue tornano libere.
    await call(A, 'DELETE', `/api/v1/market/secondary/orders/${sell.json().orderId}`);
    const after = (await lots(A)).find((l) => l.id === oil.id)!;
    expect(Number(after.reservedKg)).toBe(0);
    expect(Number(after.quantityKg)).toBe(350);
  });

  it('two buyers racing for the same offer cannot oversell the lot', async () => {
    const oil = (await lots(A)).find((l) => l.productCode === 'oil_bulk')!;
    const sell = await call(A, 'POST', '/api/v1/market/secondary/orders', { side: 'sell', lotId: oil.id, quantity: 40, limitPrice: '9.90' });
    const fb = await facilityOf(B);
    const p1 = call(B, 'POST', '/api/v1/market/secondary/orders', { side: 'buy', specKey: 'oil_bulk:evo@nocellara', quantity: 30, limitPrice: '9.90', destinationLocationId: fb.silos[0].id });
    const p2 = call(B, 'POST', '/api/v1/market/secondary/orders', { side: 'buy', specKey: 'oil_bulk:evo@nocellara', quantity: 30, limitPrice: '9.90', destinationLocationId: fb.silos[0].id });
    const [r1, r2] = await Promise.all([p1, p2]);
    const filled = [...r1.json().trades, ...r2.json().trades].reduce((s: number, x: { quantity: number }) => s + x.quantity, 0);
    expect(filled).toBe(40);
    const o = await one<{ remaining_quantity: string; status: string }>(pool, 'SELECT remaining_quantity, status FROM market_orders WHERE id = $1', [sell.json().orderId]);
    expect(o).toMatchObject({ remaining_quantity: '0.000000', status: 'filled' });
    expect(await many(pool, 'SELECT 1 FROM inventory_lots WHERE quantity < 0 OR reserved_quantity > quantity')).toEqual([]);
    // L'ordine rimasto aperto di B si cancella (rilascio della cassa prenotata).
    for (const r of [r1, r2]) {
      expect(r.statusCode, r.body).toBe(201);
      if (r.json().status !== 'filled') await call(B, 'DELETE', `/api/v1/market/secondary/orders/${r.json().orderId}`);
    }
    // B ha ricevuto tutto nello stesso silos, in un unico lotto di olio EVO (gli arrivi si uniscono al lotto presente).
    await waitTransit('sicilia', 'andalusia');
    const bl = (await lots(B)).filter((l) => l.productCode === 'oil_bulk');
    expect(bl).toHaveLength(1);
    expect(Number(bl[0]!.quantityKg)).toBe(190);
  });

  it('an unmatched order expires on schedule and releases its reservation', async () => {
    const fb = await facilityOf(B);
    const r = await call(B, 'POST', '/api/v1/market/secondary/orders', { side: 'buy', specKey: 'olive_sivigliana:giants', quantity: 100, limitPrice: '1.00',
      destinationLocationId: fb.warehouse.id, expiresInHours: 1 });
    expect(r.json().status).toBe('open');
    const id = r.json().orderId;
    expect((await one<{ state: string }>(pool, `SELECT state FROM cash_reservations WHERE source_id = $1`, [id])).state).toBe('active');
    await advanceTo(new Date(clock.now().getTime() + HOUR + 1000));
    expect((await one<{ status: string }>(pool, 'SELECT status FROM market_orders WHERE id = $1', [id])).status).toBe('expired');
    expect((await one<{ state: string }>(pool, `SELECT state FROM cash_reservations WHERE source_id = $1`, [id])).state).toBe('released');
  });
});

describe('M4 — brand, SKU, rete e commesse (§14, §15)', () => {
  let skuId: string; let brandId: string;
  it('brand + premium SKU: packaging development to marketing, bottles carry brand and design', async () => {
    const b = await call(A, 'POST', '/api/v1/brands', { name: 'Valle del Belice' });
    expect(b.statusCode, b.body).toBe(201);
    brandId = b.json().brandId;
    const dup = await call(B, 'POST', '/api/v1/brands', { name: 'Valle del Belice' });
    expect(dup.json().error.code).toBe('VALIDATION_ERROR');
    const s = await call(A, 'POST', '/api/v1/skus', { brandId, name: 'EVO Riserva 500 ml', packagingCode: 'pkg_oil_500_premium', minQuality: 75 });
    expect(s.json()).toMatchObject({ developmentCost: '3500.00' });
    skuId = s.json().skuId;
    expect(await bal(A.companyId, '5300')).toBe(3500);
    const f = await facilityOf(A);
    // v3.5.3 §13: merce € 450 + 1 pallet dal fornitore regionale (€ 22), consegna in 5 minuti.
    expect((await call(A, 'POST', `/api/v1/facilities/${f.id}/packaging`, { code: 'pkg_oil_500_premium', units: 300 })).json()).toMatchObject({ goods: '450.00', cost: '472.00' });
    expect((await call(A, 'POST', `/api/v1/facilities/${f.id}/packaging`, { code: 'pkg_carton_m', units: 20 })).statusCode).toBe(201);
    await advanceTo(new Date(clock.now().getTime() + 6 * 60_000));
    const oil = (await lots(A)).find((l) => l.productCode === 'oil_bulk')!;
    const bottler = f.machines.find((m: { code: string }) => m.code === 'bottler').id;
    const p = await call(A, 'POST', '/api/v1/processes', { process: 'bottling', lotIds: [oil.id], machineId: bottler, quantity: 200, skuId });
    expect(p.statusCode, p.body).toBe(201);
    await advanceTo(new Date(clock.now().getTime() + 0.8 * HOUR));
    const bottles = (await lots(A)).find((l) => l.productCode === 'oil_bottle_500')!;
    expect(Number(bottles.quantityKg)).toBe(200);
    expect(bottles.attributes).toMatchObject({ brandName: 'Valle del Belice', skuId, design: 75, packaging: 'premium', oilClass: 'evo' });
  });

  it('campaign: awareness follows the §14 formula with the local network constant', async () => {
    const r = await call(A, 'POST', '/api/v1/campaigns', { brandId, type: 'social', budget: 2000 });
    expect(r.json().awarenessAfter).toBeCloseTo(awarenessAfter(0, 2000, 1), 1);
    expect(r.json().awarenessAfter).toBeCloseTo(100 * (1 - Math.exp(-0.2)), 1);
    const tooBig = await call(A, 'POST', '/api/v1/campaigns', { brandId, type: 'social', budget: 20000 });
    expect(tooBig.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('hourly demand update publishes finite commissions within the season budget', async () => {
    const at = new Date(clock.now().getTime());
    const created = await withTx(pool, (tx) => demandUpdate(tx, worldId, at));
    expect(created).toBeGreaterThan(0);
    const b = await many<{ budget: string; released: string }>(pool, 'SELECT budget, released FROM npc_demand_budgets WHERE world_id = $1', [worldId]);
    for (const x of b) expect(Number(x.released)).toBeLessThanOrEqual(Number(x.budget));
    const rows = await many<{ quantity: string; unit_price: string; min_network: number }>(pool, `SELECT quantity, unit_price, min_network FROM npc_purchase_orders WHERE rng_key LIKE '%commission%'`);
    for (const r of rows) { expect(Number(r.unit_price)).toBeGreaterThan(0); expect(Number(r.quantity)).toBeGreaterThanOrEqual(100); }
    // Idempotente: rieseguire la stessa ora non duplica.
    const again = await withTx(pool, (tx) => demandUpdate(tx, worldId, at));
    const rows2 = await many(pool, `SELECT 1 FROM npc_purchase_orders WHERE rng_key LIKE '%commission%'`);
    expect(rows2.length).toBe(rows.length + again);
  });

  let premiumOrder: string;
  it('acceptance is atomic, network level and geographic area are enforced', async () => {
    premiumOrder = await insertCommission({ region: 'sicilia', product: 'oil_bottle_500', unit: 'unit', qty: 200, price: '10.00', minQuality: 70, minDesign: 45, minAwareness: 10, key: 'test-premium' });
    const race = await insertCommission({ region: 'sicilia', product: 'oil_bottle_500', unit: 'unit', qty: 100, price: '4.00', minQuality: 60, key: 'test-race' });
    const national = await insertCommission({ region: 'sicilia', product: 'oil_bottle_500', unit: 'unit', qty: 5000, price: '4.00', minQuality: 60, minNetwork: 3, key: 'test-national' });
    const spain = await insertCommission({ region: 'andalusia', product: 'oil_bottle_500', unit: 'unit', qty: 100, price: '4.00', minQuality: 60, key: 'test-spain' });
    const [r1, r2] = await Promise.all([call(A, 'POST', `/api/v1/contracts/${race}/accept`), call(C, 'POST', `/api/v1/contracts/${race}/accept`)]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409]);
    expect((await call(A, 'POST', `/api/v1/contracts/${national}/accept`)).json().error.code).toBe('CONTRACT_INELIGIBLE');
    expect((await call(A, 'POST', `/api/v1/contracts/${spain}/accept`)).json().error.code).toBe('CONTRACT_INELIGIBLE');
    const opp = (await call(A, 'GET', '/api/v1/contracts/opportunities')).json().opportunities;
    const p = opp.find((o: { id: string }) => o.id === premiumOrder);
    expect(p.locked).toEqual([]);
    expect(p.eligibleStock).toBe(200);
    expect(Number(p.estimate.margin)).toBeGreaterThan(0);
    expect(opp.find((o: { id: string }) => o.id === national).locked[0]).toMatch(/Nazionale/);
    expect((await call(A, 'POST', `/api/v1/contracts/${premiumOrder}/accept`)).statusCode).toBe(201);
  });

  it('partial delivery: revenue only on delivered quantity, invoice collected at maturity, penalty on the rest at the deadline', async () => {
    const bottles = (await lots(A)).find((l) => l.productCode === 'oil_bottle_500')!;
    const before = { rev: await bal(A.companyId, '4200'), rec: await bal(A.companyId, '1100'), cash: await bal(A.companyId, '1000'), stock: await bal(A.companyId, '1220') };
    const d = await call(A, 'POST', `/api/v1/contracts/${premiumOrder}/deliver`, { lots: [{ lotId: bottles.id, quantity: 100 }] });
    expect(d.statusCode, d.body).toBe(201);
    expect(d.json()).toMatchObject({ status: 'partially_delivered', delivered: 100, remaining: 100, revenue: '1000.00' });
    expect(await bal(A.companyId, '4200')).toBeCloseTo(before.rev + 1000, 2);
    expect(await bal(A.companyId, '1100')).toBeCloseTo(before.rec + 1000, 2);
    const cogs = before.stock - (await bal(A.companyId, '1220'));
    expect(cogs).toBeCloseTo(Number(bottles.bookValue) / 2, 1);
    const transport = 0; // v3.5.3 §13: il trasporto è a carico del cliente anche nelle vendite NPC
    expect(await bal(A.companyId, '1000')).toBeCloseTo(before.cash - transport, 2);
    // Costi commerciali del segmento Premium (v2.9 §8.2): 3% marketing + 4% distribuzione, a debito.
    expect(await bal(A.companyId, '5300')).toBeCloseTo(3500 + 2000 + 1000 * 0.03, 2);
    // Lotto non conforme: bottiglie senza marchio non soddisfano la notorietà richiesta.
    const fake = await call(A, 'POST', `/api/v1/contracts/${premiumOrder}/deliver`, { lots: [{ lotId: (await lots(A)).find((l) => l.productCode === 'oil_bulk')!.id }] });
    expect(fake.json().error.code).toBe('CONTRACT_INELIGIBLE');
    // Incasso automatico a 24 h (offline), una volta sola.
    const accepted = clock.now().getTime();
    await advanceTo(new Date(accepted + 24 * HOUR + 1000));
    expect(await bal(A.companyId, '1100')).toBeCloseTo(before.rec, 2);
    expect(await bal(A.companyId, '1000')).toBeCloseTo(before.cash - transport + 1000, 2);
    const notes = (await call(A, 'GET', `/api/v1/companies/${A.companyId}/notifications`)).json().notifications;
    expect(notes.filter((x: { type: string }) => x.type === 'INVOICE_PAID')).toHaveLength(1);
    // Scadenza a 48 h dall'accettazione: consegnato il 50% → penale 15% sul valore mancante (€ 150, v2.9 §5.3).
    await advanceTo(new Date(accepted + 48 * HOUR + 1000));
    const c = (await call(A, 'GET', '/api/v1/contracts')).json().contracts.find((x: { id: string }) => x.id === premiumOrder);
    expect(c).toMatchObject({ status: 'defaulted', delivered: 100, penalty: '150.00' });
    expect(await bal(A.companyId, '5900')).toBeGreaterThanOrEqual(150);
  });

  it('network upgrade: paid now, active only after the development time', async () => {
    const r = await call(A, 'POST', '/api/v1/networks/upgrade');
    expect(r.json()).toMatchObject({ level: 2, cost: '10000.00' });
    expect((await call(A, 'POST', '/api/v1/networks/upgrade')).json().error.code).toBe('RESOURCE_BUSY');
    let net = (await call(A, 'GET', '/api/v1/marketing')).json().network;
    expect(net).toMatchObject({ level: 1, pendingLevel: 2 });
    await advanceTo(new Date(clock.now().getTime() + 24 * HOUR + 1000));
    net = (await call(A, 'GET', '/api/v1/marketing')).json().network;
    expect(net).toMatchObject({ level: 2, pendingLevel: null });
    expect(net.reliability).toBeLessThan(70); // la commessa inadempiuta ha pesato sull'affidabilità
  });
});

describe('M4 — calendario premium (§4)', () => {
  let skuId: string;
  it('base accounts cannot schedule (server-side)', async () => {
    skuId = (await one<{ id: string }>(pool, 'SELECT id FROM skus WHERE company_id = $1', [A.companyId])).id;
    const f = await facilityOf(A);
    const r = await call(A, 'POST', '/api/v1/calendar/operations', { kind: 'process', startAt: new Date(clock.now().getTime() + 2 * HOUR).toISOString(),
      request: { process: 'bottling', lotSelector: { locationId: f.silos[0].id, productCode: 'oil_bulk' }, machineId: f.machines.find((m: { code: string }) => m.code === 'bottler').id, quantity: 50, skuId } });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe('PREMIUM_REQUIRED');
  });

  it('premium: within 14 days, starts at the chosen time with runtime validation; blocked without debit; suspended after expiry', async () => {
    await pool.query(`INSERT INTO subscriptions(user_id, plan, valid_from, valid_until) VALUES ($1, 'premium', $2, $3)`,
      [A.userId, new Date(clock.now().getTime() - HOUR), new Date(clock.now().getTime() + 10 * HOUR)]);
    const f = await facilityOf(A);
    // v3.5.3 §11.3: l'olio in silo perde qualità più in fretta; il test riguarda il calendario, non il decadimento → olio fresco.
    await pool.query(`UPDATE inventory_lots SET quality_score = 85, last_quality_at = $2 WHERE location_id = $1 AND product_code = 'oil_bulk'`, [f.silos[0].id, clock.now()]);
    const bottler = f.machines.find((m: { code: string }) => m.code === 'bottler').id;
    const req = (qty: number) => ({ process: 'bottling', lotSelector: { locationId: f.silos[0].id, productCode: 'oil_bulk' }, machineId: bottler, quantity: qty, skuId });
    const far = await call(A, 'POST', '/api/v1/calendar/operations', { kind: 'process', startAt: new Date(clock.now().getTime() + 15 * DAY).toISOString(), request: req(10) });
    expect(far.json().error.code).toBe('VALIDATION_ERROR');
    const now = clock.now().getTime();
    const ok = await call(A, 'POST', '/api/v1/calendar/operations', { kind: 'process', startAt: new Date(now + 2 * HOUR).toISOString(), request: req(100) });
    expect(ok.statusCode, ok.body).toBe(201);
    // 100 × (0,04 + 0,03) + incartonamento a mano 100 × 0,35 ÷ 32 + avvio linea € 15 × 2 macchine taglia M (v2.9 §2.4).
    expect(ok.json().estimate).toBe('38.09');
    // La seconda programmazione trova il packaging esaurito all'avvio: bloccata, nessun addebito.
    const blocked = await call(A, 'POST', '/api/v1/calendar/operations', { kind: 'process', startAt: new Date(now + 4 * HOUR).toISOString(), request: req(50) });
    expect(blocked.json().warnings.join(' ')).toMatch(/conflitto/i);
    const late = await call(A, 'POST', '/api/v1/calendar/operations', { kind: 'process', startAt: new Date(now + 9.9 * HOUR).toISOString(), request: req(10) });
    expect(late.statusCode).toBe(201);
    await advanceTo(new Date(now + 2 * HOUR + 1000));
    const list = async () => (await call(A, 'GET', '/api/v1/calendar/operations')).json().scheduled as Array<{ id: string; status: string; blockedReason: string | null }>;
    expect((await list()).find((x) => x.id === ok.json().scheduledId)!.status).toBe('started');
    await advanceTo(new Date(now + 4 * HOUR + 1000));
    const cashBefore = await bal(A.companyId, '1000');
    const b = (await list()).find((x) => x.id === blocked.json().scheduledId)!;
    expect(b.status).toBe('blocked');
    expect(b.blockedReason).toMatch(/NO_STOCK|RESOURCE_BUSY/);
    expect(await bal(A.companyId, '1000')).toBe(cashBefore);
    // Premium scaduto prima del terzo avvio: sospeso.
    await pool.query(`UPDATE subscriptions SET valid_until = $2 WHERE user_id = $1`, [A.userId, new Date(now + 5 * HOUR)]);
    await advanceTo(new Date(now + 10 * HOUR));
    expect((await list()).find((x) => x.id === late.json().scheduledId)!.status).toBe('suspended');
  });
});

describe('M4 — rendiconti e invarianti (§17, §23)', () => {
  it('income statement from the ledger; balance sheet balances; every company reconciles', async () => {
    const s = (await call(A, 'GET', '/api/v1/finance/statements')).json();
    const rev = (await bal(A.companyId, '4100')) + (await bal(A.companyId, '4200'));
    expect(Number(s.income.total.revenue)).toBeCloseTo(rev, 2);
    expect(Number(s.income.total.grossMargin)).toBeCloseTo(rev - (await bal(A.companyId, '5000')), 2);
    expect(s.balanceSheet.balanced).toBe(true);
    const companies = await many<{ id: string }>(pool, 'SELECT id FROM companies');
    for (const c of companies) expect((await reconcile(pool, c.id)).ok, c.id).toBe(true);
    expect(await many(pool, 'SELECT 1 FROM inventory_lots WHERE quantity < 0 OR reserved_quantity > quantity + 0.000001')).toEqual([]);
    expect(await many(pool, `SELECT 1 FROM scheduled_events WHERE status = 'dead'`)).toEqual([]);
    // Ogni scambio ha venditore ≠ compratore e la merce è stata trasferita una volta sola.
    const t = await many<{ q: string; m: string }>(pool, `SELECT sum(t.quantity)::text AS q, (SELECT sum(quantity) FROM stock_movements WHERE movement_type = 'trade_in')::text AS m FROM market_trades t`);
    expect(Number(t[0]!.q)).toBeCloseTo(Number(t[0]!.m), 6);
  });
});
