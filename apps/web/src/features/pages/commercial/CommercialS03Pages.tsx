import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';
import { FairsB09Panel } from './CommercialB09Pages';

/**
 * M07-S03 — Fiere e stand (OE-082, dialogo dalle campagne), certificazioni BIO e DOP (OE-083), certificazioni
 * commerciali astratte (OE-084). Preventivi e requisiti dal registro; conferme bloccate con il motivo del server.
 */
const fmt = (n: number, d = 0) => formatDecimal(n.toFixed(d));
const pct = (n: number) => `${formatDecimal((n * 100).toFixed(0))}%`;
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
interface Block { message: string }

// ------------------------------------------------------------------------------------------------ OE-082
interface Stand { tier: number; standEur: number; prospectFactor: number; conversionRelative: number; prospects: { min: number; max: number } | null }
interface Fairs { fairs: Array<{ name: string; periodAnnate: number; prospectRange: [number, number] | null; stands: Stand[] }>; crm: { prospectCapacity: number; prospectsInCrm: number; free: number }; confirm: { blocked: Block[] }; rules: string[] }
interface FairPv { quote: Stand & { fair: string }; crm: { free: number }; blocked: string[]; confirm: { blocked: Block[] } }
export function FairDialog({ onClose, returnFocusRef }: { onClose: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const f = useApi<Fairs>('/commercial/fairs');
  const [fair, setFair] = useState(''); const [tier, setTier] = useState(2); const [pv, setPv] = useState<FairPv | null>(null); const [err, setErr] = useState<string | null>(null);
  const d = f.data; const name = fair || d?.fairs[0]?.name || '';
  async function preview(n = name, t = tier) { setErr(null); try { setPv(await post<FairPv>('/commercial/fairs/preview', { fair: n, tier: t })); } catch (e) { setErr(msgOf(e, 'Preventivo non disponibile')); } }
  return (
    <ConfirmDialog open title="Fiere e scelta stand" object="Stand, costo e prospect stimati (non ordini garantiti)" confirmLabel="Conferma partecipazione" cancelLabel="Chiudi" onConfirm={() => undefined} onCancel={onClose} returnFocusRef={returnFocusRef}
      confirmDisabledReason={d ? d.confirm.blocked.map((b) => b.message).join(' · ') : 'Caricamento'}
      summary={!d ? <LoadingState label="Carico le fiere" /> : <div className="oe-stack">
        <FairsB09Panel />
        <label className="oe-field">Fiera<select value={name} onChange={(e) => { setFair(e.target.value); setPv(null); }}>{d.fairs.map((x) => <option key={x.name} value={x.name}>{`${x.name} · ogni ${x.periodAnnate} annat${x.periodAnnate === 1 ? 'a' : 'e'}`}</option>)}</select></label>
        <label className="oe-field">Stand<select value={tier} onChange={(e) => { setTier(Number(e.target.value)); setPv(null); }}>{d.fairs.find((x) => x.name === name)?.stands.map((s) => <option key={s.tier} value={s.tier}>{`Stand ${s.tier} · ${fmt(s.standEur)} €`}</option>)}</select></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Calcola preventivo</Button></div>
        {err ? <p className="oe-meta">{err}</p> : null}
        {pv ? <QuoteSummary state="ready" lines={[{ label: 'Costo dello stand', amount: pv.quote.standEur.toFixed(2) },
          { label: 'Prospect stimati', quantity: pv.quote.prospects ? `${fmt(pv.quote.prospects.min)}–${fmt(pv.quote.prospects.max)}` : 'non definiti', unit: '' },
          { label: 'Conversione relativa dello stand', quantity: pct(pv.quote.conversionRelative), unit: '' }, { label: 'Capienza prospect libera del CRM', quantity: fmt(pv.crm.free), unit: '' }]} warnings={pv.blocked} /> : null}
        {d.confirm.blocked.map((b) => <LockedAction key={b.message} label="Partecipazione alla fiera" kind="parameter" reason={b.message} />)}
        {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
      </div>} />
  );
}
export function FairButton() {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLButtonElement>(null);
  return <>
    <Button ref={ref} variant="secondary" onClick={() => setOpen(true)}>Fiere e stand</Button>
    {open ? <FairDialog onClose={() => setOpen(false)} returnFocusRef={ref} /> : null}
  </>;
}

// ------------------------------------------------------------------------------------------------ OE-083 / OE-084
interface Certs { season: number; plots: Array<{ plotId: string; label: string; district: string; ageAnnate: number;
  bio: { conversionAnnate: number; initialEur: number; annualEur: number; status: string; blocked: Block };
  dop: { reasons: string[]; minQ: number; minRep: number; productiveAnnate: number; lookbackAnnate: number; agriInitialEur: number; agriAnnualEur: number; requirementsMet: boolean; blocked: Block } }>;
  abstract: Array<{ name: string; activationEur: number; maintenanceEurAnnata: number; access: string; status: string; blocked: Block }>; rules: string[] }
const Head = ({ title, meta }: { title: string; meta: string }) => (
  <div className="oe-page-head"><div><h1>{title}</h1><p className="oe-meta">{meta}</p></div><Link to="/commerciale/catalogo">Torna al catalogo</Link></div>
);
export function BioDopPage() {
  const c = useApi<Certs>('/commercial/certifications');
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico le certificazioni" />;
  const d = c.data;
  return (
    <div className="oe-stack">
      <Head title="Certificazioni BIO e DOP" meta="Conversione, conformità e origine per appezzamento; blend esclusi dalla DOP. Certificazioni di gioco, non attestati reali." />
      {d.plots.length ? <>
        <Card title="BIO per appezzamento">
          <DataTable caption="Conversione e costi (registro commercial.certifications.bio)" rows={d.plots} rowId={(p) => p.plotId} columns={[
            { key: 'p', header: 'Appezzamento', render: (p) => `${p.label} · ${p.district}` }, { key: 'c', header: 'Conversione', align: 'right', render: (p) => `${p.bio.conversionAnnate} annate` },
            { key: 'i', header: 'Costo iniziale', align: 'right', render: (p) => <Money value={p.bio.initialEur.toFixed(2)} /> }, { key: 'a', header: 'Costo annuale', align: 'right', render: (p) => <Money value={p.bio.annualEur.toFixed(2)} /> },
            { key: 's', header: 'Stato', render: () => <StatusLabel state="locked" label="Non in conversione" /> }]} />
          <LockedAction label="Richiedi conversione BIO" kind="parameter" reason={d.plots[0]!.bio.blocked.message} />
        </Card>
        <Card title="DOP: requisiti">
          <DataTable caption={`Requisiti (Q ≥ ${d.plots[0]!.dop.minQ}, reputazione ≥ ${d.plots[0]!.dop.minRep}, ${d.plots[0]!.dop.productiveAnnate} annate produttive, storico qualità ${d.plots[0]!.dop.lookbackAnnate} annate)`} rows={d.plots} rowId={(p) => p.plotId} columns={[
            { key: 'p', header: 'Appezzamento', render: (p) => p.label }, { key: 'i', header: 'Costo iniziale', align: 'right', render: (p) => <Money value={p.dop.agriInitialEur.toFixed(2)} /> },
            { key: 'a', header: 'Costo annuale', align: 'right', render: (p) => <Money value={p.dop.agriAnnualEur.toFixed(2)} /> },
            { key: 'r', header: 'Requisiti mancanti', render: (p) => (p.dop.reasons.length ? p.dop.reasons.join(' · ') : 'nessuno') }]} />
          <LockedAction label="Richiedi certificazione DOP" kind="parameter" reason={d.plots[0]!.dop.blocked.message} />
        </Card>
      </> : <EmptyState title="Nessun appezzamento" kind="no_data" message="BIO e DOP si richiedono per appezzamento." />}
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
      <Link to="/commerciale/catalogo/certificazioni/commerciali">Certificazioni commerciali</Link>
    </div>
  );
}
export function AbstractCertsPage() {
  const c = useApi<Certs>('/commercial/certifications');
  if (c.error && !c.data) return <ErrorState message={c.error.message} onRetry={c.reload} />;
  if (!c.data) return <LoadingState label="Carico le certificazioni" />;
  const d = c.data;
  return (
    <div className="oe-stack">
      <Head title="Certificazioni commerciali" meta="Certificazioni astratte di gioco definite dal registro, separate da BIO e DOP: accesso a segmenti, costi di attivazione e mantenimento." />
      <Card title="Catalogo (registro commercial.certifications.abstract)">
        <DataTable caption="Certificazioni astratte" rows={d.abstract} rowId={(a) => a.name} columns={[
          { key: 'n', header: 'Certificazione', render: (a) => a.name }, { key: 'x', header: 'Accesso', render: (a) => a.access },
          { key: 'a', header: 'Attivazione', align: 'right', render: (a) => <Money value={a.activationEur.toFixed(2)} /> }, { key: 'm', header: 'Mantenimento per annata', align: 'right', render: (a) => <Money value={a.maintenanceEurAnnata.toFixed(2)} /> },
          { key: 's', header: 'Stato', render: () => <StatusLabel state="locked" label="Non attiva" /> }]} />
        {d.abstract.length ? <LockedAction label="Attiva certificazione" kind="not_implemented" reason={d.abstract[0]!.blocked.message} /> : null}
      </Card>
      {d.rules.map((r) => <p key={r} className="oe-meta">{r}</p>)}
      <Link to="/commerciale/catalogo/certificazioni/bio-dop">Certificazioni BIO e DOP</Link>
    </div>
  );
}
