import { farmEquipment, machineSpec } from '@olive/balance';
import { DomainError } from '@olive/shared';
import { D, machineCategoryOf, roundCent, toMoneyString, usedQuote, wShareOf } from '@olive/simulation';
import { many, maybeOne, one, type Queryable, type Tx } from '../db';
import { assertFunds } from './context';
import { ensureChartOfAccounts, postEntry } from './ledger';
import { machineAge, type AssetRow } from './machines';
import { notify, writeOutbox } from './outbox';

/**
 * v3.5.3 consolidato §9 — usato: il rivenditore NPC ritira macchine e mezzi a una quota prudenziale del valore d'usato
 * (nuovo corrente × curva W × C/100 × 0,99^età) e li rivende al valore pieno, con seriale, condizione, vita consumata ed età
 * invariati. Vendere e ricomprare costa sempre: nessun profitto circolare. Valore contabile distinto dall'offerta NPC.
 */
const newPriceOf = (code: string, size: string) => Number(machineSpec(code, size)?.price ?? farmEquipment.find((e) => e.code === code)?.price ?? 0);

async function assetValue(q: Queryable, a: AssetRow, at: Date) {
  const age = await machineAge(q, a, at);
  const w = wShareOf(a.asset_code, a.size, Number(a.w_share), age);
  return { age, wShare: w, ...usedQuote({ newPrice: newPriceOf(a.asset_code, a.size), wShare: w, condition: Number(a.condition), ageSeasons: age }) };
}

/** Preventivo di vendita al rivenditore: offerta NPC, valore d'usato e valore contabile (costo − ammortamenti). */
export async function machineSaleQuote(q: Queryable, companyId: string, assetId: string, at: Date) {
  const a = await maybeOne<AssetRow & { kind: string }>(q, `SELECT * FROM company_assets WHERE id = $1 AND company_id = $2 AND status = 'installed'`, [assetId, companyId]);
  if (!a) throw new DomainError('NOT_FOUND', 'Macchina inesistente');
  const v = await assetValue(q, a, at);
  const dep = await one<{ s: string }>(q, `SELECT coalesce(sum(amount),0)::text AS s FROM depreciation_entries WHERE company_id = $1 AND asset_kind = 'machine' AND asset_ref = $2`, [companyId, a.id]);
  const basis = D(a.acquisition_cost).plus(a.installation_cost);
  const book = basis.minus(dep.s);
  return { asset: a, basis, accumulated: D(dep.s), book, offer: roundCent(D(v.npcBuys.toFixed(4))), resale: roundCent(D(v.resale.toFixed(4))),
    wShare: v.wShare, ageSeasons: v.age, scrapOnly: v.scrapOnly };
}

/** Vendita al rivenditore NPC: la macchina esce dall'azienda, l'offerta resta in vendita con lo stesso storico. */
export async function sellMachine(tx: Tx, i: { worldId: string; companyId: string; assetId: string; at: Date }) {
  await tx.query('SELECT id FROM company_assets WHERE id = $1 FOR UPDATE', [i.assetId]);
  const s = await machineSaleQuote(tx, i.companyId, i.assetId, i.at);
  const a = s.asset;
  const spec = machineSpec(a.asset_code, a.size);
  if (spec && ['storage', 'container', 'workstation'].includes(spec.kind)) {
    throw new DomainError('VALIDATION_ERROR', 'Silos, contenitori e banco manuale non si cedono in questa versione');
  }
  const busy = await maybeOne(tx, `SELECT 1 FROM operations WHERE (machine_id = $1 OR payload->'lineMachineIds' ? $1::text OR payload->>'vehicleAssetId' = $1::text)
    AND status IN ('running','blocked','paused','queued')`, [a.id]);
  if (busy) throw new DomainError('RESOURCE_BUSY', 'La macchina è impegnata in una lavorazione: attendi la fine o interrompila');
  const shipping = await maybeOne(tx, `SELECT 1 FROM shipments WHERE vehicle_asset_id = $1 AND coalesce(vehicle_free_at, arrive_at) > $2`, [a.id, i.at]);
  if (shipping) throw new DomainError('RESOURCE_BUSY', 'L’autocarro è in viaggio');
  if (a.state !== 'ready' && a.available_at && new Date(a.available_at) > i.at) throw new DomainError('RESOURCE_BUSY', 'Macchina in installazione o manutenzione');
  await ensureChartOfAccounts(tx, i.worldId, i.companyId);
  const price = s.offer;
  const diff = price.minus(s.book);
  const lines: Array<{ accountCode: string; debit?: string; credit?: string }> = [];
  if (price.gt(0)) lines.push({ accountCode: '1000', debit: toMoneyString(price) });
  if (s.accumulated.gt(0)) lines.push({ accountCode: '1590', debit: toMoneyString(s.accumulated) });
  lines.push({ accountCode: '1530', credit: toMoneyString(s.basis) });
  if (diff.gt(0)) lines.push({ accountCode: '4950', credit: toMoneyString(diff) });
  if (diff.lt(0)) lines.push({ accountCode: '5950', debit: toMoneyString(diff.negated()) });
  const name = spec?.name ?? a.asset_code;
  await postEntry(tx, { companyId: i.companyId, eventId: `asset-sale:${a.id}`, postingKey: 'asset_sale', effectiveAt: i.at,
    description: `Cessione di ${name} ${a.size} (${a.serial}) al rivenditore: € ${toMoneyString(price)}, valore contabile € ${toMoneyString(s.book)}`, lines });
  await tx.query(`UPDATE company_assets SET status = 'removed' WHERE id = $1`, [a.id]);
  // Ammortamenti futuri: il cespite non c'è più (le quote passate restano nello storico).
  const offer = await one<{ id: string }>(tx, `INSERT INTO used_machine_offers(world_id, serial, asset_code, size, kind, condition, w_share, work_hours, origin_acquired_at,
      seller_company_id, source_asset_id, price, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [i.worldId, a.serial, a.asset_code, a.size, a.kind === 'farm' ? 'farm' : 'machine', a.condition, a.w_share, a.work_hours, a.origin_acquired_at ?? a.acquired_at,
      i.companyId, a.id, toMoneyString(s.resale), i.at]);
  await writeOutbox(tx, { worldId: i.worldId, companyId: i.companyId, type: 'MACHINE_SOLD', aggregateType: 'asset', aggregateId: a.id,
    payload: { serial: a.serial, price: toMoneyString(price) }, actor: `company:${i.companyId}` });
  await notify(tx, { worldId: i.worldId, companyId: i.companyId, type: 'MACHINE_SOLD',
    message: `${name} ${a.size} ceduta al rivenditore per € ${toMoneyString(price)} (${diff.gte(0) ? 'plusvalenza' : 'minusvalenza'} € ${toMoneyString(diff.abs())}).` });
  return { assetId: a.id, serial: a.serial, price: toMoneyString(price), book: toMoneyString(s.book), gain: toMoneyString(diff), offerId: offer.id };
}

/** Offerte dell'usato in vendita nel mondo. */
export async function usedOffers(q: Queryable, worldId: string) {
  const rows = await many<{ id: string; serial: string; asset_code: string; size: string; kind: string; condition: string; w_share: string; work_hours: string; price: string; origin_acquired_at: Date }>(q,
    `SELECT id, serial, asset_code, size, kind, condition, w_share, work_hours, price, origin_acquired_at FROM used_machine_offers WHERE world_id = $1 AND status = 'open' ORDER BY created_at DESC LIMIT 200`, [worldId]);
  return rows.map((r) => ({ id: r.id, serial: r.serial, code: r.asset_code, size: r.size, kind: r.kind, name: machineSpec(r.asset_code, r.size)?.name ?? r.asset_code,
    category: machineCategoryOf(r.asset_code), condition: Number(r.condition), wShare: Number(r.w_share), workHours: Number(r.work_hours), price: r.price, newPrice: newPriceOf(r.asset_code, r.size).toFixed(2),
    since: new Date(r.origin_acquired_at).toISOString() }));
}

/** Lock e verifica dell'offerta, comune all'acquisto per stabilimento e per mezzi agricoli. */
export async function takeUsedOffer(tx: Tx, i: { worldId: string; companyId: string; offerId: string; at: Date }) {
  const o = await maybeOne<{ id: string; serial: string; asset_code: string; size: string; kind: string; condition: string; w_share: string; work_hours: string;
    origin_acquired_at: Date; price: string; status: string }>(tx, `SELECT * FROM used_machine_offers WHERE id = $1 AND world_id = $2 FOR UPDATE`, [i.offerId, i.worldId]);
  if (!o || o.status !== 'open') throw new DomainError('NOT_FOUND', 'Offerta dell’usato non più disponibile');
  await assertFunds(tx, i.companyId, o.price);
  await tx.query(`UPDATE used_machine_offers SET status = 'sold', sold_at = $2, buyer_company_id = $3 WHERE id = $1`, [o.id, i.at, i.companyId]);
  return { serial: o.serial, code: o.asset_code, size: o.size, kind: o.kind, condition: Number(o.condition), wShare: Number(o.w_share), workHours: Number(o.work_hours),
    originAcquiredAt: new Date(o.origin_acquired_at), price: o.price };
}
export type UsedAsset = Awaited<ReturnType<typeof takeUsedOffer>>;
