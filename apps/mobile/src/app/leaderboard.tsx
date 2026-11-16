import {
  Board,
  Format,
  boardLabel,
  boardRankText,
  playerName,
  profileKey,
  type GetLeaderboardResponse,
  type LeaderboardEntry,
} from '@arena/core';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { ErrorLine, PlayerLine, RankedRating } from '@/components/player';
import { Button, Card, Chip, Muted, Num, Screen } from '@/components/ui';
import { errorText, profiles } from '@/lib/api';
import { BOARDS, FORMATS, formatName } from '@/lib/profile';

function Row({ entry, you, rankLabel }: { entry: LeaderboardEntry; you: boolean; rankLabel?: string }) {
  const name = playerName(entry.player);
  const open = () => entry.player && router.push({ pathname: '/profile/[handle]', params: { handle: profileKey(entry.player) } });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${rankLabel ?? `Rank ${entry.rank}`}, ${name}${you ? ', you' : ''}, rating ${entry.rating}, ${entry.games} games`}
      onPress={open}
      className={`min-h-14 flex-row items-center gap-3 rounded-xl px-3 py-2 active:opacity-80 ${
        you ? 'border border-accent bg-surface-2' : 'bg-surface'
      }`}>
      <Num className="w-10 text-base text-text-muted">{entry.rank}</Num>
      <PlayerLine player={entry.player} you={you} />
      <Text className="font-sans text-xs text-text-muted">
        <Num className="text-xs text-text-muted">{entry.games}</Num> {entry.games === 1 ? 'game' : 'games'}
      </Text>
      <RankedRating rating={entry.rating} />
    </Pressable>
  );
}

export default function Leaderboard() {
  const [format, setFormat] = useState<Format>(FORMATS[0]);
  // `?board=friends` opens on the Friends board (from the friends screen).
  const params = useLocalSearchParams<{ board?: string }>();
  const [board, setBoard] = useState<Board>(params.board === 'friends' ? Board.FRIENDS : Board.GLOBAL);
  const [res, setRes] = useState<GetLeaderboardResponse>();
  const [error, setError] = useState<string>();

  useFocusEffect(
    useCallback(() => {
      let live = true;
      setRes(undefined);
      setError(undefined);
      profiles
        .getLeaderboard({ format, board })
        .then((r) => live && setRes(r))
        .catch((e) => live && setError(errorText(e)));
      return () => {
        live = false;
      };
    }, [format, board]),
  );

  const meId = res?.me?.player?.playerId;
  const meShown = !!meId && !!res?.entries.some((e) => e.player?.playerId === meId);
  const others = res?.entries.filter((e) => e.player?.playerId !== meId).length ?? 0;

  function body() {
    if (error) return <ErrorLine>{`Could not load the leaderboard: ${error}`}</ErrorLine>;
    if (!res) return <Muted>Loading…</Muted>;
    if (board === Board.COLLEGE && !res.college) {
      return (
        <Card className="gap-3">
          <Muted>Choose your college to see how you stack up against classmates.</Muted>
          <Button label="Set your college" onPress={() => router.push('/me')} />
        </Card>
      );
    }
    return (
      <View className="gap-2">
        {board === Board.COLLEGE && res.college && (
          <Text className="font-sans-medium text-sm text-text">
            {res.college.name} · <Num className="text-sm">{res.total}</Num> {res.total === 1 ? 'player' : 'players'}
          </Text>
        )}
        {res.entries.length === 0 ? (
          board !== Board.FRIENDS && <Muted>No rated {formatName[format]} games on this board yet.</Muted>
        ) : (
          res.entries.map((e) => <Row key={e.player?.playerId ?? e.rank} entry={e} you={e.player?.playerId === meId} />)
        )}
        {res.me && !meShown && (
          <View className="gap-1 border-t border-border pt-2">
            <Muted>{boardRankText(res.me.rank, res.total)}</Muted>
            <Row entry={res.me} you rankLabel={boardRankText(res.me.rank, res.total)} />
          </View>
        )}
        {board === Board.FRIENDS && others === 0 && (
          <Card className="gap-3">
            <Muted>Your friends show up here once they have played. Add some to compare ratings.</Muted>
            <Button variant="secondary" label="Find friends" onPress={() => router.push('/friends')} />
          </Card>
        )}
      </View>
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        <View className="flex-row gap-2">
          {FORMATS.map((f) => (
            <Chip key={f} label={formatName[f] ?? ''} selected={format === f} onPress={() => setFormat(f)} />
          ))}
        </View>
        <View accessibilityRole="tablist" className="flex-row rounded-xl border border-border bg-surface p-1">
          {BOARDS.map((b) => (
            <Pressable
              key={b}
              accessibilityRole="tab"
              accessibilityState={{ selected: board === b }}
              accessibilityLabel={boardLabel[b]}
              onPress={() => setBoard(b)}
              className={`min-h-11 flex-1 items-center justify-center rounded-lg active:opacity-80 ${board === b ? 'bg-surface-2' : ''}`}>
              <Text className={`font-sans-medium text-sm ${board === b ? 'text-text' : 'text-text-muted'}`}>
                {board === b ? '✓ ' : ''}
                {boardLabel[b]}
              </Text>
            </Pressable>
          ))}
        </View>
        {body()}
      </ScrollView>
    </Screen>
  );
}
