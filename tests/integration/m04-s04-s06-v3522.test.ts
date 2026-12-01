import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { constructionQuote, oilYield } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M04-S04/S05/S06 su PostgreSQL isolato. Fixture dichiarate: capitale di test, livello giocatore via SQL (M09 assente),
 * lotti di olive fresche `insertFreshLotForTest` (marcati `fixture`) per isolare le pipeline dalla biologia M03.
 * La filiera completa con raccolta reale è in `m04-simulation-filiera.test.ts`.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m04b-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let now = 1;
const goTo = async (h: number) => { for (let i = 0; i < 60; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m04b', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); now = h; };
interface P { token: string; companyId: string }
async function player(name: string, district = 'IT-NOCELLARA-01', cultivar = 'Nocellara'): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m04b'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: district, cultivar, tech: cultivar === 'Coratina' ? 'I' : 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c, code])).b);
const balanced = async (c: string) => Number((await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d).toFixed(2);
const capital = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-capital:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const level = (c: string, l: number) => pool.query('UPDATE companies SET player_level = $2 WHERE id = $1', [c, l]);
const err = (r: { json: () => unknown }) => r.json() as { error: { code: string; message: string; details?: { reason?: string } } };
const fresh = (p: P, district: string, cultivar: string, category: string, kg: number, maturity: { table: 'green' | 'turning' | 'black'; oil: 'early' | 'optimal' | 'late' } = { table: 'turning', oil: 'optimal' }) =>
  withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: p.companyId, districtId: district, cultivar, category, kg, bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity, at: clock.now() }));
const deliver = (p: P, lotIds: string[]) => post(p, '/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds }, null);
const invariants = async (c: string) => expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, c))).toEqual([]);

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M04b', epochAt: epoch, seed: 'm04b', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M04b', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M04-S04 — magazzino (OE-059), costruzione con SAL (OE-060)', () => {
  it('ampliamento indipendente del magazzino: differenza pagata, posti pallet nuovi dopo il completamento', async () => {
    const p = await player('Magazzino'); await capital(p.companyId, '500000.00'); await level(p.companyId, 12);
    const s = ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
    const r = await post(p, `/api/v1/industry/sites/${s}/expansions`, { building: 'warehouse' });
    expect(r.statusCode).toBe(201);
    expect((r.json() as { totalEur: string }).totalEur).toBe('29800.00');
    await goTo(now + 12.01);
    const ov = (await get(p, '/api/v1/industry/sites')).json() as { sites: Array<{ buildings: Array<{ kind: string; level: number; palletPlaces?: number }> }> };
    expect(ov.sites[0]!.buildings.find((b) => b.kind === 'warehouse')).toMatchObject({ level: 2 });
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('costruzione: tranche SAL all’avanzamento, sospensione se manca cassa, ripresa e completamento; conta nel limite sedi', async () => {
    const p = await player('Cantiere'); await level(p.companyId, 50);
    const l = { production: 5, warehouse: 5, office: 5 };
    const q = constructionQuote(reg, l);
    const pv = (await post(p, '/api/v1/industry/construction/preview', l, null)).json() as { blocked: string | null; totalEur: string; durationH: number };
    expect([pv.blocked, pv.durationH]).toEqual([null, q.durationH]);
    const first = q.tranches[0]!.amountEur.toNumber();
    await capital(p.companyId, (first - 250000 + 1000).toFixed(2)); // FIXTURE: cassa sufficiente per la sola prima tranche
    const t0 = now;
    const r = await post(p, '/api/v1/industry/construction', { districtId: 'IT-NOCELLARA-03', levels: l, expectedTotalEur: pv.totalEur });
    expect(r.statusCode).toBe(201);
    const siteId = (r.json() as { siteId: string }).siteId;
    expect(await acct(p.companyId, '1500')).toBeGreaterThan(0); // terreno nella prima tranche
    expect(err(await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).error.details?.reason).toBe('SITE_LIMIT');
    await goTo(t0 + q.durationH * 0.3 + 0.01);
    let c = (await get(p, '/api/v1/industry/construction')).json() as { constructions: Array<{ status: string; suspendedReason: string | null; progressH: number }> };
    expect(c.constructions[0]!.status).toBe('suspended');
    expect(c.constructions[0]!.suspendedReason).toMatch(/Tranche SAL 2/);
    await capital(p.companyId, q.totalEur.toFixed(2));
    await goTo(now + 5); // nessun avanzamento durante la sospensione
    expect(((await get(p, '/api/v1/industry/construction')).json() as typeof c).constructions[0]!.progressH).toBeCloseTo(q.durationH * 0.3, 1);
    expect(((await post(p, `/api/v1/industry/sites/${siteId}/construction/resume`, {}, null)).json() as { status: string }).status).toBe('running');
    await goTo(now + q.durationH * 0.7 + 0.1);
    c = (await get(p, '/api/v1/industry/construction')).json() as typeof c;
    expect(c.constructions[0]!.status).toBe('completed');
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_sites WHERE id = $1', [siteId])).status).toBe('active');
    expect(await acct(p.companyId, '1500')).toBeCloseTo(q.landEur.toNumber(), 2);
    expect(await acct(p.companyId, '1520')).toBeCloseTo(q.totalEur.minus(q.landEur).toNumber(), 2);
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM storage_locations WHERE company_id = $1 AND type = 'intake_queue'`, [p.companyId])).n).toBe('1');
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('M04-S04/S05 — coda automatica, crivellatura, vasche, campagne, secondarie, Californiana', () => {
  let p: P; let siteId: string;
  it('conferimento → coda CR con capienza delle vasche prenotata; rifiuto atomico se lo spazio non basta; massa e costo conservati', async () => {
    p = await player('Mensa'); await capital(p.companyId, '300000.00');
    siteId = ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
    const lot0 = await fresh(p, 'IT-NOCELLARA-01', 'Nocellara', 'table_large', 5000);
    const r0 = await deliver(p, [lot0]);
    expect(r0.statusCode).toBe(409); // nessuna CR nella sede
    expect(err(r0).error.message).toMatch(/crivellatrice/);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, { family: 'CR', level: 1 })).statusCode).toBe(201);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'silo_block', level: 1 })).statusCode).toBe(201);
    const big = await fresh(p, 'IT-NOCELLARA-01', 'Nocellara', 'table_large', 20000);
    const rb = await deliver(p, [big]);
    expect(err(rb).error.details?.reason).toBe('NO_SILO_SPACE');
    expect((await one<{ status: string; location_id: string }>(pool, 'SELECT status, location_id FROM inventory_lots WHERE id = $1', [big])).status).toBe('available'); // rollback
    const r = await deliver(p, [lot0]);
    expect(r.statusCode).toBe(200);
    const q = (await get(p, `/api/v1/industry/sites/${siteId}/queue`)).json() as { families: Array<{ family: string; ratePerRealH: number; backlogKg: number }>; jobs: Array<{ status: string; endAt: string; costEur: string }> };
    const cr = q.families.find((f) => f.family === 'CR')!;
    expect(q.jobs[0]).toMatchObject({ status: 'running', costEur: '425.00' });
    expect(cr.backlogKg).toBe(5000);
    const t0 = now; await goTo(t0 + 5000 / cr.ratePerRealH + 0.05);
    const m = (await get(p, `/api/v1/industry/sites/${siteId}/silos`)).json() as { tanks: Array<{ kg: number; cultivar: string | null; calibre: string | null; state: string }> };
    const filled = m.tanks.filter((t) => t.kg > 0);
    expect(filled.map((t) => t.kg)).toEqual([3000, 2000]);
    expect(filled.every((t) => t.cultivar === 'Nocellara' && t.calibre === 'large' && t.state === 'in attesa')).toBe(true);
    const crm = await one<{ work_h: string; condition: string }>(pool, `SELECT work_h::text, condition::text FROM ind_assets WHERE site_id = $1 AND family = 'CR'`, [siteId]);
    expect(Number(crm.work_h)).toBeGreaterThan(0);
    expect(Number(crm.condition)).toBeLessThan(100);
    const book = await one<{ v: string; kg: string }>(pool, `SELECT sum(book_value)::text AS v, sum(quantity)::text AS kg FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE s.type = 'mensa_silo' AND l.company_id = $1 AND l.status = 'available'`, [p.companyId]);
    expect([Number(book.kg), Number(book.v)]).toEqual([5000, 2500 + 425]);
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });

  it('campagna GR su 2 vasche: un’unica autorizzazione, resa 0,90, flag annuale, Q e scadenza dal trattamento', async () => {
    const body = { method: 'GR', cultivar: 'Nocellara', calibre: 'large', tankCount: 2 };
    const pv = (await post(p, `/api/v1/industry/sites/${siteId}/campaigns/preview`, body, null)).json() as { blocked: string | null; quote: { kg: number; outputKg: number; costEur: string; durationH: number } };
    expect(pv.blocked).toBeNull();
    expect(pv.quote).toMatchObject({ kg: 5000, outputKg: 4500, costEur: '1150.00', durationH: 70 });
    expect(((await post(p, `/api/v1/industry/sites/${siteId}/campaigns/preview`, { ...body, method: 'CA' }, null)).json() as { blocked: string }).blocked).toMatch(/non ammesso/);
    const k = key();
    expect((await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, { ...body, expectedCostEur: '1150.00' }, k)).statusCode).toBe(201);
    expect(((await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, body, k)).json() as { created: boolean }).created).toBe(false);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, body)).statusCode).toBe(409);
    await goTo(now + 70.01);
    const m = (await get(p, `/api/v1/industry/sites/${siteId}/silos`)).json() as { tanks: Array<{ kg: number; state: string; lots: Array<{ product: string; category: string; kg: number }> }> };
    const mature = m.tanks.filter((t) => t.state === 'maturo');
    expect(mature.flatMap((t) => t.lots).reduce((s, l) => s + l.kg, 0)).toBeCloseTo(4500, 6);
    expect(mature.flatMap((t) => t.lots).every((l) => l.product === 'TABLE_OLIVES' && l.category === 'GR')).toBe(true);
    // nuova consegna: le vasche con campagna dell'annata non ricevono più, va nelle vuote
    const lot = await fresh(p, 'IT-NOCELLARA-01', 'Nocellara', 'table_large', 1000);
    expect((await deliver(p, [lot])).statusCode).toBe(200);
    const res = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM ind_space_reservations r JOIN ind_silo_tanks t ON t.location_id = r.location_id WHERE t.site_id = $1 AND r.state = 'active' AND t.campaign_season IS NOT NULL`, [siteId]);
    expect(res.n).toBe('0');
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });

  it('secondarie: DN mancante bloccata; GR denocciolate con DN (noccioli 18%); marinate senza olio bloccate (niente olio gratuito)', async () => {
    const lot = (await one<{ id: string }>(pool, `SELECT l.id FROM inventory_lots l WHERE l.company_id = $1 AND l.product_code = 'TABLE_OLIVES' AND l.status = 'available' ORDER BY l.quantity DESC LIMIT 1`, [p.companyId])).id;
    let pv = (await post(p, `/api/v1/industry/sites/${siteId}/secondary/preview`, { lotId: lot, product: 'denocciolate', kg: 1000 }, null)).json() as { blocked: string[]; chain: { outKg: number; wasteKg: number; processEur: string; realH: number } | null };
    expect(pv.blocked.join(' ')).toMatch(/Manca la macchina DN/);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, { family: 'DN', level: 1 })).statusCode).toBe(201);
    pv = (await post(p, `/api/v1/industry/sites/${siteId}/secondary/preview`, { lotId: lot, product: 'denocciolate', kg: 1000 }, null)).json() as typeof pv;
    expect(pv.blocked).toEqual([]);
    expect(pv.chain).toMatchObject({ outKg: 820, wasteKg: 180, processEur: '150.00' });
    const mar = (await post(p, `/api/v1/industry/sites/${siteId}/secondary/preview`, { lotId: lot, product: 'marinate', kg: 1000 }, null)).json() as typeof pv;
    expect(mar.blocked.join(' ')).toMatch(/Manca la macchina CO|Olio insufficiente/);
    const r = await post(p, `/api/v1/industry/sites/${siteId}/secondary`, { lotId: lot, product: 'denocciolate', kg: 1000, expectedCashEur: '150.00' });
    expect(r.statusCode).toBe(201);
    await goTo(now + pv.chain!.realH + 0.05);
    const out = await one<{ id: string; quantity: string; category_code: string }>(pool, `SELECT id, quantity::text, category_code FROM inventory_lots WHERE company_id = $1 AND category_code = 'GR:denocciolate'`, [p.companyId]);
    expect([Number(out.quantity), out.category_code]).toEqual([820, 'GR:denocciolate']);
    const lin = await one<{ q: string }>(pool, 'SELECT sum(consumed_quantity)::text AS q FROM lot_lineage WHERE child_lot_id = $1', [out.id]);
    expect(Number(lin.q)).toBe(820); // registrato come quantità prodotta dal genitore (massa d'uscita)
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });

  it('Californiana: campagna CA (Cerignola) WIP non commerciabile; CF→ST preventivabile ma non autorizzabile senza M05', async () => {
    await pool.query(`UPDATE ind_sites SET intake_policy = 'both' WHERE id = $1`, [siteId]);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'silo_block', level: 1 })).statusCode).toBe(201);
    const lot = await fresh(p, 'IT-NOCELLARA-01', 'Cerignola', 'table_medium', 1500, { table: 'green', oil: 'early' });
    expect((await deliver(p, [lot])).statusCode).toBe(200);
    await goTo(now + 6);
    const c = await post(p, `/api/v1/industry/sites/${siteId}/campaigns`, { method: 'CA', cultivar: 'Cerignola', calibre: 'medium', tankCount: 1 });
    expect(c.statusCode).toBe(201);
    await goTo(now + 28.05);
    const ca = await one<{ id: string; attributes: { wip: boolean } }>(pool, `SELECT id, attributes FROM inventory_lots WHERE company_id = $1 AND category_code = 'CA' AND status = 'available'`, [p.companyId]);
    expect(ca.attributes.wip).toBe(true);
    const st = (await post(p, `/api/v1/industry/sites/${siteId}/california/preview`, { lotId: ca.id, formatId: 'PK05' }, null)).json() as { authorize: { blocked: Array<{ reason: string }> }; st: unknown };
    expect(st.authorize.blocked.map((b) => b.reason)).toEqual(expect.arrayContaining(['FORMAT', 'NO_LINE', 'MODULE']));
    expect(st.st).toBeNull();
  });
});

describe('M04-S06 — molitura, analisi, travaso, collegamento al blend', () => {
  it('olio: coda FR → lotto in inox con analisi del server; resa e residuo; travaso 0,01 €/L senza rinnovare l’istantanea', async () => {
    const p = await player('Frantoio', 'IT-CORATINA-01', 'Coratina'); await capital(p.companyId, '300000.00');
    const siteId = ((await post(p, '/api/v1/industry/sites/rent', { districtId: 'IT-CORATINA-01', level: 1 })).json() as { siteId: string }).siteId;
    expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, { family: 'FR', level: 1 })).statusCode).toBe(201);
    for (let i = 0; i < 2; i++) expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'inox', level: 1 })).statusCode).toBe(201);
    const lot = await fresh(p, 'IT-CORATINA-01', 'Coratina', 'oil', 10000);
    expect((await deliver(p, [lot])).statusCode).toBe(200);
    const q = (await get(p, `/api/v1/industry/sites/${siteId}/queue`)).json() as { families: Array<{ family: string; ratePerRealH: number }> };
    await goTo(now + 10000 / q.families.find((f) => f.family === 'FR')!.ratePerRealH + 0.05);
    const y = oilYield(reg, 'Coratina', 'optimal', 10000);
    const oil = await one<{ id: string; quantity: string; book_value: string; location_id: string; last_quality_at: Date }>(pool, `SELECT id, quantity::text, book_value::text, location_id, last_quality_at FROM inventory_lots WHERE company_id = $1 AND product_code = 'OIL'`, [p.companyId]);
    expect(Number(oil.quantity)).toBeCloseTo(y.liters.toNumber(), 4);
    expect(Number(oil.book_value)).toBeCloseTo(5000 + 1400, 2);
    const an = (await get(p, `/api/v1/industry/lots/${oil.id}/analysis`)).json() as { now: { cls: string; q: number }; generation: { waitingH: number; massFraction: number }; genealogy: { parents: Array<{ lotId: string }> }; projection: unknown[] };
    expect(['EVO', 'vergine']).toContain(an.now.cls);
    expect(an.generation.massFraction).toBeCloseTo(y.massFraction, 9);
    expect(an.genealogy.parents).toHaveLength(1);
    expect(an.projection).toHaveLength(3);
    const tanks = (await many<{ id: string }>(pool, `SELECT s.id FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE a.site_id = $1 AND s.type = 'inox_tank' ORDER BY a.acquired_at`, [siteId])).map((x) => x.id);
    const target = tanks.find((t) => t !== oil.location_id)!;
    const tp = (await post(p, `/api/v1/industry/sites/${siteId}/transfer/preview`, { lotId: oil.id, quantity: 1000, targetLocationId: target }, null)).json() as { blocked: string[]; costEur: string };
    expect(tp).toMatchObject({ blocked: [], costEur: '10.00' });
    const tr = await post(p, `/api/v1/industry/sites/${siteId}/transfer`, { lotId: oil.id, quantity: 1000, targetLocationId: target });
    expect(tr.statusCode).toBe(201);
    const moved = await one<{ quantity: string; last_quality_at: Date; book_value: string }>(pool, 'SELECT quantity::text, last_quality_at, book_value::text FROM inventory_lots WHERE id = $1', [(tr.json() as { lotId: string }).lotId]);
    expect(Number(moved.quantity)).toBe(1000);
    expect(moved.last_quality_at.getTime()).toBe(oil.last_quality_at.getTime());
    expect(Number(moved.book_value)).toBeCloseTo(6400 * 1000 / y.liters.toNumber() + 10, 2);
    // il blend vede l'olio prodotto (servono due cultivar: con una sola il laboratorio rifiuta)
    const bp = (await post(p, `/api/v1/industry/sites/${siteId}/blend/preview`, { recipe: [{ cultivar: 'Coratina', sharePct: 100 }], lotIds: [oil.id] }, null)).json() as { ok: boolean; errors: string[] };
    expect(bp.ok).toBe(false);
    expect(bp.errors.join(' ')).toMatch(/Da 2 a 3/);
    expect(await balanced(p.companyId)).toBe('0.00'); await invariants(p.companyId);
  });
  it('chiusura d’annata: manutenzione automatica delle macchine che hanno lavorato (condizione ripristinata, costo per punti)', async () => {
    await goTo(168 * 2 + 1);
    const ch = await many<{ maintenance_eur: string }>(pool, `SELECT c.maintenance_eur::text FROM ind_season_charges c JOIN ind_assets a ON a.id = c.asset_id WHERE c.asset_type = 'machine' AND a.family IN ('CR','FR') AND c.season_no = 1`);
    expect(ch.length).toBeGreaterThan(0);
    expect(ch.every((c) => Number(c.maintenance_eur) > 0)).toBe(true);
    const cond = await many<{ condition: string }>(pool, `SELECT condition::text FROM ind_assets WHERE family IN ('CR','FR')`);
    expect(cond.every((c) => Number(c.condition) === 100)).toBe(true);
  });
});
