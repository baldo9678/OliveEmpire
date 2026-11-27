import { farmEquipment, implementFor } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, machineEffects, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds, loadWorldCtx } from './context';
import { postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';
import { takeUsedOffer } from './used-machines';
import { effectiveState, isAvailable, machineAge, type AssetRow } from './machines';

/**
 * Mezzi agricoli propri (catalogo v3.0 «Farm Asset», manuale v1.2 §8). Cespiti dell'azienda, con una
 * regione di ricovero ma usabili su tutti i suoi uliveti (decisione del proprietario); si usurano, si
 * manutengono e si guastano come le macchine degli stabilimenti. Un trattore traina un attrezzo alla volta.
 */

export interface FarmEquipmentRow extends AssetRow { region_id: string; region_code: string; busy_op: string | null; busy_type: string | null }

const equipOf = (code: string) => farmEquipment.find((e) => e.code === code) ?? null;

/** Mezzi agricoli dell'azienda (eventualmente di una regione), con l'operazione che li sta usando. */
export async function farmEquipmentOf(q: Queryable, companyId: string, regionId?: string): Promise<FarmEquipmentRow[]> {
  return many<FarmEquipmentRow>(q,
    `SELECT a.id, a.world_id, a.company_id, a.facility_id, a.asset_code, a.size, a.acquisition_cost, a.installation_cost, a.condition, a.state, a.w_share, a.serial, a.origin_acquired_at,
            a.available_at, a.work_hours, a.acquired_at, a.region_id, r.code AS region_code,
            (SELECT o.id::text FROM operations o WHERE o.status IN ('running','blocked','paused','queued')
               AND (o.machine_id = a.id OR o.payload->'lineMachineIds' ? a.id::text) LIMIT 1) AS busy_op,
            (SELECT o.type FROM operations o WHERE o.status IN ('running','blocked','paused','queued')
               AND (o.machine_id = a.id OR o.payload->'lineMachineIds' ? a.id::text) LIMIT 1) AS busy_type
       FROM company_assets a JOIN regions r ON r.id = a.region_id
      WHERE a.company_id = $1 AND a.kind = 'farm' AND a.status = 'installed' ${regionId ? 'AND a.region_id = $2' : ''}
      ORDER BY a.acquired_at`, regionId ? [companyId, regionId] : [companyId]);
}

export interface OwnEquipmentPick {
  implement: { id: string; code: string; name: string; capacity: number; condition: number };
  tractor: { id: string; code: string; name: string; condition: number } | null;
  /** Litri di gasolio per ora di lavoro (trattore o mezzo semovente), maggiorati per l'usura. */
  fuelLph: number;
}

/**
 * Sceglie l'attrezzo (e il trattore, se serve) per una lavorazione con mezzi propri: il migliore
 * disponibile, libero e sopra lo stato minimo. Restituisce il motivo se manca qualcosa.
 */
export function pickOwnEquipment(list: FarmEquipmentRow[], task: string, method: string | undefined, at: Date): OwnEquipmentPick | { missing: string } {
  const spec = implementFor(task, method);
  if (!spec) return { missing: 'Per questa lavorazione non esistono mezzi propri: scegli contoterzi o manuale' };
  const usable = (a: FarmEquipmentRow) => !a.busy_op && isAvailable(a, at) && !machineEffects(a.asset_code, Number(a.condition), 0).stopped;
  const impls = list.filter((a) => a.asset_code === spec.code);
  if (impls.length === 0) return { missing: `Serve ${spec.name.toLowerCase()} in azienda: compralo in «Mezzi agricoli propri»` };
  const impl = impls.filter(usable).sort((a, b) => Number(b.condition) - Number(a.condition))[0];
  if (!impl) return { missing: `${spec.name}: occupato, in manutenzione, guasto o sotto il 20% di condizione` };
  let tractor: OwnEquipmentPick['tractor'] = null;
  if (spec.needsTractor) {
    const tr = list.filter((a) => equipOf(a.asset_code)?.role === 'tractor');
    if (tr.length === 0) return { missing: `${spec.name} va trainato: serve un trattore` };
    const t = tr.filter(usable).sort((a, b) => Number(b.condition) - Number(a.condition))[0];
    if (!t) return { missing: 'Nessun trattore libero e funzionante: attendi che finisca l’altra lavorazione o fai la manutenzione' };
    tractor = { id: t.id, code: t.asset_code, name: equipOf(t.asset_code)!.name, condition: Number(t.condition) };
  }
  // Capacità secondo lo stato dell'attrezzo (fattore delle macchine, v1.2 §8).
  // Consumo del mezzo che lavora: il trattore per gli attrezzi trainati, altrimenti l'attrezzo semovente; più consumi se usurato.
  const engine = tractor ? { code: tractor.code, condition: tractor.condition } : { code: impl.asset_code, condition: Number(impl.condition) };
  const fuelLph = (equipOf(engine.code)?.fuelLph ?? 0) * (1 + machineEffects(engine.code, engine.condition, 0).surcharge);
  return { implement: { id: impl.id, code: impl.asset_code, name: spec.name, capacity: spec.capacity * machineEffects(impl.asset_code, Number(impl.condition), 0).capacity, condition: Number(impl.condition) }, tractor, fuelLph };
}

/** Acquisto di un mezzo agricolo, consegnato subito nella regione scelta (D 1530 / A 1000). */
export async function buyFarmEquipment(tx: Tx, i: { worldId: string; companyId: string; code: string; regionCode: string; at: Date; usedOfferId?: string }) {
  const used = i.usedOfferId ? await takeUsedOffer(tx, { worldId: i.worldId, companyId: i.companyId, offerId: i.usedOfferId, at: i.at }) : null;
  if (used && used.kind !== 'farm') throw new DomainError('VALIDATION_ERROR', 'Questa offerta è una macchina da stabilimento');
  if (used) i.code = used.code;
  const e = equipOf(i.code);
  if (!e) throw new DomainError('VALIDATION_ERROR', 'Mezzo agricolo sconosciuto');
  const ctx = await loadWorldCtx(tx, i.worldId);
  const region = await maybeOne<{ id: string }>(tx,
    `SELECT r.id FROM regions r JOIN world_regions wr ON wr.region_id = r.id AND wr.world_id = $1 AND wr.enabled
      WHERE r.code = $2 AND r.balance_version_id = $3`, [i.worldId, i.regionCode, ctx.balanceVersionId]);
  if (!region) throw new DomainError('REGION_NOT_AVAILABLE', 'Regione non disponibile');
  const price = used ? used.price : e.price;
  await assertFunds(tx, i.companyId, price);
  const a = await one<{ id: string }>(tx,
    `INSERT INTO company_assets(world_id, company_id, facility_id, region_id, kind, asset_code, size, acquisition_cost, installation_cost, condition, acquired_at, state,
       w_share, work_hours, origin_acquired_at, serial)
     VALUES ($1,$2,NULL,$3,'farm',$4,'M',$5,0,$6,$7,'ready',$8,$9,$10, coalesce($11, 'OE-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)))) RETURNING id`,
    [i.worldId, i.companyId, region.id, e.code, price, used?.condition ?? e.initialCondition, i.at, used?.wShare ?? 0, used?.workHours ?? 0, used?.originAcquiredAt ?? i.at, used?.serial ?? null]);
  await postEntry(tx, { companyId: i.companyId, eventId: `farm-equipment:${a.id}`, postingKey: 'purchase', effectiveAt: i.at,
    description: `Acquisto ${e.name}${used ? ` usato (${used.serial})` : ''} (${i.regionCode})`, lines: [{ accountCode: '1530', debit: price }, { accountCode: '1000', credit: price }] });
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'FARM_EQUIPMENT_BOUGHT', aggregateType: 'asset', aggregateId: a.id,
    payload: { code: e.code, price: e.price }, actor: `company:${i.companyId}` });
  await notify(tx, { worldId: i.worldId, companyId: i.companyId, type: 'FARM_EQUIPMENT_BOUGHT', message: `Acquistato ${e.name} per € ${e.price}` });
  return { assetId: a.id, code: e.code, price: toMoneyString(D(price)), ...(used ? { serial: used.serial, used: true } : {}) };
}

/** Elenco per l'interfaccia: stato, usura, ore di lavoro, operazione in corso. */
export async function listFarmEquipment(q: Queryable, companyId: string, at: Date) {
  const rows = await farmEquipmentOf(q, companyId);
  const out = [];
  for (const a of rows) {
    const e = equipOf(a.asset_code)!;
    out.push({
      id: a.id, code: a.asset_code, name: e.name, role: e.role, task: e.task ?? null, method: e.method ?? null, regionCode: a.region_code,
      capacity: e.capacity, unit: e.unit, needsTractor: !!e.needsTractor, price: e.price, condition: Number(a.condition),
      capacityFactor: machineEffects(a.asset_code, Number(a.condition), 0).capacity, state: effectiveState(a, at), availableAt: isAvailable(a, at) ? null : a.available_at,
      workHours: Number(a.work_hours), ageSeasons: await machineAge(q, a, at), busy: a.busy_op ? { operationId: a.busy_op, type: a.busy_type } : null,
    });
  }
  return { equipment: out, catalog: farmEquipment.map((e) => ({ ...e })) };
}
