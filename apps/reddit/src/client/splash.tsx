// The feed card: today's system at a glance and one way in. It reads as the
// day's problem (title, brief, chaos), shows that people are playing, and loops
// the plainest design going down so there is something to beat.
import './index.css';

import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import { chaosLabel, defaultSlots, tierLabel, type HoldTeaserResponse, type HoldTodayResponse, type HoldYesterdayResponse } from '@arena/core';
import { getDay, getTeaser, getToday } from './api';
import { Board } from './board';
import { usePlayback } from './replay';
import { Button, Num, TrafficChart, timeLeft } from './ui';

/** The height of an element, kept up to date. */
function useHeight() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [h, setH] = useState<number>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    setH(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  return [ref, h] as const;
}

const MEDALS = ['🥇', '🥈', '🥉'];

/**
 * An older day's post: that day's own problem, who won it and par, and a way
 * to practise it (unranked). The par design stays hidden so practice is real.
 */
function Closed({ today, past }: { today: HoldTodayResponse; past: HoldYesterdayResponse | undefined }) {
  const day = today.day;
  return (
    <main className="flex h-full flex-col gap-2 p-4 pb-3">
      <header className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-widest text-text-muted">
          Hold the Line <Num>#{day?.number}</Num> · closed
        </p>
        {past?.players ? (
          <p className="text-xs text-text-muted">
            <Num className="text-text">{past.players}</Num> {past.players === 1 ? 'player' : 'players'}
          </p>
        ) : null}
      </header>

      <section className="flex flex-col gap-1">
        <h1 className="truncate text-xl font-semibold leading-tight">{day?.info?.title}</h1>
        <p className="text-xs text-text-muted">
          {tierLabel[day?.info?.tier ?? 0] ?? ''} · <Num className="text-text">{day?.scenario?.peakRps}</Num>/s peak · <Num className="text-text">{day?.scenario?.writePct}%</Num> writes · budget{' '}
          <Num className="text-text">{day?.scenario?.budget}</Num>
        </p>
        {day?.info?.brief ? <p className="line-clamp-3 text-sm leading-snug text-text">{day.info.brief}</p> : null}
        {day?.scenario?.chaos.length ? (
          <p className="text-xs text-warn">⚡ {day.scenario.chaos.map((c) => chaosLabel[c] ?? 'Chaos').join(' · ')}</p>
        ) : null}
      </section>

      <section className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden">
        {past?.number ? (
          past.top.length ? (
            <ol className="flex flex-col text-sm" aria-label="Top three">
              {past.top.map((e, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span aria-hidden>{MEDALS[i] ?? `#${e.rank}`}</span>
                  <span className="min-w-0 flex-1 truncate">u/{e.username}</span>
                  <Num>{e.score}</Num>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-text-muted">Nobody held this one.</p>
          )
        ) : null}
        {past?.par ? (
          <p className="text-xs text-text-muted">
            Par <Num className="text-accent">{past.par}</Num>. Can you reach it?
          </p>
        ) : null}
        {day?.scenario ? <TrafficChart scenario={day.scenario} className="mt-auto" /> : null}
      </section>

      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm leading-snug text-text-muted">Not ranked. Today’s system is in the newest post.</p>
        <Button className="shrink-0" onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}>
          Practise it
        </Button>
      </div>
    </main>
  );
}

function Splash() {
  const [today, setToday] = useState<HoldTodayResponse>();
  const [teaser, setTeaser] = useState<HoldTeaserResponse>();
  const [error, setError] = useState<string>();
  const [boxRef, boxH] = useHeight();
  const now = Date.now();
  // Re-render once a minute so the countdown moves.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    getToday().then(setToday, (e: Error) => setError(e.message));
    getTeaser().then(setTeaser, () => undefined);
  }, []);
  const t = usePlayback(teaser?.result, { ms: 70, loop: true, hold: 2600 });
  const fail = teaser?.result?.failure;

  const day = today?.day;
  const me = today?.me;
  const stats = today?.stats;
  const used = me?.runs.length ?? 0;
  const max = day?.attemptsMax ?? 3;
  const closes = day?.closesAt ? Number(day.closesAt.seconds) * 1000 : 0;
  const cta = used === 0 ? 'Hold the line' : used < max ? 'Beat your best' : 'See how you did';
  const players = stats?.players ?? 0;

  // Opened from an older day's post: the server sends that day as practice.
  const old = !!today?.practice;
  const [past, setPast] = useState<HoldYesterdayResponse>();
  useEffect(() => {
    if (old && day) getDay(day.number).then(setPast, () => undefined);
  }, [old, day?.number]);
  if (old) return <Closed today={today} past={past} />;

  return (
    <main className="flex h-full flex-col gap-2 p-4 pb-3">
      <header className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">
          Hold the Line {day ? <Num>#{day.number}</Num> : null}
        </p>
        {closes ? <p className="text-xs text-text-muted">New system in <Num>{timeLeft(closes, now)}</Num></p> : null}
      </header>

      {error ? <p className="text-sm text-fail">✕ {error}</p> : null}

      <section className="flex flex-col gap-1">
        <h1 className="truncate text-xl font-semibold leading-tight">{day?.info?.title ?? 'Loading today’s system…'}</h1>
        {day ? (
          <p className="text-xs text-text-muted">
            {tierLabel[day.info?.tier ?? 0] ?? ''} · <Num className="text-text">{day.scenario?.peakRps}</Num>/s peak · <Num className="text-text">{day.scenario?.writePct}%</Num> writes · budget{' '}
            <Num className="text-text">{day.scenario?.budget}</Num>
          </p>
        ) : null}
        {day?.info?.brief ? <p className="line-clamp-3 text-sm leading-snug text-text">{day.info.brief}</p> : null}
        {day?.scenario?.chaos.length ? (
          <ul className="mt-0.5 flex flex-wrap gap-1" aria-label="Chaos you will face">
            {day.scenario.chaos.map((c, i) => (
              <li key={i} className="rounded-full border border-warn/50 bg-surface px-2 py-0.5 text-xs text-warn">
                ⚡ {chaosLabel[c] ?? 'Chaos'}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {/* The board takes whatever height is left; on a short card the traffic chart stands in. */}
      <div ref={boxRef} className="min-h-0 flex-1 overflow-hidden">
        {teaser?.result && (boxH ?? 0) >= 200 ? (
          <Board slots={defaultSlots} play={{ result: teaser.result, t }} writePct={day?.scenario?.writePct} fit={boxH} compact />
        ) : day?.scenario ? (
          <TrafficChart scenario={day.scenario} />
        ) : null}
      </div>

      <p className="text-xs text-text-muted" aria-live="polite">
        {players > 0 ? (
          <>
            <Num className="text-text">{players}</Num> {players === 1 ? 'player' : 'players'} today · best <Num className="text-text">{stats?.best}</Num>
          </>
        ) : (
          'Nobody has held it yet today. Be the first.'
        )}
        {me?.streak?.current ? (
          <span className="ml-2">
            🔥 <Num className="text-text">{me.streak.current}</Num>
          </span>
        ) : null}
      </p>

      <div className="flex items-center justify-between gap-3">
        <div className="text-sm leading-snug text-text-muted">
          {used > 0 ? (
            <>
              Your best <Num className="text-text">{me?.bestScore}</Num> · rank <Num className="text-text">#{me?.rank}</Num>
            </>
          ) : fail ? (
            <>
              This setup goes down at second <Num className="text-fail">{fail.tick + 1}</Num>. <span className="font-semibold text-text">Can you hold it?</span>
            </>
          ) : (
            'Same traffic. Same chaos. Everyone.'
          )}
        </div>
        <Button className="shrink-0" disabled={!day} onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}>
          {cta}
        </Button>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>,
);
