import * as B from '@olive/balance';
import { CODE_ENGINE_VERSION, assertMayWriteSchema, poolConnectionString } from './guards';
import { balanceConfigHash, balanceSnapshot } from '@olive/balance';
import { D, isValidEpoch, roundCent } from '@olive/simulation';
import type pg from 'pg';
import { maybeOne, one, withTx, type Tx } from './db';
import { openSeason } from './services/seasons';
import { ensureRecurringEvents } from './services/recurring';

/**
 * Seed deterministico dei cataloghi della versione di bilanciamento corrente.
 * Idempotente: rieseguirlo non duplica nulla. Se la versione esiste con hash diverso
 * il seed fallisce: ogni modifica ai parametri richiede una nuova BALANCE_VERSION (§20, §23).
 */
export async function seedCatalog(pool: pg.Pool): Promise<string> {
  return withTx(pool, async (tx) => {
    const hash = balanceConfigHash();
    const existing = await maybeOne<{ id: string; config_hash: string }>(
      tx,
      'SELECT id, config_hash FROM balance_versions WHERE version = $1',
      [B.BALANCE_VERSION],
    );
    if (existing) {
      if (existing.config_hash !== hash) {
        throw new Error(
          `Catalogo ${B.BALANCE_VERSION} già registrato con hash diverso: incrementare BALANCE_VERSION e documentare il changelog`,
        );
      }
      return existing.id;
    }
    const { id: bv } = await one<{ id: string }>(
      tx,
      `INSERT INTO balance_versions(version, config_hash, config, changelog)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [B.BALANCE_VERSION, hash, JSON.stringify(balanceSnapshot()), B.BALANCE_CHANGELOG.map((c) => `${c.version}: ${c.notes}`).join('\n')],
    );
    await insertCatalogRows(tx, bv);
    return bv;
  });
}

async function insertCatalogRows(tx: Tx, bv: string): Promise<void> {
  const regionIds = new Map<string, string>();
  for (const r of B.regions) {
    const { id } = await one<{ id: string }>(
      tx,
      `INSERT INTO regions(balance_version_id, code, name, country, wage_index, water_risk, vocation, alpha_enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [bv, r.code, r.name, r.country, r.wageIndex, r.waterRisk, r.vocation, B.regionOpen(r)],
    );
    regionIds.set(r.code, id);
  }

  const systemIds = new Map<string, string>();
  for (const s of B.plantingSystems) {
    const curve = B.ageCurve.map((p) => ({ age: p.age, pct: p[s.code as 'traditional' | 'intensive' | 'superintensive'] }));
    const { id } = await one<{ id: string }>(
      tx,
      `INSERT INTO planting_systems(balance_version_id, code, name, trees_per_ha, yield_multiplier, setup_cost_ha, full_production_years, age_curve)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [bv, s.code, s.name, s.treesPerHa, s.yieldMultiplier, s.setupCostHa, s.fullProductionYears, JSON.stringify(curve)],
    );
    systemIds.set(s.code, id);
  }

  for (const c of B.cultivars) {
    const { id: cid } = await one<{ id: string }>(
      tx,
      `INSERT INTO cultivars(balance_version_id, code, name, use, yield_kg_ha, oil_yield, mean_fruit_weight_g, nursery_multiplier, alpha_enabled, allowed_systems)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [bv, c.code, c.name, c.use, c.yieldKgHa, c.oilYield, c.meanFruitWeightG, c.nurseryMultiplier, B.enabledInPhase(c), c.allowedSystems],
    );
    for (const sys of c.allowedSystems) {
      for (const p of B.nurseryPrices) {
        await tx.query(
          `INSERT INTO nursery_catalog(balance_version_id, cultivar_id, planting_system_id, age, price_per_tree)
           VALUES ($1,$2,$3,$4,$5)`,
          [bv, cid, systemIds.get(sys), p.age, D(p.pricePerTree).times(c.nurseryMultiplier).toFixed(6)],
        );
      }
    }
  }

  for (const r of B.regions) {
    for (const f of B.land.fertility) {
      for (const w of B.land.water) {
        for (const s of B.land.slope) {
          await tx.query(
            `INSERT INTO property_catalog(balance_version_id, region_id, land_type, fertility, water_access, slope,
               min_hectares, max_hectares, base_price_per_ha, fertility_multiplier, water_multiplier, slope_multiplier, acquisition_fee_rate)
             VALUES ($1,$2,'empty',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [bv, regionIds.get(r.code), f.code, w.code, s.code, B.land.minHectares, B.land.maxHectares,
             B.land.basePricePerHa, f.multiplier, w.multiplier, s.multiplier, B.land.acquisitionFeeRate],
          );
        }
      }
    }
  }

  for (const o of B.operationCosts) {
    await tx.query(
      `INSERT INTO operation_costs(balance_version_id, operation_type, name, unit, labor, material, machinery, total)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [bv, o.code, o.name, o.unit, o.labor, o.materials, o.machinery, o.total],
    );
  }

  // v3.5.1 §6.5: il prezzo base del fresco è quello della categoria commerciale (mensa/olio) del calibro.
  for (const c of B.officialOliveCategories) {
    const fresh = B.freshMarket.categories.find((f) => f.code === c.fresh)!;
    await tx.query(
      `INSERT INTO official_olive_categories(balance_version_id, code, name, min_fruits_per_kg, max_fruits_per_kg, base_price, reference_tons_per_1000)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [bv, c.code, c.name, c.minFruits, c.maxFruits, fresh.basePrice, fresh.referenceTonsPer1000],
    );
  }
  await insertV355Catalog(tx, bv);
}

/** v3.5.5 D1: categorie fondiarie, linee complete e distretti, una riga per voce (seed deterministico dal catalogo versionato). */
async function insertV355Catalog(tx: Tx, bv: string): Promise<void> {
  for (const c of B.v355.landCategories) {
    await tx.query(`INSERT INTO land_categories(balance_version_id, id, cultivar_code, technology, initial_age, size_code, area_ha, base_price_per_ha)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`, [bv, c.id, c.cultivar, c.tech, c.initialAge, c.size, c.areaHa, c.basePricePerHa]);
  }
  for (const l of B.v355.lineCatalog) {
    await tx.query(`INSERT INTO line_skus(balance_version_id, id, family, size_code, capacity, capacity_unit, cycle_hours, price_base, footprint_m2, install_hours, setup_cost)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`, [bv, l.sku, l.family, l.size, l.capacity, l.unit, l.cycleHours, l.price, l.m2, l.installHours, l.setup]);
  }
  for (const d of B.v355.districts) {
    await tx.query(`INSERT INTO districts(balance_version_id, id, name, cultivar_code, country, weight, total_ha, productive_ha, reserve_ha)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`, [bv, d.id, d.name, d.cultivar, d.id.slice(0, 2), d.weight, d.totalHa, d.productiveHa, d.reserveHa]);
  }
}

export interface EnsureWorldInput {
  name: string;
  epochAt: Date;
  seed: string;
  clockMode?: 'real' | 'virtual';
  /** Istante logico di creazione (clock iniettato). */
  now: Date;
  /** Programma le catene periodiche (agricoltura, meteo, prezzi). Disattivabile solo nei test dello scheduler. */
  scheduleRecurring?: boolean;
  /** Sottoinsieme di regioni abilitate (default: tutte quelle della fase corrente). */
  regionCodes?: string[];
  /** Dotazione iniziale (uliveto + magazzino) ai nuovi giocatori. Default: sì. */
  starterKit?: boolean;
  /** v3.5.1 §11: mondo pubblico (default) o tutorial isolato di un giocatore (esclusi dal worker pubblico). */
  kind?: 'public' | 'tutorial';
  ownerUserId?: string;
}

/**
 * Crea il mondo se non esiste: regioni abilitate per l'Alpha, annata 1 aperta con stato macro
 * iniziale e chiusura annata programmata. Idempotente per nome.
 */
export async function ensureWorld(pool: pg.Pool, input: EnsureWorldInput): Promise<string> {
  if (!isValidEpoch(input.epochAt)) throw new Error('La epoch del mondo deve essere lunedì 00:00 UTC');
  const bv = await seedCatalog(pool);
  return withTx(pool, async (tx) => {
    const existing = await maybeOne<{ id: string; engine_version: string }>(tx, 'SELECT id, engine_version FROM worlds WHERE name = $1', [input.name]);
    if (existing) {
      // M01-a: il codice legacy non adotta mai un mondo di un'altra versione di motore.
      if (existing.engine_version !== CODE_ENGINE_VERSION) {
        throw new Error(`Il mondo "${input.name}" appartiene al motore ${existing.engine_version}, non a ${CODE_ENGINE_VERSION}`);
      }
      return existing.id;
    }
    const { id: worldId } = await one<{ id: string }>(
      tx,
      `INSERT INTO worlds(name, epoch_at, tax_rate, balance_version_id, seed, clock_mode, initial_capital, starter_kit, kind, owner_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [input.name, input.epochAt, B.worldRules.taxRate, bv, input.seed, input.clockMode ?? 'real',
       roundCent(B.worldRules.initialCapital).toFixed(2), input.starterKit ?? true, input.kind ?? 'public', input.ownerUserId ?? null],
    );
    // Perimetro del mondo: le regioni della fase corrente, oppure un sottoinsieme esplicito
    // (mondi di prova o apertura graduale). Volumi NPC e domanda si ripartiscono sulle regioni abilitate.
    await tx.query(
      `INSERT INTO world_regions(world_id, region_id, enabled)
       SELECT $1, id, CASE WHEN $3::text[] IS NULL THEN alpha_enabled ELSE alpha_enabled AND code = ANY($3::text[]) END
         FROM regions WHERE balance_version_id = $2`,
      [worldId, bv, input.regionCodes ?? null],
    );
    // L'annata 1 si apre all'epoch. Se l'epoch è passata, il worker recupererà in ordine
    // cronologico le chiusure/aperture arretrate con il loro clock logico (§3).
    await openSeason(tx, worldId, 1, input.epochAt, 'world-bootstrap');
    if (input.scheduleRecurring !== false) await ensureRecurringEvents(tx, worldId, input.now);
    return worldId;
  });
}

/** Chiave naturale delle righe dei cataloghi versionati: serve a ritrovare l'equivalente nella nuova versione. */
const CATALOG_KEYS: Record<string, string> = {
  regions: `t.code`,
  cultivars: `t.code`,
  planting_systems: `t.code`,
  official_olive_categories: `t.code`,
  operation_costs: `t.operation_type`,
  nursery_catalog: `(SELECT code FROM cultivars c WHERE c.id = t.cultivar_id) || '|' || (SELECT code FROM planting_systems p WHERE p.id = t.planting_system_id) || '|' || t.age`,
  property_catalog: `(SELECT code FROM regions r WHERE r.id = t.region_id) || '|' || t.land_type || '|' || t.fertility || '|' || t.water_access || '|' || t.slope`,
};

/**
 * v3.5.1 §1/§12 — aggiornamento dei mondi alla versione di catalogo del codice senza perdere i progressi.
 * In una transazione per mondo: le colonne dei dati di gioco che puntano a righe di catalogo della versione
 * precedente vengono riportate alle righe equivalenti (stessa chiave naturale) della versione corrente; le
 * voci senza equivalente restano sulla riga storica (dati legacy leggibili, non riproducibili). Idempotente:
 * un mondo già aggiornato non viene toccato. Cassa, ledger, scorte e lavorazioni non cambiano.
 */
export async function upgradeWorldsToCurrentBalance(pool: pg.Pool, log: (m: string) => void = () => undefined): Promise<number> {
  // M01-a: operazione esplicita (CLI `db:upgrade-worlds`, flag della demo), mai all'avvio; su database remoti
  // richiede OLIVE_DB_AUTHORIZED. Tocca solo i mondi del motore legacy: i mondi v3.5.22 hanno il proprio Balance.
  assertMayWriteSchema(poolConnectionString(pool), 'Aggiornamento del catalogo dei mondi');
  const bv = await seedCatalog(pool);
  const worlds = await pool.query<{ id: string; name: string; version: string; bv: string }>(
    `SELECT w.id, w.name, b.version, w.balance_version_id AS bv FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id
      WHERE w.balance_version_id <> $1 AND w.engine_version = $2`, [bv, CODE_ENGINE_VERSION]);
  for (const w of worlds.rows) {
    await withTx(pool, async (tx) => {
      const locked = await one<{ bv: string }>(tx, 'SELECT balance_version_id AS bv FROM worlds WHERE id = $1 FOR UPDATE', [w.id]);
      if (locked.bv === bv) return;
      // Colonne dei dati che referenziano i cataloghi versionati (esclusi i cataloghi stessi).
      const fks = (await tx.query<{ child: string; col: string; parent: string }>(
        `SELECT c.conrelid::regclass::text AS child, a.attname AS col, c.confrelid::regclass::text AS parent
           FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
          WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.confrelid::regclass::text = ANY($1::text[])
            AND NOT (c.conrelid::regclass::text = ANY($1::text[]))`, [Object.keys(CATALOG_KEYS)])).rows;
      let remapped = 0;
      for (const [table, key] of Object.entries(CATALOG_KEYS)) {
        await tx.query(`CREATE TEMP TABLE IF NOT EXISTS catalog_remap(old_id uuid PRIMARY KEY, new_id uuid NOT NULL) ON COMMIT DROP`);
        await tx.query('TRUNCATE catalog_remap');
        await tx.query(`INSERT INTO catalog_remap(old_id, new_id)
          SELECT o.id, n.id FROM (SELECT t.id, ${key} AS k FROM ${table} t WHERE t.balance_version_id = $1) o
          JOIN (SELECT t.id, ${key} AS k FROM ${table} t WHERE t.balance_version_id = $2) n ON n.k = o.k`, [locked.bv, bv]);
        for (const fk of fks.filter((f) => f.parent === table)) {
          const r = await tx.query(`UPDATE ${fk.child} x SET ${fk.col} = m.new_id FROM catalog_remap m WHERE x.${fk.col} = m.old_id`);
          remapped += r.rowCount ?? 0;
        }
      }
      // Regioni presenti solo nella nuova versione: aggiunte disabilitate (nessuna apertura implicita), salvo quelle che la
      // versione apre esplicitamente (v3.5.3 consolidato: Italia centrale, Catalogna, Creta, Macedonia per le nuove cultivar).
      await tx.query(`INSERT INTO world_regions(world_id, region_id, enabled)
        SELECT $1, r.id, r.code = ANY($3::text[]) FROM regions r WHERE r.balance_version_id = $2
          AND NOT EXISTS (SELECT 1 FROM world_regions wr WHERE wr.world_id = $1 AND wr.region_id = r.id)`, [w.id, bv, B.regionsOpenedOnUpgrade]);
      await snapshotFreshDecayV353(tx, w.id);
      await tx.query('UPDATE worlds SET balance_version_id = $2 WHERE id = $1', [w.id, bv]);
      await tx.query(`INSERT INTO world_balance_upgrades(world_id, from_version, to_version, remapped_rows) VALUES ($1,$2,$3,$4)
        ON CONFLICT (world_id, from_version, to_version) DO NOTHING`, [w.id, w.version, B.BALANCE_VERSION, remapped]);
      log(`Mondo «${w.name}» aggiornato dal catalogo ${w.version} al ${B.BALANCE_VERSION} (${remapped} riferimenti), senza reset.`);
    });
  }
  return worlds.rows.length;
}

/**
 * I mondi attivi devono usare la versione di bilanciamento del codice in esecuzione: i servizi
 * applicano i parametri della versione corrente. Un mondo su versione diversa va migrato con
 * una procedura esplicita e tracciata, mai silenziosamente.
 */
export async function assertWorldsOnCurrentBalance(pool: pg.Pool): Promise<void> {
  const r = await pool.query<{ name: string; version: string }>(
    `SELECT w.name, b.version FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id
      WHERE w.status = 'active' AND b.version <> $1 AND w.engine_version = $2`,
    [B.BALANCE_VERSION, CODE_ENGINE_VERSION],
  );
  if (r.rows.length) {
    throw new Error(`Mondi su versione di bilanciamento diversa da ${B.BALANCE_VERSION}: ${r.rows.map((x) => `${x.name} (${x.version})`).join(', ')}. ` +
      'Aggiornamento esplicito: `pnpm db:upgrade-worlds` (o `pnpm demo -- --upgrade-worlds`); non avviene più all\'avvio.');
  }
}

/**
 * v3.5.3 §2/§11: il fresco esistente col vecchio coefficiente (0,030 ordinario, 0,009 refrigerato) viene
 * fotografato all'attivazione — qualità maturata fino a quel momento col vecchio k — e da lì decade col nuovo k
 * × moltiplicatore del metodo. Nessun recupero di qualità; idempotente (tocca solo i lotti col vecchio coefficiente).
 */
export async function snapshotFreshDecayV353(tx: { query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null }> }, worldId: string) {
  const mult = B.freshDecay.damageMultiplier;
  const r = await tx.query(`UPDATE inventory_lots SET
      quality_score = round((quality_score * exp(-decay_per_hour * greatest(0, extract(epoch FROM (greatest(last_quality_at, now()) - last_quality_at)) / 3600)))::numeric, 4),
      last_quality_at = greatest(last_quality_at, now()),
      decay_per_hour = $2::numeric * CASE attributes->>'method' WHEN 'assisted' THEN $3::numeric WHEN 'mechanical' THEN $4::numeric WHEN 'straddle' THEN $5::numeric ELSE 1 END
    WHERE world_id = $1 AND product_code = 'olive_fresh' AND decay_per_hour IN (0.030, 0.009) AND quantity > 0`,
    [worldId, B.decayPerHour.freshOrdinary, mult.assisted, mult.mechanical, mult.straddle]);
  return r.rowCount ?? 0;
}
