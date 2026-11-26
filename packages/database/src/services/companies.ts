import { DomainError, type CompanyDto } from '@olive/shared';
import { maybeOne, one, type Queryable, type Tx } from '../db';
import { cashPosition, ensureChartOfAccounts, postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';

interface CompanyRow {
  id: string;
  world_id: string;
  name: string;
  status: string;
  created_at: Date;
  region_code: string;
  region_name: string;
}

const COMPANY_SELECT = `
  SELECT c.id, c.world_id, c.name, c.status, c.created_at, r.code AS region_code, r.name AS region_name
    FROM companies c JOIN regions r ON r.id = c.headquarters_region_id`;

async function toDto(q: Queryable, c: CompanyRow): Promise<CompanyDto> {
  return {
    id: c.id,
    name: c.name,
    regionCode: c.region_code,
    regionName: c.region_name,
    status: c.status,
    createdAt: new Date(c.created_at).toISOString(),
    cash: await cashPosition(q, c.id),
  };
}

/**
 * Crea l'azienda iniziale del giocatore (R §1): €250.000 di capitale, nessun terreno,
 * albero, impianto, personale, scorta o contratto. Una sola per utente per mondo,
 * garantito anche da indice univoco parziale (non solo dall'idempotency key).
 * Scrittura: Dare 1000 Liquidità / Avere 3000 Capitale sociale.
 */
export async function createInitialCompany(
  tx: Tx,
  input: { worldId: string; userId: string; name: string; regionCode: string; now: Date },
): Promise<CompanyDto> {
  const world = await maybeOne<{ status: string; initial_capital: string; balance_version_id: string }>(
    tx,
    'SELECT status, initial_capital, balance_version_id FROM worlds WHERE id = $1',
    [input.worldId],
  );
  if (!world) throw new DomainError('NOT_FOUND', 'Mondo inesistente');
  if (world.status !== 'active') throw new DomainError('WORLD_NOT_ACTIVE', 'Il mondo non accetta nuove aziende');

  const region = await maybeOne<{ id: string }>(
    tx,
    `SELECT r.id FROM regions r JOIN world_regions wr ON wr.region_id = r.id
      WHERE wr.world_id = $1 AND wr.enabled AND r.code = $2 AND r.balance_version_id = $3`,
    [input.worldId, input.regionCode, world.balance_version_id],
  );
  if (!region) throw new DomainError('REGION_NOT_AVAILABLE', 'Regione non disponibile in questo mondo', { regionCode: input.regionCode });

  // Serializza le creazioni dello stesso utente nello stesso mondo.
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`company-initial:${input.worldId}:${input.userId}`]);
  const already = await maybeOne<{ id: string }>(
    tx,
    'SELECT id FROM companies WHERE world_id = $1 AND owner_user_id = $2 AND is_initial',
    [input.worldId, input.userId],
  );
  if (already) throw new DomainError('COMPANY_ALREADY_EXISTS', 'Hai già un’azienda iniziale in questo mondo', { companyId: already.id });

  const nameTaken = await maybeOne(tx, 'SELECT 1 FROM companies WHERE world_id = $1 AND lower(name) = lower($2)', [
    input.worldId,
    input.name,
  ]);
  if (nameTaken) throw new DomainError('COMPANY_NAME_TAKEN', 'Nome azienda già in uso in questo mondo');

  const company = await one<{ id: string }>(
    tx,
    `INSERT INTO companies(world_id, owner_user_id, name, headquarters_region_id, is_npc, is_initial, created_at)
     VALUES ($1,$2,$3,$4,false,true,$5) RETURNING id`,
    [input.worldId, input.userId, input.name, region.id, input.now],
  ).catch((e: { code?: string; constraint?: string }) => {
    if (e.code === '23505' && e.constraint === 'companies_world_name_uq') {
      throw new DomainError('COMPANY_NAME_TAKEN', 'Nome azienda già in uso in questo mondo');
    }
    if (e.code === '23505') throw new DomainError('COMPANY_ALREADY_EXISTS', 'Hai già un’azienda iniziale in questo mondo');
    throw e;
  });
  await tx.query(`INSERT INTO company_members(company_id, user_id, role) VALUES ($1,$2,'owner')`, [company.id, input.userId]);
  await ensureChartOfAccounts(tx, input.worldId, company.id);
  await postEntry(tx, {
    companyId: company.id,
    eventId: `company-created:${company.id}`,
    postingKey: 'initial_capital',
    effectiveAt: input.now,
    description: 'Conferimento capitale iniziale',
    lines: [
      { accountCode: '1000', debit: world.initial_capital },
      { accountCode: '3000', credit: world.initial_capital },
    ],
  });
  await writeOutbox(tx, {
    worldId: input.worldId,
    companyId: company.id,
    type: 'COMPANY_CREATED',
    aggregateType: 'company',
    aggregateId: company.id,
    payload: { name: input.name, regionCode: input.regionCode, initialCapital: world.initial_capital },
    actor: `user:${input.userId}`,
  });
  await notify(tx, {
    worldId: input.worldId,
    companyId: company.id,
    type: 'COMPANY_CREATED',
    message: `Azienda ${input.name} costituita con capitale di € ${world.initial_capital}`,
  });
  const row = await one<CompanyRow>(tx, `${COMPANY_SELECT} WHERE c.id = $1`, [company.id]);
  return toDto(tx, row);
}

/** Azienda del giocatore nel mondo (null se non ancora creata). */
export async function companyForUser(q: Queryable, worldId: string, userId: string): Promise<CompanyDto | null> {
  const row = await maybeOne<CompanyRow>(
    q,
    `${COMPANY_SELECT} JOIN company_members m ON m.company_id = c.id
      WHERE c.world_id = $1 AND m.user_id = $2 ORDER BY c.is_initial DESC, c.created_at LIMIT 1`,
    [worldId, userId],
  );
  return row ? toDto(q, row) : null;
}

/** Verifica di appartenenza: un utente non può leggere dati privati di aziende altrui (§23). */
export async function assertMember(q: Queryable, companyId: string, userId: string): Promise<void> {
  const ok = await maybeOne(q, 'SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2', [companyId, userId]);
  if (!ok) throw new DomainError('FORBIDDEN', 'Accesso non consentito a questa azienda');
}

export async function getCompany(q: Queryable, companyId: string): Promise<CompanyDto> {
  const row = await maybeOne<CompanyRow>(q, `${COMPANY_SELECT} WHERE c.id = $1`, [companyId]);
  if (!row) throw new DomainError('NOT_FOUND', 'Azienda inesistente');
  return toDto(q, row);
}
