import { Code, ConnectError, createClient, type Interceptor } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { ClanService, DailyService, MatchService, NotificationService, PreviewService, ProfileService, ShowdownService } from '@arena/core';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

// A device cannot reach the dev machine through localhost; the Android emulator maps it to 10.0.2.2.
// Set EXPO_PUBLIC_API_URL to the machine's LAN address for a physical device.
// The live showdown socket is opened on it too.
export const baseUrl =
  process.env.EXPO_PUBLIC_API_URL ??
  (Platform.OS === 'android' ? 'http://10.0.2.2:8080' : 'http://localhost:8080');

// Stand-in identity until Cognito: one random id per install, kept on the
// device so the rating survives a restart, sent as X-Player-Id.
const KEY = 'arena.player';
const playerId: Promise<string> = (async () => {
  const fresh = `mobile-${Math.random().toString(36).slice(2, 10)}`;
  try {
    const kept = await AsyncStorage.getItem(KEY);
    if (kept) return kept;
    await AsyncStorage.setItem(KEY, fresh);
  } catch {
    // Storage can fail; a per-launch id still plays.
  }
  return fresh;
})();

const identify: Interceptor = (next) => async (req) => {
  req.header.set('X-Player-Id', await playerId);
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

/** This install's stand-in player ID (the X-Player-Id every request sends). */
export function myPlayerId(): Promise<string> {
  return playerId;
}

/** A thrown value as words for an error line. */
export function errorText(e: unknown): string {
  if (e instanceof ConnectError) return e.rawMessage;
  return e instanceof Error ? e.message : String(e);
}

/** True when the server answered with this Connect code. */
export function isCode(e: unknown, code: Code): boolean {
  return e instanceof ConnectError && e.code === code;
}
