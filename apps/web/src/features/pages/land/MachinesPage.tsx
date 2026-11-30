import { useMemo, useState } from 'react';
import { AssetCard, DataTable, EmptyState, ErrorState, FilterBar, LoadingState, LockedAction, Money, StatusLabel } from '../../../ui/components';
import { Banner, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import type { MachineDto, MachinePark } from '../../land-api';
import { useApi } from '../../session';

/** Codici asset registrati per i trattori (docs/assets/Olive_Empire_Registro_Asset.csv: AG01–AG03); nessun file immagine è presente nel repository. */
const TRACTOR_ASSET: Record<string, string> = { 'AG-TRATTORE-USATO-S': 'AG01', 'AG-TRATTORE-COMPATTO-M': 'AG02', 'AG-TRATTORE-PROFESSIONALE-L': 'AG03' };
const TIER_LABEL: Record<string, string> = { S: 'Piccolo', M: 'Medio', L: 'Grande', STD: 'Standard' };

const avail = <T,>(a: { status: 'available'; value: T } | { status: 'unavailable'; reason: string }, render: (v: T) => React.ReactNode) =>
  a.status === 'available' ? render(a.value) : <span title={a.reason}>Non disponibile<span className="oe-sr-only"> — {a.reason}</span></span>;

/** OE-014 — Parco macchine agricolo: catalogo reale dal Balance, valori null «non disponibili», nessun mezzo posseduto, acquisto bloccato con motivo. */
export function MachinesPage() {
  const { data, error, loading, reload } = useApi<MachinePark>('/agronomy/machines');
  const [asset, setAsset] = useState('all');
  const [tier, setTier] = useState('all');
  const [selected, setSelected] = useState<string | null>(null);
  const rows = useMemo(() => (data?.catalog ?? []).filter((m) => (asset === 'all' || m.asset === asset) && (tier === 'all' || m.tier === tier)), [data, asset, tier]);
  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading && !data) return <LoadingState label="Carico il parco macchine" />;
  if (!data) return null;
  const sel = data.catalog.find((m) => m.id === selected) ?? null;
  const assets = [...new Set(data.catalog.map((m) => m.asset))];
  const tiers = [...new Set(data.catalog.map((m) => m.tier))];
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Parco macchine agricolo</h1><p className="oe-meta">{data.catalog.length} mezzi e attrezzi del catalogo · manutenzione annua = {formatDecimal(String(Number(data.maintenanceAssetFraction) * 100), 0)}% del valore.</p></div><StatusLabel state="ready" label="Dati dal server" /></div>
      <Banner tone="info" title="Nessun mezzo posseduto">{data.purchase.reason}.</Banner>
      <Card title="Catalogo">
        <div className="oe-stack">
          <FilterBar filters={[
            { id: 'asset', label: 'Tipo', value: asset, options: [{ value: 'all', label: 'Tutti i tipi' }, ...assets.map((a) => ({ value: a, label: a }))] },
            { id: 'tier', label: 'Taglia', value: tier, options: [{ value: 'all', label: 'Tutte le taglie' }, ...tiers.map((t) => ({ value: t, label: TIER_LABEL[t] ?? t }))] },
          ]} onChange={(id, v) => (id === 'asset' ? setAsset(v) : setTier(v))} onReset={() => { setAsset('all'); setTier('all'); }} resultCount={rows.length} scopeLabel="mezzi" />
          <DataTable<MachineDto> caption="Mezzi e attrezzi agricoli" rows={rows} rowId={(m) => m.id} selectedId={selected} onSelect={setSelected} state={rows.length ? 'ready' : 'empty'} emptyMessage="Nessun mezzo con questi filtri"
            columns={[
              { key: 'a', header: 'Mezzo', render: (m) => <><strong>{m.asset}</strong> · {TIER_LABEL[m.tier] ?? m.tier}<br /><span className="oe-meta">{m.id}</span></>, sortValue: (m) => m.id },
              { key: 'capex', header: 'Prezzo', align: 'right', render: (m) => <Money value={m.capexEur} />, sortValue: (m) => Number(m.capexEur) },
              { key: 'life', header: 'Vita', align: 'right', render: (m) => `${m.lifeYears} anni`, sortValue: (m) => m.lifeYears },
              { key: 'hour', header: 'Costo orario', align: 'right', render: (m) => avail(m.hourlyEur, (v) => <Money value={v} />) },
              { key: 'cap', header: 'Capacità', align: 'right', render: (m) => avail(m.capacityPerWorkH, (v) => `${v} /h lavorativa`) },
              { key: 'trac', header: 'Trattore minimo', render: (m) => m.tractorMin ?? '—' },
            ]} />
        </div>
      </Card>
      {sel ? (
        <AssetCard code={TRACTOR_ASSET[sel.id] ?? 'da assegnare'} title={sel.asset} subtitle={`${sel.id} · taglia ${TIER_LABEL[sel.tier] ?? sel.tier}`} state={<StatusLabel state="locked" label="Acquisto non disponibile" reason={data.purchase.reason} />}
          meta={[
            { label: 'Prezzo', value: <Money value={sel.capexEur} /> },
            { label: 'Manutenzione annua', value: <Money value={sel.maintenanceAnnualEur} /> },
            { label: 'Costo orario', value: avail(sel.hourlyEur, (v) => <Money value={v} />) },
            { label: 'Capacità', value: avail(sel.capacityPerWorkH, (v) => `${v}`) },
            { label: 'Serbatoio', value: sel.tank ? avail(sel.tank, (v) => `${formatDecimal(String(v))} L`) : 'non applicabile' },
            { label: 'Potenza', value: sel.powerCv ? `${sel.powerCv} CV` : 'non applicabile' },
          ]} />
      ) : <EmptyState title="Nessun mezzo selezionato" kind="no_data" message="Seleziona una riga per vedere la scheda del mezzo." />}
      <LockedAction label="Acquista mezzo" kind="not_implemented" reason={data.purchase.reason} />
    </div>
  );
}
