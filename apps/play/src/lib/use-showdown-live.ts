// Follows a Weekly Showdown's live socket: refetches showdown data when the
// standings change (at most once a second) and reports hacks as they land.
// Reconnects with backoff; on every (re)connect it refetches once, since events
// sent while it was away are not replayed.
import { ShowdownEvent_Kind, liveUrl, parseShowdownEvent, reconnectDelay, type ShowdownEvent } from '@arena/core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { baseUrl } from '@/lib/api';

const REFRESH_EVERY = 1000;

export function useShowdownLive(showdownId: string | undefined, onHacked?: (ev: ShowdownEvent) => void): boolean {
  const queries = useQueryClient();
  const [connected, setConnected] = useState(false);
  const hacked = useRef(onHacked);
  useEffect(() => {
    hacked.current = onHacked;
  });

  useEffect(() => {
    if (!showdownId) return;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let stopped = false;

    const refresh = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = undefined;
        void queries.invalidateQueries({ queryKey: ['showdown'] });
      }, REFRESH_EVERY);
    };

    const open = () => {
      socket = new WebSocket(liveUrl(baseUrl, showdownId));
      socket.onopen = () => {
        attempt = 0;
        setConnected(true);
        refresh();
      };
      socket.onmessage = (m) => {
        const ev = parseShowdownEvent(String(m.data));
        if (!ev) return;
        refresh();
        if (ev.kind === ShowdownEvent_Kind.HACKED) hacked.current?.(ev);
      };
      socket.onclose = () => {
        setConnected(false);
        if (!stopped) retry = setTimeout(open, reconnectDelay(attempt++));
      };
    };
    open();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(pending);
      socket?.close();
    };
  }, [showdownId, queries]);

  return connected;
}
