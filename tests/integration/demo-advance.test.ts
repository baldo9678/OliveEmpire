import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimNext, drainDue, many, one, requeueOrphanedEvents, seasonHandlers, simulationHandlers, type Pool } from '@olive/database';
import { freshDatabase } from './helpers';

/**
 * Correzione del 26/11/2026 — «la partita non carica lo step successivo» (demo ospitata Render + Neon).
 * 1) Un evento rimasto «in esecuzione» dopo un riavvio (lease a un istante di gioco futuro) fermava le
 *    barriere del mondo: ora torna in coda all'avvio della demo.
 * 2) Le scorte invendute dei fornitori NPC si accumulavano di annata in annata e venivano ripubblicate ogni
 *    3 ore: ogni avanzamento diventava più lento. Ora l'invenduto esce al costo all'apertura dell'annata.
 */
const DAY = 86_400_000;
const handlers = { ...seasonHandlers, ...simulationHandlers };
let pool: Pool; let epoch: Date; let worldId: string;

beforeAll(async () => { ({ pool, epoch, worldId } = await freshDatabase(undefined, { recurring: true })); });
afterAll(async () => { await pool.end(); });

describe('avanzamento della demo', () => {
  it('an event orphaned by a restart is requeued and does not block the price and season barriers', async () => {
    const t1 = new Date(epoch.getTime() + 0.5 * DAY);
    await drainDue(pool, handlers, { workerId: 'demo', now: t1, leaseSeconds: 600, maxEvents: 100_000 });
    // Simula un riavvio a metà elaborazione: un evento preso in carico con lease nel futuro del gioco, mai completato.
    const later = new Date(t1.getTime() + 6 * 3600_000);
    const orphan = await claimNext(pool, { workerId: 'crashed', now: later, leaseSeconds: 24 * 3600 });
    expect(orphan).not.toBeNull();
    const blocked = await drainDue(pool, handlers, { workerId: 'demo', now: new Date(later.getTime() + 12 * 3600_000), leaseSeconds: 600, maxEvents: 100_000 });
    const waiting = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM scheduled_events WHERE is_barrier AND status = 'pending' AND execute_at <= $1`,
      [new Date(later.getTime() + 12 * 3600_000)]);
    expect(Number(waiting.n)).toBeGreaterThan(0); // senza correzione le barriere restano ferme
    expect(blocked.results.dead).toBe(0);
    expect(await requeueOrphanedEvents(pool)).toBe(1);
    await drainDue(pool, handlers, { workerId: 'demo', now: new Date(later.getTime() + 12 * 3600_000), leaseSeconds: 600, maxEvents: 100_000 });
    const after = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM scheduled_events WHERE status IN ('pending','running') AND execute_at <= $1`,
      [new Date(later.getTime() + 12 * 3600_000)]);
    expect(after.n).toBe('0');
  });

  it('NPC suppliers do not pile up unsold stock across seasons: offers and work per NPC decision stay bounded', async () => {
    const perSeason: number[] = [];
    for (let s = 1; s <= 3; s++) {
      await drainDue(pool, handlers, { workerId: 'demo', now: new Date(epoch.getTime() + (s * 7 + 0.1) * DAY), leaseSeconds: 600, maxEvents: 200_000 });
      const lots = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM inventory_lots l JOIN npc_profiles p ON p.company_id = l.company_id
        WHERE p.world_id = $1 AND p.role = 'supplier' AND l.status = 'available'`, [worldId]);
      perSeason.push(Number(lots.n));
    }
    expect(perSeason[2]).toBe(perSeason[0]);
    const stale = await many(pool, `SELECT 1 FROM inventory_lots l JOIN npc_profiles p ON p.company_id = l.company_id
      WHERE p.world_id = $1 AND p.role = 'supplier' AND l.status = 'available' AND l.harvest_season < 4`, [worldId]);
    expect(stale).toHaveLength(0);
    const dead = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM scheduled_events WHERE status = 'dead'`);
    expect(dead.n).toBe('0');
  });
});

describe('aggiornamento del catalogo senza reset (v3.5.1 §1, §12)', () => {
  it('a world on an older catalogue is moved to the current one: references remapped, cash, ledger and stock untouched, idempotent', async () => {
    const { upgradeWorldsToCurrentBalance, reconcile } = await import('@olive/database');
    const c = await one<{ id: string }>(pool, `SELECT id FROM companies WHERE world_id = $1 AND is_npc LIMIT 1`, [worldId]);
    const cashBefore = await one<{ b: string }>(pool, `SELECT coalesce(sum(l.debit - l.credit),0)::text AS b FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE a.company_id = $1 AND a.code = '1000'`, [c.id]);
    const stockBefore = await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM inventory_lots WHERE world_id = $1`, [worldId]);
    // Simula un mondo creato con un catalogo precedente (stesse chiavi naturali, versione diversa).
    const old = await one<{ id: string }>(pool, `UPDATE balance_versions SET version = '0.0.0-legacy', config_hash = 'legacy' WHERE id = (SELECT balance_version_id FROM worlds WHERE id = $1) RETURNING id`, [worldId]);
    expect(await upgradeWorldsToCurrentBalance(pool)).toBe(1);
    const w = await one<{ bv: string }>(pool, 'SELECT balance_version_id AS bv FROM worlds WHERE id = $1', [worldId]);
    expect(w.bv).not.toBe(old.id);
    const stale = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM world_regions wr JOIN regions r ON r.id = wr.region_id WHERE wr.world_id = $1 AND r.balance_version_id = $2`, [worldId, old.id]);
    expect(stale.n).toBe('0');
    const npcStale = await one<{ n: string }>(pool, `SELECT count(*)::text AS n FROM npc_profiles p JOIN regions r ON r.id = p.region_id WHERE r.balance_version_id = $1`, [old.id]);
    expect(npcStale.n).toBe('0');
    const cashAfter = await one<{ b: string }>(pool, `SELECT coalesce(sum(l.debit - l.credit),0)::text AS b FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE a.company_id = $1 AND a.code = '1000'`, [c.id]);
    expect(cashAfter.b).toBe(cashBefore.b);
    expect((await one<{ q: string }>(pool, `SELECT coalesce(sum(quantity),0)::text AS q FROM inventory_lots WHERE world_id = $1`, [worldId])).q).toBe(stockBefore.q);
    expect((await reconcile(pool, c.id)).ok).toBe(true);
    const log = await one<{ from_version: string; remapped_rows: number }>(pool, 'SELECT from_version, remapped_rows FROM world_balance_upgrades WHERE world_id = $1', [worldId]);
    expect(log.from_version).toBe('0.0.0-legacy');
    expect(log.remapped_rows).toBeGreaterThan(0);
    expect(await upgradeWorldsToCurrentBalance(pool)).toBe(0);
    // Il mondo continua a girare sulla nuova versione.
    const r = await drainDue(pool, handlers, { workerId: 'demo', now: new Date(epoch.getTime() + 29.5 * DAY), leaseSeconds: 600, maxEvents: 200_000 });
    expect(r.results.dead).toBe(0);
  });
});
