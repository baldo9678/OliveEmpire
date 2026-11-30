import { randomUUID } from 'node:crypto';
import { CODE_ENGINE_VERSION } from '../guards';
import { DomainError } from '@olive/shared';
import { isValidEpoch, seasonAt } from '@olive/simulation';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../db';
import { ensureWorld } from '../seed';
import { createInitialCompany } from './companies';
import { buyDrums } from './containers';
import { categoryKg, ensureFarmerSeason, ensureFarmers } from './farmers';
import { buildFacility, installMachine } from './industry';
import { drainDue, type HandlerRegistry } from './scheduler';
import { LESSONS, TUTORIAL_PATHS, TUTORIAL_VERSION, fillFacts, lessonCalc, lessonFacts, type LessonCheck, type TutorialPath } from './tutorial-content';

/**
 * v3.5.1 §11 (M21a) — motore del tutorial. Ogni sessione ha un proprio mondo (worlds.kind = 'tutorial'):
 * stesso motore, stessi servizi, stesso scheduler, ma clock virtuale salvato nella sessione e avanzato solo
 * dal giocatore. Il worker pubblico esclude i mondi tutorial e il drain del tutorial tocca solo il suo
 * mondo: nessuna scrittura su ledger, scorte, NPC, scheduler, prezzi o classifiche del mondo pubblico.
 * Nessuna ricompensa economica: l'avanzamento è solo didattico (completata / saltata).
 */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const STEP = 6 * HOUR;
/** Durata reale di una sessione prima della scadenza (poi si riparte con una nuova). */
const SESSION_DAYS = 14;

interface SessionRow { id: string; user_id: string; world_id: string; company_id: string | null; path: TutorialPath; definition_version: string; seed: string;
  virtual_now: Date; status: string; created_at: Date; expires_at: Date }

/** Lunedì 00:00 UTC della settimana dell'istante (epoch valida per un mondo). */
const mondayOf = (d: Date) => {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x;
};

export async function activeTutorial(q: Queryable, userId: string, realNow: Date): Promise<SessionRow | null> {
  const s = await maybeOne<SessionRow>(q, `SELECT * FROM tutorial_sessions WHERE user_id = $1 AND status = 'active'`, [userId]);
  if (!s) return null;
  if (new Date(s.expires_at).getTime() <= realNow.getTime()) return null;
  return s;
}

/**
 * Chiusura delle sessioni scadute (worker, ogni minuto): mondo chiuso ed eventi in attesa annullati, così un
 * sandbox abbandonato non resta con catene di eventi. I dati restano per audit; nessun effetto pubblico.
 */
export async function closeExpiredTutorials(pool: pg.Pool, realNow: Date, engineVersion: string = CODE_ENGINE_VERSION) {
  return withTx(pool, async (tx) => {
    const s = await many<{ id: string; world_id: string }>(tx, `UPDATE tutorial_sessions SET status = 'closed', closed_at = $1
      WHERE status = 'active' AND expires_at <= $1
        AND world_id IN (SELECT id FROM worlds WHERE engine_version = $2) RETURNING id, world_id`, [realNow, engineVersion]);
    for (const x of s) {
      await tx.query(`UPDATE worlds SET status = 'closed' WHERE id = $1 AND kind = 'tutorial'`, [x.world_id]);
      await tx.query(`UPDATE scheduled_events SET status = 'cancelled' WHERE world_id = $1 AND status = 'pending'`, [x.world_id]);
    }
    return s.length;
  });
}

/** Chiude la sessione attiva e il suo mondo (nessun effetto sul mondo pubblico, progressi conservati). */
export async function closeTutorial(pool: pg.Pool, userId: string, realNow: Date) {
  return withTx(pool, async (tx) => {
    const s = await maybeOne<SessionRow>(tx, `SELECT * FROM tutorial_sessions WHERE user_id = $1 AND status = 'active' FOR UPDATE`, [userId]);
    if (!s) return { closed: false };
    await tx.query(`UPDATE tutorial_sessions SET status = 'closed', closed_at = $2 WHERE id = $1`, [s.id, realNow]);
    await tx.query(`UPDATE worlds SET status = 'closed' WHERE id = $1 AND kind = 'tutorial'`, [s.world_id]);
    await tx.query(`UPDATE scheduled_events SET status = 'cancelled' WHERE world_id = $1 AND status = 'pending'`, [s.world_id]);
    return { closed: true };
  });
}

/**
 * Nuova sessione (o replay da zero) per un percorso: mondo isolato all'istante didattico del percorso,
 * azienda con la dotazione iniziale reale (10 ha + magazzino) e, per frantoio e mensa, uno stabilimento
 * didattico già operativo con le macchine del percorso (cantiere istantaneo solo nel sandbox).
 */
export async function startTutorial(pool: pg.Pool, handlers: HandlerRegistry, i: { userId: string; path: TutorialPath; restart?: boolean; realNow: Date }) {
  if (!TUTORIAL_PATHS[i.path]) throw new DomainError('VALIDATION_ERROR', 'Percorso inesistente');
  await closeTutorial(pool, i.userId, i.realNow);
  if (i.restart) {
    await pool.query(`DELETE FROM tutorial_progress WHERE user_id = $1 AND definition_version = $2 AND lesson_id = ANY($3::text[])`,
      [i.userId, TUTORIAL_VERSION, LESSONS.filter((l) => l.path === i.path).map((l) => l.id)]);
  }
  const id = randomUUID();
  const epoch = mondayOf(new Date(i.realNow.getTime() - 7 * DAY));
  if (!isValidEpoch(epoch)) throw new Error('epoch del tutorial non valida');
  const start = new Date(epoch.getTime() + Math.round(TUTORIAL_PATHS[i.path].startDay * DAY));
  const worldId = await ensureWorld(pool, { name: `Tutorial ${id}`, epochAt: epoch, seed: `tutorial-${id}`, clockMode: 'virtual', now: start,
    kind: 'tutorial', ownerUserId: i.userId, regionCodes: ['sicilia'] });
  const company = await withTx(pool, async (tx) => {
    const c = await createInitialCompany(tx, { worldId, userId: i.userId, name: 'Azienda didattica', regionCode: 'sicilia', now: start });
    await tx.query(`INSERT INTO tutorial_sessions(id, user_id, world_id, company_id, path, definition_version, seed, virtual_now, status, created_at, expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,$10)`, [id, i.userId, worldId, c.id, i.path, TUTORIAL_VERSION, `tutorial-${id}`, start, i.realNow,
      new Date(i.realNow.getTime() + SESSION_DAYS * DAY)]);
    return c;
  });
  if (i.path !== 'A') await seedPlant(pool, handlers, { worldId, companyId: company.id, at: start, path: i.path });
  // Primo passaggio dello scheduler all'istante iniziale (annata aperta, prezzi, NPC).
  await drainDue(pool, handlers, { workerId: `tutorial:${id}`, now: start, leaseSeconds: 600, maxEvents: 50_000, worldId });
  return { sessionId: id, worldId, companyId: company.id, virtualNow: start.toISOString() };
}

/** Stabilimento didattico del percorso B/C/D, con i servizi reali; poi cantiere e installazioni completati subito. */
async function seedPlant(pool: pg.Pool, handlers: HandlerRegistry, i: { worldId: string; companyId: string; at: Date; path: TutorialPath }) {
  const f = await withTx(pool, async (tx) => {
    const fac = await buildFacility(tx, { worldId: i.worldId, companyId: i.companyId, regionCode: 'sicilia', buildingCode: 'food_plant', coveredM2: 200, storageM2: 60,
      name: 'Stabilimento didattico', at: i.at });
    const kit = i.path === 'B' ? [['micro_mill', 'M'], ['oil_silo', 'S']] : [['calibrator', 'S'], ['fiberglass_tank', 'S']];
    for (const [code, size] of kit) await installMachine(tx, { worldId: i.worldId, companyId: i.companyId, facilityId: fac.facilityId, machineCode: code!, size, at: i.at });
    // Cantiere didattico istantaneo: gli eventi di fine cantiere e di fine installazione si anticipano all'istante iniziale.
    await tx.query(`UPDATE scheduled_events SET execute_at = $2, available_at = $2 WHERE world_id = $1 AND company_id = $3 AND type IN ('FACILITY_READY','MACHINE_AVAILABLE')
      AND status = 'pending'`, [i.worldId, i.at, i.companyId]);
    return fac;
  });
  await drainDue(pool, handlers, { workerId: 'tutorial-seed', now: i.at, leaseSeconds: 600, maxEvents: 50_000, worldId: i.worldId });
  if (i.path !== 'B') await withTx(pool, (tx) => buyDrums(tx, { worldId: i.worldId, companyId: i.companyId, facilityId: f.facilityId, nominal: 220, count: 8, at: i.at }));
  // Rosa didattica: gli agricoltori più piccoli della zona, così le consegne entrano nel magazzino didattico.
  await withTx(pool, async (tx) => {
    await ensureFarmers(tx, i.worldId);
    const season = Math.max(1, seasonAt(new Date((await one<{ e: Date }>(tx, 'SELECT epoch_at AS e FROM worlds WHERE id = $1', [i.worldId])).e), i.at).seasonNo);
    const farmers = await many<Parameters<typeof ensureFarmerSeason>[1]>(tx, `SELECT f.* FROM farmer_npcs f JOIN regions r ON r.id = f.region_id
      WHERE f.world_id = $1 AND r.code = 'sicilia'`, [i.worldId]);
    const sized = [];
    for (const fm of farmers) {
      const k = categoryKg(await ensureFarmerSeason(tx, fm, season));
      sized.push({ id: fm.id, kg: k.table + k.oil, table: k.table });
    }
    const pick = sized.filter((x) => x.kg > 0 && (i.path === 'B' || x.table > 0)).sort((a, b) => a.kg - b.kg).slice(0, 4);
    for (const p of pick) {
      await tx.query(`INSERT INTO supplier_relationships(company_id, farmer_id, world_id, since_season, renewed_season, origin, created_at)
        VALUES ($1,$2,$3,$4,$4,'initial',$5) ON CONFLICT DO NOTHING`, [i.companyId, p.id, i.worldId, season, i.at]);
      // v3.5.3 §1: nel sandbox gli agricoltori didattici sono la rete personale (esclusiva) dell'azienda didattica.
      await tx.query('UPDATE farmer_npcs SET owner_company_id = $2 WHERE id = $1', [p.id, i.companyId]);
    }
    await tx.query('UPDATE companies SET farmer_roster_seeded = true, farmer_network_seeded = true WHERE id = $1', [i.companyId]);
  });
}

/**
 * Avanza il clock del sandbox con lo scheduler reale, a passi di 6 ore, solo sugli eventi del mondo tutorial.
 * Modalità: minuti espliciti, prossimo evento dell'azienda (fine lavorazione, consegna, saldo, contenitore) o
 * inizio della fase successiva. Il tempo equivalente nel mondo pubblico non cambia.
 */
export async function advanceTutorial(pool: pg.Pool, handlers: HandlerRegistry, i: { userId: string; minutes?: number; mode?: 'next_event' | 'next_phase'; realNow: Date }) {
  const s = await activeTutorial(pool, i.userId, i.realNow);
  if (!s) throw new DomainError('NOT_FOUND', 'Nessun tutorial attivo: avvia un percorso');
  const lock = await one<{ ok: boolean }>(pool, 'SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`tutorial:${s.id}`]);
  if (!lock.ok) throw new DomainError('RESOURCE_BUSY', 'Il tutorial sta già avanzando: attendi');
  try {
    const from = new Date(s.virtual_now);
    const target = await targetOf(pool, s, from, i);
    let t = from.getTime(); let processed = 0;
    while (t < target.getTime()) {
      t = Math.min(target.getTime(), t + STEP);
      const r = await drainDue(pool, handlers, { workerId: `tutorial:${s.id}`, now: new Date(t), leaseSeconds: 600, maxEvents: 100_000, worldId: s.world_id });
      processed += r.processed;
      await pool.query('UPDATE tutorial_sessions SET virtual_now = $2 WHERE id = $1', [s.id, new Date(t)]);
    }
    return { from: from.toISOString(), to: new Date(t).toISOString(), events: processed };
  } finally {
    await pool.query('SELECT pg_advisory_unlock(hashtext($1))', [`tutorial:${s.id}`]);
  }
}

async function targetOf(q: Queryable, s: SessionRow, from: Date, i: { minutes?: number; mode?: 'next_event' | 'next_phase' }) {
  const max = from.getTime() + 3 * DAY; // un passo non supera tre giorni di gioco
  const epoch = new Date((await one<{ e: Date }>(q, 'SELECT epoch_at AS e FROM worlds WHERE id = $1', [s.world_id])).e).getTime();
  const nextPhase = epoch + (Math.floor((from.getTime() - epoch) / DAY) + 1) * DAY;
  if (i.minutes) {
    if (!(i.minutes >= 1 && i.minutes <= 3 * 24 * 60)) throw new DomainError('VALIDATION_ERROR', 'Da 1 minuto a 3 giorni per passo');
    return new Date(from.getTime() + Math.round(i.minutes) * 60_000);
  }
  if (i.mode === 'next_event') {
    const r = await one<{ t: Date | null }>(q, `SELECT min(t) AS t FROM (
        SELECT expected_end_at AS t FROM operations WHERE company_id = $1 AND status IN ('running','queued') AND expected_end_at > $2
        UNION ALL SELECT deliver_at FROM conferment_bookings WHERE company_id = $1 AND status = 'booked' AND deliver_at > $2
        UNION ALL SELECT due_at FROM supplier_payables WHERE company_id = $1 AND status <> 'paid' AND due_at > $2
        UNION ALL SELECT j.ends_at FROM container_jobs j JOIN operations o ON o.id = j.operation_id WHERE o.company_id = $1 AND j.status = 'running' AND j.ends_at > $2
      ) x`, [s.company_id, from]);
    const t = r.t ? new Date(r.t).getTime() + 60_000 : nextPhase;
    return new Date(Math.min(max, t));
  }
  return new Date(Math.min(max, nextPhase));
}

/** Verifica (idempotente) delle lezioni che richiedono un esito effettivo nel sandbox. */
async function checkLesson(q: Queryable, s: SessionRow, c: LessonCheck): Promise<boolean> {
  const co = s.company_id;
  switch (c.kind) {
    case 'observe': return false;
    case 'operation': {
      const r = await maybeOne(q, `SELECT 1 FROM operations WHERE company_id = $1 AND type = ANY($2::text[]) AND status ${c.status === 'completed' ? `= 'completed'` : `<> 'cancelled'`} LIMIT 1`,
        [co, c.types]);
      return !!r;
    }
    case 'booking': return !!(await maybeOne(q, `SELECT 1 FROM conferment_bookings WHERE company_id = $1 AND ($2::text IS NULL OR category = $2)
      AND status = ${c.delivered ? `'delivered'` : `ANY(ARRAY['booked','delivered'])`} LIMIT 1`, [co, c.category ?? null]));
    case 'production_order': return !!(await maybeOne(q, `SELECT 1 FROM production_orders WHERE company_id = $1 AND status ${c.status === 'completed' ? `= 'completed'` : `<> 'cancelled'`} LIMIT 1`, [co]));
    case 'sale': return !!(await maybeOne(q, `SELECT 1 FROM (SELECT company_id FROM official_market_trades WHERE company_id = $1 AND side = 'sell'
      UNION ALL SELECT seller_company_id FROM market_trades WHERE seller_company_id = $1
      UNION ALL SELECT company_id FROM invoices WHERE company_id = $1) x LIMIT 1`, [co]));
    case 'payable_paid': return !!(await maybeOne(q, `SELECT 1 FROM supplier_payables WHERE company_id = $1 AND status = 'paid' LIMIT 1`, [co]));
    case 'season_closed': return !!(await maybeOne(q, `SELECT 1 FROM seasons WHERE world_id = $1 AND season_no >= 2 LIMIT 1`, [s.world_id]));
    case 'packaging_purchase': return !!(await maybeOne(q, `SELECT 1 FROM stock_movements WHERE company_id = $1 AND event_id LIKE 'packaging-buy:%' LIMIT 1`, [co]));
    case 'contract_accepted': return !!(await maybeOne(q, `SELECT 1 FROM npc_purchase_orders WHERE seller_company_id = $1 LIMIT 1`, [co]));
    case 'land_purchase': return (await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM land_plots WHERE company_id = $1', [co])).n > 1;
  }
}

async function markProgress(tx: Tx, userId: string, lessonId: string, kind: 'completed' | 'skipped', at: Date, sessionId?: string) {
  if (sessionId) {
    const ins = await tx.query(`INSERT INTO tutorial_events(session_id, event_key, lesson_id, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [sessionId, `${kind}:${lessonId}`, lessonId, at]);
    if (!ins.rowCount) return false; // evento già registrato: nessun doppio avanzamento
  }
  const col = kind === 'completed' ? 'completed_at' : 'skipped_at';
  await tx.query(`INSERT INTO tutorial_progress(user_id, definition_version, lesson_id, ${col}, updated_at) VALUES ($1,$2,$3,$4,$4)
    ON CONFLICT (user_id, definition_version, lesson_id) DO UPDATE SET ${col} = coalesce(tutorial_progress.${col}, EXCLUDED.${col}), updated_at = EXCLUDED.updated_at`,
    [userId, TUTORIAL_VERSION, lessonId, at]);
  return true;
}

/** Stato del tutorial: percorsi, sessione, lezioni con i testi dal catalogo e avanzamento (verifiche idempotenti). */
export async function tutorialStatus(pool: pg.Pool, userId: string, realNow: Date) {
  return withTx(pool, async (tx) => {
    const s = await activeTutorial(tx, userId, realNow);
    if (s) {
      for (const l of LESSONS.filter((x) => x.path === s.path && x.check.kind !== 'observe')) {
        if (await checkLesson(tx, s, l.check)) await markProgress(tx, userId, l.id, 'completed', new Date(s.virtual_now), s.id);
      }
    }
    const prog = await many<{ lesson_id: string; completed_at: Date | null; skipped_at: Date | null }>(tx,
      'SELECT lesson_id, completed_at, skipped_at FROM tutorial_progress WHERE user_id = $1 AND definition_version = $2', [userId, TUTORIAL_VERSION]);
    const facts = lessonFacts();
    const lessons = LESSONS.map((l) => {
      const p = prog.find((x) => x.lesson_id === l.id);
      return { id: l.id, path: l.path, title: l.title, objective: l.objective, screen: l.screen, highlight: l.highlight,
        blocks: { purpose: fillFacts(l.purpose, facts), how: fillFacts(l.how, facts), duration: fillFacts(l.duration, facts), result: fillFacts(l.result, facts) },
        completion: l.check.kind === 'observe' ? 'observe' : 'commit', calc: lessonCalc(l.id),
        status: p?.completed_at ? 'completed' : p?.skipped_at ? 'skipped' : 'pending' };
    });
    let session = null;
    if (s) {
      const epoch = new Date((await one<{ e: Date }>(tx, 'SELECT epoch_at AS e FROM worlds WHERE id = $1', [s.world_id])).e);
      const pos = seasonAt(epoch, new Date(s.virtual_now));
      session = { id: s.id, path: s.path, pathName: TUTORIAL_PATHS[s.path].name, worldId: s.world_id, companyId: s.company_id,
        virtualNow: new Date(s.virtual_now).toISOString(), seasonNo: pos.seasonNo, day: Math.floor(pos.dayFraction), expiresAt: new Date(s.expires_at).toISOString(),
        /** Tempo equivalente nel mondo pubblico: non cambia con l'avanzamento del tutorial. */
        publicNow: realNow.toISOString() };
    }
    const paths = (Object.keys(TUTORIAL_PATHS) as TutorialPath[]).map((p) => ({ code: p, ...TUTORIAL_PATHS[p],
      lessons: lessons.filter((l) => l.path === p).length, done: lessons.filter((l) => l.path === p && l.status !== 'pending').length }));
    return { version: TUTORIAL_VERSION, session, paths, lessons, total: LESSONS.length };
  });
}

/** Completa una lezione di sola lettura (le lezioni con esito effettivo si completano solo dal server). */
export async function completeLesson(pool: pg.Pool, i: { userId: string; lessonId: string; realNow: Date }) {
  const l = LESSONS.find((x) => x.id === i.lessonId);
  if (!l) throw new DomainError('NOT_FOUND', 'Lezione inesistente');
  if (l.check.kind !== 'observe') throw new DomainError('VALIDATION_ERROR', 'Questa lezione si completa con l’esito reale nel tutorial, non con un click');
  const s = await activeTutorial(pool, i.userId, i.realNow);
  return withTx(pool, (tx) => markProgress(tx, i.userId, l.id, 'completed', i.realNow, s?.id)).then((fresh) => ({ completed: true, fresh }));
}

export async function skipLesson(pool: pg.Pool, i: { userId: string; lessonId: string; realNow: Date }) {
  const l = LESSONS.find((x) => x.id === i.lessonId);
  if (!l) throw new DomainError('NOT_FOUND', 'Lezione inesistente');
  const s = await activeTutorial(pool, i.userId, i.realNow);
  return withTx(pool, (tx) => markProgress(tx, i.userId, l.id, 'skipped', i.realNow, s?.id)).then(() => ({ skipped: true }));
}

/** Scope delle richieste in modalità tutorial: mondo e clock del sandbox dell'utente. */
export async function tutorialScope(q: Queryable, userId: string, realNow: Date) {
  const s = await activeTutorial(q, userId, realNow);
  return s ? { worldId: s.world_id, now: new Date(s.virtual_now), sessionId: s.id } : null;
}

export const tutorialHourMs = HOUR;
