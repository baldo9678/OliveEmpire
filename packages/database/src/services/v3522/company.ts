import { ACCOUNT, CHART_OF_ACCOUNTS_V3522, starterGrantOptions } from '@olive/simulation/v3522';
import { type BalanceRegistry } from '@olive/balance/v3522';
import { toMoneyString } from '@olive/simulation';
import { DomainError } from '@olive/shared';
import { maybeOne, one, withTx, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { loadWorldV3522 } from './context';
import type pg from 'pg';

/**
 * M01-d — Account minimo del motore 3.5.22: azienda unica per utente e mondo, piano dei conti v3.5.22,
 * liquidità iniziale `land.starter_cash` concessa una sola volta con scrittura idempotente (Master §3, §13).
 *
 * Terreno starter (DEC-012, MIG-DISC-07): il giocatore sceglie distretto, cultivar e sistema tra le opzioni ammesse
 * (UX OE-041); l'appezzamento è assegnato con la scelta (`recordStarterChoice` → `assignStarterLand`). Qui si validano le opzioni.
 */

export async function ensureChartOfAccountsV3522(tx: Tx, worldId: string, companyId: string): Promise<void> {
  for (const a of CHART_OF_ACCOUNTS_V3522) {
    await tx.query(`INSERT INTO accounts(world_id, company_id, code, type, name) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (company_id, code) DO NOTHING`,
      [worldId, companyId, a.code, a.type, a.name]);
  }
}

export interface StarterLandOption {
  districtId: string; locality: string; cultivar: string; tech: string;
  /** SKU esistente del catalogo; vuoto per la concessione dal registro (non è uno SKU). */
  skus: string[]; kind: 'catalog_sku' | 'registry_grant'; initialAge: number; ha: number;
}

/** Opzioni starter ammesse (DEC-012, MIG-DISC-07): distretto → cultivar → sistema, con SKU esistente o concessione dal registro. */
export function starterLandOptions(reg: BalanceRegistry): StarterLandOption[] {
  return starterGrantOptions(reg).map((o) => ({ districtId: o.districtId, locality: o.locality, cultivar: o.cultivar, tech: o.tech,
    skus: o.sku ? [o.sku] : [], kind: o.kind, initialAge: o.initialAge, ha: o.ha }));
}

export interface CreateCompanyV3522Input {
  worldId: string;
  userId: string;
  name: string;
  now: Date;
  starter?: { districtId: string; cultivar: string; tech: string };
}

export interface CompanyV3522Result {
  companyId: string;
  created: boolean;
  starterCash: string;
  /** La concessione effettiva avviene con la scelta starter (`recordStarterChoice`), in un'unica transazione. */
  starterLand: { status: 'pending_choice'; option: StarterLandOption | null };
}

export async function createCompanyV3522(pool: pg.Pool, input: CreateCompanyV3522Input): Promise<CompanyV3522Result> {
  return withTx(pool, async (tx) => {
    const w = await loadWorldV3522(tx, input.worldId);
    let option: StarterLandOption | null = null;
    if (input.starter) {
      option = starterLandOptions(w.reg).find((o) => o.districtId === input.starter!.districtId && o.cultivar === input.starter!.cultivar && o.tech === input.starter!.tech) ?? null;
      if (!option) throw new DomainError('VALIDATION_ERROR', 'Combinazione starter distretto/cultivar/sistema non presente nel catalogo');
    }
    await tx.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [input.userId]);
    const existing = await maybeOne<{ id: string }>(tx, 'SELECT id FROM companies WHERE world_id = $1 AND owner_user_id = $2 AND is_initial', [input.worldId, input.userId]);
    const companyId = existing?.id ?? (await one<{ id: string }>(tx,
      `INSERT INTO companies(world_id, owner_user_id, name, headquarters_region_id, is_initial) VALUES ($1,$2,$3,NULL,true) RETURNING id`,
      [input.worldId, input.userId, input.name])).id;
    if (!existing) {
      await tx.query(`INSERT INTO company_members(company_id, user_id, role) VALUES ($1,$2,'owner')`, [companyId, input.userId]);
      await ensureChartOfAccountsV3522(tx, input.worldId, companyId);
      await tx.query('INSERT INTO company_onboarding(company_id, world_id) VALUES ($1,$2) ON CONFLICT (company_id) DO NOTHING', [companyId, input.worldId]);
    }
    const starterCash = toMoneyString(w.reg.param<number>('land.starter_cash'));
    const posted = await postEntry(tx, {
      companyId, eventId: `starter:${companyId}`, postingKey: 'starter-cash', effectiveAt: input.now,
      description: 'Liquidità iniziale (Master §3, land.starter_cash)',
      lines: [{ accountCode: ACCOUNT.CASH, debit: starterCash }, { accountCode: ACCOUNT.EQUITY_CAPITAL, credit: starterCash }],
    });
    if (posted.created) {
      await writeOutbox(tx, { worldId: input.worldId, companyId, type: 'COMPANY_CREATED', aggregateType: 'company', aggregateId: companyId,
        payload: { starterCash, engine: '3.5.22' }, actor: `user:${input.userId}` });
    }
    return {
      companyId, created: !existing, starterCash,
      starterLand: { status: 'pending_choice', option },
    };
  });
}

/** Azienda del giocatore nel mondo 3.5.22 (la sede non è una regione legacy). */
export async function companyForUser3522(q: import('../../db').Queryable, worldId: string, userId: string): Promise<string | null> {
  const r = await maybeOne<{ id: string }>(q,
    `SELECT c.id FROM companies c JOIN company_members m ON m.company_id = c.id
      WHERE c.world_id = $1 AND m.user_id = $2 ORDER BY c.is_initial DESC, c.created_at LIMIT 1`, [worldId, userId]);
  return r?.id ?? null;
}
