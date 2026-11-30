// The feed card: today's system at a glance and one way in.
import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestExpandedMode } from '@devvit/web/client';
import { chaosLabel, defaultSlots, tierLabel, type HoldTeaserResponse, type HoldTodayResponse } from '@arena/core';
import { getTeaser, getToday } from './api';
import { Board } from './board';
import { usePlayback } from './replay';
import { Button, Num, TrafficChart, timeLeft } from './ui';

function Splash() {
  const [today, setToday] = useState<HoldTodayResponse>();
  const [teaser, setTeaser] = useState<HoldTeaserResponse>();
  const [error, setError] = useState<string>();
  const now = Date.now();

  useEffect(() => {
    getToday().then(setToday, (e: Error) => setError(e.message));
    getTeaser().then(setTeaser, () => undefined);
  }, []);
  const t = usePlayback(teaser?.result, { ms: 70, loop: true, hold: 2600 });
  const fail = teaser?.result?.failure;

  const day = today?.day;
  const me = today?.me;
  const used = me?.runs.length ?? 0;
  const max = day?.attemptsMax ?? 3;
  const closes = day?.closesAt ? Number(day.closesAt.seconds) * 1000 : 0;
  const cta = used === 0 ? 'Hold the line' : used < max ? 'Beat your best' : 'See how you did';

  return (
    <main className="flex h-full flex-col gap-2.5 p-4 pb-3">
      <header className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">
          Hold the Line {day ? <Num>#{day.number}</Num> : null}
        </p>
        {closes ? <p className="text-xs text-text-muted">New system in <Num>{timeLeft(closes, now)}</Num></p> : null}
      </header>

      {error ? <p className="text-sm text-fail">✕ {error}</p> : null}

      <section className="flex items-end justify-between gap-2">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold leading-tight">{day?.info?.title ?? 'Loading today’s system…'}</h1>
          {day ? (
            <p className="text-sm text-text-muted">
              {tierLabel[day.info?.tier ?? 0] ?? ''} · <Num>{day.scenario?.peakRps}</Num>/s peak · <Num className="text-text">{today?.stats?.players ?? 0}</Num> playing
            </p>
          ) : null}
        </div>
      </section>

      {teaser?.result ? (
        <Board slots={defaultSlots} play={{ result: teaser.result, t }} writePct={day?.scenario?.writePct} compact />
      ) : (
        <>
          {day?.scenario ? <TrafficChart scenario={day.scenario} /> : <div className="h-10" />}
          <ul className="flex flex-wrap gap-1.5" aria-label="Chaos you will face">
            {day?.scenario?.chaos.map((c, i) => (
              <li key={i} className="rounded-full border border-warn/50 bg-surface px-2.5 py-1 text-xs text-warn">
                ⚡ {chaosLabel[c] ?? 'Chaos'}
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="mt-auto flex items-center justify-between gap-3">
        <div className="text-sm leading-snug text-text-muted">
          {used > 0 ? (
            <>
              Best <Num className="text-text">{me?.bestScore}</Num> · rank <Num className="text-text">#{me?.rank}</Num>
            </>
          ) : fail ? (
            <>
              This setup goes down at second <Num className="text-fail">{fail.tick + 1}</Num>. <span className="font-semibold text-text">Can you hold it?</span>
            </>
          ) : (
            'Same traffic. Same chaos. Everyone.'
          )}
          {me?.streak?.current ? (
            <span className="ml-2">
              🔥 <Num className="text-text">{me.streak.current}</Num>
            </span>
          ) : null}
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
