// Who you are playing and how long is left, for the builder's header.
import { clock, rankOf, type Opponent } from '@arena/core';

import { Num } from '@/components/ui';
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

export function OpponentChip({ opponent }: { opponent?: Opponent }) {
  if (!opponent) return <span className="text-xs text-text-muted">Practice · no opponent</span>;
  return (
    <span className="flex items-baseline gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs">
      <span className="text-text-muted">vs</span>
      <span className="font-medium">{opponent.name}</span>
      <RankBadge rating={opponent.rating} />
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
