import { useEffect, useRef, type ReactNode } from 'react';
import { ApiError } from '../lib/api';

/** Finestra di conferma accessibile: focus intrappolato, Esc per chiudere. */
export function Dialog({ title, children, onClose, footer }: { title: string; children: ReactNode; onClose: () => void; footer: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button, input, select')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') latestClose.current(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus(); };
  }, []);
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title" ref={ref}>
        <h2 id="dlg-title">{title}</h2>
        <div className="dialog-body">{children}</div>
        <div className="dialog-foot">{footer}</div>
      </div>
    </div>
  );
}

/** Indicatore 0–100 con valore numerico sempre visibile (il colore non è l'unico segnale). */
export function Meter({ label, value, max = 100, unit = '', warnBelow }: { label: string; value: number; max?: number; unit?: string; warnBelow?: number }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const low = warnBelow !== undefined && value < warnBelow;
  return (
    <div className="meter">
      <div className="meter-head"><span>{label}</span><b className="num">{value.toLocaleString('it-IT', { maximumFractionDigits: 0 })}{unit}{low ? ', basso' : ''}</b></div>
      <div className="meter-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)}>
        <span style={{ width: `${pct}%` }} data-low={low || undefined} />
      </div>
    </div>
  );
}

/** Messaggio d'errore azionabile da un ApiError del server. */
export function errorText(e: unknown, fallback = 'Operazione non riuscita. Riprova.'): string {
  if (e instanceof ApiError) {
    const d = e.details as { available?: string; required?: string } | undefined;
    if (e.code === 'INSUFFICIENT_FUNDS' && d?.available) return `Liquidità insufficiente: servono € ${d.required}, disponibili € ${d.available}.`;
    return e.message;
  }
  return fallback;
}
