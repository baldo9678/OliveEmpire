import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { VirtualClock } from '@olive/simulation';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M09-S01 su PostgreSQL isolato (Balance 3.5.22.10): ricerca e management.
 * In produzione nessuna azienda può avere un centro di ricerca (P0-10: superficie non definita), quindi l'avvio è
 * bloccato con motivo. Per verificare il motore (rate per annata su 5700, pausa e ripresa, completamento, slot,
 * livello massimo, idempotenza, concorrenza, recupero offline) si usa una FIXTURE DI TEST dichiarata: una riga
 * `rd_centers` di livello 1 inserita direttamente nel database di test. Altre FIXTURE DI TEST: prelievo e apporto dei
 * soci per svuotare e ripristinare la liquidità.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m09s01-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drainOnce = (h: number, w: string) => drainDue(pool, v3522.handlersV3522({}), { workerId: w, now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });
const drain = async (h: number) => { for (let i = 0; i < 600; i++) { const r = await drainOnce(h, 'w-m09s01'); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m09r'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown = {}, k = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, { 'idempotency-key': k }), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const err = (r: { json: () => unknown }) => (r.json() as { error?: { code: string; message: string; details?: Record<string, unknown> } }).error;
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const free = async (c: string) => Number((await one<{ f: string }>(pool, `SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [c])).f);
const recon = async (p: P) => (await get(p, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean; detail: string }> };
const fixtureEntry = (c: string, id: string, h: number, lines: Array<{ accountCode: string; debit?: string; credit?: string }>) =>
  withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:${id}`, postingKey: 'fixture', effectiveAt: at(h), description: `FIXTURE DI TEST: ${id}`, lines }));
const rdEntries = async (c: string) => many<{ event_id: string; amount: string }>(pool,
  `SELECT je.event_id, jl.debit::text AS amount FROM journal_entries je JOIN journal_lines jl ON jl.entry_id = je.id JOIN accounts a ON a.id = jl.account_id
    WHERE je.company_id = $1 AND a.code = '5700' AND jl.debit > 0 ORDER BY je.effective_at, je.event_id`, [c]);
type Area = { area: string; level: number; admissible: boolean; blocks: Array<{ code: string }>; next: { level: number; costEur: string } | null };
type View = { center: { level: number; slots: number; slotsUsed: number; maxResearchLevel: number } | null; centerConstruction: { blocked: boolean; code: string }; areas: Area[];
  projects: Array<{ id: string; area: string; level: number; status: string; completesAt: string | null; steps: Array<{ n: number; status: string; startsAt: string }> }> };
const view = async (p: P) => (await get(p, '/api/v1/research')).json() as View;
const areaOf = (v: View, a: string) => v.areas.find((x) => x.area === a)!;

let A: P; let Bp: P; let siteA: string; let agProject: string;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 ricerca M09-S01', epochAt: epoch, seed: 'm09s01', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo 3.5.22 ricerca M09-S01', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('M09 A'); Bp = await player('M09 B');
  await goTo(2);
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Percorso di produzione: nessun centro, nessuna ricerca (P0-10)', () => {
  it('vista, albero e preventivo mostrano il blocco motivato; l’avvio non scrive nulla', async () => {
    const v = await view(Bp);
    expect(v.center).toBeNull();
    expect(v.centerConstruction).toMatchObject({ blocked: true, code: 'P0-10' });
    expect(v.areas).toHaveLength(7);
    expect(v.areas.every((a) => a.level === 0 && !a.admissible && a.blocks.some((b) => b.code === 'NO_CENTER'))).toBe(true);
    expect(areaOf(v, 'AG').next).toMatchObject({ level: 1, costEur: '5000.00' });
    const t = (await get(Bp, '/api/v1/research/tree')).json() as { rows: Array<{ area: string; nodes: Array<{ level: number; state: string; benefit: unknown; blocks: Array<{ code: string }> }> }> };
    expect(t.rows).toHaveLength(7);
    const ag = t.rows.find((r) => r.area === 'AG')!.nodes;
    expect(ag).toHaveLength(10);
    expect(ag[0]).toMatchObject({ level: 1, state: 'blocked', benefit: null });
    expect(ag[1]!.state).toBe('locked'); expect(ag[1]!.blocks[0]!.code).toBe('PREREQUISITE');
    const q = (await post(Bp, '/api/v1/research/projects/preview', { area: 'AG' })).json() as { ok: boolean; blocks: Array<{ code: string }> };
    expect(q.ok).toBe(false); expect(q.blocks.map((b) => b.code)).toContain('NO_CENTER');
    const cash = await acct(Bp.companyId, '1000');
    const r = await post(Bp, '/api/v1/research/projects', { area: 'AG' });
    expect(r.statusCode).toBe(409); expect(err(r)!.code).toBe('ACTION_BLOCKED'); expect(err(r)!.message).toMatch(/centro di ricerca/i);
    expect(await maybeOne(pool, 'SELECT 1 FROM rd_projects WHERE company_id = $1', [Bp.companyId])).toBeNull();
    expect(await acct(Bp.companyId, '1000')).toBe(cash);
    expect((await post(Bp, '/api/v1/research/projects', { area: 'XX' })).statusCode).toBe(422);
    // nessun percorso applicativo per costruire il centro
    expect(Object.keys(v3522).filter((k) => /center/i.test(k) && /build|create|construct/i.test(k))).toEqual([]);
  });
});

describe('Motore della ricerca (FIXTURE DI TEST: centro di livello 1)', () => {
  it('centro fixture: 1 slot, livello massimo 2', async () => {
    const r = await post(A, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 });
    expect(r.statusCode).toBe(201); siteA = (r.json() as { siteId: string }).siteId;
    await pool.query(`INSERT INTO rd_centers(world_id, company_id, site_id, level, status, built_at) VALUES ($1,$2,$3,1,'active',$4)`, [worldId, A.companyId, siteA, at(2)]); // FIXTURE DI TEST
    const v = await view(A);
    expect(v.center).toMatchObject({ level: 1, slots: 1, slotsUsed: 0, maxResearchLevel: 2 });
    expect(areaOf(v, 'AG').admissible).toBe(true);
  });
  it('avvii concorrenti con chiavi diverse: uno solo riesce; un solo slot; prima rata 5.000 € su 5700', async () => {
    clock.set(at(3));
    const c0 = await acct(A.companyId, '1000');
    const keys = [key(), key()];
    const rs = await Promise.all(keys.map((k) => post(A, '/api/v1/research/projects', { area: 'AG' }, k)));
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const kAG = keys[rs.findIndex((r) => r.statusCode === 201)]!;
    const winner = rs.find((r) => r.statusCode === 201)!.json() as { projectId: string; level: number }; // l'altro trova il progetto attivo dopo il lock della liquidità
    const bi = await post(A, '/api/v1/research/projects', { area: 'BI' });
    expect(err(bi)!.message).toMatch(/slot/i);
    const p = await one<{ id: string; area: string }>(pool, 'SELECT id, area FROM rd_projects WHERE company_id = $1', [A.companyId]);
    expect(p).toEqual({ id: winner.projectId, area: 'AG' });
    agProject = p.id;
    expect(await acct(A.companyId, '1000')).toBeCloseTo(c0 - 5000, 2);
    expect(await acct(A.companyId, '5700')).toBeCloseTo(5000, 2);
    // replay idempotente: nessuna seconda rata
    const again = await post(A, '/api/v1/research/projects', { area: 'AG' }, kAG);
    expect(again.statusCode).toBe(200); expect((again.json() as { created: boolean; projectId: string })).toMatchObject({ created: false, projectId: agProject });
    expect(err(await post(A, '/api/v1/research/projects', { area: 'BI' }, kAG))!.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await rdEntries(A.companyId)).toHaveLength(1);
    // un progetto per area
    const dup = await post(A, '/api/v1/research/projects', { area: 'AG' });
    expect(err(dup)!.code).toBe('ACTION_BLOCKED');
    expect((err(dup)!.details as { blocks: Array<{ code: string }> }).blocks.map((b) => b.code)).toEqual(expect.arrayContaining(['PROJECT_ACTIVE']));
  });
  it('nessun beneficio prima del completamento; completamento offline una sola volta; opex del centro alla chiusura', async () => {
    let v = await view(A);
    expect(areaOf(v, 'AG')).toMatchObject({ level: 0 });
    expect((await get(A, '/api/v1/research/tree')).json()).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ area: 'AG', level: 0 })]) });
    await goTo(3 + SEASON - 1);
    expect(areaOf(await view(A), 'AG').level).toBe(0);
    await goTo(3 + SEASON + 1); // recupero offline: chiusura dell'annata 1 e completamento elaborati insieme
    v = await view(A);
    expect(areaOf(v, 'AG')).toMatchObject({ level: 1, next: { level: 2, costEur: '20000.00' } });
    expect((areaOf(v, 'AG') as unknown as { benefit: Record<string, unknown> }).benefit).toMatchObject({ L: 1 });
    expect(v.projects).toHaveLength(0);
    // rieseguire il completamento non duplica nulla
    expect(await withTx(pool, (tx) => v3522.completeResearch(tx, agProject, at(3 + SEASON + 2)))).toBe(false);
    expect(await one<{ n: number }>(pool, 'SELECT count(*)::int AS n FROM rd_levels WHERE company_id = $1', [A.companyId])).toEqual({ n: 1 });
    const opex = (await rdEntries(A.companyId)).filter((e) => e.event_id.startsWith('rd-center:'));
    expect(opex).toHaveLength(1); expect(Number(opex[0]!.amount)).toBe(3000);
    expect((await maybeOne(pool, `SELECT 1 FROM rd_centers WHERE company_id = $1`, [Bp.companyId]))).toBeNull();
    expect((await rdEntries(Bp.companyId))).toHaveLength(0); // nessun costo a chi non ha un centro
  });
  it('rata non pagabile → pausa; ripresa rifiutata senza liquidità; ripresa con slittamento del calendario', async () => {
    const t0 = 3 + SEASON + 2; clock.set(at(t0));
    const s = await post(A, '/api/v1/research/projects', { area: 'AG' });
    expect(s.statusCode).toBe(201);
    const id = (s.json() as { projectId: string }).projectId;
    expect(await rdEntries(A.companyId)).toHaveLength(3); // 5.000 + opex 3.000 + 10.000
    // FIXTURE DI TEST: prelievo dei soci che lascia 1 € libero prima della seconda rata
    await drain(t0 + SEASON - 1);
    const f = await free(A.companyId);
    await fixtureEntry(A.companyId, 'prelievo', t0 + SEASON - 1, [{ accountCode: '3000', debit: (f - 1).toFixed(2) }, { accountCode: '1000', credit: (f - 1).toFixed(2) }]);
    await goTo(t0 + SEASON + 1);
    let p = (await view(A)).projects.find((x) => x.id === id)!;
    expect(p.status).toBe('paused'); expect(p.completesAt).toBeNull();
    expect(p.steps.map((x) => x.status)).toEqual(['paid', 'scheduled']);
    const r1 = await post(A, `/api/v1/research/projects/${id}/resume`);
    expect(err(r1)!.code).toBe('INSUFFICIENT_FUNDS');
    await fixtureEntry(A.companyId, 'apporto', t0 + SEASON + 2, [{ accountCode: '1000', debit: '50000.00' }, { accountCode: '3000', credit: '50000.00' }]);
    clock.set(at(t0 + SEASON + 6)); // pausa di 6 ore
    const [ra, rb] = await Promise.all([post(A, `/api/v1/research/projects/${id}/resume`), post(A, `/api/v1/research/projects/${id}/resume`)]);
    const bodies = [ra!.json(), rb!.json()] as Array<{ resumed: boolean; completesAt?: string }>;
    expect(bodies.map((b) => b.resumed).sort()).toEqual([false, true]); // una sola ripresa, una sola rata
    const completesAt = bodies.find((b) => b.resumed)!.completesAt!;
    expect(new Date(completesAt).getTime()).toBe(at(t0 + 2 * SEASON + 6).getTime());
    p = (await view(A)).projects.find((x) => x.id === id)!;
    expect(p.status).toBe('active'); expect(p.steps.map((x) => x.status)).toEqual(['paid', 'paid']);
    expect(new Date(p.steps[1]!.startsAt).getTime()).toBe(at(t0 + SEASON + 6).getTime());
    const steps = (await rdEntries(A.companyId)).filter((e) => e.event_id.startsWith(`rd:${id}:`));
    expect(steps.map((e) => Number(e.amount))).toEqual([10000, 10000]);
    // il vecchio completamento non vale; il nuovo sì, una volta
    await goTo(t0 + 2 * SEASON + 5);
    expect(areaOf(await view(A), 'AG').level).toBe(1);
    await goTo(t0 + 2 * SEASON + 7);
    expect(areaOf(await view(A), 'AG').level).toBe(2);
    expect(await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM rd_projects WHERE company_id = $1 AND status = 'completed'`, [A.companyId])).toEqual({ n: 2 });
  });
  it('livello massimo del centro: il livello 3 richiede un centro superiore; livelli conservati fra le annate', async () => {
    const q = (await post(A, '/api/v1/research/projects/preview', { area: 'AG' })).json() as { ok: boolean; nextLevel: number; blocks: Array<{ code: string }> };
    expect(q).toMatchObject({ ok: false, nextLevel: 3 }); expect(q.blocks.map((b) => b.code)).toContain('CENTER_MAX_LEVEL');
    const pv = (await post(A, '/api/v1/research/projects/preview', { area: 'EN' })).json() as { ok: boolean; spec: { tranchesEur: string[] }; schedule: { steps: unknown[] } };
    expect(pv.ok).toBe(true); expect(pv.spec.tranchesEur).toEqual(['5000.00']); expect(pv.schedule.steps).toHaveLength(1);
    expect(await maybeOne(pool, `SELECT 1 FROM rd_projects WHERE company_id = $1 AND area = 'EN'`, [A.companyId])).toBeNull(); // il preventivo non scrive
    expect((await v3522.closings(pool, A.companyId)).length).toBeGreaterThanOrEqual(2); // almeno due annate chiuse dopo il livello 1
    expect(areaOf(await view(A), 'AG').level).toBe(2);
  });
  it('liquidità prenotata da altri impegni non è spendibile: avvio rifiutato, poi ammesso al rilascio', async () => {
    const f = await free(A.companyId);
    const amt = (f - 4000).toFixed(2); // FIXTURE DI TEST: impegno che lascia 4.000 € liberi (< prima rata EN1 5.000 €)
    const res = await one<{ id: string }>(pool, `INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'test_fixture','m09-res',$3) RETURNING id`, [worldId, A.companyId, amt]);
    const q = (await post(A, '/api/v1/research/projects/preview', { area: 'EN' })).json() as { ok: boolean; blocks: Array<{ code: string }> };
    expect(q.ok).toBe(false); expect(q.blocks.map((b) => b.code)).toEqual(['INSUFFICIENT_FUNDS']);
    const c0 = await acct(A.companyId, '1000');
    expect(err(await post(A, '/api/v1/research/projects', { area: 'EN' }))!.code).toBe('INSUFFICIENT_FUNDS');
    expect(await acct(A.companyId, '1000')).toBe(c0);
    await pool.query(`UPDATE cash_reservations SET state = 'released' WHERE id = $1`, [res.id]);
    expect(((await post(A, '/api/v1/research/projects/preview', { area: 'EN' })).json() as { ok: boolean }).ok).toBe(true);
    await pool.query(`DELETE FROM cash_reservations WHERE id = $1`, [res.id]);
  });
  it('contabilità: 5700 costo d’esercizio nei flussi operativi, quadratura e chiusure in ordine', async () => {
    const total = (await rdEntries(A.companyId)).reduce((s, e) => s + Number(e.amount), 0);
    expect(await acct(A.companyId, '5700')).toBeCloseTo(total, 2);
    const r = await recon(A);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
    expect((await recon(Bp)).ok).toBe(true);
  });
});

describe('Management (OE-032)', () => {
  it('consultazione: livelli compatibili con la HQ, costo amministrativo non addebitato, assunzione bloccata', async () => {
    const m = (await get(A, '/api/v1/management')).json() as { hq: { officeLevel: number; maxManagerLevel: number } | null; roles: Array<{ role: string; hired: unknown; levels: Array<{ level: number; salaryEur: string; compatible: boolean }> }>;
      admin: { totalEur: string; charged: boolean; sites: number }; inefficiency: Array<{ role: string; rate: number | null }>; hiring: { blocked: boolean; code: string }; hqUnlock: unknown[] };
    expect(m.roles.map((r) => r.role)).toEqual(['CEO', 'CFO', 'COO', 'CMO', 'CHRO']);
    expect(m.roles.every((r) => r.hired === null && r.levels.length === 6)).toBe(true);
    expect(m.roles[0]!.levels[0]!.salaryEur).toBe('5000.00');
    const max = m.hq?.maxManagerLevel ?? 0;
    expect(m.roles[0]!.levels.filter((l) => l.compatible).length).toBe(max);
    expect(m.admin.charged).toBe(false); expect(m.admin.sites).toBeGreaterThanOrEqual(1);
    expect(m.inefficiency.find((x) => x.role === 'CEO')!.rate).toBe(0);
    expect(m.inefficiency.filter((x) => x.role !== 'CEO').every((x) => x.rate === null)).toBe(true);
    expect(m.hiring).toMatchObject({ blocked: true, code: 'M09-S02' });
    expect(m.hqUnlock).toHaveLength(6);
    const mb = (await get(Bp, '/api/v1/management')).json() as { hq: unknown; roles: Array<{ levels: Array<{ compatible: boolean }> }> };
    if (mb.hq === null) expect(mb.roles[0]!.levels.every((l) => !l.compatible)).toBe(true);
    // nessuna scrittura di costi amministrativi
    expect(await maybeOne(pool, `SELECT 1 FROM journal_entries WHERE company_id = $1 AND description ILIKE '%amministrativ%'`, [A.companyId])).toBeNull();
  });
  it('autorizzazione: senza sessione nessun accesso', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/research' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/management' })).statusCode).toBe(401);
    const id = (await one<{ id: string }>(pool, `SELECT id FROM rd_projects WHERE company_id = $1 LIMIT 1`, [A.companyId])).id;
    expect(err(await post(Bp, `/api/v1/research/projects/${id}/resume`))!.code).toBe('NOT_FOUND'); // progetto di un'altra azienda
  });
});
