import { useMemo, useState } from 'react';
import { DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, Quantity, StatusLabel } from '../../../ui/components';
import { Banner, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { plotLabel, type PlotDto, type PlotsResponse } from '../../land-api';
import { useApi } from '../../session';
import { PlotLink, TECH_LABEL, pct, purchasePath } from './shared';
import { AgronomyAssistant } from './AgronomyAssistant';

/** OE-002 — Uliveti. Elenco reale dei terreni dell'azienda: stato agronomico persistente e potenziale teorico (non una previsione). */
export function UlivetiPage() {
  const { data, error, loading, reload } = useApi<PlotsResponse>('/land/plots');
  const [district, setDistrict] = useState('all');
  const [cultivar, setCultivar] = useState('all');
  const [assist, setAssist] = useState('');
  const plots = data?.plots ?? [];
  const filtered = useMemo(() => plots.filter((p) => (district === 'all' || p.districtId === district) && (cultivar === 'all' || p.cultivar === cultivar)), [plots, district, cultivar]);
  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading && !data) return <LoadingState label="Carico i terreni" />;
  if (!data) return null;
  const districtOpts = [...new Map(plots.map((p) => [p.districtId, p.locality])).entries()].map(([value, label]) => ({ value, label: `${label} (${value})` }));
  const cultivarOpts = [...new Set(plots.map((p) => p.cultivar))].sort().map((c) => ({ value: c, label: c }));
  const potential = filtered.reduce((a, p) => a + Number(p.potentialKg), 0);
  return (
    <div className="oe-stack">
      <div className="oe-page-head">
        <div><h1>Uliveti</h1><p className="oe-meta">Terreni dell’azienda, stato agronomico e potenziale teorico.</p></div>
        <Link to={purchasePath()} className="oe-btn oe-btn--primary">Acquista terreno</Link>
      </div>
      {data.starterLand.status !== 'assigned' && data.starterLand.status !== 'not_chosen' ? (
        <Banner tone="warning" title="Terreno starter non ancora assegnato">
          {data.starterLand.choice ? <>La tua scelta ({data.starterLand.choice.cultivar} · {TECH_LABEL[data.starterLand.choice.tech] ?? data.starterLand.choice.tech} · {data.starterLand.choice.districtId}) è registrata. </> : null}
          {data.starterLand.reason}. Nel frattempo puoi acquistare terreni dal catalogo.
        </Banner>) : null}
      <section aria-label="Riepilogo terreni" className="oe-grid oe-grid--kpi">
        <KPI label="Appezzamenti" value={{ status: 'available', value: String(data.summary.plots) }} scope="tutta l’azienda" />
        <KPI label="Superficie" value={{ status: 'available', value: formatDecimal(data.summary.ha) }} unit="ha" />
        <KPI label="Piante" value={{ status: 'available', value: formatDecimal(String(data.summary.plants)) }} />
        <KPI label="Potenziale teorico" value={{ status: 'available', value: formatDecimal(String(Math.round(potential))) }} unit="kg/anno" period="denominatore biologico, non previsione di raccolto" />
      </section>
      {plots.length === 0 ? (
        <EmptyState title="Nessun terreno" kind="no_data" message="L’azienda non possiede ancora terreni. Scegli un distretto e acquista il primo appezzamento dal catalogo." cta={{ label: 'Apri la mappa dei distretti', href: '/uliveti/mappa' }} />
      ) : (
        <>
        <div className="oe-stack">
          <label className="oe-field">Assistente agronomico per il terreno<select value={assist || plots[0]?.id || ''} onChange={(e) => setAssist(e.target.value)}>{plots.map((p) => <option key={p.id} value={p.id}>{plotLabel(p)}</option>)}</select></label>
          {(() => { const sel = plots.find((p) => p.id === (assist || plots[0]?.id)); return sel ? <AgronomyAssistant plot={sel} /> : null; })()}
        </div>
        <Card title="Terreni">
          <div className="oe-stack">
            <FilterBar filters={[
              { id: 'district', label: 'Distretto', value: district, options: [{ value: 'all', label: 'Tutti i distretti' }, ...districtOpts] },
              { id: 'cultivar', label: 'Cultivar', value: cultivar, options: [{ value: 'all', label: 'Tutte le cultivar' }, ...cultivarOpts] },
            ]} onChange={(id, v) => (id === 'district' ? setDistrict(v) : setCultivar(v))} onReset={() => { setDistrict('all'); setCultivar('all'); }} resultCount={filtered.length} scopeLabel="terreni" />
            <DataTable<PlotDto> caption="Terreni dell’azienda" rows={filtered} rowId={(p) => p.id} state={filtered.length ? 'ready' : 'empty'} emptyMessage="Nessun terreno con questi filtri"
              columns={[
                { key: 'plot', header: 'Terreno', render: (p) => <PlotLink id={p.id}>{plotLabel(p)}</PlotLink>, sortValue: (p) => plotLabel(p) },
                { key: 'district', header: 'Distretto', render: (p) => `${p.locality}`, sortValue: (p) => p.locality },
                { key: 'cultivar', header: 'Cultivar · sistema', render: (p) => `${p.cultivar} · ${p.tech}`, sortValue: (p) => p.cultivar },
                { key: 'ha', header: 'Ettari', align: 'right', render: (p) => <Quantity value={p.ha} unit="ha" />, sortValue: (p) => Number(p.ha) },
                { key: 'plants', header: 'Piante', align: 'right', render: (p) => formatDecimal(String(p.plants)), sortValue: (p) => p.plants },
                { key: 'age', header: 'Età biologica', align: 'right', render: (p) => `${p.biologicalAge} anni`, sortValue: (p) => p.biologicalAge },
                { key: 'health', header: 'Salute', align: 'right', render: (p) => pct(p.health, 0), sortValue: (p) => Number(p.health) },
                { key: 'fert', header: 'Fertilità', align: 'right', render: (p) => pct(p.fertility, 0), sortValue: (p) => Number(p.fertility) },
                { key: 'res', header: 'Riserva', align: 'right', render: (p) => formatDecimal(p.reserves), sortValue: (p) => Number(p.reserves) },
                { key: 'pot', header: 'Potenziale teorico', align: 'right', render: (p) => <Quantity value={p.potentialKg} unit="kg" />, sortValue: (p) => Number(p.potentialKg) },
              ]} />
            <p className="oe-meta"><StatusLabel state="ready" label="Dati dal server" /> Salute, fertilità e riserva sono lo stato conservato; le dinamiche stagionali dipendono dal clima, non ancora disponibile.</p>
          </div>
        </Card>
        </>
      )}
    </div>
  );
}
