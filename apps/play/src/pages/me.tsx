// Claim or change your handle, and see your clan.
import { clanKey, clanTag, clanTypeLabel, handleProblem } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';

import { NotificationSettings } from '@/components/notification-settings';
import { Card } from '@/components/profile-bits';
import { SignInDialog } from '@/components/sign-in';
import { Button } from '@/components/ui';
import { errorText, profiles, resetGuest } from '@/lib/api';
import { signInAvailable, signOut, useUser } from '@/lib/auth';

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
      <p className="text-sm text-text-muted">Your handle is how other players see you on leaderboards, when they play against you, and when they add you as a friend.</p>
      {signInAvailable && <AccountCard />}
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

/** Who is signed in, or an invitation to sign in so the guest's progress is kept. */
function AccountCard() {
  const user = useUser();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function leave() {
    setBusy(true);
    // The guest ID now belongs to the account: a signed-out browser starts a new guest.
    resetGuest();
    await signOut().finally(() => setBusy(false));
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold">Account</h2>
      {user ? (
        <>
          <p className="text-sm">
            <span className="text-text-muted">Signed in as </span>
            <span className="font-medium">{user.email ?? user.displayName ?? 'your account'}</span>
            <span className="text-text-muted">. Your rating, handle and history are saved to it.</span>
          </p>
          <Button variant="secondary" onClick={leave} disabled={busy}>
            {busy ? 'Signing out…' : 'Sign out'}
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-text-muted">You are playing as a guest on this browser. Sign in to keep your progress and play on any device.</p>
          <Button onClick={() => setOpen(true)}>Sign in</Button>
          {open && <SignInDialog onClose={() => setOpen(false)} />}
        </>
      )}
    </Card>
  );
}
