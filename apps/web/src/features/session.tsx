import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, get, post, type Me } from './api';

type Status = 'loading' | 'anonymous' | 'authenticated' | 'error';
interface SessionValue {
  status: Status; me: Me | null; error: string | null;
  refresh: () => Promise<Me | null>;
  login: (email: string, password: string) => Promise<void>;
  register: (displayName: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Chiamata quando un'API risponde 401: la sessione è scaduta, si torna al login senza ripetere alcun comando. */
  expire: () => void;
}
const Ctx = createContext<SessionValue | null>(null);
export const useSession = (): SessionValue => { const v = useContext(Ctx); if (!v) throw new Error('SessionProvider mancante'); return v; };

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<Me | null> => {
    try {
      const m = await get<Me>('/me');
      setMe(m); setStatus('authenticated'); setError(null);
      return m;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setMe(null); setStatus('anonymous'); setError(null); return null; }
      setStatus('error'); setError(e instanceof Error ? e.message : 'Errore di rete');
      return null;
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const login = useCallback(async (email: string, password: string) => { await post('/auth/login', { email, password }); await refresh(); }, [refresh]);
  const register = useCallback(async (displayName: string, email: string, password: string) => {
    await post('/auth/register', { displayName, email, password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome' });
    await refresh();
  }, [refresh]);
  const logout = useCallback(async () => { try { await post('/auth/logout'); } finally { setMe(null); setStatus('anonymous'); } }, []);
  const expire = useCallback(() => { setMe(null); setStatus('anonymous'); }, []);

  const value = useMemo(() => ({ status, me, error, refresh, login, register, logout, expire }), [status, me, error, refresh, login, register, logout, expire]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Lettura con stati loading/ready/error e retry; un 401 chiude la sessione. */
export function useApi<T>(path: string | null, deps: unknown[] = []): { data: T | null; error: ApiError | null; loading: boolean; reload: () => void } {
  const { expire } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (path === null) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    get<T>(path).then((d) => { if (!cancelled) { setData(d); setError(null); setLoading(false); } })
      .catch((e: unknown) => {
        if (cancelled) return;
        const err = e instanceof ApiError ? e : new ApiError(0, 'NETWORK', e instanceof Error ? e.message : 'Errore di rete');
        if (err.status === 401) expire();
        setError(err); setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);
  // Alpha sandbox (M12-A02): dopo un avanzamento del tempo il pannello chiede di ricaricare i dati. Mai emesso altrove.
  useEffect(() => { const f = () => setTick((t) => t + 1); window.addEventListener(WORLD_ADVANCED, f); return () => window.removeEventListener(WORLD_ADVANCED, f); }, []);
  return { data, error, loading, reload: () => setTick((t) => t + 1) };
}
export const WORLD_ADVANCED = 'oe:world-advanced';
