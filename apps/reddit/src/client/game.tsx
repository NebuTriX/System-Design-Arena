// The expanded game: read today's system, build, hold the line, see why.
// Phones get one column with the parts and the button pinned to the bottom and
// the board sized to fit between them; wider screens put the brief, parts and
// button in a left column beside a bigger board.
import './index.css';

import { StrictMode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  buildDesign,
  chaosBlurb,
  chaosLabel,
  defaultSlots,
  designCost,
  slotsFromDesign,
  tierLabel,
  type SimResult,
  type HoldBoardResponse,
  type HoldRunResponse,
  type HoldTeaserResponse,
  type HoldTodayResponse,
  type Slots,
} from '@arena/core';
import { ApiError, getBoard, getTeaser, getToday, postRun } from './api';
import { Board as BoardView, Ghost, Tray, useDragController } from './board';
import type { Part } from './board-model';
import { Hints, Yesterday, useHints } from './extras';
import { Replay } from './replay';
import { Result } from './result';
import { Button, Meter, Num, TrafficChart, timeLeft } from './ui';

type Phase = { kind: 'build' } | { kind: 'running'; slots: Slots } | { kind: 'replay'; slots: Slots; run: HoldRunResponse } | { kind: 'result'; slots: Slots; run: HoldRunResponse };

const WIDE = '(min-width: 768px)';
/** True on tablet and desktop widths. */
function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(WIDE).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

type Coach = { text: string; parts: Part[]; done: (s: Slots) => boolean };

/**
 * Coaching from a run that went down: where it broke and the one move that
 * helps there. `base` is the design that ran (the plain setup for the feed
 * card's teaser, else the player's last attempt); the note stays until that
 * move is made.
 */
function coachFor(failure: SimResult['failure'], base: Slots, who: string): Coach | undefined {
  if (!failure) return undefined;
  const at = `${who} fell at ${failure.tick + 1}s`;
  if (failure.nodeId === 'db') {
    if (!base.cache) return { text: `${at}: the database. Try a cache.`, parts: ['cache'], done: (s) => s.cache };
    return { text: `${at}: the database. Try a replica.`, parts: [base.db], done: (s) => s.dbReplicas > base.dbReplicas || s.db !== base.db };
  }
  if (failure.nodeId === 'app') {
    if (!base.lb) return { text: `${at}: the app. Try a balancer.`, parts: ['lb'], done: (s) => s.lb };
    return { text: `${at}: the app. Try another app server.`, parts: ['app'], done: (s) => s.appReplicas > base.appReplicas };
  }
  return { text: `${at}. Change a part and go again.`, parts: [], done: (s) => JSON.stringify(s) !== JSON.stringify(base) };
}

function Dots({ used, max }: { used: number; max: number }) {
  return (
    <span className="flex items-center gap-1" aria-label={`${used} of ${max} attempts used`}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={`h-2 w-2 rounded-full ${i < used ? 'bg-text-muted' : 'bg-accent'}`} />
      ))}
    </span>
  );
}

function Board({ board, me }: { board: HoldBoardResponse | undefined; me: string | undefined }) {
  const [tab, setTab] = useState<'today' | 'streaks'>('today');
  if (!board || (board.top.length === 0 && board.streaks.length === 0)) return null;
  const rows = tab === 'today' ? board.top : board.streaks;
  return (
    <section aria-label="Boards" className="flex flex-col gap-1.5">
      <div role="tablist" aria-label="Boards" className="flex gap-4 text-xs font-semibold uppercase tracking-widest">
        {(
          [
            ['today', 'Today’s board'],
            ['streaks', 'Longest streaks'],
          ] as const
        ).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={tab === key ? 'text-text underline decoration-accent decoration-2 underline-offset-4' : 'text-text-muted'}>
            {label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text-muted">Nobody yet.</p>
      ) : (
        <ol className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
          {rows.map((e) => (
            <li key={e.rank} className={`flex items-center gap-3 px-3 py-2 text-sm ${me === e.username ? 'text-accent' : ''}`}>
              <Num className="w-6 text-text-muted">{e.rank}</Num>
              <span className="flex-1 truncate">u/{e.username}</span>
              <Num>{tab === 'today' ? e.score : `🔥 ${e.score}`}</Num>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Game() {
  const [today, setToday] = useState<HoldTodayResponse>();
  const [slots, setSlots] = useState<Slots>(defaultSlots);
  const [phase, setPhase] = useState<Phase>({ kind: 'build' });
  const [board, setBoard] = useState<HoldBoardResponse>();
  const [error, setError] = useState<string>();
  const [askOpen, setAskOpen] = useState(false);
  useEffect(() => {
    if (!askOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setAskOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [askOpen]);

  const refresh = useCallback(async () => {
    const t = await getToday();
    setToday(t);
    // Start from the player's best design of the day, if any.
    const runs = t.me?.runs ?? [];
    const best = [...runs].sort((a, b) => b.score - a.score)[0];
    const fromBest = best?.design ? slotsFromDesign(best.design) : undefined;
    if (fromBest) setSlots(fromBest);
    getBoard().then(setBoard, () => undefined);
  }, []);

  useEffect(() => {
    refresh().catch((e: Error) => setError(e.message));
  }, [refresh]);
  // Re-render once a minute so the countdown to the next system moves.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const day = today?.day;
  const max = day?.attemptsMax ?? 3;
  const used = phase.kind === 'result' || phase.kind === 'replay' ? (phase.run.me?.runs.length ?? 0) : (today?.me?.runs.length ?? 0);
  // An older day's post: that day's system as practice, with no attempt limit.
  const practice = !!today?.practice;
  const left = practice ? 1 : max - used;
  const budget = day?.scenario?.budget ?? 0;
  const cost = designCost(buildDesign(slots), day?.prices);
  const over = budget > 0 && cost > budget;
  const closes = day?.closesAt ? Number(day.closesAt.seconds) * 1000 : 0;
  const building = phase.kind === 'build' || phase.kind === 'running';
  const ctl = useDragController(slots, setSlots, phase.kind !== 'build' || left <= 0);
  const untouched = used === 0 && JSON.stringify(slots) === JSON.stringify(defaultSlots);
  // Never played here: no run today and no streak ever.
  const firstVisit = !!today && (today.me?.runs.length ?? 0) === 0 && (today.me?.streak?.best ?? 0) === 0;
  const hints = useHints(firstVisit);
  const wide = useWide();
  const split = wide && building;

  // The challenge panel only opens when asked; changing screens closes it.
  useEffect(() => setAskOpen(false), [phase.kind]);

  // Before the first attempt, point at where the plain setup breaks today.
  const [teaser, setTeaser] = useState<HoldTeaserResponse>();
  useEffect(() => {
    getTeaser().then(setTeaser, () => undefined);
  }, []);
  // After an attempt, coach from that attempt instead (kept for this visit).
  const [last, setLast] = useState<{ slots: Slots; failure: SimResult['failure'] }>();
  // (The teaser is today's run, so practice on an older day coaches only from its own runs.)
  const fromRun = last ? coachFor(last.failure, last.slots, 'Your last run') : used === 0 && !practice ? coachFor(teaser?.result?.failure, defaultSlots, 'Plain setup') : undefined;
  const coach = phase.kind === 'build' && fromRun && !fromRun.done(slots) ? fromRun : undefined;

  // Size the board to the room between what sits above it and the pinned footer,
  // so the whole path is in view without scrolling.
  const aboveRef = useRef<HTMLDivElement | null>(null);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const footRef = useRef<HTMLElement | null>(null);
  const [fit, setFit] = useState<number>();
  const [footH, setFootH] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const foot = split ? 0 : (footRef.current?.offsetHeight ?? 0);
      setFootH(foot);
      const el = slotRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      // Room for the note under the board and a little air.
      setFit(Math.max(260, window.innerHeight - top - foot - (split ? 48 : 36)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (aboveRef.current) ro.observe(aboveRef.current);
    if (footRef.current) ro.observe(footRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [split, building, !!today]);

  const hold = async () => {
    if (!day) return;
    const design = buildDesign(slots);
    setError(undefined);
    setPhase({ kind: 'running', slots });
    try {
      const run = await postRun(day.number, design);
      setLast({ slots, failure: run.result?.failure });
      setPhase({ kind: 'replay', slots, run });
      if (run.practice && !practice) {
        // The day ended while the game was open: the run counted as practice.
        setError('That day is over, so this run was practice. Today’s system is in the newest post.');
        await refresh();
      } else if (!run.practice) {
        // Keep the attempt count and stats in step for the next build.
        setToday((t) => t && { ...t, me: run.me, stats: run.stats });
      }
    } catch (e) {
      setPhase({ kind: 'build' });
      setError(e instanceof Error ? e.message : String(e));
      if (e instanceof ApiError && e.status === 409) await refresh();
    }
  };

  const finishReplay = useCallback(() => {
    setPhase((p) => (p.kind === 'replay' ? { kind: 'result', slots: p.slots, run: p.run } : p));
    getBoard().then(setBoard, () => undefined);
  }, []);

  if (!today) {
    return <main className="flex h-full items-center justify-center p-6 text-sm text-text-muted">{error ? `✕ ${error}` : 'Loading today’s system…'}</main>;
  }

  const stats = (
    <p className="text-xs text-text-muted">
      {tierLabel[day?.info?.tier ?? 0] ?? ''} · <Num className="text-text">{day?.scenario?.baseRps}</Num>→<Num className="text-text">{day?.scenario?.peakRps}</Num>/s · <Num className="text-text">{day?.scenario?.writePct}%</Num> writes
    </p>
  );
  const chips = (
    <ul className="flex flex-wrap gap-1" aria-label="Chaos you will face">
      {day?.scenario?.chaos.map((c, i) => (
        <li key={i} className="rounded-full border border-warn/50 px-2 py-0.5 text-xs text-warn">
          ⚡ {chaosLabel[c]}
        </li>
      ))}
    </ul>
  );
  // Phones: the chaos as one quiet line; tapping it opens the challenge panel,
  // which explains each event.
  const chaosNames = day?.scenario?.chaos.map((c) => chaosLabel[c]) ?? [];
  const chaosLine = chaosNames.length ? (
    <button
      type="button"
      aria-label={`Chaos today: ${chaosNames.join(', ')}. Show what they do`}
      aria-expanded={askOpen}
      aria-controls="ask-panel"
      className="hit-slop -mt-1.5 self-start text-left text-xs text-warn"
      style={{ ['--slop' as string]: '10px' }}
      onClick={() => setAskOpen(!askOpen)}>
      ⚡ {chaosNames.join(' · ')}
    </button>
  ) : null;
  const details = (
    <>
      {day?.scenario ? <TrafficChart scenario={day.scenario} className="!h-8" /> : null}
      {day?.scenario?.chaos.map((c, i) => (
        <p key={i} className="text-xs">
          <span className="font-semibold text-warn">⚡ {chaosLabel[c]}</span>
          <span className="text-text-muted"> — {chaosBlurb[c]}</span>
        </p>
      ))}
    </>
  );

  const header = (
    <header className="relative flex items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">
          Hold the Line <Num>#{day?.number}</Num>
          {practice ? <span className="text-text-muted"> · practice</span> : null}
        </p>
        <h1 className="truncate text-lg font-semibold leading-tight">{day?.info?.title}</h1>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-text-muted">
        <span className="flex items-center gap-2">
          {/* The day's problem, traffic and chaos. */}
          <button
            type="button"
            aria-expanded={askOpen}
            aria-controls="ask-panel"
            className={`hit-slop h-6 rounded-full border px-2.5 text-xs font-semibold leading-none ${askOpen ? 'border-accent bg-accent text-bg' : 'border-accent/60 text-accent'}`}
            style={{ ['--slop' as string]: '10px' }}
            onClick={() => setAskOpen(!askOpen)}>
            Challenge {askOpen ? '▴' : '▾'}
          </button>
          <button
            type="button"
            aria-label="How to play"
            className="hit-slop h-6 w-6 rounded-full border border-border text-xs leading-none text-text-muted"
            style={{ ['--slop' as string]: '10px' }}
            onClick={() => {
              setAskOpen(false);
              hints.open();
            }}>
            ?
          </button>
          {practice ? null : <Dots used={used} max={max} />}
        </span>
        {practice ? (
          <span>Not ranked</span>
        ) : closes ? (
          <span>
            New system in <Num>{timeLeft(closes, Date.now())}</Num>
          </span>
        ) : null}
      </div>
      {askOpen ? (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setAskOpen(false)} />
          <div id="ask-panel" role="dialog" aria-label="Today’s problem" className="anim-rise absolute right-0 top-full z-40 mt-2 flex w-[min(22rem,calc(100vw-1.5rem))] flex-col gap-2 rounded-xl border border-border bg-surface p-3 shadow-lg">
            <p className="text-xs font-semibold uppercase tracking-widest text-text-muted">{practice ? `Day #${day?.number}’s challenge` : 'Today’s challenge'}</p>
            <p className="text-sm leading-snug text-text">{day?.info?.brief}</p>
            {stats}
            {details}
            <Button className="!h-11 w-full" onClick={() => setAskOpen(false)}>
              Got it
            </Button>
          </div>
        </>
      ) : null}
    </header>
  );

  // Phones show only the chaos under the title; the rest is behind ?. Wide
  // screens have room for all of it beside the board.
  const brief = (
    <section className="flex flex-col gap-1.5 rounded-xl border border-border bg-surface p-2.5">
      <p className="text-sm leading-snug text-text">{day?.info?.brief}</p>
      {stats}
      {chips}
      {details}
    </section>
  );

  const budgetBar = (
    <div className={`flex items-center gap-3 ${split ? 'text-sm' : 'text-xs'}`}>
      <span className="text-text-muted">Budget</span>
      <div className="flex-1">
        <Meter value={cost} max={budget} tone={over ? 'fail' : cost / Math.max(budget, 1) > 0.85 ? 'warn' : 'accent'} label="Budget used" />
      </div>
      <span className={over ? 'font-semibold text-fail' : ''}>
        {over ? '✕ over · ' : ''}
        <Num>{cost}</Num> / <Num>{budget}</Num>
      </span>
    </div>
  );

  const boardArea = (
    <div className="flex flex-col gap-1.5">
      <div ref={slotRef} className={phase.kind === 'running' ? 'animate-pulse' : ''}>
        <BoardView
          slots={slots}
          prices={day?.prices}
          ctl={ctl}
          fit={fit}
          writePct={day?.scenario?.writePct}
          usersNote={
            <>
              <Num>{day?.scenario?.peakRps}</Num>/s at peak
            </>
          }
        />
      </div>
      <p className="min-h-[1.25rem] text-center text-xs text-text-muted" aria-live="polite">
        {ctl.note ||
          (coach ? (
            <span className="text-text">{coach.text}</span>
          ) : untouched ? (
            split ? 'Drag parts from the left onto the board. Click works too.' : 'Drag parts up onto the board. Tap works too.'
          ) : (
            'Drag a part off the board to remove it, or tap it.'
          ))}
      </p>
      <Ghost ctl={ctl} />
    </div>
  );

  const action = building ? (
    left > 0 ? (
      <Button className="flex-1" disabled={over || phase.kind === 'running'} onClick={hold}>
        {phase.kind === 'running' ? 'Running the simulator…' : over ? '✕ Over budget' : 'Hold the line'}
      </Button>
    ) : (
      <p className="flex-1 text-center text-sm text-text-muted">That was today’s last attempt. A new system arrives at 00:00 UTC.</p>
    )
  ) : phase.kind === 'replay' ? (
    <Button variant="secondary" className="flex-1" onClick={finishReplay}>
      Skip to result
    </Button>
  ) : left > 0 ? (
    <Button className="flex-1" onClick={() => setPhase({ kind: 'build' })}>
      {practice ? (
        'Tweak and try again'
      ) : (
        <>
          Tweak and try again · <Num>{left}</Num> left
        </>
      )}
    </Button>
  ) : (
    <p className="flex-1 text-center text-sm text-text-muted">
      Done for today{phase.kind === 'result' && phase.run.me?.streak?.current ? ` · 🔥 ${phase.run.me.streak.current}-day streak` : ''}. See you at 00:00 UTC.
    </p>
  );

  const errorNote = error ? <p className="rounded-lg border border-fail/60 bg-surface px-3 py-2 text-sm text-fail">✕ {error}</p> : null;
  const tray = (layout: 'row' | 'grid') => <Tray slots={slots} prices={day?.prices} budget={budget} ctl={ctl} disabled={phase.kind === 'running'} layout={layout} suggest={coach?.parts} />;

  if (split) {
    return (
      <main className="mx-auto flex min-h-full max-w-[60rem] items-start justify-center gap-6 p-6">
        <div ref={aboveRef} className="flex w-80 shrink-0 flex-col gap-4">
          {header}
          {phase.kind === 'build' ? <Hints step={hints.step} next={hints.next} close={hints.close} /> : null}
          {brief}
          {budgetBar}
          {left > 0 ? tray('grid') : null}
          <div className="flex">{action}</div>
          {errorNote}
          {left <= 0 ? <Board board={board} me={today.me?.username} /> : null}
          {left <= 0 ? <Yesterday /> : null}
        </div>
        <div className="min-w-0 max-w-xl flex-1">{boardArea}</div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col gap-3 p-3 md:max-w-2xl md:p-6" style={{ paddingBottom: footH + 12 }}>
      <div ref={aboveRef} className="flex flex-col gap-3">
        {header}
        {building ? chaosLine : null}
        {phase.kind === 'build' ? <Hints step={hints.step} next={hints.next} close={hints.close} /> : null}
      </div>

      {building ? boardArea : null}

      {phase.kind === 'replay' ? <Replay slots={phase.slots} result={phase.run.result!} writePct={day?.scenario?.writePct} onDone={finishReplay} /> : null}
      {phase.kind === 'result' ? <Result run={phase.run} attemptsMax={max} /> : null}

      {errorNote}

      {/* The boards and yesterday's reveal wait until the day's attempts are spent. */}
      {(phase.kind === 'result' || phase.kind === 'build') && left <= 0 ? <Board board={board} me={today.me?.username} /> : null}
      {(phase.kind === 'result' || phase.kind === 'build') && left <= 0 ? <Yesterday /> : null}

      <footer ref={footRef} className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-bg/95 p-3 backdrop-blur">
        {building && left > 0 ? (
          <div className="mx-auto mb-2 flex max-w-md flex-col gap-2">
            {budgetBar}
            {tray('row')}
          </div>
        ) : null}
        <div className="mx-auto flex max-w-md items-center gap-3 md:max-w-2xl">{action}</div>
      </footer>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Game />
  </StrictMode>,
);
