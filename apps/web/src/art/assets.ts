/**
 * Manifest versionato degli sprite (M9). I codici seguono docs/assets/Olive_Empire_Registro_Asset.csv;
 * gli sprite sono solo grafica: non danno capacità, non creano oggetti acquistabili e non sostituiscono
 * lo stato del server. Dove uno sprite manca, la scena usa il disegno procedurale.
 *
 * Sorgenti: tavole "Immagine ChatGPT 26 nov 2026 22_46_27…36" (progetto), ritagliate e scontornate con
 * scripts/assets/process-sprites.py (soglia alfa + erosione 2 px per togliere l'alone colorato).
 */
export const ASSET_MANIFEST_VERSION = '1.0.0';

export interface SpriteDef {
  code: string;
  file: string;
  /** Dimensioni dello sprite in pixel (per il rapporto d'aspetto). */
  w: number; h: number;
  /** false: illustrazione di servizio non presente nel registro (es. vista d'insieme della linea). */
  registry: boolean;
  note?: string;
}

const base = `${import.meta.env.BASE_URL ?? '/'}sprites/`;
const def = (code: string, w: number, h: number, registry = true, note?: string): SpriteDef => ({ code, file: `${base}${code}.webp`, w, h, registry, note });

export const SPRITES = {
  'ED06-S': def('ED06-S', 900, 549),
  'ED06-M': def('ED06-M', 1000, 496),
  'ED06-L': def('ED06-L', 1100, 661),
  'ED06-XL': def('ED06-XL', 1200, 756),
  LN01: def('LN01', 1100, 549, false, 'Linea olio completa: tramoggia, lavatrice, frangitore, gramole, decanter, separatore'),
  LN02: def('LN02', 1100, 555, false, 'Linea olive da mensa: tramoggia, lavaggio, calibratrice, snocciolatrice, condimento'),
  ST03: def('ST03', 260, 484, true, 'Fusto rosso 220 L chiuso'),
  VS06: def('VS06', 360, 382, true, 'Cassone 240 kg pieno'),
  'UL00-B': def('UL00-B', 420, 453, true, 'Ulivo generico fascia B; varianti per cultivar UL01–UL14 non ancora consegnate'),
  'UL00-D': def('UL00-D', 520, 532, true, 'Ulivo generico fascia C/D (C ridotto in scala)'),
} as const satisfies Record<string, SpriteDef>;

export type SpriteCode = keyof typeof SPRITES;

/**
 * Edificio dello stabilimento per taglia grafica. Disponibile solo la vista "Frantoio" (ED06):
 * finché non arrivano ED01–ED10 la si usa per ogni tipo di edificio, come variante grafica.
 */
export function buildingSprite(size: 'S' | 'M' | 'L' | 'XL'): SpriteDef {
  return SPRITES[`ED06-${size}`];
}

/** Ulivo per fascia d'età (A 1–3, B 5–10, C 15–40, D 80+). Fascia A resta procedurale. */
export function treeSprite(stage: 0 | 1 | 2 | 3): SpriteDef | null {
  return stage === 0 ? null : stage === 1 ? SPRITES['UL00-B'] : SPRITES['UL00-D'];
}

/**
 * v3.5.3 consolidato — codice di registro dell'ulivo per cultivar (docs/assets/Olive_Empire_Registro_Asset.csv).
 * Finché la variante non è consegnata la scena usa l'ulivo generico UL00. Le cultivar legacy conservano il proprio codice
 * (UL05 Biancolilla, UL08 Chemlali) per gli uliveti esistenti; la Lecciana non ha immagini dedicate e non usa quelle della Chemlali.
 */
export const CULTIVAR_TREE_CODE: Record<string, string> = {
  nocellara: 'UL01', bella_cerignola: 'UL02', manzanilla: 'UL03', kalamon: 'UL04', biancolilla: 'UL05', coratina: 'UL06', arbequina: 'UL07',
  chemlali: 'UL08', leccino: 'UL09', picual: 'UL10', hojiblanca: 'UL11', koroneiki: 'UL12', tsounati: 'UL13', chalkidiki: 'UL14',
};
