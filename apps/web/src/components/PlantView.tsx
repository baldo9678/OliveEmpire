import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { FacilityDto } from '../lib/api';

/**
 * Schema animato dell'impianto: le macchine installate disposte lungo le linee (olio, mensa),
 * collegate da condotte in cui il prodotto scorre quando una lavorazione è in corso. Ogni
 * stazione mostra stato, avanzamento e condizione; un clic apre il dettaglio con le azioni.
 */

type Machine = FacilityDto['machines'][number];
type Silo = FacilityDto['silos'][number];

const LINES: Array<{ key: string; label: string; codes: string[] }> = [
  { key: 'oil', label: 'Linea olio', codes: ['washer', 'oil_crusher', 'malaxer', 'decanter', 'separator', 'micro_mill', 'oil_silo', 'bottler', 'capper_labeler'] },
  // v3.1: trattamento e maturazione nello stesso silo in vetroresina; schiacciatura e denocciolatura a fine ciclo.
  { key: 'table', label: 'Linea mensa: silos e lavorazioni finali', codes: ['calibrator', 'fiberglass_tank', 'crusher', 'pitter', 'grinder', 'mixer', 'jar_filler', 'jar_capper', 'pasteurizer'] },
  { key: 'artisan', label: 'Linea artigianale: banco manuale', codes: ['manual_bulk_station'] },
  { key: 'pack', label: 'Linea industriale: confezionamento', codes: ['retail_tray_sealer', 'bucket_filler', 'bucket_closer', 'olive_drum_filler', 'oil_drum_filler', 'ibc_filler', 'cartoner'] },
];

const STATION_W = 116;
const STATION_H = 132;
const GAP = 34;
const LEFT = 150; // spazio per il magazzino di ricevimento
const ROW_H = 190;
const TOP = 34;

export interface StationInfo { machine: Machine; silo?: Silo; tank?: FacilityDto['containers']['tanks'][number]; progress: number | null; running: boolean; blocked: boolean }

export function PlantView({ f, serverNow, renderDetail }: {
  f: FacilityDto; serverNow: number; renderDetail: (s: StationInfo) => ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const rows = useMemo(() => LINES.map((l) => ({
    ...l,
    machines: f.machines.filter((m) => l.codes.includes(m.code)).sort((a, b) => l.codes.indexOf(a.code) - l.codes.indexOf(b.code)),
  })).filter((r) => r.machines.length > 0), [f.machines]);
  const others = f.machines.filter((m) => !LINES.some((l) => l.codes.includes(m.code)));
  if (others.length) rows.push({ key: 'other', label: 'Altre macchine', codes: [], machines: others });

  const info = (m: Machine): StationInfo => {
    const op = m.activeOperation;
    let progress: number | null = null;
    if (op) {
      const start = new Date(op.startedAt).getTime();
      const end = new Date(op.expectedEndAt).getTime();
      const byTime = end > start ? (serverNow - start) / (end - start) : 0;
      const byQty = op.authorized > 0 ? op.processed / op.authorized : 0;
      progress = Math.max(0, Math.min(1, op.batch ? byTime : Math.max(byQty, Math.min(byTime, 0.995))));
    }
    const silo = m.code === 'oil_silo' ? f.silos.find((s) => s.assetId === m.id) : undefined;
    // Silo in vetroresina: livello del contenuto e avanzamento della fase in corso (le fasi in contenitore non hanno una macchina).
    const tank = m.code === 'fiberglass_tank' ? f.containers?.tanks.find((t) => t.assetId === m.id) : undefined;
    if (tank?.job) {
      const start = new Date(tank.job.startedAt).getTime(); const end = new Date(tank.job.endsAt).getTime();
      progress = Math.max(0, Math.min(1, end > start ? (serverNow - start) / (end - start) : 0));
    }
    return { machine: m, silo, tank, progress, running: (op?.status === 'running' || !!tank?.job) && m.state === 'ready', blocked: op?.status === 'blocked' || m.state === 'broken' };
  };

  const width = LEFT + Math.max(1, ...rows.map((r) => r.machines.length)) * (STATION_W + GAP) + 10;
  const height = TOP + rows.length * ROW_H;
  const sel = f.machines.find((m) => m.id === selected);
  const whPct = f.warehouse ? Math.min(1, f.warehouse.usedKg / Math.max(1, f.warehouse.capacityKg)) : 0;
  const anyRunning = f.machines.some((m) => m.activeOperation?.status === 'running');

  return (
    <div className="plant">
      <div className="plant-scroll">
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="group" aria-label={`Schema dell’impianto ${f.name}`}>
          <defs>
            <pattern id={`grid-${f.id}`} width="16" height="16" patternUnits="userSpaceOnUse">
              <path d="M16 0H0V16" fill="none" stroke="var(--line)" strokeWidth="0.6" />
            </pattern>
          </defs>
          <rect width={width} height={height} fill={`url(#grid-${f.id})`} opacity="0.55" />

          {/* Ricevimento e magazzino: da qui partono tutte le linee */}
          <g className="plant-wh" transform={`translate(14 ${TOP})`}>
            <rect width="104" height={rows.length * ROW_H - 40} rx="6" className="wh-body" />
            {f.warehouse && <rect x="8" y={8 + (1 - whPct) * (rows.length * ROW_H - 56)} width="88" height={whPct * (rows.length * ROW_H - 56)} rx="3" className="wh-fill" />}
            {[0, 1, 2].map((i) => <rect key={i} x={18 + i * 26} y={rows.length * ROW_H - 82} width="20" height="18" rx="2" className="crate" />)}
            <text x="52" y="-10" textAnchor="middle" className="plant-label">Magazzino</text>
            <text x="52" y={rows.length * ROW_H - 26} textAnchor="middle" className="plant-small">
              {f.warehouse ? `${Math.round(whPct * 100)}% pieno` : 'nessuno'}
            </text>
          </g>

          {rows.map((r, ri) => {
            const y = TOP + ri * ROW_H;
            const stations = r.machines.map((m, i) => ({ m, x: LEFT + i * (STATION_W + GAP), s: info(m) }));
            return (
              <g key={r.key}>
                <text x={LEFT} y={y - 12} className="plant-line-label">{r.label}</text>
                {/* condotta dal magazzino alla prima stazione */}
                {stations[0] && r.key !== 'other' && (
                  <Pipe x1={118} x2={stations[0].x} y={y + 44} active={stations[0].s.running} />
                )}
                {r.key !== 'other' && stations.slice(1).map((st, i) => stations[i]!.m.code === st.m.code && st.m.kind === 'storage' ? null : (
                  <Pipe key={st.m.id} x1={stations[i]!.x + STATION_W} x2={st.x} y={y + 44} active={flows(stations[i]!, st)} />
                ))}
                {stations.map(({ m, x, s }) => (
                  <Station key={m.id} x={x} y={y} s={s} selected={selected === m.id} onSelect={() => setSelected(selected === m.id ? null : m.id)} />
                ))}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="plant-legend small muted">
        <span><i className="dot run" /> in lavorazione</span>
        <span><i className="dot idle" /> ferma</span>
        <span><i className="dot setup" /> in installazione o manutenzione</span>
        <span><i className="dot bad" /> guasta o bloccata</span>
        {!anyRunning && <span>Clicca una macchina per i dettagli e per avviare una lavorazione.</span>}
      </div>
      {sel && <div className="plant-detail" role="region" aria-label={`Dettaglio ${sel.name}`}>{renderDetail(info(sel))}</div>}
    </div>
  );
}

/** Il prodotto scorre fra due stazioni della stessa lavorazione, o fra un silos e la macchina che lo riempie o lo svuota. */
function flows(a: { m: Machine; s: StationInfo }, b: { m: Machine; s: StationInfo }): boolean {
  const opA = a.m.activeOperation?.id; const opB = b.m.activeOperation?.id;
  if (a.s.running && b.s.running && opA && opA === opB) return true;
  if (b.s.running && a.m.code === 'oil_silo' && ['bottling', 'oil_drumming', 'ibc_filling'].includes(b.m.activeOperation?.type ?? '')) return true;
  if (a.s.running && b.m.code === 'oil_silo' && a.m.activeOperation?.type === 'milling') return true;
  return false;
}

function Pipe({ x1, x2, y, active }: { x1: number; x2: number; y: number; active: boolean }) {
  return (
    <g className={`pipe${active ? ' flowing' : ''}`}>
      <line x1={x1} y1={y} x2={x2} y2={y} className="pipe-body" />
      <line x1={x1} y1={y} x2={x2} y2={y} className="pipe-flow" />
      <path d={`M${x2 - 7} ${y - 5} L${x2 - 1} ${y} L${x2 - 7} ${y + 5}`} className="pipe-arrow" />
    </g>
  );
}

function Station({ x, y, s, selected, onSelect }: { x: number; y: number; s: StationInfo; selected: boolean; onSelect: () => void }) {
  const m = s.machine;
  const state = m.state !== 'ready' ? (m.state === 'broken' ? 'bad' : 'setup') : s.blocked ? 'bad' : s.running ? 'run' : 'idle';
  const level = s.silo ? s.silo.usedL / Math.max(1, s.silo.capacityL) : s.tank ? (s.tank.content?.kg ?? 0) / Math.max(1, s.tank.usefulKg) : s.progress ?? 0;
  const key = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); } };
  const status = m.state === 'installing' ? 'installazione' : m.state === 'maintenance' ? 'manutenzione' : m.state === 'broken' ? 'guasta'
    : s.blocked ? 'bloccata' : s.running ? `${Math.round((s.progress ?? 0) * 100)}%` : s.silo || s.tank ? `${Math.round(level * 100)}%` : 'pronta';
  return (
    <g transform={`translate(${x} ${y})`} className={`station st-${state}${selected ? ' selected' : ''}${s.running ? ' running' : ''}`}
      role="button" tabIndex={0} aria-pressed={selected} aria-label={`${m.name} ${m.size}: ${status}`} onClick={onSelect} onKeyDown={key}>
      <rect className="station-hit" x="-6" y="-6" width={STATION_W + 12} height={STATION_H + 12} rx="10" />
      <rect className="station-pad" width={STATION_W} height="88" rx="8" />
      <g transform={`translate(${(STATION_W - 64) / 2} 12)`}><Glyph code={m.code} level={level} oilClass={s.silo?.lot?.oilClass} tankState={s.tank?.state} /></g>
      {m.state === 'broken' && <text x={STATION_W - 14} y="18" className="badge-bad" textAnchor="middle">!</text>}
      {(m.state === 'installing' || m.state === 'maintenance') && <g className="wrench" transform={`translate(${STATION_W - 22} 6)`}><path d="M4 12 L12 4 M10 2 a4 4 0 1 0 4 4" /></g>}
      <text x={STATION_W / 2} y="104" textAnchor="middle" className="station-name">{short(m.name)}</text>
      <text x={STATION_W / 2} y="118" textAnchor="middle" className="station-sub">{m.size} · {status}</text>
      {s.progress !== null && (
        <g transform="translate(10 76)">
          <rect width={STATION_W - 20} height="5" rx="2.5" className="bar-bg" />
          <rect width={(STATION_W - 20) * (s.progress ?? 0)} height="5" rx="2.5" className="bar-fg" />
        </g>
      )}
      {m.kind !== 'storage' && <rect x={STATION_W - 8} y={8 + (1 - m.condition / 100) * 60} width="3" height={(m.condition / 100) * 60} rx="1.5"
        className={`cond ${m.condition < 40 ? 'low' : m.condition < 60 ? 'mid' : ''}`}><title>{`Stato ${Math.round(m.condition)}%`}</title></rect>}
    </g>
  );
}

const SHORT: Record<string, string> = { 'Riempitrice secchielli': 'Riemp. secchielli', 'Chiuditrice secchielli': 'Chiud. secchielli',
  'Riempitrice fusti olive': 'Fusti di olive', 'Riempitrice fusti e taniche olio': 'Fusti e taniche olio', 'Termosigillatrice vaschette retail': 'Vaschette retail',
  'Silo in vetroresina': 'Silo vetroresina', 'Banco manuale di confezionamento': 'Banco manuale' };
const short = (name: string) => SHORT[name] ?? (name.length > 18 ? name.replace('integrato', '').replace('/defogliatrice', '').replace('/etichettatrice', '/etich.').trim().slice(0, 18) : name);

/** Glifi delle macchine in un riquadro 64×64: le parti con classe «spin» girano quando la stazione lavora. */
function Glyph({ code, level, oilClass, tankState }: { code: string; level: number; oilClass?: string; tankState?: string }) {
  const fillY = (top: number, h: number) => top + (1 - Math.max(0, Math.min(1, level))) * h;
  switch (code) {
    case 'oil_silo':
      return (
        <g className="glyph">
          <path d="M18 8 Q32 0 46 8 V52 H18 Z" className="g-body" />
          <clipPath id="silo-clip"><path d="M18 8 Q32 0 46 8 V52 H18 Z" /></clipPath>
          <rect x="18" y={fillY(8, 44)} width="28" height="60" className={`g-oil ${oilClass ?? ''}`} clipPath="url(#silo-clip)" />
          <path d="M22 52 V60 M42 52 V60" className="g-line" />
        </g>
      );
    case 'fiberglass_tank':
      // Silo verticale in vetroresina: olive in salamoia (deamarizzazione chiara, maturazione ambrata), bolle mentre lavora.
      return (
        <g className="glyph">
          <path d="M16 10 Q32 2 48 10 V50 Q32 56 16 50 Z" className="g-body" />
          <clipPath id="ftank-clip"><path d="M16 10 Q32 2 48 10 V50 Q32 56 16 50 Z" /></clipPath>
          <rect x="16" y={fillY(10, 42)} width="32" height="50" className={tankState === 'DEBITTERING' || tankState === 'DEBITTERED' ? 'g-brine' : 'g-ferment'} clipPath="url(#ftank-clip)" />
          <g className="bubbles"><circle cx="25" cy="44" r="2" /><circle cx="32" cy="38" r="1.6" /><circle cx="40" cy="45" r="2.2" /></g>
          <path d="M20 52 V60 M44 52 V60 M32 54 V60" className="g-line" />
        </g>
      );
    case 'manual_bulk_station':
      // Tramoggia con scarico inferiore, banco e bilancia; un secchiello sotto lo scarico.
      return (
        <g className="glyph">
          <path d="M14 4 H50 L38 22 H26 Z" className="g-body" />
          <g className="press"><path d="M32 22 V30" className="g-line" /></g>
          <path d="M22 30 H42 L40 44 H24 Z" className="g-jar" />
          <rect x="6" y="46" width="52" height="5" rx="2" className="g-body" />
          <path d="M12 51 V60 M52 51 V60" className="g-line" /><rect x="20" y="44" width="24" height="2" className="g-line thin" />
        </g>
      );
    case 'calibrator':
      return (
        <g className="glyph">
          <path d="M6 18 L58 34 L58 42 L6 26 Z" className="g-body" />
          <g className="shake">{[14, 26, 38, 50].map((cx, i) => <circle key={cx} cx={cx} cy={22 + i * 3.5} r={4 - i * 0.7} className="g-olive" />)}</g>
          <path d="M10 46 H54 M18 46 V56 M32 46 V56 M46 46 V56" className="g-line" />
        </g>
      );
    case 'washer':
      return (
        <g className="glyph">
          <circle cx="32" cy="30" r="20" className="g-body" />
          <g className="spin"><path d="M32 12 V48 M14 30 H50 M19 17 L45 43 M45 17 L19 43" className="g-line" /></g>
          <path d="M10 54 q6 -4 12 0 t12 0 t12 0 t12 0" className="g-water" />
        </g>
      );
    case 'oil_crusher':
    case 'crusher':
      return (
        <g className="glyph">
          <path d="M14 6 H50 L42 22 H22 Z" className="g-body" />
          <g className="spin"><circle cx="24" cy="36" r="10" className="g-gear" /><path d="M24 26 V46 M14 36 H34" className="g-line" /></g>
          <g className="spin rev"><circle cx="40" cy="36" r="10" className="g-gear" /><path d="M40 26 V46 M30 36 H50" className="g-line" /></g>
          <path d="M20 54 H44" className="g-line" />
        </g>
      );
    case 'malaxer':
    case 'mixer':
      return (
        <g className="glyph">
          <path d="M10 14 H54 V44 Q32 58 10 44 Z" className="g-body" />
          <g className="spin"><path d="M32 8 V44 M20 30 Q32 22 44 30 M20 38 Q32 46 44 38" className="g-line" /></g>
        </g>
      );
    case 'decanter':
      return (
        <g className="glyph">
          <rect x="4" y="22" width="56" height="22" rx="11" className="g-body" />
          <g className="spin-fast"><path d="M10 33 H54" className="g-line" /><path d="M14 26 L18 40 M24 26 L28 40 M34 26 L38 40 M44 26 L48 40" className="g-line thin" /></g>
          <path d="M14 44 V56 M50 44 V56" className="g-line" />
        </g>
      );
    case 'separator':
      return (
        <g className="glyph">
          <path d="M12 10 H52 L38 46 H26 Z" className="g-body" />
          <g className="spin-fast"><ellipse cx="32" cy="24" rx="14" ry="4" className="g-line" /></g>
          <path d="M32 46 V58" className="g-line" /><circle cx="32" cy="60" r="2.4" className="g-oil evo" />
        </g>
      );
    case 'micro_mill':
      return (
        <g className="glyph">
          <rect x="4" y="12" width="56" height="38" rx="4" className="g-body" />
          <g className="spin"><circle cx="20" cy="31" r="9" className="g-gear" /><path d="M20 22 V40 M11 31 H29" className="g-line" /></g>
          <rect x="34" y="22" width="20" height="10" rx="5" className="g-body" />
          <path d="M44 32 V40" className="g-line" /><path d="M44 42 q-3 4 0 6 q3 -2 0 -6" className="g-oil evo drip" />
        </g>
      );
    case 'pitter':
      return (
        <g className="glyph">
          <rect x="8" y="10" width="48" height="36" rx="4" className="g-body" />
          <g className="press"><path d="M32 4 V24" className="g-line" /><path d="M28 24 H36" className="g-line" /></g>
          <ellipse cx="32" cy="34" rx="8" ry="6" className="g-olive" /><circle cx="32" cy="34" r="2" className="g-hole" />
          <path d="M8 52 H56" className="g-line" />
        </g>
      );
    case 'grinder':
      return (
        <g className="glyph">
          <path d="M14 8 H50 L44 28 H20 Z" className="g-body" />
          <g className="spin-fast"><path d="M20 38 H44 M32 26 V50" className="g-line" /></g>
          <circle cx="32" cy="38" r="12" className="g-ring" />
        </g>
      );
    case 'bottler':
    case 'jar_filler':
    case 'capper_labeler':
    case 'jar_capper': {
      const jar = code.startsWith('jar');
      return (
        <g className="glyph">
          <rect x="2" y="46" width="60" height="6" rx="3" className="g-body" />
          <g className="conveyor">
            {[6, 22, 38, 54].map((cx) => jar
              ? <rect key={cx} x={cx - 6} y="32" width="12" height="14" rx="2" className="g-jar" />
              : <path key={cx} d={`M${cx - 4} 46 V30 Q${cx - 4} 26 ${cx - 1.5} 24 V18 H${cx + 1.5} V24 Q${cx + 4} 26 ${cx + 4} 30 V46 Z`} className="g-bottle" />)}
          </g>
          <g className="press"><rect x="26" y="4" width="12" height="10" className="g-body" /><path d="M32 14 V20" className="g-line" /></g>
        </g>
      );
    }
    case 'retail_tray_sealer':
      return (
        <g className="glyph">
          <rect x="2" y="46" width="60" height="6" rx="3" className="g-body" />
          <g className="conveyor">{[6, 22, 38, 54].map((cx) => <path key={cx} d={`M${cx - 7} 38 H${cx + 7} L${cx + 5} 46 H${cx - 5} Z`} className="g-jar" />)}</g>
          <g className="press"><rect x="22" y="6" width="20" height="12" rx="2" className="g-body" /><path d="M24 22 H40" className="g-heat" /></g>
        </g>
      );
    case 'bucket_filler':
    case 'bucket_closer':
      return (
        <g className="glyph">
          <rect x="2" y="50" width="60" height="5" rx="2.5" className="g-body" />
          <g className="conveyor">{[10, 32, 54].map((cx) => (
            <g key={cx}><path d={`M${cx - 8} 30 H${cx + 8} L${cx + 6} 50 H${cx - 6} Z`} className="g-jar" />
              {code === 'bucket_closer' && <rect x={cx - 9} y="27" width="18" height="4" rx="1.5" className="g-body" />}</g>))}</g>
          {code === 'bucket_filler'
            ? <g className="press"><path d="M26 4 H38 L35 16 H29 Z" className="g-body" /><path d="M32 16 V24" className="g-line" /></g>
            : <g className="press"><rect x="22" y="6" width="20" height="10" rx="2" className="g-body" /><path d="M32 16 V22" className="g-line" /></g>}
        </g>
      );
    case 'olive_drum_filler':
    case 'oil_drum_filler':
      return (
        <g className="glyph">
          <rect x="18" y="22" width="28" height="34" rx="3" className="g-body" />
          <clipPath id="drum-clip"><rect x="18" y="22" width="28" height="34" rx="3" /></clipPath>
          <rect x="18" y={fillY(22, 34)} width="28" height="40" className={code === 'oil_drum_filler' ? 'g-oil evo' : 'g-brine'} clipPath="url(#drum-clip)" />
          <path d="M18 33 H46 M18 45 H46" className="g-line thin" />
          <g className="press"><path d="M26 4 H38 V12 H26 Z" className="g-body" /><path d="M32 12 V22" className="g-line" /></g>
        </g>
      );
    case 'ibc_filler':
      return (
        <g className="glyph">
          <rect x="10" y="18" width="44" height="36" rx="3" className="g-body" />
          <clipPath id="ibc-clip"><rect x="12" y="20" width="40" height="32" rx="2" /></clipPath>
          <rect x="12" y={fillY(20, 32)} width="40" height="34" className="g-oil evo" clipPath="url(#ibc-clip)" />
          <path d="M10 30 H54 M10 42 H54 M21 18 V54 M32 18 V54 M43 18 V54" className="g-line thin" />
          <path d="M8 56 H56 M12 56 V60 M52 56 V60" className="g-line" />
          <g className="press"><path d="M28 4 H36 V12 H28 Z" className="g-body" /><path d="M32 12 V18" className="g-line" /></g>
        </g>
      );
    case 'cartoner':
      return (
        <g className="glyph">
          <rect x="2" y="48" width="60" height="5" rx="2.5" className="g-body" />
          <g className="conveyor">{[12, 34, 56].map((cx) => (
            <g key={cx}><rect x={cx - 9} y="32" width="18" height="16" className="g-jar" /><path d={`M${cx - 9} 32 L${cx - 13} 26 M${cx + 9} 32 L${cx + 13} 26`} className="g-line thin" /></g>))}</g>
          <g className="press"><rect x="24" y="4" width="16" height="12" rx="2" className="g-body" /><path d="M32 16 V24" className="g-line" /></g>
        </g>
      );
    case 'pasteurizer':
      return (
        <g className="glyph">
          <rect x="6" y="14" width="52" height="34" rx="4" className="g-body" />
          <g className="heat"><path d="M20 26 q4 -4 0 -8 M32 26 q4 -4 0 -8 M44 26 q4 -4 0 -8" className="g-heat" /></g>
          <path d="M6 40 H58" className="g-line" />
        </g>
      );
    default:
      return <g className="glyph"><rect x="8" y="10" width="48" height="40" rx="5" className="g-body" /></g>;
  }
}
