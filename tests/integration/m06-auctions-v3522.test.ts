import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M06-S03 su PostgreSQL isolato: aste degli asset (Master §11). Pubblicazione, ritiro prima della prima offerta,
 * rilanci concorrenti con liquidità vincolata e rilascio contestuale, chiusura offline, trasferimento della proprietà
 * con contabilità, asta senza offerte, asta nulla per gravami alla chiusura, isolamento del motore.
 */
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let legacyWorldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m06a-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let nowH = 1;
const drain = async (h: number) => { for (let i = 0; i < 200; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m06a', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
const goTo = async (h: number) => { nowH = h; clock.set(at(h)); await drain(h); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m06a'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c, code])).b);
const balanced = async (c: string) => Number((await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d).toFixed(2);
const reservedCash = async (c: string) => Number((await one<{ s: string }>(pool, `SELECT coalesce(sum(amount),0)::text AS s FROM cash_reservations WHERE company_id = $1 AND state = 'active' AND source_type = 'auction_bid'`, [c])).s);
/** FIXTURE DI TEST: apporto di capitale. */
const capitalIn = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const code = (r: { json: () => unknown }) => (r.json() as { error?: { code: string } }).error?.code;
const buyTractor = async (p: P) => { const r = await post(p, '/api/v1/agronomy/machines/purchase', { districtId: 'IT-NOCELLARA-01', machineId: 'AG-TRATTORE-COMPATTO-M' }); expect(r.statusCode, r.body).toBe(201); return (r.json() as { asset: { id: string; capexEur: string } }).asset; };
type AuctionDto = { id: string; status: string; bestBidEur: string | null; leading: boolean; minNextBidEur: string; endsAt: string; canCancel: boolean; myReservedEur: string | null; result: Record<string, unknown> | null };
const auctions = async (p: P) => (await get(p, '/api/v1/market/auctions')).json() as { auctions: AuctionDto[]; eligible: Array<{ id: string; type: string; eligible: boolean; reasons: string[] }> };
const bid = (p: P, id: string, amountEur: string, k = key()) => post(p, `/api/v1/market/auctions/${id}/bid`, { amountEur }, k);

beforeAll(async () => {
  ({ pool, worldId: legacyWorldId } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M06 aste', epochAt: epoch, seed: 'm06a', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M06 aste', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M06-S03 — asta di un mezzo agricolo', () => {
  it('pubblicazione, ritiro prima delle offerte, rilanci concorrenti, rilascio contestuale, chiusura offline e trasferimento', async () => {
    const S = await player('Venditore'); const B1 = await player('Offerente 1'); const B2 = await player('Offerente 2'); const B3 = await player('Offerente 3');
    const tractor = await buyTractor(S);
    const el = (await auctions(S)).eligible.find((e) => e.id === tractor.id)!;
    expect(el).toMatchObject({ type: 'mezzo agricolo', eligible: true });
    // impianti industriali e terreni dichiarati non trasferibili con motivo
    expect((await auctions(S)).eligible.filter((e) => e.type === 'terreno').every((e) => !e.eligible && e.reasons.length === 1)).toBe(true);

    const pv = (await post(S, '/api/v1/market/auctions/preview', { assetType: 'agri_machine', assetId: tractor.id, startPriceEur: '10000.00' }, null)).json() as { blocked: string[]; feeRate: number; durationH: number; minRaiseFraction: number };
    expect(pv).toMatchObject({ blocked: [], feeRate: 0.01, durationH: 24, minRaiseFraction: 0.01 });
    // ritiro prima della prima offerta, poi nuova pubblicazione
    const a0 = (await post(S, '/api/v1/market/auctions', { assetType: 'agri_machine', assetId: tractor.id, startPriceEur: '10000.00' })).json() as { auctionId: string };
    expect(code(await post(S, '/api/v1/market/auctions', { assetType: 'agri_machine', assetId: tractor.id, startPriceEur: '9000.00' }))).toBe('ACTION_BLOCKED'); // un'asta attiva per asset
    expect((await post(S, `/api/v1/market/auctions/${a0.auctionId}/cancel`, {}, null)).json()).toMatchObject({ cancelled: true });
    const k = key();
    const pub = await post(S, '/api/v1/market/auctions', { assetType: 'agri_machine', assetId: tractor.id, startPriceEur: '10000.00' }, k);
    const again = await post(S, '/api/v1/market/auctions', { assetType: 'agri_machine', assetId: tractor.id, startPriceEur: '10000.00' }, k);
    expect([pub.statusCode, again.statusCode]).toEqual([201, 200]);
    const id = (pub.json() as { auctionId: string }).auctionId;
    expect((again.json() as { auctionId: string }).auctionId).toBe(id);
    // il mezzo in asta non è utilizzabile dal venditore
    await expect(withTx(pool, (tx) => v3522.ownedMachineRows(tx, S.companyId, [tractor.id]))).rejects.toThrow(/in asta/);

    // offerte non ammesse: sotto il minimo, venditore stesso
    expect(code(await bid(B1, id, '9999.99'))).toBe('QUOTE_EXPIRED');
    expect(code(await bid(S, id, '10000.00'))).toBe('ACTION_BLOCKED');
    // prima offerta: vincola offerta + commissione 1%
    const kb = key();
    const r1 = await bid(B1, id, '10000.00', kb);
    expect(r1.statusCode).toBe(201);
    expect(r1.json()).toMatchObject({ status: 'leading', reservedEur: '10100.00' });
    expect((await bid(B1, id, '10000.00', kb)).statusCode).toBe(200); // idempotente
    expect(await reservedCash(B1.companyId)).toBe(10_100);
    expect(code(await bid(B1, id, '10500.00'))).toBe('ACTION_BLOCKED'); // già in testa
    expect(code(await post(S, `/api/v1/market/auctions/${id}/cancel`, {}, null))).toBe('ACTION_BLOCKED'); // niente ritiro dopo la prima offerta

    // rilanci concorrenti allo stesso minimo: uno solo vince, l'altro trova il minimo superato
    const min = (await auctions(B2)).auctions.find((x) => x.id === id)!.minNextBidEur;
    expect(min).toBe('10100.00');
    const [x2, x3] = await Promise.all([bid(B2, id, min), bid(B3, id, min)]);
    const winner = x2.statusCode === 201 ? B2 : B3; const loser = winner === B2 ? B3 : B2;
    expect([x2, x3].filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(code(winner === B2 ? x3 : x2)).toBe('QUOTE_EXPIRED');
    expect(await reservedCash(B1.companyId)).toBe(0); // rilascio contestuale della migliore offerta superata
    expect(await reservedCash(winner.companyId)).toBe(10_201);
    expect(await reservedCash(loser.companyId)).toBe(0);
    expect((await many(pool, `SELECT 1 FROM mkt_auction_bids WHERE auction_id = $1 AND status = 'leading'`, [id])).length).toBe(1);

    // chiusura alla scadenza (24 h) dallo scheduler, senza azioni dei giocatori
    const sellerCash0 = await acct(S.companyId, '1000'); const buyerCash0 = await acct(winner.companyId, '1000');
    await goTo(1 + 23.9);
    expect((await auctions(S)).auctions.find((x) => x.id === id)!.status).toBe('active');
    await goTo(1 + 24);
    const closed = (await auctions(S)).auctions.find((x) => x.id === id)!;
    expect(closed).toMatchObject({ status: 'sold' });
    expect(closed.result).toMatchObject({ outcome: 'sold', buyerCompanyId: winner.companyId, priceEur: '10100.00', feeEur: '101.00' });
    // trasferimento: proprietà, base contabile, vita residua, lineage
    const m = await one<{ company_id: string; capex_eur: string; depreciated_eur: string; transfers: number; origin_acquired_at: Date | null; life_annate: number }>(pool,
      'SELECT company_id, capex_eur::text, depreciated_eur::text, transfers, origin_acquired_at, life_annate FROM agri_machine_assets WHERE id = $1', [tractor.id]);
    expect(m).toMatchObject({ company_id: winner.companyId, capex_eur: '10201.00', depreciated_eur: '0.00', transfers: 1 });
    expect(m.origin_acquired_at).not.toBeNull();
    // contabilità: venditore incassa l'offerta, acquirente paga offerta + commissione, il cespite passa di conto
    expect(await acct(S.companyId, '1000') - sellerCash0).toBeCloseTo(10_100, 2);
    expect(buyerCash0 - (await acct(winner.companyId, '1000'))).toBeCloseTo(10_201, 2);
    expect(await acct(S.companyId, '1530')).toBe(0);
    expect(await acct(winner.companyId, '1530')).toBeCloseTo(10_201, 2);
    // 3.5.22.7: minusvalenza (valore di libro − prezzo) su 5950; 5600 resta solo ammortamenti
    const loss = Number(tractor.capexEur) - 10_100;
    expect(await acct(S.companyId, loss > 0 ? '5950' : '4950')).toBeCloseTo(Math.abs(loss), 2);
    expect(await acct(S.companyId, '5600')).toBe(0);
    for (const c of [S, B1, B2, B3]) expect(await balanced(c.companyId)).toBe('0.00');
    expect(await reservedCash(winner.companyId)).toBe(0);
    // idempotenza della chiusura
    expect(await withTx(pool, (tx) => v3522.closeAuction(tx, id, at(30)))).toBe('already');
    expect(await acct(winner.companyId, '1530')).toBeCloseTo(10_201, 2);
    // il nuovo proprietario può usarlo; il venditore no
    expect((await withTx(pool, (tx) => v3522.ownedMachineRows(tx, winner.companyId, [tractor.id]))).length).toBe(1);
    await expect(withTx(pool, (tx) => v3522.ownedMachineRows(tx, S.companyId, [tractor.id]))).rejects.toThrow();
  });

  it('senza offerte l’asset torna disponibile al venditore', async () => {
    const S = await player('Venditore 2');
    const tractor = await buyTractor(S);
    const id = ((await post(S, '/api/v1/market/auctions', { assetType: 'agri_machine', assetId: tractor.id, startPriceEur: '50000.00' })).json() as { auctionId: string }).auctionId;
    await goTo(nowH + 25);
    expect((await auctions(S)).auctions.find((x) => x.id === id)).toMatchObject({ status: 'unsold' });
    expect((await withTx(pool, (tx) => v3522.ownedMachineRows(tx, S.companyId, [tractor.id]))).length).toBe(1);
    expect(await acct(S.companyId, '1530')).toBeCloseTo(Number(tractor.capexEur), 2);
  });

  it('offerta senza liquidità sufficiente rifiutata; nessuna prenotazione parziale', async () => {
    const S = await player('Venditore 3'); const Poor = await player('Offerente povero');
    const tractor = await buyTractor(S);
    const id = ((await post(S, '/api/v1/market/auctions', { assetType: 'agri_machine', assetId: tractor.id, startPriceEur: '249000.00' })).json() as { auctionId: string }).auctionId;
    expect(code(await bid(Poor, id, '249000.00'))).toBe('INSUFFICIENT_FUNDS'); // 249.000 + 1% > 250.000
    expect(await reservedCash(Poor.companyId)).toBe(0);
    expect((await many(pool, 'SELECT 1 FROM mkt_auction_bids WHERE auction_id = $1', [id])).length).toBe(0);
  });
});

describe('M06-S03 — asta di un immobile', () => {
  it('sede vuota venduta: proprietà, ubicazioni e ripartizione terreno/fabbricato; gravame alla chiusura → asta nulla', async () => {
    const S = await player('Venditore immobile'); const B = await player('Compratore immobile');
    const buySite = async () => { const r = await post(S, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 }); expect(r.statusCode, r.body).toBe(201); return (r.json() as { siteId: string }).siteId; };
    await capitalIn(S.companyId, '600000.00');
    const s1 = await buySite();
    // FIXTURE DI TEST: livello giocatore e ufficio della sede principale alzati per consentire una seconda sede
    await pool.query('UPDATE companies SET player_level = 10 WHERE id = $1', [S.companyId]);
    await pool.query('UPDATE ind_sites SET office_level = 2 WHERE id = $1', [s1]);
    const s2 = await buySite();
    const sites = await many<{ id: string; is_hq: boolean; land_eur: string; building_eur: string }>(pool, 'SELECT id, is_hq, land_eur::text, building_eur::text FROM ind_sites WHERE id = ANY($1::uuid[])', [[s1, s2]]);
    const hq = sites.find((s) => s.is_hq); const free = sites.find((s) => !s.is_hq)!;
    if (hq) expect((await auctions(S)).eligible.find((e) => e.id === hq.id)!.reasons).toContain('Sede principale: non vendibile');
    expect((await auctions(S)).eligible.find((e) => e.id === free.id)).toMatchObject({ type: 'immobile', eligible: true });
    const book = Number(free.land_eur) + Number(free.building_eur);
    const id = ((await post(S, '/api/v1/market/auctions', { assetType: 'site', assetId: free.id, startPriceEur: '1000.00' })).json() as { auctionId: string }).auctionId;
    expect((await bid(B, id, '1000.00')).statusCode).toBe(201);
    expect(await reservedCash(B.companyId)).toBe(1020); // commissione immobili 2%
    await goTo(nowH + 25);
    expect((await auctions(B)).auctions.find((x) => x.id === id)).toMatchObject({ status: 'sold' });
    const s = await one<{ company_id: string; land_eur: string; building_eur: string; depreciated_eur: string; transfers: number }>(pool, 'SELECT company_id, land_eur::text, building_eur::text, depreciated_eur::text, transfers FROM ind_sites WHERE id = $1', [free.id]);
    expect(s).toMatchObject({ company_id: B.companyId, depreciated_eur: '0.00', transfers: 1 });
    expect(Number(s.land_eur) + Number(s.building_eur)).toBeCloseTo(1020, 2);
    expect(await acct(S.companyId, '5950')).toBeCloseTo(book - 1000, 2); // minusvalenza sull'immobile
    if (Number(free.land_eur) > 0) expect(Number(s.land_eur) / 1020).toBeCloseTo(Number(free.land_eur) / book, 2);
    expect((await many(pool, 'SELECT 1 FROM storage_locations WHERE site_ref = $1 AND company_id <> $2', [free.id, B.companyId])).length).toBe(0);
    expect(await balanced(S.companyId)).toBe('0.00'); expect(await balanced(B.companyId)).toBe('0.00');

    // acquirente al limite di sedi: una seconda sede non è acquistabile
    const S2 = await buySite();
    const idL = ((await post(S, '/api/v1/market/auctions', { assetType: 'site', assetId: S2, startPriceEur: '1000.00' })).json() as { auctionId: string }).auctionId;
    expect((await bid(B, idL, '1000.00')).json()).toMatchObject({ error: { code: 'ACTION_BLOCKED' } });
    expect((await post(S, `/api/v1/market/auctions/${idL}/cancel`, {}, null)).statusCode).toBe(200);
    await pool.query('UPDATE companies SET player_level = 10 WHERE id = $1', [B.companyId]); // FIXTURE DI TEST
    await pool.query('UPDATE ind_sites SET office_level = 2 WHERE id = $1', [free.id]);
    // seconda sede: il venditore crea un gravame durante l'asta (ordine di packaging in arrivo) → asta nulla
    const s3 = S2;
    const id2 = ((await post(S, '/api/v1/market/auctions', { assetType: 'site', assetId: s3, startPriceEur: '1000.00' })).json() as { auctionId: string }).auctionId;
    expect((await bid(B, id2, '1000.00')).statusCode).toBe(201);
    expect((await post(S, `/api/v1/warehouse/sites/${s3}/packaging`, { sku: 'PK01', units: 1000, supplierTier: 'regionale', useSupplierCredit: false })).statusCode).toBe(201);
    await withTx(pool, (tx) => tx.query(`UPDATE scheduled_events SET execute_at = $2 WHERE type = 'PKG_ORDER_DELIVERY' AND company_id = $1 AND status = 'pending'`, [S.companyId, at(nowH + 30)]));
    await goTo(nowH + 25);
    const v = (await auctions(B)).auctions.find((x) => x.id === id2)!;
    expect(v).toMatchObject({ status: 'void' });
    expect(v.result?.reasons).toContain('Ordini di packaging in arrivo');
    expect(await reservedCash(B.companyId)).toBe(0);
    expect((await one<{ company_id: string }>(pool, 'SELECT company_id FROM ind_sites WHERE id = $1', [s3])).company_id).toBe(S.companyId);
    expect(await balanced(B.companyId)).toBe('0.00');
  });
});

it('le tabelle delle aste rifiutano i mondi legacy', async () => {
  const c = await one<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1 LIMIT 1', [worldId]);
  const bv = await one<{ id: string }>(pool, 'SELECT id FROM balance_versions LIMIT 1');
  await expect(pool.query(`INSERT INTO mkt_auctions(world_id, seller_company_id, asset_type, asset_id, asset_snapshot, district_id, start_price_eur, min_raise_fraction, fee_key, fee_rate, duration_h, published_at, ends_at, balance_version_id, idempotency_key)
    VALUES ($1,$2,'agri_machine',gen_random_uuid(),'{}','X',1,0.01,'k',0.01,24,now(),now() + interval '1 day',$3,'k')`, [legacyWorldId, c.id, bv.id])).rejects.toThrow(/ammessa solo per mondi del motore 3\.5\.22/);
  expect(await maybeOne(pool, 'SELECT 1 FROM mkt_auctions WHERE world_id = $1', [legacyWorldId])).toBeNull();
});
