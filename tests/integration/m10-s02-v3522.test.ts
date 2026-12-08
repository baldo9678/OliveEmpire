import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { D, VirtualClock } from '@olive/simulation';
import { contractDeadlineHours } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M10-S02 su PostgreSQL isolato (Balance 3.5.22.12): scadenze P0-24 dall'aggiudicazione, conservazione dei lotti fino
 * alla consegna, decadenza dei consiglieri per inattività (solo accesso effettivo: presenza esplicita, mai letture GET) con
 * obblighi intatti, votazione straordinaria con le regole approvate (DEC-203, 3.5.22.13), donazioni (OE-093), esito di
 * commessa fallita (OE-094), licenze e specialisti (OE-036 bloccate), saturazione del fido all'80% con persistenza,
 * rientro automatico anche dagli incassi consortili senza intaccare la liquidità prenotata.
 * FIXTURE DI TEST dichiarate: apporti di capitale e prelievi, ricavi documentati dell'annata 1, lotti confezionati,
 * commesse `test_fixture`, partenza/consegna al punto di registrazione (P0-09), revisioni annuali del fido invocate
 * direttamente all'istante di revisione per le annate 2–5.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m10s02-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const hOf = (d: Date) => (d.getTime() - epoch.getTime()) / H;
const drain = async (h: number) => { for (let i = 0; i < 800; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m10s02', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
let now = 2;
interface P { token: string; companyId: string }
async function player(name: string): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m10b'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown = {}, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
const err = (r: { json: () => unknown }) => { const e = (r.json() as { error?: { code: string; message: string; details?: { reason?: string } } }).error; return e ? { code: e.details?.reason ?? e.code, message: e.message } : undefined; };
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const free = async (c: string) => Number((await one<{ f: string }>(pool, `SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [c])).f);
const recon = async (p: P) => (await get(p, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean }> };
const fund = async (id: string) => one<{ cash: string; locked: string }>(pool, 'SELECT cash_eur::text AS cash, locked_eur::text AS locked FROM cons_fund WHERE consortium_id = $1', [id]);
const capitalIn = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:cap:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const withdrawTo = async (c: string, leave: number) => { const f = await free(c); if (f - leave > 0.004) await withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:out:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: prelievo dei soci', lines: [{ accountCode: '3000', debit: (f - leave).toFixed(2) }, { accountCode: '1000', credit: (f - leave).toFixed(2) }] })); };
const revenueFixture = (c: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:ricavi:${c}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: ricavi documentati', lines: [{ accountCode: '1000', debit: '400000.00' }, { accountCode: '4200', credit: '400000.00' }] }));
const REF = 'Nocellara|IM|olio GDO|IM|PK06'; const PALLET = 600;
async function packagedAtSite(c: string, siteId: string, bottles: number, expiresAt: Date | null = null) {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, siteId);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, expires_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,88,$6,0,$6,$7,'Nocellara',1,$8) RETURNING id`, [worldId, c, loc, bottles, bottles * 4, clock.now(), expiresAt, JSON.stringify({ reference: REF, formatId: 'PK06', netPerUnit: 1, units: bottles, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,88,$7)`, [worldId, c, `test-fixture:lot:${id}`, id, bottles, bottles * 4, clock.now()]);
    await postEntry(tx, { companyId: c, eventId: `test-fixture:lot-value:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto in natura', lines: [{ accountCode: '1200', debit: (bottles * 4).toFixed(2) }, { accountCode: '3000', credit: (bottles * 4).toFixed(2) }] });
    return id;
  });
}
const contract = (kind: 'pack' | 'bulk', units = 2) => withTx(pool, (tx) => v3522.createFixtureContract(tx, {
  worldId, marker: 'test_fixture', cultivar: 'Nocellara', league: 1, product: 'OIL', kind, ...(kind === 'pack' ? { formatId: 'PK06', unitSize: String(PALLET), unitLabel: 'pallet' } : { containerFormat: 'PK04', unitSize: '150', unitLabel: 'fusto' }),
  minQ: 80, units, vbaseEur: '10000.00', reserveDiscount: 0.02, now: clock.now() }));
const site = async (p: P) => { const r = await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 }); expect(r.statusCode, JSON.stringify(r.json())).toBe(201); return (r.json() as { siteId: string }).siteId; };
const memberId = async (c: string) => (await one<{ id: string }>(pool, `SELECT id FROM cons_members WHERE company_id = $1 AND status IN ('pending','active')`, [c])).id;
const row = <T>(sql: string, p: unknown[]) => one<T>(pool, sql, p);

let X: P; let Y: P; let Z: P; let W: P; let V: P; let F1: P; let F2: P; let F3: P;
let cons: string; let siteY: string;
/** Accesso effettivo esplicito (beacon di presenza dell'applicazione): le letture GET non contano più come attività. */
const touchAll = async (ps: P[]) => { for (const p of ps) expect((await post(p, '/api/v1/presence', {}, null)).statusCode).toBe(200); };

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo M10-S02', epochAt: epoch, seed: 'm10s02', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo M10-S02', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  X = await player('S02 X'); Y = await player('S02 Y'); Z = await player('S02 Z'); W = await player('S02 W'); V = await player('S02 V');
  F1 = await player('S02 F1'); F2 = await player('S02 F2'); F3 = await player('S02 F3');
  for (const p of [X, Y, Z, W, V, F1, F2, F3]) await capitalIn(p.companyId, '300000.00');
  for (const p of [Y, F1, F2, F3]) await revenueFixture(p.companyId);
  await goTo(now);
  const r = await post(X, '/api/v1/consortium', { name: 'Consorzio Valle del Belice', districtId: 'IT-NOCELLARA-01', entryFeeEur: '1000.00', annualFeeEur: '0' });
  expect(r.statusCode).toBe(201); cons = (r.json() as { consortiumId: string }).consortiumId;
  // ammissioni in istanti distinti (anzianità di adesione: Y > Z > W > V)
  for (const p of [Y, Z, W, V]) { now += 0.01; await goTo(now); expect((await post(p, `/api/v1/consortium/${cons}/join`)).statusCode).toBe(201); expect((await post(X, `/api/v1/consortium/requests/${await memberId(p.companyId)}/decision`, { accept: true }, null)).statusCode).toBe(200); }
  siteY = await site(Y);
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('P0-24: scadenze e conservazione', () => {
  it('scadenza dall’aggiudicazione in ore reali: confezionato 72 h, sfuso 48 h; fresco 12 h nel registro', async () => {
    expect([contractDeadlineHours(reg, 'fresh'), contractDeadlineHours(reg, 'bulk'), contractDeadlineHours(reg, 'pack')]).toEqual([12, 48, 72]);
    const kp = (await contract('pack')).contractId; const kb = (await contract('bulk')).contractId;
    expect((await post(X, `/api/v1/consortium/contracts/${kp}/bid`, { discount: 0.05 })).statusCode).toBe(201);
    expect((await post(Y, `/api/v1/consortium/contracts/${kb}/bid`, { discount: 0.05 })).statusCode).toBe(201);
    const ends = (await row<{ e: Date }>('SELECT auction_ends_at AS e FROM cons_contracts WHERE id = $1', [kp])).e;
    now = hOf(ends) + 3; await goTo(now); // chiusura elaborata in ritardo: la scadenza parte comunque dall'istante di chiusura
    for (const [k, h] of [[kp, 72], [kb, 48]] as const) {
      const c = await row<{ status: string; awarded_at: Date; deadline_at: Date; auction_ends_at: Date }>('SELECT status, awarded_at, deadline_at, auction_ends_at FROM cons_contracts WHERE id = $1', [k]);
      expect(c.status).toBe('awarded');
      expect(c.awarded_at.getTime()).toBe(c.auction_ends_at.getTime());
      expect(c.deadline_at.getTime() - c.auction_ends_at.getTime()).toBe(h * H); // nessuna ulteriore compressione
    }
    // conservazione: un lotto che scade prima della consegna non è conferibile, uno integro sì
    const dl = (await row<{ d: Date }>('SELECT deadline_at AS d FROM cons_contracts WHERE id = $1', [kp])).d;
    const short = await packagedAtSite(Y.companyId, siteY, 600, new Date(dl.getTime() - 2 * H));
    const ok = await packagedAtSite(Y.companyId, siteY, 600, new Date(dl.getTime() + 24 * H));
    const det = (await get(Y, `/api/v1/consortium/contracts/${kp}`)).json() as { myLots: Array<{ lotId: string; compatible: boolean; blocks: Array<{ code: string }> }> };
    expect(det.myLots.find((l) => l.lotId === short)!.blocks.map((b) => b.code)).toContain('PERISH');
    expect(det.myLots.find((l) => l.lotId === ok)!.compatible).toBe(true);
    expect(err(await post(Y, `/api/v1/consortium/contracts/${kp}/contributions`, { lotId: short, units: 1 }))!.code).toBe('PERISH');
    expect((await post(Y, `/api/v1/consortium/contracts/${kp}/contributions`, { lotId: ok, units: 1 })).statusCode).toBe(201);
    // contratto incompleto alla scadenza: fallimento, esito OE-094 con scomposizione della garanzia
    now = hOf(dl) + 0.5; await goTo(now);
    const o = (await get(Y, `/api/v1/consortium/contracts/${kp}`)).json() as { outcome: { failed: boolean; guaranteeLostEur: string; discountPartEur: string; penaltyPartEur: string; missingUnitsAtDeadline: number; released: Array<{ units: number }>; timeline: Array<{ kind: string }> } };
    expect(o.outcome).toMatchObject({ failed: true, guaranteeLostEur: '2000.00', discountPartEur: '500.00', penaltyPartEur: '1500.00', missingUnitsAtDeadline: 1 });
    expect(o.outcome.released).toEqual([expect.objectContaining({ units: 1 })]);
    expect(o.outcome.timeline.map((t) => t.kind)).toEqual(expect.arrayContaining(['bid', 'awarded', 'contribution', 'failed']));
    expect(Number((await row<{ r: string }>('SELECT reserved_quantity::text AS r FROM inventory_lots WHERE id = $1', [ok])).r)).toBe(0);
  });
});

describe('OE-093 donazioni e OE-036 licenze', () => {
  it('donazione irreversibile dalla sola liquidità propria libera: fondo, XP consortili, livello, idempotenza, 5850', async () => {
    const f0 = await fund(cons); const x0 = Number((await row<{ xp: string }>('SELECT xp::text FROM cons_consortia WHERE id = $1', [cons])).xp);
    const q = (await post(Y, '/api/v1/consortium/donations/preview', { amountEur: '1000.00' }, null)).json() as { ok: boolean; xpGain: number; fund: { cashAfterEur: string } };
    expect(q).toMatchObject({ ok: true, xpGain: 10, fund: { cashAfterEur: (Number(f0.cash) + 1000).toFixed(2) } });
    const k = key(); const e0 = await acct(Y.companyId, '5850');
    expect((await post(Y, '/api/v1/consortium/donations', { amountEur: '1000.00' }, k)).statusCode).toBe(201);
    expect((await post(Y, '/api/v1/consortium/donations', { amountEur: '1000.00' }, k)).statusCode).toBe(200);
    expect(Number((await fund(cons)).cash)).toBeCloseTo(Number(f0.cash) + 1000, 2);
    expect(await acct(Y.companyId, '5850') - e0).toBeCloseTo(1000, 2);
    expect(Number((await row<{ xp: string }>('SELECT xp::text FROM cons_consortia WHERE id = $1', [cons])).xp)).toBeCloseTo(x0 + 10, 6);
    // liquidità prenotata e fido non utilizzabili
    await withdrawTo(V.companyId, 500);
    expect(err(await post(V, '/api/v1/consortium/donations', { amountEur: '600.00' }))!.code).toBe('INSUFFICIENT_FUNDS');
    // donazione che supera la soglia XP del livello 2 (nessun tetto): 250.000 € × 0,01 = 2.500 XP
    await capitalIn(W.companyId, '260000.00');
    const r = await post(W, '/api/v1/consortium/donations', { amountEur: '250000.00' });
    expect(r.json()).toMatchObject({ created: true, levelAfter: 2 });
    expect((await row<{ level: number }>('SELECT level FROM cons_consortia WHERE id = $1', [cons])).level).toBe(2);
    expect((await many(pool, `SELECT 1 FROM prog_xp_events WHERE company_id = $1`, [W.companyId])).length).toBe(0); // nessun XP aziendale
    for (const p of [Y, W]) expect(JSON.stringify((await recon(p)).checks.filter((c) => !c.ok))).toBe('[]');
  });
  it('licenze e specialisti: slot, basi e moltiplicatori dal registro; aste non attive con motivo', async () => {
    const v = (await get(X, '/api/v1/consortium/licenses')).json() as { slots: { license: number }; multiplier: number; auctions: unknown[]; blocks: Array<{ code: string }>; licenses: Array<{ code: string; bonusEurPerUnit: number }> };
    expect(v.slots.license).toBe(reg.param<number[]>('consortium.slots')[1]);
    expect(v.multiplier).toBe(1);
    expect(v.auctions).toEqual([]);
    expect(v.blocks.map((b) => b.code)).toEqual(['M10-D7', 'P0-12']);
    expect(v.licenses.find((l) => l.code === 'SV')!.bonusEurPerUnit).toBe(0.25);
  });
});

describe('Governo: decadenza per inattività e votazione straordinaria', () => {
  it('consigliere senza accesso effettivo per 168 h decade (offline) anche se le sue letture continuano; obblighi intatti; votazione aperta automaticamente', async () => {
    const sinceZ = (await row<{ s: Date }>(`SELECT board_since AS s FROM cons_members WHERE company_id = $1 AND status = 'active'`, [Z.companyId])).s;
    // obbligo aperto durante il cambio di consiglio: commessa aggiudicata con conferimento vincolante di Y
    now = hOf(sinceZ) + 148; await goTo(now); await touchAll([X, Y, W, V]);
    const kO = (await contract('pack')).contractId;
    expect((await post(X, `/api/v1/consortium/contracts/${kO}/bid`, { discount: 0.05 })).statusCode).toBe(201);
    now = hOf(sinceZ) + 160.5; await goTo(now); await touchAll([X, Y, W, V]);
    // Z continua a leggere (polling GET): non è accesso effettivo, l'ultima attività non si sposta
    const zUser = (await row<{ u: string }>('SELECT user_id AS u FROM company_members WHERE company_id = $1', [Z.companyId])).u;
    const zLast0 = (await row<{ t: Date | null }>('SELECT last_active_at AS t FROM users WHERE id = $1', [zUser])).t;
    for (const u of ['/api/v1/consortium', '/api/v1/me', '/api/v1/consortium/contracts']) expect((await get(Z, u)).statusCode).toBe(200);
    expect((await row<{ t: Date | null }>('SELECT last_active_at AS t FROM users WHERE id = $1', [zUser])).t).toEqual(zLast0);
    const lO = await packagedAtSite(Y.companyId, siteY, 600, null);
    expect((await post(Y, `/api/v1/consortium/contracts/${kO}/contributions`, { lotId: lO, units: 1 })).statusCode).toBe(201);
    const lockedBefore = (await fund(cons)).locked;
    now = hOf(sinceZ) + 168 + 1; await goTo(now);
    const z = await row<{ board_seat: boolean }>(`SELECT board_seat FROM cons_members WHERE company_id = $1 AND status = 'active'`, [Z.companyId]);
    expect(z.board_seat).toBe(false);
    expect((await row<{ s: boolean }>(`SELECT board_seat AS s FROM cons_members WHERE company_id = $1 AND status = 'active'`, [Y.companyId])).s).toBe(true);
    const vac = await row<{ id: string; reason: string; status: string }>(`SELECT id, reason, status FROM cons_vacancies WHERE consortium_id = $1`, [cons]);
    expect(vac).toMatchObject({ reason: 'inactivity', status: 'open' });
    expect((await many(pool, `SELECT 1 FROM cons_log WHERE consortium_id = $1 AND kind = 'vote_not_available'`, [cons])).length).toBe(0);
    const e1 = await row<{ id: string; electorate: number; rules: { tie_break: string[] }; candidacy_until: Date; closes_at: Date; opened_at: Date }>(`SELECT id, electorate, rules, candidacy_until, closes_at, opened_at FROM cons_elections WHERE vacancy_id = $1`, [vac.id]);
    expect(e1.electorate).toBe(5); // X, Y, Z, W, V attivi all'apertura
    expect(e1.rules.tie_break).toEqual(['longest_membership', 'earliest_candidacy']);
    expect([(e1.candidacy_until.getTime() - e1.opened_at.getTime()) / H, (e1.closes_at.getTime() - e1.opened_at.getTime()) / H]).toEqual([24, 48]);
    // il cambio di consiglio non tocca commesse, garanzie e conferimenti già assunti
    expect((await row<{ s: string }>('SELECT status AS s FROM cons_contracts WHERE id = $1', [kO])).s).toBe('awarded');
    expect((await fund(cons)).locked).toBe(lockedBefore);
    expect(Number((await row<{ r: string }>('SELECT reserved_quantity::text AS r FROM inventory_lots WHERE id = $1', [lO])).r)).toBe(600);
    const g = (await get(W, '/api/v1/consortium')).json() as { governance: { voteRulesActive: boolean; vacancies: unknown[]; councillors: Array<{ decayAt: string }>; elections: Array<{ phase: string }> } };
    expect(g.governance.voteRulesActive).toBe(true);
    expect(g.governance.vacancies).toHaveLength(1);
    expect(g.governance.councillors).toHaveLength(2);
    expect(g.governance.elections[0]!.phase).toBe('candidacy');
    // nessuna seconda votazione aperta sullo stesso seggio; idempotenza del controllo
    expect(err(await post(W, `/api/v1/consortium/vacancies/${vac.id}/election`, {}, null))!.code).toBe('ELECTION_OPEN');
    expect(await withTx(pool, (tx) => v3522.councillorActivityCheck(tx, '00000000-0000-0000-0000-000000000000', clock.now()))).toBeNull();
  });

  it('senza candidati o senza quorum il seggio resta vacante e si può chiedere una nuova votazione; poi voto segreto, unico e immutabile, parità per anzianità di adesione', async () => {
    const vacId = (await row<{ id: string }>(`SELECT id FROM cons_vacancies WHERE consortium_id = $1 AND status = 'open'`, [cons])).id;
    const e1 = (await row<{ id: string; c: Date }>(`SELECT id, closes_at AS c FROM cons_elections WHERE vacancy_id = $1`, [vacId]));
    now = hOf(e1.c) + 0.1; await goTo(now); await touchAll([X, Y, W, V]);
    expect((await row<{ s: string }>('SELECT status AS s FROM cons_elections WHERE id = $1', [e1.id])).s).toBe('no_candidates');
    expect((await row<{ s: string }>('SELECT status AS s FROM cons_vacancies WHERE id = $1', [vacId])).s).toBe('open');
    // nuova votazione su richiesta: candidati ma nessun votante → quorum mancato, seggio ancora vacante
    const r2 = await post(W, `/api/v1/consortium/vacancies/${vacId}/election`, {}, null); expect(r2.statusCode).toBe(201);
    const e2 = (r2.json() as { electionId: string }).electionId;
    expect((await post(W, `/api/v1/consortium/elections/${e2}/candidacy`, {}, null)).statusCode).toBe(201);
    now += 48.2; await goTo(now); await touchAll([X, Y, W, V]);
    expect((await row<{ s: string }>('SELECT status AS s FROM cons_elections WHERE id = $1', [e2])).s).toBe('no_quorum');
    expect((await row<{ s: string }>('SELECT status AS s FROM cons_vacancies WHERE id = $1', [vacId])).s).toBe('open');
    // terza votazione: V si candida per primo, W dopo; W ha maggiore anzianità di adesione
    const r3 = await post(Y, `/api/v1/consortium/vacancies/${vacId}/election`, {}, null); expect(r3.statusCode).toBe(201);
    const e = (r3.json() as { electionId: string }).electionId;
    const opened = hOf((await row<{ o: Date }>('SELECT opened_at AS o FROM cons_elections WHERE id = $1', [e])).o);
    expect((await post(V, `/api/v1/consortium/elections/${e}/candidacy`, {}, null)).statusCode).toBe(201);
    now += 0.5; await goTo(now);
    expect((await post(W, `/api/v1/consortium/elections/${e}/candidacy`, {}, null)).statusCode).toBe(201);
    expect(err(await post(X, `/api/v1/consortium/elections/${e}/candidacy`, {}, null))!.code).toBe('ALREADY_COUNCILLOR');
    expect(err(await post(Y, `/api/v1/consortium/elections/${e}/ballot`, { candidateCompanyId: W.companyId }, null))!.code).toBe('CANDIDACY_OPEN');
    now = opened + 24.5; await goTo(now); await touchAll([X, Y, W, V]);
    expect(err(await post(Z, `/api/v1/consortium/elections/${e}/candidacy`, {}, null))!.code).toBe('CANDIDACY_CLOSED');
    // voto unico in concorrenza: due voti simultanei dello stesso elettore → una sola scheda; nessun cambio di voto
    const rs = await Promise.all([post(Y, `/api/v1/consortium/elections/${e}/ballot`, { candidateCompanyId: V.companyId }, null), post(Y, `/api/v1/consortium/elections/${e}/ballot`, { candidateCompanyId: V.companyId }, null)]);
    expect(rs.map((x) => x.statusCode === 201 ? 'ok' : err(x)!.code).sort()).toEqual(['ALREADY_VOTED', 'ok']);
    expect(err(await post(Y, `/api/v1/consortium/elections/${e}/ballot`, { candidateCompanyId: W.companyId }, null))!.code).toBe('ALREADY_VOTED');
    // tre elettori diversi in parallelo: conteggio coerente
    const par = await Promise.all([post(X, `/api/v1/consortium/elections/${e}/ballot`, { candidateCompanyId: W.companyId }, null), post(Z, `/api/v1/consortium/elections/${e}/ballot`, { candidateCompanyId: V.companyId }, null),
      post(W, `/api/v1/consortium/elections/${e}/ballot`, { candidateCompanyId: W.companyId }, null)]);
    expect(par.map((x) => x.statusCode)).toEqual([201, 201, 201]);
    expect((await many(pool, 'SELECT 1 FROM cons_ballots WHERE election_id = $1', [e])).length).toBe(4);
    expect(Number((await row<{ n: string }>('SELECT sum(votes)::text AS n FROM cons_ballot_tally WHERE election_id = $1', [e])).n)).toBe(4);
    // segretezza: nessuna colonna del registro dei votanti identifica il candidato; log e API senza la scelta
    expect((await many<{ c: string }>(pool, `SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'cons_ballots'`)).map((x) => x.c).sort()).toEqual(['at', 'election_id', 'voter_company_id']);
    expect(JSON.stringify((await many(pool, `SELECT detail FROM cons_log WHERE kind = 'ballot'`)))).not.toContain(V.companyId);
    for (const p of [X, Y, Z, W, V]) {
      const view = (await get(p, '/api/v1/consortium')).json() as { governance: { elections: Array<Record<string, unknown>> } };
      const el = view.governance.elections.find((x) => x.id === e)!;
      expect(Object.keys(el).sort()).toEqual(['ballots', 'candidacyUntil', 'candidates', 'closesAt', 'electorate', 'iAmElector', 'iVoted', 'id', 'openedAt', 'phase', 'status', 'winner']);
      expect(JSON.stringify(el)).not.toMatch(/votes|candidateCompanyId/);
    }
    now = opened + 48 + 0.1; await goTo(now); // chiusura offline
    const el = await row<{ status: string; winner_company_id: string }>('SELECT status, winner_company_id FROM cons_elections WHERE id = $1', [e]);
    expect(el).toEqual({ status: 'elected', winner_company_id: W.companyId }); // 2 a 2: anzianità di adesione di W prevale sulla candidatura più antica di V
    expect((await row<{ d: { tieBreak: string } }>(`SELECT detail AS d FROM cons_log WHERE kind = 'election_closed' AND detail->>'electionId' = $1`, [e])).d.tieBreak).toBe('longest_membership');
    const w = await row<{ board_seat: boolean; board_since: Date }>(`SELECT board_seat, board_since FROM cons_members WHERE company_id = $1 AND status = 'active'`, [W.companyId]);
    expect(w.board_seat).toBe(true);
    expect(hOf(w.board_since)).toBeCloseTo(opened + 48, 6); // decorrenza alla chiusura
    expect((await row<{ s: string }>('SELECT status AS s FROM cons_vacancies WHERE id = $1', [vacId])).s).toBe('filled');
    expect(await withTx(pool, (tx) => v3522.closeElection(tx, e, clock.now()))).toBeNull(); // idempotente
  });

  it('seggi vacanti contemporanei: votazioni automatiche per seggio, un candidato eletto non occupa due seggi, elettorato all’apertura', async () => {
    await touchAll([X, Y, W, V, Z]);
    expect((await post(X, '/api/v1/consortium/leave', {}, null)).statusCode).toBe(200);
    expect((await post(W, '/api/v1/consortium/leave', {}, null)).statusCode).toBe(200);
    const vs = await many<{ id: string; vacated_company_id: string }>(pool, `SELECT id, vacated_company_id FROM cons_vacancies WHERE consortium_id = $1 AND status = 'open' ORDER BY at, id`, [cons]);
    expect(vs).toHaveLength(2);
    const vA = vs.find((v) => v.vacated_company_id === X.companyId)!.id; const vB = vs.find((v) => v.vacated_company_id === W.companyId)!.id;
    // votazioni aperte automaticamente all'uscita, una per seggio
    const eA = (await row<{ id: string }>(`SELECT id FROM cons_elections WHERE vacancy_id = $1 AND status = 'open'`, [vA])).id;
    const eB = (await row<{ id: string }>(`SELECT id FROM cons_elections WHERE vacancy_id = $1 AND status = 'open'`, [vB])).id;
    expect((await row<{ n: number }>('SELECT electorate AS n FROM cons_elections WHERE id = $1', [eA])).n).toBe(4); // Y, Z, W, V all'uscita di X
    expect((await row<{ n: number }>('SELECT electorate AS n FROM cons_elections WHERE id = $1', [eB])).n).toBe(3); // Y, Z, V all'uscita di W
    expect(err(await post(W, `/api/v1/consortium/elections/${eA}/candidacy`, {}, null))!.code).toBe('NOT_ELIGIBLE'); // uscito: non più membro attivo
    for (const e of [eA, eB]) expect((await post(V, `/api/v1/consortium/elections/${e}/candidacy`, {}, null)).statusCode).toBe(201);
    expect((await post(Z, `/api/v1/consortium/elections/${eB}/candidacy`, {}, null)).statusCode).toBe(201);
    now += 24.5; await goTo(now);
    for (const [p, e, c] of [[Y, eA, V], [V, eA, V], [Y, eB, V], [V, eB, V], [Z, eB, Z]] as const) expect((await post(p, `/api/v1/consortium/elections/${e}/ballot`, { candidateCompanyId: c.companyId }, null)).statusCode).toBe(201);
    now += 24; await goTo(now);
    const a = await row<{ status: string; winner_company_id: string | null }>('SELECT status, winner_company_id FROM cons_elections WHERE id = $1', [eA]);
    const b = await row<{ status: string; winner_company_id: string | null }>('SELECT status, winner_company_id FROM cons_elections WHERE id = $1', [eB]);
    expect(a).toEqual({ status: 'elected', winner_company_id: V.companyId });
    expect(b).toEqual({ status: 'elected', winner_company_id: Z.companyId }); // V escluso perché già eletto
    expect((await many(pool, `SELECT 1 FROM cons_members WHERE consortium_id = $1 AND status = 'active' AND board_seat`, [cons])).length).toBe(3);
  });
});

describe('Fido: rientro dagli incassi consortili e saturazione all’80%', () => {
  it('rientro automatico dall’incasso di una commessa consortile, senza intaccare la liquidità prenotata', async () => {
    await touchAll([Y, Z, V]);
    const g = await post(Y, '/api/v1/finance/revolving/grant', { amountEur: '5000.00' });
    expect(g.statusCode, JSON.stringify(g.json())).toBe(201);
    await withdrawTo(Y.companyId, 0);
    const t = clock.now();
    expect((await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: Y.companyId, use: 'packaging', amountEur: D('1000.00'), ref: 'test-draw-y', at: t }))).toFixed(2)).toBe('1000.00');
    await withdrawTo(Y.companyId, 0);
    const k = (await contract('pack', 1)).contractId;
    expect((await post(Y, `/api/v1/consortium/contracts/${k}/bid`, { discount: 0.05 })).statusCode).toBe(201);
    now = hOf((await row<{ e: Date }>('SELECT auction_ends_at AS e FROM cons_contracts WHERE id = $1', [k])).e) + 0.1; await goTo(now); await touchAll([Y, Z, V]);
    const lot = await packagedAtSite(Y.companyId, siteY, 600, null);
    expect((await post(Y, `/api/v1/consortium/contracts/${k}/contributions`, { lotId: lot, units: 1 })).statusCode).toBe(201);
    await withTx(pool, (tx) => v3522.dispatchConsortiumContract(tx, k, clock.now()));
    await withdrawTo(Y.companyId, 0);
    // FIXTURE DI TEST: liquidità prenotata (200 €) che il rientro non deve intaccare
    await withTx(pool, (tx) => tx.query(`INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'test_fixture','riserva-y',$3)`, [worldId, Y.companyId, '200.00']));
    const share = Number((await row<{ r: string }>('SELECT revenue_eur::text AS r FROM cons_contributions WHERE contract_id = $1', [k])).r);
    await withTx(pool, (tx) => v3522.confirmConsortiumDelivery(tx, k, clock.now()));
    // incasso della quota (9.025 €) − 200 € prenotati = 8.825 liberi ≥ 1.000 utilizzati: rientro integrale; la prenotazione resta
    expect(share).toBeCloseTo(10000 * 0.95 * 0.95, 2);
    const fy = await row<{ used: string; due: string }>(`SELECT used_eur::text AS used, interest_due_eur::text AS due FROM fin_revolving WHERE company_id = $1 AND status = 'active'`, [Y.companyId]);
    expect(fy.used).toBe('0.00'); // il conto 2150 conserva solo gli interessi maturati, pagati alla chiusura
    expect(await acct(Y.companyId, '2150')).toBeCloseTo(Number(fy.due), 2);
    expect((await many(pool, `SELECT 1 FROM fin_revolving_moves WHERE event_id LIKE 'fido-repay:%:cons:%'`)).length).toBe(1);
    expect(await free(Y.companyId)).toBeCloseTo(share - 1000 - 200, 2);
    expect(JSON.stringify((await recon(Y)).checks.filter((c) => !c.ok))).toBe('[]');
  });

  it('saturazione sotto, esattamente e sopra l’80%: nessun blocco immediato, blocco aumenti dopo 2 revisioni, piano dopo 4, variazioni del concesso', async () => {
    const F = [F1, F2, F3]; const used = ['7900.00', '8000.00', '9000.00'];
    // FIXTURE DI TEST: tutta la liquidità prenotata (il patrimonio resta invariato), così l'utilizzo del fido è pari all'importo
    const reserveAll = async (p: P) => { const f = await free(p.companyId); if (f > 0) await withTx(pool, (tx) => tx.query(`INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'test_fixture',$3,$4)`, [worldId, p.companyId, `blocco-${++seq}`, f.toFixed(2)])); };
    for (const [i, p] of F.entries()) {
      expect((await post(p, '/api/v1/finance/revolving/grant', { amountEur: '10000.00' })).statusCode).toBe(201);
      await reserveAll(p);
      expect((await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: p.companyId, use: 'packaging', amountEur: D(used[i]!), ref: `test-draw-${i}`, at: clock.now() }))).toFixed(2)).toBe(used[i]);
      await reserveAll(p);
    }
    const sat = async (p: P) => (await get(p, '/api/v1/finance/revolving/status')).json() as { revolving: { grantedEur: string }; saturation: { current: number; streak: number; increaseBlocked: boolean; planRequired: boolean; threshold: number } };
    expect((await sat(F2)).saturation).toMatchObject({ current: 0.8, streak: 0, increaseBlocked: false, threshold: 0.8 }); // all'80% nessun blocco immediato
    const review = async (season: number) => {
      const rv = await row<{ r: Date }>(`SELECT max(review_at) AS r FROM fin_revolving WHERE company_id = ANY($1) AND status = 'active'`, [F.map((p) => p.companyId)]);
      await withTx(pool, (tx) => v3522.reviewRevolvingForSeason(tx, worldId, season, new Date(rv.r.getTime() + 1000)));
      await withTx(pool, (tx) => v3522.reviewRevolvingForSeason(tx, worldId, season, new Date(rv.r.getTime() + 1000))); // replay idempotente
    };
    await review(2);
    expect([(await sat(F1)).saturation.streak, (await sat(F2)).saturation.streak, (await sat(F3)).saturation.streak]).toEqual([0, 1, 1]);
    expect((await sat(F3)).saturation.increaseBlocked).toBe(false); // una revisione satura non basta
    await review(3);
    expect([(await sat(F1)).saturation.increaseBlocked, (await sat(F2)).saturation.increaseBlocked, (await sat(F3)).saturation.increaseBlocked]).toEqual([false, true, true]);
    expect(err(await post(F3, '/api/v1/finance/revolving/grant', { amountEur: '12000.00' }))!.code).toBe('SATURATION_BLOCK');
    // F1 sotto soglia: aumento ammesso; la saturazione si misura sul nuovo concesso (7.900 / 12.000)
    expect((await post(F1, '/api/v1/finance/revolving/grant', { amountEur: '12000.00' })).statusCode).toBe(201);
    expect((await sat(F1)).saturation.current).toBeCloseTo(7900 / 12000, 6);
    // F3 rientra sotto l'80% con un incasso (senza toccare liquidità prenotata): la persistenza si interrompe
    await capitalIn(F3.companyId, '2000.00');
    await withTx(pool, (tx) => tx.query(`INSERT INTO cash_reservations(world_id, company_id, source_type, source_id, amount) VALUES ($1,$2,'test_fixture','riserva-f3',$3)`, [worldId, F3.companyId, '500.00']));
    expect((await withTx(pool, (tx) => v3522.repayFromCollection(tx, { companyId: F3.companyId, collectedEur: D('2000.00'), ref: 'test-incasso-f3', at: clock.now() }))).toFixed(2)).toBe('1500.00');
    await review(4);
    expect((await sat(F3)).saturation).toMatchObject({ streak: 0, increaseBlocked: false });
    expect((await sat(F2)).saturation).toMatchObject({ streak: 3, increaseBlocked: true, planRequired: false });
    await review(5);
    expect((await sat(F2)).saturation).toMatchObject({ streak: 4, increaseBlocked: true, planRequired: true });
    // piano innescato ma termini pending: nessun piano creato
    expect((await many(pool, `SELECT 1 FROM fin_loans WHERE company_id = $1 AND product = 'restructuring'`, [F2.companyId])).length).toBe(0);
    const rows = await many<{ season_no: number; granted_eur: string; saturated: boolean }>(pool, 'SELECT r.season_no, r.granted_eur::text, r.saturated FROM fin_revolving_reviews r JOIN fin_revolving f ON f.id = r.revolving_id WHERE f.company_id = $1 ORDER BY r.season_no', [F2.companyId]);
    expect(rows.map((r) => [r.season_no, r.saturated])).toEqual([[2, true], [3, true], [4, true], [5, true]]);
    for (const p of F) expect(JSON.stringify((await recon(p)).checks.filter((c) => !c.ok))).toBe('[]');
  });
});
