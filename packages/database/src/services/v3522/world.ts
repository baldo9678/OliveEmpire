import { commercialV11C } from './commercial-policy';
import { b2bAlphaActive,scheduleOrderWindow } from './b2b-pipeline';
import { seasonCommercialClose } from './satisfaction';
import { chargeManagementForSeason } from './management';
import { reviewRevolvingForSeason } from './revolving';
import { snapshotMachineHours } from './credit';
import { chargeConsortiumDuesForSeason } from './consortium';
import { balance, type BalanceRegistry } from '@olive/balance/v3522';
import { clockModel, eventSpec, isMondayUtcMidnight, seasonBounds } from '@olive/simulation/v3522';
import { toMoneyString } from '@olive/simulation';
import { V3522_ENGINE_VERSION } from '../../guards';
import { many, maybeOne, one, withTx, type Tx } from '../../db';
import { writeOutbox } from '../outbox';
import { scheduleEvent, type HandlerRegistry } from '../scheduler';
import { registerBalanceVersion } from '../balance-v3522';
import { loadWorldV3522 } from './context';
import { onSeasonCloseAgri, onSeasonOpenAgri } from './agri-season';
import { chargeIndustryForSeason, onSeasonOpenIndustry } from './industry';
import { chargeRetailForSeason } from './retail';
import { chargeResearchCentersForSeason } from './research';
import { closeFinanceForSeason } from './finance';
import { assessTaxesForSeason } from './taxes';
import { seasonNrv } from './nrv';
import { rateCompaniesForSeason } from './credit';
import type pg from 'pg';

/**
 * M01 — Mondo del motore 3.5.22: database isolato (strategia A), snapshot del Balance registrato e collegato,
 * annata 1 aperta all'epoch, chiusura programmata con l'ordine di §2. Nessun dato legacy coinvolto.
 */
export interface CreateWorldV3522Input {
  name: string;
  epochAt: Date;
  seed: string;
  clockMode?: 'real' | 'virtual';
  registry?: BalanceRegistry;
  /** Clima (M03-S04): `synthetic_test` ammesso solo con orologio virtuale (vincolo DB), `historical` richiede un dataset validato. */
  climateMode?: 'none' | 'synthetic_test' | 'historical';
}

export async function createWorldV3522(pool: pg.Pool, input: CreateWorldV3522Input): Promise<string> {
  const reg = input.registry ?? balance();
  if (!isMondayUtcMidnight(input.epochAt)) throw new Error('La epoch del mondo deve essere lunedì 00:00 UTC');
  const { id: bvId } = await registerBalanceVersion(pool, reg);
  return withTx(pool, async (tx) => {
    const existing = await maybeOne<{ id: string; engine_version: string; balance_version_id: string }>(tx,
      'SELECT id, engine_version, balance_version_id FROM worlds WHERE name = $1', [input.name]);
    if (existing) {
      if (existing.engine_version !== V3522_ENGINE_VERSION) throw new Error(`Il mondo "${input.name}" appartiene al motore ${existing.engine_version}`);
      if (existing.balance_version_id !== bvId) throw new Error(`Il mondo "${input.name}" usa un'altra versione del Balance`);
      return existing.id;
    }
    // Le colonne legacy season_seconds e initial_capital hanno vincoli fissi: se il registro divergesse,
    // l'inserimento fallisce in modo esplicito invece di creare un mondo incoerente.
    const clock = clockModel(reg);
    const { id } = await one<{ id: string }>(tx,
      `INSERT INTO worlds(name, epoch_at, season_seconds, initial_capital, tax_rate, balance_version_id, seed, clock_mode, starter_kit, kind, engine_version, climate_mode)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,'public',$9,$10) RETURNING id`,
      [input.name, input.epochAt, clock.seasonSeconds, toMoneyString(reg.param<number>('land.starter_cash')),
       reg.param<number>('finance.tax_rate'), bvId, input.seed, input.clockMode ?? 'real', V3522_ENGINE_VERSION, input.climateMode ?? 'none']);
    await tx.query('INSERT INTO fin_tax_regime(world_id, first_season) VALUES ($1, 1)', [id]); // imposte dalla prima annata (M08-S02)
    await openSeasonV3522(tx, id, 1, input.epochAt, 'world-bootstrap');
    return id;
  });
}

/** Apre l'annata `seasonNo` all'istante logico esatto (idempotente) e programma la chiusura. */
export async function openSeasonV3522(tx: Tx, worldId: string, seasonNo: number, logicalNow: Date, actor: string): Promise<boolean> {
  const w = await loadWorldV3522(tx, worldId);
  await tx.query('SELECT 1 FROM worlds WHERE id = $1 FOR UPDATE', [worldId]);
  const { startsAt, endsAt } = seasonBounds(w.clock, w.epoch, seasonNo);
  if (logicalNow.getTime() !== startsAt.getTime()) {
    throw new Error(`Apertura annata ${seasonNo} a istante logico errato ${logicalNow.toISOString()} (atteso ${startsAt.toISOString()})`);
  }
  const inserted = await maybeOne<{ id: string }>(tx,
    `INSERT INTO seasons(world_id, season_no, starts_at, ends_at, status, opened_at) VALUES ($1,$2,$3,$4,'open',$5)
     ON CONFLICT (world_id, season_no) DO NOTHING RETURNING id`, [worldId, seasonNo, startsAt, endsAt, logicalNow]);
  if (!inserted) return false;
  await onSeasonOpenAgri(tx, worldId, seasonNo, startsAt);
  await onSeasonOpenIndustry(tx, worldId, seasonNo, startsAt);
  if(seasonNo===2&&commercialV11C(w)){
    if(await b2bAlphaActive(tx,w.id))for(const c of await many<{company_id:string}>(tx,`SELECT DISTINCT company_id FROM com_crm_entries WHERE world_id=$1 AND stage='client' ORDER BY company_id`,[worldId]))await scheduleOrderWindow(tx,w,c.company_id,startsAt);
    for(const c of await many<{id:string}>(tx,`SELECT id FROM com_retail_centers WHERE world_id=$1 AND status='active' ORDER BY id`,[worldId]))await scheduleEvent(tx,{worldId,type:'RETAIL_TICK',...eventSpec('RETAIL_TICK'),priority:310,executeAt:startsAt,payload:{centerId:c.id},idempotencyKey:`retail-tick:${c.id}:${startsAt.toISOString()}`});
  }
  await scheduleEvent(tx, { worldId, type: 'SEASON_CLOSE', ...eventSpec('SEASON_CLOSE'), executeAt: endsAt, payload: { seasonNo }, idempotencyKey: `season-close:${seasonNo}` });
  await writeOutbox(tx, { worldId, type: 'SEASON_OPENED', aggregateType: 'season', aggregateId: `${worldId}:${seasonNo}`,
    payload: { seasonNo, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }, actor });
  return true;
}

/**
 * Chiude l'annata (idempotente) e programma l'apertura della successiva allo stesso istante (dopo, per ordine §2).
 * Chiusura contabile M08-S01: istantanea per azienda (`fin_season_closings`); imposte nella tranche Fiscalità.
 */
export async function closeSeasonV3522(tx: Tx, worldId: string, seasonNo: number, logicalNow: Date, actor: string): Promise<boolean> {
  const s = await maybeOne<{ status: string; ends_at: Date }>(tx,
    'SELECT status, ends_at FROM seasons WHERE world_id = $1 AND season_no = $2 FOR UPDATE', [worldId, seasonNo]);
  if (!s) throw new Error(`Annata ${seasonNo} inesistente`);
  if (new Date(s.ends_at).getTime() !== logicalNow.getTime()) throw new Error(`Chiusura annata ${seasonNo} a istante logico errato`);
  if (s.status === 'closed') return false;
  await onSeasonCloseAgri(tx, worldId, seasonNo, logicalNow);
  await chargeIndustryForSeason(tx, worldId, seasonNo, logicalNow);
  await chargeRetailForSeason(tx, worldId, seasonNo, logicalNow);
  await chargeResearchCentersForSeason(tx, worldId, seasonNo, logicalNow); // M09-S01: opex dei centri di ricerca attivi
  await chargeManagementForSeason(tx, worldId, seasonNo, logicalNow); // M09-S02: stipendi, costo amministrativo, diseconomie nette (5300)
  await snapshotMachineHours(tx, worldId, seasonNo); // MIG-DISC-35: ore di lavoro per macchina e annata
  await chargeConsortiumDuesForSeason(tx, worldId, seasonNo, logicalNow); // M10-S01: quote annuali consortili (arretrate se senza liquidità)
  await reviewRevolvingForSeason(tx, worldId, seasonNo, logicalNow); // MIG-DISC-31: interessi del fido e revisione annua
  await seasonCommercialClose(tx, worldId, seasonNo, logicalNow); // M12-B07-B N1/N1-bis: retention a scaglioni e reputazione d'annata
  await seasonNrv(tx, worldId, seasonNo, logicalNow); // M12-B05-B DEC-248-NRV: costo o realizzo, il minore (solo mondi alpha con prezzi)
  await assessTaxesForSeason(tx, worldId, seasonNo, logicalNow); // M08-S02: imposta d'annata prima dell'istantanea
  await closeFinanceForSeason(tx, worldId, seasonNo, logicalNow); // M08-S01: istantanea contabile dopo gli addebiti d'annata
  await rateCompaniesForSeason(tx, worldId, seasonNo, logicalNow); // M08-S03: rating d'annata (P0-21) sull'istantanea
  await tx.query(`UPDATE seasons SET status = 'closed', closed_at = $3 WHERE world_id = $1 AND season_no = $2`, [worldId, seasonNo, logicalNow]);
  await scheduleEvent(tx, { worldId, type: 'SEASON_OPEN', ...eventSpec('SEASON_OPEN'), executeAt: logicalNow, payload: { seasonNo: seasonNo + 1 }, idempotencyKey: `season-open:${seasonNo + 1}` });
  await writeOutbox(tx, { worldId, type: 'SEASON_CLOSED', aggregateType: 'season', aggregateId: `${worldId}:${seasonNo}`, payload: { seasonNo }, actor });
  return true;
}

export const seasonHandlersV3522: HandlerRegistry = {
  SEASON_CLOSE: async ({ tx, event, logicalNow, workerId }) => { await closeSeasonV3522(tx, event.world_id, Number(event.payload.seasonNo), logicalNow, `worker:${workerId}`); },
  SEASON_OPEN: async ({ tx, event, logicalNow, workerId }) => { await openSeasonV3522(tx, event.world_id, Number(event.payload.seasonNo), logicalNow, `worker:${workerId}`); },
};
