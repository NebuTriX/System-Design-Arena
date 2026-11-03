import { ComponentKind, type Match, type SimResult } from '@arena/core';
import { buildReplay } from '@arena/replay';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { Button, Card, Chip, Heading, Meter, Muted, Num, Screen, Stepper } from '@/components/ui';
import { matches, previews } from '@/lib/api';
import {
  MAX_APP_REPLICAS,
  MAX_DB_REPLICAS,
  buildDesign,
  defaultSlots,
  designCost,
  priceOf,
  type Slots,
} from '@/lib/design';
import { haptics } from '@/lib/haptics';
import { chaosBlurb, chaosLabel, failureReasonLabel } from '@/lib/labels';
import { recallMatch, rememberSubmission } from '@/lib/session';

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
  const memory = recallMatch(id);
  const [match, setMatch] = useState<Match>();
  const [slots, setSlots] = useState<Slots>(memory?.slots ?? defaultSlots);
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
  const sc = match?.scenario;
  const prices = match?.prices;
  const budget = sc?.budget ?? 0;
  const cost = designCost(design, prices);
  const over = budget > 0 && cost > budget;
  const left = budget - cost;

  const set = (patch: Partial<Slots>) => {
    haptics.place();
    setSlots((s) => ({ ...s, ...patch }));
    setPreview(undefined); // a preview describes the design it ran
  };

  async function runPreview() {
    if (!sc || !match) return;
    setBusy('preview');
    setError(undefined);
    try {
      const r = await previews.preview({ seed: match.seed, scenario: sc, design });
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
      rememberSubmission(id, slots);
      router.replace({ pathname: '/result/[id]', params: { id: r.submission.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(undefined);
    }
  }

  const price = (kind: ComponentKind) => priceOf(prices, kind);
  const dbKind = slots.db === 'sql' ? ComponentKind.SQL_DB : ComponentKind.NOSQL_DB;
  const pv = preview ? buildReplay(preview, design) : undefined;

  return (
    <Screen>
      {/* The budget stays in view while you build. */}
      <View className="gap-1.5 border-b border-border bg-surface px-4 py-3">
        <View className="flex-row items-baseline justify-between">
          <Text className="font-sans-medium text-sm text-text-muted">Budget</Text>
          <Text className="font-mono-medium text-base text-text">
            <Text className={over ? 'text-fail' : 'text-text'}>{cost}</Text> / {budget || '–'}
          </Text>
        </View>
        <Meter value={cost} max={budget || 1} tone={over ? 'fail' : left <= 3 ? 'warn' : 'accent'} label={`Budget used ${cost} of ${budget}`} />
        {over && (
          <Text accessibilityLiveRegion="polite" className="font-sans-medium text-sm text-fail">
            ✕ {cost - budget} over budget. Remove something to play.
          </Text>
        )}
      </View>

      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        {memory?.bestScore !== undefined && (
          <Card className="flex-row items-baseline justify-between">
            <Muted>Score to beat</Muted>
            <Num className="text-xl">{memory.bestScore}</Num>
          </Card>
        )}

        <Card className="gap-3">
          <Heading>This match</Heading>
          {sc ? (
            <>
              <Muted>
                <Num className="text-sm">{sc.baseRps}</Num> → <Num className="text-sm">{sc.peakRps}</Num> requests/s over{' '}
                <Num className="text-sm">{sc.ticks}</Num> ticks, <Num className="text-sm">{sc.writePct}%</Num> writes
              </Muted>
              {sc.chaos.map((c) => (
                <View key={c} className="gap-0.5 rounded-xl bg-surface-2 p-3">
                  <Text className="font-sans-semibold text-warn">⚡ {chaosLabel[c] ?? 'Chaos'}</Text>
                  <Muted>{chaosBlurb[c] ?? ''}</Muted>
                </View>
              ))}
            </>
          ) : (
            <Muted>{error ? 'Could not load the match.' : 'Loading…'}</Muted>
          )}
        </Card>

        <Slot title="Edge" hint="Answers repeat reads at the edge. Writes still pass through.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="None" selected={!slots.cdn} onPress={() => set({ cdn: false })} />
            <Chip label="CDN" price={price(ComponentKind.CDN)} selected={slots.cdn} onPress={() => set({ cdn: true })} />
          </View>
        </Slot>

        <Slot title="Balancer" hint="Without one, extra app servers share traffic unevenly.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="None" selected={!slots.lb} onPress={() => set({ lb: false })} />
            <Chip
              label="Load balancer"
              price={price(ComponentKind.LOAD_BALANCER)}
              selected={slots.lb}
              onPress={() => set({ lb: true })}
            />
          </View>
        </Slot>

        <Slot title="App servers" hint={`Each server costs ${price(ComponentKind.APP_SERVER)}.`}>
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
            <Chip label="Cache" price={price(ComponentKind.CACHE)} selected={slots.cache} onPress={() => set({ cache: true })} />
          </View>
        </Slot>

        <Slot title="Database" hint="SQL is cheap but has one primary. NoSQL is faster and spreads across replicas.">
          <View className="flex-row flex-wrap gap-2">
            <Chip label="SQL" price={price(ComponentKind.SQL_DB)} selected={slots.db === 'sql'} onPress={() => set({ db: 'sql' })} />
            <Chip
              label="NoSQL"
              price={price(ComponentKind.NOSQL_DB)}
              selected={slots.db === 'nosql'}
              onPress={() => set({ db: 'nosql' })}
            />
          </View>
          <Muted>Replicas cost {price(dbKind)} each.</Muted>
          <Stepper
            label="database replicas"
            value={slots.dbReplicas}
            min={1}
            max={MAX_DB_REPLICAS}
            onChange={(n) => set({ dbReplicas: n })}
          />
        </Slot>

        <Slot title="Resilience" hint="How the system behaves when parts fail. Failover needs a database replica to help there.">
          <View className="flex-row flex-wrap gap-2">
            <Chip
              label="Failover"
              price={prices?.failover}
              selected={slots.failover}
              onPress={() => set({ failover: !slots.failover })}
            />
            <Chip
              label="Retry with backoff"
              price={prices?.retryBackoff}
              selected={slots.retryBackoff}
              onPress={() => set({ retryBackoff: !slots.retryBackoff })}
            />
            <Chip
              label="Circuit breaker"
              price={prices?.circuitBreaker}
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
            disabled={!sc || !!busy || over}
          />
          <Button
            label={busy === 'submit' ? 'Submitting…' : 'Submit for ranking'}
            onPress={submit}
            disabled={!sc || !!busy || over}
          />
        </View>
      </ScrollView>
    </Screen>
  );
}
