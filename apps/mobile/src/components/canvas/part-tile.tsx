// One part on the canvas: a square tile with its icon, name, replica count and
// traffic, a health badge and a load bar. Colour is a hint only: health always
// has a symbol and a number too, and the tile's accessibility label says it all.
import { TILE, hasInput, hasOutput, type GraphNode } from '@arena/core';
import { color } from '@arena/config';
import type { HealthName } from '@arena/replay';
import { Text, View } from 'react-native';

import { PartIcon } from '@/components/part-icon';
import { healthDisplay, kindShort } from '@/lib/labels';

export const PORT = 12;

export interface TileState {
  /** Requests a tick reaching the part (replay) or what it can take (building). */
  rps: number;
  /** True while building: rps is capacity, not load. */
  isCapacity: boolean;
  health?: HealthName;
  utilPct?: number;
  dropped?: number;
}

export type TileMark = 'selected' | 'target' | 'blocked' | 'chaos' | 'failure' | 'issue' | undefined;

export function tileLabel(n: GraphNode, s: TileState, issue: boolean): string {
  const name = kindShort[n.kind] ?? n.id;
  return [
    name,
    n.replicas > 1 ? `${n.replicas} replicas` : '',
    s.isCapacity ? (s.rps ? `takes up to ${s.rps} requests a second` : '') : `${s.rps} requests a second`,
    s.health ? `${healthDisplay[s.health].word}, ${s.utilPct ?? 0} percent load` : '',
    s.dropped ? `dropping ${s.dropped}` : '',
    issue ? 'not wired properly' : '',
  ]
    .filter(Boolean)
    .join(', ');
}

export function PartTile({ node, state, mark, linking }: { node: GraphNode; state: TileState; mark: TileMark; linking: boolean }) {
  const pos = node.pos ?? { x: 0, y: 0 };
  // The client has no capacity, so it has no health to show.
  const h = hasInput(node.kind) ? state.health : undefined;
  const shown = h ? healthDisplay[h] : undefined;
  const border = {
    selected: 'border-accent',
    target: 'border-flow',
    blocked: 'border-border opacity-40',
    chaos: 'border-warn',
    failure: 'border-fail',
    issue: 'border-warn',
  }[mark ?? 'selected'];
  const util = Math.min(state.utilPct ?? 0, 100);
  const name = kindShort[node.kind] ?? node.id;

  return (
    <View
      pointerEvents="none"
      className={`absolute items-center justify-center rounded-2xl border-2 bg-surface ${mark ? border : 'border-border'}`}
      style={{ left: pos.x, top: pos.y, width: TILE, height: TILE }}>
      <PartIcon kind={node.kind} size={26} color={mark === 'selected' ? color('dark', 'accent') : color('dark', 'text')} />
      <Text numberOfLines={1} className="mt-0.5 font-sans-semibold text-xs text-text">
        {mark === 'issue' ? '▲ ' : ''}
        {name}
        {node.replicas > 1 ? <Text className="font-mono text-xs text-text-muted"> ×{node.replicas}</Text> : null}
      </Text>
      {state.rps > 0 && (
        <Text numberOfLines={1} className="font-mono text-[10px] text-text-muted">
          {state.isCapacity ? '≤' : ''}
          {formatRps(state.rps)}/s
        </Text>
      )}

      {shown && (
        <View className={`absolute -right-2 -top-2 flex-row items-center rounded-full border border-border bg-surface-2 px-1.5`}>
          <Text className={`font-mono-medium text-[10px] ${shown.text}`}>
            {shown.symbol} {Math.min(state.utilPct ?? 0, 999)}%
          </Text>
        </View>
      )}
      {mark === 'chaos' && (
        <View className="absolute -left-2 -top-2 rounded-full border border-warn bg-surface-2 px-1">
          <Text className="font-sans-semibold text-[10px] text-warn">⚡</Text>
        </View>
      )}

      {shown && (
        <View className="absolute bottom-1.5 left-2 right-2 h-1 overflow-hidden rounded-full bg-border">
          <View className={`h-1 rounded-full ${shown.bar}`} style={{ width: `${util}%` }} />
        </View>
      )}

      {hasInput(node.kind) && (
        <View
          className="absolute rounded-full border-2 border-text-muted bg-surface-2"
          style={{ left: -PORT / 2 - 1, top: TILE / 2 - PORT / 2 - 2, width: PORT, height: PORT }}
        />
      )}
      {hasOutput(node.kind) && (
        <View
          className={`absolute rounded-full border-2 ${linking ? 'border-accent bg-accent' : 'border-text-muted bg-surface-2'}`}
          style={{ right: -PORT / 2 - 1, top: TILE / 2 - PORT / 2 - 2, width: PORT, height: PORT }}
        />
      )}
    </View>
  );
}

export function formatRps(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}
