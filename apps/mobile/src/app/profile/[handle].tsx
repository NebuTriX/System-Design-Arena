import {
  Format,
  FriendState,
  clanKey,
  clanTag,
  clanTypeLabel,
  friendAction,
  heatmap,
  playerName,
  ratingIn,
  ratingSeries,
  seriesPoints,
  streakText,
  type HeatLevel,
  type Profile,
} from '@arena/core';
import { color } from '@arena/config';
import { Code } from '@connectrpc/connect';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';

import { ErrorLine, RankedRating } from '@/components/player';
import { Button, Card, Chip, Heading, Muted, Num, Screen } from '@/components/ui';
import { daily, errorText, isCode, profiles } from '@/lib/api';
import { FORMATS, formatName, indiaToday, shortDate } from '@/lib/profile';

const GRAPH_HEIGHT = 120;
const WEEKS = 26;

/** Rank and rating per format, or "not played yet". */
function Ratings({ profile }: { profile: Profile }) {
  return (
    <View className="flex-row gap-2">
      {FORMATS.map((f) => {
        const r = ratingIn(profile.ratings, f);
        return (
          <View key={f} className="flex-1 gap-1 rounded-xl bg-surface-2 p-3">
            <Muted>{formatName[f]}</Muted>
            {r ? (
              <View className="flex-row items-end justify-between">
                <Text className="font-sans text-xs text-text-muted">
                  <Num className="text-xs text-text-muted">{r.games}</Num> {r.games === 1 ? 'game' : 'games'}
                </Text>
                <RankedRating rating={r.rating} size="text-xl" />
              </View>
            ) : (
              <Text className="font-sans text-sm text-text-muted">Not played yet</Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

/** The rating after each rated game in one format, as a line. */
function RatingGraph({ profile }: { profile: Profile }) {
  const [format, setFormat] = useState<Format>(FORMATS[0]);
  const [width, setWidth] = useState(0);
  const series = useMemo(() => ratingSeries(profile.history, format), [profile.history, format]);
  const games = series.values.length - 1;
  const first = series.values[0] ?? 0;
  const last = series.values[series.values.length - 1] ?? first;
  return (
    <Card className="gap-3">
      <Heading>Rating</Heading>
      <View className="flex-row gap-2">
        {FORMATS.map((f) => (
          <Chip key={f} label={formatName[f] ?? ''} selected={format === f} onPress={() => setFormat(f)} />
        ))}
      </View>
      {games === 0 ? (
        <Muted>No rated {formatName[format]} games yet.</Muted>
      ) : (
        <>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={`Rating graph over ${games} games, from ${first} to ${last}, lowest ${series.min}, highest ${series.max}`}
            className="rounded-xl bg-surface-2"
            style={{ height: GRAPH_HEIGHT }}
            onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
            {width > 0 && (
              <Svg width={width} height={GRAPH_HEIGHT}>
                <Polyline
                  points={seriesPoints(series, width, GRAPH_HEIGHT, 8)}
                  fill="none"
                  stroke={color('dark', 'accent')}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </Svg>
            )}
          </View>
          <View className="flex-row justify-between">
            <Text className="font-sans text-xs text-text-muted">
              Start <Num className="text-xs">{first}</Num>
            </Text>
            <Text className="font-sans text-xs text-text-muted">
              Low <Num className="text-xs">{series.min}</Num> · High <Num className="text-xs">{series.max}</Num>
            </Text>
            <Text className="font-sans text-xs text-text-muted">
              Now <Num className="text-xs">{last}</Num>
            </Text>
          </View>
        </>
      )}
    </Card>
  );
}

const CELL: Record<HeatLevel, string> = {
  none: 'border border-border bg-surface-2',
  played: 'bg-warn',
  solved: 'bg-ok',
  future: '',
};

/** Daily Outage days over the last six months: one square per day, weeks as columns. */
function StreakHeatmap({ profile, today }: { profile: Profile; today: string }) {
  const weeks = useMemo(() => heatmap(profile.days, today, WEEKS), [profile.days, today]);
  const cells = weeks.flat();
  const solved = cells.filter((c) => c.level === 'solved').length;
  const played = cells.filter((c) => c.level === 'played').length;
  return (
    <Card className="gap-3">
      <View className="flex-row items-baseline justify-between">
        <Heading>Daily Outage</Heading>
        <Text className="font-sans-medium text-xs text-accent">🔥 {streakText(profile.streak)}</Text>
      </View>
      <Text className="font-sans text-sm text-text-muted">
        Best <Num className="text-sm">{profile.streak?.best ?? 0}</Num> · Solved{' '}
        <Num className="text-sm">{profile.streak?.solved ?? 0}</Num> of <Num className="text-sm">{profile.streak?.played ?? 0}</Num>
      </Text>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Last ${WEEKS} weeks: ${solved} days solved, ${played} played but not solved`}
        className="flex-row gap-0.5">
        {weeks.map((col) => (
          <View key={col[0]?.date} className="gap-0.5">
            {col.map((c) => (
              <View key={c.date} className={`h-2.5 w-2.5 rounded-sm ${CELL[c.level]}`} />
            ))}
          </View>
        ))}
      </View>
      <View className="flex-row flex-wrap items-center gap-3">
        <Legend cell={CELL.solved} label="Solved" />
        <Legend cell={CELL.played} label="Played" />
        <Legend cell={CELL.none} label="Missed" />
      </View>
    </Card>
  );
}

function Legend({ cell, label }: { cell: string; label: string }) {
  return (
    <View className="flex-row items-center gap-1.5">
      <View className={`h-2.5 w-2.5 rounded-sm ${cell}`} />
      <Text className="font-sans text-xs text-text-muted">{label}</Text>
    </View>
  );
}

function BestRuns({ profile }: { profile: Profile }) {
  return (
    <Card className="gap-2">
      <Heading>Best runs</Heading>
      {profile.best.length === 0 ? (
        <Muted>No ranked runs yet.</Muted>
      ) : (
        profile.best.map((b) => (
          <Pressable
            key={b.submissionId}
            accessibilityRole="button"
            accessibilityLabel={`${b.scenarioTitle}, ${formatName[b.format] ?? ''}, score ${b.score}, ${shortDate(b.at)}. Open the replay.`}
            onPress={() => router.push({ pathname: '/result/[id]', params: { id: b.submissionId } })}
            className="min-h-11 flex-row items-center gap-3 rounded-xl bg-surface-2 px-3 py-2 active:opacity-80">
            <View className="flex-1 gap-0.5">
              <Text numberOfLines={1} className="font-sans-medium text-sm text-text">
                {b.scenarioTitle}
              </Text>
              <Text className="font-sans text-xs text-text-muted">
                {formatName[b.format] ?? ''} ·{shortDate(b.at)}
              </Text>
            </View>
            <Num className="text-lg">{b.score}</Num>
            <Text className="font-sans text-text-muted">›</Text>
          </Pressable>
        ))
      )}
    </Card>
  );
}

export default function ProfileScreen() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  const [profile, setProfile] = useState<Profile>();
  const [today, setToday] = useState(indiaToday());
  const [error, setError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [needsHandle, setNeedsHandle] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await profiles.getProfile({ handle: handle ?? '' });
    setProfile(r.profile);
  }, [handle]);

  // Refetch when the screen comes back into view, e.g. after editing the profile.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      profiles
        .getProfile({ handle: handle ?? '' })
        .then((r) => live && setProfile(r.profile))
        .catch((e) => live && setError(errorText(e)));
      daily
        .getStreak({})
        .then((r) => live && r.today && setToday(r.today))
        .catch(() => {});
      return () => {
        live = false;
      };
    }, [handle]),
  );

  async function friendPress() {
    const p = profile;
    if (!p?.player || busy) return;
    const what = friendAction[p.friend]?.action;
    const target = p.player.handle;
    if (!what || !target) return;
    setBusy(true);
    setActionError(undefined);
    setNeedsHandle(false);
    try {
      if (what === 'send') await profiles.sendFriendRequest({ handle: target });
      else if (what === 'accept') await profiles.answerFriendRequest({ handle: target, accept: true });
      else await profiles.removeFriend({ handle: target });
      await load();
    } catch (e) {
      if (isCode(e, Code.FailedPrecondition)) setNeedsHandle(true);
      else setActionError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!profile?.player) {
    return (
      <Screen>
        <View className="flex-1 justify-center p-4">
          {error ? <ErrorLine>{`Could not load this profile: ${error}`}</ErrorLine> : <Muted>Loading profile…</Muted>}
        </View>
      </Screen>
    );
  }

  const self = profile.friend === FriendState.SELF;
  const action = friendAction[profile.friend];
  const name = playerName(profile.player);
  const clan = profile.player.clan;

  return (
    <Screen>
      <Stack.Screen options={{ title: self ? 'Your profile' : name }} />
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        <Card className="gap-3">
          <View className="gap-0.5">
            <Text accessibilityRole="header" className="font-sans-semibold text-2xl text-text">
              {name}
            </Text>
            {clan ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`Clan ${clan.tag}, ${clan.name}, ${clanTypeLabel[clan.type]}. Open the clan page.`}
                onPress={() => router.push({ pathname: '/clan/[tag]', params: { tag: clanKey(clan) } })}
                className="min-h-11 flex-row items-center gap-1 active:opacity-80">
                <Text numberOfLines={1} className="flex-1 font-sans text-sm text-text-muted">
                  <Text className="font-mono-medium text-sm text-text">{clanTag(clan)}</Text> {clan.name} · {clanTypeLabel[clan.type]}
                </Text>
                <Text className="font-sans-medium text-sm text-accent">Clan ›</Text>
              </Pressable>
            ) : (
              <Muted>No clan</Muted>
            )}
            {profile.joined && <Muted>Joined {shortDate(profile.joined)}</Muted>}
          </View>
          <Ratings profile={profile} />
          {self ? (
            <Button variant="secondary" label={profile.player.handle ? 'Edit profile' : 'Claim your handle'} onPress={() => router.push('/me')} />
          ) : action?.action && profile.player.handle ? (
            <Button
              variant={action.action === 'remove' ? 'secondary' : 'primary'}
              label={busy ? 'Working…' : action.label}
              onPress={friendPress}
              disabled={busy}
            />
          ) : null}
          {needsHandle && (
            <View className="gap-2">
              <ErrorLine>Claim a handle first: friends find each other by handle.</ErrorLine>
              <Button variant="secondary" label="Claim your handle" onPress={() => router.push('/me')} />
            </View>
          )}
          {actionError && <ErrorLine>{actionError}</ErrorLine>}
        </Card>
        <RatingGraph profile={profile} />
        <StreakHeatmap profile={profile} today={today} />
        <BestRuns profile={profile} />
      </ScrollView>
    </Screen>
  );
}
