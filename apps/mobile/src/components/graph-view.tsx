// The design as a diagram: parts as tiles, traffic flowing left to right. Tap a
// part to select it. Colour is a hint only; every tile also carries a word, a
// replica count and, when something is off, a symbol.
import { ComponentKind, check, layout, type Graph } from '@arena/core';
import { color } from '@arena/config';
import { useMemo } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Svg, { G, Path, Polygon } from 'react-native-svg';

import { kindLabel } from '@/lib/labels';

const W = 116;
const H = 64;
const GAP_X = 40;
const GAP_Y = 16;
const PAD = 12;

const SHORT: Partial<Record<ComponentKind, string>> = {
  [ComponentKind.CLIENT]: 'Clients',
  [ComponentKind.CDN]: 'CDN',
  [ComponentKind.LOAD_BALANCER]: 'Balancer',
  [ComponentKind.APP_SERVER]: 'App',
  [ComponentKind.CACHE]: 'Cache',
  [ComponentKind.SQL_DB]: 'SQL',
  [ComponentKind.NOSQL_DB]: 'NoSQL',
  [ComponentKind.QUEUE]: 'Queue',
};

export function GraphView({
  graph,
  selectedId,
  linkFrom,
  onPick,
}: {
  graph: Graph;
  selectedId?: string;
  /** While linking, the part the new connection starts from. */
  linkFrom?: string;
  onPick: (id: string) => void;
}) {
  const placed = useMemo(() => layout(graph), [graph]);
  const issues = useMemo(() => check(graph), [graph]);
  const at = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const p of placed) m.set(p.id, { x: PAD + p.col * (W + GAP_X), y: PAD + p.row * (H + GAP_Y) });
    return m;
  }, [placed]);

  const cols = Math.max(0, ...placed.map((p) => p.col)) + 1;
  const rows = Math.max(0, ...placed.map((p) => p.row)) + 1;
  const width = PAD * 2 + cols * W + (cols - 1) * GAP_X;
  const height = PAD * 2 + rows * H + (rows - 1) * GAP_Y;
  const line = color('dark', 'text-muted');
  const flagged = new Set(issues.flatMap((i) => ('nodeId' in i ? [i.nodeId] : [])));

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="Design diagram">
      <View style={{ width, height }}>
        <Svg width={width} height={height} style={{ position: 'absolute' }}>
          {graph.edges.map((e) => {
            const a = at.get(e.from);
            const b = at.get(e.to);
            if (!a || !b) return null;
            const x1 = a.x + W;
            const y1 = a.y + H / 2;
            const x2 = b.x;
            const y2 = b.y + H / 2;
            const mid = (x1 + x2) / 2;
            return (
              <G key={`${e.from}>${e.to}`}>
                <Path d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2 - 6} ${y2}`} stroke={line} strokeWidth={1.5} fill="none" />
                <Polygon points={`${x2},${y2} ${x2 - 8},${y2 - 5} ${x2 - 8},${y2 + 5}`} fill={line} />
              </G>
            );
          })}
        </Svg>
        {graph.nodes.map((n) => {
          const p = at.get(n.id);
          if (!p) return null;
          const selected = n.id === selectedId;
          const linking = n.id === linkFrom;
          const odd = flagged.has(n.id);
          const border = linking ? 'border-flow' : selected ? 'border-accent' : odd ? 'border-warn' : 'border-border';
          const name = SHORT[n.kind] ?? kindLabel[n.kind] ?? n.id;
          const label = `${name}${n.replicas > 1 ? `, ${n.replicas} replicas` : ''}${odd ? ', not connected properly' : ''}`;
          return (
            <Pressable
              key={n.id}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => onPick(n.id)}
              className={`absolute justify-center rounded-xl border-2 bg-surface px-3 active:opacity-80 ${border}`}
              style={{ left: p.x, top: p.y, width: W, height: H }}>
              <Text numberOfLines={1} className="font-sans-semibold text-sm text-text">
                {odd ? '▲ ' : ''}
                {name}
              </Text>
              <Text className="font-mono text-xs text-text-muted">
                {n.kind === ComponentKind.CLIENT ? 'start' : `×${n.replicas}`}
                {linking ? ' · linking' : ''}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}
