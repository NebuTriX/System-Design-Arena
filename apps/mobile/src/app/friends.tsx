import {
  FriendState,
  handleProblem,
  playerName,
  profileKey,
  type ListFriendsResponse,
  type Me,
  type PlayerRef,
} from '@arena/core';
import { Code } from '@connectrpc/connect';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { ErrorLine, PlayerLine } from '@/components/player';
import { Button, Card, Field, Heading, Muted, Num, Screen } from '@/components/ui';
import { errorText, isCode, profiles } from '@/lib/api';

function openProfile(p: PlayerRef) {
  router.push({ pathname: '/profile/[handle]', params: { handle: profileKey(p) } });
}

/** A player you can tap to open, with optional buttons on the right. */
function PersonRow({ player, children }: { player?: PlayerRef; children?: ReactNode }) {
  return (
    <View className="min-h-14 flex-row items-center gap-2 rounded-xl bg-surface-2 px-3 py-2">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Open ${playerName(player)}'s profile`}
        onPress={() => player && openProfile(player)}
        className="min-h-11 flex-1 flex-row items-center active:opacity-80">
        <PlayerLine player={player} />
      </Pressable>
      {children}
    </View>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <Card className="gap-2">
      <Text accessibilityRole="header" className="font-sans-semibold text-lg text-text">
        {title} <Num className="text-base text-text-muted">{count}</Num>
      </Text>
      {children}
    </Card>
  );
}

export default function Friends() {
  const [me, setMe] = useState<Me>();
  const [list, setList] = useState<ListFriendsResponse>();
  const [loadError, setLoadError] = useState<string>();
  const [handle, setHandle] = useState('');
  const [tried, setTried] = useState(false);
  const [sent, setSent] = useState<string>();
  const [addError, setAddError] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();

  const refresh = useCallback(async () => {
    const [m, l] = await Promise.all([profiles.getMe({}), profiles.listFriends({})]);
    setMe(m.me);
    setList(l);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      profiles
        .getMe({})
        .then(async (m) => {
          if (!live) return;
          setMe(m.me);
          // Friends need a handle; without one there is nothing to list.
          if (!m.me?.player?.handle) return;
          const l = await profiles.listFriends({});
          if (live) setList(l);
        })
        .catch((e) => live && setLoadError(errorText(e)));
      return () => {
        live = false;
      };
    }, []),
  );

  const problem = tried || handle.length >= 3 ? (handle ? handleProblem(handle) : undefined) : undefined;

  async function add() {
    setTried(true);
    if (!handle || handleProblem(handle) || busy) return;
    setBusy('add');
    setSent(undefined);
    setAddError(undefined);
    try {
      const r = await profiles.sendFriendRequest({ handle });
      setSent(r.state === FriendState.FRIENDS ? `✓ You are now friends with ${handle}.` : `✓ Request sent to ${handle}.`);
      setHandle('');
      setTried(false);
      await refresh();
    } catch (e) {
      if (isCode(e, Code.NotFound)) setAddError(`No player has the handle ${handle}.`);
      else setAddError(errorText(e));
    } finally {
      setBusy(undefined);
    }
  }

  async function act(key: string, run: () => Promise<unknown>) {
    if (busy) return;
    setBusy(key);
    setError(undefined);
    try {
      await run();
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(undefined);
    }
  }

  if (!me) {
    return (
      <Screen>
        <View className="flex-1 justify-center p-4">
          {loadError ? <ErrorLine>{`Could not load your friends: ${loadError}`}</ErrorLine> : <Muted>Loading…</Muted>}
        </View>
      </Screen>
    );
  }

  if (!me.player?.handle) {
    return (
      <Screen>
        <ScrollView contentContainerClassName="gap-3 p-4">
          <Card className="gap-3">
            <Heading>Claim a handle first</Heading>
            <Muted>Friends find each other by handle. Claim yours, then add friends and compare ratings on the Friends board.</Muted>
            <Button label="Claim your handle" onPress={() => router.push('/me')} />
          </Card>
        </ScrollView>
      </Screen>
    );
  }

  const incoming = list?.incoming ?? [];
  const outgoing = list?.outgoing ?? [];
  const friends = list?.friends ?? [];

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8" keyboardShouldPersistTaps="handled">
        <Card className="gap-3">
          <Heading>Add a friend</Heading>
          <Field
            label="Their handle"
            value={handle}
            onChangeText={(s) => {
              setHandle(s.trim());
              setAddError(undefined);
              setSent(undefined);
            }}
            onSubmitEditing={add}
            placeholder="e.g. cache_money"
            problem={addError ?? problem}
          />
          <Button label={busy === 'add' ? 'Sending…' : 'Send request'} onPress={add} disabled={!!busy || !handle} />
          {sent && (
            <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-ok">
              {sent}
            </Text>
          )}
        </Card>

        {incoming.length > 0 && (
          <Section title="Requests" count={incoming.length}>
            {incoming.map((r) => {
              const h = r.player?.handle ?? '';
              return (
                <PersonRow key={r.player?.playerId} player={r.player}>
                  <Button
                    compact
                    label="Accept"
                    disabled={!!busy}
                    onPress={() => act(`in-${h}`, () => profiles.answerFriendRequest({ handle: h, accept: true }))}
                  />
                  <Button
                    compact
                    variant="secondary"
                    label="Decline"
                    disabled={!!busy}
                    onPress={() => act(`in-${h}`, () => profiles.answerFriendRequest({ handle: h, accept: false }))}
                  />
                </PersonRow>
              );
            })}
          </Section>
        )}

        {outgoing.length > 0 && (
          <Section title="Sent" count={outgoing.length}>
            {outgoing.map((r) => {
              const h = r.player?.handle ?? '';
              return (
                <PersonRow key={r.player?.playerId} player={r.player}>
                  <Text className="font-sans text-xs text-text-muted">Waiting</Text>
                  <Button
                    compact
                    variant="secondary"
                    label="Cancel"
                    disabled={!!busy}
                    onPress={() => act(`out-${h}`, () => profiles.removeFriend({ handle: h }))}
                  />
                </PersonRow>
              );
            })}
          </Section>
        )}

        <Section title="Friends" count={friends.length}>
          {friends.length === 0 ? (
            <Muted>No friends yet. Add someone by their handle above.</Muted>
          ) : (
            friends.map((f) => (
              <PersonRow key={f.playerId} player={f}>
                <Text className="font-sans text-text-muted">›</Text>
              </PersonRow>
            ))
          )}
        </Section>

        {friends.length > 0 && (
          <Button variant="secondary" label="Friends leaderboard" onPress={() => router.push({ pathname: '/leaderboard', params: { board: 'friends' } })} />
        )}
        {error && <ErrorLine>{error}</ErrorLine>}
      </ScrollView>
    </Screen>
  );
}
