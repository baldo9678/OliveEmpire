import {
  ArrowLeft, Bell, ChartNoAxesCombined, Check, ChevronRight, CircleX, Clock, Ellipsis, Factory, FlaskConical, Info, Landmark,
  LayoutDashboard, Leaf, LoaderCircle, Lock, LogOut, Menu, RefreshCw, ShoppingCart, Trees, TriangleAlert, User, Users, Warehouse, X,
  type LucideIcon,
} from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { useId } from 'react';

/** Un'unica libreria di icone (Lucide, Design System §1): i nomi sono quelli di Navigation.json. */
const ICONS: Record<string, LucideIcon> = {
  'layout-dashboard': LayoutDashboard, trees: Trees, factory: Factory, warehouse: Warehouse, 'shopping-cart': ShoppingCart,
  'chart-no-axes-combined': ChartNoAxesCombined, landmark: Landmark, 'flask-conical': FlaskConical, users: Users,
  bell: Bell, user: User, menu: Menu, leaf: Leaf, lock: Lock, ellipsis: Ellipsis, 'chevron-right': ChevronRight, x: X, check: Check,
  info: Info, 'triangle-alert': TriangleAlert, 'circle-x': CircleX, clock: Clock, 'loader-circle': LoaderCircle, 'refresh-cw': RefreshCw,
  'arrow-left': ArrowLeft, 'log-out': LogOut,
};

export function Icon({ name, size = 20, label }: { name: string; size?: 16 | 20 | 24; label?: string }) {
  const C = ICONS[name] ?? Info;
  // Icona decorativa: nascosta alle tecnologie assistive; con `label` diventa un'immagine nominata.
  return label ? <C size={size} role="img" aria-label={label} /> : <C size={size} aria-hidden="true" focusable="false" />;
}

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'destructive';
interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> {
  variant?: ButtonVariant;
  loading?: boolean;
  /** Se presente il pulsante è disabilitato e il motivo è leggibile senza hover. */
  disabledReason?: string;
  block?: boolean;
  /** React 19: `ref` è una prop ordinaria dei componenti funzione. */
  ref?: Ref<HTMLButtonElement>;
}

/** Pulsante primitivo: un'azione dominante per area; `loading` mantiene la larghezza e blocca i doppi invii. */
export function Button({ variant = 'primary', loading, disabledReason, block, children, className = '', onClick, ref, ...rest }: ButtonProps) {
  const reasonId = useId();
  const blocked = !!disabledReason || !!loading;
  return (
    <>
      <button {...rest} ref={ref} type={rest.type ?? 'button'} className={`oe-btn oe-btn--${variant}${block ? ' oe-btn--block' : ''} ${className}`.trim()}
        aria-disabled={blocked || undefined} aria-busy={loading || undefined} aria-describedby={disabledReason ? reasonId : undefined}
        onClick={(e) => { if (blocked) { e.preventDefault(); return; } onClick?.(e); }}>
        {loading ? <Icon name="loader-circle" size={16} /> : null}
        {children}
      </button>
      {disabledReason ? <span id={reasonId} className="oe-meta">{disabledReason}</span> : null}
    </>
  );
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';
export function Banner({ tone = 'info', title, children, role }: { tone?: Tone; title?: string; children?: ReactNode; role?: 'alert' | 'status' }) {
  const icon = tone === 'danger' ? 'circle-x' : tone === 'warning' ? 'triangle-alert' : tone === 'success' ? 'check' : 'info';
  return (
    <div className={`oe-banner oe-banner--${tone}`} role={role ?? (tone === 'danger' ? 'alert' : 'status')}>
      <Icon name={icon} />
      <div>{title ? <strong>{title}</strong> : null}{title && children ? <br /> : null}{children}</div>
    </div>
  );
}

export function Card({ title, children, className = '', as: As = 'section', actions }: { title?: string; children?: ReactNode; className?: string; as?: 'section' | 'div' | 'article'; actions?: ReactNode }) {
  return (
    <As className={`oe-card ${className}`.trim()}>
      {title || actions ? <div className="oe-row oe-card__title" style={{ justifyContent: 'space-between' }}>{title ? <h3>{title}</h3> : <span />}{actions}</div> : null}
      {children}
    </As>
  );
}

/** Segnaposto esplicito e sostituibile per un asset mancante: mostra il codice atteso, mai un'immagine altrui. */
export function AssetPlaceholder({ code, description, minHeight = 120 }: { code: string; description: string; minHeight?: number }) {
  return (
    <div className="oe-placeholder" role="img" aria-label={`Asset mancante ${code}: ${description}`} data-missing-asset={code} style={{ minHeight }}>
      <span>Asset mancante · {code}<br />{description}</span>
    </div>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`oe-badge${tone === 'neutral' ? '' : ` oe-badge--${tone}`}`}>{children}</span>;
}
