import { useEffect, useState } from 'react';
import { Dialog, errorText } from '../components/Ui';
import {
  certificationApi, farmApi, industryApi, newIdempotencyKey, type CertificationDto, type CertificationQuoteDto, type CertScheme, type FacilityDto, type PlotDto,
} from '../lib/api';
import { formatDateTime, formatEuro } from '../lib/format';

const STATUS: Record<CertificationDto['status'], string> = {
  converting: 'In conversione', certified: 'Certificato', revoked: 'Revocata', lapsed: 'Decaduta',
};
const SCHEME: Record<CertScheme, string> = { bio: 'BIO', dop: 'DOP' };

const left = (n: number) => (n <= 0 ? 'dall’apertura della prossima' : n === 1 ? 'manca 1 annata' : `mancano ${n} annate`);

interface Target { scope: 'plot' | 'facility'; id: string; name: string; detail: string; cultivar: string | null; region: string | null }

/**
 * Certificazioni (§14, catalogo v3.0): BIO di appezzamenti e stabilimenti, DOP di appezzamenti con
 * cultivar del disciplinare regionale. Audit, conversione, mantenimento a ogni annata. Solo i lotti
 * di origine certificata, lavorati in stabilimenti certificati (BIO) o nella regione d'origine (DOP),
 * restano certificati; un trattamento non ammesso revoca il BIO.
 */
export function Certifications({ revision, timezone, seasonNo, onChanged }: { revision: number; timezone: string; seasonNo: number; onChanged: () => void }) {
  const [certs, setCerts] = useState<CertificationDto[] | null>(null);
  const [forbidden, setForbidden] = useState<string[]>([]);
  const [plots, setPlots] = useState<PlotDto[]>([]);
  const [facilities, setFacilities] = useState<FacilityDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [applying, setApplying] = useState<{ target: Target; scheme: CertScheme } | null>(null);
  const [disciplinari, setDisciplinari] = useState<Record<string, string[]>>({});

  useEffect(() => {
    certificationApi.list().then((r) => { setCerts(r.certifications); setForbidden(r.catalog.bio.forbiddenTreatments); setDisciplinari(r.catalog.dop.disciplinari); })
      .catch((e) => setError(errorText(e)));
    farmApi.plots().then((r) => setPlots(r.plots)).catch(() => setPlots([]));
    industryApi.facilities().then((r) => setFacilities(r.facilities)).catch(() => setFacilities([]));
  }, [revision]);

  if (!certs) return <div className="page"><p className="muted">{error ?? 'Caricamento…'}</p></div>;
  const active = (id: string, scheme: CertScheme) => certs.find((c) => c.targetId === id && c.scheme === scheme && (c.status === 'converting' || c.status === 'certified'));
  const targets: Target[] = [
    ...plots.map((p) => ({ scope: 'plot' as const, id: p.id, name: p.name, cultivar: p.orchard?.cultivarCode ?? null, region: p.regionCode,
      detail: `${Number(p.areaHa).toLocaleString('it-IT')} ha${p.orchard ? `, ${p.orchard.cultivarName}` : ', da impiantare'}` })),
    ...facilities.filter((f) => f.foodGrade).map((f) => ({ scope: 'facility' as const, id: f.id, name: f.name, detail: 'Stabilimento alimentare', cultivar: null, region: f.regionCode })),
  ];
  const dopAllowed = (t: Target) => t.scope === 'plot' && !!t.cultivar && !!t.region && (disciplinari[t.region] ?? []).includes(t.cultivar);
  const cell = (t: Target, scheme: CertScheme) => {
    const c = active(t.id, scheme);
    if (c) {
      return (
        <div className="cert-cell">
          <span className={`status ${c.status === 'certified' ? 'ok' : 'warn'} small`}>{STATUS[c.status]}</span>
          <span className="small num muted">{c.status === 'certified' ? `dall’annata ${c.certifiedFromSeason}` : `dall’annata ${c.certifiedFromSeason} (${left(c.certifiedFromSeason - seasonNo)})`}, mantenimento {formatEuro(c.maintenance, { cents: true })}</span>
          <button className="btn btn-quiet btn-small" onClick={async () => {
            try { await certificationApi.withdraw(c.id, newIdempotencyKey()); setNotice(`Rinuncia ${SCHEME[scheme]} registrata per ${t.name}.`); onChanged(); } catch (e) { setError(errorText(e)); }
          }}>Rinuncia</button>
        </div>
      );
    }
    if (scheme === 'dop' && t.scope === 'facility') return <span className="small muted">Solo appezzamenti</span>;
    if (scheme === 'dop' && !dopAllowed(t)) return <span className="small muted">{t.cultivar ? 'Cultivar fuori disciplinare' : 'Serve un uliveto'}</span>;
    return <button className="btn btn-small" onClick={() => setApplying({ target: t, scheme })}>Chiedi {SCHEME[scheme]}</button>;
  };
  const history = certs.filter((c) => c.status === 'revoked' || c.status === 'lapsed');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Certificazioni</h1>
          <p>Il biologico si ottiene con una conversione di più annate e si mantiene pagando l’audit a ogni annata; un lotto resta BIO solo se nasce su un appezzamento certificato e passa soltanto da stabilimenti certificati. La DOP vale per gli uliveti con una cultivar del disciplinare della regione e per i lotti trasformati nella regione d’origine.</p>
        </div>
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}

      <section className="panel">
        <h2>Appezzamenti e stabilimenti</h2>
        {targets.length === 0 && <p className="muted">Compra un terreno o costruisci uno stabilimento alimentare per chiedere la certificazione.</p>}
        <table >
          <thead><tr><th>Dove</th><th>BIO</th><th>DOP</th></tr></thead>
          <tbody>
            {targets.map((t) => (
              <tr key={t.id}>
                <td><b>{t.name}</b><br /><span className="small muted">{t.detail}</span></td>
                <td>{cell(t, 'bio')}</td>
                <td>{cell(t, 'dop')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted">Sugli appezzamenti certificati o in conversione non sono ammessi: {forbidden.map((f) => (f === 'systemic_fungicide' ? 'antifungino sistemico' : f)).join(', ')}. Usarlo revoca la certificazione.</p>
      </section>

      {history.length > 0 && (
        <section className="panel">
          <h2>Storico</h2>
          <ul className="plain">
            {history.map((c) => <li key={c.id} className="small">{c.targetName}, {SCHEME[c.scheme as CertScheme] ?? c.scheme}: {STATUS[c.status].toLowerCase()} il {c.endedAt ? formatDateTime(c.endedAt, timezone) : '—'}{c.reason ? `, ${c.reason.toLowerCase()}` : ''}</li>)}
          </ul>
        </section>
      )}

      {applying && <ApplyDialog target={applying.target} scheme={applying.scheme} onClose={() => setApplying(null)} onDone={(m) => { setApplying(null); setNotice(m); onChanged(); }} />}
    </div>
  );
}

function ApplyDialog({ target, scheme, onClose, onDone }: { target: Target; scheme: CertScheme; onClose: () => void; onDone: (m: string) => void }) {
  const [quote, setQuote] = useState<CertificationQuoteDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newIdempotencyKey);
  useEffect(() => { certificationApi.quote({ scope: target.scope, targetId: target.id, scheme }).then(setQuote).catch((e) => setError(errorText(e))); }, [target, scheme]);
  return (
    <Dialog title={`Certificazione ${SCHEME[scheme]} — ${target.name}`} onClose={() => !busy && onClose()} footer={
      <><button className="btn btn-quiet" onClick={onClose} disabled={busy}>Annulla</button>
        <button className="btn" disabled={!quote || busy} onClick={async () => {
          setBusy(true); setError(null);
          try {
            const r = await certificationApi.apply({ scope: target.scope, targetId: target.id, scheme }, key);
            onDone(`Conversione ${SCHEME[scheme]} avviata per ${target.name}: audit ${formatEuro(r.cost, { cents: true })}, certificato dall’annata ${r.certifiedFromSeason}.`);
          } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
        }}>{busy ? 'Invio…' : 'Paga l’audit e avvia'}</button></>
    }>
      {quote && (
        <dl className="kv">
          <dt>Audit iniziale (subito)</dt><dd className="num">{formatEuro(quote.application, { cents: true })}</dd>
          <dt>Conversione</dt><dd className="num">{quote.conversionSeasons} {quote.conversionSeasons === 1 ? 'annata' : 'annate'}</dd>
          <dt>Mantenimento a ogni annata</dt><dd className="num">{formatEuro(quote.maintenance, { cents: true })}</dd>
        </dl>
      )}
      <p className="hint">Durante la conversione il raccolto e i lavorati non sono {SCHEME[scheme]}. Se all’apertura di un’annata la cassa non copre il mantenimento, la certificazione decade.</p>
      {error && <div className="error-box" role="alert">{error}</div>}
    </Dialog>
  );
}
