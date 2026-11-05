// Who you are playing, your rank, and how long is left.
import { clock, rankOf, type Opponent } from '@arena/core';
import { Text, View } from 'react-native';

import { Num } from '@/components/ui';
import { rankText } from '@/lib/rank';

export function RankBadge({ rating }: { rating: number }) {
  const rank = rankOf(rating);
  return (
    <Text className="font-sans text-xs">
      <Text className={`font-sans-semibold ${rankText[rank.token]}`}>{rank.name}</Text> <Num className="text-xs text-text-muted">{rating}</Num>
    </Text>
  );
}

export function OpponentChip({ opponent }: { opponent?: Opponent }) {
  if (!opponent) return <Text className="font-sans text-xs text-text-muted">Practice · no opponent</Text>;
  return (
    <View
      accessible
      accessibilityLabel={`Playing ${opponent.name}, rated ${opponent.rating}`}
      className="flex-row items-baseline gap-1.5 rounded-full border border-border px-3 py-1">
      <Text className="font-sans text-xs text-text-muted">vs</Text>
      <Text className="font-sans-medium text-xs text-text">{opponent.name}</Text>
      <RankBadge rating={opponent.rating} />
    </View>
  );
}

/** The countdown: warns in the last minute, in words as well as colour. */
export function MatchClock({ left }: { left?: number }) {
  if (left === undefined) return null;
  const out = left === 0;
  const low = left <= 60_000;
  return (
    <View
      accessible
      accessibilityRole="timer"
      accessibilityLabel={out ? 'Time is up' : `${clock(left)} left`}
      className={`flex-row items-baseline gap-1 rounded-full border px-3 py-1 ${out ? 'border-fail' : low ? 'border-warn' : 'border-border'}`}>
      <Text className={`font-sans-medium text-xs ${out ? 'text-fail' : low ? 'text-warn' : 'text-text-muted'}`}>
        {out ? "Time's up" : low ? '⏱ Hurry' : '⏱'}
      </Text>
      {!out && <Num className={`text-sm ${low ? 'text-warn' : ''}`}>{clock(left)}</Num>}
    </View>
  );
}
