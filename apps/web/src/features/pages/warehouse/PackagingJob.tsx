import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';
import { PalletBomPanel, SpaceBlockPanel, type Need, type Space } from '../industry/IndustryLifecycle';

/**
 * OE-022 — confezionamento definitivo (M05, sbloccato dalle tare approvate P0-18): lotto, formato e unità; preventivo del
 * server con distinta reale FIFO, peso lordo, posti pallet netti, cassa del processo, scadenza; autorizzazione idempotente.
 */
const fmt = (n: number, d = 1) => formatDecimal(n.toFixed(d));
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const FORMATS: Record<string, string[]> = { olio: ['PK05', 'PK06', 'PK07'], olive: ['PK01', 'PK02', 'PK03'], pate: ['PK09', 'PK10'], tutti: ['PK01', 'PK02', 'PK03', 'PK05', 'PK06', 'PK07', 'PK09', 'PK10'] };
const NETTO: Record<string, number> = { PK01: 0.5, PK02: 1, PK03: 10, PK05: 0.5, PK06: 1, PK07: 5, PK09: 0.18, PK10: 1 };
interface Source { id: string; product: string; category: string; cultivar: string | null; unit: string; free: number; location: string; containerId: string | null; method: string | null; productKind: string; maturing: boolean; wip: boolean; expired: boolean; cls: string | null }
interface PackPv {
  format: { id: string; formato: string; netto: number }; family: string; line: { level: number } | null; st: { level: number; batches: number; realH: number; costEur: string } | null;
  units: number; netQty: number; quote: { units: number; cartons: number; pallets: number; fullPallets: number; partialUnits: number; process: { perNet: number; totalEur: string; timeShare: number; speed: number }; ratePerRealH: number; durationRealH: number } | null;
  bom: { picks: Array<{ sku: string; units: number; costEur: string }>; historicalEur: string; shortages: Record<string, number>; complete: boolean };
  weight: { contentKg: number; tareKg: number; grossKg: number } | null; cost: { contentEur: string; packagingEur: string; processEur: string; totalEur: string; cashEur: string; perUnitEur: string | null };
  warehouse: Space; need: Need; expiresAt: string | null; expiryNote: string | null; queue: { jobId: string; endAt: string } | null; authorize: { blocked: Array<{ reason: string; message: string }> }; notes: string[];
}
const srcLabel = (s: Source) => `${s.product === 'OIL' ? `Olio ${s.cultivar ?? 'blend'}${s.cls ? ` ${s.cls}` : ''}` : `Olive ${s.cultivar ?? ''} ${s.method ?? ''} ${s.productKind}`} · ${fmt(s.free, 0)} ${s.unit === 'l' ? 'L' : 'kg'} liberi · ${s.location === 'container' ? 'in contenitore' : s.location === 'inox_tank' ? 'inox' : 'vasca'}`;
const famOf = (s: Source | undefined) => (!s ? 'tutti' : s.product === 'OIL' ? 'olio' : s.productKind === 'pate' ? 'pate' : 'olive');

export function PackagingDialog({ siteId, lotId, onClose, onDone, returnFocusRef }: { siteId: string; lotId?: string; onClose: () => void; onDone?: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const src = useApi<{ lots: Source[] }>(`/industry/sites/${siteId}/packaging/sources`);
  const [lot, setLot] = useState(lotId ?? ''); const sel = src.data?.lots.find((l) => l.id === lot);
  const [formatId, setFormat] = useState(''); const [units, setUnits] = useState('600');
  const [pv, setPv] = useState<PackPv | null>(null); const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const { refresh } = useSession(); const k = useRef(`pack-${crypto.randomUUID()}`);
  const fmts = FORMATS[famOf(sel)] ?? [];
  const fid = formatId && fmts.includes(formatId) ? formatId : (sel?.method === 'CA' ? 'PK01' : fmts[0] ?? '');
  const reset = () => { setPv(null); setMsg(null); k.current = `pack-${crypto.randomUUID()}`; };
  const body = { ...(lot ? { lotId: lot } : {}), formatId: fid, units: Number(units) };
  async function preview() { setErr(null); try { setPv(await post<PackPv>(`/industry/sites/${siteId}/packaging/preview`, body)); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function go() {
    setBusy(true);
    try { const r = await post<{ status: string; endAt: string | null }>(`/industry/sites/${siteId}/packaging`, { ...body, expectedCashEur: pv?.cost.processEur }, { 'Idempotency-Key': k.current }); await refresh(); setMsg(r.status === 'running' ? `Confezionamento avviato: fine ${utc(r.endAt)}.` : 'Confezionamento in coda: parte quando la linea si libera.'); onDone?.(); }
    catch (e) { setMsg(msgOf(e, 'Autorizzazione non riuscita')); } finally { setBusy(false); }
  }
  const q = pv?.quote;
  return (
    <ConfirmDialog open title="Confezionamento" object="Lotto, formato e distinta reale" confirmLabel="Autorizza produzione" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={!pv ? 'Calcola prima il preventivo' : pv.authorize.blocked.length ? pv.authorize.blocked.map((b) => b.message).join(' · ') : undefined}
      summary={<div className="oe-stack">
        {src.error ? <Banner tone="warning">{src.error.message}</Banner> : null}
        {src.data && !src.data.lots.length ? <EmptyState title="Nessun lotto confezionabile" kind="no_data" message="Servono olio in inox o in IBC, oppure olive trattate mature in vasca o in fusto, nella sede." /> : null}
        <label className="oe-field">Lotto<select value={lot} onChange={(e) => { setLot(e.target.value); setFormat(''); reset(); }}><option value="">— (solo preventivo di spazio e distinta)</option>{(src.data?.lots ?? []).map((l) => <option key={l.id} value={l.id} disabled={l.expired || l.maturing}>{srcLabel(l)}{l.expired ? ' (scaduto)' : l.maturing ? ' (in maturazione)' : l.wip ? ' (WIP: CF→ST)' : ''}</option>)}</select></label>
        <label className="oe-field">Formato<select value={fid} onChange={(e) => { setFormat(e.target.value); reset(); }}>{fmts.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
        <label className="oe-field">Confezioni<input type="number" min={1} step={1} value={units} onChange={(e) => { setUnits(e.target.value); reset(); }} /></label>
        <div><Button variant="secondary" onClick={() => void preview()} {...(!fid ? { disabledReason: 'Scegli il formato' } : {})}>Calcola preventivo</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv?.authorize.blocked.length ? <Banner tone="warning">{pv.authorize.blocked.map((b) => b.message).join(' · ')}</Banner> : null}
        {q ? <QuoteSummary state="ready" lines={[
          { label: `${pv!.format.id} ${pv!.format.formato}`, quantity: `${q.units} confezioni · ${fmt(pv!.netQty, 1)} netti`, unit: '' }, { label: 'Cartoni · pallet', quantity: `${q.cartons} · ${q.pallets}`, unit: `(${q.fullPallets} completi, ${q.partialUnits} sciolte)` },
          { label: 'Contenuto (costo storico)', amount: pv!.cost.contentEur }, { label: pv!.bom.complete ? 'Packaging dalle scorte (FIFO)' : 'Packaging dalle scorte (FIFO, incompleto)', amount: pv!.cost.packagingEur },
          { label: `Processo ${pv!.family}${pv!.st ? ' + sterilizzazione ST' : ''}`, amount: pv!.cost.processEur }, { label: 'Costo storico del confezionato', amount: pv!.cost.totalEur },
          ...(pv!.cost.perUnitEur ? [{ label: 'Per confezione', quantity: formatDecimal(pv!.cost.perUnitEur), unit: '€' }] : []),
          ...(pv!.weight ? [{ label: 'Peso convenzionale: contenuto · tare · lordo (olive: netto sgocciolato, liquido di governo escluso)', quantity: `${fmt(pv!.weight.contentKg, 1)} · ${fmt(pv!.weight.tareKg, 1)} · ${fmt(pv!.weight.grossKg, 1)}`, unit: 'kg' }] : []),
          { label: 'Durata', quantity: fmt(q.durationRealH, 2), unit: 'h reali' }, { label: 'Cassa prenotata ora, pagata alla fine', amount: pv!.cost.cashEur },
        ]} warnings={[...(pv!.expiryNote ? [`${pv!.expiryNote}${pv!.expiresAt ? `: scade ${utc(pv!.expiresAt)}` : ''}`] : []), ...(pv!.queue ? [`Linea occupata: il lavoro entra in coda (fine attuale ${utc(pv!.queue.endAt)})`] : []), ...pv!.notes]} /> : null}
        {pv && !pv.bom.complete ? <p className="oe-meta">Mancano: {Object.entries(pv.bom.shortages).map(([s, n]) => `${s === 'carton' ? 'cartoni' : s === 'pallet' ? 'pallet' : s} ${n}`).join(', ')}. Acquistali dal magazzino.</p> : null}
        {pv ? <SpaceBlockPanel warehouse={pv.warehouse} need={pv.need} /> : null}
        {pv && fid ? <PalletBomPanel siteId={siteId} formatId={fid} netQty={Number(units) * (NETTO[fid] ?? 1)} /> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}

interface Job { id: string; family: string; status: string; formatId: string; label: string; units: number; netQty: number; startAt: string | null; endAt: string | null; processEur: string; grossKg: number; blockedReason: string | null; valueEur: string | null }
export function PackJobsCard({ siteId, version = 0 }: { siteId: string; version?: number }) {
  const j = useApi<{ jobs: Job[] }>(`/industry/sites/${siteId}/packaging/jobs`, [version]);
  if (!j.data?.jobs.length) return null;
  const st = (x: Job) => (x.status === 'completed' ? <StatusLabel state="completed" label="Completato" /> : x.status === 'running' ? <StatusLabel state="running" label="In corso" /> : <StatusLabel state="ready" label={x.blockedReason ? 'In attesa' : 'In coda'} reason={x.blockedReason ?? undefined} />);
  return (
    <Card title="Confezionamenti della sede">
      <DataTable caption="Lavori di confezionamento" rows={j.data.jobs} rowId={(x) => x.id} columns={[
        { key: 'f', header: 'Formato', render: (x) => `${x.formatId} ${x.label}` }, { key: 'u', header: 'Confezioni', align: 'right', render: (x) => String(x.units) },
        { key: 'l', header: 'Linea', render: (x) => x.family }, { key: 's', header: 'Stato', render: st }, { key: 'e', header: 'Fine', render: (x) => utc(x.endAt) },
        { key: 'g', header: 'Peso lordo convenzionale', align: 'right', render: (x) => `${fmt(x.grossKg, 1)} kg` }, { key: 'v', header: 'Costo storico', align: 'right', render: (x) => (x.valueEur ? <Money value={Number(x.valueEur).toFixed(2)} /> : <Money value={x.processEur} />) },
      ]} />
    </Card>
  );
}
