import { DomainError } from '@olive/shared';
import { D, type DecimalLike } from '@olive/simulation';
import { continuousEndAt, effectiveRatePerRealH, eventSpec, tickDelta } from '@olive/simulation/v3522';
import { maybeOne, one, type Tx } from '../../db';
import { writeOutbox } from '../outbox';
import { scheduleEvent, type HandlerRegistry } from '../scheduler';
import { loadWorldV3522 } from './context';
import { bookResources, releaseResources, type ResourceRequest } from './reservations';

/**
 * M01-c — Job continui del motore 3.5.22 con output progressivo (Master §2, §18): inizio/fine, delta operativo
 * per tick (`clock.production_tick_min`), ultimo intervallo parziale, completamento allo stesso istante dopo l'ultimo
 * output. Recupero offline: lo scheduler condiviso elabora gli arretrati in ordine con il clock logico dell'evento;
 * ogni tick è registrato una volta (engine_job_ticks), quindi replay e retry non duplicano output.
 * Gli effetti di dominio dell'output (lotti, costi) sono forniti dai moduli M03/M04 tramite `JobKind`.
 */

export interface EngineJobRow {
  id: string; world_id: string; company_id: string; kind: string; status: string; balance_version_id: string;
  start_at: Date; end_at: Date; rate_per_real_h: string; total_qty: string; unit: string; produced_qty: string;
  last_tick_at: Date | null; payload: Record<string, unknown>; idempotency_key: string;
}

export interface JobKind {
  /** Applica l'output maturato nell'intervallo (stessa transazione del tick). */
  applyOutput(tx: Tx, job: EngineJobRow, delta: DecimalLike, at: Date): Promise<void>;
  /** Chiusura del job (rilascio risorse residue già gestito dal motore). */
  complete?(tx: Tx, job: EngineJobRow, at: Date): Promise<void>;
}
export type JobKindRegistry = Readonly<Record<string, JobKind>>;

export interface StartContinuousJobInput {
  worldId: string;
  companyId: string;
  kind: string;
  startAt: Date;
  /** Capacità nominale per ora operativa simulata (dal registro, letta dal modulo chiamante). */
  nominalPerWorkH: DecimalLike;
  /** Ore operative giornaliere (agri_work_h_day, harvest_work_h_day o turno industriale). */
  workHPerDay: DecimalLike;
  /** Fattori di condizione/R&D già calcolati dal modulo; default 1. */
  factor?: DecimalLike;
  totalQty: DecimalLike;
  unit: 'kg' | 'l' | 'unit' | 'ha' | 'h';
  idempotencyKey: string;
  resources?: Array<Omit<ResourceRequest, 'from' | 'to'>>;
  payload?: Record<string, unknown>;
}

const tickKey = (jobId: string, at: Date) => `job:${jobId}:tick:${at.toISOString()}`;

/** Avvia un job (commit atomico idempotente): calcola ritmo e fine, prenota le risorse, programma il primo tick. */
export async function startContinuousJob(tx: Tx, input: StartContinuousJobInput, kinds: JobKindRegistry): Promise<EngineJobRow> {
  if (!kinds[input.kind]) throw new DomainError('VALIDATION_ERROR', `Tipo di job ${input.kind} non disponibile nel motore 3.5.22`);
  const prev = await maybeOne<EngineJobRow>(tx, 'SELECT * FROM engine_jobs WHERE company_id = $1 AND idempotency_key = $2', [input.companyId, input.idempotencyKey]);
  if (prev) return prev;
  const w = await loadWorldV3522(tx, input.worldId);
  const rate = effectiveRatePerRealH(w.clock, input.nominalPerWorkH, input.workHPerDay, input.factor ?? 1);
  const endAt = continuousEndAt({ startAt: input.startAt, ratePerRealH: rate, totalQty: input.totalQty });
  const job = await one<EngineJobRow>(tx,
    `INSERT INTO engine_jobs(world_id, company_id, kind, balance_version_id, start_at, end_at, rate_per_real_h, total_qty, unit, payload, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [input.worldId, input.companyId, input.kind, w.balanceVersionId, input.startAt, endAt, rate.toDecimalPlaces(10).toString(),
     D(input.totalQty).toString(), input.unit, JSON.stringify(input.payload ?? {}), input.idempotencyKey]);
  if (input.resources?.length) {
    await bookResources(tx, { worldId: input.worldId, companyId: input.companyId, sourceType: 'engine_job', sourceId: job.id,
      resources: input.resources.map((r) => ({ ...r, from: input.startAt, to: endAt })) });
  }
  const first = new Date(Math.min(input.startAt.getTime() + w.clock.productionTickMin * 60_000, endAt.getTime()));
  await scheduleEvent(tx, { worldId: input.worldId, companyId: input.companyId, type: 'OPERATION_OUTPUT_TICK', ...eventSpec('OPERATION_OUTPUT_TICK'),
    executeAt: first, payload: { jobId: job.id }, idempotencyKey: tickKey(job.id, first) });
  await scheduleEvent(tx, { worldId: input.worldId, companyId: input.companyId, type: 'OPERATION_COMPLETE', ...eventSpec('OPERATION_COMPLETE'),
    executeAt: endAt, payload: { jobId: job.id }, idempotencyKey: `job:${job.id}:complete` });
  return job;
}

/** Tick di output all'istante logico `at`: delta = cumulato(at) − prodotto, registrato una volta. */
export async function outputTick(tx: Tx, jobId: string, at: Date, kinds: JobKindRegistry): Promise<{ delta: string; replay: boolean }> {
  const job = await one<EngineJobRow>(tx, 'SELECT * FROM engine_jobs WHERE id = $1 FOR UPDATE', [jobId]);
  if (job.status !== 'running') return { delta: '0', replay: true };
  const kind = kinds[job.kind];
  if (!kind) throw new Error(`Nessun handler per il tipo di job ${job.kind}`);
  const spec = { startAt: new Date(job.start_at), ratePerRealH: job.rate_per_real_h, totalQty: job.total_qty };
  const delta = tickDelta(spec, at, job.produced_qty);
  const cumulative = D(job.produced_qty).plus(delta);
  const ins = await tx.query(`INSERT INTO engine_job_ticks(job_id, tick_at, delta_qty, cumulative) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [jobId, at, delta.toString(), cumulative.toString()]);
  if (!ins.rowCount) return { delta: '0', replay: true };
  if (delta.gt(0)) await kind.applyOutput(tx, job, delta, at);
  await tx.query('UPDATE engine_jobs SET produced_qty = $2, last_tick_at = $3 WHERE id = $1', [jobId, cumulative.toString(), at]);
  const endAt = new Date(job.end_at);
  if (at.getTime() < endAt.getTime()) {
    const w = await loadWorldV3522(tx, job.world_id);
    const next = new Date(Math.min(at.getTime() + w.clock.productionTickMin * 60_000, endAt.getTime()));
    await scheduleEvent(tx, { worldId: job.world_id, companyId: job.company_id, type: 'OPERATION_OUTPUT_TICK', ...eventSpec('OPERATION_OUTPUT_TICK'),
      executeAt: next, payload: { jobId }, idempotencyKey: tickKey(jobId, next) });
  }
  return { delta: delta.toString(), replay: false };
}

/** Completamento: dopo l'ultimo tick (stesso istante, priorità successiva). Verifica che l'output sia completo. */
export async function completeJob(tx: Tx, jobId: string, at: Date, kinds: JobKindRegistry): Promise<boolean> {
  const job = await one<EngineJobRow>(tx, 'SELECT * FROM engine_jobs WHERE id = $1 FOR UPDATE', [jobId]);
  if (job.status !== 'running') return false;
  if (!D(job.produced_qty).eq(job.total_qty)) throw new Error(`Job ${jobId}: completamento con output incompleto (${job.produced_qty}/${job.total_qty})`);
  await tx.query(`UPDATE engine_jobs SET status = 'completed', completed_at = $2 WHERE id = $1`, [jobId, at]);
  await releaseResources(tx, job.company_id, 'engine_job', jobId, 'completed');
  await kinds[job.kind]?.complete?.(tx, job, at);
  await writeOutbox(tx, { worldId: job.world_id, companyId: job.company_id, type: 'OPERATION_COMPLETED', aggregateType: 'engine_job', aggregateId: jobId,
    payload: { kind: job.kind, totalQty: job.total_qty, unit: job.unit }, actor: 'engine:3.5.22' });
  return true;
}

/** Handler dello scheduler per il motore 3.5.22 (annate + job). */
export function jobHandlersV3522(kinds: JobKindRegistry): HandlerRegistry {
  return {
    OPERATION_OUTPUT_TICK: async ({ tx, event, logicalNow }) => { await outputTick(tx, String(event.payload.jobId), logicalNow, kinds); },
    OPERATION_COMPLETE: async ({ tx, event, logicalNow }) => { await completeJob(tx, String(event.payload.jobId), logicalNow, kinds); },
  };
}
