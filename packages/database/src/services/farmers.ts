import { randomUUID } from 'node:crypto';
import {
  TABLE_ELIGIBLE_CALIBRES, activeCultivars, advanceFor, regionCultivars, cultivarRules, cultivarTraits, cultivars, decayPerHour, farmerNetwork, harvestMethods, processes, starterKit, tradeCredit, logistics,
} from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, palletCapacityOf, regionDistanceKm, shipmentQuote, calibreMassShares, roundCent, roundQty, seasonAt, toMoneyString, uniform, uniformBetween, type Decimal } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds, loadWorldCtx, lockAvailableCash, overdraftLimit, releaseReservation, reserveCash } from './context';
import { freshDecayPerHour, locationUsageKg } from './inventory';
import { allocateLand } from './land-reserve';
import { postEntry } from './ledger';
import { dispatchShipment } from './shipments';
import { notify, writeOutbox } from './outbox';

/**
 * v3.5.1 §6 — rete di agricoltori NPC, conferimenti del sabato e credito commerciale.
 * v3.5.3 consolidato §1 — rete PERSONALE esclusiva e persistente: ogni agricoltore appartiene al più a una rete
 * (owner_company_id), nessuna corsa con altri giocatori; la rete si espande con la ricerca fornitori, senza limite artificiale;
 * la superficie degli agricoltori viene dalla riserva fisica della regione (nessuna massa duplicata).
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

interface FarmerRow { id: string; world_id: string; region_id: string; seq: number; name: string; hectares: string; cultivar_code: string; harvest_method: string; owner_company_id: string | null }
interface SeasonRow { farmer_id: string; season_no: number; table_kg: string; oil_kg: string; table_quality: string; oil_quality: string; calibre_shares: Record<string, number> }

const eligibleShare = (shares: Record<string, number>) => Object.entries(shares).reduce((a, [c, v]) => a + (TABLE_ELIGIBLE_CALIBRES.includes(c) ? v : 0), 0);

/** Agricoltori della regione (creati una volta per mondo). */
export async function ensureFarmers(tx: Tx, worldId: string) {
  const regions = await many<{ id: string; code: string }>(tx,
    `SELECT r.id, r.code FROM world_regions wr JOIN regions r ON r.id = wr.region_id WHERE wr.world_id = $1 AND wr.enabled`, [worldId]);
  for (const r of regions) {
    // v3.5.3 §8: gli agricoltori con cultivar legacy (Chemlali) non producono più; la rete si reintegra con nuovi nominativi.
    const n = await one<{ n: number; next: number }>(tx, `SELECT count(*) FILTER (WHERE cultivar_code <> ALL($3::text[]))::int AS n, coalesce(max(seq) + 1, 0)::int AS next
      FROM farmer_npcs WHERE world_id = $1 AND region_id = $2`, [worldId, r.id, cultivarRules.legacy]);
    for (let seq = n.next, k = n.n; k < farmerNetwork.perRegion; seq++, k++) {
      const key = `farmer:${worldId}:${r.code}:${seq}`;
      const bands = farmerNetwork.sizeBands;
      const total = bands.reduce((a, b) => a + b[2], 0);
      let u = uniform(`${key}:size`) * total; let band = bands[0]!;
      for (const b of bands) { if (u < b[2]) { band = b; break; } u -= b[2]; }
      const ha = Math.round(uniformBetween(`${key}:ha`, band[0], band[1]) * 100) / 100;
      // v3.5.3 consolidato: gli agricoltori coltivano soprattutto le cultivar predominanti della regione.
      const regional = regionCultivars[r.code] ?? [];
      const pool = activeCultivars().filter((c) => regional.includes(c.code) || uniform(`${key}:cv:${c.code}`) < 0.15).map((c) => c.code);
      const cultivar = pool[Math.floor(uniform(`${key}:cv`) * pool.length)] ?? regional[0] ?? activeCultivars()[0]!.code;
      const method = ha > farmerNetwork.mechanicalFromHa ? 'mechanical' : uniform(`${key}:m`) < 0.5 ? 'manual' : 'assisted';
      const name = farmerNetwork.names[(seq + r.code.length) % farmerNetwork.names.length]!;
      const exists = await maybeOne(tx, 'SELECT 1 FROM farmer_npcs WHERE world_id = $1 AND region_id = $2 AND seq = $3', [worldId, r.id, seq]);
      if (exists) continue;
      await allocateLand(tx, { worldId, regionCode: r.code, hectares: ha, to: 'network' }).catch(() => undefined); // regione legacy senza superficie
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

/**
 * v3.5.1 §6.2 — tariffa di classificazione dello stabilimento che riceve: calibratrice propria installata
 * (manodopera × indice salari + altri costi) oppure servizio industriale del contoterzista (mai in campo).
 */
export async function classificationRate(q: Queryable, facilityId: string) {
  const r = await one<{ wage_index: string; own: boolean }>(q, `SELECT r.wage_index, EXISTS (SELECT 1 FROM company_assets a WHERE a.facility_id = f.id
      AND a.asset_code = 'calibrator' AND a.status = 'installed') AS own FROM facilities f JOIN regions r ON r.id = f.region_id WHERE f.id = $1`, [facilityId]);
  const c = processes.calibration;
  return r.own ? { mode: 'own' as const, rate: D(c.labor).times(r.wage_index).div(100).plus(c.other) }
    : { mode: 'contractor' as const, rate: D(c.contractor.pricePerKg) };
}

/**
 * Kg da classificare a carico di questa categoria (decisione del proprietario, 27/11/2026): ogni acquirente
 * paga la classificazione solo di ciò che compra; per l'agricoltore è gratuita e la parte che gli resta non la
 * paga nessuno.
 * - mensa: nulla alla consegna (i calibri idonei si crivellano poi come lavorazione di chi li ha comprati);
 * - olio: il sottocrivello separato dalla massa da mensa (le olive interamente da olio non si classificano).
 * Chi convoca entrambe paga quindi tutta la massa: sottocrivello alla consegna + calibri idonei in crivellatura.
 */
function classificationKgFor(s: SeasonRow, category: 'table' | 'oil') {
  return category === 'table' ? 0 : categoryKg(s).undersize;
}

/**
 * v3.5.3 §1 — genera agricoltori NPC propri della rete dell'azienda in una regione: superficie dalla riserva (allocazione
 * atomica), cultivar soprattutto fra quelle predominanti della regione, deterministici per chiave. Rapporto creato e valido
 * per l'annata.
 */
async function createPersonalFarmers(tx: Tx, i: { worldId: string; companyId: string; regionId: string; regionCode: string; n: number; key: string; season: number; at: Date; origin: 'initial' | 'network' }) {
  const plan: Array<{ ha: number; cultivar: string; method: string; k: string }> = [];
  const bands = farmerNetwork.sizeBands;
  const total = bands.reduce((a, b) => a + b[2], 0);
  for (let j = 0; j < i.n; j++) {
    const k = `${i.key}:${j}`;
    let u = uniform(`${k}:size`) * total; let band = bands[0]!;
    for (const b of bands) { if (u < b[2]) { band = b; break; } u -= b[2]; }
    const ha = Math.round(uniformBetween(`${k}:ha`, band[0], band[1]) * 100) / 100;
    const regional = regionCultivars[i.regionCode] ?? [];
    const pool = activeCultivars().filter((c) => regional.includes(c.code) || uniform(`${k}:cv:${c.code}`) < 0.15).map((c) => c.code);
    const cultivar = pool[Math.floor(uniform(`${k}:cv`) * pool.length)] ?? regional[0] ?? activeCultivars()[0]!.code;
    const method = ha > farmerNetwork.mechanicalFromHa ? 'mechanical' : uniform(`${k}:m`) < 0.5 ? 'manual' : 'assisted';
    plan.push({ ha, cultivar, method, k });
  }
  await allocateLand(tx, { worldId: i.worldId, regionCode: i.regionCode, hectares: Math.round(plan.reduce((a, p) => a + p.ha, 0) * 100) / 100, to: 'network' });
  const next = await one<{ next: number }>(tx, 'SELECT coalesce(max(seq) + 1, 0)::int AS next FROM farmer_npcs WHERE world_id = $1 AND region_id = $2', [i.worldId, i.regionId]);
  const ids: string[] = [];
  for (const [j, p] of plan.entries()) {
    const seq = next.next + j; const id = randomUUID();
    const name = farmerNetwork.names[Math.floor(uniform(`${p.k}:name`) * farmerNetwork.names.length)]!;
    await tx.query(`INSERT INTO farmer_npcs(id, world_id, region_id, seq, name, hectares, cultivar_code, harvest_method, owner_company_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, i.worldId, i.regionId, seq, `${name} (${seq + 1})`, p.ha, p.cultivar, p.method, i.companyId]);
    await tx.query(`INSERT INTO supplier_relationships(company_id, farmer_id, world_id, since_season, renewed_season, origin, created_at)
      VALUES ($1,$2,$3,$4,$4,$5,$6)`, [i.companyId, id, i.worldId, i.season, i.origin, i.at]);
    ids.push(id);
  }
  return ids;
}

/**
 * Rete iniziale (una volta per azienda): agricoltori propri nella regione della sede fino a `personalInitial` (B, 10–20 per una
 * startup). Le aziende esistenti conservano gli agricoltori già propri (migrazione 0024) e ricevono solo quelli mancanti.
 */
export async function ensureRoster(tx: Tx, worldId: string, companyId: string, season: number, at: Date) {
  const c = await one<{ seeded: boolean; region_id: string; code: string }>(tx, `SELECT c.farmer_network_seeded AS seeded, r.id AS region_id, r.code FROM companies c
    JOIN regions r ON r.id = c.headquarters_region_id WHERE c.id = $1 FOR UPDATE OF c`, [companyId]);
  if (c.seeded) return;
  const owned = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM farmer_npcs WHERE owner_company_id = $1 AND cultivar_code <> ALL($2::text[])`, [companyId, cultivarRules.legacy]);
  const missing = farmerNetwork.personalInitial - owned.n;
  if (missing > 0) {
    // Regione senza superficie disponibile (es. regione legacy): nessun agricoltore iniziale, la rete si costruisce altrove.
    await createPersonalFarmers(tx, { worldId, companyId, regionId: c.region_id, regionCode: c.code, n: missing, key: `network:${companyId}:initial`, season, at, origin: 'initial' })
      .catch((e: unknown) => { if (!(e instanceof DomainError && e.code === 'NO_CAPACITY')) throw e; });
  }
  await tx.query('UPDATE companies SET farmer_network_seeded = true, farmer_roster_seeded = true WHERE id = $1', [companyId]);
}

const seasonOf = async (tx: Tx, worldId: string, at: Date) => Math.max(1, seasonAt((await loadWorldCtx(tx, worldId)).epoch, at).seasonNo);

/**
 * v3.5.3 §1 — ricerca fornitori: nuovi agricoltori propri in una regione della sede o di uno stabilimento, a pagamento (B),
 * dalla superficie ancora libera della regione. Nessun limite al numero dei contatti; vincoli di superficie e liquidità.
 */
export async function searchFarmers(tx: Tx, i: { worldId: string; companyId: string; regionCode: string; at: Date }) {
  const season = await seasonOf(tx, i.worldId, i.at);
  await ensureRoster(tx, i.worldId, i.companyId, season, i.at);
  const r = await maybeOne<{ id: string; code: string }>(tx, `SELECT r.id, r.code FROM regions r JOIN worlds w ON w.id = $1 AND w.balance_version_id = r.balance_version_id
    WHERE r.code = $3 AND (r.id IN (SELECT region_id FROM facilities WHERE company_id = $2) OR r.id = (SELECT headquarters_region_id FROM companies WHERE id = $2))`,
    [i.worldId, i.companyId, i.regionCode]);
  if (!r) throw new DomainError('VALIDATION_ERROR', 'La ricerca di agricoltori si fa nelle regioni della sede o dei tuoi stabilimenti');
  const cost = D(farmerNetwork.searchCost);
  await assertFunds(tx, i.companyId, cost);
  const n = await one<{ n: number }>(tx, `SELECT count(*)::int AS n FROM farmer_npcs WHERE owner_company_id = $1`, [i.companyId]);
  const ids = await createPersonalFarmers(tx, { worldId: i.worldId, companyId: i.companyId, regionId: r.id, regionCode: r.code, n: farmerNetwork.searchYield,
    key: `network:${i.companyId}:search:${n.n}`, season, at: i.at, origin: 'network' });
  await postEntry(tx, { companyId: i.companyId, eventId: `farmer-search:${i.companyId}:${n.n}`, postingKey: 'farmer_search', effectiveAt: i.at,
    description: `Ricerca fornitori in ${r.code}: ${ids.length} nuovi agricoltori nella rete`,
    lines: [{ accountCode: '5300', debit: toMoneyString(cost) }, { accountCode: '1000', credit: toMoneyString(cost) }] });
  return { added: ids.length, farmerIds: ids, cost: toMoneyString(cost) };
}

/** Riattiva il rapporto con un agricoltore della propria rete (nessun limite di numero). */
export async function addToRoster(tx: Tx, i: { worldId: string; companyId: string; farmerId: string; at: Date }) {
  const season = await seasonOf(tx, i.worldId, i.at);
  await ensureRoster(tx, i.worldId, i.companyId, season, i.at);
  const f = await maybeOne<{ id: string }>(tx, `SELECT id FROM farmer_npcs WHERE id = $1 AND world_id = $2 AND owner_company_id = $3 AND cultivar_code <> ALL($4::text[])`,
    [i.farmerId, i.worldId, i.companyId, cultivarRules.legacy]);
  if (!f) throw new DomainError('NOT_FOUND', 'Agricoltore non presente nella tua rete: cercane di nuovi con la ricerca fornitori');
  const r = await tx.query(`INSERT INTO supplier_relationships(company_id, farmer_id, world_id, since_season, renewed_season, origin, created_at)
    VALUES ($1,$2,$3,$4,$4,'network',$5) ON CONFLICT DO NOTHING`, [i.companyId, i.farmerId, i.worldId, season, i.at]);
  if (!r.rowCount) throw new DomainError('RESOURCE_BUSY', 'Questo agricoltore è già nella tua rete');
  const size = await one<{ n: number }>(tx, 'SELECT count(*)::int AS n FROM supplier_relationships WHERE company_id = $1', [i.companyId]);
  return { added: true, size: size.n, max: null };
}

/** Lascia un agricoltore: esce dalla rete (torna NPC non accessibile ad altri); le convocazioni già fatte restano valide. */
export async function removeFromRoster(tx: Tx, i: { worldId: string; companyId: string; farmerId: string; at: Date }) {
  await ensureRoster(tx, i.worldId, i.companyId, await seasonOf(tx, i.worldId, i.at), i.at);
  const r = await tx.query('DELETE FROM supplier_relationships WHERE company_id = $1 AND farmer_id = $2', [i.companyId, i.farmerId]);
  if (!r.rowCount) throw new DomainError('NOT_FOUND', 'Agricoltore non presente nella tua rete');
  await tx.query('UPDATE farmer_npcs SET owner_company_id = NULL WHERE id = $1 AND owner_company_id = $2', [i.farmerId, i.companyId]);
  return { removed: true };
}

/** Rinnovo annuo esplicito dei rapporti (nessun obbligo futuro automatico). */
export async function renewRoster(tx: Tx, i: { worldId: string; companyId: string; at: Date }) {
  const season = await seasonOf(tx, i.worldId, i.at);
  await ensureRoster(tx, i.worldId, i.companyId, season, i.at);
  const r = await tx.query('UPDATE supplier_relationships SET renewed_season = $2 WHERE company_id = $1 AND renewed_season < $2', [i.companyId, season]);
  return { renewed: r.rowCount ?? 0, season };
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
  await ensureRoster(tx, worldId, companyId, season, at);
  const rel = await many<{ farmer_id: string; renewed_season: number; since_season: number }>(tx,
    'SELECT farmer_id, renewed_season, since_season FROM supplier_relationships WHERE company_id = $1', [companyId]);
  // v3.5.3 §1: solo la propria rete (più gli agricoltori con convocazioni dell'azienda ancora da chiudere): nessuna visibilità
  // né concorrenza sugli agricoltori di altri giocatori.
  const farmers = await many<FarmerRow & { region_name: string }>(tx, `SELECT f.*, r.name AS region_name FROM farmer_npcs f JOIN regions r ON r.id = f.region_id
    WHERE f.world_id = $1 AND f.cultivar_code <> ALL($3::text[]) AND (f.owner_company_id = $2
      OR f.id IN (SELECT farmer_id FROM conferment_bookings WHERE company_id = $2 AND season_no = $4 AND status <> 'cancelled'))
    ORDER BY r.name, f.seq`, [worldId, companyId, cultivarRules.legacy, season]);
  farmers.sort((a, b) => Number(!rel.some((x) => x.farmer_id === a.id)) - Number(!rel.some((x) => x.farmer_id === b.id)));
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
    const r = rel.find((x) => x.farmer_id === f.id);
    out.push({ roster: r ? { member: true, since: r.since_season, renewed: r.renewed_season >= season } : { member: false, since: null, renewed: false },
      id: f.id, name: f.name, region: f.region_name, hectares: Number(f.hectares), cultivarCode: f.cultivar_code,
      cultivarName: cultivars.find((c) => c.code === f.cultivar_code)?.name ?? f.cultivar_code, harvestMethod: harvestMethods.find((m) => m.code === f.harvest_method)?.name ?? f.harvest_method,
      tableQuality: Number(Number(s.table_quality).toFixed(0)), oilQuality: Number(Number(s.oil_quality).toFixed(0)),
      tableKg: k.table, oilKg: k.oil, undersizeKg: k.undersize, eligibleShare: Number(k.eligibleShare.toFixed(4)),
      table: { slot: k.table > 0 ? slot('table') : 'none', estimate: tableP ? toMoneyString(roundCent(tableP.times(k.table))) : null },
      oil: { slot: slot('oil'), estimate: oilP ? toMoneyString(roundCent(oilP.times(k.oil))) : null } });
  }
  const credit = await creditPosition(tx, companyId);
  const start = ctx.epoch.getTime() + (season - 1) * 7 * DAY;
  return { season, roster: { size: rel.length, max: null, toRenew: rel.filter((x) => x.renewed_season < season).length }, search: { cost: farmerNetwork.searchCost, yield: farmerNetwork.searchYield }, deliveryAt: new Date(start + farmerNetwork.deliveryDay * DAY + farmerNetwork.deliveryHour * HOUR).toISOString(),
    prices: { table: tableP?.toFixed(2) ?? null, oil: oilP?.toFixed(2) ?? null },
    credit: { limit: toMoneyString(credit.limit), exposure: toMoneyString(credit.exposure), available: toMoneyString(credit.available), reliability: credit.reliability,
      standardAdvance: advanceFor(credit.reliability) },
    farmers: out };
}

type BookingInput = { worldId: string; companyId: string; farmerId: string; facilityId: string; categories: 'table' | 'oil' | 'both'; terms: 'immediate' | 'credit'; at: Date };

/**
 * Piano di una convocazione (usato da preventivo e conferma, stesso calcolo): kg e prezzi congelati per
 * categoria, classificazione a carico del primo stabilimento, anticipo, credito, verifiche fisiche.
 */
async function planBooking(tx: Tx, i: BookingInput, extraIncomingKg = 0) {
  const f = await maybeOne<FarmerRow>(tx, 'SELECT * FROM farmer_npcs WHERE id = $1 AND world_id = $2', [i.farmerId, i.worldId]);
  if (!f) throw new DomainError('NOT_FOUND', 'Agricoltore inesistente');
  if (cultivarRules.legacy.includes(f.cultivar_code)) throw new DomainError('RULE_RETIRED', 'Cultivar legacy: questo agricoltore non produce più (v3.5.3)');
  if (f.owner_company_id !== i.companyId) throw new DomainError('NOT_FOUND', 'Agricoltore non presente nella tua rete');
  const fac = await maybeOne<{ id: string; status: string; region_id: string }>(tx, 'SELECT id, status, region_id FROM facilities WHERE id = $1 AND company_id = $2', [i.facilityId, i.companyId]);
  if (!fac) throw new DomainError('NOT_FOUND', 'Stabilimento inesistente');
  if (fac.status !== 'operational') throw new DomainError('RESOURCE_BUSY', 'Lo stabilimento deve essere operativo per ricevere le olive');
  const ctx = await loadWorldCtx(tx, i.worldId);
  const pos = seasonAt(ctx.epoch, i.at);
  const season = Math.max(1, pos.seasonNo);
  await ensureRoster(tx, i.worldId, i.companyId, season, i.at);
  const rel = await maybeOne<{ renewed_season: number }>(tx, 'SELECT renewed_season FROM supplier_relationships WHERE company_id = $1 AND farmer_id = $2', [i.companyId, f.id]);
  if (!rel) throw new DomainError('VALIDATION_ERROR', `${f.name} non è nella tua rete di agricoltori: riattiva il rapporto prima di convocarlo`);
  if (rel.renewed_season < season) throw new DomainError('VALIDATION_ERROR', `Il rapporto con ${f.name} non è ancora rinnovato per l'annata ${season}: rinnova la rosa`);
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
  const free = Number(wh.capacity) - (await locationUsageKg(tx, wh.id)) - Number(incoming.kg) - extraIncomingKg;
  const cls = await classificationRate(tx, fac.id);
  let advanceTotal = D(0); let creditTotal = D(0); let classTotal = D(0);
  const rows: Array<{ id: string; category: 'table' | 'oil'; kg: number; price: Decimal; invoice: Decimal; advance: Decimal; classKg: number; classCost: Decimal }> = [];
  for (const c of cats) {
    const price = await quote(tx, i.worldId, c, i.at);
    const kg = c === 'table' ? k.table : k.oil;
    const invoice = roundCent(price.times(kg));
    const adv = roundCent(invoice.times(advance));
    const classKg = classificationKgFor(s, c);
    const classCost = roundCent(cls.rate.times(classKg));
    advanceTotal = advanceTotal.plus(adv); creditTotal = creditTotal.plus(invoice.minus(adv)); classTotal = classTotal.plus(classCost);
    rows.push({ id: randomUUID(), category: c, kg, price, invoice, advance: adv, classKg, classCost });
  }
  const sat = new Date(deliverAt); sat.setUTCHours(farmerNetwork.deliveryHour, 0, 0, 0);
  return { f, fac, season, deliverAt, dueAt: new Date(sat.getTime() + balanceDays * DAY), advance, balanceDays, rows, kgTotal, freeKg: free,
    advanceTotal, creditTotal, classTotal, classification: cls };
}

/**
 * Previsione di cassa (§6.3) dall'istante attuale fino al sabato successivo all'ultima scadenza nota:
 * cassa disponibile (al netto degli anticipi già riservati), saldi ai fornitori, convocazioni non ancora
 * consegnate (quota a credito alla scadenza), rate dei prestiti e incassi delle fatture emesse (non garantiti).
 */
export async function cashForecast(q: Queryable, worldId: string, companyId: string, at: Date,
  extra: Array<{ at: Date; amount: Decimal; label: string }> = []) {
  const cash = await one<{ v: string }>(q, `SELECT (a.balance - coalesce((SELECT sum(amount) FROM cash_reservations WHERE company_id = $1 AND state = 'active'),0))::text AS v
    FROM accounts a WHERE a.company_id = $1 AND a.code = '1000'`, [companyId]);
  const ctx = await loadWorldCtx(q, worldId);
  const events: Array<{ at: Date; amount: Decimal; label: string; kind: 'out' | 'in' }> = [];
  for (const p of await many<{ due_at: Date; left: string; farmer: string }>(q, `SELECT p.due_at, (p.amount - p.paid)::text AS left, f.name AS farmer FROM supplier_payables p
    JOIN conferment_bookings b ON b.id = p.booking_id JOIN farmer_npcs f ON f.id = b.farmer_id WHERE p.company_id = $1 AND p.status <> 'paid'`, [companyId])) {
    events.push({ at: new Date(Math.max(new Date(p.due_at).getTime(), at.getTime())), amount: D(p.left).neg(), label: `Saldo ${p.farmer}`, kind: 'out' });
  }
  for (const b of await many<{ deliver_at: Date; balance_days: number; credit: string; farmer: string }>(q, `SELECT b.deliver_at, b.balance_days,
      (b.expected_kg * b.price * (1 - b.advance_share))::text AS credit, f.name AS farmer FROM conferment_bookings b JOIN farmer_npcs f ON f.id = b.farmer_id
      WHERE b.company_id = $1 AND b.status = 'booked'`, [companyId])) {
    if (D(b.credit).lte(0)) continue;
    const sat = new Date(b.deliver_at); sat.setUTCHours(farmerNetwork.deliveryHour, 0, 0, 0);
    events.push({ at: new Date(sat.getTime() + b.balance_days * DAY), amount: roundCent(D(b.credit)).neg(), label: `Saldo ${b.farmer} (convocato)`, kind: 'out' });
  }
  for (const r of await many<{ due_at: Date; amount: string }>(q, `SELECT i.due_at, (i.principal_due + i.interest_due)::text AS amount FROM loan_installments i
      JOIN loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND l.status = 'active' AND i.status = 'scheduled'`, [companyId])) {
    events.push({ at: new Date(r.due_at), amount: D(r.amount).neg(), label: 'Rata del prestito', kind: 'out' });
  }
  for (const r of await many<{ due_at: Date; amount: string; debtor_name: string }>(q, `SELECT due_at, amount::text, debtor_name FROM invoices
      WHERE company_id = $1 AND status <> 'paid'`, [companyId])) {
    events.push({ at: new Date(Math.max(new Date(r.due_at).getTime(), at.getTime())), amount: D(r.amount), label: `Incasso ${r.debtor_name}`, kind: 'in' });
  }
  for (const e of extra) events.push({ ...e, kind: e.amount.lt(0) ? 'out' : 'in' });
  // Orizzonte: il sabato successivo (08:00 dell'annata dopo) o oltre l'ultima scadenza nota.
  const seasonStart = (n: number) => ctx.epoch.getTime() + (n - 1) * 7 * DAY;
  const season = Math.max(1, seasonAt(ctx.epoch, at).seasonNo);
  const nextSat = seasonStart(season + 1) + farmerNetwork.deliveryDay * DAY + farmerNetwork.deliveryHour * HOUR;
  const last = Math.max(nextSat, ...events.map((e) => e.at.getTime()));
  const horizon = new Date(Math.min(last, at.getTime() + 21 * DAY));
  const inWindow = events.filter((e) => e.at.getTime() <= horizon.getTime()).sort((a, b) => a.at.getTime() - b.at.getTime());
  let bal = D(cash.v); let min = bal; let minAt = at;
  const points = [{ at: at.toISOString(), balance: toMoneyString(bal), label: 'Oggi', amount: '0.00' }];
  for (const e of inWindow) {
    bal = bal.plus(e.amount);
    if (bal.lt(min)) { min = bal; minAt = e.at; }
    points.push({ at: e.at.toISOString(), balance: toMoneyString(bal), label: e.label, amount: toMoneyString(e.amount) });
  }
  const outflowsOnly = inWindow.filter((e) => e.kind === 'out').reduce((a, e) => a.plus(e.amount), D(cash.v));
  const limit = await overdraftLimit(q, companyId);
  return { start: toMoneyString(D(cash.v)), overdraftLimit: toMoneyString(limit), horizon: horizon.toISOString(), points, min: toMoneyString(min), minAt: minAt.toISOString(),
    /** Senza contare gli incassi (non garantiti). */
    minWithoutReceipts: toMoneyString(outflowsOnly) };
}

/**
 * Preventivo di una o più convocazioni (stesso calcolo della conferma): fattura, anticipo, saldo,
 * classificazione, plafond, spazio, previsione di cassa e avvisi (T36). Gli avvisi non bloccano;
 * bloccano solo i vincoli inderogabili (anticipo senza cassa, plafond, spazio), segnalati in `blocks`.
 */
export async function quoteBookings(tx: Tx, i: { worldId: string; companyId: string; facilityId: string; terms: 'immediate' | 'credit';
  items: Array<{ farmerId: string; categories: 'table' | 'oil' | 'both' }>; at: Date }) {
  const lines = []; const extra: Array<{ at: Date; amount: Decimal; label: string }> = [];
  let incoming = 0; let adv = D(0); let cred = D(0); let cls = D(0); let invoice = D(0); let kg = 0;
  const blocks: string[] = [];
  for (const it of i.items) {
    const p = await planBooking(tx, { ...i, ...it }, incoming);
    incoming += p.kgTotal; kg += p.kgTotal;
    if (p.kgTotal > p.freeKg + 1e-6) blocks.push(`Spazio insufficiente per ${p.f.name}: servono ${Math.round(p.kgTotal)} kg, liberi ${Math.max(0, Math.round(p.freeKg))} kg`);
    adv = adv.plus(p.advanceTotal); cred = cred.plus(p.creditTotal); cls = cls.plus(p.classTotal);
    for (const r of p.rows) invoice = invoice.plus(r.invoice);
    if (p.creditTotal.gt(0)) extra.push({ at: p.dueAt, amount: p.creditTotal.neg(), label: `Saldo ${p.f.name} (nuova convocazione)` });
    lines.push({ farmerId: p.f.id, farmer: p.f.name, deliverAt: p.deliverAt.toISOString(), dueAt: p.creditTotal.gt(0) ? p.dueAt.toISOString() : null,
      categories: p.rows.map((r) => ({ category: r.category, kg: r.kg, price: r.price.toFixed(2), invoice: toMoneyString(r.invoice), advance: toMoneyString(r.advance),
        classificationKg: r.classKg, classification: toMoneyString(r.classCost) })) });
  }
  const credit = await creditPosition(tx, i.companyId);
  const available = await lockAvailableCash(tx, i.companyId);
  const firstCash = adv.plus(cls);
  if (firstCash.gt(available)) blocks.push(`Cassa disponibile insufficiente per anticipi e classificazione: servono € ${firstCash.toFixed(2)}, disponibili € ${available.toFixed(2)}`);
  if (cred.gt(credit.available)) blocks.push(`Plafond commerciale insufficiente: servono € ${cred.toFixed(2)} di credito, disponibili € ${credit.available.toFixed(2)}`);
  const first = lines[0];
  if (first) extra.push({ at: new Date(first.deliverAt), amount: firstCash.neg(), label: 'Anticipi e classificazione (nuove convocazioni)' });
  const forecast = await cashForecast(tx, i.worldId, i.companyId, i.at, extra);
  const warnings: string[] = [];
  const fido = D(forecast.overdraftLimit);
  if (D(forecast.minWithoutReceipts).lt(0)) {
    const beyond = D(forecast.minWithoutReceipts).neg().gt(fido);
    warnings.push(`Deficit prospettico: senza incassi la cassa scende a € ${D(forecast.minWithoutReceipts).toFixed(2)} prima del sabato successivo. ${beyond
      ? `Oltre il fido (€ ${fido.toFixed(2)}): i saldi potrebbero scadere. Prevedi vendite o riduci le convocazioni.`
      : `Coperto dal fido (€ ${fido.toFixed(2)}), con interessi settimanali sullo scoperto.`}`);
  }
  if (D(forecast.min).lt(0)) warnings.push(`Anche contando gli incassi attesi (non garantiti) la cassa scende a € ${D(forecast.min).toFixed(2)}${D(forecast.min).neg().gt(fido) ? ', oltre il fido' : ', dentro il fido'}.`);
  const afterAdvance = available.minus(firstCash);
  if (afterAdvance.gte(0) && afterAdvance.lt(D(available).times('0.10'))) warnings.push('Dopo gli anticipi resta meno del 10% della cassa disponibile per le lavorazioni della tua annata.');
  return { kg, invoice: toMoneyString(invoice), advance: toMoneyString(adv), credit: toMoneyString(cred), classification: toMoneyString(cls),
    cashAvailable: toMoneyString(available), cashAfterAdvance: toMoneyString(afterAdvance), plafondAvailable: toMoneyString(credit.available),
    lines, forecast, warnings, blocks };
}

/**
 * Convocazione atomica di una o due categorie intere. Prezzo congelato; anticipo e classificazione
 * riservati in cassa; plafond verificato sul residuo; spazio di magazzino verificato prima.
 */
export async function bookFarmer(tx: Tx, i: BookingInput) {
  const p = await planBooking(tx, i);
  const taken = await maybeOne<{ category: string }>(tx, `SELECT category FROM conferment_bookings WHERE farmer_id = $1 AND season_no = $2 AND status <> 'cancelled'
    AND category = ANY($3::text[]) LIMIT 1`, [p.f.id, p.season, p.rows.map((r) => r.category)]);
  if (taken) throw new DomainError('RESOURCE_BUSY', `La categoria ${taken.category === 'table' ? 'mensa' : 'olio'} di questo agricoltore è già convocata`);
  if (p.kgTotal > p.freeKg + 1e-6) throw new DomainError('NO_CAPACITY', `Spazio insufficiente nel magazzino per il conferimento: servono ${Math.round(p.kgTotal)} kg, liberi ${Math.max(0, Math.round(p.freeKg))} kg`);
  if (p.creditTotal.gt(0)) {
    const pos2 = await creditPosition(tx, i.companyId);
    if (p.creditTotal.gt(pos2.available)) {
      throw new DomainError('INSUFFICIENT_FUNDS', `Plafond commerciale insufficiente: servono € ${p.creditTotal.toFixed(2)} di credito, disponibili € ${pos2.available.toFixed(2)}`,
        { limit: pos2.limit.toFixed(2), exposure: pos2.exposure.toFixed(2) });
    }
  }
  for (const r of p.rows) {
    await tx.query(`INSERT INTO conferment_bookings(id, world_id, company_id, facility_id, farmer_id, season_no, category, price, expected_kg, advance_share, balance_days,
      deliver_at, status, created_at, classification_kg, classification_cost) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'booked',$13,$14,$15)`,
      [r.id, i.worldId, i.companyId, p.fac.id, p.f.id, p.season, r.category, r.price.toFixed(4), r.kg, p.advance.toFixed(4), p.balanceDays, p.deliverAt, i.at,
        r.classKg, toMoneyString(r.classCost)])
      .catch((e: { code?: string }) => {
        if (e.code === '23505') throw new DomainError('RESOURCE_BUSY', `La categoria ${r.category === 'table' ? 'mensa' : 'olio'} di questo agricoltore è già convocata da un altro acquirente`);
        throw e;
      });
    await reserveCash(tx, { worldId: i.worldId, companyId: i.companyId, sourceType: 'conferment', sourceId: r.id, amount: r.advance.plus(r.classCost) });
  }
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'FARMER_BOOKED', aggregateType: 'farmer', aggregateId: p.f.id,
    payload: { categories: p.rows.map((r) => r.category), advance: toMoneyString(p.advanceTotal), credit: toMoneyString(p.creditTotal) }, actor: `company:${i.companyId}` });
  return { bookingIds: p.rows.map((r) => r.id), deliverAt: p.deliverAt.toISOString(), advanceShare: p.advance, advance: toMoneyString(p.advanceTotal),
    credit: toMoneyString(p.creditTotal), classification: toMoneyString(p.classTotal), classificationMode: p.classification.mode, balanceDays: p.balanceDays,
    kg: p.rows.map((r) => ({ category: r.category, kg: r.kg, price: r.price.toFixed(2), classificationKg: r.classKg })) };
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
  const wh = await one<{ id: string; region_id: string; region_code: string }>(tx, `SELECT s.id, f.region_id, r.code AS region_code FROM storage_locations s
    JOIN facilities f ON f.id = s.facility_id JOIN regions r ON r.id = f.region_id WHERE s.facility_id = $1 AND s.type = 'facility_warehouse'`, [b.facility_id]);
  // v3.5.3 §13: conferimento diretto agricolo (farm_direct) a carico dell'acquirente industriale, non del coltivatore: tariffa €/kg
  // della distanza (nella stessa zona la prima fascia, fino a 10 km), tempo della fascia; pagato alla partenza e capitalizzato nel lotto.
  const farmRegion = await one<{ code: string }>(tx, 'SELECT code FROM regions WHERE id = $1', [f.region_id]);
  const km = Math.max(1, regionDistanceKm(farmRegion.code, wh.region_code));
  const ship = shipmentQuote({ km, kind: km <= logistics.agriculturalMaxKm ? 'farm_direct' : 'commercial', quantity: kg, massKg: kg, palletCapacity: palletCapacityOf('olive_fresh', 'kg') });
  const transport = D(ship.cost);
  // Classificazione del sottocrivello a carico di chi compra l'olio (gratuita per l'agricoltore), capitalizzata nel lotto.
  const classKg = classificationKgFor(s, b.category);
  const cls = await classificationRate(tx, b.facility_id);
  const classCost = roundCent(cls.rate.times(classKg));
  const lotValue = invoice.plus(classCost).plus(transport);
  const tq = Number(s.table_quality); const oq = Number(s.oil_quality);
  // Mensa: lotto da crivellare con i soli calibri idonei; olio: lotto da olio (olio + sottocrivello).
  const elig = Object.fromEntries(Object.entries(s.calibre_shares).filter(([c]) => TABLE_ELIGIBLE_CALIBRES.includes(c)).map(([c, v]) => [c, v / Math.max(1e-9, k.eligibleShare)]));
  const lot = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score,
      last_quality_at, decay_per_hour, attributes, origin_region_id, cultivar_code, harvest_season, produced_at, status)
    VALUES ($1,$2,$3,'olive_fresh',$4,'kg',$5,$6,$7,$8,$9,$10,$11,$12,$13,$8,'in_transit') RETURNING id`,
    [b.world_id, b.company_id, wh.id, b.category === 'table' ? null : 'oil', kg, toMoneyString(lotValue), b.category === 'table' ? tq : oq, at, freshDecayPerHour(f.harvest_method),
      JSON.stringify({ origin: 'conferimento', farmerId: f.id, farmer: f.name, method: f.harvest_method, tableQuality: tq, oilQuality: oq,
        ...(b.category === 'table' ? { calibreShares: elig, destination: 'table' } : { destination: 'oil' }) }), wh.region_id, f.cultivar_code, b.season_no]);
  const eventId = `conferment:${b.id}`;
  await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at)
    VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7,$8)`, [b.world_id, b.company_id, eventId, lot.id, kg, toMoneyString(lotValue), b.category === 'table' ? tq : oq, at]);
  await releaseReservation(tx, b.company_id, 'conferment', b.id);
  if (classCost.gt(0)) {
    const cash = await lockAvailableCash(tx, b.company_id);
    const payNow = cash.gte(classCost);
    await postEntry(tx, { companyId: b.company_id, eventId, postingKey: 'conferment_classification', effectiveAt: at,
      description: `Classificazione ${Math.round(classKg).toLocaleString('it-IT')} kg del conferimento ${f.name} (${cls.mode === 'own' ? 'calibratrice propria' : 'contoterzista'})`,
      lines: [{ accountCode: '1200', debit: toMoneyString(classCost) }, { accountCode: payNow ? '1000' : '2300', credit: toMoneyString(classCost) }] });
  }
  await tx.query('UPDATE conferment_bookings SET classification_kg = $2, classification_cost = $3 WHERE id = $1', [b.id, classKg, toMoneyString(classCost)]);
  if (transport.gt(0)) {
    const cash = await lockAvailableCash(tx, b.company_id);
    await postEntry(tx, { companyId: b.company_id, eventId, postingKey: 'conferment_transport', effectiveAt: at,
      description: `Trasporto del conferimento ${f.name}: ${Math.round(kg).toLocaleString('it-IT')} kg, ${km} km (€ ${ship.cost.toFixed(2)})`,
      lines: [{ accountCode: '1200', debit: toMoneyString(transport) }, { accountCode: cash.gte(transport) ? '1000' : '2300', credit: toMoneyString(transport) }] });
  }
  await dispatchShipment(tx, { worldId: b.world_id, companyId: b.company_id, kind: ship.kind, source: 'conferment', sourceRef: b.id, fromRegion: farmRegion.code,
    toLocationId: wh.id, km, pallets: ship.pallets, cost: toMoneyString(transport), lotIds: [lot.id], at, minutes: ship.minutes });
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
