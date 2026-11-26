import type { WorldStateDto } from '@olive/shared';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { formatEuro } from '../lib/format';

const ERRORS: Record<string, string> = {
  INVALID_CREDENTIALS: 'Email o password non corrette.',
  EMAIL_TAKEN: 'Esiste già un account con questa email. Accedi invece di registrarti.',
  VALIDATION_ERROR: 'Controlla i campi: la password deve avere almeno 10 caratteri.',
};

/** Filari stilizzati in prospettiva: decorazione pura, nessun dato. */
function GroveRows() {
  const rows = Array.from({ length: 7 }, (_, i) => i);
  return (
    <svg className="gate-rows" viewBox="0 0 800 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      {rows.map((r) => {
        const y = 40 + r * 38;
        const s = 0.5 + r * 0.12;
        return (
          <g key={r} transform={`translate(0 ${y})`}>
            {Array.from({ length: Math.round(14 - r) }, (_, i) => {
              const x = (i + (r % 2) * 0.5) * (800 / (14 - r));
              return (
                <g key={i} transform={`translate(${x} 0) scale(${s})`}>
                  <rect x="-3" y="18" width="6" height="22" fill="#2a2418" opacity="0.6" />
                  <ellipse cx="0" cy="10" rx="26" ry="17" fill="#7d9555" opacity={0.5 + r * 0.06} />
                  <ellipse cx="-9" cy="4" rx="14" ry="10" fill="#8ea566" opacity="0.6" />
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

export function Gate({ world, onAuthenticated }: { world: WorldStateDto | null; onAuthenticated: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') {
        await api.login({ email: String(f.get('email')), password: String(f.get('password')) });
      } else {
        await api.register({
          email: String(f.get('email')),
          password: String(f.get('password')),
          displayName: String(f.get('displayName')),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome',
        });
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof ApiError ? (ERRORS[err.code] ?? err.message) : 'Server non raggiungibile. Riprova tra poco.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gate">
      <section className="gate-visual">
        <div>
          <h1>Olive Empire</h1>
          <p>Dall’uliveto allo scaffale: costruisci la tua filiera olivicola nel Mediterraneo, in un mondo condiviso che non si ferma quando chiudi il browser.</p>
        </div>
        {world && (
          <div className="facts">
            <div><b className="num">{formatEuro(world.world.initialCapital)}</b>capitale iniziale</div>
            <div><b className="num">7 giorni</b>per un’annata agricola</div>
            <div><b className="num">{world.world.name}</b>annata {world.clock.seasonNo} in corso</div>
          </div>
        )}
        <GroveRows />
      </section>
      <section className="gate-panel">
        <div className="tabs" role="tablist" aria-label="Accesso">
          <button role="tab" aria-selected={mode === 'login'} onClick={() => setMode('login')}>Accedi</button>
          <button role="tab" aria-selected={mode === 'register'} onClick={() => setMode('register')}>Crea account</button>
        </div>
        <form onSubmit={submit}>
          {mode === 'register' && (
            <div className="field">
              <label htmlFor="displayName">Nome visualizzato</label>
              <input id="displayName" name="displayName" required minLength={2} maxLength={60} autoComplete="nickname" />
            </div>
          )}
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" required autoComplete="email" />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" required minLength={mode === 'register' ? 10 : 1}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            {mode === 'register' && <span className="hint">Almeno 10 caratteri.</span>}
          </div>
          {error && <div className="error-box" role="alert">{error}</div>}
          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Attendi…' : mode === 'login' ? 'Accedi' : 'Crea account'}
          </button>
        </form>
      </section>
    </div>
  );
}
