import { handleProblem, type College } from '@arena/core';
import { Code } from '@connectrpc/connect';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { ErrorLine } from '@/components/player';
import { Button, Card, Field, Heading, Muted, Num, Screen } from '@/components/ui';
import { errorText, isCode, profiles } from '@/lib/api';

const SEARCH_DELAY_MS = 250;

/** College suggestions as the player types; tapping one fills the field. */
function Suggestions({ colleges, onPick }: { colleges: College[]; onPick: (c: College) => void }) {
  if (colleges.length === 0) return null;
  return (
    <View className="overflow-hidden rounded-xl border border-border">
      {colleges.map((c, i) => (
        <Pressable
          key={c.slug}
          accessibilityRole="button"
          accessibilityLabel={`${c.name}, ${c.players} ${c.players === 1 ? 'player' : 'players'}`}
          onPress={() => onPick(c)}
          className={`min-h-11 flex-row items-center justify-between gap-2 bg-surface-2 px-4 active:opacity-80 ${i > 0 ? 'border-t border-border' : ''}`}>
          <Text numberOfLines={1} className="flex-1 font-sans text-sm text-text">
            {c.name}
          </Text>
          <Text className="font-sans text-xs text-text-muted">
            <Num className="text-xs text-text-muted">{c.players}</Num> {c.players === 1 ? 'player' : 'players'}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export default function Me() {
  const [loaded, setLoaded] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [handle, setHandle] = useState('');
  const [college, setCollege] = useState('');
  // Only search once the player has typed in the college field, not for the prefill.
  const [typing, setTyping] = useState(false);
  const [suggestions, setSuggestions] = useState<College[]>([]);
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
        setCollege(p?.college?.name ?? '');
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

  useEffect(() => {
    if (!typing) return;
    let live = true;
    const t = setTimeout(() => {
      profiles
        .searchColleges({ query: college.trim() })
        .then((r) => live && setSuggestions(r.colleges))
        .catch(() => live && setSuggestions([]));
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [college, typing]);

  const problem = handle ? handleProblem(handle) : undefined;

  async function save() {
    if (busy || !handle || problem) return;
    setBusy(true);
    setError(undefined);
    setTaken(undefined);
    try {
      const r = await profiles.updateProfile({ handle, college: college.trim() });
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
            <Heading>{claimed ? 'Edit your profile' : 'Claim your handle'}</Heading>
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
          <View className="gap-2">
            <Field
              label="College (optional)"
              value={college}
              onChangeText={(s) => {
                setCollege(s);
                setTyping(true);
              }}
              onFocus={() => setTyping(true)}
              placeholder="Start typing to find yours"
              autoCapitalize="words"
              hint="Pick a suggestion or type your own. Leave it empty to show no college."
            />
            {typing && (
              <Suggestions
                colleges={suggestions.filter((c) => c.name !== college)}
                onPick={(c) => {
                  setCollege(c.name);
                  setTyping(false);
                  setSuggestions([]);
                }}
              />
            )}
          </View>
          <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy || !handle || !!problem} />
          {error && <ErrorLine>{error}</ErrorLine>}
        </Card>
      </ScrollView>
    </Screen>
  );
}
