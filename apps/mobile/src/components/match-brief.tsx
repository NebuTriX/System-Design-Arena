import type { Scenario } from '@arena/core';
import { Text, View } from 'react-native';

import { Card, Heading, Muted, Num } from '@/components/ui';
import { chaosBlurb, chaosLabel } from '@/lib/labels';

/** The match's traffic and chaos in plain words, so players can plan before they build. */
export function MatchBrief({ scenario, failed }: { scenario?: Scenario; failed: boolean }) {
  return (
    <Card className="gap-3">
      <Heading>This match</Heading>
      {scenario ? (
        <>
          <Muted>
            <Num className="text-sm">{scenario.baseRps}</Num> → <Num className="text-sm">{scenario.peakRps}</Num> requests/s over{' '}
            <Num className="text-sm">{scenario.ticks}</Num> ticks, <Num className="text-sm">{scenario.writePct}%</Num> writes
          </Muted>
          {scenario.chaos.map((c) => (
            <View key={c} className="gap-0.5 rounded-xl bg-surface-2 p-3">
              <Text className="font-sans-semibold text-warn">⚡ {chaosLabel[c] ?? 'Chaos'}</Text>
              <Muted>{chaosBlurb[c] ?? ''}</Muted>
            </View>
          ))}
        </>
      ) : (
        <Muted>{failed ? 'Could not load the match.' : 'Loading…'}</Muted>
      )}
    </Card>
  );
}
