import { reviewWorldCreditLines } from './credit';
import { updateStructuralMarket } from './structural-market';
import { districtSeasonOpen } from './land-market';
import { renewCertifications } from './certifications';
import { macroInitial } from '@olive/balance';
import { seasonEnd, seasonStart } from '@olive/simulation';
import { maybeOne, one, type Tx } from '../db';
import { npcSeasonPlan } from './npc';
import { ensureDemandBudgets } from './commissions';
import { decayAwareness } from './marketing';
import { closeWorldFinance, rollMacro } from './finance';
import { closeAgricultureSeason, ensureSeasonClimate } from './agriculture';
import { loadWorldCtx } from './context';
import { ensureSeasonMarket } from './market';
import { writeOutbox } from './outbox';
import { scheduleEvent, type HandlerRegistry } from './scheduler';

/**
 * Apre l'annata `seasonNo` (idempotente). Crea lo stato macro dell'annata e programma
 * la chiusura alla fine esatta delle 168 h.
 *
 * Nota M1: lo stato macro dell'annata N+1 è riportato invariato dall'annata N.
 * La dinamica (regola di Taylor, shock, §16) è prevista nella milestone Finanza (M5)
 * come handler MACRO_UPDATE, che verrà eseguito tra SEASON_CLOSE e SEASON_OPEN.
 */
export async function openSeason(tx: Tx, worldId: string, seasonNo: number, logicalNow: Date, actor: string): Promise<boolean> {
  const world = await one<{ epoch_at: Date }>(tx, 'SELECT epoch_at FROM worlds WHERE id = $1 FOR UPDATE', [worldId]);
  const epoch = new Date(world.epoch_at);
  const startsAt = seasonStart(epoch, seasonNo);
  const endsAt = seasonEnd(epoch, seasonNo);
  if (logicalNow.getTime() !== startsAt.getTime()) {
    throw new Error(`Apertura annata ${seasonNo} a istante logico errato ${logicalNow.toISOString()} (atteso ${startsAt.toISOString()})`);
  }
  const inserted = await maybeOne<{ id: string }>(
    tx,
    `INSERT INTO seasons(world_id, season_no, starts_at, ends_at, status, opened_at)
     VALUES ($1,$2,$3,$4,'open',$5)
     ON CONFLICT (world_id, season_no) DO NOTHING RETURNING id`,
    [worldId, seasonNo, startsAt, endsAt, logicalNow],
  );
  if (!inserted) return false;

  if (seasonNo === 1) {
    await tx.query(
      `INSERT INTO macro_states(world_id, season_no, base_rate, inflation, growth, output_gap, demand_index, energy_index, labor_index, source)
       VALUES ($1,1,$2,$3,$4,$5,$6,$7,$8,'balance:initial')`,
      [worldId, macroInitial.baseRate, macroInitial.inflation, macroInitial.growth, macroInitial.outputGap,
       macroInitial.demandIndex, macroInitial.energyIndex, macroInitial.laborIndex],
    );
  } else {
    // Macro dinamica (M5): Taylor semplificata e shock deterministici, una volta per annata (§16).
    const w = await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [worldId]);
    await rollMacro(tx, worldId, seasonNo, w.seed);
  }

  // Clima regionale e mercato ufficiale dell'annata (M2).
  const ctx = await loadWorldCtx(tx, worldId);
  await ensureSeasonClimate(tx, ctx, seasonNo);
  await ensureSeasonMarket(tx, ctx, seasonNo);
  // Commerciale (M4): NPC con stock e budget dell'annata, budget di domanda delle commesse.
  await npcSeasonPlan(tx, worldId, seasonNo, logicalNow);
  // v3.5.3 §5: revisione annuale delle linee di fido (rating, tetto aggregato, formula di prodotto).
  await reviewWorldCreditLines(tx, worldId, logicalNow);
  // v3.5.3 §1.1: controller NPC per segmento e osservatorio (prezzi per segmento dietro feature flag).
  await updateStructuralMarket(tx, worldId, seasonNo, logicalNow);
  // v3.5.5 D2: crescita e rinnovo NPC sul registro dei distretti, pool starter ricostituito (v3.5.9 §4).
  await districtSeasonOpen(tx, worldId, logicalNow);
  await ensureDemandBudgets(tx, worldId, seasonNo);
  // Certificazioni (M5): mantenimento dell'annata e fine delle conversioni.
  await renewCertifications(tx, worldId, seasonNo, logicalNow);

  await scheduleEvent(tx, {
    worldId,
    type: 'SEASON_CLOSE',
    executeAt: endsAt,
    payload: { seasonNo },
    idempotencyKey: `season-close:${seasonNo}`,
  });
  await writeOutbox(tx, {
    worldId,
    type: 'SEASON_OPENED',
    aggregateType: 'season',
    aggregateId: `${worldId}:${seasonNo}`,
    payload: { seasonNo, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
    actor,
  });
  return true;
}

/**
 * Chiude l'annata (idempotente) e programma l'apertura della successiva allo stesso istante,
 * con priorità inferiore (prima si chiude, poi si apre, §3).
 *
 * Nota M1: la chiusura contabile di fine annata (imposte, chiusura ricavi/costi a patrimonio,
 * report immutabili, §17) sarà agganciata qui nella milestone Finanza.
 */
export async function closeSeason(tx: Tx, worldId: string, seasonNo: number, logicalNow: Date, actor: string): Promise<boolean> {
  const season = await maybeOne<{ status: string; ends_at: Date }>(
    tx,
    'SELECT status, ends_at FROM seasons WHERE world_id = $1 AND season_no = $2 FOR UPDATE',
    [worldId, seasonNo],
  );
  if (!season) throw new Error(`Annata ${seasonNo} inesistente`);
  if (new Date(season.ends_at).getTime() !== logicalNow.getTime()) {
    throw new Error(`Chiusura annata ${seasonNo} a istante logico errato`);
  }
  if (season.status === 'closed') return false;
  // Chiusura agricola: scarto biologico del non raccolto, costi colturali spesati, alternanza (M2).
  await closeAgricultureSeason(tx, worldId, seasonNo, logicalNow);
  await decayAwareness(tx, worldId);
  // Chiusura contabile (M5): ammortamenti, imposte, chiusura dei conti economici, rendiconti.
  await closeWorldFinance(tx, worldId, seasonNo, logicalNow);
  await tx.query(`UPDATE seasons SET status = 'closed', closed_at = $3 WHERE world_id = $1 AND season_no = $2`, [
    worldId,
    seasonNo,
    logicalNow,
  ]);
  await scheduleEvent(tx, {
    worldId,
    type: 'SEASON_OPEN',
    executeAt: logicalNow,
    payload: { seasonNo: seasonNo + 1 },
    idempotencyKey: `season-open:${seasonNo + 1}`,
  });
  await writeOutbox(tx, {
    worldId,
    type: 'SEASON_CLOSED',
    aggregateType: 'season',
    aggregateId: `${worldId}:${seasonNo}`,
    payload: { seasonNo },
    actor,
  });
  return true;
}

export const seasonHandlers: HandlerRegistry = {
  SEASON_CLOSE: async ({ tx, event, logicalNow, workerId }) => {
    await closeSeason(tx, event.world_id, Number(event.payload.seasonNo), logicalNow, `worker:${workerId}`);
  },
  SEASON_OPEN: async ({ tx, event, logicalNow, workerId }) => {
    await openSeason(tx, event.world_id, Number(event.payload.seasonNo), logicalNow, `worker:${workerId}`);
  },
};
