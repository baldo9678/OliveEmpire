import { useMemo, useRef, useState } from 'react';
import { ConfirmDialog, ErrorState, LoadingState, LockedAction } from '../../ui/components';
import { Banner, Button, Card } from '../../ui/primitives';
import { formatDecimal, formatMoney } from '../../ui/format';
import { ApiError, post, type StarterCatalog, type StarterDistrict } from '../api';
import { useApi, useSession } from '../session';
import { OnboardingChrome } from './OnboardingChrome';

const COUNTRY: Record<string, string> = { IT: 'Italia', ES: 'Spagna', GR: 'Grecia' };
const TECH: Record<string, string> = { T: 'Tradizionale', I: 'Intensivo', S: 'Superintensivo' };

/** OE-041 — Scelta del primo distretto e della cultivar, solo da opzioni reali del catalogo. L’assegnazione del terreno resta bloccata. */
export function StarterPage() {
  const { refresh } = useSession();
  const { data, error, reload } = useApi<StarterCatalog>('/catalog/starter');
  const [country, setCountry] = useState<string | null>(null);
  const [districtId, setDistrictId] = useState<string | null>(null);
  const [tech, setTech] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const countries = data?.countries ?? [];
  const activeCountry = country ?? countries[0]?.code ?? null;
  const districts = useMemo(() => countries.find((c) => c.code === activeCountry)?.districts ?? [], [countries, activeCountry]);
  const selected: StarterDistrict | undefined = districts.find((d) => d.districtId === districtId);
  const option = selected?.options.find((o) => o.tech === tech) ?? (selected?.options.length === 1 ? selected.options[0] : undefined);

  if (error && !data) return <OnboardingChrome current="OE-041"><ErrorState message={error.message} onRetry={reload} /></OnboardingChrome>;
  if (!data) return <OnboardingChrome current="OE-041"><LoadingState label="Carico il catalogo" /></OnboardingChrome>;

  async function commit() {
    if (!selected || !option) return;
    setBusy(true); setFail(null);
    try { await post('/onboarding/starter', { districtId: selected.districtId, cultivar: selected.cultivar, tech: option.tech }); setConfirm(false); await refresh(); }
    catch (e) { setConfirm(false); setFail(e instanceof ApiError ? e.message : 'Connessione non riuscita'); }
    finally { setBusy(false); }
  }

  return (
    <OnboardingChrome current="OE-041">
      <h1>Scegli il primo distretto e la cultivar</h1>
      <p>Il catalogo mostra solo combinazioni reali di distretto, cultivar e sistema con un appezzamento da {data.starterHa} ha. Liquidità iniziale: <strong>{formatMoney(data.starterCash)}</strong>.</p>
      <Banner tone="info" title="Terreno gratuito dal registro">L’appezzamento da {data.landAssignment.ha} ha viene assegnato gratuitamente con la tua scelta, una sola volta. Non costa liquidità e non conta come acquisto.</Banner>
      {fail ? <Banner tone="danger" title="Scelta non registrata">{fail}</Banner> : null}

      <div role="radiogroup" aria-label="Paese" className="oe-row">
        {countries.map((c) => (
          <Button key={c.code} variant={c.code === activeCountry ? 'primary' : 'secondary'} role="radio" aria-checked={c.code === activeCountry}
            onClick={() => { setCountry(c.code); setDistrictId(null); setTech(null); }}>{COUNTRY[c.code] ?? c.code}</Button>))}
      </div>

      <div className="oe-grid oe-grid--2" style={{ alignItems: 'start' }}>
        <section aria-label="Distretti">
          <div role="radiogroup" aria-label="Distretto e cultivar" className="oe-choices">
            {districts.map((d) => (
              <div key={d.districtId} role="radio" aria-checked={d.districtId === districtId} aria-disabled={!d.available} tabIndex={d.available ? 0 : -1}
                className="oe-choice" data-selected={d.districtId === districtId} data-disabled={!d.available}
                onClick={() => { if (d.available) { setDistrictId(d.districtId); setTech(d.options.length === 1 ? d.options[0]!.tech : null); } }}
                onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && d.available) { e.preventDefault(); setDistrictId(d.districtId); setTech(d.options.length === 1 ? d.options[0]!.tech : null); } }}>
                <div><strong>{d.locality}</strong><br /><span>{d.cultivar}</span><br />
                  {d.available ? <span className="oe-meta">Sistemi: {d.options.map((o) => TECH[o.tech] ?? o.tech).join(', ')}</span>
                    : <span className="oe-meta">Non disponibile come starter</span>}</div>
              </div>))}
          </div>
        </section>
        <section aria-label="Dettaglio della scelta">
          {selected ? (
            <Card title={`${selected.locality} · ${selected.cultivar}`}>
              <div className="oe-stack">
                {selected.options.length > 1 ? (
                  <div role="radiogroup" aria-label="Sistema di impianto" className="oe-row">
                    {selected.options.map((o) => <Button key={o.tech} variant={o.tech === tech ? 'primary' : 'secondary'} role="radio" aria-checked={o.tech === tech} onClick={() => setTech(o.tech)}>{TECH[o.tech] ?? o.tech}</Button>)}
                  </div>) : null}
                {option ? (
                  <dl className="oe-stack" style={{ gap: 6, margin: 0 }}>
                    <div className="oe-row" style={{ justifyContent: 'space-between' }}><dt className="oe-meta">Sistema</dt><dd style={{ margin: 0 }}>{TECH[option.tech] ?? option.tech}</dd></div>
                    <div className="oe-row" style={{ justifyContent: 'space-between' }}><dt className="oe-meta">Superficie starter</dt><dd style={{ margin: 0 }} className="oe-num">{data.starterHa} ha</dd></div>
                    <div className="oe-row" style={{ justifyContent: 'space-between' }}><dt className="oe-meta">Densità</dt><dd style={{ margin: 0 }} className="oe-num">{option.densityPerHa === null ? 'Non disponibile' : `${formatDecimal(String(option.densityPerHa))} piante/ha`}</dd></div>
                    <div className="oe-row" style={{ justifyContent: 'space-between' }}><dt className="oe-meta">Piante sull’area starter</dt><dd style={{ margin: 0 }} className="oe-num">{option.plantsOnStarterArea === null ? 'Non disponibile' : formatDecimal(String(option.plantsOnStarterArea))}</dd></div>
                    <div className="oe-row" style={{ justifyContent: 'space-between' }}><dt className="oe-meta">Età iniziale dell’impianto</dt><dd style={{ margin: 0 }} className="oe-num">{option.initialAge} anni</dd></div>
                    <div className="oe-row" style={{ justifyContent: 'space-between' }}><dt className="oe-meta">Origine</dt><dd style={{ margin: 0 }}>{option.kind === 'catalog_sku' ? `Codice catalogo ${option.skus.join(', ')}` : 'Concessione dal registro (non è un codice del catalogo)'}</dd></div>
                  </dl>) : <p className="oe-meta">Scegli il sistema di impianto per continuare.</p>}
                <Button ref={trigger} disabledReason={!option ? 'Seleziona distretto, cultivar e sistema' : undefined} onClick={() => setConfirm(true)}>Conferma la scelta</Button>
              </div>
            </Card>
          ) : <p className="oe-meta" role="status">Seleziona un distretto per vedere il dettaglio.</p>}
          {districts.some((d) => !d.available) ? (
            <div style={{ marginTop: 16 }}><LockedAction label="Distretti senza starter" kind="parameter"
              reason={districts.find((d) => !d.available)?.unavailableReason ?? 'Opzione non disponibile'} /></div>) : null}
        </section>
      </div>

      <ConfirmDialog open={confirm} title="Confermare distretto e cultivar?" object={selected ? `${selected.locality} · ${selected.cultivar}` : undefined} submitting={busy}
        summary={<p>Registrerai {selected?.locality} con {selected?.cultivar} ({option ? (TECH[option.tech] ?? option.tech) : ''}) come scelta iniziale.</p>}
        consequences="La scelta è definitiva e non potrà essere cambiata. Il terreno gratuito viene assegnato subito alla tua azienda, una sola volta."
        confirmLabel="Conferma scelta" onConfirm={() => void commit()} onCancel={() => setConfirm(false)} returnFocusRef={trigger} />
    </OnboardingChrome>
  );
}
