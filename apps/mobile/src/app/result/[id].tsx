import { Format, SubmissionStatus, type Submission } from '@arena/core';
import { buildReplay } from '@arena/replay';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { ReplayView } from '@/components/replay-view';
import { Button, Card, Heading, Muted, Num, Screen } from '@/components/ui';
import { matches } from '@/lib/api';
import { failureReasonLabel } from '@/lib/labels';

const POLL_MS = 700;
const MAX_POLLS = 60;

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

  const replay = useMemo(
    () => (sub?.status === SubmissionStatus.SCORED && sub.result ? buildReplay(sub.result, sub.design) : undefined),
    [sub],
  );

  async function rematch() {
    setRematching(true);
    try {
      const r = await matches.createMatch({ format: Format.QUICK_BUILD });
      if (r.match) router.replace({ pathname: '/match/[id]', params: { id: r.match.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRematching(false);
    }
  }

  const failed = sub?.status === SubmissionStatus.FAILED;
  const sum = sub?.result?.summary;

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
            <Card className="gap-2">
              <Muted>Ranked result</Muted>
              <Num className="text-5xl">{replay.score}</Num>
              <View className="flex-row justify-between">
                <Muted>
                  Availability <Num className="text-sm">{(replay.availabilityPermille / 10).toFixed(1)}%</Num>
                </Muted>
                <Muted>
                  Latency <Num className="text-sm">{sum.avgLatencyMs}ms</Num>
                </Muted>
              </View>
              <Muted>
                {replay.failure
                  ? `✕ Failed at tick ${replay.failure.tick}: ${replay.failure.nodeId} ${failureReasonLabel[replay.failure.reason] ?? ''}`
                  : '● Held for the whole run'}
              </Muted>
              <Muted>
                Dropped <Num className="text-sm">{String(sum.dropped)}</Num> of{' '}
                <Num className="text-sm">{String(sum.offered)}</Num> requests
              </Muted>
            </Card>

            <ReplayView replay={replay} />
          </>
        )}

        <Button label={rematching ? 'Starting…' : 'Rematch'} onPress={rematch} disabled={rematching} />
      </ScrollView>
    </Screen>
  );
}
