import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { pkgOrderQuote, transferProcessCost, retailLevels } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M05-S01/S02 su PostgreSQL isolato (Balance 3.5.22.5): inventario fisico per sede, acquisto e stoccaggio del packaging, posti pallet occupati
 * e prenotati, costo storico FIFO, fusti/IBC individuali, scadenze e scarto, transito. Fixture dichiarate: capitale di
 * prova, lotto d'olio di prova, lotti mensa trattati di prova (età impostata via SQL per le scadenze).
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let legacyWorldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m05-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let now = 1;
const goTo = async (h: number) => { for (let i = 0; i < 400; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m05', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); now = h; };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m05'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c, code])).b);
const balanced = async (c: string) => Number((await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d).toFixed(2);
const capital = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-capital:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const err = (r: { json: () => unknown }) => r.json() as { error: { code: string; message: string; details?: { reason?: string } } };
const invariants = async (c: string) => expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, c))).toEqual([]);
/** Valore delle scorte: conto 1200 = somma dei costi storici dei lotti disponibili (al centesimo). */
const stockValueMatches = async (c: string) => {
  const lots = Number((await one<{ v: string }>(pool, `SELECT coalesce(sum(book_value),0)::text AS v FROM inventory_lots WHERE company_id = $1 AND status = 'available'`, [c])).v);
  expect(Math.abs(lots - (await acct(c, '1200')))).toBeLessThan(0.02);
};
const buySite = async (p: P) => ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
const order = (p: P, s: string, sku: string, units: number, tier = 'regionale', k: string | null = key()) => post(p, `/api/v1/warehouse/sites/${s}/packaging`, { sku, units, supplierTier: tier }, k);
type Inv = { warehouse: { capacity: number; occupied: number; reserved: number; free: number }; lots: Array<{ id: string; product: string; category: string; quantity: number; available: number; reserved: number; inProcess: number; bookValueEur: string; location: { type: string } }>; inTransit: Array<{ orderId: string; reservedPlaces: number }> };

beforeAll(async () => {
  ({ pool, worldId: legacyWorldId } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M05', epochAt: epoch, seed: 'm05', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M05', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M05-S01 — packaging: acquisto, transito, ingresso, posti pallet, FIFO (OE-004, OE-068, OE-079)', () => {
  it('ordine: sconto per SKU, cassa e posti prenotati, merce in transito non utilizzabile, consegna atomica e idempotente', async () => {
    const p = await player('Packaging'); await capital(p.companyId, '200000.00');
    const s = await buySite(p);
    const q = pkgOrderQuote(reg, 'PK06', 1200, 'regionale'); if ('blocked' in q) throw new Error(q.blocked);
    const pv = (await post(p, `/api/v1/warehouse/sites/${s}/packaging/preview`, { sku: 'PK06', units: 1200, supplierTier: 'regionale' }, null)).json() as { quote: { totalEur: string; discount: number }; places: number; blocked: unknown[] };
    expect(pv).toMatchObject({ places: 2, blocked: [], quote: { totalEur: q.totalEur.toFixed(2) } });
    expect(pv.quote.discount).toBeCloseTo(0.0025, 6); // interpolazione tra (1.000; 0) e (5.000; 0,05)
    const cash0 = await acct(p.companyId, '1000');
    const k = key();
    const r = await order(p, s, 'PK06', 1200, 'regionale', k);
    expect(r.statusCode).toBe(201);
    expect(((await order(p, s, 'PK06', 1200, 'regionale', k)).json() as { created: boolean }).created).toBe(false); // idempotenza
    const oid = (r.json() as { orderId: string }).orderId;
    let inv = (await get(p, `/api/v1/warehouse/sites/${s}/inventory`)).json() as Inv;
    expect(inv.warehouse).toMatchObject({ capacity: 12, occupied: 0, reserved: 2, free: 10 });
    expect(inv.inTransit).toEqual([expect.objectContaining({ orderId: oid, reservedPlaces: 2 })]);
    expect(inv.lots.filter((l) => l.product === 'PACKAGING')).toEqual([]); // in transito: non utilizzabile
    expect(((await get(p, '/api/v1/warehouse/transit')).json() as { inbound: unknown[]; blocked: Array<{ key: string }> }).blocked.map((b) => b.key)).toEqual(['logistics.distance_matrix_km']);
    expect(await acct(p.companyId, '1000')).toBe(cash0); // pagamento alla consegna
    await goTo(now + 1.01);
    inv = (await get(p, `/api/v1/warehouse/sites/${s}/inventory`)).json() as Inv;
    expect(inv.warehouse).toMatchObject({ occupied: 2, reserved: 0, free: 10 });
    expect(inv.lots.filter((l) => l.product === 'PACKAGING')).toEqual([expect.objectContaining({ category: 'PK06', quantity: 1200, available: 1200, bookValueEur: q.totalEur.toFixed(2) })]);
    // P0-13 (3.5.22.6): anticipo minimo 50% in liquidità, il resto a credito fornitori come debito alla consegna
    const credit = Number((r.json() as { creditEur: string }).creditEur);
    expect(credit).toBeCloseTo(Math.floor(q.totalEur.toNumber() * 0.5 * 100) / 100, 2);
    expect(await acct(p.companyId, '1000')).toBeCloseTo(cash0 - (q.totalEur.toNumber() - credit), 2);
    expect(await acct(p.companyId, '2000')).toBeCloseTo(credit, 2);
    await withTx(pool, (tx) => v3522.deliverPackaging(tx, oid, at(now + 1))); // evento riconsegnato: nessun doppio ingresso
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM inventory_lots WHERE company_id = $1 AND product_code = 'PACKAGING'`, [p.companyId])).n).toBe('1');
    // capacità fisica: 20.000 PK06 = 23 posti su 10 liberi → rifiuto, nulla prenotato
    expect((await order(p,s,'carton',100)).statusCode).toBe(409);
    const big = await order(p, s, 'PK06', 20000);
    expect(err(big).error.details?.reason).toBe('NO_WAREHOUSE_SPACE');
    // concorrenza: due ordini da 6 posti su 10 liberi → uno solo
    const both = await Promise.all([order(p, s, 'PK05', 9000), order(p, s, 'PK05', 9000)]);
    expect(both.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    inv = (await get(p, `/api/v1/warehouse/sites/${s}/inventory`)).json() as Inv;
    expect(inv.warehouse).toMatchObject({ occupied: 2, reserved: 6, free: 4 });
    // FIFO: secondo lotto PK06 a prezzo diverso (fornitore diretto), il costo storico consuma prima il più vecchio
    await order(p, s, 'PK06', 1200, 'diretto');
    await goTo(now + 12.01);
    const q2 = pkgOrderQuote(reg, 'PK06', 1200, 'diretto'); if ('blocked' in q2) throw new Error(q2.blocked);
    const bom = (await post(p, `/api/v1/industry/sites/${s}/packaging/bom`, { formatId: 'PK06', netQty: 1500 }, null)).json() as { bom: { units: number; cartons: number; pallets: number }; historicalCost: { bySku: Record<string, { costEur: string; shortUnits: number }>; complete: boolean } };
    const expected = q.totalEur.toNumber() + (q2.totalEur.toNumber() * 300) / 1200;
    expect(Number(bom.historicalCost.bySku.PK06!.costEur)).toBeCloseTo(expected, 2);
    expect(bom.historicalCost.bySku.carton).toBeUndefined();
    expect(bom.historicalCost.complete).toBe(true);
    inv = (await get(p, `/api/v1/warehouse/sites/${s}/inventory`)).json() as Inv;
    expect(inv.warehouse.occupied).toBe(Math.ceil(2400 / 900) + Math.ceil(9000 / 1500)); // per SKU: residui su posto reale
    await invariants(p.companyId); await stockValueMatches(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('M05-S02 — fusti e IBC individuali: acquisto senza sconto, riempimento FIFO, costo storico, nessuna duplicazione (OE-080)', () => {
  it('IBC: riempimento FIFO, lotto con costo di olio + quota d’uso del contenitore + travaso, genealogia, concorrenza e idempotenza', async () => {
    const p = await player('Contenitori'); await capital(p.companyId, '200000.00');
    const s = await buySite(p);
    expect(((await post(p, `/api/v1/industry/sites/${s}/tanks`, { kind: 'inox', level: 1 })).statusCode)).toBe(201);
    const loc = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank'`, [s])).id;
    const oil = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: p.companyId, locationId: loc, cultivar: 'Nocellara', liters: 2500, bookValueEur: '7500.00',
      analysis: { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 }, at: clock.now() }));
    const pq = pkgOrderQuote(reg, 'PK08', 2, 'regionale'); if ('blocked' in pq) throw new Error(pq.blocked);
    expect(pq.discount).toBe(0);
    const o = await order(p, s, 'PK08', 2);
    expect((o.json() as { places: number }).places).toBe(0); // all'esterno implicito
    await goTo(now + 1.01);
    let cs = (await get(p, '/api/v1/warehouse/containers')).json() as { containers: Array<{ id: string; serial: string; status: string; content: { quantity: number; valueEur: string } | null; history: Array<{ kind: string }> }>; returns: { weekday: string; utcHour: number; blocked: { key: string } }; reuse: { referenceUses: number; cleaningEur: Record<string, number> } };
    expect(cs.containers.map((c) => c.status)).toEqual(['empty', 'empty']);
    expect([cs.returns.weekday, cs.returns.utcHour, cs.returns.blocked.key, cs.reuse.referenceUses, cs.reuse.cleaningEur.PK08]).toEqual(['Thursday', 20, 'logistics.distance_matrix_km', 10, 15]);
    const first = cs.containers[0]!;
    const pv = (await post(p, `/api/v1/warehouse/sites/${s}/fill/preview`, { sourceLotId: oil, formatId: 'PK08' }, null)).json() as { containerId: string; blocked: string[]; cost: { contentEur: string; containerEur: string; transferEur: string; totalEur: string } };
    expect(pv.blocked).toEqual([]);
    expect(pv.containerId).toBe(first.id); // FIFO: il più vecchio
    expect(pv.cost).toMatchObject({ contentEur: '3000.00', containerEur: (pq.totalEur.toNumber() / 2 / 10).toFixed(2), transferEur: transferProcessCost(reg, 'oil', 1000).toFixed(2) });
    const k = key();
    const f1 = await post(p, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' }, k);
    expect(f1.statusCode).toBe(201);
    const r1 = f1.json() as { lotId: string; totalEur: string; containerId: string };
    expect(r1.totalEur).toBe(pv.cost.totalEur);
    expect(((await post(p, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' }, k)).json() as { created: boolean }).created).toBe(false);
    const parents = await many<{ parent_lot_id: string }>(pool, 'SELECT parent_lot_id FROM lot_lineage WHERE child_lot_id = $1 ORDER BY id', [r1.lotId]);
    expect(parents.map((x) => x.parent_lot_id)[0]).toBe(oil);
    expect(parents).toHaveLength(1); // il contenitore non è consumato: resta un bene riutilizzabile, nel lotto entra la sua quota d’uso (P0-19)
    // concorrenza: due riempimenti, un solo IBC vuoto rimasto → uno riesce, l'altro è rifiutato; nessun contenitore usato due volte
    const two = await Promise.all([post(p, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' }), post(p, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' })]);
    expect(two.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    expect((await many(pool, `SELECT container_id FROM pkg_container_events WHERE company_id = $1 AND kind = 'filled' GROUP BY container_id HAVING count(*) > 1`, [p.companyId]))).toEqual([]);
    cs = (await get(p, '/api/v1/warehouse/containers')).json() as typeof cs;
    expect(cs.containers.map((c) => c.status)).toEqual(['full', 'full']);
    // massa: 2.500 L = 500 in inox + 2 × 1.000 negli IBC
    expect(Number((await one<{ q: string }>(pool, 'SELECT quantity::text AS q FROM inventory_lots WHERE id = $1', [oil])).q)).toBe(500);
    expect(Number((await one<{ q: string }>(pool, `SELECT sum(quantity)::text AS q FROM inventory_lots WHERE company_id = $1 AND product_code = 'OIL' AND status = 'available'`, [p.companyId])).q)).toBe(2500);
    // terzo riempimento: nessun contenitore vuoto o pulito disponibile
    const none = (await post(p, `/api/v1/warehouse/sites/${s}/fill/preview`, { sourceLotId: oil, formatId: 'PK08' }, null)).json() as { blocked: string[] };
    expect(none.blocked.join(' ')).toMatch(/acquistalo/);
    expect(((await get(p, `/api/v1/warehouse/sites/${s}/inventory`)).json() as Inv).warehouse.occupied).toBe(0);
    await invariants(p.companyId); await stockValueMatches(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('Patch 7 B — parco contenitori', () => {
  it('150 fusti acquistati: seriali distinti, FIFO e nessun posto pallet; rifiuto di selezione duplicata', async () => {
    const p = await player('Parco150'); await capital(p.companyId, '200000.00'); const s = await buySite(p);
    const r = await order(p,s,'PK04',150); expect(r.statusCode).toBe(201);
    await goTo(now + 1.01);
    const cs = (await get(p,'/api/v1/warehouse/containers')).json() as {containers:Array<{id:string;serial:string;status:string;cycle:number;formatId:string}>};
    expect(cs.containers).toHaveLength(150); expect(new Set(cs.containers.map(c=>c.id)).size).toBe(150); expect(new Set(cs.containers.map(c=>c.serial)).size).toBe(150);
    expect(cs.containers.every(c=>c.status==='empty' && c.formatId==='PK04')).toBe(true);
    const c=cs.containers[0]!;
    const duplicate=await post(p,'/api/v1/warehouse/containers/cleaning-batch',{containers:[{id:c.id,cycle:c.cycle},{id:c.id,cycle:c.cycle}],expectedTotalEur:'0.00'});
    expect(duplicate.statusCode).toBeGreaterThanOrEqual(400);
    expect(((await get(p,`/api/v1/warehouse/sites/${s}/inventory`)).json() as Inv).warehouse.occupied).toBe(0);
    await invariants(p.companyId); await stockValueMatches(p.companyId); expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('M05-S01 — scadenze, declassamento e scarto (OE-071); isolamento dei motori', () => {
  it('sconto per mese oltre soglia, scadenza che blocca uso, scarto contabile una sola volta', async () => {
    const p = await player('Scadenze'); await capital(p.companyId, '50000.00');
    const monthH = reg.param<number>('clock.season_real_h') / 12;
    const gr = reg.param<{ discount_from_month: number; expiry_month: number }>('mensa.methods.GR');
    const mk = (ageMonths: number) => withTx(pool, async (tx) => {
      const loc = await one<{ id: string }>(tx, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit) VALUES ($1,$2,'container',$3,1000000,'none','kg') RETURNING id`, [worldId, p.companyId, `fixture-${ageMonths}`]);
      const prod = new Date(clock.now().getTime() - ageMonths * monthH * H);
      const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'TABLE_OLIVES','GR','kg',500,400,80,$4,0,$4,$5,'Nocellara',1,$6) RETURNING id`, [worldId, p.companyId, loc.id, prod, new Date(prod.getTime() + gr.expiry_month * monthH * H), JSON.stringify({ method: 'GR', qSnapshot: 80, fixture: true })]);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',500,400,80,$5)`, [worldId, p.companyId, `test-fixture:${lot.id}`, lot.id, prod]);
      await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:${lot.id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto mensa trattato', lines: [{ accountCode: '1200', debit: '400.00' }, { accountCode: '1000', credit: '400.00' }] });
      return lot.id;
    });
    const young = await mk(gr.discount_from_month - 1); const disc = await mk(gr.discount_from_month + 0.5); const old = await mk(gr.expiry_month + 0.5);
    const e = async (id: string) => (await get(p, `/api/v1/warehouse/lots/${id}/expiry`)).json() as { expiry: { state: string; discount: number }; scrap: { allowed: boolean } };
    expect((await e(young)).expiry).toMatchObject({ state: 'ok', discount: 0 });
    expect((await e(disc)).expiry).toMatchObject({ state: 'discount', discount: reg.param<number>('mensa.overage_discount_month') });
    expect(await e(old)).toMatchObject({ expiry: { state: 'expired', discount: 1 }, scrap: { allowed: true } });
    expect(err(await post(p, `/api/v1/warehouse/lots/${young}/scrap`, {}, null)).error.details?.reason).toBe('NOT_EXPIRED');
    const c0 = await acct(p.companyId, '5100');
    expect((await post(p, `/api/v1/warehouse/lots/${old}/scrap`, {}, null)).json()).toMatchObject({ scrapped: true, writeOffEur: '400.00' });
    expect((await post(p, `/api/v1/warehouse/lots/${old}/scrap`, {}, null)).json()).toMatchObject({ scrapped: false });
    expect(await acct(p.companyId, '5100')).toBeCloseTo(c0 + 400, 2);
    await invariants(p.companyId); await stockValueMatches(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
  it('le tabelle M05 rifiutano i mondi legacy', async () => {
    const c = await maybeOne<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1 LIMIT 1', [legacyWorldId]);
    const site = await one<{ id: string }>(pool, `SELECT id FROM ind_sites LIMIT 1`);
    await expect(pool.query(`INSERT INTO pkg_orders(world_id, company_id, site_id, sku, units, supplier_tier, total_eur, places, quote, ordered_at, deliver_at, idempotency_key) VALUES ($1,$2,$3,'PK06',1,'regionale',1,0,'{}',now(),now(),'x')`,
      [legacyWorldId, c?.id ?? '00000000-0000-0000-0000-000000000000', site.id])).rejects.toThrow();
  });
});

describe('RAC04 — deposito olio e svuotamento fisico', () => {
  it('affitto 50 m², inox e IM, conto terzi, scarto parziale con riserve intatte', async () => {
    const p = await player('RAC04'); await capital(p.companyId, '200000.00');
    const rent = await post(p, '/api/v1/industry/sites/rent', {districtId:'IT-NOCELLARA-01',level:1,siteKind:'oil_depot'});
    expect(rent.statusCode,rent.body).toBe(201);
    const s=rent.json().siteId as string;
    const site=await one<{site_kind:string;intake_policy:string}>(pool,'SELECT site_kind,intake_policy FROM ind_sites WHERE id=$1',[s]);
    expect(site).toEqual({site_kind:'oil_depot',intake_policy:'oil'});
    expect((await post(p,`/api/v1/industry/sites/${s}/tanks`,{kind:'inox',level:1})).statusCode).toBe(201);
    expect((await post(p,`/api/v1/industry/sites/${s}/machines`,{family:'IM',level:1})).statusCode).toBe(201);
    expect((await post(p,`/api/v1/industry/sites/${s}/machines`,{family:'FR',level:1})).statusCode).toBe(409);
    const inv=(await get(p,`/api/v1/warehouse/sites/${s}/inventory`)).json() as Inv;
    expect(inv.warehouse.capacity).toBe(5);
    const queue=await get(p,`/api/v1/industry/sites/${s}/queue`);
    expect(queue.statusCode,queue.body).toBe(200);
    expect(queue.json().families).toEqual(expect.arrayContaining([expect.objectContaining({family:'FR',outsourced:true})]));
    const retail=await post(p,'/api/v1/commercial/retail/centers',{siteId:s,level:1,expectedCapexEur:retailLevels(reg)[0]!.capexEur.toFixed(2)});
    expect(retail.statusCode,retail.body).toBe(201);

    const loc=(await one<{id:string}>(pool,`SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id=st.asset_ref WHERE a.site_id=$1 AND st.type='inox_tank'`,[s])).id;
    const analysis={phenols:300,oleic:72,linoleic:9,palmitic:13,fruity:6,bitter:3,pungent:3,acidity:0.2,pv:6,k232:1.8,k270:0.12,deltaK:0.003,defects:0,retentionPhenols:0.9,retentionAroma:0.9,harmony:0.9,oxidation:0.1};
    const make=(liters:number,bookValueEur:string)=>withTx(pool,tx=>v3522.insertOilLotForTest(tx,{worldId,companyId:p.companyId,locationId:loc,cultivar:'Nocellara',liters,bookValueEur,analysis,at:clock.now()}));
    await make(0.3,'0.90'); await make(1.7,'5.10'); const reserved=await make(10,'30.00');
    await withTx(pool,tx=>v3522.reserveLot(tx,{worldId,companyId:p.companyId,lotId:reserved,sourceType:'ind_job',sourceId:'00000000-0000-4000-8000-000000000001',quantity:4}));
    const url=`/api/v1/warehouse/locations/${loc}/empty-oil`;
    const q=await post(p,url,{}); expect(q.statusCode,q.body).toBe(200);
    expect(q.json()).toMatchObject({litres:'8',remainingLitres:'4',value:'24.00',count:3});
    const result=await post(p,url,{expectedToken:q.json().token});expect(result.statusCode,result.body).toBe(200);
    const left=await one<{qty:string;reserved:string;value:string}>(pool,'SELECT quantity::text qty,reserved_quantity::text reserved,book_value::text value FROM inventory_lots WHERE id=$1',[reserved]);
    expect([Number(left.qty),Number(left.reserved),Number(left.value)]).toEqual([4,4,12]);
    expect((await post(p,url,{expectedToken:q.json().token})).statusCode).toBe(409);
    await invariants(p.companyId); await stockValueMatches(p.companyId);
  });
});
