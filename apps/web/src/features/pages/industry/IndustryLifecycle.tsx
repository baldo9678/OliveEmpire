import { useRef, useState } from 'react';
import { AuditTimeline, CapacityMeter, ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';

/**
 * M04-S07/S08 — distinta pallet (OE-069), blocco per spazio insufficiente (OE-070), manutenzione automatica e fine vita
 * (OE-072), sostituzione con diritto monouso (OE-073), produzione e saturazione su mobile (OE-098). Dati e motivi dal server.
 */
const fmt = (n: number, d = 1) => formatDecimal(n.toFixed(d));
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const round = (n: number, d: number) => Number(n.toFixed(d));
const seg = (path: string, i: number) => path.split('/').filter(Boolean)[i] ?? '';
const FAMILY: Record<string, string> = { FR: 'Frantoio', CR: 'Crivellatrice', SC: 'Snocciolatrice', DN: 'Denocciolatrice', AF: 'Affettatrice', RI: 'Riempitrice', CO: 'Condimento', PT: 'Patè', IM: 'Imbottigliatrice', CF: 'Confezionatrice', ST: 'Sterilizzatore' };
const STATUS: Record<string, string> = { active: 'Operativo', installing: 'In installazione', upgrading: 'In upgrade', end_of_life: 'Fine vita', retired: 'Dismesso' };
const assetName = (a: { kind: string; family: string | null; level: number }) => (a.kind === 'machine' ? `${FAMILY[a.family!] ?? a.family} ${a.family}${a.level}` : a.kind === 'inox' ? `Serbatoio inox L${a.level}` : `Blocco silos L${a.level}`);

export interface Space { capacity: number; occupied: number; reserved: number; free: number }
export interface Need { outputPlaces: number; freedPlaces: number; netPlaces: number; deficit: number; fits: boolean }

// ------------------------------------------------------------------------------------------------ OE-069
interface Bom { bom: { units: number; cartons: number; pallets: number; fullPallets: number; partialUnits: number; netPerUnit: number; materials: { packEur: string; cartonEur: string; palletEur: string; totalEur: string; perNetEur: string }; finishedPlaces: number; emptyPackPlaces: { pack: number; cartons: number; pallets: number; total: number } } | null;
  blocked: string | null; historicalCost: { totalEur: string; complete: boolean; bySku: Record<string, { units: number; costEur: string; shortUnits: number }> } | null; weight?: { contentKg: number; tareKg: number; grossKg: number }; notes?: string[] }
export function PalletBomPanel({ siteId, formatId, netQty }: { siteId: string; formatId: string; netQty: number }) {
  const [b, setB] = useState<Bom | null>(null); const [err, setErr] = useState<string | null>(null);
  async function load() { setErr(null); try { setB(await post<Bom>(`/industry/sites/${siteId}/packaging/bom`, { formatId, netQty })); } catch (e) { setErr(msgOf(e, 'Distinta non disponibile')); } }
  return (
    <section className="oe-stack" aria-label="Distinta base pallet">
      <div><Button variant="secondary" onClick={() => void load()}>Dettaglio distinta pallet</Button></div>
      {err ? <ErrorState message={err} onRetry={() => void load()} /> : null}
      {b?.blocked ? <LockedAction label="Distinta pallet" kind="not_implemented" reason={b.blocked} /> : null}
      {b?.bom ? <>
        <DataTable caption="Distinta base (quantità reali)" rows={[
          { k: 'Confezioni', q: `${b.bom.units} × ${fmt(b.bom.netPerUnit, 2)} netti`, v: b.bom.materials.packEur },
          { k: 'Cartoni', q: String(b.bom.cartons), v: b.bom.materials.cartonEur },
          { k: 'Pallet', q: `${b.bom.pallets} (${b.bom.fullPallets} completi${b.bom.partialUnits ? `, residuo ${b.bom.partialUnits} pz` : ''})`, v: b.bom.materials.palletEur },
          { k: 'Totale materiali', q: `${b.bom.materials.perNetEur.replace('.', ',')} € per unità netta`, v: b.bom.materials.totalEur },
        ]} rowId={(r) => r.k} columns={[{ key: 'k', header: 'Voce', render: (r) => r.k }, { key: 'q', header: 'Quantità', render: (r) => r.q }, { key: 'v', header: 'Prezzo base', align: 'right', render: (r) => <Money value={r.v} /> }]} />
        <p className="oe-meta">Posti pallet: {b.bom.finishedPlaces} per i finiti; packaging vuoto {b.bom.emptyPackPlaces.total} (confezioni {b.bom.emptyPackPlaces.pack}, cartoni {b.bom.emptyPackPlaces.cartons}, pallet {b.bom.emptyPackPlaces.pallets}).</p>
        {b.historicalCost ? (b.historicalCost.complete ? <p>Costo storico effettivo dalle scorte (FIFO): <Money value={b.historicalCost.totalEur} /></p>
          : <LockedAction label="Costo storico effettivo" kind="resource" reason={`Scorte di packaging insufficienti: mancano ${Object.entries(b.historicalCost.bySku).filter(([, v]) => v.shortUnits > 0).map(([k, v]) => `${k === 'carton' ? 'cartoni' : k === 'pallet' ? 'pallet' : k} ${v.shortUnits}`).join(', ')} (OE-068)`} />) : null}
        {b.weight ? <p className="oe-meta" title="N5: per le olive il netto è il peso sgocciolato; il liquido di governo non è modellato">Peso convenzionale (senza liquido di governo): contenuto {fmt(b.weight.contentKg, 1)} kg · tare {fmt(b.weight.tareKg, 1)} kg · lordo {fmt(b.weight.grossKg, 1)} kg (tare approvate, P0-18).</p> : null}
        {b.notes?.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      </> : null}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ OE-070
export function SpaceBlockPanel({ warehouse, need }: { warehouse: Space; need: Need }) {
  return (
    <section className="oe-stack" aria-label="Spazio di magazzino">
      <CapacityMeter total={warehouse.capacity} occupied={warehouse.occupied} reservedAdditional={warehouse.reserved} unit="posti pallet" scope="Magazzino della sede" />
      {need.fits ? <p className="oe-meta">Servono {need.netPlaces} posti pallet netti: disponibili.</p> : <>
        <Banner tone="warning">Spazio insufficiente: servono {need.netPlaces} posti netti, liberi {warehouse.free} (deficit {need.deficit}). Nessun output fantasma, nessuna eliminazione automatica di stock.</Banner>
        <ul className="oe-list">
          <li>Riduci la quantità del lotto fino a stare nei posti liberi.</li>
          <li>Libera spazio con operazioni reali (vendite e spedizioni con M05–M07).</li>
          <li><Link to="/stabilimenti/immobili">Amplia il magazzino (OE-059)</Link></li>
        </ul>
      </>}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ OE-098 (e OE-070 aggregato)
interface Sat { siteId: string; production: Space; silos: Space; inox: Space; warehouse: Space & { occupiedNote?: string };
  machines: Array<{ id: string; family: string; level: number; status: string; condition: number; residualH: number; lifeH: number }>; backlog: Array<{ family: string; kg: number; jobs: number }>;
  blockedJobs: Array<{ id: string; family: string; kg: number; reason: string }>; notes: string[] }
export function SaturationPanel({ siteId }: { siteId: string }) {
  const s = useApi<Sat>(`/industry/sites/${siteId}/saturation`);
  if (s.error && !s.data) return <ErrorState message={s.error.message} onRetry={s.reload} />;
  if (!s.data) return <LoadingState label="Carico la saturazione" />;
  const d = s.data;
  return (
    <Card title="Produzione e saturazione">
      <div className="oe-grid oe-grid--kpi">
        {([['Area di produzione', d.production, 'm²', 1], ['Vasche', d.silos, 'kg', 0], ['Inox', d.inox, 'L', 0], ['Magazzino', d.warehouse, 'posti pallet', 0]] as const).map(([label, m, unit, dec]) => (
          <div key={label} className="oe-stack" style={{ gap: 4 }}>
            <strong>{label}</strong>
            <CapacityMeter total={round(m.capacity, dec)} occupied={round(m.occupied, dec)} reservedAdditional={round(m.reserved, dec)} unit={unit} scope={label} />
          </div>))}
      </div>
      {d.machines.length ? <DataTable caption="Macchine" rows={d.machines} rowId={(m) => m.id} columns={[
        { key: 'm', header: 'Macchina', render: (m) => <Link to={`/stabilimenti/${d.siteId}/asset/${m.id}/condizione`}>{m.family}{m.level}</Link> },
        { key: 's', header: 'Stato', render: (m) => <StatusLabel state={m.status === 'active' ? 'ready' : m.status === 'end_of_life' ? 'locked' : 'running'} label={STATUS[m.status] ?? m.status} /> },
        { key: 'v', header: 'Vita residua', align: 'right', render: (m) => `${fmt((100 * m.residualH) / m.lifeH, 0)}%` },
      ]} /> : null}
      {d.blockedJobs.length ? <Banner tone="warning">{d.blockedJobs.map((j) => `${j.family} ${fmt(j.kg, 0)} kg: ${j.reason}`).join(' · ')}</Banner> : null}
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ OE-072
interface Cond { id: string; siteId: string; kind: 'machine' | 'silo_block' | 'inox'; family: string | null; level: number; status: string; condition: number; areaM2: number; capexEur: string; depreciatedEur: string; bookValueEur: string;
  endOfLifeAt: string | null; retiredAt: string | null; revisions: number; right: { createdAt: string; used: boolean; newAssetId: string | null } | null; timeline: Array<{ at: string; description: string }>;
  life: { unit: string; lifeH?: number; usedH?: number; residualH?: number; usedFraction?: number; continuousRealH?: number; normalAnnate?: number; lifeAnnate?: number; ageAnnate?: number; residualAnnate?: number };
  factors?: { condition: number; structural: number }; nextMaintenance: { pointsToRestore?: number; estimatedEur?: string; at: string; note: string }; revision: { costEur: string | null; blocked: string | null };
  maintenance: { mode: string; history: Array<{ seasonNo: number; depreciationEur: string; maintenanceEur: string }> }; notes: string[] }
export function AssetConditionPage() {
  const { path } = useRouter(); const siteId = seg(path, 1); const assetId = seg(path, 3);
  const c = useApi<Cond>(siteId && assetId ? `/industry/sites/${siteId}/assets/${assetId}/condition` : null);
  const { refresh } = useSession(); const [dlg, setDlg] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false); const trigger = useRef<HTMLButtonElement | null>(null);
  if (c.error && !c.data) return c.error.status === 404 ? <EmptyState title="Asset non disponibile" kind="no_data" cta={{ label: 'Torna al layout', href: `/stabilimenti/${siteId}/layout` }} /> : <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico condizione e vita" />;
  const d = c.data; const machine = d.kind === 'machine';
  async function dispose() { setBusy(true); try { await post(`/industry/assets/${d.id}/dispose`, {}); await refresh(); setMsg('Asset dismesso: il diritto di sostituzione resta disponibile.'); c.reload(); } catch (e) { setMsg(msgOf(e, 'Dismissione non riuscita')); } finally { setBusy(false); } }
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Manutenzione automatica e fine vita</h1><p className="oe-meta">{assetName(d)} · {STATUS[d.status] ?? d.status} · area {fmt(d.areaM2)} m²</p></div><Link to={`/stabilimenti/${siteId}/layout`}>Torna al layout</Link></div>
      <section className="oe-grid oe-grid--kpi">
        <KPI label="Condizione operativa" value={{ status: 'available', value: fmt(d.condition, 1) }} period={d.factors ? `fattore capacità ${fmt(d.factors.condition, 2)}` : 'ripristinata a fine annata'} />
        {machine ? <KPI label="Vita strutturale" value={{ status: 'available', value: `${fmt(d.life.usedH ?? 0, 0)} / ${fmt(d.life.lifeH ?? 0, 0)} h` }} period={`residue ${fmt(d.life.residualH ?? 0, 0)} h operative`} />
          : <KPI label="Vita" value={{ status: 'available', value: `${d.life.ageAnnate} / ${d.life.lifeAnnate} annate` }} period={`residue ${d.life.residualAnnate} annate`} />}
        {machine ? <KPI label="Previsione d’arresto" value={d.status === 'end_of_life' || d.status === 'retired' ? { status: 'unavailable', reason: 'Arresto già avvenuto' } : { status: 'available', value: `${fmt(d.life.normalAnnate ?? 0, 1)} annate` }}
          period={d.status === 'end_of_life' || d.status === 'retired' ? undefined : `a uso normale (50%, provvisorio) · ${fmt(d.life.continuousRealH ?? 0, 0)} h reali di lavoro continuo`} /> : null}
        <KPI label="Valore contabile" value={{ status: 'available', value: <Money value={d.bookValueEur} /> }} period={`ammortizzato ${formatDecimal(d.depreciatedEur)} € su ${formatDecimal(d.capexEur)} €`} />
      </section>
      <Card title="Manutenzione ordinaria automatica">
        <p>{d.maintenance.mode}{d.nextMaintenance.estimatedEur ? ` · prossima stima ${formatDecimal(d.nextMaintenance.estimatedEur)} € per ${fmt(d.nextMaintenance.pointsToRestore ?? 0, 2)} punti` : ''}.</p>
        <p className="oe-meta">{d.nextMaintenance.note} Nessun intervento manuale obbligatorio, nessuna riparazione infinita.</p>
        {d.maintenance.history.length ? <DataTable caption="Addebiti per annata" rows={d.maintenance.history} rowId={(h) => String(h.seasonNo)} columns={[
          { key: 's', header: 'Annata', render: (h) => String(h.seasonNo) }, { key: 'm', header: 'Manutenzione', align: 'right', render: (h) => <Money value={h.maintenanceEur} /> }, { key: 'd', header: 'Ammortamento', align: 'right', render: (h) => <Money value={h.depreciationEur} /> },
        ]} /> : <p className="oe-meta">Nessuna chiusura d’annata ancora addebitata.</p>}
      </Card>
      {machine ? (d.revision.blocked ? <LockedAction label="Revisione strutturale" kind="unlock" reason={d.revision.blocked} /> : <p className="oe-meta">Revisione strutturale disponibile dal layout: {formatDecimal(d.revision.costEur ?? '0')} €.</p>) : null}
      <Card title="Fine vita e sostituzione">
        {d.status === 'end_of_life' ? <Banner tone="warning">Arresto obbligatorio dal {utc(d.endOfLifeAt)}: l’asset non produce; area, slot e stock restano finché non viene dismesso o sostituito.</Banner> : null}
        {d.right ? (d.right.used ? <p>Diritto di sostituzione usato: <Link to={`/stabilimenti/${siteId}/asset/${d.right.newAssetId}/condizione`}>nuovo asset</Link>.</p>
          : <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button ref={trigger} onClick={() => setDlg(true)}>Sostituisci (diritto monouso)</Button>
              {d.status === 'end_of_life' ? <Button variant="secondary" loading={busy} onClick={() => void dispose()}>Dismetti senza sostituire</Button> : null}
            </div>)
          : <p className="oe-meta">Nessun diritto di sostituzione: nasce solo al raggiungimento della fine vita.</p>}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </Card>
      <Card title="Storia dell’asset"><AuditTimeline events={d.timeline.map((e, k) => ({ id: String(k), at: e.at, description: e.description }))} /></Card>
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      {dlg ? <ReplacementDialog assetId={d.id} onClose={() => setDlg(false)} onDone={c.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-073
interface RepPv { asset: { kind: string; family: string | null; level: number; status: string; areaM2: number; bookValueEur: string }; quote: { costEur: string; areaM2: number; installH: number; readyAt: string; scrapEur: string; writeOffEur: string; nominal: number | null };
  blocked: Array<{ code: string; reason: string }>; rules: string[] }
export function ReplacementDialog({ assetId, onClose, onDone, returnFocusRef }: { assetId: string; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [pv, setPv] = useState<RepPv | null>(null); const [err, setErr] = useState<string | null>(null);
  const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(`replace-${crypto.randomUUID()}`);
  async function preview() { setErr(null); try { setPv(await post<RepPv>(`/industry/assets/${assetId}/replacement/preview`, {})); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  async function go() { setBusy(true); try { await post(`/industry/assets/${assetId}/replacement`, { expectedTotalEur: pv?.quote.costEur }, { 'Idempotency-Key': k.current }); await refresh(); setMsg('Sostituzione avviata: il nuovo asset entra in servizio al termine dell’installazione.'); onDone(); } catch (e) { setMsg(msgOf(e, 'Sostituzione non riuscita')); } finally { setBusy(false); } }
  return (
    <ConfirmDialog open title="Sostituzione asset a fine vita" object="Diritto monouso: stesso modello, livello e slot" confirmLabel="Conferma sostituzione" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={!pv ? 'Calcola prima il preventivo' : pv.blocked.length ? pv.blocked.map((b) => b.reason).join('; ') : undefined}
      summary={<div className="oe-stack">
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola preventivo</Button></div>
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {pv?.blocked.length ? <Banner tone="warning">{pv.blocked.map((b) => b.reason).join(' · ')}</Banner> : null}
        {pv ? <QuoteSummary state="ready" lines={[
          { label: `Nuovo equivalente ${assetName(pv.asset)} (senza premio storico)`, amount: pv.quote.costEur },
          { label: 'Valore residuo del dismesso a costo', amount: pv.quote.writeOffEur }, { label: 'Rottamazione', amount: pv.quote.scrapEur },
          { label: 'Area (stessa del dismesso)', quantity: fmt(pv.quote.areaM2, 1), unit: 'm²' }, { label: 'Installazione', quantity: String(pv.quote.installH), unit: 'h reali' }]}
          warnings={[`In servizio dal ${utc(pv.quote.readyAt)}; durante l’installazione nessuna produzione.`, ...pv.rules]} /> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}
