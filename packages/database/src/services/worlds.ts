import { cultivarHomeRegions, cultivars, land } from '@olive/balance';
import { DomainError, type LandQuoteDto, type WorldStateDto } from '@olive/shared';
import { quoteEmptyLand, seasonAt, toMoneyString } from '@olive/simulation';
import { many, maybeOne, type Queryable } from '../db';

interface WorldRow {
  id: string;
  name: string;
  status: string;
  epoch_at: Date;
  version: string;
  balance_version_id: string;
  initial_capital: string;
  tax_rate: string;
  engine_version: string;
}

export async function getWorldByName(q: Queryable, name: string): Promise<WorldRow | null> {
  return maybeOne<WorldRow>(
    q,
    `SELECT w.id, w.name, w.status, w.epoch_at, b.version, w.balance_version_id, w.initial_capital, w.tax_rate, w.engine_version
       FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.name = $1`,
    [name],
  );
}

export async function getWorld(q: Queryable, id: string): Promise<WorldRow> {
  const w = await maybeOne<WorldRow>(
    q,
    `SELECT w.id, w.name, w.status, w.epoch_at, b.version, w.balance_version_id, w.initial_capital, w.tax_rate, w.engine_version
       FROM worlds w JOIN balance_versions b ON b.id = w.balance_version_id WHERE w.id = $1`,
    [id],
  );
  if (!w) throw new DomainError('NOT_FOUND', 'Mondo inesistente');
  return w;
}

/** Stato del mondo: orologio server, annata, macro corrente, regioni (§21 GET /world/state). */
export async function worldState(q: Queryable, worldId: string, now: Date): Promise<WorldStateDto> {
  const w = await getWorld(q, worldId);
  const pos = seasonAt(new Date(w.epoch_at), now);
  // Macro: ultima annata effettivamente aperta dallo scheduler (può differire dal clock se il worker è in ritardo).
  const macro = await maybeOne<{
    season_no: number; base_rate: string; inflation: string; output_gap: string;
    demand_index: string; energy_index: string; labor_index: string;
  }>(
    q,
    `SELECT season_no, base_rate, inflation, output_gap, demand_index, energy_index, labor_index
       FROM macro_states WHERE world_id = $1 AND season_no <= $2 ORDER BY season_no DESC LIMIT 1`,
    [worldId, Math.max(pos.seasonNo, 1)],
  );
  const regions = await many<{
    code: string; name: string; country: string; wage_index: string; water_risk: string; vocation: string; enabled: boolean; alpha_enabled: boolean;
  }>(
    q,
    `SELECT r.code, r.name, r.country, r.wage_index, r.water_risk, r.vocation, wr.enabled, r.alpha_enabled
       FROM regions r JOIN world_regions wr ON wr.region_id = r.id WHERE wr.world_id = $1 ORDER BY r.name`,
    [worldId],
  );
  return {
    world: { id: w.id, name: w.name, status: w.status, balanceVersion: w.version, initialCapital: w.initial_capital, taxRate: w.tax_rate },
    clock: {
      serverNow: now.toISOString(),
      epochAt: new Date(w.epoch_at).toISOString(),
      seasonNo: pos.seasonNo,
      seasonStartsAt: pos.startsAt.toISOString(),
      seasonEndsAt: pos.endsAt.toISOString(),
      seasonElapsedSeconds: pos.elapsedSeconds,
      serverDay: pos.serverDay,
      phaseCode: pos.phase.code,
      phaseName: pos.phase.name,
      biologicalDayOfYear: Math.round(pos.biologicalDayOfYear * 100) / 100,
    },
    macro: macro
      ? {
          seasonNo: macro.season_no,
          baseRate: macro.base_rate,
          inflation: macro.inflation,
          outputGap: macro.output_gap,
          demandIndex: macro.demand_index,
          energyIndex: macro.energy_index,
          laborIndex: macro.labor_index,
        }
      : null,
    regions: regions.map((r) => ({
      code: r.code,
      name: r.name,
      country: r.country,
      wageIndex: Number(r.wage_index),
      waterRisk: Number(r.water_risk),
      vocation: r.vocation,
      alphaEnabled: r.enabled,
      startable: r.enabled && r.alpha_enabled,
    })),
    // v3.5.3 consolidato: cultivar di partenza con le regioni aperte dove sono predominanti (sede e hub delle distanze).
    startCultivars: cultivars.filter((c) => !c.legacy).map((c) => ({
      code: c.code, name: c.name, country: c.country ?? '', use: c.use,
      regions: (cultivarHomeRegions[c.code] ?? []).filter((code) => regions.some((r) => r.code === code && r.enabled && r.alpha_enabled)),
    })).filter((c) => c.regions.length > 0),
  };
}

/**
 * Preventivi dal catalogo standard terreni vuoti (§5): stesse condizioni per tutti,
 * nessuna scarsità condivisa. Il prezzo è ricalcolato dalla funzione pura e verificato
 * contro i moltiplicatori registrati nel catalogo DB della versione di bilanciamento del mondo.
 */
export async function landQuotes(q: Queryable, worldId: string, regionCode: string, hectares: number): Promise<LandQuoteDto[]> {
  const w = await getWorld(q, worldId);
  const rows = await many<{
    id: string; fertility: string; water_access: string; slope: string;
    base_price_per_ha: string; fertility_multiplier: string; water_multiplier: string; slope_multiplier: string;
  }>(
    q,
    `SELECT p.id, p.fertility, p.water_access, p.slope, p.base_price_per_ha,
            p.fertility_multiplier, p.water_multiplier, p.slope_multiplier
       FROM property_catalog p
       JOIN regions r ON r.id = p.region_id
       JOIN world_regions wr ON wr.region_id = r.id AND wr.world_id = $1
      WHERE p.balance_version_id = $2 AND r.code = $3 AND p.land_type = 'empty'`,
    [worldId, w.balance_version_id, regionCode],
  );
  if (rows.length === 0) throw new DomainError('REGION_NOT_AVAILABLE', 'Regione non presente nel catalogo del mondo');
  const order = (list: readonly { code: string }[], c: string) => list.findIndex((x) => x.code === c);
  return rows
    .map((r) => {
      const qte = quoteEmptyLand({
        hectares,
        fertility: r.fertility as never,
        water: r.water_access as never,
        slope: r.slope as never,
      });
      if (!qte.multipliers.fertility.eq(r.fertility_multiplier) || !qte.multipliers.water.eq(r.water_multiplier) ||
          !qte.multipliers.slope.eq(r.slope_multiplier) || !qte.basePricePerHa.eq(r.base_price_per_ha)) {
        throw new Error(`Catalogo terreni ${r.id} incoerente con la versione di bilanciamento`);
      }
      return {
        templateId: r.id,
        regionCode,
        fertility: r.fertility,
        water: r.water_access,
        slope: r.slope,
        hectares,
        basePricePerHa: toMoneyString(qte.basePricePerHa),
        multipliers: {
          fertility: qte.multipliers.fertility.toString(),
          water: qte.multipliers.water.toString(),
          slope: qte.multipliers.slope.toString(),
        },
        landValue: toMoneyString(qte.landValue),
        acquisitionFee: toMoneyString(qte.acquisitionFee),
        total: toMoneyString(qte.total),
        balanceVersion: w.version,
      };
    })
    .sort(
      (a, b) =>
        order(land.fertility, a.fertility) - order(land.fertility, b.fertility) ||
        order(land.water, a.water) - order(land.water, b.water) ||
        order(land.slope, a.slope) - order(land.slope, b.slope),
    );
}
