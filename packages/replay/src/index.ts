// Replay view model shared by web (PixiJS) and mobile. It is derived from the server's SimResult
// (types come from proto/), never produced by a client simulation: replays only show ranked results.
import { ChaosKind, FailureReason, Health, type ComponentKind, type Design, type SimResult } from "@arena/core";

export type HealthName = "ok" | "warn" | "fail";

export interface ReplayNode {
  id: string;
  /** Present when the design was supplied to buildReplay. */
  kind?: ComponentKind;
}

export interface ReplayNodeState {
  id: string;
  health: HealthName;
  /** 0-100+, over 100 when overloaded. */
  utilPct: number;
  load: number;
  served: number;
  dropped: number;
}

/** Traffic on one design edge for one tick: `sent` reached the target, `shed` was failed fast by a circuit breaker. */
export interface ReplayLinkState {
  sent: number;
  shed: number;
}

export interface ReplayFrame {
  t: number;
  offered: number;
  retried: number;
  completed: number;
  dropped: number;
  avgLatencyMs: number;
  nodes: ReplayNodeState[];
  /** One per design edge, in the design's edge order. Empty for results from before links were reported. */
  links: ReplayLinkState[];
}

export interface ReplayEvent {
  kind: ChaosKind;
  startTick: number;
  /** Exclusive. */
  endTick: number;
  targetId: string;
  magnitude: number;
}

export interface ReplayFailure {
  tick: number;
  nodeId: string;
  reason: FailureReason;
}

export interface Replay {
  /** Decimal string: the uint64 seed does not fit a JS number. */
  seed: string;
  nodes: ReplayNode[];
  frames: ReplayFrame[];
  events: ReplayEvent[];
  failure?: ReplayFailure;
  score: number;
  availabilityPermille: number;
}

const healthNames: Partial<Record<Health, HealthName>> = {
  [Health.OK]: "ok",
  [Health.WARN]: "warn",
  [Health.FAIL]: "fail",
};

/** Unknown or unspecified health reads as "fail" so a bad value is never shown as fine. */
export function healthName(h: Health): HealthName {
  return healthNames[h] ?? "fail";
}

export function buildReplay(result: SimResult, design?: Design): Replay {
  const kinds = new Map(design?.nodes.map((n) => [n.id, n.kind]));
  const first = result.ticks[0];
  const nodes: ReplayNode[] = (first?.nodes ?? []).map((n) => ({ id: n.id, kind: kinds.get(n.id) }));

  return {
    seed: result.seed.toString(),
    nodes,
    frames: result.ticks.map((t) => ({
      t: t.t,
      offered: t.offered,
      retried: t.retried,
      completed: t.completed,
      dropped: t.dropped,
      avgLatencyMs: t.avgLatencyMs,
      nodes: t.nodes.map((n) => ({
        id: n.id,
        health: healthName(n.health),
        utilPct: n.utilPct,
        load: n.load,
        served: n.served,
        dropped: n.dropped,
      })),
      links: t.links.map((l) => ({ sent: l.sent, shed: l.shed })),
    })),
    events: result.events.map((e) => ({
      kind: e.kind,
      startTick: e.startTick,
      endTick: e.startTick + e.duration,
      targetId: e.targetId,
      magnitude: e.magnitude,
    })),
    failure: result.failure
      ? { tick: result.failure.tick, nodeId: result.failure.nodeId, reason: result.failure.reason }
      : undefined,
    score: result.summary?.score ?? 0,
    availabilityPermille: result.summary?.availabilityPermille ?? 0,
  };
}

/** Frame for tick t, clamped to the replay's range so scrubbers cannot go out of bounds. */
export function frameAt(replay: Replay, t: number): ReplayFrame | undefined {
  if (replay.frames.length === 0) return undefined;
  const i = Math.min(Math.max(Math.trunc(t), 0), replay.frames.length - 1);
  return replay.frames[i];
}

/** Chaos events in effect at tick t. */
export function activeEvents(replay: Replay, t: number): ReplayEvent[] {
  return replay.events.filter((e) => t >= e.startTick && t < e.endTick);
}

/** Events that begin exactly at tick t, for banners. */
export function startingEvents(replay: Replay, t: number): ReplayEvent[] {
  return replay.events.filter((e) => e.startTick === t);
}

/** Tick the replay should slow down and shake at, or undefined when the design held. */
export function failureTick(replay: Replay): number | undefined {
  return replay.failure?.tick;
}

/** The most any single link carried in one tick across the whole replay, so link styles share one scale. */
export function peakLinkLoad(replay: Replay): number {
  let peak = 0;
  for (const f of replay.frames) for (const l of f.links) peak = Math.max(peak, l.sent);
  return peak;
}

/** Peak drop ratio per tick (0-1) for drawing the timeline strip. */
export function dropSeries(replay: Replay): number[] {
  return replay.frames.map((f) => {
    const attempts = f.offered + f.retried;
    return attempts === 0 ? 0 : f.dropped / attempts;
  });
}
