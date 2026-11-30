import type { ReactNode } from 'react';
import { Link } from '../../routes/router';
import { Button, Icon } from '../../ui/primitives';
import { useSession } from '../session';

const STEPS = [{ id: 'OE-040', label: '1 · Azienda' }, { id: 'OE-041', label: '2 · Distretto e cultivar' }, { id: 'OE-042', label: '3 · Tutorial' }];

/** Cornice dell'onboarding (fuori shell): sequenza OE-039 → 040 → 041 → 042 → 001 di Navigation.json. */
export function OnboardingChrome({ current, children }: { current: 'OE-040' | 'OE-041' | 'OE-042'; children: ReactNode }) {
  const { logout, me } = useSession();
  const idx = STEPS.findIndex((s) => s.id === current);
  return (
    <div className="oe-onb">
      <header className="oe-onb__bar">
        <Link to="/" className="oe-brand"><Icon name="leaf" size={24} />Olive Empire</Link>
        <div className="oe-row"><span className="oe-meta" style={{ color: 'var(--oe-on-header)' }}>{me?.user.displayName}</span>
          <Button variant="tertiary" onClick={() => void logout()} style={{ color: 'var(--oe-on-header)' }}>Esci</Button></div>
      </header>
      <main className="oe-onb__body" id="oe-main" tabIndex={-1}>
        <ol className="oe-steps" aria-label="Avanzamento">
          {STEPS.map((s, i) => <li key={s.id} aria-current={i === idx ? 'step' : undefined} data-done={i < idx}>{s.label}{i < idx ? ' ✓' : ''}</li>)}
        </ol>
        {children}
      </main>
    </div>
  );
}
