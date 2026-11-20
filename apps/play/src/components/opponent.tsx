// Who you are playing and how long is left, for the builder's header.
import { AiStatus, AiTier, clock, rankOf, type Opponent } from '@arena/core';
import { useQuery } from '@tanstack/react-query';

import { Num } from '@/components/ui';
import { matches } from '@/lib/api';
import { rankText } from '@/lib/rank';

export function RankBadge({ rating, className = '' }: { rating: number; className?: string }) {
  const rank = rankOf(rating);
  return (
    <span className={`inline-flex items-baseline gap-1 ${className}`}>
      <span className={`font-semibold ${rankText[rank.token]}`}>{rank.name}</span>
      <Num className="text-text-muted">{rating}</Num>
    </span>
  );
}

export function OpponentChip({ opponent, matchId }: { opponent?: Opponent; matchId?: string }) {
  if (!opponent) return <span className="text-xs text-text-muted">Practice · no opponent</span>;
  if (opponent.aiTier !== AiTier.UNSPECIFIED && matchId) return <GeminiChip opponent={opponent} matchId={matchId} />;
  return (
    <span className="flex items-baseline gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs">
      <span className="text-text-muted">vs</span>
      <span className="font-medium">{opponent.name}</span>
      <RankBadge rating={opponent.rating} />
    </span>
  );
}

/** A Gemini bot designs while the player builds: poll the match until its design is settled. */
function GeminiChip({ opponent, matchId }: { opponent: Opponent; matchId: string }) {
  const live = useQuery({
    queryKey: ['match', matchId, 'ai'],
    queryFn: async () => (await matches.getMatch({ id: matchId })).match?.opponent,
    refetchInterval: (q) => ((q.state.data?.aiStatus ?? opponent.aiStatus) === AiStatus.DESIGNING ? 2000 : false),
  });
  const status = live.data?.aiStatus ?? opponent.aiStatus;
  const state =
    status === AiStatus.READY
      ? { text: '✓ design locked in', tone: 'text-ok' }
      : status === AiStatus.FALLBACK
        ? { text: '△ practice design stands in', tone: 'text-warn' }
        : { text: '✦ designing…', tone: 'text-accent motion-safe:animate-pulse' };
  return (
    <span className="flex items-baseline gap-1.5 rounded-full border border-accent px-2.5 py-0.5 text-xs" aria-live="polite">
      <span className="text-text-muted">vs</span>
      <span className="font-medium">{opponent.name}</span>
      <RankBadge rating={opponent.rating} />
      <span className={state.tone}>{state.text}</span>
    </span>
  );
}

/** The countdown: warns in the last minute, and says so in words as well as colour. */
export function MatchClock({ left }: { left?: number }) {
  if (left === undefined) return null;
  const low = left <= 60_000;
  const out = left === 0;
  return (
    <span
      role="timer"
      aria-label={out ? 'Time is up' : `${clock(left)} left`}
      className={`flex items-baseline gap-1 rounded-full border px-2.5 py-0.5 text-xs ${out ? 'border-fail text-fail' : low ? 'border-warn text-warn' : 'border-border'}`}>
      {out ? "Time's up" : low ? '⏱ Hurry' : '⏱'}
      {!out && <Num className="text-sm">{clock(left)}</Num>}
    </span>
  );
}
