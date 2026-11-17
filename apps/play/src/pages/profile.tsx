// A player's profile: ratings and their graph, the Daily Outage heatmap, best
// runs to replay, and the friend button.
import { Format, FriendState, clanKey, clanTag, clanTypeLabel, friendAction, playerName, ratingIn, streakText } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';

import { RankBadge } from '@/components/opponent';
import { Card, Heatmap, RatingGraph, Tabs } from '@/components/profile-bits';
import { Button, Num } from '@/components/ui';
import { daily, errorText, profiles } from '@/lib/api';

const FORMATS = [
  { value: Format.BLITZ, label: 'Blitz' },
  { value: Format.QUICK_BUILD, label: 'Quick Build' },
];

const formatName = (f: Format) => (f === Format.BLITZ ? 'Blitz' : 'Quick Build');

export function ProfilePage({ handle }: { handle: string }) {
  const queries = useQueryClient();
  const q = useQuery({ queryKey: ['profile', handle], queryFn: async () => (await profiles.getProfile({ handle })).profile });
  const today = useQuery({ queryKey: ['streak'], queryFn: () => daily.getStreak({}) });
  const [format, setFormat] = useState(Format.BLITZ);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const p = q.data;

  async function friend() {
    if (!p?.player?.handle) return;
    const action = friendAction[p.friend].action;
    setBusy(true);
    setError(undefined);
    try {
      if (action === 'send') await profiles.sendFriendRequest({ handle: p.player.handle });
      if (action === 'accept') await profiles.answerFriendRequest({ handle: p.player.handle, accept: true });
      if (action === 'remove') await profiles.removeFriend({ handle: p.player.handle });
      await queries.invalidateQueries({ queryKey: ['profile', handle] });
      await queries.invalidateQueries({ queryKey: ['me'] });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (q.error) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <Link to="/" className="text-sm text-text-muted hover:text-text">
          ← Arena
        </Link>
        <p className="mt-4 text-sm text-fail">✕ {errorText(q.error)}</p>
      </main>
    );
  }
  if (!p) return <main className="mx-auto max-w-xl p-6 text-sm text-text-muted">Loading profile…</main>;

  const self = p.friend === FriendState.SELF;
  const act = friendAction[p.friend];
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-4 p-4">
      <nav className="flex gap-4 text-sm text-text-muted">
        <Link to="/" className="hover:text-text">
          ← Arena
        </Link>
        <Link to="/leaderboard" className="hover:text-text">
          Leaderboards
        </Link>
      </nav>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col">
            <h1 className="text-2xl font-semibold">{playerName(p.player)}</h1>
            {p.player?.clan ? (
              <Link to="/clans/$tag" params={{ tag: clanKey(p.player.clan) }} className="text-sm text-text-muted hover:text-accent focus-visible:shadow-glow focus-visible:outline-none">
                <span className="font-mono">{clanTag(p.player.clan)}</span> {p.player.clan.name} · {clanTypeLabel[p.player.clan.type]}
              </Link>
            ) : (
              <span className="text-sm text-text-muted">{self ? 'Not in a clan yet' : 'No clan'}</span>
            )}
          </div>
          {self ? (
            <Link to="/me">
              <Button variant="secondary">Edit profile</Button>
            </Link>
          ) : (
            act.action &&
            p.player?.handle && (
              <Button variant={act.action === 'remove' ? 'secondary' : 'primary'} onClick={friend} disabled={busy}>
                {busy ? 'Working…' : act.label}
              </Button>
            )
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {FORMATS.map((f) => {
            const r = ratingIn(p.ratings, f.value);
            return (
              <div key={f.value} className="rounded-xl bg-surface-2 p-3">
                <div className="text-xs text-text-muted">{f.label}</div>
                {r ? (
                  <div className="flex items-baseline gap-2">
                    <RankBadge rating={r.rating} className="text-lg" />
                    <span className="text-xs text-text-muted">
                      <Num>{r.games}</Num> rated
                    </span>
                  </div>
                ) : (
                  <div className="text-sm text-text-muted">Not played yet</div>
                )}
              </div>
            );
          })}
        </div>
        {error && (
          <p aria-live="polite" className="text-sm text-fail">
            ✕ {error}
          </p>
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Rating</h2>
          <Tabs label="Format" options={FORMATS} value={format} onChange={setFormat} />
        </div>
        <RatingGraph history={p.history} format={format} />
      </Card>

      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Daily Outage</h2>
          <span className="text-sm text-text-muted">
            🔥 {streakText(p.streak)} · best <Num className="text-text">{p.streak?.best ?? 0}</Num> · solved <Num className="text-text">{p.streak?.solved ?? 0}</Num> of{' '}
            <Num className="text-text">{p.streak?.played ?? 0}</Num>
          </span>
        </div>
        {today.data ? <Heatmap days={p.days} today={today.data.today} /> : <p className="text-sm text-text-muted">Loading…</p>}
      </Card>

      <Card>
        <h2 className="font-semibold">Best runs</h2>
        {p.best.length === 0 ? (
          <p className="text-sm text-text-muted">No rated runs yet.</p>
        ) : (
          <ol className="flex flex-col divide-y divide-border">
            {p.best.map((b) => (
              <li key={b.submissionId}>
                <Link to="/result/$id" params={{ id: b.submissionId }} className="flex items-center gap-3 py-2 text-sm hover:text-accent focus-visible:shadow-glow focus-visible:outline-none">
                  <Num className="w-12 text-lg">{b.score}</Num>
                  <span className="flex-1 truncate">{b.scenarioTitle || 'Scenario'}</span>
                  <span className="text-xs text-text-muted">{formatName(b.format)}</span>
                  <span className="text-xs text-text-muted">▶ Replay</span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </main>
  );
}
