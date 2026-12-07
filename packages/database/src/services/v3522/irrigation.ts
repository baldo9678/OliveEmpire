import { createHash } from 'node:crypto';
import { DomainError } from '@olive/shared';
import { eventSpec, irrigationInstallPlan, type IrrigationInstallPlan } from '@olive/simulation/v3522';
import { ACCOUNT } from '@olive/simulation/v3522';
import { D, toMoneyString } from '@olive/simulation';
import { maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522 } from './context';
import { assertPlotsNotAtAuction } from './auctions';
import { consumeCashReservation, reserveCashV3522 } from './reservations';
import { lockOwnCash } from '../context';
import type pg from 'pg';

/**
 * M03 — Installazione dell'impianto irriguo (Master §4, P0-02 approvato con Balance 3.5.22.1).
 * Durata reale = `ha × agriculture.irrigation.installation_real_h_per_ha`, già in ore reali: l'evento di completamento
 * è programmato a `avvio + durata` senza ulteriore compressione temporale. Il costo (`ha × capex_eur_ha`) è prenotato
 * sulla cassa propria all'avvio e addebitato al completamento come cespite del terreno (conto 1510). L'impianto è
 * cespite del terreno: non richiede trattore né mezzi. Un solo impianto per terreno (PK) e una sola installazione per chiave.
 * Non ancora implementati (nessun parametro inventato): ammortamento e manutenzione periodici (`life_annate`,
 * `maintenance_fraction`), con la chiusura d'annata finanziaria, e l'irrigazione vera e propria, che dipende da P0-01.
 */

const IRRIGATION_ASSET = '1510';
export const IRRIGATION_RESERVATION_SOURCE = 'irrigation_install';

export type IrrigationStatus = 'none' | 'installing' | 'installed';

export interface IrrigationDto {
  status: IrrigationStatus;
  capexEur: string | null; durationRealH: string | null; startedAt: string | null; readyAt: string | null; installedAt: string | null;
}

export interface IrrigationQuoteDto {
  plotId: string; districtId: string; ha: string; status: IrrigationStatus;
  capexEur: string | null; durationRealH: string | null;
  /** Istante di fine lavori se si conferma ora. */
  readyAtIfStartedNow: string | null;
  cashAvailableEur: string; affordable: boolean;
  blocked: { code: string; reason: string } | null;
  quoteToken: string;
}

interface PlotRow { id: string; district_id: string; ha: string }

async function ownPlot(q: Queryable, worldId: string, companyId: string, plotId: string, lock: boolean): Promise<PlotRow> {
  const r = await maybeOne<PlotRow>(q, `SELECT id, district_id, ha::text FROM agri_plots WHERE id = $1 AND world_id = $2 AND company_id = $3${lock ? ' FOR UPDATE' : ''}`, [plotId, worldId, companyId]);
  if (!r) throw new DomainError('NOT_FOUND', 'Terreno inesistente o non di proprietà dell’azienda');
  return r;
}

export async function irrigationForPlot(q: Queryable, plotId: string): Promise<IrrigationDto> {
  const r = await maybeOne<{ status: 'installing' | 'installed'; capex_eur: string; duration_real_h: string; started_at: Date; ready_at: Date; installed_at: Date | null }>(q,
    'SELECT status, capex_eur::text, duration_real_h::text, started_at, ready_at, installed_at FROM agri_irrigation WHERE plot_id = $1', [plotId]);
  if (!r) return { status: 'none', capexEur: null, durationRealH: null, startedAt: null, readyAt: null, installedAt: null };
  return { status: r.status, capexEur: r.capex_eur, durationRealH: r.duration_real_h, startedAt: r.started_at.toISOString(), readyAt: r.ready_at.toISOString(), installedAt: r.installed_at?.toISOString() ?? null };
}

function planOrBlock(reg: Parameters<typeof irrigationInstallPlan>[0], ha: string): { plan: IrrigationInstallPlan | null; blocked: { code: string; reason: string } | null } {
  try { return { plan: irrigationInstallPlan(reg, ha), blocked: null }; }
  catch (e) { return { plan: null, blocked: { code: 'PARAMETER_PENDING', reason: `Installazione irrigua non disponibile con il Balance di questo mondo: ${(e as Error).message}` } }; }
}

const tokenOf = (p: IrrigationInstallPlan | null, version: string) => createHash('sha256').update(`${version}|${p?.ha}|${p?.capexEur}|${p?.durationMs}`).digest('hex').slice(0, 16);

export async function irrigationQuote(q: Queryable, worldId: string, companyId: string, plotId: string, now: Date): Promise<IrrigationQuoteDto> {
  const w = await loadWorldV3522(q, worldId);
  const plot = await ownPlot(q, worldId, companyId, plotId, false);
  const cur = await irrigationForPlot(q, plotId);
  const { plan, blocked: paramBlock } = planOrBlock(w.reg, plot.ha);
  const cash = await maybeOne<{ ledger: string | null; reserved: string }>(q,
    `SELECT (SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') AS ledger,
            (SELECT coalesce(sum(amount),0)::text FROM cash_reservations WHERE company_id = $1 AND state = 'active') AS reserved`, [companyId]);
  const available = D(cash?.ledger ?? 0).minus(cash?.reserved ?? 0);
  const affordable = plan ? available.gte(plan.capexEur) : false;
  const blocked = cur.status !== 'none'
    ? { code: 'IRRIGATION_ALREADY_INSTALLED', reason: cur.status === 'installed' ? 'Il terreno ha già un impianto irriguo.' : 'Installazione già in corso su questo terreno.' }
    : paramBlock ?? (affordable ? null : { code: 'INSUFFICIENT_FUNDS', reason: 'Liquidità propria insufficiente per il costo dell’impianto.' });
  return {
    plotId, districtId: plot.district_id, ha: D(plot.ha).toFixed(4), status: cur.status,
    capexEur: plan?.capexEur ?? null, durationRealH: plan?.durationRealH ?? null,
    readyAtIfStartedNow: plan ? new Date(now.getTime() + plan.durationMs).toISOString() : null,
    cashAvailableEur: toMoneyString(available), affordable, blocked, quoteToken: tokenOf(plan, w.reg.version),
  };
}

export interface InstallIrrigationInput {
  worldId: string; companyId: string; userId: string; plotId: string; idempotencyKey: string; now: Date;
  expectedCapexEur?: string; expectedToken?: string;
}

export async function installIrrigation(pool: pg.Pool, i: InstallIrrigationInput): Promise<{ created: boolean; irrigation: IrrigationDto }> {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, i.worldId);
    const plot = await ownPlot(tx, i.worldId, i.companyId, i.plotId, true);
    const prev = await maybeOne<{ plot_id: string }>(tx, 'SELECT plot_id FROM agri_irrigation WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) {
      if (prev.plot_id !== i.plotId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un altro terreno');
      return { created: false, irrigation: await irrigationForPlot(tx, i.plotId) };
    }
    await assertPlotsNotAtAuction(tx, [plot.id]); // M07-S02: terreno in asta, nessun nuovo impianto
    const cur = await irrigationForPlot(tx, i.plotId);
    if (cur.status !== 'none') throw new DomainError('IRRIGATION_ALREADY_INSTALLED', cur.status === 'installed' ? 'Il terreno ha già un impianto irriguo' : 'Installazione già in corso su questo terreno');
    const { plan, blocked } = planOrBlock(w.reg, plot.ha);
    if (!plan || blocked) throw new DomainError('PARAMETER_PENDING', blocked!.reason);
    if ((i.expectedCapexEur && i.expectedCapexEur !== plan.capexEur) || (i.expectedToken && i.expectedToken !== tokenOf(plan, w.reg.version))) {
      throw new DomainError('QUOTE_EXPIRED', 'Il preventivo è cambiato: ricalcolato, conferma di nuovo');
    }
    await lockOwnCash(tx, i.companyId);
    await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: IRRIGATION_RESERVATION_SOURCE, sourceId: i.plotId, amount: plan.capexEur });
    const readyAt = new Date(i.now.getTime() + plan.durationMs);
    await tx.query(
      `INSERT INTO agri_irrigation(plot_id, world_id, company_id, balance_version_id, idempotency_key, ha, capex_eur, duration_real_h, started_at, ready_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [i.plotId, i.worldId, i.companyId, w.balanceVersionId, i.idempotencyKey, plot.ha, plan.capexEur, plan.durationRealH, i.now, readyAt]);
    const spec = eventSpec('IRRIGATION_INSTALL_COMPLETE');
    const eventId = await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IRRIGATION_INSTALL_COMPLETE', executeAt: readyAt,
      payload: { plotId: i.plotId }, idempotencyKey: `irrigation-install:${i.plotId}`, priority: spec.priority, isBarrier: spec.isBarrier });
    await tx.query('UPDATE agri_irrigation SET event_id = $2 WHERE plot_id = $1', [i.plotId, eventId]);
    await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IRRIGATION_INSTALL_STARTED', aggregateType: 'agri_plot', aggregateId: i.plotId,
      payload: { plotId: i.plotId, capexEur: plan.capexEur, durationRealH: plan.durationRealH, readyAt: readyAt.toISOString() }, actor: `user:${i.userId}` });
    return { created: true, irrigation: await irrigationForPlot(tx, i.plotId) };
  });
}

/** Completamento (handler dello scheduler): addebito del cespite e impianto operativo. Idempotente. */
export async function completeIrrigationInstall(tx: Tx, plotId: string, at: Date): Promise<boolean> {
  const row = await maybeOne<{ company_id: string; world_id: string; status: string; capex_eur: string }>(tx,
    'SELECT company_id, world_id, status, capex_eur::text FROM agri_irrigation WHERE plot_id = $1 FOR UPDATE', [plotId]);
  if (!row || row.status === 'installed') return false;
  await lockOwnCash(tx, row.company_id);
  await consumeCashReservation(tx, row.company_id, IRRIGATION_RESERVATION_SOURCE, plotId, row.capex_eur);
  const posted = await postEntry(tx, {
    companyId: row.company_id, eventId: `irrigation-install:${plotId}`, postingKey: 'capex', effectiveAt: at,
    description: 'Impianto irriguo installato (cespite del terreno)',
    lines: [{ accountCode: IRRIGATION_ASSET, debit: row.capex_eur }, { accountCode: ACCOUNT.CASH, credit: row.capex_eur }],
  });
  await tx.query(`UPDATE agri_irrigation SET status = 'installed', installed_at = $2, journal_entry_id = $3 WHERE plot_id = $1`, [plotId, at, posted.entryId]);
  await writeOutbox(tx, { worldId: row.world_id, companyId: row.company_id, type: 'IRRIGATION_INSTALLED', aggregateType: 'agri_plot', aggregateId: plotId,
    payload: { plotId, capexEur: row.capex_eur }, actor: 'engine:3.5.22' });
  return true;
}
