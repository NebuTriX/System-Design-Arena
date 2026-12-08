// The Reddit layer around the game: yesterday's best designs, first-visit
// hints and streak milestones.
import { useEffect, useState } from 'react';
import { describeReview, slotsFromDesign, type HoldRunResponse, type HoldYesterdayResponse, type Review } from '@arena/core';
import { getYesterday } from './api';
import { Board } from './board';
import { Button, Num } from './ui';
import { designWords } from '../shared/design-words';

const MEDALS = ['🥇', '🥈', '🥉'];

/** One line on how a run went: its best decision that paid off, else the headline. */
function whyLine(review: Review | undefined): string {
  const good = review?.decisions.map(describeReview).find((l) => l.tone === 'good');
  const line = good ?? (review?.headline ? describeReview(review.headline) : undefined);
  return line ? `${line.symbol} ${line.title}. ${line.body}` : '';
}

/** Yesterday's top three and par, folded into one row until opened. */
export function Yesterday() {
  const [y, setY] = useState<HoldYesterdayResponse>();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(0);
  useEffect(() => {
    getYesterday().then(setY, () => undefined);
  }, []);
  if (!y?.number) return null;

  // Tabs: each of the top three, then par.
  const tabs = [...y.top.map((e, i) => ({ label: MEDALS[i] ?? `#${e.rank}`, name: `u/${e.username}`, score: e.score, design: e.design, why: whyLine(e.review) })), { label: 'Par', name: 'Best possible', score: y.par, design: y.parDesign, why: '' }];
  const tab = tabs[Math.min(pick, tabs.length - 1)]!;
  const slots = tab.design ? slotsFromDesign(tab.design) : undefined;
  const first = y.top[0];

  return (
    <section className="rounded-xl border border-border bg-surface p-3">
      <button type="button" className="flex w-full items-center gap-2 text-left text-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="text-xs font-semibold uppercase tracking-widest text-text-muted">Yesterday</span>
        <span className="min-w-0 flex-1 truncate text-text-muted">
          {first ? (
            <>
              🥇 u/{first.username} <Num className="text-text">{first.score}</Num> · par <Num className="text-text">{y.par}</Num>
            </>
          ) : (
            <>
              #{y.number} {y.title} · par <Num className="text-text">{y.par}</Num>
            </>
          )}
        </span>
        <span aria-hidden className="rounded-md border border-border px-1.5 text-xs text-text-muted">
          {open ? 'less' : 'see'}
        </span>
      </button>
      {open ? (
        <div className="anim-rise mt-3 flex flex-col gap-2">
          <p className="text-xs text-text-muted">
            #{y.number} {y.title} · <Num>{y.players}</Num> {y.players === 1 ? 'player' : 'players'}
          </p>
          <div role="tablist" aria-label="Yesterday's designs" className="flex gap-1.5">
            {tabs.map((t, i) => (
              <button
                key={t.label}
                type="button"
                role="tab"
                aria-selected={i === pick}
                onClick={() => setPick(i)}
                className={`flex-1 rounded-lg border px-2 py-1 text-xs ${i === pick ? 'border-accent bg-surface-2 text-text' : 'border-border text-text-muted'}`}
              >
                {t.label} <Num>{t.score}</Num>
              </button>
            ))}
          </div>
          <p className="text-sm">
            <span className="font-semibold">{tab.name}</span>
            <span className="text-text-muted"> · {designWords(tab.design)}</span>
          </p>
          {slots ? <Board slots={slots} compact /> : null}
          {tab.why ? <p className="text-xs text-text-muted">{tab.why}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

const HINTS_KEY = 'hold:hints-done';

function hintsDone(): boolean {
  try {
    return window.localStorage.getItem(HINTS_KEY) === '1';
  } catch {
    return false;
  }
}

const HINTS = [
  { title: 'Read today’s system', body: 'The traffic climbs to its peak and the chaos under the title will hit. Everyone faces the same day; tap Challenge for the full story.' },
  { title: 'Build inside the budget', body: 'Drag parts from the tray onto the board, or tap them. Each part has a price; the bar shows what you have left.' },
  { title: 'Hold the line', body: 'The simulator runs your design and shows where it breaks. You get three tries and your best counts. Par shows after the last.' },
];

/** Three short steps for someone who has never played; reopened from the ? button (how to play). */
export function useHints(firstVisit: boolean) {
  const [step, setStep] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (firstVisit && !hintsDone()) setStep(0);
  }, [firstVisit]);
  const close = () => {
    setStep(undefined);
    try {
      window.localStorage.setItem(HINTS_KEY, '1');
    } catch {
      // storage blocked: the hints may show again next time
    }
  };
  return { step, open: () => setStep(0), next: () => setStep((s) => (s === undefined || s >= HINTS.length - 1 ? undefined : s + 1)), close };
}

export function Hints({ step, next, close }: { step: number | undefined; next: () => void; close: () => void }) {
  if (step === undefined) return null;
  const h = HINTS[step]!;
  const last = step === HINTS.length - 1;
  return (
    <section role="dialog" aria-label="How to play" className="anim-rise rounded-xl border border-accent/60 bg-surface p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">
          How to play · <Num>{step + 1}</Num>/<Num>{HINTS.length}</Num>
        </p>
        <button type="button" className="text-xs text-text-muted underline" onClick={close}>
          Skip
        </button>
      </div>
      <p className="mt-1 font-semibold">{h.title}</p>
      <p className="text-sm text-text-muted">{h.body}</p>
      <Button className="mt-2 !h-9 w-full" onClick={last ? close : next}>
        {last ? 'Got it' : 'Next'}
      </Button>
    </section>
  );
}

/** Shown on the result when this run's streak reached 3, 7 or 30 days. */
export function Milestone({ run }: { run: HoldRunResponse }) {
  if (!run.milestone) return null;
  return (
    <div className="anim-rise rounded-xl border border-warn/60 bg-surface px-3 py-2 text-sm" role="status">
      <p className="font-semibold">
        🔥 <Num>{run.milestone}</Num> days in a row
      </p>
      <p className="text-text-muted">{run.flairSet ? `Your flair here is now “${run.flair}”.` : `You earned “${run.flair}”. Reddit did not set the flair this time.`}</p>
    </div>
  );
}
