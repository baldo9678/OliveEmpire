import { createRegistry, type BalanceRegistry } from '@olive/balance/v3522';
import { clockModel, type ClockModel } from '@olive/simulation/v3522';
import { V3522_ENGINE_VERSION } from '../../guards';
import { maybeOne, one, type Queryable } from '../../db';

/**
 * Contesto di un mondo v3.5.22: i parametri si leggono dallo snapshot del Balance collegato al mondo
 * (`worlds.balance_version_id` → `balance_versions.config`), non dal file corrente. Una patch futura non
 * cambia quindi retroattivamente un mondo (Master §1).
 */
export interface WorldV3522 {
  id: string;
  epoch: Date;
  balanceVersionId: string;
  reg: BalanceRegistry;
  clock: ClockModel;
  /** M12-B05-B: parametri sperimentali della sandbox alpha (solo mondi virtuali registrati, mai in produzione). */
  alpha?: Record<string, unknown> | null;
}

const cache = new Map<string, BalanceRegistry>();

export async function registryForBalanceVersion(q: Queryable, balanceVersionId: string): Promise<BalanceRegistry> {
  const hit = cache.get(balanceVersionId);
  if (hit) return hit;
  const row = await one<{ config: unknown; config_hash: string; version: string }>(q,
    'SELECT config, config_hash, version FROM balance_versions WHERE id = $1', [balanceVersionId]);
  const reg = createRegistry(row.config, `balance_versions:${row.version}`, '', { allowHistorical: true });
  if (reg.hash !== row.config_hash) throw new Error(`Snapshot del Balance ${row.version} alterato: hash diverso da quello registrato`);
  cache.set(balanceVersionId, reg);
  return reg;
}

export async function loadWorldV3522(q: Queryable, worldId: string): Promise<WorldV3522> {
  const w = await one<{ id: string; epoch_at: Date; balance_version_id: string; engine_version: string }>(q,
    'SELECT id, epoch_at, balance_version_id, engine_version FROM worlds WHERE id = $1', [worldId]);
  if (w.engine_version !== V3522_ENGINE_VERSION) throw new Error(`Il mondo ${worldId} non appartiene al motore ${V3522_ENGINE_VERSION}`);
  const reg = await registryForBalanceVersion(q, w.balance_version_id);
  const a = process.env.NODE_ENV === 'production' ? null : await maybeOne<{ params: Record<string, unknown> }>(q, `SELECT a.params FROM alpha_market_worlds a JOIN worlds w ON w.id = a.world_id WHERE a.world_id = $1 AND w.clock_mode = 'virtual'`, [worldId]).catch(() => null);
  return { id: w.id, epoch: new Date(w.epoch_at), balanceVersionId: w.balance_version_id, reg, clock: clockModel(reg), alpha: a?.params ?? null };
}
