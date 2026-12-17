import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type RefObject } from 'react';
import { Link } from '../../routes/router';
import { Banner, Button, Icon } from '../primitives';

/* ------------------------------------------------------------------ FormField */
export interface FormFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'onChange' | 'value'> {
  label: string; value: string; onChange: (v: string) => void; unit?: string; help?: string; error?: string | null; multiline?: false;
}
/** Etichetta sopra, valore e unità insieme, errore sotto e associato al campo; la validazione definitiva è del server. */
export function FormField({ label, value, onChange, unit, help, error, ...input }: FormFieldProps) {
  const id = useId();
  const helpId = `${id}-h`, errId = `${id}-e`;
  return (
    <div className="oe-field">
      <label className="oe-field__label" htmlFor={id}>{label}</label>
      <div className="oe-field__row">
        <input {...input} id={id} className="oe-input" value={value} onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined} aria-describedby={[help ? helpId : '', error ? errId : ''].filter(Boolean).join(' ') || undefined} />
        {unit ? <span className="oe-meta" aria-hidden="true">{unit}</span> : null}
      </div>
      {help ? <span id={helpId} className="oe-field__help">{help}</span> : null}
      {error ? <span id={errId} className="oe-field__error" role="alert">{error}</span> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ ConfirmDialog */
const FOCUSABLE = 'a[href], button:not([aria-disabled="true"]), input, select, textarea, [tabindex]:not([tabindex="-1"])';
export interface ConfirmDialogProps {
  open: boolean; title: string; object?: string; summary: ReactNode; consequences?: ReactNode; confirmLabel: string; cancelLabel?: string;
  submitting?: boolean; destructive?: boolean; onConfirm: () => void; onCancel: () => void; returnFocusRef?: RefObject<HTMLElement | null>;
  /** Se presente la conferma è disabilitata e il motivo è mostrato (azione bloccata da una guardia del server). */
  confirmDisabledReason?: string;
}
/** Conferma unica prima del commit: focus trap, ESC prima dell'invio, ritorno del focus, doppio invio bloccato. */
export function ConfirmDialog({ open, title, object, summary, consequences, confirmLabel, cancelLabel = 'Annulla', submitting, destructive, onConfirm, onCancel, returnFocusRef, confirmDisabledReason }: ConfirmDialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [sent, setSent] = useState(false);
  const latest = useRef({ submitting, onCancel, returnFocusRef, sent });
  latest.current = { submitting, onCancel, returnFocusRef, sent };
  useEffect(() => { if (!open) setSent(false); }, [open]);
  useEffect(() => {
    if (!open) return;
    const box = ref.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !latest.current.submitting && !latest.current.sent) { e.stopPropagation(); latest.current.onCancel(); return; }
      if (e.key !== 'Tab' || !box) return;
      const f = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!f.length) return;
      const first = f[0]!, last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const returnTarget = latest.current.returnFocusRef?.current ?? previousFocus;
    return () => { document.removeEventListener('keydown', onKey); returnTarget?.focus(); };
  }, [open]);
  if (!open) return null;
  const busy = !!submitting || sent;
  return (
    <div className="oe-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div ref={ref} className="oe-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{title}</h2>
        {object ? <p className="oe-meta">{object}</p> : null}
        <div>{summary}</div>
        {consequences ? <Banner tone="warning">{consequences}</Banner> : null}
        <div className="oe-row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={onCancel} data-autofocus>{cancelLabel}</Button>
          <Button variant={destructive ? 'destructive' : 'primary'} loading={busy} {...(confirmDisabledReason ? { disabled: true, disabledReason: confirmDisabledReason } : {})} onClick={() => { if (busy) return; setSent(true); onConfirm(); }}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ EmptyState / LoadingState / ErrorState / LockedAction */
/** Distingue «nessun dato», «nessun risultato» e «funzione non sbloccata» tramite `kind`; la CTA deve essere realmente valida. */
export function EmptyState({ title, message, kind = 'no_data', cta }: { title: string; message?: string; kind?: 'no_data' | 'no_results' | 'not_unlocked'; cta?: { label: string; href: string } }) {
  return (
    <div className="oe-card oe-stack" role="status" data-empty-kind={kind} style={{ alignItems: 'flex-start' }}>
      <h3>{title}</h3>
      {message ? <p>{message}</p> : null}
      {cta ? <Link to={cta.href} className="oe-btn oe-btn--secondary">{cta.label}</Link> : null}
    </div>
  );
}

export function LoadingState({ label = 'Caricamento in corso' }: { label?: string }) {
  return <div className="oe-card" role="status" aria-busy="true" aria-live="polite" style={{ minHeight: 96 }}><Icon name="loader-circle" /> {label}</div>;
}

export function ErrorState({ message, onRetry, traceId, safeToRetry = true }: { message: string; onRetry?: () => void; traceId?: string; safeToRetry?: boolean }) {
  return (
    <div className="oe-card oe-stack" role="alert" style={{ alignItems: 'flex-start' }}>
      <Banner tone="danger" title="Operazione non riuscita">{message}</Banner>
      {onRetry && safeToRetry ? <Button variant="secondary" onClick={onRetry}><Icon name="refresh-cw" size={16} />Riprova</Button> : null}
      {traceId ? <span className="oe-meta">Riferimento: {traceId}</span> : null}
    </div>
  );
}

/** Azione non disponibile con motivo e rimedio. `kind` separa sblocco, permessi, risorse, parametro assente e modulo non ancora implementato. */
export function LockedAction({ label, reason, kind, remedyHref, remedyLabel }: { label: string; reason: string; kind: 'unlock' | 'permission' | 'resource' | 'parameter' | 'not_implemented'; remedyHref?: string; remedyLabel?: string }) {
  const KIND: Record<typeof kind, string> = { unlock: 'Da sbloccare', permission: 'Permesso mancante', resource: 'Risorsa insufficiente', parameter: 'Parametro non definito', not_implemented: 'Non ancora implementato' };
  return (
    <div className="oe-card oe-stack" data-locked-kind={kind} style={{ gap: 8 }}>
      <div className="oe-row"><Icon name="lock" /><strong>{label}</strong><span className="oe-badge oe-badge--warning">{KIND[kind]}</span></div>
      <p>{reason}</p>
      {remedyHref ? <Link to={remedyHref}>{remedyLabel ?? 'Come risolvere'}</Link> : null}
    </div>
  );
}
