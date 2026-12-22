import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { VirtualClock } from '@olive/simulation';
import { grossWeight, nextEmptyReturnAt, pkgOrderQuote } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M05 con Balance 3.5.22.5 su PostgreSQL isolato: confezionamento definitivo (P0-18), pulizia e riuso dei contenitori
 * (P0-19), reso automatico dei vuoti il giovedì alle 20:00 UTC (P0-20). Fixture dichiarate: capitale di prova, lotto
 * d'olio di prova; gli obblighi di reso (nati dai contratti di vendita in M06) sono registrati direttamente dal test.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; // lunedì
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m05p-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
let now = 1;
const goTo = async (h: number) => { for (let i = 0; i < 400; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m05p', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } clock.set(at(h)); now = h; };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m05p'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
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
// acquisto del packaging tutto in liquidità (il credito fornitori P0-13 è verificato in p0-13-supplier-credit-v3522)
const order = (p: P, s: string, sku: string, units: number) => post(p, `/api/v1/warehouse/sites/${s}/packaging`, { sku, units, supplierTier: 'regionale', useSupplierCredit: false });
const ANALYSIS = { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 };
async function oilSite(p: P, liters: number, bookEur: string) {
  const s = await buySite(p);
  expect((await post(p, `/api/v1/industry/sites/${s}/tanks`, { kind: 'inox', level: 1 })).statusCode).toBe(201);
  expect((await post(p, `/api/v1/industry/sites/${s}/machines`, { family: 'IM', level: 1 })).statusCode).toBe(201);
  const loc = (await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref WHERE a.site_id = $1 AND st.type = 'inox_tank'`, [s])).id;
  const oil = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: p.companyId, locationId: loc, cultivar: 'Nocellara', liters, bookValueEur: bookEur, analysis: ANALYSIS, at: clock.now() }));
  return { s, oil };
}
type Pv = { authorize: { blocked: Array<{ reason: string; message: string }> }; quote: { units: number; cartons: number; pallets: number; durationRealH: number; process: { totalEur: string } } | null;
  bom: { picks: Array<{ sku: string; units: number; costEur: string }>; historicalEur: string; complete: boolean }; weight: { grossKg: number; tareKg: number; contentKg: number } | null;
  need: { outputPlaces: number; freedPlaces: number; netPlaces: number }; cost: { contentEur: string; packagingEur: string; processEur: string; totalEur: string } };

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 M05 P0', epochAt: epoch, seed: 'm05p', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 M05 P0', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('P0-18 — confezionamento definitivo IM con packaging reale, peso lordo, posti pallet e costo storico (OE-022)', () => {
  it('preventivo, autorizzazione idempotente, risorse prenotate, completamento offline atomico, massa e ledger in quadratura', async () => {
    const p = await player('Imbottigliatore'); await capital(p.companyId, '100000.00');
    const { s, oil } = await oilSite(p, 1000, '4000.00');
    // senza packaging: blocco esplicito, nessun materiale gratuito
    let pv = (await post(p, `/api/v1/industry/sites/${s}/packaging/preview`, { formatId: 'PK06', units: 600, lotId: oil }, null)).json() as Pv;
    expect(pv.authorize.blocked.map((b) => b.reason)).toEqual(['NO_PACKAGING']);
    for (const [sku, n] of [['PK06', 600]] as const) expect((await order(p, s, sku, n)).statusCode).toBe(201);
    await goTo(now + 1.01);
    pv = (await post(p, `/api/v1/industry/sites/${s}/packaging/preview`, { formatId: 'PK06', units: 600, lotId: oil }, null)).json() as Pv;
    expect(pv.authorize.blocked).toEqual([]);
    expect(pv.quote).toMatchObject({ units: 600, cartons: 100, pallets: 1 });
    const g = grossWeight(reg, 'PK06', { units: 600, cartons: 100, pallets: 1 });
    expect(pv.weight).toMatchObject({ contentKg: 549.6, grossKg: 904.6 });
    expect(g.grossKg.toNumber()).toBeCloseTo(600 * (0.916 + 0.5) + 100 * 0.3 + 25, 6);
    const bomEur = ['PK06'].reduce((a, k) => { const q = pkgOrderQuote(reg, k, k === 'PK06' ? 600 : k === 'carton' ? 100 : 1, 'regionale'); if ('blocked' in q) throw new Error(q.blocked); return a + q.totalEur.toNumber(); }, 0);
    expect(Number(pv.bom.historicalEur)).toBeCloseTo(bomEur, 2);
    expect(pv.need).toMatchObject({ outputPlaces: 1, freedPlaces: 1, netPlaces: 0 }); // il packaging consumato libera più posti di quanti ne occupi il pallet finito
    expect(pv.cost.contentEur).toBe('2400.00');
    const cash0 = await acct(p.companyId, '1000');
    // concorrenza: due autorizzazioni simultanee sullo stesso packaging (chiavi diverse) → una sola passa
    const keys = [key(), key()];
    const rs = await Promise.all(keys.map((kk) => post(p, `/api/v1/industry/sites/${s}/packaging`, { formatId: 'PK06', units: 600, lotId: oil, expectedCashEur: pv.cost.processEur }, kk)));
    expect(rs.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    const okIdx = rs.findIndex((x) => x.statusCode === 201); const k = keys[okIdx]!;
    const job = rs[okIdx]!.json() as { jobId: string; status: string; endAt: string };
    expect(job.status).toBe('running');
    expect(((await post(p, `/api/v1/industry/sites/${s}/packaging`, { formatId: 'PK06', units: 600, lotId: oil }, k)).json() as { created: boolean }).created).toBe(false);
    // concorrenza: il packaging è già impegnato → un secondo lavoro sullo stesso stock è rifiutato
    expect(err(await post(p, `/api/v1/industry/sites/${s}/packaging`, { formatId: 'PK06', units: 100, lotId: oil })).error.details?.reason).toBe('NO_PACKAGING');
    expect(await acct(p.companyId, '1000')).toBe(cash0); // pagamento al completamento
    expect(await cashFree(p.companyId)).toBeCloseTo(cash0 - Number(pv.cost.processEur), 2);
    const inv = (await get(p, `/api/v1/warehouse/sites/${s}/inventory`)).json() as { lots: Array<{ id: string; inProcess: number; reserved: number }> };
    expect(inv.lots.find((l) => l.id === oil)).toMatchObject({inProcess:600,available:400,reserved:0}); // Solo 600 L impegnati, il resto è disponibile.
    // recupero offline: il worker riparte molto dopo, il completamento usa il clock logico della fine lavoro
    await goTo(now + 48);
    const done = await one<{ status: string; end_at: Date; detail: { outputs: Array<{ lotId: string }>; valueEur: string } }>(pool, 'SELECT status, end_at, detail FROM ind_jobs WHERE id = $1', [job.jobId]);
    expect(done.status).toBe('completed');
    const outId = done.detail.outputs[0]!.lotId;
    const out = await one<{ quantity: string; book_value: string; unit: string; attributes: { mode: string; formatId: string; units: number; grossKg: number }; location_type: string }>(pool,
      `SELECT l.quantity::text, l.book_value::text, l.unit::text, l.attributes, st.type AS location_type FROM inventory_lots l JOIN storage_locations st ON st.id = l.location_id WHERE l.id = $1`, [outId]);
    expect([Number(out.quantity), out.unit, out.location_type, out.attributes.mode, out.attributes.formatId, out.attributes.units, out.attributes.grossKg]).toEqual([600, 'l', 'site_warehouse', 'dark_bottle', 'PK06', 600, 904.6]);
    expect(Number(out.book_value)).toBeCloseTo(2400 + bomEur + Number(pv.cost.processEur), 2);
    const mv = await one<{ created_at: Date }>(pool, `SELECT created_at FROM stock_movements WHERE lot_id = $1 AND movement_type = 'produce'`, [outId]);
    expect(mv.created_at.getTime()).toBe(done.end_at.getTime());
    // massa: 1.000 L = 400 in inox + 600 confezionati; packaging consumato
    expect(Number((await one<{ q: string }>(pool, `SELECT sum(quantity)::text AS q FROM inventory_lots WHERE company_id = $1 AND product_code = 'OIL' AND status = 'available'`, [p.companyId])).q)).toBe(1000);
    expect((await many(pool, `SELECT 1 FROM inventory_lots WHERE company_id = $1 AND product_code = 'PACKAGING' AND status = 'available'`, [p.companyId]))).toEqual([]);
    expect((await many<{ parent_lot_id: string }>(pool, 'SELECT parent_lot_id FROM lot_lineage WHERE child_lot_id = $1', [outId]))).toHaveLength(2);
    expect(await acct(p.companyId, '1000')).toBeCloseTo(cash0 - Number(pv.cost.processEur), 2);
    const wh = ((await get(p, `/api/v1/warehouse/sites/${s}/inventory`)).json() as { warehouse: { occupied: number; reserved: number } }).warehouse;
    expect(wh).toMatchObject({ occupied: 1, reserved: 0 });
    // replay dell'evento dopo un riavvio del worker: nessun doppio consumo né pagamento
    expect(await withTx(pool, (tx) => v3522.completePack(tx, job.jobId, at(now)))).toBe(false);
    expect((await many(pool, `SELECT 1 FROM inventory_lots WHERE company_id = $1 AND attributes->>'packJobId' = $2`, [p.companyId, job.jobId]))).toHaveLength(1);
    await invariants(p.companyId); await stockValueMatches(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });

  it('coda della linea: il secondo lavoro attende il primo; formati e referenze incompatibili bloccati', async () => {
    const p = await player('Coda IM'); await capital(p.companyId, '100000.00');
    const { s, oil } = await oilSite(p, 2000, '6000.00');
    for (const [sku, n] of [['PK05', 2400]] as const) expect((await order(p, s, sku, n)).statusCode).toBe(201);
    await goTo(now + 1.01);
    const bad = (await post(p, `/api/v1/industry/sites/${s}/packaging/preview`, { formatId: 'PK02', units: 10, lotId: oil }, null)).json() as Pv;
    expect(bad.authorize.blocked.map((b) => b.reason)).toContain('FORMAT');
    const ibc = (await post(p, `/api/v1/industry/sites/${s}/packaging/preview`, { formatId: 'PK08', units: 1, lotId: oil }, null)).json() as Pv;
    expect(ibc.authorize.blocked.map((b) => b.reason)).toContain('FORMAT');
    const a = (await post(p, `/api/v1/industry/sites/${s}/packaging`, { formatId: 'PK05', units: 1200, lotId: oil })).json() as { jobId: string; status: string };
    const b = (await post(p, `/api/v1/industry/sites/${s}/packaging`, { formatId: 'PK05', units: 1200, lotId: oil })).json() as { jobId: string; status: string };
    expect([a.status, b.status]).toEqual(['running', 'queued']);
    const end1 = (await one<{ end_at: Date }>(pool, 'SELECT end_at FROM ind_jobs WHERE id = $1', [a.jobId])).end_at;
    await goTo((end1.getTime() - epoch.getTime()) / H + 0.001);
    const js = (await get(p, `/api/v1/industry/sites/${s}/packaging/jobs`)).json() as { jobs: Array<{ id: string; status: string; startAt: string | null }> };
    expect(js.jobs.find((j) => j.id === a.jobId)!.status).toBe('completed');
    const second = js.jobs.find((j) => j.id === b.jobId)!;
    expect(second.status).toBe('running');
    expect(new Date(second.startAt!).getTime()).toBe(end1.getTime()); // parte all'istante logico di fine del primo
    await goTo(now + 24);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM ind_jobs WHERE id = $1', [b.jobId])).status).toBe('completed');
    await invariants(p.companyId); await stockValueMatches(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('P0-19 — ciclo dei contenitori: pieno → vuoto sporco → in pulizia → disponibile; pulizia una volta per ciclo (OE-080)', () => {
  it('IBC svuotato dal confezionamento, riuso impedito finché sporco, pulizia pagata una volta e capitalizzata nel riempimento successivo', async () => {
    const p = await player('Pulizie'); await capital(p.companyId, '100000.00');
    const { s, oil } = await oilSite(p, 2500, '7500.00');
    for (const [sku, n] of [['PK08', 1], ['PK07', 200]] as const) expect((await order(p, s, sku, n)).statusCode).toBe(201);
    await goTo(now + 1.01);
    const fill = (await post(p, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' })).json() as { lotId: string; containerId: string };
    const ibcLot = await one<{ attributes: { mode: string } }>(pool, 'SELECT attributes FROM inventory_lots WHERE id = $1', [fill.lotId]);
    expect(ibcLot.attributes.mode).toBe('drum_ibc'); // conservazione del contenitore dal riempimento
    // latte da 5 L dall'IBC: 200 × 5 = 1.000 L, il contenitore si svuota
    const j = (await post(p, `/api/v1/industry/sites/${s}/packaging`, { formatId: 'PK07', units: 200, lotId: fill.lotId })).json() as { jobId: string };
    expect(j.jobId).toBeTruthy();
    await goTo(now + 24);
    const tin = await one<{ attributes: { mode: string } }>(pool, `SELECT attributes FROM inventory_lots WHERE company_id = $1 AND attributes->>'packJobId' = $2`, [p.companyId, j.jobId]);
    expect(tin.attributes.mode).toBe('tin');
    type Cs = { containers: Array<{ id: string; status: string; cycle: number; uses: number; residualEur: string; cleaningEur: number | null; reusable: boolean; history: Array<{ kind: string }> }> };
    let c = ((await get(p, '/api/v1/warehouse/containers')).json() as Cs).containers.find((x) => x.id === fill.containerId)!;
    expect([c.status, c.cycle, c.uses, c.cleaningEur, c.reusable]).toEqual(['dirty', 1, 1, 15, false]);
    expect(c.residualEur).toBe('135.00'); // 150 − quota d'uso 150/10
    const blocked = (await post(p, `/api/v1/warehouse/sites/${s}/fill/preview`, { sourceLotId: oil, formatId: 'PK08' }, null)).json() as { blocked: string[] };
    expect(blocked.blocked.join(' ')).toMatch(/da pulire/); // un contenitore sporco non si riutilizza
    const cpv = (await get(p, `/api/v1/warehouse/containers/${c.id}/cleaning`)).json() as { costEur: string; blocked: string[] };
    expect(cpv).toMatchObject({ costEur: '15.00', blocked: [] });
    const cash0 = await acct(p.companyId, '1000');
    const both = await Promise.all([post(p, `/api/v1/warehouse/containers/${c.id}/cleaning`, {}, null), post(p, `/api/v1/warehouse/containers/${c.id}/cleaning`, {}, null)]);
    expect(both.map((x) => x.statusCode).sort()).toEqual([200, 201]); // una sola pulizia per ciclo, la seconda richiesta è idempotente
    c = ((await get(p, '/api/v1/warehouse/containers')).json() as Cs).containers.find((x) => x.id === fill.containerId)!;
    expect(c.status).toBe('cleaning');
    expect(await acct(p.companyId, '1000')).toBe(cash0);
    await goTo(now + 0.01);
    c = ((await get(p, '/api/v1/warehouse/containers')).json() as Cs).containers.find((x) => x.id === fill.containerId)!;
    expect([c.status, c.reusable, c.residualEur]).toEqual(['clean', true, '150.00']);
    expect(await acct(p.companyId, '1000')).toBeCloseTo(cash0 - 15, 2);
    expect(((await post(p, `/api/v1/warehouse/containers/${c.id}/cleaning`, {}, null)).json() as { created: boolean }).created).toBe(false); // stesso ciclo: nessun secondo addebito
    await withTx(pool, (tx) => v3522.completeCleaning(tx, c.id, 1, at(now))); // evento riconsegnato
    expect(await acct(p.companyId, '1000')).toBeCloseTo(cash0 - 15, 2);
    expect((await many(pool, `SELECT 1 FROM pkg_container_events WHERE container_id = $1 AND kind IN ('cleaning','cleaned')`, [c.id]))).toHaveLength(2);
    // riuso: quota d'uso 15 + pulizia del ciclo 15 nel nuovo lotto
    const pv2 = (await post(p, `/api/v1/warehouse/sites/${s}/fill/preview`, { sourceLotId: oil, formatId: 'PK08' }, null)).json() as { containerId: string; containerStatus: string; cost: { containerEur: string } };
    expect([pv2.containerId, pv2.containerStatus, pv2.cost.containerEur]).toEqual([c.id, 'clean', '30.00']);
    const f2 = (await post(p, `/api/v1/warehouse/sites/${s}/fill`, { sourceLotId: oil, formatId: 'PK08' })).json() as { lotId: string };
    expect(f2.lotId).toBeTruthy();
    c = ((await get(p, '/api/v1/warehouse/containers')).json() as Cs).containers.find((x) => x.id === fill.containerId)!;
    expect([c.status, c.uses, c.residualEur]).toEqual(['full', 2, '120.00']);
    expect(c.history.map((h) => h.kind)).toEqual(['purchased', 'filled', 'emptied', 'cleaning', 'cleaned', 'filled']);
    expect(err(await post(p, `/api/v1/warehouse/containers/${c.id}/cleaning`, {}, null)).error.details?.reason).toBe('NOT_DIRTY'); // pieno: niente pulizia
    await invariants(p.companyId); await stockValueMatches(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('P0-20 — reso automatico dei vuoti il giovedì alle 20:00 UTC (scheduler, offline, idempotenza, proprietà)', () => {
  it('slot fisso in UTC; rientro sporco alla sede d’origine; trasporto a carico del proprietario bloccato (P0-09); nessun duplicato', async () => {
    expect(nextEmptyReturnAt(reg, epoch).toISOString()).toBe('2026-12-03T20:00:00.000Z');
    expect(nextEmptyReturnAt(reg, new Date('2026-12-03T20:00:00.000Z')).toISOString()).toBe('2026-12-03T20:00:00.000Z');
    expect(nextEmptyReturnAt(reg, new Date('2026-12-03T20:00:01.000Z')).toISOString()).toBe('2026-12-10T20:00:00.000Z');
    expect(nextEmptyReturnAt(reg, new Date('2027-03-27T12:00:00.000Z')).toISOString()).toBe('2027-04-01T20:00:00.000Z'); // a cavallo dell'ora legale europea: sempre 20:00 UTC
    const p = await player('Resi'); await capital(p.companyId, '50000.00');
    const s = await buySite(p);
    expect((await order(p, s, 'PK08', 2)).statusCode).toBe(201);
    await goTo(now + 1.01);
    const ids = (await many<{ id: string }>(pool, 'SELECT id FROM pkg_containers WHERE company_id = $1 ORDER BY serial', [p.companyId])).map((x) => x.id);
    // FIXTURE: obblighi di reso come li creerà il contratto di vendita con reso (M06)
    const reg1 = { worldId, companyId: p.companyId, counterpartyKind: 'NPC', counterpartyRef: 'distributore-test', counterpartyDistrict: 'IT-NOCELLARA-01', dueAt: at(now), at: at(now) };
    const r1 = await withTx(pool, (tx) => v3522.registerContainerReturn(tx, { ...reg1, containerId: ids[0]!, freightPayer: 'counterparty', sourceRef: 'sale-1' }));
    const r2 = await withTx(pool, (tx) => v3522.registerContainerReturn(tx, { ...reg1, containerId: ids[1]!, freightPayer: 'owner', sourceRef: 'sale-2' }));
    const slot = nextEmptyReturnAt(reg, at(now)); const slotH = (slot.getTime() - epoch.getTime()) / H;
    expect(slot.getUTCDay()).toBe(4); expect(slot.getUTCHours()).toBe(20);
    expect([r1.slotAt, r2.slotAt]).toEqual([slot.toISOString(), slot.toISOString()]);
    expect((await withTx(pool, (tx) => v3522.registerContainerReturn(tx, { ...reg1, containerId: ids[0]!, freightPayer: 'counterparty', sourceRef: 'sale-1' }))).created).toBe(false);
    await expect(withTx(pool, (tx) => v3522.registerContainerReturn(tx, { ...reg1, containerId: ids[0]!, freightPayer: 'counterparty', sourceRef: 'sale-3' }))).rejects.toThrow(/presso una controparte/);
    type Cs = { containers: Array<{ id: string; status: string; ownership: string; siteId: string; history: Array<{ kind: string; at: string }> }>; returns: { nextSlotAt: string; obligations: Array<{ containerId: string; status: string; blockedReason: string | null; processedAt: string | null }> } };
    let cs = (await get(p, '/api/v1/warehouse/containers')).json() as Cs;
    expect(cs.containers.map((c) => [c.status, c.ownership])).toEqual([['at_counterparty', 'proprio'], ['at_counterparty', 'proprio']]);
    // prima dello slot: nulla rientra
    await goTo(slotH - 0.1);
    expect(((await get(p, '/api/v1/warehouse/containers')).json() as Cs).containers.map((c) => c.status)).toEqual(['at_counterparty', 'at_counterparty']);
    // offline: il worker riparte due settimane dopo; il rientro avviene all'istante logico dello slot
    await goTo(slotH + 14 * 24);
    cs = (await get(p, '/api/v1/warehouse/containers')).json() as Cs;
    expect(cs.containers.map((c) => c.status)).toEqual(['dirty', 'at_counterparty']);
    expect(cs.containers[0]!.siteId).toBe(s);
    expect(cs.containers[0]!.history.at(-1)).toEqual({ kind: 'returned', at: slot.toISOString() });
    const ob = (id: string) => cs.returns.obligations.find((o) => o.containerId === id)!;
    expect([ob(ids[0]!).status, ob(ids[1]!).status]).toEqual(['returned', 'blocked']);
    expect(ob(ids[1]!).blockedReason).toMatch(/P0-09/);
    // replay dello slot: nessun rientro duplicato
    expect(await withTx(pool, (tx) => v3522.processContainerReturns(tx, worldId, slot))).toEqual({ returned: 0, blocked: 0 });
    expect((await many(pool, `SELECT 1 FROM pkg_container_events WHERE container_id = $1 AND kind = 'returned'`, [ids[0]]))).toHaveLength(1);
    expect((await many(pool, `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'CONTAINER_RETURN'`, [worldId]))).toHaveLength(1);
    await invariants(p.companyId);
    expect(await balanced(p.companyId)).toBe('0.00');
  });
});


describe('Patch 5 — residui tecnici e MAX',()=>{
  it('confeziona il massimo intero e contabilizza il residuo senza creare merce',async()=>{
    const p=await player('Residui P5');await capital(p.companyId,'100000.00');
    const {s,oil}=await oilSite(p,600.23,'2400.92');
    for(const [sku,n] of [['PK06',600]] as const)expect((await order(p,s,sku,n)).statusCode).toBe(201);
    await goTo(now+1.01);
    const max=await post(p,`/api/v1/industry/sites/${s}/packaging/max`,{formatId:'PK06',lotId:oil},null);
    expect(max.statusCode).toBe(200);const m=max.json() as {maxUnits:number;preview:Pv};expect(m.maxUnits).toBe(600);
    const r=await post(p,`/api/v1/industry/sites/${s}/packaging`,{formatId:'PK06',lotId:oil,units:600,expectedCashEur:m.preview.cost.processEur});expect(r.statusCode).toBe(201);
    await goTo(now+48);
    const lot=await one<{q:string;status:string}>(pool,'SELECT quantity::text AS q,status FROM inventory_lots WHERE id=$1',[oil]);expect(Number(lot.q)).toBe(0);expect(lot.status).toBe('scrapped');
    const scrap=await one<{q:string}>(pool,`SELECT quantity::text AS q FROM stock_movements WHERE lot_id=$1 AND movement_type='scrap'`,[oil]);expect(Number(scrap.q)).toBeCloseTo(-0.23,6);
    await invariants(p.companyId);await stockValueMatches(p.companyId);expect(await balanced(p.companyId)).toBe('0.00');
  });
});


describe('Patch 6 — confezionamento multiformato dalla sola vasca selezionata', () => {
  it('tre formati, riserve complessive, rollback del preventivo, rifiuto eccedenza e replay', async () => {
    const p = await player('Multiformato P6'); await capital(p.companyId, '150000.00');
    const { s, oil } = await oilSite(p, 1000, '4000.00');
    // Seconda vasca omogenea, ma non autorizzata: la sua scorta non può colmare il deficit della prima.
    const tank = await post(p, `/api/v1/industry/sites/${s}/tanks`, { kind: 'inox', level: 1 });
    expect(tank.statusCode, tank.body).toBe(201);
    const otherLoc = (await one<{ id: string }>(pool, `SELECT id FROM storage_locations WHERE asset_ref = $1 AND type = 'inox_tank'`, [(tank.json() as { assetId: string }).assetId])).id;
    const other = await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId, companyId: p.companyId, locationId: otherLoc, cultivar: 'Nocellara', liters: 1000, bookValueEur: '4000.00', analysis: ANALYSIS, at: clock.now() }));
    for (const [sku, n] of [['PK05', 400], ['PK06', 300], ['PK07', 101]] as const) expect((await order(p, s, sku, n)).statusCode).toBe(201);
    await goTo(now + 1.01);
    const path = `/api/v1/industry/sites/${s}/packaging/batch`;
    const formats = [{ formatId: 'PK05', units: 400 }, { formatId: 'PK06', units: 300 }, { formatId: 'PK07', units: 80 }];
    const body = { lotId: oil, formatId: 'PK05', units: 780, formats };
    const snapshot = () => one<{ q: string; r: string; jobs: string; moves: string; entries: string }>(pool, `SELECT quantity::text AS q, reserved_quantity::text AS r,
      (SELECT count(*) FROM ind_jobs WHERE site_id = $2)::text AS jobs,
      (SELECT count(*) FROM stock_movements WHERE company_id = l.company_id)::text AS moves,
      (SELECT count(*) FROM journal_entries WHERE company_id = l.company_id)::text AS entries FROM inventory_lots l WHERE id = $1`, [oil, s]);
    const before = await snapshot();
    const excess = await post(p, path + '/preview', { ...body, units: 801, formats: [...formats.slice(0, 2), { formatId: 'PK07', units: 101 }] }, null);
    expect(excess.statusCode, excess.body).toBe(409);
    expect(err(excess).error.details?.reason).toBe('NO_STOCK');
    expect(await snapshot()).toEqual(before);
    const preview = await post(p, path + '/preview', body, null);
    expect(preview.statusCode, preview.body).toBe(200);
    const q = preview.json() as { quote: { token: string; rows: Array<{ lotId: string; formatId: string; netQty: number }> } };
    expect(q.quote.rows.map(r => [r.lotId, r.formatId, r.netQty])).toEqual([[oil, 'PK05', 200], [oil, 'PK06', 300], [oil, 'PK07', 400]]);
    expect(await snapshot()).toEqual(before);
    // Anche se il client modifica il token, nessuna prenotazione rimane dopo il rifiuto.
    expect((await post(p, path, { ...body, expectedToken: 'stale-token' })).statusCode).toBe(409);
    expect(await snapshot()).toEqual(before);
    const k = key();
    const commit = await post(p, path, { ...body, expectedToken: q.quote.token }, k);
    expect(commit.statusCode, commit.body).toBe(201);
    const job = commit.json() as { created: boolean; jobIds: string[] };
    expect(job.created).toBe(true); expect(job.jobIds).toHaveLength(3);
    const reserved = await snapshot(); expect(Number(reserved.r)).toBe(900);
    const replay = await post(p, path, { ...body, expectedToken: q.quote.token }, k);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toMatchObject({ created: false, jobIds: job.jobIds });
    expect(await snapshot()).toEqual(reserved);
    await goTo(now + 48);
    const out = await many<{ q: string; format: string }>(pool, `SELECT quantity::text AS q, attributes->>'formatId' AS format FROM inventory_lots WHERE company_id = $1 AND attributes->>'packJobId' = ANY($2::text[]) ORDER BY attributes->>'formatId'`, [p.companyId, job.jobIds]);
    expect(out.map(r => [r.format, Number(r.q)])).toEqual([['PK05', 200], ['PK06', 300], ['PK07', 400]]);
    const after = await snapshot(); expect([Number(after.q), Number(after.r)]).toEqual([100, 0]);
    const untouched = await one<{ q: string; r: string }>(pool, 'SELECT quantity::text AS q, reserved_quantity::text AS r FROM inventory_lots WHERE id = $1', [other]);
    expect([Number(untouched.q), Number(untouched.r)]).toEqual([1000, 0]);
    await invariants(p.companyId); await stockValueMatches(p.companyId); expect(await balanced(p.companyId)).toBe('0.00');
  });
});


describe('Patch 7 B — confezionamento da contenitori espliciti',()=>{
  it('due IBC, lavori distinti, preventivo senza effetti, idempotenza e pulizia cumulativa',async()=>{
    const p=await player('Gruppo IBC'); await capital(p.companyId,'150000.00'); const {s,oil}=await oilSite(p,2500,'10000.00');
    for(const [sku,n] of [['PK08',2],['PK07',400]] as const)expect((await order(p,s,sku,n)).statusCode).toBe(201);
    await goTo(now+1.01);
    const fillBody={sourceLotId:oil,formatId:'PK08',count:2}; const kf=key();
    const filled=await post(p,`/api/v1/warehouse/sites/${s}/fill`,fillBody,kf);expect(filled.statusCode,filled.body).toBe(201);
    const ids=(filled.json() as {filled:Array<{lotId:string;containerId:string}>}).filled; expect(ids).toHaveLength(2);
    expect((await post(p,`/api/v1/warehouse/sites/${s}/fill`,fillBody,kf)).json()).toMatchObject({created:false,count:2});
    const path=`/api/v1/industry/sites/${s}/packaging/batch`; const body={lotId:ids[0]!.lotId,formatId:'PK07',units:400,containerLotIds:ids.map(x=>x.lotId)};
    const max=await post(p,path+'/max',body,null);expect(max.statusCode,max.body).toBe(200);expect(max.json()).toMatchObject({maxUnits:400,preview:{quote:{units:400}}});
    const rejected=await post(p,path+'/preview',{...body,containerLotIds:[ids[0]!.lotId,oil]},null);expect(rejected.statusCode).toBeGreaterThanOrEqual(400);
    const preview=await post(p,path+'/preview',body,null);expect(preview.statusCode,preview.body).toBe(200);
    const q=preview.json() as {quote:{token:string;rows:Array<{lotId:string;units:number}>}};expect(q.quote.rows.map(x=>x.units)).toEqual([200,200]);
    expect((await many<{r:string}>(pool,'SELECT reserved_quantity::text AS r FROM inventory_lots WHERE id=ANY($1::uuid[])',[ids.map(x=>x.lotId)])).map(x=>Number(x.r))).toEqual([0,0]);
    const k=key(); const commit=await post(p,path,{...body,expectedToken:q.quote.token},k);expect(commit.statusCode,commit.body).toBe(201);
    expect((await post(p,path,{...body,expectedToken:q.quote.token},k)).statusCode).toBe(200);
    await goTo(now+48);
    const cs=await many<{id:string;status:string;cycle:number}>(pool,'SELECT id,status,cycle FROM pkg_containers WHERE id=ANY($1::uuid[])',[ids.map(x=>x.containerId)]);expect(cs.map(x=>x.status)).toEqual(['dirty','dirty']);
    const cleanBody={containers:cs.map(x=>({id:x.id,cycle:x.cycle})),expectedTotalEur:'30.00'};
    expect((await post(p,'/api/v1/warehouse/containers/cleaning-batch',cleanBody)).statusCode).toBe(201);
    expect((await post(p,'/api/v1/warehouse/containers/cleaning-batch',cleanBody)).json()).toMatchObject({created:false,count:0});
    await goTo(now+0.01);
    expect((await many<{status:string}>(pool,'SELECT status FROM pkg_containers WHERE id=ANY($1::uuid[])',[ids.map(x=>x.containerId)])).map(x=>x.status)).toEqual(['clean','clean']);
    await invariants(p.companyId); await stockValueMatches(p.companyId);expect(await balanced(p.companyId)).toBe('0.00');
  },180000);
});


describe('Patch 7 C — MAX riempimento da lotti della stessa vasca',()=>{
  it('due sorgenti compatibili, annata distinta esclusa, nessuna miscelazione o effetto di anteprima',async()=>{
    const p=await player('Riempimento gruppo');await capital(p.companyId,'150000.00');const {s,oil}=await oilSite(p,1250,'5000.00');
    const loc=(await one<{id:string}>(pool,'SELECT location_id AS id FROM inventory_lots WHERE id=$1',[oil])).id;
    const another=await withTx(pool,tx=>v3522.insertOilLotForTest(tx,{worldId,companyId:p.companyId,locationId:loc,cultivar:'Nocellara',liters:1250,bookValueEur:'5000.00',analysis:ANALYSIS,at:clock.now()}));
    const otherYear=await withTx(pool,tx=>v3522.insertOilLotForTest(tx,{worldId,companyId:p.companyId,locationId:loc,cultivar:'Nocellara',liters:1000,bookValueEur:'4000.00',analysis:ANALYSIS,at:clock.now(),harvestSeason:2}));
    expect((await order(p,s,'PK08',3)).statusCode).toBe(201);await goTo(now+1.01);
    const path=`/api/v1/warehouse/sites/${s}/fill/group`;const body={sourceLotId:oil,formatId:'PK08'};
    const qty=async(id:string)=>Number((await one<{q:string}>(pool,'SELECT quantity::text AS q FROM inventory_lots WHERE id=$1',[id])).q);
    const beforeCash=await acct(p.companyId,'1000');
    const pv=await post(p,path+'/preview',body,null);expect(pv.statusCode,pv.body).toBe(200);
    const quote=(pv.json() as {quote:{token:string;count:number;quantity:number;rows:Array<{lotId:string;count:number}>}}).quote;
    expect(quote).toMatchObject({count:2,quantity:2000,rows:[{lotId:oil,count:1},{lotId:another,count:1}]});
    expect(await Promise.all([qty(oil),qty(another),qty(otherYear)])).toEqual([1250,1250,1000]);expect(await acct(p.companyId,'1000')).toBe(beforeCash);
    expect((await post(p,path,{...body,count:2,expectedToken:'wrong'})).statusCode).toBe(409);expect(await qty(oil)).toBe(1250);expect(await acct(p.companyId,'1000')).toBe(beforeCash);
    const k=key();const commit=await post(p,path,{...body,count:2,expectedToken:quote.token},k);expect(commit.statusCode,commit.body).toBe(201);
    const filled=(commit.json() as {filled:Array<{lotId:string}>}).filled;expect(filled).toHaveLength(2);
    const lin=await many<{parent_lot_id:string;child_lot_id:string;q:string}>(pool,'SELECT parent_lot_id,child_lot_id,consumed_quantity::text AS q FROM lot_lineage WHERE child_lot_id=ANY($1::uuid[])',[filled.map(x=>x.lotId)]);
    expect(lin).toHaveLength(2);expect(lin.map(x=>x.parent_lot_id).sort()).toEqual([oil,another].sort());expect(lin.map(x=>Number(x.q))).toEqual([1000,1000]);
    expect((await post(p,path,{...body,count:2,expectedToken:quote.token},k)).statusCode).toBe(200);expect(await Promise.all([qty(oil),qty(another),qty(otherYear)])).toEqual([250,250,1000]);
    await invariants(p.companyId);await stockValueMatches(p.companyId);expect(await balanced(p.companyId)).toBe('0.00');
  });
});

// Patch 7 D: la produzione usa i veri servizi di confezionamento; non modifica le regole del bacino o della coda.
describe('Patch 7 D — HoReCa, verifica offerta e autorizzazione della produzione',()=>{
  const ref='Nocellara|IM|olio GDO|IM|PK07';
  async function horecaOffer(p:P,units:number,due:Date,reference=ref) {
    const cu=await one<{id:string}>(pool,`INSERT INTO com_customers(world_id,district_id,customer_type,size_class,oil_l_annata,origin) VALUES ($1,'IT-NOCELLARA-01','Ristorante','small',100000,'test_fixture') RETURNING id`,[worldId]);
    return (await one<{id:string}>(pool,`INSERT INTO com_b2b_orders(world_id,company_id,customer_id,channel,reference_key,units,unit_price_eur,offered_at,due_at,origin)
      VALUES ($1,$2,$3,'HoReCa',$4,$5,'30.0000',$6,$7,'test_fixture') RETURNING id`,[worldId,p.companyId,cu.id,reference,units,clock.now(),due])).id;
  }
  it('due lotti, verifica prima di accettare, rollback, copertura distinta dal pianificato, commit e replay atomici',async()=>{
    const p=await player('Produzione HoReCa');await capital(p.companyId,'150000.00');const {s,oil}=await oilSite(p,25,'100.00');
    const loc=(await one<{id:string}>(pool,'SELECT location_id AS id FROM inventory_lots WHERE id=$1',[oil])).id;
    const another=await withTx(pool,tx=>v3522.insertOilLotForTest(tx,{worldId,companyId:p.companyId,locationId:loc,cultivar:'Nocellara',liters:25,bookValueEur:'120.00',analysis:ANALYSIS,at:clock.now()}));
    const due=at(now+72);const oid=await horecaOffer(p,10,due);
    const path=`/api/v1/commercial/b2b/orders/${oid}/production`;const body={siteId:s,units:10};
    const read=async()=>{
      const res=await get(p,path);expect(res.statusCode,res.body).toBe(200);
      return res.json() as {status:string;requiredUnits:number;reservedUnits:number;plannedUnits:number;unplannedUnits:number;requiredNet:number;authorizable:boolean;previewable:boolean;candidates:Array<{siteId:string;stockUnits:number}>};
    };
    const snapshot=()=>one<{jobs:string;res:string;cash:string;movements:string;outbox:string;status:string}>(pool,`SELECT
      (SELECT count(*) FROM ind_jobs WHERE company_id=$1)::text AS jobs,
      (SELECT count(*) FROM inventory_reservations WHERE company_id=$1)::text AS res,
      (SELECT count(*) FROM cash_reservations WHERE company_id=$1)::text AS cash,
      (SELECT count(*) FROM stock_movements WHERE company_id=$1)::text AS movements,
      (SELECT count(*) FROM outbox WHERE company_id=$1)::text AS outbox,
      (SELECT status FROM com_b2b_orders WHERE id=$2) AS status`,[p.companyId,oid]);
    expect(await read()).toMatchObject({status:'offered',requiredUnits:10,reservedUnits:0,plannedUnits:0,unplannedUnits:10,requiredNet:50,previewable:true,authorizable:false,candidates:[{siteId:s,stockUnits:10}]});
    const noPkg=await post(p,path+'/preview',body,null);expect(noPkg.statusCode,noPkg.body).toBe(409);expect(err(noPkg).error.details?.reason).toBe('NO_PACKAGING');
    for(const [sku,n] of [['PK07',10]] as const)expect((await order(p,s,sku,n)).statusCode).toBe(201);
    await goTo(now+1.01);
    const before=await snapshot();const beforeCash=await cashFree(p.companyId);
    const pv=await post(p,path+'/preview',body,null);expect(pv.statusCode,pv.body).toBe(200);
    const quote=(pv.json() as {quote:{token:string;units:number;rows:Array<{lotId:string;units:number;netQty:number}>;materials:Record<string,number>;grossOrderValueEur:string;contentEur:string;cashEur:string}}).quote;
    expect(quote).toMatchObject({units:10,materials:{PK07:10},grossOrderValueEur:'300.00',contentEur:'220.00'});
    expect(quote.rows.map(x=>x.lotId).sort()).toEqual([oil,another].sort());expect(quote.rows.map(x=>[x.units,x.netQty])).toEqual([[5,25],[5,25]]);
    expect(await snapshot()).toEqual(before);expect(await cashFree(p.companyId)).toBe(beforeCash);
    const unauthorized=await post(p,path,{...body,expectedToken:quote.token});expect(unauthorized.statusCode).toBe(409);expect(err(unauthorized).error.details?.reason).toBe('ORDER_NOT_OPEN');
    expect(await snapshot()).toEqual(before);
    expect((await post(p,`/api/v1/commercial/b2b/offers/${oid}/accept`,{})).statusCode).toBe(201);
    expect(await read()).toMatchObject({status:'accepted',reservedUnits:0,plannedUnits:0,authorizable:true});
    const ap=await post(p,path+'/preview',body,null);expect(ap.statusCode,ap.body).toBe(200);
    const aq=(ap.json() as {quote:typeof quote}).quote;expect(aq.token).not.toBe(quote.token);
    const accepted=await snapshot();
    const stale=await post(p,path,{...body,expectedToken:quote.token});expect(stale.statusCode,stale.body).toBe(409);expect(err(stale).error.code).toBe('QUOTE_EXPIRED');expect(await snapshot()).toEqual(accepted);
    const k=key();const [a,b]=await Promise.all([post(p,path,{...body,expectedToken:aq.token},k),post(p,path,{...body,expectedToken:aq.token},k)]);
    expect([a.statusCode,b.statusCode].sort(),`${a.body}\n${b.body}`).toEqual([200,201]);
    const jobIds=(a.json() as {jobIds:string[]}).jobIds;expect(jobIds).toHaveLength(2);expect(b.json()).toMatchObject({jobIds});
    expect(await read()).toMatchObject({status:'accepted',reservedUnits:0,plannedUnits:10,unplannedUnits:0,authorizable:false});
    const again=await post(p,path+'/preview',{siteId:s,units:1},null);expect(again.statusCode).toBe(409);expect(err(again).error.details?.reason).toBe('ORDER_QUANTITY');
    const different=await post(p,path,{...body,units:9,expectedToken:aq.token},k);expect(different.statusCode).toBe(409);expect(err(different).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const linked=await many<{id:string;orderId:string}>(pool,`SELECT id,detail->>'productionOrderId' AS "orderId" FROM ind_jobs WHERE id=ANY($1::uuid[])`,[jobIds]);
    expect(linked.map(x=>x.orderId)).toEqual([oid,oid]);
    // Le confezioni in coda non producono ricavi né riserve commerciali; il worker esegue il percorso ordinario.
    expect((await one<{n:string}>(pool,`SELECT count(*)::text AS n FROM com_receivables WHERE company_id=$1`,[p.companyId])).n).toBe('0');
    await goTo(now+48);
    expect(await read()).toMatchObject({status:'covered',reservedUnits:10,plannedUnits:0,unplannedUnits:0});
    const done=await many<{status:string}>(pool,`SELECT status FROM ind_jobs WHERE id=ANY($1::uuid[])`,[jobIds]);expect(done.map(x=>x.status)).toEqual(['completed','completed']);
    const outputs=await many<{q:string;ref:string}>(pool,`SELECT quantity::text AS q,attributes->>'reference' AS ref FROM inventory_lots WHERE company_id=$1 AND attributes->>'packJobId'=ANY($2::text[])`,[p.companyId,jobIds]);
    expect(outputs.map(x=>x.ref)).toEqual([ref,ref]);expect(outputs.reduce((n,x)=>n+Number(x.q),0)).toBe(50);
    await invariants(p.companyId);await stockValueMatches(p.companyId);expect(await balanced(p.companyId)).toBe('0.00');
  },180000);

  it('isola le aziende, esclude un riferimento incompatibile e impedisce l’avvio oltre scadenza',async()=>{
    const p=await player('Produzione isolata');await capital(p.companyId,'150000.00');const {s}=await oilSite(p,100,'400.00');
    const other=await player('Altra azienda');const oid=await horecaOffer(p,10,at(now+72));const path=`/api/v1/commercial/b2b/orders/${oid}/production`;
    expect((await get(other,path)).statusCode).toBe(404);
    expect((await post(other,path+'/preview',{siteId:s,units:10},null)).statusCode).toBe(404);
    const wrong=await horecaOffer(p,10,at(now+72),'Coratina|IM|olio GDO|IM|PK07');
    const res=await get(p,`/api/v1/commercial/b2b/orders/${wrong}/production`);expect(res.statusCode,res.body).toBe(200);expect(res.json()).toMatchObject({candidates:[{siteId:s,stockUnits:0}]});
    expect(err(await post(p,`/api/v1/commercial/b2b/orders/${wrong}/production/preview`,{siteId:s,units:10},null)).error.details?.reason).toBe('NO_STOCK');
    const expired=await horecaOffer(p,10,at(now+0.01));await goTo(now+0.02);
    const late=await post(p,`/api/v1/commercial/b2b/orders/${expired}/production/preview`,{siteId:s,units:10},null);expect(late.statusCode,late.body).toBe(409);expect(err(late).error.details?.reason).toBe('ORDER_EXPIRED');
    expect((await one<{n:string}>(pool,`SELECT count(*)::text AS n FROM ind_jobs WHERE company_id=$1 AND kind='pack'`,[p.companyId])).n).toBe('0');
  },180000);
});

describe('STOCK OIL: imbottigliamento cumulativo tra cisterne', () => {
  it('prenota quantità da due cisterne e mantiene distinti i lotti confezionati', async () => {
    const p = await player('Olio due cisterne'); await capital(p.companyId, '100000.00');
    const {s, oil} = await oilSite(p, 5, '20.00');
    expect((await post(p, `/api/v1/industry/sites/${s}/tanks`, {kind:'inox',level:1})).statusCode).toBe(201);
    const loc = await one<{id:string}>(pool,`SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id=st.asset_ref WHERE a.site_id=$1 AND st.type='inox_tank' AND st.id <> (SELECT location_id FROM inventory_lots WHERE id=$2)`,[s,oil]);
    const second = await withTx(pool, tx=>v3522.insertOilLotForTest(tx,{worldId,companyId:p.companyId,locationId:loc.id,cultivar:'Nocellara',liters:5,bookValueEur:'30.00',analysis:ANALYSIS,at:clock.now()}));
    expect((await order(p,s,'PK06',8)).statusCode).toBe(201); await goTo(now+1.01);
    const url=`/api/v1/industry/sites/${s}/packaging/batch`;
    const payload={crossTank:true,lotId:oil,formatId:'PK06',units:8,formats:[{formatId:'PK06',units:8}]};
    const preview=await post(p,`${url}/preview`,payload,null); expect(preview.statusCode).toBe(200);
    const quote=(preview.json() as {quote:{token:string;rows:Array<{lotId:string;units:number}>}}).quote;
    expect(quote.rows.map(x=>x.lotId).sort()).toEqual([oil,second].sort());
    expect(quote.rows.reduce((n,x)=>n+x.units,0)).toBe(8);
    const result=await post(p,url,{...payload,expectedToken:quote.token}); expect(result.statusCode).toBe(201);
    await goTo(now+24);
    await invariants(p.companyId); await stockValueMatches(p.companyId); expect(await balanced(p.companyId)).toBe('0.00');
  });
});

describe('STOCK OIL: accorpamento fisico nella stessa cisterna', () => {
  it('unisce quantità e costi, ricalcola l’analisi, conserva genealogy ed è idempotente', async () => {
    const p=await player('Olio stessa cisterna'); await capital(p.companyId,'100000.00');
    const {s,oil}=await oilSite(p,5,'20.00');
    const loc=(await one<{location_id:string}>(pool,'SELECT location_id FROM inventory_lots WHERE id=$1',[oil])).location_id;
    const second=await withTx(pool,tx=>v3522.insertOilLotForTest(tx,{worldId,companyId:p.companyId,locationId:loc,cultivar:'Nocellara',liters:3,bookValueEur:'30.00',analysis:{...ANALYSIS,phenols:500,acidity:0.4},at:clock.now()}));
    const url=`/api/v1/industry/sites/${s}/tanks/${loc}/homogenize`;
    const responses=await Promise.all([post(p,url,{}),post(p,url,{})]);
    expect(responses.map(r=>r.statusCode)).toEqual([200,200]);
    const a=responses.map(r=>r.json() as {changed:boolean;lotId:string;liters:number;sourceCount:number});
    expect(a.filter(x=>x.changed)).toHaveLength(1);const merged=a.find(x=>x.changed)!;
    expect(merged).toMatchObject({liters:8,sourceCount:2});
    const row=await one<{quantity:string;book_value:string;attributes:{analysis:{phenols:number;acidity:number}}}>(pool,'SELECT quantity::text,book_value::text,attributes FROM inventory_lots WHERE id=$1',[merged.lotId]);
    expect(Number(row.quantity)).toBe(8);expect(Number(row.book_value)).toBe(50);
    expect(row.attributes.analysis.phenols).toBeCloseTo(375,7);expect(row.attributes.analysis.acidity).toBeCloseTo(0.275,7);
    const parents=await many<{parent_lot_id:string}> (pool,'SELECT parent_lot_id FROM lot_lineage WHERE child_lot_id=$1',[merged.lotId]);
    expect(parents.map(x=>x.parent_lot_id).sort()).toEqual([oil,second].sort());
    await invariants(p.companyId);await stockValueMatches(p.companyId);expect(await balanced(p.companyId)).toBe('0.00');
    expect((await order(p,s,'PK06',8)).statusCode).toBe(201); await goTo(now+1.01);
    const path=`/api/v1/industry/sites/${s}/packaging/batch`;
    const body={crossTank:true,lotId:merged.lotId,formatId:'PK06',units:8,formats:[{formatId:'PK06',units:8}]};
    const preview=await post(p,path+'/preview',body,null);expect(preview.statusCode).toBe(200);
    const quote=(preview.json() as {quote:{token:string}}).quote;
    const commit=await post(p,path,{...body,expectedToken:quote.token});expect(commit.statusCode).toBe(201);
    await goTo(now+24);await invariants(p.companyId);await stockValueMatches(p.companyId);expect(await balanced(p.companyId)).toBe('0.00');
  });
  it('non modifica la cisterna se un lotto è prenotato', async () => {
    const p=await player('Olio riservato'); await capital(p.companyId,'100000.00');
    const {s,oil}=await oilSite(p,5,'20.00');
    const loc=(await one<{location_id:string}>(pool,'SELECT location_id FROM inventory_lots WHERE id=$1',[oil])).location_id;
    await withTx(pool,tx=>v3522.insertOilLotForTest(tx,{worldId,companyId:p.companyId,locationId:loc,cultivar:'Nocellara',liters:3,bookValueEur:'30.00',analysis:ANALYSIS,at:clock.now()}));
    await withTx(pool,tx=>v3522.reserveLot(tx,{worldId,companyId:p.companyId,lotId:oil,sourceType:'test',sourceId:key(),quantity:1}));
    const response=await post(p,`/api/v1/industry/sites/${s}/tanks/${loc}/homogenize`,{});
    expect(response.statusCode).toBe(409);
    const rows=await many<{quantity:string}>(pool,"SELECT quantity::text FROM inventory_lots WHERE location_id=$1 AND status='available'",[loc]);
    expect(rows).toHaveLength(2); expect(rows.reduce((n,x)=>n+Number(x.quantity),0)).toBe(8);
    await invariants(p.companyId);await stockValueMatches(p.companyId);
  });
});
