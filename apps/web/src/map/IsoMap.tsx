import { Application, Container, Graphics } from 'pixi.js';
import { useEffect, useRef } from 'react';

/** Appezzamento posseduto, da stato server. Coordinate in celle di griglia. */
export interface MapPlot {
  id: string;
  gridX: number;
  gridY: number;
  width: number;
  depth: number;
  label: string;
  /** Impianto reale, se presente. */
  orchard: null | {
    system: 'traditional' | 'intensive' | 'superintensive';
    age: number;
    cultivar: string;
    /** Frutti visibili: carico residuo > 0 e maturazione 0–100. */
    hasFruit: boolean;
    maturity: number;
    health: number;
  };
  irrigation: boolean;
}

/** Fabbricato posseduto (stato server): sagoma proporzionale ai m² coperti. */
export interface MapFacility {
  id: string;
  gridX: number;
  gridY: number;
  width: number;
  depth: number;
  coveredRatio: number;
  food: boolean;
  underConstruction: boolean;
  silos: number;
}

interface Props {
  /** Seme deterministico per il rilievo del fondale (id azienda). */
  seed: string;
  /** Codice fase dell'annata: governa luce e tinta del paesaggio. */
  phaseCode: string;
  plots: MapPlot[];
  facilities?: MapFacility[];
}

const TILE_W = 64;
const TILE_H = 32;
const MIN_GRID = 18;

// Luce per fase (§22: variazioni stagionali). Valori = moltiplicatori RGB e tinta del suolo.
const LIGHT: Record<string, { soil: number; grass: number; sky: number }> = {
  dormancy: { soil: 0x8a7a63, grass: 0x6f7f57, sky: 0xdfe3df },
  budbreak: { soil: 0x8f7d61, grass: 0x7d9555, sky: 0xe6eadf },
  flowering: { soil: 0x94805f, grass: 0x8aa05c, sky: 0xeef0e2 },
  growth: { soil: 0x9a835d, grass: 0x80975a, sky: 0xf1eee3 },
  ripening: { soil: 0xa1855a, grass: 0x7a8c50, sky: 0xf3ead6 },
  harvest: { soil: 0xa7865a, grass: 0x6f8148, sky: 0xf2e3c9 },
  season_end: { soil: 0x9b7f5c, grass: 0x687a4a, sky: 0xe9e0cf },
};

function hash(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Rumore a valori su reticolo grossolano con interpolazione bilineare: macchie morbide, non scacchiera. */
function valueNoise(seed: string, cell: number, grid: number): (x: number, y: number) => number {
  const rnd = hash(seed);
  const n = Math.ceil(grid / cell) + 2;
  const lattice = Array.from({ length: n * n }, () => rnd());
  const at = (i: number, j: number) => lattice[j * n + i]!;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = x / cell, fy = y / cell;
    const i = Math.floor(fx), j = Math.floor(fy);
    const tx = smooth(fx - i), ty = smooth(fy - j);
    const a = at(i, j) + (at(i + 1, j) - at(i, j)) * tx;
    const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * tx;
    return a + (b - a) * ty;
  };
}

function mix(c1: number, c2: number, t: number): number {
  const ch = (c: number, s: number) => (c >> s) & 255;
  const m = (s: number) => Math.round(ch(c1, s) + (ch(c2, s) - ch(c1, s)) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}

function shade(color: number, f: number): number {
  const r = Math.min(255, Math.round(((color >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((color >> 8) & 255) * f));
  const b = Math.min(255, Math.round((color & 255) * f));
  return (r << 16) | (g << 8) | b;
}

const iso = (x: number, y: number) => ({ x: (x - y) * (TILE_W / 2), y: (x + y) * (TILE_H / 2) });

export function IsoMap({ seed, phaseCode, plots, facilities = [] }: Props) {
  const GRID = Math.max(MIN_GRID, ...[...plots, ...facilities].map((p) => Math.max(p.gridX + p.width, p.gridY + p.depth) + 2));
  const gridRef = useRef(GRID);
  gridRef.current = GRID;
  const host = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application | null>(null);
  const worldRef = useRef<Container | null>(null);

  // Inizializzazione una sola volta.
  useEffect(() => {
    let disposed = false;
    const app = new Application();
    (async () => {
      await app.init({ resizeTo: host.current!, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: window.devicePixelRatio || 1 });
      if (disposed) { app.destroy(true); return; }
      host.current!.appendChild(app.canvas);
      app.canvas.setAttribute('aria-hidden', 'true');
      const world = new Container();
      app.stage.addChild(world);
      appRef.current = app;
      worldRef.current = world;
      center();
      draw();
      // Pan con trascinamento, zoom con rotella.
      let drag: { x: number; y: number } | null = null;
      app.canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX - world.x, y: e.clientY - world.y }; });
      window.addEventListener('pointerup', () => { drag = null; });
      app.canvas.addEventListener('pointermove', (e) => { if (drag) { world.x = e.clientX - drag.x; world.y = e.clientY - drag.y; } });
      app.canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1); }, { passive: false });
    })();
    const onResize = () => center();
    window.addEventListener('resize', onResize);
    return () => {
      disposed = true;
      window.removeEventListener('resize', onResize);
      if (appRef.current) appRef.current.destroy(true, { children: true });
      appRef.current = null;
      worldRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { draw(); });
  // Quando la tenuta cresce, la vista si riadatta.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { center(); }, [GRID]);

  function center() {
    const app = appRef.current;
    const world = worldRef.current;
    if (!app || !world) return;
    // Adatta il plateau al riquadro con un margine.
    const fit = Math.min(app.screen.width / (gridRef.current * TILE_W + 40), app.screen.height / (gridRef.current * TILE_H + 60));
    world.scale.set(Math.min(1.4, fit));
    world.x = app.screen.width / 2;
    world.y = (app.screen.height - gridRef.current * TILE_H * world.scale.y) / 2 - 6;
  }

  function zoom(f: number) {
    const w = worldRef.current;
    if (!w) return;
    const s = Math.min(2.2, Math.max(0.5, w.scale.x * f));
    w.scale.set(s);
  }

  function draw() {
    const world = worldRef.current;
    if (!world) return;
    world.removeChildren().forEach((c) => c.destroy());
    const light = LIGHT[phaseCode] ?? LIGHT.growth!;
    const cover = valueNoise(seed + ':cover', 5, gridRef.current);
    const grain = hash(seed + ':grain');
    const ground = new Graphics();
    for (let y = 0; y < gridRef.current; y++) {
      for (let x = 0; x < gridRef.current; x++) {
        const p = iso(x, y);
        const t = Math.min(1, Math.max(0, (cover(x, y) - 0.35) * 2.2));
        const base = mix(light.soil, light.grass, t);
        // Luce radente da nord-ovest: leggero schiarimento verso l'alto della mappa + grana fine.
        const f = 1.04 - (x + y) * 0.005 + (grain() - 0.5) * 0.035;
        ground
          .poly([p.x, p.y, p.x + TILE_W / 2, p.y + TILE_H / 2, p.x, p.y + TILE_H, p.x - TILE_W / 2, p.y + TILE_H / 2])
          .fill({ color: shade(base, f) })
          .stroke({ width: 1, color: shade(base, 0.9), alpha: 0.25 });
      }
    }
    // Spessore del bordo del plateau (lati visibili).
    const depth = 14;
    const L = iso(0, gridRef.current), B = iso(gridRef.current, gridRef.current), R = iso(gridRef.current, 0);
    ground.poly([L.x, L.y, B.x, B.y, B.x, B.y + depth, L.x, L.y + depth]).fill({ color: shade(light.soil, 0.62) });
    ground.poly([B.x, B.y, R.x, R.y, R.x, R.y + depth, B.x, B.y + depth]).fill({ color: shade(light.soil, 0.5) });
    world.addChild(ground);

    // Solo appezzamenti reali (stato server), in ordine di profondità isometrica.
    const sorted = [...plots].sort((a, b) => a.gridX + a.gridY - (b.gridX + b.gridY));
    const items: Array<{ z: number; draw: () => void }> = [
      ...sorted.map((p) => ({ z: p.gridX + p.gridY, draw: () => drawPlot(world, p, light) })),
      ...facilities.map((f) => ({ z: f.gridX + f.gridY, draw: () => drawFacility(world, f, light) })),
    ];
    for (const it of items.sort((a, b) => a.z - b.z)) it.draw();
  }

  /** Lotto industriale con piazzale e fabbricato in muratura; il cantiere mostra solo struttura e ponteggi. */
  function drawFacility(world: Container, f: MapFacility, light: { soil: number }) {
    const g = new Graphics();
    const a = iso(f.gridX, f.gridY), b = iso(f.gridX + f.width, f.gridY), c = iso(f.gridX + f.width, f.gridY + f.depth), d = iso(f.gridX, f.gridY + f.depth);
    g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).fill({ color: mix(light.soil, 0xb9b2a2, 0.6) }).stroke({ width: 2, color: 0x8d8574, alpha: 0.9 });
    // Fabbricato: impronta = area coperta / terreno (≈ 2/3), centrato sul lotto.
    const s = Math.sqrt(Math.min(0.9, Math.max(0.2, f.coveredRatio)));
    const bw = f.width * s, bd = f.depth * s;
    const x0 = f.gridX + (f.width - bw) / 2, y0 = f.gridY + (f.depth - bd) / 2;
    const h = 22 + Math.min(18, bw * bd * 2);
    const p0 = iso(x0, y0), p1 = iso(x0 + bw, y0), p2 = iso(x0 + bw, y0 + bd), p3 = iso(x0, y0 + bd);
    const up = (p: { x: number; y: number }) => ({ x: p.x, y: p.y + TILE_H / 2 - h });
    const lo = (p: { x: number; y: number }) => ({ x: p.x, y: p.y + TILE_H / 2 });
    const wall = f.food ? 0xe8e2d2 : 0xcfc3a8;
    if (f.underConstruction) {
      g.poly([lo(p0).x, lo(p0).y, lo(p1).x, lo(p1).y, lo(p2).x, lo(p2).y, lo(p3).x, lo(p3).y]).fill({ color: 0x9e9686 });
      for (const p of [p1, p2, p3]) g.moveTo(lo(p).x, lo(p).y).lineTo(up(p).x, up(p).y).stroke({ width: 2, color: 0x6b5a3a });
      g.moveTo(up(p3).x, up(p3).y).lineTo(up(p2).x, up(p2).y).lineTo(up(p1).x, up(p1).y).stroke({ width: 2, color: 0x6b5a3a });
      g.moveTo(lo(p3).x, lo(p3).y).lineTo(up(p2).x, up(p2).y).stroke({ width: 1, color: 0x6b5a3a, alpha: 0.7 });
    } else {
      g.poly([lo(p3).x, lo(p3).y, lo(p2).x, lo(p2).y, up(p2).x, up(p2).y, up(p3).x, up(p3).y]).fill({ color: shade(wall, 0.86) });
      g.poly([lo(p2).x, lo(p2).y, lo(p1).x, lo(p1).y, up(p1).x, up(p1).y, up(p2).x, up(p2).y]).fill({ color: shade(wall, 0.72) });
      // Tetto in coppi.
      g.poly([up(p0).x, up(p0).y, up(p1).x, up(p1).y, up(p2).x, up(p2).y, up(p3).x, up(p3).y]).fill({ color: 0xb97656 }).stroke({ width: 1, color: 0x8e5a40 });
      // Portone sul lato frontale.
      const mid = { x: (lo(p3).x + lo(p2).x) / 2, y: (lo(p3).y + lo(p2).y) / 2 };
      g.poly([mid.x - 9, mid.y - 4.5, mid.x + 9, mid.y + 4.5, mid.x + 9, mid.y + 4.5 - 16, mid.x - 9, mid.y - 4.5 - 16]).fill({ color: 0x52656c });
    }
    world.addChild(g);
    // Silos inox in fila sul piazzale, lato destro.
    const silos = new Graphics();
    for (let i = 0; i < f.silos; i++) {
      const p = iso(f.gridX + f.width - 0.35, f.gridY + 0.5 + i * 0.6);
      const y = p.y + TILE_H / 2;
      silos.ellipse(p.x, y, 6, 3).fill({ color: 0x8f989a });
      silos.rect(p.x - 6, y - 26, 12, 26).fill({ color: 0xc9cfd0 });
      silos.rect(p.x + 1, y - 26, 5, 26).fill({ color: 0xaab2b4 });
      silos.ellipse(p.x, y - 26, 6, 3).fill({ color: 0xe3e7e8 });
    }
    world.addChild(silos);
  }

  function drawPlot(world: Container, plot: MapPlot, light: { soil: number; grass: number }) {
    const g = new Graphics();
    const a = iso(plot.gridX, plot.gridY);
    const b = iso(plot.gridX + plot.width, plot.gridY);
    const c = iso(plot.gridX + plot.width, plot.gridY + plot.depth);
    const d = iso(plot.gridX, plot.gridY + plot.depth);
    const base = plot.orchard ? mix(light.grass, light.soil, 0.35) : shade(light.soil, 0.82);
    g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).fill({ color: base });
    if (!plot.orchard) {
      // Terreno lavorato: solchi paralleli.
      for (let k = 1; k < plot.depth * 2; k++) {
        const s0 = iso(plot.gridX, plot.gridY + k / 2);
        const s1 = iso(plot.gridX + plot.width, plot.gridY + k / 2);
        g.moveTo(s0.x, s0.y).lineTo(s1.x, s1.y).stroke({ width: 1, color: shade(light.soil, 0.62), alpha: 0.5 });
      }
    }
    g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).stroke({ width: 2, color: 0xc4a35a, alpha: 0.95 });
    world.addChild(g);
    if (plot.irrigation) {
      const pipe = new Graphics();
      const p0 = iso(plot.gridX, plot.gridY + plot.depth - 0.15);
      const p1 = iso(plot.gridX + plot.width, plot.gridY + plot.depth - 0.15);
      pipe.moveTo(p0.x, p0.y).lineTo(p1.x, p1.y).stroke({ width: 2, color: 0x52656c, alpha: 0.9 });
      world.addChild(pipe);
    }
    if (plot.orchard) drawTrees(world, plot);
  }

  function drawTrees(world: Container, plot: MapPlot) {
    const o = plot.orchard!;
    // Densità visiva: tradizionale 1 albero per cella, intensivo 2, superintensivo filari fitti.
    const perAxis = o.system === 'traditional' ? 1 : o.system === 'intensive' ? 1.5 : 2.5;
    const size = Math.min(1, 0.35 + Math.min(o.age, 30) / 45) * (o.system === 'superintensive' ? 0.55 : o.system === 'intensive' ? 0.75 : 1);
    const canopy = o.health >= 60 ? 0x778c59 : 0x8f8a55;
    const fruit = o.maturity < 40 ? 0x9bb24a : o.maturity < 75 ? 0x7a4a5a : 0x2f2236;
    const trees = new Graphics();
    const nx = Math.max(1, Math.round(plot.width * perAxis));
    const ny = Math.max(1, Math.round(plot.depth * perAxis));
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const p = iso(plot.gridX + (i + 0.5) * (plot.width / nx), plot.gridY + (j + 0.5) * (plot.depth / ny));
        const y = p.y + TILE_H / 2;
        const r = 13 * size;
        // v3.5.1 §2.2: chioma argentata a grappoli, tronco scuro e ombra a destra (luce da sinistra).
        const jx = ((i * 7 + j * 13) % 5 - 2) * 0.6 * size;
        trees.ellipse(p.x + 5 * size, y + 2, r * 1.05, r * 0.4).fill({ color: 0x2a2418, alpha: 0.22 });
        trees.poly([p.x - 2.2 * size, y, p.x - 1 * size + jx, y - 10 * size, p.x + 1.2 * size + jx, y - 10 * size, p.x + 2.2 * size, y]).fill({ color: 0x5a4632 });
        trees.ellipse(p.x + 1.5 * size, y - 12 * size, r * 1.02, r * 0.66).fill({ color: shade(canopy, 0.72) });
        for (const [dx, dy, k] of [[-0.45, -0.05, 0.55], [0.4, 0.0, 0.55], [0, -0.32, 0.6], [-0.2, 0.18, 0.5], [0.3, -0.28, 0.45]] as const) {
          trees.ellipse(p.x + dx * r + jx, y - 13 * size + dy * r, r * k, r * k * 0.68).fill({ color: canopy });
        }
        trees.ellipse(p.x - r * 0.35 + jx, y - 16 * size, r * 0.42, r * 0.22).fill({ color: 0xb9c1a8, alpha: 0.85 });
        trees.ellipse(p.x + r * 0.15 + jx, y - 17.5 * size, r * 0.25, r * 0.12).fill({ color: 0xd6dccb, alpha: 0.8 });
        if (o.hasFruit) {
          for (let f = 0; f < 3; f++) trees.circle(p.x - r * 0.5 + f * r * 0.45, y - 11 * size + (f % 2) * 3 * size, 1.6 * size + 0.4).fill({ color: fruit });
        }
      }
    }
    world.addChild(trees);
  }

  return (
    <div className="isomap">
      <div ref={host} className="isomap-canvas" />
      <div className="isomap-controls" role="group" aria-label="Controlli mappa">
        <button type="button" onClick={() => zoom(1.15)} aria-label="Ingrandisci">+</button>
        <button type="button" onClick={() => zoom(1 / 1.15)} aria-label="Riduci">−</button>
        <button type="button" onClick={center} aria-label="Centra la mappa">⌖</button>
      </div>
    </div>
  );
}
