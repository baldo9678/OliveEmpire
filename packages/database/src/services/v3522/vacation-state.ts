import { many, type Queryable } from '../../db';

/**
 * M11-S02 (3.5.22.14): aziende in vacanza all'istante logico `at` (inizio incluso, rientro escluso). Le elaborazioni del
 * mondo le usano per saltare le sole attività interne (biologia, produzione, ammortamenti, usura, costi operativi delle
 * attività sospese); obblighi e incassi verso terzi proseguono. Basata sugli intervalli registrati: deterministica anche
 * nell'elaborazione offline in ritardo.
 */
export async function vacationCompanyIds(q: Queryable, worldId: string, at: Date): Promise<Set<string>> {
  return new Set((await many<{ c: string }>(q, `SELECT company_id AS c FROM acct_vacations WHERE world_id = $1 AND started_at <= $2 AND (ended_at IS NULL OR ended_at > $2)`, [worldId, at])).map((r) => r.c));
}
