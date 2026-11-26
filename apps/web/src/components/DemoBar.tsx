import type { WorldStateDto } from '@olive/shared';
import { useState } from 'react';
import { demoApi } from '../lib/api';
import { errorText } from './Ui';

const DAY = 86_400_000;
const PHASES = ['Riposo vegetativo', 'Ripresa vegetativa', 'Fioritura/allegagione', 'Crescita', 'Maturazione', 'Raccolta principale', 'Fine annata'];

/**
 * Demo a turni: il tempo di gioco è fermo e avanza solo da qui. Il server elabora in ordine
 * tutti gli eventi fino al nuovo istante (lavorazioni, meteo, prezzi, NPC, commesse, chiusure).
 */
export function DemoBar({ world, timezone, premium, onAdvanced }: {
  world: WorldStateDto; timezone: string; premium: boolean; onAdvanced: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const now = new Date(world.clock.serverNow).getTime();
  const start = new Date(world.clock.seasonStartsAt).getTime();
  const end = new Date(world.clock.seasonEndsAt).getTime();
  const day = Math.min(6, Math.floor((now - start) / DAY));
  const nextPhase = start + (day + 1) * DAY;
  const fmt = (t: number) => new Intl.DateTimeFormat('it-IT', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(t);

  const advance = async (label: string, body: { minutes?: number; until?: string }) => {
    setBusy(label); setError(null);
    try {
      const r = await demoApi.advance(body);
      const hours = (new Date(r.now).getTime() - new Date(r.from).getTime()) / 3_600_000;
      setResult(`Avanzato di ${hours.toLocaleString('it-IT', { maximumFractionDigits: 1 })} h: ${r.events.toLocaleString('it-IT')} eventi elaborati in ${r.seconds.toLocaleString('it-IT')} s.`);
      onAdvanced();
    } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const steps: Array<{ label: string; body: { minutes?: number; until?: string } }> = [
    { label: '+20 min', body: { minutes: 20 } },
    { label: '+1 ora', body: { minutes: 60 } },
    { label: '+6 ore', body: { minutes: 360 } },
    ...(day < 6 ? [{ label: `Vai a ${PHASES[day + 1]!.toLowerCase()}`, body: { until: new Date(nextPhase).toISOString() } }] : []),
    { label: 'Nuova annata', body: { until: new Date(end + 60_000).toISOString() } },
  ];

  return (
    <section className="demo-bar" aria-label="Controllo del tempo della demo">
      <div className="demo-time">
        <span className="demo-tag">Demo a turni</span>
        <b className="num">{fmt(now)}</b>
        <span className="small">Annata {world.clock.seasonNo}, {PHASES[day]}. Il tempo è fermo finché non avanzi.</span>
      </div>
      <div className="demo-steps" role="group" aria-label="Avanza il tempo di gioco">
        {steps.map((s) => (
          <button key={s.label} className="btn btn-small" disabled={!!busy} onClick={() => advance(s.label, s.body)}>{busy === s.label ? 'Simulo…' : s.label}</button>
        ))}
      </div>
      <div className="demo-side">
        <label className="small"><input type="checkbox" checked={premium} disabled={!!busy} onChange={async (e) => {
          try { await demoApi.premium(e.target.checked); onAdvanced(); } catch (err) { setError(errorText(err)); }
        }} /> Premium (calendario)</label>
        <button className="btn btn-quiet btn-small" aria-expanded={guide} onClick={() => setGuide((g) => !g)}>{guide ? 'Chiudi guida' : 'Come provare'}</button>
      </div>
      {(busy || result || error) && (
        <p className={`demo-status small ${error ? 'bad' : ''}`} role="status">
          {busy ? 'Il mondo avanza: lavorazioni, meteo, prezzi, NPC e commesse si aggiornano in ordine…' : error ?? result}
        </p>
      )}
      {guide && (
        <ol className="demo-guide small">
          <li>Lunedì (riposo vegetativo): in Terreni compra un uliveto adulto. In Agricoltura pota e concima; guarda la previsione di raccolto.</li>
          <li>Martedì–giovedì: trattamenti contro malattie e mosca, irrigazione se manca acqua. Avanza a «maturazione».</li>
          <li>Venerdì–sabato: raccogli per mensa o per olio; ogni 20 minuti di gioco il prodotto arriva nei cassoni. Crivella le olive da mensa e vendi i calibri al Mercato agricolo.</li>
          <li>In Industria costruisci uno stabilimento (pronto in 48 h di gioco), installa le macchine, molisci o trasforma, poi imbottiglia o invasetta.</li>
          <li>In Marketing crea marchio e referenza; in Commesse accetta un ordine e consegnalo prima della scadenza.</li>
          <li>Premi «Nuova annata»: chiusura con ammortamenti, costi strutturali e imposta. In Finanza trovi rendiconti, credito e costi amministrativi.</li>
        </ol>
      )}
    </section>
  );
}
