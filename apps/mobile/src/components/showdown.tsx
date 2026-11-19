// Small Weekly Showdown pieces shared by the showdown screens and home.
import { countdownText, nextChange, phaseAt, phaseLabel, type WeeklyShowdown } from '@arena/core';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Num } from '@/components/ui';
import { phaseBadge } from '@/lib/showdown';

/** The phase as a badge (symbol and word, so colour is not the only signal) and the time to the next change. */
export function PhaseLine({ showdown, now }: { showdown: WeeklyShowdown; now: number }) {
  const phase = phaseAt(showdown, now);
  const next = nextChange(showdown, now);
  const badge = phaseBadge(phase);
  return (
    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
      <View className={`rounded-full border px-2.5 py-0.5 ${badge.className}`}>
        <Text className={`font-sans-semibold text-xs ${badge.className}`}>
          {badge.symbol} {phaseLabel[phase]}
        </Text>
      </View>
      {next && (
        <Text accessibilityRole="timer" className="font-sans text-sm text-text-muted">
          {next.label} <Num className="text-lg">{countdownText(next.at - now)}</Num>
        </Text>
      )}
    </View>
  );
}

/** A small bordered label, such as a scenario's budget or chaos. */
export function Pill({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <View className="rounded-full border border-border px-2 py-0.5">
      <Text className={`font-sans text-xs text-text ${className}`}>{children}</Text>
    </View>
  );
}
