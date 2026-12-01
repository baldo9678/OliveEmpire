import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { machineMaintenanceCost, machineTechnicalCost } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M04-S07/S08 su PostgreSQL isolato. Fixture dichiarate (marcate, solo test): capitale di prova, lotti freschi e d'olio di
 * prova, e — per portare un asset a fine vita senza simulare 40.000 ore — ore strutturali consumate o annata d'acquisto
 * impostate via SQL come «storia d'uso pregressa». Tutto il resto passa dall'API e dal worker degli eventi.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000;
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m04c-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let now = 1;
const goTo = async (h: number) => { for (let i = 0; i < 400; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m04c', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); now = h; };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m04c'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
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
const fresh = (p: P, category: string, kg: number) => withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId, companyId: p.companyId, districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', category, kg,
  bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity: { table: 'turning', oil: 'optimal' }, at: clock.now() }));
const deliver = (p: P, lotIds: string[]) => post(p, '/api/v1/agronomy/harvest/deliveries', { destination: 'own_facility', lotIds }, null);
const invariants = async (c: string) => expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, c))).toEqual([]);
const buySite = async (p: P) => ((await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 })).json() as { siteId: string }).siteId;
const buy = async (p: P, siteId: string, k: 'machines' | 'tanks', b: Record<string, unknown>) => { const r = await post(p, `/api/v1/industry/sites/${siteId}/${k}`, b); expect(r.statusCode).toBe(201); return (r.json() as { assetId: string }).assetId; };

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M04c', epochAt: epoch, seed: 'm04c', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M04c', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('M04-S07 — distinta pallet (OE-069) e saturazione del magazzino (OE-070)', () => {
  it('distinta reale, posti pallet dal Balance, prenotazione atomica e concorrente senza capacità negativa', async () => {
    const p = await player('Magazzino'); await capital(p.companyId, '300000.00');
    const s = await buySite(p);
    const bom = (await post(p, `/api/v1/industry/sites/${s}/packaging/bom`, { formatId: 'PK01', netQty: 480 }, null)).json() as { bom: { units: number; cartons: number; pallets: number; materials: { totalEur: string }; finishedPlaces: number }; warehouse: { capacity: number; free: number }; historicalCost: { complete: boolean; totalEur: string } };
    expect(bom.bom).toMatchObject({ units: 960, cartons: 80, pallets: 1, finishedPlaces: 1, materials: { totalEur: '693.00' } });
    expect(bom.warehouse).toMatchObject({ capacity: 12, free: 12 });
    expect(bom.historicalCost).toMatchObject({ complete: false, totalEur: '0.00' }); // nessuna scorta di packaging: costo storico FIFO vuoto
    // OE-070: 8.000 L in PK06 = 14 pallet su 12 posti → deficit 2, nessun avvio
    const pv = (await post(p, `/api/v1/industry/sites/${s}/packaging/preview`, { formatId: 'PK06', netQty: 8000 }, null)).json() as { authorize: { blocked: Array<{ reason: string; message: string }> }; need: { deficit: number } };
    expect(pv.need.deficit).toBe(2);
    expect(pv.authorize.blocked.map((b) => b.reason)).toContain('NO_WAREHOUSE_SPACE');
    // concorrenza: tre prenotazioni da 5 posti su 12 → due riescono, una è rifiutata
    const res = await Promise.allSettled([1, 2, 3].map((k) => withTx(pool, (tx) => v3522.reserveWarehousePlaces(tx, { worldId, companyId: p.companyId, siteId: s, refType: 'test', refId: `job-${k}`, places: 5, at: clock.now() }))));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    const rej = res.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(String((rej.reason as { message: string }).message)).toMatch(/deficit 3/);
    const ok = res.map((r, k) => (r.status === 'fulfilled' ? `job-${k + 1}` : null)).filter(Boolean) as string[];
    // idempotenza: stessa riserva → nessun duplicato
    const again = await withTx(pool, (tx) => v3522.reserveWarehousePlaces(tx, { worldId, companyId: p.companyId, siteId: s, refType: 'test', refId: ok[0]!, places: 5, at: clock.now() }));
    expect(again.created).toBe(false);
    let sat = (await get(p, `/api/v1/industry/sites/${s}/saturation`)).json() as { warehouse: { reserved: number; free: number; capacity: number } };
    expect(sat.warehouse).toMatchObject({ capacity: 12, reserved: 10, free: 2 });
    expect(await withTx(pool, (tx) => v3522.closeWarehouseReservation(tx, { siteId: s, refType: 'test', refId: ok[0]!, state: 'released', at: clock.now() }))).toBe(true);
    expect(await withTx(pool, (tx) => v3522.closeWarehouseReservation(tx, { siteId: s, refType: 'test', refId: ok[0]!, state: 'released', at: clock.now() }))).toBe(false);
    sat = (await get(p, `/api/v1/industry/sites/${s}/saturation`)).json() as typeof sat;
    expect(sat.warehouse).toMatchObject({ reserved: 5, free: 7 });
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('M04-S07/S08 — fine vita, lavoro diviso, dismissione e sostituzione (OE-072, OE-073)', () => {
  const ctx: { p?: P; s?: string; cr?: string; lot?: string } = {};
  it('un lavoro oltre la vita residua è diviso: la parte conclusa consuma la vita, la macchina si arresta, il resto resta in coda', async () => {
    const p = await player('FineVita'); await capital(p.companyId, '300000.00'); ctx.p = p;
    const s = await buySite(p); ctx.s = s;
    const cr = await buy(p, s, 'machines', { family: 'CR', level: 1 }); ctx.cr = cr;
    await buy(p, s, 'tanks', { kind: 'silo_block', level: 1 });
    const life = reg.param<number>('industry.machines.CR.life_work_h');
    // FIXTURE: storia d'uso pregressa (99,99% della vita strutturale)
    await pool.query('UPDATE ind_assets SET structural_used_h = $2, work_h = $2 WHERE id = $1', [cr, (life * 0.9999).toFixed(4)]);
    const lot = await fresh(p, 'table_medium', 2000); ctx.lot = lot;
    expect((await deliver(p, [lot])).statusCode).toBe(200);
    const jobs = await many<{ id: string; quantity: string; status: string; input_lot_id: string; detail: { splitFrom?: string } }>(pool, `SELECT id, quantity::text, status, input_lot_id, detail FROM ind_jobs WHERE site_id = $1 ORDER BY seq`, [s]);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]!.status).toBe('running');
    expect(jobs[1]!.detail.splitFrom).toBe(jobs[0]!.id);
    expect(Number(jobs[0]!.quantity) + Number(jobs[1]!.quantity)).toBeCloseTo(2000, 6);
    expect(Number(jobs[0]!.quantity)).toBeGreaterThan(1);
    const resv = await one<{ r: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS r FROM inventory_reservations WHERE lot_id = $1 AND state = 'active'`, [jobs[0]!.input_lot_id]);
    expect(Number(resv.r)).toBeCloseTo(2000, 6);
    const end = await one<{ end_at: Date }>(pool, 'SELECT end_at FROM ind_jobs WHERE id = $1', [jobs[0]!.id]);
    await goTo((end.end_at.getTime() - epoch.getTime()) / H + 0.01);
    const a = await one<{ status: string; structural_used_h: string }>(pool, 'SELECT status, structural_used_h::text FROM ind_assets WHERE id = $1', [cr]);
    expect(a.status).toBe('end_of_life');
    expect(Number(a.structural_used_h)).toBeLessThanOrEqual(life);
    expect(life - Number(a.structural_used_h)).toBeLessThan(0.01);
    const rest = await one<{ status: string; blocked_reason: string | null; quantity: string }>(pool, 'SELECT status, blocked_reason, quantity::text FROM ind_jobs WHERE id = $1', [jobs[1]!.id]);
    expect(rest.status).toBe('queued');
    expect(rest.blocked_reason).toMatch(/Nessuna macchina CR operativa/);
    // massa: kg nelle vasche + kg ancora riservati in coda = 2.000
    const inSilo = await one<{ kg: string }>(pool, `SELECT coalesce(sum(l.quantity),0)::text AS kg FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id WHERE st.type = 'mensa_silo' AND l.company_id = $1 AND l.status = 'available'`, [p.companyId]);
    expect(Number(inSilo.kg) + Number(rest.quantity)).toBeCloseTo(2000, 4);
    expect(await maybeOne(pool, 'SELECT 1 FROM ind_replacement_rights WHERE asset_id = $1 AND used_at IS NULL', [cr])).toBeTruthy();
    const cond = (await get(p, `/api/v1/industry/sites/${s}/assets/${cr}/condition`)).json() as { status: string; life: { residualH: number }; right: { used: boolean }; timeline: Array<{ description: string }> };
    expect(cond.status).toBe('end_of_life');
    expect(cond.life.residualH).toBeLessThan(0.01);
    expect(cond.right).toMatchObject({ used: false });
    expect(cond.timeline.some((e) => /Fine vita/.test(e.description))).toBe(true);
    // nessun ringiovanimento: upgrade e revisione rifiutati
    expect(err(await post(p, `/api/v1/industry/assets/${cr}/upgrade`, {})).error.details?.reason).toBe('END_OF_LIFE');
    expect(err(await post(p, `/api/v1/industry/assets/${cr}/revision`, {})).error.details?.reason).toBe('END_OF_LIFE');
    await invariants(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('sostituzione: prezzo nuovo senza premio, 24 h reali, vecchio dismesso con residuo a costo, diritto monouso anche in concorrenza', async () => {
    const p = ctx.p!; const s = ctx.s!; const cr = ctx.cr!;
    const pv = (await post(p, `/api/v1/industry/assets/${cr}/replacement/preview`, {}, null)).json() as { quote: { costEur: string; installH: number; writeOffEur: string }; blocked: unknown[] };
    expect(pv.blocked).toEqual([]);
    expect(pv.quote.costEur).toBe(machineTechnicalCost(reg, 'CR', 1).toFixed(2));
    expect(pv.quote.installH).toBe(24);
    const capex = await one<{ capex_eur: string; depreciated_eur: string }>(pool, 'SELECT capex_eur::text, depreciated_eur::text FROM ind_assets WHERE id = $1', [cr]);
    expect(pv.quote.writeOffEur).toBe((Number(capex.capex_eur) - Number(capex.depreciated_eur)).toFixed(2));
    const hist0 = await one<{ c: string }>(pool, `SELECT coalesce(sum(capacity_counted),0)::text AS c FROM ind_assets WHERE company_id = $1 AND family = 'CR'`, [p.companyId]);
    const dep0 = await acct(p.companyId, '5600'); const fixed0 = await acct(p.companyId, '1530');
    const fp0 = await one<{ s: string }>(pool, `SELECT coalesce(sum(area_m2),0)::text AS s FROM ind_assets WHERE site_id = $1 AND status <> 'retired'`, [s]);
    const both = await Promise.all([post(p, `/api/v1/industry/assets/${cr}/replacement`, { expectedTotalEur: pv.quote.costEur }), post(p, `/api/v1/industry/assets/${cr}/replacement`, { expectedTotalEur: pv.quote.costEur })]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const okR = both.find((r) => r.statusCode === 201)!;
    const out = okR.json() as { assetId: string; readyAt: string; writeOffEur: string };
    expect(new Date(out.readyAt).getTime() - clock.now().getTime()).toBe(24 * H);
    // nessuna duplicazione: un solo asset che sostituisce il vecchio; il vecchio è dismesso
    const news = await many<{ id: string; status: string; capacity_counted: string; premium_factor: string; area_m2: string }>(pool, 'SELECT id, status, capacity_counted::text, premium_factor::text, area_m2::text FROM ind_assets WHERE replaces_asset_id = $1', [cr]);
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({ status: 'installing', capacity_counted: '0.000' });
    expect(Number(news[0]!.premium_factor)).toBe(1);
    expect((await one<{ status: string; retired_at: Date | null }>(pool, 'SELECT status, retired_at FROM ind_assets WHERE id = $1', [cr])).status).toBe('retired');
    expect((await one<{ c: string }>(pool, `SELECT coalesce(sum(capacity_counted),0)::text AS c FROM ind_assets WHERE company_id = $1 AND family = 'CR'`, [p.companyId])).c).toBe(hist0.c);
    expect((await one<{ s: string }>(pool, `SELECT coalesce(sum(area_m2),0)::text AS s FROM ind_assets WHERE site_id = $1 AND status <> 'retired'`, [s])).s).toBe(fp0.s);
    expect(await acct(p.companyId, '5600')).toBeCloseTo(dep0 + Number(out.writeOffEur), 2);
    expect(await acct(p.companyId, '1530')).toBeCloseTo(fixed0 + Number(pv.quote.costEur), 2);
    // diritto consumato: un secondo tentativo è rifiutato; la stessa chiave è idempotente
    expect(err(await post(p, `/api/v1/industry/assets/${cr}/replacement`, {})).error.message).toMatch(/monouso|già usato/);
    // durante l'installazione nessuna produzione: il resto del lotto resta in coda
    await goTo(now + 12);
    expect((await one<{ status: string }>(pool, `SELECT status FROM ind_jobs WHERE site_id = $1 ORDER BY seq DESC LIMIT 1`, [s])).status).toBe('queued');
    await goTo(now + 12.01);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_assets WHERE id = $1', [news[0]!.id])).status).toBe('active');
    expect((await post(p, `/api/v1/industry/sites/${s}/queue/resume`, {}, null)).statusCode).toBe(200);
    const last = await one<{ end_at: Date }>(pool, `SELECT end_at FROM ind_jobs WHERE site_id = $1 ORDER BY seq DESC LIMIT 1`, [s]);
    await goTo((last.end_at.getTime() - epoch.getTime()) / H + 0.01);
    const inSilo = await one<{ kg: string }>(pool, `SELECT coalesce(sum(l.quantity),0)::text AS kg FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id WHERE st.type = 'mensa_silo' AND l.company_id = $1 AND l.status = 'available'`, [p.companyId]);
    expect(Number(inSilo.kg)).toBeCloseTo(2000, 4);
    const cond = (await get(p, `/api/v1/industry/sites/${s}/assets/${cr}/condition`)).json() as { status: string; right: { used: boolean; newAssetId: string }; timeline: Array<{ description: string }> };
    expect(cond).toMatchObject({ status: 'retired', right: { used: true, newAssetId: news[0]!.id } });
    expect(cond.timeline.map((e) => e.description).join(' | ')).toMatch(/Fine vita.*Dismissione.*Sostituito/);
    await invariants(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('serbatoio a fine vita alla chiusura d’annata: stock conservato, dismissione solo dopo il travaso, sostituzione 24 h', async () => {
    const p = await player('Inox'); await capital(p.companyId, '300000.00');
    const s = await buySite(p);
    const a = await buy(p, s, 'tanks', { kind: 'inox', level: 1 }); const b = await buy(p, s, 'tanks', { kind: 'inox', level: 1 });
    const life = reg.param<number>('industry.inox.life_annate');
    // FIXTURE: serbatoio di seconda mano «acquistato» life−1 annate prima dell'annata 1
    await pool.query('UPDATE ind_assets SET acquired_season_no = $2 WHERE id = $1', [a, 2 - life]);
    const locA = (await one<{ id: string }>(pool, 'SELECT id FROM storage_locations WHERE asset_ref = $1', [a])).id;
    const locB = (await one<{ id: string }>(pool, 'SELECT id FROM storage_locations WHERE asset_ref = $1', [b])).id;
    const oil = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: p.companyId, locationId: locA, cultivar: 'Nocellara', liters: 1000, bookValueEur: '3000.00',
      analysis: { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 }, at: clock.now() }));
    await goTo(168 + 0.5); // chiusura dell'annata 1
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_assets WHERE id = $1', [a])).status).toBe('end_of_life');
    expect((await one<{ quantity: string }>(pool, 'SELECT quantity::text FROM inventory_lots WHERE id = $1', [oil])).quantity).toBe('1000.000000');
    expect(err(await post(p, `/api/v1/industry/assets/${a}/dispose`, {}, null)).error.details?.reason).toBe('NOT_EMPTY');
    const into = (await post(p, `/api/v1/industry/sites/${s}/transfer/preview`, { lotId: oil, quantity: 10, targetLocationId: locA }, null)).json() as { blocked: string[] };
    expect(into.blocked.length).toBeGreaterThan(0);
    expect((await post(p, `/api/v1/industry/sites/${s}/transfer`, { lotId: oil, quantity: 1000, targetLocationId: locB })).statusCode).toBe(201);
    const d = await post(p, `/api/v1/industry/assets/${a}/dispose`, {}, null);
    expect(d.statusCode).toBe(200);
    expect((await post(p, `/api/v1/industry/assets/${a}/dispose`, {}, null)).json()).toMatchObject({ disposed: false });
    const r = await post(p, `/api/v1/industry/assets/${a}/replacement`, {});
    expect(r.statusCode).toBe(201);
    const nid = (r.json() as { assetId: string }).assetId;
    expect(await maybeOne(pool, `SELECT 1 FROM storage_locations WHERE asset_ref = $1 AND type = 'inox_tank'`, [nid])).toBeTruthy();
    await goTo(now + 24.01);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_assets WHERE id = $1', [nid])).status).toBe('active');
    const sat = (await get(p, `/api/v1/industry/sites/${s}/saturation`)).json() as { inox: { capacity: number; occupied: number } };
    expect(sat.inox.occupied).toBeCloseTo(1000, 4);
    expect(sat.inox.capacity).toBe(2 * reg.param<number[]>('industry.inox.capacity_L')[0]!);
    await invariants(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('M04-S07 — manutenzione automatica ed elaborazione offline', () => {
  it('manutenzione a chiusura d’annata ripristina la condizione, non le ore; lunghe assenze non consumano vita né duplicano addebiti', async () => {
    const p = await player('Offline'); await capital(p.companyId, '300000.00');
    const s = await buySite(p);
    const fr = await buy(p, s, 'machines', { family: 'FR', level: 1 });
    for (let i = 0; i < 3; i++) await buy(p, s, 'tanks', { kind: 'inox', level: 1 });
    const lot = await fresh(p, 'oil', 3000);
    expect((await deliver(p, [lot])).statusCode).toBe(200);
    const j = await one<{ end_at: Date }>(pool, `SELECT end_at FROM ind_jobs WHERE site_id = $1`, [s]);
    await goTo((j.end_at.getTime() - epoch.getTime()) / H + 0.01);
    const before = await one<{ condition: string; structural_used_h: string; work_h: string; technical_eur: string }>(pool, 'SELECT condition::text, structural_used_h::text, work_h::text, technical_eur::text FROM ind_assets WHERE id = $1', [fr]);
    const lost = 100 - Number(before.condition);
    expect(lost).toBeGreaterThan(0);
    // offline: un solo drenaggio attraversa tre chiusure d'annata
    await goTo(168 * 4 + 0.5);
    const after = await one<{ condition: string; structural_used_h: string; work_h: string }>(pool, 'SELECT condition::text, structural_used_h::text, work_h::text FROM ind_assets WHERE id = $1', [fr]);
    expect(Number(after.condition)).toBe(100);
    expect(after.structural_used_h).toBe(before.structural_used_h);
    expect(after.work_h).toBe(before.work_h);
    const ch = await many<{ season_no: number; maintenance_eur: string; depreciation_eur: string }>(pool, `SELECT season_no, maintenance_eur::text, depreciation_eur::text FROM ind_season_charges WHERE asset_id = $1 ORDER BY season_no`, [fr]);
    expect(ch.map((c) => c.season_no)).toEqual([2, 3, 4]); // sede acquistata nell'annata 2
    const m1 = ch.find((c) => Number(c.maintenance_eur) > 0)!;
    expect(m1.maintenance_eur).toBe(machineMaintenanceCost(reg, 'FR', before.technical_eur, lost).toFixed(2));
    expect(ch.filter((c) => Number(c.maintenance_eur) > 0)).toHaveLength(1);
    expect(ch.filter((c) => Number(c.depreciation_eur) > 0)).toHaveLength(1);
    expect((await many(pool, `SELECT 1 FROM ind_asset_events WHERE asset_id = $1 AND kind = 'maintenance'`, [fr]))).toHaveLength(1);
    const cond = (await get(p, `/api/v1/industry/sites/${s}/assets/${fr}/condition`)).json() as { condition: number; life: { usedH: number; residualH: number }; maintenance: { history: unknown[] }; nextMaintenance: { estimatedEur: string } };
    expect(cond.condition).toBe(100);
    expect(cond.life.usedH).toBeCloseTo(Number(before.structural_used_h), 4);
    expect(cond.maintenance.history).toHaveLength(3);
    expect(cond.nextMaintenance.estimatedEur).toBe('0.00');
    // nessun evento duplicato: ogni completamento e ogni chiusura una sola volta
    const dup = await many(pool, `SELECT event_id, posting_key, count(*) FROM journal_entries WHERE company_id = $1 GROUP BY event_id, posting_key HAVING count(*) > 1`, [p.companyId]);
    expect(dup).toEqual([]);
    await invariants(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});
