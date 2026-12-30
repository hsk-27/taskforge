import { useEffect, useRef, useState } from 'react';
import { getAccessToken, refreshSession } from './api';

export type StreamConnectionState = 'live' | 'polling' | 'reconnecting' | 'disconnected';

interface StreamEventPayload {
  id: string;
  type: 'connected' | 'task_updated' | 'worker_updated';
  projectId: string | null;
  timestamp: string;
  mode: 'change_stream' | 'polling';
  data: Record<string, unknown>;
}

const BASE_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '');

function parseSseChunk(
  chunk: string,
  onMessage: (eventName: string, data: string) => void
): string {
  const normalized = chunk.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';

  for (const block of blocks) {
    if (!block || block.startsWith(':')) {
      continue;
    }
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      onMessage(eventName, dataLines.join('\n'));
    }
  }

  return remainder;
}

/**
 * Connects to GET /api/projects/:projectId/events using fetch() streaming so the
 * short-lived JWT stays in the Authorization header (never in URL query strings).
 *
 * Automatically falls back to periodic polling when the backend runs without a
 * MongoDB replica set or while reconnecting after network interruptions.
 */
export function useProjectEvents(
  projectId: string | undefined,
  onUpdate: () => void
): StreamConnectionState {
  const [state, setState] = useState<StreamConnectionState>('reconnecting');
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useEffect(() => {
    if (!projectId) {
      setState('disconnected');
      return;
    }

    let cancelled = false;
    let attempt = 0;
    let abortController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let pollTimer: number | null = null;
    let refreshDebounceTimer: number | null = null;

    const scheduleRefresh = () => {
      if (refreshDebounceTimer !== null) {
        return;
      }
      refreshDebounceTimer = window.setTimeout(() => {
        refreshDebounceTimer = null;
        if (!cancelled) {
          onUpdateRef.current();
        }
      }, 250);
    };

    const startPollingFallback = (intervalMs = 3000) => {
      if (pollTimer !== null) {
        return;
      }
      pollTimer = window.setInterval(() => {
        if (!cancelled && document.visibilityState !== 'hidden') {
          onUpdateRef.current();
        }
      }, intervalMs);
    };

    const stopPollingFallback = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (cancelled) {
        return;
      }
      attempt += 1;
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4));
      setState(attempt >= 3 ? 'disconnected' : 'reconnecting');
      startPollingFallback(4000);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (cancelled) {
        return;
      }
      let token = getAccessToken();
      if (!token) {
        const refreshed = await refreshSession();
        token = refreshed?.accessToken ?? null;
      }
      if (cancelled) {
        return;
      }
      if (!token) {
        setState('disconnected');
        return;
      }

      abortController = new AbortController();
      try {
        const res = await fetch(`${BASE_URL}/api/projects/${projectId}/events`, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'include',
          signal: abortController.signal,
        });

        if (res.status === 401) {
          const refreshed = await refreshSession();
          if (refreshed?.accessToken && !cancelled) {
            scheduleReconnect();
            return;
          }
          setState('disconnected');
          return;
        }

        if (!res.ok || !res.body) {
          scheduleReconnect();
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let hadConnected = false;

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          buffer = parseSseChunk(buffer, (eventName, rawData) => {
            try {
              const payload = JSON.parse(rawData) as StreamEventPayload;
              if (eventName === 'connected' || payload.type === 'connected') {
                hadConnected = true;
                attempt = 0;
                if (payload.mode === 'change_stream') {
                  stopPollingFallback();
                  setState('live');
                } else {
                  setState('polling');
                  startPollingFallback(2500);
                }
                // Re-sync snapshot on every (re)connect so missed events are never lost.
                scheduleRefresh();
              } else if (
                eventName === 'task_updated' ||
                eventName === 'worker_updated' ||
                payload.type === 'task_updated' ||
                payload.type === 'worker_updated'
              ) {
                scheduleRefresh();
              }
            } catch {
              // Ignore malformed heartbeat/comment frames.
            }
          });
        }

        if (!cancelled) {
          if (hadConnected) {
            scheduleReconnect();
          } else {
            scheduleReconnect();
          }
        }
      } catch (err) {
        if (cancelled) {
          return;
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        scheduleReconnect();
      }
    };

    void connect();

    return () => {
      cancelled = true;
      abortController?.abort();
      stopPollingFallback();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (refreshDebounceTimer !== null) {
        window.clearTimeout(refreshDebounceTimer);
      }
    };
  }, [projectId]);

  return state;
}
