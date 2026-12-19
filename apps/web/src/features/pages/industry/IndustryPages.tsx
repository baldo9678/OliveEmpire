import { EmptyOilVesselAction } from '../warehouse/EmptyOilVesselAction';
import { FactoryArt } from './FactoryArt';
import { FactoryDashboard } from './FactoryDashboard';
import { SaturationPanel } from './IndustryLifecycle';
import { IndustrialAssistant } from './IndustrialAssistant';
import { useRef, useState } from 'react';
import { FinancingField, type Financing, type FinancingTarget } from '../finance/FinancingField';
import { CapacityMeter, ConfirmDialog, DataTable, EmptyState, ErrorState, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { flowHref } from '../../../routes/operational-flow';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { ConstructionDialog, ConstructionsCard, SiloMatrix, TransferDialog } from './IndustryPipeline';
import { PackagingDialog, PackJobsCard } from '../warehouse/PackagingJob';
import { useApi, useSession } from '../../session';

/**
 * M04-S01/S02/S03 — Stabilimenti (OE-003), immobili e affitto (OE-016, OE-058), layout e macchinari (OE-017, OE-018),
 * silos (OE-019), cisterne inox (OE-020), laboratorio blend (OE-021), confezionamento (OE-022). Tutti i numeri, i limiti
 * e i motivi di blocco vengono dal server; nessun valore economico locale. Stato grafico non auditato (mockup assenti).
 */
type Blocked = { code: string; reason: string } | null;
const BUILDING: Record<string, string> = { production: 'Produzione', warehouse: 'Magazzino', office: 'Ufficio' };
const FAMILY: Record<string, string> = { FR: 'Frantoio', CR: 'Crivellatrice', SC: 'Schiacciatrice', DN: 'Denocciolatrice', AF: 'Affettatrice', RI: 'Riempitrice', CO: 'Condimento', PT: 'Patè', IM: 'Imbottigliatrice', CF: 'Confezionatrice', ST: 'Sterilizzatore' };
const fmt = (n: number, d = 1) => formatDecimal(n.toFixed(d));
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');
const newKey = (p: string) => `${p}-${crypto.randomUUID()}`;
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
function siteIdFromPath(path: string): string { return path.split('/').filter(Boolean)[1] ?? ''; }

interface Site {
  id: string; siteKind?: 'industrial' | 'oil_depot'; districtId: string; tenure: 'owned' | 'rented'; isHq: boolean; buildings: Array<{ kind: string; level: number; areaM2: number; valueEur: string; usableM2?: number; palletPlaces?: number; clients?: number; prospects?: number; perFamily?: number; maxMachineLevel?: number }>;
  area: { usableM2: number; usedM2: number; freeM2: number }; assets: Array<{ id: string; kind: string; family: string | null; level: number; status: string }>; expansions: Array<{ building: string; toLevel: number; readyAt: string }>;
  lease: { rentEurSeason: string; depositEur: string; minEndSeasonNo: number; endSeasonNo: number | null; noticeSeasonNo: number | null; unpaidEur: string } | null; bookValueEur: string;
}
interface Overview { playerLevel: number; playerLevelNote: string; sites: Site[]; limits: { count: number; max: number }; notes: string[] }

export function SiteTabs({ siteId, active }: { siteId: string; active: 'layout' | 'silos' | 'cisterne' | 'ricezione' }) {
  const t = [['layout', 'Layout'], ['silos', 'Silos e lavorazioni'], ['cisterne', 'Cisterne inox'], ['ricezione', 'Ricezione e conto terzi']] as const;
  return (
    <nav aria-label="Sezioni della sede" className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}>
      <Link to="/stabilimenti">Tutte le sedi</Link>
      {t.map(([k, l]) => (k === active ? <strong key={k} aria-current="page">{l}</strong> : <Link key={k} to={`/stabilimenti/${siteId}/${k}`}>{l}</Link>))}
    </nav>
  );
}

// ------------------------------------------------------------------------------------------------ OE-003
export function SitesPage() {
  const o = useApi<Overview>('/industry/sites');
  const [pack, setPack] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (o.error && !o.data) return <ErrorState message={o.error.message} onRetry={o.reload} />;
  if (!o.data) return <LoadingState label="Carico gli stabilimenti" />;
  const d = o.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Stabilimenti</h1><p className="oe-meta">Sedi {d.limits.count}/{d.limits.max} · livello giocatore {d.playerLevel} ({d.playerLevelNote})</p></div>
        <Link to="/stabilimenti/immobili">Nuova sede o ampliamento</Link></div>
      {d.sites.length === 0 ? <EmptyState title="Nessuno stabilimento" kind="no_data" message="Acquista un complesso pronto o prendine uno in affitto: tre edifici, produzione, magazzino e ufficio." cta={{ label: 'Vedi gli immobili disponibili', href: '/stabilimenti/immobili' }} /> : null}
      {d.sites.map((s) => (
        <Card key={s.id} title={`${s.siteKind === "oil_depot" ? "Deposito olio" : s.isHq ? 'Sede principale' : 'Sede'} · ${s.districtId} · ${s.tenure === 'owned' ? 'proprietà' : 'affitto'}`}>
          <div className="oe-stack">
            <div className="oe-factory-site"><FactoryArt kind="site"/><div><h2>{s.siteKind === "oil_depot" ? "Deposito e imbottigliamento" : s.isHq ? "Stabilimento principale" : "Stabilimento"}</h2><p>{s.assets.filter(a=>a.kind==='machine').length} macchinari · {s.assets.filter(a=>a.kind==='inox').length} cisterne · {s.assets.filter(a=>a.kind==='silo_block').length} blocchi silos</p><Link className="oe-btn oe-btn--primary" to={`/stabilimenti/${s.id}/ricezione`}>Controlla lavorazioni</Link></div></div>
            <section className="oe-grid oe-grid--kpi">
              {s.buildings.map((b) => (
                <KPI key={b.kind} label={`${BUILDING[b.kind]} L${b.level}`} value={{ status: 'available', value: `${fmt(b.areaM2, 0)} m²` }}
                  period={b.kind === 'production' ? `utile ${fmt(b.usableM2 ?? 0)} m² · ${b.perFamily} per famiglia · macchine fino a L${b.maxMachineLevel}` : b.kind === 'warehouse' ? `${b.palletPlaces} posti pallet` : `${b.clients} clienti · ${b.prospects} potenziali`} />
              ))}
            </section>
            <CapacityMeter total={s.area.usableM2} occupied={s.area.usedM2} unit="m²" scope="Area utile di produzione" />
            {s.expansions.map((e) => <p key={e.building} className="oe-meta">Ampliamento {BUILDING[e.building]} → L{e.toLevel} in corso, fine {utc(e.readyAt)}</p>)}
            {s.lease ? <p className="oe-meta">Canone <Money value={s.lease.rentEurSeason} /> per annata · deposito <Money value={s.lease.depositEur} /> · minimo fino all’annata {s.lease.minEndSeasonNo}{s.lease.endSeasonNo ? ` · disdetta: fine annata ${s.lease.endSeasonNo}` : ''}</p>
              : <p className="oe-meta">Valore contabile <Money value={s.bookValueEur} /></p>}
            <p className="oe-meta">{s.assets.length} cespiti: {s.assets.filter((a) => a.kind === 'machine').map((a) => `${a.family}${a.level}`).join(', ') || 'nessuna macchina'}</p>
            <div className="oe-row" style={{ gap: 12, flexWrap: 'wrap' }}>
              <Link to={`/stabilimenti/${s.id}/layout`}>Layout e macchinari</Link>{s.siteKind !== "oil_depot" ? <Link to={`/stabilimenti/${s.id}/silos`}>Silos</Link> : <Link to="/commerciale/retail">Centro vendita</Link>}<Link to={`/stabilimenti/${s.id}/cisterne`}>Cisterne inox e blend</Link>
              <Button ref={trigger} variant="secondary" onClick={() => setPack(s.id)}>Confeziona</Button>
            </div>
            <FactoryDashboard siteId={s.id} assets={s.assets} onPack={() => setPack(s.id)} />
            <details className="oe-card"><summary>Capacità, prenotazioni e lavori bloccati</summary><SaturationPanel siteId={s.id}/></details><PackJobsCard siteId={s.id} />
          </div>
        </Card>
      ))}
      {d.sites.length ? <details className="oe-card"><summary>Assistente industriale e dettagli delle lavorazioni</summary><IndustrialAssistant /></details> : null}
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      {pack ? <PackagingDialog siteId={pack} onClose={() => setPack(null)} returnFocusRef={trigger} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-016 / OE-058
interface Offers {
  districts?: Array<{ id: string; name: string; cultivar: string }>;
  playerLevel: number; limits: { count: number; max: number }; availableEur: string;
  ready: Array<{ level: number; totalEur: string; landEur: string; depreciableEur: string; buildings: Site['buildings']; blocked: Blocked }>;
  rental: Array<{ level: number; buildings?: Site['buildings']; valueEur: string; rentEurSeason: string; depositEur: string; upfrontEur: string; minAnnate: number; noticeAnnate: number; blocked: Blocked }>;
  oilDepot: Offers['rental'][number];
  expansions: Array<{ siteId: string; districtId: string; building: string; from: number; to: number | null; quote: { totalEur: string; landEur: string; buildingEur: string; durationH: number; areaM2: number } | null; blocked: Blocked }>;
  construction: { blocked: Blocked | null }; financing: { blocked: Blocked | null; note?: string }; sale: { blocked: Blocked }; retailOnRental: { blocked: Blocked }; rules: string[];
}
export function PropertyPage() {
  const o = useApi<Offers>('/industry/property/offers');
  const { me } = useSession();
  const [district, setDistrict] = useState<string | null>(null); const [cons, setCons] = useState(false);
  const [dlg, setDlg] = useState<null | { kind: 'buy' | 'rent'; level: number; depot?: boolean } | { kind: 'expand'; siteId: string; building: string }>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (o.error && !o.data) return <ErrorState message={o.error.message} onRetry={o.reload} />;
  if (!o.data) return <LoadingState label="Carico gli immobili" />;
  const d = o.data;
  const home = (me as unknown as { company?: { districtId?: string } } | null)?.company?.districtId ?? '';
  const dist = district ?? home;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Acquisto e ampliamento stabilimenti</h1><p className="oe-meta">Liquidità disponibile <Money value={d.availableEur} /> · sedi {d.limits.count}/{d.limits.max}</p></div><Link to="/stabilimenti">Torna agli stabilimenti</Link></div>
      <label className="oe-field">Distretto della nuova sede
        {d.districts ? <select className="oe-input" value={dist} onChange={(e) => setDistrict(e.target.value)} aria-describedby="dist-help"><option value="">Seleziona un distretto</option>{d.districts.map(x => <option key={x.id} value={x.id}>{x.name} · {x.cultivar} ({x.id})</option>)}</select> : <input className="oe-input" value={dist} onChange={(e) => setDistrict(e.target.value.toUpperCase())} aria-describedby="dist-help" />}
        <span id="dist-help" className="oe-meta">Scegli il distretto in cui acquistare, affittare o costruire la sede.</span>
      </label>
      {d.oilDepot ? <Card title="Deposito olio in affitto · 50 m²">
        <p>30 m² per cisterna inox e imbottigliatrice, 20 m² per scorte. Molitura conto terzi; negozio opzionale ed e-commerce.</p>
        <p>Canone per annata <Money value={d.oilDepot.rentEurSeason}/> · deposito <Money value={d.oilDepot.depositEur}/> · alla firma <Money value={d.oilDepot.upfrontEur}/></p>
        {d.oilDepot.blocked ? <StatusLabel state="locked" label="Bloccato" reason={d.oilDepot.blocked.reason}/> : <Button ref={trigger} onClick={() => setDlg({kind:'rent',level:1,depot:true})}>Affitta deposito olio</Button>}
      </Card> : null}
      <DataTable caption="Complessi pronti (proprietà)" rows={d.ready} rowId={(r) => String(r.level)} columns={[
        { key: 'l', header: 'Livello', render: (r) => `L${r.level}` },
        { key: 'e', header: 'Edifici', render: (r) => r.buildings.map((b) => `${BUILDING[b.kind]} ${fmt(b.areaM2, 0)} m²`).join(' · ') },
        { key: 'v', header: 'Prezzo', align: 'right', render: (r) => <Money value={r.totalEur} /> },
        { key: 't', header: 'di cui terreno', align: 'right', render: (r) => <Money value={r.landEur} /> },
        { key: 's', header: 'Azione', render: (r) => r.blocked ? <StatusLabel state="locked" label="Bloccato" reason={r.blocked.reason} /> : <Button ref={trigger} onClick={() => setDlg({ kind: 'buy', level: r.level })}>Acquista</Button> },
      ]} />
      <DataTable caption="Complessi in affitto (NPC)" rows={d.rental} rowId={(r) => String(r.level)} columns={[
        { key: 'l', header: 'Livello', render: (r) => `L${r.level}` },
        { key: 'e', header: 'Edifici', render: (r) => r.buildings?.map(b => `${BUILDING[b.kind]} ${fmt(b.areaM2, 0)} m²`).join(' · ') ?? '—' },
        { key: 'c', header: 'Canone per annata', align: 'right', render: (r) => <Money value={r.rentEurSeason} /> },
        { key: 'upfront', header: 'Totale alla firma', align: 'right', render: (r) => <Money value={r.upfrontEur} /> },
        { key: 'd', header: 'Deposito', align: 'right', render: (r) => <Money value={r.depositEur} /> },
        { key: 'm', header: 'Durata', render: (r) => `minimo ${r.minAnnate} annate · preavviso ${r.noticeAnnate}` },
        { key: 's', header: 'Azione', render: (r) => r.blocked ? <StatusLabel state="locked" label="Bloccato" reason={r.blocked.reason} /> : <Button variant="secondary" onClick={() => setDlg({ kind: 'rent', level: r.level })}>Affitta</Button> },
      ]} />
      {d.expansions.length ? <DataTable caption="Ampliamenti delle sedi" rows={d.expansions} rowId={(r) => `${r.siteId}-${r.building}`} columns={[
        { key: 'b', header: 'Edificio', render: (r) => `${BUILDING[r.building]} · ${r.districtId}` },
        { key: 'l', header: 'Livello', render: (r) => (r.to ? `L${r.from} → L${r.to}` : `L${r.from} (massimo)`) },
        { key: 'c', header: 'Costo', align: 'right', render: (r) => (r.quote ? <Money value={r.quote.totalEur} /> : '—') },
        { key: 'h', header: 'Durata', align: 'right', render: (r) => (r.quote ? `${r.quote.durationH} h reali` : '—') },
        { key: 's', header: 'Azione', render: (r) => r.blocked ? <StatusLabel state="locked" label="Bloccato" reason={r.blocked.reason} /> : <Button variant="secondary" onClick={() => setDlg({ kind: 'expand', siteId: r.siteId, building: r.building })}>Amplia</Button> },
      ]} /> : null}
      <Card title="Nuova costruzione"><Button ref={trigger} variant="secondary" onClick={() => setCons(true)}>Preventivo di costruzione</Button><p className="oe-meta">Il costo complessivo viene prenotato all’avvio e pagato per intero al completamento; la sede si attiva solo allora.</p></Card>
      <ConstructionsCard />
      {cons ? <ConstructionDialog districtId={dist} onClose={() => setCons(false)} onDone={o.reload} returnFocusRef={trigger} /> : null}
      {d.financing.note ? <p className="oe-meta">{d.financing.note}</p> : null}
      {[...(d.financing.blocked ? [['Finanziamento', d.financing.blocked]] : []), ['Vendita sede', d.sale.blocked], ['Centro vendita in affitto', d.retailOnRental.blocked]].map(([l, b]) =>
        <LockedAction key={String(l)} label={String(l)} kind={(b as Blocked)?.code === 'PARAMETER_PENDING' ? 'parameter' : 'not_implemented'} reason={(b as Blocked)?.reason ?? ''} />)}
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
      {dlg && dlg.kind !== 'expand' ? <SiteDialog depot={dlg.depot} kind={dlg.kind} level={dlg.level} districtId={dist} offer={dlg.kind === 'buy' ? d.ready.find((r) => r.level === dlg.level)! : dlg.depot ? d.oilDepot : d.rental.find((r) => r.level === dlg.level)!} onClose={() => setDlg(null)} onDone={o.reload} returnFocusRef={trigger} /> : null}
      {dlg && dlg.kind === 'expand' ? <ExpandDialog e={d.expansions.find((x) => x.siteId === dlg.siteId && x.building === dlg.building)!} onClose={() => setDlg(null)} onDone={o.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}
function SiteDialog({ depot, kind, level, districtId, offer, onClose, onDone, returnFocusRef }: { depot?: boolean; kind: 'buy' | 'rent'; level: number; districtId: string; offer: Offers['ready'][number] | Offers['rental'][number]; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const k = useRef(newKey(kind));
  const rent = kind === 'rent' ? (offer as Offers['rental'][number]) : null; const buy = kind === 'buy' ? (offer as Offers['ready'][number]) : null;
  const [fin, setFin] = useState<Financing | null>(null);
  async function go() {
    setBusy(true);
    try {
      await post(kind === 'buy' ? '/industry/sites/purchase' : '/industry/sites/rent', kind === 'buy' ? { districtId, level, expectedTotalEur: buy!.totalEur, ...(fin ? { financing: fin } : {}) } : { districtId, level, expectedUpfrontEur: rent!.upfrontEur, ...(depot ? {siteKind:"oil_depot"} : {}) }, { 'Idempotency-Key': k.current });
      await refresh(); setMsg(kind === 'buy' ? 'Complesso acquistato.' : 'Contratto di affitto firmato.'); onDone();
    } catch (e) { setMsg(msgOf(e, 'Operazione non riuscita')); } finally { setBusy(false); }
  }
  return (
    <ConfirmDialog open title={kind === 'buy' ? 'Acquisto complesso pronto' : depot ? 'Affitto deposito olio' : 'Affitto complesso industriale'} object={`${depot ? '50 m²' : 'Livello '+level} · ${districtId || 'distretto da indicare'}`} confirmLabel={kind === 'buy' ? 'Conferma acquisto' : 'Firma contratto'} cancelLabel="Chiudi"
      submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef} confirmDisabledReason={districtId ? undefined : 'Indica il distretto'}
      summary={<div className="oe-stack">
        <QuoteSummary state="ready" lines={buy ? [{ label: 'Terreno e piazzale (non ammortizzati)', amount: buy.landEur }, { label: 'Edifici e allestimento (ammortizzati in 30 annate)', amount: buy.depreciableEur }, { label: 'Totale', amount: buy.totalEur }]
          : [{ label: 'Canone anticipato dell’annata', amount: rent!.rentEurSeason }, { label: 'Deposito cauzionale', amount: rent!.depositEur }, { label: 'Totale alla firma', amount: rent!.upfrontEur }]}
          warnings={rent ? [`Durata minima ${rent.minAnnate} annate, preavviso ${rent.noticeAnnate}; niente ampliamenti, interramento o vendita su immobile in affitto.`] : ['Pagamento con liquidità propria o con mutuo immobiliare (garanzia: il complesso acquistato).']} />
        {buy && districtId ? <FinancingField target={{ kind: 'site', districtId, level }} onChange={setFin} /> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}
function ExpandDialog({ e, onClose, onDone, returnFocusRef }: { e: Offers['expansions'][number]; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(newKey('expand')); const [fin, setFin] = useState<Financing | null>(null);
  async function go() { setBusy(true); try { await post(`/industry/sites/${e.siteId}/expansions`, { building: e.building, expectedTotalEur: e.quote!.totalEur, ...(fin ? { financing: fin } : {}) }, { 'Idempotency-Key': k.current }); setMsg('Ampliamento avviato: la capacità attuale resta attiva fino al completamento.'); onDone(); } catch (x) { setMsg(msgOf(x, 'Ampliamento non riuscito')); } finally { setBusy(false); } }
  return (
    <ConfirmDialog open title={`Ampliamento ${BUILDING[e.building]}`} object={`L${e.from} → L${e.to}`} confirmLabel="Avvia ampliamento" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
      summary={<div className="oe-stack"><QuoteSummary state="ready" lines={[{ label: 'Terreno (premio ampliamento)', amount: e.quote!.landEur }, { label: 'Costruzione e allestimento', amount: e.quote!.buildingEur }, { label: 'Durata', quantity: String(e.quote!.durationH), unit: 'h reali' }, { label: 'Totale', amount: e.quote!.totalEur }]} /><FinancingField target={{ kind: 'expansion', siteId: e.siteId, building: e.building }} onChange={setFin} />{msg ? <Banner tone="info">{msg}</Banner> : null}</div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-017 / OE-018
interface Layout {
  siteKind?: string; siteId: string; districtId: string; tenure: string; productionLevel: number; playerLevel: number; area: { usableM2: number; usedM2: number; freeM2: number; undergroundPreparedM2: number; undergroundUsedM2: number }; slots: { perFamily: number; maxMachineLevel: number };
  assets: Array<{ micro?:boolean; id: string; kind: string; family: string | null; level: number; underground: boolean; areaM2: number; status: string; readyAt: string | null; condition: number; residualLifeFraction?: number; ratePerRealH?: number; unit?: string; nominal?: number; tanks?: number; totalKg?: number; capacityL?: number; bookValueEur: string; revisions: number;
    upgrade: { to: number; costEur: string; durationH: number; areaAfterM2: number; blocked: Blocked } | null; revision: { costEur: string; usedAfterH: number; blocked: Blocked } | null }>;
  catalog: Array<{ family: string; unit: string; installed: number; slots: number; levels: Array<{ level: number; technicalEur: string; premiumFactor: number; totalEur: string; areaM2: number; nominal: number; installH: number | null; blocked: Blocked }> }>; notes: string[];
}
export function LayoutPage() {
  const { path } = useRouter(); const siteId = siteIdFromPath(path);
  const l = useApi<Layout>(siteId ? `/industry/sites/${siteId}/layout` : null);
  const [micro,setMicro]=useState(false);
  const [buy, setBuy] = useState<null | { family: string; level: number }>(null);
  const [act, setAct] = useState<null | { kind: 'upgrade' | 'revision'; assetId: string }>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (l.error && !l.data) return l.error.status === 404 ? <EmptyState title="Sede non disponibile" kind="no_data" cta={{ label: 'Torna agli stabilimenti', href: '/stabilimenti' }} /> : <ErrorState message={l.error.message} onRetry={l.reload} />;
  if (!l.data) return <LoadingState label="Carico il layout" />;
  const d = l.data;
  const sel = buy ? d.catalog.find((c) => c.family === buy.family)?.levels.find((x) => x.level === buy.level) : null;
  const asset = act ? d.assets.find((a) => a.id === act.assetId) : null;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Layout interno stabilimento</h1><p className="oe-meta">{d.districtId} · produzione L{d.productionLevel} · {d.slots.perFamily} macchine per famiglia fino al livello {d.slots.maxMachineLevel}</p></div></div>
      <SiteTabs siteId={d.siteId} active="layout" />
      <CapacityMeter total={d.area.usableM2} occupied={d.area.usedM2} unit="m²" scope="Area utile occupata da macchine, silos e serbatoi (incluse le riserve per upgrade)" />
      <FloorPlan assets={d.assets} usable={d.area.usableM2} />
      {d.assets.length ? <><div className="oe-factory-grid">{d.assets.map(a=><article key={a.id} className="oe-factory-card"><FactoryArt underground={!!a.underground} kind={a.kind} family={a.family}/><h3>{a.micro?'Microfrantoio':a.kind==='machine'?`${FAMILY[a.family??'']??a.family} ${a.family}${a.level}`:a.kind==='inox'?`Inox L${a.level}`:`Blocco silos L${a.level}`}</h3><StatusLabel state={a.status==='active'?'ready':a.status==='end_of_life'?'locked':'running'} label={a.status==='active'?'Operativo':a.status==='end_of_life'?'Fine vita':a.status==='upgrading'?'In ampliamento':a.status}/><span>{fmt(a.areaM2)} m² · {a.kind==='machine'?`${fmt(a.ratePerRealH??0,0)} ${a.unit?.split('/')[0]??''}/h reale`:a.kind==='inox'?`${fmt(a.capacityL??0,0)} L`:`${fmt(a.totalKg??0,0)} kg`}</span><span>Condizione: {fmt(a.condition,0)}</span>{a.readyAt&&a.status!=='active'?<span>Pronto: {utc(a.readyAt)}</span>:null}<Link className="oe-btn oe-btn--secondary" to={`/stabilimenti/${d.siteId}/asset/${a.id}/condizione`}>Condizione e vita</Link>{a.upgrade&&!a.upgrade.blocked?<Button variant="secondary" onClick={()=>setAct({kind:'upgrade',assetId:a.id})}>Upgrade L{a.upgrade.to} · <Money value={a.upgrade.costEur}/></Button>:null}{a.revision&&!a.revision.blocked?<Button variant="secondary" onClick={()=>setAct({kind:'revision',assetId:a.id})}>Revisione</Button>:null}</article>)}</div><details className="oe-card"><summary>Tabella tecnica dei cespiti</summary><DataTable caption="Cespiti installati" rows={d.assets} rowId={(a) => a.id} columns={[
        { key: 'a', header: 'Cespite', render: (a) => (a.micro?'Microfrantoio':a.kind === 'machine' ? `${FAMILY[a.family!] ?? a.family} ${a.family}${a.level}` : a.kind === 'inox' ? `Serbatoio inox L${a.level}` : `Blocco silos L${a.level}${a.underground ? ' interrato' : ''}`) },
        { key: 'm', header: 'Area m²', align: 'right', render: (a) => fmt(a.areaM2) },
        { key: 'c', header: 'Capacità', align: 'right', render: (a) => (a.kind === 'machine' ? `${fmt(a.ratePerRealH ?? 0, 0)} ${a.unit?.split('/')[0]}/h reale` : a.kind === 'inox' ? `${fmt(a.capacityL ?? 0, 0)} L` : `${a.tanks} × ${fmt((a.totalKg ?? 0) / (a.tanks || 1), 0)} kg`) },
        { key: 'w', header: 'Condizione · vita residua', render: (a) => `${fmt(a.condition, 0)} · ${a.residualLifeFraction !== undefined ? `${fmt(a.residualLifeFraction * 100, 0)}%` : 'in annate'}` },
        { key: 's', header: 'Stato', render: (a) => a.status === 'end_of_life' ? <StatusLabel state="locked" label="Fine vita" reason="Arresto obbligatorio: dismissione o sostituzione" /> : <StatusLabel state={a.status === 'active' ? 'ready' : 'running'} label={a.status === 'active' ? 'Operativo' : a.status === 'upgrading' ? `Upgrade fino al ${utc(a.readyAt)}` : `Installazione fino al ${utc(a.readyAt)}`} /> },
        { key: 'v', header: 'Vita', render: (a) => <Link to={`/stabilimenti/${d.siteId}/asset/${a.id}/condizione`}>Condizione e vita</Link> },
        { key: 'u', header: 'Upgrade', render: (a) => (!a.upgrade ? '—' : a.upgrade.blocked ? <StatusLabel state="locked" label={`L${a.upgrade.to}`} reason={a.upgrade.blocked.reason} /> : <Button variant="secondary" onClick={() => setAct({ kind: 'upgrade', assetId: a.id })}>L{a.upgrade.to} · <Money value={a.upgrade.costEur} /></Button>) },
        { key: 'r', header: 'Revisione', render: (a) => (!a.revision ? '—' : a.revision.blocked ? <StatusLabel state="locked" label="Non disponibile" reason={a.revision.blocked.reason} /> : <Button variant="secondary" onClick={() => setAct({ kind: 'revision', assetId: a.id })}>Revisione</Button>) },
      ]} /></details></> : <EmptyState title="Produzione vuota" kind="no_data" message="Acquista macchine dal catalogo qui sotto; silos e serbatoi dalle schede dedicate." />}
      <section className="oe-stack" style={{padding:16,borderRadius:12,background:'#eef1e6'}}>
      <h2>Molitura delle olive</h2>
      <div className="oe-row" style={{flexWrap:'wrap',gap:20,alignItems:'start'}}>
      <div style={{flex:'1 1 200px'}}><strong>Conto terzi · 0 € iniziali</strong><p>0,25 €/kg · 150 kg/ora di lavoro</p><p className="oe-meta">Con una cisterna inox attiva e senza frantoio, scegli Solo olio in Ricezione e coda.</p>
      <Link to={`/stabilimenti/${d.siteId}/ricezione`}>Vai alla ricezione</Link></div>
      {d.siteKind !== "oil_depot" ? <><div style={{flex:'1 1 200px'}}><strong>Microfrantoio · 30.000 €</strong><p>0,18 €/kg · 250 kg/ora di lavoro</p>
      <Button variant="secondary" onClick={()=>setMicro(true)}>Valuta acquisto</Button></div>
      <div style={{flex:'1 1 200px'}}><strong>Frantoio industriale · da 100.000 €</strong><p>0,14 €/kg · 500 kg/ora di lavoro al livello 1</p><span className="oe-meta">Prezzi e livelli nel catalogo. Filtrazione esclusa per tutte le opzioni.</span></div></> : null}</div></section>
      {micro?<ActionDialog title="Acquisto microfrantoio" object="Microfrantoio · 250 kg/ora di lavoro" url={`/industry/sites/${d.siteId}/machines`} body={{family:'MF',level:1,expectedTotalEur:'30000.00'}} lines={[{label:'Pagamento in contanti',amount:'30000.00'},{label:'Ingombro',quantity:'75',unit:'m²'}]} warnings={['Occupa uno slot FR. Il passaggio al livello industriale 2 include la differenza di 70.000 € rispetto al frantoio base.']} onClose={()=>setMicro(false)} onDone={l.reload} returnFocusRef={trigger}/>:null}
      <h2>Acquista macchinari</h2><div className="oe-factory-grid">{d.catalog.map(c=><article className="oe-factory-card" key={c.family}><FactoryArt kind="machine" family={c.family}/><h3>{FAMILY[c.family]??c.family}</h3><span>{c.installed}/{c.slots} slot occupati</span>{c.levels.map(x=><div key={x.level} className="oe-factory-offer"><strong>Livello {x.level} · <Money value={x.totalEur}/></strong><span>{x.nominal} {c.unit} · {fmt(x.areaM2)} m²</span>{x.blocked?<StatusLabel state="locked" label="Bloccato" reason={x.blocked.reason}/>:<Button ref={trigger} variant="secondary" onClick={()=>setBuy({family:c.family,level:x.level})}>Acquista L{x.level}</Button>}</div>)}</article>)}</div><details className="oe-card"><summary>Confronto tecnico del catalogo</summary><DataTable caption="Catalogo macchine NPC (livelli diretti)" rows={d.catalog} rowId={(c) => c.family} columns={[
        { key: 'f', header: 'Famiglia', render: (c) => <><strong>{c.family}</strong> {FAMILY[c.family]}<br /><span className="oe-meta">{c.installed}/{c.slots} slot</span></> },
        ...[0, 1, 2, 3].map((i) => ({ key: `l${i}`, header: `Livello ${[1, 4, 7, 10][i]}`, render: (c: Layout['catalog'][number]) => { const x = c.levels[i]; if (!x) return '—';
          return <div className="oe-stack" style={{ gap: 2 }}><Money value={x.totalEur} /><span className="oe-meta">{fmt(x.areaM2)} m² · {x.nominal} {c.unit}{x.premiumFactor > 1 ? ` · premio ×${x.premiumFactor.toFixed(4)}` : ''}</span>
            {x.blocked ? <StatusLabel state="locked" label="Bloccato" reason={x.blocked.reason} /> : <Button ref={trigger} variant="secondary" onClick={() => setBuy({ family: c.family, level: x.level })}>Acquista</Button>}</div>; } })),
      ]} /></details>
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      {buy && sel ? <ActionDialog title="Acquisto macchinario" object={`${FAMILY[buy.family]} ${buy.family}${buy.level}`} url={`/industry/sites/${d.siteId}/machines`} body={{ family: buy.family, level: buy.level, expectedTotalEur: sel.totalEur }}
        lines={[{ label: 'Costo tecnico', amount: sel.technicalEur }, { label: `Premio storico ×${sel.premiumFactor.toFixed(4)}`, amount: null }, { label: 'Totale', amount: sel.totalEur }, { label: 'Installazione', quantity: String(sel.installH ?? 0), unit: 'h reali' }, { label: 'Ingombro', quantity: fmt(sel.areaM2), unit: 'm²' }]}
        warnings={['Il premio cresce con la capacità storica installata della famiglia; gli upgrade non lo incrementano.']} financingTarget={{ kind: 'machine', siteId: d.siteId, family: buy.family, level: buy.level }} onClose={() => setBuy(null)} onDone={l.reload} returnFocusRef={trigger} /> : null}
      {act && asset?.upgrade && act.kind === 'upgrade' ? <ActionDialog title="Upgrade" object={`${asset.family ?? asset.kind} L${asset.level} → L${asset.upgrade.to}`} url={`/industry/assets/${asset.id}/upgrade`} body={{ expectedCostEur: asset.upgrade.costEur }}
        lines={[{ label: 'Costo (differenza di livello)', amount: asset.upgrade.costEur }, { label: 'Durata (asset fermo)', quantity: String(asset.upgrade.durationH), unit: 'h reali' }, { label: 'Ingombro dopo', quantity: fmt(asset.upgrade.areaAfterM2), unit: 'm²' }]}
        warnings={['Recupero del 20% dell’usura strutturale accumulata (moltiplicativo); età e contatori invariati.']} financingTarget={{ kind: 'upgrade', assetId: asset.id }} onClose={() => setAct(null)} onDone={l.reload} returnFocusRef={trigger} /> : null}
      {act && asset?.revision && act.kind === 'revision' ? <ActionDialog title="Revisione strutturale" object={`${asset.family}${asset.level}`} url={`/industry/assets/${asset.id}/revision`} body={{}}
        lines={[{ label: 'Costo (30% del costo tecnico a nuovo)', amount: asset.revision.costEur }, { label: 'Ore strutturali consumate dopo', quantity: fmt(asset.revision.usedAfterH, 0), unit: 'h' }]}
        warnings={['Una sola revisione per asset: recupera il 25% della vita consumata, non crea un nuovo asset.']} onClose={() => setAct(null)} onDone={l.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}
/** Pianta schematica proporzionale all'area reale (non è la scena isometrica: grafica non auditata). */
function FloorPlan({ assets, usable }: { assets: Layout['assets']; usable: number }) {
  if (!usable) return null;
  return (
    <figure className="oe-card" aria-label="Pianta schematica dell’area utile" style={{ margin: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, minHeight: 48, border: '1px dashed var(--oe-border, #999)', padding: 4 }}>
        {assets.map((a) => (
          <div key={a.id} title={`${a.family ?? a.kind} L${a.level} · ${fmt(a.areaM2)} m²`} style={{ flex: `0 0 calc(${(100 * a.areaM2) / usable}% - 2px)`, minWidth: 18, height: 40, background: a.kind === 'machine' ? 'var(--oe-action, #2f5d50)' : a.kind === 'inox' ? '#8aa1a8' : '#b59a55', color: '#fff', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', opacity: a.status === 'active' ? 1 : 0.6 }}>
            {a.family ?? (a.kind === 'inox' ? 'IX' : 'SI')}{a.level}
          </div>
        ))}
      </div>
      <figcaption className="oe-meta">Ogni blocco è proporzionale al suo ingombro sull’area utile ({fmt(usable)} m²).</figcaption>
    </figure>
  );
}
function ActionDialog({ title, object, url, body, lines, warnings, onClose, onDone, returnFocusRef, financingTarget }: { title: string; object: string; url: string; body: Record<string, unknown>; lines: Array<{ label: string; amount?: string | null; quantity?: string; unit?: string }>; warnings?: string[]; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null>; financingTarget?: FinancingTarget }) {
  const { refresh } = useSession(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(newKey('ind'));
  const [fin, setFin] = useState<Financing | null>(null);
  async function go() { setBusy(true); try { await post(url, { ...body, ...(fin ? { financing: fin } : {}) }, { 'Idempotency-Key': k.current }); await refresh(); setMsg(fin ? 'Operazione registrata con finanziamento.' : 'Operazione registrata.'); onDone(); } catch (e) { setMsg(msgOf(e, 'Operazione non riuscita')); } finally { setBusy(false); } }
  return <ConfirmDialog open title={title} object={object} confirmLabel="Conferma" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef}
    summary={<div className="oe-stack"><QuoteSummary state="ready" lines={lines} warnings={warnings ?? []} />{financingTarget ? <FinancingField target={financingTarget} onChange={setFin} /> : null}{msg ? <Banner tone="info">{msg}</Banner> : null}</div>} />;
}

// ------------------------------------------------------------------------------------------------ OE-019
export function SilosPage() {
  const { path } = useRouter(); const siteId = siteIdFromPath(path);
  const l = useApi<Layout>(siteId ? `/industry/sites/${siteId}/layout` : null);
  const [buy, setBuy] = useState<number | null>(null); const trigger = useRef<HTMLButtonElement | null>(null);
  if (l.error && !l.data) return <ErrorState message={l.error.message} onRetry={l.reload} />;
  if (!l.data) return <LoadingState label="Carico i silos" />;
  const d = l.data; const blocks = d.assets.filter((a) => a.kind === 'silo_block');
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Silos e maturazione</h1><p className="oe-meta">{blocks.length} blocchi · {blocks.reduce((s, b) => s + (b.tanks ?? 0), 0)} vasche neutre · area libera {fmt(d.area.freeM2)} m²</p></div></div>
      <SiteTabs siteId={d.siteId} active="silos" />
      {blocks.length ? <SiloMatrix siteId={d.siteId} /> : null}
      {blocks.length ? <DataTable caption="Blocchi silos" rows={blocks} rowId={(b) => b.id} columns={[
        { key: 'b', header: 'Blocco', render: (b) => `L${b.level}${b.underground ? ' interrato' : ''}` },
        { key: 'v', header: 'Vasche × capacità', align: 'right', render: (b) => `${b.tanks} × ${fmt((b.totalKg ?? 0) / (b.tanks || 1), 0)} kg` },
        { key: 'a', header: 'Area m²', align: 'right', render: (b) => fmt(b.areaM2) },
        { key: 'u', header: 'Upgrade', render: (b) => (!b.upgrade ? '—' : b.upgrade.blocked ? <StatusLabel state="locked" label={`L${b.upgrade.to}`} reason={b.upgrade.blocked.reason} /> : <Money value={b.upgrade.costEur} />) },
      ]} /> : <EmptyState title="Nessun blocco silos" kind="no_data" message="I silos sono vasche neutre: il metodo di maturazione si sceglie a ogni campagna." />}
      <Card title="Acquista un blocco">
        <div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>{[1, 2, 3, 4].map((L) => <Button key={L} ref={trigger} variant="secondary" onClick={() => setBuy(L)}>Blocco L{L}</Button>)}</div>
        <p className="oe-meta">Prezzo, capacità e ingombro dal registro nel preventivo; il server verifica l’area libera.</p>
      </Card>
      <LockedAction label="Silos interrati" kind="unlock" reason={`Dal livello giocatore 30, produzione di almeno 5000 m², sede di proprietà e predisposizione (200 €/m²) con ampliamento. Ora: livello ${d.playerLevel}, produzione L${d.productionLevel}.`} />
      {buy ? <TankBuyDialog siteId={d.siteId} kind="silo_block" level={buy} onClose={() => setBuy(null)} onDone={l.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}
function TankBuyDialog({ siteId, kind, level, onClose, onDone, returnFocusRef }: { siteId: string; kind: 'silo_block' | 'inox'; level: number; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  return <ActionDialog title={kind === 'inox' ? 'Acquisto serbatoio inox' : 'Acquisto blocco silos'} object={`Livello ${level}`} url={`/industry/sites/${siteId}/tanks`} body={{ kind, level }}
    lines={[{ label: 'Prezzo e ingombro', amount: null }]} warnings={['Il server applica prezzo e ingombro del registro e rifiuta se l’area libera non basta.']} {...(kind === 'silo_block' ? { financingTarget: { kind: 'silo' as const, siteId, level } } : {})} onClose={onClose} onDone={onDone} returnFocusRef={returnFocusRef} />;
}

// ------------------------------------------------------------------------------------------------ OE-020 / OE-021
interface OilLot { id: string; tankLocationId: string; cultivar: string | null; liters: number; reservedL: number; freeL: number; bookValueEur: string; unitCostEurL: number; q: number; cls: string; blend: boolean; analysis: Record<string, number>; fixture: string | null; mode: string }
interface OilGroup { key:string; lotIds:string[]; count:number; quantity:string; available:string; bookValueEur:string; minQ:number|null; maxQ:number|null }
interface Tanks { siteId: string; storageMode: string; tanks: Array<{ locationId: string; assetId: string; level: number; status: string; capacityL: number; usedL: number; freeL: number; lots: OilLot[]; groups?: OilGroup[]; blendRunningUntil: string | null }>; actions: Record<string, { blocked: { message: string } }>; notes: string[] }
export function TanksPage() {
  const { path } = useRouter(); const siteId = siteIdFromPath(path);
  const t = useApi<Tanks>(siteId ? `/industry/sites/${siteId}/tanks` : null);
  const [blend, setBlend] = useState(false); const [buy, setBuy] = useState<number | null>(null); const [move, setMove] = useState<OilLot | null>(null); const trigger = useRef<HTMLButtonElement | null>(null);
  if (t.error && !t.data) return <ErrorState message={t.error.message} onRetry={t.reload} />;
  if (!t.data) return <LoadingState label="Carico le cisterne" />;
  const d = t.data; const lots = d.tanks.flatMap((x) => x.lots);
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Cisterne e conservazione</h1><p className="oe-meta">{d.tanks.length} serbatoi · {fmt(lots.reduce((s, l) => s + l.liters, 0), 0)} L d’olio · conservazione {d.storageMode === 'inox_ordinary' ? 'inox ordinaria' : d.storageMode}</p></div>
        <Button ref={trigger} onClick={() => setBlend(true)}>Laboratorio blend</Button></div>
      <SiteTabs siteId={d.siteId} active="cisterne" />
      {d.tanks.length ? d.tanks.map((x) => (
        <Card key={x.locationId} title={`Inox L${x.level} · ${fmt(x.capacityL, 0)} L`}>
          <CapacityMeter total={x.capacityL} occupied={x.usedL} unit="L" />
          {x.blendRunningUntil ? <p className="oe-meta">Destinazione di un blend in corso fino al {utc(x.blendRunningUntil)}</p> : null}
          {x.lots.length ? (x.groups ?? x.lots.map(l=>({key:l.id,lotIds:[l.id],count:1,quantity:String(l.liters),available:String(l.freeL),bookValueEur:l.bookValueEur,minQ:l.q,maxQ:l.q}))).map(g=>{const rows=x.lots.filter(l=>g.lotIds.includes(l.id));return <details className="oe-card" key={g.key}><summary>{rows[0]?.cultivar ?? '—'} · {rows[0]?.cls ?? '—'} · {g.count} lotti · {fmt(Number(g.quantity),1)} L ({fmt(Number(g.available),1)} liberi)</summary><DataTable caption="Lotti e analisi individuali" rows={rows} rowId={(l) => l.id} columns={[
            { key: 'c', header: 'Olio', render: (l) => `${l.cultivar}${l.blend ? ' (blend)' : ''}${l.fixture ? ' · lotto di prova' : ''}` },
            { key: 'q', header: 'Classe · Q', render: (l) => `${l.cls} · ${l.q.toFixed(1)}` },
            { key: 'l', header: 'Litri (liberi)', align: 'right', render: (l) => `${fmt(l.liters, 0)} (${fmt(l.freeL, 0)})` },
            { key: 'p', header: 'Fenoli · acidità', align: 'right', render: (l) => `${fmt(l.analysis.phenols ?? 0, 0)} mg/kg · ${(l.analysis.acidity ?? 0).toFixed(2)}%` },
            { key: 'v', header: 'Costo storico', align: 'right', render: (l) => <Money value={l.bookValueEur} /> },
            { key: 'a', header: 'Azioni', render: (l) => <span className="oe-row" style={{ gap: 8 }}><Link to={`/stabilimenti/${d.siteId}/cisterne/lotti/${l.id}/analisi`}>Analisi</Link>{!l.fixture ? <Link to={flowHref("/magazzino",d.siteId,l.id)}>Confezionamento / magazzino</Link>:null}{l.fixture ? null : <Button variant="secondary" onClick={() => setMove(l)}>Travasa</Button>}</span> },
          ]} /></details>}) : <p className="oe-meta">Serbatoio vuoto.</p>}
          {x.lots.some(l=>l.liters>0)?<EmptyOilVesselAction id={x.locationId} name={`Inox L${x.level}`} onDone={t.reload}/>:null}
        </Card>
      )) : <EmptyState title="Nessun serbatoio inox" kind="no_data" message="L’olio arriva dalla molitura (M04-S04/S05) o dagli acquisti (M06)." />}
      <Card title="Acquista un serbatoio inox"><div className="oe-row" style={{ gap: 8, flexWrap: 'wrap' }}>{[1, 2, 3, 4].map((L) => <Button key={L} variant="secondary" onClick={() => setBuy(L)}>Inox L{L}</Button>)}</div></Card>
      {Object.entries(d.actions).map(([k, a]) => <LockedAction key={k} label={k === 'containers' ? 'Fusti e IBC' : 'Conservazione climatizzata'} kind="not_implemented" reason={a.blocked.message} />)}
      {d.notes.map((n) => <p key={n} className="oe-meta">{n}</p>)}
      {blend ? <BlendDialog siteId={d.siteId} tanks={d.tanks} onClose={() => setBlend(false)} onDone={t.reload} returnFocusRef={trigger} /> : null}
      {move ? <TransferDialog siteId={d.siteId} lotId={move.id} maxQty={move.freeL} tanks={d.tanks.filter((x) => x.locationId !== move.tankLocationId).map((x) => ({ locationId: x.locationId, label: `Inox L${x.level} · liberi ${fmt(x.freeL, 0)} L` }))} onClose={() => setMove(null)} onDone={t.reload} returnFocusRef={trigger} /> : null}
      {buy ? <TankBuyDialog siteId={d.siteId} kind="inox" level={buy} onClose={() => setBuy(null)} onDone={t.reload} returnFocusRef={trigger} /> : null}
    </div>
  );
}
interface BlendPv { ok: boolean; errors?: string[]; q?: number; cls?: string; inputL?: number; outputL?: number; lossL?: number; maxInputL?: number; inputCostEur?: string; serviceEur?: string; totalCostEur?: string; costPerLEur?: string; minutes?: number; analysis?: Record<string, number>; target?: { message: string } | null; catalog?: { blocked: { message: string } } }
export function BlendDialog({ siteId, tanks, onClose, onDone, returnFocusRef }: { siteId: string; tanks: Tanks['tanks']; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const lots = tanks.flatMap((x) => x.lots).filter((l) => !l.blend);
  const cultivars = [...new Set(lots.map((l) => l.cultivar ?? ''))].filter(Boolean);
  const [shares, setShares] = useState<Record<string, number>>(() => Object.fromEntries(cultivars.slice(0, 2).map((c, i) => [c, i === 0 ? 60 : 40])));
  const [inputL, setInputL] = useState(''); const [target, setTarget] = useState(tanks.find((x) => x.usedL === 0)?.locationId ?? '');
  const [pv, setPv] = useState<BlendPv | null>(null); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const k = useRef(newKey('blend'));
  const recipe = Object.entries(shares).filter(([, v]) => v > 0).map(([cultivar, sharePct]) => ({ cultivar, sharePct }));
  const body = () => ({ recipe, lotIds: lots.filter((l) => recipe.some((r) => r.cultivar === l.cultivar)).map((l) => l.id), ...(Number(inputL) > 0 ? { inputL: Number(inputL) } : {}), ...(target ? { targetLocationId: target } : {}) });
  async function preview() { setMsg(null); try { setPv(await post<BlendPv>(`/industry/sites/${siteId}/blend/preview`, body())); } catch (e) { setMsg(msgOf(e, 'Anteprima non disponibile')); } }
  async function go() { setBusy(true); try { await post(`/industry/sites/${siteId}/blend`, { ...body(), expectedTotalEur: pv?.totalCostEur }, { 'Idempotency-Key': k.current }); setMsg('Blend avviato: lotti e cassa del servizio prenotati.'); onDone(); } catch (e) { setMsg(msgOf(e, 'Blend non riuscito')); } finally { setBusy(false); } }
  const disabled = !pv ? 'Calcola prima l’anteprima' : !pv.ok ? pv.errors?.join('; ') : pv.target ? pv.target.message : undefined;
  return (
    <ConfirmDialog open title="Laboratorio blend" object="Ricetta per quote di massa intere" confirmLabel="Avvia blend" cancelLabel="Chiudi" submitting={busy} onConfirm={() => void go()} onCancel={onClose} returnFocusRef={returnFocusRef} confirmDisabledReason={disabled}
      summary={<div className="oe-stack">
        {cultivars.length < 2 ? <EmptyState title="Ingredienti insufficienti" kind="no_data" message="Servono olii di almeno due cultivar nei serbatoi (non blend, non lampanti)." /> : null}
        {cultivars.map((c) => <label key={c} className="oe-field">{c} (%)<input type="number" min={0} max={100} step={1} value={shares[c] ?? 0} onChange={(e) => { setShares({ ...shares, [c]: Number(e.target.value) }); setPv(null); }} /></label>)}
        <label className="oe-field">Litri in ingresso (vuoto = massimo)<input type="number" min={0} value={inputL} onChange={(e) => { setInputL(e.target.value); setPv(null); }} /></label>
        <label className="oe-field">Serbatoio di destinazione<select value={target} onChange={(e) => { setTarget(e.target.value); setPv(null); }}><option value="">—</option>{tanks.map((x) => <option key={x.locationId} value={x.locationId}>Inox L{x.level} · {fmt(x.freeL, 0)} L liberi{x.usedL > 0 ? ' (occupato)' : ''}</option>)}</select></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola anteprima</Button></div>
        {pv && !pv.ok ? <Banner tone="warning">{pv.errors?.join(' · ')}</Banner> : null}
        {pv && pv.ok ? <>
          <QuoteSummary state={pv.target ? 'unavailable' : 'ready'} reason={pv.target?.message} lines={[{ label: 'Olio in ingresso', quantity: fmt(pv.inputL!, 1), unit: 'L' }, { label: 'Resa', quantity: fmt(pv.outputL!, 1), unit: 'L' }, { label: 'Costo storico degli ingredienti', amount: pv.inputCostEur },
            { label: 'Servizio di miscelazione', amount: pv.serviceEur }, { label: 'Totale', amount: pv.totalCostEur }, { label: 'Costo per litro', amount: pv.costPerLEur }, { label: 'Durata', quantity: fmt(pv.minutes!, 0), unit: 'minuti' }]}
            warnings={[`Classe ${pv.cls} · Q ${pv.q?.toFixed(1)} (ricalcolata, mai media delle Q) · fenoli ${fmt(pv.analysis?.phenols ?? 0, 0)} mg/kg · massimo ${fmt(pv.maxInputL!, 0)} L`]} />
          <LockedAction label="Aggiungi al catalogo" kind="not_implemented" reason={pv.catalog?.blocked.message ?? ''} />
        </> : null}
        {msg ? <Banner tone="info">{msg}</Banner> : null}
      </div>} />
  );
}

// OE-022: confezionamento in `../warehouse/PackagingJob` (M05, tare approvate P0-18)
