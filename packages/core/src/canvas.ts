// Geometry for the free-form builder canvas, shared by the mobile (react-native-svg) and web (React Flow) renderers so
// both place, link and hit-test parts the same way. Pure functions over plain data; coordinates are canvas units
// (1 unit = 1 px at zoom 1), with a part's position being its tile's top-left corner.
import { ComponentKind, type Prices } from "./gen/arena/v1/sim_pb";
import { CLIENT_ID, hasOutput, layout, type Graph, type GraphNode, type Point } from "./graph";

/** Tiles are square. */
export const TILE = 88;
/** Positions snap to this grid. */
export const GRID = 8;
/** How far from a port's centre a touch still counts as the port. */
export const PORT_HIT = 22;
/** Room kept between tiles when the canvas picks a spot. */
export const TILE_GAP = 40;
const ORIGIN = 24;

export const snap = (v: number): number => Math.round(v / GRID) * GRID;

/** Where an unplaced node goes: the automatic left-to-right layout, spaced for square tiles. */
function autoPos(col: number, row: number): Point {
  return { x: ORIGIN + col * (TILE + TILE_GAP), y: ORIGIN + row * (TILE + TILE_GAP) };
}

function overlaps(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < TILE + GRID && Math.abs(a.y - b.y) < TILE + GRID;
}

/** The nearest free grid spot at or below p, so a new tile never lands on another. */
export function freeSpot(nodes: GraphNode[], p: Point): Point {
  const at = { x: Math.max(0, snap(p.x)), y: Math.max(0, snap(p.y)) };
  for (let i = 0; i < 64; i++) {
    if (!nodes.some((n) => n.pos && overlaps(n.pos, at))) return at;
    at.y += TILE + GRID;
  }
  return at;
}

/** Gives every node without a position one, from the automatic layout, without moving the ones the player placed. */
export function place(g: Graph): Graph {
  if (g.nodes.every((n) => n.pos)) return g;
  const auto = new Map(layout(g).map((p) => [p.id, autoPos(p.col, p.row)]));
  // Placed nodes keep their spot; each unplaced one takes the first free spot near its layout position.
  const taken = g.nodes.filter((n) => n.pos);
  const nodes = g.nodes.map((n) => {
    if (n.pos) return n;
    const next = { ...n, pos: freeSpot(taken, auto.get(n.id) ?? { x: ORIGIN, y: ORIGIN }) };
    taken.push(next);
    return next;
  });
  return { ...g, nodes };
}

export function moveNode(g: Graph, id: string, p: Point): Graph {
  const pos = { x: Math.max(0, snap(p.x)), y: Math.max(0, snap(p.y)) };
  return { ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, pos } : n)) };
}

/** A spot to the right of the given node for a part added next to it. */
export function spotAfter(g: Graph, id: string): Point {
  const from = g.nodes.find((n) => n.id === id)?.pos ?? { x: ORIGIN, y: ORIGIN };
  return freeSpot(g.nodes, { x: from.x + TILE + TILE_GAP, y: from.y });
}

export function inPort(n: GraphNode): Point {
  const p = n.pos ?? { x: 0, y: 0 };
  return { x: p.x, y: p.y + TILE / 2 };
}

export function outPort(n: GraphNode): Point {
  const p = n.pos ?? { x: 0, y: 0 };
  return { x: p.x + TILE, y: p.y + TILE / 2 };
}

/** The topmost (last drawn) node whose tile contains p. */
export function nodeAt(g: Graph, p: Point, slop = 0): GraphNode | undefined {
  for (const n of [...g.nodes].reverse()) {
    if (!n.pos) continue;
    if (p.x >= n.pos.x - slop && p.x <= n.pos.x + TILE + slop && p.y >= n.pos.y - slop && p.y <= n.pos.y + TILE + slop) return n;
  }
  return undefined;
}

/**
 * The output port under p, if any. The whole right quarter of a tile counts as well as the port itself, so the target
 * is big enough for a finger. Only output ports start links; a link ends anywhere on the target tile.
 */
export function outPortAt(g: Graph, p: Point): GraphNode | undefined {
  for (const n of [...g.nodes].reverse()) {
    if (!n.pos || !hasOutput(n.kind)) continue;
    const o = outPort(n);
    if (Math.hypot(p.x - o.x, p.y - o.y) <= PORT_HIT) return n;
    if (p.x >= n.pos.x + (TILE * 3) / 4 && p.x <= n.pos.x + TILE && p.y >= n.pos.y && p.y <= n.pos.y + TILE) return n;
  }
  return undefined;
}

/** A link drawn as a cubic curve leaving the source to the right and entering the target from the left. */
export interface Curve {
  p0: Point;
  c1: Point;
  c2: Point;
  p3: Point;
}

export function curve(a: Point, b: Point): Curve {
  const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
  return { p0: a, c1: { x: a.x + dx, y: a.y }, c2: { x: b.x - dx, y: b.y }, p3: b };
}

export function linkCurve(from: GraphNode, to: GraphNode): Curve {
  return curve(outPort(from), inPort(to));
}

export function curvePath(c: Curve): string {
  return `M${c.p0.x} ${c.p0.y} C${c.c1.x} ${c.c1.y} ${c.c2.x} ${c.c2.y} ${c.p3.x} ${c.p3.y}`;
}

/** The point at t (0..1) along the curve. */
export function pointAt(c: Curve, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return {
    x: a * c.p0.x + b * c.c1.x + d * c.c2.x + e * c.p3.x,
    y: a * c.p0.y + b * c.c1.y + d * c.c2.y + e * c.p3.y,
  };
}

/** n+1 evenly spaced (in t) points along the curve, for renderers that animate along a polyline. */
export function sampleCurve(c: Curve, n = 24): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= n; i++) pts.push(pointAt(c, i / n));
  return pts;
}

/** Approximate length, for keeping particle speed constant across short and long links. */
export function curveLength(c: Curve): number {
  let len = 0;
  let prev: Point | undefined;
  for (const p of sampleCurve(c, 16)) {
    if (prev) len += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  return len;
}

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function bounds(g: Graph): Bounds {
  const placed = g.nodes.filter((n) => n.pos);
  if (placed.length === 0) return { x: 0, y: 0, w: TILE, h: TILE };
  const xs = placed.map((n) => n.pos!.x);
  const ys = placed.map((n) => n.pos!.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) + TILE - x, h: Math.max(...ys) + TILE - y };
}

export interface CanvasView {
  scale: number;
  /** Screen position of canvas point (0, 0). */
  x: number;
  y: number;
}

export const MIN_SCALE = 0.4;
export const MAX_SCALE = 2;

export const clampScale = (s: number): number => Math.min(Math.max(s, MIN_SCALE), MAX_SCALE);

/** The view that fits the bounds inside a viewport with some padding, never zooming in past 1. */
export function fitView(b: Bounds, viewport: { w: number; h: number }, pad = 32): CanvasView {
  const scale = clampScale(Math.min(1, (viewport.w - pad * 2) / b.w, (viewport.h - pad * 2) / b.h));
  return {
    scale,
    x: (viewport.w - b.w * scale) / 2 - b.x * scale,
    y: (viewport.h - b.h * scale) / 2 - b.y * scale,
  };
}

export const toCanvas = (v: CanvasView, screen: Point): Point => ({ x: (screen.x - v.x) / v.scale, y: (screen.y - v.y) / v.scale });

/** How one kind of part performs, from the server's published numbers. */
export interface PartSpec {
  cost: number;
  capacity: number;
  latencyMs: number;
  hitPct: number;
}

export function partSpec(prices: Prices | undefined, kind: ComponentKind): PartSpec | undefined {
  const p = prices?.components.find((c) => c.kind === kind);
  return p ? { cost: p.perReplica, capacity: p.capacity, latencyMs: p.latencyMs, hitPct: p.hitPct } : undefined;
}

/** Mirrors the engine: app replicas without a load balancer in front each add only this share of a server. */
export const UNBALANCED_REPLICA_PCT = 70;

export function isBalanced(g: Graph, id: string): boolean {
  return g.edges.some((e) => e.to === id && g.nodes.find((n) => n.id === e.from)?.kind === ComponentKind.LOAD_BALANCER);
}

/** Requests per tick a node can serve with no chaos, as the engine computes it. 0 for the client. */
export function nodeCapacity(g: Graph, n: GraphNode, prices: Prices | undefined): number {
  if (n.id === CLIENT_ID) return 0;
  const spec = partSpec(prices, n.kind);
  if (!spec) return 0;
  let scaled = 100 * n.replicas;
  if (n.kind === ComponentKind.APP_SERVER && n.replicas > 1 && !isBalanced(g, n.id)) {
    scaled = 100 + (n.replicas - 1) * UNBALANCED_REPLICA_PCT;
  }
  return Math.floor((spec.capacity * scaled) / 100);
}
