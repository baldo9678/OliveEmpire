import { DomainError } from '@olive/shared';
import { D, toMoneyString, type Decimal } from '@olive/simulation';
import { bulkOilPrice, generateOilLot, npcSupplyTotal, oilQuality, packagingQuote, seasonPosition } from '@olive/simulation/v3522';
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
 * M12-B05-B — DEC-256 (sperimentale, sandbox alpha): acquisto NPC di olio sfuso per il confezionatore senza terreni.
 * - Riserva annuale per azienda: o0 = min(k × capacità IM della sede × `clock.industrial_campaign_h`, tetto libero), in L.
 * - Tetto distrettuale UNICO in kg di olive equivalenti, condiviso col fresco (`alpha_npc_district_caps`): ogni litro
 *   consuma densità / resa massica di riferimento kg (stessa produzione NPC mai usata due volte).
 * - Prezzo: Pbase = DEC-242 alla qualità del lotto consegnato (nessun premio duplicato), curva d'offerta ≥ Pbase.
 * - IBC interi da 1.000 L travasati al ritiro negli inox compatibili della sede (l'IBC NPC torna subito al fornitore:
 *   nessun deposito); origine `npc_purchase` → mai rivendibile agli NPC senza trasformazione (regola esistente).
 * - Semilavorati da mensa NPC: NON implementati (collocazione in vasche/fusti da definire) → blocco documentato.
 */
const IBC_L = 1000;
const kgPerL = (w: WorldV3522, cultivar: string) => {
  const rp = w.reg.param<{ baseline_oil_density: number; baseline_cultivar: Record<string, { oil_mass_fraction: number }> }>('market.reference_pass_through');
  return rp.baseline_oil_density / rp.baseline_cultivar[cultivar]!.oil_mass_fraction;
};

async function imCapacityL(tx: Tx, w: WorldV3522, siteId: string): Promise<number> {
  const ms = await many<{ level: number; condition: string }>(tx, `SELECT level, condition::text FROM ind_assets WHERE site_id = $1 AND family = 'IM' AND status = 'active'`, [siteId]);
  let rate = 0;
  for (const m of ms) { const q = packagingQuote(w.reg, w.clock, { formatId: 'PK06', netQty: 1000, family: 'IM', level: m.level, condition: Number(m.condition) }); if ('ratePerRealH' in q) rate += Number(q.ratePerRealH); }
  return rate * w.reg.param<number>('clock.industrial_campaign_h');
}

export interface NpcBuyBulkInput { worldId: string; companyId: string; siteId: string; liters: number; idempotencyKey: string; expectedTotalEur?: string; now: Date; commit: boolean }
export async function npcBuyBulk(pool: pg.Pool, i: NpcBuyBulkInput) {
  return withTx(pool, async (tx) => {
    const params = await alphaMarketParams(tx, i.worldId); const w = await loadWorldV3522(tx, i.worldId);
    if (Number(params.bulkOffer ?? 0) !== 1) throw blockedError('BULK_OFFER_DISABLED', 'Offerta NPC di sfuso non attiva in questo mondo (DEC-256, sandbox)');
    if (i.commit) { const prev = await maybeOne<{ lot_id: string; goods_eur: string }>(tx, `SELECT lot_id, goods_eur::text FROM alpha_npc_trades WHERE company_id = $1 AND idempotency_key = $2`, [i.companyId, i.idempotencyKey]); if (prev) return { replay: true, lotId: prev.lot_id, goodsEur: prev.goods_eur }; }
    if (!(i.liters > 0) || Math.abs(i.liters / IBC_L - Math.round(i.liters / IBC_L)) > 1e-9) throw blockedError('WHOLE_CONTAINERS', 'Sfuso NPC solo in IBC interi da 1.000 L');
    const site = await maybeOne<{ id: string; district_id: string; status: string; company_id: string }>(tx, 'SELECT id, district_id, status, company_id FROM ind_sites WHERE id = $1', [i.siteId]);
    if (!site || site.company_id !== i.companyId || site.status !== 'active') throw new DomainError('NOT_FOUND', 'Sede inesistente o non attiva');
    const d = w.reg.param<Array<{ district_id: string; cultivar: string; ha_totali: number }>>('land.districts').find((x) => x.district_id === site.district_id)!;
    const season = seasonPosition(w.clock, w.epoch, i.now).season;
    const capL = await imCapacityL(tx, w, site.id);
    if (!(capL > 0)) throw blockedError('NO_PACKAGING_LINE', 'Serve una linea di confezionamento IM attiva nella sede: la riserva è proporzionale alla capacità');
    const kpl = kgPerL(w, d.cultivar);
    // riserva (creata al primo acquisto confermato) dal tetto distrettuale condiviso in kg equivalenti; M12-B06 (N3): il
    // preventivo calcola la stessa riserva ma la annulla (SAVEPOINT), senza sottrarre il tetto agli altri
    if (!i.commit) await tx.query('SAVEPOINT npc_quote');
    let cur = await maybeOne<{ o0: string; rem: string }>(tx, `SELECT o0_kg::text AS o0, remaining_kg::text AS rem FROM alpha_npc_offer_pools WHERE company_id = $1 AND district_id = $2 AND product = 'bulk_oil' AND season_no = $3 FOR UPDATE`, [i.companyId, site.district_id, season]);
    if (!cur) {
      await tx.query(`INSERT INTO alpha_npc_district_caps(world_id, district_id, season_no, cap_kg) VALUES ($1,$2,$3,0) ON CONFLICT DO NOTHING`, [w.id, site.district_id, season]);
      const cap = await one<{ cap: string; alloc: string }>(tx, `SELECT cap_kg::text AS cap, allocated_kg::text AS alloc FROM alpha_npc_district_caps WHERE world_id = $1 AND district_id = $2 AND season_no = $3 FOR UPDATE`, [w.id, site.district_id, season]);
      let capKg = Number(cap.cap);
      if (capKg === 0 && Number(cap.alloc) === 0) { // tetto non ancora fissato: stesso calcolo del fresco (f × ha NPC × resa T)
        const pl = await one<{ ha: string }>(tx, `SELECT coalesce(sum(ha),0)::text AS ha FROM agri_plots WHERE world_id = $1 AND district_id = $2`, [w.id, site.district_id]);
        capKg = Number(params.f) * Math.max(0, d.ha_totali - Number(pl.ha)) * w.reg.param<number>(`cultivars.${d.cultivar}.yield_T_kg_ha`) * w.reg.param<number>('agriculture.tech.T.yield_factor');
        await tx.query(`UPDATE alpha_npc_district_caps SET cap_kg = $4 WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [w.id, site.district_id, season, capKg.toFixed(3)]);
      }
      const freeL = Math.max(0, capKg - Number(cap.alloc)) / kpl;
      const o0 = Math.floor(Math.max(0, Math.min(Number(params.k) * capL, freeL)) / IBC_L) * IBC_L;
      await tx.query(`UPDATE alpha_npc_district_caps SET allocated_kg = allocated_kg + $4 WHERE world_id = $1 AND district_id = $2 AND season_no = $3`, [w.id, site.district_id, season, (o0 * kpl).toFixed(3)]);
      await tx.query(`INSERT INTO alpha_npc_offer_pools(world_id, company_id, district_id, product, season_no, cultivar, capacity_kg, o0_kg, remaining_kg, created_at) VALUES ($1,$2,$3,'bulk_oil',$4,$5,$6,$7,$7,$8)`,
        [w.id, i.companyId, site.district_id, season, d.cultivar, capL.toFixed(3), o0.toFixed(3), i.now]);
      cur = { o0: String(o0), rem: String(o0) };
    }
    const o0 = Number(cur.o0); const rem = Number(cur.rem);
    if (i.liters > rem + 1e-9) throw blockedError('NPC_OFFER_EXHAUSTED', `Riserva NPC di sfuso residua ${rem.toFixed(0)} L (IBC interi)`);
    // lotto consegnato: analisi deterministica dal seed del mondo e dall'ordinale dell'acquisto nell'annata
    const seed = (await one<{ seed: string }>(tx, 'SELECT seed FROM worlds WHERE id = $1', [w.id])).seed;
    const nPrev = (await one<{ n: string }>(tx, `SELECT count(*)::text AS n FROM alpha_npc_trades WHERE company_id = $1 AND product = 'bulk_oil' AND side = 'buy' AND season_no = $2`, [i.companyId, season])).n;
    // stessa chiave per preventivo e conferma: analisi identica fra le due fasi
    const a = generateOilLot(w.reg, { lotKey: `${seed}:npc-bulk:${i.companyId}:${season}:${nPrev}`, cultivar: d.cultivar, health: 1, freshDecayPerH: w.reg.param<number>('agriculture.harvest.fresh_decay_real_h'), damageMultiplier: 1, waitingH: 0, millCondition: 1, maturity: 'optimal' });
    const Q = oilQuality(w.reg, a);
    const bp = bulkOilPrice(w.reg, d.cultivar, Q.q); if (!bp) throw blockedError('NO_REFERENCE_PRICE', `Ancora dello sfuso assente per ${d.cultivar}`);
    const goods = npcSupplyTotal(w.reg, 'bulk_oil', bp.pBaseEurL, o0, rem, i.liters);
    // collocazione negli inox compatibili (vuoti o stessa cultivar e annata, non blend)
    const tanks = await many<{ id: string; foreign: string }>(tx, `SELECT s.id, (SELECT count(*) FROM inventory_lots l WHERE l.location_id = s.id AND l.status = 'available' AND l.quantity > 0
        AND (l.cultivar_code IS DISTINCT FROM $2 OR l.harvest_season IS DISTINCT FROM $3 OR coalesce((l.attributes->>'blend')::boolean, false)))::text AS foreign
      FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE a.site_id = $1 AND s.type = 'inox_tank' AND a.status = 'active' ORDER BY a.acquired_at, a.id FOR UPDATE OF s`, [site.id, d.cultivar, season]);
    const plan: Array<{ loc: string; l: Decimal }> = []; let rest = D(i.liters);
    for (const t of tanks) { if (rest.lte(0) || t.foreign !== '0') continue; const free = await freeCapacity(tx, t.id); if (free.lte(1e-6)) continue; const l = free.lt(rest) ? free : rest; plan.push({ loc: t.id, l }); rest = rest.minus(l); }
    const blocked = rest.gt(1e-6) ? `Capienza inox compatibile insufficiente: mancano ${rest.toFixed(0)} L` : null;
    const quote = { cultivar: d.cultivar, liters: i.liters, quality: Math.round(Q.q * 100) / 100, cls: Q.cls, pBaseEurL: bp.pBaseEurL.toFixed(4), goodsEur: toMoneyString(goods), avgEurL: goods.div(i.liters).toFixed(4), reserveO0L: o0, reserveRemainingL: rem, capacityL: Math.round(capL), blocked,
      rules: ['IBC interi da 1.000 L travasati al ritiro negli inox della sede; trasporto locale a carico del compratore non dovuto (ritiro nel distretto, IBC restituito subito).', 'Prezzo ≥ Pbase (DEC-242) alla qualità consegnata; riserva dal tetto distrettuale condiviso col fresco.', 'Merce NPC non rivendibile agli NPC senza trasformazione; nessun blend NPC acquistabile.'] };
    if (!i.commit) { await tx.query('ROLLBACK TO SAVEPOINT npc_quote'); return { quote: { ...quote, reserveCreatedOnCommit: true } }; }
    if (blocked) throw blockedError('NO_INOX_SPACE', blocked);
    if (i.expectedTotalEur !== undefined && i.expectedTotalEur !== quote.goodsEur) throw blockedError('QUOTE_CHANGED', `Il totale è cambiato: ${quote.goodsEur} €`);
    const avail = await lockOwnCash(tx, i.companyId);
    if (avail.lt(goods)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità propria insufficiente', { required: quote.goodsEur, available: toMoneyString(avail) });
    const ev = `alpha-npc-buy-bulk:${i.companyId}:${i.idempotencyKey}`; let firstLot = '';
    let valueLeft = goods;
    for (const [k, p] of plan.entries()) {
      const v = k === plan.length - 1 ? valueLeft : goods.times(p.l).div(i.liters).toDecimalPlaces(4); valueLeft = valueLeft.minus(v);
      const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'OIL',$4,'l',$5,$6,$7,$8,0,$8,$9,$10,$11) RETURNING id`, [w.id, i.companyId, p.loc, Q.cls, p.l.toFixed(6), v.toString(), Q.q.toFixed(4), i.now, d.cultivar, season,
        JSON.stringify({ analysis: a, cls: Q.cls, mode: 'inox_ordinary', origin: 'npc_purchase', alphaNpc: true, container: 'IBC NPC travasato al ritiro' })]);
      if (!firstLot) firstLot = lot.id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [w.id, i.companyId, ev, lot.id, p.l.toFixed(6), v.toString(), Q.q.toFixed(4), i.now]);
    }
    await postEntry(tx, { companyId: i.companyId, eventId: ev, postingKey: 'purchase', effectiveAt: i.now, description: `ALPHA — acquisto NPC sperimentale di sfuso ${i.liters} L ${d.cultivar} (DEC-256)`,
      lines: [{ accountCode: INVENTORY_ACCOUNT, debit: quote.goodsEur }, { accountCode: '1000', credit: quote.goodsEur }] });
    await tx.query(`UPDATE alpha_npc_offer_pools SET remaining_kg = remaining_kg - $4 WHERE company_id = $1 AND district_id = $2 AND product = 'bulk_oil' AND season_no = $3`, [i.companyId, site.district_id, season, String(i.liters)]);
    await tx.query(`INSERT INTO alpha_npc_trades(world_id, company_id, side, product, district_id, season_no, cultivar, lot_id, quantity, unit, pbase_eur, goods_eur, idempotency_key, created_at, detail) VALUES ($1,$2,'buy','bulk_oil',$3,$4,$5,$6,$7,'l',$8,$9,$10,$11,$12)`,
      [w.id, i.companyId, site.district_id, season, d.cultivar, firstLot, String(i.liters), bp.pBaseEurL.toFixed(6), quote.goodsEur, i.idempotencyKey, i.now, JSON.stringify({ quality: quote.quality, cls: Q.cls, dec: 'DEC-256' })]);
    return { replay: false, lotId: firstLot, goodsEur: quote.goodsEur, quote };
  });
}
