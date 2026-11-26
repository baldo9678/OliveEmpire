import type { ReactElement } from 'react';
import type { FacilityDto, LotDto } from '../lib/api';
import { OliveTree } from './OliveTree';

/**
 * v3.5.1 §2.2 — stabilimento e piazzale in 2.5D (assi isometrici a ±30°, luce da sinistra).
 * Tutto ciò che compare viene dallo stato del server: taglia grafica dell'edificio dai m² coperti,
 * silos in vetroresina e fusti rossi dai contenitori reali (vuoti, parziali, pieni), silos inox con il
 * livello dell'olio, cassoni da 240 kg dalle olive fresche in magazzino. Oltre una certa quantità il
 * disegno raggruppa e la legenda riporta il conteggio esatto; la grafica non dà capacità.
 */
const C = Math.cos(Math.PI / 6); const S = 0.5;
const P = (x: number, y: number, z = 0) => [(x - y) * C, (x + y) * S - z] as const;
const pts = (a: ReadonlyArray<readonly [number, number]>) => a.map((p) => p.join(',')).join(' ');

function box(x: number, y: number, z: number, w: number, d: number, h: number, c: { top: string; left: string; right: string }, key?: string | number) {
  const A = P(x, y + d, z), B = P(x + w, y + d, z), Cc = P(x + w, y, z);
  const At = P(x, y + d, z + h), Bt = P(x + w, y + d, z + h), Ct = P(x + w, y, z + h), Dt = P(x, y, z + h);
  return (
    <g key={key}>
      <polygon points={pts([A, B, Bt, At])} fill={c.left} />
      <polygon points={pts([B, Cc, Ct, Bt])} fill={c.right} />
      <polygon points={pts([At, Bt, Ct, Dt])} fill={c.top} />
    </g>
  );
}
function cylinder(x: number, y: number, r: number, h: number, c: { body: string; shade: string; top: string }, fill?: { level: number; color: string }, key?: string | number) {
  const [cx, cy] = P(x, y, 0); const ry = r * 0.5;
  const body = `M${cx - r * C * 1.15} ${cy} L${cx - r * C * 1.15} ${cy - h} A ${r * C * 1.15} ${ry} 0 0 0 ${cx + r * C * 1.15} ${cy - h} L${cx + r * C * 1.15} ${cy} A ${r * C * 1.15} ${ry} 0 0 1 ${cx - r * C * 1.15} ${cy} Z`;
  const rx = r * C * 1.15;
  return (
    <g key={key}>
      <ellipse cx={cx + 6} cy={cy + 2} rx={rx * 1.1} ry={ry * 0.9} fill="#1e2a1f" opacity="0.18" />
      <path d={body} fill={c.body} />
      <path d={`M${cx + rx * 0.15} ${cy - h} L${cx + rx} ${cy - h} L${cx + rx} ${cy} A ${rx} ${ry} 0 0 1 ${cx + rx * 0.15} ${cy + ry * 0.98} Z`} fill={c.shade} opacity="0.55" />
      {fill && fill.level > 0 && (
        <rect x={cx - rx - 2.5} y={cy - h * fill.level} width="2.5" height={h * fill.level} fill={fill.color} rx="1" />
      )}
      <ellipse cx={cx} cy={cy - h} rx={rx} ry={ry} fill={c.top} />
      <ellipse cx={cx} cy={cy - h} rx={rx * 0.35} ry={ry * 0.35} fill={c.shade} opacity="0.5" />
    </g>
  );
}
function crate(x: number, y: number, z: number, fill: number, key: string | number) {
  const g = box(x, y, z, 11, 11, 9, { top: '#a9afa9', left: '#c4c9c3', right: '#9aa09a' });
  const [tx, ty] = P(x + 5.5, y + 5.5, z + 9 * Math.max(0.25, fill));
  return (
    <g key={key}>
      {g}
      {fill > 0 && <ellipse cx={tx} cy={ty} rx={7.8} ry={3.9} fill="#5e6b2c" />}
      {fill > 0 && <ellipse cx={tx - 1.5} cy={ty - 0.6} rx={4.5} ry={2} fill="#7d8d3c" />}
      <polygon points={pts([P(x, y + 11, z + 3), P(x + 11, y + 11, z + 3), P(x + 11, y + 11, z + 5), P(x, y + 11, z + 5)])} fill="#8b918b" opacity="0.6" />
    </g>
  );
}
function drum(x: number, y: number, state: 'full' | 'empty' | 'dirty' | 'working', key: string | number) {
  const red = state === 'dirty' ? { body: '#8f3e36', shade: '#5c2621', top: '#6e2f29' } : { body: '#b2403a', shade: '#6f2420', top: state === 'empty' ? '#c95a52' : '#2b2b2b' };
  return (
    <g key={key}>
      {cylinder(x, y, 4, 13, red, undefined)}
      {state === 'working' && (() => { const [cx, cy] = P(x, y, 15); return <circle cx={cx} cy={cy - 4} r="2.2" fill="#c5a361" />; })()}
    </g>
  );
}
function pallet(x: number, y: number, key: string | number) {
  return box(x - 1, y - 1, 0, 12, 12, 1.6, { top: '#c9a877', left: '#a9875a', right: '#8f7049' }, key);
}

export function buildingSize(m2: number): 'S' | 'M' | 'L' | 'XL' { return m2 < 150 ? 'S' : m2 < 400 ? 'M' : m2 < 1000 ? 'L' : 'XL'; }

export function YardScene({ f, lots }: { f: FacilityDto; lots: LotDto[] }) {
  const size = buildingSize(f.coveredM2);
  const W = { S: 92, M: 122, L: 152, XL: 182 }[size];
  const D = { S: 66, M: 80, L: 94, XL: 108 }[size];
  const H = { S: 30, M: 34, L: 38, XL: 42 }[size];
  const bx = 0; const by = 0;
  const metalRoof = f.buildingCode === 'warehouse' || f.buildingCode === 'agri_shed';
  const operational = f.status === 'operational';

  // Olive fresche nel magazzino dello stabilimento → cassoni da 240 kg (pieni + uno parziale).
  const freshKg = lots.filter((l) => l.productCode === 'olive_fresh' && l.locationId === f.warehouse?.id).reduce((s, l) => s + Number(l.quantityKg), 0);
  const fullCrates = Math.floor(freshKg / 240); const partial = freshKg - fullCrates * 240;
  const crateList = [...Array.from({ length: fullCrates }, () => 1), ...(partial > 1 ? [partial / 240] : [])];
  const CRATE_MAX = 24;
  const drums = f.containers.drums;
  const drumState = (d: (typeof drums)[number]) => (d.job ? 'working' : d.state === 'EMPTY_DIRTY' || d.state === 'CLEANING' ? 'dirty' : d.content ? 'full' : 'empty') as 'full' | 'empty' | 'dirty' | 'working';
  const DRUM_MAX = 32;
  const tanks = f.containers.tanks;
  const els: ReactElement[] = [];

  // Piazzale: pavimentazione e strisce di percorso.
  const yard = [P(-16, -14), P(W + 78, -14), P(W + 78, D + 64), P(-16, D + 64)] as const;
  // Edificio: muri in pietra/intonaco, fronte aperto verso il piazzale (lato destro), tetto.
  const wall = { top: '#ebe2cd', left: '#d8cbae', right: '#bfae8b' };
  els.push(box(bx, by, 0, W, 3, H, wall, 'wall-back'));
  els.push(box(bx, by, 0, 3, D, H, wall, 'wall-left'));
  for (let k = 10; k < W - 12; k += 22) els.push(<polygon key={`win-${k}`} points={pts([P(k, 3, H * 0.45), P(k + 12, 3, H * 0.45), P(k + 12, 3, H * 0.8), P(k, 3, H * 0.8)])} fill="#7f9aa3" stroke="#6d6557" strokeWidth="0.8" />);
  for (let k = 12; k < D - 10; k += 24) els.push(<polygon key={`winl-${k}`} points={pts([P(3, k, H * 0.45), P(3, k + 12, H * 0.45), P(3, k + 12, H * 0.8), P(3, k, H * 0.8)])} fill="#6f8890" stroke="#6d6557" strokeWidth="0.8" />);
  // Portone del magazzino sul lato sinistro, verso il piazzale di carico.
  els.push(<polygon key="door" points={pts([P(3, D - 30, 0), P(3, D - 10, 0), P(3, D - 10, H * 0.62), P(3, D - 30, H * 0.62)])} fill="#6f7f5c" />);
  // Interno: pavimento in cemento con linee gialle.
  els.push(<polygon key="floor" points={pts([P(3, 3, 0.2), P(W, 3, 0.2), P(W, D, 0.2), P(3, D, 0.2)])} fill="#cfcabd" />);
  els.push(<polyline key="lane" points={pts([P(8, D - 10, 0.3), P(W - 6, D - 10, 0.3)])} stroke="#d8b23a" strokeWidth="1.2" fill="none" />);
  // Macchine: un blocco inox per macchina installata (grandezza dalla taglia), stato dal server.
  const machines = f.machines.filter((m) => !['oil_silo', 'fiberglass_tank'].includes(m.code));
  machines.slice(0, 14).forEach((m, i) => {
    const col = i % 7; const row = Math.floor(i / 7);
    const s = { S: 10, M: 13, L: 16, XL: 19 }[m.size as 'S'] ?? 13;
    const x = 10 + col * ((W - 24) / 7); const y = 12 + row * 24;
    const busy = !!m.activeOperation; const broken = m.state === 'broken';
    els.push(box(x, y, 0, s, s * 0.8, s * 0.9, { top: broken ? '#c7958f' : '#dfe4e5', left: '#b9c1c3', right: '#98a2a5' }, `m-${m.id}`));
    if (busy) { const [cx, cy] = P(x + s / 2, y + s * 0.4, s * 0.9 + 3); els.push(<circle key={`mb-${m.id}`} cx={cx} cy={cy} r="2.2" fill="#6ea04a"><animate attributeName="opacity" values="1;0.3;1" dur="1.4s" repeatCount="indefinite" /></circle>); }
  });
  // Silos in vetroresina (sivigliana/olive) bianchi, con livello del contenuto.
  tanks.slice(0, 8).forEach((t, i) => {
    const r = { S: 6, M: 8.5, L: 11, XL: 13 }[t.variant as 'S'] ?? 8.5; const h = r * 3.2;
    els.push(cylinder(W - 14 - (i % 4) * 22, D - 30 - Math.floor(i / 4) * 22, r, h, { body: '#eef0ec', shade: '#b9bfba', top: '#f8f9f6' },
      { level: t.content ? Math.min(1, t.content.kg / t.usefulKg) : 0, color: '#778c59' }, `t-${t.id}`));
  });
  // Silos inox dell'olio con livello.
  f.silos.slice(0, 8).forEach((s, i) => {
    els.push(cylinder(18 + i * 13, D - 18, 5.5, 22, { body: '#c9d0d3', shade: '#7f8a8e', top: '#e6eaec' },
      { level: s.capacityL > 0 ? s.usedL / s.capacityL : 0, color: '#c5a361' }, `s-${s.id}`));
  });
  // Tetto: lato posteriore in tegole o lamiera (solo falda di fondo, l'interno resta visibile).
  const roof = metalRoof ? '#8e979a' : '#b77953';
  const RD = D * 0.3; const RZ = H + 14;
  els.push(<polygon key="roof" points={pts([P(-3, -3, H), P(W + 3, -3, H), P(W + 3, RD, RZ), P(-3, RD, RZ)])} fill={roof} />);
  els.push(<polygon key="roof-side" points={pts([P(-3, -3, H), P(-3, RD, RZ), P(-3, RD, H)])} fill="#d0c2a3" />);
  els.push(<polygon key="roof-edge" points={pts([P(-3, RD, RZ), P(W + 3, RD, RZ), P(W + 3, RD, RZ - 2), P(-3, RD, RZ - 2)])} fill={metalRoof ? '#6c7477' : '#7d4f35'} />);
  for (let k = 2; k < W; k += metalRoof ? 8 : 5) els.push(<line key={`tile-${k}`} x1={P(k, -3, H)[0]} y1={P(k, -3, H)[1]} x2={P(k, RD, RZ)[0]} y2={P(k, RD, RZ)[1]} stroke={metalRoof ? '#7c8588' : '#9a5e40'} strokeWidth="0.7" />);
  if (!metalRoof && f.foodGrade) for (let k = 12; k < W - 30; k += 34) els.push(<polygon key={`pv-${k}`} points={pts([P(k, 2, H + 2.3), P(k + 22, 2, H + 2.3), P(k + 22, RD - 6, RZ - 1.6), P(k, RD - 6, RZ - 1.6)])} fill="#2d3f5a" stroke="#c0c8d0" strokeWidth="0.5" opacity="0.9" />);
  if (!operational) els.push(<g key="scaffold" opacity="0.75">{[10, 30, 50].map((k) => box(k, -6, 0, 1, 1, H + 6, { top: '#c5a361', left: '#c5a361', right: '#a88a4f' }, `sc-${k}`))}</g>);

  // Piazzale: cassoni su pallet (raggruppati), fusti rossi su pallet da 4.
  crateList.slice(0, CRATE_MAX).forEach((fill, i) => {
    const col = i % 6; const row = Math.floor(i / 6);
    const x = -2 + col * 13; const y = D + 8 + row * 13;
    els.push(crate(x, y, 0, fill, `c-${i}`));
  });
  // Pallet prima, poi i fusti in ordine di profondità (x + y), per una sovrapposizione corretta.
  const placed = drums.slice(0, DRUM_MAX).map((d, i) => {
    const p = Math.floor(i / 4); const k = i % 4; const px = W + 12 + (p % 4) * 15; const py = 6 + Math.floor(p / 4) * 15;
    return { d, p, px, py, x: px + 3 + (k % 2) * 5.5, y: py + 3 + Math.floor(k / 2) * 5.5 };
  });
  [...new Map(placed.map((q) => [q.p, q])).values()].sort((a, b) => a.px + a.py - b.px - b.py).forEach((q) => els.push(pallet(q.px, q.py, `p-${q.p}`)));
  placed.sort((a, b) => a.x + a.y - b.x - b.y).forEach((q) => els.push(drum(q.x, q.y, drumState(q.d), `d-${q.d.id}`)));
  // Ulivi intorno al piazzale (decorativi, deterministici).
  const trees = [[-26, D + 50], [-24, -8], [W + 70, -18], [W + 74, D + 58]].map(([x, y], i) => {
    const [sx, sy] = P(x!, y!); return <g key={`tr-${i}`} transform={`translate(${sx - 30} ${sy - 56})`}><OliveTree age={25 + i * 10} seed={`yard-${i}`} size={60} base={false} /></g>;
  });

  const all = [...yard];
  const minX = Math.min(...all.map((p) => p[0])) - 30; const maxX = Math.max(...all.map((p) => p[0])) + 30;
  const minY = Math.min(...all.map((p) => p[1])) - H - 30; const maxY = Math.max(...all.map((p) => p[1])) + 10;
  const counts = {
    full: drums.filter((d) => drumState(d) === 'full').length, empty: drums.filter((d) => drumState(d) === 'empty').length,
    dirty: drums.filter((d) => drumState(d) === 'dirty').length, working: drums.filter((d) => drumState(d) === 'working').length,
  };
  return (
    <figure className="yard">
      <svg viewBox={`${minX} ${minY} ${maxX - minX} ${maxY - minY}`} role="img"
        aria-label={`Stabilimento taglia grafica ${size}: ${f.machines.length} macchine, ${tanks.length} silos in vetroresina, ${f.silos.length} silos dell'olio, ${drums.length} fusti, ${crateList.length} cassoni di olive fresche`}>
        <defs>
          <linearGradient id="yard-pave" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#d6d0c2" /><stop offset="1" stopColor="#c2bba9" /></linearGradient>
        </defs>
        <polygon points={pts([P(-40, -36), P(W + 100, -36), P(W + 100, D + 86), P(-40, D + 86)])} fill="#b8b48c" />
        <polygon points={pts(yard)} fill="url(#yard-pave)" />
        <polyline points={pts([P(W + 7, -12), P(W + 7, D + 62)])} stroke="#d8b23a" strokeWidth="1.4" strokeDasharray="6 4" fill="none" />
        <polyline points={pts([P(-14, D + 5), P(W + 76, D + 5)])} stroke="#d8b23a" strokeWidth="1.4" strokeDasharray="6 4" fill="none" />
        <polygon points={pts([P(-16, D + 64), P(W + 78, D + 64), P(W + 78, D + 64, 5), P(-16, D + 64, 5)])} fill="#cdbf9f" />
        <polygon points={pts([P(W + 78, -14), P(W + 78, D + 64), P(W + 78, D + 64, 5), P(W + 78, -14, 5)])} fill="#b9aa86" />
        {trees.slice(0, 2)}
        {els}
        {trees.slice(2)}
      </svg>
      <figcaption className="yard-legend">
        <span><i className="sw crate" />Cassoni 240 kg: <b className="num">{fullCrates}</b> pieni{partial > 1 ? <>, 1 parziale ({Math.round(partial)} kg)</> : null}{crateList.length > CRATE_MAX ? ` (disegnati ${CRATE_MAX})` : ''}</span>
        <span><i className="sw drum" />Fusti: <b className="num">{counts.full}</b> pieni, <b className="num">{counts.working}</b> in lavorazione, <b className="num">{counts.empty}</b> vuoti puliti, <b className="num">{counts.dirty}</b> da pulire{drums.length > DRUM_MAX ? ` (disegnati ${DRUM_MAX})` : ''}</span>
        <span><i className="sw tank" />Silos in vetroresina: <b className="num">{tanks.length}</b></span>
        <span><i className="sw steel" />Silos inox olio: <b className="num">{f.silos.length}</b></span>
        <span className="muted">Taglia grafica {size} da {f.coveredM2.toLocaleString('it-IT')} m² coperti</span>
      </figcaption>
    </figure>
  );
}
