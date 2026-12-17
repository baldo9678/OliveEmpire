import nav from '../../../../docs/Navigation.json';

/**
 * Adapter su `docs/Navigation.json`, che resta l'unica autorità su route, genitori, radici e tab. Questo file non
 * contiene nomi o percorsi di schermata: li legge. Le schermate senza `path` (varianti mobile, dialoghi) non sono route.
 */
export interface NavScreen {
  id: string; label: string; parent: string | null; kind: string; root: string; shell: string;
  path: string | null; presentation: string; requiredPathParams: string[]; status: string;
}
export interface NavTab { label: string; target: string }
export interface NavRoot { order: number; label: string; icon: string; target: string; tabs: NavTab[] }

interface RawScreen { id: string; label: string; parent: string | null; kind: string; root: string; shell: string; path?: string | null; presentation: string; required_path_params?: string[]; status: string }

export const SCREENS: readonly NavScreen[] = (nav.screens as RawScreen[]).map((s) => ({
  id: s.id, label: s.label, parent: s.parent, kind: s.kind, root: s.root, shell: s.shell, path: s.path ?? null,
  presentation: s.presentation, requiredPathParams: s.required_path_params ?? [], status: s.status,
}));
export const ROOTS: readonly NavRoot[] = nav.shell.sidebar as NavRoot[];
export const PROFILE: { target: string; tabs: NavTab[] } = nav.shell.profile;
export const ONBOARDING_SEQUENCE: readonly string[] = nav.onboarding.sequence;
export const DEFAULT_AUTHENTICATED = nav.shell.default_authenticated;
export const DEFAULT_UNAUTHENTICATED = nav.shell.default_unauthenticated;
export const HEADER_ITEMS: readonly string[] = nav.shell.header;

const byId = new Map(SCREENS.map((s) => [s.id, s]));
export const screenById = (id: string): NavScreen | undefined => byId.get(id);

/** Tab di Navigation a volte puntano a slug non-OE (es. `dashboard.attivita`): non sono schermate canoniche definite. */
export const isScreenId = (target: string): boolean => /^OE-\d{3}$/.test(target);

function matcher(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{[^}]+\\\}|:[A-Za-z]+/g, '[^/]+')}/?$`);
}
const routable = SCREENS.filter((s) => s.path && s.presentation === 'route').map((s) => ({ s, re: matcher(s.path!) }));

/** Schermata canonica per un percorso del browser, o undefined se non è una route nota. */
export function screenForPath(pathname: string): NavScreen | undefined {
  return routable.find((r) => r.re.test(pathname))?.s;
}

/** Antenati dalla radice alla schermata (catena `parent`), per breadcrumb e stato attivo. */
export function ancestry(id: string): NavScreen[] {
  const out: NavScreen[] = [];
  let cur = byId.get(id);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) { out.unshift(cur); seen.add(cur.id); cur = cur.parent ? byId.get(cur.parent) : undefined; }
  return out;
}

/** Radice del menu cui appartiene la schermata (sidebar), o 'profile'. */
export function menuRootFor(screen: NavScreen): NavRoot | 'profile' | undefined {
  for (const r of ROOTS) if (r.target === screen.root || r.tabs.some((t) => t.target === screen.id)) return r;
  if (PROFILE.target === screen.root || PROFILE.tabs.some((t) => t.target === screen.id)) return 'profile';
  return ROOTS.find((r) => ancestry(screen.id).some((a) => a.id === r.target));
}

export const pathOf = (id: string): string | null => byId.get(id)?.path ?? null;


/** Presentation only: canonical routes, roots and screen IDs remain unchanged. */
const MENU_PRESENTATION: Record<string, { label: string; group: string; short: string }> = {
  'OE-001': { label: 'Centro di comando', group: 'Panoramica', short: 'Home' },
  'OE-002': { label: 'Uliveti', group: 'Produzione', short: 'Uliveti' },
  'OE-003': { label: 'Stabilimenti', group: 'Produzione', short: 'Impianti' },
  'OE-004': { label: 'Magazzino', group: 'Produzione', short: 'Scorte' },
  'OE-005': { label: 'Mercato', group: 'Scambi e vendite', short: 'Mercato' },
  'OE-006': { label: 'Commerciale', group: 'Scambi e vendite', short: 'Vendite' },
  'OE-007': { label: 'Finanza', group: 'Direzione aziendale', short: 'Finanza' },
  'OE-008': { label: 'Sviluppo aziendale', group: 'Direzione aziendale', short: 'Sviluppo' },
  'OE-009': { label: 'Consorzio', group: 'Direzione aziendale', short: 'Consorzio' },
};
export const menuPresentation = (id: string, fallback: string) => MENU_PRESENTATION[id] ?? { label: fallback, group: 'Altre sezioni', short: fallback };
export const QUICK_ROOT_IDS = ['OE-001', 'OE-002', 'OE-003', 'OE-004'] as const;
