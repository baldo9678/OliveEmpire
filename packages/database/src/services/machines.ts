import { machineSpec, machineWear } from '@olive/balance';
import { DomainError } from '@olive/shared';
import {
  conditionAfterMaintenance, extraCostShare, machineFactor, rollBreakdown, roundCent, seasonAt, structuralLimit, toMoneyString,
  wearPerHour, D,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds, loadWorldCtx } from './context';
import { postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';
import { scheduleEvent } from './scheduler';
import { registerTank } from './containers';

/**
 * Ciclo di vita delle macchine (catalogo v3.0 §5, manuale v1.2 §8): installazione con ore e costo,
 * usura per ora di lavoro, manutenzione a pagamento, guasti con RNG persistente.
 */

const HOUR = 3_600_000;

export interface AssetRow {
  id: string; world_id: string; company_id: string; facility_id: string; asset_code: string; size: string;
  acquisition_cost: string; installation_cost: string; condition: string; state: 'installing' | 'ready' | 'maintenance' | 'broken';
  available_at: Date | null; work_hours: string; acquired_at: Date;
}

export const STATE_LABELS: Record<AssetRow['state'], string> = {
  installing: 'in installazione', ready: 'pronta', maintenance: 'in manutenzione', broken: 'guasta, in riparazione',
};

/** Disponibile: pronta, oppure l'intervento è terminato (controllo pigro sull'istante di fine). */
export const isAvailable = (a: Pick<AssetRow, 'state' | 'available_at'>, at: Date) =>
  a.state === 'ready' || (!!a.available_at && new Date(a.available_at).getTime() <= at.getTime());

export const effectiveState = (a: Pick<AssetRow, 'state' | 'available_at'>, at: Date): AssetRow['state'] => (isAvailable(a, at) ? 'ready' : a.state);

/** Età della macchina in annate di gioco intere dall'acquisto. */
export async function machineAge(q: Queryable, a: Pick<AssetRow, 'world_id' | 'acquired_at'>, at: Date): Promise<number> {
  const ctx = await loadWorldCtx(q, a.world_id);
  return Math.max(0, seasonAt(ctx.epoch, at).seasonNo - seasonAt(ctx.epoch, new Date(a.acquired_at)).seasonNo);
}

/** Verifica che la macchina possa lavorare ora (motivo leggibile altrimenti). */
export function assertUsable(a: AssetRow, at: Date, name: string) {
  if (!isAvailable(a, at)) {
    const until = a.available_at ? new Date(a.available_at).toISOString().slice(11, 16) : '';
    throw new DomainError('RESOURCE_BUSY', `${name} ${STATE_LABELS[a.state]}${until ? ` fino alle ${until} UTC` : ''}`);
  }
  if (Number(a.condition) < machineWear.minOperating) {
    throw new DomainError('RESOURCE_BUSY', `${name}: stato ${Number(a.condition).toFixed(0)}%, sotto il ${machineWear.minOperating}% la macchina è ferma. Serve una manutenzione.`);
  }
}

export const assetSelect = `SELECT id, world_id, company_id, facility_id, asset_code, size, acquisition_cost, installation_cost, condition, state,
  available_at, work_hours, acquired_at FROM company_assets`;

/** Fattore di capacità e maggiori consumi per lo stato della macchina. */
export function conditionEffects(condition: number) {
  return { factor: machineFactor(condition), extraCost: extraCostShare(condition) };
}

/**
 * Usura e possibili guasti delle macchine di un'operazione dopo `hours` di lavoro effettivo.
 * Restituisce il guasto (se c'è): la riparazione matura come servizio (5500 ↔ 2300) e la macchina
 * resta ferma per le ore del guasto; l'operazione riprende da sola a riparazione conclusa.
 */
export async function wearMachines(
  tx: Tx, i: { assetIds: string[]; operationId: string; hours: number; at: Date; tickKey: string; failures: boolean },
): Promise<{ assetId: string; name: string; until: Date; cost: string } | null> {
  if (i.hours <= 0 || i.assetIds.length === 0) return null;
  let broke: { assetId: string; name: string; until: Date; cost: string } | null = null;
  for (const id of i.assetIds) {
    const a = await maybeOne<AssetRow>(tx, `${assetSelect} WHERE id = $1 FOR UPDATE`, [id]);
    if (!a) continue;
    const m = machineSpec(a.asset_code, a.size);
    if (!m) continue;
    const before = Number(a.condition);
    let after = Math.max(0, before - wearPerHour(m.kind) * i.hours);
    await tx.query('UPDATE company_assets SET condition = $2, work_hours = work_hours + $3 WHERE id = $1', [id, after.toFixed(2), i.hours.toFixed(4)]);
    if (!i.failures || broke) continue;
    const key = `${i.tickKey}:${id}`;
    const age = await machineAge(tx, a, i.at);
    const b = rollBreakdown(key, before, age, i.hours);
    if (!b) continue;
    after = Math.max(0, after - b.conditionLoss);
    const cost = roundCent(D(a.acquisition_cost).times(b.costPct.toFixed(6)));
    const until = new Date(i.at.getTime() + Math.round(b.hours * HOUR));
    const ev = await maybeOne<{ id: string }>(tx,
      `INSERT INTO machine_events(world_id, company_id, asset_id, kind, code, cost, condition_before, condition_after, operation_id, rng_key, started_at, ends_at)
       VALUES ($1,$2,$3,'breakdown',$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING id`,
      [a.world_id, a.company_id, id, b.code, toMoneyString(cost), before.toFixed(2), after.toFixed(2), i.operationId, key, i.at, until]);
    if (!ev) continue; // stesso tick già elaborato
    await tx.query(`UPDATE company_assets SET condition = $2, state = 'broken', available_at = $3 WHERE id = $1`, [id, after.toFixed(2), until]);
    if (cost.gt(0)) {
      await postEntry(tx, { companyId: a.company_id, eventId: `machine-repair:${ev.id}`, postingKey: 'repair', effectiveAt: i.at,
        description: `${b.name}: riparazione ${m.name} ${a.size} (ricambi e lavoro)`,
        lines: [{ accountCode: '5500', debit: toMoneyString(cost) }, { accountCode: '2300', credit: toMoneyString(cost) }] });
    }
    await scheduleEvent(tx, { worldId: a.world_id, companyId: a.company_id, type: 'MACHINE_AVAILABLE', executeAt: until,
      payload: { assetId: id, resumeOperationId: i.operationId }, idempotencyKey: `machine-available:${ev.id}` });
    await notify(tx, { worldId: a.world_id, companyId: a.company_id, type: 'MACHINE_BREAKDOWN',
      message: `${b.name} su ${m.name} ${a.size}: ferma circa ${b.hours < 1 ? `${Math.round(b.hours * 60)} min` : `${b.hours.toFixed(1).replace('.', ',')} h`}, riparazione € ${toMoneyString(cost)} (pagata a fine annata). La lavorazione riprende da sola.` });
    broke = { assetId: id, name: m.name, until, cost: toMoneyString(cost) };
  }
  return broke;
}

export interface MaintenanceOption {
  code: string; name: string; cost: string; hours: number; conditionAfter: number; gain: number;
}

export async function maintenanceOptions(q: Queryable, companyId: string, assetId: string, at: Date) {
  const a = await maybeOne<AssetRow>(q, `${assetSelect} WHERE id = $1 AND company_id = $2 AND status = 'installed'`, [assetId, companyId]);
  if (!a) throw new DomainError('NOT_FOUND', 'Macchina inesistente');
  const age = await machineAge(q, a, at);
  const cond = Number(a.condition);
  const options: MaintenanceOption[] = machineWear.maintenance.map((m) => {
    const after = conditionAfterMaintenance(m.code, cond, age);
    return { code: m.code, name: m.name, cost: toMoneyString(roundCent(D(a.acquisition_cost).times(m.pct))), hours: m.hours,
      conditionAfter: Number(after.toFixed(2)), gain: Number((after - cond).toFixed(2)) };
  });
  return { asset: a, age, condition: cond, structuralLimit: structuralLimit(age), options };
}

/** Manutenzione avviata dal giocatore: pagata subito, macchina ferma per le ore dell'intervento. */
export async function maintainMachine(tx: Tx, i: { worldId: string; companyId: string; assetId: string; code: string; at: Date }) {
  await tx.query('SELECT id FROM company_assets WHERE id = $1 FOR UPDATE', [i.assetId]);
  const { asset: a, options, condition } = await maintenanceOptions(tx, i.companyId, i.assetId, i.at);
  const m = machineSpec(a.asset_code, a.size)!;
  const opt = options.find((o) => o.code === i.code);
  if (!opt) throw new DomainError('VALIDATION_ERROR', 'Tipo di manutenzione sconosciuto');
  if (!isAvailable(a, i.at)) throw new DomainError('RESOURCE_BUSY', `${m.name} ${STATE_LABELS[a.state]}`);
  const busy = await maybeOne(tx, `SELECT 1 FROM operations WHERE (machine_id = $1 OR payload->'lineMachineIds' ? $1::text) AND status IN ('running','blocked','paused','queued')`, [a.id]);
  if (busy) throw new DomainError('RESOURCE_BUSY', `${m.name} sta lavorando: interrompi o attendi la fine della lavorazione`);
  if (opt.gain <= 0) throw new DomainError('VALIDATION_ERROR', `Stato già al limite strutturale dell’età (${Math.round(opt.conditionAfter)}%)`);
  await assertFunds(tx, i.companyId, opt.cost);
  const until = new Date(i.at.getTime() + opt.hours * HOUR);
  const ev = await one<{ id: string }>(tx,
    `INSERT INTO machine_events(world_id, company_id, asset_id, kind, code, cost, condition_before, condition_after, started_at, ends_at)
     VALUES ($1,$2,$3,'maintenance',$4,$5,$6,$7,$8,$9) RETURNING id`,
    [i.worldId, i.companyId, a.id, opt.code, opt.cost, condition.toFixed(2), opt.conditionAfter.toFixed(2), i.at, until]);
  await tx.query(`UPDATE company_assets SET condition = $2, state = 'maintenance', available_at = $3 WHERE id = $1`, [a.id, opt.conditionAfter.toFixed(2), until]);
  await postEntry(tx, { companyId: i.companyId, eventId: `machine-maintenance:${ev.id}`, postingKey: 'maintenance', effectiveAt: i.at,
    description: `${opt.name} ${m.name} ${a.size}`,
    lines: [{ accountCode: '5500', debit: opt.cost }, { accountCode: '1000', credit: opt.cost }] });
  await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'MACHINE_AVAILABLE', executeAt: until,
    payload: { assetId: a.id }, idempotencyKey: `machine-available:${ev.id}` });
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'MACHINE_MAINTENANCE_STARTED', aggregateType: 'asset', aggregateId: a.id,
    payload: { code: opt.code, cost: opt.cost, conditionAfter: opt.conditionAfter }, actor: `company:${i.companyId}` });
  return { assetId: a.id, ...opt, availableAt: until.toISOString() };
}

/**
 * Fine di installazione, manutenzione o riparazione. Crea il silos come ubicazione a installazione
 * finita e riprende la lavorazione ferma per il guasto (idempotente).
 */
export async function machineAvailable(
  tx: Tx, i: { assetId: string; resumeOperationId?: string; at: Date },
  resume: (tx: Tx, r: { companyId: string; operationId: string; at: Date }) => Promise<unknown>,
) {
  const a = await maybeOne<AssetRow>(tx, `${assetSelect} WHERE id = $1 FOR UPDATE`, [i.assetId]);
  if (!a || a.state === 'ready') return;
  if (a.available_at && new Date(a.available_at).getTime() > i.at.getTime()) return; // intervento successivo ancora in corso
  const was = a.state;
  await tx.query(`UPDATE company_assets SET state = 'ready', available_at = NULL WHERE id = $1`, [a.id]);
  const m = machineSpec(a.asset_code, a.size)!;
  if (was === 'installing' && m.kind === 'storage') {
    const n = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM storage_locations WHERE facility_id = $1 AND type = 'silo'`, [a.facility_id]);
    await tx.query(
      `INSERT INTO storage_locations(world_id, company_id, facility_id, asset_id, type, name, capacity, unit, decay_class)
       VALUES ($1,$2,$3,$4,'silo',$5,$6,'l','oilSilosOrdinary') ON CONFLICT DO NOTHING`,
      [a.world_id, a.company_id, a.facility_id, a.id, `Silos ${Number(n.n) + 1} (${m.capacity.toLocaleString('it-IT')} l)`, m.capacity]);
  }
  // v3.1 §2.1: il silo in vetroresina diventa un contenitore multifunzione a installazione finita.
  if (was === 'installing' && m.kind === 'container') await registerTank(tx, a, i.at);
  const labels = { installing: 'installazione completata', maintenance: 'manutenzione completata', broken: 'riparazione completata' } as const;
  await notify(tx, { worldId: a.world_id, companyId: a.company_id, type: 'MACHINE_AVAILABLE', message: `${m.name} ${a.size}: ${labels[was as keyof typeof labels]}, macchina pronta` });
  if (i.resumeOperationId) {
    const op = await maybeOne<{ status: string; blocked_reason: string | null; company_id: string }>(tx,
      'SELECT status, blocked_reason, company_id FROM operations WHERE id = $1', [i.resumeOperationId]);
    if (op?.status === 'blocked' && op.blocked_reason === 'MACHINE_BREAKDOWN') {
      // Le altre macchine della linea devono essere disponibili; altrimenti resta ferma e si riprende a mano.
      const others = await many<AssetRow>(tx, `${assetSelect} WHERE state <> 'ready' AND id IN (
        SELECT (jsonb_array_elements_text(coalesce(payload->'lineMachineIds','[]'::jsonb)))::uuid FROM operations WHERE id = $1
        UNION SELECT machine_id FROM operations WHERE id = $1 AND machine_id IS NOT NULL)`, [i.resumeOperationId]);
      if (others.every((o) => isAvailable(o, i.at))) await resume(tx, { companyId: op.company_id, operationId: i.resumeOperationId, at: i.at });
    }
  }
}
