import { useEffect, useState } from 'react';
import { encyclopediaApi, guideApi, tutorialApi, type EncyclopediaEntry, type GuideItem, type TutorialLesson, type TutorialStatus } from '../lib/api';
import { errorText } from './Ui';

/**
 * v3.5.1 §11 — tutorial nel motore reale, in un mondo isolato: la barra resta in testa all'area di lavoro
 * finché si è nel sandbox, con il tempo del tutorial, l'avanzamento con lo scheduler reale e la lezione
 * corrente in quattro blocchi. Nessuna ricompensa economica, nessun effetto sul mondo pubblico.
 */
/**
 * Dove si trova il controllo di ogni lezione (chiave `highlight` delle definizioni): attributi data-tutorial
 * dove servono, altrimenti le sezioni etichettate delle schermate. Se il controllo non c'è ancora (per esempio
 * il packaging compare solo con una linea che lo usa) resta la spiegazione testuale.
 */
const ANCHORS: Record<string, string[]> = {
  'land-quote': ['[role="tablist"][aria-label="Tipo di offerta"]'],
  'orchard-folder': ['[aria-label="Appezzamenti"]', '.panel'],
  'season-band': ['.season'],
  'lot-sell': ['.page table'],
  'season-close': ['[aria-labelledby="ce-h"]', '.page .panel'],
  'build-panel': ['.build-panel'],
  'farmer-booking': ['[aria-labelledby="conv-h"]'],
  'cash-forecast': ['[aria-labelledby="fc-h"]'],
  silo: ['.flowbar', '.plant-view'],
  blend: ['.flowbar'],
  'production-order': ['[aria-labelledby="orders-h"]'],
  statements: ['[aria-labelledby="ce-h"]'],
  packaging: ['[data-tutorial="packaging"]'],
  'warehouse-filters': ['.page table'],
  calendar: ['[aria-labelledby="up-h"]'],
  contracts: ['.page table'],
  'contract-accept': ['.page table'],
};
const anchorsFor = (key: string) => key.startsWith('farm-task:') ? [`[data-tutorial="${key}"]`, '.task-box']
  : key.startsWith('process:') ? ['.flowbar', '[aria-labelledby="orders-h"]'] : ANCHORS[key] ?? [];
function pointTo(key: string): boolean {
  for (const sel of anchorsFor(key)) {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) continue;
    el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    el.classList.add('tutorial-highlight');
    window.setTimeout(() => el.classList.remove('tutorial-highlight'), 4000);
    return true;
  }
  return false;
}

const DAYS = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];

export function TutorialHub({ status, onStart, onResume, busy }: {
  status: TutorialStatus; busy: boolean; onStart: (path: string, restart: boolean) => void; onResume: () => void;
}) {
  return (
    <div className="page">
      <div className="page-head"><div><h1>Tutorial</h1>
        <p>Prova ogni filiera in un mondo didattico tutto tuo: stesso motore e stesse schermate del gioco, ma con un orologio che avanzi tu. Niente di quello che fai qui tocca la tua azienda, i mercati o le classifiche del mondo pubblico, e niente viene regalato.</p></div></div>
      {status.session && (
        <div className="notice" role="status">Hai un tutorial in corso: percorso {status.session.pathName}.{' '}
          <button className="btn btn-small" onClick={onResume}>Riprendi</button></div>
      )}
      <div className="tutorial-paths">
        {status.paths.map((p) => (
          <section key={p.code} className="panel" aria-labelledby={`tp-${p.code}`}>
            <h2 id={`tp-${p.code}`}>{p.name}</h2>
            <p className="small">{p.summary}</p>
            <p className="small muted">{p.done} di {p.lessons} lezioni completate o saltate</p>
            <div className="progress" aria-hidden="true"><span style={{ width: `${(p.done / Math.max(1, p.lessons)) * 100}%` }} /></div>
            <div className="inline-action">
              <button className="btn" disabled={busy} onClick={() => onStart(p.code, false)}>{p.done > 0 ? 'Nuovo sandbox' : 'Inizia'}</button>
              {p.done > 0 && <button className="btn btn-quiet btn-small" disabled={busy} onClick={() => onStart(p.code, true)}>Ripeti da capo</button>}
            </div>
            <ol className="small lesson-list">{status.lessons.filter((l) => l.path === p.code).map((l) => (
              <li key={l.id}><span className={`status ${l.status === 'completed' ? 'ok' : ''}`}>{l.status === 'completed' ? '✓' : l.status === 'skipped' ? '–' : '○'}</span> {l.title}</li>
            ))}</ol>
          </section>
        ))}
      </div>
      <p className="hint">Il tutorial è facoltativo: puoi saltarlo, riprenderlo o ripeterlo quando vuoi. Ogni sessione dura 14 giorni reali; i numeri delle lezioni vengono dal catalogo del gioco (versione {status.version}).</p>
    </div>
  );
}

export function TutorialBar({ status, timezone, onNavigate, onChanged, onExit }: {
  status: TutorialStatus; timezone: string; onNavigate: (screen: string) => void; onChanged: () => void; onExit: () => void;
}) {
  const s = status.session!;
  const lessons = status.lessons.filter((l) => l.path === s.path);
  const firstOpen = lessons.findIndex((l) => l.status === 'pending');
  const [idx, setIdx] = useState(firstOpen >= 0 ? firstOpen : 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const [showCalc, setShowCalc] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => { if (firstOpen >= 0 && lessons[idx]?.status !== 'pending') setIdx(firstOpen); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const l: TutorialLesson | undefined = lessons[idx];
  useEffect(() => { setShowCalc(false); setHint(null); }, [idx]);
  const showWhere = (lesson: TutorialLesson) => {
    onNavigate(lesson.screen);
    setOpen(false); // la barra compatta lascia visibile il controllo evidenziato
    window.setTimeout(() => {
      setHint(pointTo(lesson.highlight) ? null : `Il controllo non è ancora visibile in questa schermata. ${lesson.blocks.how}`);
    }, 700);
  };
  const when = (iso: string) => new Intl.DateTimeFormat('it-IT', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const run = async (label: string, fn: () => Promise<unknown>, after?: (r: unknown) => void) => {
    setBusy(label); setError(null); setMsg(null);
    try { const r = await fn(); after?.(r); onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const advance = (label: string, body: { minutes?: number; mode?: 'next_event' | 'next_phase' }) =>
    run(label, () => tutorialApi.advance(body), (r) => {
      const x = r as { from: string; to: string; events: number };
      const h = (new Date(x.to).getTime() - new Date(x.from).getTime()) / 3_600_000;
      setMsg(`Tutorial avanzato di ${h.toLocaleString('it-IT', { maximumFractionDigits: 1 })} h di gioco (${x.events.toLocaleString('it-IT')} eventi del motore). Il mondo pubblico non cambia.`);
    });
  return (
    <section className="tutorial-bar" aria-label="Tutorial in corso">
      <div className="tb-head">
        <div>
          <b>Tutorial · {s.pathName}</b>
          <span className="small"> — mondo didattico isolato, annata {s.seasonNo}, {DAYS[Math.min(6, s.day)]} ore {when(s.virtualNow)} · il tempo del mondo pubblico non cambia</span>
        </div>
        <div className="tb-actions">
          <button className="btn btn-small" disabled={!!busy} onClick={() => advance('+1 h', { minutes: 60 })}>+1 h</button>
          <button className="btn btn-small" disabled={!!busy} onClick={() => advance('+6 h', { minutes: 360 })}>+6 h</button>
          <button className="btn btn-small" disabled={!!busy} onClick={() => advance('evento', { mode: 'next_event' })}>Avanza al prossimo evento</button>
          <button className="btn btn-small" disabled={!!busy} onClick={() => advance('fase', { mode: 'next_phase' })}>Fase successiva</button>
          <button className="btn btn-quiet btn-small" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? 'Nascondi lezione' : 'Mostra lezione'}</button>
          <button className="btn btn-quiet btn-small" onClick={onExit}>Torna al mondo pubblico</button>
        </div>
      </div>
      {hint && !open && <p className="small" role="status">{hint}</p>}
      {busy && <p className="small muted" role="status">Il motore sta elaborando ({busy})…</p>}
      {msg && <p className="small" role="status">{msg}</p>}
      {error && <div className="error-box" role="alert">{error}</div>}
      {open && l && (
        <div className="tb-lesson">
          <div className="tb-lesson-head">
            <span className="pill">{l.id}</span> <b>{l.title}</b>
            <span className={`status ${l.status === 'completed' ? 'ok' : ''}`}> {l.status === 'completed' ? 'completata' : l.status === 'skipped' ? 'saltata' : l.completion === 'commit' ? 'si completa con l’esito reale' : 'lezione di lettura'}</span>
          </div>
          <p className="small"><b>Obiettivo:</b> {l.objective}</p>
          <dl className="tb-blocks">
            <div><dt>A cosa serve</dt><dd>{l.blocks.purpose}</dd></div>
            <div><dt>Come si fa</dt><dd>{l.blocks.how}</dd></div>
            <div><dt>Quanto dura</dt><dd>{l.blocks.duration}</dd></div>
            <div><dt>Risultato e costo</dt><dd>{l.blocks.result}</dd></div>
          </dl>
          {hint && <p className="small" role="status">{hint}</p>}
          {showCalc && l.calc && (
            <div className="tb-calc">
              <p className="small"><b>{l.calc.title}</b></p>
              <table className="small"><tbody>{l.calc.rows.map((r) => (
                <tr key={r.label}><th scope="row">{r.label}</th><td className="r num">{r.value}</td><td className="muted">{r.formula}</td></tr>
              ))}</tbody></table>
              <p className="small muted">{l.calc.note} Valori dal catalogo in uso.</p>
            </div>
          )}
          <div className="inline-action">
            <button className="btn btn-small" onClick={() => onNavigate(l.screen)}>Prova nel tutorial</button>
            <button className="btn btn-quiet btn-small" onClick={() => showWhere(l)}>Mostra dove</button>
            {l.calc && <button className="btn btn-quiet btn-small" aria-expanded={showCalc} onClick={() => setShowCalc((c) => !c)}>{showCalc ? 'Nascondi calcolo' : 'Mostra calcolo'}</button>}
            {l.completion === 'observe' && l.status === 'pending' && <button className="btn btn-small" disabled={!!busy} onClick={() => run('avanti', () => tutorialApi.complete(l.id))}>Avanti</button>}
            {l.status === 'pending' && <button className="btn btn-quiet btn-small" disabled={!!busy} onClick={() => run('salta', () => tutorialApi.skip(l.id))}>Salta</button>}
            <span className="spacer" />
            <button className="btn btn-quiet btn-small" disabled={idx === 0} onClick={() => setIdx((i) => Math.max(0, i - 1))}>‹ Precedente</button>
            <span className="small muted">{idx + 1}/{lessons.length}</span>
            <button className="btn btn-quiet btn-small" disabled={idx >= lessons.length - 1} onClick={() => setIdx((i) => Math.min(lessons.length - 1, i + 1))}>Successiva ›</button>
          </div>
        </div>
      )}
    </section>
  );
}

/** §11.7 — enciclopedia contestuale: schede generate dal catalogo in esecuzione, ricerca per nome e sinonimi. */
export function Encyclopedia({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [entries, setEntries] = useState<EncyclopediaEntry[] | null>(null);
  const [version, setVersion] = useState('');
  const [sel, setSel] = useState<EncyclopediaEntry | null>(null);
  useEffect(() => {
    const t = setTimeout(() => { encyclopediaApi.search(q).then((r) => { setEntries(r.entries); setVersion(r.recipeVersion); }).catch(() => setEntries([])); }, 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="drawer encyclopedia" role="dialog" aria-label="Enciclopedia">
      <header><b>Enciclopedia</b><button className="btn btn-quiet" onClick={onClose}>Chiudi</button></header>
      <div style={{ padding: '0.75rem 1rem' }}>
        <label htmlFor="enc-q" className="sr-only">Cerca</label>
        <input id="enc-q" type="search" placeholder="Cerca: crivellatura, sivigliana, sottocrivello…" value={q} onChange={(e) => { setQ(e.target.value); setSel(null); }} style={{ width: '100%' }} />
        {sel ? (
          <article className="enc-entry">
            <button className="btn btn-quiet btn-small" onClick={() => setSel(null)}>‹ Elenco</button>
            <h3>{sel.title}</h3>
            <p>{sel.purpose}</p>
            <dl className="kv">
              <dt>Nel gioco</dt><dd>{sel.howInGame}</dd>
              {sel.prerequisites.length > 0 && <><dt>Serve</dt><dd>{sel.prerequisites.join('; ')}</dd></>}
              <dt>Input</dt><dd>{sel.inputs}</dd>
              <dt>Durata</dt><dd>{sel.durationFormula}</dd>
              <dt>Output</dt><dd>{sel.outputs}</dd>
              <dt>Qualità</dt><dd>{sel.qualityEffects}</dd>
              {sel.costComponents.length > 0 && <><dt>Costi</dt><dd>{sel.costComponents.join('; ')}</dd></>}
              {sel.commonErrors.length > 0 && <><dt>Errori comuni</dt><dd>{sel.commonErrors.join(' ')}</dd></>}
              {sel.relatedLessons.length > 0 && <><dt>Lezioni</dt><dd>{sel.relatedLessons.join(', ')}</dd></>}
            </dl>
            <p className="small muted">Valori dal catalogo {sel.recipeVersion}. Descrive il gioco, non procedure reali.</p>
          </article>
        ) : (
          <ul className="enc-list">{(entries ?? []).map((e) => (
            <li key={e.id}><button className="linkish" onClick={() => setSel(e)}><b>{e.title}</b><span className="small muted"> — {e.purpose}</span></button></li>
          ))}</ul>
        )}
        {entries && entries.length === 0 && <p className="small muted">Nessuna scheda trovata.</p>}
        {!sel && version && <p className="small muted">Catalogo {version}.</p>}
      </div>
    </div>
  );
}

/**
 * §11.1 — guida contestuale sullo stato reale: cosa conviene guardare adesso e dove. Non avvia nulla; si chiude
 * per la sessione della scheda.
 */
export function GuidePanel({ revision, onNavigate }: { revision: number; onNavigate: (screen: string) => void }) {
  const [items, setItems] = useState<GuideItem[]>([]);
  const [hidden, setHidden] = useState(false);
  useEffect(() => { guideApi.list().then((r) => setItems(r.items)).catch(() => setItems([])); }, [revision]);
  if (hidden || items.length === 0) return null;
  return (
    <section className="panel guide" aria-labelledby="guide-h">
      <div className="guide-head"><h2 id="guide-h">Da guardare adesso</h2><button className="btn btn-quiet btn-small" onClick={() => setHidden(true)}>Nascondi</button></div>
      <ul>{items.map((g) => (
        <li key={g.id} className={`guide-item ${g.level}`}>
          <div><b>{g.title}</b><p className="small">{g.text}</p></div>
          <button className="btn btn-small" onClick={() => onNavigate(g.screen)}>{g.action}</button>
        </li>
      ))}</ul>
      <p className="small muted">Suggerimenti dallo stato reale della tua azienda: nessuna azione parte da sola.</p>
    </section>
  );
}
