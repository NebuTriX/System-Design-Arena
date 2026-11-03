// The design as a diagram: parts as tiles, traffic flowing left to right. Tap a
// part to select it. In a replay each tile also carries a health ring. Colour is
// a hint only; every tile has a word, a replica count and, when something is
// off, a symbol.
import { ComponentKind, check, layout, type Graph } from '@arena/core';
import { color } from '@arena/config';
import type { HealthName } from '@arena/replay';
import { useEffect, useMemo, useRef, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Svg, { Circle, G, Path, Polygon } from 'react-native-svg';

import { PartIcon } from '@/components/part-icon';
import { healthDisplay, kindLabel } from '@/lib/labels';

export const TILE_W = 140;
export const TILE_H = 72;
const GAP_X = 36;
const GAP_Y = 16;
const PAD = 12;
const ICON = 44;
const RING_R = 19;
const RING_C = 2 * Math.PI * RING_R;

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

export interface NodeHealth {
  health: HealthName;
  utilPct: number;
}

/** Where a tile sits, so a drag can find the part under a finger. Relative to the diagram's own origin. */
export function tilePosition(col: number, row: number): { x: number; y: number } {
  return { x: PAD + col * (TILE_W + GAP_X), y: PAD + row * (TILE_H + GAP_Y) };
}

export function GraphView({
  graph,
  selectedId,
  linkFrom,
  health,
  hoverId,
  onPick,
  onLayout,
  dragPoint,
  onHover,
}: {
  graph: Graph;
  selectedId?: string;
  /** While linking, the part the new connection starts from. */
  linkFrom?: string;
  /** Replay mode: each part's state at the current tick. */
  health?: Record<string, NodeHealth>;
  /** The part a dragged tray item is currently over. */
  hoverId?: string;
  onPick?: (id: string) => void;
  /** Reports each tile's rectangle (diagram coordinates) so drags can hit-test. */
  onLayout?: (rects: Record<string, { x: number; y: number; w: number; h: number }>) => void;
  /** A tray item being dragged: the finger's position in window coordinates. */
  dragPoint?: { x: number; y: number };
  /** Reports the part under the dragged item, and whether it is over the diagram at all. */
  onHover?: (id: string | undefined, inside: boolean) => void;
}) {
  const box = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const scrollX = useRef(0);
  const placed = useMemo(() => layout(graph), [graph]);
  const issues = useMemo(() => check(graph), [graph]);
  const at = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const p of placed) m.set(p.id, tilePosition(p.col, p.row));
    return m;
  }, [placed]);

  const cols = Math.max(0, ...placed.map((p) => p.col)) + 1;
  const rows = Math.max(0, ...placed.map((p) => p.row)) + 1;
  const width = PAD * 2 + cols * TILE_W + (cols - 1) * GAP_X;
  const height = PAD * 2 + rows * TILE_H + (rows - 1) * GAP_Y;
  const flagged = new Set(issues.flatMap((i) => ('nodeId' in i ? [i.nodeId] : [])));

  const muted = color('dark', 'text-muted');
  const tone = (h?: HealthName) => (h === 'fail' ? color('dark', 'fail') : h === 'warn' ? color('dark', 'warn') : color('dark', 'ok'));

  // Report where each tile is, once per layout, for drag hit-testing.
  useEffect(() => {
    if (!onLayout) return;
    const rects: Record<string, { x: number; y: number; w: number; h: number }> = {};
    for (const [id, p] of at) rects[id] = { x: p.x, y: p.y, w: TILE_W, h: TILE_H };
    onLayout(rects);
  }, [at, onLayout]);

  // Measure the diagram when a drag starts, then hit-test each move against the tiles.
  const dragging = dragPoint !== undefined;
  useEffect(() => {
    if (dragging) box.current?.measureInWindow((x, y, w, h) => (origin.current = { x, y, w, h }));
  }, [dragging]);
  useEffect(() => {
    if (!onHover) return;
    if (!dragPoint) {
      onHover(undefined, false);
      return;
    }
    const o = origin.current;
    const inside = dragPoint.x >= o.x && dragPoint.x <= o.x + o.w && dragPoint.y >= o.y && dragPoint.y <= o.y + o.h;
    const lx = dragPoint.x - o.x + scrollX.current;
    const ly = dragPoint.y - o.y;
    let hit: string | undefined;
    if (inside) for (const [id, p] of at) if (lx >= p.x && lx <= p.x + TILE_W && ly >= p.y && ly <= p.y + TILE_H) hit = id;
    onHover(hit, inside);
  }, [dragPoint, at, onHover]);

  return (
    <View ref={box} collapsable={false}>
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      scrollEventThrottle={16}
      onScroll={(e) => (scrollX.current = e.nativeEvent.contentOffset.x)}
      accessibilityLabel="Design diagram">
      <View style={{ width, height }}>
        <Svg width={width} height={height} style={{ position: 'absolute' }}>
          {graph.edges.map((e) => {
            const a = at.get(e.from);
            const b = at.get(e.to);
            if (!a || !b) return null;
            const x1 = a.x + TILE_W;
            const y1 = a.y + TILE_H / 2;
            const x2 = b.x;
            const y2 = b.y + TILE_H / 2;
            const mid = (x1 + x2) / 2;
            // In a replay an arrow turns warm when the part it leads to is struggling.
            const target = health?.[e.to]?.health;
            const stroke = !health ? muted : target === 'fail' ? color('dark', 'fail') : target === 'warn' ? color('dark', 'warn') : color('dark', 'flow');
            return (
              <G key={`${e.from}>${e.to}`}>
                <Path d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2 - 6} ${y2}`} stroke={stroke} strokeWidth={1.5} fill="none" />
                <Polygon points={`${x2},${y2} ${x2 - 8},${y2 - 5} ${x2 - 8},${y2 + 5}`} fill={stroke} />
              </G>
            );
          })}
        </Svg>
        {graph.nodes.map((n) => {
          const p = at.get(n.id);
          if (!p) return null;
          const selected = n.id === selectedId;
          const linking = n.id === linkFrom;
          const hovered = n.id === hoverId;
          const odd = flagged.has(n.id);
          const state = health?.[n.id];
          const border = hovered || linking ? 'border-flow' : selected ? 'border-accent' : odd ? 'border-warn' : 'border-border';
          const name = SHORT[n.kind] ?? kindLabel[n.kind] ?? n.id;
          const shown = state ? healthDisplay[state.health] : undefined;
          const label = [
            name,
            n.replicas > 1 ? `${n.replicas} replicas` : '',
            shown ? `${shown.word}, ${state?.utilPct} percent` : '',
            odd ? 'not connected properly' : '',
          ]
            .filter(Boolean)
            .join(', ');
          const ringColor = state ? tone(state.health) : color('dark', 'border');
          const filled = state ? Math.min(state.utilPct, 100) / 100 : 0;
          return (
            <Pressable
              key={n.id}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              disabled={!onPick}
              onPress={() => onPick?.(n.id)}
              className={`absolute flex-row items-center gap-2.5 rounded-2xl border-2 bg-surface px-2.5 active:opacity-80 ${border}`}
              style={{ left: p.x, top: p.y, width: TILE_W, height: TILE_H }}>
              <View style={{ width: ICON, height: ICON }} className="items-center justify-center rounded-xl bg-surface-2">
                <Svg width={ICON} height={ICON} style={{ position: 'absolute' }}>
                  <Circle cx={ICON / 2} cy={ICON / 2} r={RING_R} stroke={color('dark', 'border')} strokeWidth={3} fill="none" />
                  {state && (
                    <Circle
                      cx={ICON / 2}
                      cy={ICON / 2}
                      r={RING_R}
                      stroke={ringColor}
                      strokeWidth={3}
                      strokeLinecap="round"
                      fill="none"
                      strokeDasharray={`${RING_C * filled} ${RING_C}`}
                      transform={`rotate(-90 ${ICON / 2} ${ICON / 2})`}
                    />
                  )}
                </Svg>
                <PartIcon kind={n.kind} size={22} color={selected || hovered ? color('dark', 'accent') : color('dark', 'text')} />
              </View>
              <View className="flex-1 gap-0.5">
                <Text numberOfLines={1} className="font-sans-semibold text-sm text-text">
                  {odd ? '▲ ' : ''}
                  {name}
                </Text>
                {shown && state ? (
                  <Text numberOfLines={1} className={`font-sans-medium text-xs ${shown.text}`}>
                    {shown.symbol} {shown.word}
                  </Text>
                ) : (
                  <Text className="font-mono text-xs text-text-muted">
                    {n.kind === ComponentKind.CLIENT ? 'start' : `×${n.replicas}`}
                    {linking ? ' · linking' : ''}
                  </Text>
                )}
              </View>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
    </View>
  );
}
