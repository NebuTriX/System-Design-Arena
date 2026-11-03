import { Format } from '@arena/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Button, Card, Heading, Muted, Screen } from '@/components/ui';
import { matches } from '@/lib/api';

export default function Home() {
  const [busy, setBusy] = useState<Format>();
  const [error, setError] = useState<string>();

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
      <View className="flex-1 justify-center gap-6 px-4">
        <View className="gap-2">
          <Text className="font-sans-semibold text-4xl text-text">System Design Arena</Text>
          <Muted>Build an architecture. Survive the chaos. Same seed, same traffic, fair fight.</Muted>
        </View>
        <Card className="gap-3">
          <Heading>Quick Build</Heading>
          <Muted>Pick the parts on a fixed path, preview the run, then submit for a ranked simulation.</Muted>
          <Button
            label={busy === Format.QUICK_BUILD ? 'Starting…' : 'Play Quick Build'}
            onPress={() => play(Format.QUICK_BUILD)}
            disabled={busy !== undefined}
          />
        </Card>
        <Card className="gap-3">
          <Heading>Blitz</Heading>
          <Muted>Wire your own architecture: add parts, connect them, add a queue for writes or fork the path.</Muted>
          <Button
            label={busy === Format.BLITZ ? 'Starting…' : 'Play Blitz'}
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
      </View>
    </Screen>
  );
}
