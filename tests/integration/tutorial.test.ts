import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { farmOperations } from '@olive/balance';
import type { BuiltApp } from '@olive/api/src/app';
import { closeExpiredTutorials, drainDue, many, one, reconcile, seasonHandlers, simulationHandlers, type Pool } from '@olive/database';
import type { VirtualClock } from '@olive/simulation';
import { auth, freshDatabase, registerAndLogin, testApp, testClock } from './helpers';

/**
 * v3.5.1 §11 (M21a) — tutorial nel motore reale, in un mondo isolato per giocatore: clock virtuale solo lì,
 * nessun effetto sul mondo pubblico, avanzamento idempotente e senza ricompense (T22–T25, T37).
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let built: BuiltApp; let clock: VirtualClock; let epoch: Date; let worldId: string;
let token = ''; let publicCompany = ''; let n = 0;
const T = { 'x-olive-scope': 'tutorial' };
const call = (method: 'GET' | 'POST', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
  built.app.inject({ method, url, headers: auth(token, { ...(method === 'POST' ? { 'idempotency-key': `tut-${++n}-key` } : {}), ...extra }), payload: payload as object });
const tut = (method: 'GET' | 'POST', url: string, payload?: unknown) => call(method, url, payload, T);

/** Fotografia del mondo pubblico: tutto ciò che il tutorial non deve toccare. */
async function publicSnapshot() {
  return one<Record<string, string>>(pool, `SELECT
    (SELECT count(*) FROM journal_entries e JOIN companies c ON c.id = e.company_id WHERE c.world_id = $1)::text AS entries,
    (SELECT coalesce(sum(l.debit),0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN companies c ON c.id = e.company_id WHERE c.world_id = $1)::text AS debits,
    (SELECT count(*) FROM scheduled_events WHERE world_id = $1)::text AS events,
    (SELECT count(*) FROM scheduled_events WHERE world_id = $1 AND status = 'completed')::text AS done,
    (SELECT count(*) FROM official_olive_prices WHERE world_id = $1)::text AS prices,
    (SELECT count(*) FROM inventory_lots WHERE world_id = $1)::text AS lots,
    (SELECT count(*) FROM companies WHERE world_id = $1)::text AS companies,
    (SELECT count(*) FROM farmer_npcs WHERE world_id = $1)::text AS farmers`, [worldId]);
}

beforeAll(async () => {
  ({ pool, epoch, worldId } = await freshDatabase());
  clock = testClock(new Date(epoch.getTime() + 0.02 * DAY));
  built = await testApp(pool, clock);
  token = (await registerAndLogin(built.app, 'Allievo')).token;
  const c = await call('POST', '/api/v1/companies', { name: 'Olive Pubbliche', regionCode: 'sicilia' });
  expect(c.statusCode, c.body).toBe(201);
  publicCompany = c.json().id;
  // T22: il giocatore entra a metà annata nel mondo pubblico.
  clock.set(new Date(epoch.getTime() + 2.5 * DAY));
  await drainDue(pool, handlers, { workerId: 'w', now: clock.now(), leaseSeconds: 300, maxEvents: 200_000 });
});
afterAll(async () => { await built.app.close(); await pool.end(); });

describe('v3.5.1 M21a — tutorial isolato', () => {
  let before: Record<string, string>;
  let firstSession = '';
  it('T22: started mid-season, the sandbox has its own world, company and clock; the public world is untouched', async () => {
    before = await publicSnapshot();
    const none = await tut('GET', '/api/v1/me');
    expect(none.statusCode).toBe(404); // nessun tutorial attivo
    const s = await call('POST', '/api/v1/tutorial/sessions', { path: 'A' });
    expect(s.statusCode, s.body).toBe(201);
    firstSession = s.json().sessionId;
    const st = (await call('GET', '/api/v1/tutorial')).json();
    expect(st.session).toMatchObject({ path: 'A', seasonNo: 1, day: 0 });
    expect(st.total).toBe(36);
    expect(st.paths.map((p: { code: string }) => p.code)).toEqual(['A', 'B', 'C', 'D']);
    const me = (await tut('GET', '/api/v1/me')).json();
    expect(me.tutorial).toBe(true);
    expect(me.company.id).not.toBe(publicCompany);
    expect(me.worldId).not.toBe(worldId);
    const pub = (await call('GET', '/api/v1/me')).json();
    expect(pub).toMatchObject({ tutorial: false, worldId });
    expect(pub.company.id).toBe(publicCompany);
    const ws = (await tut('GET', '/api/v1/world/state')).json();
    expect(ws.tutorial).toBe(true);
    expect(new Date(ws.clock.serverNow).getTime()).toBe(new Date(st.session.virtualNow).getTime());
    // L'azienda didattica ha la dotazione reale: 10 ha di uliveto e il magazzino.
    expect((await tut('GET', '/api/v1/plots')).json().plots.length).toBeGreaterThanOrEqual(1);
    expect((await tut('POST', '/api/v1/companies', { name: 'Altra', regionCode: 'sicilia' })).statusCode).toBe(403);
    expect(await publicSnapshot()).toEqual(before);
  });

  it('T24/T25: a commit lesson completes only on the real outcome, values come from the engine, repeated checks do not duplicate progress', async () => {
    const plots = (await tut('GET', '/api/v1/plots')).json().plots as Array<{ orchard: { id: string } | null; hectares: number }>;
    const orchardId = plots.find((p) => p.orchard)!.orchard!.id;
    const quote = (await tut('POST', '/api/v1/farm/tasks/quote', { orchardId, type: 'pruning', pruningType: 'ordinary' })).json();
    expect(quote.blocking).toBeNull();
    const st0 = (await call('GET', '/api/v1/tutorial')).json();
    const a03 = st0.lessons.find((l: { id: string }) => l.id === 'A03');
    // Testi dal catalogo versionato (nessun numero statico): capacità e preparazione uguali al preventivo del motore.
    expect(quote.capacityPerHour).toBe(Number(farmOperations.pruning.capacityPerHour));
    expect(a03.blocks.duration).toContain(`${Number(farmOperations.pruning.capacityPerHour).toLocaleString('it-IT')} ha/h`);
    expect(a03.blocks.duration).toContain(`${(farmOperations.pruning.setupSeconds / 60).toLocaleString('it-IT')} min`);
    expect(a03.blocks.duration).not.toMatch(/\{\w+\}/);
    expect(a03.status).toBe('pending');
    // Un click non completa una lezione con esito reale.
    expect((await call('POST', '/api/v1/tutorial/lessons/A03/complete')).statusCode).toBe(422);
    const start = await tut('POST', '/api/v1/farm/tasks', { orchardId, type: 'pruning', pruningType: 'ordinary' });
    expect(start.statusCode, start.body).toBe(201);
    // Avanza al prossimo evento dell'azienda: la fine della potatura.
    const adv = (await call('POST', '/api/v1/tutorial/advance', { mode: 'next_event' })).json();
    expect(new Date(adv.to).getTime()).toBeGreaterThanOrEqual(new Date(quote.expectedEndAt).getTime());
    const st1 = (await call('GET', '/api/v1/tutorial')).json();
    expect(st1.lessons.find((l: { id: string }) => l.id === 'A03').status).toBe('completed');
    await call('GET', '/api/v1/tutorial'); await call('GET', '/api/v1/tutorial');
    const ev = await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM tutorial_events WHERE session_id = $1 AND lesson_id = 'A03'`, [firstSession]);
    expect(ev.n).toBe(1);
    // Lezioni di lettura: «Avanti» le completa, ripetere non duplica.
    expect((await call('POST', '/api/v1/tutorial/lessons/A01/complete')).json()).toMatchObject({ completed: true, fresh: true });
    expect((await call('POST', '/api/v1/tutorial/lessons/A01/complete')).json()).toMatchObject({ completed: true, fresh: false });
    expect((await call('POST', '/api/v1/tutorial/lessons/A02/skip')).statusCode).toBe(200);
  });

  it('T25: the sandbox clock moves only the tutorial world; the public worker never processes tutorial events', async () => {
    const st = (await call('GET', '/api/v1/tutorial')).json();
    const tw = st.session.worldId as string;
    const pendingBefore = await one<{ n: number; first: Date }>(pool, `SELECT count(*)::int AS n, min(execute_at) AS first FROM scheduled_events WHERE world_id = $1 AND status = 'pending'`, [tw]);
    expect(pendingBefore.n).toBeGreaterThan(0);
    // Il clock pubblico è avanti rispetto agli eventi del tutorial: il worker pubblico non deve toccarli.
    expect(new Date(pendingBefore.first).getTime()).toBeLessThan(clock.now().getTime());
    const r = await drainDue(pool, handlers, { workerId: 'public', now: clock.now(), leaseSeconds: 300, maxEvents: 10_000 });
    expect(r.results.dead).toBe(0);
    const pendingAfter = await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM scheduled_events WHERE world_id = $1 AND status = 'pending'`, [tw]);
    expect(pendingAfter.n).toBe(pendingBefore.n);
    expect((await call('GET', '/api/v1/tutorial')).json().session.virtualNow).toBe(st.session.virtualNow);
    // L'avanzamento del tutorial non muove il mondo pubblico.
    const pub0 = await publicSnapshot();
    await call('POST', '/api/v1/tutorial/advance', { minutes: 6 * 60 });
    expect(await publicSnapshot()).toEqual(pub0);
    expect((await call('GET', '/api/v1/world/state')).json().clock.serverNow).toBe(clock.now().toISOString());
  });

  it('T23: replay and refresh keep a coherent state, no economic reward, nothing required to play', async () => {
    const cash0 = (await call('GET', `/api/v1/companies/${publicCompany}`)).json().cash;
    const old = (await call('GET', '/api/v1/tutorial')).json().session.worldId;
    const again = await call('POST', '/api/v1/tutorial/sessions', { path: 'A' });
    expect(again.statusCode).toBe(201);
    const st = (await call('GET', '/api/v1/tutorial')).json();
    expect(st.session.worldId).not.toBe(old);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM worlds WHERE id = $1', [old])).status).toBe('closed');
    // L'avanzamento resta (A03 completata, A01 completata, A02 saltata) e non regala nulla al mondo pubblico.
    const s = (id: string) => st.lessons.find((l: { id: string }) => l.id === id).status;
    expect([s('A01'), s('A02'), s('A03')]).toEqual(['completed', 'skipped', 'completed']);
    expect((await call('GET', `/api/v1/companies/${publicCompany}`)).json().cash).toEqual(cash0);
    // Ripetere da capo il percorso azzera solo l'avanzamento didattico del percorso.
    await call('POST', '/api/v1/tutorial/sessions', { path: 'A', restart: true });
    const fresh = (await call('GET', '/api/v1/tutorial')).json();
    expect(fresh.lessons.filter((l: { path: string; status: string }) => l.path === 'A' && l.status !== 'pending')).toHaveLength(0);
    // Uscire dal tutorial: il mondo pubblico resta giocabile senza averlo completato.
    expect((await call('POST', '/api/v1/tutorial/close')).json()).toMatchObject({ closed: true });
    expect((await tut('GET', '/api/v1/me')).statusCode).toBe(404);
    expect((await call('GET', '/api/v1/me')).json().company.id).toBe(publicCompany);
    expect(await publicSnapshot()).toEqual(before);
  });

  it('T37: table-olive path with a ready teaching plant; trade credit run in the sandbox up to the automatic balance, public ledger unchanged', async () => {
    const pub0 = await publicSnapshot();
    const s = await call('POST', '/api/v1/tutorial/sessions', { path: 'C' });
    expect(s.statusCode, s.body).toBe(201);
    const fac = (await tut('GET', '/api/v1/facilities')).json().facilities as Array<{ id: string; status: string; machines: Array<{ code: string }> }>;
    const plant = fac.find((f) => f.machines?.some((m) => m.code === 'calibrator'))!;
    expect(plant.status).toBe('operational');
    const view = (await tut('GET', '/api/v1/farmers')).json();
    expect(view.roster.size).toBe(4);
    const f = view.farmers.find((x: { roster: { member: boolean; renewed: boolean }; table: { slot: string }; tableKg: number }) => x.roster.member && x.roster.renewed && x.table.slot === 'free' && x.tableKg > 0);
    const q = (await tut('POST', '/api/v1/farmers/quote', { facilityId: plant.id, terms: 'credit', items: [{ farmerId: f.id, categories: 'table' }] })).json();
    expect(q.blocks).toEqual([]);
    const b = await tut('POST', `/api/v1/farmers/${f.id}/bookings`, { facilityId: plant.id, categories: 'table', terms: 'credit' });
    expect(b.statusCode, b.body).toBe(201);
    // Consegna del sabato, poi saldo automatico: tutto col clock del sandbox, a passi.
    for (let k = 0; k < 6; k++) {
      const st = (await call('GET', '/api/v1/tutorial')).json();
      if (st.lessons.find((l: { id: string }) => l.id === 'C01').status === 'completed' && (await tut('GET', '/api/v1/conferments')).json().payables.every((p: { status: string }) => p.status === 'paid')) break;
      await call('POST', '/api/v1/tutorial/advance', { mode: 'next_event' });
    }
    const sched = (await tut('GET', '/api/v1/conferments')).json();
    expect(sched.payables.length).toBeGreaterThan(0);
    expect(sched.payables.every((p: { status: string }) => p.status === 'paid')).toBe(true);
    const st = (await call('GET', '/api/v1/tutorial')).json();
    expect(st.lessons.find((l: { id: string }) => l.id === 'C01').status).toBe('completed');
    expect(st.lessons.find((l: { id: string }) => l.id === 'D07').status).toBe('pending'); // percorso D non attivo: si verifica solo il percorso in corso
    const tutorialCompany = (await tut('GET', '/api/v1/me')).json().company.id;
    expect((await reconcile(pool, tutorialCompany)).ok).toBe(true);
    expect(await publicSnapshot()).toEqual(pub0);
    expect(await many(pool, `SELECT 1 FROM scheduled_events WHERE status = 'dead'`)).toHaveLength(0);
  });

  it('path B: teaching oil mill ready at the start, oil farmers in the roster', async () => {
    const s = await call('POST', '/api/v1/tutorial/sessions', { path: 'B' });
    expect(s.statusCode, s.body).toBe(201);
    const fac = (await tut('GET', '/api/v1/facilities')).json().facilities as Array<{ status: string; machines: Array<{ code: string; state?: string }> }>;
    const mill = fac.find((f) => f.machines?.some((m) => m.code === 'micro_mill'))!;
    expect(mill.status).toBe('operational');
    expect(mill.machines.map((m) => m.code)).toEqual(expect.arrayContaining(['micro_mill', 'oil_silo']));
    expect((await tut('GET', '/api/v1/farmers')).json().roster.size).toBe(4);
    await call('POST', '/api/v1/tutorial/close');
  });

  it('M21b/c: «Mostra calcolo» recomputed from the catalog (§11.3–11.6 seeds), D01 completes on a real purchase, contextual guide', async () => {
    const st = (await call('GET', '/api/v1/tutorial')).json();
    const calc = (id: string) => st.lessons.find((l: { id: string }) => l.id === id).calc as { rows: Array<{ label: string; value: string }> };
    const v = (id: string, label: string) => calc(id).rows.find((r) => r.label.startsWith(label))!.value;
    expect(v('C02', 'Fattura «entrambe»')).toBe('€ 5.058,00');
    expect(v('C02', 'Fattura «solo mensa»')).toBe('€ 4.590,00');
    expect(v('C02', 'Crivellatura propria')).toBe('€ 60,00');
    expect(v('B04', 'Olio')).toBe('207,65 L');
    expect(v('C06', 'Base matura necessaria')).toBe('510,204 kg');
    expect(v('A04', 'Nuova uscita di cassa')).toBe('€ 35,00');
    expect(v('D07', 'Anticipo al sabato')).toBe('€ 3.000,00');
    expect(st.lessons.find((l: { id: string }) => l.id === 'A01').calc).toBeNull();
    // D01 si completa solo con un acquisto reale di packaging nel sandbox.
    expect((await call('POST', '/api/v1/tutorial/sessions', { path: 'D' })).statusCode).toBe(201);
    const fac = (await tut('GET', '/api/v1/facilities')).json().facilities as Array<{ id: string; machines: Array<{ code: string }> }>;
    const plant = fac.find((f) => f.machines?.some((m) => m.code === 'calibrator'))!;
    expect((await call('POST', '/api/v1/tutorial/lessons/D01/complete')).statusCode).toBe(422);
    const bench = await tut('POST', `/api/v1/facilities/${plant.id}/machines`, { machineCode: 'manual_bulk_station', size: 'M' });
    expect(bench.statusCode, bench.body).toBe(201);
    const cat = (await tut('GET', '/api/v1/catalog/industry')).json();
    const bucket = cat.packaging.find((p: { name: string }) => /secchiello/i.test(p.name));
    const buy = await tut('POST', `/api/v1/facilities/${plant.id}/packaging`, { code: bucket.code, units: 20 });
    expect(buy.statusCode, buy.body).toBe(201);
    const after = (await call('GET', '/api/v1/tutorial')).json();
    expect(after.lessons.find((l: { id: string }) => l.id === 'D01').status).toBe('completed');
    // Guida contestuale: nel sandbox legge lo stato del sandbox; nel pubblico quello pubblico. Non avvia nulla.
    const g = (await tut('GET', '/api/v1/guide')).json().items as Array<{ id: string; screen: string }>;
    expect(Array.isArray(g)).toBe(true);
    const other = await registerAndLogin(built.app, 'Nuovo');
    const own = await built.app.inject({ method: 'POST', url: '/api/v1/companies', headers: auth(other.token, { 'idempotency-key': 'nuovo-company-1' }), payload: { name: 'Olive Nuove', regionCode: 'sicilia' } });
    expect(own.statusCode).toBe(201);
    const pub = (await built.app.inject({ method: 'GET', url: '/api/v1/guide', headers: auth(other.token) })).json().items as Array<{ id: string; screen: string }>;
    expect(pub.find((x) => x.id === 'tutorial')).toMatchObject({ screen: 'tutorial' });
  });

  it('expired sessions are closed by the worker: world closed, pending events cancelled, scope refused', async () => {
    const st = (await call('GET', '/api/v1/tutorial')).json();
    await pool.query(`UPDATE tutorial_sessions SET expires_at = $2 WHERE id = $1`, [st.session.id, new Date(clock.now().getTime() - 1000)]);
    expect(await closeExpiredTutorials(pool, clock.now())).toBe(1);
    expect((await one<{ status: string }>(pool, 'SELECT status FROM worlds WHERE id = $1', [st.session.worldId])).status).toBe('closed');
    expect((await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM scheduled_events WHERE world_id = $1 AND status = 'pending'`, [st.session.worldId])).n).toBe(0);
    expect((await call('GET', '/api/v1/tutorial')).json().session).toBeNull();
    expect((await tut('GET', '/api/v1/me')).statusCode).toBe(404);
  });

  it('§11.7 encyclopedia: entries generated from the running catalog, searchable by synonyms', async () => {
    const all = (await call('GET', '/api/v1/encyclopedia')).json();
    expect(all.entries.length).toBeGreaterThan(10);
    const sv = (await call('GET', `/api/v1/encyclopedia?q=${encodeURIComponent('sivigliana')}`)).json().entries;
    expect(sv.map((e: { id: string }) => e.id)).toContain('process:treatment_sv');
    const cr = (await call('GET', `/api/v1/encyclopedia?q=calibratura`)).json().entries[0];
    expect(cr).toMatchObject({ id: 'process:calibration', recipeVersion: all.recipeVersion });
    expect(cr.relatedLessons).toContain('C02');
    expect((await call('GET', `/api/v1/encyclopedia?q=sottocrivello`)).json().entries.map((e: { id: string }) => e.id)).toContain('concept:sottocrivello');
  });
});
