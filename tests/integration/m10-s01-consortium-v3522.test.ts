import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, maybeOne, one, postEntry, v3522, V3522_ENGINE_VERSION, withTx, type Pool } from '@olive/database';
import { loadBalance } from '@olive/balance/v3522';
import { D, VirtualClock } from '@olive/simulation';
import { bidGuarantee, revenueSplit } from '@olive/simulation/v3522';
import { freshDatabase, auth, uniqueEmail } from './helpers';

/**
 * M10-S01 su PostgreSQL isolato: costituzione, adesione, consiglio, fondo e quote, uscita, aste a sconto con garanzia e
 * anti-snipe, conferimenti con riserva della merce, consegna tutto o niente, fallimento, quote annuali, isolamento.
 * Tutte le azioni del giocatore passano dalle API ordinarie.
 * FIXTURE DI TEST dichiarate: apporti di capitale; lotti di olio confezionato nel magazzino della sede; commesse
 * `test_fixture` (la generazione è bloccata da P0-12/P0-24/P0-09); la partenza e la consegna confermata sono invocate
 * dal punto di registrazione perché il trasporto verso l'acquirente è bloccato da P0-09.
 */
const reg = loadBalance();
const epoch = new Date('2026-11-30T00:00:00.000Z'); const H = 3_600_000; const SEASON = reg.param<number>('clock.season_real_h');
let pool: Pool; let worldId: string;
let app: Awaited<ReturnType<typeof import('@olive/api').buildApp>>['app'];
const clock = new VirtualClock(new Date(epoch.getTime() + 1 * H), { allowVirtual: true });
let seq = 0; const key = () => `m10s01-${Date.now()}-${++seq}-abcdef`;
const at = (h: number) => new Date(epoch.getTime() + h * H);
const drainOnce = (h: number) => drainDue(pool, v3522.handlersV3522({}), { workerId: 'w-m10s01', now: at(h), leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });
const drain = async (h: number) => { for (let i = 0; i < 800; i++) { const r = await drainOnce(h); if (r.processed === 0) break; } };
const goTo = async (h: number) => { await drain(h); clock.set(at(h)); };
let now = 2;
interface P { token: string; companyId: string }
async function player(name: string, district = 'IT-NOCELLARA-01'): Promise<P> {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email: uniqueEmail('m10'), password: 'password-sicura-123', displayName: name, timezone: 'Europe/Rome' } });
  const b = r.json() as { token: string; user: { id: string } };
  await app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(b.token), payload: { name: `Az ${name} ${Math.random().toString(36).slice(2, 7)}` } });
  expect((await app.inject({ method: 'POST', url: '/api/v1/onboarding/starter', headers: auth(b.token), payload: { districtId: district, cultivar: 'Nocellara', tech: 'T' } })).statusCode).toBe(201);
  return { token: b.token, companyId: (await one<{ id: string }>(pool, 'SELECT company_id AS id FROM company_members WHERE user_id = $1', [b.user.id])).id };
}
const post = (p: P, url: string, payload: unknown = {}, k: string | null = key()) => app.inject({ method: 'POST', url, headers: auth(p.token, k ? { 'idempotency-key': k } : {}), payload: payload as Record<string, unknown> });
const get = (p: P, url: string) => app.inject({ method: 'GET', url, headers: auth(p.token) });
/** Errore con il motivo applicativo (ACTION_BLOCKED → `details.reason`). */
const err = (r: { json: () => unknown }) => { const e = (r.json() as { error?: { code: string; message: string; details?: { reason?: string } } }).error; return e ? { code: e.details?.reason ?? e.code, message: e.message } : undefined; };
const acct = async (c: string, a: string) => Number((await one<{ b: string }>(pool, 'SELECT balance::text AS b FROM accounts WHERE company_id = $1 AND code = $2', [c, a])).b);
const free = async (c: string) => Number((await one<{ f: string }>(pool, `SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS f`, [c])).f);
const recon = async (p: P) => (await get(p, '/api/v1/finance/reconciliation')).json() as { ok: boolean; checks: Array<{ key: string; ok: boolean; detail: string }> };
const fund = async (id: string) => one<{ cash: string; locked: string }>(pool, 'SELECT cash_eur::text AS cash, locked_eur::text AS locked FROM cons_fund WHERE consortium_id = $1', [id]);
const capitalIn = (c: string, eur: string) => withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:cap:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto di capitale', lines: [{ accountCode: '1000', debit: eur }, { accountCode: '3000', credit: eur }] }));
const withdrawTo = async (c: string, leave: number) => { const f = await free(c); if (f - leave > 0) await withTx(pool, (tx) => postEntry(tx, { companyId: c, eventId: `test-fixture:out:${c}:${++seq}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: prelievo dei soci', lines: [{ accountCode: '3000', debit: (f - leave).toFixed(2) }, { accountCode: '1000', credit: (f - leave).toFixed(2) }] })); };
const REF = 'Nocellara|IM|olio GDO|IM|PK06'; const PALLET = 600; // PK06: 600 bottiglie da 1 L per pallet
/** FIXTURE DI TEST: lotto di olio confezionato a pallet interi nel magazzino della sede. */
async function packagedAtSite(c: string, siteId: string, bottles: number, q = 88, cultivar = 'Nocellara') {
  return withTx(pool, async (tx) => {
    const loc = await v3522.siteWarehouseLocation(tx, siteId);
    const id = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
      VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,$6,$7,0,$7,$8,1,$9) RETURNING id`, [worldId, c, loc, bottles, bottles * 4, q, clock.now(), cultivar, JSON.stringify({ reference: REF, formatId: 'PK06', netPerUnit: 1, units: bottles, cls: 'EVO', pack: true })])).id;
    await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,$7,$8)`, [worldId, c, `test-fixture:lot:${id}`, id, bottles, bottles * 4, q, clock.now()]);
    // FIXTURE DI TEST: apporto in natura al valore del lotto (magazzino = conti 12xx)
    await postEntry(tx, { companyId: c, eventId: `test-fixture:lot-value:${id}`, postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: apporto in natura', lines: [{ accountCode: '1200', debit: (bottles * 4).toFixed(2) }, { accountCode: '3000', credit: (bottles * 4).toFixed(2) }] });
    return id;
  });
}
/** FIXTURE DI TEST: commessa consortile (generazione ordinaria bloccata). */
const fixtureContract = (o: { units: number; vbase: string; reserve: number; minQ?: number }) => withTx(pool, (tx) => v3522.createFixtureContract(tx, {
  worldId, marker: 'test_fixture', cultivar: 'Nocellara', league: 1, product: 'OIL', kind: 'pack', formatId: 'PK06', minQ: o.minQ ?? 80, unitSize: String(PALLET), unitLabel: 'pallet', units: o.units,
  vbaseEur: o.vbase, reserveDiscount: o.reserve, now: clock.now() })); // scadenza dalle regole P0-24 (confezionato 72 h dall'aggiudicazione)
const lotQty = async (id: string) => one<{ q: string; r: string }>(pool, 'SELECT quantity::text AS q, reserved_quantity::text AS r FROM inventory_lots WHERE id = $1', [id]);
const site = async (p: P) => { const r = await post(p, '/api/v1/industry/sites/purchase', { districtId: 'IT-NOCELLARA-01', level: 1 }); expect(r.statusCode, JSON.stringify(r.json())).toBe(201); return (r.json() as { siteId: string }).siteId; };

let A: P; let B: P; let C: P; let D4: P; let E: P; let F: P; let G: P; let K: P;
let consA: string; let consF: string; let siteB: string; let siteC: string;
let k1: string; let k2: string; let k3: string;
const memberId = async (c: string) => (await one<{ id: string }>(pool, `SELECT id FROM cons_members WHERE company_id = $1 AND status IN ('pending','active')`, [c])).id;

beforeAll(async () => {
  ({ pool } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  worldId = await v3522.createWorldV3522(pool, { name: 'Mondo M10-S01', epochAt: epoch, seed: 'm10s01', clockMode: 'virtual' });
  const { configFromEnv, buildApp } = await import('@olive/api');
  ({ app } = await buildApp({ pool, clock, config: { ...configFromEnv({ NODE_ENV: 'test', API_ENGINE: '3.5.22' }), defaultWorldName: 'Mondo M10-S01', sessionTtlHours: 24 * 90 }, disableOutboxPolling: true }));
  A = await player('M10 A'); B = await player('M10 B'); C = await player('M10 C'); D4 = await player('M10 D'); E = await player('M10 E', 'IT-NOCELLARA-02');
  F = await player('M10 F'); G = await player('M10 G'); K = await player('M10 K');
  for (const p of [A, B, C, F, G, K]) await capitalIn(p.companyId, '300000.00');
  await goTo(now);
}, 300_000);
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Costituzione, adesione e consiglio (OE-009)', () => {
  it('costituzione: compatibilità di distretto, quota di costituzione non conferita al fondo, idempotenza, una sola adesione', async () => {
    const bad = (await post(A, '/api/v1/consortium/create/preview', { name: 'Consorzio Palermo', districtId: 'IT-NOCELLARA-02', entryFeeEur: '5000.00', annualFeeEur: '1000.00' }, null)).json() as { ok: boolean; blocks: Array<{ code: string }> };
    expect(bad.blocks.map((b) => b.code)).toContain('NOT_COMPATIBLE');
    const fees = (await post(A, '/api/v1/consortium/create/preview', { name: 'Cx', districtId: 'IT-NOCELLARA-01', entryFeeEur: '10000.01', annualFeeEur: '5000.01' }, null)).json() as { blocks: Array<{ code: string }> };
    expect(fees.blocks.map((b) => b.code)).toEqual(expect.arrayContaining(['FEES', 'NAME']));
    const cash0 = await acct(A.companyId, '1000');
    const k = key();
    const r = await post(A, '/api/v1/consortium', { name: 'Consorzio Nocellara Castelvetrano', districtId: 'IT-NOCELLARA-01', entryFeeEur: '5000.00', annualFeeEur: '1000.00' }, k);
    expect(r.statusCode, JSON.stringify(r.json())).toBe(201); consA = (r.json() as { consortiumId: string }).consortiumId;
    expect((await post(A, '/api/v1/consortium', { name: 'Consorzio Nocellara Castelvetrano', districtId: 'IT-NOCELLARA-01', entryFeeEur: '5000.00', annualFeeEur: '1000.00' }, k)).statusCode).toBe(200);
    expect(await acct(A.companyId, '1000')).toBeCloseTo(cash0 - 25000, 2);
    expect(await acct(A.companyId, '5850')).toBeCloseTo(25000, 2);
    expect(await fund(consA)).toEqual({ cash: '0.00', locked: '0.00' });
    const v = (await get(A, '/api/v1/consortium')).json() as { consortium: { status: string; cultivar: string; board: { filled: number }; level: number; leagueName: string }; membership: { isFounder: boolean; boardSeat: boolean } };
    expect(v.consortium).toMatchObject({ status: 'forming', cultivar: 'Nocellara', level: 1, leagueName: 'Bronze' });
    expect(v.membership).toMatchObject({ isFounder: true, boardSeat: true });
    expect(err(await post(A, '/api/v1/consortium', { name: 'Secondo', districtId: 'IT-NOCELLARA-01', entryFeeEur: '0', annualFeeEur: '0' }))!.code).toBe('ALREADY_MEMBER');
  });

  it('adesione: quota prenotata e incassata nel fondo all’ammissione; consiglio iniziale per ordine; attivo a 3 membri reali', async () => {
    const rb = await post(B, `/api/v1/consortium/${consA}/join`);
    expect(rb.statusCode, JSON.stringify(rb.json())).toBe(201);
    expect(await free(B.companyId)).toBeCloseTo(await acct(B.companyId, '1000') - 5000, 2); // prenotata, non ancora pagata
    expect(err(await post(B, `/api/v1/consortium/${consA}/join`))!.code).toBe('ALREADY_MEMBER');
    expect((await post(C, `/api/v1/consortium/${consA}/join`)).statusCode).toBe(201);
    // E opera solo a Palermo: non compatibile
    expect(err(await post(E, `/api/v1/consortium/${consA}/join`))!.code).toBe('NOT_COMPATIBLE');
    const mB = await memberId(B.companyId); const mC = await memberId(C.companyId);
    // un richiedente non decide
    expect(err(await post(C, `/api/v1/consortium/requests/${mB}/decision`, { accept: true }, null))!.code).toBe('NOT_COUNCILLOR');
    const cashB = await acct(B.companyId, '1000');
    expect((await post(A, `/api/v1/consortium/requests/${mB}/decision`, { accept: true }, null)).statusCode).toBe(200);
    expect(await acct(B.companyId, '1000')).toBeCloseTo(cashB - 5000, 2);
    expect(await acct(B.companyId, '5850')).toBeCloseTo(5000, 2);
    expect(await fund(consA)).toEqual({ cash: '5000.00', locked: '0.00' });
    expect((await post(A, `/api/v1/consortium/requests/${mB}/decision`, { accept: true }, null)).json()).toMatchObject({ changed: false }); // idempotente
    expect((await post(B, `/api/v1/consortium/requests/${mC}/decision`, { accept: true }, null)).json()).toMatchObject({ status: 'active', boardSeat: true });
    const v = (await get(C, '/api/v1/consortium')).json() as { consortium: { status: string; realMembers: number; board: { filled: number; initialized: boolean }; fund: { cashEur: string } } };
    expect(v.consortium).toMatchObject({ status: 'active', realMembers: 3, board: { filled: 3, initialized: true }, fund: { cashEur: '10000.00' } });
    // D: richiesta respinta → prenotazione liberata; poi ritirata da D stesso in una seconda richiesta
    await capitalIn(D4.companyId, '50000.00');
    expect((await post(D4, `/api/v1/consortium/${consA}/join`)).statusCode).toBe(201);
    const mD = await memberId(D4.companyId); const fD = await free(D4.companyId);
    expect((await post(C, `/api/v1/consortium/requests/${mD}/decision`, { accept: false }, null)).json()).toMatchObject({ status: 'rejected' });
    expect(await free(D4.companyId)).toBeCloseTo(fD + 5000, 2);
    expect((await post(D4, `/api/v1/consortium/${consA}/join`)).statusCode).toBe(201);
    expect((await post(D4, `/api/v1/consortium/requests/${await memberId(D4.companyId)}/withdraw`, {}, null)).json()).toMatchObject({ status: 'withdrawn' });
    // il quarto ammesso dopo il completamento del consiglio non riceve un seggio
    expect((await post(D4, `/api/v1/consortium/${consA}/join`)).statusCode).toBe(201);
    expect((await post(A, `/api/v1/consortium/requests/${await memberId(D4.companyId)}/decision`, { accept: true }, null)).json()).toMatchObject({ status: 'active', boardSeat: false });
    expect(JSON.stringify((await recon(B)).checks.filter((c) => !c.ok))).toBe('[]');
  });

  it('concorrenza: due richieste simultanee della stessa azienda → una sola adesione', async () => {
    const r = await post(F, '/api/v1/consortium', { name: 'Consorzio Belice', districtId: 'IT-NOCELLARA-01', entryFeeEur: '8000.00', annualFeeEur: '0' });
    expect(r.statusCode).toBe(201); consF = (r.json() as { consortiumId: string }).consortiumId;
    const rs = await Promise.all([post(G, `/api/v1/consortium/${consA}/join`), post(G, `/api/v1/consortium/${consF}/join`)]);
    expect(rs.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    expect((await many(pool, `SELECT 1 FROM cons_members WHERE company_id = $1 AND status IN ('pending','active')`, [G.companyId])).length).toBe(1);
    const m = await memberId(G.companyId);
    await post(G, `/api/v1/consortium/requests/${m}/withdraw`, {}, null);
    expect((await post(G, `/api/v1/consortium/${consF}/join`)).statusCode).toBe(201);
    expect((await post(K, `/api/v1/consortium/${consF}/join`)).statusCode).toBe(201);
    expect((await post(F, `/api/v1/consortium/requests/${await memberId(G.companyId)}/decision`, { accept: true }, null)).statusCode).toBe(200);
    expect((await post(F, `/api/v1/consortium/requests/${await memberId(K.companyId)}/decision`, { accept: true }, null)).statusCode).toBe(200);
    expect(await fund(consF)).toEqual({ cash: '16000.00', locked: '0.00' });
    expect((await get(F, '/api/v1/consortium')).json()).toMatchObject({ consortium: { status: 'active' } });
  });
});

describe('Commesse e aste (OE-034)', () => {
  it('generazione bloccata con motivo (P0-12, fattibilità, P0-09): nessuna commessa senza fixture', async () => {
    const v = (await get(A, '/api/v1/consortium/contracts')).json() as { generation: { blocked: boolean; blocks: Array<{ code: string }> }; contracts: unknown[] };
    expect(v.generation.blocked).toBe(true);
    expect(v.generation.blocks.map((b) => b.code)).toEqual(['P0-12', 'P0-09']); // P0-24 approvato in 3.5.22.12, fattibilità in 3.5.22.13
    expect(v.contracts).toEqual([]);
    expect((await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM cons_contracts WHERE origin = 'generated'`)).n).toBe(0);
  });

  it('offerte: solo consiglieri, passo minimo, garanzia piena dal fondo libero, rilascio se superata, nessuna sovrapposizione', async () => {
    k1 = (await fixtureContract({ units: 3, vbase: '30000.00', reserve: 0.03 })).contractId;
    k2 = (await fixtureContract({ units: 2, vbase: '20000.00', reserve: 0.08 })).contractId;
    expect(err(await post(D4, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.05 }))!.code).toBe('NOT_COUNCILLOR');
    expect(err(await post(A, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.004 }))!.code).toBe('DISCOUNT');
    expect(err(await post(A, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.6 }))!.code).toBe('DISCOUNT');
    const q = (await post(A, `/api/v1/consortium/contracts/${k1}/bid/preview`, { discount: 0.05 }, null)).json() as { guaranteeEur: string; ok: boolean };
    expect(q).toMatchObject({ ok: true, guaranteeEur: bidGuarantee(reg, '30000', 0.05).toFixed(2) }); // 30.000 × (5% + 15%) = 6.000
    const kb = key();
    expect((await post(A, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.05, expectedGuaranteeEur: '6000.00' }, kb)).statusCode).toBe(201);
    expect((await post(A, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.05, expectedGuaranteeEur: '6000.00' }, kb)).statusCode).toBe(200); // replay
    expect(await fund(consA)).toEqual({ cash: '15000.00', locked: '6000.00' });
    expect(err(await post(B, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.06 }))!.code).toBe('LEADING');
    // F rilancia: garanzia di A liberata, quella di F vincolata
    expect(err(await post(F, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.054 }))!.code).toBe('DISCOUNT'); // < 5% + 0,5%
    expect((await post(F, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.06 })).statusCode).toBe(201);
    expect(await fund(consA)).toEqual({ cash: '15000.00', locked: '0.00' });
    expect(await fund(consF)).toEqual({ cash: '16000.00', locked: '6300.00' });
    // F non può vincolare oltre il fondo libero su un'altra commessa (16.000 − 6.300 = 9.700 < 20.000 × 55%)
    expect(err(await post(F, `/api/v1/consortium/contracts/${k2}/bid`, { discount: 0.4 }))!.code).toBe('FUND');
    expect((await post(G, `/api/v1/consortium/contracts/${k2}/bid`, { discount: 0.05 })).statusCode).toBe(201); // 4.000
    expect(await fund(consF)).toEqual({ cash: '16000.00', locked: '10300.00' });
    // offerte concorrenti allo stesso sconto: una sola in testa (pareggio → prima offerta)
    const rs = await Promise.all([post(A, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.07 }), post(C, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.07 })]);
    expect(rs.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    expect((await many(pool, `SELECT 1 FROM cons_bids WHERE contract_id = $1 AND status = 'leading'`, [k1])).length).toBe(1);
    expect(await fund(consF)).toEqual({ cash: '16000.00', locked: '4000.00' });
    expect(await fund(consA)).toEqual({ cash: '15000.00', locked: money(30000 * 0.22) });
  });

  it('anti-snipe nei limiti e chiusura offline: aggiudicazione sopra la riserva, nessuna aggiudicazione sotto', async () => {
    const end = (await one<{ e: Date }>(pool, 'SELECT auction_ends_at AS e FROM cons_contracts WHERE id = $1', [k1])).e.getTime();
    const late = (end - epoch.getTime()) / H - 1 / 60; // un minuto prima della chiusura
    await goTo(late);
    expect((await post(F, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.08 })).statusCode).toBe(201);
    const e2 = (await one<{ e: Date; x: number }>(pool, 'SELECT auction_ends_at AS e, extended_min AS x FROM cons_contracts WHERE id = $1', [k1]));
    expect(e2.e.getTime()).toBe(at(late).getTime() + reg.param<number>('consortium.anti_snipe_min') * 60_000);
    expect(e2.x).toBe(1);
    await goTo((e2.e.getTime() - epoch.getTime()) / H - 0.5 / 60);
    expect((await post(A, `/api/v1/consortium/contracts/${k1}/bid`, { discount: 0.09 })).statusCode).toBe(201);
    const e3 = await one<{ e: Date; x: number }>(pool, 'SELECT auction_ends_at AS e, extended_min AS x FROM cons_contracts WHERE id = $1', [k1]);
    expect(e3.x).toBeLessThanOrEqual(reg.param<number>('consortium.anti_snipe_max_min'));
    // il vecchio evento di chiusura non chiude un'asta prorogata
    await drain((end - epoch.getTime()) / H + 0.01);
    expect((await one<{ s: string }>(pool, 'SELECT status AS s FROM cons_contracts WHERE id = $1', [k1])).s).toBe('auction');
    now = (e3.e.getTime() - epoch.getTime()) / H + 0.1; await goTo(now);
    const c1 = await one<{ status: string; winner_consortium_id: string; winning_discount: string; guarantee_eur: string }>(pool, 'SELECT status, winner_consortium_id, winning_discount::text, guarantee_eur::text FROM cons_contracts WHERE id = $1', [k1]);
    expect(c1).toMatchObject({ status: 'awarded', winner_consortium_id: consA, guarantee_eur: money(30000 * 0.24) });
    expect(Number(c1.winning_discount)).toBe(0.09);
    expect(await fund(consF)).toEqual({ cash: '16000.00', locked: '0.00' }); // k2: 5% sotto la riserva 8% → non aggiudicata, garanzia liberata
    expect((await one<{ s: string }>(pool, 'SELECT status AS s FROM cons_contracts WHERE id = $1', [k2])).s).toBe('unawarded');
    expect(await fund(consA)).toEqual({ cash: '15000.00', locked: '7200.00' });
    // la riserva segreta non è mai esposta
    expect(JSON.stringify((await get(A, `/api/v1/consortium/contracts/${k1}`)).json())).not.toMatch(/reserve_?discount|reserveDiscount|"reserve"/i);
  });
});

describe('Conferimenti e consegna tutto o niente (OE-035)', () => {
  it('conferimenti vincolanti: compatibilità, nessuna copertura oltre il fabbisogno, concorrenza, riserva nel sito del socio', async () => {
    siteB = await site(B); siteC = await site(C);
    const l1 = await packagedAtSite(B.companyId, siteB, 1200);
    const lowQ = await packagedAtSite(B.companyId, siteB, 600, 70);
    const lC = await packagedAtSite(C.companyId, siteC, 1200);
    expect(err(await post(G, `/api/v1/consortium/contracts/${k1}/contributions`, { lotId: l1, units: 1 }))!.code).toBe('NOT_WINNER');
    expect(err(await post(B, `/api/v1/consortium/contracts/${k1}/contributions`, { lotId: lowQ, units: 1 }))!.code).toBe('QUALITY');
    expect(err(await post(B, `/api/v1/consortium/contracts/${k1}/contributions`, { lotId: lC, units: 1 }))!.code).toBe('NOT_FOUND'); // lotto altrui
    expect(err(await post(B, `/api/v1/consortium/contracts/${k1}/contributions`, { lotId: l1, units: 4 }))!.code).toBe('OVER');
    const r = await post(B, `/api/v1/consortium/contracts/${k1}/contributions`, { lotId: l1, units: 2 });
    expect(r.statusCode, JSON.stringify(r.json())).toBe(201);
    expect(await lotQty(l1)).toEqual({ q: '1200.000000', r: '1200.000000' }); // merce ferma e riservata presso il socio
    // ultima unità contesa: una sola riesce
    const rs = await Promise.all([post(C, `/api/v1/consortium/contracts/${k1}/contributions`, { lotId: lC, units: 1 }), post(A, `/api/v1/consortium/contracts/${k1}/contributions`, { lotId: lC, units: 1 })]);
    expect(rs.map((x) => x.statusCode).sort()).toEqual([201, 409]);
    const c1 = await one<{ status: string; blocked_reason: string }>(pool, 'SELECT status, blocked_reason FROM cons_contracts WHERE id = $1', [k1]);
    expect(c1.status).toBe('covered');
    expect(c1.blocked_reason).toMatch(/P0-09/); // partenza bloccata finché il trasporto non è definito
    // uscita bloccata dagli obblighi aperti (e dal cooldown)
    const out = err(await post(B, '/api/v1/consortium/leave', {}, null))!;
    expect(out.message).toMatch(/conferimenti vincolanti/);
    for (const p of [B, C]) expect(JSON.stringify((await recon(p)).checks.filter((c) => !c.ok))).toBe('[]');
  });

  it('partenza e consegna confermata: massa, riparto, fondo, garanzia, XP una sola volta, contabilità quadrata', async () => {
    const cogs0 = await acct(B.companyId, '5000'); const rev0B = await acct(B.companyId, '4200'); const rev0C = await acct(C.companyId, '4200');
    const d = await withTx(pool, (tx) => v3522.dispatchConsortiumContract(tx, k1, clock.now()));
    expect(d.dispatched).toBe(true);
    expect((await withTx(pool, (tx) => v3522.dispatchConsortiumContract(tx, k1, clock.now()))).dispatched).toBe(false);
    const split = revenueSplit(reg, { vbaseEur: '30000', discount: 0.09, parts: [{ id: 'b', units: 2 }, { id: 'c', units: 1 }] });
    expect(d.revenueEur).toBe(split.revenueEur.toFixed(2)); // 27.300
    expect(d.treasuryEur).toBe(split.treasuryEur.toFixed(2)); // 1.365
    expect(await acct(B.companyId, '4200') - rev0B).toBeCloseTo(split.shares[0]!.eur.toNumber(), 2);
    expect(await acct(C.companyId, '4200') - rev0C).toBeCloseTo(split.shares[1]!.eur.toNumber(), 2);
    expect(split.shares[0]!.eur.plus(split.shares[1]!.eur).plus(split.treasuryEur).toFixed(2)).toBe(split.revenueEur.toFixed(2));
    expect(await acct(B.companyId, '5000') - cogs0).toBeCloseTo(1200 * 4, 2);
    const x = await many<{ lot_id: string; quantity: string; status: string }>(pool, 'SELECT lot_id, quantity::text, status FROM cons_contributions WHERE contract_id = $1', [k1]);
    expect(x.every((y) => y.status === 'consumed')).toBe(true);
    for (const y of x) expect(Number((await lotQty(y.lot_id)).r)).toBe(0);
    expect(x.reduce((s, y) => s + Number(y.quantity), 0)).toBe(3 * PALLET); // massa conservata: esattamente 3 pallet usciti
    // nessun XP alla partenza
    expect((await many(pool, `SELECT 1 FROM prog_xp_events WHERE source = 'consortium'`)).length).toBe(0);
    const cashB = await acct(B.companyId, '1000');
    const cf = await withTx(pool, (tx) => v3522.confirmConsortiumDelivery(tx, k1, clock.now()));
    expect(cf.confirmed).toBe(true);
    expect((await withTx(pool, (tx) => v3522.confirmConsortiumDelivery(tx, k1, clock.now()))).confirmed).toBe(false);
    expect(await acct(B.companyId, '1000') - cashB).toBeCloseTo(split.shares[0]!.eur.toNumber(), 2);
    expect(await acct(B.companyId, '1100')).toBeCloseTo(0, 2);
    expect(await fund(consA)).toEqual({ cash: money(15000 + split.treasuryEur.toNumber()), locked: '0.00' });
    const xp = await many<{ company_id: string; revenue_net_eur: string; va_eur: string }>(pool, `SELECT company_id, revenue_net_eur::text, va_eur::text FROM prog_xp_events WHERE source = 'consortium' ORDER BY company_id`);
    expect(xp).toHaveLength(2);
    const cons = await one<{ xp: string; level: number }>(pool, 'SELECT xp::text, level FROM cons_consortia WHERE id = $1', [consA]);
    expect(Number(cons.xp)).toBeCloseTo(split.revenueEur.toNumber() * reg.param<number>('consortium.xp_per_fulfilled_eur'), 4); // 546 XP
    // nessuna ricchezza creata: la sola entrata delle aziende è la loro quota; il fondo riceve la sola quota treasury
    for (const p of [A, B, C]) expect(JSON.stringify((await recon(p)).checks.filter((c) => !c.ok))).toBe('[]');
    expect(await acct(A.companyId, '4200')).toBeCloseTo(0, 2); // A non ha conferito: nessun ricavo
  });

  it('fallimento alla scadenza: riserve liberate, garanzia persa per intero, zero ricavi e zero XP, idempotente', async () => {
    k3 = (await fixtureContract({ units: 2, vbase: '10000.00', reserve: 0.02 })).contractId;
    expect((await post(A, `/api/v1/consortium/contracts/${k3}/bid`, { discount: 0.1 })).statusCode).toBe(201);
    now += 13; await goTo(now);
    expect((await one<{ s: string }>(pool, 'SELECT status AS s FROM cons_contracts WHERE id = $1', [k3])).s).toBe('awarded');
    const f0 = await fund(consA);
    expect(f0.locked).toBe('2500.00'); // 10.000 × (10% + 15%)
    const l = await packagedAtSite(B.companyId, siteB, 600);
    expect((await post(B, `/api/v1/consortium/contracts/${k3}/contributions`, { lotId: l, units: 1 })).statusCode).toBe(201);
    const rev0 = await acct(B.companyId, '4200'); const xp0 = (await many(pool, `SELECT 1 FROM prog_xp_events`)).length;
    now = (( await one<{ d: Date }>(pool, 'SELECT deadline_at AS d FROM cons_contracts WHERE id = $1', [k3])).d.getTime() - epoch.getTime()) / H + 0.5; await goTo(now);
    const c3 = await one<{ status: string }>(pool, 'SELECT status FROM cons_contracts WHERE id = $1', [k3]);
    expect(c3.status).toBe('failed');
    expect(await lotQty(l)).toEqual({ q: '600.000000', r: '0.000000' }); // merce libera, nessuna partenza
    expect(await fund(consA)).toEqual({ cash: money(Number(f0.cash) - 2500), locked: '0.00' });
    expect(await acct(B.companyId, '4200')).toBe(rev0);
    expect((await many(pool, `SELECT 1 FROM prog_xp_events`)).length).toBe(xp0);
    expect(await withTx(pool, (tx) => v3522.consortiumContractDeadline(tx, k3, clock.now()))).toBeNull(); // idempotente
    const det = (await get(B, `/api/v1/consortium/contracts/${k3}`)).json() as { outcome: { failed: boolean; guaranteeLostEur: string } };
    expect(det.outcome).toMatchObject({ failed: true, guaranteeLostEur: '2500.00' });
    // storico di affidabilità per socio
    const v = (await get(A, '/api/v1/consortium')).json() as { members: Array<{ companyId: string; reliability: { promisedUnits: number; deliveredUnits: number; failedUnits: number } }> };
    expect(v.members.find((m) => m.companyId === B.companyId)!.reliability).toEqual({ promisedUnits: 3, deliveredUnits: 2, failedUnits: 1 });
  });
});

describe('Quote annuali, uscita e isolamento', () => {
  it('quota annuale alla chiusura (arretrata senza liquidità), uscita dopo obblighi e cooldown, seggio vacante non riassegnato', async () => {
    await withdrawTo(D4.companyId, 100);
    // obbligo che attraversa la chiusura d'annata: commessa aggiudicata con conferimento di C e scadenza nell'annata 2
    const k4 = (await fixtureContract({ units: 2, vbase: '8000.00', reserve: 0.02 })).contractId; // scadenza oltre la chiusura dell'annata 1
    expect((await post(C, `/api/v1/consortium/contracts/${k4}/bid`, { discount: 0.05 })).statusCode).toBe(201);
    now += 12.5; await goTo(now);
    const lC4 = await packagedAtSite(C.companyId, siteC, 600);
    expect((await post(C, `/api/v1/consortium/contracts/${k4}/contributions`, { lotId: lC4, units: 1 })).statusCode).toBe(201);
    // FIXTURE DI TEST: ricavi documentati dell'annata 1 di K (per il fido del consolidamento M09)
    await withTx(pool, (tx) => postEntry(tx, { companyId: K.companyId, eventId: 'test-fixture:ricavi-k', postingKey: 'fixture', effectiveAt: clock.now(), description: 'FIXTURE DI TEST: ricavi documentati', lines: [{ accountCode: '1000', debit: '400000.00' }, { accountCode: '4200', credit: '400000.00' }] }));
    now = SEASON + 3; await goTo(now); // oltre il cooldown di 168 h dall'ammissione, dopo la chiusura dell'annata 1
    expect((await one<{ s: string }>(pool, 'SELECT status AS s FROM cons_contracts WHERE id = $1', [k4])).s).toBe('awarded');
    expect(await lotQty(lC4)).toEqual({ q: '600.000000', r: '600.000000' }); // la riserva persiste oltre il confine d'annata
    expect((await one<{ l: string }>(pool, 'SELECT locked_eur::text AS l FROM cons_fund WHERE consortium_id = $1', [consA])).l).toBe('1600.00'); // 8.000 × 20%
    expect(err(await post(C, '/api/v1/consortium/leave', {}, null))!.message).toMatch(/conferimenti vincolanti/);
    const dues = await many<{ company_id: string; status: string }>(pool, `SELECT company_id, status FROM cons_dues WHERE consortium_id = $1 AND season_no = 1 ORDER BY company_id`, [consA]);
    expect(dues).toHaveLength(4);
    expect(dues.find((x) => x.company_id === D4.companyId)!.status).toBe('unpaid');
    expect(dues.filter((x) => x.status === 'paid')).toHaveLength(3);
    expect(err(await post(D4, '/api/v1/consortium/leave', {}, null))!.message).toMatch(/arretrate/);
    await capitalIn(D4.companyId, '2000.00');
    expect((await post(D4, '/api/v1/consortium/dues/pay', {}, null)).json()).toMatchObject({ paidEur: '1000.00' });
    expect((await post(D4, '/api/v1/consortium/leave', {}, null)).statusCode).toBe(200);
    // B consigliere esce: seggio vacante, nessuna sostituzione automatica (P0-24)
    expect((await post(B, '/api/v1/consortium/leave', {}, null)).json()).toMatchObject({ left: true, boardSeatVacated: true });
    const v = (await get(A, '/api/v1/consortium')).json() as { consortium: { status: string; board: { filled: number; vacancyRule: string } } };
    expect(v.consortium.board.filled).toBe(2);
    expect(v.consortium.board.vacancyRule).toMatch(/votazione straordinaria/);
    expect(v.consortium.status).toBe('inactive'); // 2 membri reali < 3
    // scadenza nell'annata 2 elaborata offline: fallimento, riserva liberata, garanzia persa
    expect((await one<{ d: Date }>(pool, 'SELECT deadline_at AS d FROM cons_contracts WHERE id = $1', [k4])).d.getTime()).toBeGreaterThan(at(SEASON + 3).getTime());
    now = ((await one<{ d: Date }>(pool, 'SELECT deadline_at AS d FROM cons_contracts WHERE id = $1', [k4])).d.getTime() - epoch.getTime()) / H + 0.5; await goTo(now);
    expect((await one<{ s: string }>(pool, 'SELECT status AS s FROM cons_contracts WHERE id = $1', [k4])).s).toBe('failed');
    expect(await lotQty(lC4)).toEqual({ q: '600.000000', r: '0.000000' });
    // nuova adesione solo dopo il cooldown
    expect(err(await post(B, `/api/v1/consortium/${consF}/join`))!.code).toBe('COOLDOWN');
    // isolamento: il fondo non è nel ledger aziendale; nessuna azienda ha saldi negativi o differenze
    for (const p of [A, B, C, D4, F, G, K]) expect(JSON.stringify((await recon(p)).checks.filter((c) => !c.ok))).toBe('[]');
    const fm = await one<{ s: string }>(pool, `SELECT (sum(CASE WHEN kind IN ('entry_fee','annual_fee','contract_share') THEN amount_eur WHEN kind = 'guarantee_forfeit' THEN -amount_eur ELSE 0 END))::text AS s FROM cons_fund_moves WHERE consortium_id = $1`, [consA]);
    expect(Number(fm.s)).toBeCloseTo(Number((await fund(consA)).cash), 2); // il fondo è la somma dei suoi movimenti
  });
});

describe('Consolidamento M09: fido su acqua ed energia (uso ammesso)', () => {
  it('il disponibile del fido entra nel budget dell’irrigazione e copre la sola parte scoperta; usi esclusi mai', async () => {
    const st = (await get(K, '/api/v1/finance/revolving/status')).json() as { terms: { upperBoundEur: string; blocks: Array<{ code: string }> } };
    expect(st.terms.blocks, JSON.stringify(st.terms)).toEqual([]);
    expect((await post(K, '/api/v1/finance/revolving/grant', { amountEur: '5000.00' })).statusCode).toBe(201);
    await withdrawTo(K.companyId, 100);
    const t = clock.now();
    expect((await withTx(pool, (tx) => v3522.revolvingDrawable(tx, { companyId: K.companyId, use: 'water_energy', at: t }))).toFixed(2)).toBe('5000.00');
    expect((await withTx(pool, (tx) => v3522.revolvingDrawable(tx, { companyId: K.companyId, use: 'research' as never, at: t }))).toFixed(2)).toBe('0.00');
    const drawn = await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: K.companyId, use: 'water_energy', amountEur: D('350.00'), ref: 'test-irrigazione', at: t }));
    expect(drawn.toFixed(2)).toBe('250.00'); // 350 − 100 di liquidità libera
    expect(await acct(K.companyId, '2150')).toBeCloseTo(250, 2);
    expect((await withTx(pool, (tx) => v3522.coverWithRevolving(tx, { companyId: K.companyId, use: 'research' as never, amountEur: D('10000'), ref: 'test-escluso', at: t }))).toFixed(2)).toBe('0.00');
  });
});

function money(n: number) { return n.toFixed(2); }
