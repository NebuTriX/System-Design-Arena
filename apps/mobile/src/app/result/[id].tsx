import { Format, Outcome, SubmissionStatus, outcomeLabel, rankOf, unratedText, type Submission } from '@arena/core';
import { buildReplay } from '@arena/replay';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { RankBadge } from '@/components/opponent';
import { ReplayView } from '@/components/replay-view';
import { Button, Card, Chip, Heading, Meter, Muted, Num, Screen } from '@/components/ui';
import { matches } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { rankText } from '@/lib/rank';
import { describe, tipText } from '@/lib/review';
import { recallMatch, settleScore } from '@/lib/session';
import { useCountUp } from '@/lib/use-count-up';

const POLL_MS = 700;
const MAX_POLLS = 60;

const TONE_TEXT = { good: 'text-ok', bad: 'text-fail', neutral: 'text-text-muted' } as const;

/** Who won, both scores, and what it did to the rating (or why it did nothing). */
function ShowdownCard({ sub, score }: { sub: Submission; score: number }) {
  const sd = sub.showdown;
  if (!sd?.opponent) {
    return (
      <Card>
        <Muted>{unratedText[sub.unrated] ?? 'Practice match.'}</Muted>
      </Card>
    );
  }
  const theirs = sd.opponentResult?.summary?.score ?? 0;
  const tone = sd.outcome === Outcome.WIN ? 'text-ok' : sd.outcome === Outcome.LOSS ? 'text-fail' : 'text-text';
  const symbol = sd.outcome === Outcome.WIN ? '▲' : sd.outcome === Outcome.LOSS ? '▼' : '=';
  const rc = sd.rating;
  const delta = rc ? rc.after - rc.before : 0;
  const promoted = rc && rankOf(rc.after).token !== rankOf(rc.before).token;
  return (
    <Card className={`gap-3 ${sd.outcome === Outcome.WIN ? 'border-ok' : sd.outcome === Outcome.LOSS ? 'border-fail' : ''}`}>
      <View className="gap-0.5">
        <Text accessibilityRole="header" className={`font-sans-semibold text-2xl ${tone}`}>
          {symbol} {outcomeLabel[sd.outcome] ?? 'Scored'}
        </Text>
        <Text className="font-sans text-sm text-text-muted">
          vs {sd.opponent.name} <RankBadge rating={sd.opponent.rating} />
        </Text>
      </View>
      <View className="flex-row gap-2">
        <View className="flex-1 items-center rounded-xl bg-surface-2 p-2">
          <Muted>You</Muted>
          <Num className="text-3xl">{score}</Num>
        </View>
        <View className="flex-1 items-center rounded-xl bg-surface-2 p-2">
          <Muted>{sd.opponent.name}</Muted>
          <Num className="text-3xl">{theirs}</Num>
        </View>
      </View>
      {rc ? (
        <View className="flex-row items-baseline justify-between">
          <Muted>Rating</Muted>
          <Text className="font-mono-medium text-base text-text-muted">
            {rc.before} → <Text className={rankText[rankOf(rc.after).token]}>{rc.after}</Text>{' '}
            <Text className={delta > 0 ? 'text-ok' : delta < 0 ? 'text-fail' : 'text-text-muted'}>
              ({delta > 0 ? '+' : ''}
              {delta})
            </Text>
          </Text>
        </View>
      ) : (
        <Muted>{unratedText[sub.unrated] ?? 'Not rated.'}</Muted>
      )}
      {promoted && <Text className={`font-sans-semibold text-sm ${rankText[rankOf(rc.after).token]}`}>Now {rankOf(rc.after).name}</Text>}
    </Card>
  );
}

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
  const sd = result ? sub?.showdown : undefined;
  const ghostReplay = useMemo(() => (sd?.opponentResult ? buildReplay(sd.opponentResult, sd.opponentDesign) : undefined), [sd]);
  const [watching, setWatching] = useState<'you' | 'them'>('you');
  const matchId = sub?.matchId ?? '';
  const score = result?.summary?.score;
  const before = useMemo(
    () => (score === undefined ? undefined : settleScore(id, matchId, score)),
    [id, matchId, score],
  );
  const held = !!result && !result.failure;
  // Against a ghost, winning is what counts; alone, holding is.
  const won = sd ? sd.outcome === Outcome.WIN : held;

  // Land the result with a haptic.
  useEffect(() => {
    if (!result) return;
    if (won) haptics.victory();
    else haptics.defeat();
  }, [result, won]);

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

        {replay && sum && sub && <ShowdownCard sub={sub} score={sum.score} />}

        {replay && sum && (
          <>
            <Card className={`gap-3 ${held ? 'border-ok' : 'border-fail'}`}>
              <View className="flex-row items-baseline justify-between">
                <Text className={`font-sans-semibold text-base ${held ? 'text-ok' : 'text-fail'}`}>
                  {held ? '✓ Held' : '✕ Fell'}
                </Text>
                <Muted>Your score</Muted>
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

            {ghostReplay && sd?.opponentDesign && (
              <View className="flex-row gap-2" accessibilityRole="tablist">
                <Chip label="Your replay" selected={watching === 'you'} onPress={() => setWatching('you')} />
                <Chip label={`${sd.opponent?.name ?? 'Opponent'}'s replay`} selected={watching === 'them'} onPress={() => setWatching('them')} />
              </View>
            )}
            {watching === 'them' && ghostReplay && sd?.opponentDesign ? (
              <ReplayView key="them" replay={ghostReplay} design={sd.opponentDesign} />
            ) : (
              <ReplayView key="you" replay={replay} design={sub?.design} />
            )}
          </>
        )}

        <View className="gap-2">
          <Button label={rematching ? 'Finding an opponent…' : 'Next match'} onPress={newMatch} disabled={rematching} />
          {matchId !== '' && (
            <Button
              variant="secondary"
              label="Practise this match again"
              onPress={() => router.replace({ pathname: builderRoute, params: { id: matchId } })}
            />
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}
