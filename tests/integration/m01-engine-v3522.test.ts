import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBalance } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { EVENT_ORDER_V3522, clockModel, effectiveRatePerRealH, industrialShiftHPerDay } from '@olive/simulation/v3522';
import {
  V3522_ENGINE_VERSION, drainDue, many, maybeOne, one, reconcile, registerUser, withTx, v3522, type Pool,
} from '@olive/database';
import { freshDatabase, uniqueEmail } from './helpers';

/**
 * M01 — fondamenta del motore 3.5.22 su PostgreSQL isolato: mondo e snapshot, annate e recupero offline, account
 * e liquidità iniziale, prenotazione risorse/cassa/lotti, invarianti dell'inventario, job con output progressivo.
 */
const reg = loadBalance();
const clock = clockModel(reg);
const SEASON_MS = clock.seasonSeconds * 1000;
let pool: Pool;
let legacyWorld: string;
let world: string;
let epoch: Date;
let companyId: string;
let userId: string;

/** Tipo di job di prova: registra l'output in una tabella di test (gli effetti reali arrivano con M03/M04). */
const kinds: v3522.JobKindRegistry = {
  test_output: {
    applyOutput: async (tx, job, delta, at) => {
      await tx.query('INSERT INTO m01_test_output(job_id, at, qty) VALUES ($1,$2,$3)', [job.id, at, D(delta).toString()]);
    },
  },
};
const handlers = () => v3522.handlersV3522(kinds);
const drain3522 = (now: Date) => drainDue(pool, handlers(), { workerId: 'w3522', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION });

beforeAll(async () => {
  ({ pool, worldId: legacyWorld } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false }));
  await pool.query('CREATE TABLE m01_test_output(job_id uuid, at timestamptz, qty numeric(20,6))');
  epoch = new Date('2026-11-30T00:00:00.000Z');
  world = await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 (test)', epochAt: epoch, seed: 'm01', clockMode: 'virtual' });
  const u = await registerUser(pool, { email: uniqueEmail('m01'), password: 'password-sicura-123', displayName: 'M01', timezone: 'Europe/Rome' }, epoch);
  userId = u.id;
});
afterAll(async () => pool?.end());

describe('M01: mondo 3.5.22 e snapshot del Balance', () => {
  it('mondo sul motore 3.5.22 collegato allo snapshot registrato (stesso hash del file)', async () => {
    const w = await one<{ engine_version: string; version: string; config_hash: string; tax_rate: string }>(pool,
      `SELECT w.engine_version, b.version, b.config_hash, w.tax_rate FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.id = $1`, [world]);
    expect(w).toMatchObject({ engine_version: '3.5.22', version: '3.5.22.10', config_hash: reg.hash });
    expect(D(w.tax_rate).eq(reg.param<number>('finance.tax_rate'))).toBe(true);
    expect(await v3522.createWorldV3522(pool, { name: 'Mondo 3.5.22 (test)', epochAt: epoch, seed: 'm01' })).toBe(world);
  });
  it('annata 1 aperta all\'epoch, chiusura programmata come barriera con priorità §2', async () => {
    const s = await one<{ starts_at: Date; ends_at: Date; status: string }>(pool, 'SELECT starts_at, ends_at, status FROM seasons WHERE world_id = $1 AND season_no = 1', [world]);
    expect(s.status).toBe('open');
    expect(new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()).toBe(SEASON_MS);
    const ev = await one<{ priority: number; is_barrier: boolean; execute_at: Date }>(pool,
      `SELECT priority, is_barrier, execute_at FROM scheduled_events WHERE world_id = $1 AND type = 'SEASON_CLOSE'`, [world]);
    expect(ev).toMatchObject({ priority: EVENT_ORDER_V3522.SEASON_CLOSE, is_barrier: true });
  });
  it('il contesto del mondo legge lo snapshot, non il file: un mondo legacy viene rifiutato', async () => {
    const w = await v3522.loadWorldV3522(pool, world);
    expect(w.reg.hash).toBe(reg.hash);
    await expect(v3522.loadWorldV3522(pool, legacyWorld)).rejects.toThrow(/non appartiene al motore 3\.5\.22/);
  });
});

describe('M01: account minimo e liquidità iniziale (una sola volta)', () => {
  it('azienda unica, piano dei conti v3.5.22, liquidità land.starter_cash in partita doppia', async () => {
    const r = await v3522.createCompanyV3522(pool, { worldId: world, userId, name: 'Azienda 3.5.22', now: epoch,
      starter: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'T' } });
    companyId = r.companyId;
    expect(r.created).toBe(true);
    expect(D(r.starterCash).eq(reg.param<number>('land.starter_cash'))).toBe(true);
    expect(r.starterLand.status).toBe('pending_choice');
    // DEC-012: Nocellara T parte a 15 anni, SKU esistente da 10 ha
    expect(r.starterLand.option?.skus).toEqual(['NOCELLARA-T-15-10']);
    const again = await v3522.createCompanyV3522(pool, { worldId: world, userId, name: 'Azienda 3.5.22', now: epoch });
    expect(again).toMatchObject({ companyId, created: false });
    const cash = await one<{ balance: string }>(pool, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId]);
    expect(D(cash.balance).eq(reg.param<number>('land.starter_cash'))).toBe(true);
    expect((await reconcile(pool, companyId)).ok).toBe(true);
  });
  it('starter fuori catalogo rifiutato; azienda senza regione rifiutata nei mondi legacy', async () => {
    const u2 = await registerUser(pool, { email: uniqueEmail('m01b'), password: 'password-sicura-123', displayName: 'M01b', timezone: 'Europe/Rome' }, epoch);
    await expect(v3522.createCompanyV3522(pool, { worldId: world, userId: u2.id, name: 'X', now: epoch,
      starter: { districtId: 'IT-NOCELLARA-01', cultivar: 'Nocellara', tech: 'S' } })).rejects.toThrow(/non presente nel catalogo/);
    await expect(pool.query(`INSERT INTO companies(world_id, owner_user_id, name, headquarters_region_id, is_initial) VALUES ($1,$2,'Y',NULL,true)`,
      [legacyWorld, u2.id])).rejects.toThrow(/mondo legacy senza regione/);
  });
  it('opzioni starter (DEC-012, MIG-DISC-07): ogni distretto è coperto; SKU esistente con età per tecnologia, oppure concessione dal registro', () => {
    const opts = v3522.starterLandOptions(reg);
    const ha = reg.param<number>('land.starter_ha');
    const ages = reg.param<Record<string, number>>('land.starter_age_by_tech');
    const covered = new Set(opts.map((o) => o.districtId));
    for (const d of reg.document.land.districts) expect(covered.has(d.district_id), d.district_id).toBe(true);
    for (const o of opts) {
      expect(o.ha).toBe(ha);
      expect(o.initialAge).toBe(ages[o.tech]);
      if (o.kind === 'catalog_sku') {
        const c = reg.document.land.catalog.find((x) => x.sku === o.skus[0])!;
        expect([c.cultivar, c.tecnologia, c.ha, c.eta_acquisto]).toEqual([o.cultivar, o.tech, ha, ages[o.tech]]);
      } else {
        expect(o.skus).toEqual([]);
        expect(['Arbequina|S', 'Koroneiki|S']).toContain(`${o.cultivar}|${o.tech}`);
      }
    }
  });
});

describe('M01: prenotazione delle risorse (nessuna sovrapposizione, tutto o niente)', () => {
  const t = (h: number) => new Date(epoch.getTime() + h * 3_600_000);
  it('sovrapposizione rifiutata e intera richiesta annullata; intervalli adiacenti ammessi; idempotenza per fonte', async () => {
    await withTx(pool, (tx) => v3522.bookResources(tx, { worldId: world, companyId, sourceType: 'test', sourceId: 'A',
      resources: [{ resourceKey: 'tractor:T1', from: t(1), to: t(3) }] }));
    await expect(withTx(pool, (tx) => v3522.bookResources(tx, { worldId: world, companyId, sourceType: 'test', sourceId: 'B',
      resources: [{ resourceKey: 'implement:I1', from: t(2), to: t(4) }, { resourceKey: 'tractor:T1', from: t(2), to: t(4) }] }))).rejects.toThrow(/già prenotata/);
    expect((await many(pool, `SELECT 1 FROM resource_bookings WHERE source_id = 'B'`)).length).toBe(0);
    const ids = await withTx(pool, (tx) => v3522.bookResources(tx, { worldId: world, companyId, sourceType: 'test', sourceId: 'C',
      resources: [{ resourceKey: 'tractor:T1', from: t(3), to: t(5) }] }));
    const again = await withTx(pool, (tx) => v3522.bookResources(tx, { worldId: world, companyId, sourceType: 'test', sourceId: 'C',
      resources: [{ resourceKey: 'tractor:T1', from: t(3), to: t(5) }] }));
    expect(again).toEqual(ids);
  });
  it('dopo il rilascio la risorsa torna prenotabile; prenotazioni concorrenti: una sola vince', async () => {
    await withTx(pool, (tx) => v3522.releaseResources(tx, companyId, 'test', 'A'));
    const tries = await Promise.allSettled(['D', 'E', 'F'].map((id) => withTx(pool, (tx) => v3522.bookResources(tx, { worldId: world, companyId,
      sourceType: 'test', sourceId: id, resources: [{ resourceKey: 'tractor:T1', from: t(1), to: t(2) }] }))));
    expect(tries.filter((x) => x.status === 'fulfilled').length).toBe(1);
  });
  it('tabelle del motore 3.5.22 rifiutano righe di mondi legacy', async () => {
    const legacyCompany = await maybeOne<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1 LIMIT 1', [legacyWorld]);
    if (legacyCompany) {
      await expect(pool.query(`INSERT INTO resource_bookings(world_id, company_id, resource_key, period, source_type, source_id)
        VALUES ($1,$2,'x:1',tstzrange(now(), now() + interval '1 hour','[)'),'t','1')`, [legacyWorld, legacyCompany.id])).rejects.toThrow(/solo per mondi del motore 3\.5\.22/);
    }
  });
});

describe('M01: prenotazione di cassa (solo liquidità propria; fido M08 non disponibile)', () => {
  it('prenota entro la cassa propria, rifiuta oltre, idempotente, rilascio', async () => {
    const cash = D(reg.param<number>('land.starter_cash'));
    const id = await withTx(pool, (tx) => v3522.reserveCashV3522(tx, { worldId: world, companyId, sourceType: 'test', sourceId: 'cash-1', amount: cash.div(2).toFixed(2) }));
    expect(await withTx(pool, (tx) => v3522.reserveCashV3522(tx, { worldId: world, companyId, sourceType: 'test', sourceId: 'cash-1', amount: cash.div(2).toFixed(2) }))).toBe(id);
    await expect(withTx(pool, (tx) => v3522.reserveCashV3522(tx, { worldId: world, companyId, sourceType: 'test', sourceId: 'cash-2', amount: cash.div(2).plus('0.01').toFixed(2) })))
      .rejects.toThrow(/insufficiente/);
    await withTx(pool, (tx) => v3522.releaseCashReservation(tx, companyId, 'test', 'cash-1'));
    expect(await withTx(pool, (tx) => v3522.reserveCashV3522(tx, { worldId: world, companyId, sourceType: 'test', sourceId: 'cash-2', amount: cash.toFixed(2) }))).toBeTruthy();
    await withTx(pool, (tx) => v3522.releaseCashReservation(tx, companyId, 'test', 'cash-2'));
  });
});

describe('M01: invarianti dell\'inventario', () => {
  let lotId: string;
  beforeAll(async () => {
    // Fixture di test: ubicazione e lotto acquistato (la creazione reale dei lotti appartiene a M03–M05).
    const loc = await one<{ id: string }>(pool, `INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit)
      VALUES ($1,$2,'facility_warehouse','Fixture M01',100000,'none','kg') RETURNING id`, [world, companyId]);
    ({ id: lotId } = await one<{ id: string }>(pool, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, unit, quantity, book_value,
      quality_score, last_quality_at, decay_per_hour, produced_at) VALUES ($1,$2,$3,'fixture','kg',1000,500,90,$4,0,$4) RETURNING id`, [world, companyId, loc.id, epoch]));
    await pool.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
      VALUES ($1,$2,'fixture-in',$3,'purchase',1000,500,90,$4)`, [world, companyId, lotId, epoch]);
  });
  const reserve = (src: string, q: number) => withTx(pool, (tx) => v3522.reserveLot(tx, { worldId: world, companyId, lotId, sourceType: 'test', sourceId: src, quantity: q }));

  it('riserve sommate nel lotto; oltre il disponibile rifiutato; il DB impedisce riservato > giacenza', async () => {
    await reserve('r1', 600);
    await expect(reserve('r2', 500)).rejects.toThrow(/insufficiente/);
    expect(await reserve('r1', 600)).toBeTruthy(); // idempotente
    await expect(reserve('r1', 300)).rejects.toThrow(/diversa/);
    await expect(pool.query(`INSERT INTO inventory_reservations(world_id, company_id, lot_id, source_type, source_id, quantity) VALUES ($1,$2,$3,'raw','x',500)`,
      [world, companyId, lotId])).rejects.toThrow(/check/i);
    expect((await one<{ reserved_quantity: string }>(pool, 'SELECT reserved_quantity FROM inventory_lots WHERE id = $1', [lotId])).reserved_quantity).toBe('600.000000');
  });
  it('consumo della riserva: movimento immutabile al costo storico, replay idempotente, nessuna quantità negativa', async () => {
    const c = await withTx(pool, (tx) => v3522.consumeReservedLot(tx, { companyId, lotId, sourceType: 'test', sourceId: 'r1', quantity: 400, eventId: 'use-1', at: epoch }));
    expect(c).toEqual({ value: '200.0000', replay: false });
    expect((await withTx(pool, (tx) => v3522.consumeReservedLot(tx, { companyId, lotId, sourceType: 'test', sourceId: 'r1', quantity: 400, eventId: 'use-1', at: epoch }))).replay).toBe(true);
    await expect(withTx(pool, (tx) => v3522.consumeReservedLot(tx, { companyId, lotId, sourceType: 'test', sourceId: 'r1', quantity: 300, eventId: 'use-2', at: epoch }))).rejects.toThrow(/riservata/);
    const lot = await one<{ quantity: string; reserved_quantity: string; book_value: string }>(pool, 'SELECT quantity, reserved_quantity, book_value FROM inventory_lots WHERE id = $1', [lotId]);
    expect(lot).toEqual({ quantity: '600.000000', reserved_quantity: '200.000000', book_value: '300.0000' });
    await expect(pool.query(`UPDATE stock_movements SET quantity = 1 WHERE event_id = 'use-1'`)).rejects.toThrow();
    await expect(pool.query('UPDATE inventory_lots SET quantity = -1 WHERE id = $1', [lotId])).rejects.toThrow(/check/i);
  });
  it('rilascio: riservato torna alla somma delle riserve attive; nessuna violazione', async () => {
    await withTx(pool, (tx) => v3522.releaseLotReservation(tx, companyId, lotId, 'test', 'r1'));
    expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, companyId))).toEqual([]);
    expect((await one<{ reserved_quantity: string }>(pool, 'SELECT reserved_quantity FROM inventory_lots WHERE id = $1', [lotId])).reserved_quantity).toBe('0.000000');
  });
});

describe('M01: job con output progressivo, tick e recupero offline', () => {
  const fr1 = () => reg.param<number>('industry.machines.FR.nominal_capacity[0]');
  const startJob = (key: string, startAt: Date, total: number, machine = 'machine:FR-1') => withTx(pool, (tx) => v3522.startContinuousJob(tx, {
    worldId: world, companyId, kind: 'test_output', startAt, nominalPerWorkH: fr1(), workHPerDay: industrialShiftHPerDay(reg, 'FR', 1),
    totalQty: total, unit: 'kg', idempotencyKey: key, resources: [{ resourceKey: machine }] }, kinds));

  it('ritmo e fine dal registro; risorsa prenotata per tutta la durata; avvio idempotente; tipo ignoto rifiutato', async () => {
    const job = await startJob('job-1', new Date(epoch.getTime() + 3_600_000), 20000);
    const rate = effectiveRatePerRealH(clock, fr1(), industrialShiftHPerDay(reg, 'FR', 1));
    expect(D(job.rate_per_real_h).eq(rate.toDecimalPlaces(10))).toBe(true);
    expect((await startJob('job-1', new Date(epoch.getTime() + 3_600_000), 20000)).id).toBe(job.id);
    await expect(startJob('job-2', new Date(epoch.getTime() + 3_600_000), 1000)).rejects.toThrow(/già prenotata/);
    await expect(withTx(pool, (tx) => v3522.startContinuousJob(tx, { worldId: world, companyId, kind: 'inesistente', startAt: epoch, nominalPerWorkH: 1,
      workHPerDay: 8, totalQty: 1, unit: 'kg', idempotencyKey: 'job-x' }, kinds))).rejects.toThrow(/non disponibile/);
  });

  it('recupero offline: tick in ordine, ultimo parziale, somma = totale esatto, completamento e rilascio risorse; nessun duplicato', async () => {
    const job = await one<v3522.EngineJobRow>(pool, `SELECT * FROM engine_jobs WHERE idempotency_key = 'job-1'`);
    const end = new Date(job.end_at);
    await drain3522(new Date(end.getTime() + 3_600_000));
    const done = await one<v3522.EngineJobRow>(pool, 'SELECT * FROM engine_jobs WHERE id = $1', [job.id]);
    expect(done.status).toBe('completed');
    expect(D(done.produced_qty).eq(job.total_qty)).toBe(true);
    const out = await one<{ s: string; n: number }>(pool, 'SELECT sum(qty)::text AS s, count(*)::int AS n FROM m01_test_output WHERE job_id = $1', [job.id]);
    expect(D(out.s).eq(job.total_qty)).toBe(true);
    const ticks = await many<{ tick_at: Date }>(pool, 'SELECT tick_at FROM engine_job_ticks WHERE job_id = $1 ORDER BY tick_at', [job.id]);
    const tickMs = reg.param<number>('clock.production_tick_min') * 60_000;
    expect(ticks.length).toBe(Math.ceil((end.getTime() - new Date(job.start_at).getTime()) / tickMs));
    expect(new Date(ticks[ticks.length - 1]!.tick_at)).toEqual(end);
    expect((await one<{ state: string }>(pool, `SELECT state FROM resource_bookings WHERE source_type = 'engine_job' AND source_id = $1`, [job.id])).state).toBe('completed');
    // Replay: un nuovo recupero non produce nulla; un tick ripetuto è un no-op.
    await drain3522(new Date(end.getTime() + 7_200_000));
    expect((await one<{ n: number }>(pool, 'SELECT count(*)::int AS n FROM m01_test_output WHERE job_id = $1', [job.id])).n).toBe(out.n);
    expect((await withTx(pool, (tx) => v3522.outputTick(tx, job.id, end, kinds))).replay).toBe(true);
  });

  it('un job attraverso il confine d\'annata: output prima della chiusura, nessun reset, annata successiva aperta', async () => {
    const boundary = new Date(epoch.getTime() + SEASON_MS);
    const start = new Date(boundary.getTime() - 2 * reg.param<number>('clock.production_tick_min') * 60_000); // un tick cade esattamente sul confine
    const job = await startJob('job-cross', start, 40000, 'machine:FR-2');
    const end = new Date(job.end_at);
    expect(end.getTime()).toBeGreaterThan(boundary.getTime());
    await drain3522(new Date(end.getTime() + 60_000));
    const done = await one<v3522.EngineJobRow>(pool, 'SELECT * FROM engine_jobs WHERE id = $1', [job.id]);
    expect(done.status).toBe('completed');
    expect(D(done.produced_qty).eq(40000)).toBe(true);
    const seasons = await many<{ season_no: number; status: string }>(pool, 'SELECT season_no, status FROM seasons WHERE world_id = $1 ORDER BY season_no', [world]);
    expect(seasons.slice(0, 2)).toEqual([{ season_no: 1, status: 'closed' }, { season_no: 2, status: 'open' }]);
    // Ordine §2 allo stesso istante: il tick sul confine è elaborato (transazione) prima della chiusura dell'annata,
    // e la chiusura prima dell'apertura. Si confrontano i timestamp di transazione delle scritture effettive.
    const tickTx = await one<{ created_at: Date }>(pool, 'SELECT created_at FROM engine_job_ticks WHERE job_id = $1 AND tick_at = $2', [job.id, boundary]);
    const closed = await one<{ created_at: Date; seq: string }>(pool, `SELECT created_at, seq FROM outbox WHERE world_id = $1 AND type = 'SEASON_CLOSED' AND aggregate_id = $2`, [world, `${world}:1`]);
    const opened = await one<{ seq: string }>(pool, `SELECT seq FROM outbox WHERE world_id = $1 AND type = 'SEASON_OPENED' AND aggregate_id = $2`, [world, `${world}:2`]);
    expect(new Date(tickTx.created_at).getTime()).toBeLessThan(new Date(closed.created_at).getTime());
    expect(Number(closed.seq)).toBeLessThan(Number(opened.seq));
    const ticksAfter = await many(pool, 'SELECT 1 FROM engine_job_ticks WHERE job_id = $1 AND tick_at > $2', [job.id, boundary]);
    expect(ticksAfter.length).toBeGreaterThan(0);
  });

  it('recupero offline di più annate con clock logico; il worker legacy non tocca il mondo 3.5.22', async () => {
    const legacySeasons = await many(pool, 'SELECT season_no, status FROM seasons WHERE world_id = $1 ORDER BY season_no', [legacyWorld]);
    await drainDue(pool, {}, { workerId: 'legacy', now: new Date(epoch.getTime() + 5 * SEASON_MS), leaseSeconds: 60 });
    expect(await many(pool, 'SELECT season_no, status FROM seasons WHERE world_id = $1 ORDER BY season_no', [legacyWorld])).toEqual(legacySeasons);
    await drain3522(new Date(epoch.getTime() + 3 * SEASON_MS + 3_600_000));
    const seasons = await many<{ season_no: number; status: string; opened_at: Date; closed_at: Date | null }>(pool,
      'SELECT season_no, status, opened_at, closed_at FROM seasons WHERE world_id = $1 ORDER BY season_no', [world]);
    expect(seasons.map((s) => [s.season_no, s.status])).toEqual([[1, 'closed'], [2, 'closed'], [3, 'closed'], [4, 'open']]);
    for (const s of seasons) {
      expect(new Date(s.opened_at).getTime()).toBe(epoch.getTime() + (s.season_no - 1) * SEASON_MS);
      if (s.closed_at) expect(new Date(s.closed_at).getTime()).toBe(epoch.getTime() + s.season_no * SEASON_MS);
    }
    const dead = await many(pool, `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND status = 'dead'`, [world]);
    expect(dead.length).toBe(0);
  });

  it('quadratura contabile e inventario dell\'azienda 3.5.22 a fine test', async () => {
    expect((await reconcile(pool, companyId)).ok).toBe(true);
    expect(await withTx(pool, (tx) => v3522.inventoryInvariantViolations(tx, companyId))).toEqual([]);
  });
});
