import { CapacityMeter, DataTable, EmptyState, ErrorState, LoadingState, StatusLabel } from '../../../ui/components';
import { Banner, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { Link } from '../../../routes/router';
import { useApi } from '../../session';

/** M13 P3 — Assistente industriale essenziale (UX-B07-01). Solo informativo: ogni voce rimanda all’azione già disponibile. */
interface Tank { locationId: string; ord: number; cultivar: string | null; calibre: string | null; status: string; state: string; kg: number; capacityKg: number; freeKg: number; readyForCampaign: boolean; maturing: boolean; mature: boolean; hasFresh: boolean; lossPoints: number | null }
interface SiteA { siteId: string; districtId: string; seasonNo: number; horizonH: number; waiting: Array<{ lotId: string; category: string; cultivar: string | null; kg: number; q: number; risk: { nowQ: number; inHorizonQ: number; lossPoints: number } | null }>; tanks: Tank[];
  families: Array<{ family: string; machines: number; ratePerRealH: number; backlogKg: number; backlogRealH: number | null }>; jobs: Array<{ id: string; kind: string; kg: number; status: string; endAt: string | null; blockedReason: string | null }>; completedJobs: number;
  warehouse: { capacity: number; occupied: number; reserved: number; free: number }; blocks: string[]; economicLoss: { reason: string } }
const n = (v: number, d = 0) => formatDecimal(v.toFixed(d));
const utc = (iso: string | null) => (iso ? new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');

export function IndustrialAssistant() {
  const a = useApi<{ sites: SiteA[] }>('/industry/assistant');
  if (a.error && !a.data) return <ErrorState message={a.error.message} onRetry={a.reload} />;
  if (!a.data) return <LoadingState label="Carico l’assistente industriale" />;
  if (!a.data.sites.length) return null;
  return (
    <div className="oe-stack" data-testid="industrial-assistant">
      {a.data.sites.map((s) => {
        const ready = s.tanks.filter((t) => t.readyForCampaign); const maturing = s.tanks.filter((t) => t.maturing); const mature = s.tanks.filter((t) => t.mature);
        const loss = ready.map((t) => t.lossPoints ?? 0); const maxLoss = loss.length ? Math.max(...loss) : 0;
        return (
          <Card key={s.siteId} title={`Assistente industriale — ${s.districtId}`}>
            <div className="oe-stack">
              <p className="oe-meta">Suggerisce soltanto: nessuna lavorazione parte da sola. Annata {s.seasonNo}. Decadimento proiettato a {s.horizonH} h con la formula esistente.</p>
              {s.blocks.length ? <Banner tone="warning" title="Cause dei blocchi">{s.blocks.map((b) => <div key={b}>{b}</div>)}</Banner> : <Banner tone="success">Nessun blocco attivo in questa sede.</Banner>}
              {ready.length ? <Banner tone="warning" title={`Vasche pronte per la campagna: ${ready.length}`}>
                {ready.map((t) => <div key={t.locationId}>Vasca {t.ord}: {t.cultivar ?? '—'} {t.calibre ?? ''} · {n(t.kg)} kg crivellate in attesa{t.lossPoints !== null ? ` · rischio: −${n(t.lossPoints, 1)} punti di qualità entro ${s.horizonH} h` : ''}</div>)}
                {maxLoss > 0 ? <div>{s.economicLoss.reason}</div> : null}
                <div><Link to={`/stabilimenti/${s.siteId}/silos`}>Avvia la campagna dai silos</Link></div></Banner> : null}
              <DataTable caption="Lotti in attesa di lavorazione (coda d’ingresso)" rows={s.waiting} rowId={(w) => w.lotId} emptyMessage="Nessun lotto in coda" state={s.waiting.length ? 'ready' : 'empty'} columns={[
                { key: 'c', header: 'Lotto', render: (w) => `Olive ${w.category}${w.cultivar ? ` · ${w.cultivar}` : ''}` }, { key: 'k', header: 'Quantità', align: 'right', render: (w) => `${n(w.kg)} kg` },
                { key: 'q', header: 'Qualità ora', align: 'right', render: (w) => n(w.q, 1) },
                { key: 'r', header: `Rischio (${s.horizonH} h)`, render: (w) => (w.risk ? (w.risk.lossPoints >= 1 ? <StatusLabel state="locked" label={`−${n(w.risk.lossPoints, 1)} punti → ${n(w.risk.inHorizonQ, 1)}`} /> : <StatusLabel state="ready" label="trascurabile" />) : 'n.d.') }]} />
              <DataTable caption="Capacità produttiva" rows={s.families} rowId={(f) => f.family} columns={[
                { key: 'f', header: 'Linea', render: (f) => (f.family === 'CR' ? 'Crivellatura (mensa)' : 'Frangitura (olio)') }, { key: 'm', header: 'Macchine', align: 'right', render: (f) => String(f.machines) },
                { key: 'r', header: 'Capacità', align: 'right', render: (f) => (f.machines ? `${n(f.ratePerRealH)} kg/h reale` : 'nessuna') }, { key: 'b', header: 'In coda', align: 'right', render: (f) => `${n(f.backlogKg)} kg${f.backlogRealH ? ` · ${n(f.backlogRealH, 1)} h` : ''}` }]} />
              {s.jobs.length ? <DataTable caption="Lavorazioni in corso o in attesa" rows={s.jobs} rowId={(j) => j.id} columns={[
                { key: 'k', header: 'Lavoro', render: (j) => `${j.kind.toUpperCase()} · ${n(j.kg)} kg` }, { key: 's', header: 'Stato', render: (j) => (j.blockedReason ? <StatusLabel state="locked" label="Bloccato" reason={j.blockedReason} /> : <StatusLabel state="running" label={j.status} />) }, { key: 'e', header: 'Fine prevista', render: (j) => utc(j.endAt) }]} /> : null}
              <DataTable caption="Vasche e maturazioni" rows={s.tanks} rowId={(t) => t.locationId} emptyMessage="Nessuna vasca" state={s.tanks.length ? 'ready' : 'empty'} columns={[
                { key: 'o', header: 'Vasca', render: (t) => `#${t.ord}${t.cultivar ? ` · ${t.cultivar} ${t.calibre ?? ''}` : ''}` }, { key: 'st', header: 'Stato', render: (t) => t.state },
                { key: 'sp', header: 'Spazio libero', align: 'right', render: (t) => `${n(t.freeKg)} / ${n(t.capacityKg)} kg` },
                { key: 'x', header: 'Prossima azione', render: (t) => (t.mature ? <Link to="/magazzino">Maturo: in fusto, Californiana o confezione dal magazzino</Link> : t.readyForCampaign ? <Link to={`/stabilimenti/${s.siteId}/silos`}>Avvia campagna</Link> : t.maturing ? 'In maturazione: attendi' : '—') }]} />
              {mature.length ? <p className="oe-meta">Vasche mature pronte all’uso: {mature.length}. Destinazioni compatibili: fusti (PK04), Californiana, confezionamento dal Magazzino.</p> : null}
              {maturing.length ? <p className="oe-meta">Maturazioni in corso: {maturing.length}.</p> : null}
              <CapacityMeter total={s.warehouse.capacity} occupied={s.warehouse.occupied} reservedAdditional={s.warehouse.reserved} unit="posti pallet" scope="Spazio nel magazzino" />
              {s.completedJobs ? <p className="oe-meta">Lavorazioni concluse di recente: {s.completedJobs}.</p> : null}
            </div>
          </Card>);
      })}
    </div>
  );
}
