import { useEffect, useState } from 'react';
import { LockedAction } from '../../ui/components';
import { Button } from '../../ui/primitives';
import { ApiError, post, type OnboardingState } from '../api';
import { useSession } from '../session';
import { DashboardPage } from './DashboardPage';
import { ShellLayout } from './ShellLayout';

interface Step { id: string; title: string; text: string; target: string; fallbackTarget?: string; locked?: { label: string; reason: string } }

/** Passi del tutorial: guida UX sulla dashboard reale, senza premi, produzione gratuita né operazioni simulate (OE-042). */
export const TUTORIAL_STEPS: Step[] = [
  { id: 'cash', title: 'Cassa e fido', target: '[data-tutorial="cash"]', text: 'Qui vedi la liquidità disponibile: la liquidità contabile meno le somme già impegnate. Il fido è separato e sarà disponibile con il modulo Finanza.' },
  { id: 'season', title: 'Annata e tempo del server', target: '[data-tutorial="season"]', text: 'Il gioco procede per annate di durata reale fissa. Mese simulato e orario sono quelli del server, non del tuo dispositivo.' },
  { id: 'nav', title: 'Le sezioni del gestionale', target: '[data-tutorial="sidebar"]', fallbackTarget: '.oe-bottomnav', text: 'Nove sezioni più il profilo aziendale: su schermi piccoli le trovi sotto la voce «Altro».' },
  { id: 'alerts', title: 'Avvisi e attività', target: '[data-tutorial="alerts"]', text: 'Gli avvisi mostrano ciò che richiede una tua decisione; le attività in corso hanno un conto alla rovescia reale. Per ora sono vuoti perché l’azienda non ha ancora attività.' },
  { id: 'farm', title: 'Primo intervento agricolo', target: '[data-tutorial="activities"]',
    text: 'Quando l’agricoltura sarà attiva sceglierai un appezzamento, il dosaggio per pianta, vedrai il preventivo e confermerai una sola volta.',
    locked: { label: 'Intervento agricolo', reason: 'Non disponibile: richiede il terreno starter (assegnazione sospesa) e il modulo Agricoltura. Nessuna operazione viene simulata nel tutorial.' } },
  { id: 'market', title: 'Cassa e mercato', target: '[data-tutorial="cash"]',
    text: 'Dopo ogni operazione economica la cassa si aggiornerà qui. Il mercato arriverà con un modulo successivo.',
    locked: { label: 'Mercato', reason: 'Non ancora implementato: nessun acquisto o vendita è possibile in questa fase.' } },
];

function highlight(step: Step | undefined) {
  document.querySelectorAll('.oe-tut-target').forEach((e) => e.classList.remove('oe-tut-target'));
  if (!step) return;
  let el = document.querySelector<HTMLElement>(step.target);
  if ((!el || el.getClientRects().length === 0) && step.fallbackTarget) el = document.querySelector<HTMLElement>(step.fallbackTarget);
  if (el && el.getClientRects().length > 0) { el.classList.add('oe-tut-target'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}

function TutorialOverlay({ initialStep, onDone }: { initialStep: number; onDone: () => void }) {
  const [i, setI] = useState(Math.min(initialStep, TUTORIAL_STEPS.length - 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const step = TUTORIAL_STEPS[i]!;
  useEffect(() => { const t = window.setTimeout(() => highlight(step), 50); return () => { window.clearTimeout(t); highlight(undefined); }; }, [step]);
  const last = i === TUTORIAL_STEPS.length - 1;

  async function go(next: number) { setI(next); try { await post('/onboarding/tutorial/step', { step: next }); } catch { /* il passo è solo guida: nessun effetto di gioco */ } }
  async function finish(outcome: 'completed' | 'skipped') {
    setBusy(true); setError(null);
    try { await post('/onboarding/tutorial/finish', { outcome, step: i }); onDone(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Connessione non riuscita'); setBusy(false); }
  }
  return (
    <aside className="oe-tut" role="dialog" aria-label="Tutorial interattivo" aria-live="polite">
      <div className="oe-row" style={{ justifyContent: 'space-between' }}><span className="oe-meta">Passo {i + 1} di {TUTORIAL_STEPS.length}</span><span className="oe-badge">Nessun premio</span></div>
      <h2>{step.title}</h2>
      <p>{step.text}</p>
      {step.locked ? <LockedAction label={step.locked.label} kind="not_implemented" reason={step.locked.reason} /> : null}
      {error ? <p className="oe-field__error" role="alert">{error}</p> : null}
      <div className="oe-row" style={{ justifyContent: 'space-between' }}>
        <Button variant="tertiary" loading={busy} onClick={() => void finish('skipped')}>Salta tutorial</Button>
        <div className="oe-row">
          {i > 0 ? <Button variant="secondary" onClick={() => void go(i - 1)}>Indietro</Button> : null}
          {last ? <Button loading={busy} onClick={() => void finish('completed')}>Concludi</Button> : <Button onClick={() => void go(i + 1)}>Avanti</Button>}
        </div>
      </div>
    </aside>
  );
}

/** OE-042 — Tutorial interattivo: dashboard reale con overlay, saltabile in qualsiasi momento. */
export function TutorialPage() {
  const { me, refresh } = useSession();
  const state: OnboardingState | null = me?.onboarding ?? null;
  return (
    <ShellLayout overlay={<TutorialOverlay initialStep={state?.tutorialStep ?? 0} onDone={() => void refresh()} />}>
      {() => <DashboardPage />}
    </ShellLayout>
  );
}
