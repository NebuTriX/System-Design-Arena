// The editable design graph behind the free-form builder (Blitz, and the diagram
// in Quick Build). Pure functions over plain data, so web and mobile edit designs
// the same way and the rules live in one place. The server still validates and
// simulates; these helpers only keep the player from building something it would
// reject, and tell them early about wiring that is legal but silly.
import { create } from "@bufbuild/protobuf";
import { ComponentKind, DesignSchema, type Design, type Prices } from "./gen/arena/v1/sim_pb";

/** Mirrors the engine limits in engine/sim/design.go. */
export const MAX_NODES = 64;
export const MAX_REPLICAS = 10;

export interface GraphNode {
  id: string;
  kind: ComponentKind;
  replicas: number;
}

export interface GraphEdge {
  from: string;
  to: string;
}

export interface GraphResilience {
  failover: boolean;
  retryBackoff: boolean;
  circuitBreaker: boolean;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  resilience: GraphResilience;
}

export const CLIENT_ID = "client";

export function newGraph(): Graph {
  return {
    nodes: [{ id: CLIENT_ID, kind: ComponentKind.CLIENT, replicas: 1 }],
    edges: [],
    resilience: { failover: false, retryBackoff: false, circuitBreaker: false },
  };
}

const SLUGS: Partial<Record<ComponentKind, string>> = {
  [ComponentKind.CDN]: "cdn",
  [ComponentKind.LOAD_BALANCER]: "lb",
  [ComponentKind.APP_SERVER]: "app",
  [ComponentKind.CACHE]: "cache",
  [ComponentKind.SQL_DB]: "sql",
  [ComponentKind.NOSQL_DB]: "nosql",
  [ComponentKind.QUEUE]: "queue",
};

/** The first free id for a new node of this kind: app, app2, app3, ... */
export function nextId(g: Graph, kind: ComponentKind): string {
  const slug = SLUGS[kind] ?? "node";
  const taken = new Set(g.nodes.map((n) => n.id));
  if (!taken.has(slug)) return slug;
  for (let i = 2; ; i++) if (!taken.has(`${slug}${i}`)) return `${slug}${i}`;
}

export type EditError = "client" | "too_many" | "unknown" | "self" | "into_client" | "duplicate" | "cycle";
export type Edit = { ok: true; graph: Graph; id?: string } | { ok: false; error: EditError };

export function addNode(g: Graph, kind: ComponentKind): Edit {
  if (kind === ComponentKind.CLIENT || kind === ComponentKind.UNSPECIFIED) return { ok: false, error: "client" };
  if (g.nodes.length >= MAX_NODES) return { ok: false, error: "too_many" };
  const id = nextId(g, kind);
  return { ok: true, id, graph: { ...g, nodes: [...g.nodes, { id, kind, replicas: 1 }] } };
}

export function removeNode(g: Graph, id: string): Edit {
  if (id === CLIENT_ID) return { ok: false, error: "client" };
  if (!g.nodes.some((n) => n.id === id)) return { ok: false, error: "unknown" };
  return {
    ok: true,
    graph: {
      ...g,
      nodes: g.nodes.filter((n) => n.id !== id),
      edges: g.edges.filter((e) => e.from !== id && e.to !== id),
    },
  };
}

function reaches(edges: GraphEdge[], from: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === target) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of edges) if (e.from === cur) stack.push(e.to);
  }
  return false;
}

/** Adds an edge, refusing what the engine would reject: unknown nodes, self loops, edges into the client, duplicates and cycles. */
export function connect(g: Graph, from: string, to: string): Edit {
  const known = (id: string) => g.nodes.some((n) => n.id === id);
  if (!known(from) || !known(to)) return { ok: false, error: "unknown" };
  if (from === to) return { ok: false, error: "self" };
  if (to === CLIENT_ID) return { ok: false, error: "into_client" };
  if (g.edges.some((e) => e.from === from && e.to === to)) return { ok: false, error: "duplicate" };
  if (reaches(g.edges, to, from)) return { ok: false, error: "cycle" };
  return { ok: true, graph: { ...g, edges: [...g.edges, { from, to }] } };
}

export function disconnect(g: Graph, from: string, to: string): Graph {
  return { ...g, edges: g.edges.filter((e) => !(e.from === from && e.to === to)) };
}

export function setReplicas(g: Graph, id: string, replicas: number): Graph {
  const n = Math.min(Math.max(Math.trunc(replicas), 1), MAX_REPLICAS);
  return { ...g, nodes: g.nodes.map((x) => (x.id === id && x.kind !== ComponentKind.CLIENT ? { ...x, replicas: n } : x)) };
}

export function setResilience(g: Graph, patch: Partial<GraphResilience>): Graph {
  return { ...g, resilience: { ...g.resilience, ...patch } };
}

/** Budget spent: every replica plus each resilience setting. Mirrors sim.Cost. */
export function graphCost(g: Graph, prices: Prices | undefined): number {
  if (!prices) return 0;
  let total = 0;
  for (const n of g.nodes) total += (prices.components.find((c) => c.kind === n.kind)?.perReplica ?? 0) * n.replicas;
  if (g.resilience.failover) total += prices.failover;
  if (g.resilience.retryBackoff) total += prices.retryBackoff;
  if (g.resilience.circuitBreaker) total += prices.circuitBreaker;
  return total;
}

export function toDesign(g: Graph): Design {
  return create(DesignSchema, {
    nodes: g.nodes.map((n) => ({ id: n.id, kind: n.kind, replicas: n.replicas })),
    edges: g.edges.map((e) => ({ from: e.from, to: e.to })),
    resilience: { ...g.resilience },
  });
}

export function fromDesign(d: Design): Graph {
  return {
    nodes: d.nodes.map((n) => ({ id: n.id, kind: n.kind, replicas: n.replicas })),
    edges: d.edges.map((e) => ({ from: e.from, to: e.to })),
    resilience: {
      failover: d.resilience?.failover ?? false,
      retryBackoff: d.resilience?.retryBackoff ?? false,
      circuitBreaker: d.resilience?.circuitBreaker ?? false,
    },
  };
}

/** Wiring that is legal but will go badly, so the builder can say so before the match. */
export type Issue =
  | { code: "unreachable"; nodeId: string } // nothing leads here from the client
  | { code: "dead_end"; nodeId: string } // takes requests but hands them nowhere and stores nothing
  | { code: "queue_only"; nodeId: string } // its only destinations are queues, which take writes alone
  | { code: "no_store" }; // no database or queue is reachable, so no request can finish

const TERMINAL = new Set<ComponentKind>([ComponentKind.SQL_DB, ComponentKind.NOSQL_DB, ComponentKind.QUEUE]);

export function check(g: Graph): Issue[] {
  const issues: Issue[] = [];
  const kind = new Map(g.nodes.map((n) => [n.id, n.kind] as const));
  let storeReachable = false;
  for (const n of g.nodes) {
    if (n.id === CLIENT_ID) continue;
    if (!reaches(g.edges, CLIENT_ID, n.id)) {
      issues.push({ code: "unreachable", nodeId: n.id });
      continue;
    }
    if (TERMINAL.has(n.kind)) storeReachable = true;
  }
  for (const n of g.nodes) {
    if (n.id !== CLIENT_ID && !reaches(g.edges, CLIENT_ID, n.id)) continue;
    const out = g.edges.filter((e) => e.from === n.id).map((e) => kind.get(e.to));
    // An empty design's client has nothing to send to yet; no_store already says so.
    if (out.length === 0 && n.id !== CLIENT_ID && !TERMINAL.has(n.kind)) issues.push({ code: "dead_end", nodeId: n.id });
    if (out.length > 0 && out.every((k) => k === ComponentKind.QUEUE)) issues.push({ code: "queue_only", nodeId: n.id });
  }
  if (!storeReachable) issues.push({ code: "no_store" });
  return issues;
}

export interface Placed {
  id: string;
  col: number;
  row: number;
}

/** A layered left-to-right layout: a node sits one column right of its furthest caller. Deterministic for a given graph. */
export function layout(g: Graph): Placed[] {
  const col = new Map<string, number>([[CLIENT_ID, 0]]);
  // The graph is acyclic, so repeated relaxation settles within nodes.length passes.
  for (let pass = 0; pass < g.nodes.length; pass++) {
    let changed = false;
    for (const e of g.edges) {
      const from = col.get(e.from);
      if (from === undefined) continue;
      if ((col.get(e.to) ?? -1) < from + 1) {
        col.set(e.to, from + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  // Nodes nothing leads to wait in a column after the last wired one.
  const loose = Math.max(0, ...col.values()) + 1;
  const rowsUsed = new Map<number, number>();
  return g.nodes.map((n) => {
    const c = col.get(n.id) ?? loose;
    const row = rowsUsed.get(c) ?? 0;
    rowsUsed.set(c, row + 1);
    return { id: n.id, col: c, row };
  });
}
