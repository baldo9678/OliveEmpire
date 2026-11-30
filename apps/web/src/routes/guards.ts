/**
 * Guardie di accesso lato client (Navigation.json `routing_policy.auth`, `onboarding.sequence`). Sono solo
 * instradamento: autenticazione, onboarding incompleto e permessi sono verificati comunque dal server.
 */
export interface SessionFacts { authenticated: boolean; hasCompany: boolean; nextStep: 'OE-041' | 'OE-042' | null }
export type GuardResult = { allow: true } | { redirect: string };

export const ONBOARDING_PATHS = { company: '/onboarding/azienda', district: '/onboarding/distretto', tutorial: '/onboarding/tutorial' } as const;
const ONBOARDING_SET: ReadonlySet<string> = new Set(Object.values(ONBOARDING_PATHS));

export const isOnboardingPath = (p: string): boolean => ONBOARDING_SET.has(p.replace(/\/+$/, '') || '/');

/** Destinazione canonica dopo il login in base allo stato: sequenza OE-039 → 040 → 041 → 042 → 001. */
export function homeFor(f: SessionFacts): string {
  if (!f.authenticated) return '/login';
  if (!f.hasCompany) return ONBOARDING_PATHS.company;
  if (f.nextStep === 'OE-041') return ONBOARDING_PATHS.district;
  if (f.nextStep === 'OE-042') return ONBOARDING_PATHS.tutorial;
  return '/dashboard';
}

/** Accetta solo percorsi interni (`/x`), mai URL assoluti o `//host`: evita open redirect dopo il login. */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/login')) return null;
  return next;
}

export function resolveGuard(f: SessionFacts, pathname: string, search = ''): GuardResult {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (!f.authenticated) {
    if (path === '/login') return { allow: true };
    const next = path === '/' || isOnboardingPath(path) ? '' : `?next=${encodeURIComponent(path + search)}`;
    return { redirect: `/login${next}` };
  }
  if (path === '/login') return { redirect: safeNext(new URLSearchParams(search).get('next')) && homeFor(f) === '/dashboard' ? safeNext(new URLSearchParams(search).get('next'))! : homeFor(f) };
  if (path === '/') return { redirect: homeFor(f) };
  const home = homeFor(f);
  if (home !== '/dashboard') return path === home || (home === ONBOARDING_PATHS.district && path === ONBOARDING_PATHS.company && f.hasCompany) ? { allow: true } : { redirect: home };
  return isOnboardingPath(path) ? { redirect: '/dashboard' } : { allow: true };
}
