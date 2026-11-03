import { buildReplay } from '@arena/replay';
import type { Match, SimResult } from '@arena/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { Button, Card, Chip, Heading, Muted, Num, Screen, Stepper } from '@/components/ui';
import { matches, previews } from '@/lib/api';
import { MAX_APP_REPLICAS, MAX_DB_REPLICAS, buildDesign, defaultSlots, type Slots } from '@/lib/design';
import { chaosLabel, failureReasonLabel } from '@/lib/labels';

function Slot({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card className="gap-3">
      <View className="gap-0.5">
        <Heading>{title}</Heading>
        {hint && <Muted>{hint}</Muted>}
      </View>
      {children}
    </Card>
  );
}

export default function Build() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [match, setMatch] = useState<Match>();
  const [slots, setSlots] = useState<Slots>(defaultSlots);
  const [preview, setPreview] = useState<SimResult>();
  const [busy, setBusy] = useState<'preview' | 'submit'>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    matches
      .getMatch({ id })
      .then((r) => live && setMatch(r.match))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [id]);

  const design = useMemo(() => buildDesign(slots), [slots]);
  const set = (patch: Partial<Slots>) => {
    setSlots((s) => ({ ...s, ...patch }));
    setPreview(undefined); // a preview describes the design it ran
  };

  async function runPreview() {
    if (!match?.scenario) return;
    setBusy('preview');
    setError(undefined);
    try {
      const r = await previews.preview({ seed: match.seed, scenario: match.scenario, design });
      setPreview(r.result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  }

  async function submit() {
    setBusy('submit');
    setError(undefined);
    try {
      const r = await matches.submitDesign({ matchId: id, design });
      if (!r.submission) throw new Error('The server returned no submission.');
      router.replace({ pathname: '/result/[id]', params: { id: r.submission.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(undefined);
    }
  }

  const sc = match?.scenario;
  const pv = preview ? buildReplay(preview, design) : undefined;

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        <Card className="gap-2">
          <Heading>The run</Heading>
          {sc ? (
            <>
              <Muted>
                <Num className="text-sm">{sc.baseRps}</Num> → <Num className="text-sm">{sc.peakRps}</Num> requests/s over{' '}
                <Num className="text-sm">{sc.ticks}</Num> ticks
              </Muted>
              <Muted>Chaos: {sc.chaos.map((c) => chaosLabel[c] ?? 'Unknown').join(', ')}</Muted>
            </>
          ) : (
            <Muted>{error ? 'Could not load the match.' : 'Loading…'}</Muted>
          )}
        </Card>

        <Slot title="Edge" hint="Serves repeat content close to players.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="None" selected={!slots.cdn} onPress={() => set({ cdn: false })} />
            <Chip label="CDN" selected={slots.cdn} onPress={() => set({ cdn: true })} />
          </View>
        </Slot>

        <Slot title="Balancer" hint="Spreads requests across servers.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="None" selected={!slots.lb} onPress={() => set({ lb: false })} />
            <Chip label="Load balancer" selected={slots.lb} onPress={() => set({ lb: true })} />
          </View>
        </Slot>

        <Slot title="App servers" hint="More replicas handle more load.">
          <Stepper
            label="app servers"
            value={slots.appReplicas}
            min={1}
            max={MAX_APP_REPLICAS}
            onChange={(n) => set({ appReplicas: n })}
          />
        </Slot>

        <Slot title="Cache" hint="Answers repeat reads before they reach the database.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="None" selected={!slots.cache} onPress={() => set({ cache: false })} />
            <Chip label="Cache" selected={slots.cache} onPress={() => set({ cache: true })} />
          </View>
        </Slot>

        <Slot title="Database" hint="Replicas let a failover take over.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="SQL" selected={slots.db === 'sql'} onPress={() => set({ db: 'sql' })} />
            <Chip label="NoSQL" selected={slots.db === 'nosql'} onPress={() => set({ db: 'nosql' })} />
          </View>
          <Stepper
            label="database replicas"
            value={slots.dbReplicas}
            min={1}
            max={MAX_DB_REPLICAS}
            onChange={(n) => set({ dbReplicas: n })}
          />
        </Slot>

        <Slot title="Resilience" hint="How the system behaves when parts fail.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="Failover" selected={slots.failover} onPress={() => set({ failover: !slots.failover })} />
            <Chip
              label="Retry with backoff"
              selected={slots.retryBackoff}
              onPress={() => set({ retryBackoff: !slots.retryBackoff })}
            />
            <Chip
              label="Circuit breaker"
              selected={slots.circuitBreaker}
              onPress={() => set({ circuitBreaker: !slots.circuitBreaker })}
            />
          </View>
        </Slot>

        {pv && (
          <Card className="gap-1">
            <Heading>Preview · not ranked</Heading>
            <Muted>
              Score <Num className="text-sm">{pv.score}</Num> · availability{' '}
              <Num className="text-sm">{(pv.availabilityPermille / 10).toFixed(1)}%</Num>
            </Muted>
            <Muted>
              {pv.failure
                ? `✕ Failed at tick ${pv.failure.tick}: ${pv.failure.nodeId} ${failureReasonLabel[pv.failure.reason] ?? ''}`
                : '● Held for the whole run'}
            </Muted>
          </Card>
        )}

        {error && (
          <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
            ✕ {error}
          </Text>
        )}

        <View className="gap-2">
          <Button
            label={busy === 'preview' ? 'Running…' : 'Preview'}
            variant="secondary"
            onPress={runPreview}
            disabled={!sc || !!busy}
          />
          <Button label={busy === 'submit' ? 'Submitting…' : 'Submit for ranking'} onPress={submit} disabled={!sc || !!busy} />
        </View>
      </ScrollView>
    </Screen>
  );
}
