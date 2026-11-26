/** Enum unità di misura (§20). */
export const Units = ['kg', 'l', 'unit', 'ha', 'm2', 'm3', 'pallet', 'h'] as const;
export type Unit = (typeof Units)[number];

/** Densità convenzionale dell'olio (§10, B). */
export const OIL_DENSITY_KG_PER_L = '0.915';

/** Durata di un'annata agricola in secondi reali (R, §3). */
export const SEASON_SECONDS = 604_800;

/** Intervallo dell'output progressivo in secondi reali (R, §4). */
export const OUTPUT_TICK_SECONDS = 1_200;

/** Orizzonte massimo della programmazione premium in secondi reali (R, §4). */
export const PREMIUM_HORIZON_SECONDS = 14 * 24 * 3_600;
