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
interface Quote { approvable: boolean; product: string | null; rate: number | null; rating: string; ltvMaxEur: string; ownShareEur: string; durationRange: [number, number]; installmentEur: string | null; totalInterestEur: string | null;
  dscrProspective: number | null; collateralFinanceableEur: string | null; checks: Array<{ key: string; label: string; ok: boolean | null; detail: string }>; blocks: Array<{ code: string; reason: string }> }

export function FinancingField({ target, onChange }: { target: FinancingTarget; onChange: (f: Financing | null) => void }) {
  const [on, setOn] = useState(false); const [principal, setPrincipal] = useState(''); const [annate, setAnnate] = useState('');
  const [q, setQ] = useState<Quote | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const seq = useRef(0); const tkey = JSON.stringify(target);
  const valid = /^\d+(\.\d{1,2})?$/.test(principal) && Number(principal) > 0 && /^\d+$/.test(annate);
  useEffect(() => { onChange(on && valid ? { principalEur: Number(principal).toFixed(2), annate: Number(annate) } : null); }, [on, principal, annate, valid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!on || !valid) { setQ(null); return; }
    const n = ++seq.current; setBusy(true);
    const t = setTimeout(() => {
      post<Quote>('/finance/financing/quote', { target, principalEur: Number(principal).toFixed(2), annate: Number(annate) })
        .then((r) => { if (n === seq.current) { setQ(r); setErr(null); } })
        .catch((e) => { if (n === seq.current) { setQ(null); setErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); } })
        .finally(() => { if (n === seq.current) setBusy(false); });
    }, 300);
    return () => clearTimeout(t);
  }, [on, principal, annate, tkey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <fieldset className="oe-stack" style={{ border: '1px solid var(--oe-border, #ccc)', padding: 8, borderRadius: 6 }} aria-label="Finanziamento bancario">
      <label><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Finanzia con la banca (garanzia: il bene acquistato)</label>
      {on ? <>
        <div className="oe-row">
          <label>Importo richiesto (€) <input inputMode="decimal" value={principal} onChange={(e) => setPrincipal(e.target.value.replace(',', '.'))} aria-invalid={principal !== '' && !valid} /></label>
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
