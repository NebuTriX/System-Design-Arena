import { ConnectError, createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { ClanService, CoachService, DailyService, DefenceService, RedTeamService, ShareCardService, SketchService, MatchService, NotificationService, PreviewService, ProfileService, ShowdownService } from '@arena/core';

/**
 * The API's base URL; the live showdown socket is opened on it too. VITE_API_URL wins when set;
 * otherwise `vite dev` talks to the local API on 8080 and a production build to its own origin
 * (the single-container deploy, where the API serves this app).
 */
export const baseUrl = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:8080' : window.location.origin);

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
export const profiles = createClient(ProfileService, transport);
export const clans = createClient(ClanService, transport);
export const showdowns = createClient(ShowdownService, transport);
export const notifications = createClient(NotificationService, transport);
export const coach = createClient(CoachService, transport);
export const redTeam = createClient(RedTeamService, transport);
export const sketches = createClient(SketchService, transport);
export const shareCards = createClient(ShareCardService, transport);
export const defence = createClient(DefenceService, transport);

/** This browser's stand-in player ID. */
export const myPlayerId = player;

/** The message of a failed call, without Connect's code prefix. */
export function errorText(e: unknown): string {
  if (e instanceof ConnectError) return e.rawMessage;
  return e instanceof Error ? e.message : String(e);
}
