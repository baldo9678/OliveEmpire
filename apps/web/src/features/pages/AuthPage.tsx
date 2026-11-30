import { useState, type FormEvent } from 'react';
import { useRouter } from '../../routes/router';
import { safeNext } from '../../routes/guards';
import { Banner, Button, Icon, AssetPlaceholder } from '../../ui/primitives';
import { FormField } from '../../ui/components';
import { ApiError } from '../api';
import { useSession } from '../session';

/** OE-039 — Login e registrazione. Fuori dalla shell; nessuna promessa di guadagno e nessun provider esterno. */
export function AuthPage() {
  const { login, register } = useSession();
  const { search, navigate } = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const next = safeNext(new URLSearchParams(search).get('next'));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const fe: Record<string, string> = {};
    if (mode === 'register' && name.trim().length < 2) fe.name = 'Inserisci un nome di almeno 2 caratteri';
    if (!/^\S+@\S+\.\S+$/.test(email)) fe.email = 'Inserisci un indirizzo email valido';
    if (mode === 'register' && password.length < 10) fe.password = 'La password deve avere almeno 10 caratteri';
    if (mode === 'login' && !password) fe.password = 'Inserisci la password';
    setFieldErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true); setError(null);
    try {
      if (mode === 'login') await login(email, password); else await register(name.trim(), email, password);
      if (next) navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Connessione non riuscita: riprova tra poco');
    } finally { setBusy(false); }
  }

  return (
    <div className="oe-auth">
      <section className="oe-auth__hero" aria-label="Olive Empire">
        <AssetPlaceholder code="da assegnare" description="Fotografia panoramica di oliveto mediterraneo (non presente nel repository)" minHeight={0} />
        <span className="oe-brand" style={{ fontSize: 36 }}><Icon name="leaf" size={24} />Olive Empire</span>
        <p style={{ maxWidth: 420 }}>Gestionale della filiera olivicola mediterranea: dall’oliveto al frantoio, dal magazzino al mercato.</p>
      </section>
      <section className="oe-auth__panel">
        <form className="oe-auth__form" onSubmit={(e) => void submit(e)} noValidate aria-labelledby="auth-title">
          <h1 id="auth-title">{mode === 'login' ? 'Accedi' : 'Crea account'}</h1>
          {next ? <Banner tone="info">Accedi per continuare dove eri rimasto.</Banner> : null}
          {error ? <Banner tone="danger" title="Accesso non riuscito">{error}</Banner> : null}
          {mode === 'register' ? <FormField label="Nome" value={name} onChange={setName} autoComplete="name" error={fieldErrors.name ?? null} /> : null}
          <FormField label="Email" type="email" inputMode="email" value={email} onChange={setEmail} autoComplete="email" error={fieldErrors.email ?? null} />
          <FormField label="Password" type="password" value={password} onChange={setPassword} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            help={mode === 'register' ? 'Almeno 10 caratteri' : undefined} error={fieldErrors.password ?? null} />
          <Button type="submit" loading={busy} block>{mode === 'login' ? 'Accedi' : 'Crea account'}</Button>
          <Button variant="tertiary" block onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); setFieldErrors({}); }}>
            {mode === 'login' ? 'Non hai un account? Crea account' : 'Hai già un account? Accedi'}
          </Button>
        </form>
      </section>
    </div>
  );
}
