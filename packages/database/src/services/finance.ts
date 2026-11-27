import { administration, credit, depreciation, machineSpec, macroInitial, structuralCosts, worldRules } from '@olive/balance';
import { DomainError } from '@olive/shared';
import {
  administrationCost, annuity, creditRating, D, nextInstallment, nextMacro, roundCent, spreadOf, taxComputation, toMoneyString, type Decimal, type MacroState,
} from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { lockAvailableCash, lockOwnCash } from './context';
import { notify, writeOutbox } from './outbox';
import { postEntry } from './ledger';
import { scheduleEvent } from './scheduler';

/**
 * Finanza (§16, §17): ammortamenti per cespite, chiusura contabile d'annata con imposta sull'utile
 * (aliquota del mondo, 20% per decisione del proprietario) e riporto delle perdite, macro dinamica,
 * prestiti con rating e piano alla francese, stati di crisi e ristrutturazione.
 */

const SEASON_MS = 604_800_000;
const REVENUE = ['4000', '4100', '4200', '4300'];
const EXPENSE = ['5000', '5100', '5150', '5200', '5300', '5350', '5400', '5450', '5500', '5550', '5600', '5700', '5800', '5900'];

async function seasonRow(q: Queryable, worldId: string, season: number) {
  return one<{ starts_at: Date; ends_at: Date }>(q, 'SELECT starts_at, ends_at FROM seasons WHERE world_id = $1 AND season_no = $2', [worldId, season]);
}

/** Movimenti per conto in un intervallo, escluse le scritture di chiusura (che azzerano i conti economici). */
async function periodMovements(q: Queryable, companyId: string, from: Date, to: Date) {
  const rows = await many<{ code: string; d: string; c: string }>(q,
    `SELECT a.code, coalesce(sum(l.debit),0)::text AS d, coalesce(sum(l.credit),0)::text AS c
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE l.company_id = $1 AND e.effective_at >= $2 AND e.effective_at < $3 AND e.posting_key <> 'season_close'
      GROUP BY a.code`, [companyId, from, to]);
  return new Map(rows.map((r) => [r.code, D(r.d).minus(r.c)]));
}

// ---------------------------------------------------------------- ammortamenti

interface DepItem { kind: 'building' | 'machine' | 'orchard' | 'irrigation'; ref: string; account: string; basis: Decimal; life: number; label: string }

async function depreciableAssets(q: Queryable, companyId: string, season: number): Promise<DepItem[]> {
  const items: DepItem[] = [];
  const buildings = await many<{ id: string; name: string; building_cost: string; created_at: Date }>(q,
    `SELECT f.id, f.name, f.building_cost, f.created_at FROM facilities f WHERE f.company_id = $1`, [companyId]);
  for (const b of buildings) items.push({ kind: 'building', ref: b.id, account: '1520', basis: D(b.building_cost), life: depreciation.buildingSeasons, label: `Fabbricato ${b.name}` });
  // Base ammortizzabile = prezzo + installazione capitalizzata (catalogo v3.0 §5).
  const assets = await many<{ id: string; asset_code: string; acquisition_cost: string }>(q,
    `SELECT id, asset_code, (acquisition_cost + installation_cost)::text AS acquisition_cost FROM company_assets WHERE company_id = $1 AND status = 'installed'`, [companyId]);
  for (const a of assets) {
    // Macchine degli stabilimenti e mezzi agricoli (catalogo v3.0 «Farm Asset»): vita utile del catalogo.
    const m = machineSpec(a.asset_code);
    items.push({ kind: 'machine', ref: a.id, account: '1530', basis: D(a.acquisition_cost), life: m?.lifespanSeasons ?? 12, label: m?.name ?? a.asset_code });
  }
  const orchards = await many<{ id: string; trees_value: string; setup_value: string; age_at_planting: string; code: string; plot: string }>(q,
    `SELECT o.id, o.trees_value, o.setup_value, o.age_at_planting, ps.code, p.name AS plot FROM orchards o
       JOIN planting_systems ps ON ps.id = o.planting_system_id JOIN land_plots p ON p.id = o.plot_id
      WHERE o.company_id = $1 AND o.status = 'active' AND o.planted_season <= $2`, [companyId, season]);
  for (const o of orchards) {
    const renewal = depreciation.orchardRenewalAge[o.code as keyof typeof depreciation.orchardRenewalAge] ?? 80;
    const life = Math.max(depreciation.orchardMinSeasons, Math.round(renewal - Number(o.age_at_planting)));
    items.push({ kind: 'orchard', ref: o.id, account: '1510', basis: D(o.trees_value).plus(o.setup_value), life, label: `Uliveto ${o.plot}` });
  }
  const irrigations = await many<{ id: string; name: string; area_ha: string }>(q,
    `SELECT id, name, area_ha FROM land_plots WHERE company_id = $1 AND irrigation_installed`, [companyId]);
  for (const p of irrigations) {
    items.push({ kind: 'irrigation', ref: p.id, account: '1510', basis: roundCent(D(p.area_ha).times('3500')), life: depreciation.irrigationSeasons, label: `Impianto irriguo ${p.name}` });
  }
  return items.filter((x) => x.basis.gt(0));
}

/** Quote lineari dell'annata (idempotenti per cespite e annata), mai oltre il costo. */
async function depreciateSeason(tx: Tx, companyId: string, season: number, at: Date): Promise<Decimal> {
  let total = D(0);
  const lines: Array<{ accountCode: string; debit?: string; credit?: string }> = [];
  for (const it of await depreciableAssets(tx, companyId, season)) {
    const done = await one<{ s: string }>(tx, `SELECT coalesce(sum(amount),0)::text AS s FROM depreciation_entries WHERE company_id = $1 AND asset_kind = $2 AND asset_ref = $3`,
      [companyId, it.kind, it.ref]);
    const residual = it.basis.minus(done.s);
    const quota = roundCent(it.basis.div(it.life));
    const amount = quota.gt(residual) ? residual : quota;
    if (amount.lte(0)) continue;
    const ins = await maybeOne(tx, `INSERT INTO depreciation_entries(company_id, season_no, asset_kind, asset_ref, account, amount) VALUES ($1,$2,$3,$4,$5,$6)
                                    ON CONFLICT DO NOTHING RETURNING 1`, [companyId, season, it.kind, it.ref, it.account, amount.toFixed(2)]);
    if (ins) total = total.plus(amount);
  }
  if (total.gt(0)) {
    lines.push({ accountCode: '5600', debit: total.toFixed(2) }, { accountCode: '1590', credit: total.toFixed(2) });
    await postEntry(tx, { companyId, eventId: `depreciation:${companyId}:${season}`, postingKey: 'depreciation', effectiveAt: at,
      description: `Ammortamenti dell'annata ${season}`, lines });
  }
  return total;
}

// ---------------------------------------------------------------- amministrazione progressiva (v3.0 §6)

/**
 * Registra un ricavo esterno riconosciuto (vendite a mercato ufficiale, commesse NPC, mercato
 * secondario): aggiorna il fatturato cumulato dell'annata e contabilizza A(R_nuovo) − A(R_prec)
 * (D5150 / A2300), regolato alla chiusura. Finanziamenti, capitale e trasferimenti interni non
 * passano di qui. Idempotente per eventId.
 */
export async function recordRevenue(tx: Tx, i: { companyId: string; worldId: string; amount: Decimal | string; at: Date; eventId: string }) {
  const amount = D(i.amount);
  if (amount.lte(0)) return D(0);
  const done = await maybeOne(tx, `SELECT 1 FROM journal_entries WHERE company_id = $1 AND event_id = $2 AND posting_key = 'administration'`, [i.companyId, i.eventId]);
  if (done) return D(0);
  const season = await maybeOne<{ season_no: number }>(tx,
    `SELECT season_no FROM seasons WHERE world_id = $1 AND starts_at <= $2 AND ends_at > $2`, [i.worldId, i.at]);
  if (!season) return D(0);
  const row = await one<{ revenue: string; admin_cost: string }>(tx,
    `INSERT INTO company_season_revenue(company_id, season_no, revenue, admin_cost) VALUES ($1,$2,$3,0)
     ON CONFLICT (company_id, season_no) DO UPDATE SET revenue = company_season_revenue.revenue + EXCLUDED.revenue
     RETURNING revenue, admin_cost`, [i.companyId, season.season_no, amount.toFixed(2)]);
  const total = administrationCost(row.revenue);
  const delta = total.minus(row.admin_cost);
  if (delta.lte(0)) return D(0);
  await tx.query('UPDATE company_season_revenue SET admin_cost = $3 WHERE company_id = $1 AND season_no = $2', [i.companyId, season.season_no, total.toFixed(2)]);
  await postEntry(tx, { companyId: i.companyId, eventId: i.eventId, postingKey: 'administration', effectiveAt: i.at,
    description: `Costi amministrativi progressivi (fatturato annata € ${D(row.revenue).toFixed(2)})`,
    lines: [{ accountCode: '5150', debit: delta.toFixed(2) }, { accountCode: '2300', credit: delta.toFixed(2) }] });
  return delta;
}

/**
 * Costi strutturali d'annata (v3.0 §5), idempotenti: terreni 25 €/ha, fabbricati 0,5% del valore
 * a nuovo, 200 € connessione elettrica + 150 € controlli per stabilimento. Poi regola con la
 * liquidità disponibile i servizi maturati (2300); l'eventuale residuo resta a debito.
 */
async function structuralSeason(tx: Tx, companyId: string, season: number, at: Date) {
  const land = await one<{ ha: string }>(tx, `SELECT coalesce(sum(area_ha),0)::text AS ha FROM land_plots WHERE company_id = $1`, [companyId]);
  const fac = await one<{ n: string; v: string }>(tx, `SELECT count(*)::text AS n, coalesce(sum(building_cost),0)::text AS v FROM facilities WHERE company_id = $1`, [companyId]);
  const amount = roundCent(D(land.ha).times(structuralCosts.landPerHa)
    .plus(D(fac.v).times(structuralCosts.buildingRate))
    .plus(D(fac.n).times(D(structuralCosts.electricityPerFacility).plus(structuralCosts.inspectionsPerFacility))));
  if (amount.gt(0)) {
    await postEntry(tx, { companyId, eventId: `structural:${companyId}:${season}`, postingKey: 'structural', effectiveAt: at,
      description: `Costi strutturali dell'annata ${season} (${D(land.ha).toFixed(2)} ha, ${fac.n} stabilimenti)`,
      lines: [{ accountCode: '5550', debit: amount.toFixed(2) }, { accountCode: '2300', credit: amount.toFixed(2) }] });
  }
  const due = await one<{ balance: string }>(tx, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '2300'`, [companyId]);
  const cash = await one<{ balance: string }>(tx, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [companyId]);
  const pay = Decimal_min(D(due.balance), D(cash.balance));
  if (pay.gt(0)) {
    await postEntry(tx, { companyId, eventId: `services-settle:${companyId}:${season}`, postingKey: 'services_settle', effectiveAt: at,
      description: `Pagamento servizi amministrativi e strutturali maturati (annata ${season})`,
      lines: [{ accountCode: '2300', debit: pay.toFixed(2) }, { accountCode: '1000', credit: pay.toFixed(2) }] });
  }
}
const Decimal_min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);

// ---------------------------------------------------------------- chiusura d'annata

/**
 * Chiusura contabile dell'annata (idempotente per azienda e annata): ammortamenti, risultato ante
 * imposte, riporto perdite FIFO entro 5 annate, imposta (D5800/A2200) da pagare entro 24 h
 * dall'apertura successiva, chiusura dei conti economici a utili portati a nuovo (3100),
 * rendiconto immutabile, verifica delle condizioni di crisi.
 */
export async function closeCompanySeason(tx: Tx, worldId: string, companyId: string, season: number, at: Date) {
  const exists = await maybeOne(tx, 'SELECT 1 FROM season_closings WHERE company_id = $1 AND season_no = $2', [companyId, season]);
  if (exists) return;
  const s = await seasonRow(tx, worldId, season);
  // Le scritture di chiusura appartengono all'annata che si chiude: un istante prima della fine.
  at = new Date(new Date(s.ends_at).getTime() - 1);
  const world = await one<{ tax_rate: string }>(tx, 'SELECT tax_rate FROM worlds WHERE id = $1', [worldId]);
  const dep = await depreciateSeason(tx, companyId, season, at);
  await structuralSeason(tx, companyId, season, at);
  const m = await periodMovements(tx, companyId, new Date(s.starts_at), new Date(s.ends_at));
  const revenue = REVENUE.reduce((t, c) => t.minus(m.get(c) ?? 0), D(0));
  const expenses = EXPENSE.filter((c) => c !== '5800').reduce((t, c) => t.plus(m.get(c) ?? 0), D(0));
  // v3.5.3 §10/§9: premi dei traguardi e plus/minusvalenze da cessione di cespiti, imponibili ma non operativi.
  const otherIncome = D(0).minus(m.get('4900') ?? 0).minus(m.get('4950') ?? 0).minus(m.get('5950') ?? 0).minus(m.get('5960') ?? 0);
  const pretax = revenue.plus(otherIncome).minus(expenses);
  const ebitda = pretax.minus(otherIncome).plus(m.get('5600') ?? 0).plus(m.get('5700') ?? 0);
  // Perdite riportabili non scadute (FIFO).
  const losses = await many<{ origin_season: number; remaining: string }>(tx,
    `SELECT origin_season, remaining FROM tax_loss_carryforwards WHERE company_id = $1 AND remaining > 0 AND expiry_season >= $2 ORDER BY origin_season FOR UPDATE`, [companyId, season]);
  const t = taxComputation(pretax, losses.map((l) => ({ origin: l.origin_season, remaining: D(l.remaining) })), world.tax_rate);
  for (const u of t.used) {
    await tx.query('UPDATE tax_loss_carryforwards SET remaining = remaining - $3 WHERE company_id = $1 AND origin_season = $2', [companyId, u.origin, u.amount.toFixed(2)]);
  }
  if (pretax.lt(0)) {
    await tx.query(`INSERT INTO tax_loss_carryforwards(company_id, origin_season, amount, remaining, expiry_season) VALUES ($1,$2,$3,$3,$4) ON CONFLICT DO NOTHING`,
      [companyId, season, pretax.negated().toFixed(2), season + worldRules.taxLossCarryforwardSeasons]);
  }
  if (t.tax.gt(0)) {
    await postEntry(tx, { companyId, eventId: `tax:${companyId}:${season}`, postingKey: 'tax', effectiveAt: at,
      description: `Imposta dell'annata ${season} (${D(world.tax_rate).times(100).toFixed(0)}% su € ${t.taxable.toFixed(2)})`,
      lines: [{ accountCode: '5800', debit: t.tax.toFixed(2) }, { accountCode: '2200', credit: t.tax.toFixed(2) }] });
    const due = new Date(new Date(s.ends_at).getTime() + worldRules.taxPaymentHours * 3600_000);
    await tx.query(`INSERT INTO tax_payments(company_id, season_no, amount, due_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [companyId, season, t.tax.toFixed(2), due]);
    await scheduleEvent(tx, { worldId, companyId, type: 'TAX_DUE', executeAt: due, payload: { companyId, season }, idempotencyKey: `tax-due:${companyId}:${season}` });
  }
  const net = pretax.minus(t.tax);
  // Chiusura dei conti economici (saldi cumulati dall'ultima chiusura) a utili portati a nuovo.
  const balances = await many<{ code: string; balance: string; type: string }>(tx,
    `SELECT code, balance, type FROM accounts WHERE company_id = $1 AND type IN ('revenue','expense') AND balance <> 0 ORDER BY code`, [companyId]);
  if (balances.length > 0) {
    const lines: Array<{ accountCode: string; debit?: string; credit?: string }> = [];
    let toEquity = D(0);
    for (const b of balances) {
      const v = D(b.balance);
      if (b.type === 'revenue') { lines.push(v.gt(0) ? { accountCode: b.code, debit: v.toFixed(2) } : { accountCode: b.code, credit: v.negated().toFixed(2) }); toEquity = toEquity.plus(v); }
      else { lines.push(v.gt(0) ? { accountCode: b.code, credit: v.toFixed(2) } : { accountCode: b.code, debit: v.negated().toFixed(2) }); toEquity = toEquity.minus(v); }
    }
    if (!toEquity.isZero()) lines.push(toEquity.gt(0) ? { accountCode: '3100', credit: toEquity.toFixed(2) } : { accountCode: '3100', debit: toEquity.negated().toFixed(2) });
    if (lines.length >= 2) {
      await postEntry(tx, { companyId, eventId: `close:${companyId}:${season}`, postingKey: 'season_close', effectiveAt: at,
        description: `Chiusura dei conti economici dell'annata ${season} a utili portati a nuovo`, lines });
    }
  }
  const statements = {
    revenues: Object.fromEntries(REVENUE.map((c) => [c, (m.get(c) ?? D(0)).negated().toFixed(2)])),
    expenses: Object.fromEntries(EXPENSE.map((c) => [c, (c === '5800' ? t.tax : (m.get(c) ?? D(0))).toFixed(2)])),
  };
  await tx.query(`INSERT INTO season_closings(company_id, world_id, season_no, revenue, expenses, ebitda, depreciation, pretax, loss_used, taxable, tax_rate, tax, net_income, statements, closed_at)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [companyId, worldId, season, revenue.toFixed(2), expenses.toFixed(2), ebitda.toFixed(2), dep.toFixed(2), pretax.toFixed(2), t.lossUsed.toFixed(2),
     t.taxable.toFixed(2), world.tax_rate, t.tax.toFixed(2), net.toFixed(2), JSON.stringify(statements), at]);
  await updateCrisisState(tx, worldId, companyId, new Date(s.ends_at));
}

export async function closeWorldFinance(tx: Tx, worldId: string, season: number, at: Date) {
  const companies = await many<{ id: string }>(tx, 'SELECT id FROM companies WHERE world_id = $1 ORDER BY id', [worldId]);
  for (const c of companies) await closeCompanySeason(tx, worldId, c.id, season, at);
}

/** TAX_DUE: pagamento automatico dell'imposta; se manca cassa resta il debito e l'azienda entra in difficoltà. */
export async function payTax(tx: Tx, companyId: string, season: number, at: Date) {
  const t = await maybeOne<{ amount: string; paid: string }>(tx, 'SELECT amount, paid FROM tax_payments WHERE company_id = $1 AND season_no = $2 FOR UPDATE', [companyId, season]);
  if (!t) return;
  const due = D(t.amount).minus(t.paid);
  if (due.lte(0)) return;
  const available = await lockAvailableCash(tx, companyId);
  const pay = available.gte(due) ? due : available.gt(0) ? roundCent(available) : D(0);
  const c = await one<{ world_id: string }>(tx, 'SELECT world_id FROM companies WHERE id = $1', [companyId]);
  if (pay.gt(0)) {
    await postEntry(tx, { companyId, eventId: `tax-pay:${companyId}:${season}:${t.paid}`, postingKey: 'tax_payment', effectiveAt: at, description: `Pagamento imposta annata ${season}`,
      lines: [{ accountCode: '2200', debit: pay.toFixed(2) }, { accountCode: '1000', credit: pay.toFixed(2) }] });
    await tx.query('UPDATE tax_payments SET paid = paid + $3 WHERE company_id = $1 AND season_no = $2', [companyId, season, pay.toFixed(2)]);
  }
  if (pay.lt(due)) {
    await setStatus(tx, companyId, 'distress', `Imposta dell'annata ${season} non pagata per intero: mancano € ${due.minus(pay).toFixed(2)}.`);
    // Nuovo tentativo dopo 24 h, finché il debito tributario resta aperto.
    await scheduleEvent(tx, { worldId: c.world_id, companyId, type: 'TAX_DUE', executeAt: new Date(at.getTime() + 24 * 3600_000), payload: { companyId, season },
      idempotencyKey: `tax-due:${companyId}:${season}:${at.getTime()}` });
  } else {
    await notify(tx, { worldId: c.world_id, companyId, type: 'TAX_PAID', message: `Imposta dell'annata ${season} pagata: € ${due.toFixed(2).replace('.', ',')}.` });
    await updateCrisisState(tx, c.world_id, companyId, at);
  }
}

// ---------------------------------------------------------------- macro

/** Stato macro dell'annata `season` dal precedente (§16): una sola volta per annata, deterministico. */
export async function rollMacro(tx: Tx, worldId: string, season: number, seed: string) {
  const prev = await one<{ base_rate: string; inflation: string; growth: string; output_gap: string; demand_index: string; energy_index: string; labor_index: string }>(tx,
    'SELECT * FROM macro_states WHERE world_id = $1 AND season_no = $2', [worldId, season - 1]);
  const m: MacroState = { baseRate: D(prev.base_rate), inflation: D(prev.inflation), growth: D(prev.growth), outputGap: D(prev.output_gap),
    demandIndex: D(prev.demand_index), energyIndex: D(prev.energy_index), laborIndex: D(prev.labor_index) };
  const n = nextMacro(m, `${seed}:macro:${season}`, macroInitial);
  await tx.query(`INSERT INTO macro_states(world_id, season_no, base_rate, inflation, growth, output_gap, demand_index, energy_index, labor_index, source)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'taylor:1.5.0') ON CONFLICT (world_id, season_no) DO NOTHING`,
    [worldId, season, n.baseRate.toFixed(6), n.inflation.toFixed(6), n.growth.toFixed(6), n.outputGap.toFixed(6), n.demandIndex.toFixed(4), n.energyIndex.toFixed(4), n.laborIndex.toFixed(4)]);
}

async function baseRateAt(q: Queryable, worldId: string, at: Date) {
  const r = await one<{ base_rate: string }>(q,
    `SELECT m.base_rate FROM macro_states m JOIN seasons s ON s.world_id = m.world_id AND s.season_no = m.season_no
      WHERE m.world_id = $1 AND s.starts_at <= $2 ORDER BY m.season_no DESC LIMIT 1`, [worldId, at]);
  return D(r.base_rate);
}

// ---------------------------------------------------------------- crisi

const STATUS_LABEL: Record<string, string> = { operating: 'operativa', observation: 'in osservazione', distress: 'in difficoltà', restructuring: 'in ristrutturazione', liquidation: 'in liquidazione' };

async function setStatus(tx: Tx, companyId: string, status: string, reason: string) {
  const c = await one<{ status: string; world_id: string }>(tx, 'SELECT status, world_id FROM companies WHERE id = $1 FOR UPDATE', [companyId]);
  if (c.status === status) return;
  // La ristrutturazione resta finché il piano non è rientrato; la liquidazione è definitiva.
  if (c.status === 'liquidation' || c.status === 'liquidated') return;
  if (c.status === 'restructuring' && status !== 'operating' && status !== 'liquidation') return;
  await tx.query('UPDATE companies SET status = $2::company_status WHERE id = $1', [companyId, status]);
  await notify(tx, { worldId: c.world_id, companyId, type: 'COMPANY_STATUS', message: `Azienda ${STATUS_LABEL[status] ?? status}: ${reason}` });
  await writeOutbox(tx, { worldId: c.world_id, companyId, type: 'COMPANY_STATUS', aggregateType: 'company', aggregateId: companyId, payload: { status, reason }, actor: 'system:finance' });
}

/**
 * Stato di crisi dal quadro dei pagamenti (§17): difficoltà con rate o imposte scadute non pagate;
 * osservazione se la cassa non copre il servizio del debito e le imposte della prossima annata;
 * altrimenti operativa (la ristrutturazione si chiude solo senza arretrati).
 */
export async function updateCrisisState(tx: Tx, worldId: string, companyId: string, at: Date) {
  const missed = await one<{ n: number }>(tx,
    `SELECT count(*)::int AS n FROM loan_installments i JOIN loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND i.status = 'missed'`, [companyId]);
  const taxes = await one<{ due: string }>(tx, `SELECT coalesce(sum(amount - paid),0)::text AS due FROM tax_payments WHERE company_id = $1 AND due_at <= $2`, [companyId, at]);
  if (missed.n > 0 || D(taxes.due).gt(0)) return setStatus(tx, companyId, 'distress', 'ci sono pagamenti scaduti.');
  const service = await one<{ s: string }>(tx,
    `SELECT coalesce(sum(i.principal_due + i.interest_due),0)::text AS s FROM loan_installments i JOIN loans l ON l.id = i.loan_id
      WHERE l.company_id = $1 AND i.status = 'scheduled' AND i.due_at <= $2`, [companyId, new Date(at.getTime() + SEASON_MS)]);
  const pendingTax = await one<{ due: string }>(tx, `SELECT coalesce(sum(amount - paid),0)::text AS due FROM tax_payments WHERE company_id = $1`, [companyId]);
  const cash = await lockAvailableCash(tx, companyId);
  if (cash.lt(D(service.s).plus(pendingTax.due))) return setStatus(tx, companyId, 'observation', 'la cassa non copre rate e imposte della prossima annata.');
  const c = await one<{ status: string }>(tx, 'SELECT status FROM companies WHERE id = $1', [companyId]);
  if (c.status !== 'liquidation' && c.status !== 'liquidated') {
    if (c.status !== 'operating') {
      await tx.query(`UPDATE companies SET status = 'operating' WHERE id = $1`, [companyId]);
      await notify(tx, { worldId, companyId, type: 'COMPANY_STATUS', message: 'Azienda di nuovo operativa: nessun pagamento scaduto.' });
    }
  }
}

// ---------------------------------------------------------------- rating e prestiti

async function balances(q: Queryable, companyId: string) {
  const rows = await many<{ code: string; balance: string }>(q, 'SELECT code, balance FROM accounts WHERE company_id = $1', [companyId]);
  const b = (c: string) => Number(rows.find((r) => r.code === c)?.balance ?? 0);
  return b;
}

export async function computeRating(q: Queryable, companyId: string, at: Date) {
  const b = await balances(q, companyId);
  // EBITDA medio delle ultime 4 annate chiuse; una giovane azienda senza margini è valutata come startup (§17).
  const closed = await many<{ ebitda: string }>(q, 'SELECT ebitda FROM season_closings WHERE company_id = $1 ORDER BY season_no DESC LIMIT 4', [companyId]);
  const avgEbitda = closed.length ? closed.reduce((s, c) => s + Number(c.ebitda), 0) / closed.length : null;
  const totalClosed = await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM season_closings WHERE company_id = $1', [companyId]);
  const startup = avgEbitda === null || (avgEbitda <= 0 && totalClosed.n <= 4);
  const loans = await many<{ outstanding: string; base_rate: string; spread: string; installments_left: number; rate_type: string; world_id: string }>(q,
    `SELECT outstanding, base_rate, spread, installments_left, rate_type, world_id FROM loans WHERE company_id = $1 AND status <> 'repaid'`, [companyId]);
  const debt = loans.reduce((s, l) => s + Number(l.outstanding), 0);
  let service = 0;
  for (const l of loans) service += annuity(D(l.outstanding), D(l.base_rate).plus(l.spread), Math.max(1, l.installments_left)).toNumber();
  const missed = await one<{ n: number }>(q,
    `SELECT count(*)::int AS n FROM loan_installments i JOIN loans l ON l.id = i.loan_id WHERE l.company_id = $1 AND i.status = 'missed' AND i.due_at > $2`,
    [companyId, new Date(at.getTime() - 4 * SEASON_MS)]);
  const assets = ['1000', '1100', '1200', '1210', '1220', '1230', '1240', '1500', '1510', '1520', '1530'].reduce((s, c) => s + b(c), 0) - b('1590');
  const liabilities = ['2000', '2100', '2200', '2300'].reduce((s, c) => s + b(c), 0);
  const equity = assets - liabilities;
  const r = creditRating({ debt, ebitda: startup ? null : avgEbitda, debtService: service, equity, assets, liquid: b('1000') + b('1100'),
    currentLiabilities: b('2000') + b('2200') + b('2300') + service, missedRecent: missed.n });
  return { ...r, avgEbitda, debt, debtService: Math.round(service * 100) / 100, equity: Math.round(equity * 100) / 100, collateral: {
    mortgage: b('1500') + b('1510'), industrial: b('1520') + b('1530'), working: b('1100') + b('1200') + b('1210') + b('1220') + b('1230') } };
}

const productOf = (code: string) => credit.products.find((p) => p.code === code);

/** Simulazione del prestito (§22): tasso, rata, limite per garanzie, verifica DSCR. */
export async function loanQuote(q: Queryable, worldId: string, companyId: string, i: { product: string; amount: number; seasons: number }, at: Date) {
  const p = productOf(i.product);
  if (!p) throw new DomainError('VALIDATION_ERROR', 'Prodotto di credito sconosciuto');
  if (!Number.isInteger(i.seasons) || i.seasons < 1 || i.seasons > p.maxSeasons) throw new DomainError('VALIDATION_ERROR', `Durata da 1 a ${p.maxSeasons} annate`);
  const rating = await computeRating(q, companyId, at);
  const c = await one<{ status: string }>(q, 'SELECT status FROM companies WHERE id = $1', [companyId]);
  const spread = spreadOf(rating.cls);
  const base = await baseRateAt(q, worldId, at);
  const rate = spread ? base.plus(spread) : null;
  const existing = await one<{ s: string }>(q, `SELECT coalesce(sum(outstanding),0)::text AS s FROM loans WHERE company_id = $1 AND product = $2 AND status <> 'repaid'`, [companyId, p.code]);
  const collateral = rating.collateral[p.code as keyof typeof rating.collateral];
  // Startup: garanzie con haircut conservativo (I) al posto del DSCR, che non è ancora calcolabile.
  const haircut = rating.provisional ? Number(credit.startupHaircut) : 1;
  const limit = Math.max(0, Math.floor(collateral * Number(p.ltv) * haircut - Number(existing.s)));
  const amount = roundCent(i.amount);
  const installment = rate ? annuity(amount, rate, i.seasons) : null;
  const dscr = !rating.provisional && rating.avgEbitda !== null && installment ? rating.avgEbitda / (rating.debtService + installment.toNumber()) : null;
  const blocking: string[] = [];
  if (c.status !== 'operating' && c.status !== 'observation') blocking.push('Credito ordinario bloccato: l’azienda è in crisi (§17)');
  if (!spread) blocking.push('Rating CCC: solo ristrutturazione');
  if (rating.equity <= 0) blocking.push('Patrimonio netto non positivo');
  if (amount.gt(limit)) blocking.push(`Importo oltre il limite delle garanzie: € ${limit.toLocaleString('it-IT')}`);
  if (dscr !== null && dscr < Number(credit.minDscr)) blocking.push(`DSCR prospettico ${dscr.toFixed(2)} sotto ${credit.minDscr}`);
  // v3.5.3 §5 R: tetto aggregato per rating sul patrimonio (fido accordato compreso); oltre, nessun nuovo credito.
  const { creditLine } = await import('./credit');
  const line = await creditLine(q, companyId, at);
  if (amount.gt(line.headroom)) blocking.push(`Oltre il tetto di indebitamento aggregato (${rating.cls}): disponibili € ${Math.floor(line.headroom).toLocaleString('it-IT')}`);
  return { product: p.code, name: p.name, rateType: p.rateType, rating: rating.cls, score: rating.score, provisional: rating.provisional, baseRate: base.toFixed(4),
    spread: spread ?? null, rate: rate?.toFixed(4) ?? null, amount: amount.toFixed(2), seasons: i.seasons, installment: installment?.toFixed(2) ?? null,
    totalInterest: installment ? installment.times(i.seasons).minus(amount).toFixed(2) : null, limit, aggregateHeadroom: Math.floor(line.headroom), aggregateCap: Math.floor(line.cap), fidoGranted: line.fido, dscr: dscr !== null ? Math.round(dscr * 100) / 100 : null, blocking };
}

export async function applyLoan(tx: Tx, i: { worldId: string; companyId: string; product: string; amount: number; seasons: number; at: Date }) {
  await tx.query('SELECT id FROM companies WHERE id = $1 FOR UPDATE', [i.companyId]);
  const qq = await loanQuote(tx, i.worldId, i.companyId, i, i.at);
  if (qq.blocking.length) throw new DomainError('CONTRACT_INELIGIBLE', qq.blocking.join('. '), { quote: qq });
  const loan = await one<{ id: string }>(tx,
    `INSERT INTO loans(world_id, company_id, product, principal, outstanding, rate_type, base_rate, spread, rating, term_seasons, installments_left, issued_at)
     VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$9,$10) RETURNING id`,
    [i.worldId, i.companyId, qq.product, qq.amount, qq.rateType, qq.baseRate, qq.spread, qq.rating, i.seasons, i.at]);
  await postEntry(tx, { companyId: i.companyId, eventId: `loan:${loan.id}`, postingKey: 'disbursement', effectiveAt: i.at, description: `Erogazione ${qq.name} (${qq.seasons} annate, tasso ${(Number(qq.rate) * 100).toFixed(2)}%)`,
    lines: [{ accountCode: '1000', debit: qq.amount }, { accountCode: '2100', credit: qq.amount }] });
  await scheduleInstallment(tx, i.worldId, i.companyId, loan.id, 1, new Date(i.at.getTime() + SEASON_MS));
  await tx.query(`INSERT INTO credit_ratings(company_id, computed_at, score, class, provisional, components) VALUES ($1,$2,$3,$4,$5,$6)`,
    [i.companyId, i.at, qq.score, qq.rating, qq.provisional, JSON.stringify({ product: qq.product })]);
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'LOAN_ISSUED', aggregateType: 'loan', aggregateId: loan.id, payload: { amount: qq.amount }, actor: `company:${i.companyId}` });
  return { loanId: loan.id, ...qq };
}

async function scheduleInstallment(tx: Tx, worldId: string, companyId: string, loanId: string, n: number, due: Date) {
  await scheduleEvent(tx, { worldId, companyId, type: 'LOAN_PAYMENT', executeAt: due, payload: { loanId, n }, idempotencyKey: `loan:${loanId}:${n}:${due.getTime()}` });
}

/**
 * LOAN_PAYMENT: rata alla francese sul residuo e sulle annate restanti; per il tasso variabile si
 * usa il tasso base dell'annata corrente. Se la cassa non basta la rata è scaduta (difficoltà) e
 * si ritenta dopo 24 h; durante la sospensione da ristrutturazione la rata slitta di un'annata.
 */
export async function loanPayment(tx: Tx, loanId: string, n: number, at: Date) {
  const l = await maybeOne<{ id: string; world_id: string; company_id: string; outstanding: string; rate_type: string; base_rate: string; spread: string; installments_left: number;
    status: string; suspended_until: Date | null; product: string }>(tx, 'SELECT * FROM loans WHERE id = $1 FOR UPDATE', [loanId]);
  if (!l || l.status === 'repaid' || D(l.outstanding).lte(0)) return;
  if (l.suspended_until && new Date(l.suspended_until).getTime() > at.getTime()) {
    await scheduleInstallment(tx, l.world_id, l.company_id, l.id, n, new Date(l.suspended_until));
    return;
  }
  const already = await maybeOne<{ status: string }>(tx, 'SELECT status FROM loan_installments WHERE loan_id = $1 AND n = $2 FOR UPDATE', [l.id, n]);
  if (already?.status === 'paid') return;
  const base = l.rate_type === 'variable' ? await baseRateAt(tx, l.world_id, at) : D(l.base_rate);
  const rate = base.plus(l.spread);
  const { interest, principal } = nextInstallment(D(l.outstanding), rate, l.installments_left);
  if (!already) {
    await tx.query(`INSERT INTO loan_installments(loan_id, n, due_at, principal_due, interest_due, rate) VALUES ($1,$2,$3,$4,$5,$6)`,
      [l.id, n, at, principal.toFixed(2), interest.toFixed(2), rate.toFixed(6)]);
  }
  const inst = await one<{ principal_due: string; interest_due: string }>(tx, 'SELECT principal_due, interest_due FROM loan_installments WHERE loan_id = $1 AND n = $2', [l.id, n]);
  const total = D(inst.principal_due).plus(inst.interest_due);
  // v3.5.3 §5.1 R: le rate non si pagano col fido (nessun finanziamento degli interessi con nuovo credito).
  const available = await lockOwnCash(tx, l.company_id);
  if (available.lt(total)) {
    await tx.query(`UPDATE loan_installments SET status = 'missed' WHERE loan_id = $1 AND n = $2`, [l.id, n]);
    await setStatus(tx, l.company_id, 'distress', `rata ${n} del prestito non pagata (€ ${total.toFixed(2)}).`);
    await scheduleInstallment(tx, l.world_id, l.company_id, l.id, n, new Date(at.getTime() + 24 * 3600_000));
    return;
  }
  await postEntry(tx, { companyId: l.company_id, eventId: `loan:${l.id}:${n}`, postingKey: 'installment', effectiveAt: at, description: `Rata ${n} del prestito (${(rate.toNumber() * 100).toFixed(2)}%)`,
    lines: [...(D(inst.principal_due).gt(0) ? [{ accountCode: '2100', debit: inst.principal_due }] : []), ...(D(inst.interest_due).gt(0) ? [{ accountCode: '5700', debit: inst.interest_due }] : []),
      { accountCode: '1000', credit: total.toFixed(2) }] });
  const outstanding = D(l.outstanding).minus(inst.principal_due);
  const left = l.installments_left - 1;
  await tx.query(`UPDATE loan_installments SET status = 'paid', paid_at = $3 WHERE loan_id = $1 AND n = $2`, [l.id, n, at]);
  await tx.query(`UPDATE loans SET outstanding = $2, installments_left = $3, status = CASE WHEN $2::numeric <= 0 THEN 'repaid'::loan_status ELSE status END WHERE id = $1`,
    [l.id, outstanding.toFixed(2), left]);
  if (outstanding.gt(0) && left > 0) await scheduleInstallment(tx, l.world_id, l.company_id, l.id, n + 1, new Date(at.getTime() + SEASON_MS));
  await updateCrisisState(tx, l.world_id, l.company_id, at);
}

export async function repayLoan(tx: Tx, i: { companyId: string; loanId: string; amount: number; at: Date }) {
  const l = await maybeOne<{ outstanding: string; world_id: string; status: string }>(tx, 'SELECT outstanding, world_id, status FROM loans WHERE id = $1 AND company_id = $2 FOR UPDATE', [i.loanId, i.companyId]);
  if (!l || l.status === 'repaid') throw new DomainError('NOT_FOUND', 'Prestito inesistente o estinto');
  const amount = roundCent(Math.min(i.amount, Number(l.outstanding)));
  if (amount.lte(0)) throw new DomainError('VALIDATION_ERROR', 'Importo non valido');
  const available = await lockOwnCash(tx, i.companyId); // v3.5.3: niente estinzioni col fido
  if (available.lt(amount)) throw new DomainError('INSUFFICIENT_FUNDS', 'Liquidità disponibile insufficiente', { required: amount.toFixed(2), available: available.toFixed(2) });
  await postEntry(tx, { companyId: i.companyId, eventId: `loan-prepay:${i.loanId}:${i.at.getTime()}`, postingKey: 'prepayment', effectiveAt: i.at, description: 'Rimborso anticipato del prestito',
    lines: [{ accountCode: '2100', debit: amount.toFixed(2) }, { accountCode: '1000', credit: amount.toFixed(2) }] });
  const left = D(l.outstanding).minus(amount);
  await tx.query(`UPDATE loans SET outstanding = $2, status = CASE WHEN $2::numeric <= 0 THEN 'repaid'::loan_status ELSE status END WHERE id = $1`, [i.loanId, left.toFixed(2)]);
  return { outstanding: left.toFixed(2) };
}

/**
 * Ristrutturazione (§17): ammessa in difficoltà. Rate sospese per un'annata, durata allungata di due,
 * arretrati riportati nel residuo (nessuna cancellazione di debito). Credito ordinario bloccato.
 */
export async function restructure(tx: Tx, i: { worldId: string; companyId: string; at: Date }) {
  const c = await one<{ status: string }>(tx, 'SELECT status FROM companies WHERE id = $1 FOR UPDATE', [i.companyId]);
  if (c.status !== 'distress') throw new DomainError('CONTRACT_INELIGIBLE', 'La ristrutturazione si chiede solo in difficoltà (pagamenti scaduti)');
  const loans = await many<{ id: string; installments_left: number }>(tx, `SELECT id, installments_left FROM loans WHERE company_id = $1 AND status = 'active' FOR UPDATE`, [i.companyId]);
  if (loans.length === 0) throw new DomainError('CONTRACT_INELIGIBLE', 'Nessun prestito da ristrutturare');
  const until = new Date(i.at.getTime() + credit.restructuring.suspendSeasons * SEASON_MS);
  for (const l of loans) {
    await tx.query(`UPDATE loan_installments SET status = 'scheduled' WHERE loan_id = $1 AND status = 'missed'`, [l.id]);
    await tx.query(`DELETE FROM loan_installments WHERE loan_id = $1 AND status = 'scheduled'`, [l.id]);
    await tx.query(`UPDATE loans SET status = 'restructured', suspended_until = $2, installments_left = installments_left + $3, term_seasons = term_seasons + $3 WHERE id = $1`,
      [l.id, until, credit.restructuring.extendSeasons]);
    const maxN = await one<{ n: number }>(tx, 'SELECT coalesce(max(n),0)::int AS n FROM loan_installments WHERE loan_id = $1', [l.id]);
    await scheduleInstallment(tx, i.worldId, i.companyId, l.id, maxN.n + 1, until);
  }
  await tx.query(`UPDATE companies SET status = 'restructuring' WHERE id = $1`, [i.companyId]);
  await notify(tx, { worldId: i.worldId, companyId: i.companyId, type: 'COMPANY_STATUS',
    message: `Piano di ristrutturazione: rate sospese fino a ${until.toISOString()}, durata allungata di ${credit.restructuring.extendSeasons} annate.` });
  return { status: 'restructuring', suspendedUntil: until.toISOString() };
}

export async function financeOverview(q: Queryable, worldId: string, companyId: string, at: Date) {
  const rating = await computeRating(q, companyId, at);
  const c = await one<{ status: string }>(q, 'SELECT status FROM companies WHERE id = $1', [companyId]);
  const loans = await many<{ id: string; product: string; principal: string; outstanding: string; rate_type: string; base_rate: string; spread: string; rating: string;
    term_seasons: number; installments_left: number; status: string; issued_at: Date; suspended_until: Date | null }>(q,
    'SELECT * FROM loans WHERE company_id = $1 ORDER BY issued_at DESC', [companyId]);
  const inst = await many<{ loan_id: string; n: number; due_at: Date; principal_due: string; interest_due: string; status: string }>(q,
    `SELECT i.* FROM loan_installments i JOIN loans l ON l.id = i.loan_id WHERE l.company_id = $1 ORDER BY i.due_at DESC LIMIT 40`, [companyId]);
  const next = await many<{ execute_at: Date; payload: { loanId: string } }>(q,
    `SELECT execute_at, payload FROM scheduled_events WHERE company_id = $1 AND type = 'LOAN_PAYMENT' AND status = 'pending' ORDER BY execute_at`, [companyId]);
  const closings = await many<{ season_no: number; revenue: string; ebitda: string; depreciation: string; pretax: string; loss_used: string; taxable: string; tax_rate: string; tax: string; net_income: string }>(q,
    'SELECT * FROM season_closings WHERE company_id = $1 ORDER BY season_no DESC LIMIT 12', [companyId]);
  const taxes = await many<{ season_no: number; amount: string; paid: string; due_at: Date }>(q, 'SELECT * FROM tax_payments WHERE company_id = $1 ORDER BY season_no DESC', [companyId]);
  const losses = await many<{ origin_season: number; remaining: string; expiry_season: number }>(q,
    'SELECT origin_season, remaining, expiry_season FROM tax_loss_carryforwards WHERE company_id = $1 AND remaining > 0 ORDER BY origin_season', [companyId]);
  const macro = await one<{ base_rate: string; inflation: string; output_gap: string; season_no: number }>(q,
    `SELECT m.* FROM macro_states m JOIN seasons s ON s.world_id = m.world_id AND s.season_no = m.season_no WHERE m.world_id = $1 AND s.starts_at <= $2 ORDER BY m.season_no DESC LIMIT 1`, [worldId, at]);
  const world = await one<{ tax_rate: string }>(q, 'SELECT tax_rate FROM worlds WHERE id = $1', [worldId]);
  // v3.0 §6: fatturato esterno dell'annata, costi amministrativi maturati e aliquota marginale corrente.
  const adm = await maybeOne<{ revenue: string; admin_cost: string }>(q,
    `SELECT r.revenue, r.admin_cost FROM company_season_revenue r JOIN seasons s ON s.world_id = $3 AND s.season_no = r.season_no
      WHERE r.company_id = $1 AND s.starts_at <= $2 AND s.ends_at > $2`, [companyId, at, worldId]);
  const seasonRevenue = Number(adm?.revenue ?? 0);
  const bracket = administration.brackets.find((b) => b.to === null || seasonRevenue < b.to)!;
  return {
    status: c.status, taxRate: world.tax_rate,
    administration: { revenue: D(adm?.revenue ?? 0).toFixed(2), accrued: D(adm?.admin_cost ?? 0).toFixed(2), marginalRate: bracket.rate,
      nextThreshold: bracket.to, brackets: administration.brackets.map((b) => ({ ...b })) },
    structuralCosts: { ...structuralCosts }, macro: { season: macro.season_no, baseRate: macro.base_rate, inflation: macro.inflation, outputGap: macro.output_gap },
    rating: { score: rating.score, cls: rating.cls, provisional: rating.provisional, components: rating.components, debt: rating.debt, debtService: rating.debtService, equity: rating.equity },
    creditLine: await (async () => { const { creditLine, grantedFido } = await import('./credit'); const l = await creditLine(q, companyId, at); const g = await grantedFido(q, companyId);
      return { rating: l.rating, cap: Math.floor(l.cap), loans: l.loans, fidoGranted: Number(g.limit.toFixed(2)), fidoRate: g.rate, formula: Math.floor(l.formula), headroom: Math.floor(Math.max(0, l.cap - l.loans - Number(g.limit))), equity: Math.floor(l.equity) }; })(),
    products: credit.products.map((p) => ({ code: p.code, name: p.name, maxSeasons: p.maxSeasons, ltv: p.ltv, rateType: p.rateType,
      limit: Math.max(0, Math.floor(rating.collateral[p.code as keyof typeof rating.collateral] * Number(p.ltv) * (rating.provisional ? Number(credit.startupHaircut) : 1) - loans.filter((l) => l.product === p.code && l.status !== 'repaid').reduce((s, l) => s + Number(l.outstanding), 0))) })),
    loans: loans.map((l) => ({ id: l.id, product: l.product, name: productOf(l.product)?.name ?? l.product, principal: l.principal, outstanding: l.outstanding, rateType: l.rate_type,
      rate: D(l.base_rate).plus(l.spread).toFixed(4), spread: l.spread, rating: l.rating, termSeasons: l.term_seasons, installmentsLeft: l.installments_left, status: l.status,
      issuedAt: new Date(l.issued_at).toISOString(), suspendedUntil: l.suspended_until ? new Date(l.suspended_until).toISOString() : null,
      nextDueAt: next.find((e) => e.payload.loanId === l.id)?.execute_at ? new Date(next.find((e) => e.payload.loanId === l.id)!.execute_at).toISOString() : null })),
    installments: inst.map((x) => ({ loanId: x.loan_id, n: x.n, dueAt: new Date(x.due_at).toISOString(), principal: x.principal_due, interest: x.interest_due, status: x.status })),
    closings: closings.map((x) => ({ season: x.season_no, revenue: x.revenue, ebitda: x.ebitda, depreciation: x.depreciation, pretax: x.pretax, lossUsed: x.loss_used,
      taxable: x.taxable, taxRate: x.tax_rate, tax: x.tax, netIncome: x.net_income })),
    taxes: taxes.map((x) => ({ season: x.season_no, amount: x.amount, paid: x.paid, dueAt: new Date(x.due_at).toISOString() })),
    losses: losses.map((x) => ({ origin: x.origin_season, remaining: x.remaining, expiry: x.expiry_season })),
  };
}

export { toMoneyString };
