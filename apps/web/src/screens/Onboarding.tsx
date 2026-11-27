import type { UserDto, WorldStateDto } from '@olive/shared';
import { useMemo, useState, type FormEvent } from 'react';
import { api, ApiError, newIdempotencyKey } from '../lib/api';
import { formatEuro } from '../lib/format';

const ERRORS: Record<string, string> = {
  COMPANY_NAME_TAKEN: 'Questo nome è già usato da un’altra azienda nel mondo. Scegline un altro.',
  COMPANY_ALREADY_EXISTS: 'Hai già un’azienda in questo mondo.',
  REGION_NOT_AVAILABLE: 'Nessuna regione vocata a questa cultivar è aperta in questo mondo.',
  VALIDATION_ERROR: 'Il nome può contenere lettere, numeri, spazi e . , \' & -',
};

const COUNTRY: Record<string, string> = { IT: 'Italia', ES: 'Spagna', GR: 'Grecia' };
const USE: Record<string, string> = { table: 'Mensa', oil: 'Olio', mixed: 'Mensa e olio' };

export function Onboarding({ user, world, onCreated }: { user: UserDto; world: WorldStateDto; onCreated: () => void }) {
  // v3.5.3: si sceglie la cultivar; la sede va in una regione dove è predominante (hub per le distanze).
  const choices = world.startCultivars ?? [];
  const [cultivar, setCultivar] = useState(choices[0]?.code ?? '');
  const homes = choices.find((c) => c.code === cultivar)?.regions ?? [];
  const [region, setRegion] = useState(homes[0] ?? '');
  const regionName = (code: string) => world.regions.find((r) => r.code === code)?.name ?? code;
  function pick(code: string) {
    setCultivar(code);
    setRegion(choices.find((c) => c.code === code)?.regions[0] ?? '');
  }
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
      await api.createCompany({ name, cultivarCode: cultivar, regionCode: region }, key);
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
          Parti con € 250.000 in cassa e una dotazione di famiglia: 10 ettari di uliveto tradizionale di 30 anni della cultivar che scegli,
          già in produzione quest'anno, e un magazzino di stoccaggio da 200 m² già operativo. Con il capitale scegli tu
          se aprire lo stabilimento di trasformazione o dedicarti alla terra e allargare i tuoi uliveti.
        </p>
      </header>
      <form onSubmit={submit} style={{ display: 'grid', gap: '1.5rem' }}>
        <div className="field" style={{ maxWidth: 420 }}>
          <label htmlFor="name">Ragione sociale</label>
          <input id="name" name="name" required minLength={3} maxLength={60} placeholder="es. Oleificio Valle del Belice" />
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: '0.75rem' }}>
          <legend style={{ fontWeight: 600, marginBottom: '0.5rem' }}>Cultivar dell'uliveto di famiglia</legend>
          {Object.entries(COUNTRY).map(([cc, label]) => (
            <div key={cc}>
              <h3 style={{ margin: '0 0 0.4rem' }}>{label}</h3>
              <div className="region-choice">
                {choices.filter((c) => c.country === cc).map((c) => (
                  <label key={c.code} className="region-option">
                    <input type="radio" name="cultivar" value={c.code} checked={cultivar === c.code} onChange={() => pick(c.code)} />
                    <h3>{c.name}</h3>
                    <dl>
                      <dt>Vocazione</dt><dd>{USE[c.use] ?? c.use}</dd>
                      <dt>Sede</dt><dd>{c.regions.map(regionName).join(' o ')}</dd>
                    </dl>
                  </label>
                ))}
              </div>
            </div>
          ))}
          {homes.length > 1 && (
            <div className="field" style={{ maxWidth: 420 }}>
              <label htmlFor="region">Regione della sede</label>
              <select id="region" value={region} onChange={(e) => setRegion(e.target.value)}>
                {homes.map((r) => <option key={r} value={r}>{regionName(r)}</option>)}
              </select>
            </div>
          )}
          <p className="hint">
            La sede nasce in una regione dove la cultivar scelta è predominante: è il tuo punto di partenza per le distanze di trasporto
            verso fornitori, clienti e nuovi terreni. Potrai aprire sedi e comprare terreni in altre regioni in seguito.
          </p>
        </fieldset>
        <div className="capital-line">
          <span className="muted">Capitale sociale versato</span>
          <b className="num">{formatEuro(world.world.initialCapital, { cents: true })}</b>
          <span className="muted small">registrato in partita doppia: Liquidità / Capitale sociale</span>
        </div>
        {error && <div className="error-box" role="alert">{error}</div>}
        <div><button className="btn" type="submit" disabled={busy || !cultivar || !region}>{busy ? 'Costituzione in corso…' : 'Costituisci l’azienda'}</button></div>
      </form>
    </main>
  );
}
