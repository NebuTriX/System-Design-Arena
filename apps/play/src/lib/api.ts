import { Code, ConnectError, createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { ClanService, CoachService, DailyService, DefenceService, RedTeamService, ShareCardService, SketchService, MatchService, NotificationService, PreviewService, ProfileService, ShowdownService } from '@arena/core';

import { idToken } from '@/lib/auth';

/**
 * The API's base URL; the live showdown socket is opened on it too. VITE_API_URL wins when set;
 * otherwise `vite dev` talks to the local API on 8080 and a production build to its own origin
 * (the single-container deploy, where the API serves this app).
 */
export const baseUrl = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:8080' : window.location.origin);

// Guest identity: one random ID per browser, kept so the rating survives a
// reload, sent as X-Player-Id. Signed in, the Firebase token goes with it and
// the server answers with the player ID the request was played as.
function newGuest(): string {
  const fresh = `web-${Math.random().toString(36).slice(2, 10)}`;
  try {
    localStorage.setItem('arena.player', fresh);
  } catch {
    // Storage can be blocked; a per-load id still plays, unrated history aside.
  }
  return fresh;
}

function keptGuest(): string {
  try {
    const kept = localStorage.getItem('arena.player');
    if (kept) return kept;
  } catch {
    // see newGuest
  }
  return newGuest();
}

let guest = keptGuest();
let player = guest;

/**
 * Starts a fresh guest. Called on sign-out: the old guest ID now belongs to
 * the account and only plays with its token.
 */
export function resetGuest(): void {
  guest = newGuest();
  player = guest;
}

const identify: Interceptor = (next) => async (req) => {
  const token = await idToken();
  if (token) req.header.set('Authorization', `Bearer ${token}`);
  req.header.set('X-Player-Id', guest);
  try {
    const res = await next(req);
    player = res.header.get('X-Player-Id') ?? player;
    return res;
  } catch (e) {
    // This browser's guest became an account that is signed out here: play on as a new guest.
    if (!token && e instanceof ConnectError && e.code === Code.Unauthenticated) {
      resetGuest();
      req.header.set('X-Player-Id', guest);
      return next(req);
    }
    throw e;
  }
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

/** The player ID this browser plays as: the account's when signed in, else the guest's. */
export function myPlayerId(): string {
  return player;
}

/** The message of a failed call, without Connect's code prefix. */
export function errorText(e: unknown): string {
  if (e instanceof ConnectError) return e.rawMessage;
  return e instanceof Error ? e.message : String(e);
}
