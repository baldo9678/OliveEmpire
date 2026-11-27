import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BALANCE_VERSION } from '@olive/balance';
import { createInitialCompany, many, one, reconcile, registerUser, upgradeWorldsToCurrentBalance, withTx, type Pool } from '@olive/database';
import { freshDatabase } from './helpers';

/**
 * v3.5.3 consolidato C1 — A69: migrazione del catalogo (12 cultivar, regioni nuove) su un mondo esistente senza reset.
 * ID, prezzi, Q e composizione dei lotti storici conservati; cultivar legacy non rinominate; nuove cultivar con nuovi ID;
 * le regioni vocate alle nuove cultivar si aprono e la partenza per cultivar vi colloca la sede.
 */
let pool: Pool; let worldId: string; let epoch: Date;
beforeAll(async () => { ({ pool, worldId, epoch } = await freshDatabase(undefined, { recurring: false, starterKit: true, regions: ['sicilia', 'andalusia'] })); });
afterAll(async () => { await pool.end(); });

describe('v3.5.3 consolidato — migrazione del catalogo', () => {
  it('A69: lotti storici e legacy intatti, nuove cultivar con nuovi ID, regioni nuove aperte, partenza per cultivar', async () => {
    const u = await registerUser(pool, { email: 'storico@test.it', password: 'password-lunga-1', displayName: 'Storico', timezone: 'Europe/Rome' }, epoch);
    const co = await withTx(pool, (tx) => createInitialCompany(tx, { worldId, userId: u.id, name: 'Frantoio Storico', regionCode: 'sicilia', now: epoch }));
    const loc = await one<{ id: string }>(pool, `SELECT id FROM storage_locations WHERE company_id = $1 LIMIT 1`, [co.id]);
    const lot = (cv: string, q: number, value: string, attrs: object) => withTx(pool, async (tx) => (await one<{ id: string }>(tx,
      `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at,
         decay_per_hour, attributes, produced_at, cultivar_code, harvest_season) VALUES ($1,$2,$3,'olive_fresh','oil','kg',500,$4,$5,$6,0,$7,$6,$8,1) RETURNING id`,
      [worldId, co.id, loc.id, value, q, epoch, JSON.stringify(attrs), cv])).id);
    const ids = [await lot('lecciana', 91, '612.50', { method: 'mechanical' }), await lot('biancolilla', 88, '575.00', { composition: { biancolilla: 1 } }),
      await lot('chemlali', 80, '400.00', {})];
    const snap = () => many(pool, `SELECT id, cultivar_code, quantity::text, book_value::text, quality_score::text, attributes FROM inventory_lots WHERE id = ANY($1::uuid[]) ORDER BY id`, [ids]);
    const before = await snap();
    const orchardBefore = await one<{ id: string; code: string }>(pool, 'SELECT o.id, cv.code FROM orchards o JOIN cultivars cv ON cv.id = o.cultivar_id WHERE o.company_id = $1', [co.id]);

    // Mondo creato con il catalogo precedente: versione diversa e senza le regioni introdotte dal consolidato.
    const old = await one<{ id: string }>(pool, `UPDATE balance_versions SET version = '2.20.0-test', config_hash = 'legacy' WHERE id = (SELECT balance_version_id FROM worlds WHERE id = $1) RETURNING id`, [worldId]);
    await pool.query(`DELETE FROM world_regions wr USING regions r WHERE wr.region_id = r.id AND wr.world_id = $1 AND r.code = ANY($2::text[])`,
      [worldId, ['italia_centrale', 'catalogna', 'creta', 'macedonia']]);
    expect(await upgradeWorldsToCurrentBalance(pool)).toBe(1);

    expect(await snap()).toEqual(before);
    const orchardAfter = await one<{ id: string; code: string; bv: string }>(pool, 'SELECT o.id, cv.code, cv.balance_version_id AS bv FROM orchards o JOIN cultivars cv ON cv.id = o.cultivar_id WHERE o.company_id = $1', [co.id]);
    expect({ id: orchardAfter.id, code: orchardAfter.code }).toEqual(orchardBefore);
    expect(orchardAfter.bv).not.toBe(old.id);
    const cvs = await many<{ code: string; allowed: string[]; id: string; bv: string }>(pool, `SELECT code, allowed_systems AS allowed, id, balance_version_id AS bv FROM cultivars
      WHERE balance_version_id = (SELECT balance_version_id FROM worlds WHERE id = $1) ORDER BY code`, [worldId]);
    expect(cvs.filter((c) => c.allowed.length > 0).map((c) => c.code)).toHaveLength(12);
    for (const l of ['biancolilla', 'chemlali', 'lecciana']) expect(cvs.find((c) => c.code === l)!.allowed).toEqual([]);
    const oldIds = (await many<{ id: string }>(pool, 'SELECT id FROM cultivars WHERE balance_version_id = $1', [old.id])).map((r) => r.id);
    for (const n of ['leccino', 'picual', 'hojiblanca', 'koroneiki', 'tsounati', 'chalkidiki']) expect(oldIds).not.toContain(cvs.find((c) => c.code === n)!.id);
    const regions = await many<{ code: string; enabled: boolean }>(pool, `SELECT r.code, wr.enabled FROM world_regions wr JOIN regions r ON r.id = wr.region_id WHERE wr.world_id = $1`, [worldId]);
    for (const r of ['italia_centrale', 'catalogna', 'creta', 'macedonia']) expect(regions.find((x) => x.code === r)?.enabled).toBe(true);
    const log = await one<{ to_version: string }>(pool, 'SELECT to_version FROM world_balance_upgrades WHERE world_id = $1', [worldId]);
    expect(log.to_version).toBe(BALANCE_VERSION);
    expect((await reconcile(pool, co.id)).ok).toBe(true);

    // Dopo l'aggiornamento un nuovo giocatore che sceglie il Leccino parte in Italia centrale con un uliveto di Leccino.
    const u2 = await registerUser(pool, { email: 'leccino@test.it', password: 'password-lunga-2', displayName: 'Leccino', timezone: 'Europe/Rome' }, epoch);
    const c2 = await withTx(pool, (tx) => createInitialCompany(tx, { worldId, userId: u2.id, name: 'Oleificio Umbro', cultivarCode: 'leccino', now: epoch }));
    expect(c2.regionCode).toBe('italia_centrale');
    const o2 = await one<{ code: string }>(pool, 'SELECT cv.code FROM orchards o JOIN cultivars cv ON cv.id = o.cultivar_id WHERE o.company_id = $1', [c2.id]);
    expect(o2.code).toBe('leccino');
    expect((await reconcile(pool, c2.id)).ok).toBe(true);
  });
});
