/**
 * Icone delle lavorazioni: in campagna (sul terreno) e in azienda (stabilimento). Tratto unico
 * su 24×24, colore dal testo (currentColor), così si adattano a ogni sfondo.
 */
const PATHS: Record<string, string> = {
  // In campagna
  monitoring: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.3 15.3 20 20M8 10.5h5M10.5 8v5',
  pruning: 'M6 6a2.5 2.5 0 1 0 0.01 0M6 18a2.5 2.5 0 1 0 0.01 0M8 7.5 20 16M8 16.5 20 8',
  fertilization: 'M12 21v-8M12 13c0-4 3-6 7-6 0 4-3 6-7 6zM12 15c0-3-2.5-5-6-5 0 3 2.5 5 6 5zM5 21h14',
  treatment: 'M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6zM9 12l2 2 4-4',
  mulching: 'M3 18h18M5 18l2-6h10l2 6M9 12V8h6v4M7 21l1.5-3M12 21v-3M17 21l-1.5-3',
  irrigation: 'M12 3s-6 7-6 11a6 6 0 0 0 12 0c0-4-6-11-6-11zM9.5 15a2.5 2.5 0 0 0 2.5 2.5',
  harvest: 'M4 10h16l-2 10H6zM8 10V8a4 4 0 0 1 8 0v2M9 14h0.01M12 15h0.01M15 14h0.01',
  // In azienda
  calibration: 'M3 6h18M5 6l2 4h10l2-4M7 10l2 4h6l2-4M9 14l1.5 4h3L15 14M8 4h0.01M12 4h0.01M16 4h0.01',
  milling: 'M12 3a9 9 0 1 0 0.01 0M12 7v10M7 12h10M8.5 8.5l7 7M15.5 8.5l-7 7',
  table_load: 'M7 3h10v4H7zM9 7l-3 4h12l-3-4M6 11h12v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM9 15h6',
  container_cleaning: 'M7 7h10v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2zM6 7h12M10 3h4v4M10 12c1 1 3 1 4 0M10 16c1 1 3 1 4 0',
  debittering: 'M4 8h16v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3zM4 12c3 1.5 5-1.5 8 0s5-1.5 8 0M9 4l1 2M14 4l1 2',
  treatment_do: 'M7 4h10a1 1 0 0 1 1 1v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1zM6 9h12M6 15h12',
  treatment_sv: 'M8 2h8v3l2 2v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7l2-2zM6 12h12M10 15h0.01M14 17h0.01',
  fermentation: 'M6 4h12M7 4v14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V4M10 14h0.01M13 11h0.01M12 17h0.01M14 15h0.01',
  crushing: 'M4 6h16M8 6v4M16 6v4M6 10h12v3H6zM8 19a2.5 2.5 0 1 0 0.01 0M16 19a2.5 2.5 0 1 0 0.01 0',
  pitting: 'M12 4c4 0 6 4 6 8s-2 8-6 8-6-4-6-8 2-8 6-8zM12 10a2 2 0 1 0 0.01 0M12 2v4',
  pate: 'M6 9h12v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM5 6h14v3H5zM9 13c1 1.5 5 1.5 6 0',
  seasoning: 'M8 3h8l-1 4H9zM9 7c-2 2-3 4-3 7a6 6 0 0 0 12 0c0-3-1-5-3-7M10 13h0.01M14 15h0.01M12 17h0.01',
  bottling: 'M10 2h4v4l2 3v11a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V9l2-3zM8 13h8',
  jarring: 'M7 6h10v2H7zM6 8h12v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM9 13h6',
  traying: 'M3 10h18l-2 7H5zM3 10l2-2h14l2 2M8 13h8',
  bucketing: 'M5 7h14l-1.5 13h-11zM5 7a7 3 0 0 1 14 0M8 11h8',
  olive_drumming: 'M6 4h12v16H6zM6 9h12M6 15h12M10 4V2h4v2',
  oil_drumming: 'M6 4h12v16H6zM6 9h12M6 15h12M10 4V2h4v2',
  ibc_filling: 'M4 6h16v12H4zM4 10h16M4 14h16M9 6v12M15 6v12M11 4h2v2',
  transfer: 'M2 7h11v9H2zM13 10h4l3 3v3h-7M6 19a2 2 0 1 0 0.01 0M17 19a2 2 0 1 0 0.01 0',
  cartoning: 'M3 8l9-4 9 4v9l-9 4-9-4zM3 8l9 4 9-4M12 12v9',
};

export function WorkIcon({ code, size = 20, title }: { code: string; size?: number; title?: string }) {
  const d = PATHS[code] ?? PATHS.cartoning!;
  return (
    <svg className="work-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      <path d={d} />
    </svg>
  );
}

/** Lavorazioni in campagna (sul terreno), nell'ordine in cui si fanno nell'annata. */
export const FIELD_TASKS = ['monitoring', 'pruning', 'fertilization', 'treatment', 'mulching', 'irrigation', 'harvest'] as const;
export const isFieldTask = (type: string) => (FIELD_TASKS as readonly string[]).includes(type);
