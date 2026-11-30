import { activeSystems, PendingParameterError, type BalanceRegistry } from '@olive/balance/v3522';
import { seasonPosition } from '@olive/simulation/v3522';
import { D } from '@olive/simulation';
import { DomainError } from '@olive/shared';
import { many, maybeOne, one, withTx, type Queryable } from '../../db';
import { writeOutbox } from '../outbox';
import { loadWorldV3522, type WorldV3522 } from './context';
import { starterLandOptions } from './company';
import { assignStarterLand } from './land';
import type pg from 'pg';

/**
 * M02 — Dati autorevoli per shell, dashboard e onboarding del motore 3.5.22. Nessun valore economico è inventato:
 * ogni grandezza deriva dal ledger, dal Balance registrato per il mondo o dall'orologio del server. Quello che
 * un modulo successivo deve ancora produrre (fido M08, XP M09, KPI di periodo) è `unavailable` con motivo, mai 0.
 */

export type Unavailable = { status: 'unavailable'; reason: string };
export type Available<T> = { status: 'available'; value: T };
export type Maybe<T> = Available<T> | Unavailable;
const ok = <T>(value: T): Available<T> => ({ status: 'available', value });
const na = (reason: string): Unavailable => ({ status: 'unavailable', reason });

// ---------------------------------------------------------------- onboarding

export interface OnboardingState {
  companyId: string;
  starter: { districtId: string; cultivar: string; tech: string; chosenAt: string } | null;
  starterLandStatus: 'not_chosen' | 'choice_recorded_land_blocked' | 'assigned';
  tutorialStatus: 'pending' | 'completed' | 'skipped';
  tutorialStep: number;
  completedAt: string | null;
  /** Prossimo passo canonico di Navigation.json (`onboarding.sequence`) o null se concluso. */
  nextStep: 'OE-041' | 'OE-042' | null;
}

interface OnboardingRow {
  company_id: string; starter_district_id: string | null; starter_cultivar: string | null; starter_tech: string | null;
  starter_chosen_at: Date | null; starter_land_status: OnboardingState['starterLandStatus'];
  tutorial_status: OnboardingState['tutorialStatus']; tutorial_step: number; completed_at: Date | null;
}

function toState(r: OnboardingRow): OnboardingState {
  const chosen = r.starter_land_status !== 'not_chosen';
  const done = chosen && r.tutorial_status !== 'pending';
  return {
    companyId: r.company_id,
    starter: chosen ? { districtId: r.starter_district_id!, cultivar: r.starter_cultivar!, tech: r.starter_tech!, chosenAt: new Date(r.starter_chosen_at!).toISOString() } : null,
    starterLandStatus: r.starter_land_status, tutorialStatus: r.tutorial_status, tutorialStep: r.tutorial_step,
    completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
    nextStep: done ? null : chosen ? 'OE-042' : 'OE-041',
  };
}

export async function ensureOnboardingRow(q: Queryable, worldId: string, companyId: string): Promise<void> {
  await q.query('INSERT INTO company_onboarding(company_id, world_id) VALUES ($1,$2) ON CONFLICT (company_id) DO NOTHING', [companyId, worldId]);
}

export async function onboardingState(q: Queryable, worldId: string, companyId: string): Promise<OnboardingState> {
  await ensureOnboardingRow(q, worldId, companyId);
  return toState(await one<OnboardingRow>(q, 'SELECT * FROM company_onboarding WHERE company_id = $1', [companyId]));
}

/**
 * Registra la scelta starter una sola volta (Master §3). Stessa scelta ripetuta = no-op idempotente;
 * scelta diversa dopo la prima = STARTER_ALREADY_CHOSEN. Con la scelta, nella stessa transazione, viene assegnato
 * l'appezzamento gratuito (DEC-012, MIG-DISC-07); una scelta già registrata ma senza terreno (stato M02 «blocked»)
 * viene completata dalla stessa richiesta. Ripetizioni: nessun secondo terreno.
 */
export async function recordStarterChoice(pool: pg.Pool, input: {
  worldId: string; companyId: string; userId: string; now: Date;
  choice: { districtId: string; cultivar: string; tech: string };
}): Promise<{ state: OnboardingState; created: boolean }> {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, input.worldId);
    const option = starterLandOptions(w.reg).find((o) => o.districtId === input.choice.districtId && o.cultivar === input.choice.cultivar && o.tech === input.choice.tech);
    if (!option) throw new DomainError('VALIDATION_ERROR', 'Combinazione distretto/cultivar/sistema non presente tra le opzioni starter del catalogo');
    await ensureOnboardingRow(tx, input.worldId, input.companyId);
    const cur = await one<OnboardingRow>(tx, 'SELECT * FROM company_onboarding WHERE company_id = $1 FOR UPDATE', [input.companyId]);
    if (cur.starter_land_status !== 'not_chosen') {
      const same = cur.starter_district_id === input.choice.districtId && cur.starter_cultivar === input.choice.cultivar && cur.starter_tech === input.choice.tech;
      if (!same) throw new DomainError('STARTER_ALREADY_CHOSEN', 'La scelta iniziale di distretto e cultivar è già stata registrata e non è modificabile');
      if (cur.starter_land_status === 'choice_recorded_land_blocked') {
        await assignStarterLand(tx, { companyId: input.companyId, now: input.now, actor: `user:${input.userId}` });
        return { state: toState(await one<OnboardingRow>(tx, 'SELECT * FROM company_onboarding WHERE company_id = $1', [input.companyId])), created: false };
      }
      return { state: toState(cur), created: false };
    }
    await tx.query(
      `UPDATE company_onboarding SET starter_district_id=$2, starter_cultivar=$3, starter_tech=$4, starter_chosen_at=$5,
              starter_land_status='choice_recorded_land_blocked' WHERE company_id=$1`,
      [input.companyId, input.choice.districtId, input.choice.cultivar, input.choice.tech, input.now]);
    await assignStarterLand(tx, { companyId: input.companyId, now: input.now, actor: `user:${input.userId}` });
    await writeOutbox(tx, { worldId: input.worldId, companyId: input.companyId, type: 'STARTER_CHOICE_RECORDED', aggregateType: 'company',
      aggregateId: input.companyId, payload: { ...input.choice, landStatus: 'assigned' }, actor: `user:${input.userId}` });
    return { state: toState(await one<OnboardingRow>(tx, 'SELECT * FROM company_onboarding WHERE company_id = $1', [input.companyId])), created: true };
  });
}

/** Chiude o salta il tutorial (Navigation.onboarding.tutorial_skippable). Richiede la scelta starter già registrata. */
export async function finishTutorial(pool: pg.Pool, input: {
  worldId: string; companyId: string; now: Date; outcome: 'completed' | 'skipped'; step?: number;
}): Promise<OnboardingState> {
  return withTx(pool, async (tx) => {
    await ensureOnboardingRow(tx, input.worldId, input.companyId);
    const cur = await one<OnboardingRow>(tx, 'SELECT * FROM company_onboarding WHERE company_id = $1 FOR UPDATE', [input.companyId]);
    if (cur.starter_land_status === 'not_chosen') throw new DomainError('FORBIDDEN', 'Scegliere prima distretto e cultivar iniziali');
    if (cur.tutorial_status !== 'pending') return toState(cur);
    await tx.query(`UPDATE company_onboarding SET tutorial_status=$2, tutorial_step=$3, completed_at=$4 WHERE company_id=$1`,
      [input.companyId, input.outcome, input.step ?? cur.tutorial_step, input.now]);
    return toState(await one<OnboardingRow>(tx, 'SELECT * FROM company_onboarding WHERE company_id = $1', [input.companyId]));
  });
}

/** Avanzamento del tutorial interattivo (solo passo corrente: nessun premio, nessun effetto di gioco). */
export async function setTutorialStep(pool: pg.Pool, input: { worldId: string; companyId: string; step: number }): Promise<OnboardingState> {
  return withTx(pool, async (tx) => {
    await ensureOnboardingRow(tx, input.worldId, input.companyId);
    const cur = await one<OnboardingRow>(tx, 'SELECT * FROM company_onboarding WHERE company_id = $1 FOR UPDATE', [input.companyId]);
    if (cur.starter_land_status === 'not_chosen') throw new DomainError('FORBIDDEN', 'Scegliere prima distretto e cultivar iniziali');
    if (cur.tutorial_status !== 'pending') return toState(cur);
    await tx.query('UPDATE company_onboarding SET tutorial_step=$2 WHERE company_id=$1', [input.companyId, input.step]);
    return toState(await one<OnboardingRow>(tx, 'SELECT * FROM company_onboarding WHERE company_id = $1', [input.companyId]));
  });
}

// ---------------------------------------------------------------- catalogo starter

export interface StarterTechOption {
  tech: string; densityPerHa: number | null; plantsOnStarterArea: number | null; skus: string[];
  /** `catalog_sku`: SKU esistente; `registry_grant`: concessione dal registro, non uno SKU (MIG-DISC-07). */
  kind: 'catalog_sku' | 'registry_grant';
  /** Età iniziale dell'impianto (`land.starter_age_by_tech`, DEC-012). */
  initialAge: number;
}
export interface StarterDistrict {
  districtId: string; locality: string; cultivar: string;
  /** Opzioni starter ammesse (SKU del catalogo o concessione dal registro). Vuoto = nessuna opzione. */
  options: StarterTechOption[];
  available: boolean;
  unavailableReason: string | null;
}
export interface StarterCatalog {
  balanceVersion: string;
  starterCash: string;
  starterHa: number;
  countries: { code: string; districts: StarterDistrict[] }[];
  /** Il terreno è assegnato con la scelta: gratuito, una sola volta (DEC-012, MIG-DISC-07). */
  landAssignment: { status: 'on_choice'; ha: number };
}

function tryParam<T>(reg: BalanceRegistry, path: string): T | null {
  try { return reg.param<T>(path); } catch (e) { if (e instanceof PendingParameterError) return null; throw e; }
}

export function starterCatalog(w: WorldV3522): StarterCatalog {
  const reg = w.reg;
  const starterHa = reg.param<number>('land.starter_ha');
  const byDistrict = new Map<string, ReturnType<typeof starterLandOptions>>();
  for (const o of starterLandOptions(reg)) byDistrict.set(o.districtId, [...(byDistrict.get(o.districtId) ?? []), o]);
  const countries = new Map<string, StarterDistrict[]>();
  for (const d of reg.document.land.districts) {
    const opts = byDistrict.get(d.district_id) ?? [];
    const systems = activeSystems(reg.param<string>(`cultivars.${d.cultivar}.systems`));
    const options: StarterTechOption[] = opts.map((o) => {
      const density = tryParam<number>(reg, `agriculture.tech.${o.tech}.density_ha`);
      return { tech: o.tech, densityPerHa: density, plantsOnStarterArea: density === null ? null : D(density).times(starterHa).toNumber(), skus: o.skus, kind: o.kind, initialAge: o.initialAge };
    });
    const available = options.length > 0;
    const row: StarterDistrict = {
      districtId: d.district_id, locality: d.localita, cultivar: d.cultivar, options, available,
      unavailableReason: available ? null
        : `Nessuna concessione starter prevista per ${d.cultivar} con i sistemi ${systems.join('/')} (Balance 3.5.22.1).`,
    };
    const code = d.district_id.slice(0, 2);
    countries.set(code, [...(countries.get(code) ?? []), row]);
  }
  return {
    balanceVersion: reg.version, starterCash: D(reg.param<number>('land.starter_cash')).toFixed(2), starterHa,
    countries: [...countries.entries()].map(([code, districts]) => ({ code, districts })),
    landAssignment: { status: 'on_choice', ha: starterHa },
  };
}

// ---------------------------------------------------------------- shell e dashboard

export interface ShellSummary {
  serverNow: string;
  company: { id: string; name: string };
  cash: { ledger: string; reserved: string; available: string };
  /** Fido: introdotto con M08, non derivato dal legacy. */
  credit: Unavailable;
  season: { number: number; startsAt: string; endsAt: string; elapsedRealH: string; simulatedMonth: number; monthsPerYear: number };
  unreadNotifications: number;
}

export async function shellSummary(q: Queryable, w: WorldV3522, companyId: string, now: Date): Promise<ShellSummary> {
  const c = await one<{ id: string; name: string }>(q, 'SELECT id, name FROM companies WHERE id = $1', [companyId]);
  const cash = await one<{ ledger: string | null; reserved: string }>(q,
    `SELECT (SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') AS ledger,
            (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active') AS reserved`, [companyId]);
  const pos = seasonPosition(w.clock, w.epoch, now);
  const month = Math.min(12, Math.floor(pos.elapsedH.div(w.clock.monthRealH).toNumber()) + 1);
  const unread = await one<{ n: string }>(q, 'SELECT count(*) AS n FROM notifications WHERE company_id = $1 AND read_at IS NULL', [companyId]);
  const ledger = D(cash.ledger ?? 0);
  return {
    serverNow: now.toISOString(),
    company: c,
    cash: { ledger: ledger.toFixed(2), reserved: D(cash.reserved).toFixed(2), available: ledger.minus(cash.reserved).toFixed(2) },
    credit: na('Il fido sarà disponibile con il modulo Finanza e credito (M08).'),
    season: { number: pos.season, startsAt: pos.startsAt.toISOString(), endsAt: pos.endsAt.toISOString(), elapsedRealH: pos.elapsedH.toFixed(2), simulatedMonth: month, monthsPerYear: 12 },
    unreadNotifications: Number(unread.n),
  };
}

export interface DashboardV3522 {
  summary: ShellSummary;
  kpis: { netWorth: Available<string>; revenue: Unavailable; profit: Unavailable; xp: Unavailable };
  activities: { id: string; kind: string; state: string; startsAt: string; endsAt: string | null }[];
  alerts: NotificationRow[];
  onboarding: OnboardingState;
  pendingParameters: number;
}

export interface NotificationRow { id: string; type: string; message: string; createdAt: string; readAt: string | null; payload: unknown }

export async function listNotifications(q: Queryable, companyId: string, limit = 50): Promise<NotificationRow[]> {
  return many<NotificationRow>(q,
    `SELECT id, type, message, payload, created_at AS "createdAt", read_at AS "readAt"
       FROM notifications WHERE company_id = $1 ORDER BY created_at DESC LIMIT $2`, [companyId, limit]);
}

/** Segna come letta: modifica solo `read_at`, mai lo stato di gioco (UX AlertList). */
export async function markNotificationRead(q: Queryable, companyId: string, notificationId: string, now: Date): Promise<boolean> {
  const r = await maybeOne<{ id: string }>(q,
    'UPDATE notifications SET read_at = coalesce(read_at, $3) WHERE id = $2 AND company_id = $1 RETURNING id', [companyId, notificationId, now]);
  return !!r;
}

export async function dashboard(q: Queryable, w: WorldV3522, companyId: string, now: Date): Promise<DashboardV3522> {
  const summary = await shellSummary(q, w, companyId, now);
  const nw = await one<{ v: string }>(q,
    `SELECT coalesce(sum(CASE type WHEN 'asset' THEN balance WHEN 'contra_asset' THEN -balance WHEN 'liability' THEN -balance END),0) AS v
       FROM accounts WHERE company_id = $1`, [companyId]);
  const jobs = await many<{ id: string; kind: string; state: string; startsAt: Date; endsAt: Date | null }>(q,
    `SELECT id, kind, status AS state, start_at AS "startsAt", end_at AS "endsAt" FROM engine_jobs
      WHERE company_id = $1 AND status = 'running' ORDER BY start_at LIMIT 20`, [companyId]);
  return {
    summary,
    kpis: {
      netWorth: ok(D(nw.v).toFixed(2)),
      revenue: na('I ricavi di periodo saranno disponibili con i moduli di vendita (M06–M07).'),
      profit: na('L’utile di periodo sarà disponibile con la chiusura contabile dell’annata (M08).'),
      xp: na('Esperienza e livello saranno disponibili con il modulo Ricerca e progressione (M09).'),
    },
    activities: jobs.map((j) => ({ id: j.id, kind: j.kind, state: j.state, startsAt: new Date(j.startsAt).toISOString(), endsAt: j.endsAt ? new Date(j.endsAt).toISOString() : null })),
    alerts: await listNotifications(q, companyId, 10),
    onboarding: await onboardingState(q, w.id, companyId),
    pendingParameters: w.reg.pending.length,
  };
}
