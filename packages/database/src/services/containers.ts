import { drumSpec, machineSpec, processes, processingSegments, tableOliveContainers, tableTreatments, treatmentYield, type ProcessingSegment } from '@olive/balance';
import { DomainError } from '@olive/shared';
import {
  cleaningCost, containerCapacity, containerOperatingFactor, containerPhaseCost, D, loadCostPerKg, roundCent, roundQty, segmentQuality, toMoneyString,
  type ContainerKind, type Decimal,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds } from './context';
import { currentQuality, locationUsageKg, type LotRow } from './inventory';
import { postEntry } from './ledger';
import { addOutput, consumeReserved, outputCertifications, productOf } from './lot-ops';
import { isAvailable, type AssetRow, assetSelect } from './machines';
import { notify } from './outbox';

/**
 * Aggiornamento v3.1 — contenitori multifunzione delle olive da mensa (§2, §3, §6).
 * Silos in vetroresina (cespiti installati) e fusti alimentari riutilizzabili (imballaggi riutilizzabili
 * a 1230). Ogni contenitore è un'ubicazione con al più un lotto: carico, deamarizzazione, maturazione e
 * conservazione avvengono nello stesso contenitore; il completamento di una fase aggiorna il lotto in
 * loco (nessuna copia nel magazzino generico). Svuotato, il contenitore torna sporco (trigger) e va pulito.
 */

export const CONTAINER_PHASES = ['table_load', 'debittering', 'fermentation', 'container_cleaning', 'treatment_do', 'treatment_sv'] as const;
export const CONTAINER_BATCH = ['debittering', 'fermentation', 'container_cleaning', 'treatment_do', 'treatment_sv'] as const;
const TREATMENT_METHOD = { treatment_do: 'do', treatment_sv: 'sv' } as const;
export const isTreatment = (t: string): t is 'treatment_do' | 'treatment_sv' => t === 'treatment_do' || t === 'treatment_sv';
export type ContainerBatchPhase = (typeof CONTAINER_BATCH)[number];
export const isContainerBatch = (t: string): t is ContainerBatchPhase => (CONTAINER_BATCH as readonly string[]).includes(t);

export type ContainerState = 'EMPTY_CLEAN' | 'RAW_STORED' | 'DEBITTERING' | 'DEBITTERED' | 'CURING' | 'CURED_STORED' | 'EMPTY_DIRTY' | 'CLEANING';
export const CONTAINER_STATE_LABELS: Record<ContainerState, string> = {
  EMPTY_CLEAN: 'Vuoto e pulito', RAW_STORED: 'Olive crude in attesa', DEBITTERING: 'In deamarizzazione', DEBITTERED: 'Deamarizzate',
  CURING: 'In salamoia e maturazione', CURED_STORED: 'Olive trattate in conservazione', EMPTY_DIRTY: 'Vuoto da pulire', CLEANING: 'In pulizia',
};

export interface ContainerRow {
  id: string; world_id: string; company_id: string; facility_id: string; kind: ContainerKind; type_code: string; variant: string; asset_id: string | null;
  location_id: string; seq: number; useful_capacity_kg: string; gross_volume_l: string; tare_kg: string; operating_factor: string; state: ContainerState;
  liquid_l: string; book_value: string; status: string; operation_id: string | null; acquired_at: Date;
}

const nameOf = (c: Pick<ContainerRow, 'kind' | 'variant' | 'seq'>) =>
  c.kind === 'drum' ? `Fusto ${c.variant} kg n. ${c.seq}` : `Silo vetroresina ${c.variant} n. ${c.seq}`;

async function facilityRow(q: Queryable, companyId: string, facilityId: string, lock = false) {
  const f = await maybeOne<{ id: string; world_id: string; status: string; food_grade: boolean; name: string; wage_index: string; region_id: string }>(q,
    `SELECT f.id, f.world_id, f.status, f.food_grade, f.name, r.wage_index, f.region_id FROM facilities f JOIN regions r ON r.id = f.region_id
      WHERE f.id = $1 AND f.company_id = $2${lock ? ' FOR UPDATE OF f' : ''}`, [facilityId, companyId]);
  if (!f) throw new DomainError('NOT_FOUND', 'Stabilimento inesistente');
  return f;
}

async function warehouseOf(q: Queryable, facilityId: string) {
  return maybeOne<{ id: string; capacity: string }>(q, `SELECT id, capacity FROM storage_locations WHERE facility_id = $1 AND type = 'facility_warehouse'`, [facilityId]);
}

/**
 * Acquisto di fusti alimentari riutilizzabili (v3.1 §2.2): ogni fusto è un contenitore fisico nel
 * magazzino dello stabilimento (ne occupa lo spazio con la tara). Valore a 1230 una sola volta: il
 * riuso non costa nulla; il costo passa alla vendita quando il fusto è ceduto con la merce.
 */
export async function buyDrums(tx: Tx, i: { worldId: string; companyId: string; facilityId: string; nominal: number; count: number; at: Date }) {
  const f = await facilityRow(tx, i.companyId, i.facilityId, true);
  if (f.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Stabilimento non ancora operativo');
  if (!f.food_grade) throw new DomainError('VALIDATION_ERROR', 'I fusti alimentari per le olive da mensa servono in uno stabilimento alimentare');
  const d = drumSpec(i.nominal);
  if (!d) throw new DomainError('VALIDATION_ERROR', 'Formato di fusto sconosciuto (50, 100, 150, 200 o 250 kg nominali)');
  if (!Number.isInteger(i.count) || i.count < 1 || i.count > 2000) throw new DomainError('VALIDATION_ERROR', 'Da 1 a 2.000 fusti per ordine');
  const wh = await warehouseOf(tx, f.id);
  if (!wh) throw new DomainError('NO_CAPACITY', 'Lo stabilimento non ha area di magazzino per i fusti');
  await tx.query('SELECT id FROM storage_locations WHERE id = $1 FOR UPDATE', [wh.id]);
  const freeKg = Number(wh.capacity) - (await locationUsageKg(tx, wh.id));
  const needKg = d.tareKg * i.count;
  if (needKg > freeKg + 1e-6) throw new DomainError('NO_CAPACITY', `Spazio insufficiente in magazzino per ${i.count} fusti vuoti`, { freeKg: roundQty(Math.max(0, freeKg)) });
  const cost = roundCent(D(d.price).times(i.count));
  await assertFunds(tx, i.companyId, cost);
  const start = Number((await one<{ n: string }>(tx, `SELECT coalesce(max(seq),0)::text AS n FROM container_instances WHERE facility_id = $1 AND kind = 'drum'`, [f.id])).n) + 1;
  const end = start + i.count - 1;
  const cap = containerCapacity('drum', String(i.nominal));
  await tx.query(
    `WITH locs AS (
       INSERT INTO storage_locations(world_id, company_id, facility_id, type, name, capacity, unit, decay_class, parent_location_id)
       SELECT $1, $2, $3, 'container', 'Fusto ' || $4::text || ' kg n. ' || s, $5, 'kg', 'treatedOlives', $6 FROM generate_series($7::int, $8::int) s
       RETURNING id, name)
     INSERT INTO container_instances(world_id, company_id, facility_id, kind, type_code, variant, location_id, seq, useful_capacity_kg, gross_volume_l, tare_kg,
       operating_factor, book_value, acquired_at)
     SELECT $1, $2, $3, 'drum', $9, $4::text, id, substring(name from 'n\\. ([0-9]+)$')::int, $5, $10, $11, $12, $13, $14 FROM locs`,
    [i.worldId, i.companyId, f.id, String(i.nominal), cap.usefulKg, wh.id, start, end, d.code, cap.grossVolumeL, cap.tareKg,
      containerOperatingFactor('drum', String(i.nominal)), d.price, i.at]);
  await postEntry(tx, { companyId: i.companyId, eventId: `drums-buy:${f.id}:${start}-${end}`, postingKey: 'purchase', effectiveAt: i.at,
    description: `Acquisto ${i.count} fusti alimentari ${i.nominal} kg (n. ${start}–${end})`,
    lines: [{ accountCode: '1230', debit: toMoneyString(cost) }, { accountCode: '1000', credit: toMoneyString(cost) }] });
  return { count: i.count, nominal: i.nominal, cost: toMoneyString(cost), usefulKgEach: cap.usefulKg, first: start, last: end };
}

/** Silo in vetroresina installato: diventa un contenitore (ubicazione propria) a installazione finita. */
export async function registerTank(tx: Tx, a: Pick<AssetRow, 'id' | 'world_id' | 'company_id' | 'facility_id' | 'size' | 'acquired_at'>, at: Date) {
  const exists = await maybeOne(tx, 'SELECT 1 FROM container_instances WHERE asset_id = $1', [a.id]);
  if (exists) return;
  const cap = containerCapacity('tank', a.size);
  const seq = Number((await one<{ n: string }>(tx, `SELECT coalesce(max(seq),0)::text AS n FROM container_instances WHERE facility_id = $1 AND kind = 'tank'`, [a.facility_id])).n) + 1;
  const loc = await one<{ id: string }>(tx,
    `INSERT INTO storage_locations(world_id, company_id, facility_id, asset_id, type, name, capacity, unit, decay_class)
     VALUES ($1,$2,$3,$4,'container',$5,$6,'kg','treatedOlives') RETURNING id`,
    [a.world_id, a.company_id, a.facility_id, a.id, nameOf({ kind: 'tank', variant: a.size, seq }), cap.usefulKg]);
  await tx.query(
    `INSERT INTO container_instances(world_id, company_id, facility_id, kind, type_code, variant, asset_id, location_id, seq, useful_capacity_kg, gross_volume_l, tare_kg,
       operating_factor, acquired_at) VALUES ($1,$2,$3,'tank','fiberglass_tank',$4,$5,$6,$7,$8,$9,0,$10,$11)`,
    [a.world_id, a.company_id, a.facility_id, a.size, a.id, loc.id, seq, cap.usefulKg, cap.grossVolumeL, containerOperatingFactor('tank', a.size), at]);
}

/** Contenitori richiesti (stesso proprietario, attivi), nell'ordine indicato dal giocatore. */
export async function loadContainers(q: Queryable, companyId: string, ids: string[], lock: boolean): Promise<ContainerRow[]> {
  if (!ids.length) throw new DomainError('VALIDATION_ERROR', 'Seleziona almeno un fusto o un silo');
  const rows = await many<ContainerRow>(q, `SELECT * FROM container_instances WHERE id = ANY($1::uuid[]) AND company_id = $2 AND status = 'active' ORDER BY id${lock ? ' FOR UPDATE' : ''}`,
    [ids, companyId]);
  if (rows.length !== new Set(ids).size) throw new DomainError('NOT_FOUND', 'Uno o più contenitori non sono disponibili');
  return [...new Set(ids)].map((id) => rows.find((r) => r.id === id)!);
}

/** Lotto contenuto (un contenitore, un lotto). */
export async function contentOf(q: Queryable, locationId: string, lock = false): Promise<LotRow | null> {
  return maybeOne<LotRow>(q, `SELECT * FROM inventory_lots WHERE location_id = $1 AND status = 'available' AND quantity > 0 ORDER BY produced_at LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [locationId]);
}

/** Gruppo omogeneo, stesso stabilimento, silos utilizzabili; nessun contenitore già impegnato. */
async function assertGroup(q: Queryable, cs: ContainerRow[], at: Date, states: ContainerState[]) {
  const f0 = cs[0]!;
  for (const c of cs) {
    if (c.facility_id !== f0.facility_id) throw new DomainError('VALIDATION_ERROR', 'I contenitori di una lavorazione devono essere nello stesso stabilimento');
    if (c.kind !== f0.kind || c.variant !== f0.variant) throw new DomainError('VALIDATION_ERROR', 'Un lotto lavora un gruppo omogeneo: fusti della stessa taglia oppure silos della stessa taglia');
    if (c.operation_id) throw new DomainError('RESOURCE_BUSY', `${nameOf(c)} è già impegnato in un’altra lavorazione`);
    if (!states.includes(c.state)) {
      throw new DomainError('RESOURCE_BUSY', `${nameOf(c)}: ${CONTAINER_STATE_LABELS[c.state].toLowerCase()} (serve: ${states.map((s) => CONTAINER_STATE_LABELS[s].toLowerCase()).join(' o ')})`);
    }
    if (c.asset_id) {
      const a = await one<AssetRow>(q, `${assetSelect} WHERE id = $1`, [c.asset_id]);
      if (!isAvailable(a, at)) throw new DomainError('RESOURCE_BUSY', `${nameOf(c)} non è disponibile (installazione o manutenzione in corso)`);
    }
  }
  return f0;
}

export interface ContainerPlan {
  facilityId: string; regionId: string; wageIndex: string; outputLocationId: string; unit: 'kg' | 'unit'; quantity: number; maxQuantity: number;
  batchHours: number | null; capacityPerHour: number; estimate: Decimal; unitCost: Decimal; warnings: string[];
  allocations: Array<{ lot: LotRow; quantity: number; role: 'main' }>; extra: Record<string, unknown>;
}

/** Olive fresche equivalenti per kg di lotto (base comune dei budget di fase, v3.1 §3.1). */
export const freshPerKgOf = (l: LotRow) => Number(l.attributes.freshPerKg ?? 1);

/**
 * Piano delle fasi in contenitore (v3.1 §3, §6): deamarizzazione su olive crude in attesa,
 * maturazione su deamarizzate, pulizia su contenitori vuoti e sporchi. Ogni contenitore è un sottolotto
 * con timer proprio; tutto il contenuto entra nella fase (le nuove scorte non si aggiungono).
 */
export async function planContainerBatch(q: Queryable, companyId: string, i: { process: ContainerBatchPhase; containerIds: string[]; segment?: ProcessingSegment },
  at: Date, lock: boolean): Promise<ContainerPlan> {
  const cs = await loadContainers(q, companyId, i.containerIds, lock);
  // v3.5.1 §8: la deamarizzazione separata non si avvia più (resta solo per completare i lavori storici).
  if (i.process === 'debittering') {
    throw new DomainError('VALIDATION_ERROR', 'La deamarizzazione separata non è più prevista: scegli la base Dolcificata (fusti rossi, calibri grandi) o Sivigliana (silos in vetroresina, calibri medi)');
  }
  const required: Record<ContainerBatchPhase, ContainerState[]> = { debittering: ['RAW_STORED'], fermentation: ['DEBITTERED'], container_cleaning: ['EMPTY_DIRTY'],
    treatment_do: ['RAW_STORED'], treatment_sv: ['RAW_STORED'] };
  const c0 = await assertGroup(q, cs, at, required[i.process]);
  const f = await facilityRow(q, companyId, c0.facility_id);
  if (f.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Stabilimento ancora in costruzione');
  const warnings: string[] = [];
  const jobs: Array<Record<string, unknown>> = [];
  const allocations: ContainerPlan['allocations'] = [];
  let estimate = D(0);
  let quantity = 0;
  if (i.process === 'container_cleaning') {
    let hours = 0;
    for (const c of cs) {
      const k = cleaningCost(c.kind, c.variant, f.wage_index);
      hours += k.laborHours;
      estimate = estimate.plus(k.total);
      jobs.push({ containerId: c.id, cost: toMoneyString(roundCent(k.total)), breakdown: { laborHours: k.laborHours, labor: k.labor.toFixed(2), detergent: k.detergent.toFixed(2), water: k.water.toFixed(2) } });
    }
    quantity = cs.length;
    const batchHours = Math.max(1 / 3, Number(hours.toFixed(4)));
    estimate = roundCent(estimate);
    return { facilityId: f.id, regionId: f.region_id, wageIndex: f.wage_index, outputLocationId: c0.location_id, unit: 'unit', quantity, maxQuantity: quantity, batchHours,
      capacityPerHour: 1, estimate, unitCost: estimate.div(quantity), warnings, allocations,
      extra: { containerJobs: jobs, containerKind: c0.kind, containerVariant: c0.variant, containerAssetIds: cs.map((c) => c.asset_id).filter(Boolean) } };
  }
  const p = processes[i.process];
  const method = isTreatment(i.process) ? tableTreatments[TREATMENT_METHOD[i.process]] : null;
  if (method) {
    // v3.5.1 §8.1: contenitore obbligatorio per metodo (DO solo fusti rossi 220 L, SV solo silos PRFV).
    const wrong = cs.find((c) => c.kind !== method.container || (method.drumNominal !== null && c.variant !== String(method.drumNominal)));
    if (wrong) {
      throw new DomainError('VALIDATION_ERROR', method.container === 'drum'
        ? `La dolcificata si tratta solo in fusti rossi da ${method.drumNominal} L: ${nameOf(wrong)} non è ammesso`
        : `La sivigliana si tratta solo in silos in vetroresina: ${nameOf(wrong)} non è ammesso`);
    }
  }
  // Segmento di lavorazione (v2.9 §8.2): qualità minima in ingresso e perdita di qualità; i costi restano quelli del budget di fase.
  const contents: Array<LotRow | null> = [];
  for (const c of cs) contents.push(await contentOf(q, c.location_id));
  const minQ = Math.min(...contents.map((l) => (l ? currentQuality(l, at) : 100)));
  // v3.5.1 §9: nessun segmento commerciale per le basi da mensa (qualità continua).
  const segment: ProcessingSegment = i.segment ?? (minQ >= processingSegments.standard.minQuality ? 'standard' : 'economy');
  if (!method && Math.round(minQ) < processingSegments[segment].minQuality) {
    throw new DomainError('CONTRACT_INELIGIBLE', `Il segmento ${processingSegments[segment].name} richiede qualità ≥ ${processingSegments[segment].minQuality} in ingresso (contenitori: ${Math.round(minQ)})`);
  }
  for (const c of cs) {
    const lot = await contentOf(q, c.location_id, lock);
    if (!lot) throw new DomainError('NO_STOCK', `${nameOf(c)} è vuoto`);
    if (Number(lot.reserved_quantity) > 1e-9) throw new DomainError('RESOURCE_BUSY', `Il contenuto di ${nameOf(c)} è impegnato (vendita o lavorazione in corso)`);
    if (i.process === 'fermentation' && lot.product_code !== 'olive_debittered') throw new DomainError('VALIDATION_ERROR', 'La maturazione segue la deamarizzazione nello stesso contenitore');
    if (method) {
      if (lot.product_code !== 'olive_fresh' || !lot.category_code) throw new DomainError('VALIDATION_ERROR', `${nameOf(c)}: si trattano olive da mensa fresche e crivellate caricate nel contenitore`);
      // Decisione del proprietario: calibri consigliati, non obbligatori. Fuori raccomandazione resa ridotta.
      const ty = treatmentYield(TREATMENT_METHOD[i.process as 'treatment_do'], lot.category_code);
      if (!ty.recommended) {
        warnings.push(`${nameOf(c)}: calibro non consigliato per la ${method.name.toLowerCase()} (${method.container === 'drum' ? 'consigliati da Super Mammouth a Giants' : 'consigliati da Extra Jumbo a Large'}): resa ${ty.yield.toLocaleString('it-IT')} invece di ${Number(p.yield).toLocaleString('it-IT')}.`);
      }
    }
    if (lot.attributes.conforming === false) throw new DomainError('CONTRACT_INELIGIBLE', `${nameOf(c)}: lotto non conforme`);
    const q0 = currentQuality(lot, at);
    if (q0 < p.minQuality) throw new DomainError('CONTRACT_INELIGIBLE', `${nameOf(c)}: qualità ${q0.toFixed(0)}, sotto ${p.minQuality} le olive non sono più idonee alla mensa`);
    const kg = Number(lot.quantity);
    const liquid = kg * Number(p.liquidLitresPerKg);
    if (kg + liquid > Number(c.gross_volume_l) + 1e-6) throw new DomainError('NO_CAPACITY', `${nameOf(c)}: olive e liquido (${Math.round(kg + liquid)} l) superano il volume del contenitore`);
    const basis = roundQty(kg * freshPerKgOf(lot));
    const cost = containerPhaseCost(i.process, { freshBasisKg: basis, factor: c.operating_factor, wageIndex: f.wage_index });
    estimate = estimate.plus(roundCent(cost.total));
    quantity = roundQty(quantity + kg);
    allocations.push({ lot, quantity: kg, role: 'main' });
    jobs.push({ containerId: c.id, lotId: lot.id, kg, freshBasisKg: basis, cost: toMoneyString(roundCent(cost.total)),
      breakdown: { consumables: cost.consumables.toFixed(2), labor: cost.labor.toFixed(2), energy: cost.energy.toFixed(2), laborHours: cost.laborHours, items: cost.items } });
  }
  // La base di calcolo comune: € per tonnellata di olive fresche iniziali, sulla variante M a indice 100.
  if (i.process === 'treatment_do') warnings.push('Durata della dolcificata provvisoria (da confermare dal titolare).');
  warnings.push(`${p.name}: ${p.batchHours} h di permanenza nello stesso contenitore; il lavoro attivo dell’operatore non copre le ore passive. Il contenitore resta occupato fino al prelievo.`);
  return { facilityId: f.id, regionId: f.region_id, wageIndex: f.wage_index, outputLocationId: c0.location_id, unit: 'kg', quantity, maxQuantity: quantity,
    batchHours: p.batchHours, capacityPerHour: 1, estimate, unitCost: quantity > 0 ? estimate.div(quantity) : D(0), warnings, allocations,
    extra: { containerJobs: jobs, ...(method ? { method: TREATMENT_METHOD[i.process as 'treatment_do'] } : { segment }), containerKind: c0.kind, containerVariant: c0.variant, containerAssetIds: cs.map((c) => c.asset_id).filter(Boolean) } };
}

/**
 * Piano del carico (v3.1 §3.1): lavaggio e selezione delle fresche calibrate (una sola volta) e
 * travaso nei contenitori puliti scelti, riempiti nell'ordine. Le olive fresche continuano a
 * deteriorarsi in attesa del trattamento. Si caricano anche olive deamarizzate acquistate.
 */
export async function planTableLoad(q: Queryable, companyId: string, i: { lot: LotRow; containerIds: string[]; operators?: number }, at: Date, lock: boolean) {
  const l = i.lot;
  const fresh = l.product_code === 'olive_fresh';
  if (!(fresh && l.category_code && l.category_code !== 'oil') && l.product_code !== 'olive_debittered') {
    throw new DomainError('VALIDATION_ERROR', 'Nei fusti e nei silos si caricano olive da mensa fresche e calibrate (dopo crivellatura, lavaggio e selezione) o olive deamarizzate');
  }
  if (l.attributes.conforming === false) throw new DomainError('CONTRACT_INELIGIBLE', 'Lotto non conforme');
  if (currentQuality(l, at) < processes.table_load.minQuality) throw new DomainError('CONTRACT_INELIGIBLE', `Qualità sotto ${processes.table_load.minQuality}: le olive non sono idonee alla mensa`);
  const loc = await one<{ type: string; facility_id: string | null }>(q, 'SELECT type, facility_id FROM storage_locations WHERE id = $1', [l.location_id]);
  if (loc.type !== 'facility_warehouse' || !loc.facility_id) throw new DomainError('VALIDATION_ERROR', 'Le olive da caricare devono essere nel magazzino dello stabilimento dei contenitori');
  const cs = await loadContainers(q, companyId, i.containerIds, lock);
  const c0 = await assertGroup(q, cs, at, ['EMPTY_CLEAN']);
  if (c0.facility_id !== loc.facility_id) throw new DomainError('VALIDATION_ERROR', 'Olive e contenitori devono essere nello stesso stabilimento');
  const f = await facilityRow(q, companyId, c0.facility_id);
  if (f.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Stabilimento ancora in costruzione');
  const room = cs.reduce((s, c) => s + Number(c.useful_capacity_kg), 0);
  const operators = Math.max(1, Math.min(processes.table_load.maxOperators, Math.floor(i.operators ?? 1)));
  const cost = loadCostPerKg({ fresh, factor: c0.operating_factor, wageIndex: f.wage_index });
  const free = Number(l.quantity) - Number(l.reserved_quantity);
  const warnings: string[] = [];
  if (free > room + 1e-6) warnings.push(`I contenitori scelti accolgono ${room.toLocaleString('it-IT')} kg: il resto del lotto resta in magazzino.`);
  if (fresh) warnings.push('Le olive crude in attesa nel contenitore continuano a deteriorarsi: avvia la deamarizzazione appena il carico è finito.');
  return {
    facilityId: f.id, regionId: f.region_id, outputLocationId: c0.location_id, capacityPerHour: processes.table_load.kgPerOperatorHour * operators,
    maxQuantity: Math.min(free, room), unitCost: cost.total, warnings,
    extra: { containerIds: cs.map((c) => c.id), containerKind: c0.kind, containerVariant: c0.variant, operators, targetState: fresh ? 'RAW_STORED' : 'DEBITTERED',
      loadCost: { washPerKg: cost.wash.toFixed(4), handlingPerKg: cost.handling.toFixed(4) } },
  };
}

/** Riserva i contenitori e apre i lavori per contenitore all'avvio (carico o fase). */
export async function startContainerJobs(tx: Tx, op: { id: string; type: string; payload: Record<string, unknown> }, at: Date, endsAt: Date) {
  const STATE: Record<string, ContainerState> = { debittering: 'DEBITTERING', fermentation: 'CURING', container_cleaning: 'CLEANING', treatment_do: 'CURING', treatment_sv: 'CURING' };
  if (op.type === 'table_load') {
    for (const id of op.payload.containerIds as string[]) {
      await tx.query(`UPDATE container_instances SET operation_id = $2 WHERE id = $1`, [id, op.id]);
      await tx.query(`INSERT INTO container_jobs(operation_id, container_id, phase, started_at, ends_at) VALUES ($1,$2,'table_load',$3,$4)`, [op.id, id, at, endsAt]);
    }
    return;
  }
  for (const j of op.payload.containerJobs as Array<{ containerId: string; lotId?: string; kg?: number; freshBasisKg?: number; cost: string; breakdown: unknown }>) {
    const lot = j.lotId ? await one<LotRow>(tx, 'SELECT * FROM inventory_lots WHERE id = $1', [j.lotId]) : null;
    await tx.query(`UPDATE container_instances SET operation_id = $2, state = $3 WHERE id = $1`, [j.containerId, op.id, STATE[op.type]]);
    await tx.query(`INSERT INTO container_jobs(operation_id, container_id, phase, input_lot_id, kg_in, fresh_basis_kg, input_quality, cost, cost_breakdown, started_at, ends_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [op.id, j.containerId, op.type, j.lotId ?? null, j.kg ?? 0, j.freshBasisKg ?? 0, lot ? currentQuality(lot, at).toFixed(4) : null, j.cost, JSON.stringify(j.breakdown), at, endsAt]);
  }
}

/** Capacità residua dei contenitori di un carico (kg). */
export async function loadRoomLeft(q: Queryable, opId: string) {
  const r = await one<{ left: string }>(q, `SELECT coalesce(sum(c.useful_capacity_kg - j.kg_in),0)::text AS left FROM container_jobs j JOIN container_instances c ON c.id = j.container_id
    WHERE j.operation_id = $1 AND j.phase = 'table_load' AND j.status = 'running'`, [opId]);
  return Math.max(0, Number(r.left));
}

/**
 * Tick del carico: i kg lavorati entrano nei contenitori nell'ordine scelto, ognuno con il proprio lotto
 * (stesso calibro, cultivar e qualità; nessuna miscelazione). Valore e costo ripartiti per massa.
 */
export async function distributeLoad(tx: Tx, o: {
  op: { id: string; world_id: string; company_id: string; payload: Record<string, unknown> }; lot: LotRow; qty: number; value: Decimal; cost: Decimal; quality: number; at: Date; eventId: string;
}) {
  const jobs = await many<{ id: string; container_id: string; kg_in: string; useful_capacity_kg: string; location_id: string; state: ContainerState }>(tx,
    `SELECT j.id, j.container_id, j.kg_in, c.useful_capacity_kg, c.location_id, c.state FROM container_jobs j JOIN container_instances c ON c.id = j.container_id
      WHERE j.operation_id = $1 AND j.phase = 'table_load' AND j.status = 'running' ORDER BY j.ctid FOR UPDATE OF j, c`, [o.op.id]);
  const order = (o.op.payload.containerIds as string[]);
  jobs.sort((a, b) => order.indexOf(a.container_id) - order.indexOf(b.container_id));
  let left = o.qty; let vLeft = o.value.plus(o.cost);
  const total = vLeft;
  const out: Array<{ containerId: string; kg: number }> = [];
  const { calibreShares: _s, ...attrs } = o.lot.attributes;
  for (const j of jobs) {
    if (left <= 1e-9) break;
    const room = Number(j.useful_capacity_kg) - Number(j.kg_in);
    if (room <= 1e-9) continue;
    const put = roundQty(Math.min(room, left));
    const last = roundQty(left - put) <= 1e-9;
    const value = last ? vLeft : roundCent(total.times(put).div(o.qty));
    vLeft = vLeft.minus(value);
    await addOutput(tx, { worldId: o.op.world_id, companyId: o.op.company_id, locationId: j.location_id, operationId: o.op.id, key: `ctr:${j.container_id}`,
      eventId: o.eventId, productCode: o.lot.product_code, categoryCode: o.lot.category_code, quantity: put, value, quality: o.quality, at: o.at,
      attributes: { ...attrs, conforming: true, washed: true, freshPerKg: freshPerKgOf(o.lot), containerKind: o.op.payload.containerKind },
      parents: [{ lotId: o.lot.id, quantity: put, unit: 'kg' }],
      origin: { regionId: o.lot.origin_region_id, cultivarCode: o.lot.cultivar_code, season: o.lot.harvest_season } });
    await tx.query('UPDATE container_jobs SET kg_in = kg_in + $2, cost = cost + $3 WHERE id = $1', [j.id, put, roundCent(o.cost.times(put).div(o.qty)).toFixed(2)]);
    if (j.state === 'EMPTY_CLEAN') await tx.query('UPDATE container_instances SET state = $2 WHERE id = $1', [j.container_id, String(o.op.payload.targetState)]);
    out.push({ containerId: j.container_id, kg: put });
    left = roundQty(left - put);
  }
  return out;
}

/**
 * Fine di una fase in contenitore: il lotto si aggiorna nello stesso contenitore (resa, qualità del
 * segmento, liquido), il contenitore resta occupato fino al prelievo. La pulizia lo rende riutilizzabile.
 */
export async function completeContainerJobs(tx: Tx, op: { id: string; world_id: string; company_id: string; type: string; facility_id: string | null; payload: Record<string, unknown> },
  at: Date, eventId: string, outputs: Array<Record<string, unknown>>): Promise<Decimal> {
  const jobs = await many<{ id: string; container_id: string; input_lot_id: string | null; kg_in: string; input_quality: string | null; cost: string; location_id: string;
    kind: ContainerKind; variant: string; seq: number }>(tx,
    `SELECT j.id, j.container_id, j.input_lot_id, j.kg_in, j.input_quality, j.cost, c.location_id, c.kind, c.variant, c.seq FROM container_jobs j
       JOIN container_instances c ON c.id = j.container_id WHERE j.operation_id = $1 AND j.status = 'running' ORDER BY c.seq FOR UPDATE OF j, c`, [op.id]);
  let costTotal = D(0);
  const lines = new Map<string, Decimal>();
  const add = (acc: string, side: 'D' | 'C', v: Decimal) => { if (v.gt(0)) lines.set(`${side}:${acc}`, (lines.get(`${side}:${acc}`) ?? D(0)).plus(v)); };
  if (op.type === 'container_cleaning') {
    for (const j of jobs) {
      costTotal = costTotal.plus(j.cost);
      await tx.query(`UPDATE container_instances SET state = 'EMPTY_CLEAN', liquid_l = 0, operation_id = NULL WHERE id = $1`, [j.container_id]);
      await tx.query(`UPDATE container_jobs SET status = 'completed', completed_at = $2 WHERE id = $1`, [j.id, at]);
    }
    outputs.push({ cleaned: jobs.length });
    if (costTotal.gt(0)) {
      await postEntry(tx, { companyId: op.company_id, eventId, postingKey: 'container_cleaning', effectiveAt: at, description: `Pulizia di ${jobs.length} contenitori`,
        lines: [{ accountCode: '5500', debit: costTotal.toFixed(2) }, { accountCode: '1000', credit: costTotal.toFixed(2) }] });
    }
    return costTotal;
  }
  const phase = op.type as 'debittering' | 'fermentation' | 'treatment_do' | 'treatment_sv';
  const p = processes[phase];
  const y = Number(p.yield);
  const method = isTreatment(phase) ? tableTreatments[TREATMENT_METHOD[phase]] : null;
  const productCode = method ? method.product : phase === 'debittering' ? 'olive_debittered' : 'olive_sivigliana';
  // Fasi storiche con segmento; le basi v3.5.1 conservano la qualità (nessun segmento mensa).
  const segment = method ? null : (op.payload.segment as ProcessingSegment | undefined) ?? 'standard';
  let nonConforming = 0;
  for (const j of jobs) {
    const parent = await one<LotRow>(tx, 'SELECT * FROM inventory_lots WHERE id = $1 FOR UPDATE', [j.input_lot_id]);
    const qtyIn = Number(j.kg_in);
    const c = await consumeReserved(tx, parent, qtyIn, at, `${eventId}:in:${j.container_id}`);
    await tx.query('UPDATE operation_inputs SET consumed_quantity = authorized_quantity WHERE operation_id = $1 AND lot_id = $2', [op.id, parent.id]);
    // Resa del contenitore: piena per i calibri consigliati, ridotta fuori raccomandazione (basi v3.5.1).
    const yj = method ? treatmentYield(TREATMENT_METHOD[phase as 'treatment_do'], parent.category_code).yield : y;
    const qtyOut = roundQty(qtyIn * yj);
    const quality = segment ? segmentQuality(Number(j.input_quality ?? c.quality), segment) : Number(j.input_quality ?? c.quality);
    const conforming = quality >= p.minQuality;
    if (!conforming) nonConforming++;
    const cost = D(j.cost);
    costTotal = costTotal.plus(cost);
    const certs = await outputCertifications(tx, [parent], op.facility_id);
    const outId = await addOutput(tx, { worldId: op.world_id, companyId: op.company_id, locationId: j.location_id, operationId: op.id, key: `ctr:${j.container_id}`, eventId,
      productCode, categoryCode: parent.category_code, quantity: qtyOut, value: c.value.plus(cost), quality, at,
      attributes: { ...parent.attributes, ...certs, ...(segment ? { segment } : { method: method!.process === 'treatment_do' ? 'do' : 'sv', recipeVersion: '3.5.1', sourceCaliber: parent.category_code }),
        conforming, process: phase, freshPerKg: Number((freshPerKgOf(parent) / yj).toFixed(6)),
        ...(productCode === 'olive_sivigliana' ? { style: 'sivigliana' } : {}) },
      parents: [{ lotId: parent.id, quantity: qtyIn, unit: 'kg' }],
      origin: { regionId: parent.origin_region_id, cultivarCode: parent.cultivar_code, season: parent.harvest_season } });
    await tx.query(`UPDATE container_instances SET state = $2, liquid_l = $3, operation_id = NULL WHERE id = $1`,
      [j.container_id, phase === 'debittering' ? 'DEBITTERED' : 'CURED_STORED', roundQty(qtyOut * Number(p.liquidLitresPerKg))]);
    await tx.query(`UPDATE container_jobs SET status = 'completed', completed_at = $2, kg_out = $3, output_lot_id = $4 WHERE id = $1`, [j.id, at, qtyOut, outId]);
    add('1210', 'D', c.value.plus(cost)); add(productOf(parent.product_code).account, 'C', c.value); add('1000', 'C', cost);
    outputs.push({ container: nameOf(j), productCode, kg: qtyOut, quality: Number(quality.toFixed(2)), conforming, yieldLossKg: roundQty(qtyIn - qtyOut) });
  }
  // Valore spostato da 1200 (fresche) a 1210 (semilavorati) più il costo della fase; nessun movimento se il conto è lo stesso.
  const net = new Map<string, Decimal>();
  for (const [k, v] of lines) {
    const [side, acc] = k.split(':') as ['D' | 'C', string];
    net.set(acc, (net.get(acc) ?? D(0)).plus(side === 'D' ? v : v.negated()));
  }
  const entry = [...net.entries()].filter(([, v]) => !v.eq(0))
    .map(([acc, v]) => (v.gt(0) ? { accountCode: acc, debit: v.toFixed(2) } : { accountCode: acc, credit: v.negated().toFixed(2) }));
  if (entry.length >= 2) {
    await postEntry(tx, { companyId: op.company_id, eventId, postingKey: phase, effectiveAt: at, description: `${p.name}: fine ciclo in ${jobs.length} contenitori`, lines: entry });
  }
  if (nonConforming > 0) {
    await notify(tx, { worldId: op.world_id, companyId: op.company_id, type: 'BATCH_NON_CONFORMING', message: `${p.name}: ${nonConforming} contenitori non conformi, non vendibili come alimento` });
  }
  return costTotal;
}

/** Fine (o arresto) di un carico: i contenitori rimasti vuoti tornano liberi; quelli caricati restano occupati dal loro lotto. */
export async function releaseContainers(tx: Tx, opId: string, at: Date) {
  await tx.query(`UPDATE container_jobs SET status = CASE WHEN kg_in > 0 OR phase <> 'table_load' THEN 'completed' ELSE 'cancelled' END, completed_at = $2
                   WHERE operation_id = $1 AND status IN ('running','paused')`, [opId, at]);
  await tx.query('UPDATE container_instances SET operation_id = NULL WHERE operation_id = $1', [opId]);
}

/**
 * Fusti per il confezionamento in fusto (v3.1 §2.2): ogni confezione usa un fusto pulito della taglia; il
 * suo valore passa alla confezione. Un fusto di lavorazione venduto con il contenuto esce come contenitore.
 */
export async function cleanDrumsAvailable(q: Queryable, facilityId: string, nominal: number) {
  const r = await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM container_instances WHERE facility_id = $1 AND kind = 'drum' AND variant = $2
    AND status = 'active' AND state = 'EMPTY_CLEAN' AND operation_id IS NULL`, [facilityId, String(nominal)]);
  return Number(r.n);
}
export async function consumeCleanDrums(tx: Tx, i: { facilityId: string; nominal: number; units: number; operationId: string; at: Date }) {
  const rows = await many<{ id: string; book_value: string }>(tx, `SELECT id, book_value FROM container_instances WHERE facility_id = $1 AND kind = 'drum' AND variant = $2
    AND status = 'active' AND state = 'EMPTY_CLEAN' AND operation_id IS NULL ORDER BY seq LIMIT $3 FOR UPDATE`, [i.facilityId, String(i.nominal), i.units]);
  if (rows.length < i.units) throw new DomainError('NO_STOCK', 'Fusti puliti insufficienti');
  await tx.query(`UPDATE container_instances SET status = 'packed', released_at = $2, operation_id = $3 WHERE id = ANY($1::uuid[])`, [rows.map((r) => r.id), i.at, i.operationId]);
  return rows.reduce((s, r) => s.plus(r.book_value), D(0));
}

/**
 * Cessione del fusto con la merce (v3.1 §2.2, §4.1): se una vendita svuota un fusto di lavorazione, il
 * fusto esce dallo stock con il contenuto e il suo valore va al costo del venduto (5000 ↔ 1230).
 * Un prelievo parziale non libera il contenitore; un silo non si cede mai con la merce.
 */
export async function releaseContainerWithGoods(tx: Tx, i: { lotId: string; companyId: string; at: Date; eventId: string }) {
  const c = await maybeOne<ContainerRow>(tx, `SELECT c.* FROM container_instances c JOIN inventory_lots l ON l.location_id = c.location_id
    WHERE l.id = $1 AND c.kind = 'drum' AND c.status = 'active' FOR UPDATE OF c`, [i.lotId]);
  if (!c) return null;
  if (await contentOf(tx, c.location_id)) return null;
  await tx.query(`UPDATE container_instances SET status = 'sold', released_at = $2, liquid_l = 0 WHERE id = $1`, [c.id, i.at]);
  if (D(c.book_value).gt(0)) {
    await postEntry(tx, { companyId: i.companyId, eventId: `${i.eventId}:drum:${c.id}`, postingKey: 'drum_sold', effectiveAt: i.at, description: `${nameOf(c)} ceduto con la merce`,
      lines: [{ accountCode: '5000', debit: D(c.book_value).toFixed(2) }, { accountCode: '1230', credit: D(c.book_value).toFixed(2) }] });
  }
  return c.id;
}

/** Vista dei contenitori di uno stabilimento: batterie di silos e gruppi omogenei di fusti. */
export async function listContainers(q: Queryable, facilityId: string, at: Date) {
  const rows = await many<ContainerRow & { lot_id: string | null; product_code: string | null; category_code: string | null; quantity: string | null; reserved: string | null;
    quality_score: string | null; last_quality_at: Date | null; decay_per_hour: string | null; cultivar_code: string | null; attributes: Record<string, unknown> | null;
    job_phase: string | null; job_started: Date | null; job_ends: Date | null }>(q,
    `SELECT c.*, l.id AS lot_id, l.product_code, l.category_code, l.quantity, l.reserved_quantity AS reserved, l.quality_score, l.last_quality_at, l.decay_per_hour,
            l.cultivar_code, l.attributes, j.phase AS job_phase, j.started_at AS job_started, j.ends_at AS job_ends
       FROM container_instances c
       LEFT JOIN LATERAL (SELECT * FROM inventory_lots x WHERE x.location_id = c.location_id AND x.status = 'available' AND x.quantity > 0 ORDER BY produced_at LIMIT 1) l ON true
       LEFT JOIN LATERAL (SELECT * FROM container_jobs y WHERE y.container_id = c.id AND y.status IN ('running','paused') LIMIT 1) j ON true
      WHERE c.facility_id = $1 AND c.status = 'active' ORDER BY c.kind DESC, c.variant, c.seq`, [facilityId]);
  const item = (r: (typeof rows)[number]) => ({
    id: r.id, kind: r.kind, variant: r.variant, seq: r.seq, name: nameOf(r), state: r.state, stateLabel: CONTAINER_STATE_LABELS[r.state], usefulKg: Number(r.useful_capacity_kg),
    grossVolumeL: Number(r.gross_volume_l), tareKg: Number(r.tare_kg), liquidL: Number(r.liquid_l), operatingFactor: Number(r.operating_factor), reservedBy: r.operation_id,
    locationId: r.location_id, assetId: r.asset_id,
    content: r.lot_id ? { lotId: r.lot_id, productCode: r.product_code!, categoryCode: r.category_code, kg: Number(r.quantity), reservedKg: Number(r.reserved),
      quality: Math.round(currentQuality({ quality_score: r.quality_score!, last_quality_at: r.last_quality_at!, decay_per_hour: r.decay_per_hour! }, at) * 10) / 10,
      cultivarCode: r.cultivar_code, bio: r.attributes?.bio === true, dop: r.attributes?.dop === true } : null,
    job: r.job_phase ? { phase: r.job_phase, startedAt: new Date(r.job_started!).toISOString(), endsAt: new Date(r.job_ends!).toISOString() } : null,
  });
  const items = rows.map(item);
  const tanks = items.filter((x) => x.kind === 'tank');
  // Gruppi omogenei di fusti: taglia, stato, prodotto, calibro e cultivar (il frontend li mostra raggruppati, ognuno resta un contenitore).
  const groups = new Map<string, { key: string; variant: string; state: ContainerState; stateLabel: string; productCode: string | null; categoryCode: string | null; cultivarCode: string | null;
    count: number; kg: number; usefulKg: number; minQuality: number | null; ids: string[]; jobEndsAt: string | null; reserved: number }>();
  for (const d of items.filter((x) => x.kind === 'drum')) {
    const key = [d.variant, d.state, d.content?.productCode ?? '-', d.content?.categoryCode ?? '-', d.content?.cultivarCode ?? '-', d.job?.endsAt ?? '-'].join('|');
    const g = groups.get(key) ?? { key, variant: d.variant, state: d.state, stateLabel: d.stateLabel, productCode: d.content?.productCode ?? null, categoryCode: d.content?.categoryCode ?? null,
      cultivarCode: d.content?.cultivarCode ?? null, count: 0, kg: 0, usefulKg: 0, minQuality: null, ids: [], jobEndsAt: d.job?.endsAt ?? null, reserved: 0 };
    g.count++; g.kg = roundQty(g.kg + (d.content?.kg ?? 0)); g.usefulKg += d.usefulKg; g.ids.push(d.id);
    if (d.reservedBy) g.reserved++;
    if (d.content) g.minQuality = g.minQuality === null ? d.content.quality : Math.min(g.minQuality, d.content.quality);
    groups.set(key, g);
  }
  return { tanks, drumGroups: [...groups.values()], drums: items.filter((x) => x.kind === 'drum') };
}

export { machineSpec, tableOliveContainers };
