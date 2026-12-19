import { useRef, useState } from 'react';
import { DataTable, EmptyState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';

/**
 * M12-B09 — agenti (N11-A, OE-027) e iscrizione alle fiere (N11-F, OE-082), sandbox `b09_v1`. Il server decide coperture,
 * calendario, capienza e blocchi; nessun cliente o ricavo garantito.
 */
const fmt = (n: number, d = 0) => formatDecimal(n.toFixed(d));
const pct = (n: number, d = 1) => `${formatDecimal((n * 100).toFixed(d))}%`;
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
const AG_STATE: Record<string, 'running' | 'completed' | 'locked'> = { active: 'running', notice: 'locked', ended: 'completed' };
const AG_LABEL: Record<string, string> = { active: 'in servizio', notice: 'in recesso (fine periodo)', ended: 'concluso' };

interface AgType { type: string; fixed_eur_annate: number; commission: number; prospects_annate: number; conversion: number; segment: string; customerTypes: string[]; scope: string; expectedConversion: number; blocked: string | null; maxDrums?:number|null }
interface Agent { maxDrums?:number|null; followupPct?:number; id: string; type: string; homeDistrict: string; category: string | null; status: string; fixedEur: string; commission: number; prospectsAnnata: number; periodNo: number; periodEndsAt: string; endReason: string | null;
  coverage: { districts: string[]; note: string | null }; prospects: Record<string, number>; commissionsEur: string }
interface AgentsV { active: boolean; industrialActive?:boolean; reputation: number; activeDistricts: string[]; crm: { clients: number; prospects: number; usedClients: number; usedProspects: number; freeClients: number; freeProspects: number }; types: AgType[]; agents: Agent[]; rules: string[] }
interface HirePv { preview: { fixedEur: string; coverage: { districts: string[]; note: string | null }; prospectsAnnata: number; conversion: number; blocked: string[]; maxDrums?:number|null } }

export function AgentsB09Card() {
  const a = useApi<AgentsV>('/commercial/agents/b09'); const { refresh } = useSession();
  const [type, setType] = useState(''); const [home, setHome] = useState(''); const [cat, setCat] = useState<'oil' | 'table'>('oil');
  const [industrial,setIndustrial]=useState(false);
  const [pv, setPv] = useState<HirePv | null>(null); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null); const [busy, setBusy] = useState(false);
  const k = useRef(`agent-${crypto.randomUUID()}`);
  const d = a.data; if (!d || !d.active) return null;
  const t = type || d.types.find((x) => !x.blocked)?.type || ''; const h = home || d.activeDistricts[0] || '';
  const sel = d.types.find((x) => x.type === t); const gdo = sel?.segment === 'gdo_pl';
  const body = () => ({ type: t, homeDistrict: h, category: gdo ? cat : d.industrialActive&&sel?.segment==='horeca_dist'&&industrial?'table':null });
  async function run<T>(f: () => Promise<T>, ok: string) { setBusy(true); setMsg(null); try { await f(); setMsg({ tone: 'info', text: ok }); setPv(null); k.current = `agent-${crypto.randomUUID()}`; a.reload(); void refresh(); } catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Operazione non riuscita') }); } finally { setBusy(false); } }
  return (
    <Card title="Agenti commerciali">
      <p className="oe-meta">Capienza del CRM: prospect {fmt(d.crm.usedProspects)} di {fmt(d.crm.prospects)} (liberi {fmt(d.crm.freeProspects)}), clienti {fmt(d.crm.usedClients)} di {fmt(d.crm.clients)}. Reputazione {fmt(d.reputation, 1)}.</p>
      {d.agents.length ? <DataTable caption="Agenti" rows={d.agents} rowId={(x) => x.id} columns={[
        { key: 't', header: 'Agente', render: (x) => `${x.type} · ${x.homeDistrict}${x.category ? ` · ${x.category === 'oil' ? 'olio' : 'olive da mensa'}` : ''}` },
        { key: 's', header: 'Stato', render: (x) => <StatusLabel state={AG_STATE[x.status] ?? 'ready'} label={`${AG_LABEL[x.status] ?? x.status}${x.endReason ? ` · ${x.endReason}` : ''}`} /> },
        { key: 'c', header: 'Copertura', render: (x) => `${x.coverage.districts.join(', ') || 'nessun distretto con sede'}${x.coverage.note ? ` — ${x.coverage.note}` : ''}` },
        { key: 'drums', header: 'Max fusti/ordine', align:'right', render:x=>x.maxDrums?fmt(x.maxDrums):'—' },
        { key: 'p', header: 'Periodo', render: (x) => `n. ${x.periodNo}, fine ${when(x.periodEndsAt)}` },
        { key: 'r', header: 'Prospect (clienti / persi / CRM pieno)', align: 'right', render: (x) => `${fmt(x.prospects.client ?? 0)} / ${fmt(x.prospects.lost ?? 0)} / ${fmt(x.prospects.skipped_crm ?? 0)}` },
        { key: 'm', header: 'Commissioni', align: 'right', render: (x) => <Money value={x.commissionsEur} /> },
        {key:'fu',header:'Follow-up %',render:x=>x.status==='ended'?'—':<select aria-label="Percentuale follow-up" value={x.followupPct??50} disabled={busy} onChange={e=>void run(()=>post(`/commercial/agents/${x.id}/followup`,{pct:Number(e.target.value)}),'Allocazione aggiornata')}>{Array.from(new Set([0,10,20,30,40,50,60,70,80,90,100,x.followupPct??50])).sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n}%</option>)}</select>},
        { key: 'a', header: 'Azioni', render: (x) => (x.status === 'active' ? <Button variant="secondary" {...(busy ? { disabledReason: 'Operazione in corso' } : {})} onClick={() => void run(() => post(`/commercial/agents/${x.id}/dismiss`, {}), 'Recesso registrato: efficace alla fine del periodo, nessun rimborso del fisso.')}>Recedi</Button> : <Button variant="secondary" {...(busy ? {disabledReason:'Operazione in corso'} : {})} onClick={()=>{if(window.confirm(x.status==='notice'?'Annullare il recesso? Il rinnovo automatico riprenderà alla scadenza.':`Rinnovare lo stesso agente per una nuova annata? Fisso anticipato: ${x.fixedEur} €.`))void run(()=>post(`/commercial/agents/${x.id}/renew`,{expectedPeriodNo:x.periodNo}),'Rapporto rinnovato: stesso agente e storico conservato.');}}>{x.status==='notice'?'Annulla recesso':'Rinnova agente'}</Button>) }]} />
        : <EmptyState title="Nessun agente" kind="no_data" message="Gli agenti operano solo nei distretti con sede attiva." />}
      <div className="oe-row">
        <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Tipo<select aria-label="Tipo di agente" style={{ maxWidth: "100%" }} value={t} onChange={(e) => { setType(e.target.value); setPv(null); }}>{d.types.map((x) => <option key={x.type} value={x.type} disabled={!!x.blocked}>{`${x.type} · ${fmt(x.fixed_eur_annate)} €/annata${x.blocked ? ' (bloccato)' : ''}`}</option>)}</select></label>
        <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Distretto di riferimento<select aria-label="Distretto di riferimento" style={{ maxWidth: "100%" }} value={h} onChange={(e) => { setHome(e.target.value); setPv(null); }}>{d.activeDistricts.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
        {d.industrialActive&&sel?.segment==='horeca_dist'?<label className="oe-field">Pubblico<select value={industrial?'industrial':'mixed'} onChange={e=>{setIndustrial(e.target.value==='industrial');setPv(null);}}><option value="mixed">HoReCa e industriali</option><option value="industrial">Solo grossisti e distributori (fusti e confezionati)</option></select></label>:null}
        {gdo ? <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Categoria<select aria-label="Categoria delle gare" style={{ maxWidth: "100%" }} value={cat} onChange={(e) => { setCat(e.target.value as 'oil' | 'table'); setPv(null); }}><option value="oil">Olio</option><option value="table">Olive da mensa</option></select></label> : null}
      </div>
      {sel ? <p className="oe-meta">{(sel.type==='Nazionale'&&cat==='oil'?sel.customerTypes.filter(c=>c!=='Grossista'&&c!=='Distributore'):sel.customerTypes).join(', ') || 'esteri'} · commissione {pct(sel.commission)} sull’incassato · {fmt(sel.prospects_annate)} prospect per annata · conversione attesa {pct(sel.expectedConversion)}{sel.maxDrums && (!gdo||cat==='table')?` · max ${fmt(sel.maxDrums)} fusti per ordine`:''}</p> : null}
      <div><Button variant="secondary" {...(busy ? { disabledReason: 'Operazione in corso' } : !t || !h ? { disabledReason: 'Scegli tipo e distretto' } : {})} onClick={() => void (async () => { setMsg(null); try { setPv(await post<HirePv>('/commercial/agents/hire/preview', body())); } catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Anteprima non disponibile') }); } })()}>Anteprima incarico</Button></div>
      {pv ? <>
        <QuoteSummary state="ready" lines={[{ label: 'Fisso addebitato ora (periodo di 168 h)', amount: pv.preview.fixedEur }, { label: 'Prospect nel periodo', quantity: fmt(pv.preview.prospectsAnnata), unit: '' },
          { label: 'Conversione attesa', quantity: pct(pv.preview.conversion), unit: '' }, { label: 'Distretti coperti', quantity: pv.preview.coverage.districts.join(', ') || '—', unit: '' }, ...(pv.preview.maxDrums?[{label:'Max fusti per ordine',quantity:fmt(pv.preview.maxDrums),unit:'pz'}]:[])]} warnings={pv.preview.blocked} />
        {pv.preview.coverage.note ? <p className="oe-meta">{pv.preview.coverage.note}</p> : null}
        {pv.preview.blocked.length ? <LockedAction label="Assumi agente" kind="resource" reason={pv.preview.blocked.join(' · ')} />
          : <Button {...(busy ? { disabledReason: 'Operazione in corso' } : {})} onClick={() => void run(() => post('/commercial/agents/hire', body(), { 'idempotency-key': k.current }), 'Agente in servizio: fisso addebitato, prospect distribuiti nel periodo.')}>Assumi agente</Button>}
      </> : null}
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </Card>
  );
}

interface FairStand { stand: number; eur: number; prospects: number | null; conversion: number | null }
interface FairsV { active: boolean; reputation: number; fairs: Array<{ name: string; periodAnnate: number; window: [number, number] | null; next: { season: number; opensAt: string; closesAt: string } | null; customerTypes: string[]; segmentNote: string | null; blocked: string | null; stands: FairStand[] }>;
  registrations: Array<{ id: string; fair: string; season: number; stand: number; standEur: string; opensAt: string; planned: number; given: number; clients: number; status: string }>; rules: string[] }
interface RegPv { preview: { fair: string; stand: number; standEur: string; plannedProspects: number; conversion: number | null; edition: { season: number; opensAt: string; closesAt: string } | null; districts: string[]; blocked: string[] } }

/** Iscrizione alle edizioni del calendario sperimentale F1; `null` se le fiere B09 non sono attive nel mondo. */
export function FairsB09Panel() {
  const f = useApi<FairsV>('/commercial/fairs/b09'); const { refresh } = useSession();
  const [fair, setFair] = useState(''); const [stand, setStand] = useState(2); const [cat, setCat] = useState<'oil' | 'table'>('oil');
  const [pv, setPv] = useState<RegPv | null>(null); const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null); const [busy, setBusy] = useState(false);
  const k = useRef(`fair-${crypto.randomUUID()}`);
  const d = f.data; if (!d || !d.active) return null;
  const name = fair || d.fairs.find((x) => !x.blocked)?.name || ''; const sel = d.fairs.find((x) => x.name === name);
  const pl = name === 'Private Label';
  const body = () => ({ fair: name, stand, category: pl ? cat : null });
  return (
    <div className="oe-stack" data-testid="fairs-b09">
      <DataTable caption="Calendario delle fiere (sperimentale F1)" rows={d.fairs} rowId={(x) => x.name} columns={[
        { key: 'n', header: 'Fiera', render: (x) => `${x.name} · ogni ${x.periodAnnate} annat${x.periodAnnate === 1 ? 'a' : 'e'}` },
        { key: 'w', header: 'Prossima edizione', render: (x) => (x.blocked ? x.blocked : x.next ? `annata ${x.next.season}, ${when(x.next.opensAt)} – ${when(x.next.closesAt)}` : '—') },
        { key: 's', header: 'Clienti', render: (x) => `${x.customerTypes.join(', ') || '—'}${x.segmentNote ? ` (${x.segmentNote})` : ''}` }]} />
      <div className="oe-row">
        <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Fiera<select style={{ maxWidth: "100%" }} value={name} onChange={(e) => { setFair(e.target.value); setPv(null); }}>{d.fairs.map((x) => <option key={x.name} value={x.name} disabled={!!x.blocked}>{x.name}{x.blocked ? ' (bloccata)' : ''}</option>)}</select></label>
        <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Stand<select style={{ maxWidth: "100%" }} value={stand} onChange={(e) => { setStand(Number(e.target.value)); setPv(null); }}>{sel?.stands.map((s) => <option key={s.stand} value={s.stand}>{`Stand ${s.stand} · ${fmt(s.eur)} € · ${s.prospects ?? '—'} prospect`}</option>)}</select></label>
        {pl ? <label className="oe-field" style={{ maxWidth: "100%", minWidth: 0 }}>Categoria<select style={{ maxWidth: "100%" }} value={cat} onChange={(e) => { setCat(e.target.value as 'oil' | 'table'); setPv(null); }}><option value="oil">Olio</option><option value="table">Olive da mensa</option></select></label> : null}
      </div>
      <div><Button variant="secondary" {...(busy ? { disabledReason: 'Operazione in corso' } : !name ? { disabledReason: 'Nessuna fiera disponibile' } : {})} onClick={() => void (async () => { setMsg(null); try { setPv(await post<RegPv>('/commercial/fairs/register/preview', body())); } catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Preventivo non disponibile') }); } })()}>Preventivo iscrizione</Button></div>
      {pv ? <>
        <QuoteSummary state="ready" lines={[{ label: `Stand ${pv.preview.stand} (pagato ora)`, amount: pv.preview.standEur }, { label: 'Prospect previsti (entro la capienza CRM all’apertura)', quantity: fmt(pv.preview.plannedProspects), unit: '' },
          { label: 'Conversione per prospect', quantity: pv.preview.conversion === null ? '—' : pct(pv.preview.conversion), unit: '' }, { label: 'Apertura', quantity: pv.preview.edition ? `annata ${pv.preview.edition.season}, ${when(pv.preview.edition.opensAt)}` : '—', unit: '' },
          { label: 'Bacino (distretti con sede)', quantity: pv.preview.districts.join(', ') || '—', unit: '' }]} warnings={pv.preview.blocked} />
        {pv.preview.blocked.length ? <LockedAction label="Iscriviti" kind="resource" reason={pv.preview.blocked.join(' · ')} />
          : <Button {...(busy ? { disabledReason: 'Operazione in corso' } : {})} onClick={() => void (async () => { setBusy(true); try { await post('/commercial/fairs/register', body(), { 'idempotency-key': k.current }); setMsg({ tone: 'info', text: 'Iscrizione confermata e stand pagato: i prospect arrivano all’apertura della fiera.' }); setPv(null); k.current = `fair-${crypto.randomUUID()}`; f.reload(); void refresh(); } catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Iscrizione non riuscita') }); } finally { setBusy(false); } })()}>Iscriviti e paga lo stand</Button>}
      </> : null}
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      {d.registrations.length ? <DataTable caption="Iscrizioni" rows={d.registrations} rowId={(x) => x.id} columns={[
        { key: 'f', header: 'Fiera', render: (x) => `${x.fair} · annata ${x.season} · stand ${x.stand}` }, { key: 'o', header: 'Apertura', render: (x) => when(x.opensAt) },
        { key: 's', header: 'Stato', render: (x) => <StatusLabel state={x.status === 'held' ? 'completed' : 'running'} label={x.status === 'held' ? 'svolta' : 'iscritta'} /> },
        { key: 'p', header: 'Prospect · clienti', align: 'right', render: (x) => `${fmt(x.given)} di ${fmt(x.planned)} · ${fmt(x.clients)}` },
        { key: 'e', header: 'Stand', align: 'right', render: (x) => <Money value={x.standEur} /> }]} /> : null}
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </div>
  );
}

interface DistV { normed: Array<{ type: string; poolPerDistrict: number | null; sizeShares: number[] | null; oilLAnnual: number[]; tableKgAnnual: number[]; paymentTermsSimDays: number | null; commission: number | null }>;
  referencePrice: string; generalRules: string[]; missing: string[]; crm: Array<{ type: string; stage: string; n: number }>; orders: { active: boolean; reason: string } }
/** M12-B10 — canale distributori e grossisti: componenti normate e lacune; nessun ordine generato finché mancano le regole. */
export function DistributorsCard() {
  const v = useApi<DistV>('/commercial/distributors'); const d = v.data; if (!d) return null;
  return (
    <Card title="Distributori e grossisti">
      <DataTable caption="Parametri normati (Balance)" rows={d.normed} rowId={(x) => x.type} columns={[
        { key: 't', header: 'Tipo', render: (x) => x.type }, { key: 'p', header: 'Clienti per distretto', align: 'right', render: (x) => (x.poolPerDistrict === null ? '—' : fmt(x.poolPerDistrict)) },
        { key: 's', header: 'Taglie P/M/G', render: (x) => (x.sizeShares ? x.sizeShares.map((y) => pct(y, 0)).join(' / ') : '—') },
        { key: 'o', header: 'Olio L/annata P/M/G', render: (x) => x.oilLAnnual.map((y) => fmt(y)).join(' / ') }, { key: 'm', header: 'Mensa kg/annata P/M/G', render: (x) => x.tableKgAnnual.map((y) => fmt(y)).join(' / ') },
        { key: 'g', header: 'Incasso (giorni simulati)', align: 'right', render: (x) => (x.paymentTermsSimDays === null ? '—' : fmt(x.paymentTermsSimDays)) },
        { key: 'c', header: 'Commissione', align: 'right', render: (x) => (x.commission === null ? '—' : pct(x.commission)) }]} />
      <p className="oe-meta">{d.referencePrice}</p>
      {d.crm.length ? <p className="oe-meta">Nel tuo CRM: {d.crm.map((x) => `${x.type} ${x.stage} ${x.n}`).join(' · ')}</p> : null}
      {d.orders.active?<p>{d.orders.reason}</p>:<LockedAction label="Ordini dei distributori" kind="parameter" reason={d.orders.reason} />}
      <p className="oe-meta">Mancano: {d.missing.join('; ')}.</p>
      {d.generalRules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
    </Card>
  );
}
