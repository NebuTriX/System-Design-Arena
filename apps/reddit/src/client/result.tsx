// The result card: score, why, where it ranks today, and what to do next.
import { useEffect, useState } from 'react';
import { describeReview, tipText, type HoldRunResponse, type HoldStats } from '@arena/core';
import { ApiError, postShare } from './api';
import { Milestone } from './extras';
import { Button, Num } from './ui';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(() => (reducedMotion() ? to : 0));
  useEffect(() => {
    if (reducedMotion()) return setN(to);
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / 700);
      setN(Math.round(to * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <Num>{n}</Num>;
}

export function Spread({ stats, mine }: { stats: HoldStats; mine: number }) {
  const max = Math.max(1, ...stats.histogram);
  const myBucket = Math.min(9, Math.floor(mine / 100));
  return (
    <div role="img" aria-label={`Today's scores from ${stats.players} players; yours is in the ${myBucket * 100} to ${myBucket * 100 + 99} band`}>
      <div className="flex h-12 items-end gap-1">
        {stats.histogram.map((c, i) => (
          <div key={i} className={`flex-1 rounded-t-sm ${i === myBucket ? 'bg-accent' : 'bg-surface-2'}`} style={{ height: `${6 + (c / max) * 42}px` }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-text-muted">
        <Num>0</Num>
        <Num>500</Num>
        <Num>1000</Num>
      </div>
    </div>
  );
}

/** Post the day as a comment, as the player, once a day. */
function Share({ scores }: { scores: number[] }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | string>('idle');
  const squares = scores.map((s) => (s >= 800 ? '🟢' : s >= 500 ? '🟡' : '🔴')).join('');
  const go = async () => {
    setState('busy');
    try {
      await postShare();
      setState('done');
    } catch (e) {
      setState(e instanceof ApiError && e.status === 429 ? 'done' : e instanceof Error ? e.message : 'Could not share.');
    }
  };
  return (
    <div className="flex items-center gap-3 px-1">
      <span className="text-lg tracking-widest" aria-label={`Attempts: ${scores.join(', ')}`}>
        {squares}
      </span>
      <span className="flex-1 text-xs text-text-muted">{state === 'done' ? '✓ Posted to the comments' : state === 'idle' || state === 'busy' ? 'Post your squares. No spoilers.' : `✕ ${state}`}</span>
      {state !== 'done' ? (
        <Button variant="secondary" className="!h-9 shrink-0" disabled={state === 'busy'} onClick={go}>
          {state === 'busy' ? 'Posting…' : 'Share'}
        </Button>
      ) : null}
    </div>
  );
}

export function Result({ run, attemptsMax }: { run: HoldRunResponse; attemptsMax: number }) {
  const s = run.result?.summary;
  const review = run.result?.review;
  const score = s?.score ?? 0;
  const held = !run.result?.failure;
  const used = run.me?.runs.length ?? 0;
  const par = run.stats?.par ?? 0;
  const lines = [review?.headline, ...(review?.decisions ?? [])].filter((x) => x !== undefined).map(describeReview);
  // Earlier runs today, to tell a new personal best from a repeat.
  const earlier = (run.me?.runs ?? []).slice(0, -1).map((r) => r.score);
  const practice = run.practice;
  const newBest = !practice && earlier.length > 0 && score > Math.max(...earlier);
  const players = run.stats?.players ?? 0;
  // Practice is measured against this run; a real day against the player's best.
  const best = practice ? score : (run.me?.bestScore ?? 0);

  return (
    <section aria-label="Result" className="flex flex-col gap-4">
      <div className={`rounded-2xl border bg-surface p-4 text-center ${held ? 'hero-glow-ok board-held border-ok' : 'border-border'}`}>
        <p className={`text-sm font-semibold ${held ? 'text-ok' : 'text-fail'}`}>{held ? '✓ It held' : '✕ It went down'}</p>
        <p className={`mt-1 text-5xl font-semibold ${held ? 'anim-pop' : ''}`}>
          <CountUp to={score} />
        </p>
        <p className="text-xs text-text-muted">out of 1000</p>
        {newBest ? (
          <p className="anim-rise mt-2 inline-block rounded-full border border-accent/60 px-2.5 py-0.5 text-xs font-semibold text-accent">
            ▲ New personal best, up <Num>{score - Math.max(...earlier)}</Num>
          </p>
        ) : null}
        <p className="mt-2 text-xs text-text-muted">
          Reliability <Num className="text-text">{s?.reliabilityPoints ?? 0}</Num> · Speed <Num className="text-text">{s?.latencyPoints ?? 0}</Num> · Thrift <Num className="text-text">{s?.efficiencyPoints ?? 0}</Num>
        </p>
        {/* Where it stands, inside the same card. */}
        {practice ? (
          <div className="mt-3 border-t border-border pt-3 text-left">
            <p className="mb-2 text-sm">
              {players > 0 ? (
                <>
                  Practice · would beat <Num>{run.beatsPct}%</Num> of that day’s <Num>{players}</Num> {players === 1 ? 'player' : 'players'}
                </>
              ) : (
                'Practice · nobody played that day'
              )}
            </p>
            {run.stats && players > 0 ? <Spread stats={run.stats} mine={score} /> : null}
          </div>
        ) : (
        <div className="mt-3 border-t border-border pt-3 text-left">
          <p className="mb-2 flex items-center justify-between text-sm">
            <span>
              {(run.stats?.players ?? 0) > 1 ? (
                <>
                  Beats <Num>{run.beatsPct}%</Num> of today’s players
                </>
              ) : held ? (
                'First to hold today’s line'
              ) : (
                'First to play today'
              )}
            </span>
            <span className="text-text-muted">
              rank <Num className="text-text">#{run.me?.rank}</Num> of <Num>{run.stats?.players}</Num>
            </span>
          </p>
          {run.stats && run.stats.players > 1 ? <Spread stats={run.stats} mine={run.me?.bestScore ?? score} /> : null}
        </div>
        )}
      </div>

      <Milestone run={run} />

      {/* Why: the headline and the decision that mattered most, then one tip. */}
      {lines.length ? (
        <div className="flex flex-col gap-2 px-1">
          {lines.slice(0, 2).map((l, i) => (
            <div key={i}>
              <p className={`text-sm font-semibold ${l.tone === 'good' ? 'text-ok' : l.tone === 'bad' ? 'text-fail' : 'text-text'}`}>
                {l.symbol} {l.title}
              </p>
              <p className="text-sm text-text-muted">{l.body}</p>
            </div>
          ))}
          {review?.tip ? <p className="text-sm text-text-muted">Next time: {tipText(review.tip)}</p> : null}
        </div>
      ) : null}

      <p className="px-1 text-xs text-text-muted">
        {par > 0 ? (
          <>
            Par <Num className="text-accent">{par}</Num> · {practice ? 'this run' : 'your best'} <Num className="text-text">{best}</Num>
            {best >= par ? ' — you found it.' : ` — ${par - best} to go.`}
          </>
        ) : (
          <>
            <Num>{attemptsMax - used}</Num> {attemptsMax - used === 1 ? 'attempt' : 'attempts'} left today. Par is revealed after your last.
          </>
        )}
      </p>

      {practice ? null : <Share scores={run.me?.runs.map((r) => r.score) ?? [score]} />}
    </section>
  );
}
