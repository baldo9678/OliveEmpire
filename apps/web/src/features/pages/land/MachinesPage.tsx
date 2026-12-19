import { useMemo, useRef, useState } from 'react';
import { AssetCard, ConfirmDialog, DataTable, EmptyState, ErrorState, FilterBar, LoadingState, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { ApiError, post } from '../../api';
import { MaterialsDialog } from './AgriOps';
import { formatDecimal } from '../../../ui/format';
import type { MachineDto, MachinePark } from '../../land-api';
import { useApi, useSession } from '../../session';

/** Codici asset registrati per i trattori (docs/assets/Olive_Empire_Registro_Asset.csv: AG01–AG03); nessun file immagine è presente nel repository. */
const TRACTOR_ASSET: Record<string, string> = { 'AG-TRATTORE-USATO-S': 'AG01', 'AG-TRATTORE-COMPATTO-M': 'AG02', 'AG-TRATTORE-PROFESSIONALE-L': 'AG03' };
const images:Record<string,string>={'Trattore usato':'old','Trattore compatto':'tractor','Trattore professionale':'modern',concime:'spread',fito:'spray',trincia:'mulch',rimorchio:'trailer',potatrice_bassa:'pruner',scuotitore:'shake',scavallante:'harvest',kit_potatura_selettiva:'kit',abbacchiatore:'comb'};
const photo=(asset:string)=>images[asset]?'/oe-riviera/'+images[asset]+'.webp':null;
function Thumb({asset}:{asset:string}){const src=photo(asset);return src?<img className="rv-thumb" alt="" loading="lazy" src={src}/>:null}
const TIER_LABEL: Record<string, string> = { S: 'Piccolo', M: 'Medio', L: 'Grande', STD: 'Standard' };

const avail = <T,>(a: { status: 'available'; value: T } | { status: 'unavailable'; reason: string }, render: (v: T) => React.ReactNode) =>
  a.status === 'available' ? render(a.value) : <span title={a.reason}>Non disponibile<span className="oe-sr-only"> — {a.reason}</span></span>;

/** OE-014 — Parco macchine agricolo: catalogo dal Balance (null non applicabili spiegati), acquisto vincolato al distretto, mezzi posseduti con ammortamento; OE-052 materiali. */
export function MachinesPage() {
  const { data, error, loading, reload } = useApi<MachinePark>('/agronomy/machines');
  const [asset, setAsset] = useState('all');
  const [tier, setTier] = useState('all');
  const [selected, setSelected] = useState<string | null>(null);
  const plots = useApi<{ plots: Array<{ districtId: string }> }>('/land/plots');
  const districts = [...new Set((plots.data?.plots ?? []).map((p) => p.districtId))];
  const [district, setDistrict] = useState<string | null>(null);
  const [buy, setBuy] = useState(false); const [mat, setMat] = useState(false); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null); const keyRef = useRef<{ intent: string; key: string } | null>(null);
  const { refresh } = useSession();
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
      <Card title="Mezzi posseduti">
        <DataTable caption="Mezzi propri" rows={data.owned} rowId={(m) => m.id} emptyMessage="Nessun mezzo posseduto: acquista dal catalogo o usa il contoterzista."
          columns={[{ key: 'm', header: 'Mezzo', render: (m) => <><Thumb asset={m.asset}/><strong>{m.machineId}</strong><br /><span className="oe-meta">{m.id.slice(0, 8)}</span></> }, { key: 'd', header: 'Distretto', render: (m) => m.districtId },
            { key: 'c', header: 'Costo', align: 'right', render: (m) => <Money value={m.capexEur} /> }, { key: 'b', header: 'Valore contabile', align: 'right', render: (m) => <Money value={m.bookValueEur} /> }, { key: 'l', header: 'Vita', align: 'right', render: (m) => `${m.lifeAnnate} annate` }]} />
        <div className="oe-row"><Button variant="secondary" onClick={() => setMat(true)}>Acquista concimi e fitofarmaci</Button></div>
      </Card>
      {msg ? <Banner tone="info">{msg}</Banner> : null}
      <Card title="Catalogo">
        <div className="oe-stack">
          <FilterBar filters={[
            { id: 'asset', label: 'Tipo', value: asset, options: [{ value: 'all', label: 'Tutti i tipi' }, ...assets.map((a) => ({ value: a, label: a }))] },
            { id: 'tier', label: 'Taglia', value: tier, options: [{ value: 'all', label: 'Tutte le taglie' }, ...tiers.map((t) => ({ value: t, label: TIER_LABEL[t] ?? t }))] },
          ]} onChange={(id, v) => (id === 'asset' ? setAsset(v) : setTier(v))} onReset={() => { setAsset('all'); setTier('all'); }} resultCount={rows.length} scopeLabel="mezzi" />
          <DataTable<MachineDto> caption="Mezzi e attrezzi agricoli" rows={rows} rowId={(m) => m.id} selectedId={selected} onSelect={setSelected} state={rows.length ? 'ready' : 'empty'} emptyMessage="Nessun mezzo con questi filtri"
            columns={[
              { key: 'a', header: 'Mezzo', render: (m) => <><Thumb asset={m.asset}/><strong>{m.asset}</strong> · {TIER_LABEL[m.tier] ?? m.tier}<br /><span className="oe-meta">{m.id}</span></>, sortValue: (m) => m.id },
              { key: 'capex', header: 'Prezzo', align: 'right', render: (m) => <Money value={m.capexEur} />, sortValue: (m) => Number(m.capexEur) },
              { key: 'life', header: 'Vita', align: 'right', render: (m) => `${m.lifeYears} anni`, sortValue: (m) => m.lifeYears },
              { key: 'hour', header: 'Costo orario', align: 'right', render: (m) => avail(m.hourlyEur, (v) => <Money value={v} />) },
              { key: 'cap', header: 'Capacità', align: 'right', render: (m) => avail(m.capacityPerWorkH, (v) => `${v} /h lavorativa`) },
              { key: 'trac', header: 'Trattore minimo', render: (m) => m.tractorMin ?? '—' },
            ]} />
        </div>
      </Card>
      {sel ? (
        <AssetCard imageSrc={photo(sel.asset)} code={TRACTOR_ASSET[sel.id] ?? sel.id} title={sel.asset} subtitle={`${sel.id} · taglia ${TIER_LABEL[sel.tier] ?? sel.tier}`} state={<StatusLabel state="ready" label="Acquistabile" />}
          meta={[
            { label: 'Prezzo', value: <Money value={sel.capexEur} /> },
            { label: 'Manutenzione annua', value: <Money value={sel.maintenanceAnnualEur} /> },
            { label: 'Costo orario', value: avail(sel.hourlyEur, (v) => <Money value={v} />) },
            { label: 'Capacità', value: avail(sel.capacityPerWorkH, (v) => `${v}`) },
            { label: 'Serbatoio', value: sel.tank ? avail(sel.tank, (v) => `${formatDecimal(String(v))} L`) : 'non applicabile' },
            { label: 'Potenza', value: sel.powerCv ? `${sel.powerCv} CV` : 'non applicabile' },
          ]} />
      ) : <EmptyState title="Nessun mezzo selezionato" kind="no_data" message="Seleziona una riga per vedere la scheda del mezzo." />}
      <div><Button ref={trigger} onClick={() => { if (sel) { setBuy(true); setMsg(null); } }}>Acquista mezzo selezionato</Button></div>
      <ConfirmDialog open={buy && !!sel} title="Acquistare il mezzo?" object={sel ? `${sel.asset} · ${sel.id}` : ''} submitting={busy} confirmLabel="Acquista"
        confirmDisabledReason={!districts.length ? 'Serve un appezzamento: i mezzi lavorano solo nel loro distretto' : undefined} onCancel={() => setBuy(false)} returnFocusRef={trigger}
        onConfirm={() => void (async () => {
          if (!sel) return;
          const d = district ?? districts[0]!; const intent = `${sel.id}|${d}`;
          if (keyRef.current?.intent !== intent) keyRef.current = { intent, key: `machine-${crypto.randomUUID()}` };
          setBusy(true);
          try { await post('/agronomy/machines/purchase', { districtId: d, machineId: sel.id, expectedCapexEur: sel.capexEur }, { 'Idempotency-Key': keyRef.current.key }); await refresh(); setBuy(false); setMsg(`${sel.id} acquistato nel distretto ${d}.`); reload(); }
          catch (e) { setMsg(e instanceof ApiError ? e.message : 'Acquisto non riuscito'); setBuy(false); } finally { setBusy(false); }
        })()}
        summary={sel ? <div className="oe-stack">
          <label className="oe-field"><span className="oe-field__label">Distretto del mezzo</span>
            <select className="oe-input" value={district ?? districts[0] ?? ''} onChange={(e) => setDistrict(e.target.value)}>{districts.map((d) => <option key={d} value={d}>{d}</option>)}</select></label>
          <QuoteSummary state="ready" lines={[{ label: 'Prezzo di catalogo (liquidità propria)', amount: sel.capexEur }, { label: 'Manutenzione per annata', amount: sel.maintenanceAnnualEur }]}
            warnings={[`Ammortamento a quote costanti su ${sel.lifeYears} annate.`, 'Il mezzo lavora solo nel distretto scelto: nessun trasferimento ordinario.']} /></div> : null} />
      <MaterialsDialog open={mat} districts={districts} onClose={() => setMat(false)} returnFocusRef={trigger} />
    </div>
  );
}
