import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { complexValue, machineTechnicalCost, rentQuote, type OilAnalysis } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M04-S01/S02/S03 su PostgreSQL isolato. Fixture dichiarate nel punto d'uso: (1) apporto di capitale di test per
 * superare la liquidità dello starter, (2) livello giocatore impostato via SQL perché la progressione (M09) non esiste,
 * (3) ore strutturali consumate impostate via SQL perché le pipeline produttive arrivano in M04-S04+, (4) lotti d'olio
 * inseriti con `insertOilLotForTest` (marcati `fixture: test`) perché la molitura arriva in M04-S04/S05.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z');
const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
let worldId: string;
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0;
const key = () => `m04-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drain = async (h: number) => { for (let i = 0; i < 40; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m04', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m04'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Azienda ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const cash = async (c: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [c])).b);
const acct = async (c: string, code: string) => Number((await one<{ b: string }>(pool, `SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2`, [c, code])).b);
const balanced = async (c: string) => Number((await one<{ d: string }>(pool, 'SELECT (coalesce(sum(debit),0) - coalesce(sum(credit),0))::text AS d FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.company_id = $1', [c])).d).toFixed(2);
/** FIXTURE (1): apporto di capitale di test, dichiarato, per esercitare investimenti oltre la liquidità dello starter. */
const capital = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-capital:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale',
  lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
/** FIXTURE (2): livello giocatore (la progressione è M09). */
const level = (c: string, l: number) => pool.query('UPDATE companies SET player_level = $2 WHERE id = $1', [c, l]);
const buySite = async (p: P, lv = 1, k = key()) => post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: lv }, k);
const err = (r: { json: () => unknown }) => r.json() as { error: { code: string; message: string; details?: { reason?: string } } };

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M04', epochAt: epoch, seed: 'm04', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M04', sessionTtlHours: 24 * 30 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M04-S01 — immobili: acquisto atomico, limiti, affitto e scadenze, ampliamenti', () => {
  it('offerte: livello 1 acquistabile, livelli superiori bloccati con motivo; acquisto atomico, idempotente e in quadratura', async () => {
    const p = await player('Immobili');
    const o = (await get(p, '/api/v1/industry/property/offers')).json() as { ready: Array<{ level: number; totalEur: string; blocked: { code: string } | null }>; rental: Array<{ level: number; rentEurSeason: string; upfrontEur: string }> };
    expect(o.ready[0]).toMatchObject({ level: 1, totalEur: '172512.50', blocked: null });
    expect(o.ready[1]!.blocked!.code).toBe('LEVEL_LOCKED');
    expect(o.rental[0]).toMatchObject({ rentEurSeason: '10350.75', upfrontEur: '12938.44' });
    const before = await cash(p.companyId);
    const k = key();
    const r = await buySite(p, 1, k);
    expect(r.statusCode).toBe(201);
    expect((await buySite(p, 1, k)).json()).toMatchObject({ created: false, siteId: (r.json() as { siteId: string }).siteId });
    expect(await cash(p.companyId)).toBeCloseTo(before - 172512.5, 2);
    const c = complexValue(reg, { production: 1, warehouse: 1, office: 1 });
    expect([await acct(p.companyId, '1500'), await acct(p.companyId, '1520')]).toEqual([c.landEur.toNumber(), c.depreciableEur.toNumber()]);
    expect(await balanced(p.companyId)).toBe('0.00');
    const second = await buySite(p);
    expect(second.statusCode).toBe(409);
    expect(err(second).error.details?.reason).toBe('SITE_LIMIT');
    const ov = (await get(p, '/api/v1/industry/sites')).json() as { sites: Array<{ isHq: boolean; tenure: string; buildings: Array<{ kind: string; palletPlaces?: number; usableM2?: number }> }> };
    expect(ov.sites).toHaveLength(1);
    expect(ov.sites[0]).toMatchObject({ isHq: true, tenure: 'owned' });
    expect(ov.sites[0]!.buildings.find((b) => b.kind === 'warehouse')!.palletPlaces).toBe(12);
    expect(ov.sites[0]!.buildings.find((b) => b.kind === 'production')!.usableM2).toBe(212.5);
  });

  it('concorrenza: due acquisti simultanei con chiavi diverse → una sola sede (limite sedi sotto lock)', async () => {
    const p = await player('Concorrenza');
    const rs = await Promise.all([buySite(p), buySite(p), buySite(p)]);
    expect(rs.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.statusCode === 409)).toHaveLength(2);
    expect((await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM ind_sites WHERE company_id = $1`, [p.companyId])).n).toBe('1');
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('affitto: canone anticipato e deposito, canone a ogni annata, nessun ampliamento; disdetta col preavviso dopo il minimo e restituzione del deposito', async () => {
    const p = await player('Affitto');
    const before = await cash(p.companyId);
    const r = await post(p, '/api/v1/industry/sites/rent', { districtId: 'IT-NOCELLARA-02', level: 1 });
    expect(r.statusCode).toBe(201);
    const siteId = (r.json() as { siteId: string }).siteId;
    const q = rentQuote(reg, 1);
    expect(await cash(p.companyId)).toBeCloseTo(before - q.upfrontEur.toNumber(), 2);
    expect([await acct(p.companyId, '5200'), await acct(p.companyId, '1300')]).toEqual([q.rentEurSeason.toNumber(), q.depositEur.toNumber()]);
    const ex = await post(p, `/api/v1/industry/sites/${siteId}/expansions`, { building: 'production' });
    expect(err(ex).error.details?.reason).toBe('RENTED');
    await goTo(SEASON + 1); // apertura annata 2: canone anticipato
    expect(await acct(p.companyId, '5200')).toBeCloseTo(2 * q.rentEurSeason.toNumber(), 2);
    await goTo(SEASON + 2); // idempotente: nessun secondo canone nella stessa annata
    expect(await acct(p.companyId, '5200')).toBeCloseTo(2 * q.rentEurSeason.toNumber(), 2);
    const n = (await post(p, `/api/v1/industry/sites/${siteId}/lease/notice`, {}, null)).json() as { endSeasonNo: number };
    expect(n.endSeasonNo).toBe(q.minAnnate); // preavviso 1 annata ma minimo contrattuale 4
    await goTo(SEASON * q.minAnnate + 1); // apertura annata 5
    const l = await one<{ status: string }>(pool, 'SELECT status FROM ind_leases WHERE site_id = $1', [siteId]);
    expect(l.status).toBe('ended');
    expect(await acct(p.companyId, '1300')).toBe(0);
    expect(await acct(p.companyId, '5200')).toBeCloseTo(q.minAnnate * q.rentEurSeason.toNumber(), 2);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_sites WHERE id = $1', [siteId])).status).toBe('closed');
    expect(await balanced(p.companyId)).toBe('0.00');
    clock.set(at(1));
  });
});

describe('M04-S02 — layout, macchinari, silos, inox, upgrade, usura e revisione', () => {
  let p: P; let siteId: string;
  it('ampliamento della produzione: differenza pagata, capacità nuova dopo il completamento; slot e area reali', async () => {
    p = await player('Layout');
    await capital(p.companyId, '3000000.00'); await level(p.companyId, 12);
    siteId = ((await buySite(p)).json() as { siteId: string }).siteId;
    const t0 = clock.now().getTime() / H - epoch.getTime() / H;
    const e = await post(p, `/api/v1/industry/sites/${siteId}/expansions`, { building: 'production' });
    expect(e.statusCode).toBe(201);
    expect((e.json() as { totalEur: string }).totalEur).toBe('146250.00');
    let lay = (await get(p, `/api/v1/industry/sites/${siteId}/layout`)).json() as { productionLevel: number; area: { usableM2: number } };
    expect(lay.productionLevel).toBe(1); // capacità esistente durante i lavori
    expect((await post(p, `/api/v1/industry/sites/${siteId}/expansions`, { building: 'production' })).statusCode).toBe(409); // già in corso
    await goTo(t0 + 24);
    await post(p, `/api/v1/industry/sites/${siteId}/expansions`, { building: 'production' });
    await goTo(t0 + 24 + 48);
    lay = (await get(p, `/api/v1/industry/sites/${siteId}/layout`)).json() as typeof lay;
    expect([lay.productionLevel, lay.area.usableM2]).toEqual([3, 750]);
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('macchine: livelli NPC sbloccati, slot per famiglia, premio storico dal secondo acquisto, area mai sovrapposta', async () => {
    const buy = (family: string, lv = 1) => post(p, `/api/v1/industry/sites/${siteId}/machines`, { family, level: lv });
    const a = await buy('FR'); expect(a.statusCode).toBe(201);
    expect((a.json() as { totalEur: string }).totalEur).toBe('100000.00');
    const b = await buy('FR'); expect(b.statusCode).toBe(201); // produzione 3: 2 per famiglia
    expect(Number((b.json() as { totalEur: string }).totalEur)).toBeCloseTo(100000 * Math.exp(0.025), 2);
    expect(err(await buy('FR')).error.details?.reason).toBe('SLOT_FULL');
    expect(err(await buy('FR', 4)).error.details?.reason).toBe('SLOT_FULL');
    expect(err(await buy('CR', 7)).error.details?.reason).toBe('LEVEL_LOCKED'); // livello 7 dal livello giocatore 25
    expect((await buy('CR', 2)).json()).toMatchObject({ error: { details: { reason: 'NOT_NPC_LEVEL' } } });
    expect((await buy('IM')).statusCode).toBe(201);
    // riempimento dell'area con blocchi silos fino al rifiuto per spazio
    let refused = false;
    for (let i = 0; i < 12 && !refused; i++) {
      const r = await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'silo_block', level: 2 });
      if (r.statusCode === 409) { expect(err(r).error.details?.reason).toBe('NO_SPACE'); refused = true; }
    }
    expect(refused).toBe(true);
    const lay = (await get(p, `/api/v1/industry/sites/${siteId}/layout`)).json() as { area: { usableM2: number; usedM2: number; freeM2: number } };
    expect(lay.area.usedM2).toBeLessThanOrEqual(lay.area.usableM2);
    const used = await one<{ s: string }>(pool, `SELECT sum(area_m2)::text AS s FROM ind_assets WHERE site_id = $1 AND status <> 'retired'`, [siteId]);
    expect(Number(used.s)).toBeCloseTo(lay.area.usedM2, 6);
    const tanks = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE a.site_id = $1 AND s.type = 'mensa_silo'`, [siteId]);
    const blocks = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM ind_assets WHERE site_id = $1 AND kind = 'silo_block'`, [siteId]);
    expect(Number(tanks.n)).toBe(6 * Number(blocks.n));
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('upgrade: costo a differenza, macchina ferma durante i lavori, usura strutturale × 0,80, età invariata, nessun reset', async () => {
    const fr = await one<{ id: string; acquired_at: Date }>(pool, `SELECT id, acquired_at FROM ind_assets WHERE site_id = $1 AND family = 'FR' ORDER BY acquired_at LIMIT 1`, [siteId]);
    await pool.query('UPDATE ind_assets SET structural_used_h = 1000, work_h = 1000 WHERE id = $1', [fr.id]); // FIXTURE (3)
    // libera area: rimozione non esiste; si usa un upgrade che sta nello spazio liberato dal secondo silos? verifica con la richiesta
    const lay = (await get(p, `/api/v1/industry/sites/${siteId}/layout`)).json() as { assets: Array<{ id: string; upgrade: { costEur: string; blocked: { code: string } | null } | null }> };
    const up = lay.assets.find((a) => a.id === fr.id)!.upgrade!;
    expect(up.costEur).toBe('135000.00');
    if (up.blocked) { expect(up.blocked.code).toBe('NO_SPACE'); await pool.query(`UPDATE ind_assets SET status = 'retired' WHERE id = (SELECT id FROM ind_assets WHERE site_id = $1 AND kind = 'silo_block' ORDER BY acquired_at DESC LIMIT 1)`, [siteId]); }
    const t0 = clock.now().getTime() / H - epoch.getTime() / H;
    const r = await post(p, `/api/v1/industry/assets/${fr.id}/upgrade`, {});
    expect(r.statusCode).toBe(201);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_assets WHERE id = $1', [fr.id])).status).toBe('upgrading');
    expect((await post(p, `/api/v1/industry/assets/${fr.id}/upgrade`, {})).statusCode).toBe(409);
    await goTo(t0 + reg.param<number[]>('industry.upgrade_duration_real_h')[1]!);
    const a = await one<{ level: string; structural_used_h: string; work_h: string; acquired_at: Date; technical_eur: string; status: string }>(pool,
      'SELECT level::text, structural_used_h::text, work_h::text, acquired_at, technical_eur::text, status FROM ind_assets WHERE id = $1', [fr.id]);
    expect([a.level, Number(a.structural_used_h), Number(a.work_h), a.status]).toEqual(['2', 800, 1000, 'active']);
    expect(a.acquired_at.getTime()).toBe(fr.acquired_at.getTime());
    expect(Number(a.technical_eur)).toBe(machineTechnicalCost(reg, 'FR', 2).toNumber());
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('revisione strutturale: solo al livello massimo, 30% del costo tecnico, recupero 25%, una sola volta (anche a livello DB)', async () => {
    const fr = await one<{ id: string }>(pool, `SELECT id FROM ind_assets WHERE site_id = $1 AND family = 'FR' ORDER BY acquired_at DESC LIMIT 1`, [siteId]);
    const blocked = await post(p, `/api/v1/industry/assets/${fr.id}/revision`, {});
    expect(err(blocked).error.message).toMatch(/livello massimo/);
    await pool.query('UPDATE ind_assets SET level = 10, structural_used_h = 20000 WHERE id = $1', [fr.id]); // FIXTURE: macchina al livello massimo con vita consumata
    const before = await cash(p.companyId);
    const r = await post(p, `/api/v1/industry/assets/${fr.id}/revision`, {});
    expect(r.statusCode).toBe(201);
    const cost = machineTechnicalCost(reg, 'FR', 10).times(0.3).toDecimalPlaces(2).toNumber();
    expect(await cash(p.companyId)).toBeCloseTo(before - cost, 2);
    expect(Number((await one<{ u: string }>(pool, 'SELECT structural_used_h::text AS u FROM ind_assets WHERE id = $1', [fr.id])).u)).toBe(15000);
    const again = await post(p, `/api/v1/industry/assets/${fr.id}/revision`, {});
    expect(err(again).error.message).toMatch(/massimo 1/);
    await expect(pool.query(`INSERT INTO ind_asset_revisions(asset_id, company_id, cost_eur, used_before_h, used_after_h, revised_at, idempotency_key) VALUES ($1,$2,1,1,1,now(),'x-dup-12345')`, [fr.id, p.companyId])).rejects.toThrow(/duplicate key/);
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('chiusura d’annata: ammortamento e manutenzione di edifici e serbatoi; macchine senza ore non si ammortizzano; idempotente', async () => {
    await goTo(SEASON * 5 + 2); // chiude l'annata in cui la sede è stata acquistata (e le successive)
    const ch = await many<{ asset_type: string; depreciation_eur: string; maintenance_eur: string; season_no: number }>(pool,
      `SELECT c.asset_type, c.depreciation_eur::text, c.maintenance_eur::text, c.season_no FROM ind_season_charges c WHERE c.company_id = $1 ORDER BY season_no, asset_type`, [p.companyId]);
    const s = await one<{ building_eur: string; acquired_season_no: number }>(pool, 'SELECT building_eur::text, acquired_season_no FROM ind_sites WHERE id = $1', [siteId]);
    const b = ch.find((c) => c.asset_type === 'building' && c.season_no === 5)!;
    expect(Number(b.depreciation_eur)).toBeCloseTo(Number(s.building_eur) / 30, 2);
    expect(Number(b.maintenance_eur)).toBeCloseTo(Number(s.building_eur) * 0.01, 2);
    const silo = ch.find((c) => c.asset_type === 'silo_block')!;
    expect([Number(silo.depreciation_eur), Number(silo.maintenance_eur)]).toEqual([23000 / 40, 23000 * 0.015]);
    const im = await one<{ id: string }>(pool, `SELECT id FROM ind_assets WHERE site_id = $1 AND family = 'IM'`, [siteId]);
    expect(Number((await one<{ d: string }>(pool, 'SELECT depreciated_eur::text AS d FROM ind_assets WHERE id = $1', [im.id])).d)).toBe(0);
    const n = await withTx(pool, (tx) => v3522.chargeIndustryForSeason(tx, worldId, 5, at(SEASON * 5)));
    expect(n).toBe(0);
    expect(await balanced(p.companyId)).toBe('0.00');
    clock.set(at(SEASON * 5 + 2));
  });
});

describe('M04-S03 — laboratorio blend, genealogia, riserve, confezionamento', () => {
  const A: OilAnalysis = { phenols: 600, oleic: 78, linoleic: 7, palmitic: 11, fruity: 7, bitter: 7, pungent: 8, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.13, deltaK: 0.004, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
  const B: OilAnalysis = { ...A, phenols: 250, fruity: 5, bitter: 2.5, pungent: 3, oleic: 74, linoleic: 9.5 };
  let p: P; let siteId: string; let tanks: string[]; let lotA: string; let lotB: string;
  it('preview gratuita senza effetti; conferma riserva lotti e cassa; job atomico; output con genealogia, massa e costo storico conservati', async () => {
    p = await player('Blend');
    await capital(p.companyId, '200000.00');
    siteId = ((await buySite(p)).json() as { siteId: string }).siteId;
    for (let i = 0; i < 3; i++) expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'inox', level: 1 })).statusCode).toBe(201);
    tanks = (await many<{ id: string }>(pool, `SELECT s.id FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE a.site_id = $1 ORDER BY a.acquired_at`, [siteId])).map((x) => x.id);
    // FIXTURE (4): lotti d'olio di prova
    lotA = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: p.companyId, locationId: tanks[0]!, cultivar: 'Coratina', liters: 1000, bookValueEur: '5000.00', analysis: A, at: clock.now() }));
    lotB = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: p.companyId, locationId: tanks[1]!, cultivar: 'Leccino', liters: 1000, bookValueEur: '6000.00', analysis: B, at: clock.now() }));
    const body = { recipe: [{ cultivar: 'Coratina', sharePct: 60 }, { cultivar: 'Leccino', sharePct: 40 }], lotIds: [lotA, lotB], inputL: 1000, targetLocationId: tanks[2] };
    const cashBefore = await cash(p.companyId);
    const pv = (await post(p, `/api/v1/industry/sites/${siteId}/blend/preview`, body, null)).json() as { ok: boolean; q: number; cls: string; outputL: number; totalCostEur: string; target: unknown; serviceEur: string };
    expect(pv).toMatchObject({ ok: true, cls: 'EVO', outputL: 998, serviceEur: '30.00', target: null });
    expect(Number(pv.totalCostEur)).toBeCloseTo(600 * 5 + 400 * 6 + 30, 2);
    expect(await cash(p.companyId)).toBe(cashBefore);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/blend/preview`, { ...body, targetLocationId: tanks[0] }, null)).json()).toMatchObject({ target: { message: expect.stringMatching(/vuoto/) } });
    const k = key();
    const r = await post(p, `/api/v1/industry/sites/${siteId}/blend`, { ...body, expectedTotalEur: pv.totalCostEur }, k);
    expect(r.statusCode).toBe(201);
    expect((await post(p, `/api/v1/industry/sites/${siteId}/blend`, { ...body, expectedTotalEur: pv.totalCostEur }, k)).json()).toMatchObject({ created: false });
    const res = await many<{ lot_id: string; quantity: string }>(pool, `SELECT lot_id, quantity::text FROM inventory_reservations WHERE source_type = 'ind_blend' AND state = 'active' ORDER BY quantity DESC`);
    expect(res.map((x) => [x.lot_id, Number(x.quantity)])).toEqual([[lotA, 600], [lotB, 400]]);
    // riserva: un secondo blend sullo stesso input oltre il libero è rifiutato; destinazione impegnata
    expect([409, 422]).toContain((await post(p, `/api/v1/industry/sites/${siteId}/blend`, { ...body, inputL: 1000, targetLocationId: tanks[2] })).statusCode);
    const t0 = clock.now().getTime();
    await goTo((t0 - epoch.getTime()) / H + 1);
    const job = await one<{ status: string; output_lot_id: string }>(pool, `SELECT status, output_lot_id FROM ind_blend_jobs WHERE company_id = $1`, [p.companyId]);
    expect(job.status).toBe('completed');
    const out = await one<{ quantity: string; book_value: string; quality_score: string; category_code: string; location_id: string; attributes: { blend: boolean } }>(pool,
      'SELECT quantity::text, book_value::text, quality_score::text, category_code, location_id, attributes FROM inventory_lots WHERE id = $1', [job.output_lot_id]);
    expect([Number(out.quantity), Number(out.book_value), out.category_code, out.location_id, out.attributes.blend]).toEqual([998, 600 * 5 + 400 * 6 + 30, 'EVO', tanks[2], true]);
    expect(Number(out.quality_score)).toBeCloseTo(pv.q, 3);
    const [a, b] = await Promise.all([lotA, lotB].map((id) => one<{ quantity: string; book_value: string }>(pool, 'SELECT quantity::text, book_value::text FROM inventory_lots WHERE id = $1', [id])));
    expect([Number(a!.quantity), Number(b!.quantity)]).toEqual([400, 600]);
    expect([Number(a!.book_value), Number(b!.book_value)]).toEqual([2000, 3600]);
    // massa: input 1.000 L = output 998 + perdita 2 (servizio/perdita dal registro)
    const g = (await get(p, `/api/v1/industry/lots/${job.output_lot_id}/genealogy`)).json() as { parents: Array<{ lotId: string; liters: number }> };
    expect(g.parents.reduce((s, x) => s + x.liters, 0)).toBe(1000);
    expect(g.parents.map((x) => x.lotId).sort()).toEqual([lotA, lotB].sort());
    expect(await cash(p.companyId)).toBeCloseTo(cashBefore - 30, 2);
    // 1200 = valore di libro dei lotti; ledger in quadratura
    const book = await one<{ v: string }>(pool, `SELECT coalesce(sum(book_value),0)::text AS v FROM inventory_lots WHERE company_id = $1 AND product_code = 'OIL'`, [p.companyId]);
    expect(await acct(p.companyId, '1200')).toBeCloseTo(Number(book.v), 4);
    expect(await balanced(p.companyId)).toBe('0.00');
    const viol = await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, p.companyId));
    expect(viol).toEqual([]);
  });

  it('ricette versionate; blend ricorsivo e quote errate rifiutati; concorrenza sulla stessa destinazione', async () => {
    const s1 = await post(p, '/api/v1/industry/blend/recipes', { name: 'Equilibrato', shares: [{ cultivar: 'Coratina', sharePct: 50 }, { cultivar: 'Leccino', sharePct: 50 }] }, null);
    const s2 = await post(p, '/api/v1/industry/blend/recipes', { name: 'Equilibrato', shares: [{ cultivar: 'Coratina', sharePct: 55 }, { cultivar: 'Leccino', sharePct: 45 }] }, null);
    expect([(s1.json() as { version: number }).version, (s2.json() as { version: number }).version]).toEqual([1, 2]);
    expect((await post(p, '/api/v1/industry/blend/recipes', { name: 'Sbagliata', shares: [{ cultivar: 'Coratina', sharePct: 70 }, { cultivar: 'Leccino', sharePct: 40 }] }, null)).statusCode).toBe(422);
    const out = await one<{ id: string }>(pool, `SELECT output_lot_id AS id FROM ind_blend_jobs WHERE company_id = $1`, [p.companyId]);
    const rec = await post(p, `/api/v1/industry/sites/${siteId}/blend/preview`, { recipe: [{ cultivar: 'Coratina', sharePct: 50 }, { cultivar: 'Coratina+Leccino', sharePct: 50 }], lotIds: [lotA, out.id], inputL: 10 }, null);
    expect((rec.json() as { errors: string[] }).errors.join(' ')).toMatch(/ricorsivi/);
    // quarto serbatoio vuoto: due conferme concorrenti verso la stessa destinazione → una sola
    expect((await post(p, `/api/v1/industry/sites/${siteId}/tanks`, { kind: 'inox', level: 1 })).statusCode).toBe(201);
    const t4 = (await one<{ id: string }>(pool, `SELECT s.id FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE a.site_id = $1 ORDER BY a.acquired_at DESC LIMIT 1`, [siteId])).id;
    const body = { recipe: [{ cultivar: 'Coratina', sharePct: 50 }, { cultivar: 'Leccino', sharePct: 50 }], lotIds: [lotA, lotB], inputL: 100, targetLocationId: t4 };
    const rs = await Promise.all([post(p, `/api/v1/industry/sites/${siteId}/blend`, body), post(p, `/api/v1/industry/sites/${siteId}/blend`, body)]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409]);
  });

  it('confezionamento: preventivo con costi massa/tempo e BOM; autorizzazione bloccata finché manca il packaging reale', async () => {
    const out = await one<{ id: string }>(pool, `SELECT output_lot_id AS id FROM ind_blend_jobs WHERE company_id = $1 AND status = 'completed'`, [p.companyId]);
    let pv = (await post(p, `/api/v1/industry/sites/${siteId}/packaging/preview`, { formatId: 'PK05', netQty: 500, lotId: out.id }, null)).json() as { line: unknown; quote: unknown; authorize: { blocked: Array<{ reason: string }> } };
    expect(pv.line).toBeNull();
    expect(pv.authorize.blocked.map((b) => b.reason)).toContain('NO_LINE');
    expect((await post(p, `/api/v1/industry/sites/${siteId}/machines`, { family: 'IM', level: 1 })).statusCode).toBe(201);
    pv = (await post(p, `/api/v1/industry/sites/${siteId}/packaging/preview`, { formatId: 'PK05', netQty: 500, lotId: out.id }, null)).json() as typeof pv;
    const q = pv.quote as { units: number; materials: { totalEur: string }; process: { perNet: number; totalEur: string } };
    expect([q.units, q.materials.totalEur, q.process.totalEur]).toEqual([1000, (1000 * 0.35 + 84 * 0.2 + 1 * 5).toFixed(2), '84.00']);
    expect(pv.authorize.blocked.map((b) => b.reason)).toEqual(['NO_PACKAGING']); // 3.5.22.5: tare approvate; manca solo il packaging reale (OE-068)
    const r = await post(p, `/api/v1/industry/sites/${siteId}/packaging`, { formatId: 'PK05', netQty: 500, lotId: out.id });
    expect(err(r).error.details?.reason).toBe('NO_PACKAGING');
    const big = (await post(p, `/api/v1/industry/sites/${siteId}/packaging/preview`, { formatId: 'PK05', netQty: 6000, lotId: out.id }, null)).json() as typeof pv;
    expect(big.authorize.blocked.map((b) => b.reason)).toContain('NO_STOCK');
  });
});

describe('M04 — isolamento e integrazione con M03', () => {
  it('sedi di altre aziende inaccessibili; mondo legacy rifiutato dal motore 3.5.22', async () => {
    const a = await player('Isola A'); const b = await player('Isola B');
    const s = ((await buySite(a)).json() as { siteId: string }).siteId;
    expect((await get(b, `/api/v1/industry/sites/${s}/layout`)).statusCode).toBe(404);
    expect((await post(b, `/api/v1/industry/sites/${s}/machines`, { family: 'FR', level: 1 })).statusCode).toBe(404);
    const legacy = await one<{ id: string }>(pool, `SELECT id FROM worlds WHERE engine_version = 'legacy' LIMIT 1`);
    await expect(v3522.buySite(pool, { worldId: legacy.id, companyId: a.companyId, userId: 'x', districtId: 'IT-NOCELLARA-01', level: 1, idempotencyKey: 'legacy-key-123', now: clock.now() })).rejects.toThrow(/non appartiene al motore/);
  });
  it('conferimento allo stabilimento proprio predisposto ma non attivo: motivo per distretto (coda S04, distanze mancanti)', async () => {
    const p = await player('Conferimento');
    let f = (await get(p, '/api/v1/agronomy/harvest/fresh')).json() as { destinations: Array<{ key: string; byDistrict: Record<string, { reason: string }> }> };
    expect(f.destinations.find((d) => d.key === 'own_facility')!.byDistrict['*']!.reason).toMatch(/Nessuno stabilimento/);
    await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-02', level: 1 });
    f = (await get(p, '/api/v1/agronomy/harvest/fresh')).json() as typeof f;
    expect(f.destinations.find((d) => d.key === 'own_facility')!.byDistrict['*']!.reason).toMatch(/altro distretto|Coda automatica/);
  });
});
