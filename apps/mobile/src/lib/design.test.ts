import { describe, expect, it } from 'vitest';
import { create } from '@bufbuild/protobuf';
import { ComponentKind, PricesSchema } from '@arena/core';
import { MAX_APP_REPLICAS, buildDesign, defaultSlots, designCost } from './design';

// The server's engine prices (engine/sim/kinds.go). The server publishes them
// with every match; this fixture only stands in for that message.
const prices = create(PricesSchema, {
  components: [
    { kind: ComponentKind.CDN, perReplica: 4 },
    { kind: ComponentKind.LOAD_BALANCER, perReplica: 1 },
    { kind: ComponentKind.APP_SERVER, perReplica: 2 },
    { kind: ComponentKind.CACHE, perReplica: 3 },
    { kind: ComponentKind.SQL_DB, perReplica: 3 },
    { kind: ComponentKind.NOSQL_DB, perReplica: 4 },
  ],
  failover: 2,
  retryBackoff: 1,
  circuitBreaker: 1,
});

describe('designCost', () => {
  it('prices every replica and each resilience setting', () => {
    // app 1x2 + sql 1x3 = 5
    expect(designCost(buildDesign(defaultSlots), prices)).toBe(5);
    // cdn 4 + lb 1 + app 3x2 + cache 3 + nosql 2x4 + failover 2 = 24
    const full = { ...defaultSlots, cdn: true, lb: true, appReplicas: 3, cache: true, db: 'nosql' as const, dbReplicas: 2, failover: true };
    expect(designCost(buildDesign(full), prices)).toBe(24);
  });

  it('is zero until the prices arrive', () => {
    expect(designCost(buildDesign(defaultSlots), undefined)).toBe(0);
  });
});

describe('buildDesign', () => {
  it('builds the minimal path client -> app -> db', () => {
    const d = buildDesign(defaultSlots);
    expect(d.nodes.map((n) => n.id)).toEqual(['client', 'app', 'db']);
    expect(d.edges.map((e) => `${e.from}>${e.to}`)).toEqual(['client>app', 'app>db']);
  });

  it('chains every optional slot in order', () => {
    const d = buildDesign({ ...defaultSlots, cdn: true, lb: true, cache: true, db: 'nosql' });
    expect(d.nodes.map((n) => n.id)).toEqual(['client', 'cdn', 'lb', 'app', 'cache', 'db']);
    expect(d.edges).toHaveLength(5);
    expect(d.nodes.at(-1)?.kind).toBe(ComponentKind.NOSQL_DB);
  });

  it('clamps replica counts', () => {
    const d = buildDesign({ ...defaultSlots, appReplicas: 99, dbReplicas: 0 });
    expect(d.nodes.find((n) => n.id === 'app')?.replicas).toBe(MAX_APP_REPLICAS);
    expect(d.nodes.find((n) => n.id === 'db')?.replicas).toBe(1);
  });

  it('carries resilience settings', () => {
    const d = buildDesign({ ...defaultSlots, failover: true, circuitBreaker: true });
    expect(d.resilience).toMatchObject({ failover: true, retryBackoff: false, circuitBreaker: true });
  });

  it('is deterministic for equal slots', () => {
    expect(buildDesign(defaultSlots)).toEqual(buildDesign({ ...defaultSlots }));
  });
});
