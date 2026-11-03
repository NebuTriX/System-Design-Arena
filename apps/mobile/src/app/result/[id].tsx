import { Format, SubmissionStatus, type Submission } from '@arena/core';
import { buildReplay } from '@arena/replay';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { ReplayView } from '@/components/replay-view';
import { Button, Card, Heading, Meter, Muted, Num, Screen } from '@/components/ui';
import { matches } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { describe, tipText } from '@/lib/review';
import { recallMatch, settleScore } from '@/lib/session';
import { useCountUp } from '@/lib/use-count-up';

const POLL_MS = 700;
const MAX_POLLS = 60;

const TONE_TEXT = { good: 'text-ok', bad: 'text-fail', neutral: 'text-text-muted' } as const;

export default function Result() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [sub, setSub] = useState<Submission>();
  const [error, setError] = useState<string>();
  const [rematching, setRematching] = useState(false);

  // The worker scores the submission asynchronously, so poll until it is done.
  useEffect(() => {
    let live = true;
    let polls = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const r = await matches.getSubmission({ id });
        if (!live) return;
        setSub(r.submission);
        const s = r.submission?.status;
        const done = s === SubmissionStatus.SCORED || s === SubmissionStatus.FAILED;
        if (!done && ++polls < MAX_POLLS) timer = setTimeout(poll, POLL_MS);
        else if (!done) setError('Still waiting for the simulator. Try again in a moment.');
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    };
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id]);

  const result = sub?.status === SubmissionStatus.SCORED ? sub.result : undefined;
  const replay = useMemo(() => (result ? buildReplay(result, sub?.design) : undefined), [result, sub?.design]);
  const matchId = sub?.matchId ?? '';
  const score = result?.summary?.score;
  const before = useMemo(
    () => (score === undefined ? undefined : settleScore(id, matchId, score)),
    [id, matchId, score],
  );
  const held = !!result && !result.failure;

  // Land the result with a haptic.
  useEffect(() => {
    if (!result) return;
    if (held) haptics.victory();
    else haptics.defeat();
  }, [result, held]);

  const shown = useCountUp(result?.summary?.score);

  // A match played in the free-form builder is a Blitz one; rematches stay in it.
  const freeForm = recallMatch(matchId)?.graph !== undefined;
  const builderRoute = freeForm ? '/blitz/[id]' : '/match/[id]';

  async function newMatch() {
    setRematching(true);
    try {
      const r = await matches.createMatch({ format: freeForm ? Format.BLITZ : Format.QUICK_BUILD });
      if (r.match) router.replace({ pathname: builderRoute, params: { id: r.match.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRematching(false);
    }
  }

  const failed = sub?.status === SubmissionStatus.FAILED;
  const sum = result?.summary;
  const review = result?.review;
  const headline = review?.headline ? describe(review.headline) : undefined;
  const tip = review ? tipText(review.tip) : '';
  const improved = before !== undefined && sum !== undefined && sum.score > before;

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        {!replay && !failed && !error && (
          <Card className="gap-1">
            <Heading>Simulating…</Heading>
            <Muted>The server is running your design against the seeded chaos.</Muted>
          </Card>
        )}

        {failed && (
          <Card className="gap-1">
            <Heading>✕ The simulation could not run</Heading>
            <Muted>{sub?.error || 'Unknown error.'}</Muted>
          </Card>
        )}

        {error && (
          <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
            ✕ {error}
          </Text>
        )}

        {replay && sum && (
          <>
            <Card className={`gap-3 ${held ? 'border-ok' : 'border-fail'}`}>
              <View className="flex-row items-baseline justify-between">
                <Text className={`font-sans-semibold text-base ${held ? 'text-ok' : 'text-fail'}`}>
                  {held ? '✓ Held' : '✕ Fell'}
                </Text>
                <Muted>Ranked result</Muted>
              </View>
              <Num className="text-6xl">{shown}</Num>
              {before !== undefined && (
                <Muted>
                  {improved ? `▲ Up ${sum.score - before} on your best of ` : `Your best is `}
                  <Num className="text-sm">{improved ? before : Math.max(before, sum.score)}</Num>
                </Muted>
              )}

              <View className="gap-2">
                {[
                  { label: 'Reliability', value: sum.reliabilityPoints, max: 700 },
                  { label: 'Latency', value: sum.latencyPoints, max: 200 },
                  { label: 'Efficiency', value: sum.efficiencyPoints, max: 100 },
                ].map((p) => (
                  <View key={p.label} className="gap-1">
                    <View className="flex-row justify-between">
                      <Muted>{p.label}</Muted>
                      <Num className="text-sm">
                        {p.value} / {p.max}
                      </Num>
                    </View>
                    <Meter value={p.value} max={p.max} tone={p.value >= p.max * 0.8 ? 'ok' : p.value >= p.max * 0.4 ? 'warn' : 'fail'} label={`${p.label} ${p.value} of ${p.max}`} />
                  </View>
                ))}
              </View>
              <View className="flex-row justify-between">
                <Muted>
                  Availability <Num className="text-sm">{(sum.availabilityPermille / 10).toFixed(1)}%</Num>
                </Muted>
                <Muted>
                  Latency <Num className="text-sm">{sum.avgLatencyMs}ms</Num>
                </Muted>
                <Muted>
                  Cost{' '}
                  <Num className="text-sm">
                    {sum.cost}/{sum.budget || '–'}
                  </Num>
                </Muted>
              </View>
            </Card>

            {headline && (
              <Card className="gap-3">
                <View className="gap-1">
                  <Text className={`font-sans-semibold text-lg ${TONE_TEXT[headline.tone]}`}>
                    {headline.symbol} {headline.title}
                  </Text>
                  <Muted>{headline.body}</Muted>
                </View>
                {review?.decisions.map((d, i) => {
                  const line = describe(d);
                  return (
                    <View key={i} className="gap-0.5 rounded-xl bg-surface-2 p-3">
                      <Text className={`font-sans-semibold ${TONE_TEXT[line.tone]}`}>
                        {line.symbol} {line.title}
                      </Text>
                      <Muted>{line.body}</Muted>
                    </View>
                  );
                })}
                {tip !== '' && (
                  <View className="rounded-xl border border-accent p-3">
                    <Text className="font-sans-medium text-sm text-text">Try this: {tip}</Text>
                  </View>
                )}
              </Card>
            )}

            <ReplayView replay={replay} design={sub?.design} />
          </>
        )}

        <View className="gap-2">
          {matchId !== '' && (
            <Button
              label="Try this match again"
              onPress={() => router.replace({ pathname: builderRoute, params: { id: matchId } })}
            />
          )}
          <Button variant="secondary" label={rematching ? 'Starting…' : 'New match'} onPress={newMatch} disabled={rematching} />
        </View>
      </ScrollView>
    </Screen>
  );
}
