import { randomUUID } from 'node:crypto';
import { machines, packingFormats, processes, type ProcessCode } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { many, maybeOne, type Queryable, type Tx } from '../db';
import { notify, writeOutbox } from './outbox';
import { quoteProcess, startProcess, type IndustrialType, type ProcessRequest } from './industry';

/**
 * v3.5.1 §8.3–8.4 — ordine commerciale di produzione: un solo avvio del giocatore dalla base matura al
 * prodotto scelto. Il server concatena le sottofasi tecniche come operazioni ordinarie (stessi costi,
 * capacità, tick e contabilità), passando a ogni fase l'output effettivo della precedente. Il
 * confezionamento è facoltativo (decisione del proprietario): senza, il prodotto resta sfuso e si confeziona
 * poi con un ordine autonomo. Nessuna nuova maturazione; nessun autorepeat; le fasi tecniche non contano come
 * ordini Premium. Se una fase non può partire (macchina guasta, cassa, packaging), l'ordine va in pausa con
 * il motivo e riprende su richiesta dall'output già prodotto.
 */
export const ORDER_RECIPES = {
  /** Base dolcificata */
  do_whole: { base: 'olive_dolcificata', name: 'Dolcificate intere', steps: [] as ProcessCode[], output: 'olive_dolcificata' },
  do_crushed: { base: 'olive_dolcificata', name: 'Dolcificate schiacciate', steps: ['crushing'] as ProcessCode[], output: 'olive_schiacciate' },
  /** Base sivigliana */
  sv_whole: { base: 'olive_sivigliana', name: 'Sivigliana intera', steps: [] as ProcessCode[], output: 'olive_sivigliana' },
  sv_pitted: { base: 'olive_sivigliana', name: 'Sivigliana denocciolata', steps: ['pitting'] as ProcessCode[], output: 'olive_pitted' },
  sv_seasoned: { base: 'olive_sivigliana', name: 'Sivigliana denocciolata condita', steps: ['pitting', 'seasoning'] as ProcessCode[], output: 'olive_condite' },
  sv_pate: { base: 'olive_sivigliana', name: 'Patè di sivigliana', steps: ['pitting', 'pate'] as ProcessCode[], output: 'pate_base' },
} as const;
export type OrderRecipe = keyof typeof ORDER_RECIPES;

export interface ProductionOrderRequest {
  recipe: OrderRecipe;
  lotIds: string[];
  quantity?: number;
  /** Macchine scelte per fase (facoltative: altrimenti la migliore disponibile dello stabilimento). */
  machines?: Partial<Record<string, string>>;
  /** Olio EVO ingrediente per condite e patè. */
  oilLotId?: string;
  /** Confezionamento integrato facoltativo. */
  pack?: { format: string; machineId?: string; mode?: 'machine' | 'manual' | 'contractor'; skuId?: string; cartonSize?: 'S' | 'M' | 'L'; quantity?: number } | null;
}

interface Step { process: IndustrialType; request: Partial<ProcessRequest>; operationId: string | null; status: 'pending' | 'running' | 'completed'; outputProduct: string }
interface OrderRow { id: string; world_id: string; company_id: string; facility_id: string | null; recipe: OrderRecipe; status: string; steps: Step[]; current_step: number; started_by: string }

async function facilityOfLot(q: Queryable, lotId: string) {
  const r = await maybeOne<{ facility_id: string | null }>(q, `SELECT coalesce(s.facility_id, p.facility_id) AS facility_id FROM inventory_lots l
    JOIN storage_locations s ON s.id = l.location_id LEFT JOIN storage_locations p ON p.id = s.parent_location_id WHERE l.id = $1`, [lotId]);
  return r?.facility_id ?? null;
}

/** Miglior macchina pronta dello stabilimento per la fase (stato migliore). */
async function pickMachine(q: Queryable, companyId: string, facilityId: string, process: ProcessCode): Promise<string | undefined> {
  const p = processes[process] as { machine?: string | null; machines?: readonly string[] };
  const codes = p.machines ?? (p.machine ? [p.machine] : []);
  if (!codes.length) return undefined;
  const m = await maybeOne<{ id: string }>(q, `SELECT id FROM company_assets WHERE company_id = $1 AND facility_id = $2 AND asset_code = ANY($3::text[])
    AND status = 'installed' AND state = 'ready' ORDER BY condition DESC LIMIT 1`, [companyId, facilityId, codes as string[]]);
  return m?.id;
}

function buildSteps(r: ProductionOrderRequest): Step[] {
  const recipe = ORDER_RECIPES[r.recipe];
  if (!recipe) throw new DomainError('VALIDATION_ERROR', 'Prodotto non previsto');
  const steps: Step[] = recipe.steps.map((process, k) => ({
    process: process as IndustrialType, operationId: null, status: 'pending', outputProduct: k === recipe.steps.length - 1 ? recipe.output : 'olive_pitted',
    request: { ...(r.machines?.[process] ? { machineId: r.machines[process] } : {}), ...((process === 'seasoning' || process === 'pate') && r.oilLotId ? { oilLotId: r.oilLotId } : {}),
      ...(k === 0 && r.quantity ? { quantity: r.quantity } : {}) },
  }));
  if (r.pack) {
    const f = packingFormats[r.pack.format];
    if (!f) throw new DomainError('VALIDATION_ERROR', 'Formato di confezionamento sconosciuto');
    if (f.input !== recipe.output) throw new DomainError('VALIDATION_ERROR', `Il formato scelto confeziona un altro prodotto (${f.input}), non ${recipe.output}`);
    steps.push({ process: f.process as IndustrialType, operationId: null, status: 'pending', outputProduct: r.pack.format,
      request: { format: r.pack.format, ...(r.pack.machineId ? { machineId: r.pack.machineId } : {}), ...(r.pack.mode ? { mode: r.pack.mode } : {}),
        ...(r.pack.skuId ? { skuId: r.pack.skuId } : {}), ...(r.pack.cartonSize ? { cartonSize: r.pack.cartonSize } : {}),
        ...(r.pack.quantity ? { quantity: r.pack.quantity } : {}) } });
  }
  // T09: con un numero di confezioni e senza quantità di base, la base necessaria si calcola a ritroso dalle rese.
  if (r.pack?.quantity && !r.quantity && recipe.steps.length > 0) {
    const f = packingFormats[r.pack.format]!;
    const yieldChain = recipe.steps.reduce((a, p) => a * Number((processes[p] as { yield?: string }).yield ?? 1), 1);
    steps[0]!.request.quantity = Math.ceil((r.pack.quantity * Number(f.perUnit) / yieldChain) * 1000) / 1000;
  }
  if (steps.length === 0) {
    throw new DomainError('VALIDATION_ERROR', 'La base intera è già vendibile sfusa: scegli un confezionamento o una trasformazione');
  }
  return steps;
}

async function stepRequest(q: Queryable, o: { company_id: string; facility_id: string | null }, step: Step, lotIds: string[]): Promise<ProcessRequest> {
  const machineId = step.request.machineId ?? (step.request.mode === 'manual' || step.request.mode === 'contractor' || !o.facility_id
    ? undefined : await pickMachine(q, o.company_id, o.facility_id, step.process as ProcessCode));
  const p = processes[step.process as ProcessCode] as { name: string; machine?: string | null; machines?: readonly string[]; contractor?: unknown };
  if (!machineId && (p.machine || p.machines?.length) && step.request.mode !== 'manual' && step.request.mode !== 'contractor') {
    const code = p.machines?.[0] ?? p.machine!;
    throw new DomainError('NO_CAPACITY', `${p.name}: nello stabilimento non c’è una macchina pronta (${machines.find((m) => m.code === code)?.name ?? code})`);
  }
  return { ...step.request, process: step.process, lotIds, ...(machineId ? { machineId } : {}) } as ProcessRequest;
}

/** Anteprima: prima fase con il preventivo reale del server, fasi successive con la resa a catalogo. */
export async function quoteProductionOrder(q: Queryable, companyId: string, r: ProductionOrderRequest, at: Date) {
  const steps = buildSteps(r);
  const facilityId = r.lotIds[0] ? await facilityOfLot(q, r.lotIds[0]) : null;
  const first = await quoteProcess(q, companyId, await stepRequest(q, { company_id: companyId, facility_id: facilityId }, steps[0]!, r.lotIds), at);
  let kg = first.quantity;
  const preview = steps.map((s, k) => {
    const p = processes[s.process as ProcessCode] as { name: string; yield?: string };
    const inQty = k === 0 ? first.quantity : kg;
    const out = p.yield ? Number((inQty * Number(p.yield)).toFixed(3)) : inQty;
    if (!packingFormats[s.outputProduct]) kg = out;
    return { process: s.process, name: p.name, inputQuantity: Number(inQty.toFixed(3)), expectedOutput: packingFormats[s.outputProduct] ? null : out,
      outputProduct: s.outputProduct, quoted: k === 0 };
  });
  return { recipe: r.recipe, name: ORDER_RECIPES[r.recipe].name, steps: preview, firstStep: first,
    note: 'Le fasi successive partono da sole sull’output effettivo; costi e tempi definitivi si fissano all’avvio di ciascuna fase.' };
}

export async function startProductionOrder(tx: Tx, i: ProductionOrderRequest & { worldId: string; companyId: string; userId: string; at: Date }) {
  const recipe = ORDER_RECIPES[i.recipe];
  const steps = buildSteps(i);
  const lots = await many<{ product_code: string }>(tx, `SELECT product_code FROM inventory_lots WHERE id = ANY($1::uuid[]) AND company_id = $2 AND status = 'available'`, [i.lotIds, i.companyId]);
  if (lots.length !== i.lotIds.length || lots.length === 0) throw new DomainError('NOT_FOUND', 'Lotti inesistenti');
  if (lots.some((l) => l.product_code !== recipe.base)) {
    throw new DomainError('VALIDATION_ERROR', `Questo ordine parte dalla base ${recipe.base === 'olive_dolcificata' ? 'dolcificata' : 'sivigliana'} matura`);
  }
  const id = randomUUID();
  const facilityId = await facilityOfLot(tx, i.lotIds[0]!);
  await tx.query(`INSERT INTO production_orders(id, world_id, company_id, facility_id, recipe, base_product, status, steps, current_step, started_by, created_at, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,'running',$7,0,$8,$9,$9)`, [id, i.worldId, i.companyId, facilityId, i.recipe, recipe.base, JSON.stringify(steps), i.userId, i.at]);
  const first = await startStep(tx, { id, world_id: i.worldId, company_id: i.companyId, facility_id: facilityId, recipe: i.recipe, status: 'running', steps, current_step: 0, started_by: i.userId },
    0, i.lotIds, i.at, true);
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'PRODUCTION_ORDER_STARTED', aggregateType: 'production_order', aggregateId: id,
    payload: { recipe: i.recipe, steps: steps.map((s) => s.process) }, actor: `user:${i.userId}` });
  return { orderId: id, steps: steps.map((s) => s.process), firstOperation: first };
}

async function startStep(tx: Tx, o: OrderRow, index: number, lotIds: string[], at: Date, throwOnError: boolean) {
  const step = o.steps[index]!;
  try {
    // Savepoint: una fase che non parte non annulla l'output già prodotto né la transazione del tick.
    await tx.query('SAVEPOINT order_step');
    const req = await stepRequest(tx, o, step, lotIds);
    const r = await startProcess(tx, { ...req, productionOrder: { id: o.id, step: index }, worldId: o.world_id, companyId: o.company_id, userId: o.started_by, at });
    await tx.query('RELEASE SAVEPOINT order_step');
    o.steps[index] = { ...step, operationId: r.operationId, status: 'running' };
    await tx.query(`UPDATE production_orders SET steps = $2, current_step = $3, status = 'running', pause_reason = NULL, updated_at = $4 WHERE id = $1`,
      [o.id, JSON.stringify(o.steps), index, at]);
    return r;
  } catch (e) {
    await tx.query('ROLLBACK TO SAVEPOINT order_step');
    if (throwOnError || !(e instanceof DomainError)) throw e;
    await tx.query(`UPDATE production_orders SET status = 'paused', pause_reason = $2, current_step = $3, updated_at = $4 WHERE id = $1`, [o.id, e.message, index, at]);
    await notify(tx, { worldId: o.world_id, companyId: o.company_id, type: 'PRODUCTION_ORDER_PAUSED',
      message: `Ordine «${ORDER_RECIPES[o.recipe].name}» in pausa prima di ${processes[step.process as ProcessCode].name.toLowerCase()}: ${e.message}` });
    return null;
  }
}

/** Output effettivo di una fase dell'ordine (prodotto atteso, disponibile). */
async function outputsOf(q: Queryable, operationId: string, product: string) {
  return (await many<{ id: string }>(q, `SELECT id FROM inventory_lots WHERE source_operation_id = $1 AND product_code = $2 AND status = 'available' AND quantity > reserved_quantity`,
    [operationId, product])).map((r) => r.id);
}

/** Chiamata a fine operazione: avvia la fase successiva sull'output effettivo, o chiude l'ordine. */
export async function advanceProductionOrder(tx: Tx, op: { id: string; payload: Record<string, unknown> }, at: Date, how: 'completed' | 'cancelled') {
  const ref = op.payload.productionOrder as { id: string; step: number } | undefined;
  if (!ref) return;
  const o = await maybeOne<OrderRow>(tx, 'SELECT * FROM production_orders WHERE id = $1 FOR UPDATE', [ref.id]);
  if (!o || o.status === 'completed' || o.status === 'cancelled') return;
  if (how === 'cancelled') {
    await tx.query(`UPDATE production_orders SET status = 'paused', pause_reason = 'Fase interrotta dal giocatore', updated_at = $2 WHERE id = $1`, [o.id, at]);
    return;
  }
  o.steps[ref.step] = { ...o.steps[ref.step]!, status: 'completed' };
  const next = ref.step + 1;
  if (next >= o.steps.length) {
    await tx.query(`UPDATE production_orders SET steps = $2, status = 'completed', completed_at = $3, updated_at = $3 WHERE id = $1`, [o.id, JSON.stringify(o.steps), at]);
    await notify(tx, { worldId: o.world_id, companyId: o.company_id, type: 'PRODUCTION_ORDER_COMPLETED', message: `Ordine «${ORDER_RECIPES[o.recipe].name}» completato` });
    return;
  }
  const lotIds = await outputsOf(tx, op.id, o.steps[ref.step]!.outputProduct);
  await tx.query(`UPDATE production_orders SET steps = $2, updated_at = $3 WHERE id = $1`, [o.id, JSON.stringify(o.steps), at]);
  if (lotIds.length === 0) {
    await tx.query(`UPDATE production_orders SET status = 'paused', pause_reason = 'Nessun output disponibile dalla fase precedente', current_step = $2, updated_at = $3 WHERE id = $1`, [o.id, next, at]);
    return;
  }
  await startStep(tx, o, next, lotIds, at, false);
}

/** Ripresa di un ordine in pausa dalla fase non avviata, sull'output già prodotto. */
export async function resumeProductionOrder(tx: Tx, i: { companyId: string; orderId: string; at: Date }) {
  const o = await maybeOne<OrderRow>(tx, 'SELECT * FROM production_orders WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.orderId, i.companyId]);
  if (!o) throw new DomainError('NOT_FOUND', 'Ordine inesistente');
  if (o.status !== 'paused') throw new DomainError('RESOURCE_BUSY', 'L’ordine non è in pausa');
  const idx = o.current_step;
  const prev = idx > 0 ? o.steps[idx - 1]! : null;
  if (o.steps[idx]!.status === 'running') throw new DomainError('RESOURCE_BUSY', 'La fase è già in corso');
  const lotIds = prev?.operationId ? await outputsOf(tx, prev.operationId, prev.outputProduct) : [];
  if (lotIds.length === 0) throw new DomainError('NO_STOCK', 'Nessun semilavorato disponibile per riprendere l’ordine');
  return startStep(tx, o, idx, lotIds, i.at, true);
}

export async function listProductionOrders(q: Queryable, companyId: string) {
  const rows = await many<OrderRow & { created_at: Date; pause_reason: string | null; completed_at: Date | null }>(q,
    'SELECT * FROM production_orders WHERE company_id = $1 ORDER BY created_at DESC LIMIT 50', [companyId]);
  return rows.map((o) => ({ id: o.id, recipe: o.recipe, name: ORDER_RECIPES[o.recipe]?.name ?? o.recipe, status: o.status, currentStep: o.current_step,
    pauseReason: o.pause_reason, createdAt: new Date(o.created_at).toISOString(), completedAt: o.completed_at ? new Date(o.completed_at).toISOString() : null,
    steps: o.steps.map((s) => ({ process: s.process, name: processes[s.process as ProcessCode].name, status: s.status, operationId: s.operationId, outputProduct: s.outputProduct })) }));
}

