import { bank, overdraft } from '@olive/balance';
import { D, aggregateHeadroom, fidoGrantable, fidoProductLimit, type Decimal } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';

/**
 * v3.5.3 §5 — banca NPC. Tetto aggregato = quota del rating × patrimonio prudenziale (AAA 70% … CCC 0) su mutui,
 * leasing e circolante; il fido accordato occupa il tetto per intero (non l'utilizzato). Il fido concedibile è il
 * minore fra la formula di prodotto v3.5.2 × fattore rating e l'headroom aggregato. I debiti commerciali non
 * occupano il tetto (entrano nel patrimonio). Tassi del circolante per rating (B, per annata di 168 h).
 *
 * I: rating = classe del motore di rating esistente (§17); patrimonio prudenziale = attivo − passivo contabili
 * (nessun avviamento o brand, ricavi futuri esclusi); macchine e fabbricati netti ripartendo il fondo
 * ammortamento (1590) in proporzione al costo storico.
 */
export async function creditLine(q: Queryable, companyId: string, at: Date) {
  const { computeRating } = await import('./finance');
  const r = await computeRating(q, companyId, at);
  const bal = await many<{ code: string; balance: string }>(q, `SELECT code, balance FROM accounts WHERE company_id = $1 AND code IN ('1510','1520','1530','1590')`, [companyId]);
  const b = (c: string) => Number(bal.find((x) => x.code === c)?.balance ?? 0);
  const gross = b('1510') + b('1520') + b('1530');
  const netShare = gross > 0 ? Math.max(0, 1 - b('1590') / gross) : 1;
  const machinesNet = b('1530') * netShare; const buildingsNet = b('1520') * netShare;
  const season = await one<{ s: number }>(q, `SELECT coalesce(max(s.season_no), 1)::int AS s FROM seasons s JOIN companies c ON c.world_id = s.world_id WHERE c.id = $1`, [companyId]);
  const rev = await many<{ revenue: string }>(q, `SELECT revenue FROM company_season_revenue WHERE company_id = $1 AND season_no < $2 ORDER BY season_no DESC LIMIT 4`, [companyId, season.s]);
  const avgRevenue4 = rev.length ? rev.reduce((s, x) => s + Number(x.revenue), 0) / rev.length : 0;
  const loans = await one<{ s: string }>(q, `SELECT coalesce(sum(outstanding), 0)::text AS s FROM loans WHERE company_id = $1 AND status <> 'repaid'`, [companyId]);
  const rating = r.cls;
  const equity = Math.max(0, r.equity);
  const formula = fidoProductLimit({ machinesNet, buildingsNet, avgRevenue4, equity, rating });
  const book = { structuralResidual: Number(loans.s), fidoGranted: 0, restructured: 0, reservedDisbursements: 0 };
  const headroomBeforeFido = aggregateHeadroom(rating, equity, book);
  const fido = Math.floor(fidoGrantable(formula, headroomBeforeFido) * 100) / 100;
  const rate = bank.rates[rating]?.working ?? null;
  return {
    rating, score: r.score, provisional: r.provisional, equity, cap: (bank.aggregateCap[rating] ?? 0) * equity, loans: Number(loans.s),
    formula, fido, rate, season: season.s, components: { machinesNet, buildingsNet, avgRevenue4, equity, ratingFactor: bank.ratingFactor[rating] ?? 0 },
    /** headroom residuo per nuovi finanziamenti, dopo il fido accordato. */
    headroom: aggregateHeadroom(rating, equity, { ...book, fidoGranted: fido }),
  };
}

/** Revisione annuale della linea (alla costituzione e a ogni apertura d'annata): fissa fido accordato, tasso e rating. */
export async function reviewCreditLine(tx: Tx, companyId: string, at: Date) {
  const l = await creditLine(tx, companyId, at);
  // R §5.2: il circolante scade con l'annata e non si rinnova da solo. Se alla revisione il fido è ancora utilizzato
  // (cassa negativa) non si concede una nuova linea finché non c'è il rientro; lo scoperto resta dovuto con i suoi interessi.
  const cash = await one<{ b: string }>(tx, `SELECT balance AS b FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId]);
  if (Number(cash.b) < 0) l.fido = 0;
  await tx.query(`UPDATE companies SET fido_limit = $2, fido_rate = $3, fido_rating = $4, fido_reviewed_season = $5, fido_components = $6 WHERE id = $1`,
    [companyId, l.fido.toFixed(2), l.rate ?? 0, l.rating, l.season, JSON.stringify({ ...l.components, cap: l.cap, loans: l.loans, formula: l.formula })]);
  return l;
}

export async function reviewWorldCreditLines(tx: Tx, worldId: string, at: Date) {
  const cs = await many<{ id: string }>(tx, `SELECT c.id FROM companies c WHERE c.world_id = $1 AND NOT EXISTS (SELECT 1 FROM npc_profiles p WHERE p.company_id = c.id)`, [worldId]);
  for (const c of cs) await reviewCreditLine(tx, c.id, at);
  return cs.length;
}

/** Fido accordato in vigore (revisione dell'annata, altrimenti calcolo al volo per le aziende non ancora riviste). */
export async function grantedFido(q: Queryable, companyId: string): Promise<{ limit: Decimal; rate: number }> {
  const c = await maybeOne<{ fido_limit: string | null; fido_rate: string | null }>(q, 'SELECT fido_limit, fido_rate FROM companies WHERE id = $1', [companyId]);
  if (c?.fido_limit != null) return { limit: D(c.fido_limit), rate: Number(c.fido_rate ?? overdraft.weeklyRate) };
  const l = await creditLine(q, companyId, new Date());
  return { limit: D(l.fido.toFixed(2)), rate: l.rate ?? Number(overdraft.weeklyRate) };
}
