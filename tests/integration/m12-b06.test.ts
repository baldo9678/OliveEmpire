/**
 * M12-B06 — implementazioni di regole già approvate (sandbox alpha `b05_v1`) e diagnosi N2.
 * FIXTURE DI TEST dichiarate: apporto di capitale, lotto confezionato e lotto d'olio in serbatoio inseriti direttamente.
 * Tutti i prerequisiti di gioco (sedi, macchine, vasche, packaging, campagne) sono acquistati con le API reali.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { alphaPbase, cultivarHarvestWindows, freshQualityMultiplier, methodCfg, tableSemiPrice } from '@olive/simulation/v3522';
import { D, VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
let nowH = 0.25;
const goTo = async (h: number) => { for (let i = 0; i < 6000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b06', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; };
type P = { token: string; companyId: string; siteId: string };
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const recon = async (p: P) => ((await get(p, '/api/v1/finance/reconciliation')).json() as { checks: Array<{ ok: boolean; name?: string }> }).checks.filter((x) => !x.ok);
const caps = async () => many<{ d: string; s: number; a: string }>(pool, 'SELECT district_id AS d, season_no AS s, allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 ORDER BY 1, 2', [worldId]);
const pools = async (c: string) => Number((await one<{ n: string }>(pool, 'SELECT count(*)::text AS n FROM alpha_npc_offer_pools WHERE company_id = $1', [c])).n);
const evidence: Record<string, unknown> = {};

async function player(district: string, cultivar: string, site: Array<[string, unknown]> = [], cash = 0, opts: { playerLevel?: number; siteLevel?: number } = {}): Promise<P> {
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b06'), password: 'password-sicura-123', displayName: 'B06', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B06 ${randomUUID().slice(0, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar, tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { token: r.token, companyId, siteId: '' };
  if (cash > 0) await withTx(pool, (tx) => postEntry(tx, { companyId, eventId: `test-fixture:cash:${companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: cash.toFixed(2) }, { accountCode: '3000', credit: cash.toFixed(2) }] }));
  if (opts.playerLevel) await pool.query('UPDATE companies SET player_level = $2 WHERE id = $1', [companyId, opts.playerLevel]); // FIXTURE DI TEST dichiarata
  p.siteId = await rentSite(p, district, opts.siteLevel ?? 1);
  for (const [k, b] of site) expect((await post(p, `/api/v1/industry/sites/${p.siteId}/${k}`, b)).statusCode).toBe(201);
  return p;
}
async function rentSite(p: P, district: string, level = 1): Promise<string> {
  const s = await post(p, '/api/v1/industry/sites/rent', { districtId: district, level });
  expect(s.statusCode, s.body).toBe(201);
  return (s.json() as { siteId: string }).siteId;
}
async function packagedFixture(p: P, siteId: string, units: number): Promise<string> {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, siteId); const v = (units * 4).toFixed(2);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','l',$4,$5,90,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [worldId, p.companyId, loc, units, v, clock.now(), JSON.stringify({ reference: 'Nocellara|IM|olio GDO|IM|PK06', formatId: 'PK06', netPerUnit: 1, units, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,90,$7)`, [worldId, p.companyId, `test-fixture:lot:${id}`, id, units, v, clock.now()]);
    await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto confezionato', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    return id;
  });
}

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b06', epochAt: epoch, seed: 'b06', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'b05_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b06' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => {
  mkdirSync('docs/m12-b06', { recursive: true });
  writeFileSync('docs/m12-b06/evidenze_integrazione.json', JSON.stringify({ generatedBy: 'tests/integration/m12-b06.test.ts', balance: reg.version, scenario: 'b05_v1', ...evidence }, null, 1));
  await app?.close(); await pool?.end();
});

describe('M12-B06 — regole già approvate', () => {
  it('N3 (correzione tecnica): i preventivi NPC non creano riserve né sottraggono il tetto condiviso', async () => {
    const PK = await player('IT-CORATINA-04', 'Coratina', [['machines', { family: 'IM', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]], 60000);
    const before = await caps();
    for (let k = 0; k < 5; k++) { // preventivi ripetuti: nessun accumulo
      const q = await v3522.npcBuyBulk(pool, { worldId, companyId: PK.companyId, siteId: PK.siteId, liters: 1000, idempotencyKey: 'quote', now: clock.now(), commit: false }) as { quote: { reserveO0L: number; reserveCreatedOnCommit: boolean } };
      expect(q.quote.reserveO0L).toBeGreaterThan(0); expect(q.quote.reserveCreatedOnCommit).toBe(false); // M12-B07-B N3: nessuna riserva, nemmeno al commit
    }
    expect(await caps()).toEqual(before); expect(await pools(PK.companyId)).toBe(0);
    const q = await v3522.npcBuyBulk(pool, { worldId, companyId: PK.companyId, siteId: PK.siteId, liters: 1000, idempotencyKey: 'quote', now: clock.now(), commit: false }) as { quote: { goodsEur: string; reserveO0L: number } };
    await v3522.npcBuyBulk(pool, { worldId, companyId: PK.companyId, siteId: PK.siteId, liters: 1000, idempotencyKey: randomUUID(), now: clock.now(), commit: true, expectedTotalEur: q.quote.goodsEur });
    expect(await pools(PK.companyId)).toBe(1); // riga di stato informativa creata solo dal primo acquisto confermato (N3, M12-B07-B)
    const o0 = Number((await one<{ o: string }>(pool, `SELECT o0_kg::text AS o FROM alpha_npc_offer_pools WHERE company_id = $1 AND product = 'bulk_oil'`, [PK.companyId])).o);
    expect(o0).toBeCloseTo(q.quote.reserveO0L, 2); // limite individuale L_i = k × capacità attiva
    evidence.n3 = { quotesRepeated: 5, capsUnchangedByQuotes: true, reserveOnCommitL: o0 };
    expect(await recon(PK)).toEqual([]);
  });

  it('DEC-256 parte B (N7): semilavorati NPC in fusti interi, vasca compatibile, tetto condiviso, nessuna rivendita senza trasformazione', async () => {
    const D_ = 'IT-NOCELLARA-02';
    const T = await player(D_, 'Nocellara', [['machines', { family: 'CF', level: 1 }], ['machines', { family: 'DN', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }]], 60000);
    await goTo(nowH + 1.5); // macchine e vasche operative
    const buy = (drums: number, commit: boolean, expectedTotalEur?: string) => v3522.npcBuySemi(pool, { worldId, companyId: T.companyId, siteId: T.siteId, method: 'GR', drums, idempotencyKey: commit ? randomUUID() : 'quote', now: clock.now(), commit, ...(expectedTotalEur ? { expectedTotalEur } : {}) });
    await expect(buy(0, false)).rejects.toThrow(/fusti interi/);
    await expect(v3522.npcBuySemi(pool, { worldId, companyId: T.companyId, siteId: T.siteId, method: 'CA', drums: 1, idempotencyKey: 'quote', now: clock.now(), commit: false })).rejects.toThrow(/Nessun semilavorato di riferimento/);
    const before = await caps();
    const q = (await buy(10, false)) as { quote: { kg: number; quality: number; qualityFactor: number; pRefEurKg: string; pBaseEurKg: string; avgEurKg: string; goodsEur: string; transferEur: string; totalEur: string; reserveO0Kg: number; blocked: string | null; oliveEqPerKg: number } };
    expect(await caps()).toEqual(before); // N3 anche per i semilavorati
    expect(q.quote.kg).toBe(1500); expect(q.quote.quality).toBe(85); expect(q.quote.qualityFactor).toBe(1);
    const pRef = tableSemiPrice(reg, 'Nocellara', 'GR', 'intere')!.pRefEurKg.toNumber();
    expect(Number(q.quote.pRefEurKg)).toBeCloseTo(pRef, 4); expect(Number(q.quote.avgEurKg)).toBeGreaterThanOrEqual(pRef - 1e-6);
    expect(Number(q.quote.transferEur)).toBeCloseTo(1500 * reg.param<{ olives_eur_kg: number }>('industry.transfer_process_eur').olives_eur_kg, 2);
    expect(q.quote.blocked).toBeNull();
    const cash0 = await acct(T.companyId, '1000');
    const r = await buy(10, true, q.quote.totalEur) as { replay: boolean; lotId: string };
    expect(r.replay).toBe(false);
    expect(cash0 - await acct(T.companyId, '1000')).toBeCloseTo(Number(q.quote.totalEur), 2);
    const yieldRef = tableSemiPrice(reg, 'Nocellara', 'GR', 'intere')!.row.seed_yield;
    const allocated = Number((await one<{ a: string }>(pool, `SELECT allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2`, [worldId, D_])).a);
    expect(allocated).toBeCloseTo(q.quote.kg / yieldRef, 2); // M12-B07-B N3: solo i kg acquistati, in kg di olive equivalenti
    const lot = await one<{ loc_type: string; origin: string; method: string; q: string; qty: string }>(pool, `SELECT s.type::text AS loc_type, l.attributes->>'origin' AS origin, l.category_code AS method, l.quality_score::text AS q, l.quantity::text AS qty FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.id = $1`, [r.lotId]);
    expect(lot).toMatchObject({ loc_type: 'mensa_silo', origin: 'npc_purchase', method: 'GR' }); expect(Number(lot.qty)).toBeCloseTo(1500, 6);
    const tank = await one<{ status: string; cultivar: string }>(pool, `SELECT t.status, t.cultivar FROM ind_silo_tanks t JOIN inventory_lots l ON l.location_id = t.location_id WHERE l.id = $1`, [r.lotId]);
    expect(tank).toEqual({ status: 'mature', cultivar: 'Nocellara' });
    await expect(v3522.npcSell(pool, { worldId, companyId: T.companyId, lotId: r.lotId, quantity: 100, idempotencyKey: 'quote', now: clock.now(), commit: false })).rejects.toThrow(/non trasformato/);
    // trasformazione reale (denocciolatura DN): il prodotto trasformato è vendibile agli NPC
    const sp = await post(T, `/api/v1/industry/sites/${T.siteId}/secondary`, { lotId: r.lotId, product: 'denocciolate', kg: 1500 });
    expect(sp.statusCode, sp.body).toBe(201);
    await goTo(nowH + 30);
    const out = await one<{ id: string; origin: string; qty: string }>(pool, `SELECT id, attributes->>'origin' AS origin, quantity::text AS qty FROM inventory_lots WHERE company_id = $1 AND product_code = 'TABLE_OLIVES' AND attributes->>'product' = 'denocciolate' AND status = 'available'`, [T.companyId]);
    expect(out.origin).toBe('npc_transformed');
    const sq = await v3522.npcSell(pool, { worldId, companyId: T.companyId, lotId: out.id, quantity: 100, idempotencyKey: 'quote', now: clock.now(), commit: false }) as { quote: { goodsEur: string } };
    expect(Number(sq.quote.goodsEur)).toBeGreaterThan(0);
    evidence.n7 = { quote: q.quote, transformedKg: Number(out.qty), resaleAfterDN: sq.quote };
    expect(await recon(T)).toEqual([]);
  });

  it('N12: trasferimento di confezionati fra sedi dello stesso distretto con trasporto, viaggio, arrivo e posti riservati', async () => {
    const D_ = 'IT-NOCELLARA-01';
    // FIXTURE DI TEST dichiarata: livello giocatore 20 (sblocca ufficio 3 e tre sedi, progression.hq_unlock/unlocks); la sede HQ
    // è affittata al livello 3 con l'API reale: nessun altro prerequisito saltato
    const A = await player(D_, 'Nocellara', [], 20000, { playerLevel: 20, siteLevel: 3 });
    const s2 = await rentSite(A, D_);
    const lot = await packagedFixture(A, A.siteId, 1200); // 1.200 bottiglie PK06 = 2 pallet
    const pv = (await post(A, '/api/v1/industry/site-transfers/preview', { fromSiteId: A.siteId, toSiteId: s2, lotId: lot, units: 700 })).json() as { blocked: unknown[]; freight: { available: boolean; eur: string; minutes: number }; destinationPlaces: number; palletEq: number };
    expect(pv.blocked).toEqual([]); expect(pv.freight.available).toBe(true);
    expect(pv.palletEq).toBe(2); expect(pv.destinationPlaces).toBe(2);
    expect(Number(pv.freight.eur)).toBeGreaterThan(0); expect(pv.freight.minutes).toBeGreaterThan(0);
    // fuori distretto: bloccato, nessuna distanza inventata
    const far = await rentSite(A, 'IT-NOCELLARA-02');
    {
    const pvFar = (await post(A, '/api/v1/industry/site-transfers/preview', { fromSiteId: A.siteId, toSiteId: far, lotId: lot, units: 10 })).json() as { blocked: Array<{ reason: string; message: string }>; freight: { available: boolean } };
    expect(pvFar.freight.available).toBe(false); expect(pvFar.blocked.map((b) => b.message).join(' ')).toMatch(/matrice delle distanze/);
    }
    const b1200 = await acct(A.companyId, '1200'); const c1000 = await acct(A.companyId, '1000');
    const r = await post(A, '/api/v1/industry/site-transfers', { fromSiteId: A.siteId, toSiteId: s2, lotId: lot, units: 700, expectedFreightEur: pv.freight.eur });
    expect(r.statusCode, r.body).toBe(201);
    const t = r.json() as { transferId: string; transitLotId: string; arriveAt: string };
    // idempotenza: la stessa chiave non crea un secondo viaggio
    expect(await acct(A.companyId, '1000')).toBeCloseTo(c1000 - Number(pv.freight.eur), 2);
    expect(await acct(A.companyId, '1200')).toBeCloseTo(b1200 + Number(pv.freight.eur), 2); // trasporto capitalizzato
    const src = await one<{ q: string }>(pool, 'SELECT quantity::text AS q FROM inventory_lots WHERE id = $1', [lot]); expect(Number(src.q)).toBeCloseTo(500, 6);
    const tr = await one<{ type: string; status: string }>(pool, `SELECT s.type::text AS type, l.attributes->>'status' AS status FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.id = $1`, [t.transitLotId]);
    expect(tr).toEqual({ type: 'transit', status: 'in_transit' });
    const res = await one<{ places: number; state: string }>(pool, `SELECT places, state FROM ind_warehouse_reservations WHERE ref_type = 'site_transfer' AND ref_id = $1`, [t.transferId]); expect(res).toEqual({ places: 2, state: 'active' });
    // in viaggio: non trasferibile né vendibile dal magazzino
    const again = (await post(A, '/api/v1/industry/site-transfers/preview', { fromSiteId: s2, toSiteId: A.siteId, lotId: t.transitLotId, units: 1 })).json() as { blocked: Array<{ reason: string }> };
    expect(again.blocked.map((b) => b.reason)).toContain('SOURCE');
    await goTo((new Date(t.arriveAt).getTime() - epoch.getTime()) / H + 0.01);
    const arrived = await one<{ site: string; status: string; q: string }>(pool, `SELECT s.site_ref::text AS site, l.attributes->>'status' AS status, l.quantity::text AS q FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.id = $1`, [t.transitLotId]);
    expect(arrived).toMatchObject({ site: s2, status: 'delivered' }); expect(Number(arrived.q)).toBeCloseTo(700, 6);
    expect((await one<{ state: string }>(pool, `SELECT state FROM ind_warehouse_reservations WHERE ref_type = 'site_transfer' AND ref_id = $1`, [t.transferId])).state).toBe('consumed');
    const view = (await get(A, '/api/v1/industry/site-transfers')).json() as { transfers: Array<{ id: string; status: string }> };
    expect(view.transfers.find((x) => x.id === t.transferId)?.status).toBe('delivered');
    evidence.n12Transfer = { preview: pv, arriveAt: t.arriveAt, freightCapitalized: true };
    expect(await recon(A)).toEqual([]);
  });

  it('M12-B08 P0-09 (prontezza): con un preventivo di trasporto disponibile il trasferimento fra distretti segue la stessa via (STUB DI TEST, nessuna distanza)', async () => {
    // FIXTURE dichiarate come nel test precedente; lo stub di trasporto è ammesso solo sotto vitest e simula la presenza di una
    // matrice approvata: verifica che nessun altro blocco codificato impedisca il trasferimento fra distretti.
    const A = await player('IT-NOCELLARA-03', 'Nocellara', [], 20000, { playerLevel: 20, siteLevel: 3 });
    const far = await rentSite(A, 'IT-NOCELLARA-04');
    const lot = await packagedFixture(A, A.siteId, 600);
    v3522.setFreightStubForTests((_w, r) => (r.fromDistrict === r.toDistrict ? { ok: false, key: 'stub', reason: 'stub solo fra distretti' } : { ok: true, eur: D(37.5), minutes: 30, basis: 'STUB DI TEST (nessuna distanza)' }));
    try {
      const pv = (await post(A, '/api/v1/industry/site-transfers/preview', { fromSiteId: A.siteId, toSiteId: far, lotId: lot, units: 600 })).json() as { blocked: unknown[]; freight: { available: boolean; eur: string; minutes: number } };
      expect(pv.blocked).toEqual([]); expect(pv.freight).toMatchObject({ available: true, eur: '37.50', minutes: 30 });
      const r = await post(A, '/api/v1/industry/site-transfers', { fromSiteId: A.siteId, toSiteId: far, lotId: lot, units: 600, expectedFreightEur: pv.freight.eur });
      expect(r.statusCode, r.body).toBe(201);
      const t = r.json() as { arriveAt: string };
      expect(new Date(t.arriveAt).getTime() - clock.now().getTime()).toBe(30 * 60_000);
      evidence.p009Readiness = { transfer: 'fra distretti con stub di trasporto', freight: pv.freight };
    } finally { v3522.setFreightStubForTests(null); }
    expect(await recon(A)).toEqual([]);
  });

  it('N12: reso del contenitore a rendere nello stesso distretto con la prima fascia, viaggio e rientro (nessun teletrasporto)', async () => {
    const D_ = 'IT-NOCELLARA-04';
    const S = await player(D_, 'Nocellara', [['tanks', { kind: 'inox', level: 1 }]], 50000);
    const B = await player(D_, 'Nocellara', [['machines', { family: 'IM', level: 1 }]], 80000);
    const loc = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank'`, [S.siteId])).id;
    const ANALYSIS = { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
    const oil = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: S.companyId, locationId: loc, cultivar: 'Nocellara', liters: 1000, bookValueEur: '3000.00', analysis: ANALYSIS, at: clock.now() }));
    expect((await post(S, `/api/v1/warehouse/sites/${S.siteId}/packaging`, { sku: 'PK08', units: 1, supplierTier: 'regionale', useSupplierCredit: false })).statusCode).toBe(201);
    for (const [sku, n] of [['PK07', 200], ['carton', 50], ['pallet', 2]] as const) expect((await post(B, `/api/v1/warehouse/sites/${B.siteId}/packaging`, { sku, units: n, supplierTier: 'regionale', useSupplierCredit: false })).statusCode).toBe(201);
    await goTo(nowH + 1.01);
    const f = (await post(S, `/api/v1/warehouse/sites/${S.siteId}/fill`, { sourceLotId: oil, formatId: 'PK08' })).json() as { lotId: string; containerId: string };
    const lst = (await post(S, '/api/v1/market/p2p/listings', { lotId: f.lotId, quantity: 1000, unitPriceEur: '4.10', containerTerms: 'returnable' })).json() as { listingId: string };
    const quote = (await post(B, `/api/v1/market/p2p/listings/${lst.listingId}/quote`, { quantity: 1000, destSiteId: B.siteId })).json() as { freight: { available: boolean; eur: string; minutes: number }; totalEur: string };
    expect(quote.freight.available).toBe(true); // diagonale: prima fascia, nessuno stub
    expect((await post(B, `/api/v1/market/p2p/listings/${lst.listingId}/buy`, { quantity: 1000, destSiteId: B.siteId, expectedTotalEur: quote.totalEur })).statusCode).toBe(201);
    await goTo(nowH + 0.2);
    const bLot = (await one<{ buyer_lot_id: string }>(pool, 'SELECT buyer_lot_id FROM mkt_contracts WHERE listing_id = $1', [lst.listingId])).buyer_lot_id;
    const pk = await post(B, `/api/v1/industry/sites/${B.siteId}/packaging`, { formatId: 'PK07', units: 200, lotId: bLot });
    expect(pk.statusCode, pk.body).toBe(201);
    await goTo(nowH + 24);
    const ret = await one<{ status: string; slot_at: Date }>(pool, 'SELECT status, slot_at FROM pkg_container_returns WHERE container_id = $1', [f.containerId]);
    expect(ret.status).toBe('scheduled');
    const cashB = await acct(B.companyId, '1000');
    await goTo((ret.slot_at.getTime() - epoch.getTime()) / H + 1 / 3600);
    const mid = await one<{ status: string; arrive_at: Date; freight_eur: string }>(pool, 'SELECT status, arrive_at, freight_eur::text FROM pkg_container_returns WHERE container_id = $1', [f.containerId]);
    expect(mid.status).toBe('in_transit');
    expect((await one<{ status: string }>(pool, 'SELECT status FROM pkg_containers WHERE id = $1', [f.containerId])).status).toBe('in_transit');
    expect(cashB - await acct(B.companyId, '1000')).toBeCloseTo(Number(mid.freight_eur), 2); // trasporto a carico dell'acquirente
    await goTo((mid.arrive_at.getTime() - epoch.getTime()) / H + 0.01);
    const c = await one<{ company_id: string; status: string; site_id: string }>(pool, 'SELECT company_id, status, site_id FROM pkg_containers WHERE id = $1', [f.containerId]);
    expect(c).toEqual({ company_id: S.companyId, status: 'dirty', site_id: S.siteId });
    expect((await one<{ status: string }>(pool, 'SELECT status FROM pkg_container_returns WHERE container_id = $1', [f.containerId])).status).toBe('returned');
    evidence.n12Return = { slotAt: ret.slot_at.toISOString(), arriveAt: mid.arrive_at.toISOString(), freightEur: mid.freight_eur };
    expect(await recon(S)).toEqual([]); expect(await recon(B)).toEqual([]);
  });

  it('N2 — diagnosi riprodotta nel motore: stabilimento mensa ottimizzato vs inefficiente (stesso metodo GR, stesso prezzo d’acquisto)', async () => {
    const win = cultivarHarvestWindows(reg, 'Nocellara').table!;
    const mk = async (d: string) => player(d, 'Nocellara', [['machines', { family: 'CR', level: 1 }], ['tanks', { kind: 'silo_block', level: 1 }]], 60000);
    const OPT = await mk('IT-NOCELLARA-03'); const INE = await mk('IT-NOCELLARA-03');
    await goTo(win[0] + 1);
    const trace: Record<string, Array<Record<string, unknown>>> = { ottimizzato: [], inefficiente: [] };
    const tankQ = async (p: P) => many<{ q: string; last: Date; k: string; kg: string; status: string }>(pool, `SELECT l.quality_score::text AS q, l.last_quality_at AS last, l.decay_per_hour::text AS k, l.quantity::text AS kg, t.status FROM inventory_lots l JOIN ind_silo_tanks t ON t.location_id = l.location_id WHERE l.company_id = $1 AND l.status = 'available' AND l.quantity > 0`, [p.companyId]);
    const qNow = (r: { q: string; last: Date; k: string }) => Number(r.q) * Math.exp(-Number(r.k) * (clock.now().getTime() - r.last.getTime()) / H);
    const KG = 3000;
    for (const [name, p] of [['ottimizzato', OPT], ['inefficiente', INE]] as const) {
      const b = await v3522.npcBuy(pool, { worldId, companyId: p.companyId, siteId: p.siteId, product: 'fresh_table', category: 'table_medium', kg: KG, idempotencyKey: randomUUID(), now: clock.now(), commit: true }) as { goodsEur: string };
      trace[name]!.push({ fase: 'acquisto NPC', h: nowH, q: reg.param<number>('market.fresh_reference_Q'), eur: Number(b.goodsEur) });
    }
    const tBuy = nowH;
    await goTo(nowH + 1); // crivellatura (coda CR) conclusa
    for (const [name, p] of [['ottimizzato', OPT], ['inefficiente', INE]] as const) { const t = await tankQ(p); trace[name]!.push({ fase: 'crivellatura conclusa, in vasca', h: nowH, attesaH: nowH - tBuy, q: Math.round(qNow(t[0]!) * 100) / 100, kg: t.reduce((a, x) => a + Number(x.kg), 0) }); }
    const campaign = async (p: P) => {
      const pv = (await post(p, `/api/v1/industry/sites/${p.siteId}/campaigns/preview`, { method: 'GR', cultivar: 'Nocellara', calibre: 'medium', tankCount: 1 })).json() as { availableTanks: number; blocked: string | null };
      expect(pv.blocked, JSON.stringify(pv)).toBeNull();
      const r = await post(p, `/api/v1/industry/sites/${p.siteId}/campaigns`, { method: 'GR', cultivar: 'Nocellara', calibre: 'medium', tankCount: 1 }); expect(r.statusCode, r.body).toBe(201);
    };
    await campaign(OPT); const tOptStart = nowH;
    await goTo(win[1] + 0.5); await campaign(INE); const tIneStart = nowH;
    const gr = methodCfg(reg, 'GR');
    const semi = async (p: P) => one<{ id: string; q: string; snap: string; treated: string }>(pool, `SELECT id, quality_score::text AS q, attributes->>'qSnapshot' AS snap, attributes->>'treatedAt' AS treated FROM inventory_lots WHERE company_id = $1 AND product_code = 'TABLE_OLIVES' AND status = 'available' AND quantity > 0`, [p.companyId]);
    await goTo(tOptStart + gr.duration_real_h + 0.1);
    const so = await semi(OPT);
    trace.ottimizzato!.push({ fase: 'avvio campagna (istantanea)', h: tOptStart, attesaH: tOptStart - tBuy, q: Number(so.snap) }, { fase: 'maturazione GR conclusa', h: nowH, durataH: gr.duration_real_h, q: Number(so.snap) });
    const sell = async (p: P, name: string, lotId: string) => {
      const kg = Number((await one<{ q: string }>(pool, 'SELECT quantity::text AS q FROM inventory_lots WHERE id = $1', [lotId])).q);
      const r = await v3522.npcSell(pool, { worldId, companyId: p.companyId, lotId, quantity: kg, idempotencyKey: randomUUID(), now: clock.now(), commit: true }) as { quote?: { quality?: number; detail?: { qualityFactor?: number }; goodsEur?: string }; goodsEur: string };
      const tr = await one<{ q: string; d: Record<string, unknown> | null }>(pool, `SELECT goods_eur::text AS q, detail FROM alpha_npc_trades WHERE company_id = $1 AND side = 'sell' ORDER BY created_at DESC LIMIT 1`, [p.companyId]);
      trace[name]!.push({ fase: 'vendita NPC', h: nowH, kg, eur: Number(tr.q), eurKg: Math.round(Number(tr.q) / kg * 10000) / 10000, detail: tr.d });
      return Number(tr.q) / kg;
    };
    const pOpt = await sell(OPT, 'ottimizzato', so.id);
    await goTo(tIneStart + gr.duration_real_h + 0.1);
    const si = await semi(INE);
    trace.inefficiente!.push({ fase: 'avvio campagna (istantanea)', h: tIneStart, attesaH: tIneStart - tBuy, q: Number(si.snap) }, { fase: 'maturazione GR conclusa', h: nowH, durataH: gr.duration_real_h, q: Number(si.snap) });
    const held = reg.param<number>('clock.season_real_h');
    await goTo(nowH + held); // conservazione ordinaria per un'annata intera
    trace.inefficiente!.push({ fase: 'conservazione ordinaria', h: nowH, durataH: held, retention: gr.retention_ordinary, q: Math.round(Number(si.snap) * gr.retention_ordinary * 100) / 100 });
    const pIne = await sell(INE, 'inefficiente', si.id);
    // atteso: decadimento del fresco exp(−0,01·h) fino all'avvio, campagna senza perdita, conservazione retention^(h/168)
    const k = reg.param<number>('agriculture.harvest.fresh_decay_real_h');
    expect(Number(so.snap)).toBeCloseTo(85 * Math.exp(-k * (tOptStart - tBuy)), 1);
    expect(Number(si.snap)).toBeCloseTo(85 * Math.exp(-k * (tIneStart - tBuy)), 1);
    expect(Number(so.snap)).toBeGreaterThan(82); expect(Number(si.snap)).toBeLessThan(62);
    const pRef = tableSemiPrice(reg, 'Nocellara', 'GR', 'intere')!.pRefEurKg.toNumber();
    expect(pOpt / pRef).toBeGreaterThan(0.96); expect(pIne / pRef).toBeLessThan(0.7);
    const freshCost = alphaPbase(reg, 'fresh_table', 'Nocellara', 85)!.toNumber();
    evidence.n2 = { trace, pRefEurKg: pRef, freshPbaseEurKg: freshCost, factorOpt: freshQualityMultiplier(reg, Number(so.snap)), factorIneAtSale: pIne / pRef };
    expect(await recon(OPT)).toEqual([]); expect(await recon(INE)).toEqual([]);
  });

  it('DEC-248-NRV: svalutazione visibile dall’API (lotto, base, prima/dopo, conto 5810), vendita successiva al residuo', async () => {
    const F = await player('IT-CORATINA-04', 'Coratina');
    const kg = 8000; const book = 14000; const q = 60;
    const lot = await withTx(pool, async (tx) => {
      const loc = await v3522.siteWarehouseLocation(tx, F.siteId);
      const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'FRESH_OLIVES','oil','kg',$4,$5,$6,$7,0,$7,'Coratina',1,$8) RETURNING id`, [worldId, F.companyId, loc, kg, book.toFixed(2), q, clock.now(), JSON.stringify({ health: 1, maturity: 'optimal' })])).id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [worldId, F.companyId, `test-fixture:lot:${id}`, id, kg, book.toFixed(2), q, clock.now()]);
      await postEntry(tx, { companyId: F.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto sopra il realizzo', lines: [{ accountCode: '1200', debit: book.toFixed(2) }, { accountCode: '3000', credit: book.toFixed(2) }] });
      return id;
    });
    const season = (await one<{ s: number; e: Date }>(pool, 'SELECT season_no AS s, ends_at AS e FROM seasons WHERE world_id = $1 AND starts_at <= $2 AND ends_at > $2', [worldId, clock.now()]));
    await goTo((season.e.getTime() - epoch.getTime()) / H + 0.01);
    const v = (await get(F, '/api/v1/finance/nrv-adjustments')).json() as { adjustments: Array<{ lotId: string; kind: string; kindLabel: string; bookBeforeEur: string; nrvEur: string; amountEur: string; basis: Record<string, unknown>; lot: { bookValueNowEur: string; costOriginalEur: string } }>; totals: { writedownsEur: string; account: string } };
    const a = v.adjustments.find((x) => x.lotId === lot)!;
    expect(a.kind).toBe('writedown'); expect(a.kindLabel).toBe('svalutazione'); expect(Number(a.bookBeforeEur)).toBeCloseTo(book, 2);
    expect(Number(a.lot.bookValueNowEur)).toBeCloseTo(Number(a.nrvEur), 1); expect(Number(a.lot.costOriginalEur)).toBeCloseTo(book, 2);
    expect(a.basis.route).toBe('vendita NPC del fresco'); expect(v.totals.account).toBe('5810');
    expect(Number(v.totals.writedownsEur)).toBeCloseTo(await acct(F.companyId, '5810'), 2);
    await v3522.npcSell(pool, { worldId, companyId: F.companyId, lotId: lot, quantity: kg, idempotencyKey: randomUUID(), now: clock.now(), commit: true });
    expect((await acct(F.companyId, '5810')) + Math.abs(await acct(F.companyId, '5000'))).toBeCloseTo(book, 1); // una sola perdita
    evidence.nrv = { adjustment: a };
    expect(await recon(F)).toEqual([]);
  });
});
