import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { auctionBidReservation, auctionMinNextBid, districtById, eventSpec, machineById, plotAge, seasonPosition, unlockedLevels } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Queryable, type Tx } from '../../db';
import { lockOwnCash } from '../context';
import { postEntry } from '../ledger';
import { writeOutbox } from '../outbox';
import { scheduleEvent } from '../scheduler';
import { ACCUMULATED_DEPRECIATION_ACCOUNT, IRRIGATION_ASSET_ACCOUNT, MACHINE_ASSET_ACCOUNT } from './agri-assets';
import { BUILDING_ACCOUNT, LAND_ACCOUNT, playerLevel, siteLimit } from './industry';
import { earlyRepay, encumbranceBlocker, payoffForAsset } from './loans';
import { m09s02Active } from './management';
import { loadWorldV3522, type WorldV3522 } from './context';
import { releaseCashReservation, reserveCashV3522, consumeCashReservation } from './reservations';

/**
 * M06-S03 — Aste degli asset individuali (Master §11, Balance `market.auction_*`, `market.p2p_fee_*`).
 *
 * - Prezzo di partenza del venditore; durata e rilancio minimo dal registro (snapshot all'apertura); nessun prezzo fisso.
 * - Asset libero da lavori, riserve, merci e vincoli incompatibili alla pubblicazione e di nuovo alla chiusura
 *   (gravami non risolti → asta nulla, liquidità rilasciata, asset al venditore).
 * - La migliore offerta vincola la liquidità dell'offerente (offerta + commissione, che il Master chiede di verificare
 *   lato acquirente); superata → rilascio contestuale. Niente ritiro dopo la prima offerta.
 * - Chiusura persistente (AUCTION_CLOSE, offline): il miglior offerente acquisisce automaticamente.
 * - Tipi trasferibili oggi: mezzi agricoli (restano nel loro distretto, nessun trasporto), immobili di proprietà senza
 *   impianti installati e terreni acquistati (procedura di subentro approvata 2026-12-02, vedi `plotInfo`). Impianti
 *   industriali (trasporto/installazione, P0-09) bloccati; la concessione starter non è mai cedibile.
 * - Contabilità del venditore: incasso, storno del costo e del fondo; differenza su 4950 Plusvalenze o 5950
 *   Minusvalenze da cessione cespiti (decisione del proprietario, 3.5.22.7).
 *   Acquirente: costo = offerta + commissione, capitalizzato nel conto dell'asset. La commissione esce dal sistema.
 */
export type AuctionAssetType = 'agri_machine' | 'site' | 'agri_plot';
const LAND_ACCOUNT_AGRI = '1500';
/** Decisione del proprietario 2026-12-02 (3.5.22.7): plus/minusvalenze su conti dedicati; 5600 solo ammortamenti. */
export const GAIN_ACCOUNT = '4950'; export const LOSS_ACCOUNT = '5950';
const BID_RES = 'auction_bid';
const money = (d: Decimal) => toMoneyString(d);
const UUID = /^[0-9a-f-]{36}$/i;

interface AssetInfo { assetType: AuctionAssetType; id: string; companyId: string; districtId: string; label: string; snapshot: Record<string, unknown>; feeKey: string; blockers: string[] }

// ------------------------------------------------------------------------------------------------ adattatori per tipo
/**
 * Vita residua: `life_annate` vale dall'annata di acquisizione dell'attuale proprietario (dopo un'asta è già la vita
 * residua), quindi si contano solo le chiusure d'annata da quell'annata in poi. Correzione M07-S02: prima si contavano
 * anche le annate del venditore, già sottratte al trasferimento (doppio conteggio dopo una cessione).
 */
async function machineRemainingLife(q: Queryable, id: string, life: number): Promise<number> {
  const r = await one<{ n: string }>(q, `SELECT count(*)::text AS n FROM agri_asset_season_charges c JOIN agri_machine_assets m ON m.id = c.asset_id
     WHERE c.asset_type = 'machine' AND c.asset_id = $1 AND c.season_no >= m.acquired_season_no`, [id]);
  return life - Number(r.n);
}
async function machineInfo(q: Queryable, w: WorldV3522, id: string, now: Date, lock: boolean): Promise<AssetInfo | null> {
  const m = await maybeOne<{ id: string; company_id: string; world_id: string; district_id: string; machine_id: string; tier: string | null; capex_eur: string; life_annate: number; depreciated_eur: string; acquired_at: Date; origin_acquired_at: Date | null; transfers: number }>(q,
    `SELECT id, company_id, world_id, district_id, machine_id, tier, capex_eur::text, life_annate, depreciated_eur::text, acquired_at, origin_acquired_at, transfers FROM agri_machine_assets WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  if (!m || m.world_id !== w.id) return null;
  const spec = machineById(w.reg, m.machine_id);
  const remaining = await machineRemainingLife(q, m.id, m.life_annate);
  const blockers: string[] = [];
  if (remaining <= 0) blockers.push('Mezzo a fine vita: niente asta');
  if (await maybeOne(q, `SELECT 1 FROM resource_bookings WHERE company_id = $1 AND resource_key = $2 AND state = 'active' AND upper(period) > $3`, [m.company_id, `machine:${m.id}`, now]))
    blockers.push('Impegnato da un passaggio agricolo autorizzato o in corso');
  return { assetType: 'agri_machine', id: m.id, companyId: m.company_id, districtId: m.district_id, feeKey: 'market.p2p_fee_machine', blockers,
    label: `${spec?.asset ?? m.machine_id}${m.tier ? ` ${m.tier}` : ''}`,
    snapshot: { machineId: m.machine_id, tier: m.tier, bookEur: money(D(m.capex_eur).minus(m.depreciated_eur)), remainingLifeAnnate: remaining, originAcquiredAt: (m.origin_acquired_at ?? m.acquired_at).toISOString(), transfers: m.transfers } };
}
async function siteInfo(q: Queryable, w: WorldV3522, id: string, lock: boolean): Promise<AssetInfo | null> {
  const s = await maybeOne<{ id: string; company_id: string; world_id: string; district_id: string; tenure: string; is_hq: boolean; status: string; production_level: number; warehouse_level: number; office_level: number; land_eur: string; building_eur: string; depreciated_eur: string; acquired_at: Date; origin_acquired_at: Date | null; transfers: number }>(q,
    `SELECT id, company_id, world_id, district_id, tenure, is_hq, status, production_level, warehouse_level, office_level, land_eur::text, building_eur::text, depreciated_eur::text, acquired_at, origin_acquired_at, transfers FROM ind_sites WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  if (!s || s.world_id !== w.id) return null;
  const blockers: string[] = [];
  if (s.tenure !== 'owned') blockers.push('Sede in affitto: non vendibile');
  if (s.is_hq) blockers.push('Sede principale: non vendibile');
  if (s.status !== 'active') blockers.push('Sede non attiva');
  const checks: Array<[string, string]> = [
    [`SELECT 1 FROM ind_assets WHERE site_id = $1 AND status <> 'retired'`, 'Impianti installati: trasferimento con l’immobile non definito (vendere o dismettere prima gli impianti)'],
    [`SELECT 1 FROM ind_expansions WHERE site_id = $1 AND status = 'running'`, 'Ampliamento in corso'],
    [`SELECT 1 FROM rd_centers WHERE site_id = $1 AND status = 'active' UNION ALL SELECT 1 FROM rd_center_works WHERE site_id = $1 AND status = 'running'`, 'Centro di ricerca nella sede: cessione non definita (la ricerca resta all’azienda)'],
    [`SELECT 1 FROM ind_constructions WHERE site_id = $1 AND status <> 'completed'`, 'Costruzione in corso'],
    [`SELECT 1 FROM ind_jobs WHERE site_id = $1 AND status IN ('queued','running','blocked')`, 'Lavori industriali in coda o in corso'],
    [`SELECT 1 FROM ind_campaigns WHERE site_id = $1 AND status = 'maturing'`, 'Campagna di maturazione in corso'],
    [`SELECT 1 FROM ind_blend_jobs WHERE site_id = $1 AND status = 'running'`, 'Blend in corso'],
    [`SELECT 1 FROM ind_warehouse_reservations WHERE site_id = $1 AND state = 'active'`, 'Posti di magazzino riservati'],
    [`SELECT 1 FROM pkg_orders WHERE site_id = $1 AND status = 'in_transit'`, 'Ordini di packaging in arrivo'],
    [`SELECT 1 FROM mkt_contracts WHERE dest_site_id = $1 AND status <> 'delivered'`, 'Acquisti P2P in arrivo'],
    [`SELECT 1 FROM storage_locations st JOIN inventory_lots l ON l.location_id = st.id WHERE st.site_ref = $1 AND l.quantity > 0`, 'Merce presente nella sede'],
    [`SELECT 1 FROM storage_locations st JOIN pkg_containers c ON c.location_id = st.id OR c.home_location_id = st.id WHERE st.site_ref = $1`, 'Contenitori della sede (fusti/IBC): non trasferibili senza trasporto'],
  ];
  for (const [sql, msg] of checks) if (await maybeOne(q, sql, [s.id])) blockers.push(msg);
  { const enc = m09s02Active(w) ? await pendingEncumbrance(q, s.id) : await encumbranceBlocker(q, s.id); if (enc) blockers.push(enc); } // 3.5.22.11: estinzione contestuale alla vendita (MIG-DISC-36)
  return { assetType: 'site', id: s.id, companyId: s.company_id, districtId: s.district_id, feeKey: 'market.p2p_fee_realestate', blockers,
    label: `Sede P${s.production_level}/M${s.warehouse_level}/U${s.office_level}`,
    snapshot: { levels: { production: s.production_level, warehouse: s.warehouse_level, office: s.office_level }, landEur: s.land_eur, buildingNetEur: money(D(s.building_eur).minus(s.depreciated_eur)),
      originAcquiredAt: (s.origin_acquired_at ?? s.acquired_at).toISOString(), transfers: s.transfers } };
}
/** Valori di libro dell'appezzamento: terreno (1500), impianto irriguo netto e rinnovi capitalizzati (1510). */
async function plotBook(q: Queryable, plotId: string) {
  const p = await one<{ land: string; renewals: string; irr_capex: string | null; irr_dep: string | null; irr_status: string | null }>(q,
    `SELECT coalesce(p.land_book_eur, (SELECT total_eur FROM land_purchases WHERE plot_id = p.id), 0)::text AS land,
            (coalesce(p.renewal_book_eur, 0) + coalesce((SELECT sum(r.cost_eur) FROM agri_renewals r WHERE r.plot_id = p.id AND r.status = 'completed' AND r.completed_at > coalesce(p.owner_since_at, '-infinity')), 0))::text AS renewals,
            coalesce(i.owner_cost_eur, i.capex_eur)::text AS irr_capex, i.depreciated_eur::text AS irr_dep, i.status AS irr_status
       FROM agri_plots p LEFT JOIN agri_irrigation i ON i.plot_id = p.id WHERE p.id = $1`, [plotId]);
  const irrInstalled = p.irr_status === 'installed';
  return { land: D(p.land), renewals: D(p.renewals), irrCapex: D(irrInstalled ? p.irr_capex! : 0), irrDep: D(irrInstalled ? p.irr_dep! : 0), irrInstalled };
}

/**
 * Procedura di subentro (approvata dal proprietario 2026-12-02). Cessione ammessa solo:
 * - «fuori stagione»: annata dell'appezzamento non ancora avviata (nessun passaggio eseguito o autorizzato, nulla
 *   raccolto) → l'acquirente subentra nell'intera annata; oppure
 * - «raccolto chiuso»: raccolta dell'annata completata → l'annata resta chiusa alla raccolta anche per l'acquirente.
 * Lo stato biologico (età, salute, fertilità, riserve, acqua, storico) passa invariato; la concessione starter mai.
 */
async function plotInfo(q: Queryable, w: WorldV3522, id: string, now: Date, lock: boolean): Promise<AssetInfo | null> {
  const p = await maybeOne<{ id: string; company_id: string; world_id: string; district_id: string; sku: string; cultivar: string; tech: string; ha: string; purchase_age: number; acquired_season_no: number; origin: string; transfers: number }>(q,
    `SELECT id, company_id, world_id, district_id, sku, cultivar, tech, ha::text, purchase_age, acquired_season_no, origin, transfers FROM agri_plots WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  if (!p || p.world_id !== w.id) return null;
  const season = seasonPosition(w.clock, w.epoch, now).season;
  const st = await one<{ health: string; fertility: string; reserves: string; renewed_season_no: number | null; renewal_age: number | null; paused_annate: number }>(q,
    `SELECT health::text, fertility::text, reserves::text, renewed_season_no, renewal_age, paused_annate FROM agri_plot_state WHERE plot_id = $1 ${lock ? 'FOR UPDATE' : ''}`, [p.id]);
  const blockers: string[] = [];
  if (p.origin === 'starter_grant') blockers.push('Concessione starter gratuita: non cedibile, vendibile o messa all’asta');
  if (await maybeOne(q, `SELECT 1 FROM agri_passes WHERE plot_id = $1 AND status IN ('proposed','authorized','running','blocked')`, [p.id])) blockers.push('Lavorazioni agricole autorizzate o in corso');
  if (await maybeOne(q, `SELECT 1 FROM agri_renewals WHERE plot_id = $1 AND status = 'running'`, [p.id])) blockers.push('Rinnovo dell’impianto arboreo in corso');
  if (await maybeOne(q, `SELECT 1 FROM agri_irrigation WHERE plot_id = $1 AND status = 'installing'`, [p.id])) blockers.push('Impianto irriguo in installazione');
  if (await maybeOne(q, `SELECT 1 FROM resource_bookings WHERE resource_key = $1 AND state = 'active' AND upper(period) > $2`, [`plot:${p.id}`, now])) blockers.push('Appezzamento impegnato da una lavorazione');
  const ps = await maybeOne<{ harvested_kg: string; harvest_closed: boolean }>(q, 'SELECT harvested_kg::text, harvest_closed FROM agri_plot_seasons WHERE plot_id = $1 AND season_no = $2', [p.id, season]);
  const harvested = await maybeOne(q, `SELECT 1 FROM agri_passes WHERE plot_id = $1 AND season_no = $2 AND kind = 'harvest' AND status = 'completed'`, [p.id, season]);
  const worked = await maybeOne(q, `SELECT 1 FROM agri_passes WHERE plot_id = $1 AND season_no = $2 AND status = 'completed'`, [p.id, season]);
  const basis: 'before_season_work' | 'harvest_closed' | null = harvested || ps?.harvest_closed ? 'harvest_closed' : !worked && Number(ps?.harvested_kg ?? 0) === 0 ? 'before_season_work' : null;
  { const enc = m09s02Active(w) ? await pendingEncumbrance(q, p.id) : await encumbranceBlocker(q, p.id); if (enc) blockers.push(enc); } // 3.5.22.11 (MIG-DISC-36)
  if (!basis) blockers.push(`Annata ${season} avviata e raccolto non chiuso: cessione solo prima delle lavorazioni dell’annata o a raccolta completata`);
  const book = await plotBook(q, p.id);
  const age = plotAge(p.purchase_age, p.acquired_season_no + st.paused_annate, season, { seasonNo: st.renewed_season_no, age: st.renewal_age });
  return { assetType: 'agri_plot', id: p.id, companyId: p.company_id, districtId: p.district_id, feeKey: 'market.p2p_fee_land', blockers,
    label: `${p.sku} · ${p.cultivar} ${p.tech} · ${Number(p.ha)} ha`,
    snapshot: { sku: p.sku, cultivar: p.cultivar, tech: p.tech, ha: p.ha, ageAnnate: age, seasonNo: season, basis, health: Number(st.health), fertility: Number(st.fertility), reserves: Number(st.reserves),
      irrigation: book.irrInstalled, landBookEur: money(book.land), improvementsBookEur: money(book.renewals.plus(book.irrCapex).minus(book.irrDep)), transfers: p.transfers } };
}
async function assetInfo(q: Queryable, w: WorldV3522, type: AuctionAssetType, id: string, now: Date, lock = false): Promise<AssetInfo | null> {
  if (!UUID.test(id)) return null;
  return type === 'agri_machine' ? machineInfo(q, w, id, now, lock) : type === 'site' ? siteInfo(q, w, id, lock) : type === 'agri_plot' ? plotInfo(q, w, id, now, lock) : null;
}

/** L'appezzamento in un'asta attiva non riceve nuove lavorazioni, rinnovi o impianti (chiamato dai flussi agricoli). */
/** Finanziamento approvato non ancora erogato sul bene: la vendita contestuale riguarda solo finanziamenti in essere. */
async function pendingEncumbrance(q: Queryable, assetRef: string): Promise<string | null> {
  return (await maybeOne(q, `SELECT 1 FROM fin_collateral WHERE asset_ref = $1 AND status = 'reserved'`, [assetRef])) ? 'Finanziamento approvato non ancora erogato sul bene: vendita non ammessa' : null;
}
const PAYOFF_RES = 'auction_payoff';
/** Integrazione del venditore al prezzo minimo: max(0, estinzione − prezzo di partenza), da prenotare alla pubblicazione. */
async function payoffTopUp(q: Queryable, assetId: string, priceEur: Decimal, at: Date) {
  const p = await payoffForAsset(q, assetId, at);
  const t = p.totalEur.minus(priceEur);
  return { payoff: p, topUpEur: t.gt(0) ? t.toDecimalPlaces(2, 0) : D(0) };
}
export async function assertPlotsNotAtAuction(q: Queryable, ids: string[]): Promise<void> {
  if (!ids.length) return;
  if (await maybeOne(q, `SELECT 1 FROM mkt_auctions WHERE asset_type = 'agri_plot' AND status = 'active' AND asset_id = ANY($1::uuid[])`, [ids]))
    throw new DomainError('ACTION_BLOCKED', 'Terreno in asta: nessuna nuova lavorazione fino alla chiusura', { reason: 'AUCTION_ACTIVE' });
}

/** Il mezzo in un'asta attiva non può essere usato in nuovi passaggi (chiamato da ownedMachineRows). */
export async function assertMachinesNotAtAuction(q: Queryable, ids: string[]): Promise<void> {
  if (!ids.length) return;
  if (await maybeOne(q, `SELECT 1 FROM mkt_auctions WHERE asset_type = 'agri_machine' AND status = 'active' AND asset_id = ANY($1::uuid[])`, [ids]))
    throw new DomainError('ACTION_BLOCKED', 'Mezzo in asta: non utilizzabile fino alla chiusura', { reason: 'AUCTION_ACTIVE' });
}

const ASSET_LABEL: Record<AuctionAssetType, string> = { agri_machine: 'mezzo agricolo', site: 'immobile', agri_plot: 'terreno' };

/**
 * Subentro nel terreno: registri proprietari aggiornati nella stessa transazione della liquidazione. Stato biologico,
 * età (età d'acquisto e annata originali), acqua, storico di lavorazioni e stagioni restano sull'appezzamento; i
 * contatori NPC non cambiano; la superficie controllata del distretto non cambia (passa solo di mano).
 * Costo dell'acquirente ripartito tra terreno, impianto irriguo e rinnovi sui valori netti del venditore.
 */
async function transferPlot(tx: Tx, w: WorldV3522, a: { id: string; asset_id: string; seller_company_id: string }, buyerId: string, priceEur: Decimal, feeEur: Decimal, at: Date, season: number) {
  const info = (await plotInfo(tx, w, a.asset_id, at, true))!;
  const b = await plotBook(tx, a.asset_id);
  const irrNet = b.irrCapex.minus(b.irrDep);
  const book = b.land.plus(irrNet).plus(b.renewals);
  const sellerLines: Array<{ accountCode: string; credit?: string; debit?: string }> = [
    ...(b.land.gt(0) ? [{ accountCode: LAND_ACCOUNT_AGRI, credit: money(b.land) }] : []),
    ...(b.irrCapex.gt(0) ? [{ accountCode: IRRIGATION_ASSET_ACCOUNT, credit: money(b.irrCapex) }] : []),
    ...(b.irrDep.gt(0) ? [{ accountCode: ACCUMULATED_DEPRECIATION_ACCOUNT, debit: money(b.irrDep) }] : []),
    ...(b.renewals.gt(0) ? [{ accountCode: IRRIGATION_ASSET_ACCOUNT, credit: money(b.renewals) }] : []),
  ];
  const cost = priceEur.plus(feeEur);
  const zeroBasis = !book.gt(0);
  // ripartizione proporzionale; arrotondamento sul terreno; base nulla → tutto al terreno (non ammortizzabile), segnalato
  const irrShare = book.gt(0) ? cost.times(irrNet).div(book).toDecimalPlaces(2, 1) : D(0);
  const renShare = book.gt(0) ? cost.times(b.renewals).div(book).toDecimalPlaces(2, 1) : D(0);
  const landShare = cost.minus(irrShare).minus(renShare);
  const buyerLines = [...(landShare.gt(0) ? [{ accountCode: LAND_ACCOUNT_AGRI, debit: money(landShare) }] : []),
    ...(irrShare.plus(renShare).gt(0) ? [{ accountCode: IRRIGATION_ASSET_ACCOUNT, debit: money(irrShare.plus(renShare)) }] : [])];
  if (b.irrInstalled) {
    const used = await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM agri_asset_season_charges WHERE asset_type = 'irrigation' AND asset_id = $1`, [a.asset_id]);
    const remaining = Math.max(1, w.reg.param<number>('agriculture.irrigation.life_annate') - Number(used.n));
    await tx.query(`UPDATE agri_irrigation SET company_id = $2, owner_cost_eur = $3, depreciated_eur = 0, life_annate = $4, transfers = transfers + 1 WHERE plot_id = $1`, [a.asset_id, buyerId, money(irrShare), remaining]);
  }
  await tx.query(`UPDATE agri_plots SET company_id = $2, land_book_eur = $3, renewal_book_eur = $4, owner_since_at = $5, transfers = transfers + 1 WHERE id = $1`,
    [a.asset_id, buyerId, money(landShare), money(renShare), at]);
  // raccolto chiuso: l'annata resta chiusa alla raccolta anche per l'acquirente (nessun secondo raccolto)
  if (info.snapshot.basis === 'harvest_closed') await tx.query('UPDATE agri_plot_seasons SET harvest_closed = true WHERE plot_id = $1 AND season_no = $2', [a.asset_id, season]);
  await tx.query('UPDATE district_land_ledger SET version = version + 1 WHERE world_id = $1 AND district_id = $2', [w.id, info.districtId]);
  const bid = await one<{ amount_eur: string; fee_eur: string }>(tx, 'SELECT b.amount_eur::text, b.fee_eur::text FROM mkt_auctions a JOIN mkt_auction_bids b ON b.id = a.best_bid_id WHERE a.id = $1', [a.id]);
  await tx.query(`INSERT INTO agri_plot_transfers(world_id, plot_id, auction_id, seller_company_id, buyer_company_id, season_no, basis, state_snapshot, price_eur, fee_eur, transferred_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [w.id, a.asset_id, a.id, a.seller_company_id, buyerId, season, info.snapshot.basis, JSON.stringify(info.snapshot), bid.amount_eur, bid.fee_eur, at]);
  return { book, sellerLines, buyerLines, zeroBasis };
}

/** Trasferimento della proprietà con le scritture del venditore e dell'acquirente. */
async function transferAsset(tx: Tx, w: WorldV3522, a: { id: string; asset_type: AuctionAssetType; asset_id: string; seller_company_id: string }, buyerId: string, priceEur: Decimal, feeEur: Decimal, at: Date) {
  const ev = `auction:${a.id}`;
  const season = seasonPosition(w.clock, w.epoch, at).season;
  let assetAccountLines: Array<{ accountCode: string; credit?: string; debit?: string }> = []; let book = D(0);
  let buyerLines: Array<{ accountCode: string; debit: string }> = []; let zeroBasis = false;
  if (a.asset_type === 'agri_machine') {
    const m = await one<{ capex_eur: string; depreciated_eur: string; life_annate: number; acquired_at: Date; origin_acquired_at: Date | null }>(tx, 'SELECT capex_eur::text, depreciated_eur::text, life_annate, acquired_at, origin_acquired_at FROM agri_machine_assets WHERE id = $1 FOR UPDATE', [a.asset_id]);
    const remaining = await machineRemainingLife(tx, a.asset_id, m.life_annate);
    book = D(m.capex_eur).minus(m.depreciated_eur);
    assetAccountLines = [{ accountCode: MACHINE_ASSET_ACCOUNT, credit: m.capex_eur }, ...(D(m.depreciated_eur).gt(0) ? [{ accountCode: ACCUMULATED_DEPRECIATION_ACCOUNT, debit: m.depreciated_eur }] : [])];
    const cost = priceEur.plus(feeEur);
    buyerLines = [{ accountCode: MACHINE_ASSET_ACCOUNT, debit: money(cost) }];
    await tx.query(`UPDATE agri_machine_assets SET company_id = $2, capex_eur = $3, depreciated_eur = 0, life_annate = $4, acquired_at = $5, acquired_season_no = $6,
        origin_acquired_at = coalesce(origin_acquired_at, acquired_at), transfers = transfers + 1 WHERE id = $1`, [a.asset_id, buyerId, money(cost), remaining, at, season]);
  } else if (a.asset_type === 'agri_plot') {
    const r = await transferPlot(tx, w, a, buyerId, priceEur, feeEur, at, season);
    book = r.book; assetAccountLines = r.sellerLines; buyerLines = r.buyerLines; zeroBasis = r.zeroBasis;
  } else {
    const s = await one<{ land_eur: string; building_eur: string; depreciated_eur: string }>(tx, 'SELECT land_eur::text, building_eur::text, depreciated_eur::text FROM ind_sites WHERE id = $1 FOR UPDATE', [a.asset_id]);
    const landBook = D(s.land_eur); const buildBook = D(s.building_eur).minus(s.depreciated_eur); book = landBook.plus(buildBook);
    assetAccountLines = [...(landBook.gt(0) ? [{ accountCode: LAND_ACCOUNT, credit: s.land_eur }] : []), ...(D(s.building_eur).gt(0) ? [{ accountCode: BUILDING_ACCOUNT, credit: s.building_eur }] : []),
      ...(D(s.depreciated_eur).gt(0) ? [{ accountCode: ACCUMULATED_DEPRECIATION_ACCOUNT, debit: s.depreciated_eur }] : [])];
    // ripartizione del costo d'acquisto tra terreno e fabbricato in proporzione ai valori netti di libro del venditore
    const cost = priceEur.plus(feeEur);
    // base nulla (valori netti di libro a zero): nessuna proporzione disponibile → tutto al fabbricato, segnalato nell'esito
    zeroBasis = !book.gt(0);
    const landShare = book.gt(0) ? cost.times(landBook).div(book).toDecimalPlaces(2, 1) : D(0);
    const building = cost.minus(landShare);
    buyerLines = [...(landShare.gt(0) ? [{ accountCode: LAND_ACCOUNT, debit: money(landShare) }] : []), ...(building.gt(0) ? [{ accountCode: BUILDING_ACCOUNT, debit: money(building) }] : [])];
    const hasHq = await maybeOne(tx, `SELECT 1 FROM ind_sites WHERE company_id = $1 AND status = 'active' AND is_hq`, [buyerId]);
    await tx.query(`UPDATE ind_sites SET company_id = $2, land_eur = $3, building_eur = $4, depreciated_eur = 0, acquired_at = $5, acquired_season_no = $6, idempotency_key = $7, is_hq = ${hasHq ? 'false' : 'true'},
        origin_acquired_at = coalesce(origin_acquired_at, acquired_at), transfers = transfers + 1, version = version + 1 WHERE id = $1`, [a.asset_id, buyerId, money(landShare), money(building), at, season, `auction:${a.id}`]);
    // ubicazioni della sede (vuote: verificato) passano all'acquirente
    await tx.query(`UPDATE storage_locations SET company_id = $2 WHERE site_ref = $1`, [a.asset_id, buyerId]);
  }
  // venditore: incasso dell'offerta, storno del cespite; differenza come rettifica di valore (5600)
  const diff = priceEur.minus(book);
  await postEntry(tx, { companyId: a.seller_company_id, eventId: ev, postingKey: 'seller', effectiveAt: at, description: `Cessione all’asta (${ASSET_LABEL[a.asset_type]})`,
    lines: [{ accountCode: '1000', debit: money(priceEur) }, ...assetAccountLines, ...(diff.gt(0) ? [{ accountCode: GAIN_ACCOUNT, credit: money(diff) }] : diff.lt(0) ? [{ accountCode: LOSS_ACCOUNT, debit: money(diff.neg()) }] : [])] });
  // acquirente: costo = offerta + commissione, pagato con la liquidità vincolata
  await consumeCashReservation(tx, buyerId, BID_RES, (await one<{ id: string }>(tx, 'SELECT best_bid_id AS id FROM mkt_auctions WHERE id = $1', [a.id])).id, money(priceEur.plus(feeEur)));
  await postEntry(tx, { companyId: buyerId, eventId: ev, postingKey: 'buyer', effectiveAt: at, description: `Acquisto all’asta (${ASSET_LABEL[a.asset_type]}), commissione inclusa`,
    lines: [...buyerLines, { accountCode: '1000', credit: money(priceEur.plus(feeEur)) }] });
  return { bookEur: book, resultEur: diff, zeroBasis };
}

// ------------------------------------------------------------------------------------------------ pubblicazione (OE-077)
export interface AuctionRequest { assetType: AuctionAssetType; assetId: string; startPriceEur: string }
async function publishPlan(q: Queryable, w: WorldV3522, companyId: string, r: AuctionRequest, now: Date, lock: boolean) {
  if (r.assetType !== 'agri_machine' && r.assetType !== 'site' && r.assetType !== 'agri_plot') throw new DomainError('VALIDATION_ERROR', 'Tipo di asset non vendibile all’asta in questa versione');
  const a = await assetInfo(q, w, r.assetType, r.assetId, now, lock);
  if (!a || a.companyId !== companyId) throw new DomainError('NOT_FOUND', 'Asset inesistente o di un’altra azienda');
  const blockers = [...a.blockers];
  if (await maybeOne(q, `SELECT 1 FROM mkt_auctions WHERE asset_type = $1 AND asset_id = $2 AND status = 'active'`, [r.assetType, r.assetId])) blockers.push('Asset già in asta');
  const start = D(r.startPriceEur);
  if (!start.gt(0) || start.decimalPlaces() > 2) blockers.push('Prezzo di partenza positivo, al centesimo');
  const feeRate = w.reg.param<number>(a.feeKey); const durationH = w.reg.param<number>('market.auction_h'); const minRaise = w.reg.param<number>('market.auction_min_raise_fraction');
  return { a, blockers, feeRate, durationH, minRaise, endsAt: new Date(now.getTime() + durationH * 3_600_000) };
}
export async function auctionPublishPreview(q: Queryable, worldId: string, companyId: string, r: AuctionRequest, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const p = await publishPlan(q, w, companyId, r, now, false);
  return { asset: { type: p.a.assetType, id: p.a.id, label: p.a.label, district: p.a.districtId, ...p.a.snapshot }, startPriceEur: r.startPriceEur, durationH: p.durationH, endsAt: p.endsAt.toISOString(),
    minRaiseFraction: p.minRaise, feeRate: p.feeRate, feeKey: p.a.feeKey, blocked: p.blockers,
    rules: ['Durata, rilancio minimo e commissione dal registro, fissati all’apertura.', 'Nessun ritiro dopo la prima offerta; senza offerte l’asset torna disponibile alla chiusura.',
      'La commissione è a carico dell’acquirente e vincolata con la sua offerta.', 'Il mezzo in asta non è utilizzabile; storia, età e vita residua passano all’acquirente.',
      'Terreni: cessione solo prima delle lavorazioni dell’annata o a raccolta completata; stato biologico, età, impianto irriguo e storico passano invariati; un solo raccolto per annata.'] };
}
export async function publishAuction(pool: pg.Pool, i: { worldId: string; companyId: string; request: AuctionRequest; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; asset_id: string; ends_at: Date }>(tx, 'SELECT id, asset_id, ends_at FROM mkt_auctions WHERE seller_company_id = $1 AND idempotency_key = $2', [i.companyId, i.idempotencyKey]);
    if (prev) { if (prev.asset_id !== i.request.assetId) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un’altra asta'); return { created: false, auctionId: prev.id, endsAt: prev.ends_at.toISOString() }; }
    await lockOwnCash(tx, i.companyId);
    const w = await loadWorldV3522(tx, i.worldId);
    const p = await publishPlan(tx, w, i.companyId, i.request, i.now, true);
    if (p.blockers.length) throw new DomainError('ACTION_BLOCKED', p.blockers[0]!, { reason: 'ASSET_NOT_FREE', blockers: p.blockers });
    const top = m09s02Active(w) ? await payoffTopUp(tx, p.a.id, D(i.request.startPriceEur), i.now) : null;
    const a = await one<{ id: string }>(tx, `INSERT INTO mkt_auctions(world_id, seller_company_id, asset_type, asset_id, asset_snapshot, district_id, start_price_eur, min_raise_fraction, fee_key, fee_rate, duration_h, published_at, ends_at, balance_version_id, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
      [w.id, i.companyId, p.a.assetType, p.a.id, JSON.stringify({ label: p.a.label, ...p.a.snapshot }), p.a.districtId, i.request.startPriceEur, p.minRaise, p.a.feeKey, p.feeRate, p.durationH, i.now, p.endsAt, w.balanceVersionId, i.idempotencyKey]);
    if (top && top.topUpEur.gt(0)) await reserveCashV3522(tx, { worldId: w.id, companyId: i.companyId, sourceType: PAYOFF_RES, sourceId: a.id, amount: money(top.topUpEur) }); // MIG-DISC-36: integrazione prenotata
    await scheduleEvent(tx, { worldId: w.id, companyId: i.companyId, type: 'AUCTION_CLOSE', ...eventSpec('AUCTION_CLOSE'), executeAt: p.endsAt, payload: { auctionId: a.id }, idempotencyKey: `auction-close:${a.id}` });
    await writeOutbox(tx, { worldId: w.id, companyId: i.companyId, type: 'AUCTION_PUBLISHED', aggregateType: 'mkt_auction', aggregateId: a.id, payload: { assetType: p.a.assetType, startPriceEur: i.request.startPriceEur }, actor: 'engine:3.5.22' });
    return { created: true, auctionId: a.id, endsAt: p.endsAt.toISOString() };
  });
}
/** Ritiro ammesso solo prima della prima offerta. */
export async function cancelAuction(pool: pg.Pool, i: { companyId: string; auctionId: string; now: Date }) {
  return withTx(pool, async (tx) => {
    if (!UUID.test(i.auctionId)) throw new DomainError('NOT_FOUND', 'Asta inesistente');
    const a = await maybeOne<{ seller_company_id: string; status: string; bids_count: number }>(tx, 'SELECT seller_company_id, status, bids_count FROM mkt_auctions WHERE id = $1 FOR UPDATE', [i.auctionId]);
    if (!a || a.seller_company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Asta inesistente');
    if (a.status === 'cancelled') return { cancelled: true, created: false };
    if (a.status !== 'active') throw new DomainError('VALIDATION_ERROR', 'Asta già chiusa');
    if (a.bids_count > 0) throw new DomainError('ACTION_BLOCKED', 'Niente ritiro dopo la prima offerta', { reason: 'AUCTION_HAS_BIDS' });
    await tx.query(`UPDATE mkt_auctions SET status = 'cancelled', closed_at = $2, result = '{"outcome":"cancelled"}', version = version + 1 WHERE id = $1`, [i.auctionId, i.now]);
    if (await maybeOne(tx, `SELECT 1 FROM cash_reservations WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`, [i.companyId, PAYOFF_RES, i.auctionId])) await releaseCashReservation(tx, i.companyId, PAYOFF_RES, i.auctionId);
    return { cancelled: true, created: true };
  });
}

// ------------------------------------------------------------------------------------------------ rilanci (OE-078)
interface AuctionRow { id: string; world_id: string; seller_company_id: string; asset_type: AuctionAssetType; asset_id: string; start_price_eur: string; min_raise_fraction: string; fee_rate: string; status: string; ends_at: Date; best_bid_id: string | null; bids_count: number; district_id: string }
const AUCTION_COLS = 'id, world_id, seller_company_id, asset_type, asset_id, start_price_eur::text, min_raise_fraction::text, fee_rate::text, status, ends_at, best_bid_id, bids_count, district_id';
async function bestBid(q: Queryable, a: AuctionRow) {
  return a.best_bid_id ? one<{ id: string; bidder_company_id: string; amount_eur: string; reserved_eur: string }>(q, 'SELECT id, bidder_company_id, amount_eur::text, reserved_eur::text FROM mkt_auction_bids WHERE id = $1', [a.best_bid_id]) : null;
}
/** Vincoli dell'acquirente (Master §11: unlock, limiti): per gli immobili limite sedi e livelli sbloccati. */
async function buyerBlockers(q: Queryable, w: WorldV3522, a: AuctionRow, buyerId: string): Promise<string[]> {
  if (a.asset_type === 'agri_plot') { // limite antitrust (Master §3, `land.company_area_cap`): quota dell'area nominale del distretto
    const p = await one<{ district_id: string; ha: string }>(q, 'SELECT district_id, ha::text FROM agri_plots WHERE id = $1', [a.asset_id]);
    const d = districtById(w.reg, p.district_id)!;
    const own = await one<{ ha: string }>(q, 'SELECT coalesce(sum(ha),0)::text AS ha FROM agri_plots WHERE world_id = $1 AND company_id = $2 AND district_id = $3', [w.id, buyerId, p.district_id]);
    const share = D(own.ha).plus(p.ha).div(d.nominalHa); const cap = D(w.reg.param<number>('land.company_area_cap'));
    return share.gt(cap) ? [`Limite aziendale del distretto superato (${share.times(100).toFixed(2)}% > ${cap.times(100).toFixed(0)}% dell’area nominale)`] : [];
  }
  if (a.asset_type !== 'site') return [];
  const b: string[] = [];
  const pl = await playerLevel(q, buyerId); const lim = await siteLimit(q, w, buyerId, pl);
  if (lim.count >= lim.max) b.push(`Limite sedi dell’acquirente raggiunto (${lim.count}/${lim.max})`);
  const s = await one<{ production_level: number; warehouse_level: number; office_level: number }>(q, 'SELECT production_level, warehouse_level, office_level FROM ind_sites WHERE id = $1', [a.asset_id]);
  const u = unlockedLevels(w.reg, pl);
  if (s.production_level > u.production || s.warehouse_level > u.warehouse || s.office_level > u.office) b.push(`Livelli della sede non sbloccati al livello giocatore ${pl}`);
  return b;
}
async function bidBlockers(q: Queryable, a: AuctionRow, bidderId: string, now: Date): Promise<string[]> {
  const b: string[] = [];
  if (a.seller_company_id !== bidderId) b.push(...await buyerBlockers(q, await loadWorldV3522(q, a.world_id), a, bidderId));
  if (a.status !== 'active' || now.getTime() >= a.ends_at.getTime()) b.push('Asta chiusa');
  if (a.seller_company_id === bidderId) b.push('Non puoi rilanciare sulla tua asta');
  else if (await maybeOne(q, `SELECT 1 FROM company_members x JOIN company_members y ON x.user_id = y.user_id WHERE x.company_id = $1 AND y.company_id = $2`, [a.seller_company_id, bidderId])) b.push('Aziende con membri in comune: offerta non ammessa (anti-wash)');
  return b;
}
export async function bidPreview(q: Queryable, worldId: string, bidderId: string, auctionId: string, amountEur: string | null, now: Date) {
  if (!UUID.test(auctionId)) throw new DomainError('NOT_FOUND', 'Asta inesistente');
  const a = await maybeOne<AuctionRow>(q, `SELECT ${AUCTION_COLS} FROM mkt_auctions WHERE id = $1 AND world_id = $2`, [auctionId, worldId]);
  if (!a) throw new DomainError('NOT_FOUND', 'Asta inesistente');
  const best = await bestBid(q, a);
  const min = auctionMinNextBid(a.start_price_eur, best?.amount_eur ?? null, a.min_raise_fraction);
  const amount = amountEur ? D(amountEur) : min;
  const blocked = await bidBlockers(q, a, bidderId, now);
  if (amount.lt(min)) blocked.push(`Offerta minima ${money(min)} €`);
  if (amount.decimalPlaces() > 2) blocked.push('Importo al centesimo');
  if (best?.bidder_company_id === bidderId) blocked.push('Sei già il miglior offerente');
  const res = auctionBidReservation(amount, a.fee_rate);
  const free = await one<{ f: string }>(q, `SELECT (coalesce((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'),0) - coalesce((SELECT sum(amount) FROM cash_reservations WHERE company_id = $1 AND state = 'active'),0))::text AS f`, [bidderId]);
  if (D(free.f).lt(res.reservedEur)) blocked.push(`Liquidità libera insufficiente (${money(D(free.f))} €)`);
  return { auctionId: a.id, minBidEur: money(min), amountEur: money(amount), feeRate: Number(a.fee_rate), feeEur: money(res.feeEur), reservedEur: money(res.reservedEur), endsAt: a.ends_at.toISOString(), bestBidEur: best?.amount_eur ?? null, blocked };
}
export async function placeBid(pool: pg.Pool, i: { worldId: string; bidderId: string; auctionId: string; amountEur: string; idempotencyKey: string; now: Date }) {
  return withTx(pool, async (tx) => {
    const prev = await maybeOne<{ id: string; auction_id: string; amount_eur: string; status: string }>(tx, 'SELECT id, auction_id, amount_eur::text, status FROM mkt_auction_bids WHERE bidder_company_id = $1 AND idempotency_key = $2', [i.bidderId, i.idempotencyKey]);
    if (prev) { if (prev.auction_id !== i.auctionId || !D(prev.amount_eur).eq(i.amountEur)) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'Chiave già usata per un’altra offerta'); return { created: false, bidId: prev.id, status: prev.status }; }
    if (!UUID.test(i.auctionId)) throw new DomainError('NOT_FOUND', 'Asta inesistente');
    // lock dell'asta: i rilanci concorrenti sono serializzati
    const a = await maybeOne<AuctionRow>(tx, `SELECT ${AUCTION_COLS} FROM mkt_auctions WHERE id = $1 AND world_id = $2 FOR UPDATE`, [i.auctionId, i.worldId]);
    if (!a) throw new DomainError('NOT_FOUND', 'Asta inesistente');
    const blocked = await bidBlockers(tx, a, i.bidderId, i.now);
    if (blocked.length) throw new DomainError('ACTION_BLOCKED', blocked[0]!, { reason: 'BID_NOT_ALLOWED' });
    const best = await bestBid(tx, a);
    if (best?.bidder_company_id === i.bidderId) throw new DomainError('ACTION_BLOCKED', 'Sei già il miglior offerente', { reason: 'ALREADY_LEADING' });
    const min = auctionMinNextBid(a.start_price_eur, best?.amount_eur ?? null, a.min_raise_fraction);
    const amount = D(i.amountEur);
    if (amount.decimalPlaces() > 2) throw new DomainError('VALIDATION_ERROR', 'Importo al centesimo');
    if (amount.lt(min)) throw new DomainError('QUOTE_EXPIRED', `Offerta superata: minimo ora ${money(min)} €`, { minBidEur: money(min) });
    const res = auctionBidReservation(amount, a.fee_rate);
    const bid = await one<{ id: string }>(tx, `INSERT INTO mkt_auction_bids(auction_id, world_id, bidder_company_id, amount_eur, fee_eur, reserved_eur, status, placed_at, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,'outbid',$7,$8) RETURNING id`,
      [a.id, a.world_id, i.bidderId, money(amount), money(res.feeEur), money(res.reservedEur), i.now, i.idempotencyKey]);
    await reserveCashV3522(tx, { worldId: a.world_id, companyId: i.bidderId, sourceType: BID_RES, sourceId: bid.id, amount: res.reservedEur }); // INSUFFICIENT_FUNDS annulla tutto
    if (best) { // rilascio contestuale della liquidità dell'offerta superata
      await releaseCashReservation(tx, best.bidder_company_id, BID_RES, best.id);
      await tx.query(`UPDATE mkt_auction_bids SET status = 'outbid' WHERE id = $1`, [best.id]);
      await writeOutbox(tx, { worldId: a.world_id, companyId: best.bidder_company_id, type: 'AUCTION_OUTBID', aggregateType: 'mkt_auction', aggregateId: a.id, payload: { releasedEur: best.reserved_eur, newBestEur: money(amount) }, actor: 'engine:3.5.22' });
    }
    await tx.query(`UPDATE mkt_auction_bids SET status = 'leading' WHERE id = $1`, [bid.id]);
    await tx.query(`UPDATE mkt_auctions SET best_bid_id = $2, bids_count = bids_count + 1, version = version + 1 WHERE id = $1`, [a.id, bid.id]);
    return { created: true, bidId: bid.id, status: 'leading', amountEur: money(amount), reservedEur: money(res.reservedEur) };
  });
}

// ------------------------------------------------------------------------------------------------ chiusura (AUCTION_CLOSE)
/** Chiusura e liquidazione: idempotente; elaborata offline dallo scheduler. */
export async function closeAuction(tx: Tx, auctionId: string, at: Date): Promise<string> {
  const a = await maybeOne<AuctionRow>(tx, `SELECT ${AUCTION_COLS} FROM mkt_auctions WHERE id = $1 FOR UPDATE`, [auctionId]);
  if (!a || a.status !== 'active') return 'already';
  const w = await loadWorldV3522(tx, a.world_id);
  const best = await bestBid(tx, a);
  const finish = async (status: string, result: Record<string, unknown>) => {
    await tx.query(`UPDATE mkt_auctions SET status = $2, closed_at = $3, result = $4, version = version + 1 WHERE id = $1`, [a.id, status, at, JSON.stringify(result)]);
    await writeOutbox(tx, { worldId: a.world_id, companyId: a.seller_company_id, type: 'AUCTION_CLOSED', aggregateType: 'mkt_auction', aggregateId: a.id, payload: { status, ...result }, actor: 'engine:3.5.22' });
    return status;
  };
  const releasePayoff = async () => { if (await maybeOne(tx, `SELECT 1 FROM cash_reservations WHERE company_id = $1 AND source_type = $2 AND source_id = $3 AND state = 'active'`, [a.seller_company_id, PAYOFF_RES, a.id])) await releaseCashReservation(tx, a.seller_company_id, PAYOFF_RES, a.id); };
  if (!best) { await releasePayoff(); return finish('unsold', { outcome: 'unsold', reason: 'Nessuna offerta: asset disponibile al venditore' }); }
  if (a.asset_type === 'agri_plot') { // stesso ordine di lock dell'acquisto NPC: azienda → registro del distretto → cassa
    await tx.query('SELECT 1 FROM companies WHERE id = $1 FOR UPDATE', [best.bidder_company_id]);
    await tx.query('SELECT 1 FROM district_land_ledger WHERE world_id = $1 AND district_id = $2 FOR UPDATE', [a.world_id, a.district_id]);
  }
  await lockOwnCash(tx, best.bidder_company_id);
  const info = await assetInfo(tx, w, a.asset_type, a.asset_id, at, true);
  const blockers = !info ? ['Asset non più esistente'] : info.companyId !== a.seller_company_id ? ['Asset non più del venditore'] : [...info.blockers, ...await buyerBlockers(tx, w, a, best.bidder_company_id)];
  // MIG-DISC-36: estinzione contestuale; importi ricalcolati alla chiusura, integrazione del venditore dalla prenotazione e dalla liquidità libera
  const bidRow = await one<{ amount_eur: string }>(tx, 'SELECT amount_eur::text FROM mkt_auction_bids WHERE id = $1', [best.id]);
  const payoff = m09s02Active(w) && info ? await payoffForAsset(tx, a.asset_id, at) : null;
  if (payoff && payoff.totalEur.gt(0)) {
    await releasePayoff();
    const sellerFree = await lockOwnCash(tx, a.seller_company_id);
    const short = payoff.totalEur.minus(bidRow.amount_eur);
    if (short.gt(sellerFree)) blockers.push(`Copertura insufficiente per l’estinzione del finanziamento: servono ${money(short)} € dal venditore, disponibili ${money(sellerFree)} €`);
  }
  if (blockers.length) { // gravami non risolti o copertura insufficiente: nessun trasferimento, liquidità rilasciata
    await releasePayoff();
    await releaseCashReservation(tx, best.bidder_company_id, BID_RES, best.id);
    await tx.query(`UPDATE mkt_auction_bids SET status = 'released' WHERE id = $1`, [best.id]);
    return finish('void', { outcome: 'void', reasons: blockers, bidderCompanyId: best.bidder_company_id });
  }
  const bid = await one<{ amount_eur: string; fee_eur: string }>(tx, 'SELECT amount_eur::text, fee_eur::text FROM mkt_auction_bids WHERE id = $1', [best.id]);
  const r = await transferAsset(tx, w, a, best.bidder_company_id, D(bid.amount_eur), D(bid.fee_eur), at);
  const extinguished = [];
  if (payoff) for (const it of payoff.items) extinguished.push(await earlyRepay(tx, a.seller_company_id, it.loanId, at)); // rimborso integrale e liberazione della garanzia nella stessa transazione
  if (payoff) await releasePayoff();
  await tx.query(`UPDATE mkt_auction_bids SET status = 'won' WHERE id = $1`, [best.id]);
  if (r.zeroBasis) await writeOutbox(tx, { worldId: a.world_id, companyId: best.bidder_company_id, type: 'AUCTION_ZERO_BASIS', aggregateType: 'mkt_auction', aggregateId: a.id, payload: { message: 'Valori di libro del venditore nulli: costo attribuito interamente al fabbricato, da verificare' }, actor: 'engine:3.5.22' });
  return finish('sold', { outcome: 'sold', buyerCompanyId: best.bidder_company_id, priceEur: bid.amount_eur, feeEur: bid.fee_eur, sellerBookEur: money(r.bookEur), sellerResultEur: money(r.resultEur),
    ...(payoff && payoff.items.length ? { payoffEur: money(payoff.totalEur), loansExtinguished: payoff.items.map((x) => x.loanId) } : {}),
    ...(r.zeroBasis ? { warning: 'Base nulla: ripartizione terreno/fabbricato non determinabile, costo attribuito al fabbricato' } : {}) });
}

// ------------------------------------------------------------------------------------------------ OE-024
export async function auctionsView(q: Queryable, worldId: string, companyId: string, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  const rows = await many<AuctionRow & { asset_snapshot: Record<string, unknown>; seller: string; best_amount: string | null; best_bidder: string | null; closed_at: Date | null; result: Record<string, unknown> | null; published_at: Date; fee_key: string }>(q,
    `SELECT ${AUCTION_COLS.split(', ').map((c) => `a.${c}`).join(', ')}, a.asset_snapshot, a.closed_at, a.result, a.published_at, a.fee_key, c.name AS seller, b.amount_eur::text AS best_amount, b.bidder_company_id AS best_bidder
       FROM mkt_auctions a JOIN companies c ON c.id = a.seller_company_id LEFT JOIN mkt_auction_bids b ON b.id = a.best_bid_id
      WHERE a.world_id = $1 AND (a.status = 'active' OR a.seller_company_id = $2 OR EXISTS (SELECT 1 FROM mkt_auction_bids x WHERE x.auction_id = a.id AND x.bidder_company_id = $2))
      ORDER BY (a.status = 'active') DESC, a.ends_at`, [worldId, companyId]);
  const reserved = await many<{ auction_id: string; reserved_eur: string }>(q, `SELECT auction_id, reserved_eur::text FROM mkt_auction_bids WHERE bidder_company_id = $1 AND status = 'leading'`, [companyId]);
  const dto = (a: (typeof rows)[number]) => ({
    id: a.id, assetType: a.asset_type, assetId: a.asset_id, label: String(a.asset_snapshot.label ?? ''), snapshot: a.asset_snapshot, district: a.district_id, seller: a.seller, mine: a.seller_company_id === companyId,
    startPriceEur: a.start_price_eur, bestBidEur: a.best_amount, leading: a.best_bidder === companyId, bidsCount: a.bids_count, status: a.status, endsAt: a.ends_at.toISOString(), publishedAt: a.published_at.toISOString(),
    minNextBidEur: money(auctionMinNextBid(a.start_price_eur, a.best_amount, a.min_raise_fraction)), feeRate: Number(a.fee_rate), result: a.result,
    myReservedEur: reserved.find((r) => r.auction_id === a.id)?.reserved_eur ?? null, canCancel: a.seller_company_id === companyId && a.status === 'active' && a.bids_count === 0,
  });
  // asset dell'azienda: idoneità per tipo
  const elig: Array<{ id: string; type: string; assetType: AuctionAssetType | null; label: string; district: string; reasons: string[]; eligible: boolean; snapshot: Record<string, unknown> }> = [];
  for (const m of await many<{ id: string }>(q, 'SELECT id FROM agri_machine_assets WHERE company_id = $1 AND world_id = $2 ORDER BY acquired_at', [companyId, worldId])) {
    const i = (await machineInfo(q, w, m.id, now, false))!; const active = rows.some((r) => r.status === 'active' && r.asset_id === m.id);
    const reasons = [...i.blockers, ...(active ? ['Già in asta'] : [])];
    elig.push({ id: i.id, type: 'mezzo agricolo', assetType: 'agri_machine', label: i.label, district: i.districtId, reasons, eligible: !reasons.length, snapshot: i.snapshot });
  }
  for (const s of await many<{ id: string }>(q, `SELECT id FROM ind_sites WHERE company_id = $1 AND world_id = $2 AND status = 'active' ORDER BY acquired_at`, [companyId, worldId])) {
    const i = (await siteInfo(q, w, s.id, false))!; const active = rows.some((r) => r.status === 'active' && r.asset_id === s.id);
    const reasons = [...i.blockers, ...(active ? ['Già in asta'] : [])];
    elig.push({ id: i.id, type: 'immobile', assetType: 'site', label: i.label, district: i.districtId, reasons, eligible: !reasons.length, snapshot: i.snapshot });
  }
  for (const a of await many<{ id: string; kind: string; family: string | null; level: number; district_id: string }>(q, `SELECT a.id, a.kind, a.family, a.level, s.district_id FROM ind_assets a JOIN ind_sites s ON s.id = a.site_id WHERE a.company_id = $1 AND a.world_id = $2 AND a.status <> 'retired' ORDER BY a.kind, a.family, a.level`, [companyId, worldId]))
    elig.push({ id: a.id, type: a.kind === 'machine' ? 'macchina industriale' : a.kind === 'inox' ? 'serbatoio inox' : 'blocco silos', assetType: null, label: `${a.family ?? (a.kind === 'inox' ? 'Inox' : 'Silos')} L${a.level}`, district: a.district_id,
      reasons: ['Trasporto e reinstallazione presso l’acquirente senza preventivo (matrice delle distanze P0-09 e costi di installazione da approvare)'], eligible: false, snapshot: {} });
  for (const p of await many<{ id: string }>(q, 'SELECT id FROM agri_plots WHERE company_id = $1 AND world_id = $2 ORDER BY acquired_at, id', [companyId, worldId])) {
    const i = (await plotInfo(q, w, p.id, now, false))!; const active = rows.some((r) => r.status === 'active' && r.asset_id === p.id);
    const reasons = [...i.blockers, ...(active ? ['Già in asta'] : [])];
    elig.push({ id: i.id, type: 'terreno', assetType: 'agri_plot', label: i.label, district: i.districtId, reasons, eligible: !reasons.length, snapshot: i.snapshot });
  }
  return {
    auctions: rows.map(dto),
    params: { durationH: w.reg.param<number>('market.auction_h'), minRaise: w.reg.param<number>('market.auction_min_raise_fraction'),
      fees: { machine: w.reg.param<number>('market.p2p_fee_machine'), realestate: w.reg.param<number>('market.p2p_fee_realestate'), land: w.reg.param<number>('market.p2p_fee_land') } },
    eligible: elig,
    rules: ['Asset individuali solo all’asta, mai a prezzo fisso; durata, rilancio minimo e commissioni dal registro.', 'La migliore offerta vincola offerta + commissione; superata, la liquidità torna disponibile subito.',
      'Niente ritiro dopo la prima offerta. Alla chiusura il miglior offerente acquisisce automaticamente, anche offline.', 'Gravami non risolti alla chiusura: asta nulla, nessun trasferimento, liquidità rilasciata.'],
  };
}
