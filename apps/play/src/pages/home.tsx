import { AiTier, ComponentKind, Format, ShowdownPhase, countdownText, formatLabel, nextChange, phaseAt, phaseLabel, streakText } from '@arena/core';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';

import { HeroDiagram } from '@/components/hero-diagram';
import { RankBadge } from '@/components/opponent';
import { PartIcon } from '@/components/part-icon';
import { Button, Num } from '@/components/ui';
import { daily, matches } from '@/lib/api';
import { builderRoute } from '@/lib/routes';
import { useShowdown, useShowdownClock } from '@/lib/showdown';

export function HomePage() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<Format>();
  const [error, setError] = useState<{ format: Format; text: string }>();
  const ratings = useQuery({ queryKey: ['ratings'], queryFn: async () => (await matches.getRatings({})).ratings });
  const streak = useQuery({ queryKey: ['streak'], queryFn: () => daily.getStreak({}) });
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
  const rivalName = RIVALS.find((r) => r.tier === rival)?.name ?? 'a ghost';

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
  const playLabel = (format: Format) =>
    busy === format ? (rival === AiTier.UNSPECIFIED ? 'Finding an opponent…' : 'Calling Gemini…') : `Play ${formatLabel[format] ?? 'a match'} vs ${rivalName}`;

  return (
    <main className="mx-auto flex max-w-[1400px] flex-col gap-14 px-4 pb-16 pt-8 lg:px-8 lg:pt-14">
      {/* Hero: what this is, one click to play, and a live-looking match beside it. */}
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
              {busy === Format.BLITZ ? playLabel(Format.BLITZ) : `▶ Play Blitz vs ${rivalName}`}
            </Button>
            <Link to="/daily">
              <Button variant="secondary" className="h-12 w-full px-6 text-base">
                🔥 Today's outage
              </Button>
            </Link>
          </div>
          {error?.format === Format.BLITZ && (
            <p aria-live="polite" className="text-sm text-fail">
              ✕ Could not reach the server: {error.text}
            </p>
          )}
          <dl className="grid max-w-xl grid-cols-3 gap-3">
            {FORMATS.map((f) => {
              const r = ratings.data?.find((x) => x.format === f.format);
              return (
                <div key={f.format} className="rounded-xl border border-border bg-surface px-3 py-2.5">
                  <dt className="text-xs text-text-muted">{formatLabel[f.format]}</dt>
                  <dd className="text-sm">{r ? <RankBadge rating={r.rating} /> : <Num className="text-text-muted">—</Num>}</dd>
                </div>
              );
            })}
            <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
              <dt className="text-xs text-text-muted">Outage streak</dt>
              <dd className="text-sm font-semibold text-warn">
                🔥 <Num>{streak.data?.streak?.current ?? 0}</Num> {streak.data?.streak?.current === 1 ? 'day' : 'days'}
              </dd>
            </div>
          </dl>
        </div>
        <div className="px-2 py-6 sm:px-6">
          <HeroDiagram />
        </div>
      </section>

      {/* Play: pick a rival, then a format. Events on the side. */}
      <section aria-labelledby="play-heading" className="grid gap-6 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-8">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 id="play-heading" className="text-2xl font-semibold tracking-tight">
                Start a match
              </h2>
              <p className="text-sm text-text-muted">Pick who you face, then how long you get.</p>
            </div>
          </div>

          <div role="radiogroup" aria-label="Your opponent" className="grid gap-3 sm:grid-cols-3">
            {RIVALS.map((r) => {
              const on = r.tier === rival;
              return (
                <button
                  key={r.tier}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => pickRival(r.tier)}
                  className={`relative flex items-center gap-3 rounded-2xl border p-3 text-left transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none sm:flex-col sm:items-start sm:gap-2 sm:p-4 ${
                    on ? 'border-accent bg-accent/10' : 'border-border bg-surface hover:border-accent/60'
                  }`}>
                  <span className={`absolute right-3 top-3 text-xs font-medium sm:right-4 sm:top-4 ${on ? 'text-accent' : 'text-text-muted'}`}>{on ? '✓ Selected' : r.rating}</span>
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg ${r.tier === AiTier.UNSPECIFIED ? 'bg-surface-2 text-text-muted' : 'bg-accent/20 text-accent'}`}
                    aria-hidden>
                    {r.icon}
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className="text-base font-semibold">{r.name}</span>
                    <span className="text-xs leading-relaxed text-text-muted">{r.blurb}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {FORMATS.map((f) => {
              const rating = ratings.data?.find((r) => r.format === f.format);
              return (
                <article key={f.format} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 transition-colors duration-fast hover:border-accent/60">
                  <div className="flex items-start justify-between gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-surface-2 text-flow">
                      <PartIcon kind={f.icon} size={22} />
                    </span>
                    <span className="rounded-full border border-border px-2.5 py-0.5 text-xs text-text-muted">
                      ⏱ <Num className="text-text">{f.minutes}</Num> min · ranked
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <h3 className="text-xl font-semibold">{formatLabel[f.format]}</h3>
                    <p className="text-sm leading-relaxed text-text-muted">{f.blurb}</p>
                  </div>
                  <div className="mt-auto flex items-center justify-between text-sm">
                    {rating ? <RankBadge rating={rating.rating} /> : <span className="text-text-muted">Unrated</span>}
                    <span className="text-xs text-text-muted">{rating && rating.games > 0 ? `${rating.games} rated games` : 'No games yet'}</span>
                  </div>
                  <Button onClick={() => play(f.format)} disabled={busy !== undefined} className="h-11">
                    {playLabel(f.format)}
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

        <aside className="flex flex-col gap-4 lg:col-span-4 lg:pt-[4.25rem]">
          <EventCard
            tone="accent"
            kicker={<span className="text-warn">🔥 {streakText(streak.data?.streak)}</span>}
            title="Daily Outage"
            body={
              streak.data?.playedToday
                ? "✓ Today's outage is done. A new one arrives at midnight, India time."
                : "Two minutes to find where today's outage started and why, then one change to fix it."
            }>
            <Link to="/daily">
              <Button variant={streak.data?.playedToday ? 'secondary' : 'primary'} className="h-10 w-full">
                {streak.data?.playedToday ? "See today's result" : "Play today's outage"}
              </Button>
            </Link>
          </EventCard>
          {sd && (
            <EventCard
              tone={sdLive ? 'warn' : 'plain'}
              kicker={sdPhase !== undefined && <span className={sdLive ? 'text-warn' : 'text-text-muted'}>{sdLive ? '⚡ ' : ''}{phaseLabel[sdPhase]}</span>}
              title="Weekly Showdown"
              body={
                <>
                  <span className="font-medium text-text">
                    #{sd.number} {sd.title}.
                  </span>{' '}
                  Three scenarios, 45 minutes to build, 15 to hack each other. Sundays at 8 pm, India time.
                  {sdNext && (
                    <>
                      {' '}
                      {sdNext.label} <Num className="text-text">{countdownText(sdNext.at - now)}</Num>.
                    </>
                  )}
                </>
              }>
              <Link to="/showdown">
                <Button variant={sdLive ? 'primary' : 'secondary'} className="h-10 w-full">
                  {sdLive ? 'Join the showdown' : sdPhase === ShowdownPhase.FINISHED ? 'See the final standings' : 'See what it is'}
                </Button>
              </Link>
            </EventCard>
          )}
          <Link
            to="/leaderboard"
            className="flex items-center justify-between rounded-2xl border border-border bg-surface p-4 text-sm transition-colors duration-fast hover:border-accent/60 focus-visible:shadow-glow focus-visible:outline-none">
            <span>
              <span className="block font-semibold">Leaderboards</span>
              <span className="text-text-muted">Global, your clan and your friends</span>
            </span>
            <span className="text-text-muted" aria-hidden>
              →
            </span>
          </Link>
        </aside>
      </section>

      {/* How Gemini plays a part, and where it does not. */}
      <section aria-labelledby="ai-heading" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 id="ai-heading" className="text-2xl font-semibold tracking-tight">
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
        <span>Built with Gemini on Vertex AI and Google Cloud Run</span>
      </footer>
    </main>
  );
}

function EventCard({ tone, kicker, title, body, children }: { tone: 'accent' | 'warn' | 'plain'; kicker: ReactNode; title: string; body: ReactNode; children: ReactNode }) {
  const border = { accent: 'border-accent/60', warn: 'border-warn', plain: 'border-border' }[tone];
  return (
    <section className={`flex flex-col gap-3 rounded-2xl border bg-surface p-5 ${border}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-lg font-semibold">{title}</h3>
        <span className="text-sm font-medium">{kicker}</span>
      </div>
      <p className="text-sm leading-relaxed text-text-muted">{body}</p>
      {children}
    </section>
  );
}

const RIVALS = [
  { tier: AiTier.STAFF, name: 'Gemini Staff', icon: '✦', rating: '1700', blurb: 'Thinks hard about load, chaos and budget.' },
  { tier: AiTier.JUNIOR, name: 'Gemini Junior', icon: '✧', rating: '1200', blurb: 'Quick and simple, may skip resilience.' },
  { tier: AiTier.UNSPECIFIED, name: 'A ghost', icon: '◌', rating: 'Near you', blurb: 'A recorded player near your rating.' },
];

const FORMATS = [
  {
    format: Format.BLITZ,
    minutes: 10,
    icon: ComponentKind.LOAD_BALANCER,
    blurb: 'Wire your own architecture on a free canvas, then both designs face the same traffic and chaos. Win to climb.',
  },
  {
    format: Format.QUICK_BUILD,
    minutes: 3,
    icon: ComponentKind.CACHE,
    blurb: 'Pick an edge, app servers, a cache and a database within budget, then survive the same traffic and chaos.',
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
