import { companyReputation } from './satisfaction';
import { DomainError } from '@olive/shared';
import { abstractCertifications, bioQuote, dopCheck, fairQuote, fairs, officeCrmCapacity, plotAge, seasonPosition } from '@olive/simulation/v3522';
import { many, type Queryable } from '../../db';
import { loadWorldV3522 } from './context';
import { COMMERCIAL_BLOCKS } from './commercial';

/**
 * M07-S03 — Fiere e stand (OE-082), certificazioni BIO e DOP (OE-083), certificazioni commerciali astratte (OE-084).
 * Il registro definisce costi, durate e requisiti numerici; mancano le regole che renderebbero effettive le azioni:
 * - fiere: calendario nell'annata, territorio e tipi di cliente raggiunti, estrazione dei prospect (MIG-DISC-28), oltre
 *   alla pipeline di acquisizione prospect → clienti;
 * - BIO: elenco degli input e processi ammessi per la conformità (MIG-DISC-29);
 * - DOP: specifica ammissibile cultivar/territorio e storico Q dell'olio per origine (MIG-DISC-30);
 * - astratte: effetto dell'accesso sui segmenti, che vive nella pipeline di acquisizione.
 * Le conferme restano bloccate con motivo (nessuna spesa senza effetti, nessuna certificazione inventata).
 */
export const S03_BLOCKS = {
  fairs: { reason: 'DECISION_PENDING', key: 'N11-F (fiere: calendario, sede, clienti raggiunti, prospect per stand, conversione, concorrenza)', message: 'Iscrizione alle fiere non attivabile: costi degli stand e periodicità approvati, ma mancano calendario nell’annata, sede (con P0-09 per le fiere fuori distretto), tipi di cliente raggiunti, regola prospect per stand ed estrazione condivisa fra espositori (N11-F, MIG-DISC-28)' },
  bio: { reason: 'PARAMETER_MISSING', key: 'commercial.certifications.bio (input e processi ammessi)', message: 'Input e processi ammessi per la conformità BIO non definiti dal registro (MIG-DISC-29): nessuna conversione senza verifica' },
  dop: { reason: 'PARAMETER_MISSING', key: 'commercial.certifications.dop (specifica cultivar/territorio)', message: 'Specifica DOP ammissibile (cultivar per territorio) e storico Q dell’olio per origine non definiti (MIG-DISC-30)' },
} as const;

export async function fairsView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const offices = await many<{ office_level: number }>(q, `SELECT office_level FROM ind_sites WHERE company_id = $1 AND status = 'active'`, [companyId]);
  const prospectCapacity = offices.reduce((a, o) => a + officeCrmCapacity(w.reg, o.office_level).prospects, 0);
  const inCrm = (await many(q, `SELECT 1 FROM com_crm_entries WHERE company_id = $1 AND stage IN ('prospect','lead')`, [companyId])).length;
  return {
    season: seasonPosition(w.clock, w.epoch, now).season,
    fairs: fairs(w.reg).map((f) => ({ name: f.name, periodAnnate: f.period_annate, prospectRange: f.prospect_range, stands: f.stand_eur.map((_, k) => fairQuote(w.reg, f.name, k + 1)) })),
    crm: { prospectCapacity, prospectsInCrm: inCrm, free: Math.max(0, prospectCapacity - inCrm) },
    confirm: { blocked: [S03_BLOCKS.fairs] },
    rules: ['Prospect stimati = intervallo della fiera × fattore dello stand: lead potenziali, non ordini garantiti.', 'Lo stand migliora la conversione relativa dei prospect; nessun aumento della qualità chimica.',
      'I prospect non superano la capienza prospect del CRM (uffici delle sedi).'],
  };
}

export async function fairPreview(q: Queryable, worldId: string, companyId: string, r: { fair: string; tier: number }, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  let quote;
  try { quote = fairQuote(w.reg, r.fair, r.tier); } catch (e) { throw new DomainError('VALIDATION_ERROR', (e as Error).message); }
  const v = await fairsView(q, worldId, companyId, now);
  const blocked: string[] = [];
  if (quote.prospects && quote.prospects.min > v.crm.free) blocked.push(`Prospect minimi stimati (${quote.prospects.min}) oltre la capienza libera del CRM (${v.crm.free})`);
  if (!quote.prospects) blocked.push('Intervallo di prospect non definito dal registro per questa fiera');
  return { quote, crm: v.crm, blocked, confirm: v.confirm };
}

export async function certificationsView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const rep = await companyReputation(q, w, companyId); // M12-B07-B N1-bis
  const plots = await many<{ id: string; sku: string; district_id: string; cultivar: string; tech: string; ha: string; purchase_age: number; acquired_season_no: number; productive: string }>(q,
    `SELECT p.id, p.sku, p.district_id, p.cultivar, p.tech, p.ha::text, p.purchase_age, (p.acquired_season_no + coalesce((SELECT z.paused_annate FROM agri_plot_state z WHERE z.plot_id = p.id), 0)) AS acquired_season_no,
            (SELECT count(*) FROM agri_plot_seasons s WHERE s.plot_id = p.id AND s.closed AND s.harvested_kg > 0)::text AS productive
       FROM agri_plots p WHERE p.company_id = $1 AND p.world_id = $2 ORDER BY p.acquired_at, p.id`, [companyId, worldId]);
  return {
    season,
    plots: plots.map((p) => {
      const ha = Number(p.ha);
      const dop = dopCheck(w.reg, { productiveAnnate: Number(p.productive), qualityLookback: [], rep, blend: false, ha });
      return { plotId: p.id, label: `${p.sku} · ${p.cultivar} ${p.tech} · ${ha} ha`, district: p.district_id, ageAnnate: plotAge(p.purchase_age, p.acquired_season_no, season),
        bio: { ...bioQuote(w.reg, ha), status: 'none', blocked: S03_BLOCKS.bio },
        dop: { ...dop, requirementsMet: dop.reasons.length === 0, blocked: S03_BLOCKS.dop } };
    }),
    premium: w.reg.param<Record<string, number[]>>('commercial.certifications.premium'),
    abstract: abstractCertifications(w.reg).map((c) => ({ ...c, status: 'none', blocked: COMMERCIAL_BLOCKS.acquisition })),
    rules: ['Certificazioni di gioco, non attestati reali.', 'BIO solo dopo la conversione e la conformità di input e processi; DOP solo per cultivar e territorio ammessi, blend esclusi.',
      'Effetti premium e certificazione non duplicati nello stesso prezzo.', 'Le certificazioni astratte danno accesso a segmenti: nessun cliente garantito, nessun aumento della qualità chimica.'],
  };
}
