// The free-form design canvas: square part tiles placed anywhere, linked by
// dragging from a part's output port onto another part, with traffic drawn
// along the links. Pinch or use the buttons to zoom; drag empty space to pan.
//
// One responder on the canvas handles every gesture, because the canvas
// decides what a touch means from where it lands: an output port starts a link,
// a tile moves it (or selects it, on a tap), empty space pans, two fingers zoom.
// The geometry lives in @arena/core so the web canvas behaves the same.
/* eslint-disable react-hooks/refs --
   PanResponder keeps its callbacks for the whole gesture, so they read gesture
   state and the latest props through refs. Nothing reads a ref to render. */
import {
  IDLE_FLOW,
  NO_FLOW,
  TILE,
  bounds,
  check,
  clampScale,
  curveLength,
  curvePath,
  fitView,
  flowStyle,
  linkCurve,
  linkError,
  liveEdges,
  nodeAt,
  nodeCapacity,
  outPort,
  outPortAt,
  pointAt,
  sampleCurve,
  snap,
  toCanvas,
  type CanvasView,
  type Graph,
  type Point,
  type Prices,
} from '@arena/core';
import { color } from '@arena/config';
import type { ReplayFrame } from '@arena/replay';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentRef } from 'react';
import { PanResponder, Pressable, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Defs, G, Line, Path, Pattern, Polygon, Rect, Text as SvgText } from 'react-native-svg';

import { PartTile, formatRps, tileLabel, type TileMark, type TileState } from '@/components/canvas/part-tile';
import { TrafficLayer, type FlowLink } from '@/components/canvas/traffic-layer';

const MOVE_PX = 6;
const EDGE_HIT = 14;
const EXTRA = 800;
// Parts never sit above or left of canvas (0, 0), but the view can pan past it,
// so the drawing layer starts this far up and left to keep the grid going.
const MARGIN = 1632; // a multiple of the 24-unit dot grid

export interface Probe {
  inside: boolean;
  /** Canvas coordinates of the point. */
  at: Point;
  nodeId?: string;
}

export interface CanvasHandle {
  /** Where a window point (a part dragged from the tray) falls on the canvas. */
  probe(p: Point): Probe;
  /** Re-reads where the canvas sits in the window; call when a drag from outside begins. */
  measure(): void;
  /** The canvas point at the middle of what is on screen, for parts added without a drop. */
  centre(): Point;
}

interface Props {
  graph: Graph;
  prices?: Prices;
  /** Replay mode: the tick to show. Without it the canvas is in building mode. */
  frame?: ReplayFrame;
  /** Busiest link over the replay, so styles share one scale. */
  peak?: number;
  editable?: boolean;
  selectedId?: string;
  selectedEdge?: number;
  /** The part a dragged tray item would land on. */
  dropTargetId?: string;
  chaosIds?: ReadonlySet<string>;
  failureId?: string;
  onSelect?: (id: string | undefined) => void;
  onSelectEdge?: (index: number | undefined) => void;
  onMove?: (id: string, pos: Point) => void;
  onLink?: (from: string, to: string) => void;
  /** A link the player tried that the rules refuse. */
  onRefuse?: (error: string) => void;
}

type Gesture =
  | { mode: 'none' }
  | { mode: 'pan'; start: Point; view: CanvasView; moved: boolean }
  | { mode: 'move'; start: Point; id: string; from: Point; moved: boolean; to?: Point }
  | { mode: 'link'; start: Point; from: string; moved: boolean }
  | { mode: 'pinch'; dist: number; mid: Point; view: CanvasView };

const touchesOf = (e: GestureResponderEvent) => e.nativeEvent.touches.map((t) => ({ x: t.pageX, y: t.pageY }));

export const DesignCanvas = forwardRef<CanvasHandle, Props>(function DesignCanvas(props, ref) {
  const { graph, prices, frame, peak = 0, editable = false } = props;
  const reduceMotion = useReducedMotion();
  const box = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<CanvasView>();
  const [drag, setDrag] = useState<{ id: string; pos: Point }>();
  const [draft, setDraft] = useState<{ from: string; to: Point; target?: string; ok: boolean }>();

  // Show the part being dragged where the finger is; everything else as given.
  const shown = useMemo<Graph>(
    () => (drag ? { ...graph, nodes: graph.nodes.map((n) => (n.id === drag.id ? { ...n, pos: drag.pos } : n)) } : graph),
    [graph, drag],
  );
  const v = view ?? { scale: 1, x: 0, y: 0 };

  const latest = useRef({ props, shown, v, draft });
  latest.current = { props, shown, v, draft };
  const gesture = useRef<Gesture>({ mode: 'none' });

  const measure = useCallback(() => {
    box.current?.measureInWindow((x, y, w, h) => (origin.current = { x, y, w, h }));
  }, []);

  const local = (p: Point): Point => ({ x: p.x - origin.current.x, y: p.y - origin.current.y });
  const canvasPoint = (p: Point) => toCanvas(latest.current.v, local(p));

  useImperativeHandle(ref, () => ({
    probe(p) {
      const o = origin.current;
      const inside = p.x >= o.x && p.x <= o.x + o.w && p.y >= o.y && p.y <= o.y + o.h;
      const at = canvasPoint(p);
      return { inside, at, nodeId: inside ? nodeAt(latest.current.shown, at, 8)?.id : undefined };
    },
    measure,
    centre() {
      return toCanvas(latest.current.v, { x: size.w / 2 - TILE / 2, y: size.h / 2 - TILE / 2 });
    },
  }));

  const edgeAt = (g: Graph, p: Point, scale: number): number | undefined => {
    let best: number | undefined;
    let bestD = EDGE_HIT / scale;
    g.edges.forEach((e, i) => {
      const a = g.nodes.find((n) => n.id === e.from);
      const b = g.nodes.find((n) => n.id === e.to);
      if (!a?.pos || !b?.pos) return;
      for (const q of sampleCurve(linkCurve(a, b), 20)) {
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    });
    return best;
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          measure();
          const [t] = touchesOf(e);
          if (!t) return;
          const { props: p, shown: g, v: cur } = latest.current;
          const at = canvasPoint(t);
          const port = p.editable ? outPortAt(g, at) : undefined;
          const tile = nodeAt(g, at);
          // A tile on a read-only canvas still selects on a tap; dragging it pans instead.
          if (port) gesture.current = { mode: 'link', start: t, from: port.id, moved: false };
          else if (tile) gesture.current = { mode: 'move', start: t, id: tile.id, from: tile.pos ?? at, moved: false };
          else gesture.current = { mode: 'pan', start: t, view: cur, moved: false };
        },
        onPanResponderMove: (e) => {
          const ts = touchesOf(e);
          const cur = latest.current.v;
          const gs = gesture.current;
          if (ts.length >= 2) {
            const [a, b] = ts as [Point, Point];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            const mid = local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
            if (gs.mode !== 'pinch') {
              setDrag(undefined);
              setDraft(undefined);
              gesture.current = { mode: 'pinch', dist, mid, view: cur };
              return;
            }
            const scale = clampScale((gs.view.scale * dist) / Math.max(gs.dist, 1));
            // Keep the canvas point under the fingers' midpoint where it was.
            const anchor = toCanvas(gs.view, gs.mid);
            setView({ scale, x: mid.x - anchor.x * scale, y: mid.y - anchor.y * scale });
            return;
          }
          const [t] = ts;
          if (!t || gs.mode === 'none' || gs.mode === 'pinch') return;
          const dx = t.x - gs.start.x;
          const dy = t.y - gs.start.y;
          if (!gs.moved && Math.hypot(dx, dy) < MOVE_PX) return;
          gs.moved = true;
          const { props: p, shown: g } = latest.current;
          if (gs.mode === 'pan' || (gs.mode === 'move' && !p.editable)) {
            const base = gs.mode === 'pan' ? gs.view : cur;
            if (gs.mode === 'move') gesture.current = { mode: 'pan', start: t, view: cur, moved: true };
            else setView({ ...base, x: base.x + dx, y: base.y + dy });
          } else if (gs.mode === 'move') {
            gs.to = { x: Math.max(0, gs.from.x + dx / cur.scale), y: Math.max(0, gs.from.y + dy / cur.scale) };
            setDrag({ id: gs.id, pos: gs.to });
          } else if (gs.mode === 'link') {
            const at = canvasPoint(t);
            const over = nodeAt(g, at, 8);
            const target = over && over.id !== gs.from ? over.id : undefined;
            setDraft({ from: gs.from, to: at, target, ok: target ? !linkError(g, gs.from, target) : false });
          }
        },
        onPanResponderRelease: () => {
          const gs = gesture.current;
          const { props: p, shown: g, v: cur, draft: d } = latest.current;
          gesture.current = { mode: 'none' };
          if (gs.mode === 'move') {
            if (gs.moved && gs.to) p.onMove?.(gs.id, { x: snap(gs.to.x), y: snap(gs.to.y) });
            else p.onSelect?.(gs.id);
            setDrag(undefined);
          } else if (gs.mode === 'link') {
            if (!gs.moved) p.onSelect?.(gs.from);
            else if (d?.target) {
              const err = linkError(g, d.from, d.target);
              if (err) p.onRefuse?.(err);
              else p.onLink?.(d.from, d.target);
            }
            setDraft(undefined);
          } else if (gs.mode === 'pan' && !gs.moved) {
            const at = toCanvas(cur, local(gs.start));
            const edge = edgeAt(g, at, cur.scale);
            if (edge !== undefined && p.onSelectEdge) p.onSelectEdge(edge);
            else p.onSelect?.(undefined);
          }
        },
        onPanResponderTerminate: () => {
          gesture.current = { mode: 'none' };
          setDrag(undefined);
          setDraft(undefined);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [measure],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setSize({ w, h });
    setView((prev) => prev ?? fitView(bounds(graph), { w, h }));
    measure();
  };

  // When a part is added off screen, zoom out so the whole design is in view.
  const count = graph.nodes.length;
  const seen = useRef(count);
  useEffect(() => {
    if (count <= seen.current || size.w === 0) {
      seen.current = count;
      return;
    }
    seen.current = count;
    const cur = latest.current.v;
    const outside = graph.nodes.some((n) => {
      if (!n.pos) return false;
      const x = cur.x + n.pos.x * cur.scale;
      const y = cur.y + n.pos.y * cur.scale;
      return x < 0 || y < 0 || x + TILE * cur.scale > size.w || y + TILE * cur.scale > size.h;
    });
    if (outside) setView(fitView(bounds(graph), size));
  }, [count, graph, size]);

  const zoom = (factor: number) => {
    const c = { x: size.w / 2, y: size.h / 2 };
    const anchor = toCanvas(v, c);
    const scale = clampScale(v.scale * factor);
    setView({ scale, x: c.x - anchor.x * scale, y: c.y - anchor.y * scale });
  };

  // What each tile shows.
  const issues = useMemo(() => (editable ? check(graph) : []), [editable, graph]);
  const flagged = new Set(issues.flatMap((i) => ('nodeId' in i ? [i.nodeId] : [])));
  const ticks = new Map(frame?.nodes.map((n) => [n.id, n]));
  const stateOf = (id: string): TileState => {
    const n = shown.nodes.find((x) => x.id === id)!;
    const t = ticks.get(id);
    if (frame && t) return { rps: t.load, isCapacity: false, health: t.health, utilPct: t.utilPct, dropped: t.dropped };
    return { rps: nodeCapacity(graph, n, prices), isCapacity: true };
  };
  const markOf = (id: string): TileMark => {
    if (props.failureId === id) return 'failure';
    if (draft?.target === id) return draft.ok ? 'target' : 'blocked';
    if (props.dropTargetId === id) return 'target';
    if (props.selectedId === id) return 'selected';
    if (props.chaosIds?.has(id)) return 'chaos';
    if (flagged.has(id)) return 'issue';
    return undefined;
  };

  // How each link is drawn.
  const live = useMemo(() => liveEdges(graph), [graph]);
  const links = shown.edges.flatMap((e, i) => {
    const a = shown.nodes.find((n) => n.id === e.from);
    const b = shown.nodes.find((n) => n.id === e.to);
    if (!a?.pos || !b?.pos) return [];
    const c = linkCurve(a, b);
    let style = live[i] ? IDLE_FLOW : NO_FLOW;
    let stroke = live[i] ? color('dark', 'text-muted') : color('dark', 'border');
    let sent: number | undefined;
    if (frame) {
      const l = frame.links[i] ?? { sent: 0, shed: 0 };
      const t = ticks.get(e.to);
      const lost = l.sent + l.shed > 0 ? l.shed / (l.sent + l.shed) : 0;
      const droppedThere = t && t.load > 0 ? t.dropped / t.load : 0;
      style = flowStyle(l.sent, peak, lost + (1 - lost) * droppedThere);
      sent = l.sent;
      stroke =
        t?.health === 'fail' ? color('dark', 'fail') : t?.health === 'warn' ? color('dark', 'warn') : l.sent > 0 ? color('dark', 'flow') : color('dark', 'border');
    }
    if (props.selectedEdge === i) stroke = color('dark', 'accent');
    return [{ key: `${e.from}>${e.to}`, index: i, curve: c, length: curveLength(c), style, stroke, sent }];
  });
  const flows: FlowLink[] = reduceMotion ? [] : links.filter((l) => l.style.particles > 0);

  const b = bounds(shown);
  const W = Math.max(b.x + b.w, (size.w - v.x) / v.scale) + EXTRA + MARGIN;
  const H = Math.max(b.y + b.h, (size.h - v.y) / v.scale) + EXTRA + MARGIN;
  const draftFrom = draft ? shown.nodes.find((n) => n.id === draft.from) : undefined;

  return (
    <View className="flex-1">
    <View ref={box} collapsable={false} onLayout={onLayout} className="flex-1 overflow-hidden bg-bg" {...responder.panHandlers}>
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: W,
          height: H,
          transformOrigin: 'top left',
          transform: [{ translateX: v.x - MARGIN * v.scale }, { translateY: v.y - MARGIN * v.scale }, { scale: v.scale }],
        }}>
        <Svg width={W} height={H} style={{ position: 'absolute' }}>
          <Defs>
            <Pattern id="dots" width={24} height={24} patternUnits="userSpaceOnUse">
              <Rect x={11} y={11} width={2} height={2} fill={color('dark', 'border')} />
            </Pattern>
          </Defs>
          <Rect x={0} y={0} width={W} height={H} fill="url(#dots)" />
          <G transform={`translate(${MARGIN} ${MARGIN})`}>
          {links.map((l) => {
            const end = l.curve.p3;
            return (
              <G key={l.key}>
                <Path
                  d={curvePath({ ...l.curve, p3: { x: end.x - 6, y: end.y } })}
                  stroke={l.stroke}
                  strokeWidth={l.style.width}
                  strokeOpacity={frame ? 0.55 : 0.8}
                  strokeDasharray={!frame && l.style === NO_FLOW ? '4 4' : undefined}
                  fill="none"
                />
                <Polygon points={`${end.x},${end.y} ${end.x - 8},${end.y - 5} ${end.x - 8},${end.y + 5}`} fill={l.stroke} />
              </G>
            );
          })}
          {flows.length > 0 && <TrafficLayer links={flows} running={!reduceMotion} />}
          {frame &&
            reduceMotion &&
            links.map((l) => {
              const m = pointAt(l.curve, 0.5);
              return (
                <SvgText key={`${l.key}:label`} x={m.x} y={m.y - 6} fill={color('dark', 'text-muted')} fontSize={10} textAnchor="middle">
                  {`${formatRps(l.sent ?? 0)}/s`}
                </SvgText>
              );
            })}
          {draft && draftFrom && (
            <Line
              x1={outPort(draftFrom).x}
              y1={outPort(draftFrom).y}
              x2={draft.to.x}
              y2={draft.to.y}
              stroke={draft.target && !draft.ok ? color('dark', 'fail') : color('dark', 'accent')}
              strokeWidth={2}
              strokeDasharray="6 4"
            />
          )}
          </G>
        </Svg>

        {shown.nodes.map((n) => {
          const s = stateOf(n.id);
          return (
            <View key={n.id} style={{ position: 'absolute', left: MARGIN, top: MARGIN }}>
              <PartTile node={n} state={s} mark={markOf(n.id)} linking={draft?.from === n.id} />
              {/* Screen readers and keyboards reach parts through these. Pointers pass through to the canvas
                  responder, so a drag that ends on a tile is not also a click. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tileLabel(n, s, flagged.has(n.id))}
                accessibilityState={{ selected: props.selectedId === n.id }}
                accessibilityHint={editable ? 'Opens its settings' : undefined}
                onPress={() => props.onSelect?.(n.id)}
                style={{ position: 'absolute', left: n.pos?.x ?? 0, top: n.pos?.y ?? 0, width: TILE, height: TILE, pointerEvents: 'none' }}
              />
            </View>
          );
        })}
      </View>
    </View>

      <View className="absolute bottom-3 right-3 flex-row gap-2">
        <ZoomButton label="Zoom out" text="−" onPress={() => zoom(1 / 1.25)} />
        <ZoomButton label="Fit the design on screen" text="⤢" onPress={() => setView(fitView(bounds(shown), size))} />
        <ZoomButton label="Zoom in" text="+" onPress={() => zoom(1.25)} />
      </View>
    </View>
  );
});

function ZoomButton({ label, text, onPress }: { label: string; text: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="h-11 w-11 items-center justify-center rounded-xl border border-border bg-surface-2 active:opacity-80">
      <Text className="font-sans-semibold text-lg text-text">{text}</Text>
    </Pressable>
  );
}
