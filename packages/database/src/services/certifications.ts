import { certifications } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, roundCent, toMoneyString } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds, loadWorldCtx, lockAvailableCash, seasonOf } from './context';
import { postEntry } from './ledger';
import { notify } from './outbox';

/**
 * Certificazioni (§14, catalogo v3.0): BIO e DOP. Domanda con audit simulato e costo, conversione,
 * mantenimento a ogni annata, revoca BIO per trattamenti non ammessi, separazione dei lotti.
 * Un lotto è BIO solo se tutta la sua origine (appezzamento) e ogni stabilimento che lo ha
 * trasformato erano certificati al momento della produzione. DOP (disciplinare simulato): solo
 * appezzamenti con una cultivar ammessa nella regione; i lotti restano DOP solo se trasformati
 * nella regione d'origine.
 */

const BIO = certifications.bio;
const DOP = certifications.dop;
export type Scheme = 'bio' | 'dop';
const SCHEME_NAME: Record<Scheme, string> = { bio: 'BIO', dop: 'DOP' };

interface CertRow {
  id: string; world_id: string; company_id: string; scheme: string; scope: 'plot' | 'facility'; plot_id: string | null; facility_id: string | null;
  status: string; started_season: number; certified_from_season: number; last_renewed_season: number; reason: string | null; created_at: Date; ended_at: Date | null;
}

const ACTIVE = `status IN ('converting','certified')`;

function plotCost(kind: 'application' | 'maintenance', ha: number, scheme: Scheme = 'bio') {
  const cfg = scheme === 'dop' ? DOP.plot : BIO.plot;
  const base = kind === 'application' ? cfg.applicationBase : cfg.maintenanceBase;
  const perHa = kind === 'application' ? cfg.applicationPerHa : cfg.maintenancePerHa;
  return roundCent(D(base).plus(D(perHa).times(ha)));
}

/** Costo della domanda (preventivo mostrato prima della conferma). */
export async function certificationQuote(q: Queryable, companyId: string, scope: 'plot' | 'facility', targetId: string, scheme: Scheme = 'bio') {
  if (scope === 'plot') {
    const p = await maybeOne<{ area_ha: string; name: string; region: string; cultivar: string | null }>(q,
      `SELECT p.area_ha, p.name, r.code AS region, (SELECT cv.code FROM orchards o JOIN cultivars cv ON cv.id = o.cultivar_id WHERE o.plot_id = p.id AND o.status = 'active' LIMIT 1) AS cultivar
         FROM land_plots p JOIN regions r ON r.id = p.region_id WHERE p.id = $1 AND p.company_id = $2`, [targetId, companyId]);
    if (!p) throw new DomainError('NOT_FOUND', 'Appezzamento inesistente');
    if (scheme === 'dop') {
      const allowed = (DOP.disciplinari as Record<string, readonly string[]>)[p.region] ?? [];
      if (!p.cultivar) throw new DomainError('VALIDATION_ERROR', 'La DOP si chiede per un uliveto: l’appezzamento non ha impianti');
      if (!allowed.includes(p.cultivar)) throw new DomainError('CONTRACT_INELIGIBLE', `Il disciplinare DOP della regione ammette solo: ${allowed.join(', ') || 'nessuna cultivar'}`);
    }
    const cfg = scheme === 'dop' ? DOP.plot : BIO.plot;
    return { name: p.name, scheme, application: plotCost('application', Number(p.area_ha), scheme), maintenance: plotCost('maintenance', Number(p.area_ha), scheme),
      conversionSeasons: cfg.conversionSeasons };
  }
  if (scheme === 'dop') throw new DomainError('VALIDATION_ERROR', 'La DOP riguarda l’origine: si certificano appezzamenti, non stabilimenti');
  const f = await maybeOne<{ name: string; food_grade: boolean }>(q, 'SELECT name, food_grade FROM facilities WHERE id = $1 AND company_id = $2', [targetId, companyId]);
  if (!f) throw new DomainError('NOT_FOUND', 'Stabilimento inesistente');
  if (!f.food_grade) throw new DomainError('VALIDATION_ERROR', 'Si certificano solo stabilimenti alimentari');
  return { name: f.name, scheme, application: roundCent(BIO.facility.application), maintenance: roundCent(BIO.facility.maintenance),
    conversionSeasons: BIO.facility.conversionSeasons };
}

/** Domanda di certificazione: audit iniziale pagato subito, conversione fino all'annata indicata. */
export async function applyCertification(tx: Tx, i: { worldId: string; companyId: string; scope: 'plot' | 'facility'; targetId: string; at: Date; scheme?: Scheme }) {
  const scheme = i.scheme ?? 'bio';
  const quote = await certificationQuote(tx, i.companyId, i.scope, i.targetId, scheme);
  const col = i.scope === 'plot' ? 'plot_id' : 'facility_id';
  const active = await maybeOne(tx, `SELECT 1 FROM certifications WHERE ${col} = $1 AND scheme = $2 AND ${ACTIVE}`, [i.targetId, scheme]);
  if (active) throw new DomainError('RESOURCE_BUSY', `Certificazione ${SCHEME_NAME[scheme]} già attiva o in conversione`);
  const ctx = await loadWorldCtx(tx, i.worldId);
  const season = Math.max(1, seasonOf(ctx, i.at).seasonNo);
  await assertFunds(tx, i.companyId, quote.application);
  const c = await one<{ id: string }>(tx,
    `INSERT INTO certifications(world_id, company_id, scheme, scope, plot_id, facility_id, status, started_season, certified_from_season, last_renewed_season, created_at)
     VALUES ($1,$2,$9,$3,$4,$5,'converting',$6,$7,$6,$8) RETURNING id`,
    [i.worldId, i.companyId, i.scope, i.scope === 'plot' ? i.targetId : null, i.scope === 'facility' ? i.targetId : null,
     season, season + quote.conversionSeasons, i.at, scheme]);
  await postEntry(tx, { companyId: i.companyId, eventId: `certification:${c.id}`, postingKey: 'application', effectiveAt: i.at,
    description: `Domanda certificazione ${SCHEME_NAME[scheme]} — ${quote.name} (audit iniziale)`,
    lines: [{ accountCode: '5350', debit: quote.application.toFixed(2) }, { accountCode: '1000', credit: quote.application.toFixed(2) }] });
  return { certificationId: c.id, cost: toMoneyString(quote.application), certifiedFromSeason: season + quote.conversionSeasons };
}

/** Rinuncia volontaria: nessun rimborso dell'audit. */
export async function withdrawCertification(tx: Tx, i: { companyId: string; certificationId: string; at: Date }) {
  const r = await maybeOne(tx, `UPDATE certifications SET status = 'revoked', reason = 'Rinuncia del titolare', ended_at = $3
                                 WHERE id = $1 AND company_id = $2 AND ${ACTIVE} RETURNING id`, [i.certificationId, i.companyId, i.at]);
  if (!r) throw new DomainError('NOT_FOUND', 'Certificazione non attiva');
  return { status: 'revoked' };
}

/** true se l'appezzamento è certificato BIO (conversione conclusa). */
export async function plotBio(q: Queryable, plotId: string | null | undefined): Promise<boolean> {
  if (!plotId) return false;
  return !!(await maybeOne(q, `SELECT 1 FROM certifications WHERE plot_id = $1 AND scheme = 'bio' AND status = 'certified'`, [plotId]));
}

/**
 * true se l'appezzamento è certificato DOP e la cultivar raccolta è ammessa dal disciplinare della
 * regione (il disciplinare si verifica anche alla raccolta: un reimpianto con altra cultivar non è DOP).
 */
export async function plotDop(q: Queryable, plotId: string | null | undefined, cultivar: string): Promise<boolean> {
  if (!plotId) return false;
  const r = await maybeOne<{ region: string }>(q, `SELECT r.code AS region FROM certifications c JOIN land_plots p ON p.id = c.plot_id JOIN regions r ON r.id = p.region_id
    WHERE c.plot_id = $1 AND c.scheme = 'dop' AND c.status = 'certified'`, [plotId]);
  return !!r && ((DOP.disciplinari as Record<string, readonly string[]>)[r.region] ?? []).includes(cultivar);
}

/** true se lo stabilimento è certificato BIO per la trasformazione. */
export async function facilityBio(q: Queryable, facilityId: string | null | undefined): Promise<boolean> {
  if (!facilityId) return false;
  return !!(await maybeOne(q, `SELECT 1 FROM certifications WHERE facility_id = $1 AND scheme = 'bio' AND status = 'certified'`, [facilityId]));
}

/** Un trattamento non ammesso su un appezzamento certificato o in conversione revoca la certificazione. */
export async function revokeForTreatment(tx: Tx, i: { plotId: string; treatmentCode: string; at: Date }) {
  if (!(BIO.forbiddenTreatments as readonly string[]).includes(i.treatmentCode)) return false;
  const r = await maybeOne<{ id: string; company_id: string; world_id: string }>(tx,
    `UPDATE certifications SET status = 'revoked', reason = $2, ended_at = $3 WHERE plot_id = $1 AND scheme = 'bio' AND ${ACTIVE}
      RETURNING id, company_id, world_id`, [i.plotId, 'Trattamento con prodotto non ammesso in agricoltura biologica', i.at]);
  if (r) await notify(tx, { worldId: r.world_id, companyId: r.company_id, type: 'CERTIFICATION_REVOKED', message: 'Certificazione BIO revocata: trattamento non ammesso' });
  return !!r;
}

/**
 * All'apertura dell'annata (idempotente per annata): mantenimento a pagamento, fine della
 * conversione. Senza cassa disponibile la certificazione decade (nessun saldo negativo).
 */
export async function renewCertifications(tx: Tx, worldId: string, season: number, at: Date) {
  const rows = await many<CertRow & { area_ha: string | null; target: string | null }>(tx,
    `SELECT c.*, p.area_ha, coalesce(p.name, f.name) AS target FROM certifications c LEFT JOIN land_plots p ON p.id = c.plot_id
       LEFT JOIN facilities f ON f.id = c.facility_id
      WHERE c.world_id = $1 AND c.${ACTIVE} AND c.last_renewed_season < $2 ORDER BY c.created_at FOR UPDATE OF c`, [worldId, season]);
  for (const c of rows) {
    const scheme = c.scheme as Scheme;
    const fee = c.scope === 'plot' ? plotCost('maintenance', Number(c.area_ha), scheme) : roundCent(BIO.facility.maintenance);
    const cash = await lockAvailableCash(tx, c.company_id);
    if (cash.lt(fee)) {
      await tx.query(`UPDATE certifications SET status = 'lapsed', reason = 'Mantenimento non pagato', ended_at = $2 WHERE id = $1`, [c.id, at]);
      await notify(tx, { worldId, companyId: c.company_id, type: 'CERTIFICATION_LAPSED', message: `Certificazione ${SCHEME_NAME[scheme]} decaduta (${c.target}): cassa insufficiente per il mantenimento` });
      continue;
    }
    await postEntry(tx, { companyId: c.company_id, eventId: `certification:${c.id}:renew:${season}`, postingKey: 'maintenance', effectiveAt: at,
      description: `Mantenimento certificazione ${SCHEME_NAME[scheme]} — ${c.target}, annata ${season}`,
      lines: [{ accountCode: '5350', debit: fee.toFixed(2) }, { accountCode: '1000', credit: fee.toFixed(2) }] });
    const certified = season >= c.certified_from_season;
    await tx.query(`UPDATE certifications SET last_renewed_season = $2, status = $3 WHERE id = $1`, [c.id, season, certified ? 'certified' : 'converting']);
    if (certified && c.status === 'converting') {
      await notify(tx, { worldId, companyId: c.company_id, type: 'CERTIFICATION_GRANTED', message: `Certificazione ${SCHEME_NAME[scheme]} ottenuta: ${c.target}` });
    }
  }
}

export async function listCertifications(q: Queryable, companyId: string) {
  const rows = await many<CertRow & { target: string | null; area_ha: string | null }>(q,
    `SELECT c.*, coalesce(p.name, f.name) AS target, p.area_ha FROM certifications c LEFT JOIN land_plots p ON p.id = c.plot_id
       LEFT JOIN facilities f ON f.id = c.facility_id WHERE c.company_id = $1 ORDER BY c.created_at DESC`, [companyId]);
  return rows.map((c) => ({
    id: c.id, scheme: c.scheme, scope: c.scope, targetId: c.plot_id ?? c.facility_id, targetName: c.target, status: c.status,
    startedSeason: c.started_season, certifiedFromSeason: c.certified_from_season, reason: c.reason,
    maintenance: (c.scope === 'plot' ? plotCost('maintenance', Number(c.area_ha), c.scheme as Scheme) : roundCent(BIO.facility.maintenance)).toFixed(2),
    createdAt: new Date(c.created_at).toISOString(), endedAt: c.ended_at ? new Date(c.ended_at).toISOString() : null,
  }));
}

export const certificationCatalog = () => ({ bio: { ...BIO }, dop: { ...DOP } });
