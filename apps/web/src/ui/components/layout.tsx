import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { Link } from '../../routes/router';
import { formatMoney, formatServerTime } from '../format';
import { useServerNow } from '../clock';
import { Button, Icon } from '../primitives';

/** Valore di un campo che può non essere disponibile: mai 0 al posto di «non disponibile» (Design System §6). */
export type Maybe<T> = { status: 'available'; value: T } | { status: 'unavailable'; reason: string };

/* ------------------------------------------------------------------ AppShell */
export interface AppShellProps { header: ReactNode; sidebar: ReactNode; children: ReactNode; overlay?: ReactNode; bottomNav?: ReactNode }
/** Slot header/sidebar/main/overlay con skip link e landmark; il contenuto principale è il solo `main`. */
export function AppShell({ header, sidebar, children, overlay, bottomNav }: AppShellProps) {
  return (
    <div className="oe-shell">
      <a className="oe-skip" href="#oe-main">Vai al contenuto principale</a>
      <header className="oe-shell__header" role="banner">{header}</header>
      <aside className="oe-shell__sidebar" aria-label="Navigazione principale" data-tutorial="sidebar">{sidebar}</aside>
      <main id="oe-main" className="oe-shell__main" tabIndex={-1}>{children}</main>
      {bottomNav}
      {overlay}
    </div>
  );
}

/* ------------------------------------------------------------------ Header */
export interface HeaderProps {
  companyName: string;
  cash: Maybe<string>;
  credit: Maybe<string>;
  season: Maybe<{ number: number; detail: string; detailShort: string }>;
  /** Istante UTC ricevuto dal server al momento della risposta. */
  serverNowIso: string | null;
  alertCount: number;
  onOpenNotifications: () => void;
  profileHref: string;
  onOpenMenu?: () => void;
  notificationsRef?: RefObject<HTMLButtonElement | null>;
}
export function Header(p: HeaderProps) {
  const nowMs = useServerNow();
  const show = (m: Maybe<string>, fmt: (v: string) => string) => (m.status === 'available' ? fmt(m.value) : <span title={m.reason}>Non disponibile</span>);
  return (
    <>
      <Link to="/dashboard" className="oe-brand" aria-label="Olive Empire — vai alla Dashboard"><Icon name="leaf" size={24} /><span className="oe-hide-xs">Olive Empire</span></Link>
      <div className="oe-header__items">
        <div className="oe-header__item oe-header__item--wide" aria-label="Azienda"><span className="oe-header__label">Azienda</span><span className="oe-header__value">{p.companyName}</span></div>
        <div className="oe-header__item" data-tutorial="cash"><span className="oe-header__label"><span className="oe-hide-sm">Cassa disponibile</span><span className="oe-show-sm">Cassa</span></span><span className="oe-header__value" data-testid="header-cash">{show(p.cash, formatMoney)}</span></div>
        <div className="oe-header__item oe-header__item--desktop"><span className="oe-header__label">Fido</span><span className="oe-header__value" data-testid="header-credit">{show(p.credit, formatMoney)}</span></div>
        <div className="oe-header__item" data-tutorial="season"><span className="oe-header__label">Annata</span>
          <span className="oe-header__value" data-testid="header-season">{p.season.status === 'available' ? <>{p.season.value.number} · <span className="oe-hide-sm">{p.season.value.detail}</span><span className="oe-show-sm">{p.season.value.detailShort}</span></> : <span title={p.season.reason}>Non disponibile</span>}</span></div>
        <div className="oe-header__item oe-header__item--desktop" data-tutorial="clock"><span className="oe-header__label">Orario server</span>
          <span className="oe-header__value" data-testid="header-clock">{p.serverNowIso ? formatServerTime(new Date(nowMs).toISOString()) : 'Non disponibile'}</span></div>
        <button ref={p.notificationsRef} type="button" className="oe-header__btn" onClick={p.onOpenNotifications} aria-label={`Notifiche, ${p.alertCount} non lette`}>
          <Icon name="bell" />{p.alertCount > 0 ? <span className="oe-header__count" aria-hidden="true">{p.alertCount}</span> : null}
        </button>
        <Link to={p.profileHref} className="oe-header__btn oe-header__item--desktop" aria-label="Profilo aziendale"><Icon name="user" /></Link>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ Sidebar */
export interface SidebarItem { id: string; label: string; icon: string; href: string; group?: string }
export function Sidebar({ items, activeId, secondary }: { items: SidebarItem[]; activeId: string | null; secondary?: SidebarItem[] }) {
  const render = (i: SidebarItem) => (
    <li key={i.id}>
      <Link to={i.href} className="oe-nav__link" aria-current={i.id === activeId ? 'page' : undefined} aria-label={i.label} title={i.label}>
        <Icon name={i.icon} /><span className="oe-nav__text">{i.label}</span>
      </Link>
    </li>
  );
  const groups: { label: string; items: SidebarItem[] }[] = [];
  for (const item of items) {
    const label = item.group ?? '';
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return (
    <nav aria-label="Sezioni">
      {groups.map((group, index) => <div key={`${group.label}-${index}`} className="oe-nav-group">
        {group.label ? <div className="oe-nav-group__label">{group.label}</div> : null}
        <ul className="oe-nav" aria-label={group.label || undefined}>{group.items.map(render)}</ul>
      </div>)}
      {secondary?.length ? <><div className="oe-nav__sep" role="separator" /><ul className="oe-nav">{secondary.map(render)}</ul></> : null}
    </nav>
  );
}

/* ------------------------------------------------------------------ ContextTabs */
export interface ContextTab { id: string; label: string; href: string | null; lockedReason?: string }
export function ContextTabs({ tabs, activeId, label = 'Sezioni del modulo' }: { tabs: ContextTab[]; activeId: string | null; label?: string }) {
  return (
    <nav aria-label={label} className="oe-tabs">
      {tabs.map((t) =>
        t.href && !t.lockedReason ? (
          <Link key={t.id} to={t.href} className="oe-tab" aria-current={t.id === activeId ? 'page' : undefined}>{t.label}</Link>
        ) : (
          <span key={t.id} className="oe-tab" aria-disabled="true" title={t.lockedReason}>
            <Icon name="lock" size={16} />&nbsp;{t.label}<span className="oe-sr-only"> — non disponibile: {t.lockedReason ?? 'destinazione non definita'}</span>
          </span>
        ))}
    </nav>
  );
}

/* ------------------------------------------------------------------ Breadcrumb */
export interface Crumb { label: string; href?: string }
export function Breadcrumb({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Percorso">
      <ol className="oe-crumbs">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return <li key={`${c.label}-${i}`}>{c.href && !last ? <Link to={c.href}>{c.label}</Link> : <span aria-current={last ? 'page' : undefined}>{c.label}</span>}</li>;
        })}
      </ol>
    </nav>
  );
}

/* ------------------------------------------------------------------ ScopeSelector */
export interface ScopeOption { value: string; label: string; locked?: boolean }
/** Sede/distretto/consolidato: cambia solo il filtro di lettura, mai dati economici. */
export function ScopeSelector({ label, options, value, onChange, emptyMessage = 'Nessun ambito disponibile' }: { label: string; options: ScopeOption[]; value: string | null; onChange: (v: string) => void; emptyMessage?: string }) {
  const id = useId();
  if (options.length === 0) return <p className="oe-meta" role="status">{emptyMessage}</p>;
  return (
    <div className="oe-field">
      <label className="oe-field__label" htmlFor={id}>{label}</label>
      <select id={id} className="oe-input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {value === null ? <option value="" disabled>Seleziona…</option> : null}
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.locked}>{o.label}{o.locked ? ' (non disponibile)' : ''}</option>)}
      </select>
    </div>
  );
}

/* ------------------------------------------------------------------ MobileDrawer */
const FOCUSABLE = 'a[href], button:not([aria-disabled="true"]), input, select, textarea, [tabindex]:not([tabindex="-1"])';
export interface MobileDrawerProps { open: boolean; onClose: () => void; title: string; children: ReactNode; returnFocusRef?: RefObject<HTMLElement | null> }
/** Pannello modale dal basso: focus intrappolato, ESC, ritorno del focus, scroll di pagina bloccato solo se aperto. */
export function MobileDrawer({ open, onClose, title, children, returnFocusRef }: MobileDrawerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const sheet = ref.current;
    sheet?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); latestClose.current(); return; }
      if (e.key !== 'Tab' || !sheet) return;
      const f = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (f.length === 0) return;
      const first = f[0]!, last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      returnFocusRef?.current?.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="oe-drawer" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className="oe-drawer__sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="oe-drawer__grab" aria-hidden="true" />
        <div className="oe-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <h2 id={titleId}>{title}</h2>
          <Button variant="tertiary" onClick={onClose} aria-label="Chiudi"><Icon name="x" /></Button>
        </div>
        {children}
      </div>
    </div>
  );
}
