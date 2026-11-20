// A ranked result: the pipeline status while it simulates, then the showdown
// against the ghost, the rating change, the review, and both designs replaying
// side by side on one timeline.
import {
  Format,
  Outcome,
  SubmissionStatus,
  chaosLabel,
  describeReview,
  formatLabel,
  fromDesign,
  nodeName,
  outcomeLabel,
  place,
  rankOf,
  tipText,
  unratedText,
  type Design,
  type SimResult,
  type Submission,
} from '@arena/core';
import { activeEvents, buildReplay, dropSeries, frameAt, peakLinkLoad, type Replay } from '@arena/replay';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { DesignCanvas } from '@/canvas/design-canvas';
import { CoachPanel, RedTeamPanel } from '@/components/ai-panels';
import { ShareCardPanel, VoiceDefencePanel } from '@/components/studio-panels';
import { RankBadge } from '@/components/opponent';
import { Button, Num } from '@/components/ui';
import { matches, previews } from '@/lib/api';
import { rankText } from '@/lib/rank';
import { builderRoute } from '@/lib/routes';
import { settleScore } from '@/lib/session';

const TICK_MS = 120;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const STEPS = [
  { status: SubmissionStatus.QUEUED, label: 'Queued' },
  { status: SubmissionStatus.SIMULATING, label: 'Simulating' },
  { status: SubmissionStatus.SCORED, label: 'Scored' },
];

/** One side of the replay: a design's canvas at the shared tick. */
function ReplayPane({ title, design, replay, tick }: { title: ReactNode; design: Design; replay: Replay; tick: number }) {
  const graph = useMemo(() => place(fromDesign(design)), [design]);
  const peak = useMemo(() => peakLinkLoad(replay), [replay]);
  const frame = frameAt(replay, tick);
  const active = activeEvents(replay, tick);
  const chaosIds = new Set(active.flatMap((e) => (e.targetId ? [e.targetId] : [])));
  const failed = replay.failure && replay.failure.tick <= tick;
  return (
    <div className="flex min-h-[420px] flex-1 flex-col">
      <div className="flex items-baseline justify-between gap-2 px-4 py-2 text-sm">
        <span className="font-semibold">{title}</span>
        <span className="text-text-muted">
          {failed ? <span className="text-fail">✕ Failing</span> : <span className="text-ok">● Holding</span>} · dropped{' '}
          <Num className="text-text">{frame?.dropped ?? 0}</Num> · <Num className="text-text">{frame?.avgLatencyMs ?? 0}ms</Num>
        </span>
      </div>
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
    </div>
  );
}

function ShowdownCard({ sub, result, format }: { sub: Submission; result: SimResult; format?: Format }) {
  const sd = sub.showdown;
  const mine = result.summary?.score ?? 0;
  if (!sd?.opponent) {
    return <div className="rounded-2xl border border-border bg-surface p-4 text-sm text-text-muted">{unratedText[sub.unrated] ?? 'Practice match.'}</div>;
  }
  const theirs = sd.opponentResult?.summary?.score ?? 0;
  const tone = sd.outcome === Outcome.WIN ? 'text-ok' : sd.outcome === Outcome.LOSS ? 'text-fail' : 'text-text';
  const symbol = sd.outcome === Outcome.WIN ? '▲' : sd.outcome === Outcome.LOSS ? '▼' : '=';
  const rc = sd.rating;
  const delta = rc ? rc.after - rc.before : 0;
  const promoted = rc && rankOf(rc.after).token !== rankOf(rc.before).token;
  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className={`text-2xl font-semibold ${tone}`}>
        {symbol} {outcomeLabel[sd.outcome] ?? 'Scored'}
      </div>
      <div className="text-sm text-text-muted">
        vs {sd.opponent.name} <RankBadge rating={sd.opponent.rating} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-xl bg-surface-2 p-2">
          <div className="text-xs text-text-muted">You</div>
          <Num className={`text-3xl ${mine >= theirs ? 'text-text' : 'text-text-muted'}`}>{mine}</Num>
        </div>
        <div className="rounded-xl bg-surface-2 p-2">
          <div className="text-xs text-text-muted">{sd.opponent.name}</div>
          <Num className={`text-3xl ${theirs > mine ? 'text-text' : 'text-text-muted'}`}>{theirs}</Num>
        </div>
      </div>
      {rc ? (
        <div className="mt-3 flex items-baseline justify-between text-sm">
          <span className="text-text-muted">{format !== undefined ? `${formatLabel[format] ?? ''} rating` : 'Rating'}</span>
          <span>
            <Num className="text-text-muted">{rc.before}</Num> → <Num className={rankText[rankOf(rc.after).token]}>{rc.after}</Num>{' '}
            <Num className={delta > 0 ? 'text-ok' : delta < 0 ? 'text-fail' : 'text-text-muted'}>
              ({delta > 0 ? '+' : ''}
              {delta})
            </Num>
          </span>
        </div>
      ) : (
        <p className="mt-3 text-sm text-text-muted">{unratedText[sub.unrated] ?? 'Not rated.'}</p>
      )}
      {promoted && <p className={`mt-1 text-sm font-semibold ${rankText[rankOf(rc.after).token]}`}>Now {rankOf(rc.after).name}</p>}
      {sd.opponent.aiNotes && (
        <div className="mt-3 rounded-xl border border-accent p-3 text-sm">
          <div className="font-semibold text-accent">✦ {sd.opponent.name}&apos;s plan</div>
          <p className="text-text-muted">{sd.opponent.aiNotes}</p>
          <p className="mt-1 text-xs text-text-muted">Gemini designed this; the simulator scored it, same seed as yours.</p>
        </div>
      )}
    </div>
  );
}

export function ResultPage({ id }: { id: string }) {
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['submission', id],
    queryFn: async () => (await matches.getSubmission({ id })).submission,
    refetchInterval: (query) => {
      const s = query.state.data?.status;
      return s === SubmissionStatus.SCORED || s === SubmissionStatus.FAILED ? false : 700;
    },
  });
  const sub = q.data;
  // The match says which format this was, for the rematch and the rating label.
  const match = useQuery({
    queryKey: ['match', sub?.matchId],
    enabled: !!sub?.matchId,
    queryFn: async () => (await matches.getMatch({ id: sub!.matchId })).match,
  });
  const format = match.data?.format;
  const result = sub?.result;
  const design = sub?.design;
  const sd = sub?.showdown;
  // A verified fix or the Chaos Master's attack can take over your side of the replay.
  const [override, setOverride] = useState<{ result: SimResult; design: Design; title: string; banner: string }>();
  const shownDesign = override?.design ?? design;
  const replay = useMemo(() => {
    const r = override?.result ?? result;
    return r ? buildReplay(r, override?.design ?? design) : undefined;
  }, [override, result, design]);
  const show = (o: typeof override) => {
    setOverride(o);
    setTick(0);
    setPlaying(true);
  };
  const ghostReplay = useMemo(() => (sd?.opponentResult ? buildReplay(sd.opponentResult, sd.opponentDesign) : undefined), [sd]);
  const drops = useMemo(() => (replay ? dropSeries(replay) : []), [replay]);
  const [tick, setTick] = useState(0);
  // Undefined until the player presses play or pause: the replay then plays on
  // its own, unless they asked for reduced motion.
  const [chosen, setPlaying] = useState<boolean>();
  const [starting, setStarting] = useState(false);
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
  const s = result?.summary;
  const review = result?.review;

  async function nextMatch() {
    setStarting(true);
    try {
      const f = format ?? Format.BLITZ;
      // A rematch keeps the same kind of opponent: the same Gemini tier, or a ghost.
      const r = await matches.createMatch({ format: f, aiTier: match.data?.opponent?.aiTier });
      if (r.match) await navigate({ to: builderRoute(f), params: { id: r.match.id } });
    } finally {
      setStarting(false);
    }
  }

  const jump = (t: number) => {
    setPlaying(false);
    setTick(t);
  };

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 p-4">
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
      {!result && !q.error && sub?.status !== SubmissionStatus.FAILED && (
        <p className="text-sm text-text-muted">Running your design and your opponent&apos;s on the server…</p>
      )}

      {sub && s && review && replay && design && (
        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          <section className="flex flex-col gap-3">
            <ShowdownCard sub={sub} result={result} format={format} />
            <div className="rounded-2xl border border-border bg-surface p-4">
              <div className="text-xs text-text-muted">Your score</div>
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
            <CoachPanel
              submissionId={sub.id}
              onWatch={async (fix) => {
                if (!fix.design || !match.data?.scenario) return;
                const r = await previews.preview({ seed: match.data.seed, scenario: match.data.scenario, design: fix.design });
                if (r.result) show({ result: r.result, design: fix.design, title: `You + fix: ${fix.title}`, banner: `✓ ${fix.title}: ${fix.scoreBefore} → ${fix.scoreAfter}, verified on your seed` });
              }}
            />
            <RedTeamPanel
              submissionId={sub.id}
              design={design}
              onAttack={(r) =>
                r.result &&
                show({
                  result: r.result,
                  design,
                  title: 'You vs the Chaos Master',
                  banner: `⚡ Chaos Master added one more ${(r.winner ? chaosLabel[r.winner.kind] : undefined) ?? 'chaos event'}: ${r.baselineScore} → ${r.winner?.score ?? 0}`,
                })
              }
            />
            <VoiceDefencePanel submissionId={sub.id} />
            <ShareCardPanel submissionId={sub.id} />
            <Button className="w-full" onClick={nextMatch} disabled={starting || format === undefined}>
              {starting ? 'Finding an opponent…' : 'Next match'}
            </Button>
            <Link to={builderRoute(format)} params={{ id: sub.matchId }} disabled={format === undefined}>
              <Button variant="secondary" className="w-full">
                Practise this match again
              </Button>
            </Link>
          </section>

          <section className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="flex items-baseline justify-between px-4 py-2 text-sm">
              <span>
                Tick <Num>{tick}</Num>/{last}
              </span>
              <span className="text-text-muted">
                Offered <Num className="text-text">{frame?.offered ?? 0}</Num> requests/s to both
              </span>
            </div>
            {override && (
              <div className="flex items-baseline justify-between gap-2 border-y border-accent bg-surface-2 px-4 py-2 text-sm">
                <span className="font-semibold">{override.banner}</span>
                <button type="button" className="text-xs text-text-muted underline hover:text-text" onClick={() => show(undefined)}>
                  Back to your run
                </button>
              </div>
            )}
            {active.length > 0 && (
              <div aria-live="polite" className="px-4 text-sm font-semibold text-warn">
                ⚡ {active.map((e) => `${chaosLabel[e.kind] ?? 'Chaos'}${e.targetId ? ` on your ${nodeName(e.targetId).toLowerCase()}` : ''}`).join(' · ')}
              </div>
            )}
            <div className="flex flex-1 flex-col divide-border lg:flex-row lg:divide-x">
              <ReplayPane title={override?.title ?? 'You'} design={shownDesign ?? design} replay={replay} tick={tick} />
              {ghostReplay && sd?.opponentDesign && <ReplayPane title={sd.opponent?.name ?? 'Opponent'} design={sd.opponentDesign} replay={ghostReplay} tick={tick} />}
            </div>
            <div className="flex flex-col gap-2 border-t border-border p-3">
              <div className="flex h-8 items-end gap-px">
                {drops.map((d, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Jump to tick ${i}`}
                    onClick={() => jump(i)}
                    className={`flex h-8 flex-1 items-end ${i === tick ? 'bg-surface-2' : ''}`}>
                    <span className={`w-full ${replay.failure?.tick === i ? 'bg-fail' : d > 0 ? 'bg-warn' : 'bg-flow'}`} style={{ height: `${Math.max(d * 100, 8)}%` }} />
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    if (!playing && tick >= last) setTick(0);
                    setPlaying(!playing);
                  }}>
                  {playing ? 'Pause' : tick >= last ? 'Replay' : 'Play'}
                </Button>
                {replay.failure && (
                  <Button variant="secondary" onClick={() => jump(replay.failure!.tick)}>
                    Your failure moment
                  </Button>
                )}
                {ghostReplay?.failure && (
                  <Button variant="secondary" onClick={() => jump(ghostReplay.failure!.tick)}>
                    Their failure moment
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
