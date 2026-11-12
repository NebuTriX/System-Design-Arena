// Bottom sheets for the canvas: a part's settings, a selected link, and the
// system-wide resilience settings. They slide up over the canvas, leaving it
// visible above, and close with the ✕ or by tapping empty canvas.
import {
  CLIENT_ID,
  ComponentKind,
  MAX_REPLICAS,
  hasOutput,
  isBalanced,
  linkError,
  nodeCapacity,
  partSpec,
  type Graph,
  type GraphNode,
  type GraphResilience,
  type Prices,
} from '@arena/core';
import type { ReplayNodeState, ReplayLinkState } from '@arena/replay';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { SlideInDown, SlideOutDown } from 'react-native-reanimated';

import { Button, Chip, Muted, Num, Stepper } from '@/components/ui';
import { PartIcon } from '@/components/part-icon';
import { color } from '@arena/config';
import { healthDisplay, kindBlurb, kindLabel } from '@/lib/labels';
import { nodeName } from '@/lib/review';

function Sheet({ title, icon, onClose, children }: { title: string; icon?: ReactNode; onClose: () => void; children: ReactNode }) {
  return (
    <Animated.View
      entering={SlideInDown.duration(200)}
      exiting={SlideOutDown.duration(150)}
      className="absolute bottom-0 left-0 right-0 max-h-[48%] rounded-t-3xl border border-b-0 border-border bg-surface">
      <View className="items-center pt-2">
        <View className="h-1 w-10 rounded-full bg-border" />
      </View>
      <View className="flex-row items-center gap-2 px-4 pb-2 pt-2">
        {icon}
        <Text className="flex-1 font-sans-semibold text-lg text-text">{title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
          className="h-11 w-11 items-center justify-center rounded-xl active:opacity-80">
          <Text className="font-sans-semibold text-lg text-text-muted">✕</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerClassName="gap-3 px-4 pb-6">{children}</ScrollView>
    </Animated.View>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <View className="min-w-[30%] flex-1 gap-0.5 rounded-xl bg-surface-2 px-3 py-2">
      <Text className="font-sans text-xs text-text-muted">{label}</Text>
      <Num className="text-base">{value}</Num>
    </View>
  );
}

export function PartSheet({
  graph,
  node,
  prices,
  live,
  onReplicas,
  onRemove,
  onConnect,
  onDisconnect,
  onClose,
}: {
  graph: Graph;
  node: GraphNode;
  prices?: Prices;
  /** The part's state at the replay tick, when a replay is showing. */
  live?: ReplayNodeState;
  onReplicas?: (n: number) => void;
  onRemove?: () => void;
  onConnect?: (to: string) => void;
  onDisconnect?: (to: string) => void;
  onClose: () => void;
}) {
  const spec = partSpec(prices, node.kind);
  const capacity = nodeCapacity(graph, node, prices);
  const isClient = node.id === CLIENT_ID;
  const outgoing = graph.edges.filter((e) => e.from === node.id);
  const targets = graph.nodes.filter((n) => !linkError(graph, node.id, n.id));
  const unbalanced = node.kind === ComponentKind.APP_SERVER && node.replicas > 1 && !isBalanced(graph, node.id);
  const editable = !!onReplicas;
  const h = live ? healthDisplay[live.health] : undefined;

  return (
    <Sheet
      title={nodeName(node.id)}
      icon={<PartIcon kind={node.kind} size={22} color={color('dark', 'text')} />}
      onClose={onClose}>
      <Muted>{kindBlurb[node.kind] ?? kindLabel[node.kind] ?? ''}</Muted>

      {live && h && (
        <View accessibilityLiveRegion="polite" className="flex-row items-center justify-between rounded-xl bg-surface-2 px-3 py-2">
          <Text className={`font-sans-semibold ${h.text}`}>
            {h.symbol} {h.word}
          </Text>
          <Muted>
            <Num className="text-sm">{live.load}</Num>/s in · <Num className="text-sm">{live.utilPct}%</Num> load
            {live.dropped > 0 ? (
              <>
                {' '}
                · <Num className="text-sm text-fail">{live.dropped}</Num> dropped
              </>
            ) : null}
          </Muted>
        </View>
      )}

      {!isClient && spec && (
        <View className="flex-row flex-wrap gap-2">
          <Stat label="Capacity" value={`${capacity}/s`} />
          <Stat label="Latency" value={`${spec.latencyMs} ms`} />
          <Stat label="Cost" value={`${spec.cost * node.replicas}`} />
          {spec.hitPct > 0 && <Stat label="Read hits" value={`${spec.hitPct}%`} />}
        </View>
      )}

      {unbalanced && (
        <Text className="font-sans-medium text-sm text-warn">
          ▲ No load balancer in front, so each extra replica adds only 70% of a server.
        </Text>
      )}

      {!isClient && onReplicas && (
        <View className="flex-row items-center justify-between">
          <Muted>
            Replicas · <Num className="text-sm">{spec?.cost ?? 0}</Num> each
          </Muted>
          <Stepper label={`${nodeName(node.id)} replicas`} value={node.replicas} min={1} max={MAX_REPLICAS} onChange={onReplicas} />
        </View>
      )}

      {editable && hasOutput(node.kind) && (
        <View className="gap-1.5">
          <Muted>Sends traffic to</Muted>
          {outgoing.length === 0 && <Muted>nothing yet</Muted>}
          <View className="flex-row flex-wrap gap-2">
            {outgoing.map((e) => (
              <Chip key={e.to} label={`${nodeName(e.to)} ✕`} selected onPress={() => onDisconnect?.(e.to)} />
            ))}
          </View>
          {targets.length > 0 && onConnect && (
            <>
              <Muted>Connect to</Muted>
              <View className="flex-row flex-wrap gap-2">
                {targets.map((t) => (
                  <Chip key={t.id} label={`+ ${nodeName(t.id)}`} selected={false} onPress={() => onConnect(t.id)} />
                ))}
              </View>
            </>
          )}
        </View>
      )}

      {!isClient && onRemove && <Button label="Remove part" variant="secondary" onPress={onRemove} />}
    </Sheet>
  );
}

export function LinkSheet({
  from,
  to,
  live,
  onRemove,
  onClose,
}: {
  from: string;
  to: string;
  live?: ReplayLinkState;
  onRemove?: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={`${nodeName(from)} → ${nodeName(to)}`} onClose={onClose}>
      {live ? (
        <View className="flex-row flex-wrap gap-2">
          <Stat label="Carried" value={`${live.sent}/s`} />
          {live.shed > 0 && <Stat label="Shed by breaker" value={`${live.shed}/s`} />}
        </View>
      ) : (
        <Muted>Traffic flows this way once the design runs. Preview to see how much.</Muted>
      )}
      {onRemove && <Button label="Remove link" variant="secondary" onPress={onRemove} />}
    </Sheet>
  );
}

const RESILIENCE: { key: keyof GraphResilience; label: string; blurb: string; price: (p?: Prices) => number | undefined }[] = [
  {
    key: 'failover',
    label: 'Failover',
    blurb: 'Crashed servers come back in seconds. A database needs a replica to fail over to.',
    price: (p) => p?.failover,
  },
  {
    key: 'retryBackoff',
    label: 'Retry with backoff',
    blurb: 'Re-sends half the dropped requests a moment later. Helps with blips, adds load in a storm.',
    price: (p) => p?.retryBackoff,
  },
  {
    key: 'circuitBreaker',
    label: 'Circuit breaker',
    blurb: 'Stops calling a part that is failing, so callers fail fast instead of piling up.',
    price: (p) => p?.circuitBreaker,
  },
];

export function SystemSheet({
  resilience,
  prices,
  onToggle,
  onClose,
}: {
  resilience: GraphResilience;
  prices?: Prices;
  onToggle?: (key: keyof GraphResilience) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title="System settings" onClose={onClose}>
      <Muted>These apply to the whole design.</Muted>
      {RESILIENCE.map((r) => (
        <View key={r.key} className="gap-1">
          <Chip label={r.label} price={r.price(prices)} selected={resilience[r.key]} onPress={() => onToggle?.(r.key)} />
          <Muted>{r.blurb}</Muted>
        </View>
      ))}
    </Sheet>
  );
}
