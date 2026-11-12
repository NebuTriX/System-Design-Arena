import type { Scenario, ScenarioInfo } from '@arena/core';
import { Text, View } from 'react-native';

import { TrafficChart } from '@/components/traffic-chart';
import { Card, Heading, Muted, Num } from '@/components/ui';
import { chaosBlurb, chaosLabel, shapeLabel, tierLabel } from '@/lib/labels';

/** The match's scenario, traffic and chaos in plain words, so players can plan before they build. */
export function MatchBrief({ scenario, info, failed }: { scenario?: Scenario; info?: ScenarioInfo; failed: boolean }) {
  const tier = info ? tierLabel[info.tier] : undefined;
  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-2">
        <View className="flex-1">
          <Heading>{info?.title || 'This match'}</Heading>
        </View>
        {tier && (
          <View className="rounded-full border border-border px-2 py-0.5">
            <Text className="font-sans text-xs text-text-muted">{tier}</Text>
          </View>
        )}
      </View>
      {info?.brief ? <Text className="font-sans text-sm leading-5 text-text">{info.brief}</Text> : null}
      {scenario ? (
        <>
          <View className="gap-1 rounded-xl bg-surface-2 p-3">
            <Text className="font-sans-semibold text-text">{shapeLabel[scenario.shape]}</Text>
            <TrafficChart scenario={scenario} />
            <Muted>
              <Num className="text-sm">{scenario.baseRps}</Num> → <Num className="text-sm">{scenario.peakRps}</Num> requests/s over{' '}
              <Num className="text-sm">{scenario.ticks}</Num> ticks, <Num className="text-sm">{scenario.writePct}%</Num> writes
            </Muted>
          </View>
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
