/**
 * M08-S03 — Preventivo del finanziamento di un acquisto concreto (OE-030 dalla conferma dell'acquisto). Ricava prezzo,
 * finalità, garanzia e vita utile dal bene indicato con le stesse funzioni dei servizi d'acquisto; nessuna scrittura.
 * Al commit l'acquisto ricalcola tutto: il preventivo è informativo (preventivo obsoleto → nuova verifica).
 */
import { machineFinanceableLife } from './credit';
import { m09s02Active } from './management';
import { DomainError } from '@olive/shared';
import { D, toMoneyString } from '@olive/simulation';
import { complexValue, expansionQuote, inoxUpgradeQuote, machinePurchaseQuote, machineUpgradeCost, seasonPosition, siloBlockSpec, siloUpgradeQuote, undergroundPrepCost } from '@olive/simulation/v3522';
import { maybeOne, one, type Queryable } from '../../db';
import { loadWorldV3522 } from './context';
import { historicalCapacity } from './industry';
import { quoteLandPurchase } from './land';
import { financingQuote, type FinancedPurchase, type FinancingRequest } from './loans';
import { renewalQuote } from './agri-planning';

export type FinancingTarget =
  | { kind: 'land'; districtId: string; sku: string }
  | { kind: 'site'; districtId: string; level: number }
  | { kind: 'expansion'; siteId: string; building: 'production' | 'warehouse' | 'office'; undergroundPrepM2?: string | undefined }
  | { kind: 'machine'; siteId: string; family: string; level: number }
  | { kind: 'silo'; siteId: string; level: number; underground?: boolean | undefined }
  | { kind: 'upgrade'; assetId: string }
  | { kind: 'renewal'; plotId: string };

const NEW = 'preventivo';
const asset = (kind: FinancedPurchase['collateral']['kind'], assetRef: string, o: Partial<FinancedPurchase['collateral']> = {}): FinancedPurchase['collateral'] =>
  ({ kind, assetRef, componentRef: NEW, owned: true, starterConcession: false, onRentedProperty: false, bookValueEur: null, ...o });

export async function purchaseFinancingQuote(q: Queryable, worldId: string, companyId: string, t: FinancingTarget, f: Partial<FinancingRequest>, now: Date) {
  const w = await loadWorldV3522(q, worldId);
  let p: FinancedPurchase;
  if (t.kind === 'land') {
    const lq = await quoteLandPurchase(q, { worldId, companyId, districtId: t.districtId, sku: t.sku });
    p = { purpose: 'land', assetAccount: '1500', sourceType: 'land_purchase', sourceRef: NEW, assetPriceEur: lq.totalEur, assetLifeAnnate: null, collateral: asset('land_plot', NEW) };
  } else if (t.kind === 'site') {
    const c = complexValue(w.reg, { production: t.level, warehouse: t.level, office: t.level });
    p = { purpose: 'building', assetAccount: '1520', sourceType: 'ind_site', sourceRef: NEW, assetPriceEur: toMoneyString(c.totalEur), assetLifeAnnate: w.reg.param<number>('property.life_building_annate'), collateral: asset('site', NEW) };
  } else if (t.kind === 'expansion' || t.kind === 'machine' || t.kind === 'silo') {
    const s = await maybeOne<{ id: string; tenure: string; production_level: number; warehouse_level: number; office_level: number }>(q,
      'SELECT id, tenure, production_level, warehouse_level, office_level FROM ind_sites WHERE id = $1 AND company_id = $2 AND world_id = $3', [t.siteId, companyId, worldId]);
    if (!s) throw new DomainError('NOT_FOUND', 'Sede inesistente');
    if (t.kind === 'expansion') {
      const L = t.building === 'production' ? s.production_level : t.building === 'warehouse' ? s.warehouse_level : s.office_level;
      const total = expansionQuote(w.reg, t.building, L, L + 1).totalEur.plus(undergroundPrepCost(w.reg, D(t.undergroundPrepM2 ?? 0)));
      p = { purpose: 'building', assetAccount: '1520', sourceType: 'ind_expansion', sourceRef: NEW, assetPriceEur: toMoneyString(total), assetLifeAnnate: w.reg.param<number>('property.life_building_annate'),
        collateral: asset('site_expansion', s.id, { owned: s.tenure === 'owned', onRentedProperty: s.tenure !== 'owned' }) };
    } else if (t.kind === 'machine') {
      const mq = machinePurchaseQuote(w.reg, t.family, t.level, await historicalCapacity(q, companyId, t.family));
      const ml = m09s02Active(w) ? await machineFinanceableLife(q, w, companyId, t.family, '0') : null; // MIG-DISC-35: macchina nuova, ore residue = vita intera
      p = { purpose: 'new_machine', assetAccount: '1530', sourceType: 'ind_asset', sourceRef: NEW, assetPriceEur: toMoneyString(mq.totalEur), assetLifeAnnate: ml?.annate ?? null, assetLifeNote: ml?.note ?? null, collateral: asset('ind_asset', NEW) };
    } else {
      p = { purpose: 'silo', assetAccount: '1530', sourceType: 'ind_asset', sourceRef: NEW, assetPriceEur: toMoneyString(siloBlockSpec(w.reg, t.level, !!t.underground).capexEur),
        assetLifeAnnate: w.reg.param<number>('industry.silo.life_annate'), collateral: asset('ind_asset', NEW) };
    }
  } else if (t.kind === 'upgrade') {
    const a = await maybeOne<{ id: string; kind: string; family: string | null; level: number; underground: boolean; acquired_season_no: number; structural_used_h: string }>(q,
      'SELECT id, kind, family, level, underground, acquired_season_no, structural_used_h::text FROM ind_assets WHERE id = $1 AND company_id = $2 AND world_id = $3', [t.assetId, companyId, worldId]);
    if (!a) throw new DomainError('NOT_FOUND', 'Asset inesistente');
    const to = a.level + 1;
    const cost = a.kind === 'machine' ? machineUpgradeCost(w.reg, a.family!, to) : a.kind === 'silo_block' ? siloUpgradeQuote(w.reg, a.level, to, a.underground).costEur : inoxUpgradeQuote(w.reg, a.level, to).costEur;
    const life = a.kind === 'machine' ? null : Math.max(0, w.reg.param<number>(a.kind === 'silo_block' ? 'industry.silo.life_annate' : 'industry.inox.life_annate') - (seasonPosition(w.clock, w.epoch, now).season - a.acquired_season_no));
    const ml = a.kind === 'machine' && m09s02Active(w) ? await machineFinanceableLife(q, w, companyId, a.family!, a.structural_used_h) : null;
    p = { purpose: 'upgrade', assetAccount: '1530', sourceType: 'ind_upgrade', sourceRef: NEW, assetPriceEur: toMoneyString(cost), assetLifeAnnate: ml ? ml.annate : life, assetLifeNote: ml?.note ?? null, collateral: asset('asset_upgrade', a.id) };
  } else {
    const rq = await renewalQuote(q, worldId, companyId, t.plotId, now);
    const starter = !!(await maybeOne(q, 'SELECT 1 FROM agri_plots WHERE id = $1 AND origin = \'starter_grant\'', [t.plotId]));
    p = { purpose: 'grove_renewal', assetAccount: '1510', sourceType: 'agri_renewal', sourceRef: NEW, assetPriceEur: rq.costEur, assetLifeAnnate: null,
      collateral: asset('grove_renewal', t.plotId, { owned: !starter, starterConcession: starter }) };
  }
  const cash = D((await one<{ c: string }>(q, `SELECT ((SELECT coalesce(balance,0) FROM accounts WHERE company_id = $1 AND code = '1000')
      - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active'))::text AS c`, [companyId])).c);
  return { target: t, ...(await financingQuote(q, w, companyId, p, f, now, cash)) };
}
