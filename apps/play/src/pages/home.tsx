import {
  AiTier,
  Board,
  ComponentKind,
  Format,
  RANKS,
  ShowdownPhase,
  countdownText,
  formatLabel,
  nextChange,
  phaseAt,
  phaseLabel,
  rankOf,
} from '@arena/core';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';

import { HeroDiagram } from '@/components/hero-diagram';
import { RankBadge } from '@/components/opponent';
import { PartIcon } from '@/components/part-icon';
import { PlayerLink } from '@/components/profile-bits';
import { Button, Num } from '@/components/ui';
import { daily, matches, profiles } from '@/lib/api';
import { rankBg, rankText } from '@/lib/rank';
import { builderRoute } from '@/lib/routes';
import { useShowdown, useShowdownClock } from '@/lib/showdown';

export function HomePage() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<Format>();
  const [error, setError] = useState<{ format: Format; text: string }>();
  const ratings = useQuery({ queryKey: ['ratings'], queryFn: async () => (await matches.getRatings({})).ratings });
  const streak = useQuery({ queryKey: ['streak'], queryFn: () => daily.getStreak({}) });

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
  const rivalName = RIVALS.find((r) => r.tier === rival)?.name ?? 'a player';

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
  const busyText = rival === AiTier.UNSPECIFIED ? 'Finding an opponent…' : 'Calling Gemini…';
  const blitz = ratings.data?.find((r) => r.format === Format.BLITZ);
  const quick = ratings.data?.find((r) => r.format === Format.QUICK_BUILD);

  return (
    <main className="mx-auto flex max-w-[1400px] flex-col gap-20 px-4 pb-16 pt-8 lg:px-8 lg:pt-14">
      {/* 1. Hero: what this is, one click to play, and a match in motion beside it. */}
      <section className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-16">
        <div className="flex flex-col gap-6">
          <span className="inline-flex w-fit items-center gap-2 rounded-full border border-accent/50 bg-accent/10 px-3 py-1 text-xs font-medium text-accent">
            ✦ Gemini opponents · a fair, seeded simulator decides
          </span>
          <h1 className="text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl xl:text-6xl">
            Design systems.
            <br />
            <span className="bg-gradient-to-r from-accent via-accent to-flow bg-clip-text text-transparent">Survive the chaos.</span>
            <br />
            Climb the ranks.
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-text-muted sm:text-lg">
            A rated, competitive game for system design. Build an architecture in minutes, then watch it face the same traffic spikes and outages as your opponent. Same seed,
            same chaos, fair fight.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button onClick={() => play(Format.BLITZ)} disabled={busy !== undefined} className="h-12 px-6 text-base shadow-[0_0_32px_-6px] shadow-accent/70">
              {busy === Format.BLITZ ? busyText : `▶ Play Blitz vs ${rivalName}`}
            </Button>
            <a href="#play">
              <Button variant="secondary" className="h-12 w-full px-6 text-base">
                Choose your match ↓
              </Button>
            </a>
          </div>
          {error?.format === Format.BLITZ && (
            <p aria-live="polite" className="text-sm text-fail">
              ✕ Could not reach the server: {error.text}
            </p>
          )}
          <dl className="flex flex-wrap gap-x-8 gap-y-3 border-t border-border pt-5 text-sm">
            <Stat label="Blitz rating">{blitz ? <RankBadge rating={blitz.rating} /> : '—'}</Stat>
            <Stat label="Quick Build rating">{quick ? <RankBadge rating={quick.rating} /> : '—'}</Stat>
            <Stat label="Outage streak">
              <span className="font-semibold text-warn">
                🔥 <Num>{streak.data?.streak?.current ?? 0}</Num> {streak.data?.streak?.current === 1 ? 'day' : 'days'}
              </span>
            </Stat>
          </dl>
        </div>
        <div className="px-2 py-6 sm:px-6">
          <HeroDiagram />
        </div>
      </section>

      {/* 2. Start a match: who, then how long. One panel, nothing else in it. */}
      <section id="play" aria-labelledby="play-heading" className="scroll-mt-20">
        <SectionHead kicker="Ranked" id="play-heading" title="Start a match" body="Pick who you face, then how long you get. Both designs meet the same traffic and chaos." />
        <div className="grid gap-6 rounded-3xl border border-border bg-surface p-4 sm:p-6 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-8">
          <div className="flex flex-col gap-3">
            <Step n={1} text="Your opponent" />
            <div role="radiogroup" aria-label="Your opponent" className="flex flex-col gap-2">
              {RIVALS.map((r) => {
                const on = r.tier === rival;
                return (
                  <button
                    key={r.tier}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => pickRival(r.tier)}
                    className={`flex items-center gap-3 rounded-2xl border p-3 text-left transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none ${
                      on ? 'border-accent bg-accent/10' : 'border-border bg-surface-2 hover:border-accent/60'
                    }`}>
                    <span
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg ${r.tier === AiTier.UNSPECIFIED ? 'bg-surface text-text-muted' : 'bg-accent/20 text-accent'}`}
                      aria-hidden>
                      {r.icon}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold">{r.name}</span>
                        <span className="font-mono text-xs text-text-muted">{r.rating}</span>
                      </span>
                      <span className="text-xs leading-relaxed text-text-muted">{r.blurb}</span>
                    </span>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs ${on ? 'border-accent bg-accent text-text' : 'border-border'}`} aria-hidden>
                      {on ? '✓' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <Step n={2} text="Your format" />
            <div className="grid flex-1 gap-3 md:grid-cols-2">
              {FORMATS.map((f) => {
                const rating = f.format === Format.BLITZ ? blitz : quick;
                return (
                  <article key={f.format} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface-2 p-5">
                    <div className="flex items-center gap-3">
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface text-flow">
                        <PartIcon kind={f.icon} size={22} />
                      </span>
                      <div className="flex flex-col">
                        <h3 className="text-lg font-semibold leading-tight">{formatLabel[f.format]}</h3>
                        <span className="text-xs text-text-muted">
                          ⏱ <Num className="text-text">{f.minutes}</Num> minutes · {f.style}
                        </span>
                      </div>
                    </div>
                    <p className="text-sm leading-relaxed text-text-muted">{f.blurb}</p>
                    <div className="mt-auto flex items-center justify-between border-t border-border pt-3 text-sm">
                      {rating ? <RankBadge rating={rating.rating} /> : <span className="text-text-muted">Unrated</span>}
                      <span className="text-xs text-text-muted">{rating && rating.games > 0 ? `${rating.games} rated games` : 'No games yet'}</span>
                    </div>
                    <Button onClick={() => play(f.format)} disabled={busy !== undefined} className="h-11">
                      {busy === f.format ? busyText : `Play ${formatLabel[f.format]} vs ${rivalName}`}
                    </Button>
                    {error?.format === f.format && (
                      <p aria-live="polite" className="text-sm text-fail">
                        ✕ Could not reach the server: {error.text}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Events: the daily puzzle and the weekly tournament, on their own. */}
      <section aria-labelledby="events-heading">
        <SectionHead kicker="Every day, every week" id="events-heading" title="Events" body="A puzzle for everyone each day, and a tournament each Sunday." />
        <div className="grid gap-4 md:grid-cols-2">
          <DailyCard playedToday={!!streak.data?.playedToday} streak={streak.data?.streak?.current ?? 0} />
          <ShowdownCard />
        </div>
      </section>

      {/* 4. Ranks: the ladder you climb and who is on top. */}
      <section aria-labelledby="ranks-heading">
        <SectionHead kicker="Elo per format" id="ranks-heading" title="Climb the ranks" body="Every rated match moves your rating. New players start as a Junior at 1200." />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <RankLadder rating={blitz?.rating} />
          <TopPlayers />
        </div>
      </section>

      {/* 5. Where Gemini plays a part, and where it does not. */}
      <section aria-labelledby="ai-heading">
        <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-accent">Google Gemini</span>
            <h2 id="ai-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Gemini in the arena
            </h2>
            <p className="text-sm text-text-muted">It plays, coaches, attacks, reads and listens. It never sets a score.</p>
          </div>
          <span className="w-fit rounded-full border border-ok/40 bg-ok/10 px-3 py-1 text-xs font-medium text-ok">✓ The deterministic simulator is the only referee</span>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {AI.map((a) => (
            <li key={a.title} className="flex gap-3 rounded-2xl border border-border bg-surface p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-lg text-accent" aria-hidden>
                {a.icon}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold">{a.title}</span>
                <span className="text-sm leading-relaxed text-text-muted">{a.body}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <footer className="flex flex-col gap-1 border-t border-border pt-6 text-xs text-text-muted sm:flex-row sm:justify-between">
        <span>System Design Arena · free for everyone</span>
        <span>Built with Gemini on Vertex AI, Firebase and Google Cloud Run</span>
      </footer>
    </main>
  );
}

function SectionHead({ kicker, id, title, body }: { kicker: string; id: string; title: string; body: string }) {
  return (
    <div className="mb-6 flex flex-col gap-1">
      <span className="text-xs font-semibold uppercase tracking-wider text-accent">{kicker}</span>
      <h2 id={id} className="text-2xl font-semibold tracking-tight sm:text-3xl">
        {title}
      </h2>
      <p className="text-sm text-text-muted">{body}</p>
    </div>
  );
}

function Step({ n, text }: { n: number; text: string }) {
  return (
    <span className="flex items-center gap-2 text-sm font-semibold">
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent/20 font-mono text-xs text-accent">{n}</span>
      {text}
    </span>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Milliseconds to the next midnight in India, when the Daily Outage turns over. */
function untilIndiaMidnight(now: number): number {
  const ist = 5.5 * 3600_000;
  const day = 86_400_000;
  return day - ((now + ist) % day);
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(h);
  }, [everyMs]);
  return now;
}

function EventCard({
  tone,
  icon,
  label,
  status,
  title,
  body,
  facts,
  children,
}: {
  tone: 'warn' | 'accent';
  icon: string;
  label: string;
  status: ReactNode;
  title: string;
  body: ReactNode;
  facts: { label: string; value: ReactNode }[];
  children: ReactNode;
}) {
  const ring = tone === 'warn' ? 'bg-warn/15 text-warn' : 'bg-accent/15 text-accent';
  const strip = tone === 'warn' ? 'from-warn/60' : 'from-accent/60';
  return (
    <article className="relative flex flex-col gap-4 overflow-hidden rounded-3xl border border-border bg-surface p-6">
      <span className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r ${strip} to-transparent`} aria-hidden />
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={`flex h-12 w-12 items-center justify-center rounded-2xl text-2xl ${ring}`} aria-hidden>
            {icon}
          </span>
          <div className="flex flex-col">
            <span className="text-xs font-medium text-text-muted">{label}</span>
            <h3 className="text-xl font-semibold">{title}</h3>
          </div>
        </div>
        <span className="shrink-0 text-sm font-medium">{status}</span>
      </div>
      <p className="text-sm leading-relaxed text-text-muted">{body}</p>
      <dl className="grid grid-cols-3 gap-2">
        {facts.map((f) => (
          <div key={f.label} className="rounded-xl bg-surface-2 px-3 py-2">
            <dt className="text-xs text-text-muted">{f.label}</dt>
            <dd className="text-sm font-medium">{f.value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto">{children}</div>
    </article>
  );
}

function DailyCard({ playedToday, streak }: { playedToday: boolean; streak: number }) {
  const now = useNow(30_000);
  return (
    <EventCard
      tone="warn"
      icon="🔥"
      label="Daily · one puzzle for everyone"
      title="Daily Outage"
      status={playedToday ? <span className="text-ok">✓ Done today</span> : <span className="text-warn">● Open now</span>}
      body="A system is failing. You get two minutes to find where the outage started and why, then one change to fix it. Keep your streak alive."
      facts={[
        { label: 'Time limit', value: <Num>2:00</Num> },
        { label: 'Your streak', value: <span className="text-warn">{streak === 1 ? '1 day' : `${streak} days`}</span> },
        { label: 'Next puzzle', value: <Num>{countdownText(untilIndiaMidnight(now))}</Num> },
      ]}>
      <Link to="/daily">
        <Button variant={playedToday ? 'secondary' : 'primary'} className="h-11 w-full">
          {playedToday ? "See today's result" : "Play today's outage"}
        </Button>
      </Link>
    </EventCard>
  );
}

function ShowdownCard() {
  const sd = useShowdown().data?.showdown;
  const now = useShowdownClock(sd);
  const phase = sd ? phaseAt(sd, now) : undefined;
  const next = sd ? nextChange(sd, now) : undefined;
  const live = phase === ShowdownPhase.BUILD || phase === ShowdownPhase.HACK;
  return (
    <EventCard
      tone="accent"
      icon="⚡"
      label={sd ? `Weekly · #${sd.number} ${sd.title}` : 'Weekly · Sundays 8 pm IST'}
      title="Weekly Showdown"
      status={phase !== undefined ? <span className={live ? 'text-warn' : 'text-text-muted'}>{live ? '● ' : ''}{phaseLabel[phase]}</span> : null}
      body="Three scenarios, 45 minutes to build, then 15 minutes to hack each other's designs with chaos. Clans score their best three players."
      facts={[
        { label: 'Build', value: <Num>45 min</Num> },
        { label: 'Hack', value: <Num>15 min</Num> },
        { label: next?.label ?? 'Next', value: next ? <Num>{countdownText(next.at - now)}</Num> : '—' },
      ]}>
      <Link to="/showdown">
        <Button variant={live ? 'primary' : 'secondary'} className="h-11 w-full">
          {live ? 'Join the showdown' : phase === ShowdownPhase.FINISHED ? 'See the final standings' : 'See what it is'}
        </Button>
      </Link>
    </EventCard>
  );
}

function RankLadder({ rating }: { rating?: number }) {
  const mine = rating !== undefined ? rankOf(rating).token : undefined;
  return (
    <div className="flex flex-col gap-4 rounded-3xl border border-border bg-surface p-6">
      <h3 className="font-semibold">The ladder</h3>
      <ol className="flex flex-col gap-2">
        {[...RANKS].reverse().map((r) => {
          const you = r.token === mine;
          return (
            <li key={r.token} className={`flex items-center gap-3 rounded-xl px-3 py-2 ${you ? 'bg-surface-2 ring-1 ring-accent' : ''}`}>
              <span className={`h-2.5 w-2.5 rounded-full ${rankBg[r.token]}`} aria-hidden />
              <span className={`w-24 font-semibold ${rankText[r.token]}`}>{r.name}</span>
              <span className="font-mono text-xs text-text-muted">{Number.isFinite(r.min) ? `${r.min}+` : 'below 1100'}</span>
              {you && <span className="ml-auto text-xs font-medium text-accent">You · Blitz {rating}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function TopPlayers() {
  const board = useQuery({ queryKey: ['board', Format.BLITZ, Board.GLOBAL, ''], queryFn: () => profiles.getLeaderboard({ format: Format.BLITZ, board: Board.GLOBAL, clanId: '' }) });
  const top = (board.data?.entries ?? []).slice(0, 6);
  return (
    <div className="flex flex-col gap-4 rounded-3xl border border-border bg-surface p-6">
      <div className="flex items-baseline justify-between">
        <h3 className="font-semibold">Top Blitz players</h3>
        <Link to="/leaderboard" className="text-sm text-accent hover:underline">
          Full leaderboard →
        </Link>
      </div>
      {top.length === 0 ? (
        <p className="text-sm text-text-muted">{board.isLoading ? 'Loading…' : 'No rated games yet. Win one to take the top spot.'}</p>
      ) : (
        <ol className="flex flex-col">
          {top.map((e) => {
            const r = rankOf(e.rating);
            return (
              <li key={e.player?.playerId} className="flex items-center gap-3 border-b border-border py-2.5 text-sm last:border-0">
                <Num className={`w-7 ${e.rank <= 3 ? 'text-accent' : 'text-text-muted'}`}>#{e.rank}</Num>
                <span className="min-w-0 flex-1">
                  <PlayerLink player={e.player} clan />
                </span>
                <span className={`text-xs font-semibold ${rankText[r.token]}`}>{r.name}</span>
                <Num className={rankText[r.token]}>{e.rating}</Num>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

const RIVALS = [
  { tier: AiTier.STAFF, name: 'Gemini Staff', icon: '✦', rating: '1700', blurb: 'Thinks hard about load, chaos and budget.' },
  { tier: AiTier.JUNIOR, name: 'Gemini Junior', icon: '✧', rating: '1200', blurb: 'Quick and simple, may skip resilience.' },
  { tier: AiTier.UNSPECIFIED, name: 'A player', icon: '◉', rating: 'near you', blurb: 'Another player near your rating.' },
];

const FORMATS = [
  {
    format: Format.BLITZ,
    minutes: 10,
    style: 'free canvas',
    icon: ComponentKind.LOAD_BALANCER,
    blurb: 'Wire your own architecture: fork the path, add queues and replicas, set resilience. The full game.',
  },
  {
    format: Format.QUICK_BUILD,
    minutes: 3,
    style: 'pick the parts',
    icon: ComponentKind.CACHE,
    blurb: 'Choose an edge, app servers, a cache and a database within budget. Fast and touch-friendly.',
  },
];

const AI = [
  { icon: '✦', title: 'Gemini opponents', body: 'Staff and Junior bots design their own system for the same scenario while you build yours.' },
  { icon: '✓', title: 'Coach with proof', body: 'Explains why you lost and suggests only fixes the simulator verified on your seed.' },
  { icon: '⚡', title: 'Chaos Master', body: 'An agent that calls the simulator to find the outage that hurts your design most.' },
  { icon: '✎', title: 'Sketch to design', body: 'Photograph a whiteboard or napkin and Gemini turns it into parts on the canvas.' },
  { icon: '🎙', title: 'Voice defence', body: 'Explain your design aloud like an interview and get feedback and a follow-up.' },
  { icon: '🍌', title: 'Share cards', body: 'Nano Banana draws a card of your match with the real scores on it.' },
];
