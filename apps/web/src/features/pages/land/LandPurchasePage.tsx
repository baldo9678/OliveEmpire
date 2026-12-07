import { useEffect, useMemo, useRef, useState } from 'react';
import { FinancingField, type Financing } from '../finance/FinancingField';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, LoadingState, LockedAction, Money, Quantity, QuoteSummary, ScopeSelector, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { useRouter } from '../../../routes/router';
import { ApiError, get, post } from '../../api';
import type { CatalogRowDto, DistrictCatalog, DistrictDto, LandQuoteDto, PurchaseResult } from '../../land-api';
import { useApi, useSession } from '../../session';
import { TECH_LABEL, pct, plotPath } from './shared';

/** Chiave di idempotenza dell'intento: stabile finché l'intento (SKU, distretto, preventivo) non cambia, quindi un doppio invio non duplica l'acquisto. */
const newKey = (): string => `land-${crypto.randomUUID()}`;

/** OE-011 — Acquisto terreni. Preventivo del server → conferma unica → commit atomico idempotente → esito. Nessun calcolo nel client. */
export function LandPurchasePage() {
  const { search, navigate } = useRouter();
  const { refresh } = useSession();
  const q = new URLSearchParams(search);
  const districts = useApi<{ districts: DistrictDto[] }>('/land/districts');
  const [districtId, setDistrictId] = useState<string | null>(q.get('distretto'));
  const [catalog, setCatalog] = useState<{ data: DistrictCatalog | null; error: ApiError | null; loading: boolean }>({ data: null, error: null, loading: false });
  const [reloadTick, setReloadTick] = useState(0);
  const [sku, setSku] = useState<string | null>(q.get('sku'));
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: 'error' | 'changed'; message: string } | null>(null);
  const keyRef = useRef<{ intent: string; key: string } | null>(null);
  const buyRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!districtId) { setCatalog({ data: null, error: null, loading: false }); return; }
    let cancelled = false;
    setCatalog((c) => ({ ...c, loading: true }));
    get<DistrictCatalog>(`/land/districts/${encodeURIComponent(districtId)}/catalog`)
      .then((d) => { if (!cancelled) setCatalog({ data: d, error: null, loading: false }); })
      .catch((e: unknown) => { if (!cancelled) setCatalog({ data: null, error: e instanceof ApiError ? e : new ApiError(0, 'NETWORK', 'Errore di rete'), loading: false }); });
    return () => { cancelled = true; };
  }, [districtId, reloadTick]);

  const [fin, setFin] = useState<Financing | null>(null);
  const rows = catalog.data?.rows ?? [];
  const chosen: CatalogRowDto | null = useMemo(() => rows.find((r) => r.sku === sku) ?? null, [rows, sku]);
  const quote: LandQuoteDto | null = chosen?.quote ?? null;

  if (districts.error && !districts.data) return <ErrorState message={districts.error.message} onRetry={districts.reload} />;
  if (districts.loading && !districts.data) return <LoadingState label="Carico i distretti" />;
  const opts = (districts.data?.districts ?? []).map((d) => ({ value: d.districtId, label: `${d.locality} · ${d.cultivar} (${d.districtId})` }));

  async function commit() {
    if (!quote || !districtId) return;
    setBusy(true); setResult(null);
    const intent = `${districtId}|${quote.sku}|${quote.quoteToken}`;
    if (keyRef.current?.intent !== intent) keyRef.current = { intent, key: newKey() };
    try {
      const r = await post<PurchaseResult>('/land/purchases', { districtId, sku: quote.sku, expectedTotalEur: quote.totalEur, quoteToken: quote.quoteToken, ...(fin ? { financing: fin } : {}) }, { 'Idempotency-Key': keyRef.current.key });
      await refresh();
      setConfirm(false);
      navigate(plotPath(r.plotId));
    } catch (e) {
      setConfirm(false);
      const err = e instanceof ApiError ? e : null;
      if (err?.code === 'QUOTE_EXPIRED') { setResult({ kind: 'changed', message: 'Il preventivo è cambiato mentre confermavi: ho ricalcolato il prezzo. Controlla il nuovo totale e conferma di nuovo.' }); keyRef.current = null; setReloadTick((t) => t + 1); }
      else setResult({ kind: 'error', message: err?.message ?? 'Acquisto non riuscito' });
    } finally { setBusy(false); }
  }

  const blockedReason = quote?.blocked?.reason ?? (quote && !quote.affordable && !fin ? `Liquidità insufficiente: servono € ${formatDecimal(quote.totalEur, 2)}, disponibili € ${formatDecimal(quote.cashAvailableEur, 2)}` : null);

  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Acquisto terreni</h1><p className="oe-meta">Scegli distretto e SKU, controlla il preventivo del server e conferma.</p></div></div>
      <Card>
        <ScopeSelector label="Distretto" options={opts} value={districtId} onChange={(v) => { setDistrictId(v); setSku(null); setResult(null); }} emptyMessage="Nessun distretto disponibile" />
      </Card>
      {!districtId ? <EmptyState title="Seleziona un distretto" kind="no_data" message="Il catalogo mostra gli SKU della cultivar locale con il prezzo marginale reale." cta={{ label: 'Apri la mappa dei distretti', href: '/uliveti/mappa' }} /> : null}
      {catalog.loading && !catalog.data ? <LoadingState label="Carico il catalogo" /> : null}
      {catalog.error ? <ErrorState message={catalog.error.message} onRetry={() => setReloadTick((t) => t + 1)} /> : null}
      {catalog.data ? (
        <>
          <p className="oe-meta"><StatusLabel state="ready" label="Dati dal server" /> {catalog.data.district.locality} · {catalog.data.district.cultivar} · saturazione {pct(catalog.data.district.saturation, 2)} · quota azienda {pct(catalog.data.district.companyShare, 2)} (tetto {pct(catalog.data.district.companyAreaCap, 0)}).</p>
          <Card title="Catalogo">
            <DataTable<CatalogRowDto> caption="SKU fondiari del distretto" rows={rows} rowId={(r) => r.sku} selectedId={sku} onSelect={setSku} state={rows.length ? 'ready' : 'empty'} emptyMessage="Nessuno SKU per questo distretto"
              columns={[
                { key: 'sku', header: 'SKU', render: (r) => r.sku, sortValue: (r) => r.sku },
                { key: 'tech', header: 'Sistema', render: (r) => `${r.tech} · ${TECH_LABEL[r.tech] ?? r.tech}`, sortValue: (r) => r.tech },
                { key: 'age', header: 'Età iniziale', align: 'right', render: (r) => `${r.purchaseAge} anni`, sortValue: (r) => r.purchaseAge },
                { key: 'ha', header: 'Superficie', align: 'right', render: (r) => <Quantity value={r.ha} unit="ha" />, sortValue: (r) => Number(r.ha) },
                { key: 'count', header: 'Acquisti storici', align: 'right', render: (r) => (r.quote ? String(r.quote.countBefore) : '—'), sortValue: (r) => r.quote?.countBefore ?? 0 },
                { key: 'base', header: 'Base €/ha', align: 'right', render: (r) => <Money value={r.basePricePerHa} />, sortValue: (r) => Number(r.basePricePerHa) },
                { key: 'tot', header: 'Costo totale', align: 'right', render: (r) => (r.quote ? <Money value={r.quote.totalEur} /> : <Money value={null} reason="non acquistabile" />), sortValue: (r) => Number(r.quote?.totalEur ?? 0) },
                { key: 'pot', header: 'Potenziale iniziale', align: 'right', render: (r) => <><Quantity value={r.potentialKg} unit="kg" /> ({pct(r.potentialShare, 0)})</>, sortValue: (r) => Number(r.potentialKg) },
              ]} />
          </Card>
        </>
      ) : null}
      {result ? <Banner tone={result.kind === 'changed' ? 'warning' : 'danger'} role="alert" title={result.kind === 'changed' ? 'Preventivo aggiornato' : 'Acquisto non eseguito'}>{result.message}</Banner> : null}
      {quote ? (
        <Card title={`Preventivo · ${quote.sku}`}>
          <div className="oe-stack">
            <QuoteSummary state={result?.kind === 'changed' ? 'quote_changed' : 'ready'} balanceVersion="Balance del mondo"
              lines={[
                { label: 'Base lotto (ettari × prezzo base)', amount: quote.baseLotEur },
                { label: `Prezzo marginale NPC (acquisti storici ${quote.countBefore}, saturazione dopo ${pct(quote.saturationAfter, 2)})`, amount: quote.priceEur },
                { label: 'Commissione (una sola volta)', amount: quote.feeEur },
                { label: 'Totale', amount: quote.totalEur },
              ]}
              warnings={[
                `Quota aziendale dopo l’acquisto: ${pct(quote.constraints.companyAreaCap.share, 2)} (tetto ${pct(quote.constraints.companyAreaCap.cap, 0)}).`,
                `Tetto sul raccolto diretto: ${quote.constraints.directCropCap.reason}.`,
              ]} />
            <p className="oe-meta">Liquidità disponibile: <Money value={quote.cashAvailableEur} />. Il prezzo è ricalcolato dal server al momento della conferma.</p>
            {districtId ? <FinancingField key={`${districtId}|${quote.sku}`} target={{ kind: 'land', districtId, sku: quote.sku }} onChange={setFin} /> : null}
            {blockedReason ? <LockedAction label="Conferma acquisto" kind={quote.blocked ? 'permission' : 'resource'} reason={blockedReason} />
              : <div><Button ref={buyRef} onClick={() => setConfirm(true)}>Conferma acquisto</Button></div>}
          </div>
        </Card>
      ) : catalog.data ? <EmptyState title="Seleziona uno SKU" kind="no_data" message="Scegli una riga del catalogo per vedere il preventivo." /> : null}
      <ConfirmDialog open={confirm} title="Confermi l’acquisto del terreno?" object={quote ? `${quote.sku} · ${formatDecimal(quote.ha)} ha · ${catalog.data?.district.locality ?? ''}` : undefined}
        summary={quote ? <p>{fin ? <>Prezzo <strong><Money value={quote.totalEur} /></strong>: mutuo di <Money value={fin.principalEur} /> in {fin.annate} annate erogato direttamente al venditore, il resto dalla liquidità propria; il terreno è la garanzia.</> : <>Verranno addebitati <strong><Money value={quote.totalEur} /></strong> (prezzo + commissione) e il terreno sarà assegnato all’azienda in un’unica operazione.</>}</p> : null}
        consequences="L’acquisto è definitivo: i contatori storici non si azzerano mai e il terreno non può essere restituito."
        confirmLabel="Acquista" submitting={busy} onConfirm={() => void commit()} onCancel={() => setConfirm(false)} returnFocusRef={buyRef} />
    </div>
  );
}
