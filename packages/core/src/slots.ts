// Quick Build is a fixed path with slots: client, optional CDN, optional load balancer, app tier,
// optional cache, database. This turns the slot choices into the wire Design the server simulates.
// Shared by the mobile and web Quick Build screens.
import { create } from '@bufbuild/protobuf';
import { ComponentKind, DesignSchema, type Design, type Prices } from './gen/arena/v1/sim_pb';

export interface Slots {
  cdn: boolean;
  lb: boolean;
  appReplicas: number;
  cache: boolean;
  db: 'sql' | 'nosql';
  dbReplicas: number;
  failover: boolean;
  retryBackoff: boolean;
  circuitBreaker: boolean;
}

export const MAX_APP_REPLICAS = 6;
export const MAX_DB_REPLICAS = 3;

export const defaultSlots: Slots = {
  cdn: false,
  lb: false,
  appReplicas: 1,
  cache: false,
  db: 'sql',
  dbReplicas: 1,
  failover: false,
  retryBackoff: false,
  circuitBreaker: false,
};

export function clampSlots(s: Slots): Slots {
  return {
    ...s,
    appReplicas: Math.min(Math.max(Math.trunc(s.appReplicas), 1), MAX_APP_REPLICAS),
    dbReplicas: Math.min(Math.max(Math.trunc(s.dbReplicas), 1), MAX_DB_REPLICAS),
  };
}

/** What a part costs per replica, from the server's price list. 0 when unlisted. */
export function priceOf(prices: Prices | undefined, kind: ComponentKind): number {
  return prices?.components.find((c) => c.kind === kind)?.perReplica ?? 0;
}

/** Budget spent by a design: every replica plus each resilience setting. Mirrors sim.Cost. */
export function designCost(design: Design, prices: Prices | undefined): number {
  if (!prices) return 0;
  let total = 0;
  for (const n of design.nodes) total += priceOf(prices, n.kind) * n.replicas;
  if (design.resilience?.failover) total += prices.failover;
  if (design.resilience?.retryBackoff) total += prices.retryBackoff;
  if (design.resilience?.circuitBreaker) total += prices.circuitBreaker;
  return total;
}

export function buildDesign(input: Slots): Design {
  const s = clampSlots(input);
  const nodes: { id: string; kind: ComponentKind; replicas: number }[] = [
    { id: 'client', kind: ComponentKind.CLIENT, replicas: 1 },
  ];
  if (s.cdn) nodes.push({ id: 'cdn', kind: ComponentKind.CDN, replicas: 1 });
  if (s.lb) nodes.push({ id: 'lb', kind: ComponentKind.LOAD_BALANCER, replicas: 1 });
  nodes.push({ id: 'app', kind: ComponentKind.APP_SERVER, replicas: s.appReplicas });
  if (s.cache) nodes.push({ id: 'cache', kind: ComponentKind.CACHE, replicas: 1 });
  nodes.push({
    id: 'db',
    kind: s.db === 'sql' ? ComponentKind.SQL_DB : ComponentKind.NOSQL_DB,
    replicas: s.dbReplicas,
  });

  // The path is a chain in slot order.
  const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id }));

  return create(DesignSchema, {
    nodes,
    edges,
    resilience: {
      failover: s.failover,
      retryBackoff: s.retryBackoff,
      circuitBreaker: s.circuitBreaker,
    },
  });
}
