import { useMemo, useState } from 'react';
import { DataTable, EmptyState, ErrorState, FilterBar, LoadingState, Quantity, ScopeSelector, StatusLabel } from '../../../ui/components';
import { Banner, Card } from '../../../ui/primitives';
import { Link } from '../../../routes/router';
import type { DistrictDto } from '../../land-api';
import { useApi } from '../../session';
import { COUNTRY_LABEL, RatioBar, pct, purchasePath } from './shared';

/**
 * OE-010 — Mappa dei distretti. Il Balance non fornisce coordinate geografiche: la «mappa» è una rappresentazione
 * schematica per paese e cultivar (48 distretti), senza posizioni inventate.
 */
export function DistrictMapPage() {
  const { data, error, loading, reload } = useApi<{ districts: DistrictDto[] }>('/land/districts');
  const [country, setCountry] = useState('all');
  const [cultivar, setCultivar] = useState('all');
  const [selected, setSelected] = useState<string | null>(null);
  const all = data?.districts ?? [];
  const rows = useMemo(() => all.filter((d) => (country === 'all' || d.country === country) && (cultivar === 'all' || d.cultivar === cultivar)), [all, country, cultivar]);
  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading && !data) return <LoadingState label="Carico i distretti" />;
  if (!data) return null;
  const sel = all.find((d) => d.districtId === selected) ?? null;
  const cultivars = [...new Set(all.map((d) => d.cultivar))].sort();
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Mappa dei distretti</h1><p className="oe-meta">{all.length} distretti · seleziona un distretto per aprire il catalogo dei terreni.</p></div></div>
      <Banner tone="info" title="Rappresentazione schematica">Il Balance non contiene coordinate geografiche: i distretti sono raggruppati per paese e cultivar, senza posizioni inventate.</Banner>
      <Card>
        <div className="oe-stack">
          <ScopeSelector label="Paese" value={country} onChange={setCountry}
            options={[{ value: 'all', label: 'Tutti i paesi' }, ...['IT', 'ES', 'GR'].map((c) => ({ value: c, label: COUNTRY_LABEL[c]! }))]} />
          <FilterBar filters={[{ id: 'cultivar', label: 'Cultivar', value: cultivar, options: [{ value: 'all', label: 'Tutte le cultivar' }, ...cultivars.map((c) => ({ value: c, label: c }))] }]}
            onChange={(_id, v) => setCultivar(v)} onReset={() => { setCountry('all'); setCultivar('all'); }} resultCount={rows.length} scopeLabel="distretti" />
          <DataTable<DistrictDto> caption="Distretti" rows={rows} rowId={(d) => d.districtId} state={rows.length ? 'ready' : 'empty'} emptyMessage="Nessun distretto con questi filtri"
            selectedId={selected} onSelect={setSelected}
            columns={[
              { key: 'country', header: 'Paese', render: (d) => COUNTRY_LABEL[d.country] ?? d.country, sortValue: (d) => d.country },
              { key: 'loc', header: 'Località', render: (d) => <><strong>{d.locality}</strong><br /><span className="oe-meta">{d.districtId}</span></>, sortValue: (d) => d.locality },
              { key: 'cv', header: 'Cultivar locale', render: (d) => d.cultivar, sortValue: (d) => d.cultivar },
              { key: 'ha', header: 'Area nominale', align: 'right', render: (d) => <Quantity value={String(d.nominalHa)} unit="ha" />, sortValue: (d) => d.nominalHa },
              { key: 'sat', header: 'Saturazione', render: (d) => <RatioBar value={Number(d.saturation)} label={pct(d.saturation, 2)} />, sortValue: (d) => Number(d.saturation) },
              { key: 'own', header: 'Quota azienda', render: (d) => <RatioBar value={Number(d.companyShare) / Number(d.companyAreaCap)} cap={1} label={`${pct(d.companyShare, 2)} su tetto ${pct(d.companyAreaCap, 0)}`} />, sortValue: (d) => Number(d.companyShare) },
            ]} />
        </div>
      </Card>
      {sel ? (
        <Card title={`${sel.locality} · ${sel.cultivar}`}>
          <div className="oe-stack">
            <p>Ettari controllati dai giocatori: <Quantity value={sel.controlledHa} unit="ha" /> su <Quantity value={String(sel.nominalHa)} unit="ha" /> · ettari dell’azienda: <Quantity value={sel.companyHa} unit="ha" />.</p>
            <p className="oe-meta"><StatusLabel state="ready" label="Dati dal server" /> {sel.purchasableSkuCount} SKU acquistabili su {sel.skuCount} per questa cultivar.</p>
            <div><Link to={purchasePath(sel.districtId)} className="oe-btn oe-btn--primary">Apri il catalogo terreni</Link></div>
          </div>
        </Card>
      ) : <EmptyState title="Nessun distretto selezionato" kind="no_data" message="Seleziona una riga della tabella per vedere il dettaglio e aprire il catalogo." />}
    </div>
  );
}
