import { farmOperations } from '@olive/balance';
import { seasonAt } from '@olive/simulation';
import { many, maybeOne, one, type Queryable } from '../db';
import { cashForecast } from './farmers';
import { TUTORIAL_VERSION } from './tutorial-content';

/**
 * v3.5.1 §11.1 — guida contestuale nel mondo reale: suggerimenti calcolati dallo stato reale dell'azienda e dai
 * prezzi correnti. Non avvia nulla: ogni voce porta alla schermata giusta, la decisione resta del giocatore.
 * Nessun obbligo e nessun nuovo intervento richiesto; le voci spariscono quando la situazione cambia.
 */
export interface GuideItem { id: string; level: 'info' | 'warn' | 'alert'; title: string; text: string; screen: string; action: string }

const fmtKg = (n: number) => `${Math.round(n).toLocaleString('it-IT')} kg`;
const fmtEur = (n: number) => `€ ${n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function contextualGuide(q: Queryable, worldId: string, companyId: string, userId: string, at: Date): Promise<GuideItem[]> {
  const w = await one<{ epoch_at: Date }>(q, 'SELECT epoch_at FROM worlds WHERE id = $1', [worldId]);
  const pos = seasonAt(new Date(w.epoch_at), at);
  const day = pos.dayFraction; const season = Math.max(1, pos.seasonNo);
  const out: GuideItem[] = [];
  const inWin = (win: readonly string[] | undefined) => !!win && day >= Number(win[0]) && day < Number(win[1]);

  // Saldi ai fornitori scaduti o entro 24 ore.
  const pay = await many<{ status: string; left: string; due_at: Date }>(q, `SELECT status, (amount - paid)::text AS left, due_at FROM supplier_payables
    WHERE company_id = $1 AND status <> 'paid' AND (status = 'overdue' OR due_at <= $2)`, [companyId, new Date(at.getTime() + 24 * 3_600_000)]);
  if (pay.length) {
    const tot = pay.reduce((a, p) => a + Number(p.left), 0); const overdue = pay.some((p) => p.status === 'overdue');
    out.push({ id: 'payables', level: overdue ? 'alert' : 'warn', title: overdue ? 'Saldi agli agricoltori scaduti' : 'Saldi agli agricoltori in scadenza',
      text: `${fmtEur(tot)} da pagare${overdue ? ': ogni scadenza non pagata riduce l’affidabilità commerciale' : ' entro 24 ore; si pagano da soli se la cassa basta'}.`, screen: 'farmers', action: 'Apri lo scadenzario' });
  }
  // Previsione di cassa negativa senza incassi.
  const fc = await cashForecast(q, worldId, companyId, at);
  if (Number(fc.minWithoutReceipts) < 0) {
    const beyond = -Number(fc.minWithoutReceipts) > Number(fc.overdraftLimit);
    out.push({ id: 'cash', level: beyond ? 'alert' : 'warn', title: beyond ? 'Deficit di cassa oltre il fido' : 'Cassa sotto zero coperta dal fido',
      text: `Senza nuovi incassi la cassa scende a ${fmtEur(Number(fc.minWithoutReceipts))} prima del sabato successivo; fido ${fmtEur(Number(fc.overdraftLimit))}${beyond ? ': i pagamenti oltre il fido non passano' : ', con interessi semplici solo sullo scoperto; se resta in uso alla revisione d’annata non si rinnova'}.`,
      screen: 'farmers', action: 'Vedi la previsione' });
  }
  // Olive fresche in magazzino: perdono qualità ogni ora.
  const fresh = await one<{ kg: string; n: number }>(q, `SELECT coalesce(sum(l.quantity - l.reserved_quantity),0)::text AS kg, count(*)::int AS n FROM inventory_lots l
    WHERE l.company_id = $1 AND l.product_code = 'olive_fresh' AND l.quantity > 0 AND NOT coalesce((l.attributes->>'consignment')::boolean, false)`, [companyId]);
  if (Number(fresh.kg) > 0) {
    out.push({ id: 'fresh', level: 'warn', title: 'Olive fresche in attesa', text: `${fmtKg(Number(fresh.kg))} in ${fresh.n} lotti perdono qualità ogni ora: vendile, crivellale, molile o avvia un trattamento.`,
      screen: 'warehouse', action: 'Apri il magazzino' });
  }
  // Basi mature nei contenitori: pronte per un ordine commerciale o per la vendita.
  const cured = await one<{ n: number }>(q, `SELECT count(*)::int AS n FROM container_instances WHERE company_id = $1 AND status = 'active' AND state = 'CURED_STORED'`, [companyId]);
  if (cured.n > 0) out.push({ id: 'cured', level: 'info', title: 'Basi mature nei contenitori', text: `${cured.n} contenitori con olive trattate: configura un ordine commerciale o vendi la base; restano occupati fino al prelievo.`, screen: 'industry', action: 'Apri lo stabilimento' });
  // Commesse con consegna entro 12 ore e quantità mancante.
  const due = await many<{ id: string; left: string; due_at: Date }>(q, `SELECT id, (quantity - delivered_qty)::text AS left, due_at FROM npc_purchase_orders
    WHERE seller_company_id = $1 AND status = 'accepted' AND due_at <= $2 AND delivered_qty < quantity`, [companyId, new Date(at.getTime() + 12 * 3_600_000)]);
  if (due.length) out.push({ id: 'contracts', level: 'alert', title: 'Commesse in scadenza', text: `${due.length} commesse da completare entro 12 ore: alla scadenza la penale scatta sul non consegnato.`, screen: 'contracts', action: 'Apri le commesse' });
  // Agronomia: potatura in riposo vegetativo e raccolta aperta (solo se ci sono uliveti e nessuna lavorazione in corso).
  const orch = await one<{ n: number; busy: number; pruned: number }>(q, `SELECT count(*)::int AS n, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM operations o WHERE o.orchard_id = oc.id
      AND o.status IN ('running','queued','blocked')))::int AS busy, count(*) FILTER (WHERE oc.last_pruning_season = $2)::int AS pruned
      FROM orchards oc WHERE oc.company_id = $1 AND oc.status = 'active'`, [companyId, season]);
  if (orch.n > orch.busy) {
    const fo = farmOperations as unknown as Record<string, { window?: readonly string[]; windowTable?: readonly string[]; windowOil?: readonly string[] }>;
    if (inWin(fo.harvest?.windowTable) || inWin(fo.harvest?.windowOil)) {
      out.push({ id: 'harvest', level: 'info', title: 'Raccolta aperta', text: `${inWin(fo.harvest?.windowTable) ? 'La finestra della raccolta da mensa è aperta' : 'La finestra della raccolta da olio è aperta'}: scegli metodo e destinazione dalla cartella dell’uliveto.`,
        screen: 'agriculture', action: 'Apri gli uliveti' });
    } else if (inWin(fo.pruning?.window)) {
      if (orch.pruned < orch.n) out.push({ id: 'pruning', level: 'info', title: 'Riposo vegetativo', text: 'È il momento della potatura: riduce un po’ il raccolto di quest’annata e lo aumenta nella successiva.', screen: 'agriculture', action: 'Apri gli uliveti' });
    }
  }
  // Rosa da rinnovare prima della consegna del sabato.
  const roster = await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM supplier_relationships WHERE company_id = $1 AND renewed_season < $2', [companyId, season]);
  if (roster.n > 0 && day < 6) out.push({ id: 'roster', level: 'info', title: 'Rapporti con gli agricoltori da rinnovare', text: `${roster.n} agricoltori della tua rete non sono rinnovati per l’annata ${season}: senza rinnovo non si possono convocare.`, screen: 'farmers', action: 'Apri gli agricoltori' });
  // Tutorial mai provato: invito facoltativo.
  const tut = await maybeOne(q, 'SELECT 1 FROM tutorial_progress WHERE user_id = $1 AND definition_version = $2 LIMIT 1', [userId, TUTORIAL_VERSION]);
  if (!tut) out.push({ id: 'tutorial', level: 'info', title: 'Tutorial disponibile', text: 'Prova una filiera in un mondo didattico isolato, con lo stesso motore e un orologio che avanzi tu: niente tocca la tua azienda.', screen: 'tutorial', action: 'Apri il tutorial' });
  const rank = { alert: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
