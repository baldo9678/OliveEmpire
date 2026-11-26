import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  claimNext, drainDue, executeClaimed, many, scheduleEvent, seasonHandlers, withTx,
  type HandlerRegistry, type Pool,
} from '@olive/database';
import { Worker } from '@olive/worker';
import { freshDatabase, testClock } from './helpers';

let pool: Pool | undefined;
let worldId: string;
let epoch: Date;

const WEEK = 604_800_000;

async function setup(epochIso = '2026-11-02T00:00:00.000Z') {
  if (pool) await pool.end();
  // Mondo senza catene periodiche: qui si verifica solo la semantica dello scheduler.
  ({ pool, worldId, epoch } = await freshDatabase(epochIso, { recurring: false }));
}
afterAll(async () => pool?.end());

const seasons = () =>
  many<{ season_no: number; status: string }>(pool!, 'SELECT season_no, status FROM seasons WHERE world_id=$1 ORDER BY season_no', [worldId]);
const outboxTypes = () =>
  many<{ type: string; aggregate_id: string }>(pool!, `SELECT type, aggregate_id FROM outbox WHERE aggregate_type='season' ORDER BY seq`);

describe('persistent scheduler (§3, §21)', () => {
  beforeEach(async () => setup());

  it('replays a 3-week backlog in chronological order with logical clock, exactly once', async () => {
    const now = new Date(epoch.getTime() + 3 * WEEK + 3600_000); // annata 4 in corso
    const r = await drainDue(pool!, seasonHandlers, { workerId: 'w1', now, leaseSeconds: 30 });
    expect(r.results.completed).toBe(6); // close1, open2, close2, open3, close3, open4
    expect(await seasons()).toEqual([
      { season_no: 1, status: 'closed' }, { season_no: 2, status: 'closed' },
      { season_no: 3, status: 'closed' }, { season_no: 4, status: 'open' },
    ]);
    const seq = (await outboxTypes()).map((o) => `${o.type}:${o.aggregate_id.split(':')[1]}`);
    expect(seq).toEqual(['SEASON_OPENED:1', 'SEASON_CLOSED:1', 'SEASON_OPENED:2', 'SEASON_CLOSED:2',
      'SEASON_OPENED:3', 'SEASON_CLOSED:3', 'SEASON_OPENED:4']);
    // Gli istanti registrati sono logici (confini esatti), non il wall clock del worker.
    const times = await many<{ season_no: number; opened_at: Date; closed_at: Date | null }>(pool!,
      'SELECT season_no, opened_at, closed_at FROM seasons WHERE world_id=$1 ORDER BY season_no', [worldId]);
    for (const t of times) {
      expect(new Date(t.opened_at).getTime()).toBe(epoch.getTime() + (t.season_no - 1) * WEEK);
      if (t.closed_at) expect(new Date(t.closed_at).getTime()).toBe(epoch.getTime() + t.season_no * WEEK);
    }
    const macro = await many<{ season_no: number }>(pool!, 'SELECT season_no FROM macro_states WHERE world_id=$1 ORDER BY 1', [worldId]);
    expect(macro.map((m) => m.season_no)).toEqual([1, 2, 3, 4]);
    // Seconda passata: nulla da fare, nessuna duplicazione.
    const again = await drainDue(pool!, seasonHandlers, { workerId: 'w1', now, leaseSeconds: 30 });
    expect(again.processed).toBe(0);
    const pending = await many<{ type: string; execute_at: Date }>(pool!, `SELECT type, execute_at FROM scheduled_events WHERE status='pending'`);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.type).toBe('SEASON_CLOSE');
    expect(new Date(pending[0]!.execute_at).getTime()).toBe(epoch.getTime() + 4 * WEEK);
  });

  it('does not run future events', async () => {
    const r = await drainDue(pool!, seasonHandlers, { workerId: 'w1', now: new Date(epoch.getTime() + WEEK - 1), leaseSeconds: 30 });
    expect(r.processed).toBe(0);
    expect(await seasons()).toEqual([{ season_no: 1, status: 'open' }]);
  });

  it('worker crash: expired lease is reclaimed by another worker; the crashed worker cannot complete later', async () => {
    const t = new Date(epoch.getTime() + WEEK + 10_000);
    const claimedByA = await claimNext(pool!, { workerId: 'crashing-A', now: t, leaseSeconds: 30 });
    expect(claimedByA?.type).toBe('SEASON_CLOSE');
    // A "muore" senza eseguire. B prima della scadenza del lease non può prenderlo.
    const early = await drainDue(pool!, seasonHandlers, { workerId: 'B', now: new Date(t.getTime() + 10_000), leaseSeconds: 30 });
    expect(early.processed).toBe(0);
    // Dopo la scadenza del lease B lo recupera ed esegue tutta la catena.
    const late = await drainDue(pool!, seasonHandlers, { workerId: 'B', now: new Date(t.getTime() + 60_000), leaseSeconds: 30 });
    expect(late.results.completed).toBe(2);
    // A si "risveglia" e tenta di completare: lease perso, nessun effetto.
    const zombie = await executeClaimed(pool!, claimedByA!, seasonHandlers, { workerId: 'crashing-A', now: new Date(t.getTime() + 61_000) });
    expect(zombie).toBe('lease_lost');
    expect(await seasons()).toEqual([{ season_no: 1, status: 'closed' }, { season_no: 2, status: 'open' }]);
    const attempts = await many<{ attempts: number }>(pool!, `SELECT attempts FROM scheduled_events WHERE idempotency_key='season-close:1'`);
    expect(attempts[0]!.attempts).toBe(2);
  });

  it('failing handler: retries with backoff without moving execute_at, then dead-letter', async () => {
    const at = new Date(epoch.getTime() + 3600_000);
    await withTx(pool!, (tx) => scheduleEvent(tx, { worldId, type: 'AGRICULTURE_UPDATE', executeAt: at, idempotencyKey: 'fail-me', maxAttempts: 3 }));
    const handlers: HandlerRegistry = { ...seasonHandlers, AGRICULTURE_UPDATE: async () => { throw new Error('boom'); } };
    let now = new Date(at.getTime() + 1000);
    const statuses: string[] = [];
    for (let i = 0; i < 3; i++) {
      await drainDue(pool!, handlers, { workerId: 'w', now, leaseSeconds: 30 });
      const [ev] = await many<{ status: string; attempts: number; execute_at: Date }>(pool!,
        `SELECT status, attempts, execute_at FROM scheduled_events WHERE idempotency_key='fail-me'`);
      statuses.push(`${ev!.status}:${ev!.attempts}`);
      expect(new Date(ev!.execute_at).getTime()).toBe(at.getTime());
      now = new Date(now.getTime() + 600_000); // oltre il backoff
    }
    expect(statuses).toEqual(['pending:1', 'pending:2', 'dead:3']);
    const failures = await many(pool!, `SELECT 1 FROM scheduler_failures f JOIN scheduled_events e ON e.id=f.event_id WHERE e.idempotency_key='fail-me'`);
    expect(failures).toHaveLength(3);
    const dl = await many(pool!, `SELECT 1 FROM outbox WHERE type='SCHEDULER_DEAD_LETTER'`);
    expect(dl).toHaveLength(1);
  });

  it('season boundary is a barrier: earlier events first, later events only after the new season opens', async () => {
    const boundary = new Date(epoch.getTime() + WEEK);
    const order: string[] = [];
    const handlers: HandlerRegistry = {
      SEASON_CLOSE: async (c) => { order.push('close'); await seasonHandlers.SEASON_CLOSE!(c); },
      SEASON_OPEN: async (c) => { order.push('open'); await seasonHandlers.SEASON_OPEN!(c); },
      AGRICULTURE_UPDATE: async (c) => { order.push(`agri:${c.event.payload.tag}`); },
      OPERATION_OUTPUT_TICK: async (c) => { order.push(`tick:${c.event.payload.tag}`); },
    };
    await withTx(pool!, async (tx) => {
      await scheduleEvent(tx, { worldId, type: 'AGRICULTURE_UPDATE', executeAt: new Date(boundary.getTime() + 1000), payload: { tag: 'after' }, idempotencyKey: 'a-after' });
      await scheduleEvent(tx, { worldId, type: 'AGRICULTURE_UPDATE', executeAt: new Date(boundary.getTime() - 1000), payload: { tag: 'before' }, idempotencyKey: 'a-before' });
      // Stessa execute_at della chiusura: l'output dell'ultimo intervallo viene prima (priorità 100 < 200).
      await scheduleEvent(tx, { worldId, type: 'OPERATION_OUTPUT_TICK', executeAt: boundary, payload: { tag: 'same' }, idempotencyKey: 't-same' });
    });
    await drainDue(pool!, handlers, { workerId: 'w', now: new Date(boundary.getTime() + 5000), leaseSeconds: 30 });
    expect(order).toEqual(['agri:before', 'tick:same', 'close', 'open', 'agri:after']);
  });

  it('two workers draining concurrently process each season event exactly once', async () => {
    const now = new Date(epoch.getTime() + 5 * WEEK + 1);
    const [a, b] = await Promise.all([
      drainDue(pool!, seasonHandlers, { workerId: 'A', now, leaseSeconds: 30 }),
      drainDue(pool!, seasonHandlers, { workerId: 'B', now, leaseSeconds: 30 }),
    ]);
    expect(a.results.completed + b.results.completed).toBe(10);
    expect((await seasons()).map((s) => `${s.season_no}:${s.status}`)).toEqual(['1:closed', '2:closed', '3:closed', '4:closed', '5:closed', '6:open']);
    const dup = await many(pool!, `SELECT type, aggregate_id FROM outbox GROUP BY 1,2 HAVING count(*) > 1`);
    expect(dup).toEqual([]);
  });

  it('Worker restart: stop and start a new instance, state continues without duplicates', async () => {
    const clock = testClock(new Date(epoch.getTime() + WEEK + 1));
    const w1 = new Worker({ pool: pool!, clock, workerId: 'restart-1', pollMs: 10, leaseSeconds: 30 });
    // Il worker garantisce anche le catene periodiche: si verifica lo stato, non il conteggio eventi.
    expect(await w1.runOnce()).toBeGreaterThanOrEqual(2);
    expect((await seasons()).map((s) => s.season_no)).toEqual([1, 2]);
    await w1.stop();
    clock.advanceSeconds(604_800);
    const w2 = new Worker({ pool: pool!, clock, workerId: 'restart-2', pollMs: 10, leaseSeconds: 30 });
    w2.start();
    // Una settimana di arretrato include ora anche NPC e commesse (M4): si attende la chiusura, con un limite.
    for (let t = 0; t < 900 && (await seasons()).length < 3; t++) await new Promise((r) => setTimeout(r, 100));
    await w2.stop();
    expect((await seasons()).map((s) => s.season_no)).toEqual([1, 2, 3]);
  }, 120_000);
});

describe('world epoch constraint', () => {
  it('rejects a non-Monday epoch at the database level', async () => {
    await setup();
    const bv = await many<{ id: string }>(pool!, 'SELECT id FROM balance_versions LIMIT 1');
    await expect(pool!.query(
      `INSERT INTO worlds(name, epoch_at, tax_rate, balance_version_id, seed) VALUES ('bad', '2026-11-24T00:00:00Z', 0.25, $1, 's')`,
      [bv[0]!.id],
    )).rejects.toThrow(/worlds_epoch_monday_utc/);
  });
});
