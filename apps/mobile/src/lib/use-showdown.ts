// Weekly Showdown data for the mobile screens, mirroring the web app's query
// and live socket (apps/play/src/lib/showdown.ts, use-showdown-live.ts):
// the current showdown, polled while something is scoring; a ticking clock that
// refetches when a phase ends; and the live socket that says when to refetch.
import {
  ShowdownEvent_Kind,
  liveUrl,
  parseShowdownEvent,
  phaseAt,
  reconnectDelay,
  type GetShowdownResponse,
  type ShowdownEvent,
  type WeeklyShowdown,
} from '@arena/core';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { baseUrl, errorText, myPlayerId, showdowns } from '@/lib/api';
import { needsPolling } from '@/lib/showdown';

const POLL_EVERY = 2000;
const REFRESH_EVERY = 1000;

/**
 * The showdown players are looking at now, with the caller's entries and hacks.
 * Loads when the screen comes into view; `version` goes up on every load so
 * other data on the screen (the standings) can follow it.
 */
export function useShowdown() {
  const [data, setData] = useState<GetShowdownResponse>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    try {
      const r = await showdowns.getShowdown({});
      if (!mounted.current) return;
      setData(r);
      setError(undefined);
      setVersion((v) => v + 1);
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  // Entries still being scored are picked up even without the live socket.
  const poll = needsPolling(data);
  useEffect(() => {
    if (!poll) return;
    const h = setInterval(() => void reload(), POLL_EVERY);
    return () => clearInterval(h);
  }, [poll, reload]);

  return { data, error, reload, version };
}

/** Now, refreshed every `every` milliseconds. */
export function useNow(every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(h);
  }, [every]);
  return now;
}

/** Now, ticking every second, and one reload each time the clock passes a phase change the data does not show yet. */
export function useShowdownClock(sd: WeeklyShowdown | undefined, reload: () => void): number {
  const now = useNow();
  const phase = sd ? phaseAt(sd, now) : undefined;
  const asked = useRef('');
  const latest = useRef(reload);
  useEffect(() => {
    latest.current = reload;
  });
  useEffect(() => {
    if (!sd || phase === undefined || phase === sd.phase) return;
    // Once per phase: the server may lag the device clock by a moment.
    const key = `${sd.id}:${phase}`;
    if (asked.current === key) return;
    asked.current = key;
    latest.current();
  }, [sd, phase]);
  return now;
}

/** This install's player ID, once storage has answered. */
export function useMyPlayerId(): string | undefined {
  const [id, setId] = useState<string>();
  useEffect(() => {
    let live = true;
    void myPlayerId().then((p) => live && setId(p));
    return () => {
      live = false;
    };
  }, []);
  return id;
}

/**
 * Follows a showdown's live socket: calls `onChange` when the standings change
 * (at most once a second) and `onHacked` as hacks land. Reconnects with backoff;
 * every (re)connect refreshes once, since events sent while away are not replayed.
 * Returns whether the socket is connected.
 */
export function useShowdownLive(
  showdownId: string | undefined,
  onChange: () => void,
  onHacked?: (ev: ShowdownEvent) => void,
): boolean {
  const [connected, setConnected] = useState(false);
  const handlers = useRef({ onChange, onHacked });
  useEffect(() => {
    handlers.current = { onChange, onHacked };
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
        handlers.current.onChange();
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
        if (ev.kind === ShowdownEvent_Kind.HACKED) handlers.current.onHacked?.(ev);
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
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
    };
  }, [showdownId]);

  return connected;
}
