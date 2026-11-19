// Notifications on mobile: turn them on for this phone, and pick which kinds.
import { notificationBlurb, notificationLabel, type GetNotificationSettingsResponse, type NotificationKind } from '@arena/core';
import tokens from '@arena/config/tokens.json';
import { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { ErrorLine } from '@/components/player';
import { Button, Card, Muted } from '@/components/ui';
import { errorText, notifications } from '@/lib/api';
import { pushState, turnOff, turnOn, type PushState } from '@/lib/push';

const STATE_TEXT: Record<PushState, string> = {
  unsupported: 'Notifications come to the phone app. Your choices below apply to every device.',
  'no-project': 'This build is not set up for push yet (it needs an EAS project).',
  blocked: '✕ Notifications are blocked. Allow them for Arena in your phone’s settings.',
  off: 'Off on this phone.',
  on: '✓ On for this phone.',
};

export function NotificationSettings() {
  const [data, setData] = useState<GetNotificationSettingsResponse>();
  const [state, setState] = useState<PushState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = () => notifications.getNotificationSettings({}).then(setData, (e) => setError(errorText(e)));
  useEffect(() => {
    void load();
    void pushState().then(setState, () => setState('unsupported'));
  }, []);

  async function run(f: () => Promise<PushState>) {
    setBusy(true);
    setError(undefined);
    try {
      setState(await f());
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(kind: NotificationKind, enabled: boolean) {
    setError(undefined);
    try {
      const r = await notifications.updateNotificationSetting({ kind, enabled });
      setData((d) => (d ? { ...d, settings: r.settings } : d));
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <Card className="gap-3">
      <Text accessibilityRole="header" className="font-sans-semibold text-lg text-text">
        Notifications
      </Text>
      {state && (
        <Text className={`font-sans text-sm ${state === 'on' ? 'text-ok' : state === 'blocked' ? 'text-fail' : 'text-text-muted'}`}>{STATE_TEXT[state]}</Text>
      )}
      {state === 'off' && <Button label={busy ? 'Turning on…' : 'Turn on for this phone'} onPress={() => run(turnOn)} disabled={busy} />}
      {state === 'on' && <Button variant="secondary" label="Turn off for this phone" onPress={() => run(turnOff)} disabled={busy} />}
      {data?.settings.map((s) => (
        <View key={s.kind} className="min-h-12 flex-row items-center gap-3 border-t border-border pt-3">
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-sm text-text">{notificationLabel[s.kind]}</Text>
            <Text className="font-sans text-xs text-text-muted">{notificationBlurb[s.kind]}</Text>
          </View>
          <Switch
            accessibilityLabel={notificationLabel[s.kind]}
            value={s.enabled}
            onValueChange={(v) => void toggle(s.kind, v)}
            trackColor={{ true: tokens.color.accent, false: tokens.color.border }}
            thumbColor={tokens.color.text}
          />
        </View>
      ))}
      {data && (
        <Muted>
          {data.devices === 0 ? 'No device gets your notifications yet.' : `${data.devices} ${data.devices === 1 ? 'device gets' : 'devices get'} your notifications.`}
        </Muted>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
    </Card>
  );
}
