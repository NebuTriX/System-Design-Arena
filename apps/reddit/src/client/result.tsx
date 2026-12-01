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
      <div className="mt-1 flex justify-between text-[10px] text-text-muted">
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
    <div className="flex items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2">
      <span className="text-lg tracking-widest" aria-label={`Attempts: ${scores.join(', ')}`}>
        {squares}
      </span>
      <span className="flex-1 text-xs text-text-muted">{state === 'done' ? '✓ Posted to the comments' : state === 'idle' || state === 'busy' ? 'Show the thread how you did. No spoilers.' : `✕ ${state}`}</span>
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
  const newBest = earlier.length > 0 && score > Math.max(...earlier);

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
        <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
          <div className="rounded-lg bg-surface-2 px-2 py-1.5">
            <p className="text-text-muted">Reliability</p>
            <Num>{s?.reliabilityPoints ?? 0}</Num>
          </div>
          <div className="rounded-lg bg-surface-2 px-2 py-1.5">
            <p className="text-text-muted">Speed</p>
            <Num>{s?.latencyPoints ?? 0}</Num>
          </div>
          <div className="rounded-lg bg-surface-2 px-2 py-1.5">
            <p className="text-text-muted">Thrift</p>
            <Num>{s?.efficiencyPoints ?? 0}</Num>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between rounded-xl bg-surface-2 px-3 py-2 text-sm">
        <span>
          {(run.stats?.players ?? 0) > 1 ? (
            <>
              Beats <Num>{run.beatsPct}%</Num> of today’s players
            </>
          ) : (
            held ? 'First to hold today’s line' : 'First to play today'
          )}
        </span>
        <span className="text-text-muted">
          rank <Num className="text-text">#{run.me?.rank}</Num> of <Num>{run.stats?.players}</Num>
        </span>
      </div>

      <Milestone run={run} />

      <Share scores={run.me?.runs.map((r) => r.score) ?? [score]} />

      {run.stats ? <Spread stats={run.stats} mine={run.me?.bestScore ?? score} /> : null}

      <ul className="flex flex-col gap-2">
        {lines.map((l, i) => (
          <li key={i} className="rounded-xl border border-border bg-surface px-3 py-2">
            <p className={`text-sm font-semibold ${l.tone === 'good' ? 'text-ok' : l.tone === 'bad' ? 'text-fail' : 'text-text'}`}>
              {l.symbol} {l.title}
            </p>
            <p className="text-sm text-text-muted">{l.body}</p>
          </li>
        ))}
        {review?.tip ? <li className="px-1 text-sm text-text-muted">Next time: {tipText(review.tip)}</li> : null}
      </ul>

      {par > 0 ? (
        <div className="rounded-xl border border-accent/60 bg-surface px-3 py-2 text-sm">
          Today’s par is <Num className="text-accent">{par}</Num>. Your best: <Num>{run.me?.bestScore}</Num>
          {run.me && run.me.bestScore >= par ? ' — you found it.' : ` — ${par - (run.me?.bestScore ?? 0)} to go.`}
        </div>
      ) : (
        <p className="text-center text-xs text-text-muted">
          <Num>{attemptsMax - used}</Num> {attemptsMax - used === 1 ? 'attempt' : 'attempts'} left today. Par is revealed after your last.
        </p>
      )}
    </section>
  );
}
