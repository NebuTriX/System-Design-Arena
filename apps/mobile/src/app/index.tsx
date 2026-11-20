import {
  Format,
  ShowdownPhase,
  clanKey,
  phaseAt,
  profileKey,
  streakText,
  type GetShowdownResponse,
  type GetStreakResponse,
  type Me,
  type Rating,
} from '@arena/core';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { RankBadge } from '@/components/opponent';
import { ClanLine } from '@/components/player';
import { PhaseLine } from '@/components/showdown';
import { Button, Card, Heading, Muted, Num, Screen } from '@/components/ui';
import { daily, matches, profiles, showdowns } from '@/lib/api';
import { requestWord } from '@/lib/profile';
import { startText } from '@/lib/showdown';
import { useNow } from '@/lib/use-showdown';

/** Who you are, with the way to your profile, the leaderboard and friends. Hidden until the server answers. */
function YouCard({ me }: { me?: Me }) {
  if (!me?.player) return null;
  const player = me.player;
  if (!player.handle) {
    return (
      <Card className="gap-3">
        <Heading>Claim your handle</Heading>
        <Muted>Pick a name so friends can find you and you show up on leaderboards.</Muted>
        <Button label="Claim your handle" onPress={() => router.push('/me')} />
      </Card>
    );
  }
  const n = me.incomingRequests;
  const pill = 'min-h-11 flex-1 flex-row items-center justify-center gap-1 rounded-xl border border-border bg-surface-2 px-3 active:opacity-80';
  return (
    <Card className="gap-3">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Your profile, ${player.handle}${player.clan ? `, clan ${player.clan.tag} ${player.clan.name}` : ''}`}
        onPress={() => router.push({ pathname: '/profile/[handle]', params: { handle: profileKey(player) } })}
        className="min-h-11 flex-row items-center justify-between active:opacity-80">
        <View className="flex-1">
          <Text numberOfLines={1} className="font-sans-semibold text-lg text-text">
            {player.handle}
          </Text>
          {player.clan && <ClanLine clan={player.clan} />}
        </View>
        <Text className="font-sans-medium text-sm text-accent">Profile ›</Text>
      </Pressable>
      <View className="flex-row gap-2">
        <Pressable accessibilityRole="button" accessibilityLabel="Leaderboard" onPress={() => router.push('/leaderboard')} className={pill}>
          <Text className="font-sans-semibold text-sm text-text">Leaderboard</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={n > 0 ? `Friends, ${n} ${requestWord(n)}` : 'Friends'}
          onPress={() => router.push('/friends')}
          className={`${pill} ${n > 0 ? 'border-accent' : ''}`}>
          <Text className="font-sans-semibold text-sm text-text">Friends</Text>
          {n > 0 && (
            <Text className="font-sans text-sm text-accent">
              · <Num className="text-sm text-accent">{n}</Num> {requestWord(n)}
            </Text>
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={player.clan ? `Your clan, ${player.clan.name}` : 'Find a clan'}
          onPress={() =>
            player.clan ? router.push({ pathname: '/clan/[tag]', params: { tag: clanKey(player.clan) } }) : router.push('/clans')
          }
          className={pill}>
          <Text className="font-sans-semibold text-sm text-text">Clan</Text>
        </Pressable>
      </View>
    </Card>
  );
}

/** This week's showdown: phase, a ticking countdown and the way in. Hidden until the server answers. */
function ShowdownCard({ res }: { res?: GetShowdownResponse }) {
  const now = useNow();
  const sd = res?.showdown;
  if (!sd) return null;
  const phase = phaseAt(sd, now);
  const live = phase === ShowdownPhase.BUILD || phase === ShowdownPhase.HACK;
  const blurb =
    phase === ShowdownPhase.UPCOMING
      ? `${startText(sd.starts)}. Three scenarios, 45 minutes to build on the web, then 15 minutes to hack rivals.`
      : phase === ShowdownPhase.BUILD
        ? 'Building is open in the web app. Follow the standings here.'
        : phase === ShowdownPhase.HACK
          ? 'Hacking is open: throw one more chaos event at a rival’s design.'
          : 'This week’s showdown is over. See the final standings.';
  return (
    <Card className={`gap-3 ${live ? 'border-warn' : ''}`}>
      <View className="flex-row items-baseline justify-between gap-2">
        <Heading>Weekly Showdown</Heading>
        <Num className="text-xs text-text-muted">#{sd.number}</Num>
      </View>
      <Text className="font-sans-medium text-base text-text">{sd.title}</Text>
      <PhaseLine showdown={sd} now={now} />
      <Muted>{blurb}</Muted>
      <Button
        label={phase === ShowdownPhase.HACK ? 'Hack a rival' : phase === ShowdownPhase.UPCOMING ? 'How it works' : 'See the standings'}
        variant={live ? 'primary' : 'secondary'}
        onPress={() => router.push('/showdown')}
      />
    </Card>
  );
}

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
  const [me, setMe] = useState<Me>();
  const [showdown, setShowdown] = useState<GetShowdownResponse>();

  // Refresh ratings, the streak and the showdown whenever home comes back into view.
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
      profiles
        .getMe({})
        .then((r) => live && setMe(r.me))
        .catch(() => {});
      showdowns
        .getShowdown({})
        .then((r) => live && setShowdown(r))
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
        <YouCard me={me} />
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
        <ShowdownCard res={showdown} />
        <Card className="gap-3">
          <View className="flex-row items-baseline justify-between">
            <Heading>Quick Build</Heading>
            <RatingLine rating={ratingOf(Format.QUICK_BUILD)} />
          </View>
          <Muted>Three minutes against a player near your rating: pick the parts on a fixed path, then both designs face the same chaos.</Muted>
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
