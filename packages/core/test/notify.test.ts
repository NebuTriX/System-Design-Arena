import { describe, expect, it } from 'vitest';

import { NotificationKind, appPathOf, notificationBlurb, notificationLabel, vapidKeyBytes, webPathOf } from '../src';

describe('notifications', () => {
  it('names and explains every kind', () => {
    for (const k of [NotificationKind.STREAK_AT_RISK, NotificationKind.SHOWDOWN_STARTING, NotificationKind.HACKED, NotificationKind.RIVAL_PASSED]) {
      expect(notificationLabel[k]).not.toBe('');
      expect(notificationBlurb[k]).not.toBe('');
    }
  });

  it('decodes a base64url VAPID key', () => {
    expect(Array.from(vapidKeyBytes('AQID_-8'))).toEqual([1, 2, 3, 255, 239]);
    expect(vapidKeyBytes('BP' + 'A'.repeat(85)).length).toBe(65);
  });

  it('reads a path from notification data', () => {
    expect(appPathOf({ path: '/showdown' })).toBe('/showdown');
    expect(appPathOf({ path: '//evil.example' })).toBeUndefined();
    expect(appPathOf({ path: 3 })).toBeUndefined();
    expect(appPathOf(null)).toBeUndefined();
  });

  it('opens paths inside the game app only', () => {
    expect(webPathOf('/daily')).toBe('/play/daily');
    expect(webPathOf('/')).toBe('/play/');
    expect(webPathOf(undefined)).toBe('/play/');
    expect(webPathOf('//evil.example')).toBe('/play/');
    expect(webPathOf('https://evil.example')).toBe('/play/');
  });
});
