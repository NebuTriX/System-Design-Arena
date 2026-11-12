import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import {
  CLIENT_ID,
  ComponentKind,
  GRID,
  PricesSchema,
  TILE,
  addNode,
  bounds,
  connect,
  curve,
  fitView,
  fromDesign,
  linkError,
  moveNode,
  newGraph,
  nodeAt,
  nodeCapacity,
  outPort,
  outPortAt,
  place,
  pointAt,
  setReplicas,
  spotAfter,
  toCanvas,
  toDesign,
  type Edit,
  type Graph,
} from "../src";

function must(e: Edit): Graph {
  if (!e.ok) throw new Error(`edit refused: ${e.error}`);
  return e.graph;
}

const prices = create(PricesSchema, {
  components: [
    { kind: ComponentKind.LOAD_BALANCER, perReplica: 1, capacity: 20000, latencyMs: 1 },
    { kind: ComponentKind.APP_SERVER, perReplica: 2, capacity: 400, latencyMs: 20 },
    { kind: ComponentKind.SQL_DB, perReplica: 3, capacity: 300, latencyMs: 15 },
  ],
});

function chain(): Graph {
  let g = must(addNode(newGraph(), ComponentKind.APP_SERVER));
  g = must(addNode(g, ComponentKind.SQL_DB));
  g = must(connect(g, CLIENT_ID, "app"));
  return must(connect(g, "app", "sql"));
}

describe("place", () => {
  it("gives every node a position without overlaps", () => {
    const g = place(chain());
    expect(g.nodes.every((n) => n.pos)).toBe(true);
    const xs = g.nodes.map((n) => n.pos!.x);
    expect(new Set(xs).size).toBe(3);
  });

  it("keeps positions the player chose", () => {
    const g = place(moveNode(chain(), "sql", { x: 500, y: 300 }));
    expect(g.nodes.find((n) => n.id === "sql")!.pos).toEqual({ x: 504, y: 304 });
  });

  it("is a no-op once everything is placed", () => {
    const g = place(chain());
    expect(place(g)).toBe(g);
  });
});

describe("moveNode", () => {
  it("snaps to the grid and stays on the canvas", () => {
    const g = moveNode(chain(), "app", { x: 13, y: -40 });
    const p = g.nodes.find((n) => n.id === "app")!.pos!;
    expect(p.x % GRID).toBe(0);
    expect(p.y).toBe(0);
  });
});

describe("spotAfter", () => {
  it("never lands on another tile", () => {
    let g = place(chain());
    const app = g.nodes.find((n) => n.id === "app")!.pos!;
    // Put the database exactly where a part after the app would go.
    g = moveNode(g, "sql", { x: app.x + TILE + 40, y: app.y });
    const spot = spotAfter(g, "app");
    for (const n of g.nodes) {
      const overlap = Math.abs(n.pos!.x - spot.x) < TILE && Math.abs(n.pos!.y - spot.y) < TILE;
      expect(overlap).toBe(false);
    }
  });
});

describe("hit-testing", () => {
  it("finds the tile under a point and the output port near its right edge", () => {
    const g = place(chain());
    const app = g.nodes.find((n) => n.id === "app")!;
    expect(nodeAt(g, { x: app.pos!.x + 10, y: app.pos!.y + 10 })?.id).toBe("app");
    expect(outPortAt(g, outPort(app))?.id).toBe("app");
    expect(outPortAt(g, { x: app.pos!.x + TILE - 4, y: app.pos!.y + 4 })?.id).toBe("app");
    expect(outPortAt(g, { x: app.pos!.x + 4, y: app.pos!.y + 4 })).toBeUndefined();
  });

  it("gives databases no output port", () => {
    const g = place(chain());
    const sql = g.nodes.find((n) => n.id === "sql")!;
    expect(outPortAt(g, outPort(sql))).toBeUndefined();
  });
});

describe("linkError", () => {
  it("refuses links out of a database and into the client", () => {
    const g = chain();
    expect(linkError(g, "sql", "app")).toBe("from_store");
    expect(linkError(g, "app", CLIENT_ID)).toBe("into_client");
    expect(linkError(g, "app", "sql")).toBe("duplicate");
  });
});

describe("curves and views", () => {
  it("starts and ends a curve at its ports", () => {
    const c = curve({ x: 0, y: 0 }, { x: 100, y: 50 });
    expect(pointAt(c, 0)).toEqual({ x: 0, y: 0 });
    expect(pointAt(c, 1)).toEqual({ x: 100, y: 50 });
  });

  it("fits the design into the viewport", () => {
    const g = place(chain());
    const b = bounds(g);
    const v = fitView(b, { w: 360, h: 600 });
    const tl = toCanvas(v, { x: 0, y: 0 });
    const br = toCanvas(v, { x: 360, y: 600 });
    expect(tl.x).toBeLessThanOrEqual(b.x);
    expect(br.x).toBeGreaterThanOrEqual(b.x + b.w);
    expect(v.scale).toBeLessThanOrEqual(1);
  });
});

describe("positions on the wire", () => {
  it("round-trip through a Design", () => {
    const g = place(chain());
    expect(fromDesign(toDesign(g))).toEqual(g);
  });

  it("stay unset when the player never placed a part", () => {
    expect(toDesign(chain()).nodes.every((n) => n.position === undefined)).toBe(true);
  });
});

describe("nodeCapacity", () => {
  it("mirrors the engine's load-balancer rule", () => {
    let g = setReplicas(chain(), "app", 3);
    const app = () => g.nodes.find((n) => n.id === "app")!;
    expect(nodeCapacity(g, app(), prices)).toBe(400 + 2 * 280);
    g = must(addNode(g, ComponentKind.LOAD_BALANCER));
    g = must(connect(g, "lb", "app"));
    expect(nodeCapacity(g, app(), prices)).toBe(1200);
  });
});
