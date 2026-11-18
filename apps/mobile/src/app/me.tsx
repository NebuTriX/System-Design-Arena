import { clanKey, clanTag, clanTypeLabel, handleProblem, type ClanRef } from '@arena/core';
import { Code } from '@connectrpc/connect';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { NotificationSettings } from '@/components/notification-settings';
import { ErrorLine } from '@/components/player';
import { Button, Card, Field, Heading, Muted, Screen } from '@/components/ui';
import { errorText, isCode, profiles } from '@/lib/api';

/** Your clan with a way to its page, or the way to find or start one. */
function ClanSection({ clan, claimed }: { clan?: ClanRef; claimed: boolean }) {
  return (
    <Card className="gap-3">
      <Text accessibilityRole="header" className="font-sans-semibold text-lg text-text">
        Clan
      </Text>
      {clan ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Your clan, ${clan.tag}, ${clan.name}, ${clanTypeLabel[clan.type]}. Open the clan page.`}
          onPress={() => router.push({ pathname: '/clan/[tag]', params: { tag: clanKey(clan) } })}
          className="min-h-12 flex-row items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 active:opacity-80">
          <View className="flex-1 gap-0.5">
            <Text numberOfLines={1} className="font-sans-semibold text-base text-text">
              <Text className="font-mono-medium text-base text-text">{clanTag(clan)}</Text> {clan.name}
            </Text>
            <Text className="font-sans text-xs text-text-muted">{clanTypeLabel[clan.type]}</Text>
          </View>
          <Text className="font-sans-medium text-sm text-accent">Open ›</Text>
        </Pressable>
      ) : (
        <>
          <Muted>
            {claimed
              ? 'You are in no clan. Join your college, school, office or community, or start one.'
              : 'Claim your handle first, then join or start a clan.'}
          </Muted>
          <Button variant="secondary" label="Find or start a clan" onPress={() => router.push('/clans')} disabled={!claimed} />
        </>
      )}
    </Card>
  );
}

export default function Me() {
  const [loaded, setLoaded] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [handle, setHandle] = useState('');
  const [clan, setClan] = useState<ClanRef>();
  const [taken, setTaken] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    profiles
      .getMe({})
      .then((r) => {
        if (!live) return;
        const p = r.me?.player;
        setHandle(p?.handle ?? '');
        setClan(p?.clan);
        setClaimed(!!p?.handle);
        setLoaded(true);
      })
      .catch((e) => {
        if (!live) return;
        setError(`Could not load your profile: ${errorText(e)}`);
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const problem = handle ? handleProblem(handle) : undefined;

  async function save() {
    if (busy || !handle || problem) return;
    setBusy(true);
    setError(undefined);
    setTaken(undefined);
    try {
      const r = await profiles.updateProfile({ handle });
      const saved = r.me?.player?.handle || handle;
      router.replace({ pathname: '/profile/[handle]', params: { handle: saved } });
    } catch (e) {
      if (isCode(e, Code.AlreadyExists)) setTaken(errorText(e));
      else setError(`Could not save: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) {
    return (
      <Screen>
        <View className="flex-1 justify-center p-4">
          <Muted>Loading your profile…</Muted>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8" keyboardShouldPersistTaps="handled">
        <Card className="gap-4">
          <View className="gap-1">
            <Heading>{claimed ? 'Change your handle' : 'Claim your handle'}</Heading>
            <Muted>Your handle is how friends find you and how you appear on leaderboards.</Muted>
          </View>
          <Field
            label="Handle"
            value={handle}
            onChangeText={(s) => {
              setHandle(s.trim());
              setTaken(undefined);
            }}
            placeholder="e.g. cache_money"
            problem={taken ?? problem}
            hint="3 to 20 letters, digits or underscores."
          />
          <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy || !handle || !!problem} />
          {error && <ErrorLine>{error}</ErrorLine>}
        </Card>
        <ClanSection clan={clan} claimed={claimed} />
        <NotificationSettings />
      </ScrollView>
    </Screen>
  );
}
