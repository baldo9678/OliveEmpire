import { useEffect, useState } from 'react';
import { errorText } from '../components/Ui';
import { farmApi, newIdempotencyKey, type OperationDto } from '../lib/api';
import { CATEGORY_SHORT, STATUS_LABELS, TASK_LABELS, formatDateTime, formatEuro, formatKg, formatQty } from '../lib/format';
import { FIELD_TASKS, WorkIcon } from '../components/WorkIcon';

const BATCH = ['debittering', 'fermentation', 'container_cleaning'];
const FARM = FIELD_TASKS as readonly string[];
const BLOCKED: Record<string, string> = {
  NO_CAPACITY: 'Spazio esaurito a destinazione (cassoni, magazzino o silos pieni): libera spazio, poi riprendi.',
  NO_STOCK: 'Input esaurito: manca materia prima o packaging. Riforniscilo, poi riprendi.',
};

/**
 * Centro operativo (§22): avanzamento reale dal server, prossimo tick, output, costi maturati,
 * motivi di blocco. Nessuna fase successiva parte da sola per l'account base.
 */
export function Operations({ revision, timezone, serverNow, onChanged }: { revision: number; timezone: string; serverNow: number; onChanged: () => void }) {
  const [ops, setOps] = useState<OperationDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    farmApi.operations().then((r) => { setOps(r.operations); setError(null); }).catch(() => setError('Impossibile caricare le operazioni.'));
  }, [revision]);

  async function act(op: OperationDto, kind: 'stop' | 'resume') {
    setBusy(op.id);
    try { await (kind === 'stop' ? farmApi.stop(op.id, newIdempotencyKey()) : farmApi.resume(op.id, newIdempotencyKey())); onChanged(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  }

  if (!ops) return <div className="page"><p className="muted">Caricamento operazioni…</p></div>;
  const active = ops.filter((o) => ['running', 'blocked', 'paused', 'queued'].includes(o.status));
  const past = ops.filter((o) => !active.includes(o));
  const qty = (o: OperationDto, v: string) => formatQty(v, o.unit, 1);

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Centro operativo</h1><p>Avanzamento ogni 20 minuti, anche a browser chiuso. Gli importi sono quelli effettivamente maturati.</p></div>
      </div>
      {error && <div className="error-box" role="alert">{error}</div>}
      {active.length === 0 && <div className="panel"><b>Nessuna operazione attiva</b><p className="muted small">Avvia una lavorazione dalla scheda di un appezzamento in Agricoltura, dal Magazzino o da Industria.</p></div>}
      {([['field', 'In campagna', 'Lavorazioni sul terreno: cambiano i parametri degli uliveti e portano le olive nei cassoni.'],
         ['plant', 'In azienda', 'Lavorazioni negli stabilimenti: trasformano, confezionano e spostano i lotti.']] as const).map(([group, title, sub]) => {
        const list = active.filter((o) => (group === 'field') === FARM.includes(o.type));
        if (list.length === 0) return null;
        return (
          <section key={group} className="op-group" aria-labelledby={`og-${group}`}>
            <h2 id={`og-${group}`} className="op-group-title">{title} <span className="muted small">{sub}</span></h2>
            <div className="op-list">
        {list.map((o) => {
          const pct = (Number(o.processed) / Number(o.authorized)) * 100;
          const next = o.nextTickAt ? Math.max(0, new Date(o.nextTickAt).getTime() - serverNow) : null;
          return (
            <article key={o.id} className="op-card" data-status={o.status}>
              <header>
                <h2><WorkIcon code={o.type} size={20} /> {TASK_LABELS[o.type] ?? o.type}{o.plotName ? `${FARM.includes(o.type) ? ' su ' : ', '}${o.plotName}` : ''}</h2>
                <span className={`status ${o.status === 'blocked' ? 'bad' : 'ok'}`}>{STATUS_LABELS[o.status]}</span>
              </header>
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Avanzamento">
                <span style={{ width: `${Math.min(100, pct)}%` }} />
              </div>
              <dl className="kv">
                <dt>Lavorato</dt><dd className="num">{qty(o, o.processed)} di {qty(o, o.authorized)}</dd>
                <dt>Costo maturato</dt><dd className="num">{formatEuro(o.costAccrued, { cents: true })} di {formatEuro(o.costEstimate, { cents: true })}</dd>
                <dt>Fine stimata</dt><dd className="num">{formatDateTime(o.expectedEndAt, timezone)}</dd>
                {next !== null && <><dt>Prossimo aggiornamento</dt><dd className="num">tra {Math.floor(next / 60000)} min {Math.floor((next % 60000) / 1000).toString().padStart(2, '0')} s</dd></>}
              </dl>
              {o.lastOutputs.length > 0 && o.type === 'harvest' && (
                <p className="small">Ultimo tick: {o.lastOutputs.map((x) => `${CATEGORY_SHORT[String(x.category)] ?? x.category} ${formatKg(Number(x.kg), 1)}`).join(', ')}</p>
              )}
              {BATCH.includes(o.type) && o.status === 'running' && <p className="small muted">Ciclo in vasca: l’output esce tutto a fine ciclo e non si può interrompere.</p>}
              {o.status === 'blocked' && <div className="error-box small">{BLOCKED[o.blockedReason ?? ''] ?? o.blockedReason}</div>}
              <div className="row-actions">
                {o.status === 'blocked' && <button className="btn btn-small" disabled={busy === o.id} onClick={() => act(o, 'resume')}>Riprendi</button>}
                {!BATCH.includes(o.type) && <button className="btn btn-quiet btn-small" disabled={busy === o.id} onClick={() => act(o, 'stop')}>Interrompi</button>}
              </div>
            </article>
          );
        })}
            </div>
          </section>
        );
      })}
      {past.length > 0 && (
        <section aria-labelledby="past-h" style={{ display: 'grid', gap: '0.75rem' }}>
          <h2 id="past-h">Concluse</h2>
          <div className="table-wrap">
            <table>
              <thead><tr><th scope="col">Lavorazione</th><th scope="col">Dove</th><th scope="col">Sede</th><th scope="col">Esito</th><th scope="col" className="r">Quantità</th><th scope="col" className="r">Costo</th><th scope="col">Fine</th></tr></thead>
              <tbody>
                {past.map((o) => (
                  <tr key={o.id}><td><span className="op-name"><WorkIcon code={o.type} size={16} /> {TASK_LABELS[o.type] ?? o.type}</span></td>
                    <td>{FARM.includes(o.type) ? 'In campagna' : 'In azienda'}</td><td>{o.plotName ?? '—'}</td><td>{STATUS_LABELS[o.status]}</td>
                    <td className="r num">{qty(o, o.processed)}</td><td className="r num">{formatEuro(o.costAccrued, { cents: true })}</td>
                    <td className="num">{o.endedAt ? formatDateTime(o.endedAt, timezone) : ''}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
