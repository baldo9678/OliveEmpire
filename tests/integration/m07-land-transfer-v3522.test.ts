import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { plotAge } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M07-S02 — cessione P2P dei terreni acquistati (procedura di subentro approvata dal proprietario 2026-12-02).
 * Clima SINTETICO DI TEST per avere raccolto reale. Verifiche: momento ammesso (annata non avviata / raccolto chiuso),
 * starter non cedibile, terreno in asta non lavorabile, rilanci concorrenti, chiusura concorrente idempotente,
 * stato biologico ed età invariati, storico conservato, impianto irriguo trasferito con vita residua, un solo raccolto
 * per annata, registri proprietari aggiornati atomicamente, contatori NPC invariati, limite antitrust, quadratura.
 */
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m07lt-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drainOnce = (h: number, w = 'w-lt') => drainDue(pool, v3522.handlersV3522({}), { workerId: w, now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });
const drain = async (h: number) => { for (let i = 0; i < 400; i++) { const r = await drainOnce(h); if (r.processed === 0) break; } };
const goTo = async (h: number) => { clock.set(at(h)); await drain(h); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m07lt'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const code = (r: { json: () => unknown }) => (r.json() as { error?: { code: string } }).error?.code;
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c, a])).b);
const balanced = async (c: string) => (await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d;
/** FIXTURE DI TEST: apporto di capitale. */
const capitalIn = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
type Elig = { id: string; type: string; assetType: string | null; eligible: boolean; reasons: string[]; snapshot: Record<string, unknown> };
const eligible = async (p: P) => ((await get(p, '/api/v1/market/auctions')).json() as { eligible: Elig[] }).eligible;
const auction = async (p: P, id: string) => ((await get(p, '/api/v1/market/auctions')).json() as { auctions: Array<{ id: string; status: string; result: Record<string, unknown> | null }> }).auctions.find((a) => a.id === id)!;
const buyPlot = async (p: P, sku: string) => { const r = await post(p, '/api/v1/land/purchases', { districtId: 'IT-NOCELLARA-01', sku }); expect(r.statusCode, r.body).toBe(201); return r.json() as { plotId: string; totalEur: string }; };
const state = (plotId: string) => one<Record<string, string | number | null>>(pool,
  `SELECT p.company_id, p.purchase_age, p.acquired_season_no, p.acquired_at::text, p.origin, s.health::text, s.fertility::text, s.reserves::text, s.last_pruning_season, s.renewed_season_no, s.renewal_age
     FROM agri_plots p JOIN agri_plot_state s ON s.plot_id = p.id WHERE p.id = $1`, [plotId]);
const counters = (c: string) => many<{ sku: string; count: number }>(pool, 'SELECT sku, count FROM land_sku_counters WHERE company_id = $1 ORDER BY sku', [c]);
const controlled = async () => (await one<{ h: string }>(pool, `SELECT controlled_ha::text AS h FROM district_land_ledger WHERE world_id = $1 AND district_id = 'IT-NOCELLARA-01'`, [worldId])).h;

let S: P; let B: P; let B2: P; let B3: P; let P1: string; let P2: string;
beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M07 terreni', epochAt: epoch, seed: 'm07lt', clockMode: 'virtual', climateMode: 'synthetic_test' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M07 terreni', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  S = await player('Venditore'); B = await player('Acquirente'); B2 = await player('Acquirente 2'); B3 = await player('Acquirente antitrust');
  await capitalIn(S.companyId, '300000.00');
  P1 = (await buyPlot(S, 'NOCELLARA-T-5-5')).plotId;
  P2 = (await buyPlot(S, 'NOCELLARA-T-5-10')).plotId;
  // FIXTURE DI TEST: B3 controlla già 23.420 ha del distretto (area nominale 117.150 ha, limite 20%), con stato agronomico iniziale
  const fx = await one<{ id: string }>(pool, `INSERT INTO agri_plots(world_id, company_id, district_id, sku, cultivar, tech, purchase_age, ha, acquired_season_no, acquired_at, origin)
    VALUES ($1,$2,'IT-NOCELLARA-01','NOCELLARA-T-5-50','Nocellara','T',5,23420,1,$3,'npc_purchase') RETURNING id`, [worldId, B3.companyId, at(1)]);
  await pool.query('INSERT INTO agri_plot_state(plot_id, health, fertility, reserves, state_season_no) SELECT $1, health, fertility, reserves, 1 FROM agri_plot_state WHERE plot_id = $2', [fx.id, P1]);
}, 600_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M07-S02 — cessione dei terreni: annata non avviata', () => {
  it('starter mai cedibile; asta del terreno; terreno in asta non lavorabile; rilanci e chiusura concorrenti; subentro con stato e contatori invariati', async () => {
    const el = await eligible(S);
    expect(el.filter((e) => e.type === 'terreno' && e.id !== P1 && e.id !== P2).every((e) => !e.eligible && e.reasons.some((r) => /starter/i.test(r)))).toBe(true);
    const starter = el.find((e) => e.type === 'terreno' && e.id !== P1 && e.id !== P2)!;
    expect(code(await post(S, '/api/v1/market/auctions', { assetType: 'agri_plot', assetId: starter.id, startPriceEur: '1000.00' }))).toBe('ACTION_BLOCKED');
    const e1 = el.find((e) => e.id === P1)!;
    expect(e1).toMatchObject({ eligible: true, assetType: 'agri_plot' });
    expect(e1.snapshot).toMatchObject({ basis: 'before_season_work', seasonNo: 1 });

    const before = await state(P1); const cB = await counters(B.companyId); const cS = await counters(S.companyId); const ctl = await controlled();
    const sellerLand0 = await acct(S.companyId, '1500'); const buyerLand0 = await acct(B.companyId, '1500');
    const landBook = Number((await one<{ t: string }>(pool, 'SELECT total_eur::text AS t FROM land_purchases WHERE plot_id = $1', [P1])).t);

    const pub = await post(S, '/api/v1/market/auctions', { assetType: 'agri_plot', assetId: P1, startPriceEur: '60000.00' });
    expect(pub.statusCode, pub.body).toBe(201);
    const id = (pub.json() as { auctionId: string }).auctionId;
    // terreno in asta: nessuna nuova lavorazione, nessun impianto
    const prune = await post(S, '/api/v1/agronomy/operations', { kind: 'pruning', request: { districtId: 'IT-NOCELLARA-01', plotIds: [P1], intensity: 'ordinary', mode: 'ct' }, acceptPartial: true });
    expect([prune.statusCode, code(prune)]).toEqual([409, 'ACTION_BLOCKED']);
    expect(code(await post(S, `/api/v1/agronomy/plots/${P1}/irrigation`, {}))).toBe('ACTION_BLOCKED');

    // rilanci concorrenti allo stesso minimo: uno solo in testa
    const [x, y] = await Promise.all([post(B, `/api/v1/market/auctions/${id}/bid`, { amountEur: '60000.00' }), post(B2, `/api/v1/market/auctions/${id}/bid`, { amountEur: '60000.00' })]);
    expect([x, y].filter((r) => r.statusCode === 201)).toHaveLength(1);
    if (x.statusCode !== 201) expect((await post(B, `/api/v1/market/auctions/${id}/bid`, { amountEur: '61000.00' })).statusCode).toBe(201);

    // chiusura concorrente (due worker): un solo trasferimento
    clock.set(at(26));
    await Promise.all([drainOnce(26, 'w-a'), drainOnce(26, 'w-b')]);
    await drain(26);
    const a = await auction(S, id);
    expect(a.status).toBe('sold');
    expect(a.result).toMatchObject({ buyerCompanyId: B.companyId });
    expect((await many(pool, 'SELECT 1 FROM agri_plot_transfers WHERE auction_id = $1', [id])).length).toBe(1);

    // stato biologico, età e identità invariati; cambia solo il proprietario
    const after = await state(P1);
    expect({ ...after, company_id: null }).toEqual({ ...before, company_id: null });
    expect(after.company_id).toBe(B.companyId);
    expect(plotAge(Number(after.purchase_age), Number(after.acquired_season_no), 1)).toBe(plotAge(Number(before.purchase_age), Number(before.acquired_season_no), 1));
    // contatori NPC e superficie controllata del distretto invariati
    expect(await counters(B.companyId)).toEqual(cB);
    expect(await counters(S.companyId)).toEqual(cS);
    expect(await controlled()).toBe(ctl);
    // registro dei subentri
    const tr = await one<{ basis: string; seller_company_id: string; buyer_company_id: string; state_snapshot: Record<string, unknown> }>(pool, 'SELECT basis, seller_company_id, buyer_company_id, state_snapshot FROM agri_plot_transfers WHERE auction_id = $1', [id]);
    expect(tr).toMatchObject({ basis: 'before_season_work', seller_company_id: S.companyId, buyer_company_id: B.companyId });
    // contabilità: venditore storna il terreno a libro, differenza su 4950/5950; acquirente capitalizza prezzo + commissione 2%
    const price = Number(a.result!.priceEur); const fee = Number(a.result!.feeEur);
    expect(fee).toBeCloseTo(price * 0.02, 2);
    expect(await acct(S.companyId, '1500')).toBeCloseTo(sellerLand0 - landBook, 2);
    expect(await acct(B.companyId, '1500')).toBeCloseTo(buyerLand0 + price + fee, 2);
    const diff = price - landBook;
    expect(diff > 0 ? await acct(S.companyId, '4950') : await acct(S.companyId, '5950')).toBeCloseTo(Math.abs(diff), 2);
    for (const c of [S, B, B2]) expect(await balanced(c.companyId)).toBe('0.00');
    // il venditore non opera più sul terreno; l'acquirente lo vede tra i suoi
    const sPrune = await post(S, '/api/v1/agronomy/operations', { kind: 'pruning', request: { districtId: 'IT-NOCELLARA-01', plotIds: [P1], intensity: 'ordinary', mode: 'ct' }, acceptPartial: true });
    expect(code(sPrune)).toBe('NOT_FOUND');
    expect(((await get(B, '/api/v1/land/plots')).json() as { plots: Array<{ id: string }> }).plots.some((p) => p.id === P1)).toBe(true);
  });

  it('annata avviata dall’acquirente: cessione bloccata finché il raccolto non è chiuso', async () => {
    // materiali e trattamento del programma ordinario (come la simulazione M03)
    for (const sku of ['CO01', 'CO02', 'CO03', 'CO04']) expect((await post(B, '/api/v1/agronomy/materials/orders', { districtId: 'IT-NOCELLARA-01', sku, qtyKg: 3000, supplierTier: 'locale' })).statusCode).toBe(201);
    await goTo(27);
    const r = await post(B, '/api/v1/agronomy/operations', { kind: 'treatment', request: { districtId: 'IT-NOCELLARA-01', plotIds: [P1], mode: 'ct', ctTier: 'M', passes: ['CO01', 'CO02_A', 'CO02_B', 'CO03', 'CO04_A', 'CO04_B'].map((passId) => ({ passId })) }, acceptPartial: true });
    expect(r.statusCode, r.body).toBe(201);
    let e = (await eligible(B)).find((x) => x.id === P1)!;
    expect(e.eligible).toBe(false);
    expect(e.reasons.join(' ')).toMatch(/autorizzate o in corso/);
    await goTo(60);
    e = (await eligible(B)).find((x) => x.id === P1)!;
    expect(e.eligible).toBe(false);
    expect(e.reasons.join(' ')).toMatch(/Annata 1 avviata e raccolto non chiuso/);
  });
});

describe('M07-S02 — cessione dei terreni: raccolto chiuso, impianto irriguo, antitrust', () => {
  it('raccolto dell’annata completato dal venditore: subentro con irrigazione, nessun secondo raccolto, limite antitrust dell’acquirente', async () => {
    // impianto irriguo sul terreno P2 (venditore), poi raccolta completa dell'annata
    const q = (await get(S, `/api/v1/agronomy/plots/${P2}/irrigation/quote`)).json() as { quote: { quoteToken: string; capexEur: string } };
    expect((await post(S, `/api/v1/agronomy/plots/${P2}/irrigation`, { quoteToken: q.quote.quoteToken, expectedCapexEur: q.quote.capexEur })).statusCode).toBe(201);
    await goTo(110);
    const h = await post(S, '/api/v1/agronomy/operations', { kind: 'harvest', request: { districtId: 'IT-NOCELLARA-01', plotIds: [P2], method: 'manual', destination: 'table', mode: 'own', workers: 40 }, acceptPartial: true });
    expect(h.statusCode, h.body).toBe(201);
    await goTo(140);
    expect(await maybeOne(pool, `SELECT 1 FROM agri_passes WHERE plot_id = $1 AND season_no = 1 AND kind = 'harvest' AND status = 'completed'`, [P2])).not.toBeNull();
    const harvested0 = (await one<{ k: string }>(pool, 'SELECT harvested_kg::text AS k FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [P2])).k;
    expect(Number(harvested0)).toBeGreaterThan(0);
    const freshSeller0 = (await one<{ k: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS k FROM inventory_lots WHERE company_id = $1 AND product_code = 'FRESH_OLIVES'`, [S.companyId])).k;

    const e2 = (await eligible(S)).find((x) => x.id === P2)!;
    expect(e2).toMatchObject({ eligible: true });
    expect(e2.snapshot).toMatchObject({ basis: 'harvest_closed', irrigation: true });
    const before = await state(P2);
    const irr0 = await one<{ capex: string; dep: string }>(pool, 'SELECT capex_eur::text AS capex, depreciated_eur::text AS dep FROM agri_irrigation WHERE plot_id = $1', [P2]);
    const pub = await post(S, '/api/v1/market/auctions', { assetType: 'agri_plot', assetId: P2, startPriceEur: '150000.00' });
    expect(pub.statusCode, pub.body).toBe(201);
    const id = (pub.json() as { auctionId: string }).auctionId;

    // B3 controlla già quasi il 20% dell'area nominale del distretto (FIXTURE DI TEST in beforeAll) → offerta bloccata
    const pv = (await post(B3, `/api/v1/market/auctions/${id}/bid/preview`, { amountEur: '150000.00' }, null)).json() as { blocked: string[] };
    expect(pv.blocked.join(' ')).toMatch(/Limite aziendale del distretto superato/);
    expect(code(await post(B3, `/api/v1/market/auctions/${id}/bid`, { amountEur: '150000.00' }))).toBe('ACTION_BLOCKED');
    await capitalIn(B2.companyId, '200000.00');
    expect((await post(B2, `/api/v1/market/auctions/${id}/bid`, { amountEur: '150000.00' })).statusCode).toBe(201);

    await goTo(164.5);
    const a = await auction(S, id);
    expect(a.status).toBe('sold');
    // stato e storico conservati; raccolto e lotti restano al venditore; l'annata resta chiusa alla raccolta
    const after = await state(P2);
    expect({ ...after, company_id: null }).toEqual({ ...before, company_id: null });
    expect((await one<{ k: string; c: boolean }>(pool, 'SELECT harvested_kg::text AS k, harvest_closed AS c FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [P2]))).toEqual({ k: harvested0, c: true });
    expect((await one<{ k: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS k FROM inventory_lots WHERE company_id = $1 AND product_code = 'FRESH_OLIVES'`, [S.companyId])).k).toBe(freshSeller0);
    expect((await many(pool, `SELECT 1 FROM agri_passes WHERE plot_id = $1 AND company_id = $2`, [P2, S.companyId])).length).toBeGreaterThan(0); // storico lavorazioni
    const hq = (await post(B2, '/api/v1/agronomy/operations/quote', { kind: 'harvest', request: { districtId: 'IT-NOCELLARA-01', plotIds: [P2], method: 'manual', destination: 'oil', mode: 'own', workers: 40 } }, null)).json() as { quote: { passes: Array<{ status: string; blockReason?: string; reason?: string }> } };
    expect(JSON.stringify(hq)).toMatch(/un solo raccolto per appezzamento e annata/);
    // impianto irriguo passato con il terreno: proprietario, costo dell'acquirente, vita residua
    const irr = await one<{ company_id: string; capex: string; phys: string; dep: string; life: number }>(pool, 'SELECT company_id, owner_cost_eur::text AS capex, capex_eur::text AS phys, depreciated_eur::text AS dep, life_annate AS life FROM agri_irrigation WHERE plot_id = $1', [P2]);
    expect(irr.phys).toBe(irr0.capex); // costo fisico d'installazione immutabile (base della manutenzione)
    expect(irr.company_id).toBe(B2.companyId);
    expect(irr.dep).toBe('0.00');
    const price = Number(a.result!.priceEur); const fee = Number(a.result!.feeEur);
    const landBook = Number((await one<{ t: string }>(pool, 'SELECT total_eur::text AS t FROM land_purchases WHERE plot_id = $1', [P2])).t);
    const irrNet = Number(irr0.capex) - Number(irr0.dep);
    expect(Number(irr.capex)).toBeCloseTo(Math.floor(((price + fee) * irrNet / (landBook + irrNet)) * 100) / 100, 2);
    expect(await acct(B2.companyId, '1500') + await acct(B2.companyId, '1510')).toBeCloseTo(price + fee, 2);
    // chiusura d'annata: ammortamento e manutenzione dell'impianto all'acquirente, una sola volta
    await goTo(168.5);
    const ch = await many<{ company_id: string }>(pool, `SELECT company_id FROM agri_asset_season_charges WHERE asset_type = 'irrigation' AND asset_id = $1 AND season_no = 1`, [P2]);
    expect(ch).toEqual([{ company_id: B2.companyId }]);
    const ps = await one<{ h: string; l: string; y: string }>(pool, 'SELECT harvested_kg::text AS h, lost_kg::text AS l, crop_yield_kg::text AS y FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = 1', [P2]);
    expect(Number(ps.h) + Number(ps.l)).toBeCloseTo(Number(ps.y), 2); // nessuna duplicazione di massa
    expect(Number(ps.h)).toBeLessThanOrEqual(Number(ps.y) + 1e-6);
    for (const c of [S, B, B2, B3]) expect(await balanced(c.companyId)).toBe('0.00');
    for (const c of [S, B2]) expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, c.companyId))).toEqual([]);
    expect((await many(pool, `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND status = 'dead'`, [worldId])).length).toBe(0);
  });
});
