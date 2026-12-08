/**
 * M09-S02 — Retrofit industriali IN (Master §15, Balance 3.5.22.11 `research.retrofit_prices.IN`, P0-11 componente IN).
 *
 * Per macchina: il livello IN installato (`ind_assets.in_level`) sale fino al livello di ricerca IN dell'azienda; costo =
 * Σ frazioni incrementali dei livelli (installato, obiettivo] × costo tecnico della macchina (cumulato L10 = 20%), livelli
 * saltati pagati al salto; durata = upgrade del livello della macchina con linea ferma; prenotazione integrale all'avvio,
 * pagamento e capitalizzazione (1530) al completamento, nessun SAL, nessun finanziamento (finalità non prevista).
 * Nessun recupero di ore di lavoro, età o usura: `structural_used_h`, `work_h`, `acquired_at` restano invariati.
 * Benefici IN (capacità, costi diretti, usura sull'incremento) solo sulla macchina retrofittata e dopo il completamento.
 */
import pg from 'pg';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { machineEffectiveInLevel, eventSpec, machineInBenefit, retrofitQuote } from '@olive/simulation/v3522';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { scheduleEvent } from '../scheduler';
import { loadWorldV3522 } from './context';
import { MACHINE_ASSET_ACCOUNT } from './agri-assets';
import { blockedError } from './industry';
import { consumeCashReservation, reserveCashV3522 } from './reservations';

const SRC = 'ind_retrofit'; const H = 3_600_000;
const money = (v: string) => toMoneyString(D(v));
async function companyInLevel(q: Queryable, companyId: string): Promise<number> {
  return (await maybeOne<{ level: number }>(q, `SELECT level FROM rd_levels WHERE company_id = $1 AND area = 'IN'`, [companyId]))?.level ?? 0;
}
interface A { id: string; world_id: string; company_id: string; kind: string; family: string | null; level: number; status: string; in_level: number; technical_eur: string; structural_used_h: string }
/** Preventivo di retrofit di una macchina verso il livello IN dell'azienda; motivi di blocco espliciti. */
export async function retrofitQuoteFor(q: Queryable, worldId: string, companyId: string, assetId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) throw new DomainError('NOT_FOUND', 'Asset inesistente');
  const a = await maybeOne<A>(q, `SELECT id, world_id, company_id, kind, family, level, status, in_level, technical_eur::text, structural_used_h::text FROM ind_assets WHERE id = $1 AND company_id = $2 AND world_id = $3`, [assetId, companyId, worldId]);
  if (!a || a.status === 'retired') throw new DomainError('NOT_FOUND', 'Asset inesistente');
  const w = await loadWorldV3522(q, worldId);
  const target = await companyInLevel(q, companyId);
  const blocks: Array<{ code: string; reason: string }> = [];
  if (a.kind !== 'machine') blocks.push({ code: 'NOT_MACHINE', reason: 'Retrofit IN solo sulle macchine industriali' });
  if (a.status !== 'active') blocks.push({ code: 'BUSY', reason: a.status === 'end_of_life' ? 'Macchina a fine vita: nessun retrofit' : 'Macchina non operativa (installazione, upgrade o retrofit in corso)' });
  if (target <= a.in_level) blocks.push({ code: 'NO_NEW_LEVEL', reason: target === 0 ? 'Nessun livello di ricerca IN completato' : `Tecnologia IN ${a.in_level} già installata: completa un livello IN superiore` });
  const eff = a.kind === 'machine' && a.family ? machineEffectiveInLevel(w.reg, a.family, a.in_level, target) : 0; // livelli senza componente fisica: già efficaci, mai pagati
  if (target > a.in_level && eff >= target) blocks.splice(0, blocks.length, ...blocks.filter((b) => b.code !== 'NO_NEW_LEVEL'), { code: 'NO_NEW_LEVEL', reason: `Livelli IN fino a ${eff} senza componente fisica: benefici già applicati senza retrofit` });
  const qt = a.kind === 'machine' && target > eff ? retrofitQuote(w.reg, { fromLevel: eff, toLevel: target, machineTechnicalEur: a.technical_eur, machineLevel: a.level }) : null;
  return { assetId: a.id, family: a.family, machineLevel: a.level, installedLevel: Math.max(a.in_level, eff), targetLevel: target, technicalEur: money(a.technical_eur), quote: qt,
    effectiveLevel: eff, benefitNow: machineInBenefit(w.reg, eff), benefitAfter: target > eff ? machineInBenefit(w.reg, target) : null, ok: blocks.length === 0, blocks,
    notes: 'Costo cumulato L10 = 20% del costo tecnico (non per livello). Nessun recupero di ore, età o usura. Capitalizzato sulla macchina; non finanziabile né con il fido.' };
}
/** Avvio del retrofit: linea ferma, prenotazione integrale; completamento a scadenza (o subito se durata 0). Idempotente. */
export async function startRetrofit(pool: pg.Pool, i: { worldId: string; companyId: string; assetId: string; idempotencyKey: string; now: Date; expectedCostEur?: string }) {
  return withTx(pool, async (tx) => {
    await lockOwnCash(tx, i.companyId);
    const prev = await maybeOne<{ id: string; asset_id: string }>(tx, 'SELECT id, asset_id FROM ind_retrofits WHERE company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.asset_id !== i.assetId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata'); return { created: false, retrofitId: prev.id }; }
    await tx.query('SELECT 1 FROM ind_assets WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.assetId, i.companyId]);
    const v = await retrofitQuoteFor(tx, i.worldId, i.companyId, i.assetId);
    if (!v.ok || !v.quote) throw blockedError(v.blocks[0]?.code ?? 'BLOCKED', v.blocks.map((b) => b.reason).join('; '));
    if (i.expectedCostEur && i.expectedCostEur !== v.quote.costEur) throw new DomainError('QUOTE_EXPIRED', 'Preventivo cambiato: ricalcolato, conferma di nuovo');
    const a = await one<{ structural_used_h: string }>(tx, 'SELECT structural_used_h::text FROM ind_assets WHERE id = $1', [i.assetId]);
    const readyAt = new Date(i.now.getTime() + v.quote.durationH * H);
    const r = await one<{ id: string }>(tx, `INSERT INTO ind_retrofits(world_id, company_id, asset_id, from_level, to_level, fraction, technical_eur, cost_eur, structural_before_h, started_at, ready_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [i.worldId, i.companyId, i.assetId, v.installedLevel, v.targetLevel, v.quote.fraction, v.technicalEur, v.quote.costEur, a.structural_used_h, i.now, readyAt, i.idempotencyKey]);
    await reserveCashV3522(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: SRC, sourceId: r.id, amount: v.quote.costEur });
    await tx.query(`UPDATE ind_assets SET status = 'upgrading', ready_at = $2, version = version + 1 WHERE id = $1`, [i.assetId, readyAt]);
    if (v.quote.durationH === 0) await completeRetrofit(tx, r.id, i.now);
    else await scheduleEvent(tx, { worldId: i.worldId, companyId: i.companyId, type: 'IND_RETROFIT_COMPLETE', ...eventSpec('IND_RETROFIT_COMPLETE'), executeAt: readyAt, payload: { retrofitId: r.id }, idempotencyKey: `ind-retrofit:${r.id}` });
    return { created: true, retrofitId: r.id, toLevel: v.targetLevel, costEur: v.quote.costEur, readyAt: readyAt.toISOString() };
  });
}
/** Completamento: pagamento, capitalizzazione, livello IN installato; ore e usura invariate. Una sola volta. */
export async function completeRetrofit(tx: Tx, retrofitId: string, at: Date): Promise<boolean> {
  const r = await maybeOne<{ company_id: string; asset_id: string; to_level: number; cost_eur: string; status: string }>(tx, 'SELECT company_id, asset_id, to_level, cost_eur::text, status FROM ind_retrofits WHERE id = $1 FOR UPDATE', [retrofitId]);
  if (!r || r.status === 'completed') return false;
  const a = await one<{ family: string; structural_used_h: string }>(tx, 'SELECT family, structural_used_h::text FROM ind_assets WHERE id = $1 FOR UPDATE', [r.asset_id]);
  await lockOwnCash(tx, r.company_id);
  await consumeCashReservation(tx, r.company_id, SRC, retrofitId, r.cost_eur);
  if (D(r.cost_eur).gt(0)) await postEntry(tx, { companyId: r.company_id, eventId: `ind-retrofit:${retrofitId}`, postingKey: 'capex', effectiveAt: at, description: `Retrofit IN ${r.to_level} della macchina ${a.family}`,
    lines: [{ accountCode: MACHINE_ASSET_ACCOUNT, debit: r.cost_eur }, { accountCode: '1000', credit: r.cost_eur }] });
  await tx.query(`UPDATE ind_assets SET in_level = $2, capex_eur = capex_eur + $3, status = 'active', ready_at = NULL, version = version + 1 WHERE id = $1`, [r.asset_id, r.to_level, r.cost_eur]);
  await tx.query(`UPDATE ind_retrofits SET status = 'completed', completed_at = $2, structural_after_h = $3 WHERE id = $1`, [retrofitId, at, a.structural_used_h]);
  return true;
}
/** Elenco delle macchine dell'azienda con livello IN installato e preventivo di retrofit (OE-008/OE-092). */
export async function retrofitList(q: Queryable, worldId: string, companyId: string) {
  const ids = await many<{ id: string; site_id: string; district_id: string }>(q, `SELECT a.id, a.site_id, s.district_id FROM ind_assets a JOIN ind_sites s ON s.id = a.site_id WHERE a.company_id = $1 AND a.world_id = $2 AND a.kind = 'machine' AND a.status <> 'retired' ORDER BY s.district_id, a.family, a.level, a.id`, [companyId, worldId]);
  const running = await many<{ asset_id: string; to_level: number; ready_at: Date }>(q, `SELECT asset_id, to_level, ready_at FROM ind_retrofits WHERE company_id = $1 AND status = 'running'`, [companyId]);
  const out = [];
  for (const x of ids) out.push({ ...(await retrofitQuoteFor(q, worldId, companyId, x.id)), siteId: x.site_id, districtId: x.district_id, running: running.find((r) => r.asset_id === x.id) ? { toLevel: running.find((r) => r.asset_id === x.id)!.to_level, readyAt: running.find((r) => r.asset_id === x.id)!.ready_at.toISOString() } : null });
  return { inLevel: await companyInLevel(q, companyId), machines: out };
}
