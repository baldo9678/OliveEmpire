import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE_PATH, createRegistry, loadBalance } from '@olive/balance/v3522';
import { cultivarOperationWindows, irrigationInstallPlan, RECOVERED_OFFSET_WEIGHTS, starterGrantOptions } from '@olive/simulation/v3522';
import { assertBalanceSnapshot, assertWorldsOnCurrentBalance, many, one, reconcile, registerBalanceVersion, type Pool } from '@olive/database';
import { freshDatabase } from './helpers';

/** M00 — versionamento del Balance v3.5.22 in balance_versions, senza effetti sui mondi legacy. PostgreSQL isolato. */
let pool: Pool;
let worldId: string;
beforeAll(async () => { ({ pool, worldId } = await freshDatabase('2026-11-23T00:00:00.000Z', { recurring: false })); });
afterAll(async () => pool?.end());

/** 3.5.22.5 (P0-18, P0-19, P0-20): chiavi approvate, rimosse prima dei confronti profondi con le release archiviate. */
const V35225_KEYS = ['packaging.tare_kg_by_format', 'packaging.container_cleaning_eur', 'clock.empty_return_utc_hour'];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function stripV35225(d: any) { delete d.packaging.tare_kg_by_format; delete d.packaging.container_cleaning_eur; delete d.clock.empty_return_utc_hour; for (const k of V35225_KEYS) delete d.meta.pending_notes[k]; stripV35226(d); }
/** 3.5.22.6 (P0-13): massimale del credito fornitori. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function stripV35226(d: any) { delete d.market.supplier_credit_cap; delete d.meta.pending_notes['market.supplier_credit_cap']; stripV35229(d); }
const V35229_PENDING = ['commercial.customer_size_distribution', 'commercial.b2b_aggregation_min_window_h', 'commercial.retail.rental_site_permission'];
/** 3.5.22.9 (P0-15, P0-16, P0-17, MIG-DISC-26, termini d'incasso): unici valori cambiati. */
function stripV35229(d: any) {
  delete d.commercial.customer_size_distribution; delete d.commercial.b2b_aggregation_min_window_h; delete d.commercial.payment_terms_sim_days;
  delete d.commercial.retail.rental_site_permission; delete d.commercial.retail.build_real_h;
  for (const k of V35229_PENDING) delete d.meta.pending_notes[k];
  stripV352210(d);
}
/** 3.5.22.10 (P0-21, DEC-148, garanzie, DEC-149): normalizzazione del rating e prodotto per finalità, unici valori cambiati. */
function stripV352210(d: any) { stripV352211(d); d.finance.rating_function_normalization = null; delete d.finance.purpose_product; delete d.meta.pending_notes['finance.rating_function_normalization']; }
/** 3.5.22.11 (P0-10, P0-11 IN, MIG-DISC-31/34): superficie e durate del centro, retrofit IN, usi del fido, soglia di saturazione pending, startup. */
function stripV352211(d: any) {
  stripV352212(d);
  d.research.center_area_m2 = null; delete d.research.center_new_h; delete d.research.center_expand_h; delete d.research.center_land_to_cover; d.research.retrofit_prices = null;
  for (const k of ['revolving_eligible_uses', 'revolving_excluded_uses', 'revolving_saturation_threshold', 'startup_capacity_fraction']) delete d.finance[k];
  delete d.meta.pending_notes['research.retrofit_prices.other_areas']; delete d.meta.pending_notes['finance.revolving_saturation_threshold'];
  d.meta.pending_notes['research.center_area_m2'] = 'Research center space unresolved.'; d.meta.pending_notes['research.retrofit_prices'] = 'Physical activation costs other than IN incremental percentages missing.';
}

/** 3.5.22.17: sola ripartizione delle finestre di maturazione. */
function stripV352217(d: any) { delete d.agriculture.harvest_maturity; }
/** 3.5.22.16 (M12-B10): classificazione amministrativa dei distretti e fonti. */
function stripV352216(d: any) { stripV352217(d); for (const x of d.land.districts) { delete x.comune; delete x.provincia; delete x.regione; } delete d.meta.region_sources; }
/** 3.5.22.15 (M12-B08): penale di recesso GDO/PL come chiave propria. */
function stripV352215(d: any) { stripV352216(d); delete d.commercial.gdo_withdrawal_penalty; }

/** 3.5.22.14 (M11-S02): regole della vacanza, dell'inattività, attivazione Premium, scelta della durata del piano. */
function stripV352214(d: any) {
  stripV352215(d);
  for (const k of ['vacation_rules', 'inactivity_rules', 'inactive_liquidation_rules', 'premium_activation']) delete d.account[k];
  d.finance.revolving_saturation_plan_duration_choice = null;
  delete d.meta.pending_notes['account.inactive_liquidation_rules'];
  d.meta.pending_notes['finance.revolving_saturation_plan_duration_choice'] = "Plan terms approved 3.5.22.13 (duration within finance.restructure_annate) but the Master does not say who chooses the duration nor what happens if the company does not convert: conversion only on the company's explicit choice, draws blocked from the trigger; default or deadline to be approved.";
}

/** 3.5.22.13 (M11-S01): regole del voto (DEC-203), attività del consigliere, termini del piano da saturazione, fattibilità delle commesse. */
function stripV352213(d: any) {
  stripV352214(d);
  d.consortium.succession_vote_rules = null; delete d.consortium.board_inactivity_activity; delete d.consortium.contract_feasibility_rule;
  delete d.finance.revolving_saturation_plan_terms; delete d.finance.revolving_saturation_plan_duration_choice;
  delete d.meta.pending_notes['finance.revolving_saturation_plan_duration_choice'];
  d.meta.pending_notes['consortium.succession_vote_rules'] = 'Extraordinary succession vote approved in principle (within 48 real hours, no seniority succession) but electorate, candidacy, quorum, majority, tie-break, no-candidate/no-participation outcome, mandate start and simultaneous vacancies still need owner approval: vote not activatable.';
  d.meta.pending_notes['finance.revolving_saturation_plan_terms'] = 'Saturation threshold 0.80 approved 3.5.22.12; persistence over finance.saturated_plan_annate triggers the plan, but plan terms (duration, rate, conversion, effect on draws) are not defined: plan not created.';
  const order = ['agriculture.climate.historical_daily_data', 'logistics.distance_matrix_km', 'research.retrofit_prices.other_areas', 'market.npc_offer_seed_required', 'market.supplier_minimum_by_sku', 'market.contract_quote_expiry_h', 'consortium.succession_vote_rules', 'progression.p2p_anti_wash', 'finance.revolving_saturation_plan_terms'];
  const pn = d.meta.pending_notes; d.meta.pending_notes = Object.fromEntries(order.filter((k) => k in pn).map((k) => [k, pn[k]]));
}

/** 3.5.22.12 (P0-24, saturazione del fido): scadenze consortili, governo del consiglio, soglia 0,80; voto e termini del piano pending. */
function stripV352212(d: any) {
  stripV352213(d);
  for (const k of ['contract_deadline_rules', 'board_mandate', 'board_inactivity_h', 'succession_vote_h', 'succession_vote_rules']) delete d.consortium[k];
  d.finance.revolving_saturation_threshold = null;
  delete d.meta.pending_notes['consortium.succession_vote_rules']; delete d.meta.pending_notes['finance.revolving_saturation_plan_terms'];
  d.meta.pending_notes['consortium.contract_deadline_rules'] = 'Deadline by product/season and exceptional board succession need explicit validated rules.';
  d.meta.pending_notes['finance.revolving_saturation_threshold'] = 'Intermediate saturation threshold (persistent use level and duration that blocks increases and triggers the plan) not defined; saturation component inactive.';
  const order = ['agriculture.climate.historical_daily_data', 'logistics.distance_matrix_km', 'research.retrofit_prices.other_areas', 'market.npc_offer_seed_required', 'market.supplier_minimum_by_sku', 'market.contract_quote_expiry_h', 'consortium.contract_deadline_rules', 'progression.p2p_anti_wash', 'finance.revolving_saturation_threshold'];
  const pn = d.meta.pending_notes; d.meta.pending_notes = Object.fromEntries(order.filter((k) => k in pn).map((k) => [k, pn[k]]));
}

describe('M00: snapshot del Balance v3.5.22', () => {
  const reg = loadBalance();

  it('registrazione idempotente con hash del contenuto', async () => {
    const a = await registerBalanceVersion(pool, reg);
    const b = await registerBalanceVersion(pool, reg);
    expect(a.created).toBe(true);
    expect(b).toEqual({ id: a.id, created: false });
    const row = await one<{ version: string; config_hash: string }>(pool, 'SELECT version, config_hash FROM balance_versions WHERE id = $1', [a.id]);
    expect(row).toEqual({ version: '3.5.22.17', config_hash: reg.hash });
    await assertBalanceSnapshot(pool, reg);
  });

  it('lo snapshot salvato in jsonb ricostruisce lo stesso registro (stesso hash)', async () => {
    const row = await one<{ config: unknown }>(pool, `SELECT config FROM balance_versions WHERE version = '3.5.22.17'`);
    expect(createRegistry(row.config).hash).toBe(reg.hash);
  });

  it('stessa versione con contenuto diverso: rifiutata (versioni immutabili)', async () => {
    const d = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    d.land.fee = d.land.fee / 2;
    const altered = createRegistry(d);
    await expect(registerBalanceVersion(pool, altered)).rejects.toThrow(/hash diverso/);
    await expect(assertBalanceSnapshot(pool, altered)).rejects.toThrow(/diverso/);
    const n = await many(pool, `SELECT 1 FROM balance_versions WHERE version = '3.5.22.17'`);
    expect(n.length).toBe(1);
  });

  it('registrazioni concorrenti producono una sola riga', async () => {
    await pool.query(`DELETE FROM balance_versions WHERE version = '3.5.22.17'`);
    const r = await Promise.all([registerBalanceVersion(pool, reg), registerBalanceVersion(pool, reg), registerBalanceVersion(pool, reg)]);
    expect(r.filter((x) => x.created).length).toBe(1);
    expect(new Set(r.map((x) => x.id)).size).toBe(1);
  });

  it('la release 3.5.22 archiviata resta immutabile, coesiste con la 3.5.22.1 e si carica solo come snapshot di un mondo', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.sha256-6f145661.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('6f145661763528aa23f4727c8ac67fdf69ba15f8154db3c293943c7e8ab9ed73');
    const raw = JSON.parse(bytes.toString('utf8'));
    // come registro corrente la versione storica è rifiutata; come snapshot di un mondo è leggibile
    expect(() => createRegistry(raw)).toThrow(/non supportata/);
    const old = createRegistry(raw, 'archivio', '', { allowHistorical: true });
    expect(old.version).toBe('3.5.22');
    expect(old.pending.length).toBe(26);
    expect(old.isPending('agriculture.irrigation.installation_h')).toBe(true);
    // lo snapshot storico non decide nulla di ciò che non conteneva: nessuna età inventata, nessun tempo inventato
    expect(starterGrantOptions(old)).toEqual([]);
    expect(() => irrigationInstallPlan(old, 10)).toThrow();
    await pool.query('DELETE FROM balance_versions WHERE version = $1', ['3.5.22']);
    await pool.query(`INSERT INTO balance_versions(version, effective_season, config_hash, config, changelog) VALUES ('3.5.22', 1, $1, $2::jsonb, 'archivio')`, [old.hash, JSON.stringify(raw)]);
    const current = await registerBalanceVersion(pool, reg);
    const rows = await many<{ version: string; config_hash: string }>(pool, `SELECT version, config_hash FROM balance_versions WHERE version IN ('3.5.22','3.5.22.17') ORDER BY version`);
    expect(rows).toEqual([{ version: '3.5.22', config_hash: old.hash }, { version: '3.5.22.17', config_hash: reg.hash }]);
    expect(old.hash).not.toBe(reg.hash);
    expect(current.id).toBeTruthy();
  });

  it('la release 3.5.22.1 archiviata resta immutabile; i pesi recuperati del 3.5.22.2 producono le stesse finestre (DEC-028)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.1.sha256-c82ae912.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('c82ae912bf9345e0519ddb59332dd8d5d702eaa96c02b863e59cc556780b179d');
    const old = createRegistry(JSON.parse(bytes.toString('utf8')), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, old.isPending('agriculture.cumulative_scheduler')]).toEqual(['3.5.22.1', 25, true]);
    expect(reg.isPending('agriculture.cumulative_scheduler')).toBe(false);
    for (const c of Object.keys(reg.document.cultivars)) expect(cultivarOperationWindows(old, c)).toEqual(cultivarOperationWindows(reg, c));
    expect(reg.param('agriculture.phenology_offset_weights.passes')).toEqual(RECOVERED_OFFSET_WEIGHTS);
  });

  it('la release 3.5.22.2 archiviata resta immutabile; la 3.5.22.3 cambia solo i sette parametri industriali approvati (P0-03…P0-08, P0-23)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.2.sha256-2f754fc7.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('2f754fc70290d8718c8159290ac78cb036831fc6b6d4f9391c78aa8f0c8abafe');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.pending.length]).toEqual(['3.5.22.2', 24, 8]);
    const keys = ['industry.pack_process_time_share', 'industry.transfer_process_eur', 'industry.silo.underground_preparation_eur_m2', 'industry.wear.upgrade_wear_recovery',
      'industry.wear.revision_cost', 'industry.wear.revision_life_recovery', 'industry.wear.replacement_install_h'];
    for (const k of keys) { expect(old.isPending(k)).toBe(true); expect(reg.isPending(k)).toBe(false); }
    expect(keys.map((k) => reg.param(k))).toEqual([0.4, { olives_eur_kg: 0.01, oil_eur_L: 0.01 }, 200, 0.2, 0.3, 0.25, 24]);
    expect(reg.param('industry.wear.revision_max_per_asset')).toBe(1);
    // nessun altro valore cambiato: confronto profondo dopo aver rimosso le chiavi approvate e i metadati di release
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    for (const d of [raw, cur]) {
      delete d.industry.pack_process_time_share; delete d.industry.transfer_process_eur; delete d.industry.silo.underground_preparation_eur_m2;
      for (const k of ['upgrade_wear_recovery', 'revision_cost', 'revision_life_recovery', 'revision_max_per_asset', 'replacement_install_h']) delete d.industry.wear[k];
      for (const k of keys) delete d.meta.pending_notes[k];
      delete d.meta.version; delete d.meta.release_notes; delete d.property.construction_SAL; stripV35225(d);
    }
    expect(cur).toEqual(raw);
  });

  it('la release 3.5.22.3 archiviata resta immutabile; la 3.5.22.4 rimuove solo il SAL (decisione del proprietario che supera DEC-047)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.3.sha256-c17176a6.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('c17176a69a163f63122e32d27a815a5519ffb67b59f8aa503e63958eadead76f');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.pending.length]).toEqual(['3.5.22.3', 17, 8]);
    expect(old.param('property.construction_SAL')).toEqual([0.3, 0.4, 0.3]);
    expect(() => reg.param('property.construction_SAL')).toThrow(/inesistente/);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    for (const d of [raw, cur]) { delete d.property.construction_SAL; delete d.meta.version; delete d.meta.release_notes; stripV35225(d); }
    expect(cur).toEqual(raw);
    expect(old.hash).not.toBe(reg.hash);
  });

  it('la release 3.5.22.4 archiviata resta immutabile; la 3.5.22.5 cambia solo tare, pulizia e ora del reso (P0-18, P0-19, P0-20)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.4.sha256-ba7a2460.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('ba7a24608214c0e1aca07a502454b2e9ee6d0091eadfa8fa8d8bb14fba5ee06e');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.pending.length]).toEqual(['3.5.22.4', 17, 8]);
    for (const k of V35225_KEYS) { expect(old.isPending(k)).toBe(true); expect(reg.isPending(k)).toBe(false); }
    expect(reg.param('packaging.tare_kg_by_format')).toEqual({ PK01: 0.25, PK02: 0.4, PK03: 0.5, PK04: 8, PK05: 0.35, PK06: 0.5, PK07: 0.3, PK08: 60, PK09: 0.15, PK10: 0.4, carton: 0.3, pallet: 25 });
    expect(reg.param('packaging.container_cleaning_eur')).toEqual({ PK04: 5, PK08: 15 });
    expect(reg.param('clock.empty_return_utc_hour')).toBe(20);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; stripV35225(d); }
    expect(cur).toEqual(raw);
    expect(old.hash).not.toBe(reg.hash);
  });

  it('la release 3.5.22.5 archiviata resta immutabile; la 3.5.22.6 cambia solo il massimale del credito fornitori (P0-13)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.5.sha256-d7da0bd3.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('d7da0bd39da6bced0b48c461507bb1c8522ae58235fc1aeddbc013277e022bcd');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.5', 14, '3.5.22.17', 8]);
    expect(old.isPending('market.supplier_credit_cap')).toBe(true);
    expect(reg.isPending('market.supplier_credit_cap')).toBe(false);
    expect(reg.param('market.supplier_credit_cap')).toEqual({ prudential_equity_fraction: 0.2 });
    // anticipi e giorni di saldo per punteggio invariati
    expect(reg.param('market.supplier_credit')).toEqual(old.param('market.supplier_credit'));
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; stripV35226(d); }
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.5.sha256-155ae495.md'));
    expect(createHash('sha256').update(master).digest('hex')).toBe('155ae495c632d22a07c0779760c62bbfad4280c2caa5825fe2aa934585abf04d');
  });

  it('la release 3.5.22.6 archiviata resta immutabile; 3.5.22.7 e 3.5.22.8 non cambiano alcun valore (solo decisioni su aste, debiti e subentro nei terreni)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.6.sha256-b93c60cc.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('b93c60cce49098a4b800de1ebd6a27be646c2fb39f4d990634bc4e57484b7253');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.6', 13, '3.5.22.17', 8]);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; stripV35229(d); }
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.6.sha256-c0a3b2a3.md'));
    expect(createHash('sha256').update(master).digest('hex')).toBe('c0a3b2a3167e0bd70cbe84962ba2c104b3de7c627ca2c65c3cb1ab4cac2e35a0');
  });

  it('la release 3.5.22.7 archiviata resta immutabile; la 3.5.22.8 non cambia alcun valore (solo subentro nei terreni)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.7.sha256-9fc62b4e.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('9fc62b4e68a465260a2869f69069744398b9b0932ee22ddbc1084d9ab455d519');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.7', 13, '3.5.22.17', 8]);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect(cur.meta.release_notes.slice(0, raw.meta.release_notes.length)).toEqual(raw.meta.release_notes);
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; stripV35229(d); }
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.7.sha256-ee68a39c.md'));
    expect(createHash('sha256').update(master).digest('hex')).toBe('ee68a39c1c2192dc888897ea74c92e49a4e51bc43d3b48c50dbcf5f513e8aedc');
  });

  it('la release 3.5.22.8 archiviata resta immutabile; la 3.5.22.9 cambia solo P0-15, P0-16, P0-17, durata del centro vendita e termini d’incasso', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.8.sha256-36e76034.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('36e76034fe7eb422a95daea36cb778c80998285c571610642d41d87d61b4555d');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.8', 13, '3.5.22.17', 8]);
    expect(reg.param('commercial.b2b_aggregation_min_window_h')).toBe(24);
    expect(reg.param('commercial.retail.build_real_h')).toBe(12);
    expect(reg.param('commercial.retail.rental_site_permission')).toBe(true);
    expect(reg.param('commercial.payment_terms_sim_days')).toEqual({ diretta: 0, ecommerce: 0, HoReCa: 30, grossista: 45, distributore: 45, GDO: 60, private_label: 60 });
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; stripV35229(d); }
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.8.sha256-65d02ac4.md'));
    expect(createHash('sha256').update(master).digest('hex')).toBe('65d02ac491a11a954e38338f3cc400402f3e23442374a0052afe533d33862bd5');
  });

  it('la release 3.5.22.9 archiviata resta immutabile; la 3.5.22.10 cambia solo normalizzazione del rating (P0-21) e prodotto per finalità (DEC-149)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.9.sha256-4aa9cc6c.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('4aa9cc6c712f6234901052e1429a695243524d5e0d4ddd577c25b01834959143');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.9', 10, '3.5.22.17', 8]);
    expect(old.isPending('finance.rating_function_normalization')).toBe(true);
    expect(reg.isPending('finance.rating_function_normalization')).toBe(false);
    expect(reg.param('finance.rating_function_normalization.dscr_points')).toEqual([[0.8, 0], [1, 25], [1.3, 60], [2, 85], [3, 100]]);
    expect(reg.param('finance.rating_function_normalization.equity_ratio_points')).toEqual([[0, 0], [0.1, 25], [0.25, 50], [0.4, 75], [0.6, 100]]);
    expect(reg.param('finance.purpose_product.grove_renewal')).toBe('equipment');
    // pesi, soglie, tassi, cap, LTV e durate invariati
    for (const k of ['rating_weights', 'rating_scores', 'rating_cap', 'dscr', 'rates', 'ltv', 'duration_annate', 'grace_h', 'restructure_annate', 'restructure_rate']) expect(reg.param(`finance.${k}`)).toEqual(old.param(`finance.${k}`));
    expect(reg.param('market.supplier_credit_cap')).toEqual({ prudential_equity_fraction: 0.2 });
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect(cur.meta.release_notes.slice(0, raw.meta.release_notes.length)).toEqual(raw.meta.release_notes);
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; stripV352210(d); }
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.9.sha256-a93aee41.md'));
    expect(createHash('sha256').update(master).digest('hex')).toBe('a93aee41b1e5a72025b23d2d2f4faa42126f0d2d512729c77dc1b2d91850102d');
  });

  it('la release 3.5.22.10 archiviata resta immutabile; la 3.5.22.11 cambia solo centro (P0-10), retrofit IN (P0-11), fido e startup', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.10.sha256-0bcb71e2.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('0bcb71e2f53b2f975c8f5536ac2d11c507da11789fa33fd24d8e4f965f3773d3');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.10', 9, '3.5.22.17', 8]);
    expect(old.isPending('research.center_area_m2')).toBe(true);
    expect(reg.isPending('research.center_area_m2')).toBe(false);
    expect(reg.param('research.center_area_m2')).toEqual([25, 60, 150, 350, 750]);
    expect([reg.param('research.center_new_h'), reg.param('research.center_expand_h')]).toEqual([reg.param<number[]>('property.office_new_h').slice(0, 5), reg.param<number[]>('property.office_expand_h').slice(0, 5)]);
    expect(reg.param('research.center_land_to_cover')).toBe(reg.param('property.office_land_to_cover'));
    expect(reg.param('research.retrofit_prices.IN.cumulative_fraction_L10')).toBe(0.2);
    expect(reg.isPending('research.retrofit_prices.other_areas')).toBe(true);
    expect(reg.param('finance.startup_capacity_fraction')).toBe(0.5);
    expect(old.isPending('research.center_area_m2')).toBe(true);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect(cur.meta.release_notes.slice(0, raw.meta.release_notes.length)).toEqual(raw.meta.release_notes);
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; }
    stripV352211(cur);
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.10.sha256-9edd74e2.md'));
    expect(createHash('sha256').update(master).digest('hex')).toBe('9edd74e22a7f099bcb442cb24e4d78e42e7068c377fac51529162ac4e05f0e01');
  });

  it('la release 3.5.22.11 archiviata resta immutabile; la 3.5.22.12 cambia solo scadenze consortili e governo (P0-24) e soglia di saturazione', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.11.sha256-c8af2e94.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('c8af2e9428c9287f746a3436c7b0aea74055e1dde7ba53d5c05b8aa5bf12c4f5');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.11', 9, '3.5.22.17', 8]);
    expect(old.isPending('consortium.contract_deadline_rules')).toBe(true);
    expect(old.isPending('finance.revolving_saturation_threshold')).toBe(true);
    expect(reg.param('consortium.contract_deadline_rules.fresh_h')).toBe(12);
    expect(reg.param('consortium.contract_deadline_rules.bulk_h')).toBe(48);
    expect(reg.param('consortium.contract_deadline_rules.pack_h')).toBe(72);
    expect([reg.param('consortium.board_inactivity_h'), reg.param('consortium.succession_vote_h'), reg.param('consortium.board_mandate')]).toEqual([168, 48, 'indefinite']);
    expect(reg.param('finance.revolving_saturation_threshold')).toBe(0.8);
    expect([reg.param('finance.saturated_block_increase_annate'), reg.param('finance.saturated_plan_annate')]).toEqual([2, 4]);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect(cur.meta.release_notes.slice(0, raw.meta.release_notes.length)).toEqual(raw.meta.release_notes);
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; }
    stripV352212(cur);
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.11.sha256-01a35e90.md'));
    expect(createHash('sha256').update(master).digest('hex')).toBe('01a35e90d43f8b8a19807ebf3cbaae460f6b51d053b51b5bb51d4ba8d1bc3565');
  });

  it('la release 3.5.22.12 archiviata resta immutabile; la 3.5.22.13 cambia solo regole del voto, attività del consigliere, piano da saturazione e fattibilità', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.12.sha256-2bbd5ef6.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex').slice(0, 8)).toBe('2bbd5ef6');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.12', 9, '3.5.22.17', 8]);
    expect(old.isPending('consortium.succession_vote_rules')).toBe(true);
    expect(old.isPending('finance.revolving_saturation_plan_terms')).toBe(true);
    expect(reg.isPending('consortium.succession_vote_rules')).toBe(false);
    expect(reg.param('consortium.succession_vote_rules.tie_break')).toEqual(['longest_membership', 'earliest_candidacy']);
    expect([reg.param('consortium.succession_vote_rules.candidacy_h'), reg.param('consortium.succession_vote_rules.voting_h'), reg.param('consortium.succession_vote_rules.quorum_fraction')]).toEqual([24, 24, 0.5]);
    expect(reg.param('finance.revolving_saturation_plan_terms.amortization')).toBe('french');
    expect([reg.param('finance.restructure_annate'), reg.param('finance.restructure_rate')]).toEqual([[4, 12], 0.06]);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect(cur.meta.release_notes.slice(0, raw.meta.release_notes.length)).toEqual(raw.meta.release_notes);
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; }
    stripV352213(cur);
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.12.sha256-7bccfa57.md'));
    expect(createHash('sha256').update(master).digest('hex').slice(0, 8)).toBe('7bccfa57');
  });

  it('la release 3.5.22.13 archiviata resta immutabile; la 3.5.22.14 cambia solo regole di vacanza, inattività, Premium e scelta della durata del piano', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.13.sha256-73642ef9.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex').slice(0, 8)).toBe('73642ef9');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.13', 8, '3.5.22.17', 8]);
    expect(old.isPending('finance.revolving_saturation_plan_duration_choice')).toBe(true);
    expect(reg.param('finance.revolving_saturation_plan_duration_choice')).toMatchObject({ choice_window_h: 24, default_annate: 12, chooser: 'company' });
    expect(reg.isPending('account.inactive_liquidation_rules')).toBe(true);
    expect([reg.param('account.vacation_max_days'), reg.param('account.vacation_budget_rolling_days'), reg.param('account.vacation_budget_period_days')]).toEqual([14, 28, 365]);
    expect(reg.param<string>('account.vacation_rules.budget_unit')).toMatch(/real hours/);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect(cur.meta.release_notes.slice(0, raw.meta.release_notes.length)).toEqual(raw.meta.release_notes);
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; }
    stripV352214(cur);
    const order = Object.keys(raw.meta.pending_notes); const pn = cur.meta.pending_notes; cur.meta.pending_notes = Object.fromEntries(order.map((k) => [k, pn[k]]));
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.13.sha256-9364379c.md'));
    expect(createHash('sha256').update(master).digest('hex').slice(0, 8)).toBe('9364379c');
  });

  it('la release 3.5.22.14 archiviata resta immutabile; la 3.5.22.15 aggiunge solo la penale di recesso GDO/PL (M12-B08)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.14.sha256-f7db45ab.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex').slice(0, 8)).toBe('f7db45ab');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, old.pending.length, reg.version, reg.pending.length]).toEqual(['3.5.22.14', 8, '3.5.22.17', 8]);
    expect(() => old.param('commercial.gdo_withdrawal_penalty')).toThrow(/inesistente/);
    expect([reg.param('commercial.gdo_withdrawal_penalty'), reg.param('commercial.b2b_failure_penalty')]).toEqual([0.1, 0.1]);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect(cur.meta.release_notes.slice(0, raw.meta.release_notes.length)).toEqual(raw.meta.release_notes);
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; }
    stripV352215(cur);
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.14.sha256-c79a241d.md'));
    expect(createHash('sha256').update(master).digest('hex').slice(0, 8)).toBe('c79a241d');
  });

  it('la release 3.5.22.15 archiviata resta immutabile; la 3.5.22.16 aggiunge solo comune, provincia e regione dei distretti (M12-B10)', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.15.sha256-ca74c974.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex').slice(0, 8)).toBe('ca74c974');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    expect([old.version, reg.version]).toEqual(['3.5.22.15', '3.5.22.17']);
    const ds = reg.param<Array<{ district_id: string; regione?: string }>>('land.districts');
    expect(ds.length).toBe(48); expect(ds.every((x) => typeof x.regione === 'string' && x.regione.length > 0)).toBe(true);
    expect(old.param<Array<{ regione?: string }>>('land.districts').every((x) => x.regione === undefined)).toBe(true);
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect(cur.meta.release_notes.slice(0, raw.meta.release_notes.length)).toEqual(raw.meta.release_notes);
    for (const d of [raw, cur]) { delete d.meta.version; delete d.meta.release_notes; }
    stripV352216(cur);
    expect(cur).toEqual(raw);
    const master = readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Master_v3.5.22.15.sha256-4c016037.md'));
    expect(createHash('sha256').update(master).digest('hex').slice(0, 8)).toBe('4c016037');
  });

  it('3.5.22.16 archiviata immutabile; 3.5.22.17 aggiunge solo le quote di maturazione mensa e olio', async () => {
    const file = join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.16.sha256-999c4312.json');
    const bytes = readFileSync(file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('999c43125dc360544e0652d62e34f4f034918cd2ffa96c67b1e3d067a89670ff');
    const raw = JSON.parse(bytes.toString('utf8'));
    const old = createRegistry(structuredClone(raw), 'archivio', '', { allowHistorical: true });
    const cur = JSON.parse(readFileSync(DEFAULT_BALANCE_PATH, 'utf8'));
    expect([old.version, reg.version]).toEqual(['3.5.22.16', '3.5.22.17']);
    expect(raw.agriculture.harvest_maturity).toBeUndefined();
    expect(cur.agriculture.harvest_maturity).toEqual({ table: [0.5, 0.3, 0.2], oil: [0.25, 0.5, 0.25] });
    expect(reg.param('agriculture.harvest_maturity')).toEqual(cur.agriculture.harvest_maturity);
    // Tutti gli altri valori, inclusi i metadati storici, devono essere identici.
    cur.meta.version = raw.meta.version;
    stripV352217(cur);
    expect(cur).toEqual(raw);
    const archived = await registerBalanceVersion(pool, old);
    const current = await registerBalanceVersion(pool, reg);
    expect(archived.id).not.toBe(current.id);
    await assertBalanceSnapshot(pool, old);
    await assertBalanceSnapshot(pool, reg);
  });

  it('i mondi legacy restano sul proprio catalogo e in quadratura', async () => {
    await assertWorldsOnCurrentBalance(pool);
    const w = await one<{ version: string; engine_version: string }>(pool,
      'SELECT b.version, w.engine_version FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.id = $1', [worldId]);
    expect(w.engine_version).toBe('legacy');
    expect(w.version).not.toBe('3.5.22.16');
    expect(w.version).not.toBe('3.5.22.17');
    const companies = await many<{ id: string }>(pool, 'SELECT id FROM companies WHERE world_id = $1', [worldId]);
    for (const c of companies) expect((await reconcile(pool, c.id)).ok).toBe(true);
  });
});
