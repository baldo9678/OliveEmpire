import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drainDue, many, scheduleEvent, withTx, type HandlerRegistry, type Pool } from '@olive/database';
import { freshDatabase } from './helpers';

/**
 * Riproducibilità del motore (M07-S02, priorità tecnica). Causa individuata: a parità di istante logico e priorità
 * l'ordine di esecuzione degli eventi era deciso dall'UUID casuale; più INVOICE_DUE della stessa azienda allo stesso
 * giorno di saldo, con liquidità insufficiente per tutti, venivano saldati in ordine diverso tra esecuzioni.
 * Correzione (migrazione 0047): parità risolta con la sequenza di programmazione.
 */
let pool: Pool; let worldId: string; let epoch: Date;
beforeAll(async () => { ({ pool, worldId, epoch } = await freshDatabase('2026-11-02T00:00:00.000Z', { recurring: false })); });
afterAll(async () => pool?.end());

describe('M07-S02 — ordine deterministico degli eventi a parità di istante e priorità', () => {
  it('eventi simultanei con la stessa priorità sono eseguiti nell’ordine di programmazione, in ogni ripetizione', async () => {
    for (let rep = 0; rep < 3; rep++) {
      const at = new Date(epoch.getTime() + (rep + 1) * 3_600_000);
      const order: number[] = [];
      const handlers: HandlerRegistry = { TEST_TIE: async ({ event }) => { order.push(Number(event.payload.n)); } };
      // programmati in transazioni separate e anche nella stessa transazione: l'UUID non deve contare
      for (let n = 0; n < 10; n++) await scheduleEvent(pool, { worldId, type: 'TEST_TIE', priority: 150, executeAt: at, payload: { n }, idempotencyKey: `tie:${rep}:${n}` });
      await withTx(pool, async (tx) => { for (let n = 10; n < 20; n++) await scheduleEvent(tx, { worldId, type: 'TEST_TIE', priority: 150, executeAt: at, payload: { n }, idempotencyKey: `tie:${rep}:${n}` }); });
      const r = await drainDue(pool, handlers, { workerId: 'w-tie', now: at, leaseSeconds: 30 });
      expect(r.results.completed).toBe(20);
      expect(order).toEqual([...Array(20).keys()]);
    }
    // sequenza univoca e monotona rispetto alla programmazione
    const seqs = await many<{ seq: string }>(pool, `SELECT seq::text FROM scheduled_events WHERE type = 'TEST_TIE' ORDER BY execute_at, (payload->>'n')::int`);
    const nums = seqs.map((s) => Number(s.seq));
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('priorità e istante restano prioritari rispetto alla sequenza', async () => {
    const at = new Date(epoch.getTime() + 10 * 3_600_000);
    const order: string[] = [];
    const handlers: HandlerRegistry = { TEST_TIE: async ({ event }) => { order.push(String(event.payload.k)); } };
    await scheduleEvent(pool, { worldId, type: 'TEST_TIE', priority: 200, executeAt: at, payload: { k: 'tardo-prio' }, idempotencyKey: 'p:1' });
    await scheduleEvent(pool, { worldId, type: 'TEST_TIE', priority: 100, executeAt: new Date(at.getTime() + 1), payload: { k: 'dopo' }, idempotencyKey: 'p:2' });
    await scheduleEvent(pool, { worldId, type: 'TEST_TIE', priority: 100, executeAt: at, payload: { k: 'prima' }, idempotencyKey: 'p:3' });
    await drainDue(pool, handlers, { workerId: 'w-tie', now: new Date(at.getTime() + 1), leaseSeconds: 30 });
    expect(order).toEqual(['prima', 'tardo-prio', 'dopo']);
  });
});
