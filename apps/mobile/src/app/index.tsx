import { Format } from '@arena/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button, Card, Heading, Muted, Screen } from '@/components/ui';
import { matches } from '@/lib/api';

export default function Home() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function play() {
    setBusy(true);
    setError(undefined);
    try {
      const res = await matches.createMatch({ format: Format.QUICK_BUILD });
      if (!res.match) throw new Error('The server returned no match.');
      router.push({ pathname: '/match/[id]', params: { id: res.match.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <View className="flex-1 justify-center gap-6 px-4">
        <View className="gap-2">
          <Text className="font-sans-semibold text-4xl text-text">System Design Arena</Text>
          <Muted>Build an architecture. Survive the chaos. Same seed, same traffic, fair fight.</Muted>
        </View>
        <Card className="gap-3">
          <Heading>Quick Build</Heading>
          <Muted>Pick the parts on a fixed path, preview the run, then submit for a ranked simulation.</Muted>
          <Button label={busy ? 'Starting…' : 'Play Quick Build'} onPress={play} disabled={busy} />
          {error && (
            <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
              ✕ Could not reach the server: {error}
            </Text>
          )}
        </Card>
      </View>
    </Screen>
  );
}
