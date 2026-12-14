import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { alphaPbase, bulkOilPrice, lampanteNfPrice, oilQuality, tableQualityNow, tableSemiPrice, tableSemiQualityFactor } from '@olive/simulation/v3522';
import { many, maybeOne, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { loadWorldV3522, type WorldV3522 } from './context';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { currentAnalysis } from './industry-oil';
import { decayedQuality } from './agri-planning';

/**
 * M12-B05-B — DEC-248-NRV (approvata): a fine annata ogni lotto è valutato al minore fra valore contabile e valore netto di
 * realizzo; ripristino fino al costo storico originario (conservato in `inventory_lots.cost_original`).
 * NRV = max(0, ricavo realisticamente recuperabile − costi residui di completamento e vendita), solo con destinazioni
 * praticabili in questo mondo:
 *  - olive fresche proprie → bid NPC del fresco alla Q corrente (ritiro presso il venditore: nessun costo di vendita);
 *  - olive fresche d'origine NPC (non rivendibili) → molitura solo se la sede ha un frantoio attivo: L × bid dello sfuso
 *    alla Q di riferimento − costo di molitura; altrimenti 0;
 *  - olio sfuso EVO/vergine → bid NPC alla Q del lotto, sconto DEC-255; lampante → acquirente non alimentare (DEC-247-NF);
 *    olio d'origine NPC non trasformato → nessuna destinazione NPC: escluso (valutazione non praticabile, nessuna rettifica);
 *  - semilavorati da mensa → P_ref × n(Q)/n(85) (DEC-244-Q).
 * Confezionati e prodotti senza prezzo di riferimento praticabile: nessuna rettifica (documentato). La curva di domanda non
 * si applica: si usa il prezzo di riferimento (Pbase), cioè il limite superiore del ricavo unitario (stima prudente del
 * valore, non ottimistica sul volume). Solo mondi con mercato NPC alpha (unico luogo con prezzi di riferimento operativi).
 * COGS e scarti successivi usano il valore contabile residuo (book_value): nessuna doppia imputazione.
 */
const WRITE_DOWN = '5810';
interface L { id: string; company_id: string; product_code: string; category_code: string; quantity: string; book_value: string; cost_original: string | null; quality_score: string; decay_per_hour: string; last_quality_at: Date; produced_at: Date;
  cultivar_code: string | null; attributes: Record<string, unknown>; loc_type: string; site_id: string | null }

async function nrvOf(tx: Tx, w: WorldV3522, l: L, at: Date): Promise<{ nrv: Decimal; basis: Record<string, unknown> } | null> {
  const qty = D(l.quantity); const c = l.cultivar_code; if (!c) return null;
  const a = w.alpha ?? {}; const disc = Number(a.bulkBidDiscount ?? 0);
  if (l.product_code === 'FRESH_OLIVES') {
    const q = decayedQuality(Number(l.quality_score), Number(l.decay_per_hour), l.last_quality_at, at);
    if (l.attributes.origin === 'npc_purchase') {
      const fr = l.site_id ? await maybeOne(tx, `SELECT 1 FROM ind_assets WHERE site_id = $1 AND family = 'FR' AND status = 'active'`, [l.site_id]) : null;
      if (!fr) return { nrv: D(0), basis: { route: 'nessuna destinazione praticabile (olive NPC non rivendibili, nessun frantoio)' } };
      const rp = w.reg.param<{ baseline_oil_density: number; baseline_cultivar: Record<string, { oil_mass_fraction: number }> }>('market.reference_pass_through');
      const liters = qty.times(rp.baseline_cultivar[c]!.oil_mass_fraction).div(rp.baseline_oil_density);
      const bp = bulkOilPrice(w.reg, c, w.reg.param<number>('oil.quality_ref')); if (!bp) return null;
      const mill = qty.times(w.reg.param<number>('market.reference_pass_through.baseline_FR_eur_kg'));
      return { nrv: liters.times(bp.pBaseEurL).times(1 - disc).minus(mill), basis: { route: 'molitura e vendita dello sfuso', liters: liters.toNumber(), pBaseEurL: bp.pBaseEurL.toNumber(), millEur: mill.toNumber(), bidDiscount: disc } };
    }
    const p = alphaPbase(w.reg, l.category_code === 'oil' ? 'fresh_oil' : 'fresh_table', c, q); if (!p) return null;
    return { nrv: qty.times(p), basis: { route: 'vendita NPC del fresco', quality: q, pBase: p.toNumber() } };
  }
  if (l.product_code === 'OIL' && !l.attributes.pack && ['inox_tank', 'container'].includes(l.loc_type)) {
    if (l.attributes.origin === 'npc_purchase' || l.attributes.blend) return null; // nessuna destinazione NPC: nessuna rettifica
    const an = currentAnalysis(w, l as never, at); const oq = oilQuality(w.reg, an, l.attributes.cls === 'vergine' ? 'vergine' : undefined);
    if (oq.cls === 'lampante') { const p = lampanteNfPrice(w.reg, c); return p && Number(a.lambdaNF ?? 0) > 0 ? { nrv: qty.times(p), basis: { route: 'acquirente non alimentare', pEurL: p.toNumber() } } : { nrv: D(0), basis: { route: 'lampante senza sbocco' } }; }
    const bp = bulkOilPrice(w.reg, c, oq.q); if (!bp) return null;
    return { nrv: qty.times(bp.pBaseEurL).times(1 - disc), basis: { route: 'vendita NPC dello sfuso', quality: oq.q, pBaseEurL: bp.pBaseEurL.toNumber(), bidDiscount: disc } };
  }
  if (l.product_code === 'TABLE_OLIVES' && !l.attributes.pack && !l.attributes.wip) {
    const tp = tableSemiPrice(w.reg, c, String(l.attributes.method ?? ''), String(l.attributes.product ?? '')); if (!tp) return null;
    const qNow = tableQualityNow(w.reg, String(l.attributes.method), Number(l.attributes.qSnapshot ?? l.quality_score), (at.getTime() - new Date(String(l.attributes.treatedAt ?? l.produced_at.toISOString())).getTime()) / 3_600_000);
    const qf = tableSemiQualityFactor(w.reg, qNow);
    return { nrv: qty.times(tp.pRefEurKg).times(qf), basis: { route: 'vendita NPC del semilavorato', pRefEurKg: tp.pRefEurKg.toNumber(), quality: qNow, qualityFactor: qf } };
  }
  return null;
}

export async function seasonNrv(tx: Tx, worldId: string, seasonNo: number, at: Date): Promise<{ writedowns: number; writebacks: number }> {
  const w = await loadWorldV3522(tx, worldId);
  if (!w.alpha) return { writedowns: 0, writebacks: 0 };
  const lots = await many<L>(tx, `SELECT l.id, l.company_id, l.product_code, l.category_code, l.quantity::text, l.book_value::text, l.cost_original::text, l.quality_score::text, l.decay_per_hour::text, l.last_quality_at, l.produced_at,
      l.cultivar_code, l.attributes, s.type::text AS loc_type, coalesce(s.site_ref, (SELECT a.site_id FROM ind_assets a WHERE a.id = s.asset_ref)) AS site_id
    FROM inventory_lots l JOIN storage_locations s ON s.id = l.location_id WHERE l.world_id = $1 AND l.status = 'available' AND l.quantity > 0 AND l.reserved_quantity = 0
      AND NOT EXISTS (SELECT 1 FROM inv_nrv_adjustments x WHERE x.lot_id = l.id AND x.season_no = $2) ORDER BY l.company_id, l.id FOR UPDATE OF l`, [worldId, seasonNo]);
  let wd = 0; let wb = 0;
  for (const l of lots) {
    const r = await nrvOf(tx, w, l, at); if (!r) continue;
    const nrv = D(Math.max(0, r.nrv.toNumber())).toDecimalPlaces(4); const book = D(l.book_value);
    const orig = l.cost_original === null ? null : D(l.cost_original);
    let kind: 'writedown' | 'writeback' | null = null; let amount = D(0); let newBook = book;
    if (nrv.lt(book)) { kind = 'writedown'; newBook = nrv; amount = book.minus(nrv).toDecimalPlaces(2); }
    else if (orig && book.lt(orig) && nrv.gt(book)) { kind = 'writeback'; newBook = nrv.lt(orig) ? nrv : orig; amount = newBook.minus(book).toDecimalPlaces(2); }
    if (!kind || amount.lte(0)) continue;
    newBook = kind === 'writedown' ? book.minus(amount) : book.plus(amount); // allineato al centesimo registrato
    await tx.query('UPDATE inventory_lots SET book_value = $2, cost_original = coalesce(cost_original, $3) WHERE id = $1', [l.id, newBook.toFixed(4), book.toFixed(4)]);
    await tx.query(`INSERT INTO inv_nrv_adjustments(world_id, company_id, lot_id, season_no, kind, book_before, nrv_eur, amount_eur, basis, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [worldId, l.company_id, l.id, seasonNo, kind, book.toFixed(4), nrv.toFixed(4), toMoneyString(amount), JSON.stringify(r.basis), at]);
    await postEntry(tx, { companyId: l.company_id, eventId: `nrv:${l.id}:${seasonNo}`, postingKey: kind, effectiveAt: at,
      description: kind === 'writedown' ? `Svalutazione al valore netto di realizzo (annata ${seasonNo})` : `Ripristino di valore fino al costo originario (annata ${seasonNo})`,
      lines: kind === 'writedown' ? [{ accountCode: WRITE_DOWN, debit: toMoneyString(amount) }, { accountCode: INVENTORY_ACCOUNT, credit: toMoneyString(amount) }] : [{ accountCode: INVENTORY_ACCOUNT, debit: toMoneyString(amount) }, { accountCode: WRITE_DOWN, credit: toMoneyString(amount) }] });
    if (kind === 'writedown') wd++; else wb++;
  }
  return { writedowns: wd, writebacks: wb };
}

/**
 * M12-B06 — Vista delle svalutazioni (OE: finanza › scorte): rettifiche al valore netto di realizzo per lotto, con base di
 * calcolo, valore prima/dopo, stato attuale del lotto (residuo, valore contabile, costo originario). Sola lettura.
 */
export async function nrvAdjustmentsView(q: import('../../db').Queryable, worldId: string, companyId: string) {
  const rows = await many<{ id: string; lot_id: string; season_no: number; kind: string; book_before: string; nrv_eur: string; amount_eur: string; basis: Record<string, unknown>; at: Date;
    product_code: string; category_code: string; cultivar_code: string | null; quantity: string; unit: string; book_value: string; cost_original: string | null; status: string }>(q,
    `SELECT x.id, x.lot_id, x.season_no, x.kind, x.book_before::text, x.nrv_eur::text, x.amount_eur::text, x.basis, x.at, l.product_code, l.category_code, l.cultivar_code, l.quantity::text, l.unit, l.book_value::text, l.cost_original::text, l.status::text
       FROM inv_nrv_adjustments x JOIN inventory_lots l ON l.id = x.lot_id WHERE x.company_id = $1 AND x.world_id = $2 ORDER BY x.at DESC, x.id LIMIT 500`, [companyId, worldId]);
  const tot = (k: string) => rows.filter((r) => r.kind === k).reduce((a, r) => a.plus(r.amount_eur), D(0));
  return {
    adjustments: rows.map((r) => ({ id: r.id, lotId: r.lot_id, season: r.season_no, kind: r.kind, kindLabel: r.kind === 'writedown' ? 'svalutazione' : 'ripristino', bookBeforeEur: D(r.book_before).toFixed(2), nrvEur: D(r.nrv_eur).toFixed(2), amountEur: r.amount_eur,
      basis: r.basis, at: r.at.toISOString(), lot: { product: r.product_code, category: r.category_code, cultivar: r.cultivar_code, quantityNow: Number(r.quantity), unit: r.unit, bookValueNowEur: D(r.book_value).toFixed(2), costOriginalEur: r.cost_original === null ? null : D(r.cost_original).toFixed(2), status: r.status } })),
    totals: { writedownsEur: toMoneyString(tot('writedown')), writebacksEur: toMoneyString(tot('writeback')), account: '5810' },
    notes: ['Rettifica a fine annata al minore fra costo e valore netto di realizzo (DEC-248-NRV, sandbox); ripristino fino al costo originario.', 'Vendite e scarti successivi usano il valore contabile residuo: la perdita non si conta due volte.'],
  };
}
