/**
 * M12-B05-B — deliberazioni approvate, sandbox alpha con scenario versionato `b05_v1`.
 * FIXTURE DI TEST dichiarate: lotti confezionati/freschi nel magazzino della sede, apporto di capitale.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { ALPHA_NPC_SCENARIOS, alphaPbase, campaignPreview } from '@olive/simulation/v3522';
import { VirtualClock } from '@olive/simulation';
import { randomUUID } from 'node:crypto';
import { freshDatabase, auth, uniqueEmail } from './helpers';

const reg = loadBalance(); const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string; let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 0.25 * H), { allowVirtual: true });
const at = (h: number) => new Date(epoch.getTime() + h * H);
let nowH = 0.25;
const goTo = async (h: number) => { for (let i = 0; i < 6000; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'b05b', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); nowH = h; };
type P = { token: string; companyId: string; siteId: string };
const post = (p: P, url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': randomUUID() }), payload: payload as Record<string, unknown> });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, code])).b);
const recon = async (p: P) => ((await app.inject({ method: 'GET', url: '/api/v1/finance/reconciliation', headers: auth(p.token) })).json() as { checks: Array<{ ok: boolean; name?: string }> }).checks.filter((x) => !x.ok);

async function player(district: string, cultivar: string, site: Array<[string, unknown]> = [], cash = 0): Promise<P> {
  const r = (await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('b05b'), password: 'password-sicura-123', displayName: 'B05B', timezone: 'Europe/Rome' } })).json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(r.token), payload: { name: `B05B ${randomUUID().slice(0, 6)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(r.token), payload: { districtId: district, cultivar, tech: 'T' } })).statusCode).toBe(201);
  const companyId = (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [r.user.id])).id;
  const p: P = { token: r.token, companyId, siteId: '' };
  if (cash > 0) await withTx(pool, (tx) => postEntry(tx, { companyId, eventId: `test-fixture:cash:${companyId}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: cash.toFixed(2) }, { accountCode: '3000', credit: cash.toFixed(2) }] }));
  const s = await post(p, '/api/v1/industry/sites/rent', { districtId: district, level: 1 }); p.siteId = (s.json() as { siteId: string }).siteId;
  for (const [k, b] of site) expect((await post(p, `/api/v1/industry/sites/${p.siteId}/${k}`, b)).statusCode).toBe(201);
  return p;
}
async function fixtureLot(p: P, o: { product: string; category: string; qty: number; value: number; q: number; cultivar: string; attrs: Record<string, unknown> }): Promise<string> {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, p.siteId); const v = o.value.toFixed(2);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,$4,$5,'kg',$6,$7,$8,$9,0,$9,$10,1,$11) RETURNING id`, [worldId, p.companyId, loc, o.product, o.category, o.qty, v, o.q, clock.now(), o.cultivar, JSON.stringify(o.attrs)])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [worldId, p.companyId, `test-fixture:lot:${id}`, id, o.qty, v, o.q, clock.now()]);
    await postEntry(tx, { companyId: p.companyId, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: lotto', lines: [{ accountCode: '1200', debit: v }, { accountCode: '3000', credit: v }] });
    return id;
  });
}

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'b05b', epochAt: epoch, seed: 'b05b', clockMode: 'virtual', climateMode: 'synthetic_test' });
  await v3522.enableAlphaMarket(pool, worldId, 'b05_v1');
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'b05b' }, disableOutboxPolling: true }));
}, 300000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M12-B05-B — sandbox b05_v1', () => {
  it('parametri versionati della sandbox: k 1, f 0,10, λ 0,25, λ_semi 0,25, λ_fresco = λ, bid −5%, λ_NF 0,02', async () => {
    const p = (await one<{ params: Record<string, unknown> }>(pool, 'SELECT params FROM alpha_market_worlds WHERE world_id = $1', [worldId])).params;
    expect(p).toMatchObject({ scenario: 'b05_v1', k: 1, f: 0.1, lambda: 0.25, lambdaSemi: 0.25, freshBasis: 'npc', bulkBidDiscount: 0.05, lambdaNF: 0.02, bulkOffer: 1, intraDistrictBand: 1, privateAcquisition: 1, leadLostFrees: 1, mixedPallet: 1, b2b: 1, cref: 1 });
    expect(ALPHA_NPC_SCENARIOS.b05_v1).toEqual(p);
  });

  it('DEC-258: centro senza clienti non vende; con privati acquisiti vende entro il loro fabbisogno, bacino condiviso fra due aziende', async () => {
    const D_ = 'IT-NOCELLARA-01'; const REF = 'Nocellara|IM|olio GDO|IM|PK06';
    const A = await player(D_, 'Nocellara', [], 40000); const B = await player(D_, 'Nocellara', [], 40000);
    const centers: Record<string, string> = {};
    for (const p of [A, B]) {
      centers[p.companyId] = ((await post(p, '/api/v1/commercial/retail/centers', { siteId: p.siteId, level: 1, expectedCapexEur: '15000.00' })).json() as { centerId: string }).centerId;
    }
    await goTo(nowH + 13);
    for (const p of [A, B]) {
      const lot = await fixtureLot(p, { product: 'OIL', category: 'EVO', qty: 600, value: 2400, q: 90, cultivar: 'Nocellara', attrs: { reference: REF, formatId: 'PK06', netPerUnit: 1, units: 600, cls: 'EVO', pack: true } });
      expect((await post(p, `/api/v1/commercial/retail/centers/${centers[p.companyId]}/transfer`, { lotId: lot, units: 600 })).statusCode).toBe(201);
      expect((await app.inject({ method: 'PUT', url: `/api/v1/commercial/retail/centers/${centers[p.companyId]}/prices`, headers: auth(p.token), payload: { referenceKey: REF, unitPriceEur: '19.00', active: true } })).statusCode).toBeLessThan(300);
    }
    await goTo(nowH + 3);
    const sold = async (p: P) => Number((await one<{ u: string }>(pool, 'SELECT coalesce(sum(units),0)::text AS u FROM com_retail_sales WHERE center_id = $1', [centers[p.companyId]])).u);
    expect(await sold(A)).toBe(0); expect(await sold(B)).toBe(0); // criterio 8: nessuna domanda gratuita
    // campagna Social di A: preventivo = funzione normata; saturazione persistente
    const pv = (await post(A, '/api/v1/commercial/campaigns/private/preview', { district: D_, kind: 'social', budgetEur: 1000 })).json() as { preview: { clicks: number; spendEur: number; expectedConversions: number; reachFraction: number }; reachFrom: number };
    expect(pv.reachFrom).toBe(0);
    expect(pv.preview).toMatchObject(campaignPreview(reg, { kind: 'social', budgetEur: 1000, poolProspects: 20000, geoFactor: 1, awareness: 0, rep: 50 }));
    const c1 = (await post(A, '/api/v1/commercial/campaigns/private', { district: D_, kind: 'social', budgetEur: 1000, expectedSpendEur: pv.preview.spendEur.toFixed(2) })).json() as { persons: number; spendEur: string };
    expect(c1.persons).toBeCloseTo(pv.preview.expectedConversions, 3);
    const pv2 = (await post(A, '/api/v1/commercial/campaigns/private/preview', { district: D_, kind: 'social', budgetEur: 1000 })).json() as { preview: { clicks: number }; reachFrom: number };
    expect(pv2.reachFrom).toBeCloseTo(pv.preview.reachFraction, 6); expect(pv2.preview.clicks).toBeLessThan(pv.preview.clicks); // CPC marginale crescente
    expect(await acct(A.companyId, '5400')).toBeCloseTo(Number(c1.spendEur), 2);
    const cB = (await post(B, '/api/v1/commercial/campaigns/private/preview', { district: D_, kind: 'social', budgetEur: 1000 })).json() as { preview: { spendEur: number } };
    await post(B, '/api/v1/commercial/campaigns/private', { district: D_, kind: 'social', budgetEur: 1000, expectedSpendEur: cB.preview.spendEur.toFixed(2) });
    await goTo(nowH + 40);
    const sA = await sold(A); const sB = await sold(B);
    expect(sA).toBeGreaterThan(0); expect(sB).toBeGreaterThan(0); // criterio 9
    // fabbisogno dei propri acquisiti: mai superato; consumo dal bacino condiviso registrato per azienda
    for (const p of [A, B]) {
      const own = Number((await one<{ n: string }>(pool, `SELECT coalesce(sum(pc.persons * c.oil_l_annata),0)::text AS n FROM com_private_customers pc JOIN com_customers c ON c.id = pc.customer_id WHERE pc.company_id = $1`, [p.companyId])).n);
      const used = Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM com_demand_consumptions WHERE company_id = $1 AND source_type = 'retail_sale'`, [p.companyId])).q);
      expect(used).toBeGreaterThan(0); expect(used).toBeLessThanOrEqual(own + 1e-6);
      expect(await recon(p)).toEqual([]);
    }
    const cohortUsed = Number((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM com_demand_consumptions d JOIN com_customers c ON c.id = d.customer_id WHERE c.district_id = $1 AND c.customer_type = 'Privato'`, [D_])).q);
    expect(cohortUsed).toBeCloseTo(sA + sB, 3); // nessuna duplicazione: ogni litro venduto consuma una volta il bacino
  });

  it('DEC-256: sfuso NPC in IBC interi per il confezionatore, tetto condiviso col fresco, prezzo ≥ Pbase, nessuna rivendita agli NPC', async () => {
    const PK = await player('IT-CORATINA-04', 'Coratina', [['machines', { family: 'IM', level: 1 }], ['tanks', { kind: 'inox', level: 1 }], ['tanks', { kind: 'inox', level: 1 }]], 60000);
    // rotte alpha registrate solo dalla sandbox: servizio chiamato direttamente (stesse funzioni delle rotte)
    const buy = (liters: number, commit: boolean, expectedTotalEur?: string) => v3522.npcBuyBulk(pool, { worldId, companyId: PK.companyId, siteId: PK.siteId, liters, idempotencyKey: commit ? randomUUID() : 'quote', now: clock.now(), commit, ...(expectedTotalEur ? { expectedTotalEur } : {}) });
    await expect(buy(1500, false)).rejects.toThrow(/IBC interi/);
    const q = (await buy(2000, false)) as { quote: { goodsEur: string; pBaseEurL: string; avgEurL: string; reserveO0L: number; blocked: string | null } };
    expect(q.quote.blocked).toBeNull(); expect(Number(q.quote.avgEurL)).toBeGreaterThanOrEqual(Number(q.quote.pBaseEurL) - 1e-6);
    const r = await buy(2000, true, q.quote.goodsEur) as { replay: boolean };
    const capBefore = await one<{ a: string }>(pool, `SELECT allocated_kg::text AS a FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = 'IT-CORATINA-04'`, [worldId]); // M12-B06 (N3): riserva creata solo al commit
    expect(r.replay).toBe(false);
    const rp = reg.param<{ baseline_oil_density: number; baseline_cultivar: Record<string, { oil_mass_fraction: number }> }>('market.reference_pass_through');
    expect(Number(capBefore.a)).toBeCloseTo(2000 * rp.baseline_oil_density / rp.baseline_cultivar.Coratina!.oil_mass_fraction, 0); // M12-B07-B N3: il tetto condiviso consuma solo i litri acquistati, in kg equivalenti
    const lots = await many<{ id: string; q: string; origin: string }>(pool, `SELECT id, quantity::text AS q, attributes->>'origin' AS origin FROM inventory_lots WHERE company_id = $1 AND product_code = 'OIL'`, [PK.companyId]);
    expect(lots.reduce((a, l) => a + Number(l.q), 0)).toBeCloseTo(2000, 6); expect(lots.every((l) => l.origin === 'npc_purchase')).toBe(true);
    await expect(v3522.npcSell(pool, { worldId, companyId: PK.companyId, lotId: lots[0]!.id, quantity: 100, idempotencyKey: 'quote', now: clock.now(), commit: false })).rejects.toThrow(/NPC/);
    expect(await recon(PK)).toEqual([]);
  });

  it('DEC-248-NRV: svalutazione a fine annata, vendita successiva al valore residuo, nessuna doppia perdita', async () => {
    const F = await player('IT-CORATINA-04', 'Coratina');
    const q = 60; const kg = 10000; const book = 15000; // costo storico volutamente sopra il realizzo
    const lot = await fixtureLot(F, { product: 'FRESH_OLIVES', category: 'oil', qty: kg, value: book, q, cultivar: 'Coratina', attrs: { health: 1, maturity: 'optimal' } });
    const season1End = (await one<{ e: Date }>(pool, 'SELECT ends_at AS e FROM seasons WHERE world_id = $1 AND season_no = 1', [worldId])).e;
    await goTo((season1End.getTime() - epoch.getTime()) / H + 0.01);
    const adj = await one<{ kind: string; amount_eur: string; nrv_eur: string }>(pool, 'SELECT kind, amount_eur::text, nrv_eur::text FROM inv_nrv_adjustments WHERE lot_id = $1', [lot]);
    const nrv = kg * alphaPbase(reg, 'fresh_oil', 'Coratina', q)!.toNumber();
    expect(adj.kind).toBe('writedown'); expect(Number(adj.nrv_eur)).toBeCloseTo(nrv, 1); expect(Number(adj.amount_eur)).toBeCloseTo(book - nrv, 1);
    const l = await one<{ b: string; o: string }>(pool, 'SELECT book_value::text AS b, cost_original::text AS o FROM inventory_lots WHERE id = $1', [lot]);
    expect(Number(l.o)).toBeCloseTo(book, 2); expect(Number(l.b)).toBeCloseTo(nrv, 1);
    expect(await acct(F.companyId, '5810')).toBeCloseTo(book - nrv, 1);
    await v3522.npcSell(pool, { worldId, companyId: F.companyId, lotId: lot, quantity: kg, idempotencyKey: randomUUID(), now: clock.now(), commit: true });
    expect(Math.abs(await acct(F.companyId, '5000'))).toBeCloseTo(Number(l.b), 1); // COGS = valore residuo
    expect((await acct(F.companyId, '5810')) + Math.abs(await acct(F.companyId, '5000'))).toBeCloseTo(book, 1); // perdita totale = costo, una sola volta
    expect(await recon(F)).toEqual([]);
  });

  it('DEC-261 (a)+(c), DEC-253, DEC-260 e P0-09 diagonale: ufficio L1, lead persi liberano capienza, pallet misto, partenza, arrivo, incasso', async () => {
    const D_ = 'IT-NOCELLARA-01';
    const C = await player(D_, 'Nocellara', [], 60000);
    const refs = ['Nocellara|IM|olio GDO|IM|PK06', 'Nocellara|IM|olio GDO|IM|PK07'];
    for (const [k, ref] of refs.entries()) await fixtureLot(C, { product: 'OIL', category: 'EVO', qty: k ? 3000 : 1200, value: k ? 27000 : 10800, q: 90, cultivar: 'Nocellara', attrs: { reference: ref, formatId: ref.split('|')[4], netPerUnit: k ? 5 : 1, units: k ? 600 : 1200, cls: 'EVO', pack: true } });
    for (const ref of refs) expect((await post(C, '/api/v1/commercial/catalog/items', { referenceKey: ref, status: 'active', unitPriceEur: ref.endsWith('PK06') ? '10.80' : '54.00', channels: ['HoReCa'] })).statusCode).toBeLessThan(300);
    let clients = 0; let campaigns = 0;
    for (let i = 0; i < 12 && clients < 20; i++) {
      const pv = (await post(C, '/api/v1/commercial/campaigns/leads/preview', { district: D_, budgetEur: 1000 })).json() as { plan: { leads: number; spendEur: number; blocked: string[] }; crm: { freeProspects: number } };
      if (pv.plan.blocked.length) break;
      const r = (await post(C, '/api/v1/commercial/campaigns/leads', { district: D_, budgetEur: 1000, expectedSpendEur: pv.plan.spendEur.toFixed(2) })).json() as { clients: number; leads: number };
      clients += r.clients; campaigns++;
    }
    const crm = await many<{ stage: string; n: string }>(pool, 'SELECT stage, count(*)::text AS n FROM com_crm_entries WHERE company_id = $1 GROUP BY 1', [C.companyId]);
    const by = Object.fromEntries(crm.map((x) => [x.stage, Number(x.n)]));
    expect(campaigns).toBeGreaterThan(1); // con (a) l'ufficio L1 può ripetere le campagne
    expect(by.client ?? 0).toBe(clients); expect(by.client ?? 0).toBeLessThanOrEqual(25); expect(by.lost ?? 0).toBeGreaterThan(0);
    await goTo(nowH + 24.1);
    const offers = await many<{ id: string }>(pool, `SELECT id FROM com_b2b_orders WHERE company_id = $1 AND status = 'offered'`, [C.companyId]);
    expect(offers.length).toBeGreaterThan(0);
    for (const o of offers) expect((await post(C, `/api/v1/commercial/b2b/offers/${o.id}/accept`, {})).statusCode).toBe(201);
    const groups = await many<{ g: string; n: string }>(pool, `SELECT aggregation_group AS g, count(DISTINCT reference_key)::text AS n FROM com_b2b_orders WHERE company_id = $1 AND sub_pallet GROUP BY 1`, [C.companyId]);
    expect(groups.every((g) => g.g.startsWith('misto:olio'))).toBe(true);
    await goTo(nowH + 24.2);
    const st = await many<{ status: string; reference_key: string; units: number }>(pool, `SELECT status, reference_key, units FROM com_b2b_orders WHERE id = ANY($1::uuid[])`, [offers.map((o) => o.id)]);
    const pe = st.reduce((a, o) => a + o.units / (o.reference_key.endsWith('PK06') ? 600 : 160), 0);
    console.log('[b05b] campagne', campaigns, 'clienti', clients, 'crm', JSON.stringify(by), 'ordini', st.length, 'pallet eq', pe.toFixed(2), 'stati', [...new Set(st.map((x) => x.status))].join(','));
    if (pe >= 1) {
      // M12-B06: estrazioni dipendenti dall'id casuale dell'azienda; si verificano i gruppi effettivamente chiusi a «pallet pronto»
      const agg = await many<{ status: string; aggregation_status: string | null }>(pool, `SELECT status, aggregation_status FROM com_b2b_orders WHERE id = ANY($1::uuid[])`, [offers.map((o) => o.id)]);
      // arrivo dopo 2 minuti reali (prima fascia): ciò che è partito è consegnato; un gruppo pronto può restare in attesa se la scorta
      // non copre tutte le commesse estratte (volume dipendente dall'id casuale dell'azienda: M12-B08, prima falliva a intermittenza)
      const ready = agg.filter((x) => x.aggregation_status === 'pallet_ready');
      expect(ready.every((x) => ['delivered', 'accepted', 'covered'].includes(x.status))).toBe(true);
      expect(ready.some((x) => x.status === 'delivered')).toBe(true);
      // nessuna partenza sotto pallet (M12-B07-B: esclusi gli ordini da pallet intero, senza aggregazione, estratti a seconda dell'id casuale)
      expect(agg.filter((x) => x.aggregation_status !== null && x.aggregation_status !== 'pallet_ready').every((x) => ['accepted', 'covered'].includes(x.status))).toBe(true);
      const xp = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM com_b2b_orders WHERE id = ANY($1::uuid[]) AND delivered_at IS NOT NULL AND delivered_at > dispatched_at`, [offers.map((o) => o.id)]);
      expect(Number(xp.n)).toBe(agg.filter((x) => x.status === 'delivered').length); expect(Number(xp.n)).toBeGreaterThan(0);
      const due = (await one<{ d: Date }>(pool, 'SELECT max(due_at) AS d FROM com_receivables WHERE company_id = $1', [C.companyId])).d;
      await goTo((due.getTime() - epoch.getTime()) / H + 0.5);
      expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM com_receivables WHERE company_id = $1 AND status <> 'collected'`, [C.companyId])).n).toBe('0');
    } else expect(st.every((x) => x.status === 'accepted' || x.status === 'covered')).toBe(true);
    expect(await recon(C)).toEqual([]);
  });
  it('DEC-257 e P0-09 diagonale: il distributore compra confezionati P2P nello stesso distretto (prima fascia) e li rivende ai propri privati', async () => {
    const D_ = 'IT-NOCELLARA-01'; const REF = 'Nocellara|IM|olio GDO|IM|PK06';
    const S = await player(D_, 'Nocellara'); const DI = await player(D_, 'Nocellara', [], 40000);
    const lot = await fixtureLot(S, { product: 'OIL', category: 'EVO', qty: 600, value: 6000, q: 90, cultivar: 'Nocellara', attrs: { reference: REF, formatId: 'PK06', netPerUnit: 1, units: 600, cls: 'EVO', pack: true } });
    const lst = await post(S, '/api/v1/market/p2p/listings', { lotId: lot, quantity: 600, unitPriceEur: '12.00' });
    expect(lst.statusCode).toBe(201); const listingId = (lst.json() as { listingId?: string; id?: string }).listingId ?? (lst.json() as { id: string }).id;
    const q = (await post(DI, `/api/v1/market/p2p/listings/${listingId}/quote`, { quantity: 600, destSiteId: DI.siteId })).json() as { freight?: { ok: boolean; eur: number; basis: string }; totalEur?: string; blocked?: string[] };
    console.log('[b05b] P2P', JSON.stringify(q).slice(0, 400));
    const b = await post(DI, `/api/v1/market/p2p/listings/${listingId}/buy`, { quantity: 600, destSiteId: DI.siteId });
    expect(b.statusCode).toBe(201);
    await goTo(nowH + 1);
    const got = await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM inventory_lots WHERE company_id = $1 AND attributes->>'reference' = $2 AND status = 'available'`, [DI.companyId, REF]);
    expect(Number(got.q)).toBeCloseTo(600, 6);
    expect(await recon(S)).toEqual([]); expect(await recon(DI)).toEqual([]);
  });
});
