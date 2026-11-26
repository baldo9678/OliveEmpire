import type { CompanyDto, WorldStateDto } from '@olive/shared';
import { useEffect, useState } from 'react';
import { farmApi, industryApi, type FacilityDto, type PlotDto } from '../lib/api';
import { IsoMap, type MapFacility, type MapPlot } from '../map/IsoMap';
import { formatEuro, formatKg, formatPercent } from '../lib/format';

export function Estate({ company, world, revision, onNavigate }: { company: CompanyDto; world: WorldStateDto; revision: number; onNavigate: (s: 'land' | 'agriculture') => void }) {
  const [plots, setPlots] = useState<PlotDto[] | null>(null);
  const [facilities, setFacilities] = useState<FacilityDto[]>([]);
  useEffect(() => { farmApi.plots().then((r) => setPlots(r.plots)).catch(() => setPlots([])); }, [revision]);
  useEffect(() => { industryApi.facilities().then((r) => setFacilities(r.facilities)).catch(() => setFacilities([])); }, [revision]);
  const mapFacilities: MapFacility[] = facilities.map((f) => ({
    id: f.id, gridX: f.grid.x, gridY: f.grid.y, width: f.grid.w, depth: f.grid.h, coveredRatio: f.coveredM2 / f.landM2, food: f.foodGrade,
    underConstruction: f.status !== 'operational', silos: f.silos.length,
  }));
  const region = world.regions.find((r) => r.code === company.regionCode);

  const mapPlots: MapPlot[] = (plots ?? []).map((p) => ({
    id: p.id, gridX: p.grid.x, gridY: p.grid.y, width: p.grid.w, depth: p.grid.h, label: p.name, irrigation: p.irrigationInstalled,
    orchard: p.orchard ? {
      system: p.orchard.systemCode as 'traditional', age: p.orchard.age, cultivar: p.orchard.cultivarCode,
      hasFruit: !!p.orchard.state && p.orchard.state.remainingKg > 0 && p.orchard.state.maturity > 0,
      maturity: p.orchard.state?.maturity ?? 0, health: p.orchard.state?.health ?? 100,
    } : null,
  }));
  const ha = (plots ?? []).reduce((s, p) => s + Number(p.areaHa), 0);
  const trees = (plots ?? []).reduce((s, p) => s + (p.orchard?.treeCount ?? 0), 0);
  const expected = (plots ?? []).reduce((s, p) => s + (p.orchard?.state?.expectedKg ?? 0), 0);
  const inBuffers = (plots ?? []).reduce((s, p) => s + Number(p.buffer.usedKg), 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{company.name}</h1>
          <p>Sede in {company.regionName}, {world.world.name}</p>
        </div>
      </div>
      <div className="estate">
        <div style={{ position: 'relative' }}>
          <IsoMap seed={company.id} phaseCode={world.clock.phaseCode} plots={mapPlots} facilities={mapFacilities} />
          {plots && plots.length === 0 && facilities.length === 0 && (
            <div className="map-empty">
              <b>La tenuta è ancora vuota</b>
              <span className="small muted">Qui compariranno gli appezzamenti, gli uliveti e i fabbricati che acquisti.</span>
              <div><button className="btn btn-quiet" onClick={() => onNavigate('land')}>Apri il catalogo terreni</button></div>
            </div>
          )}
          {plots && plots.length > 0 && (
            <div className="map-legend" aria-label="Riepilogo tenuta">
              <span><b className="num">{ha.toLocaleString('it-IT')} ha</b> in {plots.length} appezzament{plots.length === 1 ? 'o' : 'i'}</span>
              <span><b className="num">{trees.toLocaleString('it-IT')}</b> piante</span>
              <span>Raccolto atteso <b className="num">{formatKg(expected)}</b></span>
              <span>Nei cassoni <b className="num">{formatKg(inBuffers)}</b></span>
              <button className="btn btn-quiet btn-small" onClick={() => onNavigate('agriculture')}>Gestisci</button>
            </div>
          )}
        </div>
        <aside style={{ display: 'grid', gap: '1rem' }}>
          <section className="panel" aria-labelledby="cash-h">
            <h2 id="cash-h">Liquidità</h2>
            <dl className="kv">
              <dt>Saldo contabile</dt><dd className="num">{formatEuro(company.cash.ledger, { cents: true })}</dd>
              <dt>Impegnata in operazioni</dt><dd className="num">{formatEuro(company.cash.reserved, { cents: true })}</dd>
              <dt className="total">Disponibile</dt><dd className="num total">{formatEuro(company.cash.available, { cents: true })}</dd>
            </dl>
          </section>
          {region && (
            <section className="panel" aria-labelledby="region-h">
              <h2 id="region-h">{region.name}</h2>
              <dl className="kv">
                <dt>Vocazione</dt><dd>{region.vocation}</dd>
                <dt>Indice manodopera</dt><dd className="num">{region.wageIndex}</dd>
                <dt>Rischio idrico</dt><dd className="num">{region.waterRisk}/100</dd>
              </dl>
            </section>
          )}
          {world.macro && (
            <section className="panel" aria-labelledby="macro-h">
              <h2 id="macro-h">Economia, annata {world.macro.seasonNo}</h2>
              <dl className="kv">
                <dt>Tasso base</dt><dd className="num">{formatPercent(world.macro.baseRate, 2)}</dd>
                <dt>Inflazione</dt><dd className="num">{formatPercent(world.macro.inflation, 1)}</dd>
                <dt>Imposta sull’utile</dt><dd className="num">{formatPercent(world.world.taxRate, 0)}</dd>
              </dl>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
