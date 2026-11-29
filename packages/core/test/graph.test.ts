import { describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import {
  CLIENT_ID,
  ComponentKind,
  MAX_NODES,
  PricesSchema,
  addNode,
  check,
  connect,
  disconnect,
  fromDesign,
  graphCost,
  layout,
  newGraph,
  removeNode,
  setReplicas,
  toDesign,
  type Edit,
  type Graph,
} from "../src";

function must(e: Edit): Graph {
  if (!e.ok) throw new Error(`edit refused: ${e.error}`);
  return e.graph;
}

/** client -> app -> sql, built through the editing functions. */
function simple(): Graph {
  let g = must(addNode(newGraph(), ComponentKind.APP_SERVER));
  g = must(addNode(g, ComponentKind.SQL_DB));
  g = must(connect(g, CLIENT_ID, "app"));
  return must(connect(g, "app", "sql"));
}

const prices = create(PricesSchema, {
  components: [
    { kind: ComponentKind.APP_SERVER, perReplica: 2 },
    { kind: ComponentKind.SQL_DB, perReplica: 3 },
    { kind: ComponentKind.QUEUE, perReplica: 3 },
  ],
  failover: 2,
  retryBackoff: 1,
  circuitBreaker: 1,
});

describe("editing", () => {
  it("names new nodes app, app2, app3 and never reuses a live id", () => {
    let g = must(addNode(newGraph(), ComponentKind.APP_SERVER));
    g = must(addNode(g, ComponentKind.APP_SERVER));
    g = must(addNode(g, ComponentKind.APP_SERVER));
    expect(g.nodes.map((n) => n.id)).toEqual(["client", "app", "app2", "app3"]);
    g = must(removeNode(g, "app2"));
    expect(must(addNode(g, ComponentKind.APP_SERVER)).nodes.at(-1)?.id).toBe("app2");
  });

  it("will not add a second client or exceed the node limit", () => {
    expect(addNode(newGraph(), ComponentKind.CLIENT)).toEqual({ ok: false, error: "client" });
    let g = newGraph();
    for (let i = 1; i < MAX_NODES; i++) g = must(addNode(g, ComponentKind.CACHE));
    expect(addNode(g, ComponentKind.CACHE)).toEqual({ ok: false, error: "too_many" });
  });

  it("refuses the edges the engine would reject", () => {
    const g = simple();
    expect(connect(g, "app", "app")).toEqual({ ok: false, error: "self" });
    expect(connect(g, "sql", CLIENT_ID)).toEqual({ ok: false, error: "into_client" });
    expect(connect(g, "app", "sql")).toEqual({ ok: false, error: "duplicate" });
    const looped = must(connect(must(addNode(g, ComponentKind.CACHE)), "app", "cache"));
    expect(connect(looped, "cache", "app")).toEqual({ ok: false, error: "cycle" });
    expect(connect(g, "app", "ghost")).toEqual({ ok: false, error: "unknown" });
  });

  it("refuses edges out of a database, which would carry nothing", () => {
    expect(connect(simple(), "sql", "app")).toEqual({ ok: false, error: "from_store" });
  });

  it("lets a queue feed only a database", () => {
    const g = must(addNode(simple(), ComponentKind.QUEUE));
    expect(connect(g, "queue", "app")).toEqual({ ok: false, error: "queue_target" });
    expect(connect(g, "queue", "sql").ok).toBe(true);
  });

  it("removes a node together with its edges, but never the client", () => {
    const g = must(removeNode(simple(), "app"));
    expect(g.edges).toEqual([]);
    expect(removeNode(g, CLIENT_ID)).toEqual({ ok: false, error: "client" });
  });

  it("disconnects and clamps replicas", () => {
    const g = disconnect(simple(), "app", "sql");
    expect(g.edges).toEqual([{ from: "client", to: "app" }]);
    expect(setReplicas(g, "app", 99).nodes.find((n) => n.id === "app")?.replicas).toBe(10);
    expect(setReplicas(g, "app", 0).nodes.find((n) => n.id === "app")?.replicas).toBe(1);
    expect(setReplicas(g, CLIENT_ID, 5).nodes[0]?.replicas).toBe(1);
  });
});

describe("cost and conversion", () => {
  it("prices replicas and resilience like the engine", () => {
    let g = setReplicas(simple(), "app", 3);
    // app 3x2 + sql 1x3 = 9
    expect(graphCost(g, prices)).toBe(9);
    g = { ...g, resilience: { failover: true, retryBackoff: true, circuitBreaker: true } };
    expect(graphCost(g, prices)).toBe(9 + 2 + 1 + 1);
    expect(graphCost(g, undefined)).toBe(0);
  });

  it("round-trips through the wire design", () => {
    const g = setReplicas(simple(), "sql", 2);
    expect(fromDesign(toDesign(g))).toEqual(g);
  });
});

describe("check", () => {
  it("is quiet for a sound design", () => {
    expect(check(simple())).toEqual([]);
  });

  it("only says no database is reachable for an empty design", () => {
    expect(check(newGraph())).toEqual([{ code: "no_store" }]);
  });

  it("flags nodes nothing leads to", () => {
    const g = must(addNode(simple(), ComponentKind.CACHE));
    expect(check(g)).toContainEqual({ code: "unreachable", nodeId: "cache" });
  });

  it("flags a dead end that stores nothing", () => {
    let g = must(addNode(newGraph(), ComponentKind.APP_SERVER));
    g = must(connect(g, CLIENT_ID, "app"));
    const codes = check(g).map((i) => i.code);
    expect(codes).toContain("dead_end");
    expect(codes).toContain("no_store");
  });

  it("flags a caller whose only destinations are queues", () => {
    let g = must(addNode(newGraph(), ComponentKind.APP_SERVER));
    g = must(addNode(g, ComponentKind.QUEUE));
    g = must(connect(g, CLIENT_ID, "app"));
    g = must(connect(g, "app", "queue"));
    expect(check(g)).toContainEqual({ code: "queue_only", nodeId: "app" });
    g = must(addNode(g, ComponentKind.SQL_DB));
    g = must(connect(g, "app", "sql"));
    expect(check(g)).toEqual([{ code: "undrained", nodeId: "queue" }]);
    g = must(connect(g, "queue", "sql"));
    expect(check(g)).toEqual([]);
  });

  it("does not count a queue as somewhere requests are stored", () => {
    let g = must(addNode(newGraph(), ComponentKind.QUEUE));
    g = must(connect(g, CLIENT_ID, "queue"));
    expect(check(g)).toEqual([{ code: "queue_only", nodeId: CLIENT_ID }, { code: "undrained", nodeId: "queue" }, { code: "no_store" }]);
  });
});

describe("layout", () => {
  it("puts each node one column right of its furthest caller", () => {
    let g = simple();
    g = must(addNode(g, ComponentKind.QUEUE));
    g = must(connect(g, "app", "queue"));
    const at = new Map(layout(g).map((p) => [p.id, p]));
    expect(at.get("client")).toMatchObject({ col: 0, row: 0 });
    expect(at.get("app")).toMatchObject({ col: 1, row: 0 });
    expect(at.get("sql")).toMatchObject({ col: 2, row: 0 });
    expect(at.get("queue")).toMatchObject({ col: 2, row: 1 });
  });

  it("is stable and parks unwired nodes after the wired ones", () => {
    const g = must(addNode(simple(), ComponentKind.CACHE));
    expect(layout(g)).toEqual(layout(g));
    expect(layout(g).find((p) => p.id === "cache")?.col).toBe(3);
  });
});
