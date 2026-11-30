import { createContext, useCallback, useContext, useEffect, useMemo, useState, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react';

/**
 * Router minimale sulla History API (nessuna dipendenza aggiuntiva). Le route canoniche arrivano da Navigation.json
 * (vedi `navigation.ts`); qui solo navigazione, ritorno e scroll. Nessuna mutazione al cambio route.
 */
interface RouterValue { path: string; search: string; navigate: (to: string, opts?: { replace?: boolean }) => void; back: () => void }
const RouterCtx = createContext<RouterValue | null>(null);

const scrollMemory = new Map<string, number>();

export function RouterProvider({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState(() => ({ path: window.location.pathname, search: window.location.search }));
  useEffect(() => {
    const onPop = () => setLoc({ path: window.location.pathname, search: window.location.search });
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Ripristina lo scroll della route di destinazione (Navigation.routing_policy.back).
  useEffect(() => { window.scrollTo(0, scrollMemory.get(loc.path + loc.search) ?? 0); }, [loc]);
  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    scrollMemory.set(window.location.pathname + window.location.search, window.scrollY);
    if (opts?.replace) window.history.replaceState(null, '', to); else window.history.pushState(null, '', to);
    const u = new URL(to, window.location.origin);
    setLoc({ path: u.pathname, search: u.search });
    if (!scrollMemory.has(u.pathname + u.search)) window.scrollTo(0, 0);
  }, []);
  const back = useCallback(() => window.history.back(), []);
  const value = useMemo(() => ({ ...loc, navigate, back }), [loc, navigate, back]);
  return <RouterCtx.Provider value={value}>{children}</RouterCtx.Provider>;
}

export function useRouter(): RouterValue {
  const v = useContext(RouterCtx);
  if (!v) throw new Error('RouterProvider mancante');
  return v;
}

export function Link({ to, onClick, children, ...rest }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const { navigate } = useRouter();
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a {...rest} href={to} onClick={handle}>{children}</a>;
}
