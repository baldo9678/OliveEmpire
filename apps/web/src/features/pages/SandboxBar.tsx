import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog, FormField } from '../../ui/components';
import { formatDateTimeUtc } from '../../ui/format';
import { Banner, Button } from '../../ui/primitives';
import { get, post } from '../api';
import { WORLD_ADVANCED } from '../session';

/**
 * M12-A02 — Pannello temporale dell'alpha sandbox. Compare solo se il server è il sandbox locale (`GET /sandbox`
 * risponde); nell'API ordinaria la rotta non esiste e il pannello non viene mostrato.
 */
type Step = 'next_event' | 'hour' | 'day' | 'phase' | 'season';
interface SandboxState {
  sandbox: true; world: string; worlds: Array<{ name: string; createdAt: string; now: string | null; active: boolean }>;
  now: string; season: number; climate?: string; npcMarket?: boolean; elapsedH: number; seasonRealH: number; nextEvent: { type: string; at: string } | null;
  targets: Record<Step, { at: string; label: string } | null>; speeds: number[]; speed: number | null; paused: boolean; busy: boolean;
  run: { target: string; current: string; events: number } | null;
  last: { label: string; to: string; events: number; seconds: number; dead: number; error: string | null } | null;
}
const STEPS: Array<[Step, string]> = [['next_event', 'Prossimo evento'], ['hour', '+1 ora'], ['day', '+24 ore'], ['phase', 'Prossima fase'], ['season', 'Prossima annata']];
const advanced = () => window.dispatchEvent(new Event(WORLD_ADVANCED));

export function SandboxBar() {
  const [s, setS] = useState<SandboxState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dlg, setDlg] = useState<null | { resume: boolean }>(null);
  const [name, setName] = useState(''); const [confirm, setConfirm] = useState('');
  const lastRefresh = useRef(0); const wasBusy = useRef(false);
  const load = () => get<SandboxState>('/sandbox').then((x) => { setS(x); return x; }).catch(() => { setS(null); return null; });
  useEffect(() => { void load(); }, []);
  // Durante un avanzamento segue lo stato; alla fine (o ogni 5 s in velocità) chiede alle pagine di ricaricare.
  useEffect(() => {
    if (!s || (!s.busy && s.paused)) return;
    const t = setInterval(() => void load().then((x) => {
      if (!x) return;
      const done = wasBusy.current && !x.busy; wasBusy.current = x.busy;
      if (done || (!x.paused && Date.now() - lastRefresh.current > 5000)) { lastRefresh.current = Date.now(); advanced(); }
    }), 1000);
    return () => clearInterval(t);
  }, [s?.busy, s?.paused]);
  if (!s) return null;
  const act = async (path: string, body: unknown) => {
    setErr(null);
    try { const x = await post<SandboxState>(path, body); setS(x); wasBusy.current = x.busy; if (!x.busy) advanced(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Operazione non riuscita'); }
  };
  const switchWorld = async () => {
    setErr(null);
    try { await post('/sandbox/world', { name, confirm, resume: dlg?.resume ?? false }); setDlg(null); setTimeout(() => window.location.assign('/dashboard'), 4000); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Operazione non riuscita'); }
  };
  const busy = s.busy || !s.paused;
  return (
    <section className="oe-card rv-time" aria-label="Pannello temporale dell'alpha sandbox">
      <div className="oe-row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <strong>{s.busy?"Avanzamento":s.paused?"In pausa":s.speed?s.speed+"×":"In corso"} · {s.world}</strong>
        <span className="oe-meta">{formatDateTimeUtc(s.now)} · annata {s.season}, ora {s.elapsedH.toLocaleString('it-IT')} di {s.seasonRealH}
</span>
      </div>
      <div className="oe-row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {s.paused ? null : <Button variant="secondary" onClick={() => void act('/sandbox/pause', {})}>Pausa</Button>}
        {STEPS.map(([k, l]) => <Button key={k} variant="secondary" {...(busy ? { disabledReason: 'Avanzamento in corso o velocità attiva' } : !s.targets[k] ? { disabledReason: 'Nessun evento in coda' } : {})}
          onClick={() => void act('/sandbox/advance', { step: k })}>{l}</Button>)}
        {s.speeds.map((v) => <Button key={v} variant={s.speed === v ? 'primary' : 'tertiary'} {...(s.busy && s.paused ? { disabledReason: 'Avanzamento in corso' } : {})} onClick={() => void act('/sandbox/play', { speed: v })}>{v}×</Button>)}
      </div>
      <details><summary>Partite e dettagli simulazione</summary><div className="oe-row" style={{flexWrap:"wrap"}}>
        <Button variant="tertiary" {...(busy ? { disabledReason: 'Metti in pausa' } : {})} onClick={() => { setName(''); setConfirm(''); setDlg({ resume: false }); }}>Nuova partita</Button>
        {s.worlds.length > 1 ? <Button variant="tertiary" {...(busy ? { disabledReason: 'Metti in pausa' } : {})} onClick={() => { setName(s.worlds.find((x) => !x.active)?.name ?? ''); setConfirm(''); setDlg({ resume: true }); }}>Riprendi partita</Button> : null}
      </div>
      <p className="oe-meta">{s.nextEvent ? `Prossimo evento · ${s.nextEvent.type} · ${formatDateTimeUtc(s.nextEvent.at)}` : "Nessun evento in coda"}</p>
      {s.climate === 'synthetic_test' ? <p className="oe-meta" role="note"><strong>Clima SINTETICO DI TEST</strong> (approvato solo per l’alpha privata; P0-01 aperto per il multiplayer){s.npcMarket ? ' · mercato NPC sperimentale attivo (Mercato)' : ''}.</p> : null}
      </details>
      {s.run ? <p className="oe-meta" role="status">Avanzamento verso {formatDateTimeUtc(s.run.target)}: {formatDateTimeUtc(s.run.current)}, {s.run.events} eventi elaborati</p>
        : s.last ? <p className="oe-meta" role="status">Ultimo avanzamento ({s.last.label}): {s.last.events} eventi in {s.last.seconds} s{s.last.dead ? `, ${s.last.dead} falliti` : ''}</p> : null}
      {s.last?.error ? <Banner tone="danger" role="alert">{s.last.error}</Banner> : null}
      {err ? <Banner tone="danger" role="alert">{err}</Banner> : null}
      <ConfirmDialog open={!!dlg} title={dlg?.resume ? 'Riprendere una partita salvata?' : 'Iniziare una nuova partita?'} destructive={!dlg?.resume}
        summary={<div className="oe-stack">
          {dlg?.resume ? <p>Partite salvate: {s.worlds.filter((x) => !x.active).map((x) => x.name).join(', ')}.</p> : <p>Si crea un mondo nuovo con le condizioni starter ufficiali. La partita attuale resta salvata e riprendibile.</p>}
          <FormField label="Nome del mondo" value={name} onChange={setName} />
          <FormField label={`Scrivi ${dlg?.resume ? 'RIPRENDI' : 'NUOVA PARTITA'} per confermare`} value={confirm} onChange={setConfirm} />
        </div>}
        consequences="Il server si riavvia sul mondo scelto (qualche secondo)." confirmLabel={dlg?.resume ? 'Riprendi' : 'Crea il mondo'}
        onCancel={() => setDlg(null)} onConfirm={() => void switchWorld()} />
    </section>
  );
}
