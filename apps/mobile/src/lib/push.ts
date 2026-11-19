// Native push on this phone: permission, the Expo push token the API sends to,
// and opening the app at a notification's path when it is tapped.
import { DeviceKind } from '@arena/core';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { notifications } from '@/lib/api';

export type PushState = 'unsupported' | 'no-project' | 'blocked' | 'off' | 'on';

// Show notifications while the app is open too.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

/** The EAS project push tokens belong to; set by `eas init`. */
function projectId(): string | undefined {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/** Why this install cannot get push, or undefined when it can. */
export function pushBlocker(): Exclude<PushState, 'off' | 'on' | 'blocked'> | undefined {
  if (Platform.OS === 'web' || !Device.isDevice) return 'unsupported';
  if (!projectId()) return 'no-project';
  return undefined;
}

export async function pushState(): Promise<PushState> {
  const blocker = pushBlocker();
  if (blocker) return blocker;
  const p = await Notifications.getPermissionsAsync();
  if (p.status === 'denied' && !p.canAskAgain) return 'blocked';
  return p.granted ? 'on' : 'off';
}

/** Asks for permission and registers this phone's push token with the API. */
export async function turnOn(): Promise<PushState> {
  const blocker = pushBlocker();
  if (blocker) return blocker;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Arena', importance: AndroidImportance.DEFAULT });
  }
  let p = await Notifications.getPermissionsAsync();
  if (!p.granted && p.canAskAgain) p = await Notifications.requestPermissionsAsync();
  if (!p.granted) return p.canAskAgain ? 'off' : 'blocked';
  const token = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
  await notifications.registerDevice({ kind: DeviceKind.EXPO, expoToken: token.data });
  return 'on';
}

/** Re-sends the token at launch when permission is already granted (tokens can change). */
export async function refreshToken(): Promise<void> {
  if (pushBlocker()) return;
  const p = await Notifications.getPermissionsAsync();
  if (!p.granted) return;
  const token = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
  await notifications.registerDevice({ kind: DeviceKind.EXPO, expoToken: token.data });
}

/** Stops notifications on this phone. */
export async function turnOff(): Promise<PushState> {
  if (pushBlocker()) return pushState();
  const token = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
  await notifications.unregisterDevice({ address: token.data });
  return 'off';
}

/** The app path a tapped notification asks to open, if it is one of ours. */
export { appPathOf as pathOf } from '@arena/core';
