import type { UserDto, WorldStateDto } from '@olive/shared';
import { useMemo, useState, type FormEvent } from 'react';
import { api, ApiError, newIdempotencyKey } from '../lib/api';
import { formatEuro } from '../lib/format';

const ERRORS: Record<string, string> = {
  COMPANY_NAME_TAKEN: 'Questo nome è già usato da un’altra azienda nel mondo. Scegline un altro.',
  COMPANY_ALREADY_EXISTS: 'Hai già un’azienda in questo mondo.',
  REGION_NOT_AVAILABLE: 'Questa regione non è ancora aperta in questo mondo.',
  VALIDATION_ERROR: 'Il nome può contenere lettere, numeri, spazi e . , \' & -',
};

export function Onboarding({ user, world, onCreated }: { user: UserDto; world: WorldStateDto; onCreated: () => void }) {
  const open = world.regions.filter((r) => r.alphaEnabled);
  const [region, setRegion] = useState(open[0]?.code ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Una chiave per intento: se l'utente ripete l'invio dopo un errore di rete, il server non duplica.
  const key = useMemo(() => newIdempotencyKey(), []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name')).trim();
    setBusy(true);
    setError(null);
    try {
      await api.createCompany({ name, regionCode: region }, key);
      onCreated();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COMPANY_ALREADY_EXISTS') return onCreated();
      setError(err instanceof ApiError ? (ERRORS[err.code] ?? err.message) : 'Server non raggiungibile. Riprova: la richiesta non verrà duplicata.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="onboard">
      <header>
        <h1>Fonda la tua azienda, {user.displayName}</h1>
        <p>
          Parti con € 250.000 in cassa e una dotazione di famiglia: 10 ettari di uliveto tradizionale di 30 anni, con la cultivar tipica
          della regione e già in produzione quest'anno, e un magazzino di stoccaggio da 200 m² già operativo. Con il capitale scegli tu
          se aprire lo stabilimento di trasformazione o dedicarti alla terra e allargare i tuoi uliveti.
        </p>
      </header>
      <form onSubmit={submit} style={{ display: 'grid', gap: '1.5rem' }}>
        <div className="field" style={{ maxWidth: 420 }}>
          <label htmlFor="name">Ragione sociale</label>
          <input id="name" name="name" required minLength={3} maxLength={60} placeholder="es. Oleificio Valle del Belice" />
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: '0.75rem' }}>
          <legend style={{ fontWeight: 600, marginBottom: '0.5rem' }}>Regione della sede</legend>
          <div className="region-choice">
            {open.map((r) => (
              <label key={r.code} className="region-option">
                <input type="radio" name="region" value={r.code} checked={region === r.code} onChange={() => setRegion(r.code)} />
                <h3>{r.name}</h3>
                <dl>
                  <dt>Vocazione</dt><dd>{r.vocation}</dd>
                  <dt>Indice manodopera</dt><dd className="num">{r.wageIndex}</dd>
                  <dt>Rischio idrico</dt><dd className="num">{r.waterRisk}/100</dd>
                </dl>
              </label>
            ))}
          </div>
          <p className="hint">Il prezzo dei terreni è identico in tutte le regioni; cambiano clima, acqua, costo dei servizi e logistica. Potrai espanderti in altre regioni in seguito.</p>
        </fieldset>
        <div className="capital-line">
          <span className="muted">Capitale sociale versato</span>
          <b className="num">{formatEuro(world.world.initialCapital, { cents: true })}</b>
          <span className="muted small">registrato in partita doppia: Liquidità / Capitale sociale</span>
        </div>
        {error && <div className="error-box" role="alert">{error}</div>}
        <div><button className="btn" type="submit" disabled={busy || !region}>{busy ? 'Costituzione in corso…' : 'Costituisci l’azienda'}</button></div>
      </form>
    </main>
  );
}
