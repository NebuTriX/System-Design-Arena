// A rival's Weekly Showdown designs. During the hacking phase each one that
// held can take one extra chaos event from you; the simulator says whether it
// breaks. Mirrors the web app's showdown-player page.
import {
  ChaosKind,
  HackOutcome,
  ShowdownPhase,
  chaosBlurb,
  chaosLabel,
  fromDesign,
  hackOutcomeLabel,
  phaseAt,
  place,
  playerName,
  pointsText,
  type Entry,
  type GetPlayerEntriesResponse,
  type GetShowdownResponse,
} from '@arena/core';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { DesignCanvas } from '@/components/canvas/design-canvas';
import { ErrorLine, PlayerLine } from '@/components/player';
import { PhaseLine } from '@/components/showdown';
import { Button, Card, Muted, Num, Screen } from '@/components/ui';
import { errorText, showdowns } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { entryScore, entryStatus, hackBlocked, hackPointsFor, toneText } from '@/lib/showdown';
import { useMyPlayerId, useShowdown, useShowdownClock, useShowdownLive } from '@/lib/use-showdown';

const CHAOS = [
  ChaosKind.TRAFFIC_SPIKE,
  ChaosKind.NODE_CRASH,
  ChaosKind.DB_PRIMARY_FAILURE,
  ChaosKind.CACHE_FLUSH,
  ChaosKind.HOT_KEY,
  ChaosKind.SLOW_DEPENDENCY,
];

function HackPanel({
  entry,
  data,
  phase,
  myId,
  onHacked,
}: {
  entry: Entry;
  data: GetShowdownResponse;
  phase: ShowdownPhase;
  myId?: string;
  onHacked: () => Promise<void>;
}) {
  const [chaos, setChaos] = useState<ChaosKind>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mine = data.hacks.find((h) => h.entryId === entry.id);
  const sc = data.showdown?.scenarios[entry.scenario];

  // A haptic when your hack on this design settles: landed is a win, missed a loss.
  const seen = useRef(mine?.outcome);
  useEffect(() => {
    const was = seen.current;
    seen.current = mine?.outcome;
    if (was !== HackOutcome.PENDING && was !== undefined) return;
    if (mine?.outcome === HackOutcome.LANDED) haptics.victory();
    else if (mine?.outcome === HackOutcome.MISSED) haptics.defeat();
  }, [mine?.outcome]);

  if (mine) {
    const pts = hackPointsFor(mine, data.hackPoints);
    const tone = mine.outcome === HackOutcome.LANDED ? 'text-ok' : mine.outcome === HackOutcome.MISSED ? 'text-fail' : 'text-text-muted';
    const mark = mine.outcome === HackOutcome.LANDED ? '✓ ' : mine.outcome === HackOutcome.MISSED ? '✕ ' : '';
    return (
      <Text accessibilityLiveRegion="polite" className={`font-sans-medium text-sm ${tone}`}>
        {mark}You threw {chaosLabel[mine.chaos]}: {hackOutcomeLabel[mine.outcome]}
        {pts !== 0 && <Num className={`text-sm ${tone}`}> {pointsText(pts)}</Num>}
      </Text>
    );
  }

  const blocked = hackBlocked(entry, data, phase, myId);
  if (blocked) return <Muted>{blocked}</Muted>;

  async function hack() {
    if (chaos === undefined || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await showdowns.hack({ entryId: entry.id, chaos });
      haptics.chaos();
      await onHacked();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const facing = sc?.scenario?.chaos.map((c) => chaosLabel[c]).join(' and ') || 'no chaos';
  return (
    <View className="gap-2">
      <Text className="font-sans text-sm text-text">Throw one more chaos event at it. It already faces {facing}.</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Chaos to throw" className="gap-1.5">
        {CHAOS.map((k) => (
          <Pressable
            key={k}
            accessibilityRole="radio"
            accessibilityState={{ checked: chaos === k }}
            accessibilityLabel={`${chaosLabel[k]}. ${chaosBlurb[k] ?? ''}`}
            onPress={() => {
              setChaos(k);
              haptics.place();
            }}
            className={`min-h-11 justify-center rounded-xl border px-3 py-2 active:opacity-80 ${
              chaos === k ? 'border-warn bg-surface-2' : 'border-border bg-surface'
            }`}>
            <Text className={`font-sans-medium text-sm ${chaos === k ? 'text-warn' : 'text-text'}`}>
              {chaos === k ? '✓ ' : '⚡ '}
              {chaosLabel[k]}
            </Text>
            <Text className="font-sans text-xs text-text-muted">{chaosBlurb[k]}</Text>
          </Pressable>
        ))}
      </View>
      <Button
        label={busy ? 'Throwing…' : chaos === undefined ? 'Pick a chaos event' : 'Hack this design'}
        onPress={hack}
        disabled={busy || chaos === undefined}
      />
      {data.hackPoints && (
        <Muted>
          Breaks it: <Num className="text-sm text-text-muted">{pointsText(data.hackPoints.landed)}</Num> and their score becomes the
          hacked run&apos;s. Holds: <Num className="text-sm text-text-muted">{pointsText(data.hackPoints.missed)}</Num>.
        </Muted>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
    </View>
  );
}

function EntryCard({
  entry,
  data,
  phase,
  myId,
  onHacked,
}: {
  entry: Entry;
  data: GetShowdownResponse;
  phase: ShowdownPhase;
  myId?: string;
  onHacked: () => Promise<void>;
}) {
  const sc = data.showdown?.scenarios[entry.scenario];
  const graph = useMemo(() => (entry.design ? place(fromDesign(entry.design)) : undefined), [entry.design]);
  const status = entryStatus(entry);
  const score = entryScore(entry);
  return (
    <Card className="gap-3">
      <View className="gap-1">
        <Text accessibilityRole="header" className="font-sans-semibold text-lg text-text">
          <Num className="text-lg text-text-muted">{entry.scenario + 1}.</Num> {sc?.info?.title}
        </Text>
        <Text className="font-sans text-sm text-text">
          {score !== undefined && <Num className="text-lg">{score} </Num>}
          <Text className={toneText[status.tone]}>{status.text}</Text>
        </Text>
      </View>
      {graph ? (
        <View className="h-72 overflow-hidden rounded-xl border border-border bg-bg">
          <DesignCanvas graph={graph} prices={data.showdown?.prices} failureId={entry.result?.failure?.nodeId} />
        </View>
      ) : (
        <Muted>The design is revealed when hacking opens.</Muted>
      )}
      <HackPanel entry={entry} data={data} phase={phase} myId={myId} onHacked={onHacked} />
    </Card>
  );
}

export default function ShowdownPlayerScreen() {
  const { player } = useLocalSearchParams<{ player: string }>();
  const { data, error, reload, version } = useShowdown();
  const sd = data?.showdown;
  const now = useShowdownClock(sd, reload);
  const myId = useMyPlayerId();
  useShowdownLive(sd?.id, reload);
  const [res, setRes] = useState<GetPlayerEntriesResponse>();
  const [loadError, setLoadError] = useState<string>();

  // Follows the showdown's reloads, so a landed hack shows on the design too.
  const showdownId = sd?.id;
  useEffect(() => {
    if (!showdownId || !player) return;
    let live = true;
    showdowns
      .getPlayerEntries({ showdownId, player })
      .then((r) => {
        if (!live) return;
        setRes(r);
        setLoadError(undefined);
      })
      .catch((e) => live && setLoadError(errorText(e)));
    return () => {
      live = false;
    };
  }, [showdownId, player, version]);

  const phase = sd ? phaseAt(sd, now) : ShowdownPhase.UNSPECIFIED;
  const err = error ?? loadError;
  const name = res ? playerName(res.player) : (player ?? 'Rival');

  return (
    <Screen>
      <Stack.Screen options={{ title: name }} />
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        {err && <ErrorLine>{err}</ErrorLine>}
        {!res && !err && <Muted>Loading designs…</Muted>}
        {data && sd && res && (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <PlayerLine player={res.player} you={!!myId && res.player?.playerId === myId} />
              </View>
              <Text className="font-sans text-sm text-text-muted">
                in Showdown <Num className="text-sm text-text-muted">#{sd.number}</Num> · {sd.title}
              </Text>
              <PhaseLine showdown={sd} now={now} />
            </View>
            {res.entries.length === 0 && <Muted>{`${playerName(res.player)} has no scored design in this showdown.`}</Muted>}
            {res.entries.map((e) => (
              <EntryCard key={e.id} entry={e} data={data} phase={phase} myId={myId} onHacked={reload} />
            ))}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
