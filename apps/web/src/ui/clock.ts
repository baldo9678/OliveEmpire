import { createContext, useContext, useEffect, useState } from 'react';

/**
 * Orologio del server: il client conosce solo lo scarto tra l'istante UTC dichiarato dal server e il proprio
 * orologio al momento della risposta. Serve a mostrare countdown reali; non decide mai il completamento di nulla.
 */
export interface ServerClock { offsetMs: number }
export const ServerClockContext = createContext<ServerClock>({ offsetMs: 0 });
export const offsetFrom = (serverNowIso: string, clientNow = Date.now()): number => new Date(serverNowIso).getTime() - clientNow;

export function useServerNow(tickMs = 1000): number {
  const { offsetMs } = useContext(ServerClockContext);
  const [now, setNow] = useState(() => Date.now() + offsetMs);
  useEffect(() => {
    setNow(Date.now() + offsetMs);
    const t = window.setInterval(() => setNow(Date.now() + offsetMs), tickMs);
    return () => window.clearInterval(t);
  }, [offsetMs, tickMs]);
  return now;
}
