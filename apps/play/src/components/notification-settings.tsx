// Notifications on web: turn them on for this browser, and pick which kinds.
import { notificationBlurb, notificationLabel, type NotificationKind } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { Card } from '@/components/profile-bits';
import { Button } from '@/components/ui';
import { errorText, notifications } from '@/lib/api';
import { pushState, turnOff, turnOn, type PushState } from '@/lib/push';

const STATE_TEXT: Record<PushState, string> = {
  unsupported: 'This browser cannot show notifications.',
  blocked: '✕ Notifications are blocked for this site. Allow them in your browser’s site settings, then come back.',
  off: 'Off on this browser.',
  on: '✓ On for this browser.',
};

export function NotificationSettings() {
  const queries = useQueryClient();
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => notifications.getNotificationSettings({}) });
  const [state, setState] = useState<PushState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    void pushState().then(setState);
  }, []);

  async function run(f: () => Promise<PushState>) {
    setBusy(true);
    setError(undefined);
    try {
      setState(await f());
      await queries.invalidateQueries({ queryKey: ['notifications'] });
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
      queries.setQueryData(['notifications'], { ...q.data, settings: r.settings });
    } catch (e) {
      setError(errorText(e));
    }
  }

  const key = q.data?.webPushKey ?? '';
  return (
    <Card>
      <h2 className="text-lg font-semibold">Notifications</h2>
      {state && <p className={`text-sm ${state === 'on' ? 'text-ok' : state === 'blocked' ? 'text-fail' : 'text-text-muted'}`}>{STATE_TEXT[state]}</p>}
      {state === 'off' && (
        <Button className="h-10 self-start" disabled={busy || !key} onClick={() => run(() => turnOn(key))}>
          {busy ? 'Turning on…' : 'Turn on for this browser'}
        </Button>
      )}
      {state === 'off' && q.data && !key && <p className="text-xs text-text-muted">This server is not set up to send web push yet.</p>}
      {state === 'on' && (
        <Button variant="secondary" className="h-10 self-start" disabled={busy} onClick={() => run(turnOff)}>
          Turn off for this browser
        </Button>
      )}
      {q.data && q.data.settings.length > 0 && (
        <ul aria-label="What to be told about" className="flex flex-col gap-2 border-t border-border pt-3">
          {q.data.settings.map((s) => (
            <li key={s.kind}>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={s.enabled}
                  onChange={(e) => void toggle(s.kind, e.target.checked)}
                  className="mt-1 h-4 w-4 accent-accent"
                />
                <span className="flex flex-col">
                  <span className="text-sm font-medium">{notificationLabel[s.kind]}</span>
                  <span className="text-xs text-text-muted">{notificationBlurb[s.kind]}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {q.data && (
        <p className="text-xs text-text-muted">
          {q.data.devices === 0 ? 'No device gets your notifications yet.' : `${q.data.devices} ${q.data.devices === 1 ? 'device gets' : 'devices get'} your notifications.`}
        </p>
      )}
      {error && (
        <p aria-live="polite" className="text-sm text-fail">
          ✕ {error}
        </p>
      )}
    </Card>
  );
}
