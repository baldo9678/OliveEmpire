import type { OutboxEventDto } from '@olive/shared';
import { useEffect, useRef, useState } from 'react';

export type LiveStatus = 'connecting' | 'live' | 'offline';

/**
 * Connessione WebSocket agli eventi committati dal server. Alla riconnessione chiede il
 * backlog da `lastSeq` e notifica `onResync` perché la UI ricarichi lo snapshot REST:
 * lo stato mostrato è sempre quello del server, mai una copia locale divergente.
 */
export function useLive(enabled: boolean, onEvent: (e: OutboxEventDto) => void, onResync: () => void): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const lastSeq = useRef(0);
  const handlers = useRef({ onEvent, onResync });
  handlers.current = { onEvent, onResync };

  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let retry = 0;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      setStatus('connecting');
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/api/v1/ws`);
      ws.onopen = () => {
        retry = 0;
        setStatus('live');
        if (lastSeq.current > 0) ws?.send(JSON.stringify({ type: 'resume', since: lastSeq.current }));
        handlers.current.onResync();
      };
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data)) as { type: string; event?: OutboxEventDto };
        if (msg.type === 'event' && msg.event) {
          if (msg.event.seq <= lastSeq.current) return;
          lastSeq.current = msg.event.seq;
          handlers.current.onEvent(msg.event);
        }
      };
      ws.onclose = () => {
        setStatus('offline');
        if (closed) return;
        retry++;
        timer = setTimeout(connect, Math.min(15_000, 500 * 2 ** retry));
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [enabled]);

  return status;
}
