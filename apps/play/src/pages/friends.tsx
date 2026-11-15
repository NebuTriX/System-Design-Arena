// Friends: add by handle, answer requests, and the list.
import { FriendState, type FriendRequest } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';

import { Card, PlayerLink } from '@/components/profile-bits';
import { Button } from '@/components/ui';
import { errorText, profiles } from '@/lib/api';

export function FriendsPage() {
  const queries = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await profiles.getMe({})).me });
  const list = useQuery({ queryKey: ['friends'], queryFn: () => profiles.listFriends({}) });
  const [handle, setHandle] = useState('');
  const [note, setNote] = useState<{ text: string; ok: boolean }>();
  const [busy, setBusy] = useState(false);

  async function act(run: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    setNote(undefined);
    try {
      await run();
      if (ok) setNote({ text: ok, ok: true });
      await queries.invalidateQueries({ queryKey: ['friends'] });
      await queries.invalidateQueries({ queryKey: ['me'] });
      await queries.invalidateQueries({ queryKey: ['board'] });
    } catch (e) {
      setNote({ text: errorText(e), ok: false });
    } finally {
      setBusy(false);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const h = handle.trim();
    if (!h) return;
    await act(async () => {
      const r = await profiles.sendFriendRequest({ handle: h });
      setNote({ text: r.state === FriendState.FRIENDS ? `✓ You and ${h} are now friends.` : `✓ Request sent to ${h}.`, ok: true });
      setHandle('');
    });
  }

  const claimed = !!me.data?.player?.handle;
  const requests = (title: string, rs: FriendRequest[], incoming: boolean) =>
    rs.length > 0 && (
      <Card>
        <h2 className="font-semibold">{title}</h2>
        <ul className="flex flex-col divide-y divide-border">
          {rs.map((r) => {
            const h = r.player?.handle ?? '';
            return (
              <li key={r.player?.playerId} className="flex items-center gap-2 py-2">
                <span className="flex-1">
                  <PlayerLink player={r.player} college />
                </span>
                {incoming ? (
                  <>
                    <Button onClick={() => act(() => profiles.answerFriendRequest({ handle: h, accept: true }), `✓ You and ${h} are now friends.`)} disabled={busy}>
                      Accept
                    </Button>
                    <Button variant="secondary" onClick={() => act(() => profiles.answerFriendRequest({ handle: h, accept: false }))} disabled={busy}>
                      Decline
                    </Button>
                  </>
                ) : (
                  <Button variant="secondary" onClick={() => act(() => profiles.removeFriend({ handle: h }))} disabled={busy}>
                    Cancel
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    );

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <nav className="flex gap-4 text-sm text-text-muted">
        <Link to="/" className="hover:text-text">
          ← Arena
        </Link>
        <Link to="/leaderboard" className="hover:text-text">
          Leaderboards
        </Link>
      </nav>
      <h1 className="text-2xl font-semibold">Friends</h1>
      {me.data && !claimed ? (
        <Card>
          <p className="text-sm">Friends find each other by handle, so claim yours first.</p>
          <Link to="/me">
            <Button className="w-full">Claim your handle</Button>
          </Link>
        </Card>
      ) : (
        <Card>
          <form onSubmit={add} className="flex gap-2">
            <label className="sr-only" htmlFor="friend-handle">
              Friend's handle
            </label>
            <input
              id="friend-handle"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="Their handle"
              autoComplete="off"
              className="h-9 flex-1 rounded-lg border border-border bg-surface-2 px-3 font-mono text-sm outline-none focus-visible:shadow-glow"
            />
            <Button type="submit" disabled={busy || !handle.trim()}>
              Add friend
            </Button>
          </form>
          {note && (
            <p aria-live="polite" className={`text-sm ${note.ok ? 'text-ok' : 'text-fail'}`}>
              {note.ok ? '' : '✕ '}
              {note.text}
            </p>
          )}
        </Card>
      )}

      {list.error && <p className="text-sm text-fail">✕ {errorText(list.error)}</p>}
      {list.data && requests('Requests for you', list.data.incoming, true)}
      {list.data && requests('Waiting for them', list.data.outgoing, false)}
      <Card>
        <h2 className="font-semibold">Your friends</h2>
        {list.data && list.data.friends.length === 0 ? (
          <p className="text-sm text-text-muted">No friends yet. Add someone by their handle to race them on the friends board.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {list.data?.friends.map((f) => (
              <li key={f.playerId} className="py-2">
                <PlayerLink player={f} college />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </main>
  );
}
