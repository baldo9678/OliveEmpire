import { useRef, useState } from 'react';
import { ConfirmDialog, ErrorState, FormField, LoadingState } from '../../ui/components';
import { Banner, Button, Card, Icon } from '../../ui/primitives';
import { formatMoney } from '../../ui/format';
import { Link, useRouter } from '../../routes/router';
import { ApiError, post, type StarterCatalog, type WorldState } from '../api';
import { useApi, useSession } from '../session';
import { OnboardingChrome } from './OnboardingChrome';

const NAME_RE = /^[\p{L}\p{N} .,'&-]+$/u;

/** OE-040 — Creazione azienda unica. La liquidità iniziale è concessa dal server una sola volta. */
export function CompanyPage() {
  const { me, refresh } = useSession();
  const { navigate } = useRouter();
  const catalog = useApi<StarterCatalog>('/catalog/starter');
  const world = useApi<WorldState>('/world/state');
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const trimmed = name.trim();
  const fieldError = trimmed.length === 0 ? null : trimmed.length < 3 ? 'Almeno 3 caratteri' : trimmed.length > 60 ? 'Al massimo 60 caratteri' : !NAME_RE.test(trimmed) ? 'Sono ammessi lettere, numeri e . , \' & -' : null;

  if (catalog.error && !catalog.data) return <OnboardingChrome current="OE-040"><ErrorState message={catalog.error.message} onRetry={catalog.reload} /></OnboardingChrome>;
  if (!catalog.data) return <OnboardingChrome current="OE-040"><LoadingState /></OnboardingChrome>;
  const c = catalog.data;
  const seasonDays = world.data ? Math.round((new Date(world.data.season.endsAt).getTime() - new Date(world.data.season.startsAt).getTime()) / 86400000) : null;

  async function create() {
    setBusy(true); setError(null);
    try { await post('/companies', { name: trimmed }); setConfirm(false); await refresh(); navigate('/onboarding/distretto', { replace: true }); }
    catch (e) { setConfirm(false); setError(e instanceof ApiError ? e.message : 'Connessione non riuscita'); }
    finally { setBusy(false); }
  }

  if (me?.company) {
    return (
      <OnboardingChrome current="OE-040">
        <h1>Azienda creata</h1>
        <Banner tone="success">L’azienda <strong>{me.company.name}</strong> esiste già: la liquidità iniziale è stata concessa una sola volta.</Banner>
        <Link to="/onboarding/distretto" className="oe-btn oe-btn--primary" style={{ alignSelf: 'flex-start' }}>Continua con la scelta del distretto</Link>
      </OnboardingChrome>
    );
  }
  return (
    <OnboardingChrome current="OE-040">
      <h1>Crea la tua azienda</h1>
      <div className="oe-grid oe-grid--2">
        <Card title="Dati dell’azienda">
          <form className="oe-stack" onSubmit={(e) => { e.preventDefault(); if (trimmed.length >= 3 && !fieldError) setConfirm(true); }} noValidate>
            {error ? <Banner tone="danger" title="Creazione non riuscita">{error}</Banner> : null}
            <FormField label="Nome dell’azienda" value={name} onChange={setName} maxLength={80} autoComplete="organization" error={fieldError} help="Tra 3 e 60 caratteri; deve essere unico nel mondo." />
            <div className="oe-row"><span className="oe-badge"><Icon name="leaf" size={16} />Anteprima logo neutro</span><span className="oe-meta">Il logo non è personalizzabile.</span></div>
            <Button ref={trigger} type="submit" disabledReason={trimmed.length < 3 || fieldError ? 'Inserisci un nome valido per continuare' : undefined}>Continua</Button>
          </form>
        </Card>
        <Card title="Cosa ricevi">
          <dl className="oe-stack" style={{ gap: 8, margin: 0 }}>
            <div><dt className="oe-meta">Liquidità iniziale (una sola volta)</dt><dd style={{ margin: 0 }} className="oe-num"><strong>{formatMoney(c.starterCash)}</strong></dd></div>
            <div><dt className="oe-meta">Terreno starter gratuito</dt><dd style={{ margin: 0 }}><strong>{c.starterHa} ha</strong>, scelti al passo successivo</dd></div>
            {seasonDays !== null ? <div><dt className="oe-meta">Durata di un’annata</dt><dd style={{ margin: 0 }}><strong>{seasonDays} giorni reali</strong></dd></div> : null}
          </dl>
          <p className="oe-meta" style={{ marginTop: 12 }}>Nessuna riserva speciale. Una sola azienda per giocatore.</p>
        </Card>
      </div>
      <ConfirmDialog open={confirm} title="Creare l’azienda?" object={trimmed} submitting={busy}
        summary={<p>L’azienda verrà registrata con il nome <strong>{trimmed}</strong> e riceverà la liquidità iniziale di {formatMoney(c.starterCash)}.</p>}
        consequences="La liquidità iniziale viene concessa una sola volta e la creazione dell’azienda non si ripete."
        confirmLabel="Crea azienda" onConfirm={() => void create()} onCancel={() => setConfirm(false)} returnFocusRef={trigger} />
    </OnboardingChrome>
  );
}
