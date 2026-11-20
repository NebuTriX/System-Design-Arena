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
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { DesignCanvas } from '@/canvas/design-canvas';
import { CoachPanel, RedTeamPanel } from '@/components/ai-panels';
import { ShareCardDialog, VoiceDefencePanel } from '@/components/studio-panels';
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
    <div className="flex min-h-[360px] flex-1 flex-col lg:min-h-[480px]">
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

/** One line across the top: who won, both scores, the rating change and what to do next. */
function OutcomeBar({ sub, result, format, best, actions }: { sub: Submission; result: SimResult; format?: Format; best?: number; actions: ReactNode }) {
  const sd = sub.showdown;
  const s = result.summary;
  const mine = s?.score ?? 0;
  const theirs = sd?.opponentResult?.summary?.score ?? 0;
  const tone = sd?.outcome === Outcome.WIN ? 'text-ok' : sd?.outcome === Outcome.LOSS ? 'text-fail' : 'text-text';
  const symbol = sd?.outcome === Outcome.WIN ? '▲' : sd?.outcome === Outcome.LOSS ? '▼' : '=';
  const rc = sd?.rating;
  const delta = rc ? rc.after - rc.before : 0;
  const promoted = rc && rankOf(rc.after).token !== rankOf(rc.before).token;
  return (
    <section aria-label="Outcome" className="flex flex-wrap items-center gap-x-8 gap-y-4 rounded-2xl border border-border bg-surface px-5 py-4">
      <div className="flex flex-col">
        {sd?.opponent ? (
          <>
            <span className={`text-2xl font-semibold ${tone}`}>
              {symbol} {outcomeLabel[sd.outcome] ?? 'Scored'}
            </span>
            <span className="text-sm text-text-muted">
              vs {sd.opponent.name} <RankBadge rating={sd.opponent.rating} />
            </span>
          </>
        ) : (
          <>
            <span className="text-2xl font-semibold">Scored</span>
            <span className="text-sm text-text-muted">{unratedText[sub.unrated] ?? 'Practice match'}</span>
          </>
        )}
      </div>
      <div className="flex items-end gap-6">
        <div className="flex flex-col">
          <span className="text-xs text-text-muted">You</span>
          <Num className={`text-3xl font-semibold ${mine >= theirs ? 'text-text' : 'text-text-muted'}`}>{mine}</Num>
        </div>
        {sd?.opponent && (
          <div className="flex flex-col">
            <span className="text-xs text-text-muted">{sd.opponent.name}</span>
            <Num className={`text-3xl font-semibold ${theirs > mine ? 'text-text' : 'text-text-muted'}`}>{theirs}</Num>
          </div>
        )}
        {s && (
          <dl className="hidden gap-4 text-xs text-text-muted sm:flex">
            <div>
              <dt>Reliability</dt>
              <dd>
                <Num className="text-sm text-text">{s.reliabilityPoints}</Num>/700
              </dd>
            </div>
            <div>
              <dt>Latency</dt>
              <dd>
                <Num className="text-sm text-text">{s.latencyPoints}</Num>/200
              </dd>
            </div>
            <div>
              <dt>Efficiency</dt>
              <dd>
                <Num className="text-sm text-text">{s.efficiencyPoints}</Num>/100
              </dd>
            </div>
          </dl>
        )}
      </div>
      <div className="flex flex-col text-sm">
        {rc ? (
          <>
            <span className="text-xs text-text-muted">{format !== undefined ? `${formatLabel[format] ?? ''} rating` : 'Rating'}</span>
            <span>
              <Num className="text-text-muted">{rc.before}</Num> → <Num className={`font-semibold ${rankText[rankOf(rc.after).token]}`}>{rc.after}</Num>{' '}
              <Num className={delta > 0 ? 'text-ok' : delta < 0 ? 'text-fail' : 'text-text-muted'}>
                ({delta > 0 ? '+' : ''}
                {delta})
              </Num>
            </span>
            {promoted && <span className={`text-xs font-semibold ${rankText[rankOf(rc.after).token]}`}>Now {rankOf(rc.after).name}</span>}
          </>
        ) : (
          sd?.opponent && <span className="text-xs text-text-muted">{unratedText[sub.unrated] ?? 'Not rated'}</span>
        )}
        {best !== undefined && <span className={`text-xs ${mine > best ? 'text-ok' : 'text-text-muted'}`}>{mine > best ? `▲ ${mine - best} on your best` : `Best so far ${best}`}</span>}
      </div>
      <div className="grid w-full grid-cols-2 gap-2 sm:ml-auto sm:flex sm:w-auto [&>*:last-child]:col-span-2 [&_button]:w-full">{actions}</div>
    </section>
  );
}

type TabId = 'coach' | 'chaos' | 'defend' | 'plan';

/** The AI tools, one at a time. Panels stay mounted so a red-team run or an interview survives a tab switch. */
function InsightTabs({ tabs, children }: { tabs: { id: TabId; label: string }[]; children: (id: TabId) => ReactNode }) {
  const [current, setCurrent] = useState<TabId>(tabs[0].id);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (dir: number) => {
    const i = (tabs.findIndex((t) => t.id === current) + dir + tabs.length) % tabs.length;
    setCurrent(tabs[i].id);
    refs.current[tabs[i].id]?.focus();
  };
  return (
    <aside aria-label="Insights" className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)]">
      <div
        role="tablist"
        aria-label="Insights"
        className="flex shrink-0 overflow-x-auto border-b border-border [scrollbar-width:none]"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') move(1);
          if (e.key === 'ArrowLeft') move(-1);
        }}>
        {tabs.map((t) => {
          const on = t.id === current;
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[t.id] = el;
              }}
              id={`tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={`panel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => setCurrent(t.id)}
              className={`-mb-px flex-1 whitespace-nowrap border-b-2 px-2 py-2.5 text-sm font-medium transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none ${
                on ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'
              }`}>
              {t.label}
            </button>
          );
        })}
      </div>
      {tabs.map((t) => (
        <div key={t.id} id={`panel-${t.id}`} role="tabpanel" aria-labelledby={`tab-${t.id}`} hidden={t.id !== current} className="min-h-0 flex-1 overflow-y-auto p-4">
          {children(t.id)}
        </div>
      ))}
    </aside>
  );
}

/** The simulator's own review, compact: what happened and what to try. */
function SimulatorReview({ review }: { review: NonNullable<SimResult['review']> }) {
  return (
    <section aria-label="Simulator review" className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">What the simulator saw</h3>
      <ul className="flex flex-col gap-2">
        {[review.headline, ...review.decisions].flatMap((item, i) => {
          if (!item) return [];
          const line = describeReview(item);
          const tone = line.tone === 'good' ? 'text-ok' : line.tone === 'bad' ? 'text-fail' : 'text-text';
          return [
            <li key={i} className="text-sm">
              <span className={`font-semibold ${tone}`}>
                {line.symbol} {line.title}
              </span>
              <span className="text-text-muted"> · {line.body}</span>
            </li>,
          ];
        })}
      </ul>
      <p className="text-sm">
        <span className="font-semibold text-accent">Try this:</span> {tipText(review.tip)}
      </p>
    </section>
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
  const [sharing, setSharing] = useState(false);
  const show = (o: typeof override) => {
    setOverride(o);
    setTick(0);
    setPlaying(true);
    // On a phone the replay sits above the insights: bring it into view.
    if (o && !window.matchMedia('(min-width: 1024px)').matches) {
      document.getElementById('replay')?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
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
    <div className="mx-auto flex max-w-[1600px] flex-col gap-4 p-4">
      <header className="flex items-center gap-4">
        <Link to="/" className="text-sm text-text-muted hover:text-text">
          ← Arena
        </Link>
        <h1 className="text-lg font-semibold">Result</h1>
        <ol className={`ml-auto flex gap-2 text-xs ${sub?.status === SubmissionStatus.SCORED ? 'hidden' : ''}`}>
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
        <>
          <OutcomeBar
            sub={sub}
            result={result}
            format={format}
            best={before}
            actions={
              <>
                <Button variant="secondary" onClick={() => setSharing(true)}>
                  ✦ Share card
                </Button>
                <Link to={builderRoute(format)} params={{ id: sub.matchId }} disabled={format === undefined}>
                  <Button variant="secondary">Practise again</Button>
                </Link>
                <Button onClick={nextMatch} disabled={starting || format === undefined}>
                  {starting ? 'Finding an opponent…' : 'Next match'}
                </Button>
              </>
            }
          />
          {sharing && <ShareCardDialog submissionId={sub.id} onClose={() => setSharing(false)} />}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
          <section id="replay" aria-label="Replay" className="flex scroll-mt-4 flex-col overflow-hidden rounded-2xl border border-border bg-surface">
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

          <InsightTabs
            tabs={[
              { id: 'coach', label: '✦ Coach' },
              { id: 'chaos', label: '⚡ Red team' },
              { id: 'defend', label: '🎙 Defend' },
              ...(sd?.opponent?.aiNotes ? [{ id: 'plan' as const, label: 'Their plan' }] : []),
            ]}>
            {(tab) => {
              switch (tab) {
                case 'coach':
                  return (
                    <div className="flex flex-col gap-5">
                      <CoachPanel
                        submissionId={sub.id}
                        onWatch={async (fix) => {
                          if (!fix.design || !match.data?.scenario) return;
                          const r = await previews.preview({ seed: match.data.seed, scenario: match.data.scenario, design: fix.design });
                          if (r.result) show({ result: r.result, design: fix.design, title: `You + fix: ${fix.title}`, banner: `✓ ${fix.title}: ${fix.scoreBefore} → ${fix.scoreAfter}, verified on your seed` });
                        }}
                      />
                      <SimulatorReview review={review} />
                    </div>
                  );
                case 'chaos':
                  return (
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
                  );
                case 'defend':
                  return <VoiceDefencePanel submissionId={sub.id} />;
                case 'plan':
                  return (
                    <section aria-label="Gemini's plan" className="flex flex-col gap-2">
                      <p className="text-sm leading-relaxed">{sd?.opponent?.aiNotes}</p>
                      <p className="text-xs text-text-muted">Gemini designed this system on its own; the simulator scored it on the same seed as yours. Its design plays on the right of the replay.</p>
                    </section>
                  );
              }
            }}
          </InsightTabs>
        </div>
        </>
      )}
    </div>
  );
}
