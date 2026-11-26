import { useEffect, useMemo, useState } from 'react';
import { errorText } from '../components/Ui';
import { commerceApi, newIdempotencyKey, type MarketingDto } from '../lib/api';
import { formatDateTime, formatEuro, PRODUCT_NAMES } from '../lib/format';

const TIER: Record<string, string> = { economy: 'Economy', standard: 'Standard', premium: 'Premium', luxury: 'Luxury' };

/** Marketing e rete commerciale (§14): marchi, referenze, campagne, livelli della rete. */
export function Marketing({ revision, timezone, onChanged }: { revision: number; timezone: string; onChanged: () => void }) {
  const [data, setData] = useState<MarketingDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [brandName, setBrandName] = useState('');
  const [sku, setSku] = useState({ brandId: '', name: '', productCode: 'oil_bottle_500', packagingCode: 'pkg_oil_500_standard', minQuality: '75' });
  const [camp, setCamp] = useState({ brandId: '', type: 'social', budget: '2000' });
  useEffect(() => { commerceApi.marketing().then((d) => { setData(d); setError(null); }).catch(() => setError('Impossibile caricare il marketing.')); }, [revision]);
  useEffect(() => {
    if (data?.brands[0]) {
      setSku((s) => (s.brandId ? s : { ...s, brandId: data.brands[0]!.id }));
      setCamp((c) => (c.brandId ? c : { ...c, brandId: data.brands[0]!.id }));
    }
  }, [data]);
  const brandKey = useMemo(() => newIdempotencyKey(), [brandName]);
  const skuKey = useMemo(() => newIdempotencyKey(), [JSON.stringify(sku)]); // eslint-disable-line react-hooks/exhaustive-deps
  const campKey = useMemo(() => newIdempotencyKey(), [JSON.stringify(camp)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <div className="page"><p className="muted">Caricamento…</p>{error && <div className="error-box" role="alert">{error}</div>}</div>;
  const run = async (fn: () => Promise<string>) => { setBusy(true); try { setNotice(await fn()); setError(null); onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const net = data.network;
  const next = net.levels.find((l) => l.level === net.level + 1);
  const pack = data.catalog.packaging.find((p) => p.code === sku.packagingCode);
  const campType = data.catalog.campaignTypes.find((c) => c.code === camp.type)!;
  const brand = data.brands.find((b) => b.id === camp.brandId);
  const k = data.catalog.kByLevel[String(net.level)] ?? 10000;
  const budget = Number(camp.budget) || 0;
  const preview = brand ? Math.min(100, brand.awareness + (100 - brand.awareness) * (1 - Math.exp(-budget / k))) : null;

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Marketing e rete</h1><p>Il marchio e il packaging contano per le commesse premium; la rete commerciale decide quali clienti vedi. Tutti partono dalla rete locale, premium compreso.</p></div>
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}

      <section className="panel" aria-labelledby="net-h">
        <h2 id="net-h">Rete commerciale</h2>
        <ol className="ladder">
          {net.levels.map((l) => (
            <li key={l.level} data-state={l.level <= net.level ? 'done' : l.level === net.pendingLevel ? 'pending' : undefined}>
              <b>{l.name}</b>
              <span className="small num">{l.level === 1 ? 'incluso' : formatEuro(l.cost)}{l.devHours ? `, ${l.devHours} h` : ''}</span>
              <span className="small muted num">ordini {l.quantity[0]!.toLocaleString('it-IT')}–{l.quantity[1]!.toLocaleString('it-IT')}</span>
            </li>
          ))}
        </ol>
        <div className="inline-action">
          <span className="small">Affidabilità commerciale <b className="num">{net.reliability.toLocaleString('it-IT', { maximumFractionDigits: 0 })}/100</b>: sale con le commesse evase, scende con quelle inadempiute.</span>
          {net.pendingLevel
            ? <span className="small">Sviluppo in corso, attivo da {formatDateTime(net.readyAt!, timezone)}.</span>
            : next && <button className="btn btn-small" disabled={busy} onClick={() => run(async () => {
                const r = await commerceApi.upgradeNetwork(newIdempotencyKey());
                return `Sviluppo della rete ${r.name} avviato: ${formatEuro(r.cost, { cents: true })}, attiva da ${formatDateTime(r.readyAt, timezone)}.`;
              })}>Sviluppa rete {next.name} ({formatEuro(next.cost)})</button>}
        </div>
      </section>

      <div className="grid-2">
        <section className="panel" aria-labelledby="brand-h">
          <h2 id="brand-h">Marchi e referenze</h2>
          {data.brands.length === 0 && <p className="small muted">Nessun marchio. Le bottiglie senza marchio restano vendibili ai segmenti economico e standard.</p>}
          {data.brands.map((b) => (
            <div key={b.id} className="brand-row">
              <div className="brand-head"><b>{b.name}</b><span className="small num">notorietà {b.awareness.toLocaleString('it-IT')}/100</span></div>
              <div className="meter-bar" role="meter" aria-label={`Notorietà ${b.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(b.awareness)}><span style={{ width: `${b.awareness}%` }} /></div>
              {b.skus.map((s) => <p key={s.id} className="small">{s.name} — {PRODUCT_NAMES[s.productCode] ?? s.productCode}: packaging {TIER[s.tier]} (design {s.design}), qualità ≥ {s.minQuality}</p>)}
            </div>
          ))}
          <div className="inline-action">
            <label htmlFor="bn" className="sr-only">Nome del marchio</label>
            <input id="bn" placeholder="Nome del nuovo marchio" value={brandName} maxLength={40} onChange={(e) => setBrandName(e.target.value)} />
            <button className="btn btn-small" disabled={busy || brandName.trim().length < 2} onClick={() => run(async () => {
              await commerceApi.createBrand(brandName.trim(), brandKey); setBrandName(''); return `Marchio ${brandName.trim()} registrato.`;
            })}>Crea marchio</button>
          </div>
          {data.brands.length > 0 && (
            <fieldset className="form-grid">
              <legend>Nuova referenza</legend>
              <div className="field"><label htmlFor="sf">Prodotto e formato</label>
                <select id="sf" value={sku.productCode} onChange={(e) => {
                  const f = data.catalog.formats.find((x) => x.code === e.target.value)!;
                  setSku({ ...sku, productCode: f.code, packagingCode: f.packaging.find((c) => c.endsWith('_standard')) ?? f.packaging[0]! });
                }}>
                  {data.catalog.formats.map((f) => <option key={f.code} value={f.code}>{PRODUCT_NAMES[f.code] ?? f.code} ({f.perUnitLabel})</option>)}
                </select></div>
              <div className="field"><label htmlFor="sb">Marchio</label>
                <select id="sb" value={sku.brandId} onChange={(e) => setSku({ ...sku, brandId: e.target.value })}>{data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
              <div className="field"><label htmlFor="sn">Nome</label><input id="sn" value={sku.name} maxLength={60} onChange={(e) => setSku({ ...sku, name: e.target.value })} placeholder="Extravergine 500 ml" /></div>
              <div className="field"><label htmlFor="sp">Packaging</label>
                <select id="sp" value={sku.packagingCode} onChange={(e) => setSku({ ...sku, packagingCode: e.target.value })}>
                  {data.catalog.packaging.filter((p) => data.catalog.formats.find((f) => f.code === sku.productCode)?.packaging.includes(p.code))
                    .map((p) => <option key={p.code} value={p.code}>{TIER[p.tier]}: € {p.price.replace('.', ',')} a confezione, design {p.design}</option>)}
                </select></div>
              <div className="field"><label htmlFor="sq">Qualità minima del contenuto</label><input id="sq" type="number" min={0} max={100} value={sku.minQuality} onChange={(e) => setSku({ ...sku, minQuality: e.target.value })} /></div>
              {pack && <p className="small">Sviluppo grafico una tantum: <b className="num">{formatEuro(pack.developmentCost)}</b> (marketing).</p>}
              <button className="btn btn-small" disabled={busy || sku.name.trim().length < 2} onClick={() => run(async () => {
                const r = await commerceApi.createSku({ brandId: sku.brandId, name: sku.name.trim(), productCode: sku.productCode, packagingCode: sku.packagingCode, minQuality: Number(sku.minQuality) || 0 }, skuKey);
                setSku({ ...sku, name: '' });
                return `Referenza creata: sviluppo ${formatEuro(r.developmentCost, { cents: true })}. Per usarla compra il packaging in Industria e scegli la referenza all’imbottigliamento.`;
              })}>Crea referenza</button>
            </fieldset>
          )}
        </section>

        <section className="panel" aria-labelledby="camp-h">
          <h2 id="camp-h">Campagne</h2>
          {data.brands.length === 0 ? <p className="small muted">Crea prima un marchio.</p> : (
            <>
              <div className="pair">
                <div className="field"><label htmlFor="cb">Marchio</label>
                  <select id="cb" value={camp.brandId} onChange={(e) => setCamp({ ...camp, brandId: e.target.value })}>{data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
                <div className="field"><label htmlFor="ct">Attività</label>
                  <select id="ct" value={camp.type} onChange={(e) => setCamp({ ...camp, type: e.target.value })}>
                    {data.catalog.campaignTypes.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></div>
              </div>
              <div className="field"><label htmlFor="cbud">Budget (da {formatEuro(campType.min)} a {formatEuro(campType.max)})</label>
                <input id="cbud" type="number" min={Number(campType.min)} max={Number(campType.max)} step={100} value={camp.budget} onChange={(e) => setCamp({ ...camp, budget: e.target.value })} /></div>
              {preview !== null && brand && <p className="small">Notorietà stimata: <b className="num">{brand.awareness.toLocaleString('it-IT')} → {preview.toLocaleString('it-IT', { maximumFractionDigits: 1 })}</b>. Ogni euro rende meno del precedente; a fine annata la notorietà cala del 5%.</p>}
              <button className="btn btn-small" disabled={busy || !(budget > 0)} onClick={() => run(async () => {
                const r = await commerceApi.campaign({ brandId: camp.brandId, type: camp.type, budget }, campKey);
                return `Campagna eseguita: notorietà da ${r.awarenessBefore.toLocaleString('it-IT')} a ${r.awarenessAfter.toLocaleString('it-IT')}, costo ${formatEuro(r.cost, { cents: true })}.`;
              })}>Avvia campagna</button>
            </>
          )}
          {data.campaigns.length > 0 && (
            <ul className="plain small">
              {data.campaigns.map((c) => <li key={c.id}>{formatDateTime(c.createdAt, timezone)}: {data.catalog.campaignTypes.find((t) => t.code === c.type)?.name}, {formatEuro(c.budget)}, notorietà {c.before.toLocaleString('it-IT', { maximumFractionDigits: 1 })} → {c.after.toLocaleString('it-IT', { maximumFractionDigits: 1 })}</li>)}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
