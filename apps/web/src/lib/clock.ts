import type { WorldStateDto } from '@olive/shared';
import { useEffect, useState } from 'react';

/**
 * Orologio di visualizzazione allineato al server. Lo scarto con il clock del browser
 * serve solo a far scorrere i conti alla rovescia: nessuna regola di gioco dipende dal client.
 */
export function useServerNow(world: WorldStateDto | null, intervalMs = 1000, frozen = false): number {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (world) setOffset(new Date(world.clock.serverNow).getTime() - Date.now());
  }, [world]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  // Demo a turni: il tempo di gioco è fermo finché il giocatore non lo fa avanzare.
  if (frozen && world) return new Date(world.clock.serverNow).getTime();
  return now + offset;
}
