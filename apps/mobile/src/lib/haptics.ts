// Haptics for the three moments that matter: placing a part, a chaos hit and a
// win. Each call is fire-and-forget and never throws (web and some devices have none).
import * as Haptics from 'expo-haptics';

function run(fn: () => Promise<void>): void {
  fn().catch(() => {});
}

export const haptics = {
  /** A part was placed or a setting changed. */
  place: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Chaos hit, or the failure moment. */
  chaos: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  /** The design held. */
  victory: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** The design fell. */
  defeat: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
