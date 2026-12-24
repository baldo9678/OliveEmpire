import { useEffect, useRef, useState } from 'react';
import { Money } from '../../../ui/components';
import { Banner } from '../../../ui/primitives';
import { ApiError, post } from '../../api';

/**
 * M08-S03 (OE-030 nella conferma dell'acquisto): richiesta di mutuo o finanziamento strumentale insieme all'acquisto.
 * Il server verifica rating, cap, LTV, durata e vita utile, garanzia sul bene acquistato, DSCR prospettico e stato del
 * credito; il client mostra soltanto il preventivo e passa importo e durata. Nessun importo calcolato nel client.
 */
export type FinancingTarget =
  | { kind: 'land'; districtId: string; sku: string } | { kind: 'site'; districtId: string; level: number }
  | { kind: 'expansion'; siteId: string; building: string } | { kind: 'machine'; siteId: string; family: string; level: number }
  | { kind: 'silo'; siteId: string; level: number } | { kind: 'upgrade'; assetId: string } | { kind: 'renewal'; plotId: string };
export interface Financing { principalEur: string; annate: number }
interface Quote { approvable: boolean; requestedEur: string; durationAnnate: number; maxFinanceableEur: string; product: string | null; rate: number | null; rating: string; ltvMaxEur: string; ownShareEur: string; durationRange: [number, number]; installmentEur: string | null; totalInterestEur: string | null;
  dscrProspective: number | null; collateralFinanceableEur: string | null; checks: Array<{ key: string; label: string; ok: boolean | null; detail: string }>; blocks: Array<{ code: string; reason: string }> }

export function FinancingField({ target, onChange }: { target: FinancingTarget; onChange: (f: Financing | null) => void }) {
  // Offerta predefinita (decisione del proprietario): all'acquisto la banca è già selezionata, con il massimo finanziabile e la durata più lunga.
  const [on, setOn] = useState(true); const [principal, setPrincipal] = useState(''); const [annate, setAnnate] = useState('');
  const [q, setQ] = useState<Quote | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false); const [declined, setDeclined] = useState<Quote | null>(null);
  const seq = useRef(0); const tkey = JSON.stringify(target);
  const valid = /^\d+(\.\d{1,2})?$/.test(principal) && Number(principal) > 0 && /^\d+$/.test(annate);
  useEffect(() => { setReady(false); setOn(true); setPrincipal(''); setAnnate(''); setQ(null); setDeclined(null); setErr(null); }, [tkey]);
  useEffect(() => {
    if (ready) return;
    const n = ++seq.current; setBusy(true);
    post<Quote>('/finance/financing/quote', { target })
      .then((r) => {
        if (n !== seq.current) return;
        if (r.approvable && Number(r.requestedEur) > 0) { setPrincipal(r.requestedEur); setAnnate(String(r.durationAnnate)); setQ(r); setDeclined(null); setOn(true); }
        else { setDeclined(r); setOn(false); }
        setErr(null); setReady(true);
      })
      .catch((e) => { if (n === seq.current) { setErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); setOn(false); setReady(true); } })
      .finally(() => { if (n === seq.current) setBusy(false); });
  }, [ready, tkey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onChange(on && ready && valid ? { principalEur: Number(principal).toFixed(2), annate: Number(annate) } : null); }, [on, principal, annate, valid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready || !on || !valid) { if (!on) setQ(null); return; }
    const n = ++seq.current; setBusy(true);
    const t = setTimeout(() => {
      post<Quote>('/finance/financing/quote', { target, principalEur: Number(principal).toFixed(2), annate: Number(annate) })
        .then((r) => { if (n === seq.current) { setQ(r); setErr(null); } })
        .catch((e) => { if (n === seq.current) { setQ(null); setErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); } })
        .finally(() => { if (n === seq.current) setBusy(false); });
    }, 300);
    return () => clearTimeout(t);
  }, [on, ready, principal, annate, tkey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <fieldset className="oe-stack" style={{ border: '1px solid var(--oe-border, #ccc)', padding: 8, borderRadius: 6 }} aria-label="Finanziamento bancario">
      <label><input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); if (e.target.checked && !valid) setReady(false); }} /> Finanzia con la banca (garanzia: il bene acquistato)</label>
      {!on && declined ? <Banner tone="warning">Finanziamento non disponibile per questo acquisto: {[...declined.blocks.map((b) => b.reason), ...declined.checks.filter((c) => c.ok !== true).map((c) => `${c.label}: ${c.detail}`)].join(' · ') || 'nessuna quota finanziabile'}. L’acquisto sarà pagato con la liquidità.</Banner> : null}
      {on ? <>
        <div className="oe-row">
          <label>Importo richiesto (€) <input inputMode="decimal" value={principal} onChange={(e) => setPrincipal(e.target.value.replace(',', '.'))} aria-invalid={principal !== '' && !valid} /></label>
          {q && q.maxFinanceableEur !== principal ? <button type="button" onClick={() => setPrincipal(q.maxFinanceableEur)}>Massimo finanziabile</button> : null}
          <label>Durata (annate) <input inputMode="numeric" value={annate} onChange={(e) => setAnnate(e.target.value)} /></label>
        </div>
        {busy ? <p className="oe-meta" role="status">Verifica del credito in corso…</p> : null}
        {err ? <Banner tone="warning">{err}</Banner> : null}
        {q ? <div className="oe-stack" aria-live="polite">
          <p>{q.product === 'realestate' ? 'Mutuo immobiliare' : q.product === 'equipment' ? 'Finanziamento strumentale' : 'Nessun prodotto'} · rating {q.rating} · tasso fisso {q.rate === null ? '—' : `${(q.rate * 100).toFixed(2)}%`} · durata ammessa {q.durationRange[0]}–{q.durationRange[1]} annate</p>
          <p>Rata annua {q.installmentEur ? <Money value={q.installmentEur} /> : '—'} · interessi totali {q.totalInterestEur ? <Money value={q.totalInterestEur} /> : '—'} · quota propria dalla liquidità <Money value={q.ownShareEur} /> (mai dal fido)</p>
          <ul className="oe-meta" aria-label="Verifiche del credito">
            {q.checks.map((c) => <li key={c.key}>{c.ok === true ? '✓' : c.ok === false ? '✗' : '–'} {c.label}: {c.detail}</li>)}
            {q.blocks.map((b) => <li key={b.code}>✗ {b.reason}</li>)}
          </ul>
          <Banner tone={q.approvable ? 'info' : 'warning'}>{q.approvable ? 'Finanziamento approvabile: alla conferma la banca impegna il cap, prenota la quota propria ed eroga direttamente al fornitore al completamento.' : 'Finanziamento non approvabile con questi valori: la conferma sarà respinta con i motivi indicati.'}</Banner>
        </div> : null}
      </> : null}
    </fieldset>
  );
}
