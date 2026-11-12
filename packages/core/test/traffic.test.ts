import { describe, expect, it } from "vitest";
import { CLIENT_ID, ComponentKind, NO_FLOW, addNode, connect, flowStyle, isDroppedParticle, liveEdges, newGraph, particleT, type Edit, type Graph } from "../src";

function must(e: Edit): Graph {
  if (!e.ok) throw new Error(`edit refused: ${e.error}`);
  return e.graph;
}

describe("flowStyle", () => {
  it("draws nothing on an idle link", () => {
    expect(flowStyle(0, 1000)).toEqual(NO_FLOW);
  });

  it("makes busier links thicker, faster and fuller", () => {
    const quiet = flowStyle(10, 1000);
    const busy = flowStyle(1000, 1000);
    expect(busy.width).toBeGreaterThan(quiet.width);
    expect(busy.speed).toBeGreaterThan(quiet.speed);
    expect(busy.particles).toBeGreaterThan(quiet.particles);
  });

  it("marks lost traffic", () => {
    const s = flowStyle(500, 1000, 0.5);
    expect(s.dropped).toBeGreaterThan(0);
    const red = Array.from({ length: s.particles }, (_, i) => isDroppedParticle(s, i)).filter(Boolean).length;
    expect(red).toBe(s.dropped);
  });
});

describe("particleT", () => {
  it("is deterministic and stays within the link", () => {
    const s = flowStyle(300, 1000);
    for (const sec of [0, 0.5, 3.25, 100]) {
      for (let i = 0; i < s.particles; i++) {
        const t = particleT(sec, s, 200, i);
        expect(t).toBeGreaterThanOrEqual(0);
        expect(t).toBeLessThan(1);
        expect(particleT(sec, s, 200, i)).toBe(t);
      }
    }
  });
});

describe("liveEdges", () => {
  it("marks only edges traffic can reach", () => {
    let g = must(addNode(newGraph(), ComponentKind.APP_SERVER));
    g = must(addNode(g, ComponentKind.CACHE));
    g = must(addNode(g, ComponentKind.SQL_DB));
    g = must(connect(g, CLIENT_ID, "app"));
    g = must(connect(g, "cache", "sql"));
    expect(liveEdges(g)).toEqual([true, false]);
  });
});
