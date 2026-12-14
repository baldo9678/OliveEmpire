import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { npcSupplyTotal, packagingQuote, packFormat, seasonPosition, tableSemiPrice, tableSemiQualityFactor, transferProcessCost } from '@olive/simulation/v3522';
import type pg from 'pg';
import { many, maybeOne, one, withTx, type Tx } from '../../db';
import { postEntry } from '../ledger';
import { lockOwnCash } from '../context';
import { loadWorldV3522, type WorldV3522 } from './context';
import { INVENTORY_ACCOUNT } from './agri-assets';
import { blockedError } from './industry';
import { freeCapacity } from './industry-pipeline';
import { alphaMarketParams } from './alpha-npc';

/**
 * M12-B06 — DEC-256 parte B (approvata in M12-B05-B, sperimentale, sandbox alpha): acquisto NPC di semilavorati da mensa
 * per il trasformatore senza terreni. Solo ciò che la decisione e il Master già normano:
 * - Riserva annuale per azienda: o0 = min(k × capacità CF della sede × `clock.industrial_campaign_h`, tetto libero), in kg di
 *   semilavorato; creata al primo acquisto confermato (il preventivo la calcola e la annulla, N3).
 * - Tetto distrettuale UNICO in kg di olive equivalenti, condiviso con fresco e sfuso: ogni kg consuma 1/resa di
 *   riferimento (`mensa.reference_prices.seed_yield`) kg di olive.
 * - Prezzo: Pbase = P_ref DEC-244 (metodo, «intere sfuse») × fattore di qualità DEC-244-Q alla Q consegnata; la Q consegnata
 *   è la Q di riferimento del fresco NPC (`market.fresh_reference_Q`, fattore 1): nessun premio di qualità aggiunto.
 *   Curva d'offerta ≥ Pbase.
 * - Contenitori: fusti PK04 interi (netto dal registro), travasati al ritiro in una vasca compatibile della sede (Master §7:
 *   reverse diretto in silo per input acquistato, non riavvia la maturazione, `transfer_process_eur` una volta); il fusto NPC
 *   torna subito al fornitore (nessun deposito, come l'IBC dello sfuso).
 * - Provenienza `npc_purchase`: non rivendibile agli NPC senza trasformazione (DN/PT/… la rendono trasformata).
 */
const FUSTO = 'PK04';

async function cfCapacityKg(tx: Tx, w: WorldV3522, siteId: string): Promise<number> {
  const ms = await many<{ level: number; condition: string }>(tx, `SELECT level, condition::text FROM ind_assets WHERE site_id = $1 AND family = 'CF' AND status = 'active'`, [siteId]);
  let rate = 0;
  for (const m of ms) { const q = packagingQuote(w.reg, w.clock, { formatId: 'PK02', netQty: 1000, family: 'CF', level: m.level, condition: Number(m.condition) }); if ('ratePerRealH' in q) rate += Number(q.ratePerRealH); }
  return rate * w.reg.param<number>('clock.industrial_campaign_h');
}

export function semiMethods(w: WorldV3522, cultivar: string): string[] {
  return w.reg.param<Array<{ cultivar: string; method: string; product: string }>>('mensa.reference_prices').filter((r) => r.cultivar === cultivar && r.product === 'intere sfuse').map((r) => r.method);
}

export interface NpcBuySemiInput { worldId: string; companyId: string; siteId: string; method: string; drums: number; idempotencyKey: string; expectedTotalEur?: string; now: Date; commit: boolean }
export async function npcBuySemi(pool: pg.Pool, i: NpcBuySemiInput) {
  return withTx(pool, async (tx) => {
    const params = await alphaMarketParams(tx, i.worldId); const w = await loadWorldV3522(tx, i.worldId);
    if (Number(params.bulkOffer ?? 0) !== 1) throw blockedError('SEMI_OFFER_DISABLED', 'Offerta NPC di semilavorati non attiva in questo mondo (DEC-256, sandbox)');
    if (i.commit) { const prev = await maybeOne<{ lot_id: string; goods_eur: string }>(tx, `SELECT lot_id, goods_eur::text FROM alpha_npc_trades WHERE company_id = $1 AND idempotency_key = $2`, [i.companyId, i.idempotencyKey]); if (prev) return { replay: true, lotId: prev.lot_id, goodsEur: prev.goods_eur }; }
    if (!Number.isInteger(i.drums) || i.drums <= 0) throw blockedError('WHOLE_CONTAINERS', 'Semilavorati NPC solo in fusti interi (numero intero di fusti)');
    const f = packFormat(w.reg, FUSTO)!; const kg = D(i.drums).times(f.netto);
    const site = await maybeOne<{ id: string; district_id: string; status: string; company_id: string }>(tx, 'SELECT id, district_id, status, company_id FROM ind_sites WHERE id = $1', [i.siteId]);
    if (!site || site.company_id !== i.companyId || site.status !== 'active') throw new DomainError('NOT_FOUND', 'Sede inesistente o non attiva');
    const d = w.reg.param<Array<{ district_id: string; cultivar: string; ha_totali: number }>>('land.districts').find((x) => x.district_id === site.district_id)!;
    const tp = tableSemiPrice(w.reg, d.cultivar, i.method, 'intere');
    if (!tp) throw blockedError('NO_REFERENCE_PRICE', `Nessun semilavorato di riferimento ${d.cultivar} ${i.method} intere sfuse (metodi disponibili: ${semiMethods(w, d.cultivar).join(', ') || 'nessuno'})`);
    const yieldRef = tp.row.seed_yield;
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const capKgSemi = await cfCapacityKg(tx, w, site.id);
    if (!(capKgSemi > 0)) throw blockedError('NO_CF_LINE', 'Serve una linea di confezionamento olive CF attiva nella sede: la riserva è proporzionale alla capacità');
    if (!i.commit) await tx.query('SAVEPOINT npc_quote'); // N3: preventivo senza effetti sul tetto condiviso
    let cur = await maybeOne<{ o0: string; rem: string }>(tx, `SELECT o0_kg::text AS o0, remaining_kg::text AS rem FROM alpha_npc_offer_pools WHERE company_id = $1 AND district_id = $2 AND product = 'table_semi' AND season_no = $3 FOR UPDATE`, [i.companyId, site.district_id, season]);
    if (!cur) {
      await tx.query(`INSERT INTO alpha_npc_district_caps(world_id, district_id, season_no, cap_kg) VALUES ($1,$2,$3,0) ON CONFLICT DO NOTHING`, [w.id, site.district_id, season]);
      const cap = await one<{ cap: string; alloc: string }>(tx, `SELECT cap_kg::text AS cap, allocated_kg::text AS alloc FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2 AND season_no = $3 FOR UPDATE`, [w.id, site.district_id, season]);
      let capKg = Number(cap.cap);
      if (capKg === 0 && Number(cap.alloc) === 0) { // tetto non ancora fissato: stesso calcolo del fresco (f × ha NPC × resa T)
        const pl = await one<{ ha: string }>(tx, `SELECT coalesce(sum(ha),0)::text AS ha FROM agri_plots WHERE world_id = $1 AND district_id = $2`, [w.id, site.district_id]);
        capKg = Number(params.f) * Math.max(0, d.ha_totali - Number(pl.ha)) * w.reg.param<number>(`cultivars.${d.cultivar}.yield_T_kg_ha`) * w.reg.param<number>('agriculture.tech.T.yield_factor');
        await tx.query(`UPDATE alpha_npc_district_caps SET cap_kg = $4 WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [w.id, site.district_id, season, capKg.toFixed(3)]);
      }
      const freeSemi = Math.max(0, capKg - Number(cap.alloc)) * yieldRef;
      const o0 = Math.floor(Math.max(0, Math.min(Number(params.k) * capKgSemi, freeSemi)) / f.netto) * f.netto;
      await tx.query(`UPDATE alpha_npc_district_caps SET allocated_kg = allocated_kg + $4 WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [w.id, site.district_id, season, (o0 / yieldRef).toFixed(3)]);
      await tx.query(`INSERT INTO alpha_npc_offer_pools(world_id, company_id, district_id, product, season_no, cultivar, capacity_kg, o0_kg, remaining_kg, created_at) VALUES ($1,$2,$3,'table_semi',$4,$5,$6,$7,$7,$8)`,
        [w.id, i.companyId, site.district_id, season, d.cultivar, capKgSemi.toFixed(3), o0.toFixed(3), i.now]);
      cur = { o0: String(o0), rem: String(o0) };
    }
    const o0 = Number(cur.o0); const rem = Number(cur.rem);
    const exhausted = kg.gt(rem + 1e-9) ? `Riserva NPC di semilavorati residua ${rem.toFixed(0)} kg (${Math.floor(rem / f.netto)} fusti)` : null;
    const q = w.reg.param<number>('market.fresh_reference_Q'); const qf = tableSemiQualityFactor(w.reg, q);
    const pBase = tp.pRefEurKg.times(qf);
    const goods = exhausted ? D(0) : npcSupplyTotal(w.reg, 'table_semi', pBase, o0, rem, kg.toNumber());
    const transfer = transferProcessCost(w.reg, 'olives', kg.toNumber());
    const maturity = w.reg.param<Record<string, string[]>>('mensa.method_maturity')[i.method]![0]!;
    // vasche compatibili: vuote, oppure mature con soli semilavorati dello stesso metodo, cultivar e annata (stessa regola del travaso)
    const tanks = await many<{ loc: string; status: string; foreign: string }>(tx, `SELECT t.location_id AS loc, t.status, (SELECT count(*) FROM inventory_lots l WHERE l.location_id = t.location_id AND l.status = 'available' AND l.quantity > 0
        AND (l.product_code <> 'TABLE_OLIVES' OR l.cultivar_code IS DISTINCT FROM $2 OR l.harvest_season IS DISTINCT FROM $3 OR l.category_code IS DISTINCT FROM $4))::text AS foreign
      FROM ind_silo_tanks t JOIN ind_assets a ON a.id = t.block_asset_id WHERE t.site_id = $1 AND a.status = 'active' AND t.status IN ('empty','mature') ORDER BY t.ord FOR UPDATE OF t`, [site.id, d.cultivar, season, i.method]);
    const plan: Array<{ loc: string; kg: Decimal; wasEmpty: boolean }> = []; let rest = kg;
    for (const t of tanks) { if (rest.lte(0) || t.foreign !== '0') continue; const free = await freeCapacity(tx, t.loc); if (free.lte(1e-6)) continue; const x = free.lt(rest) ? free : rest; plan.push({ loc: t.loc, kg: x, wasEmpty: t.status === 'empty' }); rest = rest.minus(x); }
    const blocked = exhausted ?? (rest.gt(1e-6) ? `Capienza in vasche compatibili insufficiente: mancano ${rest.toFixed(0)} kg (servono vasche vuote o con lo stesso semilavorato)` : null);
    const total = goods.plus(transfer);
    const quote = { cultivar: d.cultivar, method: i.method, product: 'intere', drums: i.drums, drumNetKg: f.netto, kg: kg.toNumber(), quality: q, qualityFactor: qf, pRefEurKg: tp.pRefEurKg.toFixed(4), pBaseEurKg: pBase.toFixed(4),
      goodsEur: toMoneyString(goods), avgEurKg: kg.gt(0) && goods.gt(0) ? goods.div(kg).toFixed(4) : null, transferEur: toMoneyString(transfer), totalEur: toMoneyString(total),
      reserveO0Kg: o0, reserveRemainingKg: rem, capacityKg: Math.round(capKgSemi), oliveEqPerKg: Math.round(1e4 / yieldRef) / 1e4, blocked, tanks: plan.map((p) => ({ locationId: p.loc, kg: p.kg.toNumber() })), methods: semiMethods(w, d.cultivar),
      rules: ['Fusti PK04 interi da 150 kg travasati al ritiro in vasche compatibili della sede (0,01 €/kg una volta); il fusto NPC torna subito al fornitore.', 'Qualità consegnata = Q di riferimento del fresco NPC (Q85, fattore 1); prezzo ≥ P_ref DEC-244.', 'Riserva dal tetto distrettuale condiviso con fresco e sfuso (1/resa kg di olive per kg); il preventivo non la sottrae.', 'Merce NPC non rivendibile agli NPC senza trasformazione.'] };
    if (!i.commit) { await tx.query('ROLLBACK TO SAVEPOINT npc_quote'); return { quote: { ...quote, reserveCreatedOnCommit: true } }; }
    if (blocked) throw blockedError(exhausted ? 'NPC_OFFER_EXHAUSTED' : 'NO_TANK_SPACE', blocked);
    if (i.expectedTotalEur !== undefined && i.expectedTotalEur !== quote.totalEur) throw blockedError('QUOTE_CHANGED', `Il totale è cambiato: ${quote.totalEur} €`);
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(total)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: quote.totalEur, available: toMoneyString(avail) });
    const ev = `alpha-npc-buy-semi:${i.companyId}:${i.idempotencyKey}`; let firstLot = '';
    let valueLeft = total;
    for (const [k, p] of plan.entries()) {
      const v = k === plan.length - 1 ? valueLeft : total.times(p.kg).div(kg).toDecimalPlaces(4); valueLeft = valueLeft.minus(v);
      const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'TABLE_OLIVES',$4,'kg',$5,$6,$7,$8,0,$8,$9,$10,$11) RETURNING id`, [w.id, i.companyId, p.loc, i.method, p.kg.toFixed(6), v.toString(), q.toFixed(4), i.now, d.cultivar, season,
        JSON.stringify({ method: i.method, product: 'intere', maturity, qSnapshot: q, treatedAt: i.now.toISOString(), origin: 'npc_purchase', alphaNpc: true, container: 'fusti PK04 NPC travasati al ritiro', drums: i.drums })]);
      if (!firstLot) firstLot = lot.id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [w.id, i.companyId, ev, lot.id, p.kg.toFixed(6), v.toString(), q.toFixed(4), i.now]);
      if (p.wasEmpty) await tx.query(`UPDATE ind_silo_tanks SET status = 'mature', cultivar = $2, calibre = NULL, maturity = $3 WHERE location_id = $1`, [p.loc, d.cultivar, maturity]);
    }
    await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'purchase', effectiveAt: i.now, description: `ALPHA — acquisto NPC sperimentale di semilavorato ${kg.toFixed(0)} kg ${d.cultivar} ${i.method} (DEC-256, travaso capitalizzato)`,
      lines: [{ accountCode: INVENTORY_ACCOUNT, debit: quote.totalEur }, { accountCode: '1000', credit: quote.totalEur }] });
    await tx.query(`UPDATE alpha_npc_offer_pools SET remaining_kg = remaining_kg - $4 WHERE company_id = $1 AND district_id = $2 AND product = 'table_semi' AND season_no = $3`, [i.companyId, site.district_id, season, kg.toFixed(3)]);
    await tx.query(`INSERT INTO alpha_npc_trades(world_id, company_id, side, product, district_id, season_no, cultivar, lot_id, quantity, unit, pbase_eur, goods_eur, idempotency_key, created_at, detail) VALUES ($1,$2,'buy','table_semi',$3,$4,$5,$6,$7,'kg',$8,$9,$10,$11,$12)`,
      [w.id, i.companyId, site.district_id, season, d.cultivar, firstLot, kg.toFixed(3), pBase.toFixed(6), quote.goodsEur, i.idempotencyKey, i.now, JSON.stringify({ method: i.method, quality: q, drums: i.drums, transferEur: quote.transferEur, dec: 'DEC-256 B' })]);
    return { replay: false, lotId: firstLot, goodsEur: quote.goodsEur, totalEur: quote.totalEur, quote };
  });
}
