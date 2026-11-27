import { reviewCreditLine } from './credit';
import { DomainError, type CompanyDto } from '@olive/shared';
import { maybeOne, one, type Queryable, type Tx } from '../db';
import { cashPosition, ensureChartOfAccounts, postEntry } from './ledger';
import { notify, writeOutbox } from './outbox';
import { cultivars, starterKit } from '@olive/balance';
import { grantStarterOrchard } from './land-market';
import { D, startRegionFor } from '@olive/simulation';
import { purchaseRootedOrchard } from './land';
import { buildFacility, completeFacility } from './industry';

interface CompanyRow {
  id: string;
  world_id: string;
  name: string;
  status: string;
  created_at: Date;
  region_code: string;
  region_name: string;
}

const COMPANY_SELECT = `
  SELECT c.id, c.world_id, c.name, c.status, c.created_at, r.code AS region_code, r.name AS region_name
    FROM companies c JOIN regions r ON r.id = c.headquarters_region_id`;

async function toDto(q: Queryable, c: CompanyRow): Promise<CompanyDto> {
  return {
    id: c.id,
    name: c.name,
    regionCode: c.region_code,
    regionName: c.region_name,
    status: c.status,
    createdAt: new Date(c.created_at).toISOString(),
    cash: await cashPosition(q, c.id),
  };
}

/**
 * Crea l'azienda iniziale del giocatore (R §1): €250.000 di capitale, nessun terreno,
 * albero, impianto, personale, scorta o contratto. Una sola per utente per mondo,
 * garantito anche da indice univoco parziale (non solo dall'idempotency key).
 * Scrittura: Dare 1000 Liquidità / Avere 3000 Capitale sociale.
 */
export async function createInitialCompany(
  tx: Tx,
  input: { worldId: string; userId: string; name: string; regionCode?: string; cultivarCode?: string; now: Date },
): Promise<CompanyDto> {
  const world = await maybeOne<{ status: string; initial_capital: string; balance_version_id: string; starter_kit: boolean }>(
    tx,
    'SELECT status, initial_capital, balance_version_id, starter_kit FROM worlds WHERE id = $1',
    [input.worldId],
  );
  if (!world) throw new DomainError('NOT_FOUND', 'Mondo inesistente');
  if (world.status !== 'active') throw new DomainError('WORLD_NOT_ACTIVE', 'Il mondo non accetta nuove aziende');

  // Decisione del titolare (27/11/2026): il giocatore sceglie la cultivar; la sede va in una regione dove è predominante
  // (hub per le distanze). Senza cultivar (API precedente) vale la regione indicata con la sua cultivar tipica.
  const openRegions = (await tx.query<{ code: string }>(
    `SELECT r.code FROM regions r JOIN world_regions wr ON wr.region_id = r.id
      WHERE wr.world_id = $1 AND wr.enabled AND r.alpha_enabled AND r.balance_version_id = $2`, [input.worldId, world.balance_version_id])).rows.map((r) => r.code);
  let regionCode: string; let cultivarCode: string;
  if (input.cultivarCode !== undefined) {
    if (!cultivars.some((c) => c.code === input.cultivarCode && !c.legacy)) throw new DomainError('VALIDATION_ERROR', 'Cultivar non disponibile per le nuove aziende', { cultivarCode: input.cultivarCode });
    const r = startRegionFor(input.cultivarCode, { open: openRegions, ...(input.regionCode !== undefined ? { requested: input.regionCode } : {}) });
    if (!r.ok) throw new DomainError('REGION_NOT_AVAILABLE', r.reason === 'REGIONE_NON_VOCATA'
      ? 'La sede deve essere in una regione dove la cultivar scelta è predominante' : 'Nessuna regione vocata a questa cultivar è aperta in questo mondo',
      { cultivarCode: input.cultivarCode, regionCode: input.regionCode });
    regionCode = r.region; cultivarCode = input.cultivarCode;
  } else {
    if (input.regionCode === undefined) throw new DomainError('VALIDATION_ERROR', 'Indica la cultivar (o la regione) di partenza');
    if (!openRegions.includes(input.regionCode)) throw new DomainError('REGION_NOT_AVAILABLE', 'Regione non disponibile in questo mondo', { regionCode: input.regionCode });
    regionCode = input.regionCode; cultivarCode = starterKit.cultivarByRegion[regionCode] ?? 'arbequina';
  }
  const region = await one<{ id: string }>(tx, 'SELECT id FROM regions WHERE code = $1 AND balance_version_id = $2', [regionCode, world.balance_version_id]);

  // Serializza le creazioni dello stesso utente nello stesso mondo.
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`company-initial:${input.worldId}:${input.userId}`]);
  const already = await maybeOne<{ id: string }>(
    tx,
    'SELECT id FROM companies WHERE world_id = $1 AND owner_user_id = $2 AND is_initial',
    [input.worldId, input.userId],
  );
  if (already) throw new DomainError('COMPANY_ALREADY_EXISTS', 'Hai già un’azienda iniziale in questo mondo', { companyId: already.id });

  const nameTaken = await maybeOne(tx, 'SELECT 1 FROM companies WHERE world_id = $1 AND lower(name) = lower($2)', [
    input.worldId,
    input.name,
  ]);
  if (nameTaken) throw new DomainError('COMPANY_NAME_TAKEN', 'Nome azienda già in uso in questo mondo');

  const company = await one<{ id: string }>(
    tx,
    `INSERT INTO companies(world_id, owner_user_id, name, headquarters_region_id, is_npc, is_initial, created_at)
     VALUES ($1,$2,$3,$4,false,true,$5) RETURNING id`,
    [input.worldId, input.userId, input.name, region.id, input.now],
  ).catch((e: { code?: string; constraint?: string }) => {
    if (e.code === '23505' && e.constraint === 'companies_world_name_uq') {
      throw new DomainError('COMPANY_NAME_TAKEN', 'Nome azienda già in uso in questo mondo');
    }
    if (e.code === '23505') throw new DomainError('COMPANY_ALREADY_EXISTS', 'Hai già un’azienda iniziale in questo mondo');
    throw e;
  });
  await tx.query(`INSERT INTO company_members(company_id, user_id, role) VALUES ($1,$2,'owner')`, [company.id, input.userId]);
  await ensureChartOfAccounts(tx, input.worldId, company.id);
  await postEntry(tx, {
    companyId: company.id,
    eventId: `company-created:${company.id}`,
    postingKey: 'initial_capital',
    effectiveAt: input.now,
    description: 'Conferimento capitale iniziale',
    lines: [
      { accountCode: '1000', debit: world.initial_capital },
      { accountCode: '3000', credit: world.initial_capital },
    ],
  });
  if (world.starter_kit) await grantStarterKit(tx, { worldId: input.worldId, companyId: company.id, regionCode, cultivarCode, at: input.now });
  await reviewCreditLine(tx, company.id, input.now); // v3.5.3 §5: fido accordato dalla costituzione
  await writeOutbox(tx, {
    worldId: input.worldId,
    companyId: company.id,
    type: 'COMPANY_CREATED',
    aggregateType: 'company',
    aggregateId: company.id,
    payload: { name: input.name, regionCode, cultivarCode, initialCapital: world.initial_capital },
    actor: `user:${input.userId}`,
  });
  await notify(tx, {
    worldId: input.worldId,
    companyId: company.id,
    type: 'COMPANY_CREATED',
    message: `Azienda ${input.name} costituita con capitale di € ${world.initial_capital}`,
  });
  const row = await one<CompanyRow>(tx, `${COMPANY_SELECT} WHERE c.id = $1`, [company.id]);
  return toDto(tx, row);
}

/** Azienda del giocatore nel mondo (null se non ancora creata). */
export async function companyForUser(q: Queryable, worldId: string, userId: string): Promise<CompanyDto | null> {
  const row = await maybeOne<CompanyRow>(
    q,
    `${COMPANY_SELECT} JOIN company_members m ON m.company_id = c.id
      WHERE c.world_id = $1 AND m.user_id = $2 ORDER BY c.is_initial DESC, c.created_at LIMIT 1`,
    [worldId, userId],
  );
  return row ? toDto(q, row) : null;
}

/** Verifica di appartenenza: un utente non può leggere dati privati di aziende altrui (§23). */
export async function assertMember(q: Queryable, companyId: string, userId: string): Promise<void> {
  const ok = await maybeOne(q, 'SELECT 1 FROM company_members WHERE company_id = $1 AND user_id = $2', [companyId, userId]);
  if (!ok) throw new DomainError('FORBIDDEN', 'Accesso non consentito a questa azienda');
}

export async function getCompany(q: Queryable, companyId: string): Promise<CompanyDto> {
  const row = await maybeOne<CompanyRow>(q, `${COMPANY_SELECT} WHERE c.id = $1`, [companyId]);
  if (!row) throw new DomainError('NOT_FOUND', 'Azienda inesistente');
  return toDto(q, row);
}

/**
 * Dotazione iniziale (decisione del proprietario 26/11/2026): uliveto produttivo di 10 ha e magazzino
 * di stoccaggio già operativo, acquistati ai prezzi di catalogo e coperti da un conferimento in natura
 * di pari importo (D attività / A 3000), così la cassa resta il capitale iniziale.
 */
export async function grantStarterKit(tx: Tx, i: { worldId: string; companyId: string; regionCode: string; cultivarCode?: string; at: Date }) {
  const k = starterKit;
  const cash = async () => D((await one<{ balance: string }>(tx, `SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000'`, [i.companyId])).balance);
  // Il conferimento in natura deve precedere gli acquisti (che verificano la cassa): si apporta un importo
  // ponte, poi si storna la parte non impiegata così che il conferimento netto eguagli il valore della dotazione.
  const bridge = D(5_000_000);
  await postEntry(tx, { companyId: i.companyId, eventId: `starter-kit:${i.companyId}`, postingKey: 'in_kind_capital', effectiveAt: i.at,
    description: `Dotazione iniziale conferita in natura: ${k.orchard.hectares} ha di uliveto e ${k.warehouse.name.toLowerCase()}`,
    lines: [{ accountCode: '1000', debit: bridge.toFixed(2) }, { accountCode: '3000', credit: bridge.toFixed(2) }] });
  const before = await cash();
  const tpl = await one<{ id: string }>(tx,
    `SELECT p.id FROM property_catalog p JOIN regions r ON r.id = p.region_id JOIN worlds w ON w.id = $1 AND w.balance_version_id = p.balance_version_id
      WHERE r.code = $2 AND p.land_type = 'empty' AND p.fertility = $3 AND p.water_access = $4 AND p.slope = $5 LIMIT 1`,
    [i.worldId, i.regionCode, k.orchard.fertility, k.orchard.water, k.orchard.slope]);
  const cultivar = i.cultivarCode ?? k.cultivarByRegion[i.regionCode] ?? 'arbequina';
  // v3.5.5 D2 / v3.5.9 §4: 10 ha maturi dal pool starter protetto di un distretto della cultivar, al prezzo fisico della
  // categoria (conferimento in natura diretto). Senza distretti abilitati per la cultivar resta la dotazione storica.
  const fromPool = await grantStarterOrchard(tx, { worldId: i.worldId, companyId: i.companyId, regionCode: i.regionCode, cultivar, at: i.at, name: k.orchard.name });
  const orchard = fromPool ?? await purchaseRootedOrchard(tx, { worldId: i.worldId, companyId: i.companyId, templateId: tpl.id, hectares: k.orchard.hectares,
    cultivarCode: cultivar, systemCode: k.orchard.system, age: k.orchard.age, name: k.orchard.name, at: i.at });
  const wh = await buildFacility(tx, { worldId: i.worldId, companyId: i.companyId, regionCode: i.regionCode, buildingCode: k.warehouse.buildingCode,
    coveredM2: k.warehouse.coveredM2, storageM2: k.warehouse.storageM2, name: k.warehouse.name, at: i.at });
  // Consegnato già costruito: nessun cantiere da attendere.
  await completeFacility(tx, wh.facilityId);
  await tx.query(`UPDATE scheduled_events SET status = 'cancelled', completed_at = $3 WHERE world_id = $1 AND idempotency_key = $2 AND status = 'pending'`,
    [i.worldId, `facility-ready:${wh.facilityId}`, i.at]);
  const spent = before.minus(await cash());
  const unused = bridge.minus(spent);
  await postEntry(tx, { companyId: i.companyId, eventId: `starter-kit-adjust:${i.companyId}`, postingKey: 'in_kind_capital', effectiveAt: i.at,
    description: 'Rettifica conferimento in natura al valore effettivo della dotazione',
    lines: [{ accountCode: '3000', debit: unused.toFixed(2) }, { accountCode: '1000', credit: unused.toFixed(2) }] });
  return { orchardId: orchard.orchardId, facilityId: wh.facilityId, value: spent.toFixed(2), cultivar };
}
