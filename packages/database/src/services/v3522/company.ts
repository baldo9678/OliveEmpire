import { ACCOUNT, CHART_OF_ACCOUNTS_V3522 } from '@olive/simulation/v3522';
import { activeSystems, type BalanceRegistry } from '@olive/balance/v3522';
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
 * Terreno starter: il giocatore sceglie distretto e cultivar compatibili (UX OE-041) su SKU del catalogo con
 * superficie `land.starter_ha`. La creazione dell'appezzamento resta BLOCCATA: l'età iniziale dello starter non è
 * definita da Master/Balance (DEC-012) e i terreni v3.5.22 appartengono a M03. Qui si validano solo le opzioni.
 */

export async function ensureChartOfAccountsV3522(tx: Tx, worldId: string, companyId: string): Promise<void> {
  for (const a of CHART_OF_ACCOUNTS_V3522) {
    await tx.query(`INSERT INTO accounts(world_id, company_id, code, type, name) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (company_id, code) DO NOTHING`,
      [worldId, companyId, a.code, a.type, a.name]);
  }
}

export interface StarterLandOption { districtId: string; locality: string; cultivar: string; tech: string; skus: string[] }

/** Opzioni starter compatibili: distretto → cultivar del distretto → sistemi acquistabili con SKU da `starter_ha`. */
export function starterLandOptions(reg: BalanceRegistry): StarterLandOption[] {
  const ha = reg.param<number>('land.starter_ha');
  const catalog = reg.document.land.catalog;
  const out: StarterLandOption[] = [];
  for (const d of reg.document.land.districts) {
    const systems = activeSystems(reg.param<string>(`cultivars.${d.cultivar}.systems`));
    for (const tech of systems) {
      const skus = catalog.filter((c) => c.cultivar === d.cultivar && c.tecnologia === tech && c.ha === ha).map((c) => c.sku);
      if (skus.length) out.push({ districtId: d.district_id, locality: d.localita, cultivar: d.cultivar, tech, skus });
    }
  }
  return out;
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
  starterLand: { status: 'blocked'; reason: string; option: StarterLandOption | null };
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
      starterLand: { status: 'blocked', option,
        reason: 'Età iniziale del terreno starter non definita in Master/Balance (DEC-012); appezzamenti v3.5.22 in M03' },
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
