// A player's name, college and rating as the profile, leaderboard and friends
// screens show them. Rank colour always comes with the rank's name.
import { playerName, rankOf, type PlayerRef } from '@arena/core';
import { Text, View } from 'react-native';

import { Num } from '@/components/ui';
import { rankText } from '@/lib/rank';

/** The rating in the rank's colour, with the rank's name beside it. */
export function RankedRating({ rating, size = 'text-sm' }: { rating: number; size?: string }) {
  const rank = rankOf(rating);
  return (
    <View className="items-end">
      <Num className={`${size} ${rankText[rank.token]}`}>{rating}</Num>
      <Text className={`font-sans-medium text-xs ${rankText[rank.token]}`}>{rank.name}</Text>
    </View>
  );
}

/** Name over college (or nothing when they have not chosen one). */
export function PlayerLine({ player, you }: { player?: PlayerRef; you?: boolean }) {
  return (
    <View className="flex-1 gap-0.5">
      <Text numberOfLines={1} className="font-sans-semibold text-base text-text">
        {playerName(player)}
        {you ? <Text className="font-sans text-sm text-accent"> · you</Text> : null}
      </Text>
      {player?.college ? (
        <Text numberOfLines={1} className="font-sans text-xs text-text-muted">
          {player.college.name}
        </Text>
      ) : null}
    </View>
  );
}

/** A red line for a failed request; read out when it appears. */
export function ErrorLine({ children }: { children: string }) {
  return (
    <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
      ✕ {children}
    </Text>
  );
}
