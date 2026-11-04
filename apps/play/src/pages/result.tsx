// A ranked result: the pipeline status while it simulates, then the score, the
// review and the replay on the player's own canvas.
import { SubmissionStatus, chaosLabel, describeReview, fromDesign, nodeName, place, tipText } from '@arena/core';
import { activeEvents, buildReplay, dropSeries, frameAt, peakLinkLoad } from '@arena/replay';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';

import { DesignCanvas } from '@/canvas/design-canvas';
import { Button, Num } from '@/components/ui';
import { matches } from '@/lib/api';
import { settleScore } from '@/lib/session';

const TICK_MS = 120;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const STEPS = [
  { status: SubmissionStatus.QUEUED, label: 'Queued' },
  { status: SubmissionStatus.SIMULATING, label: 'Simulating' },
  { status: SubmissionStatus.SCORED, label: 'Scored' },
];

export function ResultPage({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['submission', id],
    queryFn: async () => (await matches.getSubmission({ id })).submission,
    refetchInterval: (query) => {
      const s = query.state.data?.status;
      return s === SubmissionStatus.SCORED || s === SubmissionStatus.FAILED ? false : 700;
    },
  });
  const sub = q.data;
  const result = sub?.result;
  const design = sub?.design;
  const replay = useMemo(() => (result ? buildReplay(result, design) : undefined), [result, design]);
  const graph = useMemo(() => (design ? place(fromDesign(design)) : undefined), [design]);
  const peak = useMemo(() => (replay ? peakLinkLoad(replay) : 0), [replay]);
  const drops = useMemo(() => (replay ? dropSeries(replay) : []), [replay]);
  const [tick, setTick] = useState(0);
  // Undefined until the player presses play or pause: the replay then plays on
  // its own, unless they asked for reduced motion.
  const [chosen, setPlaying] = useState<boolean>();
  const last = replay ? replay.frames.length - 1 : 0;
  const playing = (chosen ?? !reducedMotion()) && !!replay && tick < last;
  const before = sub && result?.summary ? settleScore(sub.id, sub.matchId, result.summary.score) : undefined;

  useEffect(() => {
    if (!playing) return;
    const h = setInterval(() => setTick((t) => Math.min(t + 1, last)), TICK_MS);
    return () => clearInterval(h);
  }, [playing, last]);

  const frame = replay ? frameAt(replay, tick) : undefined;
  const active = replay ? activeEvents(replay, tick) : [];
  const chaosIds = new Set(active.flatMap((e) => (e.targetId ? [e.targetId] : [])));
  const s = result?.summary;
  const review = result?.review;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
      <header className="flex items-center gap-4">
        <Link to="/" className="text-sm text-text-muted hover:text-text">
          ← Arena
        </Link>
        <h1 className="text-lg font-semibold">Result</h1>
        <ol className="ml-auto flex gap-2 text-xs">
          {STEPS.map((step) => {
            const done = (sub?.status ?? 0) >= step.status && sub?.status !== SubmissionStatus.FAILED;
            return (
              <li key={step.label} className={`rounded-full border px-2.5 py-0.5 ${done ? 'border-ok text-ok' : 'border-border text-text-muted'}`}>
                {done ? '✓' : '○'} {step.label}
              </li>
            );
          })}
        </ol>
      </header>

      {q.error && <p className="text-sm text-fail">✕ {String(q.error)}</p>}
      {sub?.status === SubmissionStatus.FAILED && <p className="text-sm text-fail">✕ The run failed: {sub.error}</p>}
      {!result && !q.error && sub?.status !== SubmissionStatus.FAILED && <p className="text-sm text-text-muted">Running your design on the server…</p>}

      {sub && s && review && replay && graph && (
        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          <section className="flex flex-col gap-3">
            <div className="rounded-2xl border border-border bg-surface p-4">
              <div className="text-xs text-text-muted">Score</div>
              <Num className="text-4xl">{s.score}</Num>
              {before !== undefined && (
                <div className={`text-sm ${s.score > before ? 'text-ok' : 'text-text-muted'}`}>
                  {s.score > before ? `▲ ${s.score - before} on your best` : `Best so far ${before}`}
                </div>
              )}
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs text-text-muted">
                <div>
                  Reliability <Num className="block text-sm text-text">{s.reliabilityPoints}/700</Num>
                </div>
                <div>
                  Latency <Num className="block text-sm text-text">{s.latencyPoints}/200</Num>
                </div>
                <div>
                  Efficiency <Num className="block text-sm text-text">{s.efficiencyPoints}/100</Num>
                </div>
              </div>
            </div>
            {[review.headline, ...review.decisions].flatMap((item, i) => {
              if (!item) return [];
              const line = describeReview(item);
              const tone = line.tone === 'good' ? 'text-ok' : line.tone === 'bad' ? 'text-fail' : 'text-text';
              return [
                <div key={i} className="rounded-xl bg-surface-2 p-3">
                  <div className={`text-sm font-semibold ${tone}`}>
                    {line.symbol} {line.title}
                  </div>
                  <p className="text-sm text-text-muted">{line.body}</p>
                </div>,
              ];
            })}
            <div className="rounded-xl border border-accent p-3 text-sm font-medium">Try this: {tipText(review.tip)}</div>
            <Link to="/blitz/$id" params={{ id: sub.matchId }}>
              <Button className="w-full">Try this match again</Button>
            </Link>
          </section>

          <section className="flex min-h-[560px] flex-col overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="flex items-baseline justify-between px-4 py-2 text-sm">
              <span>
                Tick <Num>{tick}</Num>/{last}
              </span>
              <span className="text-text-muted">
                Offered <Num className="text-text">{frame?.offered ?? 0}</Num> · dropped <Num className="text-text">{frame?.dropped ?? 0}</Num> · latency{' '}
                <Num className="text-text">{frame?.avgLatencyMs ?? 0}ms</Num>
              </span>
            </div>
            {active.length > 0 && (
              <div aria-live="polite" className="px-4 text-sm font-semibold text-warn">
                ⚡ {active.map((e) => `${chaosLabel[e.kind] ?? 'Chaos'}${e.targetId ? ` on ${nodeName(e.targetId).toLowerCase()}` : ''}`).join(' · ')}
              </div>
            )}
            <div className="relative flex-1">
              <ReactFlowProvider>
                <DesignCanvas
                  graph={graph}
                  frame={frame}
                  peak={peak}
                  chaosIds={chaosIds}
                  failureId={replay.failure?.tick === tick ? replay.failure.nodeId : undefined}
                />
              </ReactFlowProvider>
            </div>
            <div className="flex flex-col gap-2 border-t border-border p-3">
              <div className="flex h-8 items-end gap-px">
                {drops.map((d, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Jump to tick ${i}`}
                    onClick={() => {
                      setPlaying(false);
                      setTick(i);
                    }}
                    className={`flex h-8 flex-1 items-end ${i === tick ? 'bg-surface-2' : ''}`}>
                    <span className={`w-full ${replay.failure?.tick === i ? 'bg-fail' : d > 0 ? 'bg-warn' : 'bg-flow'}`} style={{ height: `${Math.max(d * 100, 8)}%` }} />
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    if (!playing && tick >= last) setTick(0);
                    setPlaying(!playing);
                  }}>
                  {playing ? 'Pause' : tick >= last ? 'Replay' : 'Play'}
                </Button>
                {replay.failure && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setPlaying(false);
                      setTick(replay.failure!.tick);
                    }}>
                    Failure moment
                  </Button>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
