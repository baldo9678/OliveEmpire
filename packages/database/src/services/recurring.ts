import type { EventType } from '@olive/balance';
import { CODE_ENGINE_VERSION } from '../guards';
import { arriveShipment } from './shipments';
import type pg from 'pg';
import { many, maybeOne, withTx, type Queryable, type Tx } from '../db';
import { agricultureUpdate, weatherUpdate } from './agriculture';
import { loadWorldCtx } from './context';
import { updateOfficialPrices } from './market';
import { executeOutputTick, resumeOperation } from './operations';
import { machineAvailable } from './machines';
import { completeFacility } from './industry';
import { npcDecision } from './npc';
import { demandUpdate, settleInvoice, contractDeadline } from './commissions';
import { completeNetwork } from './marketing';
import { expireOrder } from './secondary';
import { runScheduledStart } from './calendar';
import { loanPayment, payTax } from './finance';
import { scheduleEvent, type HandlerRegistry } from './scheduler';

/** Catene periodiche del §3, allineate alla griglia dell'epoch del mondo. */
export const RECURRING: Array<{ type: EventType; periodSeconds: number; prefix: string }> = [
  { type: 'AGRICULTURE_UPDATE', periodSeconds: 3600, prefix: 'agri' },
  { type: 'WEATHER_UPDATE', periodSeconds: 6 * 3600, prefix: 'weather' },
  { type: 'MARKET_PRICE_UPDATE', periodSeconds: 3 * 3600, prefix: 'price' },
  { type: 'NPC_DECISION', periodSeconds: 3 * 3600, prefix: 'npc' },
  { type: 'NPC_DEMAND_UPDATE', periodSeconds: 3600, prefix: 'demand' },
];

const at = (epoch: Date, period: number, k: number) => new Date(epoch.getTime() + k * period * 1000);

async function scheduleK(q: Queryable, worldId: string, epoch: Date, r: (typeof RECURRING)[number], k: number) {
  await scheduleEvent(q, { worldId, type: r.type, executeAt: at(epoch, r.periodSeconds, k), payload: { k }, idempotencyKey: `${r.prefix}:${k}` });
}

/**
 * Garantisce che ogni catena periodica abbia un evento in attesa (idempotente). Dopo un crash
 * riprende dall'ultimo indice completato (gli arretrati si rielaborano in ordine); un mondo
 * nuovo parte dal punto di griglia corrente.
 */
export async function ensureRecurringEvents(q: Queryable, worldId: string, now: Date): Promise<void> {
  const ctx = await loadWorldCtx(q, worldId);
  for (const r of RECURRING) {
    const pending = await maybeOne(q, `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = $2 AND status IN ('pending','running') LIMIT 1`, [worldId, r.type]);
    if (pending) continue;
    const last = await maybeOne<{ k: number }>(
      q, `SELECT max((payload->>'k')::int) AS k FROM scheduled_events WHERE world_id = $1 AND type = $2`, [worldId, r.type],
    );
    const k = last?.k !== null && last?.k !== undefined
      ? last.k + 1
      : Math.max(0, Math.floor((now.getTime() - ctx.epoch.getTime()) / (r.periodSeconds * 1000)));
    await scheduleK(q, worldId, ctx.epoch, r, k);
  }
}

export async function ensureRecurringForAllWorlds(pool: pg.Pool, now: Date, engineVersion: string = CODE_ENGINE_VERSION): Promise<void> {
  // M01-a: solo i mondi della versione di motore del processo.
  const worlds = await many<{ id: string }>(pool, `SELECT id FROM worlds WHERE status = 'active' AND kind = 'public' AND engine_version = $1`, [engineVersion]);
  for (const w of worlds) await withTx(pool, (tx) => ensureRecurringEvents(tx, w.id, now));
}

async function chainNext(tx: Tx, worldId: string, type: EventType, k: number) {
  const r = RECURRING.find((x) => x.type === type)!;
  const ctx = await loadWorldCtx(tx, worldId);
  await scheduleK(tx, worldId, ctx.epoch, r, k + 1);
}

/** Handler della simulazione agricola e di mercato (M2). */
export const simulationHandlers: HandlerRegistry = {
  AGRICULTURE_UPDATE: async ({ tx, event, logicalNow }) => {
    await agricultureUpdate(tx, event.world_id, logicalNow);
    await chainNext(tx, event.world_id, 'AGRICULTURE_UPDATE', Number(event.payload.k));
  },
  WEATHER_UPDATE: async ({ tx, event, logicalNow }) => {
    await weatherUpdate(tx, event.world_id, logicalNow);
    await chainNext(tx, event.world_id, 'WEATHER_UPDATE', Number(event.payload.k));
  },
  MARKET_PRICE_UPDATE: async ({ tx, event, logicalNow }) => {
    await updateOfficialPrices(tx, event.world_id, logicalNow);
    await chainNext(tx, event.world_id, 'MARKET_PRICE_UPDATE', Number(event.payload.k));
  },
  FACILITY_READY: async ({ tx, event }) => {
    await completeFacility(tx, String(event.payload.facilityId));
  },
  MACHINE_AVAILABLE: async ({ tx, event, logicalNow }) => {
    await machineAvailable(tx, { assetId: String(event.payload.assetId),
      resumeOperationId: event.payload.resumeOperationId ? String(event.payload.resumeOperationId) : undefined, at: logicalNow }, resumeOperation);
  },
  OPERATION_OUTPUT_TICK: async ({ tx, event, logicalNow }) => {
    await executeOutputTick(tx, event, logicalNow);
  },
  // v3.5.3 §13 — arrivo delle spedizioni al minuto, indipendente dai tick produttivi.
  SHIPMENT_ARRIVAL: async ({ tx, event, logicalNow }) => {
    await arriveShipment(tx, String(event.payload.shipmentId), logicalNow);
  },
  // Milestone 4 — commerciale
  NPC_DECISION: async ({ tx, event, logicalNow }) => {
    await npcDecision(tx, event.world_id, logicalNow);
    await chainNext(tx, event.world_id, 'NPC_DECISION', Number(event.payload.k));
  },
  NPC_DEMAND_UPDATE: async ({ tx, event, logicalNow }) => {
    await demandUpdate(tx, event.world_id, logicalNow);
    await chainNext(tx, event.world_id, 'NPC_DEMAND_UPDATE', Number(event.payload.k));
  },
  SECONDARY_MATCH: async ({ tx, event, logicalNow }) => {
    if (event.payload.action === 'expire') await expireOrder(tx, String(event.payload.orderId), logicalNow);
  },
  NETWORK_READY: async ({ tx, event }) => {
    await completeNetwork(tx, String(event.payload.companyId), Number(event.payload.level));
  },
  INVOICE_DUE: async ({ tx, event, logicalNow }) => {
    await settleInvoice(tx, String(event.payload.invoiceId), logicalNow);
  },
  CONTRACT_DELIVERY: async ({ tx, event, logicalNow }) => {
    await contractDeadline(tx, String(event.payload.orderId), logicalNow);
  },
  // Milestone 5 — finanza
  TAX_DUE: async ({ tx, event, logicalNow }) => {
    await payTax(tx, String(event.payload.companyId), Number(event.payload.season), logicalNow);
  },
  LOAN_PAYMENT: async ({ tx, event, logicalNow }) => {
    await loanPayment(tx, String(event.payload.loanId), Number(event.payload.n), logicalNow);
  },
  SCHEDULED_START: async ({ tx, event, logicalNow }) => {
    await runScheduledStart(tx, String(event.payload.scheduledId), logicalNow);
  },
};
