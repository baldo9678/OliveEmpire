import type { CompanyDto, WorldStateDto } from '@olive/shared';
import { useEffect, useState } from 'react';
import { farmApi, industryApi, type FacilityDto, type OperationDto, type PlotDto } from '../lib/api';
import { IsoMap, type MapFacility, type MapPlot } from '../map/IsoMap';
import { formatEuro, formatKg, formatPercent } from '../lib/format';

export function Estate({ company, world, revision, onNavigate }: { company: CompanyDto; world: WorldStateDto; revision: number; onNavigate: (s: 'land' | 'agriculture') => void }) {
  const [plots, setPlots] = useState<PlotDto[] | null>(null);
  const [facilities, setFacilities] = useState<FacilityDto[]>([]);
  useEffect(() => { farmApi.plots().then((r) => setPlots(r.plots)).catch(() => setPlots([])); }, [revision]);
  useEffect(() => { industryApi.facilities().then((r) => setFacilities(r.facilities)).catch(() => setFacilities([])); }, [revision]);
  const [ops, setOps] = useState<OperationDto[]>([]);
  const [stockKg, setStockKg] = useState<number | null>(null);
  useEffect(() => {
    farmApi.operations(true).then((r) => setOps(r.operations)).catch(() => setOps([]));
    farmApi.inventory().then((r) => setStockKg(r.lots.filter((l) => l.unit === 'kg').reduce((s, l) => s + Number(l.quantityKg), 0))).catch(() => setStockKg(null));
  }, [revision]);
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
      <div className="kpis" aria-label="Panoramica">
        <div className="kpi"><DashGlyph d="M3 7h18v12H3z M3 11h18 M7 15h4" /><div><span>Liquidità disponibile</span><b className="num">{formatEuro(company.cash.available)}</b>
          <small className="num">{company.cash.reserved !== '0.00' ? `${formatEuro(company.cash.reserved)} impegnati in operazioni` : 'nessuna somma impegnata'}</small></div></div>
        <div className="kpi"><DashGlyph d="M12 21V11 M12 11c0-4 3-7 7-7 0 4-3 7-7 7z M12 14c0-3-2.5-5.5-6-5.5 0 3 2.5 5.5 6 5.5z" /><div><span>Uliveti</span><b className="num">{ha.toLocaleString('it-IT')} ha</b>
          <small className="num">{trees.toLocaleString('it-IT')} piante · raccolto atteso {formatKg(expected)}</small></div></div>
        <div className="kpi"><DashGlyph d="M12 3v3 M12 18v3 M3 12h3 M18 12h3 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" /><div><span>Operazioni</span>
          <b className="num">{ops.filter((o) => o.status === 'running').length}<small> in corso</small></b>
          <small>{ops.filter((o) => o.status === 'blocked').length > 0 ? <span className="bad">{ops.filter((o) => o.status === 'blocked').length} bloccate: apri il Centro operativo</span> : 'nessun blocco'}</small></div></div>
        <div className="kpi"><DashGlyph d="M3 9l9-5 9 5v11H3z M7 20v-7h10v7" /><div><span>Scorte a peso</span><b className="num">{stockKg === null ? '—' : formatKg(stockKg)}</b>
          <small>{facilities.length} fabbricat{facilities.length === 1 ? 'o' : 'i'} · nei cassoni {formatKg(inBuffers)}</small></div></div>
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

function DashGlyph({ d }: { d: string }) {
  return <svg className="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={d} /></svg>;
}
