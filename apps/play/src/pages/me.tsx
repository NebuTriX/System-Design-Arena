// Claim or change your handle, and see your clan.
import { clanKey, clanTag, clanTypeLabel, handleProblem } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';

import { NotificationSettings } from '@/components/notification-settings';
import { Card } from '@/components/profile-bits';
import { Button } from '@/components/ui';
import { errorText, profiles } from '@/lib/api';

export function MePage() {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await profiles.getMe({})).me });
  const [handle, setHandle] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // The field starts from what is saved, until the player types.
  const shownHandle = handle ?? me.data?.player?.handle ?? '';
  const claimed = !!me.data?.player?.handle;
  const clan = me.data?.player?.clan;
  const problem = shownHandle ? handleProblem(shownHandle) : 'Pick a handle.';

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await profiles.updateProfile({ handle: shownHandle });
      queries.setQueryData(['me'], r.me);
      await queries.invalidateQueries({ queryKey: ['board'] });
      await navigate({ to: '/u/$handle', params: { handle: shownHandle } });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <Link to="/" className="text-sm text-text-muted hover:text-text">
        ← Arena
      </Link>
      <h1 className="text-2xl font-semibold">{claimed ? 'Your profile and settings' : 'Claim your handle'}</h1>
      <p className="text-sm text-text-muted">
        Your handle is how other players see you on leaderboards, when they play against you, and when they add you as a friend. Until sign-in arrives it is tied to this browser.
      </p>
      <Card>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Handle
          <input
            value={shownHandle}
            onChange={(e) => setHandle(e.target.value)}
            maxLength={20}
            autoComplete="off"
            aria-invalid={!!problem}
            aria-describedby="handle-hint"
            className="h-10 rounded-lg border border-border bg-surface-2 px-3 font-mono text-text outline-none focus-visible:shadow-glow"
          />
          <span id="handle-hint" className={`text-xs ${shownHandle && problem ? 'text-fail' : 'text-text-muted'}`}>
            {shownHandle && problem ? `✕ ${problem}` : '3 to 20 letters, digits or underscores.'}
          </span>
        </label>
        <Button className="h-11" onClick={save} disabled={busy || !!problem}>
          {busy ? 'Saving…' : claimed ? 'Save' : 'Claim handle'}
        </Button>
        {error && (
          <p aria-live="polite" className="text-sm text-fail">
            ✕ {error}
          </p>
        )}
      </Card>
      <Card>
        <h2 className="text-lg font-semibold">Clan</h2>
        {clan ? (
          <p className="text-sm">
            You are in{' '}
            <Link to="/clans/$tag" params={{ tag: clanKey(clan) }} className="font-medium text-accent hover:underline">
              <span className="font-mono">{clanTag(clan)}</span> {clan.name}
            </Link>{' '}
            <span className="text-text-muted">· {clanTypeLabel[clan.type]}</span>
          </p>
        ) : (
          <p className="text-sm text-text-muted">
            A clan is your college, school, office or any group you play with. It has its own leaderboard and counts together in the Weekly Showdown.
          </p>
        )}
        <Link to="/clans">
          <Button variant="secondary" className="w-full">
            {clan ? 'Find other clans' : 'Find or start a clan'}
          </Button>
        </Link>
      </Card>
      <NotificationSettings />
    </main>
  );
}
