import { randomUUID } from 'node:crypto';
import {
  TABLE_ELIGIBLE_CALIBRES, advanceFor, cultivarTraits, cultivars, decayPerHour, farmerNetwork, harvestMethods, starterKit, tradeCredit,
} from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, calibreMassShares, roundCent, roundQty, seasonAt, toMoneyString, uniform, uniformBetween, type Decimal } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { loadWorldCtx, lockAvailableCash, releaseReservation, reserveCash } from './context';
import { locationUsageKg } from './inventory';
import { postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';

/**
 * v3.5.1 §6 — rete di agricoltori NPC, conferimenti del sabato e credito commerciale.
 * - Agricoltori persistenti per regione, produzione finita per annata generata una volta (deterministica):
 *   nessuna rigenerazione per refresh o per nuovo acquirente.
 * - Convocazione per categoria intera: mensa, olio o entrambe; mai singoli calibri o frazioni. Vincolo
 *   univoco (agricoltore, annata, categoria): al massimo un acquirente per categoria, quindi due distinti.
 * - Il compratore di mensa paga al prezzo mensa i soli calibri idonei; il sottocrivello è della categoria
 *   olio (dell'acquirente olio, se c'è; altrimenti resta all'agricoltore). Prezzi congelati alla convocazione.
 * - Consegna in stabilimento il sabato, nessun trasporto in entrata a carico del compratore.
 * - Anticipo alla consegna, saldo automatico mercoledì o giovedì (anche offline); debito verso fornitori
 *   (2000) senza nuovi costi o ricavi al saldo; scaduti persistenti con penalità di affidabilità una volta.
 * - Plafond: nessun credito illimitato; si riserva anche l'esposizione delle convocazioni non fatturate.
 */
const DAY = 86_400_000;
const HOUR = 3_600_000;

interface FarmerRow { id: string; world_id: string; region_id: string; seq: number; name: string; hectares: string; cultivar_code: string; harvest_method: string }
interface SeasonRow { farmer_id: string; season_no: number; table_kg: string; oil_kg: string; table_quality: string; oil_quality: string; calibre_shares: Record<string, number> }

const eligibleShare = (shares: Record<string, number>) => Object.entries(shares).reduce((a, [c, v]) => a + (TABLE_ELIGIBLE_CALIBRES.includes(c) ? v : 0), 0);

/** Agricoltori della regione (creati una volta per mondo). */
export async function ensureFarmers(tx: Tx, worldId: string) {
  const regions = await many<{ id: string; code: string }>(tx,
    `SELECT r.id, r.code FROM world_regions wr JOIN regions r ON r.id = wr.region_id WHERE wr.world_id = $1 AND wr.enabled`, [worldId]);
  for (const r of regions) {
    const n = await one<{ n: number }>(tx, 'SELECT count(*)::int AS n FROM farmer_npcs WHERE world_id = $1 AND region_id = $2', [worldId, r.id]);
    for (let seq = n.n; seq < farmerNetwork.perRegion; seq++) {
      const key = `farmer:${worldId}:${r.code}:${seq}`;
      const bands = farmerNetwork.sizeBands;
      const total = bands.reduce((a, b) => a + b[2], 0);
      let u = uniform(`${key}:size`) * total; let band = bands[0]!;
      for (const b of bands) { if (u < b[2]) { band = b; break; } u -= b[2]; }
      const ha = Math.round(uniformBetween(`${key}:ha`, band[0], band[1]) * 100) / 100;
      const regional = starterKit.cultivarByRegion[r.code];
      const pool = cultivars.filter((c) => c.code === regional || uniform(`${key}:cv:${c.code}`) < 0.15).map((c) => c.code);
      const cultivar = pool[Math.floor(uniform(`${key}:cv`) * pool.length)] ?? regional ?? cultivars[0]!.code;
      const method = ha > farmerNetwork.mechanicalFromHa ? 'mechanical' : uniform(`${key}:m`) < 0.5 ? 'manual' : 'assisted';
      const name = farmerNetwork.names[(seq + r.code.length) % farmerNetwork.names.length]!;
      await tx.query(`INSERT INTO farmer_npcs(id, world_id, region_id, seq, name, hectares, cultivar_code, harvest_method) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (world_id, region_id, seq) DO NOTHING`, [randomUUID(), worldId, r.id, seq, `${name} (${seq + 1})`, ha, cultivar, method]);
    }
  }
}

/** Produzione dell'annata (finita, generata una volta). */
export async function ensureFarmerSeason(tx: Tx, f: FarmerRow, season: number): Promise<SeasonRow> {
  const ex = await maybeOne<SeasonRow>(tx, 'SELECT * FROM farmer_seasons WHERE farmer_id = $1 AND season_no = $2', [f.id, season]);
  if (ex) return ex;
  const key = `farmer:${f.id}:${season}`;
  const cv = cultivars.find((c) => c.code === f.cultivar_code)!;
  const traits = cultivarTraits[f.cultivar_code]!;
  const [lo, hi] = farmerNetwork.yieldRange.map(Number) as [number, number];
  const kg = roundQty(Number(f.hectares) * cv.yieldKgHa * uniformBetween(`${key}:y`, lo, hi));
  const method = harvestMethods.find((m) => m.code === f.harvest_method) ?? harvestMethods[0]!;
  const tableQuality = Math.max(1, Math.min(100, traits.qualityTable + method.tableQualityDelta - uniformBetween(`${key}:qt`, 0, 10)));
  const oilQuality = Math.max(1, Math.min(100, traits.qualityOil + method.oilQualityDelta - uniformBetween(`${key}:qo`, 0, 8)));
  const table = traits.tableSuitable === true && tableQuality >= 50;
  const tableKg = table ? roundQty(kg * Number(farmerNetwork.tableShare)) : 0;
  const shares = calibreMassShares(Number(cv.meanFruitWeightG) * uniformBetween(`${key}:w`, 0.9, 1.1), Number(traits.fruitWeightSigma));
  await tx.query(`INSERT INTO farmer_seasons(farmer_id, season_no, table_kg, oil_kg, table_quality, oil_quality, calibre_shares) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT DO NOTHING`, [f.id, season, tableKg, roundQty(kg - tableKg), tableQuality.toFixed(2), oilQuality.toFixed(2), JSON.stringify(shares)]);
  return one<SeasonRow>(tx, 'SELECT * FROM farmer_seasons WHERE farmer_id = $1 AND season_no = $2', [f.id, season]);
}

/** Kg attesi per categoria: mensa = calibri idonei; olio = olio + sottocrivello (di chi compra l'olio). */
export function categoryKg(s: SeasonRow) {
  const share = eligibleShare(s.calibre_shares);
  const table = roundQty(Number(s.table_kg) * share);
  return { table, oil: roundQty(Number(s.oil_kg) + Number(s.table_kg) - table), undersize: roundQty(Number(s.table_kg) - table), eligibleShare: share };
}

async function quote(q: Queryable, worldId: string, category: 'table' | 'oil', at: Date) {
  const r = await maybeOne<{ price: string }>(q, `SELECT price FROM official_olive_prices WHERE world_id = $1 AND category_code = $2 AND quote_time <= $3
    ORDER BY quote_time DESC LIMIT 1`, [worldId, category, at]);
  if (!r) throw new DomainError('QUOTE_EXPIRED', 'Nessuna quotazione disponibile: riprova dopo il prossimo aggiornamento dei prezzi');
  return D(r.price);
}

async function reliabilityOf(q: Queryable, companyId: string) {
  return Number((await one<{ r: string }>(q, 'SELECT commercial_reliability AS r FROM companies WHERE id = $1', [companyId])).r);
}

/** Plafond ed esposizione (B): nessun credito illimitato; contano debiti aperti e convocazioni non fatturate. */
export async function creditPosition(q: Queryable, companyId: string) {
  const cash = await one<{ available: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations WHERE company_id = $1 AND state = 'active'),0))::text AS available
    FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId]);
  const stock = await one<{ v: string }>(q, `SELECT coalesce(sum(balance),0)::text AS v FROM accounts WHERE company_id = $1 AND code IN ('1200','1210','1220','1230')`, [companyId]);
  const payables = await one<{ v: string }>(q, `SELECT coalesce(sum(amount - paid),0)::text AS v FROM supplier_payables WHERE company_id = $1 AND status <> 'paid'`, [companyId]);
  const pending = await one<{ v: string }>(q, `SELECT coalesce(sum(expected_kg * price * (1 - advance_share)),0)::text AS v FROM conferment_bookings
    WHERE company_id = $1 AND status = 'booked'`, [companyId]);
  const base = D(cash.available).plus(stock.v).minus(payables.v);
  const limit = roundCent(D(tradeCredit.creditLimitShare).times(base.gt(0) ? base : 0));
  const exposure = roundCent(D(payables.v).plus(pending.v));
  return { limit, exposure, available: limit.minus(exposure), openPayables: roundCent(D(payables.v)), reliability: await reliabilityOf(q, companyId) };
}

/** Elenco degli agricoltori delle regioni dei propri stabilimenti, con disponibilità delle categorie. */
export async function listFarmers(tx: Tx, worldId: string, companyId: string, at: Date) {
  await ensureFarmers(tx, worldId);
  const ctx = await loadWorldCtx(tx, worldId);
  const season = Math.max(1, seasonAt(ctx.epoch, at).seasonNo);
  const farmers = await many<FarmerRow & { region_name: string }>(tx, `SELECT f.*, r.name AS region_name FROM farmer_npcs f JOIN regions r ON r.id = f.region_id
    WHERE f.world_id = $1 AND f.region_id IN (SELECT region_id FROM facilities WHERE company_id = $2 UNION SELECT headquarters_region_id FROM companies WHERE id = $2)
    ORDER BY r.name, f.seq`, [worldId, companyId]);
  const bookings = await many<{ farmer_id: string; category: string; company_id: string; status: string }>(tx,
    `SELECT farmer_id, category, company_id, status FROM conferment_bookings WHERE season_no = $1 AND farmer_id = ANY($2::uuid[]) AND status <> 'cancelled'`,
    [season, farmers.map((f) => f.id)]);
  let tableP: Decimal | null = null; let oilP: Decimal | null = null;
  try { tableP = await quote(tx, worldId, 'table', at); oilP = await quote(tx, worldId, 'oil', at); } catch { /* prezzi non ancora pubblicati */ }
  const out = [];
  for (const f of farmers) {
    const s = await ensureFarmerSeason(tx, f, season);
    const k = categoryKg(s);
    const slot = (cat: string) => {
      const b = bookings.find((x) => x.farmer_id === f.id && x.category === cat);
      return b ? (b.company_id === companyId ? (b.status === 'delivered' ? 'delivered_mine' : 'mine') : 'taken') : 'free';
    };
    out.push({ id: f.id, name: f.name, region: f.region_name, hectares: Number(f.hectares), cultivarCode: f.cultivar_code,
      cultivarName: cultivars.find((c) => c.code === f.cultivar_code)?.name ?? f.cultivar_code, harvestMethod: harvestMethods.find((m) => m.code === f.harvest_method)?.name ?? f.harvest_method,
      tableQuality: Number(Number(s.table_quality).toFixed(0)), oilQuality: Number(Number(s.oil_quality).toFixed(0)),
      tableKg: k.table, oilKg: k.oil, undersizeKg: k.undersize, eligibleShare: Number(k.eligibleShare.toFixed(4)),
      table: { slot: k.table > 0 ? slot('table') : 'none', estimate: tableP ? toMoneyString(roundCent(tableP.times(k.table))) : null },
      oil: { slot: slot('oil'), estimate: oilP ? toMoneyString(roundCent(oilP.times(k.oil))) : null } });
  }
  const credit = await creditPosition(tx, companyId);
  const start = ctx.epoch.getTime() + (season - 1) * 7 * DAY;
  return { season, deliveryAt: new Date(start + farmerNetwork.deliveryDay * DAY + farmerNetwork.deliveryHour * HOUR).toISOString(),
    prices: { table: tableP?.toFixed(2) ?? null, oil: oilP?.toFixed(2) ?? null },
    credit: { limit: toMoneyString(credit.limit), exposure: toMoneyString(credit.exposure), available: toMoneyString(credit.available), reliability: credit.reliability,
      standardAdvance: advanceFor(credit.reliability) },
    farmers: out };
}

/**
 * Convocazione atomica di una o due categorie intere. Prezzo congelato; anticipo riservato in cassa;
 * plafond verificato sul residuo; spazio di magazzino verificato prima della convocazione.
 */
export async function bookFarmer(tx: Tx, i: { worldId: string; companyId: string; farmerId: string; facilityId: string; categories: 'table' | 'oil' | 'both';
  terms: 'immediate' | 'credit'; at: Date }) {
  const f = await maybeOne<FarmerRow>(tx, 'SELECT * FROM farmer_npcs WHERE id = $1 AND world_id = $2', [i.farmerId, i.worldId]);
  if (!f) throw new DomainError('NOT_FOUND', 'Agricoltore inesistente');
  const fac = await maybeOne<{ id: string; status: string; region_id: string }>(tx, 'SELECT id, status, region_id FROM facilities WHERE id = $1 AND company_id = $2', [i.facilityId, i.companyId]);
  if (!fac) throw new DomainError('NOT_FOUND', 'Stabilimento inesistente');
  if (fac.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Lo stabilimento deve essere operativo per ricevere le olive');
  const ctx = await loadWorldCtx(tx, i.worldId);
  const pos = seasonAt(ctx.epoch, i.at);
  const season = Math.max(1, pos.seasonNo);
  const start = ctx.epoch.getTime() + (season - 1) * 7 * DAY;
  const deliverAt = new Date(Math.max(i.at.getTime(), start + farmerNetwork.deliveryDay * DAY + farmerNetwork.deliveryHour * HOUR));
  if (pos.dayFraction >= 6) throw new DomainError('INVALID_SEASON', 'La raccolta dell’annata è finita: gli agricoltori conferiscono il sabato');
  const s = await ensureFarmerSeason(tx, f, season);
  const k = categoryKg(s);
  const cats: Array<'table' | 'oil'> = i.categories === 'both' ? ['table', 'oil'] : [i.categories];
  if (cats.includes('table') && k.table <= 0) throw new DomainError('VALIDATION_ERROR', 'Questo agricoltore non ha olive idonee alla mensa in quest’annata');
  const reliability = await reliabilityOf(tx, i.companyId);
  const advance = i.terms === 'immediate' ? 1 : advanceFor(reliability);
  const balanceDays = advance >= 0.5 ? tradeCredit.wednesdayDays : tradeCredit.thursdayDays;
  const wh = await one<{ id: string; capacity: string }>(tx, `SELECT id, capacity FROM storage_locations WHERE facility_id = $1 AND type = 'facility_warehouse' FOR UPDATE`, [fac.id]);
  const incoming = await one<{ kg: string }>(tx, `SELECT coalesce(sum(expected_kg),0)::text AS kg FROM conferment_bookings WHERE facility_id = $1 AND status = 'booked'`, [fac.id]);
  const kgTotal = cats.reduce((a, c) => a + (c === 'table' ? k.table : k.oil), 0);
  const free = Number(wh.capacity) - (await locationUsageKg(tx, wh.id)) - Number(incoming.kg);
  if (kgTotal > free + 1e-6) throw new DomainError('NO_CAPACITY', `Spazio insufficiente nel magazzino per il conferimento: servono ${Math.round(kgTotal)} kg, liberi ${Math.max(0, Math.round(free))} kg`);
  let advanceTotal = D(0); let creditTotal = D(0);
  const rows: Array<{ id: string; category: string; kg: number; price: Decimal }> = [];
  for (const c of cats) {
    const price = await quote(tx, i.worldId, c, i.at);
    const kg = c === 'table' ? k.table : k.oil;
    const est = roundCent(price.times(kg));
    advanceTotal = advanceTotal.plus(roundCent(est.times(advance)));
    creditTotal = creditTotal.plus(est.minus(roundCent(est.times(advance))));
    rows.push({ id: randomUUID(), category: c, kg, price });
  }
  if (creditTotal.gt(0)) {
    const pos2 = await creditPosition(tx, i.companyId);
    if (creditTotal.gt(pos2.available)) {
      throw new DomainError('INSUFFICIENT_FUNDS', `Plafond commerciale insufficiente: servono € ${creditTotal.toFixed(2)} di credito, disponibili € ${pos2.available.toFixed(2)}`,
        { limit: pos2.limit.toFixed(2), exposure: pos2.exposure.toFixed(2) });
    }
  }
  for (const r of rows) {
    await tx.query(`INSERT INTO conferment_bookings(id, world_id, company_id, facility_id, farmer_id, season_no, category, price, expected_kg, advance_share, balance_days,
      deliver_at, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'booked',$13)`,
      [r.id, i.worldId, i.companyId, fac.id, f.id, season, r.category, r.price.toFixed(4), r.kg, advance.toFixed(4), balanceDays, deliverAt, i.at])
      .catch((e: { code?: string }) => {
        if (e.code === '23505') throw new DomainError('RESOURCE_BUSY', `La categoria ${r.category === 'table' ? 'mensa' : 'olio'} di questo agricoltore è già convocata da un altro acquirente`);
        throw e;
      });
    await reserveCash(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'conferment', sourceId: r.id,
      amount: roundCent(r.price.times(r.kg).times(advance)) });
  }
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'FARMER_BOOKED', aggregateType: 'farmer', aggregateId: f.id,
    payload: { categories: cats, advance: toMoneyString(advanceTotal), credit: toMoneyString(creditTotal) }, actor: `company:${i.companyId}` });
  return { bookingIds: rows.map((r) => r.id), deliverAt: deliverAt.toISOString(), advanceShare: advance, advance: toMoneyString(advanceTotal),
    credit: toMoneyString(creditTotal), balanceDays, kg: rows.map((r) => ({ category: r.category, kg: r.kg, price: r.price.toFixed(2) })) };
}

/** Annulla una convocazione non ancora consegnata (slot e cassa liberati, tracciato). */
export async function cancelBooking(tx: Tx, i: { companyId: string; bookingId: string }) {
  const b = await maybeOne<{ id: string; status: string }>(tx, 'SELECT id, status FROM conferment_bookings WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.bookingId, i.companyId]);
  if (!b) throw new DomainError('NOT_FOUND', 'Convocazione inesistente');
  if (b.status !== 'booked') throw new DomainError('RESOURCE_BUSY', 'Le olive sono già state consegnate');
  await tx.query(`UPDATE conferment_bookings SET status = 'cancelled' WHERE id = $1`, [b.id]);
  await releaseReservation(tx, i.companyId, 'conferment', b.id);
  return { cancelled: true };
}

/** Consegna del sabato: pesatura, lotto in magazzino, fattura, anticipo e debito verso il fornitore. */
async function deliver(tx: Tx, b: { id: string; world_id: string; company_id: string; facility_id: string; farmer_id: string; season_no: number; category: 'table' | 'oil';
  price: string; advance_share: string; balance_days: number; deliver_at: Date }, at: Date) {
  const f = await one<FarmerRow>(tx, 'SELECT * FROM farmer_npcs WHERE id = $1', [b.farmer_id]);
  const s = await ensureFarmerSeason(tx, f, b.season_no);
  const k = categoryKg(s);
  const kg = b.category === 'table' ? k.table : k.oil;
  const invoice = roundCent(D(b.price).times(kg));
  const advance = roundCent(invoice.times(b.advance_share));
  const credit = invoice.minus(advance);
  const wh = await one<{ id: string; region_id: string }>(tx, `SELECT s.id, f.region_id FROM storage_locations s JOIN facilities f ON f.id = s.facility_id
    WHERE s.facility_id = $1 AND s.type = 'facility_warehouse'`, [b.facility_id]);
  const tq = Number(s.table_quality); const oq = Number(s.oil_quality);
  // Mensa: lotto da crivellare con i soli calibri idonei; olio: lotto da olio (olio + sottocrivello).
  const elig = Object.fromEntries(Object.entries(s.calibre_shares).filter(([c]) => TABLE_ELIGIBLE_CALIBRES.includes(c)).map(([c, v]) => [c, v / Math.max(1e-9, k.eligibleShare)]));
  const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
      last_quality_at, decay_per_hour, attributes, origin_region_id, cultivar_code, harvest_season, produced_at)
    VALUES ($1,$2,$3,'olive_fresh',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$13,$8) RETURNING id`,
    [b.world_id, b.company_id, wh.id, b.category === 'table' ? null : 'oil', kg, toMoneyString(invoice), b.category === 'table' ? tq : oq, at, decayPerHour.freshOrdinary,
      JSON.stringify({ origin: 'conferimento', farmerId: f.id, farmer: f.name, method: f.harvest_method, tableQuality: tq, oilQuality: oq,
        ...(b.category === 'table' ? { calibreShares: elig, destination: 'table' } : { destination: 'oil' }) }), wh.region_id, f.cultivar_code, b.season_no]);
  const eventId = `conferment:${b.id}`;
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
    VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [b.world_id, b.company_id, eventId, lot.id, kg, toMoneyString(invoice), b.category === 'table' ? tq : oq, at]);
  await releaseReservation(tx, b.company_id, 'conferment', b.id);
  const lines = [{ accountCode: '1200', debit: toMoneyString(invoice) }] as Array<{ accountCode: string; debit?: string; credit?: string }>;
  if (advance.gt(0)) lines.push({ accountCode: '1000', credit: toMoneyString(advance) });
  if (credit.gt(0)) lines.push({ accountCode: '2000', credit: toMoneyString(credit) });
  if (invoice.gt(0)) {
    await postEntry(tx, { companyId: b.company_id, eventId, postingKey: 'conferment', effectiveAt: at,
      description: `Conferimento ${f.name}: ${kg} kg ${b.category === 'table' ? 'mensa' : 'olio'} a € ${D(b.price).toFixed(2)}`, lines: lines as never });
  }
  await tx.query(`UPDATE conferment_bookings SET status = 'delivered', delivered_kg = $2, invoice_amount = $3, lot_id = $4 WHERE id = $1`, [b.id, kg, toMoneyString(invoice), lot.id]);
  if (credit.gt(0)) {
    const sat = new Date(b.deliver_at); sat.setUTCHours(farmerNetwork.deliveryHour, 0, 0, 0);
    const due = new Date(sat.getTime() + b.balance_days * DAY);
    await tx.query(`INSERT INTO supplier_payables(id, world_id, company_id, booking_id, amount, due_at, status, created_at) VALUES ($1,$2,$3,$4,$5,$6,'open',$7)`,
      [randomUUID(), b.world_id, b.company_id, b.id, toMoneyString(credit), due, at]);
  }
  await notify(tx, { worldId: b.world_id, companyId: b.company_id, type: 'CONFERMENT_DELIVERED',
    message: `${f.name} ha consegnato ${Math.round(kg).toLocaleString('it-IT')} kg (${b.category === 'table' ? 'mensa, da crivellare' : 'olio'}): fattura € ${invoice.toFixed(2)}, anticipo € ${advance.toFixed(2)}` });
}

/** Saldo automatico alla scadenza (anche offline); scaduto persistente se manca cassa. */
async function settle(tx: Tx, p: { id: string; world_id: string; company_id: string; amount: string; paid: string; status: string; penalized: boolean }, at: Date) {
  const left = D(p.amount).minus(p.paid);
  const cash = await lockAvailableCash(tx, p.company_id);
  if (cash.gte(left)) {
    await postEntry(tx, { companyId: p.company_id, eventId: `payable:${p.id}`, postingKey: 'supplier_payment', effectiveAt: at, description: 'Saldo conferimento agricolo',
      lines: [{ accountCode: '2000', debit: toMoneyString(left) }, { accountCode: '1000', credit: toMoneyString(left) }] });
    await tx.query(`UPDATE supplier_payables SET paid = amount, status = 'paid', paid_at = $2 WHERE id = $1`, [p.id, at]);
    if (p.status === 'open') await tx.query(`UPDATE companies SET commercial_reliability = LEAST(100, commercial_reliability + $2) WHERE id = $1`, [p.company_id, tradeCredit.onTimeBonus]);
    return;
  }
  if (!p.penalized) {
    await tx.query(`UPDATE supplier_payables SET status = 'overdue', penalized = true WHERE id = $1`, [p.id]);
    await tx.query(`UPDATE companies SET commercial_reliability = GREATEST(0, commercial_reliability - $2) WHERE id = $1`, [p.company_id, tradeCredit.overduePenalty]);
    await notify(tx, { worldId: p.world_id, companyId: p.company_id, type: 'PAYABLE_OVERDUE',
      message: `Saldo di € ${left.toFixed(2)} a un agricoltore scaduto per cassa insufficiente: affidabilità commerciale −${tradeCredit.overduePenalty}. Si ritenta ogni ora.` });
  }
}

/** Ogni ora: consegne dovute e saldi in scadenza (idempotente, per stato). */
export async function processConferments(tx: Tx, worldId: string, at: Date) {
  const due = await many<Parameters<typeof deliver>[1]>(tx, `SELECT id, world_id, company_id, facility_id, farmer_id, season_no, category, price, advance_share, balance_days, deliver_at
    FROM conferment_bookings WHERE world_id = $1 AND status = 'booked' AND deliver_at <= $2 ORDER BY deliver_at, id FOR UPDATE SKIP LOCKED`, [worldId, at]);
  for (const b of due) await deliver(tx, b, at);
  const pay = await many<Parameters<typeof settle>[1]>(tx, `SELECT id, world_id, company_id, amount, paid, status, penalized FROM supplier_payables
    WHERE world_id = $1 AND status <> 'paid' AND due_at <= $2 ORDER BY due_at, id FOR UPDATE SKIP LOCKED`, [worldId, at]);
  for (const p of pay) await settle(tx, p, at);
  return due.length + pay.length;
}

/** Pagamento anticipato volontario di un debito verso fornitore. */
export async function payPayable(tx: Tx, i: { companyId: string; payableId: string; at: Date }) {
  const p = await maybeOne<Parameters<typeof settle>[1]>(tx, 'SELECT id, world_id, company_id, amount, paid, status, penalized FROM supplier_payables WHERE id = $1 AND company_id = $2 FOR UPDATE',
    [i.payableId, i.companyId]);
  if (!p) throw new DomainError('NOT_FOUND', 'Debito inesistente');
  if (p.status === 'paid') throw new DomainError('RESOURCE_BUSY', 'Debito già saldato');
  await settle(tx, p, i.at);
  const after = await one<{ status: string }>(tx, 'SELECT status FROM supplier_payables WHERE id = $1', [p.id]);
  if (after.status !== 'paid') throw new DomainError('INSUFFICIENT_FUNDS', 'Cassa insufficiente per il saldo');
  return { paid: true };
}

/** Scadenzario: convocazioni, fatture, debiti e previsione di cassa fino al prossimo sabato. */
export async function confermentSchedule(q: Queryable, companyId: string) {
  const bookings = await many<{ id: string; farmer: string; category: string; status: string; expected_kg: string; delivered_kg: string | null; price: string; advance_share: string;
    deliver_at: Date; invoice_amount: string | null }>(q, `SELECT b.id, f.name AS farmer, b.category, b.status, b.expected_kg, b.delivered_kg, b.price, b.advance_share, b.deliver_at, b.invoice_amount
    FROM conferment_bookings b JOIN farmer_npcs f ON f.id = b.farmer_id WHERE b.company_id = $1 AND b.status <> 'cancelled' ORDER BY b.created_at DESC LIMIT 60`, [companyId]);
  const payables = await many<{ id: string; farmer: string; amount: string; paid: string; due_at: Date; status: string }>(q,
    `SELECT p.id, f.name AS farmer, p.amount, p.paid, p.due_at, p.status FROM supplier_payables p JOIN conferment_bookings b ON b.id = p.booking_id
     JOIN farmer_npcs f ON f.id = b.farmer_id WHERE p.company_id = $1 ORDER BY p.due_at DESC LIMIT 60`, [companyId]);
  return {
    bookings: bookings.map((b) => ({ id: b.id, farmer: b.farmer, category: b.category, status: b.status, expectedKg: Number(b.expected_kg),
      deliveredKg: b.delivered_kg ? Number(b.delivered_kg) : null, price: D(b.price).toFixed(2), advanceShare: Number(b.advance_share), deliverAt: new Date(b.deliver_at).toISOString(),
      invoice: b.invoice_amount, estimate: roundCent(D(b.price).times(b.expected_kg)).toFixed(2) })),
    payables: payables.map((p) => ({ id: p.id, farmer: p.farmer, amount: D(p.amount).toFixed(2), residual: D(p.amount).minus(p.paid).toFixed(2), dueAt: new Date(p.due_at).toISOString(), status: p.status })),
  };
}
