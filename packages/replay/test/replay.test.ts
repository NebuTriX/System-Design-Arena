import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  ChaosKind,
  ComponentKind,
  DesignSchema,
  FailureReason,
  Health,
  SimResultSchema,
} from "@arena/core";
import { activeEvents, buildReplay, dropSeries, failureTick, frameAt, healthName, startingEvents } from "../src/index";

const result = create(SimResultSchema, {
  seed: 18446744073709551615n,
  events: [
    { kind: ChaosKind.NODE_CRASH, startTick: 1, duration: 2, targetId: "app" },
    { kind: ChaosKind.TRAFFIC_SPIKE, startTick: 2, duration: 3, magnitude: 300 },
  ],
  ticks: [
    { t: 0, offered: 100, completed: 100, nodes: [{ id: "app", load: 100, served: 100, utilPct: 25, health: Health.OK }] },
    { t: 1, offered: 100, retried: 0, completed: 50, dropped: 50, nodes: [{ id: "app", load: 100, served: 50, dropped: 50, utilPct: 100, health: Health.FAIL }] },
    { t: 2, offered: 0, retried: 0, dropped: 0, nodes: [{ id: "app", health: Health.WARN }] },
  ],
  failure: { tick: 1, nodeId: "app", reason: FailureReason.OVERLOAD },
  summary: { score: 640, availabilityPermille: 900 },
});

const design = create(DesignSchema, { nodes: [{ id: "app", kind: ComponentKind.APP_SERVER, replicas: 1 }] });

describe("buildReplay", () => {
  const replay = buildReplay(result, design);

  it("keeps the uint64 seed exact as a decimal string", () => {
    expect(replay.seed).toBe("18446744073709551615");
  });

  it("maps frames, nodes and kinds", () => {
    expect(replay.frames).toHaveLength(3);
    expect(replay.nodes).toEqual([{ id: "app", kind: ComponentKind.APP_SERVER }]);
    expect(replay.frames[1]?.nodes[0]).toMatchObject({ health: "fail", utilPct: 100, dropped: 50 });
  });

  it("turns event durations into half-open tick ranges", () => {
    expect(replay.events[0]).toMatchObject({ startTick: 1, endTick: 3 });
  });

  it("carries the failure moment and summary", () => {
    expect(failureTick(replay)).toBe(1);
    expect(replay.failure?.reason).toBe(FailureReason.OVERLOAD);
    expect(replay.score).toBe(640);
    expect(replay.availabilityPermille).toBe(900);
  });

  it("has no failure for a design that held", () => {
    const held = buildReplay(create(SimResultSchema, { ticks: result.ticks }));
    expect(failureTick(held)).toBeUndefined();
    expect(held.score).toBe(0);
  });

  it("works without a design", () => {
    expect(buildReplay(result).nodes[0]?.kind).toBeUndefined();
  });
});

describe("helpers", () => {
  const replay = buildReplay(result, design);

  it("clamps frameAt to the replay range", () => {
    expect(frameAt(replay, -5)?.t).toBe(0);
    expect(frameAt(replay, 1.9)?.t).toBe(1);
    expect(frameAt(replay, 99)?.t).toBe(2);
    expect(frameAt(buildReplay(create(SimResultSchema)), 0)).toBeUndefined();
  });

  it("finds active and starting events", () => {
    expect(activeEvents(replay, 0)).toHaveLength(0);
    expect(activeEvents(replay, 2).map((e) => e.kind)).toEqual([ChaosKind.NODE_CRASH, ChaosKind.TRAFFIC_SPIKE]);
    expect(activeEvents(replay, 3).map((e) => e.kind)).toEqual([ChaosKind.TRAFFIC_SPIKE]);
    expect(startingEvents(replay, 2).map((e) => e.kind)).toEqual([ChaosKind.TRAFFIC_SPIKE]);
  });

  it("computes the drop ratio per tick and handles empty ticks", () => {
    expect(dropSeries(replay)).toEqual([0, 0.5, 0]);
  });

  it("never reads unknown health as ok", () => {
    expect(healthName(Health.UNSPECIFIED)).toBe("fail");
    expect(healthName(Health.OK)).toBe("ok");
    expect(healthName(Health.WARN)).toBe("warn");
  });
});
