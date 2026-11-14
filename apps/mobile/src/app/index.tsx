import { Format, streakText, type GetStreakResponse, type Rating } from '@arena/core';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { RankBadge } from '@/components/opponent';
import { Button, Card, Heading, Muted, Screen } from '@/components/ui';
import { daily, matches } from '@/lib/api';

function RatingLine({ rating }: { rating?: Rating }) {
  if (!rating) return null;
  return (
    <Text className="font-sans text-xs text-text-muted">
      <RankBadge rating={rating.rating} /> · {rating.games === 0 ? 'unrated yet' : `${rating.games} rated`}
    </Text>
  );
}

export default function Home() {
  const [busy, setBusy] = useState<Format>();
  const [error, setError] = useState<string>();
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [streak, setStreak] = useState<GetStreakResponse>();

  // Refresh ratings and the streak whenever home comes back into view.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      matches
        .getRatings({})
        .then((r) => live && setRatings(r.ratings))
        .catch(() => {});
      daily
        .getStreak({})
        .then((r) => live && setStreak(r))
        .catch(() => {});
      return () => {
        live = false;
      };
    }, []),
  );
  const ratingOf = (f: Format) => ratings.find((r) => r.format === f);

  async function play(format: Format) {
    setBusy(format);
    setError(undefined);
    try {
      const res = await matches.createMatch({ format });
      if (!res.match) throw new Error('The server returned no match.');
      // Quick Build fills slots; Blitz is the free-form builder.
      router.push({ pathname: format === Format.BLITZ ? '/blitz/[id]' : '/match/[id]', params: { id: res.match.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerClassName="grow justify-center gap-6 px-4 py-6">
        <View className="gap-2">
          <Text className="font-sans-semibold text-4xl text-text">System Design Arena</Text>
          <Muted>Build an architecture. Survive the chaos. Same seed, same traffic, fair fight.</Muted>
        </View>
        <Card className="gap-3 border-accent">
          <View className="flex-row items-baseline justify-between">
            <Heading>Daily Outage</Heading>
            <Text className="font-sans-medium text-xs text-accent">🔥 {streakText(streak?.streak)}</Text>
          </View>
          <Muted>
            {streak?.playedToday
              ? "✓ Today's outage is done. A new one arrives at midnight (India time)."
              : 'Two minutes to find where today’s outage started and why, then one change to fix it.'}
          </Muted>
          <Button label={streak?.playedToday ? "See today's result" : "Play today's outage"} onPress={() => router.push('/daily')} />
        </Card>
        <Card className="gap-3">
          <View className="flex-row items-baseline justify-between">
            <Heading>Quick Build</Heading>
            <RatingLine rating={ratingOf(Format.QUICK_BUILD)} />
          </View>
          <Muted>Three minutes against a ghost near your rating: pick the parts on a fixed path, then both designs face the same chaos.</Muted>
          <Button
            label={busy === Format.QUICK_BUILD ? 'Finding an opponent…' : 'Play Quick Build'}
            onPress={() => play(Format.QUICK_BUILD)}
            disabled={busy !== undefined}
          />
        </Card>
        <Card className="gap-3">
          <View className="flex-row items-baseline justify-between">
            <Heading>Blitz</Heading>
            <RatingLine rating={ratingOf(Format.BLITZ)} />
          </View>
          <Muted>Ten minutes on a free canvas: wire your own architecture, fork the path or add a queue for writes.</Muted>
          <Button
            label={busy === Format.BLITZ ? 'Finding an opponent…' : 'Play Blitz'}
            variant="secondary"
            onPress={() => play(Format.BLITZ)}
            disabled={busy !== undefined}
          />
          {error && (
            <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
              ✕ Could not reach the server: {error}
            </Text>
          )}
        </Card>
      </ScrollView>
    </Screen>
  );
}
