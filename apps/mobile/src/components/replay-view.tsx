import {
  activeEvents,
  dropSeries,
  frameAt,
  peakLinkLoad,
  startingEvents,
  type Replay,
} from '@arena/replay';
import { fromDesign, place, type Design } from '@arena/core';
import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Pressable, Text, View } from 'react-native';

import { DesignCanvas } from '@/components/canvas/design-canvas';
import { Button, Card, Heading, Muted, Num } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { chaosLabel, healthDisplay, kindLabel } from '@/lib/labels';

const TICK_MS = 200;

export function ReplayView({ replay, design }: { replay: Replay; design?: Design }) {
  const last = replay.frames.length - 1;
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(true);
  const [shake] = useState(() => new Animated.Value(0));

  // Autoplay only when the user has not asked for reduced motion.
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!live) return;
      setReduceMotion(reduce);
      setPlaying(!reduce);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const h = setInterval(() => {
      setTick((t) => {
        if (t >= last) {
          setPlaying(false);
          return t;
        }
        return t + 1;
      });
    }, TICK_MS);
    return () => clearInterval(h);
  }, [playing, last]);

  const frame = frameAt(replay, tick);
  const drops = useMemo(() => dropSeries(replay), [replay]);
  const kinds = useMemo(() => new Map(replay.nodes.map((n) => [n.id, n.kind])), [replay]);

  const starting = startingEvents(replay, tick);
  const active = activeEvents(replay, tick);
  const atFailure = replay.failure?.tick === tick;
  const hit = starting.length > 0 || atFailure;

  // Drama is reserved for chaos hits and the failure moment: a haptic, and a
  // short shake of the node panel unless the user asked for reduced motion.
  useEffect(() => {
    if (!hit || !playing) return;
    haptics.chaos();
    if (reduceMotion || !atFailure) return;
    Animated.sequence([
      Animated.timing(shake, { toValue: 8, duration: 50, useNativeDriver: true }),
      Animated.timing(shake, { toValue: -8, duration: 50, useNativeDriver: true }),
      Animated.timing(shake, { toValue: 5, duration: 50, useNativeDriver: true }),
      Animated.timing(shake, { toValue: 0, duration: 50, useNativeDriver: true }),
    ]).start();
  }, [tick, hit, playing, atFailure, reduceMotion, shake]);

  // The player's own layout when they placed parts, otherwise the automatic one.
  const graph = useMemo(() => (design ? place(fromDesign(design)) : undefined), [design]);
  const peak = useMemo(() => peakLinkLoad(replay), [replay]);
  const chaosIds = useMemo(() => new Set(active.flatMap((e) => (e.targetId ? [e.targetId] : []))), [active]);

  if (!frame) return <Muted>This run has no ticks.</Muted>;

  return (
    <View className="gap-3">
      {(starting.length > 0 || atFailure) && (
        <View accessibilityLiveRegion="polite" className="rounded-xl border border-warn bg-surface-2 p-3">
          {starting.map((e) => (
            <Text key={`${e.kind}-${e.startTick}`} className="font-sans-semibold text-warn">
              ⚡ {chaosLabel[e.kind] ?? 'Chaos'} begins{e.targetId ? ` on ${e.targetId}` : ''}
            </Text>
          ))}
          {atFailure && (
            <Text className="font-sans-semibold text-fail">✕ Failure moment: {replay.failure?.nodeId}</Text>
          )}
        </View>
      )}

      <Animated.View style={{ transform: [{ translateX: shake }] }}>
      <Card className="gap-3">
        <View className="flex-row items-baseline justify-between">
          <Heading>Tick</Heading>
          <Num className="text-lg">
            {tick} / {last}
          </Num>
        </View>
        <View className="flex-row justify-between">
          <Muted>
            Offered <Num className="text-sm">{frame.offered}</Num>
          </Muted>
          <Muted>
            Dropped <Num className="text-sm">{frame.dropped}</Num>
          </Muted>
          <Muted>
            Latency <Num className="text-sm">{frame.avgLatencyMs}ms</Num>
          </Muted>
        </View>
        {active.length > 0 && <Muted>Active: {active.map((e) => chaosLabel[e.kind] ?? 'Chaos').join(', ')}</Muted>}

        {graph && (
          <View className="h-80 overflow-hidden rounded-xl border border-border">
            <DesignCanvas
              graph={graph}
              frame={frame}
              peak={peak}
              chaosIds={chaosIds}
              failureId={atFailure ? replay.failure?.nodeId : undefined}
            />
          </View>
        )}

        {frame.nodes.map((n) => {
          const h = healthDisplay[n.health];
          const kind = kinds.get(n.id);
          return (
            <View
              key={n.id}
              accessible
              accessibilityLabel={`${(kind !== undefined && kindLabel[kind]) || n.id}: ${h.word}, ${n.utilPct} percent`}
              className="gap-1.5 rounded-xl bg-surface-2 p-3">
              <View className="flex-row items-center justify-between">
                <Text className="font-sans-medium text-text">{(kind !== undefined && kindLabel[kind]) || n.id}</Text>
                <Text className={`font-sans-medium text-sm ${h.text}`}>
                  {h.symbol} {h.word}
                </Text>
              </View>
              <View className="h-2 overflow-hidden rounded-full bg-border">
                <View className={`h-2 rounded-full ${h.bar}`} style={{ width: `${Math.min(n.utilPct, 100)}%` }} />
              </View>
              <Muted>
                Load <Num className="text-sm">{n.load}</Num> · util <Num className="text-sm">{n.utilPct}%</Num>
                {n.dropped > 0 && (
                  <>
                    {' '}
                    · dropped <Num className="text-sm">{n.dropped}</Num>
                  </>
                )}
              </Muted>
            </View>
          );
        })}
      </Card>
      </Animated.View>

      <Card className="gap-2">
        <Muted>Timeline: bar height is the share of requests dropped.</Muted>
        <View className="h-16 flex-row items-end gap-px">
          {drops.map((d, i) => (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`Jump to tick ${i}`}
              onPress={() => {
                setPlaying(false);
                setTick(i);
              }}
              className={`h-16 flex-1 justify-end ${i === tick ? 'bg-surface-2' : ''}`}>
              <View
                className={`w-full ${replay.failure?.tick === i ? 'bg-fail' : d > 0 ? 'bg-warn' : 'bg-flow'}`}
                style={{ height: `${Math.max(d * 100, 4)}%` }}
              />
            </Pressable>
          ))}
        </View>
        <Muted>
          <Text className="text-flow">■</Text> clean · <Text className="text-warn">■</Text> drops ·{' '}
          <Text className="text-fail">■</Text> failure
        </Muted>
      </Card>

      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            variant="secondary"
            label={playing ? 'Pause' : tick >= last ? 'Replay' : 'Play'}
            onPress={() => {
              if (!playing && tick >= last) setTick(0);
              setPlaying((p) => !p);
            }}
          />
        </View>
        {replay.failure && (
          <View className="flex-1">
            <Button
              variant="secondary"
              label="Failure moment"
              onPress={() => {
                setPlaying(false);
                setTick(replay.failure!.tick);
              }}
            />
          </View>
        )}
      </View>
    </View>
  );
}
