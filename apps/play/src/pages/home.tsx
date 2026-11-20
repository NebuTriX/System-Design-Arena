import { AiTier, Format, ShowdownPhase, clanKey, clanTag, countdownText, formatLabel, nextChange, phaseAt, phaseLabel, streakText } from '@arena/core';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';

import { RankBadge } from '@/components/opponent';
import { Button, Num } from '@/components/ui';
import { daily, matches, profiles } from '@/lib/api';
import { builderRoute } from '@/lib/routes';
import { useShowdown, useShowdownClock } from '@/lib/showdown';

export function HomePage() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<Format>();
  const [error, setError] = useState<{ format: Format; text: string }>();
  const ratings = useQuery({ queryKey: ['ratings'], queryFn: async () => (await matches.getRatings({})).ratings });
  const streak = useQuery({ queryKey: ['streak'], queryFn: () => daily.getStreak({}) });
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await profiles.getMe({})).me });
  const sd = useShowdown().data?.showdown;
  const now = useShowdownClock(sd);
  const sdPhase = sd ? phaseAt(sd, now) : undefined;
  const sdNext = sd ? nextChange(sd, now) : undefined;
  const sdLive = sdPhase === ShowdownPhase.BUILD || sdPhase === ShowdownPhase.HACK;

  const [rival, setRival] = useState<AiTier>(() => {
    try {
      return Number(localStorage.getItem('arena.rival') ?? AiTier.STAFF) as AiTier;
    } catch {
      return AiTier.STAFF;
    }
  });
  const pickRival = (t: AiTier) => {
    setRival(t);
    try {
      localStorage.setItem('arena.rival', String(t));
    } catch {
      // private mode: the choice just isn't remembered
    }
  };

  async function play(format: Format) {
    setBusy(format);
    setError(undefined);
    try {
      const r = await matches.createMatch({ format, aiTier: rival });
      if (!r.match) throw new Error('The server returned no match.');
      await navigate({ to: builderRoute(format), params: { id: r.match.id } });
    } catch (e) {
      setError({ format, text: e instanceof Error ? e.message : String(e) });
      setBusy(undefined);
    }
  }

  return (
    <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-6 p-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-4xl font-semibold">System Design Arena</h1>
        <p className="text-text-muted">Build an architecture. Survive the chaos. Same seed, same traffic, fair fight.</p>
      </div>
      <nav aria-label="You" className="flex flex-wrap items-center gap-2 text-sm">
        {me.data?.player?.handle ? (
          <Link to="/u/$handle" params={{ handle: me.data.player.handle }}>
            <Button variant="secondary">{me.data.player.handle}</Button>
          </Link>
        ) : (
          <Link to="/me">
            <Button>Claim your handle</Button>
          </Link>
        )}
        <Link to="/leaderboard">
          <Button variant="secondary">Leaderboards</Button>
        </Link>
        {me.data?.player?.clan ? (
          <Link to="/clans/$tag" params={{ tag: clanKey(me.data.player.clan) }}>
            <Button variant="secondary">
              <span className="font-mono">{clanTag(me.data.player.clan)}</span> Clan
            </Button>
          </Link>
        ) : (
          <Link to="/clans">
            <Button variant="secondary">Clans</Button>
          </Link>
        )}
        <Link to="/friends">
          <Button variant="secondary">
            Friends
            {(me.data?.incomingRequests ?? 0) > 0 && (
              <span className="rounded-full bg-accent px-1.5 text-xs">
                <Num>{me.data?.incomingRequests}</Num> new
              </span>
            )}
          </Button>
        </Link>
      </nav>
      <section className="flex flex-col gap-3 rounded-2xl border border-accent bg-surface p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Daily Outage</h2>
          <span className="text-sm font-medium text-accent">🔥 {streakText(streak.data?.streak)}</span>
        </div>
        <p className="text-sm text-text-muted">
          {streak.data?.playedToday
            ? "✓ Today's outage is done. A new one arrives at midnight, India time."
            : 'Two minutes to find where today’s outage started and why, then one change to fix it.'}
        </p>
        <Link to="/daily">
          <Button variant={streak.data?.playedToday ? 'secondary' : 'primary'} className="h-11 w-full">
            {streak.data?.playedToday ? "See today's result" : "Play today's outage"}
          </Button>
        </Link>
      </section>
      {sd && (
        <section className={`flex flex-col gap-3 rounded-2xl border bg-surface p-5 ${sdLive ? 'border-warn' : 'border-border'}`}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-semibold">Weekly Showdown</h2>
            {sdPhase !== undefined && <span className={`text-sm font-medium ${sdLive ? 'text-warn' : 'text-text-muted'}`}>{sdLive ? '⚡ ' : ''}{phaseLabel[sdPhase]}</span>}
          </div>
          <p className="text-sm text-text-muted">
            <span className="font-medium text-text">#{sd.number} {sd.title}.</span> Three scenarios, 45 minutes to build, 15 to hack each other. Sundays at 8 pm, India time.
            {sdNext && (
              <>
                {' '}
                {sdNext.label} <Num className="text-text">{countdownText(sdNext.at - now)}</Num>.
              </>
            )}
          </p>
          <Link to="/showdown">
            <Button variant={sdLive ? 'primary' : 'secondary'} className="h-11 w-full">
              {sdLive ? 'Join the showdown' : sdPhase === ShowdownPhase.FINISHED ? 'See the final standings' : 'See what it is'}
            </Button>
          </Link>
        </section>
      )}
      <section aria-labelledby="rival-heading" className="flex flex-col gap-3 rounded-2xl border border-accent bg-surface p-5">
        <div className="flex flex-col gap-1">
          <h2 id="rival-heading" className="text-lg font-semibold">
            Your opponent
          </h2>
          <p className="text-sm text-text-muted">
            Gemini designs its own system while you build yours. The same simulator scores both, so Gemini never decides who wins.
          </p>
        </div>
        <div role="radiogroup" aria-labelledby="rival-heading" className="grid grid-cols-3 gap-2">
          {RIVALS.map((r) => {
            const on = r.tier === rival;
            return (
              <button
                key={r.tier}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => pickRival(r.tier)}
                className={`flex flex-col items-start gap-0.5 rounded-xl border p-3 text-left transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none ${
                  on ? 'border-accent bg-surface-2' : 'border-border hover:border-accent'
                }`}>
                <span className="text-sm font-semibold">
                  {on && <span className="text-accent">✓ </span>}
                  {r.name}
                </span>
                <span className="text-xs text-text-muted">{r.blurb}</span>
              </button>
            );
          })}
        </div>
      </section>
      {FORMATS.map((f) => {
        const rating = ratings.data?.find((r) => r.format === f.format);
        const label = formatLabel[f.format] ?? 'Match';
        return (
          <section key={f.format} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-lg font-semibold">{label}</h2>
              {rating && (
                <span className="text-sm">
                  <RankBadge rating={rating.rating} />
                  <span className="ml-2 text-text-muted">{rating.games === 0 ? 'unrated yet' : `${rating.games} rated`}</span>
                </span>
              )}
            </div>
            <p className="text-sm text-text-muted">{f.blurb}</p>
            <Button onClick={() => play(f.format)} disabled={busy !== undefined} className="h-11">
              {busy === f.format
                ? rival === AiTier.UNSPECIFIED
                  ? 'Finding an opponent…'
                  : 'Calling Gemini…'
                : `Play ${label} vs ${RIVALS.find((r) => r.tier === rival)?.name ?? 'a ghost'}`}
            </Button>
            {error?.format === f.format && (
              <p aria-live="polite" className="text-sm text-fail">
                ✕ Could not reach the server: {error.text}
              </p>
            )}
          </section>
        );
      })}
    </main>
  );
}

const RIVALS = [
  { tier: AiTier.STAFF, name: 'Gemini Staff', blurb: 'Thinks hard about load, chaos and budget. Plays at 1700.' },
  { tier: AiTier.JUNIOR, name: 'Gemini Junior', blurb: 'Quick and simple, may skip resilience. Plays at 1200.' },
  { tier: AiTier.UNSPECIFIED, name: 'A ghost', blurb: 'A recorded player near your rating.' },
];

const FORMATS = [
  {
    format: Format.QUICK_BUILD,
    blurb: 'Three minutes against a ghost: pick an edge, app servers, a cache and a database within budget, then survive the same traffic and chaos.',
  },
  {
    format: Format.BLITZ,
    blurb:
      'Ten minutes against a ghost near your rating: wire your own architecture on a free canvas, then both designs face the same traffic and chaos. Win to climb.',
  },
];
