import { createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { DailyService, MatchService, PreviewService } from '@arena/core';

const baseUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';

// Stand-in identity until Cognito: one random id per browser, kept so the
// rating survives a reload, sent as X-Player-Id.
function playerId(): string {
  const fresh = `web-${Math.random().toString(36).slice(2, 10)}`;
  try {
    const kept = localStorage.getItem('arena.player');
    if (kept) return kept;
    localStorage.setItem('arena.player', fresh);
  } catch {
    // Storage can be blocked; a per-load id still plays, unrated history aside.
  }
  return fresh;
}

const player = playerId();

const identify: Interceptor = (next) => (req) => {
  req.header.set('X-Player-Id', player);
  return next(req);
};

const transport = createConnectTransport({ baseUrl, useBinaryFormat: false, interceptors: [identify] });

export const matches = createClient(MatchService, transport);
export const previews = createClient(PreviewService, transport);
export const daily = createClient(DailyService, transport);
