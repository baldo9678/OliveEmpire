import { treeSprite } from './assets';
/**
 * v3.5.1 §2.2 — ulivo 2.5D procedurale (proiezione isometrica comune, luce da sinistra in alto).
 * Stadi 1–3, 5–10, 15–40, 80+ anni con interpolazione; salute e carico di frutti dallo stato reale.
 * Variazioni deterministiche dal seme (nessun numero casuale a ogni render).
 */
export function ageStage(age: number): 0 | 1 | 2 | 3 {
  return age < 4 ? 0 : age < 12 ? 1 : age < 60 ? 2 : 3;
}

function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}

/**
 * Ulivo: sprite del registro (fasce B–D, M9) quando disponibile, altrimenti disegno procedurale.
 * Lo sprite cresce in scala con l'età dentro la fascia e vira al giallo con la salute bassa.
 */
export function OliveTree(props: TreeProps) {
  const sprite = props.procedural ? null : treeSprite(ageStage(props.age));
  if (!sprite) return <ProceduralTree {...props} />;
  const { age, health = 90, seed = 'olive', size = 220, title } = props;
  const t = Math.max(0, Math.min(1, Math.log1p(age) / Math.log1p(90)));
  const w = 240 * (0.5 + 0.5 * t); const h = w * sprite.h / sprite.w;
  const sick = Math.max(0, Math.min(1, (75 - health) / 45));
  const id = `ots-${seed.replace(/[^a-z0-9]/gi, '')}`;
  // Matrice: desatura e sposta verso il giallo-oliva in proporzione al deperimento.
  const k = sick * 0.6;
  const m = [1 - k * 0.2, k * 0.3, 0, 0, 0.02 * k, k * 0.1, 1 - k * 0.25, 0, 0, 0.01 * k, 0, 0, 1 - k * 0.5, 0, 0, 0, 0, 0, 1, 0].join(' ');
  return (
    <svg viewBox="0 0 240 230" width={size} height={size * 230 / 240} role="img" aria-label={title ?? `Ulivo di ${Math.round(age)} anni`}>
      {sick > 0 && <defs><filter id={id}><feColorMatrix type="matrix" values={m} /></filter></defs>}
      <image href={sprite.file} x={120 - w / 2} y={226 - h} width={w} height={h} filter={sick > 0 ? `url(#${id})` : undefined} />
    </svg>
  );
}

interface TreeProps { age: number; health?: number; fruit?: number; seed?: string; size?: number; base?: boolean; title?: string; procedural?: boolean }

function ProceduralTree({ age, health = 90, fruit = 0, seed = 'olive', size = 220, base = true, title }: TreeProps) {
  const r = rng(seed);
  const t = Math.max(0, Math.min(1, Math.log1p(age) / Math.log1p(90)));
  const crownW = 26 + 66 * t;      // semiasse orizzontale della chioma
  const crownH = 18 + 34 * t;      // semiasse verticale: chioma larga e bassa, potata a vaso
  const trunkH = 28 + 50 * t;
  const trunkW = 2.5 + 13 * t;
  const gx = 120; const gy = 176;
  // Foglia argentata; con salute bassa vira verso il giallo-oliva.
  const sick = Math.max(0, Math.min(1, (75 - health) / 45));
  const mix = (a: number[], b: number[], k: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i]! - v) * k)).join(',')})`;
  const leafShadow = mix([52, 70, 50], [96, 92, 50], sick);
  const leafDark = mix([82, 104, 72], [132, 122, 64], sick);
  const leafMid = mix([122, 142, 98], [166, 150, 84], sick);
  const leafLight = mix([150, 166, 128], [190, 176, 112], sick);
  const leafSilver = mix([196, 204, 186], [214, 204, 160], sick);
  const lean = (r() - 0.5) * 12 * t;
  const cx = gx + lean;
  const cy = gy - trunkH - crownH * 0.55;
  // Grappoli di foglie distribuiti in un'ellisse (più fitti per gli alberi adulti), dipinti dal fondo.
  const n = Math.round(12 + 40 * t);
  const clusters = Array.from({ length: n }, () => {
    const a = r() * Math.PI * 2; const d = Math.sqrt(r());
    const x = cx + Math.cos(a) * d * crownW * 0.92;
    const y = cy + Math.sin(a) * d * crownH * 0.85 - (1 - d) * crownH * 0.25;
    const s = (6 + 8 * t) * (0.75 + r() * 0.6);
    const leaves = Array.from({ length: 7 }, () => ({ dx: (r() - 0.5) * s * 1.5, dy: (r() - 0.55) * s * 0.9, rot: -35 + r() * 70 + (r() < 0.5 ? 0 : 180) }));
    return { x, y, s, leaves };
  }).sort((a, b) => a.y - b.y);
  // Tronco: più fusti attorcigliati negli alberi vecchi, con colletto allargato.
  const strands = t > 0.7 ? 3 : t > 0.35 ? 2 : 1;
  const trunks = Array.from({ length: strands }, (_, k) => {
    const off = (k - (strands - 1) / 2) * trunkW * 0.7;
    const w = trunkW / Math.sqrt(strands) * (0.9 + r() * 0.3);
    const top = { x: cx + off * 0.5 + (r() - 0.5) * 6 * t, y: gy - trunkH };
    const c1 = { x: gx + off + (k % 2 ? 1 : -1) * 8 * t, y: gy - trunkH * 0.35 };
    const c2 = { x: top.x - (k % 2 ? -1 : 1) * 9 * t, y: gy - trunkH * 0.75 };
    const flare = w * (1.3 + t * 0.6);
    return `M${gx + off - flare} ${gy + 2} C ${c1.x - w} ${c1.y}, ${c2.x - w} ${c2.y}, ${top.x - w * 0.6} ${top.y}
      L ${top.x + w * 0.6} ${top.y} C ${c2.x + w} ${c2.y}, ${c1.x + w} ${c1.y}, ${gx + off + flare} ${gy + 2} Z`;
  });
  const branches = t > 0.2 ? Array.from({ length: 2 + Math.round(t * 3) }, (_, i) => {
    const dir = i % 2 ? 1 : -1; const sx = cx + (r() - 0.5) * trunkW; const sy = gy - trunkH + 4;
    const ex = cx + dir * crownW * (0.35 + r() * 0.35); const ey = cy + (r() - 0.3) * crownH * 0.6;
    return <path key={i} d={`M${sx} ${sy} Q ${(sx + ex) / 2} ${sy - 4} ${ex} ${ey}`} stroke="#5a4836" strokeWidth={1 + 2.6 * t} fill="none" strokeLinecap="round" />;
  }) : null;
  const olives = Array.from({ length: Math.round(Math.max(0, Math.min(1, fruit)) * (8 + 30 * t)) }, () => ({
    x: cx + (r() - 0.5) * crownW * 1.6, y: cy + (r() - 0.1) * crownH * 0.9,
  }));
  const id = `ot-${seed.replace(/[^a-z0-9]/gi, '')}`;
  return (
    <svg viewBox="0 0 240 230" width={size} height={size * 230 / 240} role="img" aria-label={title ?? `Ulivo di ${Math.round(age)} anni`}>
      <defs>
        <radialGradient id={`${id}-sh`} cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#1e2a1f" stopOpacity="0.35" /><stop offset="1" stopColor="#1e2a1f" stopOpacity="0" /></radialGradient>
        <linearGradient id={`${id}-tr`} x1="0" x2="1"><stop offset="0" stopColor="#4a3c2e" /><stop offset="0.5" stopColor="#7b6650" /><stop offset="1" stopColor="#3b3026" /></linearGradient>
      </defs>
      {base && (
        <g>
          <path d="M120 150 L208 194 L120 238 L32 194 Z" transform="translate(0 -24)" fill="#8a6d4c" />
          <path d="M32 170 L120 214 L120 226 L32 182 Z" fill="#a8977c" />
          <path d="M208 170 L120 214 L120 226 L208 182 Z" fill="#8d7d66" />
          <path d="M120 126 L208 170 L120 214 L32 170 Z" fill="#9c7a52" />
          <path d="M120 132 L196 170 L120 208 L44 170 Z" fill="#8b6a45" opacity="0.6" />
        </g>
      )}
      <ellipse cx={gx + 18} cy={gy + 2} rx={crownW * 1.05} ry={crownW * 0.42} fill={`url(#${id}-sh)`} />
      {trunks.map((d, k) => <path key={k} d={d} fill={`url(#${id}-tr)`} stroke="#2f261d" strokeWidth="0.6" strokeOpacity="0.5" />)}
      {t > 0.45 && <path d={`M${gx - trunkW * 0.2} ${gy - 2} q 5 -${trunkH * 0.45} -1 -${trunkH * 0.85}`} stroke="#2a2119" strokeWidth="1" fill="none" opacity="0.55" />}
      {branches}
      <ellipse cx={cx + 4} cy={cy + crownH * 0.3} rx={crownW * 0.85} ry={crownH * 0.55} fill={leafShadow} opacity="0.75" />
      {clusters.map((c, k) => (
        <g key={k}>
          <ellipse cx={c.x + 1} cy={c.y + 2} rx={c.s * 0.95} ry={c.s * 0.55} fill={leafDark} opacity="0.85" />
          {c.leaves.map((l, j) => (
            <ellipse key={j} cx={c.x + l.dx} cy={c.y + l.dy} rx={c.s * 0.5} ry={c.s * 0.13} transform={`rotate(${l.rot} ${c.x + l.dx} ${c.y + l.dy})`}
              fill={l.dy < -c.s * 0.25 && l.dx < -c.s * 0.2 ? leafSilver : l.dy < 0 ? leafLight : leafMid} opacity={l.dy < -c.s * 0.25 && l.dx < -c.s * 0.2 ? 0.75 : 1} />
          ))}
        </g>
      ))}
      {olives.map((o, i) => <ellipse key={i} cx={o.x} cy={o.y} rx="2" ry="2.6" fill="#556b2a" stroke="#2f3a1a" strokeWidth="0.4" />)}
    </svg>
  );
}
