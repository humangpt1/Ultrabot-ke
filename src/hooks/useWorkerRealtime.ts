import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';

export interface WorkerRealtimeEvent {
  id?: string;
  type: string;
  userId?: string;
  sessionId?: string;
  ts?: string;
  payload?: Record<string, unknown>;
}

export function useWorkerRealtime({
  enabled,
  onEvent,
}: {
  enabled: boolean;
  onEvent: (event: WorkerRealtimeEvent) => void;
}) {
  const [wsState, setWsState] = useState<'idle' | 'connecting' | 'live' | 'unsupported'>('idle');
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setWsState('idle');
      return;
    }

    let cancelled = false;
    let socket: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = 2000;

    async function connect() {
      if (cancelled) return;
      setWsState('connecting');
      try {
        const res = await apiFetch<{ supported: boolean; wsUrl: string | null }>('/api/whatsapp/ws-token');
        if (cancelled) return;
        if (!res.supported || !res.wsUrl) {
          setWsState('unsupported');
          return;
        }

        socket = new WebSocket(res.wsUrl);
        socket.onopen = () => {
          if (cancelled) {
            socket?.close();
            return;
          }
          backoffMs = 2000;
          setWsState('live');
          if (pingTimer) clearInterval(pingTimer);
          pingTimer = setInterval(() => {
            if (socket?.readyState === WebSocket.OPEN) {
              socket.send('ping');
            }
          }, 24_000);
        };

        socket.onmessage = (evt) => {
          try {
            const parsed = JSON.parse(String(evt.data || '{}')) as WorkerRealtimeEvent;
            if (parsed?.type && parsed.type !== 'pong') {
              onEventRef.current(parsed);
            }
          } catch {
            // ignore malformed frame
          }
        };

        socket.onerror = () => {
          socket?.close();
        };

        socket.onclose = () => {
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
          }
          if (cancelled) return;
          setWsState('idle');
          reconnectTimer = setTimeout(() => {
            backoffMs = Math.min(backoffMs * 1.5, 30_000);
            void connect();
          }, backoffMs);
        };
      } catch {
        if (cancelled) return;
        setWsState('idle');
        reconnectTimer = setTimeout(() => {
          backoffMs = Math.min(backoffMs * 1.5, 30_000);
          void connect();
        }, backoffMs);
      }
    }

    void connect();

    return () => {
      cancelled = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [enabled]);

  return { wsState };
}
