import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { D, VirtualClock } from '@olive/simulation';
import { nextEmptyReturnAt } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M06 prima tranche su PostgreSQL isolato (Balance 3.5.22.5): marketplace P2P con fasi separate. Fixture dichiarate:
 * capitale di prova, lotti freschi e d'olio di prova. Le tratte non quotabili senza matrice (P0-09) sono verificate
 * bloccate; per esercitare contenitori ceduti e a rendere si usa uno STUB DI TRASPORTO solo in questo file (nessuna
 * distanza: importo e durata fissi dichiarati), rimosso dopo ogni test.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let legacyWorldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m06-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let now = 1;
const goTo = async (h: number) => { for (let i = 0; i < 400; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m06', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); now = h; };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m06'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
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
const stockValueMatches = async (c: string) => {
  const lots = Number((await one<{ v: string }>(pool, `SELECT coalesce(sum(book_value),0)::text AS v FROM inventory_lots WHERE company_id = $1 AND status = 'available'`, [c])).v);
  expect(Math.abs(lots - (await acct(c, '1200')))).toBeLessThan(0.02);
};
const cashFree = async (c: string) => Number((await one<{ a: string }>(pool, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations x WHERE x.company_id = a.company_id AND x.state = 'active'),0))::text AS a FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [c])).a);
const buySite = async (p: P) => ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
const ANALYSIS = { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
const freshLot = (p: P, kg: number) => withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: p.companyId, districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', category: 'oil', kg, bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity: { table: 'turning', oil: 'optimal' }, at: clock.now() }));
async function oilSite(p: P) {
  const s = await buySite(p);
  expect((await post(p, `/api/v1/industry/sites/${s}/tanks`, { kind: 'inox', level: 1 })).statusCode).toBe(201);
  const loc = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank'`, [s])).id;
  return { s, loc };
}
type Listings = { listings: Array<{ id: string; unitPriceEur: string; remainingQty: number; seller: string; kind: string; q: number }>; mine: Array<{ id: string; status: string; remainingQty: number }> };
type Quote = { blocked: Array<{ reason: string; message: string }>; goodsEur: string | null; freight: { available: boolean; eur?: string; reason?: string; key?: string }; totalEur: string | null; remainingAfter: number };
const STUB = { eur: D('30.00'), minutes: 10 };
const useStub = () => v3522.setFreightStubForTests(() => ({ ok: true, eur: STUB.eur, minutes: STUB.minutes, basis: 'STUB DI TEST (nessuna distanza)' }));

beforeAll(async () => {
  ({ pool, worldId: legacyWorldId } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M06', epochAt: epoch, seed: 'm06', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M06', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterEach(() => v3522.setFreightStubForTests(null));
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M06 — P2P fresco locale: inserzione, scelta manuale, concorrenza, partenza, trasporto, consegna, regolamento', () => {
  it('nessuna doppia vendita, riserve e rilasci, idempotenza, preventivo verificato alla conferma, massa e ledger', async () => {
    const S = await player('Venditore'); const B = await player('Compratore B'); const C = await player('Compratore C');
    for (const x of [B, C]) await capital(x.companyId, '100000.00');
    const sites: Record<string, string> = {};
    for (const x of [B, C]) { const { s } = await oilSite(x); expect((await post(x, `/api/v1/industry/sites/${s}/machines`, { family: 'FR', level: 1 })).statusCode).toBe(201); sites[x.companyId] = s; }
    const lot = await freshLot(S, 3000);
    // unità vendibile: kg interi
    const bad = (await post(S, '/api/v1/market/p2p/listings/preview', { lotId: lot, quantity: 2500.5, unitPriceEur: '0.80' }, null)).json() as { blocked: string[] };
    expect(bad.blocked.join(' ')).toMatch(/multiplo intero/);
    const k = key();
    const r = await post(S, '/api/v1/market/p2p/listings', { lotId: lot, quantity: 2500, unitPriceEur: '0.80' }, k);
    expect(r.statusCode).toBe(201);
    const listingId = (r.json() as { listingId: string }).listingId;
    expect(((await post(S, '/api/v1/market/p2p/listings', { lotId: lot, quantity: 2500, unitPriceEur: '0.80' }, k)).json() as { created: boolean }).created).toBe(false);
    expect(err(await post(S, '/api/v1/market/p2p/listings', { lotId: lot, quantity: 100, unitPriceEur: '0.90' })).error.details?.reason).toBe('LISTING_EXISTS');
    expect(Number((await one<{ r: string }>(pool, 'SELECT reserved_quantity::text AS r FROM inventory_lots WHERE id = $1', [lot])).r)).toBe(2500); // riserva fisica, stesso deposito
    const view = (await get(B, '/api/v1/market/p2p/listings')).json() as Listings;
    expect(view.listings.map((x) => x.id)).toContain(listingId);
    expect(err(await post(S, `/api/v1/market/p2p/listings/${listingId}/buy`, { quantity: 10, destSiteId: sites[B.companyId] })).error.details?.reason).toBe('SELF_TRADE');
    const q = (await post(B, `/api/v1/market/p2p/listings/${listingId}/quote`, { quantity: 1500, destSiteId: sites[B.companyId] }, null)).json() as Quote;
    expect(q).toMatchObject({ blocked: [], goodsEur: '1200.00', freight: { available: true, eur: '7.50' }, totalEur: '1207.50', remainingAfter: 1000 });
    // concorrenza: due acquirenti scelgono la stessa offerta per 1.500 kg su 2.500 → uno solo
    const cashB0 = await acct(B.companyId, '1000'); const cashC0 = await acct(C.companyId, '1000'); const cashS0 = await acct(S.companyId, '1000');
    const kb = key(); const kc = key();
    const rs = await Promise.all([post(B, `/api/v1/market/p2p/listings/${listingId}/buy`, { quantity: 1500, destSiteId: sites[B.companyId], expectedTotalEur: '1207.50' }, kb),
      post(C, `/api/v1/market/p2p/listings/${listingId}/buy`, { quantity: 1500, destSiteId: sites[C.companyId], expectedTotalEur: '1207.50' }, kc)]);
    expect(rs.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    const winner = rs[0]!.statusCode === 201 ? B : C; const loser = winner === B ? C : B; const wk = winner === B ? kb : kc;
    const contract1 = (rs.find((x) => x.statusCode === 201)!.json() as { contractId: string }).contractId;
    expect(((await post(winner, `/api/v1/market/p2p/listings/${listingId}/buy`, { quantity: 1500, destSiteId: sites[winner.companyId] }, wk)).json() as { created: boolean }).created).toBe(false);
    expect(await cashFree(winner.companyId)).toBeCloseTo((winner === B ? cashB0 : cashC0) - 1207.5, 2); // liquidità vincolata, non ancora pagata
    expect(await acct(S.companyId, '4000')).toBe(0); // nessun ricavo all'accettazione
    // il venditore cambia prezzo: il preventivo dell'altro acquirente è superato e va ricalcolato
    expect((await post(S, `/api/v1/market/p2p/listings/${listingId}/price`, { unitPriceEur: '0.85' }, null)).statusCode).toBe(200);
    expect(err(await post(loser, `/api/v1/market/p2p/listings/${listingId}/buy`, { quantity: 1000, destSiteId: sites[loser.companyId], expectedTotalEur: '805.00' })).error.code).toBe('QUOTE_EXPIRED');
    const q2 = (await post(loser, `/api/v1/market/p2p/listings/${listingId}/quote`, { quantity: 1000, destSiteId: sites[loser.companyId] }, null)).json() as Quote;
    expect(q2.totalEur).toBe('855.00');
    const r2 = await post(loser, `/api/v1/market/p2p/listings/${listingId}/buy`, { quantity: 1000, destSiteId: sites[loser.companyId], expectedTotalEur: '855.00' });
    expect(r2.statusCode).toBe(201);
    const contract2 = (r2.json() as { contractId: string }).contractId;
    expect((await one<{ status: string; remaining_qty: string }>(pool, 'SELECT status, remaining_qty::text FROM mkt_listings WHERE id = $1', [listingId]))).toEqual({ status: 'sold_out', remaining_qty: '0.000000' });
    expect(err(await post(winner, `/api/v1/market/p2p/listings/${listingId}/buy`, { quantity: 1, destSiteId: sites[winner.companyId] })).error.details?.reason).toBe('LISTING_CLOSED');
    // partenza automatica senza conferma del venditore: ricavo e costo del venduto alla partenza, merce in viaggio non utilizzabile
    await goTo(now + 0.001);
    const c1 = await one<{ status: string; buyer_lot_id: string; arrive_at: Date; departed_at: Date }>(pool, 'SELECT status, buyer_lot_id, arrive_at, departed_at FROM mkt_contracts WHERE id = $1', [contract1]);
    expect(c1.status).toBe('in_transit');
    expect((c1.arrive_at.getTime() - c1.departed_at.getTime()) / 60_000).toBe(reg.param<number>('market.local_fresh_delivery_min'));
    expect((await one<{ type: string }>(pool, 'SELECT st.type FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id WHERE l.id = $1', [c1.buyer_lot_id])).type).toBe('transit');
    expect(await acct(S.companyId, '4000')).toBeCloseTo(1200 + 850, 2);
    expect(await acct(S.companyId, '5000')).toBeCloseTo(2500 * 0.5, 2);
    expect(await acct(S.companyId, '1000')).toBeCloseTo(cashS0 + 2050, 2);
    expect(await acct(winner.companyId, '1000')).toBeCloseTo((winner === B ? cashB0 : cashC0) - 1207.5, 2);
    const transit = (await get(winner, '/api/v1/warehouse/transit')).json() as { inbound: Array<{ kind: string }> };
    expect(transit.inbound.map((x) => x.kind)).toContain('acquisto P2P');
    // consegna: coda della sede dell'acquirente, lavoro FR in coda; genealogia dal lotto del venditore
    await goTo(now + 0.1);
    for (const id of [contract1, contract2]) expect((await one<{ status: string }>(pool, 'SELECT status FROM mkt_contracts WHERE id = $1', [id])).status).toBe('delivered');
    expect((await one<{ type: string }>(pool, 'SELECT st.type FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id WHERE l.id = $1', [c1.buyer_lot_id])).type).toBe('intake_queue');
    expect(await maybeOne(pool, `SELECT 1 FROM ind_jobs WHERE input_lot_id = $1 AND kind = 'fr'`, [c1.buyer_lot_id])).not.toBeNull();
    expect((await one<{ parent_lot_id: string }>(pool, 'SELECT parent_lot_id FROM lot_lineage WHERE child_lot_id = $1', [c1.buyer_lot_id])).parent_lot_id).toBe(lot);
    // massa: 3.000 kg = 500 del venditore + 1.500 + 1.000 degli acquirenti
    const kg = async (c: string) => Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM inventory_lots WHERE company_id = $1 AND product_code = 'FRESH_OLIVES' AND status = 'available'`, [c])).q);
    expect([await kg(S.companyId), await kg(winner.companyId) + await kg(loser.companyId)]).toEqual([500, 2500]);
    // replay degli eventi dopo un riavvio: nessun doppio effetto
    expect(await withTx(pool, (tx) => v3522.departContract(tx, contract1, at(now)))).toBe(false);
    expect(await withTx(pool, (tx) => v3522.deliverContract(tx, contract1, at(now)))).toBe(false);
    // ritiro del residuo: nuova inserzione sui 500 kg e ritiro, la riserva si rilascia
    const l2 = (await post(S, '/api/v1/market/p2p/listings', { lotId: lot, quantity: 500, unitPriceEur: '0.90' })).json() as { listingId: string };
    expect(((await post(S, `/api/v1/market/p2p/listings/${l2.listingId}/withdraw`, {}, null)).json() as { releasedQty: number }).releasedQty).toBe(500);
    expect(Number((await one<{ r: string }>(pool, 'SELECT reserved_quantity::text AS r FROM inventory_lots WHERE id = $1', [lot])).r)).toBe(0);
    for (const x of [S, B, C]) { await invariants(x.companyId); await stockValueMatches(x.companyId); expect(await balanced(x.companyId)).toBe('0.00'); }
  });
});

describe('M06 — blocchi logistici e contenitori (ceduti e a rendere) con obbligo di reso', () => {
  it('senza matrice delle distanze lo sfuso in IBC non si compra (P0-09): nessun aggiramento tramite contratto', async () => {
    const S = await player('Venditore IBC'); const B = await player('Compratore IBC'); await capital(S.companyId, '50000.00'); await capital(B.companyId, '50000.00');
    const { s, loc } = await oilSite(S); const bs = await buySite(B);
    const oil = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: S.companyId, locationId: loc, cultivar: 'Nocellara', liters: 1000, bookValueEur: '3000.00', analysis: ANALYSIS, at: clock.now() }));
    // sfuso in serbatoio: non vendibile, solo in IBC interi
    expect(((await post(S, '/api/v1/market/p2p/listings/preview', { lotId: oil, quantity: 1000, unitPriceEur: '4.00' }, null)).json() as { blocked: string[] }).blocked.join(' ')).toMatch(/fusti o IBC interi/);
    expect((await post(S, `/api/v1/warehouse/sites/${s}/packaging`, { sku: 'PK08', units: 1, supplierTier: 'regionale' })).statusCode).toBe(201);
    await goTo(now + 1.01);
    const ibc = (await post(S, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' })).json() as { lotId: string };
    expect(((await post(S, '/api/v1/market/p2p/listings/preview', { lotId: ibc.lotId, quantity: 500, unitPriceEur: '4.00', containerTerms: 'ceded' }, null)).json() as { blocked: string[] }).blocked.join(' ')).toMatch(/multiplo intero/); // niente mezzo IBC
    const lst = (await post(S, '/api/v1/market/p2p/listings', { lotId: ibc.lotId, quantity: 1000, unitPriceEur: '4.00', containerTerms: 'ceded' })).json() as { listingId: string };
    const q = (await post(B, `/api/v1/market/p2p/listings/${lst.listingId}/quote`, { quantity: 1000, destSiteId: bs }, null)).json() as Quote;
    expect(q.freight).toMatchObject({ available: false, key: 'logistics.distance_matrix_km' });
    expect(q.totalEur).toBeNull();
    expect(err(await post(B, `/api/v1/market/p2p/listings/${lst.listingId}/buy`, { quantity: 1000, destSiteId: bs })).error.details?.reason).toBe('FREIGHT');
    expect(await many(pool, 'SELECT 1 FROM mkt_contracts WHERE listing_id = $1', [lst.listingId])).toEqual([]);
    await invariants(S.companyId); await invariants(B.companyId);
  });

  it('STUB DI TRASPORTO: contenitore ceduto passa all’acquirente; a rendere resta del venditore, reso al giovedì 20:00 UTC dopo lo svuotamento', async () => {
    useStub();
    const S = await player('Venditore cont.'); const B = await player('Compratore cont.'); await capital(S.companyId, '50000.00'); await capital(B.companyId, '80000.00');
    const { s, loc } = await oilSite(S); const bs = await buySite(B);
    expect((await post(B, `/api/v1/industry/sites/${bs}/machines`, { family: 'IM', level: 1 })).statusCode).toBe(201);
    const oil = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: S.companyId, locationId: loc, cultivar: 'Nocellara', liters: 2000, bookValueEur: '6000.00', analysis: ANALYSIS, at: clock.now() }));
    expect((await post(S, `/api/v1/warehouse/sites/${s}/packaging`, { sku: 'PK08', units: 2, supplierTier: 'regionale', useSupplierCredit: false })).statusCode).toBe(201);
    for (const [sku, n] of [['PK07', 200], ['carton', 50], ['pallet', 2]] as const) expect((await post(B, `/api/v1/warehouse/sites/${bs}/packaging`, { sku, units: n, supplierTier: 'regionale', useSupplierCredit: false })).statusCode).toBe(201);
    await goTo(now + 1.01);
    const f1 = (await post(S, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' })).json() as { lotId: string; containerId: string };
    const f2 = (await post(S, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' })).json() as { lotId: string; containerId: string };
    const ceded = (await post(S, '/api/v1/market/p2p/listings', { lotId: f1.lotId, quantity: 1000, unitPriceEur: '4.00', containerTerms: 'ceded' })).json() as { listingId: string };
    const back = (await post(S, '/api/v1/market/p2p/listings', { lotId: f2.lotId, quantity: 1000, unitPriceEur: '4.10', containerTerms: 'returnable' })).json() as { listingId: string };
    const s1200 = await acct(S.companyId, '1200');
    for (const [l, tot] of [[ceded.listingId, '4030.00'], [back.listingId, '4130.00']] as const) expect((await post(B, `/api/v1/market/p2p/listings/${l}/buy`, { quantity: 1000, destSiteId: bs, expectedTotalEur: tot })).statusCode).toBe(201);
    await goTo(now + 0.001); await goTo(now + 0.2);
    // ceduto: proprietà all'acquirente; costo del venduto = contenuto + residuo del contenitore (150 − quota d'uso 15)
    const c1 = await one<{ company_id: string; status: string; purchase_eur: string }>(pool, 'SELECT company_id, status, purchase_eur::text FROM pkg_containers WHERE id = $1', [f1.containerId]);
    expect([c1.company_id, c1.status, Number(c1.purchase_eur)]).toEqual([B.companyId, 'full', 0]);
    // a rendere: proprietà del venditore, in custodia presso l'acquirente; obbligo in attesa dello svuotamento
    const c2 = await one<{ company_id: string; status: string }>(pool, 'SELECT company_id, status FROM pkg_containers WHERE id = $1', [f2.containerId]);
    expect(c2).toEqual({ company_id: S.companyId, status: 'at_counterparty' });
    expect((await one<{ status: string; slot_at: Date | null }>(pool, 'SELECT status, slot_at FROM pkg_container_returns WHERE container_id = $1', [f2.containerId]))).toEqual({ status: 'awaiting_empty', slot_at: null });
    expect(await acct(S.companyId, '5000')).toBeCloseTo(2 * 3025 + 135, 2); // 2 contenuti (3.000 + quota 15 + travaso 10) + residuo del ceduto
    expect(s1200 - await acct(S.companyId, '1200')).toBeCloseTo(2 * 3025 + 135, 2);
    expect(await acct(S.companyId, '4100')).toBeCloseTo(8100, 2);
    // la vista del venditore non mostra il contenuto dell'acquirente
    const sv = (await get(S, '/api/v1/warehouse/containers')).json() as { containers: Array<{ id: string; status: string; content: unknown }> };
    expect(sv.containers.find((x) => x.id === f2.containerId)).toMatchObject({ status: 'at_counterparty', content: null });
    expect(sv.containers.find((x) => x.id === f1.containerId)).toBeUndefined();
    // l'acquirente svuota il contenitore a rendere confezionando 200 latte: l'obbligo diventa dovuto al giovedì 20:00 UTC
    const bLot = (await one<{ buyer_lot_id: string }>(pool, 'SELECT buyer_lot_id FROM mkt_contracts WHERE listing_id = $1', [back.listingId])).buyer_lot_id;
    expect((await post(B, `/api/v1/industry/sites/${bs}/packaging`, { formatId: 'PK07', units: 200, lotId: bLot })).statusCode).toBe(201);
    await goTo(now + 24);
    const ret = await one<{ status: string; slot_at: Date; due_at: Date }>(pool, 'SELECT status, slot_at, due_at FROM pkg_container_returns WHERE container_id = $1', [f2.containerId]);
    expect(ret.slot_at.toISOString()).toBe(nextEmptyReturnAt(reg, ret.due_at).toISOString());
    const cashB = await acct(B.companyId, '1000');
    await goTo(Math.max(now, (ret.slot_at.getTime() - epoch.getTime()) / H) + 0.01);
    // M12-B06 (N12): il contenitore viaggia per il tempo della tratta (stub 10 minuti) e rientra solo all'arrivo
    expect((await one<{ status: string }>(pool, 'SELECT status FROM pkg_container_returns WHERE container_id = $1', [f2.containerId])).status).toBe('in_transit');
    expect((await one<{ status: string }>(pool, 'SELECT status FROM pkg_containers WHERE id = $1', [f2.containerId])).status).toBe('in_transit');
    await goTo((ret.slot_at.getTime() - epoch.getTime()) / H + (STUB.minutes + 1) / 60);
    const done = await one<{ status: string; processed_at: Date }>(pool, 'SELECT status, processed_at FROM pkg_container_returns WHERE container_id = $1', [f2.containerId]);
    expect([done.status, done.processed_at.toISOString()]).toEqual(['returned', ret.slot_at.toISOString()]);
    const c2b = await one<{ company_id: string; status: string; location_id: string; home_location_id: string; site_id: string }>(pool, 'SELECT company_id, status, location_id, home_location_id, site_id FROM pkg_containers WHERE id = $1', [f2.containerId]);
    expect([c2b.company_id, c2b.status, c2b.location_id === c2b.home_location_id, c2b.site_id]).toEqual([S.companyId, 'dirty', true, s]);
    expect(await acct(B.companyId, '1000')).toBeCloseTo(cashB - 30, 2); // trasporto di ritorno a carico dell'acquirente (stub)
    expect((await many(pool, `SELECT 1 FROM pkg_container_events WHERE container_id = $1 AND kind = 'returned'`, [f2.containerId]))).toHaveLength(1);
    for (const x of [S, B]) { await invariants(x.companyId); await stockValueMatches(x.companyId); expect(await balanced(x.companyId)).toBe('0.00'); }
  });

  it('le tabelle M06 rifiutano i mondi legacy', async () => {
    const c = await maybeOne<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1 LIMIT 1', [legacyWorldId]);
    const lot = await one<{ id: string }>(pool, 'SELECT id FROM inventory_lots LIMIT 1');
    await expect(pool.query(`INSERT INTO mkt_listings(world_id, company_id, lot_id, goods_kind, step_qty, offered_qty, remaining_qty, unit_price_eur, created_at, updated_at, idempotency_key) VALUES ($1,$2,$3,'fresh',1,1,1,1,now(),now(),'x')`,
      [legacyWorldId, c?.id ?? '00000000-0000-0000-0000-000000000000', lot.id])).rejects.toThrow();
  });
});


describe('Patch 7 C — pubblicazione P2P cumulativa',()=>{
  it('preventivo senza riserve, commit atomico, replay e rifiuto di una selezione non valida',async()=>{
    const p=await player('Batch P2P');const a=await freshLot(p,1000),b=await freshLot(p,2000);
    const path='/api/v1/market/p2p/listings/batch';const requests=[{lotId:a,quantity:1000,unitPriceEur:'1.00'},{lotId:b,quantity:2000,unitPriceEur:'1.00'}];
    const pv=await post(p,path+'/preview',{requests},null);expect(pv.statusCode,pv.body).toBe(200);
    const q=pv.json() as {quote:{token:string;goodsEur:string}};expect(q.quote.goodsEur).toBe('3000.00');
    const reserved=async()=>Number((await one<{r:string}>(pool,'SELECT sum(reserved_quantity)::text AS r FROM inventory_lots WHERE id=ANY($1::uuid[])',[[a,b]])).r);
    expect(await reserved()).toBe(0);
    expect((await post(p,path,{requests,expectedToken:'wrong'})).statusCode).toBe(409);expect(await reserved()).toBe(0);
    const k=key();const commit=await post(p,path,{requests,expectedToken:q.quote.token},k);expect(commit.statusCode,commit.body).toBe(201);expect(await reserved()).toBe(3000);
    const replay=await post(p,path,{requests,expectedToken:q.quote.token},k);expect(replay.statusCode,replay.body).toBe(200);expect(await reserved()).toBe(3000);
    expect((await post(p,path,{requests:[requests[0],requests[0]],expectedToken:q.quote.token})).statusCode).toBeGreaterThanOrEqual(400);
    await invariants(p.companyId);expect(await balanced(p.companyId)).toBe('0.00');
  });
});
