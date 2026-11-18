// Notification words shared by web and mobile settings, and the key helper
// browsers need to subscribe to web push.
import { NotificationKind } from './gen/arena/v1/notify_pb';

export const notificationLabel: Record<NotificationKind, string> = {
  [NotificationKind.UNSPECIFIED]: '',
  [NotificationKind.STREAK_AT_RISK]: 'Streak at risk',
  [NotificationKind.SHOWDOWN_STARTING]: 'Showdown starting',
  [NotificationKind.HACKED]: 'You were hacked',
  [NotificationKind.RIVAL_PASSED]: 'A friend passed you',
};

export const notificationBlurb: Record<NotificationKind, string> = {
  [NotificationKind.UNSPECIFIED]: '',
  [NotificationKind.STREAK_AT_RISK]: 'At 8 pm India time, if your Daily Outage streak would end at midnight.',
  [NotificationKind.SHOWDOWN_STARTING]: '15 minutes before the Weekly Showdown starts on Sunday.',
  [NotificationKind.HACKED]: 'When a hack lands on one of your Weekly Showdown designs.',
  [NotificationKind.RIVAL_PASSED]: "When a friend's rating passes yours in Blitz or Quick Build.",
};

/** A VAPID public key (base64url) as the bytes PushManager.subscribe wants. */
export function vapidKeyBytes(key: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (key.length % 4)) % 4);
  const b64 = (key + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** A notification's app path (its data.path), if it is one of ours: an absolute path in the app, never another site. */
export function appPathOf(data: unknown): string | undefined {
  const path = (data as { path?: unknown } | null | undefined)?.path;
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\') ? path : undefined;
}

/** Where a notification's app path opens on web, under the game app's base. */
export function webPathOf(path: string | undefined): string {
  const p = appPathOf({ path }) ?? '/';
  return p === '/' ? '/play/' : `/play${p}`;
}
