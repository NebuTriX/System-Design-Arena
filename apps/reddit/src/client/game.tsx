// The expanded game: read today's system, build, hold the line, see why.
import './index.css';

import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  buildDesign,
  chaosBlurb,
  chaosLabel,
  defaultSlots,
  designCost,
  slotsFromDesign,
  tierLabel,
  type Design,
  type HoldBoardResponse,
  type HoldRunResponse,
  type HoldTodayResponse,
  type Slots,
} from '@arena/core';
import { ApiError, getBoard, getToday, postRun } from './api';
import { Board as BoardView, Ghost, Tray, useDragController } from './board';
import { Hints, Yesterday, useHints } from './extras';
import { Replay } from './replay';
import { Result } from './result';
import { Button, Meter, Num, TrafficChart, timeLeft } from './ui';

type Phase = { kind: 'build' } | { kind: 'running'; slots: Slots } | { kind: 'replay'; slots: Slots; run: HoldRunResponse } | { kind: 'result'; slots: Slots; run: HoldRunResponse };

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
  const [briefOpen, setBriefOpen] = useState(false);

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

  const day = today?.day;
  const max = day?.attemptsMax ?? 3;
  const used = phase.kind === 'result' || phase.kind === 'replay' ? (phase.run.me?.runs.length ?? 0) : (today?.me?.runs.length ?? 0);
  const left = max - used;
  const budget = day?.scenario?.budget ?? 0;
  const cost = designCost(buildDesign(slots), day?.prices);
  const over = budget > 0 && cost > budget;
  const closes = day?.closesAt ? Number(day.closesAt.seconds) * 1000 : 0;
  const building = phase.kind === 'build' || phase.kind === 'running';
  const ctl = useDragController(slots, setSlots, phase.kind !== 'build' || left <= 0);
  const untouched = used === 0 && JSON.stringify(slots) === JSON.stringify(defaultSlots);
  // Never played here: no run today and no streak ever.
  const hints = useHints(!!today && (today.me?.runs.length ?? 0) === 0 && (today.me?.streak?.best ?? 0) === 0);

  const hold = async () => {
    if (!day) return;
    const design = buildDesign(slots);
    setError(undefined);
    setPhase({ kind: 'running', slots });
    try {
      const run = await postRun(day.number, design);
      setPhase({ kind: 'replay', slots, run });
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

  return (
    <main className={`mx-auto flex min-h-full max-w-md flex-col gap-4 p-4 ${building && left > 0 ? 'pb-[220px]' : 'pb-28'}`}>
      <header className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">
            Hold the Line <Num>#{day?.number}</Num>
          </p>
          <h1 className="text-lg font-semibold leading-tight">{day?.info?.title}</h1>
        </div>
        <div className="flex flex-col items-end gap-1 text-xs text-text-muted">
          <span className="flex items-center gap-2">
            <button type="button" aria-label="How to play" className="h-5 w-5 rounded-full border border-border text-[11px] leading-none text-text-muted" onClick={hints.open}>
              ?
            </button>
            <Dots used={used} max={max} />
          </span>
          {closes ? (
            <span>
              New system in <Num>{timeLeft(closes, Date.now())}</Num>
            </span>
          ) : null}
        </div>
      </header>

      {phase.kind === 'build' ? <Hints step={hints.step} next={hints.next} close={hints.close} /> : null}

      {phase.kind === 'build' || phase.kind === 'running' ? (
        <>
          <section className="rounded-xl border border-border bg-surface p-3">
            <button type="button" className="flex w-full items-center gap-3 text-left" aria-expanded={briefOpen} onClick={() => setBriefOpen(!briefOpen)}>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-text-muted">
                  {tierLabel[day?.info?.tier ?? 0] ?? ''} · <Num className="text-text">{day?.scenario?.baseRps}</Num>→<Num className="text-text">{day?.scenario?.peakRps}</Num>/s · <Num className="text-text">{day?.scenario?.writePct}%</Num> writes
                </p>
                {day?.scenario ? <TrafficChart scenario={day.scenario} className="!h-7" /> : null}
              </div>
              <span aria-hidden className="rounded-md border border-border px-1.5 text-xs text-text-muted">
                {briefOpen ? 'less' : 'brief'}
              </span>
            </button>
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Chaos you will face">
              {day?.scenario?.chaos.map((c, i) => (
                <li key={i} className="rounded-full border border-warn/50 bg-bg px-2.5 py-0.5 text-xs text-warn">
                  ⚡ {chaosLabel[c]}
                </li>
              ))}
            </ul>
            {briefOpen ? (
              <div className="anim-rise mt-2 flex flex-col gap-1.5">
                <p className="text-sm text-text-muted">{day?.info?.brief}</p>
                {day?.scenario?.chaos.map((c, i) => (
                  <p key={i} className="text-xs">
                    <span className="font-semibold text-warn">⚡ {chaosLabel[c]}</span>
                    <span className="text-text-muted"> — {chaosBlurb[c]}</span>
                  </p>
                ))}
              </div>
            ) : null}
          </section>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-text-muted">Budget</span>
              <span className={over ? 'font-semibold text-fail' : ''}>
                {over ? '✕ over · ' : ''}
                <Num>{cost}</Num> / <Num>{budget}</Num>
              </span>
            </div>
            <Meter value={cost} max={budget} tone={over ? 'fail' : cost / Math.max(budget, 1) > 0.85 ? 'warn' : 'accent'} label="Budget used" />
          </div>

          <div className={phase.kind === 'running' ? 'animate-pulse' : ''}>
            <BoardView
              slots={slots}
              prices={day?.prices}
              ctl={ctl}
              usersNote={
                <>
                  <Num>{day?.scenario?.peakRps}</Num>/s at peak
                </>
              }
            />
          </div>
          <p className="-mt-2 min-h-[1.25rem] text-center text-xs text-text-muted" aria-live="polite">
            {ctl.note || (untouched ? 'Drag parts from the tray onto the board. Tap works too.' : 'Drag a part off the board to remove it, or tap it.')}
          </p>
          <Ghost ctl={ctl} />
        </>
      ) : null}

      {phase.kind === 'replay' ? <Replay slots={phase.slots} result={phase.run.result!} onDone={finishReplay} /> : null}
      {phase.kind === 'result' ? <Result run={phase.run} attemptsMax={max} /> : null}

      {error ? <p className="rounded-lg border border-fail/60 bg-surface px-3 py-2 text-sm text-fail">✕ {error}</p> : null}

      {phase.kind === 'result' || (phase.kind === 'build' && left <= 0) ? <Board board={board} me={today.me?.username} /> : null}
      {phase.kind === 'result' || phase.kind === 'build' ? <Yesterday /> : null}

      <footer className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-bg/95 p-3 backdrop-blur">
        {building && left > 0 ? (
          <div className="mx-auto mb-2 max-w-md">
            <Tray slots={slots} prices={day?.prices} budget={budget} ctl={ctl} disabled={phase.kind === 'running'} />
          </div>
        ) : null}
        <div className="mx-auto flex max-w-md items-center gap-3">
          {building ? (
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
              Tweak and try again · <Num>{left}</Num> left
            </Button>
          ) : (
            <p className="flex-1 text-center text-sm text-text-muted">
              Done for today{phase.run.me?.streak?.current ? ` · 🔥 ${phase.run.me.streak.current}-day streak` : ''}. See you at 00:00 UTC.
            </p>
          )}
        </div>
      </footer>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Game />
  </StrictMode>,
);
