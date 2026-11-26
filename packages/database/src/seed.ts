import * as B from '@olive/balance';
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
      [bv, r.code, r.name, r.country, r.wageIndex, r.waterRisk, r.vocation, B.enabledInPhase(r)],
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

  for (const c of B.officialOliveCategories) {
    await tx.query(
      `INSERT INTO official_olive_categories(balance_version_id, code, name, min_fruits_per_kg, max_fruits_per_kg, base_price, reference_tons_per_1000)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [bv, c.code, c.name, c.minFruits, c.maxFruits, c.basePrice, c.referenceTonsPer1000],
    );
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
}

/**
 * Crea il mondo se non esiste: regioni abilitate per l'Alpha, annata 1 aperta con stato macro
 * iniziale e chiusura annata programmata. Idempotente per nome.
 */
export async function ensureWorld(pool: pg.Pool, input: EnsureWorldInput): Promise<string> {
  if (!isValidEpoch(input.epochAt)) throw new Error('La epoch del mondo deve essere lunedì 00:00 UTC');
  const bv = await seedCatalog(pool);
  return withTx(pool, async (tx) => {
    const existing = await maybeOne<{ id: string }>(tx, 'SELECT id FROM worlds WHERE name = $1', [input.name]);
    if (existing) return existing.id;
    const { id: worldId } = await one<{ id: string }>(
      tx,
      `INSERT INTO worlds(name, epoch_at, tax_rate, balance_version_id, seed, clock_mode, initial_capital, starter_kit)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [input.name, input.epochAt, B.worldRules.taxRate, bv, input.seed, input.clockMode ?? 'real',
       roundCent(B.worldRules.initialCapital).toFixed(2), input.starterKit ?? true],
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

/**
 * I mondi attivi devono usare la versione di bilanciamento del codice in esecuzione: i servizi
 * applicano i parametri della versione corrente. Un mondo su versione diversa va migrato con
 * una procedura esplicita e tracciata, mai silenziosamente.
 */
export async function assertWorldsOnCurrentBalance(pool: pg.Pool): Promise<void> {
  const r = await pool.query<{ name: string; version: string }>(
    `SELECT w.name, b.version FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.status = 'active' AND b.version <> $1`,
    [B.BALANCE_VERSION],
  );
  if (r.rows.length) {
    throw new Error(`Mondi su versione di bilanciamento diversa da ${B.BALANCE_VERSION}: ${r.rows.map((x) => `${x.name} (${x.version})`).join(', ')}. ` +
      'In sviluppo: pnpm db:reset && pnpm db:seed.');
  }
}
