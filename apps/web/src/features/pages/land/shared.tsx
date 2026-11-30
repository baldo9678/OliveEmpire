import { Link } from '../../../routes/router';
import { Badge } from '../../../ui/primitives';

export const TECH_LABEL: Record<string, string> = { T: 'Tradizionale', I: 'Intensivo', S: 'Superintensivo' };
export const COUNTRY_LABEL: Record<string, string> = { IT: 'Italia', ES: 'Spagna', GR: 'Grecia' };

/** Percentuale per la visualizzazione di rapporti (non importi) da una stringa decimale del server. */
export const pct = (v: string, digits = 1): string => `${(Number(v) * 100).toFixed(digits).replace('.', ',')}%`;
export const plotPath = (id: string): string => `/uliveti/terreni/${id}`;
export const purchasePath = (districtId?: string, sku?: string): string => `/uliveti/acquisto${districtId ? `?distretto=${encodeURIComponent(districtId)}${sku ? `&sku=${encodeURIComponent(sku)}` : ''}` : ''}`;
export const techBadge = (t: string) => <Badge tone="neutral">{t} · {TECH_LABEL[t] ?? t}</Badge>;
export const PlotLink = ({ id, children }: { id: string; children: React.ReactNode }) => <Link to={plotPath(id)}>{children}</Link>;

/** Barra semplice (valore 0..1+) con testo: il colore non è l'unico portatore di significato. */
export function RatioBar({ value, label, cap }: { value: number; label: string; cap?: number }) {
  const w = Math.min(100, Math.max(0, value * 100));
  return (
    <div role="img" aria-label={label} style={{ minWidth: 90 }}>
      <div style={{ height: 8, borderRadius: 4, background: 'var(--oe-subtle)', border: '1px solid var(--oe-border)', position: 'relative' }}>
        <div style={{ width: `${w}%`, height: '100%', borderRadius: 4, background: cap !== undefined && value > cap ? 'var(--oe-warning)' : 'var(--oe-action)' }} />
      </div>
      <span className="oe-meta">{label}</span>
    </div>
  );
}
