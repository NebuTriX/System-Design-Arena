// Web push on this browser: the service worker, the browser's permission and
// the subscription the API sends to.
import { DeviceKind, vapidKeyBytes } from '@arena/core';

import { notifications } from '@/lib/api';

export type PushState = 'unsupported' | 'blocked' | 'off' | 'on';

const SW = '/play/sw.js';

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration(SW)) ?? navigator.serviceWorker.register(SW, { scope: '/play/' });
}

/** Whether this browser gets notifications now. */
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration(SW);
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Asks for permission (call from a click), subscribes and registers with the API. */
export async function turnOn(key: string): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKeyBytes(key) }));
  const json = sub.toJSON();
  await notifications.registerDevice({
    kind: DeviceKind.WEB_PUSH,
    web: { endpoint: sub.endpoint, p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
  });
  return 'on';
}

/** Stops notifications on this browser. */
export async function turnOff(): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration(SW);
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await notifications.unregisterDevice({ address: sub.endpoint });
    await sub.unsubscribe();
  }
  return 'off';
}
