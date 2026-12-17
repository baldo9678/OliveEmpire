import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Link } from '../../routes/router';
import { matchesSearch } from '../operational-search';
import { useServerNow } from '../clock';
import { formatDateTimeUtc, formatDecimal, formatMoney, formatQuantity, formatRealDuration } from '../format';
import { AssetPlaceholder, Badge, Card, Icon, type Tone } from '../primitives';
import type { Maybe } from './layout';

/* ------------------------------------------------------------------ Money / Quantity */
/** Importo EUR decimale testuale; nessun calcolo in virgola mobile. Un valore assente è «Non disponibile», mai € 0. */
export function Money({ value, reason }: { value: string | null | undefined; reason?: string }) {
  if (value === null || value === undefined) return <span className="oe-num" title={reason}>Non disponibile{reason ? <span className="oe-sr-only"> — {reason}</span> : null}</span>;
  return <span className="oe-num">{formatMoney(value)}</span>;
}
export function Quantity({ value, unit, reason }: { value: string | null | undefined; unit: string; reason?: string }) {
  if (value === null || value === undefined) return <span className="oe-num" title={reason}>Non disponibile</span>;
  return <span className="oe-num">{formatQuantity(value, unit)}</span>;
}

/* ------------------------------------------------------------------ StatusLabel */
export type UiState = 'loading' | 'ready' | 'empty' | 'locked' | 'unavailable' | 'invalid' | 'quote_changed' | 'submitting' | 'committed' | 'running' | 'completed' | 'failed';
const STATE_LABEL: Record<UiState, { label: string; tone: Tone; icon: string }> = {
  loading: { label: 'Caricamento', tone: 'neutral', icon: 'loader-circle' }, ready: { label: 'Pronto', tone: 'success', icon: 'check' },
  empty: { label: 'Nessun dato', tone: 'neutral', icon: 'info' }, locked: { label: 'Bloccato', tone: 'warning', icon: 'lock' },
  unavailable: { label: 'Non disponibile', tone: 'neutral', icon: 'info' }, invalid: { label: 'Non valido', tone: 'danger', icon: 'circle-x' },
  quote_changed: { label: 'Preventivo cambiato', tone: 'warning', icon: 'triangle-alert' }, submitting: { label: 'Invio in corso', tone: 'info', icon: 'loader-circle' },
  committed: { label: 'Registrato', tone: 'success', icon: 'check' }, running: { label: 'In corso', tone: 'info', icon: 'clock' },
  completed: { label: 'Completato', tone: 'success', icon: 'check' }, failed: { label: 'Non riuscito', tone: 'danger', icon: 'circle-x' },
};
/** Stato UI (12 stati del registro, non enum del motore): testo e icona oltre al colore. */
export function StatusLabel({ state, label, reason }: { state: UiState; label?: string; reason?: string }) {
  const s = STATE_LABEL[state];
  return <Badge tone={s.tone}><span className={state==='running'?'oe-live-indicator':state==='submitting'?'oe-submit-indicator':undefined}><Icon name={s.icon} size={16} /></span>{label ?? s.label}{reason ? <span className="oe-sr-only">: {reason}</span> : null}</Badge>;
}

/* ------------------------------------------------------------------ KPI */
export interface KPIProps { label: string; value: Maybe<ReactNode>; unit?: string; period?: string; scope?: string; delta?: { sign: '+' | '−' | '='; text: string } }
/** Valore con etichetta, unità, periodo e ambito; zero resta 0, assente diventa «Non disponibile» con motivo visibile. */
export function KPI({ label, value, unit, period, scope, delta }: KPIProps) {
  return (
    <Card className="oe-kpi" as="article">
      <span className="oe-kpi__label">{label}</span>
      {value.status === 'available'
        ? <span className="oe-kpi__value">{value.value}{unit ? <span className="oe-meta"> {unit}</span> : null}</span>
        : <><span className="oe-kpi__value oe-kpi__value--na">Non disponibile</span><span className="oe-kpi__note">{value.reason}</span></>}
      {period || scope ? <span className="oe-kpi__note">{[scope, period].filter(Boolean).join(' · ')}</span> : null}
      {delta ? <span className="oe-kpi__note">{delta.sign} {delta.text}</span> : null}
    </Card>
  );
}

/* ------------------------------------------------------------------ DataTable */
export interface Column<R> { key: string; header: string; align?: 'left' | 'right'; render: (row: R) => ReactNode; sortValue?: (row: R) => string | number }
export interface DataTableProps<R> {
  caption: string; columns: Column<R>[]; rows: R[]; rowId: (r: R) => string; state?: Extract<UiState, 'loading' | 'ready' | 'empty' | 'unavailable' | 'failed'>;
  emptyMessage?: string; errorMessage?: string; selectedId?: string | null; onSelect?: (id: string) => void;
  searchValue?: (row: R) => string;
  /** Vista mobile a schede per confronti di sola lettura. */
  mobileCards?: boolean;
}
/** Tabella con intestazioni semantiche, ordinamento locale per colonna e stati loading/empty/error. Le righe arrivano dal server. */
export function DataTable<R>({ caption, columns, rows, rowId, state = 'ready', emptyMessage = 'Nessuna riga da mostrare', errorMessage = 'Dati non disponibili', selectedId, onSelect, searchValue, mobileCards = false }: DataTableProps<R>) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [query, setQuery] = useState('');
  if (state === 'loading') return <div role="status" aria-busy="true" className="oe-card">Caricamento…</div>;
  if (state === 'failed' || state === 'unavailable') return <div role="alert" className="oe-card">{errorMessage}</div>;
  if (rows.length === 0) return <div role="status" className="oe-card">{emptyMessage}</div>;
  const col = sort ? columns.find((c) => c.key === sort.key) : undefined;
  const filtered = searchValue ? rows.filter((r) => matchesSearch(query, searchValue(r))) : rows;
  const data = col?.sortValue ? [...filtered].sort((a, b) => { const x = col.sortValue!(a), y = col.sortValue!(b); return (x < y ? -1 : x > y ? 1 : 0) * sort!.dir; }) : filtered;
  const table = (
    <div className={`oe-table-wrap oe-operational-table${mobileCards ? ' oe-table-wrap--cards' : ''}`} tabIndex={0} role="region" aria-label={caption}>
      <table className="oe-table" role="table">
        <caption className="oe-sr-only">{caption}</caption>
        <thead role="rowgroup"><tr role="row">{columns.map((c) => (
          <th key={c.key} role="columnheader" scope="col" className={c.align === 'right' ? 'oe-right' : undefined} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
            {c.sortValue ? <button type="button" className="oe-btn oe-btn--tertiary" style={{ minHeight: 24, padding: 0 }} onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: (s.dir * -1) as 1 | -1 } : { key: c.key, dir: 1 }))}>{c.header}</button> : c.header}
          </th>))}</tr></thead>
        <tbody role="rowgroup">{data.map((r) => {
          const id = rowId(r);
          return (
            <tr key={id} role="row" aria-selected={onSelect ? selectedId === id : undefined} onClick={onSelect ? (e) => { if (!(e.target instanceof Element) || !e.target.closest('button, a, input, select, textarea, label, summary, [role="button"], [contenteditable="true"]')) onSelect(id); } : undefined}
              {...(onSelect ? { tabIndex: 0, onKeyDown: (e: ReactKeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(id); } } } : {})}>
              {columns.map((c) => <td key={c.key} role="cell" className={c.align === 'right' ? 'oe-right' : undefined}>{mobileCards ? <><span className="oe-mobile-cell-label" aria-hidden="true">{c.header}</span><div className="oe-mobile-cell-value">{c.render(r)}</div></> : c.render(r)}</td>)}
            </tr>);
        })}</tbody>
      </table>
    </div>
  );
  if (!searchValue) return table;
  return (
    <div className="oe-stack" style={{ gap: 8 }}>
      <div className="oe-row" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
        <label className="oe-field" style={{ minWidth: 0, maxWidth: '100%' }}>Cerca in {caption}<input className="oe-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        {query ? <button type="button" className="oe-btn oe-btn--tertiary" onClick={() => setQuery('')}>Azzera ricerca</button> : null}
        <span className="oe-meta" role="status">{data.length} di {rows.length} righe</span>
      </div>
      {data.length === 0 ? <p role="status" className="oe-meta">Nessun risultato per questa ricerca.</p> : null}
      {table}
    </div>
  );
}

/* ------------------------------------------------------------------ FilterBar */
export interface FilterDef { id: string; label: string; options: { value: string; label: string }[]; value: string }
export function FilterBar({ filters, onChange, onReset, resultCount, scopeLabel }: { filters: FilterDef[]; onChange: (id: string, value: string) => void; onReset: () => void; resultCount: number; scopeLabel?: string }) {
  return (
    <form className="oe-row" role="search" aria-label="Filtri" onSubmit={(e) => e.preventDefault()}>
      {filters.map((f) => (
        <label key={f.id} className="oe-field"><span className="oe-field__label">{f.label}</span>
          <select className="oe-input" value={f.value} onChange={(e) => onChange(f.id, e.target.value)}>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        </label>))}
      <button type="button" className="oe-btn oe-btn--tertiary" onClick={onReset}>Azzera filtri</button>
      <span className="oe-meta" role="status">{resultCount} risultati{scopeLabel ? ` · ${scopeLabel}` : ''}</span>
    </form>
  );
}

/* ------------------------------------------------------------------ AssetCard */
export interface AssetCardProps { code: string; title: string; subtitle?: string; imageSrc?: string | null; state?: ReactNode; meta?: { label: string; value: ReactNode }[]; selected?: boolean; onSelect?: () => void }
/** Scheda asset per codice del registro. Immagine assente → segnaposto esplicito con il codice, mai un asset diverso. */
export function AssetCard({ code, title, subtitle, imageSrc, state, meta, selected, onSelect }: AssetCardProps) {
  return (
    <article className="oe-card" aria-selected={selected} style={selected ? { borderColor: 'var(--oe-action)' } : undefined}>
      {imageSrc ? <img src={imageSrc} alt={`${title} (${code})`} loading="lazy" style={{ width: '100%', height: 120, objectFit: 'contain' }} /> : <AssetPlaceholder code={code} description={title} minHeight={96} />}
      <h3 style={{ marginTop: 8 }}>{title}</h3>
      {subtitle ? <p className="oe-meta">{subtitle}</p> : null}
      {state}
      {meta?.length ? <dl className="oe-stack" style={{ gap: 4, margin: '8px 0 0' }}>{meta.map((m) => <div key={m.label} className="oe-row" style={{ justifyContent: 'space-between' }}><dt className="oe-meta">{m.label}</dt><dd style={{ margin: 0 }}>{m.value}</dd></div>)}</dl> : null}
      {onSelect ? <button type="button" className="oe-btn oe-btn--secondary" style={{ marginTop: 8 }} aria-pressed={!!selected} onClick={onSelect}>{selected ? 'Selezionato' : 'Seleziona'}</button> : null}
    </article>
  );
}

/* ------------------------------------------------------------------ LotDetail */
export interface LotDetailProps {
  lot: { sku: string; quantity: string; unit: string; reserved?: string | null; location?: string | null; costHistorical?: string | null; season?: number | null; qualityClass?: string | null };
}
/** Dettaglio lotto: mostra solo i campi forniti dal server; qualità e costi non presenti non vengono inventati. */
export function LotDetail({ lot }: LotDetailProps) {
  const rows: [string, ReactNode][] = [
    ['SKU / lineage', lot.sku], ['Quantità fisica', <Quantity key="q" value={lot.quantity} unit={lot.unit} />],
    ...(lot.reserved != null ? [['Impegnata', <Quantity key="r" value={lot.reserved} unit={lot.unit} />] as [string, ReactNode]] : []),
    ...(lot.season != null ? [['Annata', String(lot.season)] as [string, ReactNode]] : []),
    ...(lot.qualityClass ? [['Classe', lot.qualityClass] as [string, ReactNode]] : []),
    ...(lot.location ? [['Ubicazione', lot.location] as [string, ReactNode]] : []),
    ...(lot.costHistorical != null ? [['Costo storico', <Money key="c" value={lot.costHistorical} />] as [string, ReactNode]] : []),
  ];
  return <dl className="oe-card oe-stack" style={{ gap: 8, margin: 0 }}>{rows.map(([k, v]) => <div key={k} className="oe-row" style={{ justifyContent: 'space-between' }}><dt className="oe-meta">{k}</dt><dd style={{ margin: 0 }}>{v}</dd></div>)}</dl>;
}

/* ------------------------------------------------------------------ CapacityMeter */
/** `occupied` include lo stock impegnato ancora presente; `reservedAdditional` solo spazio aggiuntivo; free = total − occupied − reservedAdditional. */
export function CapacityMeter({ total, occupied, reservedAdditional = 0, unit, scope }: { total: number; occupied: number; reservedAdditional?: number; unit: string; scope?: string }) {
  const free = total - occupied - reservedAdditional;
  const pct = (n: number) => (total > 0 ? Math.min(100, (n / total) * 100) : 0);
  const over = free < 0;
  return (
    <div role="group" aria-label={`Capacità${scope ? ` ${scope}` : ''}`}>
      <div className="oe-meter" role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(total, occupied + reservedAdditional)}>
        <span className="oe-meter__seg--occupied" style={{ width: `${pct(occupied)}%` }} />
        <span className="oe-meter__seg--reserved" style={{ width: `${pct(reservedAdditional)}%` }} />
      </div>
      <p className="oe-meta oe-num">Occupato {formatDecimal(String(occupied))} · Prenotato {formatDecimal(String(reservedAdditional))} · Libero {formatDecimal(String(free))} {unit} su {formatDecimal(String(total))} {unit}{over ? ' — capacità superata' : ''}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ ProgressTimer */
/** Conto alla rovescia sull'orologio del server. A zero chiede il refresh al server: non dichiara mai il completamento da solo. */
export function ProgressTimer({ startIso, endIso, label, onElapsed }: { startIso: string; endIso: string; label: string; onElapsed?: () => void }) {
  const now = useServerNow();
  const start = new Date(startIso).getTime(), end = new Date(endIso).getTime();
  const left = end - now;
  const pct = Math.max(0, Math.min(100, ((now - start) / Math.max(1, end - start)) * 100));
  return (
    <div>
      <div className="oe-row" style={{ justifyContent: 'space-between' }}><span>{label}</span>
        <span className="oe-num" role="timer">{left > 0 ? `Tempo reale residuo ${formatRealDuration(left)}` : 'In attesa di conferma dal server'}</span></div>
      <progress className="oe-sr-only" max={100} value={pct} aria-label={label} />
      <div className="oe-meter" aria-hidden="true"><span className="oe-meter__seg--occupied" style={{ width: `${pct}%` }} /></div>
      {left <= 0 && onElapsed ? <button type="button" className="oe-btn oe-btn--tertiary" onClick={onElapsed}>Aggiorna dal server</button> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ AlertList */
export interface AlertItem { id: string; severity: 'info' | 'warning' | 'danger'; message: string; at?: string; href?: string | null; read: boolean }
/** Avvisi deduplicati per id con link canonico; «letto» non modifica il gameplay. */
export function AlertList({ items, onMarkRead, emptyMessage = 'Nessun avviso' }: { items: AlertItem[]; onMarkRead?: (id: string) => void; emptyMessage?: string }) {
  const unique = [...new Map(items.map((i) => [i.id, i])).values()];
  if (unique.length === 0) return <p className="oe-meta" role="status">{emptyMessage}</p>;
  return (
    <ul className="oe-list" aria-label="Avvisi">
      {unique.map((a) => (
        <li key={a.id} className={`oe-list__item${a.read ? '' : ' oe-list__item--unread'}`}>
          <Icon name={a.severity === 'danger' ? 'circle-x' : a.severity === 'warning' ? 'triangle-alert' : 'info'} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <p>{a.href ? <Link to={a.href}>{a.message}</Link> : a.message}</p>
            {a.at ? <p className="oe-meta">{formatDateTimeUtc(a.at)}{a.read ? '' : ' · non letto'}</p> : null}
          </div>
          {!a.read && onMarkRead ? <button type="button" className="oe-btn oe-btn--tertiary" onClick={() => onMarkRead(a.id)}>Segna come letto</button> : null}
        </li>))}
    </ul>
  );
}

/* ------------------------------------------------------------------ QuoteSummary */
export interface QuoteLine { label: string; amount?: string | null; quantity?: string; unit?: string }
export interface QuoteSummaryProps {
  state: Extract<UiState, 'ready' | 'quote_changed' | 'unavailable' | 'invalid'>; lines: QuoteLine[]; balanceVersion?: string; validUntil?: string; warnings?: string[]; reason?: string;
}
/** Riepilogo del preventivo autorevole del server. Non calcola totali: se manca, lo dichiara. */
export function QuoteSummary({ state, lines, balanceVersion, validUntil, warnings = [], reason }: QuoteSummaryProps) {
  if (state === 'unavailable') return <div className="oe-card" role="status"><StatusLabel state="unavailable" reason={reason} /><p>{reason ?? 'Preventivo non disponibile'}</p></div>;
  return (
    <div className="oe-card oe-stack" style={{ gap: 8 }}>
      <div className="oe-row" style={{ justifyContent: 'space-between' }}><h3>Preventivo</h3><StatusLabel state={state} /></div>
      {state === 'quote_changed' ? <p role="alert">Il preventivo è cambiato: verificare le differenze e confermare di nuovo.</p> : null}
      <ul className="oe-list">{lines.map((l, i) => <li key={`${l.label}-${i}`} className="oe-row" style={{ justifyContent: 'space-between' }}><span>{l.label}</span><span>{l.quantity ? <Quantity value={l.quantity} unit={l.unit ?? ''} /> : null} {l.amount !== undefined ? <Money value={l.amount} /> : null}</span></li>)}</ul>
      {warnings.map((w) => <p key={w} className="oe-meta">⚠ {w}</p>)}
      <p className="oe-meta">{[balanceVersion ? `Balance ${balanceVersion}` : null, validUntil ? `valido fino a ${formatDateTimeUtc(validUntil)}` : null].filter(Boolean).join(' · ')}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ AuditTimeline */
export interface AuditEvent { id: string; at: string; actor?: string; description: string }
/** Eventi reali in ordine e fuso espliciti (UTC); mai modificabili. */
export function AuditTimeline({ events, emptyMessage = 'Nessun evento registrato' }: { events: AuditEvent[]; emptyMessage?: string }) {
  if (events.length === 0) return <p className="oe-meta" role="status">{emptyMessage}</p>;
  return (
    <ol className="oe-timeline" aria-label="Cronologia (più recenti per primi, UTC)">
      {events.map((e) => <li key={e.id}><span className="oe-meta">{formatDateTimeUtc(e.at)}{e.actor ? ` · ${e.actor}` : ''}</span><p>{e.description}</p></li>)}
    </ol>
  );
}
