// Weekly Showdown data for the web pages: one query for the current showdown,
// a ticking clock that refetches when a phase ends, and an entry's status.
import { HackOutcome, SubmissionStatus, phaseAt, type Entry, type WeeklyShowdown } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { showdowns } from '@/lib/api';

/** The showdown players are looking at now, with the caller's entries and hacks. */
export function useShowdown() {
  return useQuery({
    queryKey: ['showdown', 'info'],
    queryFn: () => showdowns.getShowdown({}),
    // Entries still being scored are picked up even without the live socket.
    refetchInterval: (q) => (q.state.data?.entries.some(scoring) || q.state.data?.hacks.some((h) => h.outcome === HackOutcome.PENDING) ? 2000 : false),
  });
}

/** Now, refreshed every second, and a refetch when the showdown's phase changes. */
export function useShowdownClock(sd: WeeklyShowdown | undefined): number {
  const queries = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  const phase = sd ? phaseAt(sd, now) : undefined;
  useEffect(() => {
    if (sd && phase !== undefined && phase !== sd.phase) void queries.invalidateQueries({ queryKey: ['showdown'] });
  }, [sd, phase, queries]);
  return now;
}

export function scoring(e: Entry): boolean {
  return e.status === SubmissionStatus.QUEUED || e.status === SubmissionStatus.SIMULATING;
}

/** An entry's state in words, and whether it held. */
export function entryStatus(e: Entry): { text: string; tone: 'ok' | 'fail' | 'warn' | 'muted' } {
  if (scoring(e)) return { text: 'Scoring…', tone: 'muted' };
  if (e.status === SubmissionStatus.FAILED) return { text: `✕ Could not run: ${e.error}`, tone: 'fail' };
  if (e.hackedBy) return { text: `⚡ Hacked: now ${e.hackedScore}`, tone: 'fail' };
  const failure = e.result?.failure;
  return failure ? { text: `▼ Fell at tick ${failure.tick}`, tone: 'warn' } : { text: '✓ Held', tone: 'ok' };
}

export const toneText = { ok: 'text-ok', fail: 'text-fail', warn: 'text-warn', muted: 'text-text-muted' } as const;
